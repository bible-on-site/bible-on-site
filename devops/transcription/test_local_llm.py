"""Exercise local LLM lifecycle and real HTTP framing with in-memory sockets."""

import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import secrets
import subprocess  # nosec B404 # Test doubles for process constants and timeout.
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, call, patch

from devops.transcription import local_llm


def response(value, status=200, *, close=False):
    """Frame an HTTP response without contacting a service."""
    body = value if isinstance(value, bytes) else json.dumps(value).encode()
    connection = "close" if close else "keep-alive"
    return BytesIO((f"HTTP/1.1 {status} Test\r\nContent-Length: {len(body)}\r\n"
                    f"Connection: {connection}\r\n\r\n").encode() + body)


class LocalModelTests(unittest.TestCase):
    """Never invoke a binary, download weights or send test data to a real port."""

    def setUp(self):
        """Prepare a private installation and mock both process and HTTP transport."""
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name).resolve() / "test server"
        self.binary = self.directory / "llama" / local_llm._SERVER
        self.model = self.directory / "llm" / local_llm.FILENAME
        self.binary.parent.mkdir(parents=True)
        self.binary.touch()
        self.model.parent.mkdir()
        self.model.write_bytes(b"test model")
        self.enterContext(patch.object(local_llm, "SHA256", hashlib.sha256(b"test model").hexdigest()))
        listener = self.enterContext(patch.object(local_llm.socket, "socket"))
        self.listener = listener.return_value.__enter__.return_value
        self.listener.getsockname.return_value = ("127.0.0.1", 38212)
        self.launch = self.enterContext(patch.object(local_llm.subprocess, "Popen"))
        self.child = self.launch.return_value
        self.child.poll.return_value = None
        self.enterContext(patch.object(local_llm.secrets, "token_hex", return_value="unique-instance"))
        self.responses = [response({"status": "ok"})]
        self.connections = []

        def connect(client):
            self.assertEqual((client.host, client.port), ("127.0.0.1", 38212))
            client.sock = Mock()
            client.sock.makefile.side_effect = lambda *_: self.responses.pop(0)
            self.connections.append(client.sock)

        self.connect = self.enterContext(patch.object(local_llm.HTTPConnection, "connect", autospec=True))
        self.connect.side_effect = connect
        self.identity = {"data": [{"id": "unique-instance"}]}

    def sent(self, index):
        return b"".join(call.args[0] for call in self.connections[index].sendall.call_args_list)

    def test_local_server_and_authenticated_requests_reuse_the_verified_socket(self):
        request = {"messages": [{"role": "user", "content": "בדיקה"}]}
        result = {"choices": [{"message": {"content": "אישור"}}]}
        self.responses.insert(0, response({}, 503))
        self.child.wait.side_effect = [subprocess.TimeoutExpired("server", 0.2), 0]
        for _ in range(2):
            self.responses.extend([response(self.identity), response(result)])
        with patch.dict(os.environ, {"LLAMA_ARG_HOST": "example.invalid", "HF_TOKEN": secrets.token_urlsafe()}):
            with local_llm.serve(self.directory) as complete:
                self.assertEqual(complete(request), result)
                self.assertEqual(complete(request), result)
                self.child.terminate.assert_not_called()
        self.assertNotIn("model", request)
        self.listener.bind.assert_called_once_with(("127.0.0.1", 0))
        self.launch.assert_called_once()
        args, kwargs = self.launch.call_args
        self.assertEqual(args[0], [
            str(self.binary), "--offline", "--host", "127.0.0.1", "--port", "38212",
            "--alias", "unique-instance", "--cors-origins", "localhost", "--no-ui", "--no-mmproj",
            "--reasoning", "off", "-ngl", "all", "-np", "1", "-c", "8192", "--cache-ram", "0", "-m", str(self.model),
        ])
        self.assertFalse(kwargs["shell"])
        self.assertNotIn("LLAMA_ARG_HOST", kwargs["env"])
        self.assertNotIn("HF_TOKEN", kwargs["env"])
        bearer = ("Authorization: Bearer " + kwargs["env"]["LLAMA_API_KEY"]).encode()
        for key in ("stdin", "stdout", "stderr"):
            self.assertEqual(kwargs[key], subprocess.DEVNULL)
        self.assertEqual(kwargs["creationflags"], getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(len(self.connections), 4)
        for i in (0, 1):
            self.assertTrue(self.sent(i).startswith(b"GET /health "))
            self.assertNotIn(b"Authorization:", self.sent(i))
        for i in (2, 3):
            verification, headers, body = self.sent(i).split(b"\r\n\r\n")
            self.assertTrue(verification.startswith(b"GET /v1/models "))
            self.assertTrue(headers.startswith(b"POST /v1/chat/completions "))
            self.assertIn(bearer, verification.splitlines())
            self.assertIn(bearer, headers.splitlines())
            self.assertIn(b"Content-Type: application/json", headers)
            self.assertEqual(json.loads(body), {**request, "model": "unique-instance"})
        self.child.terminate.assert_called_once()
        self.assertEqual(self.child.wait.call_args_list, [call(timeout=0.2), call(timeout=5)])

    def test_credential_is_fresh_for_each_child_and_never_inherited_or_exported(self):
        self.responses.append(response({"status": "ok"}))
        keys = set()
        inherited = secrets.token_urlsafe()
        with patch.dict(os.environ, {"LLAMA_API_KEY": inherited}):
            for _ in range(2):
                with local_llm.serve(self.directory):
                    args, kwargs = self.launch.call_args
                    key = kwargs["env"]["LLAMA_API_KEY"]
                    self.assertTrue(key)
                    self.assertNotEqual(key, os.environ["LLAMA_API_KEY"])
                    self.assertNotIn(key, " ".join(args[0]))
                    keys.add(key)
                self.assertEqual(os.environ["LLAMA_API_KEY"], inherited)
        self.assertEqual(len(keys), 2)

    def test_authentication_failure_prevents_post_and_hides_response(self):
        self.responses.append(response({"error": "private"}, 401))
        with self.assertRaisesRegex(RuntimeError, "HTTP 401") as caught:
            with local_llm.serve(self.directory) as complete:
                complete({"messages": ["private"]})
        self.assertNotIn("private", str(caught.exception))
        self.assertNotIn(b"POST", self.sent(1))
        self.assertEqual(self.connect.call_count, 2)
        self.child.terminate.assert_called_once()

    def test_missing_or_changed_installation_never_launches(self):
        self.model.write_bytes(b"different")
        with self.assertRaisesRegex(ValueError, "checksum"), local_llm.serve(self.directory):
            self.fail("integrity failure")
        self.binary.unlink()
        with self.assertRaisesRegex(ValueError, "llama-server"), local_llm.serve(self.directory):
            self.fail("missing binary")
        self.launch.assert_not_called()

    def test_refuses_wrong_identity_before_sending_any_speech(self):
        self.responses.append(response({"data": [{"id": "other-instance"}]}))
        with self.assertRaisesRegex(RuntimeError, "identity"), local_llm.serve(self.directory) as complete:
            complete({"messages": ["private"]})
        self.assertNotIn(b"POST", self.sent(1))
        self.assertNotIn(b"private", self.sent(1))
        self.child.terminate.assert_called_once()

    def test_closed_verification_socket_cannot_reconnect_for_post(self):
        self.responses.append(response(self.identity, close=True))
        with self.assertRaisesRegex(RuntimeError, "request failed"), local_llm.serve(self.directory) as complete:
            complete({"messages": ["private"]})
        self.assertEqual(self.connect.call_count, 2)
        self.assertNotIn(b"POST", self.sent(1))
        self.child.terminate.assert_called_once()

    def test_exit_after_verification_prevents_post(self):
        self.responses.append(response(self.identity))
        self.child.poll.side_effect = [None, None, 1, 1]
        with self.assertRaisesRegex(RuntimeError, "exited"), local_llm.serve(self.directory) as complete:
            complete({"messages": ["private"]})
        self.assertNotIn(b"POST", self.sent(1))
        self.child.terminate.assert_not_called()

    def test_not_ready_is_bounded_and_kills_an_unresponsive_process(self):
        self.connect.side_effect = ConnectionRefusedError
        self.child.wait.side_effect = [
            subprocess.TimeoutExpired("server", 0.2), subprocess.TimeoutExpired("server", 5), 0,
        ]
        with patch.object(local_llm.time, "monotonic", side_effect=[0, 0, 121]):
            with self.assertRaisesRegex(RuntimeError, "did not become ready"), local_llm.serve(self.directory):
                self.fail("server never became ready")
        self.child.terminate.assert_called_once()
        self.child.kill.assert_called_once()
        self.assertEqual(self.child.wait.call_args_list, [call(timeout=0.2), call(timeout=5), call()])

    def test_child_exit_while_loading_prevents_another_health_request(self):
        self.responses = [response({}, 503)]
        self.child.poll.side_effect = [None, 1]
        self.child.wait.return_value = 1
        with self.assertRaisesRegex(RuntimeError, "exited"), local_llm.serve(self.directory):
            self.fail("server exited during startup")
        self.child.wait.assert_called_once_with(timeout=0.2)
        self.assertEqual(self.connect.call_count, 1)
        self.child.terminate.assert_not_called()

    def test_health_redirect_is_not_followed(self):
        self.responses = [response({}, 302)]
        with self.assertRaisesRegex(RuntimeError, "health"), local_llm.serve(self.directory):
            self.fail("server redirected")
        self.assertEqual(self.connect.call_count, 1)
        self.child.terminate.assert_called_once()

    def test_invalid_responses_do_not_leak_body_or_prompt(self):
        for invalid in [response({"error": "private"}, 503), response(b"private"), response(["private"]),
                        response(b"x" * (local_llm._MAX_RESPONSE + 1))]:
            self.responses = [response({}), response(self.identity), invalid]
            with self.subTest(response=invalid), self.assertRaises(RuntimeError) as caught:
                with local_llm.serve(self.directory) as complete:
                    complete({"messages": ["private"]})
            self.assertNotIn("private", str(caught.exception))
        self.assertEqual(self.child.terminate.call_count, 4)
