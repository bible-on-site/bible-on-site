"""Build topic rows from miniature SQLite and compressed PNB1 sources."""

import gzip
import json
import runpy
import sqlite3
import sys
import unittest
import zlib
from contextlib import closing, redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from devops.transcription import build_commentaries as commentaries
from devops.transcription.test_build_references import _chapter


class CommentaryTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(commentaries.references, "_APP", root))
        self.models = root / "models"
        self.output = self.models / "topics/commentaries.tsv"
        bible = root / "Resources/Raw/sefaria-dump-test.tanah_view.sqlite"
        self.pack = root / "Platforms/Android/AssetPacks/perushim_notes/sefaria-dump-test.perushim_notes.sqlite.gz"
        bible.parent.mkdir(parents=True)
        self.pack.parent.mkdir(parents=True)
        with closing(sqlite3.connect(bible)) as db:
            db.executescript("""
                CREATE TABLE tanah_sefer (id, name, perek_id_from, perek_id_to);
                CREATE TABLE tanah_additional (sefer_id, letter, perek_from, perek_to);
                CREATE TABLE tanah_pasuk_segment (perek_id, pasuk_id, segment_type);
                INSERT INTO tanah_sefer VALUES (1,'בראשית',1,50),(8,'שמואל',233,287);
                INSERT INTO tanah_additional VALUES (8,'א',233,263),(8,'ב',264,287);
                INSERT INTO tanah_pasuk_segment VALUES (1,12,'qri'),(1,12,'qri'),(2,12,'ktiv'),
                                                        (264,12,'qri'),(300,12,'qri');
            """)

    def write_pack(self, chapters):
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("CREATE TABLE _metadata (key, value)")
            titles = {80: 'רש"י', 12: "מצודת דוד", 85: "תרגום", 7: "ביאור שטיינזלץ"}
            db.execute("INSERT INTO _metadata VALUES ('perush_catalog', ?)", (json.dumps(titles),))
            db.execute("CREATE TABLE note_blob (perek_id, data)")
            for chapter, data in chapters.items():
                db.execute("INSERT INTO note_blob VALUES (?, ?)", (chapter, zlib.compress(data)))
            db.commit()
            self.pack.write_bytes(gzip.compress(db.serialize()))

    def test_module_exports_separate_notes_on_real_verses_in_reading_order(self):
        self.write_pack({
            264: _chapter((12, "<b>בנֵי</b>\tיִשְׂרָאֵל\nאמרו")),
            300: _chapter((80, "פרק שאינו קיים")),
            2: _chapter((80, "אין פסוק כזה בקרי")),
            1: _chapter((80, "שְׂדֵה־הָאָרֶץ"), (80, "דבר אחר"), (80, "..."), (85, "תרגום"), (7, "ביאור")),
        })
        with patch.dict(sys.modules), patch("sys.argv", ["topics", "--lesson-models", str(self.models)]):
            sys.modules.pop(commentaries.__name__, None)
            with redirect_stdout(StringIO()) as out, self.assertRaises(SystemExit) as exited:
                runpy.run_module(commentaries.__name__, run_name="__main__")
        self.assertEqual(exited.exception.code, 0)
        self.assertIn("3 notes", out.getvalue())
        self.assertEqual(self.output.read_bytes(), (
            'רש"י על בראשית 1:12\tשדה הארץ\nרש"י על בראשית 1:12\tדבר אחר\n'
            'מצודת דוד על שמואל ב 1:12\tבני ישראל אמרו\n'
        ).encode())
        self.assertEqual(list(self.models.iterdir()), [self.output.parent])
        self.assertEqual(list(self.output.parent.iterdir()), [self.output])

    def test_corrupt_or_uncitable_pack_preserves_last_good_file(self):
        self.output.parent.mkdir(parents=True)
        self.output.write_bytes(b"previous")
        valid = _chapter((80, "פירוש"))
        for chapters, error in [({1: valid, 264: valid[:-1]}, "record length"), ({2: valid}, "No Hebrew")]:
            with self.subTest(error=error):
                self.write_pack(chapters)
                with redirect_stderr(StringIO()) as err:
                    self.assertEqual(commentaries.main(["--lesson-models", str(self.models)]), 1)
                self.assertIn(error, err.getvalue())
                self.assertEqual(self.output.read_bytes(), b"previous")
                self.assertEqual(list(self.output.parent.iterdir()), [self.output])
