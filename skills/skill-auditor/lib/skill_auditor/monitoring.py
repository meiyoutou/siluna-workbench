"""Owned per-run background collection with readiness and bounded lifecycle."""

from __future__ import annotations

import ctypes
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time
from uuid import uuid4

from .execution_trace import MAX_BYTES, MAX_LINE_BYTES, operation_metadata, timestamp_ms
from .io import AuditError, canonical_hash, read_data, write_json


class TraceTail:
    def __init__(self, path: Path, session_id: str, started_ms: float, run_id: str, roots: dict[str, Path]):
        self.path = path
        self.session_id = session_id
        self.started_ms = started_ms
        self.run_id = run_id
        self.roots = roots
        self.offset = 0
        self.partial = b""
        self.pending = {}
        self.known = {}
        self.session_seen = False
        self.identity = None

    def poll(self, ended_ms: float | None = None) -> list[dict]:
        if self.path.is_symlink() or not self.path.is_file():
            raise AuditError("Monitor source must remain the selected regular transcript file")
        stat = self.path.stat()
        identity = (stat.st_dev, stat.st_ino)
        if stat.st_size > MAX_BYTES or stat.st_size < self.offset or self.identity is not None and identity != self.identity:
            raise AuditError("Monitor source rotated, truncated or exceeded its declared size limit")
        self.identity = identity
        events = []
        with self.path.open("rb") as stream:
            stream.seek(self.offset)
            remaining = stat.st_size - self.offset
            while remaining:
                raw = stream.readline(min(MAX_LINE_BYTES + 1, remaining))
                if not raw:
                    break
                remaining -= len(raw)
                self.offset += len(raw)
                line = self.partial + raw
                if len(line) > MAX_LINE_BYTES:
                    raise AuditError("Monitor source record exceeded the declared line limit")
                if not line.endswith(b"\n"):
                    self.partial = line
                    continue
                self.partial = b""
                if not line.strip():
                    continue
                try:
                    record = json.loads(line)
                except (ValueError, UnicodeDecodeError) as error:
                    raise AuditError("Monitor encountered a malformed complete source record") from error
                if not isinstance(record, dict):
                    raise AuditError("Monitor source records must be objects")
                kind = record.get("type")
                if kind == "session.start":
                    data = record.get("data")
                    if not isinstance(data, dict) or data.get("sessionId") != self.session_id:
                        raise AuditError("Monitor source session differs from the selected host")
                    self.session_seen = True
                    continue
                if kind not in {"tool.execution_start", "tool.execution_complete"}:
                    continue
                if not self.session_seen:
                    raise AuditError("Monitor source has no verified session identity")
                data = record.get("data")
                if not isinstance(data, dict) or not isinstance(data.get("toolCallId"), str) or not data["toolCallId"].strip():
                    raise AuditError("Monitor tool records require a real host call ID")
                identifier = data["toolCallId"]
                stamp = timestamp_ms(record.get("timestamp"))
                if ended_ms is not None and stamp > ended_ms:
                    continue
                if kind == "tool.execution_start":
                    name = data.get("toolName")
                    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_.:/-]{1,200}", name):
                        raise AuditError("Monitor tool record has an invalid tool name")
                    metadata = {"name": name, "request_fingerprint": canonical_hash([self.run_id, name, data.get("arguments", {"unavailable_call": identifier})]), **operation_metadata(name, data.get("arguments"), self.roots)}
                    self.pending[identifier] = (stamp, metadata)
                    if stamp >= self.started_ms:
                        self.known[identifier] = metadata
                        events.append(self._event(record, identifier, stamp, "start", "unknown", metadata))
                else:
                    pending = self.pending.pop(identifier, None)
                    if stamp < self.started_ms:
                        continue
                    metadata = self.known.get(identifier) or (pending[1] if pending else None)
                    if metadata is None:
                        metadata = {"name": "unknown_tool", "request_fingerprint": canonical_hash([self.run_id, identifier]), "category": "other", "resources": [], "scripts": []}
                    if pending and pending[0] < self.started_ms:
                        events.append(self._event(record, identifier, pending[0], "start", "unknown", metadata))
                    self.known[identifier] = metadata
                    outcome = "success" if data.get("success") is True else "failure" if data.get("success") is False else "unknown"
                    events.append(self._event(record, identifier, stamp, "failure" if outcome == "failure" else "success", outcome, metadata))
                if len(self.known) > 5000 or len(self.pending) > 5000:
                    raise AuditError("Monitor call count exceeded the declared event window limit")
        if not self.session_seen and not self.partial:
            raise AuditError("Monitor source does not provide the selected session identity")
        return events

    def _event(self, record, identifier, stamp, phase, outcome, metadata):
        return {"id": canonical_hash([self.run_id, record.get("id"), identifier, stamp, phase, outcome]), "source": "live_host_trace", "phase": phase, "timestamp_ms": stamp, "call_id": canonical_hash([self.run_id, identifier]), "parent_call_id": None, "tool_outcome": outcome, "error_kind": "unknown" if outcome == "failure" else None, "failure_source": "host_trace_result" if outcome == "failure" else None, **metadata}


def append_lifecycle_event(run: Path, event_type: str, payload: dict | None = None, *, last_event: bool = False) -> dict:
    path = run / "lifecycle.jsonl"
    run.mkdir(parents=True, exist_ok=True)
    existing = [line for line in path.read_text(encoding="utf-8").splitlines() if line.strip()] if path.is_file() else []
    sequence = len(existing) + 1
    state = read_data(run / "state.json") if (run / "state.json").is_file() else {}
    record = {
        "protocol_version": 1,
        "sequence_number": sequence,
        "run_id": state.get("id", "unknown"),
        "timestamp_ms": time.time() * 1000,
        "event": event_type,
        "last_event": bool(last_event),
        "payload": payload or {},
    }
    with path.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(record, ensure_ascii=False) + "\n")
    return record


def read_lifecycle_events(run: Path) -> dict:
    path = run / "lifecycle.jsonl"
    if not path.is_file():
        return {"protocol_version": 1, "event_count": 0, "sequence_valid": True, "last_event": None, "events": []}
    events = []
    valid = True
    for index, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
        except ValueError:
            valid = False
            continue
        if not isinstance(item, dict) or item.get("sequence_number") != index:
            valid = False
        events.append(item)
    return {
        "protocol_version": 1,
        "event_count": len(events),
        "sequence_valid": valid and bool(events),
        "last_event": events[-1].get("event") if events else None,
        "terminal_marked": bool(events and events[-1].get("last_event") is True),
        "events": events,
    }


def process_alive(pid: int) -> bool:
    if type(pid) is not int or pid <= 0:
        return False
    if os.name == "nt":
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        handle = kernel.OpenProcess(0x100000 | 0x1000, False, pid)
        if not handle:
            return False
        try:
            return kernel.WaitForSingleObject(handle, 0) == 258
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def monitor_status(run: Path) -> dict:
    path = run / "monitor.json"
    if not path.is_file():
        return {"status": "not_started", "healthy": False, "process_alive": False}
    value = read_data(path)
    alive = process_alive(value.get("pid"))
    fresh = time.time() * 1000 - value.get("heartbeat_ms", 0) <= 5000
    return {**value, "process_alive": alive, "healthy": value.get("status") == "running" and alive and fresh, "heartbeat_fresh": fresh, "health_meaning": "Worker and source lifecycle only; not proof that all business events are exposed"}


def start_monitor(run: Path, entry: Path, *, ready_timeout: float = 10) -> dict:
    state = read_data(run / "state.json")
    if state.get("status") != "active" or state.get("observation_kind", "host_hooks") not in {"host_hooks", "host_trace"}:
        raise AuditError("Background monitor requires an active approved host event run")
    existing = monitor_status(run)
    if existing.get("process_alive") or (run / "monitor.lock").exists():
        raise AuditError("This run already owns a monitor; do not create a duplicate collector")
    if (run / "monitor.json").exists():
        raise AuditError("A completed or failed monitor cannot be silently restarted in the same run")
    identifier = uuid4().hex
    state.update(monitor_enabled=True, monitor_id=identifier)
    write_json(run / "state.json", state)
    environment = {key: value for key, value in os.environ.items() if key.upper() in {"PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP"}}
    error_log = (run / "monitor-stderr.txt").open("x", encoding="utf-8")
    try:
        process = subprocess.Popen([sys.executable, "-I", "-S", "-B", str(entry.resolve()), "monitor-worker", "--run", str(run.resolve()), "--monitor-id", identifier], cwd=run, env=environment, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=error_log, text=True, encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    finally:
        error_log.close()
    ready = threading.Event()
    response = []

    def read_ready():
        if process.stdout is not None:
            response.append(process.stdout.readline(8192))
        ready.set()

    reader = threading.Thread(target=read_ready, daemon=True)
    reader.start()
    if not ready.wait(ready_timeout):
        process.terminate()
        process.wait(timeout=5)
        raise AuditError("Background monitor did not confirm source readiness within its startup budget")
    try:
        message = json.loads(response[0]) if response and response[0] else {}
    except ValueError:
        message = {}
    if process.stdout is not None:
        process.stdout.close()
    if message.get("monitor_id") != identifier or message.get("status") != "ready":
        if process.poll() is None:
            process.terminate()
        process.wait(timeout=5)
        if not (run / "monitor.json").is_file():
            stamp = time.time() * 1000
            write_json(run / "monitor.json", {"schema_version": "1.0", "run_id": state["id"], "monitor_id": identifier, "pid": process.pid, "status": "error", "started_ms": stamp, "ended_ms": stamp, "heartbeat_ms": stamp, "capture_status": "source_unavailable", "error_kind": "worker_startup_failure", "stop_reason": "startup_failed", "events_ingested": 0})
        raise AuditError("Background monitor failed to verify the selected source; inspect its durable status")
    result = monitor_status(run)
    if not result["healthy"]:
        raise AuditError("Background monitor readiness was not followed by a healthy owned process")
    threading.Thread(target=process.wait, name="skill-auditor-monitor-reaper", daemon=True).start()
    return result


def stop_monitor(run: Path, *, stop_timeout: float = 10) -> dict:
    current = monitor_status(run)
    if current.get("status") == "not_started":
        return current
    if current.get("status") in {"running", "starting"}:
        write_json(run / "monitor-stop.json", {"monitor_id": current["monitor_id"], "requested_ms": time.time() * 1000})
    deadline = time.monotonic() + stop_timeout
    notifier = threading.Event()
    while time.monotonic() < deadline:
        value = monitor_status(run)
        if not value.get("process_alive"):
            return value
        notifier.wait(0.025)
    raise AuditError("Owned monitor did not stop within the drain budget; its business task was not cancelled")


def monitor_worker(run: Path, monitor_id: str, *, interval_seconds: float = 0.2) -> int:
    state = read_data(run / "state.json")
    if state.get("status") != "active" or state.get("monitor_id") != monitor_id:
        raise AuditError("Monitor worker identity is not bound to the selected active run")
    lock = run / "monitor.lock"
    with lock.open("x", encoding="utf-8") as stream:
        stream.write(monitor_id)
    started = time.time() * 1000
    status = {"schema_version": "1.0", "run_id": state["id"], "monitor_id": monitor_id, "pid": os.getpid(), "status": "starting", "started_ms": started, "heartbeat_ms": started, "source": state.get("observation_kind", "host_hooks"), "events_ingested": 0, "source_bytes_read": 0, "last_event_ms": None, "capture_status": "awaiting_events", "stop_reason": None, "error_kind": None}
    seen = set()
    tail = TraceTail(Path(state["transcript_path"]), state["session_id"], state["started_ms"], state["id"], {label: Path(path) for label, path in state.get("resource_roots", {}).items()}) if state.get("observation_kind") == "host_trace" else None
    waiter = threading.Event()
    ready_sent = False
    try:
        while True:
            state = read_data(run / "state.json")
            control = read_data(run / "monitor-stop.json") if (run / "monitor-stop.json").is_file() else {}
            requested = control.get("monitor_id") == monitor_id
            cutoff = control.get("requested_ms") if requested else state.get("ended_ms")
            if cutoff is not None and state.get("ended_ms") is not None:
                cutoff = min(cutoff, state["ended_ms"])
            if tail is not None:
                incoming = tail.poll(cutoff)
                status["source_bytes_read"] = tail.offset
                for event in incoming:
                    if event["id"] in seen:
                        continue
                    seen.add(event["id"])
                    event["ingestion_sequence"] = len(seen)
                    write_json(run / "events" / (event["id"] + ".json"), event)
                    status["last_event_ms"] = max(status["last_event_ms"] or event["timestamp_ms"], event["timestamp_ms"])
            else:
                for path in (run / "events").glob("*.json"):
                    if path.name not in seen:
                        event = read_data(path)
                        seen.add(path.name)
                        status["last_event_ms"] = max(status["last_event_ms"] or event["timestamp_ms"], event["timestamp_ms"])
            if len(seen) > 5000:
                raise AuditError("Monitor event limit reached; completeness is unavailable")
            status.update(status="running", heartbeat_ms=time.time() * 1000, events_ingested=len(seen), capture_status="events_observed" if seen else "awaiting_events")
            write_json(run / "monitor.json", status)
            if not ready_sent:
                append_lifecycle_event(run, "monitor_ready", {"monitor_id": monitor_id, "pid": os.getpid(), "source": status["source"]})
                print(json.dumps({"status": "ready", "monitor_id": monitor_id}), flush=True)
                ready_sent = True
            if requested or state.get("status") != "active":
                status.update(status="stopped", stop_reason="requested" if requested else "run_completed")
                break
            if time.time() * 1000 - started > state["timeout_seconds"] * 1000:
                status.update(status="stopped", stop_reason="observation_budget_exceeded", capture_status="window_budget_ended")
                break
            waiter.wait(interval_seconds)
    except (AuditError, OSError, ValueError, KeyError):
        status.update(status="error", capture_status="source_unavailable", error_kind="source_or_lifecycle_failure", stop_reason="capture_failed")
    finally:
        status.update(heartbeat_ms=time.time() * 1000, ended_ms=time.time() * 1000)
        write_json(run / "monitor.json", status)
        append_lifecycle_event(run, "monitor_stopped", {"monitor_id": monitor_id, "status": status["status"], "events_ingested": len(seen), "stop_reason": status["stop_reason"]})
        if lock.is_file() and lock.read_text(encoding="utf-8") == monitor_id:
            lock.unlink()
    return 0 if status["status"] == "stopped" else 2