"""Check topic selection, source licensing, stable Hebrew citations and staged publication."""

from contextlib import redirect_stderr, redirect_stdout
from dataclasses import replace
import hashlib
from io import StringIO
import json
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from devops.transcription import build_mishnah, build_topics as topics


def _volume(title, text, edition="Vilna", license_name="Public Domain", **metadata):
    return json.dumps({
        "heTitle": title, "text": text, "language": "he", "license": license_name,
        "versionTitle": edition, **metadata,
    }, ensure_ascii=False).encode()


class BuildTopicsTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())) / "models"
        self.output = self.root / "topics"
        self.args = ["--lesson-models", str(self.root)]
        self.bodies = {}
        self.fetch = self.enterContext(patch.object(topics, "_fetch", side_effect=self.fetch_file))
        self.network = self.enterContext(patch.object(build_mishnah, "HTTPSConnectionPool"))

    def fetch_file(self, path, *, max_bytes):
        self.assertEqual(max_bytes, 1024 * 1024)
        return self.bodies[path]

    def source(self, count, **volumes):
        self.bodies.update(volumes)
        digest = hashlib.sha256(b"".join(volumes[k] for k in sorted(volumes))).hexdigest()
        editions = {k: json.loads(v)["versionTitle"] for k, v in volumes.items()}
        return topics._Source(count, digest, 1, editions)

    def test_manifest_pins_named_versions_only(self):
        self.assertEqual(topics.REVISION, build_mishnah.REVISION)
        self.assertEqual({k: len(v.editions) for k, v in topics._SOURCES.items()}, {
            "mishneh-torah": 88, "shulchan-arukh": 4, "mishnah-berurah": 1,
            "arukh-hashulchan": 4, "midrash-rabbah": 8,
        })
        for source in topics._SOURCES.values():
            self.assertRegex(source.sha256, "^[0-9a-f]{64}$")
            self.assertGreater(source.count, 0)
            for path in source.editions:
                self.assertIn("/Hebrew/", path)
                self.assertNotIn("merged", path)
                self.assertNotIn(":", path)
        rabbah = topics._SOURCES["midrash-rabbah"].editions
        self.assertEqual(len({p.split("/")[-3] for p in rabbah}), 7)
        self.assertCountEqual(rabbah.values(), [
            "Wikisource Bereshit Rabbah", "Daat Bereshit Rabbah", "Daat Shemot Rabbah",
            "Daat Vayikra Rabbah", *(["Midrash Rabbah -- TE"] * 4),
        ])
        self.assertEqual(set(topics._SOURCES["mishneh-torah"].editions.values()), {"Wikisource Mishneh Torah"})
        self.network.assert_not_called()

    def test_default_build_keeps_gaps_appendices_and_natural_numeric_order(self):
        books = {
            "midrash-rabbah": self.source(
                4, later=_volume("רות רבה", {"Petichta": ["דָּבָר אַחֵר"], "": [["וַיְהִי"]]}),
                earlier=_volume("בראשית רבה", [[], [["<b>בְּרֵאשִׁית</b>&nbsp;בָּרָא\nאֱלֹהִים"]]]
                                + [[]] * 7 + [[["<br>"], ["חז״ל\tאמרו\u200f"]]]),
            ),
            "mishneh-torah": self.source(1, intro=_volume(
                "משנה תורה, מצוות עשה", ["", "לדעת שיש שם אלוה"], topics._RAMBAM, "CC-BY-SA",
            )),
        }
        with patch.object(topics, "_SOURCES", books), redirect_stdout(StringIO()) as out:
            self.assertEqual(topics.main(self.args), 0)
        self.assertIn("4 entries", out.getvalue())
        self.assertEqual((self.output / "midrash-rabbah.tsv").read_bytes(), (
            "בראשית רבה 2:1:1\tבראשית ברא אלהים\nבראשית רבה 10:2:1\tחזל אמרו\n"
            "רות רבה 1:1\tויהי\nרות רבה פתיחתא 1\tדבר אחר\n"
        ).encode())
        self.assertEqual((self.output / "mishneh-torah.tsv").read_bytes(),
                         "משנה תורה מצוות עשה 2\tלדעת שיש שם אלוה\n".encode())
        self.assertEqual(self.fetch.call_count, 3)

    def test_arukh_prefers_vilna_and_ignores_unrelated_wikisource_fragments(self):
        title = "ערוך השולחן"
        source = self.source(
            6,
            wiki=_volume(title, {"Yoreh De'ah": [["נוסח חלופי"], ["השלמה"]]}, topics._YOREH, "CC-BY-SA"),
            oc=_volume(title, {"Orach Chaim": [["אורח"]], "Yoreh De'ah": [["זר"]]}, topics._ORACH, "CC-BY-SA"),
            print=_volume(title, {
                "Even HaEzer": {"": [], "Seder HaGet": ["גט"], "Seder Chalitza": ["חליצה"]},
                "Yoreh De'ah": [["דפוס וילנה", "", "סעיף שלישי"]],
            }),
        )
        with patch.object(topics, "_SOURCES", {"arukh-hashulchan": source}):
            self.assertEqual(topics.build(self.root), {"arukh-hashulchan": 6})
        self.assertEqual((self.output / "arukh-hashulchan.tsv").read_text(encoding="utf-8").splitlines(), [
            "ערוך השולחן אבן העזר סדר הגט 1\tגט", "ערוך השולחן אבן העזר סדר חליצה 1\tחליצה",
            "ערוך השולחן אורח חיים 1:1\tאורח", "ערוך השולחן יורה דעה 1:1\tדפוס וילנה",
            "ערוך השולחן יורה דעה 1:3\tסעיף שלישי", "ערוך השולחן יורה דעה 2:1\tהשלמה",
        ])

    def test_wikisource_fills_whole_missing_chapters_without_duplicate_paragraphs(self):
        source = self.source(
            3, daat=_volume("בראשית רבה", [[], ["מדרש ב"]], "Daat Bereshit Rabbah"),
            wiki=_volume("בראשית רבה", [["מדרש א"], ["מדרש שני", "המשך"], ["מדרש ג"]],
                         topics._BERESHIT, "CC-BY-SA"),
        )
        with patch.object(topics, "_SOURCES", {"midrash-rabbah": source}):
            topics.build(self.root)
        self.assertEqual((self.output / "midrash-rabbah.tsv").read_bytes(), (
            "בראשית רבה 1:1\tמדרש א\nבראשית רבה 2:1\tמדרש ב\nבראשית רבה 3:1\tמדרש ג\n"
        ).encode())

    def test_pinned_supplement_uses_revision_order_and_strips_navigation_and_labels(self):
        raw = ["{{ניווט}}\nא\tוַיְהִי אַחַר", "{{ניווט}}\nב\tרבנן אמרי<br>"]
        digest = hashlib.sha256("".join(raw).encode()).hexdigest()
        source = self.source(3, base=_volume("בראשית רבה", [[]] * 88 + [["מקץ"]]))
        selected = replace(source, supplement=topics._bereshit_88)
        with (patch.object(topics, "_SOURCES", {"midrash-rabbah": selected}),
              patch.object(topics, "_CHAPTER_88", (2, 3)),
              patch.object(topics.build_berurah, "revisions", return_value={3: raw[1], 2: raw[0]}) as revisions,
              redirect_stdout(StringIO()) as out):
            with self.assertRaisesRegex(ValueError, "chapter 88 checksum"):
                topics.build(self.root)
            self.assertEqual(list(self.output.iterdir()), [])
            with patch.object(topics, "_CHAPTER_88_SHA256", digest):
                self.assertEqual(topics.main(self.args), 0)
            revisions.assert_called_with((2, 3))
        self.assertIn("Hebrew Wikisource", out.getvalue())
        self.assertEqual((self.output / "midrash-rabbah.tsv").read_bytes(), (
            "בראשית רבה 88:1\tויהי אחר\nבראשית רבה 88:2\tרבנן אמרי\nבראשית רבה 89:1\tמקץ\n"
        ).encode())

    def test_repeatable_selection_avoids_unrequested_downloads_and_overwrites(self):
        self.output.mkdir(parents=True)
        untouched = self.output / "untouched.tsv"
        untouched.write_bytes(b"existing")
        source = self.source(1, fixture=_volume("משנה ברורה", {"": [["יאמר"]]}))
        with patch.dict(topics._SOURCES, {"mishnah-berurah": source}), redirect_stdout(StringIO()):
            self.assertEqual(topics.main(self.args + ["--source", "mishnah-berurah"] * 2), 0)
        self.fetch.assert_called_once()
        self.assertEqual(untouched.read_bytes(), b"existing")
        self.assertEqual((self.output / "mishnah-berurah.tsv").read_bytes(), "משנה ברורה 1:1\tיאמר\n".encode())

    def test_errors_in_second_collection_do_not_replace_an_existing_file(self):
        self.output.mkdir(parents=True)
        existing = self.output / "first.tsv"
        existing.write_bytes(b"prior")
        good = self.source(1, first=_volume("מדרש", ["דבר אחר"]))
        body = _volume("מקור", ["גרסה"])
        for source, message in [
            (replace(good, sha256="0" * 64), "checksum"),
            (replace(good, count=2), "Expected 2 rows"),
            (self.source(2, one=body, two=body), "repeated citation"),
            (self.source(1, third=_volume("123", ["פסוק"])), "Missing"),
            (self.source(1, fourth=_volume("ספר", [3])), "Unexpected structure"),
            (replace(good, supplement=lambda: {("מדרש", (1,)): "מחלוקת"}), "Repeated citation"),
            (replace(good, supplement=lambda: {("מדרש", (2,)): ""}), "empty supplement"),
        ]:
            with (self.subTest(message=message), patch.object(topics, "_SOURCES", {"first": good, "second": source}),
                  redirect_stderr(StringIO()) as err):
                self.assertEqual(topics.main(self.args), 1)
            self.assertIn(message, err.getvalue())
            self.assertEqual(existing.read_bytes(), b"prior")
            self.assertEqual(list(self.output.iterdir()), [existing])

    def test_rejects_alternate_languages_editions_and_licenses(self):
        for metadata in ({"language": "en"}, {"versionTitle": "merged"}, {"license": "unknown"}):
            data = _volume("מקור", ["טקסט"], **metadata)
            with self.subTest(metadata=metadata), self.assertRaisesRegex(ValueError, "Public Domain"):
                list(topics._rows(data, "Vilna"))
        with self.assertRaisesRegex(ValueError, "CC-BY-SA"):
            list(topics._rows(_volume("משנה תורה", ["טקסט"], topics._RAMBAM), topics._RAMBAM))

    def test_help_describes_local_target_and_credits_sources_offline(self):
        with patch.dict(sys.modules), patch("sys.argv", ["build_topics", "--help"]):
            sys.modules.pop(topics.__name__, None)
            with redirect_stdout(StringIO()) as out, self.assertRaises(SystemExit) as exited:
                runpy.run_module(topics.__name__, run_name="__main__")
        self.assertEqual(exited.exception.code, 0)
        self.assertIn("--lesson-models", out.getvalue())
        self.assertIn("--source", out.getvalue())
        self.assertIn("creativecommons.org/licenses/by-sa/4.0", out.getvalue())
        self.network.assert_not_called()
