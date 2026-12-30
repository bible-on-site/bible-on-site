"""Check a proposed Hebrew word against a second, local recognition of the audio."""

from collections.abc import Callable
import hashlib
from pathlib import Path
import re

from .text import comparison_text


MODEL = "ivrit-ai/whisper-large-v3-turbo-ct2"
REVISION = "72ad623a37947395efcc3933132353790e5a12f5"
HASHES = {
    "config.json": "c805eff43fc2a1d00d5cfa315e4b2230895f34994257c185959808a116e7c4f0",
    "model.bin": "db2a2265aa012c16c7db9edda3d699c99f984efdd3f2e22a72a8ce7e9720f3a2",
    "preprocessor_config.json": "654cf18d3e163b948ceaf9766da56ce0b52de265d58673cf61c9376f126bd499",
    "tokenizer.json": "297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd",
    "vocabulary.json": "c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1",
}


def load_verifier(directory: Path) -> Callable[[object], str]:
    """Verify the pinned files once and reuse a CPU model across audio windows."""
    from .pipeline import normalize_display

    try:
        from faster_whisper import WhisperModel
    except (ImportError, OSError) as error:
        raise RuntimeError("Install faster-whisper for local audio verification.") from error
    for name, expected in HASHES.items():
        with (directory / name).open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != expected:
                raise ValueError(f"Unexpected verification model checksum for {name}")
    model = WhisperModel(str(directory), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)

    def recognize(samples: object) -> str:
        segments, _ = model.transcribe(
            samples, language="he", temperature=0.0, condition_on_previous_text=False,
            beam_size=5, without_timestamps=True,
        )
        return normalize_display(" ".join(segment.text for segment in segments))

    return recognize


def corroborates(text: str, start: int, original: str, candidate: str, recognized: str) -> bool:
    """Require the proposed word between the same two Hebrew neighbors, without a competing reading."""
    if start < 0 or not text.startswith(original, start):
        return False
    left = comparison_text(text[:start]).split()
    right = comparison_text(text[start + len(original):]).split()
    old, new = comparison_text(original), comparison_text(candidate)
    if not left or not right or not all(re.fullmatch("[א-ת]+", word) for word in (left[-1], old, new, right[0])):
        return False
    # A substring of a larger word must not manufacture its own anchors.
    if comparison_text(text).split() != [*left, old, *right]:
        return False
    words = comparison_text(recognized).split()
    readings = {word for before, word, after in zip(words, words[1:], words[2:])
                if before == left[-1] and after == right[0]}
    return new != old and readings == {new}
