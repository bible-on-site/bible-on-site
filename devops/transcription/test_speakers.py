"""Acoustic turns, including short interruptions within continuous speech."""

import sys
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from devops.transcription import speakers
from devops.transcription.model import Segment
from devops.transcription.speakers import (
    Passage,
    Turn,
    attribute,
    diarize,
    lecturer,
    load_diarizer,
)


class SpeakerTests(unittest.TestCase):
    def test_role_is_based_on_recording_duration_not_turn_count_or_cluster_id(self):
        self.assertEqual(lecturer([Turn(0, 2, 0), Turn(2, 18, 5), Turn(18, 19, 1)]), 5)
        self.assertIsNone(lecturer([Turn(0, 3, 0), Turn(3, 6, 1)]))
        self.assertIsNone(lecturer([]))
        for end in [0, float("nan"), float("inf")]:
            with self.assertRaises(ValueError):
                lecturer([Turn(0, end, 0)])

    def test_punctuation_alone_cannot_create_a_questioner(self):
        text = "ומה הדין? וכי נאמר כך? -ודאי שלא."
        segment = Segment(0, 5, text)
        for turns in [[Turn(0, 5, 7)], [Turn(5, 10, 6)], []]:
            self.assertEqual(attribute(0, segment, text, turns, 7), [Passage(0, text, 7)])
        self.assertEqual(attribute(0, segment, text, [], None), [Passage(0, text, None)])
        self.assertEqual(attribute(0, segment, "", [], 7), [Passage(0, "", None)])

    def test_two_voices_in_one_asr_segment(self):
        text = "וזה כל העניין. -האם זה מותר?"
        segment = Segment(10, 14, text)
        turns = [Turn(0, 12, 3), Turn(12, 14.1, 8)]
        self.assertEqual(attribute(4, segment, text, turns, 3), [
            Passage(4, "וזה כל העניין.", 3), Passage(4, "האם זה מותר?", 8),
        ])

    def test_overlapping_reply_and_followup(self):
        text = "גם ביום הראשון. -לא, רק אז. -ואחר כך מותר?"
        turns = [Turn(0, 6, 8), Turn(2, 4, 7)]
        passages = attribute(1, Segment(0, 6, text), text, turns, 7)
        self.assertEqual([(p.text, p.speaker) for p in passages],
                         [("גם ביום הראשון.", 8), ("לא, רק אז.", 7), ("ואחר כך מותר?", 8)])

    def test_short_question_without_final_punctuation_and_quiet_followup(self):
        turns = [Turn(0, 5, 4), Turn(5, 6.1, 9), Turn(6.1, 8, 4), Turn(8, 9, 9)]
        text = "צריך לשאול גם על זה או ש..."
        self.assertEqual(attribute(0, Segment(5, 7, text), text, turns, 4), [Passage(0, text, 9)])
        self.assertEqual(attribute(1, Segment(7.8, 8.8, "רק פעם"), "רק פעם", turns, 4),
                         [Passage(1, "רק פעם", 9)])

    def test_backchannels_do_not_outweigh_the_longer_question(self):
        turns = [Turn(0, 7, 4), Turn(7, 15, 9), Turn(9, 9.4, 4)]
        text = "ואם מדובר באדם אחר"
        self.assertEqual(attribute(0, Segment(5, 10, text), text, turns, 4), [Passage(0, text, 9)])

    def test_silence_and_short_noises_do_not_become_student_speech(self):
        self.assertIsNone(speakers._voice(0, 1, [], 7))
        self.assertIsNone(speakers._voice(0, 1, [Turn(0.3, 0.4, 9)], 7))
        self.assertEqual(speakers._voice(0, 1, [Turn(0, 15, 7), Turn(0, 0.3, 9)], 7), 7)
        self.assertEqual(speakers._voice(0, 3, [Turn(0, 20, 7), Turn(0, 1, 9)], 7), 7)
        text = "זה העניין"
        segment = Segment(0, 2, text)
        turns = [Turn(0, 5, 7), Turn(1, 1.6, 8)]
        self.assertEqual(attribute(3, segment, text, turns, 7), [Passage(3, text, 7)])
        turns.append(Turn(3, 5, 8))
        self.assertEqual(attribute(3, segment, text, turns, 7), [Passage(3, text, 7)])

    def test_track_and_sample_rate_must_match_whisper(self):
        engine = Mock(sample_rate=8000)
        with self.assertRaisesRegex(ValueError, "sample rates"):
            diarize(engine, Path("audio"), 1)
        engine.sample_rate = 16000
        turns = [Turn(0, 2, 7), Turn(2, 4, 8)]
        engine.process.return_value.sort_by_start_time.return_value = turns
        with patch.object(speakers, "decode_media") as decode:
            self.assertEqual(diarize(engine, Path("audio"), 1), turns)
            decode.assert_called_once_with(Path("audio"), audio_stream=1)
            engine.process.assert_called_once_with(decode.return_value.samples)

    def test_optional_dependency_and_model_integrity(self):
        with patch.dict(sys.modules, {"sherpa_onnx": None}), self.assertRaisesRegex(RuntimeError, "Install"):
            load_diarizer(Path("."))
        runtime = Mock()
        with TemporaryDirectory() as directory, patch.dict(sys.modules, {"sherpa_onnx": runtime}):
            root = Path(directory)
            (root / "segmentation.onnx").write_bytes(b"seg")
            (root / "embedding.onnx").write_bytes(b"emb")
            with self.assertRaisesRegex(ValueError, "checksum"):
                load_diarizer(root)
            runtime.OfflineSpeakerDiarization.assert_not_called()
            with patch.object(speakers, "SEGMENTATION", sha256(b"seg").hexdigest()), \
                    patch.object(speakers, "EMBEDDING", sha256(b"emb").hexdigest()):
                config = runtime.OfflineSpeakerDiarizationConfig.return_value
                config.validate.return_value = False
                with self.assertRaisesRegex(RuntimeError, "Invalid speaker"):
                    load_diarizer(root)
                config.validate.return_value = True
                self.assertIs(load_diarizer(root), runtime.OfflineSpeakerDiarization.return_value)
                runtime.OfflineSpeakerDiarization.assert_called_once_with(config)
