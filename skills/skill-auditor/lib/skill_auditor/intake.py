"""Evidence-backed test selection and non-executing runtime readiness checks."""

from __future__ import annotations

from pathlib import Path, PurePosixPath
import re
import shutil
import time

from .io import AuditError, canonical_hash, file_hash


MODES = {"static": "静态检测", "runtime": "运行时检测", "both": "静态与运行时检测"}
EFFECTS = {"network", "install", "paid_calls", "external_write"}


def inspect_intake(session: dict, request: dict | None, verify_evidence, *, allow_existing_workspace: bool = False) -> dict:
    if request is None:
        return {"status": "needs_mode", "status_label": "请选择检测方式", "mode": None, "choices": [{"value": mode, "label": label} for mode, label in MODES.items()], "questions": ["本次做静态检测、运行时检测，还是两者都做？"], "can_start": False}
    fields = {"mode", "task", "requirements", "workspace", "repeats", "timeout_seconds", "approved", "required_effects", "allowed_effects", "observation", "acceptance"}
    if not isinstance(request, dict) or set(request) - fields or request.get("mode") not in MODES:
        raise AuditError("Intake requires static/runtime/both mode and documented fields")
    mode = request["mode"]
    if mode == "static":
        return {"status": "ready", "status_label": "静态检测可开始", "mode": mode, "mode_label": MODES[mode], "can_start": True, "runtime_requested": False, "questions": [], "requirements": [], "target_fingerprint": session["target_fingerprint"]}
    task = request.get("task")
    if task is not None and (not isinstance(task, str) or not task.strip()):
        raise AuditError("Runtime task must be non-empty text or null")
    requirements = request.get("requirements", [])
    if not isinstance(requirements, list) or not requirements:
        raise AuditError("Runtime requirements must be extracted from target evidence before execution")
    blockers = []
    checked = []
    identifiers = set()
    if task is None:
        blockers.append(("waiting_inputs", "请说明本次要让目标Skill完成的具体任务。"))
    for requirement in requirements:
        expected = {"id", "label", "kind", "required", "value", "accepted_extensions", "evidence"}
        if not isinstance(requirement, dict) or set(requirement) != expected:
            raise AuditError("Each requirement needs id, label, kind, required, value, accepted_extensions and evidence")
        identifier, label, kind = requirement["id"], requirement["label"], requirement["kind"]
        if not isinstance(identifier, str) or not identifier.strip() or identifier in identifiers or not isinstance(label, str) or not label.strip() or kind not in {"file", "text", "tool"} or not isinstance(requirement["required"], bool):
            raise AuditError("Invalid or duplicate runtime requirement")
        identifiers.add(identifier)
        extensions = requirement["accepted_extensions"]
        if not isinstance(extensions, list) or any(not isinstance(extension, str) or not extension.startswith(".") for extension in extensions):
            raise AuditError("Accepted extensions must be an explicit extension array from target instructions")
        evidence = verify_evidence(requirement["evidence"])
        value = requirement["value"]
        if value is not None and (not isinstance(value, str) or not value.strip()):
            raise AuditError("Requirement value must be text/path/command or null")
        state = "provided"
        fingerprint = None
        if value is None:
            state = "missing"
        elif kind == "file":
            source = Path(value).expanduser().resolve()
            if not source.is_file():
                state = "missing"
            elif extensions and source.suffix.lower() not in {extension.lower() for extension in extensions}:
                state = "unsupported"
            else:
                fingerprint = file_hash(source)
                value = str(source)
        elif kind == "tool":
            command = shutil.which(value)
            if command is None:
                state = "unavailable"
            else:
                value = command
        if state != "provided" and requirement["required"]:
            status = "waiting_tools" if kind == "tool" else "waiting_inputs"
            message = f"请提供{label}。" if state == "missing" else f"{label}不符合目标支持格式：{'、'.join(extensions)}。" if state == "unsupported" else f"{label}当前不可用；未自动安装。"
            blockers.append((status, message))
        checked.append({**requirement, "value": value, "evidence": evidence, "state": state, "sha256": fingerprint})
    acceptance = request.get("acceptance", [])
    if not isinstance(acceptance, list):
        raise AuditError("Acceptance must be an array of pre-execution business criteria")
    criteria = []
    criterion_ids = set()
    for criterion in acceptance:
        expected = {"id", "requirement", "source", "check", "evidence"}
        if not isinstance(criterion, dict) or not expected.issubset(criterion) or set(criterion) - expected - {"required_artifacts"}:
            raise AuditError("Each acceptance criterion needs id, requirement, source, check and evidence")
        if any(not isinstance(criterion[field], str) or not criterion[field].strip() for field in ["id", "requirement", "check"]) or criterion["id"] in criterion_ids or criterion["source"] not in {"user_request", "skill_contract"}:
            raise AuditError("Acceptance criteria require unique IDs, business requirements and a known source")
        evidence = criterion["evidence"]
        if criterion["source"] == "skill_contract" or evidence:
            evidence = verify_evidence(evidence)
            if not evidence:
                raise AuditError("Skill-contract acceptance criteria require verified evidence")
        elif evidence != []:
            raise AuditError("User-request criteria use an empty evidence array or verified Skill evidence")
        artifacts = criterion.get("required_artifacts", [])
        if not isinstance(artifacts, list) or any(not isinstance(path, str) or not path.strip() or "\\" in path or re.match(r"^[A-Za-z]:", path) or PurePosixPath(path).is_absolute() or ".." in PurePosixPath(path).parts or PurePosixPath(path).as_posix() != path or path == "." for path in artifacts) or len(artifacts) != len(set(artifacts)):
            raise AuditError("Required artifacts must be unique normalized workspace-relative file paths")
        criterion_ids.add(criterion["id"])
        criteria.append({**criterion, "evidence": evidence})
    if session.get("acceptance_contract") or "acceptance" in request:
        if not criteria or not any(criterion["source"] == "user_request" for criterion in criteria):
            blockers.append(("waiting_acceptance", "宿主需先根据用户任务固定业务验收要求及独立核对方法，不能只采用目标技能的自检分数。"))
    workspace = request.get("workspace")
    if workspace is None:
        blockers.append(("waiting_inputs", "请确认新的独立输出目录。"))
    elif not isinstance(workspace, str) or not workspace.strip():
        raise AuditError("Workspace must be a non-empty path")
    else:
        output = Path(workspace).expanduser().resolve()
        forbidden = [Path(session["source_root"]).resolve()]
        target = Path(session["target"]).resolve()
        if target.is_dir():
            forbidden.append(target)
        if any(output.is_relative_to(directory) for directory in forbidden) or output.exists() and not allow_existing_workspace:
            blockers.append(("waiting_inputs", "输出必须是目标Skill之外的新目录，不能覆盖既有内容。"))
        workspace = str(output)
    repeats, timeout = request.get("repeats", 1), request.get("timeout_seconds", 600)
    if type(repeats) is not int or not 1 <= repeats <= 20 or type(timeout) is not int or not 1 <= timeout <= 3600:
        raise AuditError("Use 1-20 explicit runs and a 1-3600 second limit per run")
    approved = request.get("approved", False)
    required_effects, allowed_effects = request.get("required_effects", []), request.get("allowed_effects", [])
    if not isinstance(approved, bool) or any(not isinstance(values, list) or any(value not in EFFECTS for value in values) or len(values) != len(set(values)) for values in [required_effects, allowed_effects]):
        raise AuditError("Execution approval and explicit side-effect lists are required")
    if not approved:
        blockers.append(("waiting_authorization", "请确认按以上任务、资料、输出位置、次数和时限启动真实运行。"))
    for effect in set(required_effects) - set(allowed_effects):
        label = {"network": "网络访问", "install": "安装依赖", "paid_calls": "额外付费调用", "external_write": "外部系统写入"}[effect]
        blockers.append(("waiting_authorization", f"尚未确认运行所需权限：{label}。"))
    observation = request.get("observation", {"kind": "none", "available": False, "detail": "宿主过程事件尚未接通"})
    if not isinstance(observation, dict) or not {"kind", "available", "detail"}.issubset(observation) or set(observation) - {"kind", "available", "detail", "transcript", "session_id"} or observation["kind"] not in {"host_hooks", "host_trace", "command", "none"} or not isinstance(observation["available"], bool) or not isinstance(observation["detail"], str) or not observation["detail"].strip():
        raise AuditError("Observation needs an explicit kind, availability and scope detail")
    observer_ready = observation["available"] and observation["kind"] == "host_hooks"
    if observation["kind"] == "host_trace":
        from .execution_trace import read_host_trace

        if not isinstance(observation.get("transcript"), str) or not observation["transcript"].strip() or not isinstance(observation.get("session_id"), str) or not observation["session_id"].strip():
            raise AuditError("Host trace requires an explicit transcript file and selected session ID")
        try:
            now = time.time() * 1000
            probe = read_host_trace(Path(observation["transcript"]), session_id=observation["session_id"], started_ms=max(0, now - 3600_000), ended_ms=now + 5000)
            observer_ready = observation["available"] and probe["timed_call_count"] > 0
        except (AuditError, OSError, ValueError):
            observer_ready = False
    elif set(observation) != {"kind", "available", "detail"}:
        raise AuditError("Transcript settings belong only to a host_trace source")
    if not observer_ready:
        blockers.append(("waiting_observer", "需要已验证的宿主Hook或带真实工具起止事件的所选会话转录；仅声明available、仅session_start或脚本日志不足以覆盖Agent工具过程。"))
    labels = {"waiting_inputs": "等待测试资料", "waiting_tools": "等待运行工具", "waiting_acceptance": "等待固定验收要求", "waiting_authorization": "等待运行确认", "waiting_observer": "等待监控接入", "ready": "运行准备就绪"}
    status = next((name for name in ["waiting_inputs", "waiting_tools", "waiting_acceptance", "waiting_authorization", "waiting_observer"] if any(item[0] == name for item in blockers)), "ready")
    result = {"status": status, "status_label": labels[status], "mode": mode, "mode_label": MODES[mode], "runtime_requested": True, "can_start": not blockers, "questions": [message for category, message in blockers if category == status], "remaining_conditions": [message for category, message in blockers if category != status], "task": task, "requirements": checked, "workspace": workspace, "repeats": repeats, "timeout_seconds": timeout, "approved": approved, "required_effects": required_effects, "allowed_effects": allowed_effects, "observation": observation, "target_fingerprint": session["target_fingerprint"]}
    if session.get("acceptance_contract") or "acceptance" in request:
        result["acceptance"] = criteria
        result["acceptance_fingerprint"] = canonical_hash(criteria)
    result["plan_fingerprint"] = canonical_hash(result)
    return result