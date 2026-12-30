"""Build an optional local Hebrew reference corpus from the bundled Bible and notes."""

import argparse
import gzip
import html
import json
import re
import shutil
import sqlite3
import struct
import sys
import unicodedata
import zlib
from collections.abc import Iterator
from contextlib import closing
from itertools import groupby
from operator import itemgetter
from pathlib import Path
from tempfile import TemporaryDirectory

from .text import configure_output

SOURCE_ERRORS = (OSError, ValueError, TypeError, EOFError, sqlite3.Error, struct.error, zlib.error)
_APP = Path(__file__).resolve().parents[2] / "app" / "BibleOnSite"
# Match titles from this pack's own catalog, never unstable numeric IDs.
# Early Hebrew verse commentaries cover all three divisions of the Bible.
# Midrash and traditional expositors supply common homiletic phrases.
# Modern editions, translations and unspecified works are not selected.
_WORKS = {
    'רש"י', "אבן עזרא", 'רשב"ם', 'רמב"ן', 'רד"ק', "ספורנו", "בעל הטורים",
    "דעת זקנים", "מדרש תנחומא", "שפתי כהן", "נחלת יעקב", "לחם דמעה", "אור החיים",
}
_HEADER = struct.Struct("<4sI")
_RECORD = struct.Struct("<IIII")
# Hebrew points and cantillation disappear inside a word, as do acronym quotes.
# Separators, including maqaf and paseq, become word boundaries.
_MARKS = re.compile(r"""[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7"'׳״‘’“”]+""")


def _words(text: str) -> str:
    plain = html.unescape(re.sub(r"<[^>]*>", " ", text))
    unpointed = _MARKS.sub("", unicodedata.normalize("NFD", plain))
    return " ".join(re.findall("[א-ת]+", unpointed))


def _open(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)


def _chapter_labels(db: sqlite3.Connection) -> dict[int, str]:
    """Map global chapter IDs to local numbers, restarting at each book or part."""
    sections = db.execute("""
        SELECT b.name, a.letter, COALESCE(a.perek_from, b.perek_id_from),
               COALESCE(a.perek_to, b.perek_id_to)
        FROM tanah_sefer b LEFT JOIN tanah_additional a ON a.sefer_id = b.id
    """)
    labels = {}
    for name, letter, first, last in sections:
        if letter:
            # Ezra and Nehemiah are two named parts of one book in the pack.
            name = {"ע": "עזרא", "נ": "נחמיה"}.get(letter, f"{name} {letter}")
        for number, chapter in enumerate(range(first, last + 1), start=1):
            labels[chapter] = f"{name} {number}"
    return labels


def _verses(db: sqlite3.Connection) -> Iterator[tuple[str, str]]:
    labels = _chapter_labels(db)
    rows = db.execute("""
        SELECT s.perek_id, s.pasuk_id, v.value
        FROM tanah_pasuk_segment s JOIN tanah_pasuk_segment_value v USING (id)
        WHERE s.segment_type = 'qri'
        ORDER BY s.perek_id, s.pasuk_id, s.id
    """)
    for (chapter, number), verse in groupby(rows, itemgetter(0, 1)):
        if chapter not in labels:
            raise ValueError(f"No book for Tanakh chapter {chapter}")
        yield f"{labels[chapter]}:{number}", " ".join(row[2] for row in verse)


def _notes(db: sqlite3.Connection, works: set[str]) -> Iterator[tuple[str, int, int, str]]:
    """Read the same PNB1 chapter records as BibleOnSite/Helpers/PerushNoteBlob.cs."""
    row = db.execute("SELECT value FROM _metadata WHERE key='perush_catalog'").fetchone()
    catalog = json.loads(row[0]) if row else None
    if not isinstance(catalog, dict):
        raise TypeError("Missing or invalid commentary catalog in the notes pack")
    selected = {int(key): name for key, name in catalog.items() if name in works}
    for chapter, compressed in db.execute("SELECT perek_id, data FROM note_blob ORDER BY perek_id"):
        data = zlib.decompress(compressed)
        magic, count = _HEADER.unpack_from(data)
        if magic != b"PNB1":
            raise ValueError("Unsupported commentary record format")
        offset = _HEADER.size
        for _ in range(count):
            work, verse, _, size = _RECORD.unpack_from(data, offset)
            offset += _RECORD.size
            if size > len(data) - offset:
                raise ValueError("Invalid commentary record length")
            if work in selected:
                yield selected[work], chapter, verse, data[offset:offset + size].decode("utf-8")
            offset += size
        if offset != len(data):
            raise ValueError("Invalid commentary record length")


def _sources(staging: Path) -> tuple[Path, Path]:
    """Unpack only the commentary database matching the bundled Tanakh edition."""
    candidates = list((_APP / "Resources/Raw").glob("sefaria-dump-*.tanah_view.sqlite"))
    if len(candidates) != 1:
        raise ValueError("Expected exactly one Tanakh SQLite database under app/BibleOnSite/Resources/Raw")
    bible = candidates[0]
    version = bible.name.removesuffix(".tanah_view.sqlite")
    pack = _APP / "Platforms/Android/AssetPacks/perushim_notes" / f"{version}.perushim_notes.sqlite.gz"
    notes = staging / "notes.sqlite"
    with gzip.open(pack, "rb") as source, notes.open("wb") as target:
        shutil.copyfileobj(source, target)
    return bible, notes


def build(directory: Path) -> tuple[int, int]:
    """Stage the corpus and labeled verses together before publishing either file."""
    directory = directory.expanduser()
    directory.mkdir(parents=True, exist_ok=True)
    verse_count = note_count = 0
    with TemporaryDirectory(dir=directory) as tmp:
        bible, notes = _sources(Path(tmp))
        result = Path(tmp) / "references.txt"
        tanakh = Path(tmp) / "tanakh.tsv"
        with result.open("w", encoding="utf-8", newline="\n") as output:
            with closing(_open(bible)) as db, tanakh.open("w", encoding="utf-8", newline="\n") as labeled:
                for label, text in _verses(db):
                    words = _words(text)
                    if words:
                        output.write(f"verse\t{words}\n")
                        labeled.write(f"{label}\t{words}\n")
                        verse_count += 1
            if not verse_count:
                raise ValueError("No verse text in the selected corpus")
            with closing(_open(notes)) as db:
                for _, _, _, text in _notes(db, _WORKS):
                    words = _words(text)
                    if words:
                        output.write(f"commentary\t{words}\n")
                        note_count += 1
            if not note_count:
                raise ValueError("No commentary text in the selected corpus")
        tanakh.replace(directory / tanakh.name)
        result.replace(directory / result.name)
    return verse_count, note_count


def main(argv: list[str] | None = None) -> int:
    """Prepare reference text without opening a model or contacting a remote service."""
    configure_output()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lesson-models", required=True, type=Path, help="Local cache for references.txt")
    args = parser.parse_args(argv)
    try:
        verses, notes = build(args.lesson_models)
    except SOURCE_ERRORS as error:
        print(f"Could not build Hebrew references: {error}", file=sys.stderr)
        return 1
    print(f"Prepared references.txt with {verses} verses and {notes} commentary notes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
