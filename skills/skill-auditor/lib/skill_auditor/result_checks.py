"""Result invariants shared by the installed Skill and maintenance models."""

from __future__ import annotations

import math
from typing import Any

from .io import canonical_hash

STATUSES = {"PASS", "FAIL", "ERROR", "SKIP"}


def validate_runtime_binding(value: dict[str, Any], readiness: dict[str, Any] | None, observations: list[dict]) -> bool:
    if not readiness or not readiness.get("runtime_requested"):
        return False
    expected = {"target_fingerprint": readiness["target_fingerprint"], "skill_fingerprint": readiness["target_fingerprint"], "plan_fingerprint": readiness["plan_fingerprint"], "input_fingerprint": canonical_hash([(item["id"], item["sha256"] or item["value"]) for item in readiness["requirements"] if item["kind"] in {"file", "text"}])}
    if len(value["cases"]) > readiness["repeats"]:
        raise ValueError("Runtime case count exceeds the approved number of executions")
    bound = []
    runs = {item["run_id"]: item for item in observations}
    used_runs = set()
    for case in value["cases"]:
        if case["repeat"] > readiness["repeats"]:
            raise ValueError("Runtime repeat exceeds the approved run count")
        configuration = case.get("configuration") or {}
        for record in [value, case, configuration]:
            for field, fingerprint in expected.items():
                if field in record and record[field] != fingerprint:
                    raise ValueError(f"Runtime {field} differs from the approved execution plan")
        run_id = configuration.get("run_id", case.get("run_id"))
        if run_id is not None:
            if not isinstance(run_id, str) or run_id not in runs or run_id in used_runs:
                raise ValueError("Runtime run_id must identify one distinct matching observation")
            used_runs.add(run_id)
        observed = runs.get(run_id, {})
        fingerprints = {**value, **case, **configuration}
        bound.append(bool(observed.get("timing_source") == "host_execution_markers" and observed.get("metrics", {}).get("execution_ms") is not None and all(fingerprints.get(field) == expected[field] for field in ["target_fingerprint", "plan_fingerprint", "input_fingerprint"])))
    return bool(bound) and all(bound)


def validate_acceptance_results(value: dict[str, Any], readiness: dict[str, Any] | None) -> None:
    criteria = (readiness or {}).get("acceptance")
    if not criteria:
        return
    expected = {item["id"] for item in criteria}
    for case in value["cases"]:
        configuration = case.get("configuration") or {}
        if configuration.get("acceptance_fingerprint") != readiness["acceptance_fingerprint"]:
            raise ValueError("Runtime acceptance fingerprint differs from the pre-execution criteria")
        if {item["id"] for item in case["assertions"]} != expected:
            raise ValueError("Runtime assertions must cover every pre-execution acceptance criterion")
        for assertion in case["assertions"]:
            if assertion["status"] == "PASS" and assertion.get("assessment_source") != "independent":
                raise ValueError("Acceptance PASS requires independent source/output verification, not only target self-checks")


def validate_case_record(value: dict[str, Any]) -> None:
    if not isinstance(value, dict):
        raise ValueError("Case record must be an object")
    status = value.get("status")
    assertions = value.get("assertions")
    if status not in STATUSES or not isinstance(assertions, list):
        raise ValueError("A case needs a known status and an assertion result array")
    identifiers = []
    states = []
    for assertion in assertions:
        if not isinstance(assertion, dict) or assertion.get("status") not in STATUSES:
            raise ValueError("Invalid assertion result status")
        identifier = assertion.get("id")
        evidence = assertion.get("evidence")
        if not isinstance(identifier, str) or not identifier.strip() or not isinstance(evidence, str) or not evidence.strip():
            raise ValueError("Assertion results require an ID and non-empty evidence")
        identifiers.append(identifier)
        states.append(assertion["status"])
    if len(identifiers) != len(set(identifiers)):
        raise ValueError("Duplicate assertion result IDs")
    exit_code = value.get("agent_exit_code")
    if exit_code is not None and (not isinstance(exit_code, int) or isinstance(exit_code, bool)):
        raise ValueError("agent_exit_code must be an integer or null")
    execution_error = bool(value.get("error") or value.get("error_type") or exit_code not in {None, 0})
    configuration = value.get("configuration") or {}
    if not isinstance(configuration, dict):
        raise ValueError("configuration must be an object")
    expected = []
    for field in ["assertion_ids", "criteria_ids"]:
        values = configuration.get(field, [])
        if not isinstance(values, list) or any(not isinstance(item, str) or not item.strip() for item in values):
            raise ValueError(f"{field} must be an array of non-empty IDs")
        expected.extend(values)
    if status == "PASS":
        if not states or any(state != "PASS" for state in states) or execution_error:
            raise ValueError("PASS requires non-empty passed assertions, a zero/unknown exit code and no execution error")
        if expected and (len(expected) != len(set(expected)) or set(expected) != set(identifiers)):
            raise ValueError("PASS does not include the expected complete assertion/criterion set")
    elif status == "FAIL":
        if execution_error or "ERROR" in states or "FAIL" not in states:
            raise ValueError("FAIL requires a failed business assertion and no execution error")
    elif status == "ERROR":
        if not execution_error and "ERROR" not in states:
            raise ValueError("ERROR requires an execution reason or an error assertion")
    elif execution_error or any(state in {"FAIL", "ERROR"} for state in states) or not ("SKIP" in states or (value.get("configuration") or {}).get("skip_reason")):
        raise ValueError("SKIP requires an explicit unevaluated reason and no hidden failure/error")


def validate_runtime_record(value: dict[str, Any]) -> None:
    if not isinstance(value, dict) or value.get("schema_version", "1.0") != "1.0":
        raise ValueError("Expected RuntimeResult schema_version=1.0")
    cases = value.get("cases")
    if not isinstance(cases, list) or not cases:
        raise ValueError("Runtime results must include case records")
    keys = []
    for case in cases:
        if not isinstance(case, dict) or not isinstance(case.get("case_id"), str) or not case["case_id"].strip():
            raise ValueError("case_id must be non-empty")
        repeat = case.get("repeat")
        if not isinstance(repeat, int) or isinstance(repeat, bool) or repeat < 1:
            raise ValueError("repeat must be a positive integer")
        keys.append((case["case_id"], repeat))
        validate_case_record(case)
        if case.get("variant") != value.get("variant") or case.get("skill_enabled", True) != value.get("skill_enabled", True):
            raise ValueError("Case variant/skill_enabled differs from the run")
        metrics = case.get("metrics") or {}
        if not isinstance(metrics, dict):
            raise ValueError("metrics must be an object")
        for metric in metrics.values():
            if metric is not None and (not isinstance(metric, (int, float)) or isinstance(metric, bool) or not math.isfinite(metric) or metric < 0):
                raise ValueError("Metrics must be finite non-negative numbers or null")
    if len(keys) != len(set(keys)):
        raise ValueError("Duplicate case/repeat results")