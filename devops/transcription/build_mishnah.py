"""Download Sefaria's public-domain Vilna Mishnah into a local Hebrew reference index."""

import argparse
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
import hashlib
import html
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
import unicodedata
from urllib.parse import quote

from urllib3 import HTTPSConnectionPool
from urllib3.exceptions import HTTPError

from .text import configure_output, strip_direction_controls

# https://github.com/Sefaria/Sefaria-Export-Archive
# Use the named public-domain edition, never merged text from other editions.
REVISION = "3f1013631fdfe452e953a93a2c5f921319e394ed"
EDITION = "Mishnah, ed. Romm, Vilna 1913"
# SHA-256 of the concatenated raw JSON bodies in sorted, unescaped archive-path order.
SHA256 = "7dbcd879a3f0aec137783a496ddcffb0a2d80021f96035ad250d633c3d6b631b"
_ORDERS = {
    "Kodashim": ("Arakhin", "Bekhorot", "Chullin", "Keritot", "Kinnim", "Meilah", "Menachot",
                 "Middot", "Tamid", "Temurah", "Zevachim"),
    "Moed": ("Beitzah", "Chagigah", "Eruvin", "Megillah", "Moed Katan", "Pesachim", "Rosh Hashanah",
             "Shabbat", "Shekalim", "Sukkah", "Ta'anit", "Yoma"),
    "Nashim": ("Gittin", "Ketubot", "Kiddushin", "Nazir", "Nedarim", "Sotah", "Yevamot"),
    "Nezikin": ("Avodah Zarah", "Bava Batra", "Bava Kamma", "Bava Metzia", "Eduyot", "Horayot",
                "Makkot", "Sanhedrin", "Shevuot", "Pirkei Avot"),
    "Tahorot": ("Kelim", "Makhshirin", "Mikvaot", "Negaim", "Niddah", "Oholot", "Oktzin", "Parah",
                "Tahorot", "Tevul Yom", "Yadayim", "Zavim"),
    "Zeraim": ("Berakhot", "Bikkurim", "Challah", "Demai", "Kilayim", "Maaser Sheni", "Maasrot",
               "Orlah", "Peah", "Sheviit", "Terumot"),
}
_MAX_BYTES = 512 * 1024
_MARKS = re.compile(r"[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]")


def _paths() -> Iterator[str]:
    for order, tractates in _ORDERS.items():
        for name in tractates:
            title = name if name == "Pirkei Avot" else f"Mishnah {name}"
            yield f"json/Mishnah/Seder {order}/{title}/Hebrew/{EDITION}.json"


def _fetch(path: str, max_bytes: int = _MAX_BYTES) -> bytes:
    """Fetch only public archive data from the pinned host, without redirects."""
    with HTTPSConnectionPool("raw.githubusercontent.com", timeout=30) as client:
        with client.request(
            "GET", f"/Sefaria/Sefaria-Export-Archive/{REVISION}/{quote(path)}",
            redirect=False, retries=False, preload_content=False, decode_content=False,
        ) as response:
            if response.status != 200:
                raise ValueError(f"Archive returned HTTP {response.status} for {path}")
            data = response.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ValueError(f"Oversized archive response for {path}")
    return data


def _rows(data: bytes) -> Iterator[str]:
    """Preserve printed spelling and punctuation while removing markup and vocalization."""
    book = json.loads(data)
    if book["license"] != "Public Domain" or book["language"] != "he" or book["versionTitle"] != EDITION:
        raise ValueError("Expected the public-domain Hebrew Vilna edition")
    title = book["heTitle"].removeprefix("משנה ")
    for chapter, entries in enumerate(book["text"], 1):
        for index, entry in enumerate(entries, 1):
            text = strip_direction_controls(html.unescape(re.sub(r"<[^>]*>", " ", entry)))
            text = " ".join(_MARKS.sub("", unicodedata.normalize("NFD", text)).split())
            if not re.search("[א-ת]", text):
                raise ValueError(f"No Hebrew text in {title} {chapter}:{index}")
            yield f"{title} {chapter}:{index}\t{text}\n"


def build(directory: Path) -> int:
    """Validate the complete edition before atomically replacing the local index."""
    with ThreadPoolExecutor(max_workers=6) as pool:
        books = list(pool.map(_fetch, sorted(_paths())))
    if hashlib.sha256(b"".join(books)).hexdigest() != SHA256:
        raise ValueError("Unexpected Mishnah archive checksum")
    directory = directory.expanduser()
    directory.mkdir(parents=True, exist_ok=True)
    count = 0
    with TemporaryDirectory(dir=directory) as tmp:
        result = Path(tmp) / "mishnah.tsv"
        with result.open("w", encoding="utf-8", newline="\n") as target:
            for book in books:
                for row in _rows(book):
                    target.write(row)
                    count += 1
        result.replace(directory / result.name)
    return count


def main(argv: list[str] | None = None) -> int:
    """Populate the cache only when the operator explicitly requests this download."""
    configure_output()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lesson-models", required=True, type=Path, help="Local cache for mishnah.tsv")
    args = parser.parse_args(argv)
    try:
        count = build(args.lesson_models)
    except (OSError, ValueError, HTTPError) as error:
        print(f"Could not build Mishnah references: {error}", file=sys.stderr)
        return 1
    print(f"Prepared mishnah.tsv with {count} entries.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
