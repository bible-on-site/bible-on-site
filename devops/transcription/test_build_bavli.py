"""Verify the Bavli cache builder using in-memory archive responses only."""

from contextlib import redirect_stderr, redirect_stdout
import hashlib
from io import StringIO
import json
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from devops.transcription import build_bavli as bavli
from devops.transcription import build_mishnah as archive


def _volume(title, sides, **metadata):
    return json.dumps({
        "heTitle": title, "versionTitle": bavli.EDITION, "language": "he",
        "license": "CC-BY-SA", "text": sides, **metadata,
    }, ensure_ascii=False).encode("utf-8")


class BuildBavliTests(unittest.TestCase):
    """Exercise the actual archive size check and the local atomic replacement."""

    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory())) / "cache"
        self.output = self.directory / "bavli.tsv"
        self.connection = self.enterContext(patch.object(archive, "HTTPSConnectionPool"))
        self.client = self.connection.return_value.__enter__.return_value
        self.response = self.client.request.return_value.__enter__.return_value
        self.response.status = 200

    def test_catalog_uses_the_named_wikisource_version_across_all_six_orders(self):
        paths = list(bavli._paths())
        self.assertEqual(len(paths), 37)
        self.assertEqual(len(set(paths)), 37)
        self.assertEqual(len({p.split("/")[3] for p in paths}), 6)
        self.assertTrue(all(p.endswith("/Hebrew/Wikisource Talmud Bavli.json") for p in paths))
        self.assertIn("json/Talmud/Bavli/Seder Zeraim/Berakhot/Hebrew/Wikisource Talmud Bavli.json", paths)
        self.assertIn("json/Talmud/Bavli/Seder Moed/Taanit/Hebrew/Wikisource Talmud Bavli.json", paths)
        self.assertEqual(bavli.REVISION, archive.REVISION)

    def test_one_line_per_segment_preserves_daf_side_and_sentence_boundaries(self):
        first = _volume("ברכות", [[], [], [
            "מתני׳ <big><strong>מֵאֵימָתַי</strong></big> קורין? \n בשעה\tשהכהנים נכנסים.",
            "תנא היכא קאי&nbsp;דקתני מאימתי\u200f?",
        ], ["תא<br>שמע. ועוד אמרו."]])
        second = _volume("בבא בתרא", [[]] * 328 + [["אמר רבא"]])
        books = {"second": second, "first": first}
        expected = ("ברכות 2a:1\tמתני׳ מאימתי קורין? בשעה שהכהנים נכנסים.\n"
                    "ברכות 2a:2\tתנא היכא קאי דקתני מאימתי?\n"
                    "ברכות 2b:1\tתא שמע. ועוד אמרו.\nבבא בתרא 165a:1\tאמר רבא\n").encode("utf-8")

        def fetch(path, *, max_bytes):
            self.assertEqual(max_bytes, 2 * 1024 * 1024)
            return books[path]

        with (patch.object(bavli, "_paths", return_value=list(books)),
              patch.object(bavli, "_fetch", side_effect=fetch),
              patch.object(bavli, "SHA256", hashlib.sha256(first + second).hexdigest()),
              redirect_stdout(StringIO()) as out):
            self.assertEqual(bavli.main(["--lesson-models", str(self.directory)]), 0)
            self.assertIn("4 entries", out.getvalue())
            self.assertIn("CC BY-SA", out.getvalue())
            self.assertEqual(self.output.read_bytes(), expected)
            self.assertEqual(bavli.build(self.directory), 4)
        self.assertEqual(self.output.read_bytes(), expected)
        self.assertEqual(list(self.directory.iterdir()), [self.output])

    def test_oversized_download_is_bounded_and_preserves_existing_cache(self):
        self.directory.mkdir()
        self.output.write_bytes(b"prior")
        self.response.read.return_value = b"x" * (2 * 1024 * 1024 + 1)
        path = next(p for p in bavli._paths() if "/Bava Batra/" in p)
        with patch.object(bavli, "_paths", return_value=[path]), self.assertRaisesRegex(ValueError, "Oversized"):
            bavli.build(self.directory)
        self.client.request.assert_called_once_with(
            "GET", f"/Sefaria/Sefaria-Export-Archive/{bavli.REVISION}/json/Talmud/Bavli/Seder%20Nezikin/"
                   "Bava%20Batra/Hebrew/Wikisource%20Talmud%20Bavli.json",
            redirect=False, retries=False, preload_content=False, decode_content=False,
        )
        self.response.read.assert_called_once_with(2 * 1024 * 1024 + 1)
        self.assertEqual(self.output.read_bytes(), b"prior")
        self.assertEqual(list(self.directory.iterdir()), [self.output])

    def test_checksum_license_language_and_empty_text_fail_without_replacement(self):
        self.directory.mkdir()
        self.output.write_bytes(b"previous index")
        sides = [[], [], ["אמר מר"]]
        valid = _volume("שבת", sides)
        for body, message in [
            (b"unexpected data", "checksum"),
            (_volume("שבת", sides, license="CC-BY-NC"), "CC-BY-SA"),
            (_volume("שבת", sides, language="en"), "CC-BY-SA"),
            (_volume("שבת", sides, versionTitle="merged"), "CC-BY-SA"),
            (_volume("שבת", [*sides, ["אמר אביי", "<br>"]]), "שבת 2b:2"),
        ]:
            digest = hashlib.sha256(valid if message == "checksum" else body).hexdigest()
            self.response.read.return_value = body
            with (self.subTest(message=message), patch.object(bavli, "_paths", return_value=["first"]),
                  patch.object(bavli, "SHA256", digest), redirect_stderr(StringIO()) as err):
                self.assertEqual(bavli.main(["--lesson-models", str(self.directory)]), 1)
                self.assertIn(message, err.getvalue())
                self.assertEqual(self.output.read_bytes(), b"previous index")
                self.assertEqual(list(self.directory.iterdir()), [self.output])

    def test_help_credits_the_source_and_never_requests_data(self):
        with patch.dict(sys.modules), patch("sys.argv", ["build_bavli", "--help"]):
            sys.modules.pop(bavli.__name__, None)
            with redirect_stdout(StringIO()) as out, self.assertRaises(SystemExit) as exited:
                runpy.run_module(bavli.__name__, run_name="__main__")
        self.assertEqual(exited.exception.code, 0)
        self.assertIn("--lesson-models", out.getvalue())
        self.assertIn("Wikisource", out.getvalue())
        self.assertIn("creativecommons.org/licenses/by-sa/4.0", out.getvalue())
        self.connection.assert_not_called()
