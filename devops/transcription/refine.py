"""Run the private Hebrew lesson pass on an existing Whisper export."""

import argparse
import json
import sys
from pathlib import Path

from . import proofread, speakers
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
            scorer: proofread.Scorer, run_id: str) -> Lesson:
    """Retain speaker turns, edit reasons and source references for review."""
    main = speakers.lecturer(turns)
    texts = [normalize_display(segment.text) for segment in transcript.segments]
    revised, changes = proofread.proofread(texts, scorer)
    passages = []
    for index, segment in enumerate(transcript.segments):
        passages.extend(speakers.attribute(index, segment, revised[index], turns, main))
    return Lesson(passages, main, turns, changes, {
        "input_run": run_id, "context_model": proofread.MODEL, "revision": proofread.REVISION,
        "segmentation_sha256": speakers.SEGMENTATION, "embedding_sha256": speakers.EMBEDDING,
        "cluster_threshold": speakers.THRESHOLD, "alignment": "estimated-phrase-overlap",
    })


class LessonProcessor:
    """Share local CPU models across recordings after any Colab VM has stopped."""

    def __init__(self, directory: Path) -> None:
        """Preflight both local models before starting a batch."""
        self.diarizer = speakers.load_diarizer(directory)
        self.scorer = proofread.load_scorer()

    def refine(self, manifest: Path, recording: str, output: Path) -> ExportResult:
        """Use the caller's local recording, ensuring it matches the prior export."""
        if "://" in recording:
            raise ValueError("The lesson pass requires a local recording")
        with materialize_source(recording) as source:
            transcript, options, run_id = _read_export(manifest, source.sha256)
            track = transcript.model["audio"]["selected_audio_stream"]
            turns = speakers.diarize(self.diarizer, source.path, track)
            lesson = analyze(transcript, turns, self.scorer, run_id)
            return export_transcript(source, transcript, output, options, lesson=lesson)


def main(argv: list[str] | None = None) -> int:
    """Refine a saved result without running Whisper or allocating a GPU."""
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
