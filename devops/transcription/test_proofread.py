"""Verify Hebrew lesson corrections without loading or downloading model weights."""

import sys
import unittest
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from devops.transcription.proofread import (
    MODEL,
    REVISION,
    Correction,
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

        vocab.update({"חומד": 8, "חומר": 9})
        tokenizer = SimpleNamespace(cls_token_id=1, mask_token_id=2, sep_token_id=3, get_vocab=lambda: vocab, encode=encode)
        self.tokenizer_loader = Mock(return_value=tokenizer)
        self.model_loader = Mock()
        self.model = self.model_loader.return_value.eval.return_value
        self.logits = MagicMock()
        self.model.return_value.logits = self.logits
        self.softmax = self.logits.__getitem__.return_value.softmax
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
        self.logits.__getitem__.assert_called_once_with((0, 65))
        self.softmax.assert_called_once_with(dim=-1)

    def test_rejects_unknown_or_unchanged_words_before_inference(self):
        for word in ("לפני", "חזר", "מילהלאמוכרת", "א" * 50):
            with self.subTest(word=word):
                self.assertIsNone(self.prefer("", word, ""))
        self.model.assert_not_called()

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

    def test_split_recognition_requires_stronger_absolute_support(self):
        for score, expected in [(0.0299, False), (0.03, True)]:
            with self.subTest(score=score):
                self.softmax.return_value = {8: score}
                self.assertEqual(self.prefer("", "חומט", ""), "חומד" if expected else None)
