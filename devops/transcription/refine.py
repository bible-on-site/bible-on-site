"""Run the private Hebrew lesson pass on an existing Whisper export."""

import argparse
from collections.abc import Callable
import json
import sys
from pathlib import Path

from . import contextual, local_llm, passages as citations, polarity, proofread, quotations
from . import relisten, speakers, study, topics
from .audio import SAMPLE_RATE, decode_media
from .model import Segment, Transcript
from .pipeline import (
    ExportOptions,
    ExportResult,
    Lesson,
    export_transcript,
    normalize_display,
    validate_transcript,
)
from .sources import materialize_source
from .text import configure_output


def _read_export(path: Path, digest: str) -> tuple[Transcript, ExportOptions, str]:
    """Read speech only. A manifest never selects files or remote resources."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if raw["schema_version"] != 1 or raw["source"]["sha256"] != digest:
            raise ValueError("Unsupported manifest or recording hash mismatch")
        speech = raw["transcription"]
        transcript = Transcript(
            tuple(Segment(**item) for item in speech["segments"]), speech["language"],
            speech["language_probability"], speech["duration_seconds"], speech["model"],
        )
        validate_transcript(transcript)
        if transcript.language != "he":
            raise ValueError("The lesson pass requires a Hebrew transcript")
        track = transcript.model["audio"]["selected_audio_stream"]
        if isinstance(track, bool) or not isinstance(track, int) or track < 0:
            raise ValueError("Invalid audio stream in manifest")
        formatting = raw["formatting"]
        options = ExportOptions(raw["article"]["title"], formatting["paragraph_pause"],
                                formatting["max_paragraph_characters"])
        return transcript, options, raw["run_id"]
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError("Invalid transcript manifest") from error


def analyze(transcript: Transcript, turns: list[speakers.Turn],
            scorer: proofread.Scorer, run_id: str, *, references: Path | None = None,
            book: study.StudyText | None = None, title: str = "",
            context_models: Path | None = None, reviewer: citations.Reviewer | None = None,
            recheck: Callable[[Segment, int], str] | None = None) -> Lesson:
    """Retain speaker turns, edit reasons and source references for review."""
    main = speakers.lecturer(turns)
    texts = [normalize_display(segment.text) for segment in transcript.segments]
    provenance = {}
    matches = {}
    if references is not None:
        matches, provenance["reference_sha256"] = quotations.match_references(texts, references)
    readings = {}

    def hear(index: int, padding: int) -> str:
        if (index, padding) not in readings:
            readings[index, padding] = recheck(transcript.segments[index], padding)
        return readings[index, padding]

    def confirm(index: int, position: int, original: str, candidate: str) -> bool:
        return relisten.corroborates(texts[index], position, original, candidate, hear(index, 7))

    additions = []
    if recheck is not None:
        additions.extend(polarity.recheck_negations(texts, hear))
    if book is not None:
        provenance["study_text_sha256"] = book.digest
        additions.extend(book.align(texts, hear if recheck is not None else None))
    for edit in additions:
        reserved = matches.setdefault(edit.index, [])
        if not any(edit.start < e.start + len(e.before) and edit.start + len(edit.before) > e.start
                   for e in reserved):
            reserved.append(edit)

    revised, changes = proofread.proofread(
        texts, scorer, quotations=matches, confirm=confirm if recheck is not None else None,
    )
    labels: tuple[str, ...] = ()
    if context_models is not None:
        with local_llm.serve(context_models) as complete:
            grade = scorer.grade if isinstance(scorer, proofread.ContextScorer) else None
            variants = scorer.alternatives if isinstance(scorer, proofread.ContextScorer) else None
            revised, changes = contextual.review(texts, revised, changes, complete, book, grade, variants)
            if reviewer is not None and reviewer.library.topic_paths:
                labels = topics.classify(texts, title, complete)
        provenance.update(paragraph_model=local_llm.MODEL, paragraph_revision=local_llm.REVISION,
                          paragraph_sha256=local_llm.SHA256, prompt_sha256=contextual.PROMPT_DIGEST)
    if recheck is not None:
        provenance.update(recheck_model=relisten.MODEL, recheck_revision=relisten.REVISION,
                          rechecked_segments=sorted({index for index, _ in readings}),
                          audio_windows=[{"index": index, "padding_seconds": padding}
                                         for index, padding in sorted(readings)])
    if reviewer is not None:
        spelling = scorer.spelling if isinstance(scorer, proofread.ContextScorer) else None
        revised, changes, evidence = review_readings(transcript, turns, texts, revised, changes, reviewer,
                                                   spelling, labels)
        provenance.update(evidence)
    passages = []
    for index, segment in enumerate(transcript.segments):
        passages.extend(speakers.attribute(index, segment, revised[index], turns, main))
    return Lesson(passages, main, turns, changes, {
        **provenance,
        "input_run": run_id, "context_model": proofread.MODEL, "revision": proofread.REVISION,
        "segmentation_sha256": speakers.SEGMENTATION, "embedding_sha256": speakers.EMBEDDING,
        "cluster_threshold": speakers.THRESHOLD, "alignment": "estimated-phrase-overlap",
    })


def review_readings(transcript: Transcript, turns: list[speakers.Turn], source: list[str],
                    revised: list[str], changes: list[proofread.Correction], reviewer: citations.Reviewer,
                    spelling: proofread.Scorer | None,
                    labels: tuple[str, ...] = ()) -> tuple[list[str], list[proofread.Correction], dict]:
    """Keep quotation recovery out of audience interventions and long pauses."""
    main = speakers.lecturer(turns)
    draft = revised.copy()
    boundaries = set()
    for i, segment in enumerate(transcript.segments):
        if i and segment.start - transcript.segments[i - 1].end > 2:
            boundaries.add(i)
        if any(t.speaker != main and t.start < segment.end and t.end > segment.start for t in turns):
            draft[i] = ""
    if labels:
        reviewer = citations.Reviewer(reviewer.library.for_lesson(labels), reviewer.rank)
    return reviewer.review(source, draft, changes, boundaries, spelling)


class LessonProcessor:
    """Run lesson checks locally after any Colab VM has stopped."""

    def __init__(self, directory: Path) -> None:
        """Preflight the configured local models and study text before starting a batch."""
        self.diarizer = speakers.load_diarizer(directory)
        self.scorer = proofread.load_scorer()
        references = directory / "references.txt"
        self.references = references if references.exists() else None
        books = list((directory / "study").glob("*.txt"))
        if len(books) > 1:
            raise ValueError("Select a single study text for this model directory.")
        self.book = study.StudyText.read(books[0]) if books else None
        verifier = directory / "recheck"
        self.verifier = relisten.load_verifier(verifier) if verifier.exists() else None
        self.context_models = directory if (directory / "llm").is_dir() else None
        self.reviewer = None
        mishnah = directory / "mishnah.tsv"
        if mishnah.is_file():
            library = citations.Library(books[0] if books else None, mishnah)
            self.reviewer = citations.Reviewer(library, citations.load_ranker())

    def refine(self, manifest: Path, recording: str, output: Path) -> ExportResult:
        """Use the caller's local recording, ensuring it matches the prior export."""
        if "://" in recording:
            raise ValueError("The lesson pass requires a local recording")
        with materialize_source(recording) as source:
            transcript, options, run_id = _read_export(manifest, source.sha256)
            track = transcript.model["audio"]["selected_audio_stream"]
            if self.diarizer.sample_rate != SAMPLE_RATE:
                raise ValueError("Speaker model and recording sample rates do not match.")
            samples = decode_media(source.path, audio_stream=track).samples
            turns = speakers.diarize_samples(self.diarizer, samples)

            def recheck(segment: Segment, padding: int) -> str:
                # Keep the surrounding speech. ASR timestamps can clip a word.
                start = max(0, round((segment.start - padding) * SAMPLE_RATE))
                end = round((segment.end + padding) * SAMPLE_RATE)
                return self.verifier(samples[start:end])

            lesson = analyze(transcript, turns, self.scorer, run_id, references=self.references, book=self.book,
                             context_models=self.context_models, reviewer=self.reviewer, title=options.title or "",
                             recheck=recheck if self.verifier is not None else None)
            return export_transcript(source, transcript, output, options, lesson=lesson)


def main(argv: list[str] | None = None) -> int:
    """Refine a saved result without repeating the original transcription."""
    configure_output()
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("recording")
    cli.add_argument("--lesson-models", required=True, type=Path)
    cli.add_argument("--output-dir", type=Path, default=Path(".outputs/transcription"))
    args = cli.parse_args(argv)
    try:
        result = LessonProcessor(args.lesson_models).refine(args.manifest, args.recording, args.output_dir)
    except (ValueError, RuntimeError, OSError) as error:
        print(f"Lesson refinement failed: {error}", file=sys.stderr)
        return 1
    print(result.directory)
    return 0


if __name__ == "__main__":
    sys.exit(main())
