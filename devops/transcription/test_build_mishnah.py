"""Check the Mishnah exporter against a miniature offline archive."""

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

from devops.transcription import build_mishnah as mishnah


def _book(title, chapters, **changes):
    data = {
        "heTitle": f"משנה {title}", "versionTitle": mishnah.EDITION,
        "license": "Public Domain", "language": "he", "text": chapters,
    }
    return json.dumps({**data, **changes}, ensure_ascii=False).encode("utf-8")


class BuildMishnahTests(unittest.TestCase):
    """Use a real filesystem and a simulated fixed-host transport."""

    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory())) / "cache"
        self.output = self.directory / "mishnah.tsv"
        self.enterContext(patch("socket.create_connection", side_effect=AssertionError("External network disabled")))
        self.connection = self.enterContext(patch.object(mishnah, "HTTPSConnectionPool"))
        self.client = self.connection.return_value.__enter__.return_value
        self.response = self.client.request.return_value.__enter__.return_value
        self.response.status = 200

    def test_catalog_uses_only_the_pinned_edition_and_handles_unusual_titles(self):
        paths = list(mishnah._paths())
        self.assertEqual(len(set(paths)), 63)
        self.assertEqual(len(paths), 63)
        self.assertEqual(len({p.split("/")[2] for p in paths}), 6)
        self.assertTrue(all(p.endswith("/Hebrew/Mishnah, ed. Romm, Vilna 1913.json") for p in paths))
        self.assertIn("json/Mishnah/Seder Nezikin/Pirkei Avot/Hebrew/Mishnah, ed. Romm, Vilna 1913.json", paths)
        path = next(p for p in paths if "Ta'anit" in p)
        self.response.read.return_value = b"archive"
        self.assertEqual(mishnah._fetch(path), b"archive")
        self.connection.assert_called_once_with("raw.githubusercontent.com", timeout=30)
        self.client.request.assert_called_once_with(
            "GET", f"/Sefaria/Sefaria-Export-Archive/{mishnah.REVISION}/json/Mishnah/Seder%20Moed/"
                   "Mishnah%20Ta%27anit/Hebrew/Mishnah%2C%20ed.%20Romm%2C%20Vilna%201913.json",
            redirect=False, retries=False, preload_content=False, decode_content=False,
        )
        self.response.read.assert_called_once_with(mishnah._MAX_BYTES + 1)
        self.connection.return_value.__exit__.assert_called_once()

    def test_ignores_redirects_and_rejects_oversized_bodies(self):
        path = next(mishnah._paths())
        self.response.status = 302
        with self.assertRaisesRegex(ValueError, "HTTP 302"):
            mishnah._fetch(path)
        self.response.read.assert_not_called()
        self.connection.assert_called_once()
        self.response.status = 200
        self.response.read.return_value = b"x" * (mishnah._MAX_BYTES + 1)
        with self.assertRaisesRegex(ValueError, "Oversized"):
            mishnah._fetch(path)
        self.assertEqual(self.connection.return_value.__exit__.call_count, 2)

    def test_sorted_archive_and_utf8_rows_are_reproducible(self):
        books = {
            "second": _book("בבא מציעא", [["אין מערבין\tפירות\nבפירות."]]),
            "first": _book("יומא", [["<b>י֤וֹם</b> הַכִּפּוּרִים.", "אֵין<br>יום\u200f"],
                                    ["עד&nbsp;שירצה &quot;חברו&quot;."]]),
        }
        expected = ('יומא 1:1\tיום הכפורים.\nיומא 1:2\tאין יום\n'
                    'יומא 2:1\tעד שירצה "חברו".\nבבא מציעא 1:1\tאין מערבין פירות בפירות.\n')
        digest = hashlib.sha256(books["first"] + books["second"]).hexdigest()
        with (patch.object(mishnah, "_paths", return_value=list(books)),
              patch.object(mishnah, "_fetch", side_effect=books.__getitem__),
              patch.object(mishnah, "SHA256", digest), redirect_stdout(StringIO()) as out):
            self.assertEqual(mishnah.main(["--lesson-models", str(self.directory)]), 0)
            self.assertIn("4 entries", out.getvalue())
            self.assertEqual(self.output.read_bytes(), expected.encode("utf-8"))
            self.assertEqual(mishnah.build(self.directory), 4)
        self.assertEqual(self.output.read_bytes(), expected.encode("utf-8"))
        self.assertEqual(list(self.directory.iterdir()), [self.output])

    def test_corrupt_or_unlicensed_source_preserves_the_previous_file(self):
        self.directory.mkdir()
        self.output.write_bytes(b"previous index")
        valid = _book("יומא", [["תשובה"]])
        for body, message in [
            (b"unexpected data", "checksum"),
            (_book("יומא", [["תשובה"]], license="Other"), "public-domain"),
            (_book("יומא", [["תשובה"]], language="en"), "public-domain"),
            (_book("יומא", [["תשובה"]], versionTitle="merged"), "public-domain"),
            (_book("יומא", [["תשובה", "<br>"]]), "יומא 1:2"),
        ]:
            digest = hashlib.sha256(valid if message == "checksum" else body).hexdigest()
            self.response.read.return_value = body
            with (self.subTest(message=message), patch.object(mishnah, "_paths", return_value=["first"]),
                  patch.object(mishnah, "SHA256", digest), redirect_stderr(StringIO()) as err):
                self.assertEqual(mishnah.main(["--lesson-models", str(self.directory)]), 1)
                self.assertIn(message, err.getvalue())
                self.assertEqual(self.output.read_bytes(), b"previous index")
                self.assertEqual(list(self.directory.iterdir()), [self.output])

    def test_module_help_does_not_download_anything(self):
        with patch.dict(sys.modules), patch("sys.argv", ["build_mishnah", "--help"]):
            sys.modules.pop(mishnah.__name__, None)
            with redirect_stdout(StringIO()) as out, self.assertRaises(SystemExit) as exited:
                runpy.run_module(mishnah.__name__, run_name="__main__")
        self.assertEqual(exited.exception.code, 0)
        self.assertIn("--lesson-models", out.getvalue())
        self.connection.assert_not_called()
