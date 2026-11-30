#!/usr/bin/env python3
"""Check recorded requirement evidence; never execute or grade an AI skill."""

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path


PHASES = ("requirements", "exploratory", "reasonableness", "regression")
EVIDENCE_KINDS = ("artifact", "trace", "state", "document", "human")
RUN_STATUSES = ("completed", "error", "timeout", "blocked", "not_run")


class ValidationError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise ValidationError(message)


def text(value, label):
    require(isinstance(value, str) and bool(value.strip()),
            f"{label} must be a non-empty string")
    return value


def nonempty_list(value, label):
    require(isinstance(value, list) and bool(value),
            f"{label} must be a non-empty array")
    return value


def object_value(value, label):
    require(isinstance(value, dict), f"{label} must be an object")
    return value


def version_one(document, label):
    object_value(document, label)
    require(type(document.get("schema_version")) is int
            and document["schema_version"] == 1,
            f"{label}.schema_version must be integer 1")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def finite_float(value):
    number = float(value)
    require(math.isfinite(number), f"Non-finite JSON number: {value}")
    return number


def reject_constant(value):
    raise ValidationError(f"Non-standard JSON constant: {value}")


def read_json_bytes(raw):
    return json.loads(
        raw.decode("utf-8-sig"),
        object_pairs_hook=unique_object,
        parse_float=finite_float,
        parse_constant=reject_constant,
    )


def validate_plan(plan):
    version_one(plan, "plan")
    text(plan.get("target"), "plan.target")
    repeats = plan.get("repeats")
    require(type(repeats) is int and repeats > 0,
            "plan.repeats must be a positive integer")
    requirements = {}
    for item in nonempty_list(plan.get("requirements"), "plan.requirements"):
        object_value(item, "requirement")
        requirement_id = text(item.get("id"), "requirement.id")
        require(requirement_id not in requirements,
                f"Duplicate requirement: {requirement_id}")
        text(item.get("text"), f"{requirement_id}.text")
        text(item.get("source"), f"{requirement_id}.source")
        require(type(item.get("mandatory")) is bool,
                f"{requirement_id}.mandatory must be boolean")
        require(item.get("severity") in ("critical", "high", "medium", "low"),
                f"{requirement_id}.severity is unsupported")
        require(item.get("basis") in ("confirmed", "assumed"),
                f"{requirement_id}.basis is unsupported")
        require(item["severity"] not in ("critical", "high") or item["mandatory"],
                f"{requirement_id}: critical/high requirements must be mandatory")
        requirements[requirement_id] = item
    require(any(item["mandatory"] for item in requirements.values()),
            "At least one mandatory requirement is needed for an acceptance gate")
    cases = {}
    for case in nonempty_list(plan.get("cases"), "plan.cases"):
        object_value(case, "case")
        case_id = text(case.get("id"), "case.id")
        require(case_id not in cases, f"Duplicate case: {case_id}")
        require(case.get("phase") in PHASES, f"{case_id}.phase is unsupported")
        text(case.get("prompt"), f"{case_id}.prompt")
        text(case.get("preconditions"), f"{case_id}.preconditions")
        check_ids = set()
        for check in nonempty_list(case.get("checks"), f"{case_id}.checks"):
            object_value(check, f"{case_id}.check")
            check_id = text(check.get("id"), f"{case_id}.check.id")
            require(check_id not in check_ids,
                    f"{case_id}: duplicate check {check_id}")
            check_ids.add(check_id)
            requirement_id = text(check.get("requirement_id"),
                                  f"{case_id}/{check_id}.requirement_id")
            require(requirement_id in requirements,
                    f"{case_id}/{check_id}: unknown requirement {requirement_id}")
            text(check.get("expectation"), f"{case_id}/{check_id}.expectation")
            require(check.get("evidence_kind") in EVIDENCE_KINDS,
                    f"{case_id}/{check_id}.evidence_kind is unsupported")
        cases[case_id] = case
    return requirements, cases


def validate_metric(run, field, label):
    value = run.get(field)
    if value is None:
        return
    allowed = (int,) if field == "total_tokens" else (int, float)
    require(type(value) in allowed and 0 <= value <= sys.float_info.max
            and math.isfinite(value),
            f"{label}.{field} must be finite and non-negative"
            + (" (integer)" if field == "total_tokens" else ""))


def validate_runs(results, cases, repeats, digest):
    version_one(results, "results")
    require(results.get("plan_sha256") == digest,
            "plan_sha256 does not match the exact frozen plan bytes")
    require(type(results.get("synthetic")) is bool,
            "results.synthetic must be boolean")
    require(results.get("execution_mode") in ("static", "replay", "live"),
            "results.execution_mode is unsupported")
    environment = object_value(results.get("environment"), "results.environment")
    for field in ("model", "host", "isolation"):
        require(field in environment, f"environment.{field} is required")
        if environment[field] is not None:
            text(environment[field], f"environment.{field}")
    require(isinstance(results.get("runs"), list), "results.runs must be an array")
    records = {}
    for index, run in enumerate(results["runs"]):
        label = f"runs[{index}]"
        object_value(run, label)
        case_id = text(run.get("case_id"), f"{label}.case_id")
        require(case_id in cases, f"{label}: unknown case {case_id}")
        repeat = run.get("repeat")
        require(type(repeat) is int and 1 <= repeat <= repeats,
                f"{label}.repeat is out of range")
        key = (case_id, repeat)
        require(key not in records, f"Duplicate run: {case_id}/{repeat}")
        status = run.get("status")
        require(status in RUN_STATUSES, f"{label}.status is unsupported")
        if status != "completed":
            text(run.get("reason"), f"{label}.reason")
        require(isinstance(run.get("checks"), list),
                f"{label}.checks must be an array")
        expected = {check["id"]: check for check in cases[case_id]["checks"]}
        grades = {}
        for check in run["checks"]:
            object_value(check, f"{label}.check")
            check_id = text(check.get("id"), f"{label}.check.id")
            require(check_id in expected, f"{label}: unknown check {check_id}")
            require(check_id not in grades, f"{label}: duplicate check {check_id}")
            require("passed" in check, f"{label}/{check_id}.passed is required")
            passed = check["passed"]
            require(passed is None or type(passed) is bool,
                    f"{label}/{check_id}.passed must be true, false or null")
            evidence = object_value(check.get("evidence"),
                                    f"{label}/{check_id}.evidence")
            text(evidence.get("observation"), f"{label}/{check_id}.observation")
            require("ref" in evidence, f"{label}/{check_id}.evidence.ref is required")
            if passed is None:
                require(evidence.get("kind") == "unavailable"
                        and evidence["ref"] is None,
                        f"{label}/{check_id}: unknown needs unavailable evidence "
                        "with a null ref")
            else:
                require(evidence.get("kind") == expected[check_id]["evidence_kind"],
                        f"{label}/{check_id}: evidence kind does not match the plan")
                text(evidence["ref"], f"{label}/{check_id}.evidence.ref")
            grades[check_id] = passed
        if status == "completed":
            require(set(grades) == set(expected),
                    f"{label}: completed run must grade every check exactly once")
        validate_metric(run, "duration_seconds", label)
        validate_metric(run, "total_tokens", label)
        records[key] = (run, grades)
    return records


def assess(plan, results, digest):
    requirements, cases = validate_plan(plan)
    records = validate_runs(results, cases, plan["repeats"], digest)
    expected_counts = dict.fromkeys(requirements, 0)
    known_phase_counts = dict.fromkeys(requirements, 0)
    observations = {requirement_id: [] for requirement_id in requirements}
    for case in cases.values():
        for check in case["checks"]:
            requirement_id = check["requirement_id"]
            expected_counts[requirement_id] += plan["repeats"]
            if case["phase"] == "requirements":
                known_phase_counts[requirement_id] += 1
    failures, blockers, warnings = [], [], []
    for (case_id, repeat), (run, grades) in records.items():
        label = f"{case_id}/{repeat}"
        if run["status"] in ("error", "timeout"):
            failures.append(f"{label}: {run['status']}: {run['reason']}")
        elif run["status"] in ("blocked", "not_run"):
            blockers.append(f"{label}: {run['status']}: {run['reason']}")
        for check in cases[case_id]["checks"]:
            grade = grades.get(check["id"])
            if run["status"] != "completed" and grade is not False:
                grade = None
            observations[check["requirement_id"]].append(grade)
    planned_runs = len(cases) * plan["repeats"]
    missing_runs = planned_runs - len(records)
    if missing_runs:
        blockers.append(f"{missing_runs} scheduled run(s) are missing")
    requirement_results = []
    for requirement_id, requirement in requirements.items():
        grades = observations[requirement_id]
        reasons = []
        if expected_counts[requirement_id] == 0:
            reasons.append("no planned check covers this requirement")
        if requirement["mandatory"] and known_phase_counts[requirement_id] == 0:
            reasons.append("no requirements-phase check covers this mandatory requirement")
        if len(grades) < expected_counts[requirement_id]:
            reasons.append("scheduled observations are missing")
        if any(grade is None for grade in grades):
            reasons.append("one or more observations are unverified")
        if requirement["basis"] == "assumed":
            reasons.append("the requirement basis is not confirmed")
        if any(grade is False for grade in grades):
            status = "FAIL"
            reasons.insert(0, "a recorded check failed")
        else:
            status = "UNVERIFIED" if reasons else "PASS"
        row = {
            "id": requirement_id,
            "source": requirement["source"],
            "mandatory": requirement["mandatory"],
            "severity": requirement["severity"],
            "basis": requirement["basis"],
            "status": status,
            "expected_checks": expected_counts[requirement_id],
            "recorded_checks": len(grades),
            "reasons": reasons,
        }
        requirement_results.append(row)
        if status != "PASS":
            message = f"{requirement_id}: {status}: {'; '.join(reasons)}"
            if not requirement["mandatory"]:
                warnings.append(message)
            elif status == "FAIL":
                failures.append(message)
            else:
                blockers.append(message)
    gate = "FAIL" if failures else ("BLOCKED" if blockers else "PASS")
    if results["synthetic"]:
        claim_scope = "synthetic-records-only"
    else:
        claim_scope = {
            "static": "static-inspection-only",
            "replay": "replay-only",
            "live": "recorded-execution-only",
        }[results["execution_mode"]]
    return {
        "schema_version": 1,
        "target": plan["target"],
        "plan_sha256": digest,
        "gate": gate,
        "synthetic": results["synthetic"],
        "execution_mode": results["execution_mode"],
        "claim_scope": claim_scope,
        "environment": results["environment"],
        "planned_runs": planned_runs,
        "recorded_runs": len(records),
        "missing_runs": missing_runs,
        "all_requirements_verified": all(row["status"] == "PASS"
                                         for row in requirement_results),
        "requirements": requirement_results,
        "failures": failures,
        "blockers": blockers,
        "warnings": warnings,
        "limitations": [
            "Evidence references were not opened; authenticity and sufficiency need review.",
            "A record gate is not execution permission, human approval or safety certification.",
        ],
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--results", type=Path)
    mode.add_argument("--print-plan-sha256", action="store_true")
    args = parser.parse_args(argv)
    try:
        raw_plan = args.plan.read_bytes()
        plan = read_json_bytes(raw_plan)
        validate_plan(plan)
        digest = hashlib.sha256(raw_plan).hexdigest()
        if args.print_plan_sha256:
            print(digest)
            return 0
        results = read_json_bytes(args.results.read_bytes())
        report = assess(plan, results, digest)
    except (OSError, ValueError) as error:
        print(json.dumps({"gate": "INVALID", "diagnostic": str(error)}, indent=2))
        return 2
    print(json.dumps(report, indent=2, allow_nan=False))
    return {"PASS": 0, "FAIL": 1, "BLOCKED": 2}[report["gate"]]


if __name__ == "__main__":
    sys.exit(main())
