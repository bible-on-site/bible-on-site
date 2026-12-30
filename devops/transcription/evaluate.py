"""Measure word error rates against private, human-reviewed lesson excerpts."""

import argparse
from itertools import pairwise
import json
from pathlib import Path
import sys

from .text import comparison_text


_COUNTS = ("substitutions", "insertions", "deletions")


def _integer(value: object) -> bool:
    """Reject JSON booleans even though Python considers them integers."""
    return isinstance(value, int) and not isinstance(value, bool)


def _rows(manifest: dict, section: str, field: str) -> list[dict]:
    """Read speech only, excluding speaker names, article markup and metadata."""
    block = manifest.get(section)
    rows = block.get(field) if isinstance(block, dict) else None
    if not isinstance(rows, list) or not rows or any(
        not isinstance(row, dict) or not isinstance(row.get("text"), str) for row in rows
    ):
        raise ValueError(f"Expected a nonempty {section}.{field} list with string text")
    if not any(comparison_text(row["text"]) for row in rows):
        raise ValueError(f"Expected speech in {section}.{field}")
    return rows


def _speech(manifest: dict) -> tuple[list[str], list[str]]:
    """Group consecutive speaker fragments by the original ASR segment index."""
    version = manifest.get("schema_version") if isinstance(manifest, dict) else None
    if not _integer(version) or version != 1:
        raise ValueError("Expected a schema_version 1 lesson manifest")
    raw = [row["text"] for row in _rows(manifest, "transcription", "segments")]
    parts: list[list[str]] = [[] for _ in raw]
    previous = 0
    for passage in _rows(manifest, "lesson", "passages"):
        index = passage.get("index")
        if not _integer(index) or not previous <= index < len(raw):
            raise ValueError("Lesson passage indices must be in range and in segment order")
        parts[index].append(passage["text"])
        previous = index
    return raw, [" ".join(fragments) for fragments in parts]


def _ranges(reviewed: list, size: int) -> list[tuple[int, int, str]]:
    """Validate zero-based, half-open ranges before any scoring takes place."""
    if not isinstance(reviewed, list) or not reviewed:
        raise ValueError("Provide a nonempty list of reviewed excerpts")
    ranges = []
    for row in reviewed:
        if not isinstance(row, dict) or not isinstance(row.get("text"), str):
            raise ValueError("Each review must contain start, stop and text")
        start, stop = row.get("start"), row.get("stop")
        if not _integer(start) or not _integer(stop) or not 0 <= start < stop <= size:
            raise ValueError("Expected integer segment indices with 0 <= start < stop <= segment count")
        reference = comparison_text(row["text"])
        if not reference:
            raise ValueError("Each reviewed excerpt must contain reference words")
        ranges.append((start, stop, reference))
    ranges.sort()
    if any(left[1] > right[0] for left, right in pairwise(ranges)):
        raise ValueError("Reviewed excerpt ranges must not overlap")
    return ranges


def _total(excerpts: list[dict], side: str, words: int) -> dict:
    """Pool error counts without aligning words across excerpt boundaries."""
    counts = {key: sum(row[side][key] for row in excerpts) for key in _COUNTS}
    return {"wer": sum(counts.values()) / words, **counts}


def evaluate(manifest: dict, reviewed: list) -> dict:
    """Report only the reviewed ranges, reference word counts and error metrics."""
    raw, lesson = _speech(manifest)
    ranges = _ranges(reviewed, len(raw))
    try:
        from jiwer import process_words
    except ImportError as error:
        raise RuntimeError("Install jiwer from requirements-lesson.txt to evaluate transcripts") from error
    excerpts = []
    for start, stop, reference in ranges:
        row: dict = {"start": start, "stop": stop, "reference_words": len(reference.split())}
        for side, speech in (("raw", raw), ("lesson", lesson)):
            result = process_words(reference, comparison_text(" ".join(speech[start:stop])))
            row[side] = {"wer": result.wer, **{key: getattr(result, key) for key in _COUNTS}}
        row["regressed"] = row["lesson"]["wer"] > row["raw"]["wer"]
        excerpts.append(row)
    words = sum(row["reference_words"] for row in excerpts)
    return {
        "reference_words": words,
        "raw": _total(excerpts, "raw", words),
        "lesson": _total(excerpts, "lesson", words),
        "regressions": sum(row["regressed"] for row in excerpts),
        "excerpts": excerpts,
    }


def _read(path: Path, role: str):
    """Keep private filenames and document contents out of diagnostics."""
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise ValueError(f"Could not read {role} as UTF-8 JSON") from error


def main(argv: list[str] | None = None) -> int:
    """Print a text-free JSON report and optionally fail on any worse excerpt."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="Refined transcript.json with raw segments and lesson passages")
    parser.add_argument("reviewed", type=Path, help="JSON list of start (zero-based), stop (exclusive) and text")
    parser.add_argument("--fail-on-regression", action="store_true", help="Exit 2 if any excerpt's WER increases")
    args = parser.parse_args(argv)
    try:
        report = evaluate(_read(args.manifest, "manifest"), _read(args.reviewed, "reviewed excerpts"))
    except (ValueError, RuntimeError) as error:
        print(f"Evaluation failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(report, allow_nan=False, indent=2))
    return 2 if args.fail_on_regression and report["regressions"] else 0


if __name__ == "__main__":
    sys.exit(main())
