"""Check the Wikisource supplement using local MediaWiki responses."""

import hashlib
import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from devops.transcription import build_berurah as berurah


def _response(*items, license_url=berurah._LICENSE):
    """Include the slot wrapper used by the revisions endpoint."""
    pages = [{"revisions": [{"revid": revision, "slots": {"main": {"content": text}}}]}
             for revision, text in items]
    return json.dumps({"query": {"rightsinfo": {"url": license_url}, "pages": pages}}).encode()


class RevisionTests(unittest.TestCase):
    """Request only the allowlisted public host and check every batch."""

    def setUp(self):
        self.connection = self.enterContext(patch.object(berurah, "HTTPSConnectionPool"))
        self.client = self.connection.return_value.__enter__.return_value
        self.response = self.client.request.return_value.__enter__.return_value
        self.response.status = 200

    def test_catalog_has_one_revision_per_siman_and_fetches_in_four_batches(self):
        ids = berurah._REVISIONS
        self.assertEqual(len(set(ids)), 186)
        self.assertEqual(len(ids), 186)
        self.response.read.side_effect = [
            _response(*[(key, str(key)) for key in reversed(ids[i:i + 50])])
            for i in range(0, len(ids), 50)
        ]
        self.assertEqual(berurah.revisions(ids), {key: str(key) for key in ids})
        self.connection.assert_called_once_with("he.wikisource.org", timeout=30)
        self.assertEqual(self.client.request.call_count, 4)
        requested = []
        for call in self.client.request.call_args_list:
            method, url = call.args
            self.assertEqual(method, "GET")
            self.assertEqual(urlsplit(url).path, "/w/api.php")
            query = parse_qs(urlsplit(url).query)
            self.assertEqual(query["siprop"], ["rightsinfo"])
            requested.extend(map(int, query["revids"][0].split("|")))
            self.assertFalse(call.kwargs["redirect"])
            self.assertFalse(call.kwargs["preload_content"])
            self.assertFalse(call.kwargs["retries"])
        self.assertEqual(tuple(requested), ids)
        self.response.read.assert_called_with(berurah._MAX_BYTES + 1)

    def test_rejects_unpinned_or_duplicate_ids_before_request(self):
        for invalid in ((0,), (-2,), (True,), (5, 5), ("current",)):
            with self.subTest(ids=invalid), self.assertRaisesRegex(ValueError, "revision IDs"):
                berurah.revisions(invalid)
        self.client.request.assert_not_called()

    def test_redirect_and_oversize_fail_without_following_links(self):
        self.response.status = 302
        with self.assertRaisesRegex(ValueError, "HTTP 302"):
            berurah.revisions((3,))
        self.response.read.assert_not_called()
        self.response.status = 200
        self.response.read.return_value = b"x" * (berurah._MAX_BYTES + 1)
        with self.assertRaisesRegex(ValueError, "Oversized"):
            berurah.revisions((3,))

    def test_invalid_license_partial_or_unexpected_batch_aborts(self):
        for body, message in (
            (_response((7, "קטע"), license_url="unknown"), "CC BY-SA"),
            (_response(), "Missing"),
            (_response((5, "קטע")), "Unexpected"),
            (_response((7, "קטע"), (7, "כפול")), "Unexpected"),
            (_response((7, None)), "Unexpected"),
        ):
            with self.subTest(body=body), self.assertRaisesRegex(ValueError, message):
                self.response.read.return_value = body
                berurah.revisions((7,))


class SupplementTests(unittest.TestCase):
    """Check source coordinates, Hebrew normalization and integrity checks."""

    def test_keep_printed_numbers_and_strip_headings_links_and_editorial_notes(self):
        text = """{{פרשן על שו"ע|משנה ברורה}}
===סעיף א===
<קטע התחלה=א/>{{משע|מב|א|ד״ה|הראשון}} – הַקּוֹרֵא {{ררר}} [[יעד|בספר]]<ref>הערה</ref>.
<קטע סוף=א/>
===[[דף|סעיף ב]]===
{{משע|מב|ד|דבריו}} {{צ|בכל יום}}<br>בזמן
{{משע|מב|ב|לשונו}} יפה.
[[קטגוריה:משנה ברורה]]
==משנת סופרים==
אין לצרף את הנספח לסעיף האחרון."""
        self.assertEqual(berurah._entries(text), {
            1: "דה הראשון הקורא בספר", 4: "דבריו בכל יום בזמן", 2: "לשונו יפה",
        })

    def test_parenthesized_numbers_and_multi_letter_numerals(self):
        text = "<קטע התחלה=א/>'''(א) לשונו''' נפלאה.\n(טו) עד כאן\n{{משע|מב|קטו|דבר}} נוסף"
        self.assertEqual(berurah._entries(text), {1: "לשונו נפלאה", 15: "עד כאן", 115: "דבר נוסף"})

    def test_missing_empty_or_duplicate_seif_katan_is_rejected(self):
        for text in ("==כותרת בלבד==", "{{משע|מב|א|123}}", "(ב) ראשון\n(ב) שני"):
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, "Mishnah Berurah"):
                berurah._entries(text)

    def test_input_digest_covers_ordered_revision_ids_and_text_before_parsing(self):
        first = "{{משע|מב|א|תפילה}} בלב"
        second = "(ב) דבר אחר"
        raw = f"17\0{first}\0" + f"9\0{second}\0"
        digest = hashlib.sha256(raw.encode()).hexdigest()
        self.enterContext(patch.multiple(berurah, _REVISIONS=(17, 9), _COUNT=2, _SHA256=digest))
        fetch = self.enterContext(patch.object(berurah, "revisions", return_value={9: second, 17: first}))
        self.assertEqual(berurah.supplement(), {
            ("משנה ברורה", (1, 1)): "תפילה בלב",
            ("משנה ברורה", (2, 2)): "דבר אחר",
        })
        fetch.assert_called_once_with((17, 9))
        with patch.object(berurah, "_COUNT", 3), self.assertRaisesRegex(ValueError, "count"):
            berurah.supplement()
        fetch.return_value[17] = "text replaced"
        with self.assertRaisesRegex(ValueError, "checksum"):
            berurah.supplement()
