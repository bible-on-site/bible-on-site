"""Serve the pinned lesson model in an isolated, short-lived llama.cpp process."""

from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
import hashlib
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess  # nosec B404 # Only the explicit local server is launched, without a shell.
import time

MODEL = "unsloth/Qwen3.5-9B-GGUF"
REVISION = "3885219b6810b007914f3a7950a8d1b469d598a5"
FILENAME = "Qwen3.5-9B-Q4_K_M.gguf"
SHA256 = "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8"
_SERVER = "llama-server.exe" if os.name == "nt" else "llama-server"
_HOST = "127.0.0.1"
_MAX_RESPONSE = 2 ** 20


def _command(directory: Path, alias: str, port: int) -> list[str]:
    """Use only the operator-selected installation, never a server from PATH."""
    root = directory.expanduser().resolve()
    executable = root / "llama" / _SERVER
    model = root / "llm" / FILENAME
    if not executable.is_file() or executable.resolve() != executable:
        raise ValueError(f"Install {_SERVER} under --lesson-models/llama.")
    with model.open("rb") as weights:
        if hashlib.file_digest(weights, "sha256").hexdigest() != SHA256:
            raise ValueError(f"Unexpected lesson model checksum for {FILENAME}")
    return [
        str(executable), "--offline", "--host", _HOST, "--port", str(port), "--alias", alias,
        "--cors-origins", "localhost", "--no-ui", "--no-mmproj", "--reasoning", "off",
        "-ngl", "all", "-np", "1", "-c", "8192", "--cache-ram", "0", "-m", str(model),
    ]


def _check_running(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        raise RuntimeError("The local llama-server exited unexpectedly.")


def _ready(process: subprocess.Popen, port: int) -> None:
    """Allow for asynchronous model loading without retrying private requests."""
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        _check_running(process)
        try:
            with closing(HTTPConnection(_HOST, port, timeout=2)) as client:
                client.request("GET", "/health")
                with client.getresponse() as response:
                    if response.status == 200:
                        return
                    if response.status != 503:
                        raise RuntimeError("Unexpected local llama-server health response.")
        except (OSError, HTTPException):
            pass  # The child may not have bound its socket yet.
        try:
            process.wait(timeout=0.2)
        except subprocess.TimeoutExpired:
            continue
        raise RuntimeError("The local llama-server exited unexpectedly.")
    raise RuntimeError("Local llama-server did not become ready within 120 seconds.")


def _response(client: HTTPConnection) -> dict:
    """Bound the body and never echo a response that could contain private speech."""
    with client.getresponse() as response:
        if response.status != 200:
            raise RuntimeError(f"Local llama-server returned HTTP {response.status}.")
        body = response.read(_MAX_RESPONSE + 1)
    if len(body) > _MAX_RESPONSE:
        raise RuntimeError("Local llama-server response exceeded the size limit.")
    data = json.loads(body)
    if not isinstance(data, dict):
        raise RuntimeError("Expected a JSON object from the local llama-server.")
    return data


def _complete(process: subprocess.Popen, port: int, alias: str, api_key: str, request: dict) -> dict:
    """Reauthenticate each connection, including after an idle keep-alive timeout."""
    _check_running(process)
    try:
        with closing(HTTPConnection(_HOST, port, timeout=120)) as client:
            auth = {"Authorization": f"Bearer {api_key}"}
            client.request("GET", "/v1/models", headers=auth)
            models = _response(client).get("data")
            if not (isinstance(models, list) and len(models) == 1 and isinstance(models[0], dict)
                    and models[0].get("id") == alias):
                raise RuntimeError("Local llama-server identity mismatch.")
            # Never reconnect between verification and sending the private body.
            client.auto_open = False
            _check_running(process)
            body = json.dumps({**request, "model": alias}, ensure_ascii=False, allow_nan=False).encode("utf-8")
            client.request("POST", "/v1/chat/completions", body, {**auth, "Content-Type": "application/json"})
            return _response(client)
    except (OSError, HTTPException, ValueError, RecursionError):
        raise RuntimeError("Local llama-server request failed or returned invalid JSON.") from None


def _stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


@contextmanager
def serve(directory: Path) -> Iterator[Callable[[dict], dict]]:
    """Own one local model server for a batch, including startup and failure cleanup."""
    alias = secrets.token_hex(24)
    with socket.socket() as listener:
        listener.bind((_HOST, 0))
        port = listener.getsockname()[1]
        command = _command(directory, alias, port)
    # Do not inherit server options, proxy settings or application credentials.
    allowed = {"PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE",
               "LOCALAPPDATA", "LD_LIBRARY_PATH", "CUDA_VISIBLE_DEVICES"}
    environment = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    # The model alias is public. Keep a separate, per-process credential off the command line.
    api_key = secrets.token_urlsafe(32)
    environment["LLAMA_API_KEY"] = api_key
    # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-audit.dangerous-subprocess-use-audit
    process = subprocess.Popen(  # nosec B603 # Explicit server path and fixed local options.
        command, shell=False, env=environment, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        _ready(process, port)
        yield lambda request: _complete(process, port, alias, api_key, request)
    finally:
        _stop(process)
