"""Exercise quotation retrieval and scoring locally with short Hebrew passages."""

import hashlib
from importlib.util import find_spec
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call, patch

from devops.transcription import passages
from devops.transcription.proofread import Correction

_PRINTED = "אין מערבין פירות בפירות אפילו חדשים בחדשים"
_HEARD = "אין מביאים פירות בפירות אפילו חדשים בחדשים"
_YOMA = "עבירות שבין אדם לחבירו. אין יום הכפורים מכפר. עד שירצה חברו."


class PassageInputsTests(unittest.TestCase):
    """Keep model loading optional and preserve the structure of both inputs."""

    def test_missing_dependencies_name_the_optional_install(self):
        for missing in ("minicons.scorer", "transformers"):
            modules = {"minicons.scorer": SimpleNamespace(MaskedLMScorer=Mock()), missing: None}
            with (self.subTest(missing=missing), patch.dict(sys.modules, modules),
                  self.assertRaisesRegex(RuntimeError, "requirements-lesson")):
                passages.load_ranker()
        with patch.dict(sys.modules, {"rapidfuzz": None}), self.assertRaisesRegex(RuntimeError, "RapidFuzz"):
            passages.Library(None, Path("unused"))

    def test_pinned_offline_ranker_compares_both_readings_with_the_word_metric(self):
        tokenizer, model, judge = Mock(), Mock(), Mock()
        modules = {
            "minicons.scorer": SimpleNamespace(MaskedLMScorer=judge),
            "transformers": SimpleNamespace(AutoTokenizer=tokenizer, BertForMaskedLM=model),
        }
        with patch.dict(sys.modules, modules):
            rank = passages.load_ranker()
        tokenizer.from_pretrained.assert_called_once_with(
            passages.MODEL, revision=passages.REVISION, local_files_only=True,
        )
        model.from_pretrained.assert_called_once_with(
            passages.MODEL, revision=passages.REVISION, local_files_only=True, use_safetensors=True,
        )
        judge.assert_called_once_with(model.from_pretrained.return_value.eval.return_value,
                                      tokenizer=tokenizer.from_pretrained.return_value, device="cpu")
        judge.return_value.sequence_score.return_value = [-6.7, -2.3]
        self.assertEqual(rank([_HEARD, _PRINTED]), [-6.7, -2.3])
        judge.return_value.sequence_score.assert_called_once_with([_HEARD, _PRINTED], PLL_metric="within_word_l2r")

    def test_readings_preserve_labels_and_never_cross_a_mishnah_or_study_line(self):
        path = Path(self.enterContext(TemporaryDirectory())) / "ספר.txt"
        path.write_text('תחילה. ושוב!\nאמרו (בבא מציעא ד:יא) חז"ל', encoding="utf-8-sig")
        data = f"יומא 8:9\t{_YOMA} דרשה נוספת.\nאבות 1:1\tמשה קיבל תורה מסיני.\n".encode("utf-8-sig")
        rows = list(passages._readings(path, data))
        self.assertEqual(rows[:3], [("תחילה", "study:1", 0), ("ושוב", "study:1", 0), ("אמרו חזל", "study:2", 0)])
        self.assertIn((_YOMA.replace(".", ""), "יומא 8:9", 1), rows)
        self.assertIn(("אין יום הכפורים מכפר עד שירצה חברו", "יומא 8:9", 1), rows)
        self.assertEqual(rows[-1], ("משה קיבל תורה מסיני", "אבות 1:1", 1))
        self.assertEqual(len(rows), 3 + 9 + 1)
        self.assertFalse(any("חברו דרשה נוספת משה" in text for text, _, _ in rows))
        with self.assertRaises(ValueError):
            list(passages._readings(None, "חסרה תווית".encode()))

    def test_sentence_boundaries_reset_at_speaker_silence_and_punctuation(self):
        lines = ["", 'אמרו חז"ל,', "אין מערבין", "מדוע?! מה הטעם:", "משום הונאה", "", "כך למדנו"]
        groups = list(passages.sentences(lines, {0, 3}))
        self.assertEqual([" ".join(w.text for w in group) for group in groups],
                         ['אמרו חז"ל אין מערבין', "מדוע", "מה הטעם", "משום הונאה", "כך למדנו"])
        for group in groups:
            for word in group:
                self.assertEqual(lines[word.index][word.start:word.end], word.text)
        long_line = " ".join([_PRINTED] * 5)
        groups = list(passages.sentences([long_line, "עוד שאלה"], set()))
        self.assertEqual([len(group) for group in groups], [35, 2])

    def test_prefixes_suffixes_and_displaced_words_do_not_belong_to_the_alignment(self):
        for left, window, right, blocked in [
            ("", "ש" + _HEARD, "", True),
            ("", _HEARD + "א", "", True),
            ("אין ", _PRINTED.replace("אין", "כיום"), "", True),
            ("", _PRINTED.removesuffix("בחדשים") + "וגם", " בחדשים", True),
            ("כך אמרו ", _HEARD, " במשנה", False),
            ("כאן ", _PRINTED.replace("אין", "הם"), "", False),
            ("", _PRINTED.removesuffix("בחדשים") + "בישנים", " דווקא", False),
        ]:
            with self.subTest(left=left, window=window, right=right):
                self.assertEqual(passages._displaced(left + window + right, _PRINTED,
                                                     len(left), len(left + window)), blocked)


@unittest.skipUnless(find_spec("rapidfuzz") and find_spec("tantivy"), "requires RapidFuzz and Tantivy")
class QuotationTests(unittest.TestCase):
    """Use real Tantivy indexes and RapidFuzz alignment, replacing only model calls."""

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.mishnah = self.root / "mishnah.tsv"
        self.mishnah.write_text(
            f"בבא מציעא 4:11\t{_PRINTED}.\nיומא 8:9\t{_YOMA}\n", encoding="utf-8", newline="\n",
        )
        self.library = self.open_library(None)
        self.rank = Mock(return_value=[-4.0, -3.0])
        self.reviewer = passages.Reviewer(self.library, self.rank)

    def open_library(self, book):
        library = passages.Library(book, self.mishnah)
        return library

    def test_only_complete_phrases_with_whole_word_edges_are_matched(self):
        for heard in [
            "", "כי אם לא", "למה אנחנו לומדים דווקא היום את הדברים האלה", _PRINTED,
            "מביאים פירות בפירות אפילו חדשים בחדשים", "אין מביאים פירות בפירות אפילו חדשים",
            "אין מביאים סחורה בסחורה אפילו חדשים בחדשים", "כשהתלמידיםמסביריםש" + _HEARD,
        ]:
            with self.subTest(heard=heard):
                self.assertIsNone(self.library.match(heard))
        for intro in ('חז"ל אמרו ', 'חז״ל אמרו '):
            match = self.library.match(intro + _HEARD + " כך כתוב")
            self.assertEqual((match.first, match.stop, match.phrase), (2, 9, _PRINTED))
            self.assertEqual(match.reference, "בבא מציעא 4:11")
            self.assertAlmostEqual(match.similarity, 92.85714, places=4)

    def test_partial_match_never_cuts_words_or_duplicates_adjacent_speech(self):
        for heard in ("ש" + _HEARD, _HEARD + "א", "אין כיום מערבין פירות בפירות אפילו חדשים בחדשים",
                      "אין מערבין פירות בפירות אפילו חדשים וגם בחדשים"):
            with self.subTest(heard=heard):
                self.assertIsNone(self.library.match(heard))
                self.assertEqual(self.reviewer.review([heard], [heard], [], set(), None)[:2], ([heard], []))
        self.rank.assert_not_called()

    def test_short_embedded_citation_cannot_complete_over_the_next_spoken_word(self):
        source = ["קראנו במשנה אין מערבין פירות בפירות אפילו חדשים בשוק"]
        revised, changes, _ = self.reviewer.review(source, source, [], set(), None)
        self.assertEqual((revised, changes), (source, []))
        self.rank.assert_not_called()
        self.assertIsNone(self.library.match(_PRINTED.replace("אין", "הם") + " בדרך כלל"))

    def test_operator_selected_book_preserves_its_own_readings_at_the_boundary(self):
        book = self.root / "ספר.txt"
        book.write_text("כל מעשיך יהיו לשם שמים בכל שעה.", encoding="utf-8")
        review = passages.Reviewer(self.open_library(book), self.rank)
        source = ["כפי שלמדנו כל מעשיך יהיו לשם שמים בכל שנה"]
        revised, edits, evidence = review.review(source, source, [], set(), None)
        self.assertEqual(revised, ["כפי שלמדנו כל מעשיך יהיו לשם שמים בכל שעה"])
        self.assertEqual(edits[0].before, "שנה")
        self.assertEqual(evidence["quotation_evidence"][0]["reference"], "study:1")

    def test_repeated_phrase_cannot_be_scored_at_an_ambiguous_location(self):
        heard = "אין מערבין בפירות בפירות אפילו חדשים בחדשים"
        self.assertIsNotNone(self.library.match(heard))
        self.assertEqual(self.reviewer.review([heard], [heard], [], set(), None)[:2], ([heard], []))
        self.rank.assert_not_called()

    def test_prefers_the_study_book_but_never_replaces_an_exact_reading(self):
        book = self.root / "ספר.txt"
        book.write_text(f"כותרת קצרה.\n{_PRINTED}.\nשורה שיש בה 123 ומספר מילים נוספות.\n"
                        + "דוגמה " * 30, encoding="utf-8")
        library = self.open_library(book)
        self.assertEqual(library.match(_HEARD).reference, "study:2")
        self.assertIsNone(library.match(_PRINTED))

    def test_alignment_across_segments_with_evidence_for_the_exact_spoken_window(self):
        source = ["כך כתוב אין", "מביאים פירות בפירות אפילו חדשים בחדשים כך אמרו."]
        revised, changes, metadata = self.reviewer.review(source, source, [], set(), None)
        self.assertEqual(revised, [source[0], source[1].replace("מביאים", "מערבין")])
        self.assertEqual(changes, [Correction(1, 0, "מביאים", "מערבין", "quotation")])
        self.rank.assert_called_once_with([_HEARD, _PRINTED])
        self.assertEqual(metadata, {
            "quotation_search": "tantivy", "mishnah_sha256": hashlib.sha256(self.mishnah.read_bytes()).hexdigest(),
            "quotation_model": passages.MODEL, "quotation_revision": passages.REVISION,
            "quotation_metric": passages.METRIC,
            "quotation_evidence": [{"index": 1, "start": 0, "reference": "בבא מציעא 4:11",
                                    "similarity": 92.86, "scores": [-4.0, -3.0]}],
        })

    def test_never_combines_two_speakers_or_scores_short_unrelated_or_overlong_speech(self):
        source = ["אין מביאים פירות", "בפירות אפילו חדשים בחדשים", "שאלה?", " ".join([_HEARD] * 6),
                  "האם מותר לאדם למכור את התבואה הישנה הזאת?"]
        revised, changes, _ = self.reviewer.review(source, source, [], {1}, None)
        self.assertEqual((revised, changes), (source, []))
        self.rank.assert_not_called()

    def test_prior_edits_shift_offsets_but_never_authorize_replacing_the_same_words(self):
        old, new = "הוא מחבר", "המחבר"
        source, draft = [f"{old} אומר. {_HEARD}."], [f"{new} אומר. {_HEARD}."]
        prior = Correction(0, 0, old, new, "author-context")
        revised, changes, _ = self.reviewer.review(source, draft, [prior], set(), None)
        self.assertEqual(revised, [f"{new} אומר. {_PRINTED}."])
        self.assertEqual(changes, [prior, Correction(0, source[0].index("מביאים"), "מביאים", "מערבין", "quotation")])
        existing = Correction(0, 4, "נותנים", "מביאים", "dictabert")
        original = [_HEARD.replace("מביאים", "נותנים")]
        revised, changes, _ = self.reviewer.review(original, [_HEARD], [existing], set(), None)
        self.assertEqual((revised, changes), ([_HEARD], [existing]))
        self.rank.assert_called_once()

    def test_rejects_stale_offsets_and_invalid_or_close_scores(self):
        with self.assertRaisesRegex(ValueError, "offset"):
            self.reviewer.review(["מילים אחרות"], [_HEARD], [], set(), None)
        for scores in [[], [-2.0], [-2.0, float("inf")], [float("nan"), -2.0]]:
            self.rank.return_value = scores
            with self.subTest(scores=scores), self.assertRaisesRegex(ValueError, "scores"):
                self.reviewer.review([_HEARD], [_HEARD], [], set(), None)
        self.rank.return_value = [-4.0, -3.01]
        revised, changes, metadata = self.reviewer.review([_HEARD], [_HEARD], [], set(), None)
        self.assertEqual((revised, changes, metadata["quotation_evidence"]), ([_HEARD], [], []))

    def recover(self, draft, printed=_PRINTED, spelling=None):
        words, = passages.sentences(draft, set())
        match = passages.Match(0, len(words), printed, "בבא מציעא 4:11", 90)
        return passages._recover(words, match, draft, {}, spelling)

    def test_no_insertions_deletions_negation_changes_or_rewriting_punctuation(self):
        for draft in [
            [_PRINTED], [_PRINTED.replace(" אפילו", "")], [_PRINTED.replace("אפילו", "אפילו אם")],
            [_PRINTED.replace("אין", "יש")], ['אין מביאי"ם פירות בפירות אפילו חדשים בחדשים'],
            ["אין מביאים, פירות בפירות אפילו חדשות בחדשים"],
            ["אין מערבין פירות בטעם אפילו ממש חדשים בחדשים"],
            ["אין מביאים פירות", "בפירות אפילו חדשות בחדשים"],
        ]:
            with self.subTest(draft=draft):
                self.assertIsNone(self.recover(draft))
        self.assertIsNone(self.recover([_HEARD], spelling=Mock(return_value="מביאים")))

    def test_spelling_checks_only_changed_words_between_two_separate_differences(self):
        draft = ["אין מביאים פירות בפירות אפילו חדשות בחדשים"]
        spell = Mock(side_effect=["מערבים", None])
        self.assertEqual(self.recover(draft, spelling=spell), Correction(
            0, 4, "מביאים פירות בפירות אפילו חדשות", "מערבים פירות בפירות אפילו חדשים", "quotation",
        ))
        self.assertEqual(spell.call_args_list, [
            call("אין ", "מערבין", " פירות בפירות אפילו חדשים בחדשים"),
            call("אין מערבים פירות בפירות אפילו ", "חדשים", " בחדשים"),
        ])

    def test_yoma_spelling_uses_one_complete_source_phrase_and_protects_negation(self):
        heard = _YOMA.replace(".", "").replace("הכפורים", "הכחורים")
        spell = Mock(return_value="הכיפורים")
        revised, changes, evidence = self.reviewer.review([heard], [heard], [], set(), spell)
        self.assertEqual(revised, [heard.replace("הכחורים", "הכיפורים")])
        self.assertEqual(changes[0].before, "הכחורים")
        self.assertEqual(evidence["quotation_evidence"][0]["reference"], "יומא 8:9")
        denied = [_YOMA.replace(".", "").replace("אין", "יש")]
        revised, changes, _ = self.reviewer.review(denied, denied, [], set(), None)
        self.assertEqual((revised, changes), (denied, []))
        self.rank.assert_called_once_with([heard, heard.replace("הכחורים", "הכיפורים")])

    def test_printed_defective_spelling_does_not_undo_full_spelling_in_the_draft(self):
        printed = _YOMA.replace(".", "")
        draft = printed.replace("הכפורים", "הכיפורים")
        self.assertIsNone(self.recover([draft], printed))
        heard = draft.replace("מכפר", "מקפר")
        self.assertEqual(self.recover([heard], printed),
                         Correction(0, heard.index("מקפר"), "מקפר", "מכפר", "quotation"))
