"""Verify Hebrew lesson corrections without loading or downloading model weights."""

import os
import sys
import unittest
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from devops.transcription.proofread import (
    MODEL,
    REVISION,
    ContextScorer,
    Correction,
    _choose,
    _variants,
    load_scorer,
    proofread,
)


class ProofreadTests(unittest.TestCase):
    """Check original segment offsets, context across pauses and conservative edits."""

    def test_author_is_recovered_across_a_pause(self):
        original = ("נפתח בפרק שבו הוא מחבר", "גם בביאור מידת הזריזות.")
        revised, changes = proofread(original)
        self.assertEqual(revised, ["נפתח בפרק שבו המחבר", "גם בביאור מידת הזריזות."])
        self.assertEqual(changes, [
            Correction(0, len("נפתח בפרק שבו "), "הוא מחבר", "המחבר", "author-context"),
        ])

    def test_preserves_verbs_unrelated_nouns_word_boundaries_and_segment_count(self):
        original = [
            "גם בביאור הזה יש דוגמה.",
            "מתי הוא מחבר",
            "את שני חלקי הכלי?",
            "הוא מחבר ספר חדש. יש בכיתה אווירה נעימה.",
            "אפשר לקיים מצווה באווירה נעימה.",
            "האם הוא מחברם של שני הספרים?",
            "אפשר לקיים מצווה באווירה",
            "טובה גם בבית.",
            "",
            "הוא מחבר",
        ]
        self.assertEqual(proofread(original), (original, []))
        self.assertEqual(proofread([]), ([], []))

    def test_spelling_keeps_prefixes_and_offsets_after_a_shorter_replacement(self):
        text = "הוא מחבר מסביר מהי אצלות. האצלות מעכבת, והאצלות מזיקה."
        revised, changes = proofread([text])
        self.assertEqual(revised, ["המחבר מסביר מהי עצלות. העצלות מעכבת, והעצלות מזיקה."])
        self.assertEqual([item.method for item in changes], ["author-context"] + ["spelling"] * 3)
        self.assertEqual([item.before for item in changes], ["הוא מחבר", "אצלות", "האצלות", "והאצלות"])
        for item in changes:
            self.assertEqual(text[item.start:item.start + len(item.before)], item.before)

    def test_halakhic_phrases_take_priority_without_rescoring(self):
        scorer = Mock(return_value=None)
        revised, changes = proofread([
            "להתרחק מגוף האווירה.",
            "גוף אווירה, גופי האווירות.",
            "מצווה הבאה באווירה.",
            "שמצווה באה באווירה.",
            "זאת מצווה באווירה",
        ], scorer)
        self.assertEqual(revised, [
            "להתרחק מגוף העבירה.",
            "גוף עבירה, גופי העבירות.",
            "מצווה הבאה בעבירה.",
            "שמצווה באה בעבירה.",
            "זאת מצווה בעבירה",
        ])
        self.assertEqual([item.method for item in changes], ["legal-context"] * 6)
        self.assertFalse(any("אוויר" in call.args[1] for call in scorer.call_args_list))

    def test_model_receives_only_two_neighbors_each_side_from_the_unedited_source(self):
        seen = []

        def prefer(left, original, right):
            if original == "אווירה":
                seen.append((left, original, right))
                if "אסור לעבור" in left and "בגזל" in right:
                    return "עבירה"
            return None

        original = ["כותרת", "על האצלות", "למדנו.", "אסור לעבור אווירה", "כשמדובר", "בגזל.", "סיום"]
        revised, changes = proofread(original, prefer)
        self.assertEqual(seen, [("על האצלות למדנו. אסור לעבור ", "אווירה", " כשמדובר בגזל.")])
        self.assertEqual(revised[1], "על העצלות")
        self.assertEqual(revised[3], "אסור לעבור עבירה")
        self.assertEqual(changes[-1], Correction(3, len("אסור לעבור "), "אווירה", "עבירה", "dictabert"))
        self.assertEqual(original[3], "אסור לעבור אווירה")
        self.assertEqual(proofread(["השיחה יצרה אווירה טובה."], prefer), (["השיחה יצרה אווירה טובה."], []))

    def test_missing_model_dependencies_report_the_optional_install(self):
        for missing in ("torch", "transformers"):
            modules = {"torch": SimpleNamespace(), "transformers": SimpleNamespace()}
            modules[missing] = None
            with (self.subTest(missing=missing), patch.dict(sys.modules, modules),
                  self.assertRaisesRegex(RuntimeError, "requirements-lesson.txt")):
                load_scorer()


class DictaBertScorerTests(unittest.TestCase):
    """Fake just the tokenizer and tensor operations while running the actual decision logic."""

    def setUp(self):
        vocab = {"[MASK]": 2, "אווירה": 4, "עבירה": 5, "לפני": 6, "אחרי": 7}

        def encode(text, *, add_special_tokens):
            self.assertFalse(add_special_tokens)
            return [vocab.get(word, 0) for word in text.split()]

        vocab.update({
            "חומד": 8, "חומר": 9, "לקרב": 10, "לקלף": 11,
            'יו"ד': 12, 'יו"ט': 13, 'יו"ר': 14, "לאף": 15, "לאו": 16, "בשביל": 17,
            "יודע": 18, "חורף": 19,
        })
        tokenizer = SimpleNamespace(cls_token_id=1, mask_token_id=2, sep_token_id=3, get_vocab=lambda: vocab, encode=encode)
        tokenizer.convert_ids_to_tokens = {index: word for word, index in vocab.items()}.__getitem__
        self.tokenizer_loader = Mock(return_value=tokenizer)
        self.model_loader = Mock()
        model = self.model_loader.return_value.eval.return_value
        self.model = model.bert
        self.hidden = MagicMock()
        self.model.return_value.last_hidden_state = self.hidden
        self.softmax = model.cls.return_value.softmax
        self.inference = Mock(side_effect=nullcontext)
        modules = {
            "torch": SimpleNamespace(tensor=lambda batch: batch, inference_mode=self.inference),
            "transformers": SimpleNamespace(
                AutoTokenizer=SimpleNamespace(from_pretrained=self.tokenizer_loader),
                AutoModelForMaskedLM=SimpleNamespace(from_pretrained=self.model_loader),
            ),
        }
        with patch.dict(sys.modules, modules):
            self.prefer = load_scorer()

    def test_loads_pinned_weights_offline_and_scores_the_designated_mask(self):
        self.assertRegex(REVISION, r"^[0-9a-f]{40}$")
        self.tokenizer_loader.assert_called_once_with(MODEL, revision=REVISION, local_files_only=True)
        self.model_loader.assert_called_once_with(
            MODEL, revision=REVISION, local_files_only=True, use_safetensors=True,
        )
        self.model_loader.return_value.eval.assert_called_once_with()
        self.softmax.return_value = {4: 0.001, 5: 0.04}
        left = "לפני " * 70 + "[MASK]"
        right = "[MASK]" + " אחרי" * 70
        self.assertEqual(self.prefer(left, "אווירה", right), "עבירה")
        self.inference.assert_called_once_with()
        self.model.assert_called_once_with(input_ids=[[1] + [6] * 63 + [2, 2, 2] + [7] * 63 + [3]])
        self.hidden.__getitem__.assert_called_once_with((0, 65))
        self.softmax.assert_called_once_with(dim=-1)

    def test_rejects_unknown_or_unchanged_words_before_inference(self):
        for word in ("לפני", "חזר", "מילהלאמוכרת", "א" * 50):
            with self.subTest(word=word):
                self.assertIsNone(self.prefer("", word, ""))
        self.model.assert_not_called()

    def test_recheck_considers_real_words_without_automatically_changing_them(self):
        propose = self.prefer.propose
        self.assertIsNone(propose("", "לאידוע", ""))
        self.assertIsNone(propose("", "חורף", ""))
        self.assertIsNone(propose("", "יודע", ""))
        self.model.assert_not_called()
        for base, expected in [(1e-7, "לאו"), (0.04, None)]:
            self.softmax.return_value = {15: base, 16: 0.00004}
            self.assertEqual(propose("ממש ", "לאף", " של"), expected)
        for value, predicted, expected in [(0.17, 18, "יודע"), (0.09, 18, None), (0.2, 2, None)]:
            probabilities = MagicMock()
            probabilities.argmax.return_value = predicted
            probabilities.__getitem__.side_effect = {17: 0.000001, predicted: value}.__getitem__
            self.softmax.return_value = probabilities
            self.assertEqual(propose("אדם, ", "בשביל", " שבשבת"), expected)

    def test_only_confirmed_audio_proposals_repair_a_pause_or_a_final_sound(self):
        raw = ["ממש לאף של גניבה.", "אדם, בשביל שבשבת הוא נח."]
        scorer = ContextScorer(Mock(return_value=None), Mock(side_effect=["לאו", "יודע"] * 2))
        self.assertEqual(proofread(raw, scorer), (raw, []))
        self.assertEqual(proofread(raw, scorer, confirm=Mock(return_value=False)), (raw, []))
        confirm = Mock(return_value=True)
        edited, changes = proofread(raw, scorer, confirm=confirm)
        self.assertEqual(edited, ["ממש לאו של גניבה.", "אדם יודע שבשבת הוא נח."])
        self.assertEqual(changes[1], Correction(1, 3, ", בשביל", " יודע", "dictabert+audio"))
        confirm.assert_called_with(1, 5, "בשביל", "יודע")

    def test_reference_phrase_has_priority_over_overlapping_lexical_and_audio_edits(self):
        phrase = "האצלות, אווירות של אחרים"
        quotation = Correction(0, 0, phrase, "נוסח המקור", "commentary")
        scorer = ContextScorer(Mock(), Mock())
        revised, changes = proofread([phrase], scorer, quotations={0: [quotation]}, confirm=self.fail)
        self.assertEqual((revised, changes), (["נוסח המקור"], [quotation]))
        scorer.suggest.assert_not_called()
        scorer.propose.assert_not_called()

    def test_ordinary_edits_cannot_invert_polarity(self):
        phrase = "הוא אינו מסכים"
        edits = [Correction(0, 0, phrase, "הוא מסכים", "commentary")]
        self.assertEqual(proofread([phrase], quotations={0: edits}), ([phrase], []))
        scorer = Mock(side_effect=lambda left, word, right: "אינו" if word == "אלינו" else None)
        self.assertEqual(proofread(["הם באו אלינו"], scorer), (["הם באו אלינו"], []))

    def test_alternatives_are_generated_even_for_unseen_words(self):
        vocab = {"לכתוב": 1, "להכתיב": 2, "לכתיב": 3, "סיפור": 4, "ספר": 5}
        self.assertEqual(_variants("לכתיב", vocab), [])
        del vocab["לכתיב"]
        self.assertEqual(_variants("לכתיב", vocab), ["להכתיב"])
        self.assertEqual(_variants("סיפפור", vocab), ["סיפור"])
        self.assertEqual(_variants("סיפר", {"סיפפר": 1}), ["סיפפר"])

    def test_single_token_requires_absolute_support_and_thirtyfold_preference(self):
        for original, replacement, expected in [
            (0.0001, 0.0199, False),
            (0.0001, 0.0200, True),
            (0.001, 0.0299, False),
            (0.001, 0.0300, True),
        ]:
            with self.subTest(original=original, replacement=replacement):
                self.softmax.return_value = {4: original, 5: replacement}
                self.assertEqual(self.prefer("", "אווירה", ""), "עבירה" if expected else None)

    def test_single_hypothesis_requires_absolute_support(self):
        for score, expected in [(0.0299, False), (0.03, True)]:
            with self.subTest(score=score):
                self.assertEqual(_choose("להיכשר", {"להיכשל": score}, None), "להיכשל" if expected else None)
        for score, expected in [(0.00099, False), (0.001, True)]:
            with self.subTest(score=score):
                self.softmax.return_value = {8: score}
                self.assertEqual(self.prefer("", "חומט", ""), "חומד" if expected else None)

    def test_final_consonant_adds_a_competitor_without_forcing_the_answer(self):
        self.softmax.side_effect = [
            {10: 0.00074, 11: 0.000013},
            {10: 0.000036, 11: 0.17},
            {10: 0.0002, 11: 0.0001},
            {10: 1e-7, 11: 1e-9},
        ]
        self.assertEqual(self.prefer("שרוצים ", "לקרף", " אנשים"), "לקרב")
        self.assertEqual(self.prefer("ניסה ", "לקרף", " תפוח"), "לקלף")
        self.assertIsNone(self.prefer("", "לקרף", ""))
        self.assertIsNone(self.prefer("", "לקרף", ""))
        self.assertIsNone(self.prefer("", "לקלף", ""))
        self.assertEqual(self.model.call_count, 4)

    def test_abbreviations_require_a_reference_and_accept_both_quote_styles(self):
        self.softmax.return_value = {12: 0.000056, 13: 0.000005, 14: 0.0}
        revised, changes = proofread(['הגענו לפרק', 'יו"ת, ואחר כך לסימן יו״ת.'], self.prefer)
        self.assertEqual(revised, ['הגענו לפרק', 'יו"ד, ואחר כך לסימן יו"ד.'])
        self.assertEqual([c.before for c in changes], ['יו"ת', 'יו״ת'])
        self.assertEqual([c.start for c in changes], [0, len('יו"ת, ואחר כך לסימן ')])
        self.softmax.return_value = {12: 0.00001, 13: 0.18, 14: 0.0}
        self.assertIsNone(self.prefer("פרק ", 'יו"ת', " שחל בשבת"))
        self.softmax.return_value = {12: 1e-9, 13: 1e-12, 14: 0.0}
        self.assertIsNone(self.prefer("פרק ", 'יו"ת', ""))

    def test_protects_existing_abbreviations_and_hebrew_numerals_before_inference(self):
        original = ['הלכות יו"ת', 'פרק יו"ט', 'פרק יו״ר', 'סימן קמ"ח', 'פרק ט"ו', 'דף ט״ז', 'פרק י"ד']
        self.assertEqual(proofread(original, self.prefer), (original, []))
        self.model.assert_not_called()

    def test_unrelated_competitors_need_more_support_than_final_devoicing(self):
        for score, expected in [(0.0004, None), (0.003, None), (0.02, "הונה")]:
            with self.subTest(score=score):
                self.assertEqual(_choose("הונע", {"הונה": score, "הונא": 0.0002}, None), expected)
        self.assertIsNone(_choose("נקיי", {"נקי": 0.00014, "מקיי": 1e-10}, None))
        self.assertIsNone(_choose("שייף", {"זייף": 0.00035, "שייב": 4e-7}, None))


@unittest.skipUnless(os.environ.get("TRANSCRIPTION_TEST_HEBREW") == "1", "requires cached DictaBERT")
class CachedHebrewModelTests(unittest.TestCase):
    """Exercise the real tokenizer, model, candidate generation and thresholds offline."""

    def test_context_decides_between_same_sounding_words(self):
        scorer = load_scorer()
        self.assertEqual(scorer.propose("למשל שבת, באופן כללי אדם, ", "בשביל",
                                        " שבשבת הוא לא נוסע לעבודה. אבל"), "יודע")
        self.assertIsNone(scorer.propose("הוא לא אמר ", "לאף", " אחד."))
        for source, expected in [
            ("יש כאלה שרוצים לקרף אנשים אחרים", "יש כאלה שרוצים לקרב אנשים אחרים"),
            ("הוא ניסה לקרף את התפוח.", "הוא ניסה לקלף את התפוח."),
            ('הפרק שלנו הוא פרק יו"ת,', 'הפרק שלנו הוא פרק יו"ד,'),
            ('התחלנו בפרק יו״ת של הספר', 'התחלנו בפרק יו"ד של הספר'),
            ("את הלולף קונים לפני חג הסוכות.", "את הלולב קונים לפני חג הסוכות."),
        ]:
            with self.subTest(source=source):
                self.assertEqual(proofread([source], scorer)[0], [expected])
        for text in ('הלכות יו"ט שחל בשבת', 'יו״ר הוועדה', 'סימן קמ"ח', "נקיי הדעת שבירושלים.",
                     "הוא מחבר שני קרשים.", "לקלף תפוחים.", "שייף אותם ועשה אותם כמו חדשים,"):
            with self.subTest(text=text):
                self.assertEqual(proofread([text], scorer), ([text], []))
