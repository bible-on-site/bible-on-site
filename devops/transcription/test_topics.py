"""Exercise complete-lesson routing independently of the operator's private recordings."""

from importlib.util import find_spec
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from devops.transcription import passages, refine, topics
from devops.transcription.model import Segment, Transcript


def answer(primary, secondary="none"):
    labels = json.dumps({"primary": primary, "secondary": secondary})
    return {"choices": [{"finish_reason": "stop", "message": {"content": labels}}]}


class ClassificationTests(unittest.TestCase):
    def test_samples_across_long_lectures_and_bounds_title_and_input(self):
        complete = Mock(return_value=answer("tanakh", "halakha"))
        texts = ["פתיחה", "שיעור " * 6000, "דיון מרכזי", "שיעור " * 6000, "סיום"]
        self.assertEqual(topics.classify(texts, "כותרת" * 300, complete), ("tanakh", "halakha"))
        complete.assert_called_once()
        request = complete.call_args.args[0]
        self.assertTrue(request["response_format"]["json_schema"]["strict"])
        data = json.loads(request["messages"][-1]["content"])
        self.assertEqual(len(data["כותרת"]), 120)
        samples = data["קטעים"]
        self.assertTrue(samples[0].startswith("פתיחה"))
        self.assertIn("דיון מרכזי", samples[4])
        self.assertTrue(samples[-1].endswith("סיום"))
        self.assertLessEqual(sum(map(len, samples)), 2160)

    def test_no_guess_from_a_filename_or_an_incomplete_or_untrusted_generation(self):
        complete = Mock()
        self.assertEqual(topics.classify(["..."], "פרשת השבוע", complete), ("unknown",))
        complete.assert_not_called()
        truncated = answer("tanakh")
        truncated["choices"][0]["finish_reason"] = "length"
        for result in [
            {}, {"choices": []}, {"choices": [{"message": {"content": "broken"}}]}, truncated,
            answer("unknown", "tanakh"), answer("halakha", "../custom"), answer([]), answer("invalid"),
            {"choices": [{"finish_reason": "stop", "message": {"content": "[]"}}]},
            {"choices": [{"finish_reason": "stop", "message": {"content": '{"primary":"tanakh"}'}}]},
        ]:
            with self.subTest(response=result):
                self.assertEqual(topics.classify(["דברי תורה"], "", Mock(return_value=result)), ("unknown",))

    def test_single_label_and_duplicates(self):
        for label in ("mussar", "tanakh", "halakha"):
            self.assertEqual(topics._labels(answer(label, label)), (label,))
        self.assertEqual(topics._labels(answer("other")), ("other",))


@unittest.skipUnless(find_spec("rapidfuzz") and find_spec("tantivy"), "requires RapidFuzz and Tantivy")
class LibraryRoutingTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.folder = self.root / "topics"
        self.folder.mkdir()
        self.mishnah = self.root / "mishnah.tsv"
        self.mishnah.write_text("אבות 1:1\tמשה קיבל תורה מסיני ומסרה ליהושע\n", encoding="utf-8")
        self.printed = "צריך שישמיע לאוזניו מה שהוא מוציא בפיו"
        self.heard = self.printed.replace("לאוזניו", "לאדניו")
        (self.folder / "shulchan-arukh.tsv").write_text("הלכה\t" + self.printed, encoding="utf-8")
        (self.folder / "extra.tsv").write_text("malformed", encoding="utf-8")

    def test_independent_batch_views_reuse_indexes_without_leaking_previous_topics(self):
        for name in topics.COLLECTIONS - {"shulchan-arukh"}:
            (self.folder / f"{name}.tsv").write_text("מקור\tוירא אליו באלוני ממרא", encoding="utf-8")
        library = passages.Library(None, self.mishnah)
        bible = library.for_lesson(("tanakh", "mussar"))
        self.assertEqual(bible.provenance["topic_sources"], ["commentaries", "midrash-rabbah"])
        self.assertIsNone(bible.match(self.heard))
        self.assertEqual(len(library._indexes), 2)
        both = library.for_lesson(("halakha", "tanakh"))
        self.assertEqual(both.provenance["missing_topic_sources"], [])
        self.assertEqual(len(both.collections), 7)
        self.assertEqual(both.match(self.heard).reference, "topic:shulchan-arukh:הלכה")
        self.assertIs(both.collections[-1], bible.collections[-1])
        self.assertIsNone(library.for_lesson(("other",)).match(self.heard))
        self.assertNotIn("topic:shulchan-arukh_sha256", bible.provenance)
        self.assertNotIn("lesson_topics", library.provenance)
        for view in (library, bible, both, library.for_lesson(("unknown",))):
            self.assertEqual(view.match("משה כיבל תורה מסיני ומסרה ליהושע").reference, "אבות 1:1")

    def test_selected_source_supplies_evidence_only_after_alignment_and_scoring(self):
        rank = Mock(return_value=[-8, -5])
        reviewer = passages.Reviewer(passages.Library(None, self.mishnah), rank)
        raw = Transcript((Segment(0, 2, self.heard),), "he", 1, 2, {})
        no_edits = {"choices": [{"finish_reason": "stop", "message": {"content": '{"edits":[]}'}}]}
        with patch.object(refine.local_llm, "serve") as serve:
            complete = serve.return_value.__enter__.return_value
            complete.side_effect = [no_edits, answer("halakha"), no_edits, answer("other")]

            def analyze():
                return refine.analyze(raw, [], Mock(return_value=False), "input", reviewer=reviewer,
                                      context_models=self.root, title="הלכות תפילה")

            lesson, unrelated = analyze(), analyze()
        self.assertIn("הלכות תפילה", complete.call_args.args[0]["messages"][-1]["content"])
        self.assertEqual(lesson.passages[0].text, self.printed)
        evidence = lesson.provenance
        self.assertEqual(evidence["lesson_topics"], ["halakha"])
        self.assertEqual(evidence["topic_sources"], ["shulchan-arukh"])
        self.assertEqual(evidence["missing_topic_sources"], ["mishneh-torah", "mishnah-berurah", "arukh-hashulchan"])
        self.assertEqual(evidence["quotation_evidence"][0]["reference"], "topic:shulchan-arukh:הלכה")
        self.assertEqual(unrelated.passages[0].text, self.heard)
        self.assertEqual(unrelated.provenance["topic_sources"], [])
        rank.assert_called_once_with([self.heard, self.printed])

    def test_reading_inside_long_commentary_has_two_verified_words_at_each_end(self):
        original = "והנה עיקר הדבר תלוי בפירוש הפסוק ולפיכך האריך הכתוב בענין הזה"
        heard = original.replace("האריך", "העריך")
        text = f"הקדמה לדבריו כאן וביאור הענין {original} ומכאן נלמד עוד טעם אחר לדברים"
        path = self.folder / "commentaries.tsv"
        path.write_text(f"מפרש על בראשית 1:1\t{text}", encoding="utf-8")
        library = passages.Library(None, self.mishnah).for_lesson(("tanakh",))
        match = library.match(heard)
        self.assertEqual((match.first, match.stop, match.phrase), (0, 11, original))
        self.assertIsNone(library.match(original))
        self.assertIsNone(library.match(text))
        for draft in (
            heard.replace("עיקר", "עקר"), heard.replace("בענין", "בעניין"),
            heard.split(" תלוי ")[-1], heard.replace("בפירוש הפסוק", "בכוונת המדרש"),
        ):
            with self.subTest(draft=draft):
                self.assertIsNone(library.match(draft))
