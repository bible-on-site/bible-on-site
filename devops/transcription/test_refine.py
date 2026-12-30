"""Check lesson editing, attribution and local re-export without model downloads."""

import hashlib
import json
import os
import runpy
import sys
import unittest
import wave
from contextlib import redirect_stderr, redirect_stdout
from io import BytesIO, StringIO, TextIOWrapper
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from devops.transcription import __main__ as cli
from devops.transcription import proofread, refine, speakers
from devops.transcription.model import Segment, Transcript
from devops.transcription.pipeline import (
    ExportOptions,
    Lesson,
    build_article,
    export_transcript,
)
from devops.transcription.sources import materialize_source
from devops.transcription.speakers import Passage, Turn


def recognition():
    """Include a correction spanning a boundary and a question inside one segment."""
    return Transcript((
        Segment(0, 1, "  \u202bשבו הוא מחבר"),
        Segment(1, 2, "דן בביאור האצלות."),
        Segment(2, 8, "אסור. -למה? -ככה."),
    ), "he", 0.995, 8, {"audio": {"selected_audio_stream": 0}})


TURNS = [Turn(0, 4, 7), Turn(4, 6, 2), Turn(6, 8, 7)]


class LessonRenderingTests(unittest.TestCase):
    """Render dialogue without changing the speaker labels into recognized words."""

    def test_inline_turns_keep_source_index_and_split_without_pause(self):
        raw = recognition()
        lesson = refine.analyze(raw, TURNS, Mock(return_value=False), "initial")
        self.assertEqual(lesson.lecturer, 7)
        self.assertEqual(lesson.passages[-3:], [
            Passage(2, "אסור.", 7), Passage(2, "למה?", 2), Passage(2, "ככה.", 7)])
        article = build_article(raw, "שיעור", ExportOptions(), lesson)
        self.assertEqual(article.content, (
            "<p>שבו המחבר דן בביאור העצלות. אסור.</p>\n"
            "<p><strong>שואל (זהות לא ידועה):</strong> למה?</p>\n"
            "<p><strong>תשובת הרב:</strong> ככה.</p>\n"))
        self.assertEqual(raw, recognition())

    def test_escape_dialogue_and_label_once_per_turn_despite_wrapping_and_pauses(self):
        speech = ("<b>למה?</b>", "ועוד", "מה הדין?", "כן & לא", "כך", "מותר")
        raw = Transcript(tuple(Segment(i, i + 0.5, text) for i, text in enumerate(speech)),
                         "he", 1, 6, {})
        passages = [Passage(i, segment.text, 1 if i < 3 else 0)
                    for i, segment in enumerate(raw.segments)]
        lesson = Lesson(passages, 0, [], [], {})
        for options in (ExportOptions(paragraph_pause=0.5), ExportOptions(max_paragraph_characters=5)):
            with self.subTest(options=options):
                article = build_article(raw, "שיעור", options, lesson)
                self.assertEqual(article.content, (
                    "<p><strong>שואל (זהות לא ידועה):</strong> &lt;b&gt;למה?&lt;/b&gt;</p>\n"
                    "<p>ועוד</p>\n<p>מה הדין?</p>\n"
                    "<p><strong>תשובת הרב:</strong> כן &amp; לא</p>\n"
                    "<p>כך</p>\n<p>מותר</p>\n"))

    def test_uncertain_speech_stays_visible_without_fabricating_an_answer(self):
        lesson = Lesson([Passage(0, "איך?", 1), Passage(1, "עוד קול", None),
                         Passage(2, "לעניין זה", 0)], 0, [], [], {})
        result = build_article(recognition(), "שיעור", ExportOptions(), lesson)
        self.assertEqual(result.content, (
            "<p><strong>שואל (זהות לא ידועה):</strong> איך?</p>\n"
            "<p>עוד קול</p>\n<p>לעניין זה</p>\n"))

    def test_empty_display_pass_cannot_publish_a_blank_article(self):
        empty = Lesson([Passage(0, "\u200f", None)], None, [], [], {})
        with self.assertRaisesRegex(ValueError, "No speech"):
            build_article(recognition(), "שיעור", ExportOptions(), empty)


class RefinementTests(unittest.TestCase):
    """Use real source snapshots, export directories and CLI argument parsing."""

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.recording = self.root / "שיעור.wav"
        self.output = self.root / "lessons"
        self.models = self.root / "models"
        self.options = ["--lesson-models", str(self.models), "--output-dir", str(self.output)]
        self.write_wav(self.recording, 4096)
        self.engine = Mock(sample_rate=16000)
        self.engine.process.return_value.sort_by_start_time.return_value = TURNS
        self.loader = self.enterContext(patch.object(speakers, "load_diarizer", return_value=self.engine))
        self.load_real_scorer = proofread.load_scorer
        self.scorer = self.enterContext(patch.object(proofread, "load_scorer", return_value=Mock(return_value=False)))

    @staticmethod
    def write_wav(path, level):
        with wave.open(str(path), "wb") as recording:
            recording.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
            recording.writeframes(level.to_bytes(2, "little") * (8 * 16000))

    def export_raw(self):
        with materialize_source(str(self.recording)) as source:
            raw = export_transcript(source, recognition(), self.root / "raw", ExportOptions("שיעור <א>", 2.5, 80))
        return raw.directory / "transcript.json"

    def test_mismatched_recording_or_remote_uri_never_reaches_diarization(self):
        manifest = self.export_raw()
        self.write_wav(self.recording, 2048)
        for recording, expected in [(str(self.recording), "hash mismatch"), ("s3://archive/item", "local recording")]:
            with self.subTest(recording=recording), redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                self.assertEqual(refine.main([str(manifest), recording, *self.options]), 1)
                self.assertEqual(out.getvalue(), "")
                self.assertIn(expected, err.getvalue())
        self.engine.process.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_rejects_invalid_manifest_or_missing_track_before_decoding(self):
        path = self.export_raw()
        initial = path.read_bytes()
        processor = refine.LessonProcessor(self.models)
        for updates in ({"language": "en"}, {"model": {}}, {"segments": []},
                        *({"model": {"audio": {"selected_audio_stream": track}}} for track in (-1, False, None))):
            with self.subTest(updates=updates):
                manifest = json.loads(initial)
                manifest["transcription"].update(updates)
                path.write_text(json.dumps(manifest), encoding="utf-8")
                with self.assertRaises(ValueError):
                    processor.refine(path, str(self.recording), self.output)
        self.engine.process.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_cli_rejects_non_hebrew_or_remote_batch_before_loading_models(self):
        for args in (["--language", "auto"], ["s3://archive/lecture.wav"]):
            with self.subTest(args=args), redirect_stderr(StringIO()) as err:
                self.assertEqual(cli.main([str(self.recording), *args, *self.options]), 1)
                self.assertIn("--lesson-models requires local recordings and --language he", err.getvalue())
        self.loader.assert_not_called()
        self.scorer.assert_not_called()

    def test_study_book_is_local_and_ambiguous_selection_fails_closed(self):
        books = self.models / "study"
        books.mkdir(parents=True)
        path = books / "lesson.txt"
        path.write_text("דוגמה לספר לימוד", encoding="utf-8")
        processor = refine.LessonProcessor(self.models)
        self.assertEqual(processor.book.words, ("דוגמה", "לספר", "לימוד"))
        (books / "other.txt").write_text("חיבור נוסף", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "single study text"):
            refine.LessonProcessor(self.models)

    def test_only_configured_mishnah_enables_the_local_ranker_and_protects_speaker_changes(self):
        self.models.mkdir()
        library = self.models / "mishnah.tsv"
        library.touch()
        with (patch.object(refine.citations, "Library") as index,
              patch.object(refine.citations, "load_ranker") as ranker,
              patch.object(refine.citations, "Reviewer") as review):
            processor = refine.LessonProcessor(self.models)
        index.assert_called_once_with(None, library)
        review.assert_called_once_with(index.return_value, ranker.return_value)
        self.assertIs(processor.reviewer, review.return_value)
        raw = Transcript((Segment(0, 2, "הקדמה"), Segment(2, 6, "מדוע? כך."), Segment(9, 11, "סיום.")),
                         "he", 1, 11, {})
        texts = [segment.text for segment in raw.segments]
        spelling = Mock()
        scorer = proofread.ContextScorer(Mock(return_value=None), Mock(), spelling=spelling)
        review.return_value.review.return_value = (texts, [], {"quotation_evidence": []})
        result = refine.analyze(raw, TURNS, scorer, "input", reviewer=processor.reviewer)
        review.return_value.review.assert_called_once_with(texts, [texts[0], "", texts[2]], [], {2}, spelling)
        self.assertEqual(result.provenance["quotation_evidence"], [])

    @unittest.skipUnless(os.environ.get("TRANSCRIPTION_TEST_RABBINIC") == "1", "requires cached BEREL and DictaBERT")
    def test_recover_multiword_errors_without_a_handwritten_answer_or_chat_response(self):
        self.models.mkdir()
        (self.models / "mishnah.tsv").write_text(
            "יומא 8:9\tעבירות שבין אדם לחברו. אין יום הכפורים מכפר. עד שירצה את חברו.\n"
            "בבא בתרא 5:10\tהסיטון מקנח מדותיו אחת לשלשים יום.\n", encoding="utf-8")
        with patch.object(proofread, "load_scorer", self.load_real_scorer):
            processor = refine.LessonProcessor(self.models)
        self.addCleanup(processor.reviewer.library.db.close)
        segments = (Segment(0, 4, "עבירות שבין אדם לחברו אין יום כי הוא מוכר עד שיש צחרון."),
                    Segment(4, 6, "הקטון מקנך מידותיו אחת לשלושים יום."),
                    Segment(6, 9, "הוא מוכר פירות בשוק ואף אחד לא קונה."))
        raw = Transcript(segments, "he", 1, 9, {})
        lesson = refine.analyze(raw, [], processor.scorer, "input", reviewer=processor.reviewer)
        self.assertEqual([p.text for p in lesson.passages], [
            "עבירות שבין אדם לחברו אין יום הכיפורים מכפר עד שירצה את חברו.",
            "הסיטון מקנח מידותיו אחת לשלושים יום.", segments[2].text,
        ])
        self.assertEqual([e["reference"] for e in lesson.provenance["quotation_evidence"]],
                         ["יומא 8:9", "בבא בתרא 5:10"])

    def test_paragraph_model_sees_the_corrected_draft_and_preserves_offsets_and_raw_text(self):
        (self.models / "llm").mkdir(parents=True)
        processor = refine.LessonProcessor(self.models)
        raw = Transcript((Segment(0, 2, "הוא מחבר אומר מה חזר אומרים."),), "he", 1, 2, {})
        answer = {"edits": [{"i": 0, "old": "חזר", "new": 'חז"ל'}]}
        with patch.object(refine.local_llm, "serve") as serve:
            complete = serve.return_value.__enter__.return_value
            complete.return_value = {"choices": [{
                "finish_reason": "stop", "message": {"content": json.dumps(answer)},
            }]}
            lesson = refine.analyze(raw, [], processor.scorer, "input", context_models=processor.context_models)
            serve.assert_called_once_with(self.models)
            serve.return_value.__exit__.assert_called_once()
            self.assertIn("המחבר אומר", complete.call_args.args[0]["messages"][-1]["content"])
        self.assertEqual(lesson.passages[0].text, 'המחבר אומר מה חז"ל אומרים.')
        self.assertEqual(lesson.corrections[-1].start, raw.segments[0].text.index("חזר"))
        self.assertEqual(lesson.provenance["paragraph_sha256"], refine.local_llm.SHA256)
        self.assertEqual(lesson.provenance["prompt_sha256"], refine.contextual.PROMPT_DIGEST)

    def test_reading_does_not_absorb_spoken_explanation_or_compete_with_quotes(self):
        book = self.root / "book.txt"
        book.write_text("על כן צריך האדם לבדוק היטב שהלב נפתה בו לראות היתר בדבר ולעיין היטב הלאה.", encoding="utf8")
        raw = Transcript((
            Segment(0, 3, "על כן צריך האדם לבדוק היטב שהלב נבטא בו לראות היתר בדבר."),
            Segment(4, 7, "הוא לא רוצה להתיר לעצמו הליכה."),
            Segment(8, 10, "ולעיין היטב הלאה."),
        ), "he", 1, 10, {})
        study_book = refine.study.StudyText.read(book)
        reading = "הוא רוצה להתיר לעצמו הליכה."
        listen = Mock(return_value=reading)
        result = refine.analyze(raw, [], Mock(return_value=None), "run", book=study_book, recheck=listen)
        self.assertEqual([e.method for e in result.corrections], ["study-text", "audio-consensus"])
        self.assertEqual(result.passages[1].text, reading)
        self.assertEqual(result.provenance["study_text_sha256"], study_book.digest)
        self.assertEqual([c.args[1] for c in listen.call_args_list], [2, 7, 3, 4])
        self.assertEqual(raw.segments[1].text, "הוא לא רוצה להתיר לעצמו הליכה.")
        quotes = {0: [proofread.Correction(0, raw.segments[0].text.index("נבטא"), "נבטא", "נפתה", "verse")]}
        with patch.object(refine.quotations, "match_references", return_value=(quotes, "digest")):
            result = refine.analyze(raw, [], Mock(return_value=None), "run", references=book, book=study_book)
        self.assertEqual([e.method for e in result.corrections], ["verse"])
        self.assertEqual(result.passages[1].text, raw.segments[1].text)

    def test_optional_reference_and_acoustic_pass_share_audio_and_verify_each_segment_once(self):
        self.models.mkdir()
        (self.models / "recheck").mkdir()
        reference = b"verse\t" + "והיה עקב תשמעון את המשפטים".encode("utf8") + b"\n"
        (self.models / "references.txt").write_bytes(reference)
        raw = Transcript((
            Segment(0, 3, "והיה איקר תשמון,"),
            Segment(8, 10, "אדם, בשביל שבשבת זה לאף של גניבה."),
        ), "he", 1, 20, {"audio": {"selected_audio_stream": 0}})
        with materialize_source(str(self.recording)) as source:
            manifest = export_transcript(source, raw, self.root / "raw", ExportOptions()).directory
        verify = Mock(return_value="אדם יודע שבשבת זה לאו של גניבה.")
        self.scorer.return_value = proofread.ContextScorer(
            Mock(return_value=None), Mock(side_effect=["יודע", "לאו"]),
        )
        samples = range(20 * 16000)
        with (patch.object(refine.relisten, "load_verifier", return_value=verify),
              patch.object(refine, "decode_media", return_value=Mock(samples=samples)) as decode):
            processor = refine.LessonProcessor(self.models)
            result = processor.refine(manifest / "transcript.json", str(self.recording), self.output)
            decode.assert_called_once()
            self.engine.process.assert_called_once_with(samples)
            verify.assert_called_once_with(samples[16000:17 * 16000])
            self.engine.sample_rate = 48000
            with self.assertRaisesRegex(ValueError, "sample rates"):
                processor.refine(manifest / "transcript.json", str(self.recording), self.output)
        lesson = json.loads((result.directory / "transcript.json").read_bytes())["lesson"]
        self.assertEqual(lesson["provenance"]["rechecked_segments"], [1])
        self.assertEqual(lesson["provenance"]["reference_sha256"], hashlib.sha256(reference).hexdigest())
        self.assertEqual(lesson["provenance"]["recheck_revision"], refine.relisten.REVISION)
        self.assertEqual([e["method"] for e in lesson["corrections"]],
                         ["verse", "dictabert+audio", "dictabert+audio"])
        self.assertEqual(lesson["passages"][1]["text"], "אדם יודע שבשבת זה לאו של גניבה.")

    def test_refine_cli_handles_hebrew_paths_on_legacy_windows_pipes(self):
        for error in (None, OSError("הקלטה חסרה")):
            stdout = self.enterContext(TextIOWrapper(BytesIO(), encoding="cp1252"))
            stderr = self.enterContext(TextIOWrapper(BytesIO(), encoding="cp1252"))
            with (self.subTest(error=error), redirect_stdout(stdout), redirect_stderr(stderr),
                  patch.object(refine.LessonProcessor, "refine", side_effect=error,
                               return_value=Mock(directory=Path("תמלול")))):
                status = refine.main(["input.json", "שיעור.wav", *self.options])
                self.assertEqual(status, 1 if error else 0)
                stream = stderr if error else stdout
                stream.flush()
                self.assertIn(str(error) if error else "תמלול", stream.buffer.getvalue().decode("utf-8"))

    def test_refine_module_help_does_not_load_models(self):
        with patch.dict(sys.modules), patch("sys.argv", ["refine", "--help"]):
            sys.modules.pop(refine.__name__, None)
            with redirect_stdout(StringIO()) as out, self.assertRaises(SystemExit) as exited:
                runpy.run_module(refine.__name__, run_name="__main__")
        self.assertEqual(exited.exception.code, 0)
        self.assertIn("--lesson-models", out.getvalue())
        self.loader.assert_not_called()

    @unittest.skipUnless(os.getenv("TRANSCRIPTION_TEST_MEDIA") == "1", "Requires PyAV and NumPy")
    def test_refine_preserves_raw_export_and_links_review_evidence(self):
        path = self.export_raw()
        initial = path.read_bytes()
        with redirect_stdout(StringIO()) as out:
            self.assertEqual(refine.main([str(path), str(self.recording), *self.options]), 0)
        directory = Path(out.getvalue().strip())
        refined = json.loads((directory / "transcript.json").read_bytes())
        raw = json.loads(initial)
        self.assertEqual(path.read_bytes(), initial)
        self.assertNotEqual(raw["run_id"], refined["run_id"])
        self.assertNotIn("lesson", raw)
        for key in ("source", "transcription", "formatting"):
            self.assertEqual(refined[key], raw[key])
        lesson = refined["lesson"]
        self.assertEqual(lesson["provenance"]["input_run"], raw["run_id"])
        self.assertEqual(lesson["provenance"]["revision"], proofread.REVISION)
        self.assertEqual([turn["speaker"] for turn in lesson["turns"]], [7, 2, 7])
        self.assertEqual([edit["after"] for edit in lesson["corrections"]], ["המחבר", "העצלות"])
        article = (directory / "article.html").read_bytes()
        self.assertEqual(hashlib.sha256(article).hexdigest(), refined["article"]["content_sha256"])
        preview = (directory / "preview.html").read_text(encoding="utf-8")
        self.assertIn("שיעור &lt;א&gt;", preview)
        self.assertIn(article.decode("utf-8"), preview)
        self.assertIn("תשובת הרב:", preview)

    @unittest.skipUnless(os.getenv("TRANSCRIPTION_TEST_MEDIA") == "1", "Requires PyAV and NumPy")
    def test_colab_batch_releases_gpu_before_local_pass_and_preserves_order(self):
        other = self.root / "שני.wav"
        self.write_wav(other, 8192)
        with patch("devops.transcription.pipeline.ColabTranscriber") as backend:
            session = backend.return_value
            transcribe = session.__enter__.return_value.transcribe
            transcribe.return_value = recognition()

            def check_teardown(samples):
                session.__exit__.assert_called_once()
                self.assertEqual(transcribe.call_count, 2)
                self.assertEqual(len(samples), 8 * 16000)
                return self.engine.process.return_value

            self.engine.process.side_effect = check_teardown
            with redirect_stdout(StringIO()) as out:
                status = cli.main([str(self.recording), str(other), "--backend", "colab", *self.options])
        self.assertEqual(status, 0)
        self.loader.assert_called_once_with(self.models)
        self.scorer.assert_called_once_with()
        self.assertEqual([float(c.args[0][0]) for c in self.engine.process.call_args_list], [0.125, 0.25])
        outputs = [json.loads((Path(line) / "transcript.json").read_bytes()) for line in out.getvalue().splitlines()]
        self.assertEqual([item["source"]["filename"] for item in outputs], [self.recording.name, other.name])
        self.assertTrue(all(item["lesson"]["lecturer"] == 7 for item in outputs))
