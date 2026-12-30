"""Download the Hebrew and Aramaic Wikisource Talmud Bavli for local quotation matching."""

import argparse
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from functools import partial
import hashlib
import html
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
import unicodedata

from urllib3.exceptions import HTTPError

from .build_mishnah import REVISION, _fetch, _MARKS
from .text import configure_output, strip_direction_controls

EDITION = "Wikisource Talmud Bavli"
_ATTRIBUTION = (
    "The Vilna text is by Hebrew Wikisource contributors (https://he.wikisource.org/wiki/תלמוד_בבלי), "
    "via the Sefaria export (https://github.com/Sefaria/Sefaria-Export-Archive). Sefaria credits "
    "Koren Publishers for segmentation based on the punctuation of the Steinsaltz Koren Gemara. "
    "The normalized TSV retains CC BY-SA (https://creativecommons.org/licenses/by-sa/4.0/). "
    "This conversion adds line references, removes HTML, direction controls and vowel marks, "
    "and collapses whitespace without changing the source segment boundaries."
)
# SHA-256 of all 37 raw JSON responses concatenated in sorted unescaped path order.
SHA256 = "b67d14294a3cbe3d37a30f94b752ab7dead50bbb0ae8c760687eb91e04203ffc"
_MAX_BYTES = 2 * 1024 * 1024
_ORDERS = {
    "Kodashim": ("Arakhin", "Bekhorot", "Chullin", "Keritot", "Meilah", "Menachot", "Tamid", "Temurah", "Zevachim"),
    "Moed": ("Beitzah", "Chagigah", "Eruvin", "Megillah", "Moed Katan", "Pesachim", "Rosh Hashanah",
             "Shabbat", "Sukkah", "Taanit", "Yoma"),
    "Nashim": ("Gittin", "Ketubot", "Kiddushin", "Nazir", "Nedarim", "Sotah", "Yevamot"),
    "Nezikin": ("Avodah Zarah", "Bava Batra", "Bava Kamma", "Bava Metzia", "Horayot", "Makkot", "Sanhedrin", "Shevuot"),
    "Tahorot": ("Niddah",),
    "Zeraim": ("Berakhot",),
}


def _paths() -> Iterator[str]:
    for order, tractates in _ORDERS.items():
        for name in tractates:
            yield f"json/Talmud/Bavli/Seder {order}/{name}/Hebrew/{EDITION}.json"


def _rows(data: bytes) -> Iterator[str]:
    """Count empty sides toward daf numbering and restart line numbers on each side."""
    book = json.loads(data)
    if book.get("license") != "CC-BY-SA" or book.get("language") != "he" or book.get("versionTitle") != EDITION:
        raise ValueError("Expected the CC-BY-SA Hebrew Wikisource Talmud Bavli edition")
    for side, entries in enumerate(book["text"]):
        daf = f"{side // 2 + 1}{'ab'[side % 2]}"
        for line, entry in enumerate(entries, 1):
            reference = f"{book['heTitle']} {daf}:{line}"
            text = strip_direction_controls(html.unescape(re.sub(r"<[^>]*>", " ", entry)))
            text = " ".join(_MARKS.sub("", unicodedata.normalize("NFD", text)).split())
            if not re.search("[א-ת]", text):
                raise ValueError(f"No Hebrew or Aramaic text in {reference}")
            yield f"{reference}\t{text}\n"


def build(directory: Path) -> int:
    """Verify the entire pinned archive before publishing a complete local index."""
    with ThreadPoolExecutor(max_workers=6) as pool:
        books = list(pool.map(partial(_fetch, max_bytes=_MAX_BYTES), sorted(_paths())))
    digest = hashlib.sha256()
    for book in books:
        digest.update(book)
    if digest.hexdigest() != SHA256:
        raise ValueError("Unexpected Bavli archive checksum")
    directory = directory.expanduser()
    directory.mkdir(parents=True, exist_ok=True)
    count = 0
    with TemporaryDirectory(dir=directory) as tmp:
        result = Path(tmp) / "bavli.tsv"
        with result.open("w", encoding="utf-8", newline="\n") as target:
            for book in books:
                for row in _rows(book):
                    target.write(row)
                    count += 1
        result.replace(directory / result.name)
    return count


def main(argv: list[str] | None = None) -> int:
    """Run the optional public archive download separately from transcription."""
    configure_output()
    parser = argparse.ArgumentParser(description=__doc__, epilog=_ATTRIBUTION)
    parser.add_argument("--lesson-models", required=True, type=Path, help="Local cache for bavli.tsv")
    args = parser.parse_args(argv)
    try:
        count = build(args.lesson_models)
    except (OSError, ValueError, HTTPError) as error:
        print(f"Could not build Bavli references: {error}", file=sys.stderr)
        return 1
    print(f"Prepared bavli.tsv with {count} entries from {EDITION} (CC BY-SA), Sefaria archive {REVISION}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
