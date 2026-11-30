"""Passive, explicitly scoped Copilot tool-hook observations."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
import json
import math
from pathlib import Path
import re
import shlex
import sys
import time
from uuid import uuid4

from .io import AuditError, canonical_hash, file_hash, read_data, write_json


HOOKS = {"preToolUse": "start", "postToolUse": "success", "postToolUseFailure": "failure", "agentStop": "stop"}
HOOK_ALIASES = {"PreToolUse": "preToolUse", "PostToolUse": "postToolUse", "PostToolUseFailure": "postToolUseFailure", "Stop": "agentStop"}


def begin_observation(directory: Path, session_id: str, *, agent_id: str | None = None) -> dict:
    from .intake import inspect_intake
    from .skill_flow import _evidence

    directory = directory.resolve()
    intake = read_data(directory / "intake.json")
    request = intake["request"]
    session = read_data(directory / "session.json")
    parent = directory / "observations"
    previous = sorted(parent.glob("run-*/state.json"))
    states = [read_data(path) for path in previous]
    matching = [state for state in states if state["plan_fingerprint"] == intake["readiness"].get("plan_fingerprint")]
    owns_workspace = any(state.get("workspace_base") == intake["readiness"].get("workspace") for state in matching)
    readiness = inspect_intake(session, request, lambda evidence: _evidence(evidence, session, directory, set(session["scan"]["read_files"])), allow_existing_workspace=owns_workspace)
    if readiness.get("plan_fingerprint") != intake["readiness"].get("plan_fingerprint"):
        raise AuditError("Runtime inputs or conditions changed after confirmation; confirm the updated plan")
    if not readiness["can_start"] or not readiness["runtime_requested"] or readiness["observation"]["kind"] not in {"host_hooks", "host_trace"}:
        raise AuditError("Runtime inputs, approval and a verified host event source must be ready before observation")
    if not isinstance(session_id, str) or not session_id.strip() or agent_id is not None and (not isinstance(agent_id, str) or not agent_id.strip()):
        raise AuditError("An explicit host session and optional target agent ID are required")
    if any(state["status"] == "active" for state in states) or len(matching) >= readiness["repeats"]:
        raise AuditError("Finish the active observation and stay within the approved run count")
    if readiness["observation"]["kind"] == "host_trace" and (session_id != readiness["observation"]["session_id"] or agent_id is not None):
        raise AuditError("Trace must use its selected session identity; independent subagent identity is unavailable")
    workspace = Path(readiness["workspace"]) / f"run-{len(matching) + 1:02d}"
    if workspace.exists():
        raise AuditError("The next run workspace already exists; preserve it and choose a new output base")
    run = parent / f"run-{len(previous) + 1:02d}"
    (run / "events").mkdir(parents=True, exist_ok=False)
    state = {"schema_version": "1.0", "id": uuid4().hex, "status": "active", "session_id": session_id, "agent_id": agent_id, "started_ms": time.time() * 1000, "ended_ms": None, "target_fingerprint": readiness["target_fingerprint"], "plan_fingerprint": readiness["plan_fingerprint"], "timeout_seconds": readiness["timeout_seconds"], "task": readiness["task"], "workspace_base": readiness["workspace"], "workspace": str(workspace), "input_fingerprint": canonical_hash([(item["id"], item["sha256"] or item["value"]) for item in readiness["requirements"] if item["kind"] in {"file", "text"}])}
    state["target_directory"] = session["target"]
    state.update(execution_authorized=readiness["approved"], required_effects=readiness["required_effects"], allowed_effects=readiness["allowed_effects"], approved_scripts={path.relative_to(Path(session["target"])).as_posix(): file_hash(path) for path in Path(session["target"]).rglob("*.py") if path.is_file()} if Path(session["target"]).is_dir() else {})
    state["capture_auditor_operations"] = True
    state["resource_roots"] = {"target": session["target"], "audit-session": str(directory), "workspace": readiness["workspace"], "auditor": str(Path(__file__).resolve().parents[2])}
    write_json(run / "state.json", state)
    if readiness["observation"]["kind"] == "host_trace":
        state.update(observation_kind="host_trace", transcript_path=readiness["observation"]["transcript"], resource_roots={"target": session["target"], "audit-session": str(directory), "workspace": readiness["workspace"], "auditor": str(Path(__file__).resolve().parents[2])})
        write_json(run / "state.json", state)
    from .monitoring import append_lifecycle_event

    append_lifecycle_event(run, "run_started", {"source": readiness["observation"]["kind"], "timeout_seconds": readiness["timeout_seconds"]})
    return {"run": str(run), "workspace": str(workspace), "status": "awaiting_events", "source": readiness["observation"]["kind"], "activation": "Read tool boundaries from the explicitly selected host transcript" if readiness["observation"]["kind"] == "host_trace" else "Hook configuration must be enabled in the selected host before target execution", "scope": "Selected session/agent during this run; concurrent unrelated tasks must not share it"}


def hook_configuration(entry: Path, run: Path) -> dict:
    def powershell(value):
        return "'" + str(value).replace("'", "''") + "'"

    hooks = {}
    for event in HOOKS:
        arguments = [sys.executable, "-I", "-S", "-B", str(entry.resolve()), "hook-event", "--run", str(run.resolve()), "--event", event]
        hooks[event] = [{"type": "command", "bash": " ".join(shlex.quote(value) for value in arguments), "powershell": "& " + " ".join(powershell(value) for value in arguments), "timeoutSec": 5}]
    return {"version": 1, "hooks": hooks}


def mark_execution(run: Path, boundary: str) -> dict:
    state = read_data(run / "state.json")
    if state["status"] != "active" or boundary not in {"start", "stop"}:
        raise AuditError("Execution timing requires an active observation and start/stop boundary")
    if boundary == "start" and state.get("execution_started_ms") is not None or boundary == "stop" and (state.get("execution_started_ms") is None or state.get("execution_ended_ms") is not None):
        raise AuditError("Execution timing boundaries must be recorded once, in start/stop order")
    if boundary == "start" and state.get("monitor_enabled"):
        from .monitoring import monitor_status

        if not monitor_status(run).get("healthy"):
            raise AuditError("The independent monitor must be healthy and source-ready before execution starts")
    stamp = time.time() * 1000
    if stamp < state["started_ms"] or boundary == "stop" and stamp < state["execution_started_ms"]:
        raise AuditError("Execution clock moved backwards; duration is unavailable")
    stages = state.get("stages", [])
    if boundary == "stop" and stages and stamp < (stages[-1].get("ended_ms") or stages[-1]["started_ms"]):
        raise AuditError("Execution cannot end before its recorded stage boundaries")
    state["execution_started_ms" if boundary == "start" else "execution_ended_ms"] = stamp
    write_json(run / "state.json", state)
    from .monitoring import append_lifecycle_event

    append_lifecycle_event(run, f"execution_{boundary}", {"timestamp_ms": stamp, "isolation": "agent" if state.get("agent_id") else "session_only"})
    return {"boundary": boundary, "timestamp_ms": stamp, "source": "host_execution_marker", "isolation": "agent" if state.get("agent_id") else "session_only"}


def mark_stage(run: Path, boundary: str, *, name: str | None = None) -> dict:
    state = read_data(run / "state.json")
    if state["status"] != "active" or state.get("execution_started_ms") is None or state.get("execution_ended_ms") is not None or boundary not in {"start", "stop"}:
        raise AuditError("Stage timing requires an active execution and start/stop boundary")
    stages = state.setdefault("stages", [])
    active = stages[-1] if stages and stages[-1].get("ended_ms") is None else None
    stamp = time.time() * 1000
    previous_stamp = (stages[-1].get("ended_ms") or stages[-1]["started_ms"]) if stages else state["execution_started_ms"]
    if stamp < previous_stamp:
        raise AuditError("Stage clock moved backwards; boundaries must be chronological")
    if boundary == "start":
        if active or len(stages) >= 64:
            raise AuditError("Finish the active stage and use at most 64 sequential stages per run")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80 or any(ord(character) < 32 or ord(character) == 127 for character in name):
            raise AuditError("Stage name must contain 1-80 printable characters")
        stage = {"id": uuid4().hex, "name": name.strip(), "started_ms": stamp, "ended_ms": None, "source": "host_stage_marker"}
        stages.append(stage)
    else:
        if active is None or name is not None:
            raise AuditError("Stage stop requires one open stage and no replacement name")
        stage = active
        stage["ended_ms"] = stamp
    write_json(run / "state.json", state)
    from .monitoring import append_lifecycle_event

    append_lifecycle_event(run, f"stage_{boundary}", {"stage_id": stage["id"], "name": stage["name"], "timestamp_ms": stamp})
    return {**stage, "boundary": boundary, "elapsed_ms": stage["ended_ms"] - stage["started_ms"] if stage["ended_ms"] is not None else None}


def _timestamp(value) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0:
        return float(value)
    if isinstance(value, str):
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if stamp.tzinfo is not None:
            return stamp.timestamp() * 1000
    raise AuditError("Hook timestamp must be epoch milliseconds or a timezone-aware ISO value")


def event_pair_key(event: dict) -> tuple:
    return (event["name"], "call_id", event["call_id"]) if event.get("call_id") else (event["name"], "request", event.get("request_fingerprint"))


def _deduplicate_events(events: list[dict]) -> tuple[list[dict], int]:
    unique = []
    indexed = {}
    conflicts = set()
    for event in events:
        if not event.get("call_id") or event["phase"] == "stop":
            unique.append(event)
            continue
        key = (event_pair_key(event), event["phase"] == "start")
        if key not in indexed:
            indexed[key] = dict(event)
            unique.append(indexed[key])
            continue
        earlier = indexed[key]
        if event["phase"] == "start" or key in conflicts:
            continue
        outcomes = {earlier.get("tool_outcome", "unknown"), event.get("tool_outcome", "unknown")}
        if outcomes == {"success", "failure"}:
            conflicts.add(key)
            earlier.update(phase="success", tool_outcome="unknown", failure_source=None, error_kind=None)
        elif earlier.get("tool_outcome", "unknown") == "unknown" and event.get("tool_outcome", "unknown") != "unknown":
            for field in ["phase", "tool_outcome", "failure_source", "error_kind"]:
                earlier[field] = event.get(field)
    return unique, len(conflicts)


def _interval_union(intervals: list[tuple[float, float]]) -> float:
    total = 0.0
    previous_end = None
    for started, ended in sorted(intervals):
        total += max(0, ended - max(started, previous_end if previous_end is not None else started))
        previous_end = max(ended, previous_end if previous_end is not None else ended)
    return total


def _stage_timeline(state: dict, events: list[dict], calls: list[dict], observed_end: float) -> dict:
    origin, completed = state.get("execution_started_ms"), state.get("execution_ended_ms")
    total = completed - origin if origin is not None and completed is not None else None
    result = {"status": "unavailable", "source": "host_stage_markers", "total_ms": total, "segments": []}
    stages = state.get("stages", [])
    if origin is None or not stages:
        return result
    horizon = completed if completed is not None else observed_end
    by_id = {event["id"]: event for event in events}
    starts = [event for event in events if event["phase"] == "start"]
    timed = [(call, by_id[call["start_event_id"]]["timestamp_ms"], by_id[call["event_id"]]["timestamp_ms"]) for call in calls if call.get("elapsed_ms") is not None and call.get("start_event_id") in by_id and call["event_id"] in by_id]
    timed_ids = {call["start_event_id"] for call, started, ended in timed}

    def append_segment(identifier, name, kind, started, ended, status):
        layout_end = ended if ended is not None else horizon
        if layout_end < started:
            raise AuditError("Stage extends outside the recorded execution interval")
        assigned = [event for event in starts if started <= event["timestamp_ms"] < layout_end]
        overlapping = [(call, max(started, call_start), min(layout_end, call_end)) for call, call_start, call_end in timed if call_start < layout_end and call_end > started]
        unknown = [call for call in calls if call.get("start_event_id") is None and started <= by_id[call["event_id"]]["timestamp_ms"] < layout_end]
        unpaired = [event for event in starts if event["id"] not in timed_ids and event["timestamp_ms"] < layout_end]
        tools = []
        for tool in sorted({event["name"] for event in assigned} | {call["name"] for call, call_start, call_end in overlapping}):
            tool_starts = [event for event in assigned if event["name"] == tool]
            intervals = [(call_start, call_end) for call, call_start, call_end in overlapping if call["name"] == tool]
            tools.append({"name": tool, "calls": len(tool_starts), "timed_calls": sum(event["id"] in timed_ids for event in tool_starts), "busy_ms": _interval_union(intervals) if intervals or not tool_starts else None})
        duration = ended - started if ended is not None else None
        result["segments"].append({"id": identifier, "name": name, "kind": kind, "status": status, "start_offset_ms": started - origin, "end_offset_ms": ended - origin if ended is not None else None, "layout_end_offset_ms": layout_end - origin, "elapsed_ms": duration, "share_pct": duration / total * 100 if duration is not None and total is not None and total > 0 else None, "tool_calls": len(assigned), "timed_calls": sum(event["id"] in timed_ids for event in assigned), "continued_calls": sum(call_start < started < call_end for call, call_start, call_end in timed), "tool_busy_ms": _interval_union([(call_start, call_end) for call, call_start, call_end in overlapping]) if overlapping or not (assigned or unknown or unpaired) else None, "tool_timing_complete": not unknown and not unpaired, "has_tool_events": bool(assigned or overlapping or unknown or unpaired), "tools": tools})

    cursor = origin
    for index, stage in enumerate(stages):
        started = _timestamp(stage["started_ms"])
        ended = _timestamp(stage["ended_ms"]) if stage.get("ended_ms") is not None else None
        if started < cursor or started > horizon or ended is not None and (ended < started or ended > horizon) or ended is None and index != len(stages) - 1:
            raise AuditError("Stage boundaries must be ordered within the execution interval")
        if started > cursor:
            append_segment(f"gap-{index}", "未归属区间", "unattributed", cursor, started, "complete")
        append_segment(stage["id"], stage["name"], "stage", started, ended, "complete" if ended is not None else "incomplete" if completed is not None or state["status"] == "stopped" else "running")
        cursor = ended if ended is not None else horizon
    if cursor < horizon:
        append_segment("gap-tail", "未归属区间", "unattributed", cursor, completed, "complete" if completed is not None else "running")
    result["status"] = "complete" if completed is not None and all(segment["status"] == "complete" for segment in result["segments"]) else "partial"
    return result


def _tool_outcome(payload: dict, phase: str) -> tuple[str, str | None, str]:
    result = payload.get("toolResult", payload.get("tool_response", payload.get("tool_result")))
    records = [payload, result] if isinstance(result, dict) else [payload]
    error = next((str(item["error"])[:8192] for item in records if item.get("error")), "")
    if phase == "failure":
        return "failure", "failure_hook", error
    if phase != "success":
        return "unknown", None, ""
    if any(item.get("isError") is True or item.get("is_error") is True or item.get("resultType", item.get("result_type")) in {"error", "failure"} for item in records):
        return "failure", "structured_result", error
    if any(item.get("isError") is False or item.get("is_error") is False or item.get("resultType", item.get("result_type")) == "success" for item in records):
        return "success", None, ""
    return "unknown", None, ""


def record_hook_event(run: Path, event: str, payload: dict) -> dict:
    state = read_data(run / "state.json")
    event = HOOK_ALIASES.get(event, event)
    if event not in HOOKS or not isinstance(payload, dict):
        raise AuditError("Unsupported host hook event")
    if state["status"] != "active":
        return {"accepted": False, "reason": "inactive"}
    session_id = payload.get("sessionId", payload.get("session_id"))
    agent_id = payload.get("agentId", payload.get("agent_id"))
    if session_id != state["session_id"] or agent_id != state["agent_id"]:
        return {"accepted": False, "reason": "outside_scope"}
    stamp = _timestamp(payload.get("timestamp"))
    if stamp < state["started_ms"] or stamp > time.time() * 1000 + 5000:
        return {"accepted": False, "reason": "outside_window"}
    phase = HOOKS[event]
    name = payload.get("toolName", payload.get("tool_name", "agent"))
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_.:/-]{1,200}", name):
        raise AuditError("Hook tool name is invalid")
    arguments = payload.get("toolArgs", payload.get("tool_input"))
    serialized = json.dumps(arguments, ensure_ascii=False)
    if len(serialized) > 1_000_000:
        raise AuditError("Hook arguments exceed observer limit")
    auditor_operation = "skill_session.py" in serialized
    if auditor_operation and not state.get("capture_auditor_operations", False):
        return {"accepted": False, "reason": "auditor_operation"}
    request = canonical_hash({"run": state["id"], "tool": name, "arguments": arguments})
    host_call = next((payload[key] for key in ["toolUseId", "tool_use_id", "toolCallId", "tool_call_id"] if payload.get(key) is not None), None)
    if host_call is not None and (not isinstance(host_call, str) or not host_call.strip() or len(host_call) > 256):
        raise AuditError("Host tool call ID must be non-empty text of at most 256 characters")
    call_id = canonical_hash({"run": state["id"], "host_call": host_call}) if host_call is not None else None
    outcome, failure_source, error = _tool_outcome(payload, phase)
    if outcome == "failure":
        phase = "failure"
    error_kind = None
    if phase == "failure":
        error = error.lower()
        error_kind = next((kind for kind, terms in [("authorization", ["unauthorized", "forbidden", "permission", "401", "403"]), ("timeout", ["timed out", "timeout"]), ("configuration", ["invalid parameter", "configuration", "validation"]), ("network", ["network", "connection", "rate limit", "429"])] if any(term in error for term in terms)), "unknown")
    identifier = uuid4().hex
    sanitized = {"id": identifier, "source": "host_hook", "phase": phase, "name": name, "timestamp_ms": stamp, "request_fingerprint": request, "error_kind": error_kind, "call_id": call_id, "tool_outcome": outcome, "failure_source": failure_source}
    from .execution_trace import operation_metadata

    roots = {label: Path(root) for label, root in state.get("resource_roots", {}).items()}
    sanitized.update(operation_metadata(name, arguments, roots))
    if auditor_operation:
        sanitized.update(category="audit", auditor_operation=True)
    write_json(run / "events" / (identifier + ".json"), sanitized)
    return {"accepted": True, "id": identifier}


def observe_status(run: Path, *, now_ms: float | None = None) -> dict:
    state = read_data(run / "state.json")
    end = state["ended_ms"] if state["ended_ms"] is not None else now_ms if now_ms is not None else time.time() * 1000
    paths = list((run / "events").glob("*.json"))
    if len(paths) > 5000 or sum(path.stat().st_size for path in paths) > 8_000_000:
        raise AuditError("Observation exceeds bounded event limits")
    raw_events = [read_data(path) for path in paths]
    trace = None
    if state.get("observation_kind") == "host_trace" and not state.get("monitor_enabled"):
        from .execution_trace import read_host_trace, trace_events

        trace = read_host_trace(Path(state["transcript_path"]), session_id=state["session_id"], started_ms=state["started_ms"], ended_ms=end, resource_roots={label: Path(root) for label, root in state.get("resource_roots", {}).items()}, business_started_ms=state.get("execution_started_ms"), business_ended_ms=state.get("execution_ended_ms"))
        raw_events.extend(trace_events(trace, state["id"]))
    raw_events.sort(key=lambda item: (item["timestamp_ms"], item["phase"] != "start", item["id"]))
    events, conflicting_outcomes = _deduplicate_events(raw_events)
    active = defaultdict(list)
    prior = {}
    failures_by_tool = {}
    calls = []
    retries = []
    corrections = []
    unmatched = conflicting_outcomes
    ambiguous = set()
    for event in events:
        if event["phase"] == "stop":
            continue
        key = event_pair_key(event)
        request_key = (event["name"], event["request_fingerprint"])
        if event["phase"] == "start":
            if prior.get(request_key, {}).get("phase") == "failure":
                retries.append([prior[request_key]["id"], event["id"]])
            earlier = failures_by_tool.get(event["name"])
            if earlier and earlier["request_fingerprint"] != event["request_fingerprint"]:
                corrections.append([earlier["id"], event["id"]])
            active[key].append(event)
            if len(active[key]) > 1:
                ambiguous.add(key)
        else:
            pending = active[key]
            started = pending[0] if len(pending) == 1 and key not in ambiguous else None
            duration = event["timestamp_ms"] - pending[0]["timestamp_ms"] if len(pending) == 1 and key not in ambiguous else None
            if len(pending) != 1 or key in ambiguous:
                unmatched += 1
            if pending:
                pending.pop(0)
            if not pending:
                ambiguous.discard(key)
            fingerprint = started["request_fingerprint"] if started else event["request_fingerprint"]
            calls.append({"event_id": event["id"], "start_event_id": started["id"] if started else None, "call_id": event.get("call_id"), "name": event["name"], "status": event["phase"], "elapsed_ms": duration, "error_kind": event["error_kind"], "tool_outcome": event.get("tool_outcome", "failure" if event["phase"] == "failure" else "unknown"), "failure_source": event.get("failure_source"), "request_fingerprint": fingerprint, "source": event.get("source"), "started_ms": started["timestamp_ms"] if started else None, "ended_ms": event["timestamp_ms"], **{field: (started or event).get(field) for field in ["category", "resources", "scripts", "parent_call_id"]}})
            prior[(event["name"], fingerprint)] = event
            if event["phase"] == "failure":
                failures_by_tool[event["name"]] = {**event, "request_fingerprint": fingerprint}
            else:
                failures_by_tool.pop(event["name"], None)
    pending_count = sum(len(items) for items in active.values())
    elapsed = max(0, end - state["started_ms"])
    execution_started, execution_ended = state.get("execution_started_ms"), state.get("execution_ended_ms")
    execution_ms = execution_ended - execution_started if execution_started is not None and execution_ended is not None else None
    failed = sum(call["status"] == "failure" for call in calls)
    alerts = []
    if retries:
        alerts.append({"kind": "retry", "title": "失败后出现相同请求重试", "count": len(retries), "event_pairs": retries, "detail": "同工具与参数指纹失败后重提，需区分必要重试与配置类重复失败。"})
    if corrections:
        alerts.append({"kind": "correction_candidate", "title": "错误后参数变化候选", "count": len(corrections), "event_pairs": corrections, "detail": "同工具失败后参数发生变化；仅为候选，不等同已确认错误修正率。"})
    if elapsed > state["timeout_seconds"] * 1000:
        alerts.append({"kind": "time_budget", "title": "观测窗口超过已确认时限", "count": 1, "event_pairs": [], "detail": "被动观察器不会取消业务；宿主需查询原任务，不应直接重复提交。"})
    if pending_count:
        alerts.append({"kind": "unresolved", "title": "存在尚无结束事件的工具调用", "count": pending_count, "event_pairs": [], "detail": "可能仍在运行或事件遗漏，不能仅凭缺结束事件判断真实超时。"})
    repeated = defaultdict(list)
    for event in events:
        if event["phase"] == "start":
            repeated[(event["name"], event["request_fingerprint"])].append(event["id"])
    profile = {"slow_calls": sorted([{"event_id": call["event_id"], "name": call["name"], "elapsed_ms": call["elapsed_ms"]} for call in calls if call["elapsed_ms"] is not None], key=lambda item: item["elapsed_ms"], reverse=True)[:5], "repeated_requests": [{"name": name, "count": len(identifiers), "event_ids": identifiers} for (name, fingerprint), identifiers in repeated.items() if len(identifiers) > 1], "conclusion": "仅列出耗时与同参数调用事实；并行调用耗时不可相加成业务时长，重复查询或必要重试不自动算浪费。"}
    result = {"schema_version": "1.0", "kind": "runtime_observation", "source": "copilot_transcript" if trace else "copilot_hooks", "run_id": state["id"], "target_fingerprint": state["target_fingerprint"], "plan_fingerprint": state["plan_fingerprint"], "input_fingerprint": state["input_fingerprint"], "task": state["task"], "status": state["status"], "coverage": "not_observed" if not calls else "partial", "isolation": "agent" if state.get("agent_id") else "session_only", "metrics": {"elapsed_ms": elapsed, "execution_ms": execution_ms, "tool_calls": sum(event["phase"] == "start" for event in events), "completed_calls": len(calls), "tool_failures": failed, "unknown_tool_outcomes": sum(call["tool_outcome"] == "unknown" for call in calls), "retry_candidates": len(retries), "correction_candidates": len(corrections), "unresolved_calls": pending_count, "ambiguous_pairs": unmatched, "input_tokens": None, "output_tokens": None, "cost": None, "business_success_rate": None, "confirmed_correction_rate": None, "output_stability": None}, "timing_source": "host_execution_markers" if execution_ms is not None else "unavailable", "stage_timeline": _stage_timeline(state, events, calls, end), "profile": profile, "alerts": alerts, "calls": calls, "events": raw_events, "limitations": ["只观察选定宿主会话/智能体的工具事件窗口，未拦截模型内部或工具内部子步骤；没有目标agent标识时仅为会话窗口，不能保证没有混入其它任务。", "业务区间只使用宿主在实际执行前后记录的边界，缺任一边界保持未知，不用监控窗口代替。", "失败只依据失败Hook或明确的结构化失败标志；正文包含错误字样不构成失败证据，未报告的工具结果保持未知。", "宿主工具成功不等于业务成功；没有产物判定时不计算业务成功率。", "此事件接口未提供模型用量和费用，保持未知；单次执行不能评价输出稳定性。", "参数和宿主调用ID只保留运行内指纹及受控资源定位，不存完整参数、工具返回正文、错误原文或模型思考。", "有宿主调用ID时优先准确配对；缺少调用ID的同指纹并行事件不能准确配对，其时长保留未知。", "同一宿主调用ID的重复开始/结束事件仅计一次，原始事件仍留档；相互矛盾的明确终态保持未知并计入配对异常，无调用ID不按参数猜测去重。", "阶段名和边界由宿主实际标记，不从工具名猜测；阶段内工具占用按已配对区间并集计算，未观测区间不归因于模型推理。"]}
    if trace is not None:
        from .execution_trace import attach_script_spans, read_script_spans

        trace = attach_script_spans(trace, read_script_spans(list((run / "script-spans").glob("*.json")), resource_roots={label: Path(root) for label, root in state.get("resource_roots", {}).items()}, business_started_ms=execution_started, business_ended_ms=execution_ended, expected_binding={"run_id": state["id"], "target_fingerprint": state["target_fingerprint"], "plan_fingerprint": state["plan_fingerprint"]}))
        result["execution_trace"] = trace
        result["limitations"].extend(trace["limitations"])
    elif calls or pending_count or (run / "script-spans").is_dir() or state.get("monitor_enabled"):
        from .execution_trace import attach_script_spans, execution_phase, read_script_spans

        recorded = [{**call, "layer": "host_tool", "execution_phase": execution_phase(call.get("started_ms"), call.get("ended_ms"), execution_started, execution_ended), "category": call.get("category") or "other", "resources": call.get("resources") or [], "scripts": call.get("scripts") or [], "status": call.get("tool_outcome", "unknown")} for call in calls]
        for pending in active.values():
            for event in pending:
                recorded.append({"call_id": event.get("call_id"), "parent_call_id": event.get("parent_call_id"), "name": event["name"], "source": event.get("source"), "layer": "host_tool", "category": event.get("category") or "other", "resources": event.get("resources") or [], "scripts": event.get("scripts") or [], "started_ms": event["timestamp_ms"], "ended_ms": None, "elapsed_ms": None, "status": "unfinished", "execution_phase": execution_phase(event["timestamp_ms"], None, execution_started, execution_ended)})
        recorded.sort(key=lambda call: (call["started_ms"] if call.get("started_ms") is not None else call["ended_ms"], call.get("call_id") or ""))
        trace = {"source": "live_host_trace" if state.get("monitor_enabled") and state.get("observation_kind") == "host_trace" else "host_hooks", "collection_mode": "live_monitor" if state.get("monitor_enabled") else "live_hooks", "started_ms": state["started_ms"], "ended_ms": end, "calls": recorded, "recorded_call_count": len(recorded), "timed_call_count": sum(call.get("elapsed_ms") is not None for call in calls), "unpaired_call_count": pending_count + sum(call.get("elapsed_ms") is None for call in calls), "outside_recorded_tool_ms": None, "limitations": list(result["limitations"])}
        result["execution_trace"] = attach_script_spans(trace, read_script_spans(list((run / "script-spans").glob("*.json")), resource_roots={label: Path(root) for label, root in state.get("resource_roots", {}).items()}, business_started_ms=execution_started, business_ended_ms=execution_ended, expected_binding={"run_id": state["id"], "target_fingerprint": state["target_fingerprint"], "plan_fingerprint": state["plan_fingerprint"]}))
    if state.get("monitor_enabled"):
        from .monitoring import monitor_status

        monitor = monitor_status(run)
        result["monitor"] = monitor
        result["source"] = "live_host_trace" if state.get("observation_kind") == "host_trace" else "live_host_hooks"
        if monitor.get("status") == "error" or monitor.get("stop_reason") == "observation_budget_exceeded" or state["status"] == "active" and not monitor.get("healthy"):
            result["alerts"].append({"kind": "monitor_capture", "title": "独立采集器异常或已超出采集预算", "count": 1, "event_pairs": [], "detail": "检查PID、心跳、来源和最终采集状态；进程异常不等于目标业务失败，也不能认为事件已全部收齐。"})
        result["limitations"].append("独立进程只持续接收已接入的工具事件；PID和心跳健康不证明未暴露的模型、脚本或子Agent内部已被监控。")
    if (run / "lifecycle.jsonl").is_file():
        from .monitoring import read_lifecycle_events

        result["lifecycle"] = read_lifecycle_events(run)
    return result


def finish_observation(run: Path) -> dict:
    state = read_data(run / "state.json")
    if state["status"] != "active":
        raise AuditError("Observation is already stopped")
    state["status"], state["ended_ms"] = "stopped", time.time() * 1000
    write_json(run / "state.json", state)
    if state.get("monitor_enabled"):
        from .monitoring import stop_monitor

        stop_monitor(run)
    from .monitoring import append_lifecycle_event

    append_lifecycle_event(run, "run_finished", {"status": "stopped"}, last_event=True)
    result = observe_status(run)
    write_json(run / "observation.json", result)
    return result


def session_observations(directory: Path, fingerprint: str, plan_fingerprint: str | None = None) -> list[dict]:
    results = []
    for state_path in sorted((directory / "observations").glob("run-*/state.json")):
        result = observe_status(state_path.parent)
        if result["target_fingerprint"] != fingerprint or result["status"] != "stopped" or plan_fingerprint is not None and result["plan_fingerprint"] != plan_fingerprint:
            raise AuditError("Runtime observation must be stopped and match the reviewed Skill and confirmed plan; use a new session for a different plan")
        results.append(result)
    return results