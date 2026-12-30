"""Exercise Google Colab transcription orchestration, validation and VM teardown."""

from dataclasses import FrozenInstanceError
import gzip
from io import StringIO
import json
from pathlib import Path
import runpy
from subprocess import DEVNULL, TimeoutExpired  # nosec B404: test constants and exception fixtures only.
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from devops.transcription.colab import (
    _CliResult,
    _EVENT_PREFIX,
    _REMOTE_WORKER_SOURCE,
    _WORKER_JSON_PREFIX,
    ColabConfig,
    ColabTranscriber,
    _remote_content_path,
    _resolve_executable,
    remote_runtime_packages,
)
from devops.transcription.model import ModelConfig, Segment, Transcript


def _gzip_payload(payload: object) -> bytes:
    """Encode a JSON fixture matching the remote worker's result.json.gz format."""
    return gzip.compress(json.dumps(payload, ensure_ascii=False).encode("utf-8"), mtime=0)


class ColabConfigTests(unittest.TestCase):
    """Validate Colab options up front before allocating billable compute."""

    def test_defaults_and_case_normalization(self):
        config = ColabConfig(gpu="l4", session="rabbi_exp-1.0", auth="adc")
        self.assertEqual(config.gpu, "L4")
        self.assertEqual(config.session, "rabbi_exp-1.0")
        self.assertEqual(config.auth, "adc")
        with self.assertRaises(FrozenInstanceError):
            config.gpu = "T4"

    def test_invalid_colab_options_are_rejected(self):
        cases = [
            {"gpu": "V100"},
            {"gpu": ""},
            {"gpu": 123},
            {"high_mem": "yes"},
            {"keep_session": 1},
            {"session": ""},
            {"session": "-bad"},
            {"session": "bad/name"},
            {"session": "שלום"},
            {"session": "a" * 65},
            {"command": ""},
            {"command": "   "},
            {"command": "colab\nbad"},
            {"cli_config": ""},
            {"cli_config": "  "},
            {"cli_config": "cfg\x00.json"},
            {"auth": "api-key"},
            {"upload_chunk_bytes": 512},
            {"upload_chunk_bytes": True},
            {"upload_chunk_bytes": "8192"},
            {"min_compute_units": 0.5},
            {"min_compute_units": float("nan")},
            {"min_compute_units": True},
            {"min_compute_units": "5"},
            {"max_compute_units_spend": 0.0},
            {"max_compute_units_spend": -1.0},
            {"max_compute_units_spend": float("inf")},
            {"max_compute_units_spend": False},
            {"max_compute_units_spend": "10"},
        ]
        for kwargs in cases:
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                ColabConfig(**kwargs)


class ColabHelpersTests(unittest.TestCase):
    """Verify requirements parsing, executable lookup and remote path guards."""

    def test_remote_packages_include_linux_cuda_and_exclude_boto3_and_win32(self):
        packages = remote_runtime_packages()
        self.assertTrue(any(item.startswith("faster-whisper==") for item in packages))
        self.assertTrue(any(item.startswith("ctranslate2==") for item in packages))
        self.assertTrue(any(item.startswith("av==") for item in packages))
        self.assertTrue(any(item.startswith("nvidia-cudnn-cu12==") for item in packages))
        self.assertIn("nvidia-cublas-cu12==12.9.3.13", packages)
        self.assertNotIn("nvidia-cublas-cu12==12.9.2.10", packages)
        self.assertFalse(any(item.startswith("boto3==") for item in packages))

    def test_empty_requirements_files_fail_closed(self):
        with TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / "requirements.txt").write_text("# comment only\nboto3==1.0.0\n", encoding="utf-8")
            (root / "requirements-cuda.txt").write_text(
                'nvidia-cublas-cu12==1.0; sys_platform == "win32"\n', encoding="utf-8"
            )
            with self.assertRaisesRegex(RuntimeError, "No remote transcription packages"):
                remote_runtime_packages(root)

    def test_executable_resolution_handles_paths_and_lookup_failures(self):
        with TemporaryDirectory() as temp_dir:
            binary = Path(temp_dir) / "colab.exe"
            with self.assertRaisesRegex(RuntimeError, "does not exist"):
                _resolve_executable(str(binary))
            binary.write_bytes(b"exe")
            self.assertEqual(_resolve_executable(str(binary)), str(binary.resolve()))
        with TemporaryDirectory() as fake_home:
            with (
                patch("devops.transcription.colab.shutil.which", return_value=None),
                patch("devops.transcription.colab.Path.home", return_value=Path(fake_home)),
            ):
                with self.assertRaisesRegex(RuntimeError, "not found on PATH"):
                    _resolve_executable("colab")
                uv_bin = Path(fake_home) / ".local" / "bin"
                uv_bin.mkdir(parents=True)
                uv_colab = uv_bin / ("colab.exe" if sys.platform == "win32" else "colab")
                uv_colab.write_bytes(b"exe")
                self.assertEqual(_resolve_executable("colab"), str(uv_colab))
        with patch("devops.transcription.colab.shutil.which", return_value="/usr/bin/colab"):
            self.assertEqual(_resolve_executable("colab"), "/usr/bin/colab")

    def test_remote_content_path_requires_content_prefix(self):
        self.assertEqual(_remote_content_path("/content/.bos/file.bin"), "content/.bos/file.bin")
        with self.assertRaisesRegex(ValueError, "/content/"):
            _remote_content_path("/outside-content/escape")


class FakePopen:
    """Simulate streaming stdout lines from a colab exec subprocess."""

    def __init__(self, stdout_lines: list[str], stderr_text: str = "", returncode: int = 0):
        """Store fixture streams for deterministic context-managed reading."""
        self.stdin = StringIO()
        self.stdout = iter(stdout_lines)
        self.stderr = StringIO(stderr_text)
        self._returncode = returncode

    def __enter__(self):
        """Enter the simulated subprocess context."""
        return self

    def __exit__(self, exc_type, exc, tb):
        """Exit without suppressing exceptions."""
        return False

    def wait(self) -> int:
        """Return the configured subprocess exit status."""
        return self._returncode


class ColabTranscriberTests(unittest.TestCase):
    """Exercise session allocation, chunked upload, streaming events and teardown."""

    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.binary = self.root / "colab.exe"
        self.binary.write_bytes(b"binary")
        self.media = self.root / "שיעור א.WAV"
        self.media.write_bytes(b"A" * 1500 + b"B" * 1200)

    def _valid_payload(self, device_name: str | None = "Tesla T4") -> dict[str, object]:
        payload: dict[str, object] = {
            "language": "he",
            "language_probability": 0.99,
            "duration": 18.5,
            "segments": [
                {"start": 0.0, "end": 2.5, "text": " שלום עולם"},
                {"start": 3.0, "end": 6.0, "text": " מסילת ישרים"},
            ],
            "model": {
                "model_id": "ivrit-ai/whisper-large-v3-ct2",
                "revision": "e9ed4a4a98d761b0f617d668303de2c514236c66",
                "device": "cuda",
                "compute_type": "float32",
            },
        }
        if device_name is not None:
            payload["device_name"] = device_name
        return payload

    @staticmethod
    def _usage_output(balance: float = 200.0, rate: float = 1.96, assignments: int = 1) -> str:
        return (
            f"Current balance: {balance:.2f} compute units\n"
            f"Usage rate: {rate:.2f}/hr\n"
            f"Active assignments: {assignments}\n"
        )

    def test_purchase_or_unknown_action_is_rejected_before_executable_lookup(self):
        runner = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
        with patch("devops.transcription.colab._resolve_executable") as lookup:
            for args in (["pay"], ["unknown"], []):
                with self.subTest(args=args), self.assertRaisesRegex(ValueError, "Unsupported Colab CLI action"):
                    runner._run_cli(args)
            lookup.assert_not_called()

    def test_existing_batch_scripts_are_rejected_before_use_and_never_cached(self):
        for suffix in (".cmd", ".BaT"):
            script = self.binary.with_suffix(suffix)
            script.touch()
            runner = ColabTranscriber(ModelConfig(), ColabConfig(command=str(script)))
            with self.subTest(suffix=suffix), self.assertRaisesRegex(ValueError, "batch script"):
                runner._cli_prefix()
            self.assertIsNone(runner._executable)

    def test_ephemeral_session_bootstraps_once_chunks_uploads_and_stops(self):
        run_calls: list[list[str]] = []
        uploaded_chunks: list[bytes] = []
        diagnostics: list[tuple[str, dict[str, object]]] = []

        def fake_run(command, **kwargs):
            self.assertIs(kwargs["shell"], False)
            args = command[1:]
            run_calls.append(args)
            if args[0] == "exec" and kwargs.get("input") is not None:
                compile(kwargs["input"], "<colab-exec-run>", "exec")
            if args[0] == "usage":
                return _CliResult(0, self._usage_output(), "")
            if args[0] == "upload" and "jobs/" in args[4]:
                uploaded_chunks.append(Path(args[3]).read_bytes())
            if args[0] == "download":
                Path(args[4]).write_bytes(_gzip_payload(self._valid_payload()))
            return _CliResult(0, "", "")

        def streaming_popen(command, **kwargs):
            self.assertIs(kwargs["shell"], False)

            class CapturingStdin(StringIO):
                def close(self):
                    script = self.getvalue()
                    super().close()
                    compile(script, "<colab-exec-stream>", "exec")
                    marker = '"expected_result_tag": "'
                    tag = script.split(marker, 1)[1].split('"', 1)[0]
                    proc.stdout = iter([
                        "unrelated banner\n",
                        f'{_EVENT_PREFIX}{json.dumps({"event": "log", "message": "Transcribed 6.0 / 18.5 seconds"})}\n',
                        f'{_EVENT_PREFIX}{json.dumps({"event": "recognition_started", "recognition_elapsed_seconds": 0.0})}\n',
                        f'{_EVENT_PREFIX}{json.dumps({"event": "segment", "recognition_elapsed_seconds": 1.2, "segment": {"text": "שלום"}})}\n',
                        f'{_EVENT_PREFIX}{json.dumps({"event": "done", "ok": True, "result_sha256": tag})}\n',
                    ])

            proc = FakePopen([])
            proc.stdin = CapturingStdin()
            return proc

        colab_cfg = ColabConfig(command=str(self.binary), upload_chunk_bytes=1024)
        with (
            patch("devops.transcription.colab.subprocess.run", side_effect=fake_run),
            patch("devops.transcription.colab.subprocess.Popen", side_effect=streaming_popen),
        ):
            with ColabTranscriber(
                ModelConfig(),
                colab_cfg,
                diagnostic_hook=lambda kind, ev: diagnostics.append((kind, ev)),
            ) as transcriber:
                self.assertIsNone(transcriber._session_name)
                first = transcriber.transcribe(self.media)
                second_media = self.root / "noext"
                second_media.write_bytes(b"C" * 100)
                second = transcriber.transcribe(second_media)

        self.assertEqual(b"".join(uploaded_chunks[:3]), self.media.read_bytes())
        self.assertEqual(first.segments, (
            Segment(0.0, 2.5, " שלום עולם"),
            Segment(3.0, 6.0, " מסילת ישרים"),
        ))
        self.assertEqual(first.model["backend"], "colab")
        self.assertEqual(first.model["colab"], {"gpu": "T4", "high_mem": False, "device_name": "Tesla T4"})
        self.assertEqual(second.duration, 18.5)
        self.assertEqual([item[0] for item in diagnostics], [
            "recognition_started", "segment", "recognition_started", "segment",
        ])
        new_commands = [args for args in run_calls if args[0] == "new"]
        stop_commands = [args for args in run_calls if args[0] == "stop"]
        self.assertEqual(len(new_commands), 1)
        self.assertEqual(len(stop_commands), 1)

    def test_reuses_existing_named_session_without_stopping_it(self):
        commands: list[list[str]] = []

        def fake_run(command, **kwargs):
            commands.append(command[1:])
            if "usage" in command:
                return _CliResult(0, self._usage_output(), "")
            if "download" in command:
                Path(command[-1]).write_bytes(_gzip_payload(self._valid_payload(device_name=None)))
            return _CliResult(0, "ACTIVE", "")

        def streaming_popen(command, **kwargs):
            proc = FakePopen([])

            class CapturingStdin(StringIO):
                def close(self):
                    tag = self.getvalue().split('"expected_result_tag": "', 1)[1].split('"', 1)[0]
                    super().close()
                    proc.stdout = iter([
                        f'{_EVENT_PREFIX}{json.dumps({"event": "done", "ok": True, "result_sha256": tag})}\n',
                    ])

            proc.stdin = CapturingStdin()
            return proc

        colab_cfg = ColabConfig(
            command=str(self.binary),
            session="existing-gpu",
            auth="adc",
            cli_config=str(self.root / "sessions.json"),
        )
        with (
            patch("devops.transcription.colab.subprocess.run", side_effect=fake_run),
            patch("devops.transcription.colab.subprocess.Popen", side_effect=streaming_popen),
        ):
            with ColabTranscriber(ModelConfig(), colab_cfg) as transcriber:
                result = transcriber.transcribe(self.media)

        self.assertNotIn("device_name", result.model["colab"])
        self.assertEqual(commands[0][:2], ["--auth", "adc"])
        self.assertIn("usage", commands[0])
        self.assertIn("status", commands[1])
        self.assertFalse(any("new" in cmd for cmd in commands))
        self.assertFalse(any("stop" in cmd for cmd in commands))

    def test_allocates_missing_named_session_with_high_mem_and_honors_keep(self):
        commands: list[list[str]] = []

        def fake_run(command, **kwargs):
            commands.append(command[1:])
            if "usage" in command:
                return _CliResult(0, self._usage_output(), "")
            if "status" in command:
                return _CliResult(1, "", "[colab] Session 'kept-session' not found.")
            return _CliResult(0, "", "")

        colab_cfg = ColabConfig(
            command=str(self.binary),
            gpu="L4",
            high_mem=True,
            session="kept-session",
            keep_session=True,
        )
        with patch("devops.transcription.colab.subprocess.run", side_effect=fake_run):
            with ColabTranscriber(ModelConfig(), colab_cfg) as transcriber:
                session_name = transcriber._ensure_session()
                self.assertEqual(session_name, "kept-session")
                self.assertEqual(transcriber._ensure_session(), "kept-session")
        self.assertTrue(any(cmd[:5] == ["new", "-s", "kept-session", "--gpu", "L4"] and "--high-mem" in cmd for cmd in commands))
        self.assertFalse(any(cmd[0] == "stop" for cmd in commands))

    def test_failed_session_probe_never_allocates_a_duplicate(self):
        config = ColabConfig(command=str(self.binary), session="busy")
        with patch("devops.transcription.colab.subprocess.run", side_effect=[
            _CliResult(0, self._usage_output(), ""),
            _CliResult(1, "", "connection reset"),
        ]) as cli:
            with ColabTranscriber(ModelConfig(), config) as runner:
                with self.assertRaisesRegex(RuntimeError, "duplicate allocation"):
                    runner.transcribe(self.media)
            self.assertEqual([call.args[0][1] for call in cli.call_args_list], ["usage", "status"])

    def test_close_handles_unstarted_and_stop_failures_honestly(self):
        transcriber = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
        self.assertIsNone(transcriber.close())

        def failing_stop(command, **kwargs):
            if command[1] == "usage":
                return _CliResult(0, self._usage_output(), "")
            if command[1] == "stop":
                return _CliResult(1, "", "network error")
            return _CliResult(0, "", "")

        with patch("devops.transcription.colab.subprocess.run", side_effect=failing_stop):
            manual = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
            manual._ensure_session()
            with self.assertRaisesRegex(RuntimeError, "Failed to stop Google Colab session"):
                manual.close()
            name = manual._session_name
            self.assertIsNotNone(name)
            with patch("devops.transcription.colab.subprocess.run", return_value=_CliResult(0, "", "")) as cli:
                manual.close()
                self.assertIsNone(manual._session_name)
                self.assertEqual(cli.call_args.args[0][1:], ["stop", "-s", name])

            with self.assertRaisesRegex(ValueError, "boom"):
                with ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary))) as active:
                    active._ensure_session()
                    raise ValueError("boom")

    def test_authentication_and_cli_errors_are_actionable(self):
        for auth_prompt in (
            "To authorize colab-cli, visit this URL",
            "Enter the authorization code:",
            "No valid default credentials found",
        ):
            with self.subTest(auth_prompt=auth_prompt):
                with patch(
                    "devops.transcription.colab.subprocess.run",
                    return_value=_CliResult(1, "", auth_prompt),
                ):
                    transcriber = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
                    with self.assertRaisesRegex(RuntimeError, "not authenticated"):
                        transcriber._ensure_session()

        with patch(
            "devops.transcription.colab.subprocess.run",
            return_value=_CliResult(2, "", ""),
        ):
            transcriber = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
            with self.assertRaisesRegex(RuntimeError, "exit code 2"):
                transcriber._ensure_session()

    def test_missing_or_empty_input_and_remote_worker_failures(self):
        transcriber = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
        with self.assertRaisesRegex(ValueError, "existing file"):
            transcriber.transcribe(self.root / "missing.wav")

        empty = self.root / "empty.wav"
        empty.write_bytes(b"")
        with patch("devops.transcription.colab.subprocess.run") as cli:
            with self.assertRaisesRegex(ValueError, "empty"):
                transcriber.transcribe(empty)
            with self.assertRaisesRegex(ValueError, "empty"):
                transcriber._upload_media("session", empty, "/content/job")
            cli.assert_not_called()

        def fake_run(command, **kwargs):
            if "shutil.rmtree(" in (kwargs.get("input") or ""):
                return _CliResult(1, "", "cleanup unavailable")
            return _CliResult(0, self._usage_output(), "")

        for event_payload, expected_message in [
            ({"event": "done", "ok": False, "error": "CUDA out of memory"}, "CUDA out of memory"),
            ({"event": "done", "ok": True, "result_sha256": "wrong-tag"}, "did not match"),
        ]:
            with self.subTest(expected_message=expected_message):
                with (
                    patch("devops.transcription.colab.subprocess.run", side_effect=fake_run),
                    self.assertLogs("devops.transcription.colab", level="WARNING") as logs,
                    patch(
                        "devops.transcription.colab.subprocess.Popen",
                        return_value=FakePopen([f"{_EVENT_PREFIX}{json.dumps(event_payload)}\n"]),
                    ),
                ):
                    with (
                        self.assertRaisesRegex(RuntimeError, expected_message),
                        ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary))) as runner,
                    ):
                        runner.transcribe(self.media)
                self.assertIn("Could not verify cleanup", logs.output[-1])

    def test_quota_guard_blocks_unparseable_low_balance_and_budget_overrun(self):
        with patch(
            "devops.transcription.colab.subprocess.run",
            return_value=_CliResult(0, "unexpected output", ""),
        ):
            runner = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
            with self.assertRaisesRegex(RuntimeError, "Unable to parse Google Colab compute-unit balance"):
                runner._ensure_session()

        with patch(
            "devops.transcription.colab.subprocess.run",
            return_value=_CliResult(0, self._usage_output(balance=4.5), ""),
        ):
            runner = ColabTranscriber(
                ModelConfig(),
                ColabConfig(command=str(self.binary), min_compute_units=5.0),
            )
            with self.assertRaisesRegex(RuntimeError, "below the required reserve"):
                runner._ensure_session()

        balances = iter([
            self._usage_output(balance=50.0, rate=0, assignments=0),
            self._usage_output(balance=50.0),
            self._usage_output(balance=39.0),
        ])
        stopped: list[list[str]] = []

        def spend_run(command, **kwargs):
            if command[1] == "usage":
                return _CliResult(0, next(balances), "")
            if command[1] == "stop":
                stopped.append(command[1:])
            return _CliResult(0, "", "")

        with patch("devops.transcription.colab.subprocess.run", side_effect=spend_run):
            runner = ColabTranscriber(
                ModelConfig(),
                ColabConfig(command=str(self.binary), max_compute_units_spend=10.0),
            )
            runner._ensure_session()
            with self.assertRaisesRegex(RuntimeError, "reached the per-run cap"):
                runner._enforce_quota_budget()
        self.assertEqual(len(stopped), 1)

    def test_quota_at_exact_reserve_or_out_of_range_never_allocates(self):
        for usage, reason in [
            (self._usage_output(balance=5.0), "at or below"),
            (self._usage_output().replace("200.00", "9" * 400), "Invalid Colab balance"),
        ]:
            with self.subTest(reason=reason), patch(
                "devops.transcription.colab.subprocess.run",
                return_value=_CliResult(0, usage, ""),
            ) as cli:
                runner = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
                with self.assertRaisesRegex(RuntimeError, reason):
                    runner.transcribe(self.media)
                self.assertEqual([call.args[0][1] for call in cli.call_args_list], ["usage"])

    def test_post_allocation_quota_failures_stop_even_a_requested_kept_session(self):
        for usage, reason in [
            ("unknown", "Unable to parse"),
            (self._usage_output(rate=0), "consumption rate"),
            (self._usage_output(assignments=0), "consumption rate"),
            (self._usage_output(balance=5.01), "safe session teardown"),
            (TimeoutExpired("usage", 30), "Timed out verifying"),
        ]:
            with self.subTest(reason=reason), patch("devops.transcription.colab.subprocess.run", side_effect=[
                _CliResult(0, self._usage_output(balance=6, rate=0, assignments=0), ""),
                _CliResult(0, "READY", ""),
                usage if isinstance(usage, Exception) else _CliResult(0, usage, ""),
                _CliResult(0, "", ""),
            ]) as cli:
                config = ColabConfig(command=str(self.binary), keep_session=True)
                with ColabTranscriber(ModelConfig(), config) as runner:
                    with self.assertRaisesRegex(RuntimeError, reason):
                        runner.transcribe(self.media)
                    self.assertIsNone(runner._session_name)
                calls = [call.args[0][1:] for call in cli.call_args_list]
                self.assertEqual([args[0] for args in calls], ["usage", "new", "usage", "stop"])
                self.assertEqual(calls[-1], ["stop", "-s", calls[1][2]])

    def test_spending_deadline_stops_owned_session_during_upload_and_rejects_late_results(self):
        commands = []

        def fake_run(command, **kwargs):
            action = command[1]
            commands.append(action)
            if action == "usage":
                return _CliResult(0, self._usage_output(balance=6.0, rate=2.0), "")
            if action == "upload" and "jobs/" in command[-1]:
                seconds, expire = timer.call_args.args
                self.assertGreater(seconds, 1700.0)
                self.assertLess(seconds, 1800.0)
                expire(*timer.call_args.kwargs["args"])
            return _CliResult(0, "", "")

        config = ColabConfig(command=str(self.binary), keep_session=True)
        with (
            patch("devops.transcription.colab.Timer") as timer,
            patch("devops.transcription.colab.subprocess.run", side_effect=fake_run),
            self.assertLogs("devops.transcription.colab", level="WARNING") as logs,
            ColabTranscriber(ModelConfig(), config) as runner,
        ):
            with self.assertRaisesRegex(RuntimeError, "spending deadline"):
                runner.transcribe(self.media)
            with self.assertRaisesRegex(RuntimeError, "spending deadline"):
                runner._run_cli(["download"])
        self.assertIn("spending deadline", logs.output[0])
        self.assertEqual(commands[-2:], ["upload", "stop"])
        self.assertEqual(commands.count("stop"), 1)
        self.assertNotIn("download", commands)
        timer.return_value.start.assert_called_once()
        timer.return_value.join.assert_called_once()

    def test_deadline_stop_timeout_is_reported_and_retried_on_exit(self):
        config = ColabConfig(command=str(self.binary), keep_session=True)
        with (
            patch("devops.transcription.colab.Timer") as timer,
            patch("devops.transcription.colab.subprocess.run", side_effect=[
                _CliResult(0, self._usage_output(), ""),
                _CliResult(0, "READY", ""),
                _CliResult(0, self._usage_output(), ""),
                TimeoutExpired("stop", 30),
                _CliResult(0, "", ""),
            ]) as cli,
            self.assertLogs("devops.transcription.colab", level="WARNING") as logs,
        ):
            with ColabTranscriber(ModelConfig(), config) as runner:
                name = runner._ensure_session()
                timer.call_args.args[1](*timer.call_args.kwargs["args"])
            self.assertIn(f"colab stop -s {name}", logs.output[-1])
            self.assertEqual([call.args[0][1:] for call in cli.call_args_list[-2:]], [["stop", "-s", name]] * 2)

    def test_stream_rejects_inactive_sessions_and_non_worker_arguments_before_launch(self):
        runner = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
        with patch("devops.transcription.colab.subprocess.Popen") as popen:
            for session, args in [
                (None, ["exec", "-s", "lesson", "--timeout", "0"]),
                ("--help", ["exec", "-s", "--help", "--timeout", "0"]),
                ("lesson", ["exec", "-s", "other", "--timeout", "0"]),
                ("lesson", ["exec", "-s", "lesson", "--timeout", "0", "--env", "X=1"]),
                ("lesson", ["stop", "-s", "lesson"]),
            ]:
                runner._session_name = session
                with self.subTest(args=args), self.assertRaisesRegex(ValueError, "Streaming"):
                    runner._run_cli(args, on_stdout_line=self.fail)
            popen.assert_not_called()

    def test_stream_cli_uses_cli_prefix_and_active_worker_without_stdin(self):
        config = ColabConfig(command=str(self.binary), auth="adc", cli_config="lesson sessions.json")
        runner = ColabTranscriber(ModelConfig(), config)
        runner._session_name = "lesson-1"
        with patch("devops.transcription.colab.subprocess.Popen", return_value=FakePopen(["ok\n"])) as popen:
            seen: list[str] = []
            completed = runner._run_cli(
                ["exec", "-s", "lesson-1", "--timeout", "0"],
                on_stdout_line=seen.append,
            )
            self.assertEqual(completed.returncode, 0)
            self.assertEqual(seen, ["ok"])
            self.assertEqual(popen.call_args.args[0], [
                str(self.binary.resolve()), "--auth", "adc", "--config", "lesson sessions.json",
                "exec", "-s", "lesson-1", "--timeout", "0",
            ])
            self.assertIs(popen.call_args.kwargs["shell"], False)
            self.assertEqual(popen.call_args.kwargs["stdin"], DEVNULL)

    def test_payload_validation(self):
        transcriber = ColabTranscriber(ModelConfig(), ColabConfig(command=str(self.binary)))
        with self.assertRaisesRegex(RuntimeError, "corrupt or unreadable"):
            transcriber._parse_remote_payload(b"not-gzip")
        for invalid in [
            ["list"],
            {},
            {"segments": [], "model": {}, "language": "he", "language_probability": True, "duration": 1.0},
            {"segments": [], "model": {}, "language": "he", "language_probability": 1.0, "duration": False},
            {"segments": ["bad"], "model": {}, "language": "he", "language_probability": 1.0, "duration": 1.0},
            {"segments": [{"start": True, "end": 1.0, "text": "x"}], "model": {}, "language": "he", "language_probability": 1.0, "duration": 1.0},
        ]:
            with self.subTest(invalid=invalid):
                with self.assertRaisesRegex(RuntimeError, "invalid|missing"):
                    transcriber._parse_remote_payload(_gzip_payload(invalid))

    def test_embedded_remote_worker_executes_and_handles_diagnostics_and_errors(self):
        worker_file = self.root / "worker.py"
        worker_file.write_text(_REMOTE_WORKER_SOURCE, encoding="utf-8", newline="\n")

        fake_transcript = Transcript(
            segments=(Segment(0.0, 1.5, "בדיקה"),),
            language="he",
            language_probability=1.0,
            duration=1.5,
            model={"model_id": "ivrit-ai/whisper-large-v3-ct2", "revision": "e9ed4a4a98d761b0f617d668303de2c514236c66"},
        )
        result_file = self.root / "worker-result.json.gz"
        requests = [
            "",
            json.dumps({
                "media_path": str(self.media),
                "result_path": str(result_file),
                "expected_result_tag": "tag-1",
                "capture_diagnostics": True,
                "config": {
                    "model": "ivrit-ai/whisper-large-v3-ct2",
                    "revision": "e9ed4a4a98d761b0f617d668303de2c514236c66",
                },
            }),
            json.dumps({
                "media_path": str(self.media),
                "result_path": str(result_file),
                "expected_result_tag": "tag-2",
                "capture_diagnostics": False,
                "config": {"model": "bad"},
            }),
            json.dumps({"action": "shutdown"}),
        ]

        class FakeWhisperModel:
            @staticmethod
            def transcribe(engine, *args, **kwargs):
                return iter([SimpleNamespace(start=0.0, end=1.5, text="בדיקה")]), SimpleNamespace()

        fake_whisper = SimpleNamespace(WhisperModel=FakeWhisperModel)
        fake_local = MagicMock()

        def run_transcribe(path):
            items, _ = fake_whisper.WhisperModel.transcribe(object())
            list(items)
            return fake_transcript

        fake_local.return_value.transcribe.side_effect = run_transcribe
        fake_stdout = StringIO()
        import logging as std_logging
        root_logger = std_logging.getLogger()
        saved_handlers = list(root_logger.handlers)
        saved_level = root_logger.level
        try:
            with (
                patch.dict(sys.modules, {"faster_whisper": fake_whisper}),
                patch("devops.transcription.model.LocalTranscriber", fake_local),
                patch("subprocess.run", return_value=_CliResult(0, "NVIDIA L4\n", "")),
                patch("sys.stdin", StringIO("\n".join(requests) + "\n")),
                patch("sys.__stdout__", fake_stdout),
            ):
                worker = runpy.run_path(str(worker_file), run_name="worker_test")
                self.assertEqual(worker["main"](), 0)
                fake_local.return_value.transcribe.assert_called_once_with(self.media)
        finally:
            root_logger.handlers[:] = saved_handlers
            root_logger.setLevel(saved_level)

        events = [
            json.loads(line.removeprefix(_WORKER_JSON_PREFIX))
            for line in fake_stdout.getvalue().splitlines()
        ]
        kinds = [event["event"] for event in events]
        self.assertIn("recognition_started", kinds)
        self.assertIn("segment", kinds)
        self.assertIn("shutdown", kinds)
        done_events = [event for event in events if event["event"] == "done"]
        self.assertTrue(done_events[0]["ok"])
        self.assertFalse(done_events[1]["ok"])
        decoded = json.loads(gzip.decompress(result_file.read_bytes()).decode("utf-8"))
        self.assertEqual(decoded["device_name"], "NVIDIA L4")


if __name__ == "__main__":
    unittest.main()
