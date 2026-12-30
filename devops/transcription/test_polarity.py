"""Exercise conservative negation rechecks with independent Hebrew readings."""

import unittest
from unittest.mock import Mock, call

from devops.transcription.polarity import recheck_negations
from devops.transcription.proofread import Correction


class NegationTests(unittest.TestCase):
    """A change needs both extreme windows and at least one intermediate reading."""

    def test_consensus_removes_only_negation_and_following_whitespace_at_raw_offset(self):
        texts = ["בפרק הזה", "כאן הוא  לא   רוצה להתיר לעצמו דבר, אבל לא בכל מצב."]
        original = texts.copy()
        hear = Mock(side_effect=[
            "הוא רוצה להתיר לעצמו דבר, אבל לא בכל מצב.",
            "בפרק הזה כאן הוא רוצה להתיר לעצמו דבר, אבל לא בכל מצב.",
            "כאן הוא רוצה להתיר לעצמו דבר.",
            "כאן הוא לא רוצה להתיר לעצמו דבר.",
        ])
        changes = recheck_negations(texts, hear)
        self.assertEqual(changes, [Correction(1, len("כאן הוא  "), "לא   ", "", "audio-consensus")])
        self.assertEqual(hear.call_args_list, [call(1, 2), call(1, 7), call(1, 3), call(1, 4)])
        self.assertEqual(texts, original)

    def test_subject_including_conjunction_must_match_the_audio(self):
        for subject in "הוא היא אני אתם את אתה אתן אנחנו הם הן אנו".split():
            with self.subTest(subject=subject):
                text = f"ו{subject} לא כאן בבית המדרש."
                hear = Mock(return_value=f"ו{subject} כאן בבית המדרש.")
                self.assertEqual(recheck_negations([text], hear), [
                    Correction(0, len(subject) + 2, "לא ", "", "audio-consensus"),
                ])
                hear = Mock(return_value=f"{subject} כאן בבית המדרש.")
                self.assertEqual(recheck_negations([text], hear), [])
                hear.assert_called_once_with(0, 2)

    def test_refuses_negative_uncertain_and_repeated_speech_without_a_second_call(self):
        text = "הוא לא רוצה לקבל מטלות נוספות."
        yes = "הוא רוצה לקבל מטלות"
        for reading in [
            text, "", "היא רוצה לקבל מטלות", "הוא רוצה לקבל", "הוא רוצה עכשיו לקבל מטלות",
            "הוא רוצה. לקבל מטלות", f"{yes}. {yes}.", f"{text} {yes}.", f"{yes}. הוא לא רוצה לקבל עוד.",
        ]:
            with self.subTest(reading=reading):
                hear = Mock(return_value=reading)
                self.assertEqual(recheck_negations([text], hear), [])
                hear.assert_called_once_with(0, 2)

    def test_wider_window_can_veto_the_first(self):
        text = "אנחנו לא הולכים ללמוד היום."
        hear = Mock(side_effect=["אנחנו הולכים ללמוד היום", text])
        self.assertEqual(recheck_negations([text], hear), [])
        self.assertEqual(hear.call_args_list, [call(0, 2), call(0, 7)])

    def test_intermediate_windows_must_both_run_but_one_can_disagree(self):
        text = "אנחנו לא הולכים ללמוד היום."
        yes = "אנחנו הולכים ללמוד היום."
        change = Correction(0, len("אנחנו "), "לא ", "", "audio-consensus")
        for third, fourth, expected in [
            (yes, yes, [change]), (yes, text, [change]), (text, yes, [change]),
            (text, text, []), ("", text, []), ("", f"{yes} {text}", []),
        ]:
            with self.subTest(third=third, fourth=fourth):
                hear = Mock(side_effect=[yes, yes, third, fourth])
                self.assertEqual(recheck_negations([text], hear), expected)
                self.assertEqual(hear.call_args_list, [call(0, 2), call(0, 7), call(0, 3), call(0, 4)])

    def test_abstains_before_inference_for_incomplete_ambiguous_or_overlapping_phrases(self):
        for texts in [
            [], ["לא כדאי ללמוד כך."], ["מישהו לא ראה אותו היום."], ["אני לאן אצא מכאן היום?"],
            ["אני לא רואה", "את הדרך."], ["הם לא יכולים, אבל מחר ינסו."],
            ["אתה, לא תוכל לבוא מחר."], ["היא לא קראה 3 ספרים."],
            ["הוא לא אמר שלא לאכול.", "הוא אמר", "שלא לאכול."],
            ["הם יכולים ללכת היום.", "הם לא יכולים ללכת היום."],
            ["אני לא לא רוצה ללכת."], ["הוא לא אמר שהיא לא יכולה ללכת."],
            ["הוא לא שאל אם היא לא רוצה לצאת היום."],
        ]:
            with self.subTest(texts=texts):
                hear = Mock()
                self.assertEqual(recheck_negations(texts, hear), [])
                hear.assert_not_called()

    def test_disjoint_phrases_share_windows_without_shifting_offsets(self):
        text = "אני לא רוצה לצאת עכשיו, והיא לא יכולה לבוא מחר."
        hear = Mock(return_value="אני רוצה לצאת עכשיו, והיא יכולה לבוא מחר.")
        self.assertEqual(recheck_negations([text], hear), [
            Correction(0, text.index("לא "), "לא ", "", "audio-consensus"),
            Correction(0, text.rindex("לא "), "לא ", "", "audio-consensus"),
        ])
        self.assertEqual(hear.call_args_list, [call(0, 2), call(0, 7), call(0, 3), call(0, 4)])
