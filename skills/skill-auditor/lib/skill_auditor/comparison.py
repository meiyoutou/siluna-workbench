"""Dependency-free paired comparison shared by the host Skill and CLI."""

from __future__ import annotations

import math
import statistics
from typing import Any

from .io import AuditError
from .result_checks import validate_runtime_record


def compare_records(before: dict, after: dict, *, kind: str = "revisions", min_repeats: int = 3, tolerance_pct: float = 5) -> dict:
    validate_runtime_record(before)
    validate_runtime_record(after)
    if kind not in {"revisions", "skill_presence"} or min_repeats < 3 or not 0 <= tolerance_pct < 100:
        raise AuditError("Comparison requires revisions/skill_presence, min_repeats>=3 and 0<=tolerance_pct<100")
    limitations = ["P95使用nearest-rank；少量样本只代表本次观察，不构成统计显著性或生产SLA保证。", "环境、权限与工具版本部分依赖套件声明；没有独立探测生产环境。", "agent耗时与judge开销分开；未将重叠事件持续时间相加当作可节省墙钟时间。"]

    def result(decision, reasons, cases=None):
        return {"kind": kind, "decision": decision, "reasons": list(dict.fromkeys(reasons)), "cases": cases or [], "limitations": limitations}

    reasons = []
    if before.get("suite_name") != after.get("suite_name"):
        reasons.append("套件名称不同")
    if kind == "revisions":
        if before.get("skill_enabled", True) != after.get("skill_enabled", True) or not before.get("skill_enabled", True):
            reasons.append("版本对照要求两组均启用Skill；有无Skill请使用skill_presence")
        if before.get("variant") == after.get("variant"):
            reasons.append("原版与候选版本标签相同")
        if not before.get("skill_fingerprint") or not after.get("skill_fingerprint"):
            reasons.append("版本对照缺少Skill内容指纹")
        elif before["skill_fingerprint"] == after["skill_fingerprint"]:
            reasons.append("Skill内容指纹相同，不能当作版本修改收益")
    elif before.get("skill_enabled", True) == after.get("skill_enabled", True):
        reasons.append("有无Skill对照要求skill_enabled不同，不代表版本变更")
    old = {(case["case_id"], case["repeat"]): case for case in before["cases"]}
    new = {(case["case_id"], case["repeat"]): case for case in after["cases"]}
    if old.keys() != new.keys():
        reasons.append("用例/重复编号集合不同，禁止丢弃失败或缺失样本")
    common = sorted(old.keys() & new.keys())
    for key in common:
        previous, current = old[key], new[key]
        for field, description in [("input_fingerprint", "输入/fixture"), ("judge_fingerprint", "判定标准或judge")]:
            if previous.get(field) != current.get(field) or _unknown(previous.get(field)):
                reasons.append(f"{key}: {description}不一致或未知")
        old_config, new_config = previous.get("configuration", {}), current.get("configuration", {})
        if "acceptance_fingerprint" in old_config or "acceptance_fingerprint" in new_config:
            if old_config.get("acceptance_fingerprint") != new_config.get("acceptance_fingerprint") or _unknown(old_config.get("acceptance_fingerprint")):
                reasons.append(f"{key}: 预先验收标准不一致或未知")
        if _assertion_contract(previous) != _assertion_contract(current):
            reasons.append(f"{key}: 断言定义或预期值不一致")
        for field in ["conditions", "adapter", "observed_model", "adapter_code_fingerprint", "prices"]:
            if old_config.get(field) != new_config.get(field):
                reasons.append(f"{key}: {field}不一致")
        conditions = old_config.get("conditions") or {}
        if not isinstance(conditions, dict) or any(_unknown(conditions.get(field)) for field in ["engine", "model", "environment", "toolset", "identity_scope", "cache"]):
            reasons.append(f"{key}: 关键比较条件未声明")
    if reasons:
        return result("not_comparable", reasons)
    if any(old[key]["status"] == "PASS" and new[key]["status"] != "PASS" for key in common):
        return result("regression", ["候选出现原版没有的失败/错误，速度不能抵消质量退化"])
    if any(old[key]["status"] != "PASS" or new[key]["status"] != "PASS" for key in common):
        return result("insufficient_evidence", ["至少一组包含失败/错误/跳过；保留全部样本，不给稳定提速结论"])
    rows = []
    for case_id in sorted({key[0] for key in common}):
        pairs = [(old[key], new[key]) for key in common if key[0] == case_id]
        previous = [pair[0].get("metrics", {}).get("agent_ms") for pair in pairs]
        current = [pair[1].get("metrics", {}).get("agent_ms") for pair in pairs]
        if len(pairs) < min_repeats or any(value is None or value <= 0 for value in previous + current):
            return result("insufficient_evidence", [f"{case_id}: 至少需要{min_repeats}组正耗时样本，缺失计量不能填0"], rows)
        median_before, median_after = statistics.median(previous), statistics.median(current)
        p95_before = sorted(previous)[math.ceil(len(previous) * .95) - 1]
        p95_after = sorted(current)[math.ceil(len(current) * .95) - 1]
        row = {"case_id": case_id, "pairs": len(pairs), "all_quality_passed": True, "median_before_ms": median_before, "median_after_ms": median_after, "median_change_pct": (median_after - median_before) / median_before * 100, "p95_before_ms": p95_before, "p95_after_ms": p95_after, "p95_change_pct": (p95_after - p95_before) / p95_before * 100}
        for side, index in [("before", 0), ("after", 1)]:
            metrics = [pair[index].get("metrics", {}) for pair in pairs]
            row["input_tokens_" + side] = _median([item.get("input_tokens") for item in metrics])
            row["total_tokens_" + side] = _median([item["input_tokens"] + item["output_tokens"] if item.get("input_tokens") is not None and item.get("output_tokens") is not None else None for item in metrics])
            row["agent_cost_" + side + "_usd"] = _median([item.get("agent_cost_usd") for item in metrics])
        rows.append(row)
    regressions = [row for row in rows if _exceeds(row["median_change_pct"], tolerance_pct) or _exceeds(row["p95_change_pct"], tolerance_pct)]
    improvements = [row for row in rows if _exceeds(-row["median_change_pct"], tolerance_pct)]
    decision = "regression" if regressions else "supported_improvement" if improvements else "no_improvement"
    return result(decision, [f"全部质量判定通过；{len(improvements)}个用例中位耗时改善超过{tolerance_pct}%；{len(regressions)}个用例中位数或P95退化超过容差。"], rows)


def _median(values: list[Any]) -> float | None:
    return statistics.median(values) if values and all(value is not None for value in values) else None


def _unknown(value: Any) -> bool:
    return value is None or isinstance(value, str) and value.strip().casefold() in {"", "unknown", "unspecified", "not_available"}


def _assertion_contract(case: dict) -> dict:
    observed_fields = {"status", "evidence", "actual", "assessment_source"}
    return {assertion["id"]: {field: value for field, value in assertion.items() if field not in observed_fields} for assertion in case["assertions"]}


def _exceeds(value: float, limit: float) -> bool:
    return value > limit and not math.isclose(value, limit, rel_tol=1e-12, abs_tol=1e-9)