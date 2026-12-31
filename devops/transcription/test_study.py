"""Exercise interrupted readings and spoken alternatives against small local books."""

import hashlib
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from devops.transcription.proofread import Correction
from devops.transcription.study import StudyText


class StudyAlignmentTests(unittest.TestCase):
    """Keep evidence tied to the actual speech rather than filling gaps in it."""

    left = "אחרי שחשב על כך החליט לבדוק"
    right = "בחנות הקרובה לבית המדרש מחר בבוקר"

    def setUp(self):
        self.path = Path(self.enterContext(TemporaryDirectory())) / "ספר.txt"

    def read(self, contents):
        self.path.write_text(contents, encoding="utf-8-sig", newline="\n")
        return StudyText.read(self.path)

    def gap(self, raw, printed, hear=None):
        book = self.read(f"{self.left} {printed} {self.right}.")
        return book.align([self.left, raw, self.right], hear)

    def test_source_identity_and_sentence_boundaries_are_retained(self):
        book = self.read("מה ראית? ספר ישן!\nנחזור כעת.\nעוד שורה\nבסוף")
        self.assertEqual(book.words, ("מה", "ראית", "ספר", "ישן", "נחזור", "כעת", "עוד", "שורה", "בסוף"))
        self.assertEqual(book.ends, {1, 3, 5, 7})
        self.assertEqual(book.digest, hashlib.sha256(self.path.read_bytes()).hexdigest())
        with self.assertRaisesRegex(ValueError, "Hebrew"):
            self.read("123 ...")

    def test_novel_reading_continues_after_spoken_question_without_rewriting_it(self):
        book = self.read("לאחר שירד הגשם הלכנו אל השוק כדי לקנות מעט פירות.\n"
                         "בשובנו משם עמדנו ליד השער כדי להמתין לשאר החברים.")
        texts = [
            "לאחר שירד הגשם הלכנו אל הסוק כדי לקנות מעט פירות.",
            "רגע, מה היה מזג האוויר בדרך? אני זוכר שדווקא היה נעים.",
            "בשובנו משם עמדנו ליד הסער כדי להמתין לשאר החברים.",
        ]
        original = texts.copy()
        self.assertEqual(book.align(texts), [
            Correction(0, texts[0].index("הסוק"), "הסוק", "השוק", "study-text"),
            Correction(2, texts[2].index("הסער"), "הסער", "השער", "study-text"),
        ])
        self.assertEqual(texts, original)

    def test_reading_does_not_complete_a_skipped_phrase_or_add_a_missing_word(self):
        for raw, printed in [
            ("", "את הספר הישן"),
            ("שוב את הספר הישן", ""),
            ("הספר", "הספר הישן"),
            ("המעסה", "את המעשה"),
            ("השולחנותשהכנו", "את השולחנות שהכנו"),
            ("השולחנותשהכנו", "גם השולחנות שהכנו"),
            ("השולחנותשהכנו", "כן השולחנות שהכנו"),
            ("השולחנותשהכנו", "השולחנות הקטנות שהכנו"),
            ("ספר ישן", "את כל הספרים אשר נמצאו על המדף"),
        ]:
            with self.subTest(raw=raw, printed=printed):
                self.assertEqual(self.gap(raw, printed), [])
        self.assertEqual(self.read("ימים רבים חלפו מאז.").align([]), [])
        self.assertEqual(self.read("אחד ועוד שניים").align(["אחד ואוד שניים"]), [])

    def test_recover_word_boundaries_only_inside_a_single_phrase(self):
        self.assertEqual(self.gap("ההיתרההוא", "ההיתר ההוא"), [
            Correction(1, 0, "ההיתרההוא", "ההיתר ההוא", "study-text"),
        ])
        self.assertEqual(self.gap("היתר הוא", "ההיתר ההוא"), [
            Correction(1, 0, "היתר הוא", "ההיתר ההוא", "study-text"),
        ])
        book = self.read(f"{self.left} ההיתר ההוא {self.right}.")
        for separated in (["היתר", "הוא"], ["היתר, הוא"], ["היתר? הוא"]):
            with self.subTest(separated=separated):
                self.assertEqual(book.align([self.left, *separated, self.right]), [])

    def test_protect_negation_omissions_additions_and_substitutions(self):
        for raw, printed in [
            ("לא יבוא", "לו יבוא"), ("אין", "אף"), ("איננו", "הננו"),
            ("בלי ספק", "בעל ספק"), ("שלו", "שלא"), ("אדם", "אינו אדם"),
            ("גם אינו בא", "גם הוא בא"), ("ולא יראה", "ולו יראה"),
        ]:
            with self.subTest(raw=raw, printed=printed):
                self.assertEqual(self.gap(raw, printed), [])

    def test_audio_alternative_cannot_introduce_a_negation(self):
        hear = Mock(return_value="לבדוק אינו בחנות")
        self.assertEqual(self.gap("אלינו", "אנו", hear), [])
        hear.assert_called_once_with(1, 2)

    def test_weaker_matches_require_both_edges_and_a_minimum_sound_match(self):
        self.assertEqual(self.gap("היזלת", "השתדלות"), [
            Correction(1, 0, "היזלת", "השתדלות", "study-text"),
        ])
        self.assertEqual(self.gap("היזלט", "השתדלות"), [])
        self.assertEqual(self.gap("פתיחה", "פעולה"), [])

    def test_preserve_full_spelling_infinitives_and_unrelated_asides(self):
        for raw, printed in [
            ("הדלת", "הדרך"), ("אותו", "את"),
            ("את הספרים", "של תפוחים"), ("המעסה את", "המעשה"),
            ("לראות", "לנסות"), ("הסיפור", "הספר"), ("לקנות", "לעשות"),
            ("סיפורים ארוכים מאוד מרחבי העולם", "פרטים שונים"),
        ]:
            with self.subTest(raw=raw, printed=printed):
                self.assertEqual(self.gap(raw, printed), [])

    def test_audio_can_confirm_the_speaker_or_a_distinct_supported_form(self):
        for heard, expected in [
            ("לבדוק הסיפורת בחנות", None),
            ("לבדוק הספר בחנות", "הספר"),
            ("החליט לבדוק הספרים בחנות הקרובה.", "הספרים"),
            ("לבדוק השולחן בחנות", "הספר"),
            ("לבדוק הספרים בעיר", "הספר"),
            ("לבדוק הספרים בחנות, לבדוק הסיפורת בחנות", "הספר"),
        ]:
            with self.subTest(heard=heard):
                hear = Mock(return_value=heard)
                result = self.gap("הסיפורת", "הספר", hear)
                self.assertEqual(result, [] if not expected else [
                    Correction(1, 0, "הסיפורת", expected, "study-text"),
                ])
                hear.assert_called_once_with(1, 2)

    def test_long_aside_allows_only_a_well_supported_sentence_ending(self):
        intro = "בשובו לבית המדרש רצה התלמיד לבקש מחברו שיסביר"
        aside = "כאן כדאי לעצור לרגע ולשאול מה הסיבה שהדבר קשה כל כך"
        book = self.read(f"{intro} לו. {self.right}.")
        self.assertEqual(book.align([f"{intro} בו.", aside, self.right]), [
            Correction(0, len(intro) + 1, "בו", "לו", "study-text"),
        ])
        for heard in ("בו", "בה.", "שבו.", "לא."):
            with self.subTest(heard=heard):
                self.assertEqual(book.align([f"{intro} {heard}", aside, self.right]), [])
        self.assertEqual(self.read(f"אמר לו. {self.right}").align(["אמר בו.", aside, self.right]), [])
