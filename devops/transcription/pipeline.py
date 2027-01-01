"""Turn a recording into a reviewable, admin-compatible article candidate."""

from abc import abstractmethod
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import hashlib
from html import escape
import json
import math
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from typing import Protocol
from uuid import uuid4

from .colab import ColabConfig, ColabTranscriber
from .model import LocalTranscriber, ModelConfig, Transcript
from .proofread import Correction
from .sources import SourceFile, materialize_source
from .speakers import Passage, Turn
from .text import BIDI_CONTROLS, strip_direction_controls


# Well below native ASR timestamp resolution; raw estimates remain untouched.
_TIMESTAMP_ROUNDOFF_SECONDS = 1e-6


class Transcriber(Protocol):
    """The inference boundary, independent of storage and future draft delivery."""

    @abstractmethod
    def transcribe(self, path: Path) -> Transcript:
        """Recognize the recording without publishing any article."""


@dataclass(frozen=True)
class ExportOptions:
    """Editorial formatting, separate from the unchanged ASR transcript."""

    title: str | None = None
    paragraph_pause: float = 1.5
    max_paragraph_characters: int = 900

    def __post_init__(self):
        """Reject invalid formatting before running expensive inference."""
        if not math.isfinite(self.paragraph_pause) or self.paragraph_pause <= 0:
            raise ValueError("paragraph_pause must be finite and greater than zero")
        if self.max_paragraph_characters < 1:
            raise ValueError("max_paragraph_characters must be greater than zero")
        if self.title is not None and not normalize_display(self.title):
            raise ValueError("title must contain text")


@dataclass(frozen=True)
class ArticleCandidate:
    """The explicit handoff for a future draft writer; contains no database IDs."""

    title: str
    content: str


@dataclass(frozen=True)
class ExportResult:
    """A completed directory and the candidate a future draft sink can consume."""

    directory: Path
    article: ArticleCandidate


@dataclass(frozen=True)
class Lesson:
    """Derived editorial data, separate from the original ASR evidence."""

    passages: list[Passage]
    lecturer: int | None
    turns: list[Turn]
    corrections: list[Correction]
    provenance: dict[str, object]


def normalize_display(text: str) -> str:
    """Apply authored-Hebrew punctuation policy without changing raw ASR data."""
    return " ".join(strip_direction_controls(text).translate(str.maketrans({
        "\u05f4": '"', "\u201c": '"', "\u201d": '"',
        "\u05f3": "'", "\u2018": "'", "\u2019": "'",
        "\u05be": "-", "\u2010": "-", "\u2011": "-", "\u2013": "-", "\u2014": "-",
    })).split())


def validate_transcript(transcript: Transcript) -> list[dict[str, object]]:
    """Reject invalid results and retain uncertain timestamp estimates for review."""
    if not math.isfinite(transcript.duration) or transcript.duration <= 0:
        raise ValueError("Recording duration must be finite and greater than zero")
    if (not math.isfinite(transcript.language_probability)
            or not 0 <= transcript.language_probability <= 1):
        raise ValueError("Invalid detected-language probability")
    if not re.fullmatch(r"[a-z]{2,3}", transcript.language):
        raise ValueError("Invalid transcript language")
    previous_start = 0.0
    previous_end = 0.0
    warnings: list[dict[str, object]] = []
    for index, segment in enumerate(transcript.segments):
        if (not math.isfinite(segment.start) or not math.isfinite(segment.end)
                or segment.start < previous_start or segment.end <= segment.start):
            raise ValueError("Transcript segments must have finite positive spans and ordered nonnegative starts")
        if not isinstance(segment.text, str):
            raise ValueError("Transcript text must be a string")
        if segment.start < previous_end and not math.isclose(
            segment.start, previous_end, rel_tol=0.0, abs_tol=_TIMESTAMP_ROUNDOFF_SECONDS,
        ):
            warnings.append({"code": "timestamp-overlap", "segment_index": index})
        if segment.end > transcript.duration and not math.isclose(
            segment.end, transcript.duration, rel_tol=0.0, abs_tol=_TIMESTAMP_ROUNDOFF_SECONDS,
        ):
            warnings.append({"code": "timestamp-beyond-recording", "segment_index": index})
        previous_start = segment.start
        previous_end = max(previous_end, segment.end)
    if not any(normalize_display(segment.text) for segment in transcript.segments):
        raise ValueError("No speech recognized; no article was exported")
    return warnings


def build_article(transcript: Transcript, title: str, options: ExportOptions,
                  lesson: Lesson | None = None) -> ArticleCandidate:
    """Group escaped speech into paragraphs accepted by admin's HTML source mode."""
    validate_transcript(transcript)
    title = normalize_display(title)
    if not title:
        raise ValueError("title must contain text")
    paragraphs: list[str] = []
    passages = (lesson.passages if lesson else
                [Passage(i, s.text, None) for i, s in enumerate(transcript.segments)])
    main = lesson.lecturer if lesson else None
    previous_speaker = None
    label = ""
    current = ""
    previous_end = 0.0
    for passage in passages:
        segment = transcript.segments[passage.index]
        text = normalize_display(passage.text)
        if not text:
            continue
        changed = previous_speaker != passage.speaker
        if current and (changed or segment.start - previous_end >= options.paragraph_pause
                        or len(current) + len(text) + 1 > options.max_paragraph_characters):
            paragraphs.append(f"<p>{label}{escape(current)}</p>")
            label = ""
            current = ""
        if changed and main is not None and passage.speaker is not None:
            if passage.speaker != main:
                label = "<strong>שואל (זהות לא ידועה):</strong> "
            elif previous_speaker is not None:
                label = "<strong>תשובת הרב:</strong> "
        current = f"{current} {text}" if current else text
        previous_speaker = passage.speaker
        previous_end = max(previous_end, segment.end)
    if not current:
        raise ValueError("No speech to export")
    paragraphs.append(f"<p>{label}{escape(current)}</p>")
    content = "\n".join(paragraphs) + "\n"
    return ArticleCandidate(title=title, content=content)


def preview_document(article: ArticleCandidate, language: str) -> str:
    """Wrap the importable fragment in a script-free local review document."""
    direction = "rtl" if language in {"he", "ar", "fa", "ur", "yi"} else "ltr"
    notice = ("תמלול אוטומטי - יש לערוך ולאשר לפני פרסום." if language == "he"
              else "Automatic transcription - requires editorial review before publication.")
    return (f'<!doctype html>\n<html lang="{escape(language, quote=True)}" dir="{direction}">\n'
            '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width">\n'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
            'style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">\n'
            '<meta name="robots" content="noindex,nofollow,noarchive">\n'
            f'<title>{escape(article.title)}</title>\n'
            '<style>body{font:20px/1.8 system-ui,sans-serif;max-width:46rem;margin:3rem auto;'
            'padding:0 1.5rem;color:#202625;background:#faf9f5}aside{font-size:1rem;'
            'border-inline-start:3px solid #96743d;padding-inline-start:1rem}h1{line-height:1.3}</style>'
            '</head>\n<body>\n'
            f'<aside dir="auto">{notice}</aside>\n'
            f'<h1>{escape(article.title)}</h1>\n{article.content}</body>\n</html>\n')


def export_transcript(source: SourceFile, transcript: Transcript, output_dir: Path,
                      options: ExportOptions, *, lesson: Lesson | None = None) -> ExportResult:
    """Atomically deliver all artifacts; never replace an existing completed run."""
    article = build_article(transcript, options.title or Path(source.filename).stem, options, lesson)
    with source.path.open("rb") as recording:
        if hashlib.file_digest(recording, "sha256").hexdigest() != source.sha256:
            raise ValueError("Recording changed during transcription; no article was exported")
    output_dir = output_dir.expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    # A fixed prefix, content hash and UUID work for Hebrew, reserved Windows names
    # and untrusted S3 filenames, without using any input path as an output path.
    run_id = f"transcription-{source.sha256[:12]}-{uuid4().hex}"
    destination = output_dir / run_id
    manifest = {
        "schema_version": 1,
        "run_id": run_id,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "review_status": "needs-review",
        "source": {"uri": source.uri, "filename": source.filename,
                   "sha256": source.sha256, "metadata": source.metadata},
        "transcription": {"language": transcript.language,
                          "language_probability": transcript.language_probability,
                          "duration_seconds": transcript.duration, "model": transcript.model,
                          "warnings": validate_transcript(transcript),
                          "segments": [asdict(segment) for segment in transcript.segments]},
        "article": {"title": article.title, "content_file": "article.html",
                    "content_sha256": hashlib.sha256(article.content.encode("utf-8")).hexdigest()},
        "formatting": {**asdict(options), "bidi_controls_removed": sum(
            character in BIDI_CONTROLS for segment in transcript.segments for character in segment.text)},
        "artifacts": {"preview": "preview.html", "transcript": "transcript.json"},
    }
    if lesson is not None:
        manifest["lesson"] = asdict(lesson)
    # Serialize first, so malformed model/source metadata cannot leave a partial
    # successful result. Raw recognized text is retained only in transcript.json.
    metadata = json.dumps(manifest, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    with TemporaryDirectory(prefix=".transcription-", dir=output_dir) as temporary:
        staged = Path(temporary) / "complete"
        staged.mkdir(mode=0o700)
        (staged / "article.html").write_text(article.content, encoding="utf-8", newline="\n")
        (staged / "transcript.json").write_text(metadata, encoding="utf-8", newline="\n")
        (staged / "preview.html").write_text(
            preview_document(article, transcript.language), encoding="utf-8", newline="\n")
        staged.rename(destination)
    return ExportResult(directory=destination, article=article)


def run(source: str, output_dir: Path, *, config: ModelConfig | None = None,
        options: ExportOptions | None = None, aws_profile: str | None = None,
        colab: ColabConfig | None = None,
        transcriber: Transcriber | None = None) -> ExportResult:
    """Materialize, recognize and export without writing to S3 or the database."""
    options = options or ExportOptions()
    if transcriber is not None:
        with materialize_source(source, aws_profile=aws_profile) as recording:
            transcript = transcriber.transcribe(recording.path)
            return export_transcript(recording, transcript, output_dir, options)
    if colab is not None:
        with ColabTranscriber(config or ModelConfig(), colab) as remote_backend:
            with materialize_source(source, aws_profile=aws_profile) as recording:
                transcript = remote_backend.transcribe(recording.path)
                return export_transcript(recording, transcript, output_dir, options)
    local_backend = LocalTranscriber(config or ModelConfig())
    with materialize_source(source, aws_profile=aws_profile) as recording:
        transcript = local_backend.transcribe(recording.path)
        return export_transcript(recording, transcript, output_dir, options)


def run_batch(sources: Sequence[str], output_dir: Path, *,
              config: ModelConfig | None = None,
              options: ExportOptions | None = None,
              aws_profile: str | None = None,
              colab: ColabConfig | None = None,
              transcriber: Transcriber | None = None) -> tuple[ExportResult, ...]:
    """Transcribe one or more sources while reusing a single warm GPU backend."""
    if not sources:
        raise ValueError("At least one source recording is required")
    options = options or ExportOptions()
    if len(sources) > 1 and options.title is not None:
        raise ValueError("--title cannot be combined with multiple sources; omit --title to use each filename")
    if transcriber is not None:
        return tuple(
            run(source, output_dir, options=options, aws_profile=aws_profile, transcriber=transcriber)
            for source in sources
        )
    if colab is not None:
        with ColabTranscriber(config or ModelConfig(), colab) as remote_backend:
            return tuple(
                run(source, output_dir, options=options, aws_profile=aws_profile, transcriber=remote_backend)
                for source in sources
            )
    local_backend = LocalTranscriber(config or ModelConfig())
    return tuple(
        run(source, output_dir, options=options, aws_profile=aws_profile, transcriber=local_backend)
        for source in sources
    )
