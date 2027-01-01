"""Compile the niqqud engine's readings into position-only reader instructions."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "web/bible-on-site/src/data/db/sefaria-dump-5784-sivan-4.tanah_view.json"
DEFAULT = ROOT / "web/shared/niqqud/reading.json"
CLUSTER = re.compile(r"([א-ת])([\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u034f\u200c\u200d]*)")
FEATURES = {None: 0, "ss04": 1, "ss05": 2, "ss06": 4}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def token(raw, original, pointed, flags):
    """Leave letters, word separators and all matching marks in the source."""
    require(raw.startswith(original) and raw[len(original):] in ("", "־", "׃", " ׀"),
            f"Unexpected segment boundary in {raw}")
    before, after = CLUSTER.findall(original), CLUSTER.findall(pointed)
    for word, parts in ((original, before), (pointed, after)):
        require(word and "".join(a+b for a, b in parts) == word, f"Unexpected mark in {word}")
    require(len(before) == len(after) == len(flags) <= 26, f"Word length mismatch in {raw}")
    edits = []
    for i, ((a, old), (b, new)) in enumerate(zip(before, after, strict=True)):
        require(a == b, f"Spelling change in {raw}")
        if old != new:
            edits.append(chr(65+i) + new)
    mask = "".join(str(value) for value in flags).rstrip("0")
    if not (edits or mask):
        return ""
    # A cheap stale-coordinate guard. The full corpus also has a SHA-256.
    guard = 0
    for char in raw:
        guard = (31 * guard + ord(char)) & 65535
    return f"{guard:04x}" + mask + ("@" + "".join(edits) if edits else "")


def project(word):
    """Use ordinary points for every font, including the stress copy of pashta."""
    clusters = CLUSTER.findall(word["pointed"])
    flags = [0] * len(clusters)
    for finding in word["findings"]:
        index = finding["letter"] - 1
        require(0 <= index < len(flags), "Feature outside word")
        flags[index] |= FEATURES[finding.get("legacy_split_feature")]
        if finding["kind"] == "pashta_milel":
            base, marks = clusters[index]
            clusters[index] = (base, marks.replace("֙", "֨"))
    pointed = "".join(a+b for a, b in clusters)
    require(len(pointed) == len(word["pointed"]), "Unexpected display code point")
    return pointed, flags


def compile_reading(books, rows):
    """Read the engine's reference then audit from one JSONL stream, each ending with a summary."""
    rows = iter(rows)
    readings = {}
    source = None
    for row in rows:
        if "summary" in row:
            source = row["source"]
            require(len(readings) == row["summary"]["verses"], "Incomplete reference")
            break
        require(row["id"] not in readings, "Duplicate reference")
        readings[row["id"]] = [project(w) for w in row["result"]["reading"]["words"]]
    require(source and "letteris" in source, "Missing edition attribution")
    chapters = [ch for book in books for part in book.get("additionals", [book])
                for ch in part["perakim"]]
    index, counts, digest = [], Counter(), sha256()
    for pid, chapter in enumerate(chapters, 1):
        require(pid == chapter["perekId"], f"Unexpected chapter {pid}")
        verses = []
        for number, verse in enumerate(chapter["pesukim"], 1):
            row = next(rows, None)
            require(row and "alignment" in row, "Incomplete audit")
            require((row["perek"], row["pasuk"]) == (pid, number), "Unexpected verse order")
            aligned = row["alignment"] == "aligned"
            counts[row["alignment"]] += 1
            words = row["result"]["reading"]["words"]
            # Use exactly the reviewed reader on aligned verses. In a mismatch
            # analyze only the local points, without guessing which words moved.
            projected = readings.pop(row["id"]) if aligned else map(project, words)
            spoken = [(i, seg["value"]) for i, seg in enumerate(verse["segments"], 1)
                      if seg["type"] == "qri"]
            tokens = [""] * len(verse["segments"])
            for (i, raw), word, (pointed, flags) in zip(spoken, words, projected, strict=True):
                require(i == word["segment"], "Changed recitation coordinate")
                digest.update(f"{pid}:{number}:{i}:{raw}\n".encode())
                original = word["original"]
                tokens[i-1] = token(raw, original, pointed, flags)
                counts["words"] += 1
                counts["changed"] += original != pointed
                counts["styled"] += bool(any(flags))
            verses.append(".".join(tokens).rstrip("."))
        index.append(verses)
    tail = next(rows, None)
    require(tail and "summary" in tail, "Incomplete audit")
    require(tail["source"] == source and next(rows, None) is None, "Mismatched source")
    require(sum(map(len, index)) == tail["summary"]["verses"], "Incomplete audit")
    return {"version": 1, "source": source, "qriSha256": digest.hexdigest(),
            "chapters": index}, counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    books = json.loads(SOURCE.read_bytes())
    result, counts = compile_reading(books, (json.loads(line) for line in sys.stdin.buffer))
    require(len(result["chapters"]) == 929, "Incomplete Tanakh")
    # Keep line sizes bounded to make a local correction easy to review.
    data = (json.dumps(result, ensure_ascii=False, indent=1) + "\n").encode()
    if args.check:
        require(DEFAULT.read_bytes() == data, "Reader instructions are stale")
    else:
        DEFAULT.parent.mkdir(parents=True, exist_ok=True)
        DEFAULT.write_bytes(data)
    print(dict(counts), len(data), "bytes")


if __name__ == "__main__":
    main()
