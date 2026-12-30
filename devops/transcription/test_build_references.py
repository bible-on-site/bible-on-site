"""Exercise real read-only SQLite retrieval and the compressed PNB1 note format."""

import gzip
import json
import runpy
import sqlite3
import struct
import sys
import unittest
import zlib
from contextlib import closing, redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from devops.transcription import build_references as references


def _chapter(*notes):
    """Encode miniature independent note records in the reader's on-disk format."""
    records = [struct.pack("<4sI", b"PNB1", len(notes))]
    for index, (work, content) in enumerate(notes):
        raw = content.encode("utf-8")
        records.extend([struct.pack("<IIII", work, 12, index, len(raw)), raw])
    return b"".join(records)


class BuildReferencesTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(references, "_APP", root))
        self.models = root / "cache"
        self.output = self.models / "references.txt"
        self.tanakh = self.models / "tanakh.tsv"
        self.bible = root / "Resources/Raw/sefaria-dump-test.tanah_view.sqlite"
        self.pack = root / "Platforms/Android/AssetPacks/perushim_notes/sefaria-dump-test.perushim_notes.sqlite.gz"
        self.bible.parent.mkdir(parents=True)
        self.pack.parent.mkdir(parents=True)
        with closing(sqlite3.connect(self.bible)) as db:
            db.executescript("""
                CREATE TABLE tanah_sefer (id INTEGER, name TEXT, perek_id_from INTEGER, perek_id_to INTEGER);
                CREATE TABLE tanah_additional (sefer_id INTEGER, letter TEXT, perek_from INTEGER, perek_to INTEGER);
                INSERT INTO tanah_sefer VALUES (1,'בראשית',1,50);
                CREATE TABLE tanah_pasuk_segment (id INTEGER, perek_id INTEGER, pasuk_id INTEGER, segment_type TEXT);
                CREATE TABLE tanah_pasuk_segment_value (id INTEGER, value TEXT);
                INSERT INTO tanah_pasuk_segment VALUES (5,2,1,'qri'),(4,1,2,'qri'),(2,1,1,'ktiv'),
                                                       (3,1,1,'qri'),(6,2,1,'ptuha'),(1,1,1,'qri');
                INSERT INTO tanah_pasuk_segment_value VALUES (1,'בְּרֵאשִׁ֖ית ׀'),(2,'כתיב'),(3,'בָּרָ֣א'),
                                                             (4,'וְהָאָ֗רֶץ'),(5,'וְכָל־צְבָאָֽם׃'),(6,'פ');
            """)

    def write_notes(self, *chapters, catalog=True):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript("""
                CREATE TABLE _metadata (key TEXT, value TEXT);
                CREATE TABLE note_blob (perek_id INTEGER, data BLOB);
            """)
            if catalog:
                names = {550: 'רש"י', 85: "פירוש מודרני", 71: "נחלת יעקב"}
                db.execute("INSERT INTO _metadata VALUES ('perush_catalog',?)", (json.dumps(names),))
            for index, chapter in reversed(list(enumerate(chapters, start=1))):
                db.execute("INSERT INTO note_blob VALUES (?,?)", (index, zlib.compress(chapter)))
            db.commit()
            self.pack.write_bytes(gzip.compress(db.serialize()))

    def test_qri_and_selected_commentaries_are_ordered_and_normalized_once(self):
        self.write_notes(
            _chapter((550, "<b>חֲזַ״ל</b> &quot;אמרו&quot;"), (85, "לא נכלל"), (550, "123 !")),
            _chapter((71, "עבירות שאדם דש בעקביו.")),
        )
        with redirect_stdout(StringIO()) as out:
            status = references.main(["--lesson-models", str(self.models)])
        self.assertEqual(status, 0)
        self.assertIn("3 verses and 2 commentary notes", out.getvalue())
        expected = ("verse\tבראשית ברא\nverse\tוהארץ\nverse\tוכל צבאם\n"
                    "commentary\tחזל אמרו\ncommentary\tעבירות שאדם דש בעקביו\n").encode()
        labeled = "בראשית 1:1\tבראשית ברא\nבראשית 1:2\tוהארץ\nבראשית 2:1\tוכל צבאם\n".encode()
        self.assertEqual(self.output.read_bytes(), expected)
        self.assertEqual(self.tanakh.read_bytes(), labeled)
        self.assertEqual(references.build(self.models), (3, 2))
        self.assertEqual(self.output.read_bytes(), expected)
        self.assertEqual(self.tanakh.read_bytes(), labeled)
        self.assertCountEqual(self.models.iterdir(), [self.output, self.tanakh])

    def test_full_verses_use_local_chapters_for_books_and_split_sections(self):
        self.write_notes(_chapter((550, "פירוש")))
        long_verse = (
            "כה אמר כורש מלך פרס כל ממלכות הארץ נתן לי יהוה אלהי השמים והוא פקד עלי לבנות לו בית "
            "בירושלם אשר ביהודה מי בכם מכל עמו יהוה אלהיו עמו ויעל"
        )
        with closing(sqlite3.connect(self.bible)) as db:
            db.executescript("""
                DELETE FROM tanah_pasuk_segment;
                DELETE FROM tanah_pasuk_segment_value;
                INSERT INTO tanah_sefer VALUES (2,'שמות',51,90),(8,'שמואל',233,287),
                                               (34,'עזרא',842,864),(35,'דברי הימים',865,929);
                INSERT INTO tanah_additional VALUES (8,'א',233,263),(8,'ב',264,287),
                                                    (34,'ע',842,851),(34,'נ',852,864),
                                                    (35,'א',865,893),(35,'ב',894,929);
            """)
            rows = [(51, 1, "ואלה שמות"), (263, 13, "ויקחו"), (264, 1, "ויהי"),
                    (842, 1, "ובשנת"), (852, 1, "דברי נחמיה"), (929, 23, long_verse)]
            for index, (chapter, verse, text) in enumerate(rows):
                db.execute("INSERT INTO tanah_pasuk_segment VALUES (?,?,?,'qri')", (index, chapter, verse))
                db.execute("INSERT INTO tanah_pasuk_segment_value VALUES (?,?)", (index, text))
            db.commit()
        self.assertEqual(references.build(self.models), (6, 1))
        self.assertEqual(self.tanakh.read_text(encoding="utf-8").splitlines(), [
            "שמות 1:1\tואלה שמות", "שמואל א 31:13\tויקחו", "שמואל ב 1:1\tויהי",
            "עזרא 1:1\tובשנת", "נחמיה 1:1\tדברי נחמיה", f"דברי הימים ב 36:23\t{long_verse}",
        ])

    def test_unlabeled_or_empty_verses_prevent_publication(self):
        self.write_notes(_chapter((550, "פירוש")))
        with closing(sqlite3.connect(self.bible)) as db:
            db.executescript("UPDATE tanah_sefer SET perek_id_to = 1;")
            with self.assertRaisesRegex(ValueError, "No book for Tanakh chapter 2"):
                references.build(self.models)
            db.executescript("""
                UPDATE tanah_sefer SET perek_id_to = 50;
                UPDATE tanah_pasuk_segment_value SET value = '׃';
            """)
            with self.assertRaisesRegex(ValueError, "No verse"):
                references.build(self.models)
        self.assertEqual(list(self.models.iterdir()), [])

    def test_invalid_or_empty_note_pack_does_not_replace_existing_index(self):
        self.models.mkdir()
        self.output.write_bytes(b"existing")
        self.tanakh.write_bytes(b"existing verses")
        valid = _chapter((550, "דוגמה"))
        for content, catalog, message in [
            (valid, False, "catalog"),
            (b"oops" + valid[4:], True, "record format"),
            (valid + b"extra", True, "record length"),
            (_chapter((85, "פירוש מודרני בלבד")), True, "No commentary"),
        ]:
            with self.subTest(message=message):
                self.write_notes(content, catalog=catalog)
                with redirect_stderr(StringIO()) as err:
                    status = references.main(["--lesson-models", str(self.models)])
                self.assertEqual(status, 1)
                self.assertIn(message, err.getvalue())
                self.assertEqual(self.output.read_bytes(), b"existing")
                self.assertEqual(self.tanakh.read_bytes(), b"existing verses")
                self.assertCountEqual(self.models.iterdir(), [self.output, self.tanakh])

    def test_missing_or_ambiguous_sources_fail_before_publication(self):
        with self.assertRaises(FileNotFoundError):
            references.build(self.models)
        self.assertFalse(self.output.exists())
        self.bible.with_name("sefaria-dump-other.tanah_view.sqlite").touch()
        with self.assertRaisesRegex(ValueError, "exactly one"):
            references.build(self.models)

    def test_module_help_describes_local_target(self):
        with patch.dict(sys.modules), patch("sys.argv", ["references", "--help"]):
            sys.modules.pop(references.__name__, None)
            with redirect_stdout(StringIO()) as out, self.assertRaises(SystemExit) as exited:
                runpy.run_module(references.__name__, run_name="__main__")
        self.assertEqual(exited.exception.code, 0)
        self.assertIn("--lesson-models", out.getvalue())
