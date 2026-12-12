import base64
import json
import os
import plistlib
import queue
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
from contextlib import closing, contextmanager, nullcontext
from pathlib import Path


def app_pids(app):
    if sys.platform == "win32":
        command = """
        Get-CimInstance Win32_Process -Filter "Name='gpt-image-playground.exe'" |
          Where-Object { $_.ExecutablePath -eq $env:SILUNA_TEST_APP } |
          ForEach-Object { $_.ProcessId }
        """
        pids = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
            env=dict(os.environ, SILUNA_TEST_APP=str(app)), text=True, timeout=15,
        )
        return {int(pid) for pid in pids.split()}
    processes = subprocess.check_output(["ps", "-ww", "-axo", "pid=,command="], text=True)
    pids = set()
    for line in processes.splitlines():
        pid, _, command = line.strip().partition(" ")
        if command.lstrip() == str(app):
            pids.add(int(pid))
    return pids


@contextmanager
def client(launcher, data_dir, token):
    env = dict(os.environ, SILUNA_MCP_TOKEN=token)
    env.pop("SILUNA_DATA_DIR", None)
    if data_dir is not None:
        env["SILUNA_DATA_DIR"] = str(data_dir)
    proc = subprocess.Popen(
        [str(launcher), "--mcp-local"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env,
    )
    reader = None

    def send(method, params=None, request_id=None):
        nonlocal reader
        request = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            request["params"] = params
        if request_id is not None:
            request["id"] = request_id
        proc.stdin.write(json.dumps(request).encode() + b"\n")
        proc.stdin.flush()
        if request_id is None:
            return None
        output = queue.SimpleQueue()
        reader = threading.Thread(target=lambda: output.put(proc.stdout.readline()), daemon=True)
        reader.start()
        try:
            raw = output.get(timeout=45)
        except queue.Empty as error:
            raise TimeoutError(f"MCP {method} timed out") from error
        reader.join()
        assert raw, f"Launcher exited before answering {method}"
        response = json.loads(raw)
        assert response.get("id") == request_id and "result" in response, response
        return response["result"]

    try:
        send("initialize", {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "desktop-packaging-smoke", "version": "1"},
        }, 1)
        send("notifications/initialized")
        yield send
    finally:
        proc.stdin.close()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        if reader is None or not reader.is_alive():
            proc.stdout.close()


def protect_token(token):
    if sys.platform != "win32":
        return base64.b64encode(token.encode()).decode()
    command = """
    Add-Type -AssemblyName System.Security
    $raw = [Text.Encoding]::UTF8.GetBytes($env:SILUNA_TEST_TOKEN)
    $cipher = [Security.Cryptography.ProtectedData]::Protect(
      $raw, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Convert]::ToBase64String($cipher)
    """
    encrypted = subprocess.check_output(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
        env=dict(os.environ, SILUNA_TEST_TOKEN=token), text=True, timeout=15,
    ).strip()
    assert encrypted, "Could not protect the isolated MCP token"
    return encrypted


def main(package, version):
    assert os.environ.get("GITHUB_ACTIONS") == "true", "Run only on a disposable runner"
    windows = sys.platform == "win32"
    package = package.resolve(strict=True)
    if windows:
        app = package / "gpt-image-playground.exe"
        launcher = package / "bin" / app.name
    else:
        assert sys.platform == "darwin"
        contents = package / "Contents"
        executable = plistlib.loads((contents / "Info.plist").read_bytes())["CFBundleExecutable"]
        assert executable == "gpt-image-playground", executable
        app = contents / "MacOS" / executable
        launcher = app.with_name("gpt-image-playground-cli")
    assert app.is_file() and launcher.is_file(), "missing packaged app or CLI"
    assert not app_pids(app), "packaged app is already running"

    with (nullcontext(package / "data") if windows else tempfile.TemporaryDirectory(prefix="siluna-mcp-smoke-")) as data:
        data = Path(data)
        data.mkdir(exist_ok=True)
        client_override = None if windows else data
        token = os.urandom(32).hex()
        with closing(sqlite3.connect(data / "data.db")) as db:
            if windows:
                assert db.execute("PRAGMA quick_check").fetchone() == ("ok",)
                assert db.execute("SELECT value FROM meta WHERE key = 'upgrade-fixture'").fetchone() == ("keep-across-upgrade",)
            db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute("INSERT INTO meta VALUES (?, ?)", ("mcp-config", '{"enabled":true}'))
            db.execute("INSERT INTO meta VALUES (?, ?)", (
                "mcp-token", "dpapi:v1:" + protect_token(token),
            ))
            db.commit()

            def call(send, name, request_id):
                return send("tools/call", {"name": name, "arguments": {}}, request_id)

            try:
                print("Calling diagnostics.get with the valid token while the app is closed", flush=True)
                with client(launcher, client_override, token) as send:
                    tools = send("tools/list", {}, 2)["tools"]
                    assert {"app.launch", "diagnostics.get"} <= {tool["name"] for tool in tools}
                    assert not app_pids(app), "enumeration started the app"
                    assert call(send, "app.launch", 3)["isError"]
                    assert not app_pids(app), "disabled launch started the app"
                print("PASS: tool discovery and disabled launch leave the app closed", flush=True)

                db.execute("UPDATE meta SET value = ? WHERE key = 'mcp-config'", (
                    '{"enabled":true,"localLaunchEnabled":true}',
                ))
                db.commit()
                with client(launcher, client_override, "incorrect") as send:
                    assert call(send, "app.launch", 2)["isError"]
                    assert not app_pids(app), "invalid token started the app"
                print("PASS: invalid cold token leaves the app closed", flush=True)

                with client(launcher, client_override, token) as send:
                    diagnostics = call(send, "diagnostics.get", 2)
                    assert not diagnostics.get("isError"), diagnostics
                    details = json.loads(diagnostics["content"][0]["text"])
                    assert details["platform"] == ("windows" if windows else "macos"), details
                    assert details["appVersion"] == version and details["storageOk"], details
                    print("PASS: cold diagnostics returned the upgraded app version and storage", flush=True)
                    started = app_pids(app)
                    assert len(started) == 1, started
                    launched = call(send, "app.launch", 3)
                    assert json.loads(launched["content"][0]["text"]) == {"ready": True}
                    assert app_pids(app) == started, "warm call started another app"
                    print("PASS: warm call reused the same process", flush=True)

                assert app_pids(app) == started, "closing the launcher stopped the app"
                if not windows:
                    pid = next(iter(started))
                    group = subprocess.check_output(["ps", "-o", "pgid=", "-p", str(pid)], text=True)
                    assert int(group.strip()) == pid, "app still shares the launcher's process group"
                with client(launcher, client_override, "incorrect") as send:
                    assert call(send, "diagnostics.get", 2)["isError"]
                    assert app_pids(app) == started, "invalid token disturbed the running app"
                print("PASS: first call launched the app; warm call reused it; invalid token was refused", flush=True)
            finally:
                for pid in app_pids(app):
                    os.kill(pid, signal.SIGTERM)


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2])
