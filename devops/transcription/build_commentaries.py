"""Build a local topic-search cache of classical Hebrew Tanakh commentaries."""

# Source: BibleOnSite's bundled Sefaria notes. The pack has no per-edition
# license metadata. Check each edition's terms before redistributing text.

import argparse
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from . import build_references as references
from .text import configure_output

# Add verse commentaries for broader topic coverage without including
# translations, modern editions or unknown titles from a future catalog.
_WORKS = references._WORKS | {
    "בכור שור", "העמק דבר", "חזקוני", "כלי יקר", 'מלבי"ם', "מצודת דוד", "מצודת ציון", 'רא"ש',
}


def _coordinates(bible: Path) -> dict[tuple[int, int], str]:
    """Use the same book divisions as tanakh.tsv and only real verse numbers."""
    with closing(references._open(bible)) as db:
        labels = references._chapter_labels(db)
        verses = db.execute("""
            SELECT DISTINCT perek_id, pasuk_id FROM tanah_pasuk_segment WHERE segment_type = 'qri'
        """)
        return {(chapter, verse): f"{labels[chapter]}:{verse}"
                for chapter, verse in verses if chapter in labels}


def build(directory: Path) -> int:
    """Preserve separate notes on a verse and publish only after a complete read."""
    topics = directory.expanduser() / "topics"
    topics.mkdir(parents=True, exist_ok=True)
    count = 0
    with TemporaryDirectory(dir=topics) as tmp:
        bible, notes = references._sources(Path(tmp))
        coordinates = _coordinates(bible)
        result = Path(tmp) / "commentaries.tsv"
        with closing(references._open(notes)) as db, result.open("w", encoding="utf-8", newline="\n") as output:
            for work, chapter, verse, text in references._notes(db, _WORKS):
                label = coordinates.get((chapter, verse))
                if label and (words := references._words(text)):
                    output.write(f"{work} על {label}\t{words}\n")
                    count += 1
        if not count:
            raise ValueError("No Hebrew commentary with a matching Tanakh verse")
        result.replace(topics / result.name)
    return count


def main(argv: list[str] | None = None) -> int:
    """Prepare the optional topic collection without writing the quotation corpus."""
    configure_output()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lesson-models", required=True, type=Path, help="Local cache for topics/commentaries.tsv")
    args = parser.parse_args(argv)
    try:
        count = build(args.lesson_models)
    except references.SOURCE_ERRORS as error:
        print(f"Could not build commentary topics: {error}", file=sys.stderr)
        return 1
    print(f"Prepared topics/commentaries.tsv with {count} notes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
