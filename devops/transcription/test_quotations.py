"""Check partial Hebrew quotation recovery against small, isolated reference files."""

import hashlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from devops.transcription.proofread import Correction
from devops.transcription.quotations import match_references


class QuotationTests(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(TemporaryDirectory())) / "references.txt"

    def match(self, texts, *rows):
        content = "".join(row + "\n" for row in rows).encode("utf-8")
        self.path.write_bytes(content)
        changes, digest = match_references(texts, self.path)
        self.assertEqual(digest, hashlib.sha256(content).hexdigest())
        for index, edits in changes.items():
            for edit in edits:
                self.assertEqual(index, edit.index)
                self.assertEqual(texts[index][edit.start:edit.start + len(edit.before)], edit.before)
        return changes

    def test_adjacent_verse_and_commentary_keep_offsets_without_completing_the_quote(self):
        verse = "והיה איקר תשמון"
        phrase = "אווירות שאדם דש בגבעה"
        text = f"ככתוב: {verse}, {phrase}."
        original = ["פתיחה", text]
        changes = self.match(
            original,
            "verse\tוהיה עקב תשמעון את המשפטים האלה",
            "commentary\tכן אותן עבירות שאדם דש בעקביו מי שהורגל לזלזל",
            "commentary\tאבל הם עבירות שאדם דש בעקביו והם נקראים",
        )
        self.assertEqual(original, ["פתיחה", text])
        self.assertEqual(changes, {1: [
            Correction(1, text.index(verse), verse, "והיה עקב תשמעון", "verse"),
            Correction(1, text.index(phrase), phrase, "עבירות שאדם דש בעקביו", "commentary"),
        ]})

    def test_exact_text_survives_even_an_equally_sounding_alternative(self):
        exact = "commentary\tעבירות שאדם דש בעקביו"
        similar = "commentary\tעבירות שאדם דש בעקבו"
        for rows in ((exact,), (exact, similar), (similar, exact)):
            with self.subTest(rows=rows):
                self.assertEqual(self.match(["עבירות שאדם דש בעקביו."], *rows), {})

    def test_competing_phrases_require_a_clear_margin_independent_of_row_order(self):
        first = "commentary\tעבירות שאדם דש בעקביו"
        for variant in ("בעקבו", "בעקביהם"):
            second = f"commentary\tעבירות שאדם דש {variant}"
            for rows in ((first, second), (second, first)):
                with self.subTest(rows=rows):
                    self.assertEqual(self.match(["אווירות שאדם דש בגבעה."], *rows), {})

    def test_short_or_unanchored_expressions_are_left_alone(self):
        texts = [
            "אמר לי כך.",
            "אם יקיים מצוות.",  # No distinctive verse opening.
            "והיה איקר תשמון.",  # A three-word clause needs a verse opening.
            "מה שאדם דש בגבעה.",  # Anchor near either boundary of a short note.
            "לא היו פה את זה.",  # Pairs of short words are weak anchors.
            "והיה איקר", "תשמון",  # Never join independent ASR segments.
        ]
        changes = self.match(texts, "verse\tאמר לי כך", "commentary\tוהיה עקב תשמעון",
                             "verse\tוהיה עקב", "commentary\tשאדם דש בעקביו", "commentary\tמה שאדם דש")
        self.assertEqual(changes, {})

    def test_verse_can_match_an_interior_phrase_with_an_exact_word_pair(self):
        raw = "עקב תשמון את המשפטים האלה"
        corrected = "עקב תשמעון את המשפטים האלה"
        self.assertEqual(self.match([raw], "verse\tוהיה עקב תשמעון את המשפטים האלה ושמרתם"),
                         {0: [Correction(0, 0, raw, corrected, "verse")]})

    def test_nearby_words_cannot_authorize_unrelated_changes(self):
        for raw, reference in [
            ("המצות הקלות שאדם דש בעקביו", "העונות הקלות שאדם דש בעקביו"),
            ("והיה עקב תשמעון כל המשפטים האלה", "והיה עקב תשמעון את המשפטים האלה"),
            ("והיה איקר תשמור", "והיה עקב תשמעון"),
            ("והנה עיטם עיטם", "והנה אתם אתם"),
            ("והיה עיקר תישמון את המשפתים", "והיה עקב תשמעון את המשפטים"),
        ]:
            with self.subTest(raw=raw):
                self.assertEqual(self.match([raw], "verse\t" + reference), {})

    def test_malformed_reference_after_a_matching_row_does_not_publish_partial_results(self):
        for invalid in ("unexpected\tמלים", "verse\t", "malformed", "commentary\t   "):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.match(["והיה איקר תשמון."], "verse\tוהיה עקב תשמעון", invalid)
