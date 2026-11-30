"""Evidence-backed business, architecture and data-flow descriptions."""

from __future__ import annotations

import re
from typing import Callable

from .io import AuditError


NODE_KINDS = ["actor", "agent", "script", "schema", "asset", "input", "process", "decision", "store", "output", "external"]
BASES = ["code", "instruction", "unverified"]
DESIGN_DIMENSIONS = {"scope": "职责与边界", "execution": "执行与加载", "handoff": "分工与交接", "completion": "完成与恢复"}
DESIGN_STATUSES = {"supported": "设计有依据", "needs_change": "需要调整", "unknown": "资料不足", "not_applicable": "本次不涉及"}


def understanding_schema(evidence_schema: dict) -> dict:
    text = {"type": "string", "minLength": 1}
    evidence = {"type": "array", "minItems": 1, "items": evidence_schema}
    contract = {"type": "object", "additionalProperties": False, "required": ["name", "description"], "properties": {"name": text, "description": text}}
    node_fields = {"id": {"type": "string", "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,47}$"}, "label": text, "kind": {"enum": NODE_KINDS}, "responsibility": text, "basis": {"enum": BASES}, "evidence": evidence}
    edge_fields = {"source": text, "target": text, "label": text, "basis": {"enum": BASES}, "evidence": evidence}
    graph = {"type": "object", "additionalProperties": False, "required": ["description", "nodes", "edges"], "properties": {"description": text, "nodes": {"type": "array", "minItems": 1, "maxItems": 24, "items": {"type": "object", "additionalProperties": False, "required": list(node_fields), "properties": node_fields}}, "edges": {"type": "array", "maxItems": 48, "items": {"type": "object", "additionalProperties": False, "required": list(edge_fields), "properties": edge_fields}}}}
    fields = {"name": text, "purpose": text, "audience": text, "trigger": text, "inputs": {"type": "array", "minItems": 1, "items": contract}, "outputs": {"type": "array", "minItems": 1, "items": contract}, "boundaries": {"type": "array", "minItems": 1, "items": text}, "evidence": evidence, "architecture": graph, "data_flow": graph, "unknowns": {"type": "array", "items": text}}
    required = list(fields)
    review_fields = {"dimension": {"enum": list(DESIGN_DIMENSIONS)}, "status": {"enum": list(DESIGN_STATUSES)}, "conclusion": text, "accuracy": text, "efficiency": text, "related_nodes": {"type": "array", "uniqueItems": True, "items": text}, "evidence": {"type": "array", "items": evidence_schema}}
    fields["design_review"] = {"type": "array", "minItems": 4, "maxItems": 4, "items": {"type": "object", "additionalProperties": False, "required": list(review_fields), "properties": review_fields}}
    return {"type": "object", "additionalProperties": False, "required": required, "properties": fields}


def validate_understanding(value: dict, verify_evidence: Callable[[list], list]) -> dict:
    required = {"name", "purpose", "audience", "trigger", "inputs", "outputs", "boundaries", "evidence", "architecture", "data_flow", "unknowns"}
    if not isinstance(value, dict) or not required.issubset(value) or set(value) - required - {"design_review"}:
        raise AuditError("understanding must include business purpose, contracts, both diagrams and unknowns")
    result = {}
    for key in ["name", "purpose", "audience", "trigger"]:
        result[key] = _text(value[key], key)
    cleaned_name = re.sub(r"\s*[·•—-]\s*(?:静态|动态|本地|运行|实测|完整工具轨迹).*$", "", result["name"]).strip()
    if cleaned_name:
        result["name"] = cleaned_name
    for key in ["inputs", "outputs"]:
        entries = value[key]
        if not isinstance(entries, list) or not entries:
            raise AuditError(f"{key} requires at least one named business contract")
        result[key] = []
        for entry in entries:
            if not isinstance(entry, dict) or set(entry) != {"name", "description"}:
                raise AuditError(f"{key} items require name and description")
            result[key].append({field: _text(entry[field], field) for field in ["name", "description"]})
    for key in ["boundaries", "unknowns"]:
        if not isinstance(value[key], list) or key == "boundaries" and not value[key]:
            raise AuditError(f"{key} must be an array; boundaries cannot be empty")
        result[key] = [_text(item, key) for item in value[key]]
    result["evidence"] = verify_evidence(value["evidence"])
    for key in ["architecture", "data_flow"]:
        result[key] = _graph(value[key], verify_evidence)
    if "design_review" in value:
        result["design_review"] = _design_review(value["design_review"], {node["id"] for node in result["architecture"]["nodes"]}, verify_evidence)
    return result


def _design_review(value, node_ids, verify_evidence):
    if not isinstance(value, list) or len(value) != len(DESIGN_DIMENSIONS):
        raise AuditError("Design review requires scope, execution, handoff and completion assessments")
    result, dimensions = [], set()
    fields = {"dimension", "status", "conclusion", "accuracy", "efficiency", "related_nodes", "evidence"}
    for item in value:
        if not isinstance(item, dict) or set(item) != fields:
            raise AuditError("Design assessment must explain its conclusion, accuracy, efficiency, modules and evidence")
        dimension, status = item["dimension"], item["status"]
        if dimension not in DESIGN_DIMENSIONS or dimension in dimensions or status not in DESIGN_STATUSES:
            raise AuditError("Unknown or duplicate design assessment dimension/status")
        dimensions.add(dimension)
        related = item["related_nodes"]
        if not isinstance(related, list) or any(not isinstance(node, str) for node in related) or len(related) != len(set(related)) or not set(related).issubset(node_ids):
            raise AuditError("Design assessments must refer to existing architecture modules")
        evidence = item["evidence"]
        if not isinstance(evidence, list) or status in {"supported", "needs_change"} and (not evidence or not related):
            raise AuditError("Design conclusions require related modules and verified source evidence")
        result.append({"dimension": dimension, "status": status, **{field: _text(item[field], field) for field in ["conclusion", "accuracy", "efficiency"]}, "related_nodes": list(related), "evidence": verify_evidence(evidence) if evidence else []})
    return result


def _text(value, label):
    if not isinstance(value, str) or not value.strip():
        raise AuditError(f"{label} must be a non-empty string")
    return value.strip()


def _graph(value, verify_evidence):
    if not isinstance(value, dict) or set(value) != {"description", "nodes", "edges"}:
        raise AuditError("Each diagram requires description, nodes and edges")
    if not isinstance(value["nodes"], list) or not 1 <= len(value["nodes"]) <= 24 or not isinstance(value["edges"], list) or len(value["edges"]) > 48:
        raise AuditError("Diagrams support 1-24 nodes and at most 48 edges")
    nodes, edges, identifiers = [], [], set()
    for node in value["nodes"]:
        if not isinstance(node, dict) or set(node) != {"id", "label", "kind", "responsibility", "basis", "evidence"}:
            raise AuditError("Invalid diagram node fields")
        identifier = _text(node["id"], "node.id")
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,47}", identifier) or identifier in identifiers:
            raise AuditError("Diagram node IDs must be unique identifiers")
        if node["kind"] not in NODE_KINDS or node["basis"] not in BASES:
            raise AuditError("Unknown diagram node kind or evidence basis")
        identifiers.add(identifier)
        nodes.append({"id": identifier, "label": _text(node["label"], "node.label"), "kind": node["kind"], "responsibility": _text(node["responsibility"], "node.responsibility"), "basis": node["basis"], "evidence": verify_evidence(node["evidence"])})
    seen = set()
    for edge in value["edges"]:
        if not isinstance(edge, dict) or set(edge) != {"source", "target", "label", "basis", "evidence"}:
            raise AuditError("Invalid diagram edge fields")
        if edge["source"] not in identifiers or edge["target"] not in identifiers or edge["basis"] not in BASES:
            raise AuditError("Diagram edges must reference existing node IDs and a known evidence basis")
        key = (edge["source"], edge["target"], _text(edge["label"], "edge.label"))
        if key in seen:
            raise AuditError("Duplicate diagram relationship")
        seen.add(key)
        edges.append({"source": key[0], "target": key[1], "label": key[2], "basis": edge["basis"], "evidence": verify_evidence(edge["evidence"])})
    return {"description": _text(value["description"], "diagram.description"), "nodes": nodes, "edges": edges}