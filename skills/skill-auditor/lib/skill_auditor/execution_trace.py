"""Read explicit, bounded host tool records without retaining conversation text."""

from __future__ import annotations

from collections import Counter
from datetime import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from uuid import uuid4

from .io import AuditError, canonical_hash, file_hash, read_data, write_json


MAX_BYTES = 128_000_000
MAX_LINE_BYTES = 2_000_000
MAX_CALLS = 5000


def timestamp_ms(value) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0:
        return float(value)
    if isinstance(value, str):
        if re.fullmatch(r"\d+(?:\.\d+)?", value):
            return timestamp_ms(float(value))
        try:
            stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if stamp.tzinfo is not None:
                result = stamp.timestamp() * 1000
                if math.isfinite(result) and result >= 0:
                    return result
        except ValueError:
            pass
    raise AuditError("Trace time must be epoch milliseconds or a timezone-aware ISO value")


def tool_category(name: str) -> str:
    short = name.rsplit(".", 1)[-1].lower()
    groups = {
        "read": {"read", "read_file", "view", "list_dir", "view_image", "read_page"},
        "search": {"grep", "rg", "grep_search", "file_search", "glob", "semantic_search"},
        "edit": {"edit", "write", "create", "apply_patch", "create_file", "insert_edit_into_file", "edit_notebook_file"},
        "terminal": {"bash", "powershell", "run_in_terminal", "send_to_terminal", "run_task", "create_and_run_task"},
        "agent": {"agent", "task", "runsubagent"},
        "browser": {"open_browser_page", "navigate_page", "run_playwright_code", "screenshot_page", "click_element", "type_in_page"},
        "audit": {"get_errors", "memory", "configure_python_environment", "get_python_executable_details"},
    }
    return next((category for category, names in groups.items() if short in names), "other")


def _resource(value, roots: dict[str, Path]) -> str | None:
    if not isinstance(value, str) or not value.strip() or any(ord(character) < 32 for character in value):
        return None
    path = Path(value)
    if not path.is_absolute():
        return None
    resolved = path.resolve()
    for label, root in sorted(roots.items(), key=lambda item: len(str(item[1])), reverse=True):
        root = root.resolve()
        if resolved.is_relative_to(root):
            relative = resolved.relative_to(root).as_posix()
            return f"{label}/{relative}" if relative != "." else label
    return None


def operation_metadata(name: str, arguments, roots: dict[str, Path] | None = None) -> dict:
    roots = roots or {}
    if not isinstance(arguments, dict):
        return {"category": tool_category(name), "resources": [], "scripts": []}
    paths = [arguments.get(key) for key in ["filePath", "path", "uri", "resourcePath", "workspaceFolder"]]
    patch = arguments.get("input")
    if isinstance(patch, str) and name.rsplit(".", 1)[-1] == "apply_patch":
        paths.extend(re.findall(r"(?m)^\*\*\* (?:Add|Update|Delete) File: ([^\r\n]+)$", patch)[:24])
    resources = sorted({label for path in paths if (label := _resource(path, roots)) is not None})
    command = arguments.get("command")
    scripts = []
    if isinstance(command, str) and tool_category(name) == "terminal":
        for token in re.findall(r"['\"]([^'\"\r\n]+\.(?:py|ps1|cjs|mjs|js))['\"]|(?<!\S)([^\s'\";|]+\.(?:py|ps1|cjs|mjs|js))(?=\s|$)", command, re.I):
            candidate = token[0] or token[1]
            label = _resource(candidate, roots)
            if label is not None:
                scripts.append(label)
            else:
                basename = candidate.replace("\\", "/").rsplit("/", 1)[-1]
                if re.fullmatch(r"[A-Za-z0-9_.-]{1,120}\.(?:py|ps1|cjs|mjs|js)", basename, re.I):
                    scripts.append(basename)
    return {"category": tool_category(name), "resources": resources, "scripts": sorted(set(scripts))[:24]}


def _union(intervals) -> float:
    total = 0.0
    previous_end = None
    for started, ended in sorted(intervals):
        total += max(0, ended - max(started, previous_end if previous_end is not None else started))
        previous_end = max(ended, previous_end if previous_end is not None else ended)
    return total


def execution_phase(started, ended, business_started, business_ended) -> str:
    if business_started is None:
        return "unclassified"
    if ended is not None and ended <= business_started:
        return "preparation"
    if business_ended is not None and started is not None and started >= business_ended:
        return "validation"
    if started is not None and started >= business_started and (business_ended is None or ended is not None and ended <= business_ended):
        return "business"
    return "cross_boundary"


def trace_events(trace: dict, run_id: str) -> list[dict]:
    events = []
    for call in trace["calls"]:
        for boundary, key in [("start", "started_ms"), ("end", "ended_ms")]:
            if call[key] is None:
                continue
            outcome = call["status"] if boundary == "end" and call["status"] in {"success", "failure"} else "unknown"
            phase = "start" if boundary == "start" else "failure" if outcome == "failure" else "success"
            events.append({"id": canonical_hash([run_id, call["call_id"], boundary]), "source": "host_trace", "phase": phase, "name": call["name"], "timestamp_ms": call[key], "call_id": call["call_id"], "parent_call_id": call["parent_call_id"], "request_fingerprint": canonical_hash([run_id, call.get("request_fingerprint", call["call_id"])]), "error_kind": "unknown" if outcome == "failure" else None, "failure_source": "host_trace_result" if outcome == "failure" else None, "tool_outcome": outcome, "category": call["category"], "resources": call["resources"], "scripts": call["scripts"]})
    return events


def read_script_spans(paths: list[Path], *, resource_roots: dict[str, Path] | None = None, business_started_ms=None, business_ended_ms=None, expected_binding: dict | None = None) -> list[dict]:
    calls = []
    seen = set()
    for path in paths:
        path = Path(path)
        if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_LINE_BYTES:
            raise AuditError("Script evidence must be an explicit bounded regular file")
        record = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(record, dict) or record.get("source") != "local_command_supervisor":
            raise AuditError("Script timings require actual command-supervisor evidence")
        if expected_binding and any(record.get(field) != value for field, value in expected_binding.items()):
            raise AuditError("Script evidence does not belong to this approved run and plan")
        started, ended = timestamp_ms(record.get("started_ms")), timestamp_ms(record.get("ended_ms"))
        if ended < started or not isinstance(record.get("call_id"), str) or type(record.get("exit_code")) is not int:
            raise AuditError("Script evidence requires ordered boundaries, call ID and actual exit code")
        identifier = canonical_hash(["script_process", record["call_id"]])
        if identifier in seen:
            raise AuditError("Duplicate script evidence would inflate call counts")
        seen.add(identifier)
        script = record.get("script")
        if not isinstance(script, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,120}\.(?:py|ps1|cjs|mjs|js)", script):
            raise AuditError("Script evidence must name the executed script, not a free-form command")
        resources = []
        script_path = record.get("script_path")
        if not script_path and isinstance(record.get("command"), list):
            script_path = next((argument for argument in record["command"] if isinstance(argument, str) and argument.replace("\\", "/").rsplit("/", 1)[-1] == script), None)
        resource = _resource(script_path, resource_roots or {})
        if resource:
            resources.append(resource)
        calls.append({"call_id": identifier, "parent_call_id": None, "name": script, "source": "local_command_supervisor", "layer": "script_process", "category": "script", "resources": resources, "scripts": [script], "started_ms": started, "ended_ms": ended, "elapsed_ms": ended - started, "exit_code": record["exit_code"], "status": "success" if record["exit_code"] == 0 else "failure", "execution_phase": execution_phase(started, ended, business_started_ms, business_ended_ms), "run_binding": "verified" if expected_binding else "not_independently_bound", "process_cleanup": record.get("process_cleanup", "not_recorded"), "children_verified_stopped": record.get("children_verified_stopped"), "evidence_sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return sorted(calls, key=lambda item: (item["started_ms"], item["call_id"]))


def attach_script_spans(trace: dict, scripts: list[dict]) -> dict:
    result = dict(trace)
    nested = []
    terminals = [call for call in trace["calls"] if call["category"] == "terminal" and call["started_ms"] is not None and call["ended_ms"] is not None]
    for script in scripts:
        if trace.get("started_ms") is not None and (script["started_ms"] < trace["started_ms"] or script["ended_ms"] > trace["ended_ms"]):
            raise AuditError("Script evidence falls outside the selected host trace window")
        parents = [call for call in terminals if call["started_ms"] <= script["started_ms"] <= script["ended_ms"] <= call["ended_ms"]]
        if len(parents) == 1:
            script = {**script, "parent_call_id": parents[0]["call_id"], "parent_link_basis": "unique_recorded_time_containment"}
        else:
            script = {**script, "parent_link_basis": "unavailable"}
        nested.append(script)
    result["script_calls"] = nested
    result["script_call_count"] = len(nested)
    return result


def run_script(run: Path, script: Path, arguments: list[str], *, cwd: Path | None = None, timeout_seconds: int = 60) -> dict:
    state = read_data(run / "state.json")
    if state.get("status") != "active" or state.get("execution_started_ms") is None or state.get("execution_ended_ms") is not None:
        raise AuditError("Script supervision requires an approved active execution")
    if state.get("execution_authorized") is not True or not isinstance(state.get("approved_scripts"), dict):
        raise AuditError("Script supervision requires frozen script contents and explicit execution approval")
    if not set(state.get("required_effects", [])) <= set(state.get("allowed_effects", [])):
        raise AuditError("Required script effects were not approved by the host")
    target = Path(state["target_directory"]).resolve()
    script = Path(script).resolve()
    workspace = Path(state["workspace"]).resolve()
    cwd = Path(cwd).resolve() if cwd is not None else workspace
    if not target.is_dir() or not script.is_relative_to(target) or not script.is_file() or script.suffix != ".py":
        raise AuditError("Only an existing Python script inside the approved target can be supervised")
    current_scripts = {path.relative_to(target).as_posix(): file_hash(path) for path in target.rglob("*.py") if path.is_file()}
    if current_scripts != state["approved_scripts"] or script.relative_to(target).as_posix() not in state["approved_scripts"]:
        raise AuditError("Target Python code changed after approval; approve the new code before execution")
    if not cwd.is_relative_to(workspace) or type(timeout_seconds) is not int or not 1 <= timeout_seconds <= state["timeout_seconds"]:
        raise AuditError("Script cwd and timeout must stay inside the approved workspace and budget")
    if not isinstance(arguments, list) or any(not isinstance(argument, str) for argument in arguments):
        raise AuditError("Script arguments must be an explicit string array")
    cwd.mkdir(parents=True, exist_ok=True)
    identifier = uuid4().hex
    started = time.time() * 1000
    clock = time.perf_counter()
    error_kind = None
    process_cleanup = "not_required_for_parent_completion"
    children_verified_stopped = None
    try:
        process = subprocess.Popen([sys.executable, "-B", str(script), *arguments], cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8", errors="replace", env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONIOENCODING": "utf-8"}, start_new_session=os.name != "nt")
        try:
            stdout, stderr = process.communicate(timeout=timeout_seconds)
            exit_code = process.returncode
        except subprocess.TimeoutExpired:
            process_cleanup = "tree_termination_requested_not_verified"
            try:
                if os.name == "nt":
                    subprocess.run([str(Path(os.environ.get("SystemRoot", "C:/Windows")) / "System32/taskkill.exe"), "/PID", str(process.pid), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5, check=False)
                else:
                    os.killpg(process.pid, signal.SIGKILL)
            except (OSError, subprocess.TimeoutExpired):
                process_cleanup = "tree_termination_failed_or_unknown"
            if process.poll() is None:
                process.kill()
            try:
                process.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                process_cleanup = "descendant_streams_still_open"
                for stream in [process.stdout, process.stderr]:
                    if stream is not None:
                        stream.close()
            stdout, stderr, exit_code, error_kind = "", "Supervised script timed out; descendant cleanup is not independently verified", 124, "timeout"
    except OSError:
        stdout, stderr, exit_code, error_kind = "", "Supervised script could not start", 126, "startup"
    ended = time.time() * 1000
    record = {"source": "local_command_supervisor", "call_id": identifier, "run_id": state["id"], "target_fingerprint": state["target_fingerprint"], "plan_fingerprint": state["plan_fingerprint"], "script": script.name, "script_path": str(script), "argument_fingerprint": canonical_hash([state["id"], arguments]), "started_ms": started, "ended_ms": ended, "elapsed_monotonic_ms": (time.perf_counter() - clock) * 1000, "exit_code": exit_code, "error_kind": error_kind, "allowed_effects": state.get("allowed_effects", []), "permission_enforcement": "host_approval_not_a_sandbox", "process_cleanup": process_cleanup, "children_verified_stopped": children_verified_stopped}
    write_json(run / "script-spans" / (identifier + ".json"), record)
    return {"stdout": stdout, "stderr": stderr, "exit_code": exit_code, "evidence": record}


def read_host_trace(path: Path, *, session_id: str, started_ms, ended_ms, resource_roots: dict[str, Path] | None = None, business_started_ms=None, business_ended_ms=None) -> dict:
    path = Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_BYTES:
        raise AuditError("Trace must be one explicit regular file within the size limit")
    if not isinstance(session_id, str) or not session_id.strip():
        raise AuditError("Trace requires the selected host session ID")
    origin, horizon = timestamp_ms(started_ms), timestamp_ms(ended_ms)
    if horizon < origin:
        raise AuditError("Trace end cannot precede its start")
    business_started = timestamp_ms(business_started_ms) if business_started_ms is not None else None
    business_ended = timestamp_ms(business_ended_ms) if business_ended_ms is not None else None
    if business_started is not None and business_ended is not None and business_ended < business_started:
        raise AuditError("Business timing boundaries are reversed")
    snapshot_size = path.stat().st_size
    digest = hashlib.sha256()
    starts, endings = {}, {}
    session_ids = set()
    malformed = 0
    consumed = 0
    with path.open("rb") as stream:
        while consumed < snapshot_size:
            line = stream.readline(min(MAX_LINE_BYTES + 1, snapshot_size - consumed))
            if not line:
                break
            if len(line) > MAX_LINE_BYTES:
                raise AuditError("Trace record exceeds the bounded line size")
            consumed += len(line)
            digest.update(line)
            try:
                record = json.loads(line)
            except (ValueError, UnicodeDecodeError):
                malformed += 1
                continue
            if not isinstance(record, dict):
                malformed += 1
                continue
            kind = record.get("type")
            if kind == "session.start":
                data = record.get("data")
                if isinstance(data, dict):
                    session_ids.add(data.get("sessionId"))
                continue
            if kind not in {"tool.execution_start", "tool.execution_complete"}:
                continue
            data = record.get("data")
            if not isinstance(data, dict) or not isinstance(data.get("toolCallId"), str) or not data["toolCallId"].strip():
                malformed += 1
                continue
            try:
                stamp = timestamp_ms(record.get("timestamp"))
            except AuditError:
                malformed += 1
                continue
            if stamp > horizon:
                continue
            identifier = data["toolCallId"]
            if kind == "tool.execution_start":
                name = data.get("toolName")
                if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_.:/-]{1,200}", name):
                    malformed += 1
                    continue
                metadata = operation_metadata(name, data.get("arguments"), resource_roots)
                argument_fingerprint = canonical_hash([session_id, name, data["arguments"]]) if "arguments" in data else canonical_hash([session_id, name, identifier])
                candidate = {"name": name, "timestamp_ms": stamp, "event_id": record.get("id"), "parent_event_id": record.get("parentId"), "request_fingerprint": argument_fingerprint, **metadata}
                if identifier not in starts or stamp < starts[identifier]["timestamp_ms"]:
                    starts[identifier] = candidate
            else:
                status = "success" if data.get("success") is True else "failure" if data.get("success") is False else "unknown"
                if identifier not in endings:
                    endings[identifier] = {"timestamp_ms": stamp, "status": status}
                elif endings[identifier]["status"] != status:
                    endings[identifier]["status"] = "unknown"
    if session_ids != {session_id}:
        raise AuditError("Trace session identity is missing, mixed or different from the selected host")
    calls = []
    event_to_call = {item["event_id"]: canonical_hash([session_id, identifier]) for identifier, item in starts.items() if isinstance(item.get("event_id"), str)}
    for identifier in starts.keys() | endings.keys():
        start, end = starts.get(identifier), endings.get(identifier)
        if start is not None and start["timestamp_ms"] < origin and (end is None or end["timestamp_ms"] < origin):
            continue
        if start is None and (end is None or end["timestamp_ms"] < origin):
            continue
        started = start["timestamp_ms"] if start else None
        ended = end["timestamp_ms"] if end else None
        valid_pair = started is not None and ended is not None and ended >= started
        calls.append({"call_id": canonical_hash([session_id, identifier]), "parent_call_id": event_to_call.get(start.get("parent_event_id")) if start else None, "request_fingerprint": start["request_fingerprint"] if start else canonical_hash([session_id, identifier]), "name": start["name"] if start else "unknown_tool", "source": "copilot_transcript", "layer": "host_tool", "started_ms": started, "ended_ms": ended, "elapsed_ms": ended - started if valid_pair else None, "status": end["status"] if valid_pair else "unfinished" if end is None else "unpaired", "category": start["category"] if start else "other", "resources": start["resources"] if start else [], "scripts": start["scripts"] if start else [], "execution_phase": execution_phase(started, ended, business_started, business_ended)})
    if len(calls) > MAX_CALLS:
        raise AuditError("Selected trace window exceeds the tool call limit; choose a narrower explicit window")
    calls.sort(key=lambda item: (item["started_ms"] if item["started_ms"] is not None else item["ended_ms"], item["call_id"]))
    timed = [item for item in calls if item["elapsed_ms"] is not None]
    busy = _union([(max(origin, item["started_ms"]), min(horizon, item["ended_ms"])) for item in timed])
    complete = bool(calls) and len(timed) == len(calls) and malformed == 0
    return {"schema_version": "1.0", "source": "copilot_transcript", "collection_mode": "transcript_replay", "session_fingerprint": canonical_hash(session_id), "source_sha256": digest.hexdigest(), "source_snapshot_bytes": consumed, "started_ms": origin, "ended_ms": horizon, "elapsed_ms": horizon - origin, "recorded_call_count": len(calls), "timed_call_count": len(timed), "unpaired_call_count": len(calls) - len(timed), "malformed_records": malformed, "timing_complete": complete, "tool_busy_ms": busy if calls else None, "outside_recorded_tool_ms": horizon - origin - busy if complete else None, "categories": dict(Counter(item["category"] for item in calls)), "calls": calls, "limitations": ["仅回溯所选会话文件实际记录的工具事件，不补造缺失边界；这不是原生Hook已启用的证明。", "宿主终端调用时长包含外层执行与往返，不能替代其内部每个脚本的独立耗时。", "未进入该转录的子Agent内部工具、脚本内部函数、模型推理与远端后台过程不在覆盖范围。", "没有工具事件覆盖的时间不直接归因为模型推理，Token和费用仍需独立来源。"]}