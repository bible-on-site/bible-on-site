"""Execute pinned Whisper transcription on a Google Colab GPU via google-colab-cli."""

from collections.abc import Callable
from dataclasses import asdict, dataclass
import gzip
import hashlib
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import subprocess  # nosec B404 # The local CLI accepts argv only. No shell is used.
from tempfile import TemporaryDirectory
from threading import Timer
import time
from uuid import uuid4

from .model import ModelConfig, Segment, Transcript


SUPPORTED_COLAB_GPUS = frozenset({"T4", "L4", "G4", "H100", "A100"})
SUPPORTED_COLAB_AUTH = frozenset({"oauth2", "adc"})
DEFAULT_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024
DEFAULT_MIN_COMPUTE_UNITS = 5.0
DEFAULT_MAX_COMPUTE_UNITS_SPEND = 20.0
_STOP_HEADROOM_SECONDS = 30.0
_ACTIONS = frozenset({"usage", "status", "new", "upload", "download", "exec", "stop"})
# The normal and streaming commands must share the same wire encoding on Windows.
_CLI_TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}
_SESSION_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
_BALANCE_PATTERN = re.compile(r"^Current balance:\s*([0-9]+(?:\.[0-9]+)?)\s*compute units$", re.MULTILINE)
_RATE_PATTERN = re.compile(r"^Usage rate:\s*([0-9]+(?:\.[0-9]+)?)/hr$", re.MULTILINE)
_ASSIGNMENTS_PATTERN = re.compile(r"^Active assignments:\s*([0-9]+)$", re.MULTILINE)
_REMOTE_ROOT = "/content/.bos-transcription"
_EVENT_PREFIX = "BOS_COLAB_EVENT:"
_WORKER_JSON_PREFIX = "BOS_WORKER_JSON:"
_LOGGER = logging.getLogger(__name__)
DiagnosticHook = Callable[[str, dict[str, object]], None]

_REMOTE_WORKER_SOURCE = """\
from dataclasses import asdict, is_dataclass
import gzip
import json
import logging
from pathlib import Path
import subprocess
import sys
import time

from devops.transcription.model import LocalTranscriber, ModelConfig

_PREFIX = "BOS_WORKER_JSON:"


def _emit(event: str, **fields: object) -> None:
    line = json.dumps({"event": event, **fields}, ensure_ascii=False, allow_nan=False)
    sys.__stdout__.write(_PREFIX + line + "\\n")
    sys.__stdout__.flush()


class _ForwardingHandler(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        _emit("log", message=self.format(record))


def _gpu_device_name(device_index: int) -> str | None:
    try:
        completed = subprocess.run(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader", "-i", str(device_index)],
            check=True,
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    name = completed.stdout.strip().splitlines()
    return name[0].strip() if name and name[0].strip() else None


def _serialize_native_segment(segment: object) -> dict[str, object]:
    if is_dataclass(segment) and not isinstance(segment, type):
        return asdict(segment)
    return {
        "start": getattr(segment, "start"),
        "end": getattr(segment, "end"),
        "text": getattr(segment, "text"),
    }


def main() -> int:
    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    handler = _ForwardingHandler()
    handler.setFormatter(logging.Formatter("%(message)s"))
    root_logger.addHandler(handler)
    root_logger.setLevel(logging.INFO)

    transcriber: LocalTranscriber | None = None
    device_name: str | None = None

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        request = json.loads(line)
        if request.get("action") == "shutdown":
            _emit("shutdown")
            return 0
        try:
            config = ModelConfig(**request["config"])
            if transcriber is None:
                transcriber = LocalTranscriber(config)
            else:
                transcriber.config = config
            capture_diagnostics = bool(request.get("capture_diagnostics"))
            original_transcribe = None
            whisper_module = None
            if capture_diagnostics:
                import faster_whisper as whisper_module
                original_transcribe = whisper_module.WhisperModel.transcribe

                def _wrapped_transcribe(engine, *args, **kwargs):
                    started = time.monotonic()
                    _emit("recognition_started", recognition_elapsed_seconds=0.0)
                    iterator, info = original_transcribe(engine, *args, **kwargs)

                    def _segments():
                        for item in iterator:
                            _emit(
                                "segment",
                                recognition_elapsed_seconds=time.monotonic() - started,
                                segment=_serialize_native_segment(item),
                            )
                            yield item

                    return _segments(), info

                whisper_module.WhisperModel.transcribe = _wrapped_transcribe
            try:
                transcript = transcriber.transcribe(Path(request["media_path"]))
            finally:
                if original_transcribe is not None and whisper_module is not None:
                    whisper_module.WhisperModel.transcribe = original_transcribe

            if device_name is None:
                device_name = _gpu_device_name(config.device_index)
            payload = {
                "language": transcript.language,
                "language_probability": transcript.language_probability,
                "duration": transcript.duration,
                "segments": [asdict(segment) for segment in transcript.segments],
                "model": transcript.model,
                "device_name": device_name,
            }
            result_path = Path(request["result_path"])
            encoded = gzip.compress(
                json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8"),
                mtime=0,
            )
            result_path.write_bytes(encoded)
            _emit(
                "done",
                ok=True,
                result_sha256=request["expected_result_tag"],
                result_bytes=len(encoded),
            )
        except (ImportError, OSError, RuntimeError, TypeError, ValueError, KeyError) as error:
            _emit("done", ok=False, error=str(error), error_type=type(error).__name__)
    return 0


if __name__ == "__main__":
    sys.exit(main())
"""


@dataclass(frozen=True)
class ColabConfig:
    """Explicit Google Colab runtime, session and CLI configuration."""

    gpu: str = "T4"
    high_mem: bool = False
    session: str | None = None
    keep_session: bool = False
    command: str = "colab"
    cli_config: str | None = None
    auth: str | None = None
    upload_chunk_bytes: int = DEFAULT_UPLOAD_CHUNK_BYTES
    min_compute_units: float = DEFAULT_MIN_COMPUTE_UNITS
    max_compute_units_spend: float = DEFAULT_MAX_COMPUTE_UNITS_SPEND

    def __post_init__(self) -> None:
        """Validate accelerator, session identifier and CLI arguments up front."""
        if not isinstance(self.gpu, str) or self.gpu.upper() not in SUPPORTED_COLAB_GPUS:
            supported = ", ".join(sorted(SUPPORTED_COLAB_GPUS))
            raise ValueError(f"Colab GPU must be one of: {supported}.")
        object.__setattr__(self, "gpu", self.gpu.upper())
        if not isinstance(self.high_mem, bool):
            raise ValueError("colab_high_mem must be a boolean.")
        if not isinstance(self.keep_session, bool):
            raise ValueError("colab_keep must be a boolean.")
        if self.session is not None and (
            not isinstance(self.session, str) or not _SESSION_PATTERN.fullmatch(self.session)
        ):
            raise ValueError(
                "Colab session name must be 1-64 ASCII letters, digits, dots, underscores or hyphens."
            )
        if (
            not isinstance(self.command, str)
            or not self.command.strip()
            or any(character in self.command for character in "\r\n\x00")
        ):
            raise ValueError("Colab CLI command must be a non-empty executable name or path.")
        if self.cli_config is not None and (
            not isinstance(self.cli_config, str)
            or not self.cli_config.strip()
            or any(character in self.cli_config for character in "\r\n\x00")
        ):
            raise ValueError("Colab CLI config path must be a non-empty path without control characters.")
        if self.auth is not None and self.auth not in SUPPORTED_COLAB_AUTH:
            raise ValueError("Colab auth provider must be 'oauth2' or 'adc'.")
        if (
            isinstance(self.upload_chunk_bytes, bool)
            or not isinstance(self.upload_chunk_bytes, int)
            or self.upload_chunk_bytes < 1024
        ):
            raise ValueError("upload_chunk_bytes must be an integer of at least 1024 bytes.")
        if (
            isinstance(self.min_compute_units, bool)
            or not isinstance(self.min_compute_units, (int, float))
            or not math.isfinite(self.min_compute_units)
            or self.min_compute_units < 1.0
        ):
            raise ValueError("min_compute_units must be a finite number of at least 1.0.")
        if (
            isinstance(self.max_compute_units_spend, bool)
            or not isinstance(self.max_compute_units_spend, (int, float))
            or not math.isfinite(self.max_compute_units_spend)
            or self.max_compute_units_spend <= 0.0
        ):
            raise ValueError("max_compute_units_spend must be a finite positive number.")


def remote_runtime_packages(package_dir: Path | None = None) -> tuple[str, ...]:
    """Read Linux worker package pins from the module's requirements files."""
    base = package_dir or Path(__file__).resolve().parent
    packages: list[str] = []
    for filename in ("requirements.txt", "requirements-cuda.txt"):
        for raw_line in (base / filename).read_text(encoding="utf-8").splitlines():
            line = raw_line.split("#", 1)[0].strip()
            if not line:
                continue
            requirement, separator, marker = line.partition(";")
            requirement = requirement.strip()
            marker = marker.strip()
            if separator and 'sys_platform == "win32"' in marker:
                continue
            if requirement.startswith("boto3=="):
                continue
            packages.append(requirement)
    if not packages:
        raise RuntimeError("No remote transcription packages were resolved from requirements files.")
    return tuple(packages)


def _resolve_executable(command: str) -> str:
    """Locate the Google Colab CLI executable without invoking a shell."""
    candidate = Path(command).expanduser()
    if candidate.parent != Path(".") or candidate.is_absolute():
        resolved = candidate.resolve()
        if resolved.is_file():
            return str(resolved)
        raise RuntimeError(
            f"Google Colab CLI executable '{command}' does not exist. "
            "Install google-colab-cli or pass --colab-command PATH."
        )
    found = shutil.which(command)
    if found:
        return found
    if command == "colab":
        uv_candidate = Path.home() / ".local" / "bin" / ("colab.exe" if os.name == "nt" else "colab")
        if uv_candidate.is_file():
            return str(uv_candidate)
    raise RuntimeError(
        f"Google Colab CLI ('{command}') was not found on PATH. "
        "Install google-colab-cli (for example: uv tool install --python 3.12 google-colab-cli) "
        "or pass --colab-command PATH."
    )


def _remote_content_path(absolute_remote_path: str) -> str:
    """Convert an absolute /content/... VM path to a Jupyter Contents API path."""
    if not absolute_remote_path.startswith("/content/"):
        raise ValueError("Remote Colab file paths must reside under /content/.")
    return absolute_remote_path.lstrip("/")


@dataclass(frozen=True)
class _CliResult:
    """Retain the CLI output only, excluding private arguments and paths."""

    returncode: int
    stdout: str
    stderr: str


class ColabTranscriber:
    """Manage a Google Colab GPU runtime and execute pinned Whisper inference on it."""

    def __init__(
        self,
        config: ModelConfig,
        colab: ColabConfig | None = None,
        *,
        diagnostic_hook: DiagnosticHook | None = None,
    ) -> None:
        """Store configuration lazily; no VM is allocated until transcription runs."""
        self.config = config
        self.colab = colab or ColabConfig()
        self.diagnostic_hook = diagnostic_hook
        self._executable: str | None = None
        self._session_name: str | None = None
        self._created_session = False
        self._bootstrapped = False
        self._initial_balance: float | None = None
        self._allocated_at: float | None = None
        self._budget_timer: Timer | None = None
        self._budget_expired = False

    def __enter__(self) -> "ColabTranscriber":
        """Support deterministic VM teardown across single and batch runs."""
        return self

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        """Release any auto-created Colab session even when transcription fails."""
        self.close(suppress_errors=exc_type is not None)

    def _cli_prefix(self) -> list[str]:
        """Build the validated global command prefix for google-colab-cli."""
        if self._executable is None:
            executable = _resolve_executable(self.colab.command)
            if Path(executable).suffix.lower() in {".bat", ".cmd"}:
                raise ValueError("Use the Colab executable directly, not a batch script.")
            self._executable = executable
        prefix = [self._executable]
        if self.colab.auth is not None:
            prefix.extend(["--auth", self.colab.auth])
        if self.colab.cli_config is not None:
            prefix.extend(["--config", self.colab.cli_config])
        return prefix

    def _require_budget(self, action: str) -> None:
        """Never start or accept results from jobs that crossed the stop deadline."""
        if self._budget_expired and action != "stop":
            raise RuntimeError("Colab compute-unit guard stopped execution at the spending deadline.")

    def _run_cli(
        self,
        arguments: list[str],
        *,
        stdin_text: str | None = None,
        check: bool = True,
        on_stdout_line: Callable[[str], None] | None = None,
    ) -> _CliResult:
        """Invoke google-colab-cli with UTF-8 mode and non-interactive stdin."""
        if not arguments or arguments[0] not in _ACTIONS:
            raise ValueError("Unsupported Colab CLI action")
        self._require_budget(arguments[0])
        environment = {
            **os.environ,
            "PYTHONUTF8": "1",
            "PYTHONIOENCODING": "utf-8",
        }
        if on_stdout_line is None:
            command = [*self._cli_prefix(), *arguments]
            # The operator selects the executable. Actions are allowlisted and
            # all additional parameters are separate arguments, never shell input.
            # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
            result = subprocess.run(  # nosec B603 # Resolved executable and validated argv.
                # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args
                command,
                shell=False,
                input=stdin_text,
                stdin=None if stdin_text is not None else subprocess.DEVNULL,
                capture_output=True,
                **_CLI_TEXT,
                env=environment,
                check=False,
                timeout=_STOP_HEADROOM_SECONDS if arguments[0] in {"usage", "stop"} else None,
            )
            completed = _CliResult(result.returncode, result.stdout, result.stderr)
        else:
            completed = self._stream_cli(arguments, stdin_text=stdin_text, environment=environment,
                                         on_stdout_line=on_stdout_line)
        self._require_budget(arguments[0])
        if check and completed.returncode != 0:
            combined = f"{completed.stderr}\n{completed.stdout}".strip()
            if (
                "Enter the authorization code" in combined
                or "To authorize colab-cli" in combined
                or "No valid default credentials found" in combined
            ):
                raise RuntimeError(
                    "Google Colab CLI is not authenticated. Run 'colab sessions' once in an interactive "
                    "terminal to complete Google OAuth sign-in, or configure ADC with --colab-auth adc."
                )
            detail = combined.splitlines()[-1] if combined else f"exit code {completed.returncode}"
            raise RuntimeError(f"Google Colab CLI command 'colab {arguments[0]}' failed: {detail}")
        return completed

    def _stream_cli(
        self,
        requested_args: list[str],
        *,
        stdin_text: str | None,
        environment: dict[str, str],
        on_stdout_line: Callable[[str], None],
    ) -> _CliResult:
        """Stream only the transcription worker on the active Colab session."""
        session = self._session_name
        if session is None or not _SESSION_PATTERN.fullmatch(session):
            raise ValueError("Streaming requires a valid active Colab session.")
        worker_args = ["exec", "-s", session, "--timeout", "0"]
        if requested_args != worker_args:
            raise ValueError("Streaming is restricted to the active Colab worker command.")
        # Caller arguments are checked above but never passed to the process.
        command = [*self._cli_prefix(), *worker_args]
        # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
        with subprocess.Popen(  # nosec B603 # Resolved executable and fixed worker action.
            command,
            shell=False,
            stdin=subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            # The CLI can write enough progress diagnostics to fill a separate
            # stderr pipe before the next stdout event arrives.
            stderr=subprocess.STDOUT,
            **_CLI_TEXT,
            env=environment,
        ) as process:
            if stdin_text is not None and process.stdin is not None:
                process.stdin.write(stdin_text)
                process.stdin.close()
            stdout_lines: list[str] = []
            if process.stdout is not None:
                for line in process.stdout:
                    stdout_lines.append(line)
                    on_stdout_line(line.rstrip("\r\n"))
            returncode = process.wait()
        return _CliResult(returncode, "".join(stdout_lines), "")

    def _check_usage(self) -> tuple[float, float, int]:
        """Query the account's total Colab balance and active usage rate."""
        completed = self._run_cli(["usage"])
        text = completed.stdout
        balance_match = _BALANCE_PATTERN.search(text)
        rate_match = _RATE_PATTERN.search(text)
        assignments_match = _ASSIGNMENTS_PATTERN.search(text)
        if balance_match is None or rate_match is None or assignments_match is None:
            raise RuntimeError(
                "Unable to parse Google Colab compute-unit balance from 'colab usage'; "
                "refusing to allocate or continue without a verified balance."
            )
        balance = float(balance_match.group(1))
        rate = float(rate_match.group(1))
        if not math.isfinite(balance) or not math.isfinite(rate):
            raise RuntimeError("Invalid Colab balance or usage rate.")
        return balance, rate, int(assignments_match.group(1))

    def _cancel_budget_timer(self) -> None:
        """Wait for any in-progress stop before resetting or releasing a session."""
        if self._budget_timer is not None:
            self._budget_timer.cancel()
            self._budget_timer.join()
            self._budget_timer = None

    def _expire_budget(self, session_name: str) -> None:
        """Stop an owned VM even during a long recording or stalled upload."""
        self._budget_expired = True
        _LOGGER.warning("Colab compute-unit spending deadline reached for '%s'", session_name)
        if self._stop_session(session_name, suppress_errors=True):
            self._created_session = False

    def _enforce_quota_budget(self) -> tuple[float, float]:
        """Block execution before Pro compute units can drop below the reserve or cap."""
        try:
            return self._check_budget()
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
            self.close(suppress_errors=True)
            if isinstance(error, subprocess.TimeoutExpired):
                raise RuntimeError("Timed out verifying the Colab compute-unit balance.") from error
            raise

    def _check_budget(self) -> tuple[float, float]:
        """Estimate spend from both reported balance and elapsed GPU time."""
        balance, rate_hourly, assignments = self._check_usage()
        if self._initial_balance is None:
            self._initial_balance = balance
        reported_spent = max(0.0, self._initial_balance - balance)
        elapsed_hours = (
            max(0.0, (time.monotonic() - self._allocated_at) / 3600.0)
            if self._allocated_at is not None
            else 0.0
        )
        estimated_spent = max(reported_spent, elapsed_hours * rate_hourly)
        effective_balance = balance - max(0.0, estimated_spent - reported_spent)
        _LOGGER.info(
            "Colab quota check: balance=%.2f CU, rate=%.2f CU/hr, estimated_run_spend=%.2f CU",
            balance,
            rate_hourly,
            estimated_spent,
        )
        if effective_balance <= self.colab.min_compute_units:
            raise RuntimeError(
                f"Colab compute-unit guard blocked execution: effective balance {effective_balance:.2f} CU "
                f"is at or below the required reserve of {self.colab.min_compute_units:.2f} CU."
            )
        if estimated_spent >= self.colab.max_compute_units_spend:
            raise RuntimeError(
                f"Colab compute-unit guard blocked execution: estimated spend {estimated_spent:.2f} CU "
                f"reached the per-run cap of {self.colab.max_compute_units_spend:.2f} CU."
            )
        if self._session_name is not None:
            if not assignments or not rate_hourly:
                raise RuntimeError("Unable to verify an active Colab GPU consumption rate.")
            # The CLI rounds CU balance and hourly rate to two decimal places.
            # Leave room for rounding and for the stop request itself.
            remaining = min(
                effective_balance - self.colab.min_compute_units,
                self.colab.max_compute_units_spend - estimated_spent,
            )
            seconds = (remaining - 0.01) * 3600 / (rate_hourly + 0.005) - _STOP_HEADROOM_SECONDS
            if seconds <= 0:
                raise RuntimeError("Insufficient Colab compute units for safe session teardown.")
            self._cancel_budget_timer()
            self._require_budget("usage")
            if self._created_session:
                timer = Timer(seconds, self._expire_budget, args=(self._session_name,))
                timer.daemon = True
                timer.start()
                self._budget_timer = timer
        return balance, rate_hourly

    def _ensure_session(self) -> str:
        """Attach to an existing named session or allocate a new GPU session."""
        if self._session_name is not None:
            self._enforce_quota_budget()
            return self._session_name
        self._enforce_quota_budget()
        if self.colab.session is not None:
            probe = self._run_cli(["status", "-s", self.colab.session], check=False)
            if probe.returncode == 0:
                _LOGGER.info("Reusing active Google Colab session '%s'", self.colab.session)
                self._session_name = self.colab.session
                self._created_session = False
                self._allocated_at = time.monotonic()
                self._enforce_quota_budget()
                return self._session_name
            if f"Session '{self.colab.session}' not found." not in probe.stderr:
                raise RuntimeError("Could not verify the named Colab session. Refusing a duplicate allocation.")
            session_name = self.colab.session
        else:
            session_name = f"transcription-{uuid4().hex[:8]}"

        new_args = ["new", "-s", session_name, "--gpu", self.colab.gpu]
        if self.colab.high_mem:
            new_args.append("--high-mem")
        _LOGGER.info("Allocating Google Colab %s GPU session '%s'", self.colab.gpu, session_name)
        self._allocated_at = time.monotonic()
        self._run_cli(new_args)
        self._session_name = session_name
        self._created_session = True
        self._enforce_quota_budget()
        return session_name

    def _bootstrap_remote(self, session_name: str) -> None:
        """Provision the isolated remote Python venv and upload pinned worker modules."""
        if self._bootstrapped:
            return
        packages = list(remote_runtime_packages())
        packages_digest = hashlib.sha256("\n".join(packages).encode("utf-8")).hexdigest()
        prepare_script = (
            "import os\n"
            "from pathlib import Path\n"
            f"root = Path({_REMOTE_ROOT!r})\n"
            "(root / 'pkg' / 'devops' / 'transcription').mkdir(parents=True, exist_ok=True)\n"
            "(root / 'jobs').mkdir(parents=True, exist_ok=True)\n"
            "os.chmod(root, 0o700)\n"
            "(root / 'pkg' / 'devops' / '__init__.py').write_text('', encoding='utf-8')\n"
        )
        self._run_cli(["exec", "-s", session_name, "--timeout", "0"], stdin_text=prepare_script)

        local_package_dir = Path(__file__).resolve().parent
        with TemporaryDirectory(prefix="bos-colab-worker-") as temp_dir:
            worker_file = Path(temp_dir) / "worker.py"
            worker_file.write_text(_REMOTE_WORKER_SOURCE, encoding="utf-8", newline="\n")
            uploads = [
                (local_package_dir / "__init__.py", f"{_REMOTE_ROOT}/pkg/devops/transcription/__init__.py"),
                (local_package_dir / "audio.py", f"{_REMOTE_ROOT}/pkg/devops/transcription/audio.py"),
                (local_package_dir / "model.py", f"{_REMOTE_ROOT}/pkg/devops/transcription/model.py"),
                (worker_file, f"{_REMOTE_ROOT}/worker.py"),
            ]
            for local_file, remote_file in uploads:
                self._run_cli(["upload", "-s", session_name, str(local_file), _remote_content_path(remote_file)])

        install_script = (
            "from pathlib import Path\n"
            "import shutil\n"
            "import subprocess\n"
            "import sys\n"
            f"root = Path({_REMOTE_ROOT!r})\n"
            "venv = root / '.venv'\n"
            "stamp = venv / '.bos-packages-sha256'\n"
            f"expected = {packages_digest!r}\n"
            f"packages = {packages!r}\n"
            "uv = shutil.which('uv')\n"
            "venv_python = venv / 'bin' / 'python'\n"
            "if not venv_python.is_file() or not stamp.is_file() or stamp.read_text(encoding='utf-8').strip() != expected:\n"
            "    if not venv_python.is_file():\n"
            "        create_cmd = [uv, 'venv', str(venv)] if uv else [sys.executable, '-m', 'venv', str(venv)]\n"
            "        subprocess.run(create_cmd, check=True)\n"
            "    install_cmd = (\n"
            "        [uv, 'pip', 'install', '--python', str(venv_python), *packages]\n"
            "        if uv else [str(venv_python), '-m', 'pip', 'install', '--quiet', *packages]\n"
            "    )\n"
            "    with subprocess.Popen(\n"
            "        install_cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True\n"
            "    ) as proc:\n"
            "        assert proc.stdout is not None\n"
            "        for out_line in proc.stdout:\n"
            "            print(out_line, end='', flush=True)\n"
            "        if proc.wait() != 0:\n"
            "            raise RuntimeError(f'Remote dependency installation failed with exit code {proc.returncode}')\n"
            "    stamp.write_text(expected, encoding='utf-8')\n"
        )
        _LOGGER.info("Preparing pinned transcription environment on Colab session '%s'", session_name)
        self._run_cli(["exec", "-s", session_name, "--timeout", "0"], stdin_text=install_script)
        self._bootstrapped = True

    def _upload_media(self, session_name: str, local_path: Path, remote_job_dir: str) -> tuple[str, int]:
        """Upload media in bounded chunks and return its SHA-256 and part count."""
        digest = hashlib.sha256()
        part_count = 0
        with TemporaryDirectory(prefix="bos-colab-upload-") as temp_dir:
            temp_root = Path(temp_dir)
            with local_path.open("rb") as source:
                while chunk := source.read(self.colab.upload_chunk_bytes):
                    digest.update(chunk)
                    part_file = temp_root / f"part-{part_count:04d}.bin"
                    part_file.write_bytes(chunk)
                    remote_part = f"{remote_job_dir}/part-{part_count:04d}.bin"
                    self._run_cli(["upload", "-s", session_name, str(part_file), _remote_content_path(remote_part)])
                    part_file.unlink()
                    part_count += 1
        if part_count == 0:
            raise ValueError("The source media file is empty.")
        return digest.hexdigest(), part_count

    def _handle_remote_line(self, line: str, outcome: dict[str, object]) -> None:
        """Process one structured worker event emitted from the Colab kernel."""
        if not line.startswith(_EVENT_PREFIX):
            return
        event = json.loads(line.removeprefix(_EVENT_PREFIX))
        kind = event.get("event")
        if kind == "log":
            message = event.get("message")
            if isinstance(message, str) and message:
                _LOGGER.info("%s", message)
        elif kind in {"recognition_started", "segment"}:
            if self.diagnostic_hook is not None and isinstance(kind, str):
                self.diagnostic_hook(kind, event)
        elif kind == "done":
            outcome.update(event)

    def _parse_remote_payload(self, raw_gzip: bytes) -> Transcript:
        """Validate and convert a downloaded worker payload into a Transcript."""
        try:
            payload = json.loads(gzip.decompress(raw_gzip).decode("utf-8"))
        except (OSError, EOFError, UnicodeDecodeError, json.JSONDecodeError) as error:
            raise RuntimeError("Downloaded Colab transcription result is corrupt or unreadable.") from error
        if not isinstance(payload, dict):
            raise RuntimeError("Downloaded Colab transcription result has an invalid top-level type.")
        raw_segments = payload.get("segments")
        model_info = payload.get("model")
        language = payload.get("language")
        language_probability = payload.get("language_probability")
        duration = payload.get("duration")
        if (
            not isinstance(raw_segments, list)
            or not isinstance(model_info, dict)
            or not isinstance(language, str)
            or isinstance(language_probability, bool)
            or not isinstance(language_probability, (int, float))
            or isinstance(duration, bool)
            or not isinstance(duration, (int, float))
        ):
            raise RuntimeError("Downloaded Colab transcription result is missing required fields.")
        segments: list[Segment] = []
        for entry in raw_segments:
            if (
                not isinstance(entry, dict)
                or isinstance(entry.get("start"), bool)
                or not isinstance(entry.get("start"), (int, float))
                or isinstance(entry.get("end"), bool)
                or not isinstance(entry.get("end"), (int, float))
                or not isinstance(entry.get("text"), str)
            ):
                raise RuntimeError("Downloaded Colab transcription segment has invalid types.")
            segments.append(Segment(start=float(entry["start"]), end=float(entry["end"]), text=entry["text"]))
        colab_metadata: dict[str, object] = {
            "gpu": self.colab.gpu,
            "high_mem": self.colab.high_mem,
        }
        device_name = payload.get("device_name")
        if isinstance(device_name, str) and device_name:
            colab_metadata["device_name"] = device_name
        return Transcript(
            segments=tuple(segments),
            language=language,
            language_probability=float(language_probability),
            duration=float(duration),
            model={
                **model_info,
                "backend": "colab",
                "colab": colab_metadata,
            },
        )

    def transcribe(self, path: Path) -> Transcript:
        """Upload one local snapshot to Colab, run pinned inference and clean up."""
        if not path.is_file():
            raise ValueError("Recording snapshot must be an existing file.")
        if not path.stat().st_size:
            raise ValueError("The source media file is empty.")
        session_name = self._ensure_session()
        self._bootstrap_remote(session_name)

        job_id = f"job-{uuid4().hex}"
        remote_job_dir = f"{_REMOTE_ROOT}/jobs/{job_id}"
        suffix = re.search(r"\.[A-Za-z0-9]{1,10}$", path.name)
        media_suffix = suffix.group() if suffix else ""
        remote_media_path = f"{remote_job_dir}/media{media_suffix}"
        remote_result_path = f"{remote_job_dir}/result.json.gz"
        result_tag = uuid4().hex

        mkdir_script = (
            "from pathlib import Path\n"
            f"Path({remote_job_dir!r}).mkdir(parents=True, exist_ok=True)\n"
        )
        self._run_cli(["exec", "-s", session_name, "--timeout", "0"], stdin_text=mkdir_script)
        try:
            expected_sha256, part_count = self._upload_media(session_name, path, remote_job_dir)
            worker_key = (
                self.config.model,
                self.config.revision,
                self.config.device_index,
                self.config.compute_type,
                self.config.random_seed,
            )
            request_payload = {
                "media_path": remote_media_path,
                "result_path": remote_result_path,
                "expected_result_tag": result_tag,
                "capture_diagnostics": self.diagnostic_hook is not None,
                "config": asdict(self.config),
            }
            execute_script = (
                "import glob\n"
                "import hashlib\n"
                "import json\n"
                "import os\n"
                "from pathlib import Path\n"
                "import subprocess\n"
                f"root = Path({_REMOTE_ROOT!r})\n"
                f"job_dir = Path({remote_job_dir!r})\n"
                f"media_path = Path({remote_media_path!r})\n"
                f"part_count = {part_count}\n"
                "with media_path.open('wb') as assembled:\n"
                "    for index in range(part_count):\n"
                "        part = job_dir / f'part-{index:04d}.bin'\n"
                "        with part.open('rb') as chunk_file:\n"
                "            while block := chunk_file.read(1024 * 1024):\n"
                "                assembled.write(block)\n"
                "        part.unlink()\n"
                "with media_path.open('rb') as verify_stream:\n"
                "    actual_sha256 = hashlib.file_digest(verify_stream, 'sha256').hexdigest()\n"
                f"if actual_sha256 != {expected_sha256!r}:\n"
                "    raise RuntimeError('Uploaded media SHA-256 mismatch on Colab VM')\n"
                "globals_dict = globals()\n"
                "worker = globals_dict.get('_BOS_TRANSCRIPTION_WORKER')\n"
                f"desired_key = {worker_key!r}\n"
                "if worker is not None and (worker.poll() is not None or globals_dict.get('_BOS_TRANSCRIPTION_KEY') != desired_key):\n"
                "    if worker.poll() is None:\n"
                "        worker.terminate()\n"
                "        worker.wait(timeout=15)\n"
                "    worker = None\n"
                "if worker is None:\n"
                "    nvidia_dirs = sorted(glob.glob(str(root / '.venv' / 'lib' / 'python*' / 'site-packages' / 'nvidia' / '*' / 'lib')))\n"
                "    existing_ld = os.environ.get('LD_LIBRARY_PATH', '')\n"
                "    ld_path = ':'.join([*nvidia_dirs, *([existing_ld] if existing_ld else [])])\n"
                "    worker_env = {\n"
                "        **os.environ,\n"
                "        'PYTHONPATH': str(root / 'pkg'),\n"
                "        'LD_LIBRARY_PATH': ld_path,\n"
                "        'HF_HUB_DISABLE_PROGRESS_BARS': '1',\n"
                "    }\n"
                "    worker = subprocess.Popen(\n"
                "        [str(root / '.venv' / 'bin' / 'python'), '-u', str(root / 'worker.py')],\n"
                "        stdin=subprocess.PIPE,\n"
                "        stdout=subprocess.PIPE,\n"
                "        stderr=subprocess.STDOUT,\n"
                "        text=True,\n"
                "        encoding='utf-8',\n"
                "        errors='replace',\n"
                "        env=worker_env,\n"
                "    )\n"
                "    globals_dict['_BOS_TRANSCRIPTION_WORKER'] = worker\n"
                "    globals_dict['_BOS_TRANSCRIPTION_KEY'] = desired_key\n"
                f"request_json = {json.dumps(request_payload, ensure_ascii=False)!r}\n"
                "assert worker.stdin is not None and worker.stdout is not None\n"
                "worker.stdin.write(request_json + '\\n')\n"
                "worker.stdin.flush()\n"
                f"worker_prefix = {_WORKER_JSON_PREFIX!r}\n"
                "while True:\n"
                "    raw = worker.stdout.readline()\n"
                "    if not raw:\n"
                "        code = worker.poll()\n"
                "        globals_dict['_BOS_TRANSCRIPTION_WORKER'] = None\n"
                "        raise RuntimeError(f'Remote transcription worker exited unexpectedly ({code})')\n"
                "    stripped = raw.strip()\n"
                "    if not stripped:\n"
                "        continue\n"
                "    if not stripped.startswith(worker_prefix):\n"
                f"        print({_EVENT_PREFIX!r} + json.dumps({{'event': 'log', 'message': stripped}}), flush=True)\n"
                "        continue\n"
                "    payload_json = stripped[len(worker_prefix):]\n"
                f"    print({_EVENT_PREFIX!r} + payload_json, flush=True)\n"
                "    parsed = json.loads(payload_json)\n"
                "    if parsed.get('event') == 'done':\n"
                "        break\n"
            )
            outcome: dict[str, object] = {}
            self._run_cli(
                ["exec", "-s", session_name, "--timeout", "0"],
                stdin_text=execute_script,
                on_stdout_line=lambda line: self._handle_remote_line(line, outcome),
            )
            if not outcome.get("ok"):
                error_message = outcome.get("error") or "Remote Colab worker did not report completion."
                raise RuntimeError(f"Colab transcription failed: {error_message}")
            if outcome.get("result_sha256") != result_tag:
                raise RuntimeError("Colab transcription response tag did not match the active job.")

            with TemporaryDirectory(prefix="bos-colab-download-") as download_dir:
                local_result = Path(download_dir) / "result.json.gz"
                self._run_cli([
                    "download",
                    "-s",
                    session_name,
                    _remote_content_path(remote_result_path),
                    str(local_result),
                ])
                raw_bytes = local_result.read_bytes()
            return self._parse_remote_payload(raw_bytes)
        finally:
            cleanup_script = (
                "import shutil\n"
                f"shutil.rmtree({remote_job_dir!r})\n"
            )
            if not self._budget_expired:
                cleanup = self._run_cli(
                    ["exec", "-s", session_name, "--timeout", "30"],
                    stdin_text=cleanup_script,
                    check=False,
                )
                if cleanup.returncode != 0:
                    _LOGGER.warning("Could not verify cleanup of %s on Colab session '%s'", remote_job_dir, session_name)

    def _stop_session(self, session_name: str, *, suppress_errors: bool) -> bool:
        """Report stop failures explicitly so the session can still be stopped."""
        _LOGGER.info("Stopping Google Colab session '%s'", session_name)
        try:
            completed = self._run_cli(["stop", "-s", session_name], check=False)
            if completed.returncode == 0:
                return True
            detail = (completed.stderr or completed.stdout).strip() or f"exit code {completed.returncode}"
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
            detail = str(error)
        message = (
            f"Failed to stop Google Colab session '{session_name}': {detail}. "
            f"Run 'colab stop -s {session_name}' to avoid unused compute units."
        )
        if suppress_errors:
            _LOGGER.warning("%s", message)
            return False
        raise RuntimeError(message)

    def close(self, *, suppress_errors: bool = False) -> None:
        """Keep a newly created VM only after successful, in-budget execution."""
        self._cancel_budget_timer()
        if self._session_name is None:
            return
        if self._created_session and (not self.colab.keep_session or suppress_errors or self._budget_expired):
            if not self._stop_session(self._session_name, suppress_errors=suppress_errors):
                return
        elif not self._budget_expired:
            _LOGGER.info("Keeping Google Colab session '%s' active", self._session_name)
        self._session_name = None
        self._created_session = False
        self._bootstrapped = False
        self._allocated_at = None
