"""Verify local audio checks with tiny fixtures and no network or model downloads."""

import hashlib
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from devops.transcription.relisten import HASHES, corroborates, load_verifier


class VerifierTests(unittest.TestCase):
    """Cover model integrity and prompt-free recognition on the supplied samples."""

    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.loader = Mock()
        self.modules = {"faster_whisper": SimpleNamespace(WhisperModel=self.loader)}
        self.hashes = {}
        for name in HASHES:
            data = name.encode("ascii")
            (self.directory / name).write_bytes(data)
            self.hashes[name] = hashlib.sha256(data).hexdigest()

    def test_verifies_and_reuses_local_cpu_model_on_independent_clips(self):
        with patch.dict(sys.modules, self.modules), patch.dict(HASHES, self.hashes):
            verify = load_verifier(self.directory)
        self.loader.assert_called_once_with(
            str(self.directory), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True,
        )
        transcribe = self.loader.return_value.transcribe
        transcribe.side_effect = [
            (iter([SimpleNamespace(text="  כך אמרו\u200f"), SimpleNamespace(text="חז״ל. ")]), None),
            (iter([]), None),
        ]
        samples = object()
        self.assertEqual(verify(samples), 'כך אמרו חז"ל.')
        transcribe.assert_called_once_with(
            samples, language="he", temperature=0.0, condition_on_previous_text=False,
            beam_size=5, without_timestamps=True,
        )
        self.assertEqual(verify(object()), "")
        self.loader.assert_called_once()

    def test_each_file_is_required_and_verified_before_native_loading(self):
        self.assertEqual(set(HASHES), {
            "config.json", "model.bin", "preprocessor_config.json", "tokenizer.json", "vocabulary.json",
        })
        with patch.dict(sys.modules, self.modules), patch.dict(HASHES, self.hashes):
            for name in HASHES:
                path = self.directory / name
                path.write_bytes(b"changed")
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, "checksum"):
                    load_verifier(self.directory)
                path.write_bytes(name.encode("ascii"))
            (self.directory / "tokenizer.json").unlink()
            with self.assertRaises(FileNotFoundError):
                load_verifier(self.directory)
        self.loader.assert_not_called()

    def test_missing_optional_runtime_is_actionable(self):
        with patch.dict(sys.modules, {"faster_whisper": None}):
            with self.assertRaisesRegex(RuntimeError, "faster-whisper"):
                load_verifier(self.directory)


class CorroborationTests(unittest.TestCase):
    """Require local word agreement without guessing across speech boundaries."""

    def test_accepts_hebrew_acronyms_and_ignores_punctuation_in_both_readings(self):
        text = "כך אמרו חזר, במסכת נדרים."
        self.assertTrue(corroborates(text, text.index("חזר"), "חזר", 'חז"ל', "כבר אמרו, חז״ל במסכת נדרים!"))
        self.assertFalse(corroborates(text, text.index("חזר"), "חזר", 'חז"ל', "כפי שאמרו חז״ל במסכת נדרים"))
        text = 'לפי חז"ל האווירה פוגעת באדם.'
        self.assertTrue(corroborates(text, text.index("האווירה"), "האווירה", "העבירה", "חז״ל, העבירה פוגעת"))

    def test_requires_both_immediate_neighbors_and_no_competing_original(self):
        text = "צריך להימנע מכל אווירה קטנה."
        for heard in [
            "", "מכל אווירה קטנה", "עבירה קטנה", "מכל עבירה", "מכל עבירה חמורה",
            "עבירה מכל קטנה", "מכל סוג עבירה קטנה", "מכל עבירה אפילו קטנה",
            "מכל עבירה קטנה, מכל אווירה קטנה.",
            "מכל עבירה קטנה, מכל פעולה קטנה.",
        ]:
            with self.subTest(heard=heard):
                self.assertFalse(corroborates(text, text.index("אווירה"), "אווירה", "עבירה", heard))
        self.assertTrue(corroborates(
            text, text.index("אווירה"), "אווירה", "עבירה", "אווירה טובה. להימנע מכל עבירה קטנה.",
        ))

    def test_abstains_at_edges_stale_offsets_and_partial_or_non_hebrew_words(self):
        for text, start in [
            ("אווירה קטנה", 0), ("מכל אווירה.", 4), ("מכל אווירה קטנה", -1),
            ("מכל אווירה קטנה", 3), ("מכלאווירה קטנה", 3), ("מכל אווירהקטנה", 4),
            ("123 אווירה קטנה", 4), ("מכל אווירה ABC", 4),
        ]:
            with self.subTest(text=text, start=start):
                self.assertFalse(corroborates(text, start, "אווירה", "עבירה", text.replace("אווירה", "עבירה ")))
