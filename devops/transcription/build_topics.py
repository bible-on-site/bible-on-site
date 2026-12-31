"""Prepare optional, independently selectable Hebrew sources for lesson topics."""

import argparse
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import partial
import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from urllib3.exceptions import HTTPError

from . import build_berurah
from .build_mishnah import REVISION, _fetch
from .build_references import _words
from .text import configure_output

_RAMBAM = "Wikisource Mishneh Torah"
_BERESHIT = "Wikisource Bereshit Rabbah"
_ORACH = "Arukh HaShulchan, Orach Chayim -- Wikisource"
_YOREH = "Arukh HaShulchan, Yoreh De'ah -- Wikisource"
_CHAPTER_88 = tuple(range(503182, 503189))
_CHAPTER_88_SHA256 = "1d38485ce14fd6dff10d12baa3a270ba745f8d52fccac8932e587b03c36253b9"
_ATTRIBUTION = (
    "Hebrew Wikisource contributors (https://he.wikisource.org/wiki/משנה_תורה, "
    "https://he.wikisource.org/wiki/בראשית_רבה, https://he.wikisource.org/wiki/משנה_ברורה "
    "and https://he.wikisource.org/wiki/ערוך_השולחן), directly and via "
    "https://github.com/Sefaria/Sefaria-Export-Archive. Their editions retain CC BY-SA "
    "(https://creativecommons.org/licenses/by-sa/4.0/). Other selected editions are public domain. "
    "The conversion adds references and keeps unpointed Hebrew words without markup or punctuation."
)
_PARTS = {
    "": "", "Petichta": "פתיחתא", "Introduction": "הקדמה", "Introduction to the Laws of Shabbat": "הקדמה להלכות שבת",
    "Orach Chaim": "אורח חיים", "Yoreh De'ah": "יורה דעה", "Even HaEzer": "אבן העזר",
    "Choshen Mishpat": "חושן משפט", "Seder HaGet": "סדר הגט",
    "Seder Halitzah": "סדר חליצה", "Seder Chalitza": "סדר חליצה",
}
_BOOKS = {
    "Introduction": ("Negative Mitzvot", "Overview of Mishneh Torah Contents", "Positive Mitzvot",
                     "Transmission of the Oral Law"),
    "Sefer Ahavah": ("Blessings", "Circumcision", "Fringes", "Prayer and the Priestly Blessing",
                     "Reading the Shema", "Tefillin, Mezuzah and the Torah Scroll", "The Order of Prayer"),
    "Sefer Avodah": ("Admission into the Sanctuary", "Daily Offerings and Additional Offerings",
                     "Sacrifices Rendered Unfit", "Sacrificial Procedure", "Service on the Day of Atonement",
                     "The Chosen Temple", "Things Forbidden on the Altar", "Trespass",
                     "Vessels of the Sanctuary and Those who Serve Therein"),
    "Sefer Haflaah": ("Appraisals and Devoted Property", "Nazariteship", "Oaths", "Vows"),
    "Sefer Kedushah": ("Forbidden Foods", "Forbidden Intercourse", "Ritual Slaughter"),
    "Sefer Kinyan": ("Agents and Partners", "Neighbors", "Ownerless Property and Gifts", "Sales", "Slaves"),
    "Sefer Korbanot": ("Festival Offering", "Firstlings", "Offerings for Those with Incomplete Atonement",
                       "Offerings for Unintentional Transgressions", "Paschal Offering", "Substitution"),
    "Sefer Madda": ("Foreign Worship and Customs of the Nations", "Foundations of the Torah",
                    "Human Dispositions", "Repentance", "Torah Study"),
    "Sefer Mishpatim": ("Borrowing and Deposit", "Creditor and Debtor", "Hiring", "Inheritances",
                        "Plaintiff and Defendant"),
    "Sefer Nashim": ("Divorce", "Levirate Marriage and Release", "Marriage", "Virgin Maiden",
                     "Woman Suspected of Infidelity"),
    "Sefer Nezikim": ("Damages to Property", "Murderer and the Preservation of Life",
                      "One Who Injures a Person or Property", "Robbery and Lost Property", "Theft"),
    "Sefer Shoftim": ("Kings and Wars", "Mourning", "Rebels", "Testimony",
                      "The Sanhedrin and the Penalties within their Jurisdiction"),
    "Sefer Taharah": ("Defilement by Leprosy", "Defilement by a Corpse", "Defilement of Foods",
                      "Immersion Pools", "Other Sources of Defilement", "Red Heifer",
                      "Those Who Defile Bed or Seat", "Vessels"),
    "Sefer Zemanim": ("Eruvin", "Fasts", "Leavened and Unleavened Bread", "Rest on a Holiday",
                      "Rest on the Tenth of Tishrei", "Sabbath", "Sanctification of the New Month",
                      "Scroll of Esther and Hanukkah", "Sheqel Dues", "Shofar, Sukkah and Lulav"),
    "Sefer Zeraim": ("Diverse Species", "First Fruits and other Gifts to Priests Outside the Sanctuary",
                     "Gifts to the Poor", "Heave Offerings", "Sabbatical Year and the Jubilee",
                     "Second Tithes and Fourth Year's Fruit", "Tithes"),
}


_Rows = dict[tuple[str, tuple[int, ...]], str]


def _bereshit_88() -> _Rows:
    """Fill the one chapter absent from both licensed Bereshit Rabbah archive editions."""
    pages = build_berurah.revisions(_CHAPTER_88)
    texts = [pages[key] for key in _CHAPTER_88]
    if hashlib.sha256("".join(texts).encode()).hexdigest() != _CHAPTER_88_SHA256:
        raise ValueError("Unexpected Bereshit Rabbah chapter 88 checksum")
    # Each pinned revision has navigation templates and a paragraph letter before the tab.
    return {("בראשית רבה", (88, i)): _words(text.partition("\t")[2]) for i, text in enumerate(texts, 1)}


@dataclass(frozen=True)
class _Source:
    """Pinned archive metadata for one independently usable topic file."""

    count: int
    sha256: str
    max_mib: int
    editions: dict[str, str]
    supplement: Callable[[], _Rows] | None = None


def _paths(root: str, books: Iterable[tuple[str, str]]) -> dict[str, str]:
    """Archive filenames omit colons that appear in the printed edition names."""
    return {f"json/{root}/{title}/Hebrew/{version.replace(':', '')}.json": version for title, version in books}


# Hash the raw JSON bodies in sorted unescaped path order, independently per file.
_SOURCES = {
    "mishneh-torah": _Source(
        15860, "a29b461b1d111509e54f374dda07c57a2efd4f83447e30e3ce94e83af1289756", 1,
        _paths("Halakhah/Mishneh Torah", (
            (f"{part}/Mishneh Torah, {book}", _RAMBAM) for part, books in _BOOKS.items() for book in books
        )),
    ),
    "shulchan-arukh": _Source(
        13552, "69ab6ccae69362e5c79324c2d5c4231415616fe51d66d61dca8823d5886cbf13", 6,
        _paths("Halakhah/Shulchan Arukh", (
            ("Shulchan Arukh, Orach Chayim", "Maginei Eretz: Shulchan Aruch Orach Chaim, Lemberg, 1893"),
            ("Shulchan Arukh, Yoreh De'ah", "Ashlei Ravrevei: Shulchan Aruch Yoreh Deah, Lemberg, 1888"),
            ("Shulchan Arukh, Even HaEzer", "Apei Ravrevei: Shulchan Aruch Even HaEzer, Lemberg, 1886"),
            ("Shulchan Arukh, Choshen Mishpat", "Shulhan Arukh, Hoshen ha-Mishpat, Lemberg, 1898"),
        )),
    ),
    "mishnah-berurah": _Source(
        17324, "709181f4a5493ea89b9df256609f4e026c3920be4543eaf7b7ebbe20e642ae53", 5,
        _paths("Halakhah/Shulchan Arukh/Commentary/Mishnah Berurah", [("Mishnah Berurah", "On Your Way")]),
        build_berurah.supplement,
    ),
    "arukh-hashulchan": _Source(
        25264, "cdc0db3b7ee2a4d8bbf7c26f2490f3ae7f54a3dd5b70e7ccb4910c71bf569e21", 12,
        _paths("Halakhah", (("Arukh HaShulchan", version) for version in (
            "Aruch HaShulchan, Choshen Mishpat. Vilna 1923-29", "Aruch HaShulchan, Vilna 1923-29", _ORACH, _YOREH,
        ))),
    ),
    "midrash-rabbah": _Source(
        2622, "dd5ba2dfdb0afd3e8220851b6c5fb47dd58888185f68b87b91fd738160219a55", 2,
        _paths("Midrash/Aggadah/Midrash Rabbah", (
            ("Bereshit Rabbah", _BERESHIT),
            *((f"{name} Rabbah", f"Daat {name} Rabbah") for name in ("Bereshit", "Shemot", "Vayikra")),
            *((f"{name} Rabbah", "Midrash Rabbah -- TE") for name in ("Eikhah", "Kohelet", "Ruth", "Shir HaShirim")),
        )),
        _bereshit_88,
    ),
}


def _entries(title: str, node: object, numbers: tuple[int, ...] = ()) -> Iterator[tuple[str, tuple[int, ...], str]]:
    """Retain named appendices and count empty slots when assigning coordinates."""
    if isinstance(node, dict):
        for part, child in node.items():
            yield from _entries(f"{title} {_PARTS[part]}".rstrip(), child, numbers)
    elif isinstance(node, list):
        for number, child in enumerate(node, 1):
            yield from _entries(title, child, (*numbers, number))
    elif isinstance(node, str) and numbers:
        if words := _words(node):
            yield title, numbers, words
    else:
        raise ValueError(f"Unexpected structure in {title}")


def _rows(
    data: bytes, edition: str, existing: Iterable[tuple[str, tuple[int, ...]]] = (),
) -> Iterator[tuple[str, tuple[int, ...], str]]:
    """Use supplementary editions only for chapters missing from the primary source."""
    book = json.loads(data)
    license_name = "CC-BY-SA" if edition in {_RAMBAM, _ORACH, _YOREH, _BERESHIT} else "Public Domain"
    if book.get("language") != "he" or book.get("license") != license_name or book.get("versionTitle") != edition:
        raise ValueError(f"Expected the {license_name} Hebrew edition of {edition}")
    text = book["text"]
    title = _words(book["heTitle"])
    if edition in {_ORACH, _YOREH}:
        # The Orach Chayim file also contains stray copies of Yoreh De'ah.
        part = "Orach Chaim" if edition == _ORACH else "Yoreh De'ah"
        title = f"{title} {_PARTS[part]}"
        text = text[part]
    if edition in {_YOREH, _BERESHIT}:
        # Vilna and Daat sort first. Fill absent chapters without mixing paragraph numbering.
        covered = {numbers[0] for name, numbers in existing if name == title}
        text = [[] if i in covered else chapter for i, chapter in enumerate(text, 1)]
    yield from _entries(title, text)


def _write(target: Path, source: _Source) -> None:
    paths = sorted(source.editions)
    fetch = partial(_fetch, max_bytes=source.max_mib * 1024 * 1024)
    with ThreadPoolExecutor(max_workers=6) as pool:
        books = list(pool.map(fetch, paths))
    digest = hashlib.sha256()
    for book in books:
        digest.update(book)
    if digest.hexdigest() != source.sha256:
        raise ValueError(f"Unexpected {target.stem} archive checksum")
    rows: _Rows = {}
    for path, book in zip(paths, books, strict=True):
        for title, numbers, text in _rows(book, source.editions[path], rows):
            if not title or (title, numbers) in rows:
                raise ValueError(f"Missing or repeated citation in {target.stem}")
            rows[title, numbers] = text
    if source.supplement:
        extra = source.supplement()
        if rows.keys() & extra.keys() or not all(extra.values()):
            raise ValueError(f"Repeated citation or empty supplement in {target.stem}")
        rows.update(extra)
    if len(rows) != source.count:
        raise ValueError(f"Expected {source.count} rows in {target.stem}, found {len(rows)}")
    with target.open("w", encoding="utf-8", newline="\n") as output:
        for (title, numbers), text in sorted(rows.items()):
            coordinate = ":".join(map(str, numbers))
            output.write(f"{title} {coordinate}\t{text}\n")


def build(directory: Path, sources: Iterable[str] | None = None) -> dict[str, int]:
    """Validate every requested edition before replacing any local topic file."""
    chosen = {name: _SOURCES[name] for name in (_SOURCES if sources is None else sources)}
    topics = directory.expanduser() / "topics"
    topics.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=topics) as tmp:
        for name, source in chosen.items():
            _write(Path(tmp) / f"{name}.tsv", source)
        for name in chosen:
            (Path(tmp) / f"{name}.tsv").replace(topics / f"{name}.tsv")
    return {name: source.count for name, source in chosen.items()}


def main(argv: list[str] | None = None) -> int:
    """Fetch only explicitly requested sources, or all five by default."""
    configure_output()
    parser = argparse.ArgumentParser(description=__doc__, epilog=_ATTRIBUTION)
    parser.add_argument("--lesson-models", required=True, type=Path, help="Local cache containing topics/")
    parser.add_argument("--source", choices=sorted(_SOURCES), action="append", help="Repeat to select several sources")
    args = parser.parse_args(argv)
    try:
        counts = build(args.lesson_models, args.source)
    except (OSError, ValueError, KeyError, HTTPError) as error:
        print(f"Could not build topic references: {error}", file=sys.stderr)
        return 1
    for name, count in counts.items():
        extra = " and Hebrew Wikisource" if _SOURCES[name].supplement else ""
        print(f"Prepared topics/{name}.tsv with {count} entries from Sefaria archive {REVISION}{extra}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
