"""Local acoustic diarization for lessons with a single primary lecturer."""

import hashlib
import math
import re
from collections import Counter
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path

from .audio import SAMPLE_RATE, decode_media
from .model import Segment

SEGMENTATION = "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079"
EMBEDDING = "ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b"
THRESHOLD = 0.68


@dataclass(frozen=True)
class Turn:
    """An acoustic estimate. Speaker IDs have meaning only within one recording."""

    start: float
    end: float
    speaker: int


@dataclass(frozen=True)
class Passage:
    """A display fragment linked to its unchanged raw segment."""

    index: int
    text: str
    speaker: int | None


def _verified(path: Path, expected: str) -> str:
    with path.open("rb") as model:
        if hashlib.file_digest(model, "sha256").hexdigest() != expected:
            raise ValueError(f"Unexpected speaker model checksum for {path.name}")
    return str(path)


def load_diarizer(directory: Path):
    """Verify both local ONNX files before giving them to the native runtime."""
    try:
        import sherpa_onnx as so
    except (ImportError, OSError) as error:
        raise RuntimeError("Install requirements-lesson.txt for speaker diarization.") from error
    config = so.OfflineSpeakerDiarizationConfig(
        segmentation=so.OfflineSpeakerSegmentationModelConfig(
            pyannote=so.OfflineSpeakerSegmentationPyannoteModelConfig(
                model=_verified(directory / "segmentation.onnx", SEGMENTATION),
                window_shift_ratio=0.25,
            ),
        ),
        embedding=so.SpeakerEmbeddingExtractorConfig(
            model=_verified(directory / "embedding.onnx", EMBEDDING),
        ),
        clustering=so.FastClusteringConfig(num_clusters=-1, threshold=THRESHOLD),
        min_duration_on=0.3, min_duration_off=0.5,
    )
    if not config.validate():
        raise RuntimeError("Invalid speaker diarization configuration.")
    return so.OfflineSpeakerDiarization(config)


def diarize(engine, recording: Path, stream: int | None) -> list[Turn]:
    """Decode the exact same track as recognition, without sending it to a service."""
    if engine.sample_rate != SAMPLE_RATE:
        raise ValueError("Speaker model and recording sample rates do not match.")
    decoded = decode_media(recording, audio_stream=stream)
    return diarize_samples(engine, decoded.samples)


def diarize_samples(engine, samples: object) -> list[Turn]:
    """Share decoded mono samples with the optional second recognition pass."""
    result = engine.process(samples).sort_by_start_time()
    return [Turn(r.start, r.end, r.speaker) for r in result]


def lecturer(turns: list[Turn]) -> int | None:
    """Avoid assigning a rabbi when there is no majority voice."""
    totals = Counter()
    for turn in turns:
        if not 0 <= turn.start < turn.end or not math.isfinite(turn.end):
            raise ValueError("Invalid speaker turn timestamps")
        totals[turn.speaker] += turn.end - turn.start
    if not totals:
        return None
    speaker, duration = totals.most_common(1)[0]
    return speaker if duration > totals.total() / 2 else None


def _voice(start: float, end: float, nearby: list[Turn], main: int) -> int | None:
    """Use speech overlap, ignoring silence and short incidental sounds."""
    overlap = Counter()
    scores = Counter()
    for turn in nearby:
        duration = min(end, turn.end) - max(start, turn.start)
        if duration > 0:
            overlap[turn.speaker] += duration
            # During crosstalk a brief interjection can be entirely inside
            # the other speaker's much longer turn. Prefer the tighter fit.
            scores[turn.speaker] = max(scores[turn.speaker], duration / math.sqrt(turn.end - turn.start))
    if not overlap:
        return None
    speaker = scores.most_common(1)[0][0]
    seconds = overlap[speaker]
    if speaker != main and seconds < min(0.55, (end - start) * 0.6):
        return overlap.most_common(1)[0][0] if overlap.total() >= 0.45 else None
    if speaker != main and overlap[main] > 2 * seconds:
        return main
    return speaker


def attribute(index: int, segment: Segment, text: str, turns: list[Turn], main: int | None) -> list[Passage]:
    """Split mixed ASR segments only at phrase boundaries with acoustic evidence."""
    if main is None or not text:
        return [Passage(index, text, None)]
    nearby = [turn for turn in turns if turn.start < segment.end and turn.end > segment.start]
    if not any(turn.speaker != main for turn in nearby):
        return [Passage(index, text, main)]
    # Discount isolated noises and brief changes of register. Nearby turns
    # from the audience can corroborate short interruptions in a dialogue.
    support = sum(turn.end - turn.start for turn in turns
                  if turn.speaker != main and turn.end > segment.start - 3 and turn.start < segment.end + 3)
    if support < 1.5 and "?" not in text:
        return [Passage(index, text, main)]
    if "?" not in text and " -" not in text:
        # Preserve brief questions that occupy most of the voiced part of
        # their segment, even when Whisper ended the sentence with "…".
        def overlap(turn: Turn) -> float:
            return min(turn.end, segment.end) - max(turn.start, segment.start)

        primary = sum(overlap(turn) for turn in nearby if turn.speaker == main)
        nearby = [turn for turn in nearby if turn.speaker == main or turn.end - turn.start >= 1.2
                  or overlap(turn) > primary]
    # Old manifests lack word times. Use proportional positions only for
    # comparing speech at plausible breaks. Never export these as word times.
    parts = list(re.finditer(r"(?<=[.?!])\s+|\s+(?=-\S|(?:למה|מדוע|איך|האם)\b[^.?!]*\?)", text))
    offsets = [0, *(match.end() for match in parts), len(text)]
    passages = []
    step = (segment.end - segment.start) / len(text)
    for left, right in pairwise(offsets):
        voice = _voice(segment.start + step * left, segment.start + step * right, nearby, main)
        fragment = text[left:right].strip()
        if passages and voice is not None and passages[-1].speaker != voice:
            fragment = fragment.removeprefix("-").strip()
        if fragment:
            passages.append(Passage(index, fragment, voice))
    return passages
