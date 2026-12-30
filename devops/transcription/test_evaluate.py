"""Exercise private excerpt evaluation against the real JiWER implementation."""

from contextlib import redirect_stderr, redirect_stdout
from importlib.util import find_spec
from io import StringIO
import json
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from devops.transcription.evaluate import evaluate, main


def sample():
    """Build synthetic segments with a speaker change and one lost negation."""
    return {
        "schema_version": 1,
        "transcription": {"segments": [
            {"text": "חזר אומרים"}, {"text": "גם הוא חושב מאוד"},
            {"text": "כאן אין שאלה."}, {"text": "מחוץ לטווח"},
        ]},
        "lesson": {"passages": [
            {"index": 0, "text": "חז״ל?", "speaker": 1},
            {"index": 0, "text": "אומרים,", "speaker": 0},
            {"index": 1, "text": "כך הוא חושב!"},
            {"index": 2, "text": "כאן שאלה."},
            {"index": 3, "text": "תיקון שלא נבדק"},
        ]},
    }


def references():
    """Use touching, unsorted ranges to check half-open indexing."""
    return [
        {"start": 2, "stop": 3, "text": "כאן אין שאלה"},
        {"start": 0, "stop": 2, "text": 'חז"ל אומרים\u200f כך-הוא חושב.'},
    ]


class InputTests(unittest.TestCase):
    """Reject invalid evidence before starting a comparison."""

    def test_requires_a_lesson_manifest_and_valid_ordered_passages(self):
        for invalid in [
            None, {}, {"schema_version": True}, {"schema_version": 2},
            {"transcription": []}, {"transcription": {"segments": []}},
            {"transcription": {"segments": [None]}}, {"transcription": {"segments": [{"text": 1}]}},
            {"lesson": {}}, {"lesson": {"passages": [{"index": 0, "text": " ... "}]}},
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                evaluate(sample() | invalid if invalid else invalid, references())
        for indices in [[-1], [4], [True], [0.5], [2, 1]]:
            manifest = sample()
            manifest["lesson"]["passages"] = [{"index": i, "text": "מילה"} for i in indices]
            with self.subTest(indices=indices), self.assertRaisesRegex(ValueError, "indices"):
                evaluate(manifest, references())

    def test_empty_and_overlapping_reviews_cannot_distort_the_denominator(self):
        first, second = references()
        for reviewed in [
            [], {}, [None], [{}], [first | {"text": 4}], [first | {"text": " \u200f!? "}],
            [first, first], [first, second | {"stop": 3}], [second, first | {"start": 1}],
        ]:
            with self.subTest(reviewed=reviewed), self.assertRaises(ValueError):
                evaluate(sample(), reviewed)

    def test_invalid_boundaries_are_never_truncated_or_coerced(self):
        for start, stop in [(False, 2), (0, True), (1.0, 2), (0, "1"), (-1, 1), (2, 2), (3, 2), (3, 5)]:
            with self.subTest(bounds=(start, stop)), self.assertRaisesRegex(ValueError, "indices"):
                evaluate(sample(), [{"start": start, "stop": stop, "text": "בדיקה"}])

    def test_missing_optional_dependency_is_actionable(self):
        with patch.dict(sys.modules, {"jiwer": None}), self.assertRaisesRegex(RuntimeError, "Install jiwer"):
            evaluate(sample(), references())

    def test_cli_reports_missing_and_malformed_files_without_disclosing_their_contents_or_names(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "private-name.json"
            for content in (None, "private-content", json.dumps(sample())):
                if content is not None:
                    path.write_text(content, encoding="utf-8")
                with redirect_stderr(StringIO()) as errors, redirect_stdout(StringIO()) as output:
                    self.assertEqual(main([str(path), str(path)]), 1)
                self.assertEqual(output.getvalue(), "")
                self.assertIn("Evaluation failed", errors.getvalue())
                self.assertNotIn("private-", errors.getvalue())


@unittest.skipUnless(find_spec("jiwer"), "Install the transcription CI or lesson dependencies")
class WordErrorTests(unittest.TestCase):
    """Use real word alignments and keep speaker labels out of the hypotheses."""

    def test_weighted_word_error_rate_and_local_regression_despite_global_improvement(self):
        report = evaluate(sample(), references())
        self.assertEqual(report["reference_words"], 8)
        self.assertEqual(report["raw"], {"wer": 3 / 8, "substitutions": 2, "insertions": 1, "deletions": 0})
        self.assertEqual(report["lesson"], {"wer": 1 / 8, "substitutions": 0, "insertions": 0, "deletions": 1})
        self.assertEqual(report["regressions"], 1)
        first, second = report["excerpts"]
        self.assertEqual((first["start"], first["stop"], first["reference_words"]), (0, 2, 5))
        self.assertFalse(first["regressed"])
        self.assertEqual(first["lesson"]["wer"], 0)
        self.assertTrue(second["regressed"])
        self.assertEqual(second["lesson"]["wer"], 1 / 3)

    def test_excerpts_align_separately_even_if_their_concatenations_would_match(self):
        manifest = sample()
        manifest["lesson"]["passages"] = [{"index": 1, "text": "חזר אומרים גם הוא חושב מאוד"}]
        report = evaluate(manifest, [
            {"start": 0, "stop": 1, "text": "חזר אומרים"},
            {"start": 1, "stop": 2, "text": "גם הוא חושב מאוד"},
        ])
        self.assertEqual(report["raw"]["wer"], 0)
        self.assertEqual(report["lesson"]["deletions"], 2)
        self.assertEqual(report["lesson"]["insertions"], 2)
        self.assertEqual(report["regressions"], 2)

    def test_flag_fails_on_a_worse_excerpt_only_and_cli_emits_metrics_without_private_text(self):
        with TemporaryDirectory() as directory:
            manifest, reviewed = (Path(directory) / name for name in ("private-lesson.json", "private-reviews.json"))
            manifest.write_text(json.dumps(sample(), ensure_ascii=False), encoding="utf-8")
            for rows, flags, expected in [
                (references(), [], 0),
                (references(), ["--fail-on-regression"], 2),
                (references()[1:], ["--fail-on-regression"], 0),
            ]:
                reviewed.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8-sig")
                argv = ["evaluate", str(manifest), str(reviewed), *flags]
                with (
                    patch.dict(sys.modules, {"faster_whisper": None, "torch": None}),
                    patch("sys.argv", argv),
                    redirect_stdout(StringIO()) as output,
                    redirect_stderr(StringIO()) as errors,
                    self.assertRaises(SystemExit) as result,
                ):
                    sys.modules.pop("devops.transcription.evaluate", None)
                    runpy.run_module("devops.transcription.evaluate", run_name="__main__")
                self.assertEqual(result.exception.code, expected)
                self.assertEqual(errors.getvalue(), "")
                report = json.loads(output.getvalue())
                self.assertEqual(len(report["excerpts"]), len(rows))
                self.assertNotRegex(json.dumps(report, ensure_ascii=False), r"[א-ת]|private-|speaker|text")
