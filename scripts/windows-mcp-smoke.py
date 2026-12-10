"""Run against the installed release binary on a disposable Windows runner."""

import base64
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import struct
import subprocess
import tempfile
import threading
import time
import urllib.request
import zlib
from contextlib import closing, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def png_chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


PNG = (
    b"\x89PNG\r\n\x1a\n"
    + png_chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
    + png_chunk(b"IDAT", zlib.compress(b"\x00\x12\x34\x56"))
    + png_chunk(b"IEND", b"")
)
FAST = "Siluna packaged MCP fast fixture"
SLOW = "Siluna packaged MCP slow fixture"


class MockProvider(BaseHTTPRequestHandler):
    requests = []
    release_slow = threading.Event()

    def do_POST(self):
        if self.path != "/v1/images/generations" or self.headers.get("Authorization") != "Bearer fixture":
            self.send_error(400, "Unexpected generation route or credentials")
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        prompt = body.get("prompt")
        self.requests.append(prompt)
        if prompt not in (FAST, SLOW):
            self.send_error(400, "Unexpected prompt")
            return
        if prompt == SLOW and not self.release_slow.wait(35):
            self.send_error(504, "Test did not release the slow fixture")
            return
        response = json.dumps({"data": [{"b64_json": base64.b64encode(PNG).decode()}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)


@contextmanager
def launch(exe, cwd, env):
    with subprocess.Popen([exe], cwd=cwd, env=env) as process:
        try:
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)


def wait_for(label, process, condition, seconds=45):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        assert process.poll() is None, f"Packaged app exited while waiting for {label}: {process.returncode}"
        if condition():
            return
        time.sleep(0.25)
    raise TimeoutError(f"Packaged app did not become ready: {label}")


def has_schema(db):
    if not db.is_file():
        return False
    with closing(sqlite3.connect(db)) as connection:
        return connection.execute(
            "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('kv', 'meta', 'tasks', 'images')"
        ).fetchone()[0] == 4


def seed(db, token, mcp_port, provider_port):
    encrypted = subprocess.check_output(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", """
Add-Type -AssemblyName System.Security
$raw = [Text.Encoding]::UTF8.GetBytes($env:SILUNA_TEST_TOKEN)
$cipher = [Security.Cryptography.ProtectedData]::Protect(
  $raw, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Convert]::ToBase64String($cipher)
"""],
        env={**os.environ, "SILUNA_TEST_TOKEN": token},
        text=True,
    ).strip()
    assert encrypted, "Could not protect the isolated MCP token"
    profile = {
        "id": "smoke-fixture", "provider": "openai", "name": "Local fixture",
        "baseUrl": f"http://127.0.0.1:{provider_port}/v1", "apiKey": "fixture",
        "model": "gpt-image-2.5", "selectedModel": "gpt-image-2.5", "apiMode": "images",
        "apiProxy": False, "responseFormatB64Json": True, "streamImages": False, "timeout": 60,
    }
    settings = {"profiles": [profile], "activeProfileId": profile["id"]}
    with closing(sqlite3.connect(db)) as connection, connection:
        connection.executemany("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [
            ("mcp-config", json.dumps({"enabled": True, "writeEnabled": True, "port": mcp_port})),
            ("mcp-token", f"dpapi:v1:{encrypted}"),
        ])
        connection.execute(
            "INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)",
            ("gpt-image-playground", json.dumps({"state": {"settings": settings}, "version": 2}), int(time.time() * 1000)),
        )


class McpClient:
    def __init__(self, port, token):
        self.port = port
        self.headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        }
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.next_id = 0

    def post(self, method, params, notification=False):
        request = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notification:
            self.next_id += 1
            request["id"] = self.next_id
        url = f"http://127.0.0.1:{self.port}/mcp"
        with self.opener.open(urllib.request.Request(url, json.dumps(request).encode(), self.headers), timeout=75) as response:
            if session := response.headers.get("Mcp-Session-Id"):
                self.headers["Mcp-Session-Id"] = session
            if notification:
                assert response.status == 202, f"Unexpected notification status: {response.status}"
                return None
            if response.headers.get_content_type() == "text/event-stream":
                for line in response:
                    if line.startswith(b"data:") and line[5:].strip():
                        reply = json.loads(line[5:])
                        if reply.get("id") == self.next_id:
                            break
                else:
                    raise AssertionError(f"No SSE response to {method}")
            else:
                reply = json.load(response)
        assert "error" not in reply, f"MCP {method}: {reply.get('error')}"
        return reply["result"]

    def initialize(self):
        init = self.post("initialize", {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "siluna-packaged-smoke", "version": "1"},
        })
        server = init["serverInfo"]
        expected = os.environ.get("SILUNA_SMOKE_VERSION", "1.9.7-rc.2")
        assert (server["name"], server["version"]) == ("siluna-workbench", expected), server
        self.headers["MCP-Protocol-Version"] = init["protocolVersion"]
        self.post("notifications/initialized", {}, notification=True)

    def call(self, name, args):
        result = self.post("tools/call", {"name": name, "arguments": args})
        assert not result.get("isError"), f"MCP {name}: {result['content']}"
        blocks = result["content"]
        return json.loads(blocks[0]["text"]), [block for block in blocks if block["type"] == "image"]


def has_listener(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.25):
            return True
    except OSError:
        return False


def assert_png(images):
    assert len(images) == 1, f"Expected one MCP image, got {len(images)}"
    assert images[0]["mimeType"] == "image/png", images[0]["mimeType"]
    assert base64.b64decode(images[0]["data"], validate=True) == PNG, "PNG bytes changed"


def smoke(client):
    client.initialize()
    print("MCP handshake confirms the expected server version", flush=True)
    fast, images = client.call("task.create", {"prompt": FAST})
    assert len(fast["taskIds"]) == 1, fast
    assert fast["task"]["id"] == fast["taskIds"][0] and fast["task"]["status"] == "done", fast
    assert_png(images)
    print("PASS: default task.create completes with exact PNG and zero UI input", flush=True)

    slow, images = client.call("task.create", {"prompt": SLOW, "waitSeconds": 0})
    assert len(slow["taskIds"]) == 1 and not images and slow["task"]["status"] == "running", slow
    task_id = slow["taskIds"][0]
    assert slow["task"]["id"] == task_id and "task.get" in slow["nextAction"], slow
    MockProvider.release_slow.set()
    finished, images = client.call("task.get", {"id": task_id, "includeImages": True, "waitSeconds": 25})
    assert finished["id"] == task_id and finished["status"] == "done", finished
    assert_png(images)
    assert MockProvider.requests == [FAST, SLOW], MockProvider.requests
    print("PASS: slow task returns ID, task.get returns the exact PNG, provider called once per task", flush=True)


def main():
    assert os.environ.get("GITHUB_ACTIONS") == "true", "Run only on the disposable CI runner"
    exe = Path(os.environ["SILUNA_SMOKE_EXE"])
    with tempfile.TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as temp:
        db = Path(temp) / "data.db"
        env = {**os.environ, "SILUNA_DATA_DIR": temp, "NO_PROXY": "127.0.0.1,localhost"}
        with launch(exe, exe.parent, env) as process:
            wait_for("isolated SQLite schema", process, lambda: has_schema(db))
        with ThreadingHTTPServer(("127.0.0.1", 0), MockProvider) as provider:
            threading.Thread(target=provider.serve_forever, daemon=True).start()
            try:
                with socket.socket() as reservation:
                    reservation.bind(("127.0.0.1", 0))
                    port = reservation.getsockname()[1]
                token = secrets.token_urlsafe(32)
                seed(db, token, port, provider.server_port)
                with launch(exe, exe.parent, env) as process:
                    wait_for("MCP listener", process, lambda: has_listener(port))
                    # The Rust listener starts before WebView2 loads the frontend listener.
                    time.sleep(5)
                    smoke(McpClient(port, token))
            finally:
                MockProvider.release_slow.set()
                provider.shutdown()


if __name__ == "__main__":
    main()
