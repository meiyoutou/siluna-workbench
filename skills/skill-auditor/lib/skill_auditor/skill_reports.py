"""Self-contained audit reports: business purpose, diagrams, issues, evidence."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
import html
import json
import math
from pathlib import Path
import re

from . import __version__
from .io import AuditError, write_json
from .standards import AUTHORING_RULES, AUTHORING_STATES
from .understanding import DESIGN_DIMENSIONS, DESIGN_STATUSES


ASSETS = Path(__file__).parent / "report_assets"
CATEGORIES = {"confirmed": "已确认", "risk": "条件风险", "pending": "待确认"}
SEVERITIES = {"high": "高影响", "medium": "中影响", "low": "低影响", "info": "范围提示"}
STATUSES = {"checked": "已检查", "partial": "部分检查", "not_run": "未执行", "not_applicable": "不适用"}
AREAS = {"structure": "格式与引用", "design_clues": "设计线索", "runtime": "实际运行", "business_understanding": "业务与架构梳理", "architecture_review": "架构合理性", "authoring_review": "编写规范评审", "semantic.routing": "职责与路由", "semantic.information": "资料与加载", "semantic.workflow": "流程与交接", "semantic.delivery": "工具与交付", "semantic.recovery": "恢复与验收"}
BASES = {"code": "代码可确认", "instruction": "入口约定", "unverified": "待核实"}
DECISIONS = {"supported_improvement": "本次可比样本支持耗时改善", "no_improvement": "未观察到超过容差的耗时改善", "regression": "存在质量或耗时退化", "not_comparable": "比较条件不一致", "insufficient_evidence": "证据不足"}
CASE_STATUSES = {"PASS": "通过", "FAIL": "失败", "ERROR": "执行异常", "SKIP": "未判定"}


def _escape(value) -> str:
    return html.escape(str(value if value is not None else ""), quote=True)


def _name(report: dict) -> str:
    if report.get("understanding"):
        raw = str(report["understanding"].get("name") or "").strip()
        cleaned = re.sub(r"\s*[·•—-]\s*(?:静态|动态|本地|运行|实测|完整工具轨迹).*$", "", raw).strip()
        if cleaned:
            return cleaned
    if report.get("comparison"):
        return "Skill 版本对照"
    return str(report.get("target", "目标技能")).replace("\\", "/").rstrip("/").split("/")[-1]


def _primary(report: dict, module: str | None = None) -> list[tuple[int, dict]]:
    findings = [(index, finding) for index, finding in enumerate(report["findings"]) if finding.get("review_state") != "dismissed" and finding.get("rule_id") != "S109" and (module is None or finding.get("module", "static") == module)]
    return sorted(findings, key=lambda pair: ({"confirmed": 0, "risk": 1, "pending": 2}[pair[1]["category"]], {"high": 0, "medium": 1, "low": 2, "info": 3}[pair[1]["severity"]], pair[0]))


def _unread(report: dict) -> dict[str, list[str]]:
    result = defaultdict(list)
    for reference in report.get("referenced_files", []):
        if reference["status"] == "unread":
            result[reference["target"]].append(f"{reference['source']}:{reference['line']}")
    return dict(result)


def _counts(report: dict, module: str | None = None) -> dict:
    primary = [finding for index, finding in _primary(report, module)]
    return {"confirmed": sum(item["category"] == "confirmed" for item in primary), "risk": sum(item["category"] == "risk" for item in primary), "pending": sum(item["category"] == "pending" for item in primary), "unread": len(_unread(report))}


def _conclusion(report: dict) -> str:
    if report.get("comparison"):
        return DECISIONS[report["comparison"]["decision"]]
    if report.get("detection", {}).get("mode") == "runtime":
        return _runtime_label(report) + "；本次未做静态评审。"
    counts = _counts(report)
    cases = (report.get("runtime") or {}).get("cases", [])
    if any(case["status"] in {"FAIL", "ERROR"} for case in cases):
        return _runtime_label(report) + "；失败位置见运行检测。"
    if counts["confirmed"]:
        return f"静态检查确认{counts['confirmed']}项问题；{_runtime_label(report)}。"
    if counts["risk"]:
        prefix = "本次任务检查通过；" if cases and all(case["status"] == "PASS" for case in cases) else ""
        return prefix + f"另有{counts['risk']}项需要另外验证的风险，不作为本次故障。"
    return "本次已查范围未发现确定问题；结论不涵盖尚未检查的内容。"


def _runtime_label(report: dict) -> str:
    cases = (report.get("runtime") or {}).get("cases", [])
    if cases:
        label = "本次用例验收通过" if all(case["status"] == "PASS" for case in cases) else "本次运行存在失败或异常" if any(case["status"] in {"FAIL", "ERROR"} for case in cases) else "本次用例尚未完成验收"
        if report.get("observations"):
            label += "；过程监控部分覆盖" if any(item.get("coverage") != "checked" for item in report["observations"]) else "；已采集工具事件"
        return label
    if report.get("observations"):
        return "已采集工具事件，业务完成仍需判定" if any(item["metrics"]["completed_calls"] for item in report["observations"]) else "未收到工具结束事件"
    return "运行记录已导入" if report.get("runtime") else "业务运行尚未验证"


def _event_location(observation: dict, identifiers: list[str]) -> str:
    events = {event["id"]: event for event in observation.get("events", [])}
    locations = []
    for identifier in dict.fromkeys(identifiers):
        event = events.get(identifier, {})
        timestamp = event.get("timestamp_ms")
        stamp = datetime.fromtimestamp(timestamp / 1000, tz=timezone.utc).isoformat(timespec="milliseconds") if timestamp is not None else "时间未提供"
        locations.append(f"{event.get('name', '工具未提供')} · 事件 {identifier} · {stamp}")
    return "观测 " + observation.get("run_id", "编号未提供") + ("；" + "；".join(locations) if locations else "；事件级定位不可用")


def _unresolved_events(observation: dict) -> list[str]:
    from .observer import event_pair_key

    active = defaultdict(list)
    for event in sorted(observation.get("events", []), key=lambda item: (item.get("timestamp_ms", 0), item.get("phase") != "start", item["id"])):
        key = event_pair_key(event)
        if event.get("phase") == "start":
            active[key].append(event["id"])
        elif event.get("phase") != "stop" and active[key]:
            active[key].pop(0)
    return [identifier for pending in active.values() for identifier in pending]


def _runtime_diagnostics(report: dict) -> list[dict]:
    diagnostics = []

    def add(title, kind, location, detail, path):
        collection_limit = kind == "采集限制"
        candidate = kind in {"过程候选", "时限告警"}
        recommendation = "查询原任务状态并检查采集覆盖，不因缺结束事件重复提交业务。" if collection_limit else "核对事件前后的错误原因、参数变化和任务状态，区分必要重试与重复失败。" if candidate else "沿失败断言、退出状态或工具事件检查对应输入、处理步骤和实际输出，保留原始失败证据。"
        verification = "补齐事件配对或明确采集缺口；未经核实不判定业务超时或目标缺陷。" if collection_limit else "取得可配对事件及任务结果后再确认异常性质；未确认的候选不计入目标缺陷。" if candidate else "修正后使用相同输入复验对应失败条件，并保留通过断言与产物证据。"
        diagnostics.append({"id": f"runtime-{len(diagnostics) + 1}", "title": title, "category": "pending" if collection_limit or candidate else "confirmed", "severity": "info" if collection_limit else "medium", "kind": kind, "origin": "运行检测", "location": location, "explanation": detail, "evidence": [{"path": path, "excerpt": detail}], "recommendation": recommendation, "verification": verification})

    for case_index, case in enumerate((report.get("runtime") or {}).get("cases", [])):
        location = f"用例 {case['case_id']} · 第{case['repeat']}次"
        for assertion_index, assertion in enumerate(case.get("assertions", [])):
            if assertion["status"] in {"FAIL", "ERROR"}:
                add("运行断言未通过：" + assertion["id"], "业务失败" if assertion["status"] == "FAIL" else "执行异常", location + " · 断言 " + assertion["id"], assertion["evidence"], f"runtime.cases[{case_index}].assertions[{assertion_index}]")
        if case.get("error") or case.get("error_type") or case.get("agent_exit_code") not in {None, 0}:
            add("运行执行异常：" + case["case_id"], "执行异常", location, str(case.get("error") or case.get("error_type") or f"退出码 {case['agent_exit_code']}"), f"runtime.cases[{case_index}]")
    for observation_index, observation in enumerate(report.get("observations", [])):
        for call in observation.get("calls", []):
            if call["status"] == "failure":
                add("工具失败事件：" + call["name"], "工具异常", _event_location(observation, [call["event_id"]]), "宿主报告工具失败，错误类型：" + str(call.get("error_kind") or "未报告") + "。工具失败不自动等同业务失败，需与任务结果核对。", f"observations[{observation_index}].events/{call['event_id']}")
        for alert_index, alert in enumerate(observation.get("alerts", [])):
            identifiers = [identifier for pair in alert.get("event_pairs", []) for identifier in pair]
            kind = "采集限制" if alert["kind"] == "unresolved" else "时限告警" if alert["kind"] == "time_budget" else "过程候选"
            if kind == "采集限制":
                identifiers = _unresolved_events(observation)
            title = alert["title"] + f"（{alert['count']}）"
            detail = alert["detail"]
            if kind == "采集限制":
                title = f"{alert['count']}条开始事件缺少配对结束事件"
                detail += " 这是监控采集限制，不等于目标技能缺陷；观察已停止时也不能据此认定业务仍在运行或已经超时。"
            add(title, kind, _event_location(observation, identifiers), detail, f"observations[{observation_index}].alerts[{alert_index}]")
    return diagnostics


def report_spec(report: dict) -> dict:
    model = report.get("understanding")
    sections = []
    if model:
        sections.extend([
            {"type": "text", "title": "业务目的", "paragraphs": [model["purpose"], "使用方：" + model["audience"], "触发场景：" + model["trigger"]]},
            {"type": "table", "title": "输入与输出", "columns": ["方向", "数据", "说明"], "rows": [[direction, item["name"], item["description"]] for direction, key in [("输入", "inputs"), ("输出", "outputs")] for item in model[key]]},
            {"type": "text", "title": "业务边界", "paragraphs": model["boundaries"]},
            {"type": "diagram", "title": "技能架构", "graph": model["architecture"]},
            {"type": "diagram", "title": "数据流转", "graph": model["data_flow"]},
        ])
    else:
        sections.append({"type": "text", "title": "业务与架构", "paragraphs": ["此记录没有经过核验的业务模型，未据文件名补图。新版审查应先梳理业务目的、架构和数据流，再列问题。"]})
    static_run = report.get("detection", {}).get("mode") != "runtime"
    sections.append({"type": "text", "title": "静态检测", "paragraphs": ["问题来自说明、代码与契约审查，不表示已在本次运行复现。" if static_run else "本次未执行静态评审。"]})
    if static_run and report.get("standard_checks"):
        sections.append({"type": "table", "title": "确定性格式与引用检查", "columns": ["核查项", "状态", "检查边界", "依据"], "rows": [[item["label"], item["status"], item["detail"], item["source"]["name"] + " · " + item["source"]["section"]] for item in report["standard_checks"]]})
    if static_run and report.get("authoring_review"):
        sections.append({"type": "table", "title": "写作与执行设计评审", "columns": ["评审项", "状态", "判断与适用条件", "原文定位"], "rows": [[AUTHORING_RULES[item["id"]][0], AUTHORING_STATES[item["status"]], item["conclusion"], "；".join(f"{value['path']}:{value['line']}" for value in item["evidence"]) or "未提供证据"] for item in report["authoring_review"]]})
    for item in (model or {}).get("design_review", []) if static_run else []:
        sections.append({"type": "text", "title": "架构评审：" + DESIGN_DIMENSIONS[item["dimension"]], "paragraphs": [DESIGN_STATUSES[item["status"]] + "：" + item["conclusion"], "准确性：" + item["accuracy"], "效率：" + item["efficiency"], "依据：" + "；".join(f"{value['path']}:{value.get('line') or '?'}" for value in item["evidence"])]})
    for order, (index, item) in enumerate(_primary(report, "static") if static_run else [], start=1):
        paragraphs = [f"来源：静态检测；类别：{CATEGORIES[item['category']]}；影响：{SEVERITIES[item['severity']]}", "问题定位：" + "；".join(f"{value['path']}:{value.get('line') or '?'}" for value in item["evidence"]), item["explanation"], "建议处理：" + item["recommendation"], "复验：" + item["verification"]]
        paragraphs.extend(f"证据 {value['path']}:{value.get('line') or '?'}：{value['excerpt']}" for value in item["evidence"])
        paragraphs.append("记录编号：" + item["id"])
        label = {"confirmed": "问题", "risk": "需验证的风险", "pending": "待核实线索"}[item["category"]]
        sections.append({"type": "text", "title": f"{label}{order}：{item['title']}", "paragraphs": paragraphs})
    sections.append({"type": "text", "title": "运行检测", "paragraphs": [_runtime_label(report) if report.get("runtime") or report.get("observations") else "未执行运行检测。", "业务失败、工具异常、过程候选与采集限制分开；工具结束事件不代替业务验收。"]})
    for index, item in _primary(report, "runtime"):
        sections.append({"type": "text", "title": item["title"], "paragraphs": ["来源：运行检测；类别：" + CATEGORIES[item["category"]], item["explanation"], "问题定位：" + "；".join(f"{value['path']}:{value.get('line') or '?'}" for value in item["evidence"]), "建议处理：" + item["recommendation"], "复验：" + item["verification"]]})
    for item in _runtime_diagnostics(report):
        sections.append({"type": "text", "title": item["title"], "paragraphs": ["来源：运行检测；类别：" + item["kind"], "问题定位：" + item["location"], item["explanation"], "建议处理：" + item["recommendation"], "复验：" + item["verification"]]})
    if report.get("observations"):
        sections.append({"type": "table", "title": "观测窗口计数", "columns": ["次数", "开始事件", "完成事件", "已收到失败事件", "重试候选", "修正候选"], "rows": [[index, item["metrics"]["tool_calls"], item["metrics"]["completed_calls"], item["metrics"]["tool_failures"], item["metrics"]["retry_candidates"], item["metrics"]["correction_candidates"]] for index, item in enumerate(report["observations"], start=1)]})
    if report.get("runtime"):
        runtime = report["runtime"]
        sections.append({"type": "table", "title": "本次运行结果", "columns": ["用例", "重复", "状态", "错误"], "rows": [[item["case_id"], item["repeat"], CASE_STATUSES[item["status"]], item.get("error") or "未报告"] for item in runtime["cases"]]})
        for case in runtime["cases"]:
            sections.append({"type": "table", "title": f"{case['case_id']}/{case['repeat']} 判定证据", "columns": ["断言", "状态", "证据"], "rows": [[item["id"], CASE_STATUSES[item["status"]], item["evidence"]] for item in case["assertions"]]})
    sections.append({"type": "table", "title": "未读资料（不是已确认缺陷）", "columns": ["资料", "引用位置"], "rows": [[target, "；".join(locations)] for target, locations in _unread(report).items()]})
    sections.append({"type": "table", "title": "覆盖范围", "columns": ["检查项", "状态", "说明"], "rows": [[AREAS.get(item["area"], item["area"]), STATUSES.get(item["status"], item["status"]), item["detail"]] for item in report.get("coverage", [])]})
    sections.append({"type": "text", "title": "限制", "paragraphs": list(dict.fromkeys([*(model["unknowns"] if model else []), *report.get("limitations", [])]))})
    if report.get("comparison"):
        comparison = report["comparison"]
        sections.append({"type": "text", "title": "对照依据", "paragraphs": [DECISIONS[comparison["decision"]], *comparison["reasons"], *comparison["limitations"]]})
        sections.append({"type": "table", "title": "配对样本", "columns": ["用例", "配对数", "原组中位ms", "候选中位ms", "变化%", "原组P95ms", "候选P95ms"], "rows": [[item["case_id"], item["pairs"], item["median_before_ms"], item["median_after_ms"], round(item["median_change_pct"], 2), item["p95_before_ms"], item["p95_after_ms"]] for item in comparison["cases"]]})
    sections.append({"type": "text", "title": "技术附录", "paragraphs": ["目标：" + report["target"], "内容指纹：" + report["target_fingerprint"], "评审来源：" + report["reviewer"], "已审文件：" + ", ".join(report["reviewed_files"])]})
    return {"title": _name(report), "meta": report["generated_at"], "sections": sections}


def _icon(name: str) -> str:
    content = (ASSETS / "icons" / (name + ".svg")).read_text(encoding="utf-8")
    start = content.find("<svg")
    if start < 0:
        raise AuditError("Invalid bundled icon")
    return content[start:].replace("<svg", '<svg aria-hidden="true" focusable="false"', 1)


def _button(icon: str, label: str, action: str) -> str:
    return f'<button type="button" class="icon-button" aria-label="{_escape(label)}" title="{_escape(label)}" data-tip="{_escape(label)}" {action}>{_icon(icon)}</button>'


def _heading(number: str, title: str, description: str = "") -> str:
    return f'<div class="section-heading"><span class="section-index">{number}</span><div><h2>{_escape(title)}</h2>{"<p>" + _escape(description) + "</p>" if description else ""}</div></div>'


def _table(columns: list, rows: list) -> str:
    header = "".join(f"<th>{_escape(value)}</th>" for value in columns)
    body = "".join("<tr>" + "".join(f"<td>{_escape(value)}</td>" for value in row) + "</tr>" for row in rows)
    return f'<div class="table-scroll"><table><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table></div>'


def _details(title: str, body: str, class_name: str = "technical-details") -> str:
    return f'<details class="{class_name}"><summary>{_escape(title)}</summary>{body}</details>'


def _evidence(items: list) -> str:
    return "".join(f'<div class="evidence-item"><span class="evidence-path">{_escape(item["path"])}:{item.get("line") or "?"}</span><pre>{_escape(item["excerpt"])}</pre></div>' for item in items)


def _purpose(report: dict) -> str:
    heading = _heading("01", "业务目的", "先确认这个技能服务谁、处理什么、交付什么。")
    model = report.get("understanding")
    if not model:
        content = '<div class="empty-state"><strong>业务架构尚未梳理</strong>此记录没有经过核验的业务模型。未按文件名推断职责或调用关系。</div>'
    else:
        content = f'<p class="purpose-lead">{_escape(model["purpose"])}</p><div class="purpose-facts"><div><span class="fact-label">使用方</span><p>{_escape(model["audience"])}</p></div><div><span class="fact-label">触发场景</span><p>{_escape(model["trigger"])}</p></div></div><div class="contracts">'
        for title, key in [("输入", "inputs"), ("输出", "outputs")]:
            content += f'<div class="contract {"output" if key == "outputs" else ""}"><h3>{title}</h3>'
            content += "".join(f'<div class="contract-item"><strong>{_escape(item["name"])}</strong><span>{_escape(item["description"])}</span></div>' for item in model[key]) + "</div>"
        content += '</div><div class="boundary-line"><strong>业务边界</strong><ul>' + "".join(f"<li>{_escape(item)}</li>" for item in model["boundaries"]) + "</ul></div>"
    return f'<section class="section" id="purpose">{heading}{content}</section>'


def _diagram(report: dict, key: str, number: str, title: str) -> str:
    model = report.get("understanding")
    heading = _heading(number, title, "按已审资料表达关系；不代表已完成真实业务运行。")
    if not model:
        return f'<section class="section" id="{key}">{heading}<div class="empty-state">未提供有出处的{title}，不生成推测图。</div></section>'
    graph = model[key]
    controls = _button("zoom-out", "缩小", 'data-action="zoom-out"') + '<span class="zoom-value">100%</span>' + _button("zoom-in", "放大", 'data-action="zoom-in"') + _button("scan", "适应窗口", 'data-action="fit"') + _button("maximize-2", "全屏", 'data-action="fullscreen"')
    tool = f'<div class="diagram-tool" data-graph="{key}"><div class="diagram-toolbar"><p class="diagram-caption">{_escape(graph["description"])}</p><div class="diagram-controls">{controls}</div></div><div class="graph-viewport" data-diagram="{key}" tabindex="0"></div><div class="diagram-footer"><div class="legend"><span><i class="code-line"></i>代码可确认</span><span><i></i>入口约定</span><span><i class="unknown-line"></i>待核实</span><span><i class="issue-key"></i>关联问题</span></div><span class="diagram-count">{len(graph["nodes"])}节点 · {len(graph["edges"])}关系</span></div><div class="node-inspector" hidden></div></div>'
    node_rows = [[node["label"], node["responsibility"], BASES[node["basis"]], "；".join(f"{item['path']}:{item['line']}" for item in node["evidence"])] for node in graph["nodes"]]
    relation_rows = []
    labels = {node["id"]: node["label"] for node in graph["nodes"]}
    for edge in graph["edges"]:
        relation_rows.append([labels[edge["source"]] + " → " + labels[edge["target"]], edge["label"], BASES[edge["basis"]], "；".join(f"{item['path']}:{item['line']}" for item in edge["evidence"])])
    index = _details("组件与关系证据", _table(["组件", "职责", "依据", "出处"], node_rows) + _table(["关系", "数据 / 调用", "依据", "出处"], relation_rows), "relation-index")
    return f'<section class="section" id="{key}">{heading}{tool}{index}</section>'


def _issue_card(report: dict, item: dict, identifier: str, order: int, origin: str, location: str) -> str:
    tags = f'<span class="tag">来源：{_escape(origin)}</span><span class="tag {item["category"]}">{_escape(item.get("kind") or CATEGORIES[item["category"]])}</span><span class="tag {item["severity"]}">{SEVERITIES[item["severity"]]}</span>'
    links = []
    for graph_name, node_ids in item.get("related_nodes", {}).items():
        labels = {node["id"]: node["label"] for node in (report.get("understanding") or {}).get(graph_name, {}).get("nodes", [])}
        links.extend(f'<button type="button" class="node-link" data-node-link="{graph_name}:{_escape(node_id)}">{_escape(labels.get(node_id, node_id))} ↗</button>' for node_id in node_ids)
    related = '<div class="issue-nodes">' + "".join(links) + "</div>" if links else ""
    evidence = _details(f"问题定位与原文证据 · {len(item['evidence'])}处", '<p class="evidence-path">' + _escape(location) + '</p>' + _evidence(item["evidence"]) + f'<p class="footnote">记录编号：{_escape(item["id"])}</p>', "evidence-details")
    explanation = "".join(f'<p>{_escape(paragraph)}</p>' for paragraph in item["explanation"].split("\n\n"))
    return f'<article class="issue" id="{_escape(identifier)}"><div class="issue-heading"><span class="issue-order">{order:02d}</span><div><h3>{_escape(item["title"])}</h3><div class="issue-flags">{tags}</div></div></div><div class="issue-body">{explanation}{related}<div class="issue-actions"><div><h4>怎么处理</h4><p>{_escape(item["recommendation"])}</p></div><div><h4>怎么确认</h4><p>{_escape(item["verification"])}</p></div></div>{evidence}</div></article>'


def _design_assessment(report: dict) -> str:
    model = report.get("understanding") or {}
    reviews = model.get("design_review", [])
    if not reviews:
        return ""
    labels = {node["id"]: node["label"] for node in model["architecture"]["nodes"]}
    content = '<h3>架构是否适合这项业务</h3><p>先判断模块与执行链的取舍，不以目录齐全、固定模块数量或某家格式偏好代替判断。以下是设计评审，不等于业务实测或提速证明。</p>'
    for item in reviews:
        title = DESIGN_DIMENSIONS[item["dimension"]] + " · " + DESIGN_STATUSES[item["status"]]
        modules = "".join('<button type="button" class="node-link" data-node-link="architecture:' + _escape(node_id) + '">' + _escape(labels[node_id]) + '</button>' for node_id in item["related_nodes"])
        evidence = _details("架构判断依据", _evidence(item["evidence"])) if item["evidence"] else ""
        content += '<article class="design-assessment"><h4>' + _escape(title) + '</h4><p>' + _escape(item["conclusion"]) + '</p><p><strong>准确性：</strong>' + _escape(item["accuracy"]) + '</p><p><strong>效率：</strong>' + _escape(item["efficiency"]) + '</p>' + ('<div class="issue-nodes">' + modules + '</div>' if modules else '') + evidence + '</article>'
    return content


def _static_detection(report: dict) -> str:
    heading = _heading("04", "静态检测", "检查技能说明与代码。确认的问题、尚未实测的风险和待核实线索分开。")
    if report.get("detection", {}).get("mode") == "runtime":
        return f'<section class="section" id="static">{heading}<div class="empty-state"><strong>本次未执行静态评审</strong>不以零静态发现表示设计通过。</div></section>'
    counts = _counts(report, "static")
    summary = f'<div class="issue-summary"><span class="confirmed-count"><strong>{counts["confirmed"]}</strong>已确认问题</span><span class="risk-count"><strong>{counts["risk"]}</strong>需验证的风险</span><span><strong>{counts["pending"]}</strong>待核实线索</span></div>'
    if not counts["confirmed"]:
        summary += '<p class="purpose-lead">未发现已确认的静态问题。</p>'
    issues = []
    for category, title in [("confirmed", "已确认的问题"), ("risk", "需要另外验证的风险"), ("pending", "待核实的线索")]:
        selected = [(index, item) for index, item in _primary(report, "static") if item["category"] == category]
        if not selected:
            continue
        issues.append('<h3>' + title + '</h3>')
        if category != "confirmed":
            issues.append('<p>以下内容不计入已确认问题，也不表示本次运行发生了故障。</p>')
        for order, (index, item) in enumerate(selected, start=1):
            location = "；".join(dict.fromkeys(f"{value['path']}:{value.get('line') or '?'}" for value in item["evidence"]))
            issues.append(_issue_card(report, item, f"issue-{index}", order, "静态检测", location))
    process = _details("静态检查范围与过程", _table(["检查项", "状态", "说明"], [[AREAS.get(item["area"], item["area"]), STATUSES.get(item["status"], item["status"]), item["detail"]] for item in report.get("coverage", []) if item["area"] != "runtime"]))
    standards = _standard_review(report)
    return f'<section class="section" id="static">{heading}{standards}{_design_assessment(report)}{summary}<div class="issue-list">{"".join(issues)}</div>{process}</section>'


def _standard_review(report: dict) -> str:
    checks = report.get("standard_checks", [])
    reviews = report.get("authoring_review", [])
    if not checks and not reviews:
        return '<div class="scope-alert">此记录未包含逐条规范核验，不能从“结构已检查”推断所有格式或写作要求均通过。</div>'
    states = {"PASS": "程序检查通过", "FAIL": "已检出格式问题", "PARTIAL": "部分检查", "NOT_CHECKED": "未核验", "NOT_APPLICABLE": "不适用"}
    content = '<div class="standards-review"><h3>编写规范逐项核验</h3><p>格式约束、宿主差异、编写建议和业务契约分开。固定章节、目录数量、动名词命名和教程环境示例不作为通用门槛。</p>'
    if checks:
        rows = [[item["label"], states.get(item["status"], item["status"]), item["detail"], item["source"]["name"] + ' · ' + item["source"]["section"]] for item in checks]
        content += '<h4>确定性格式与引用检查</h4>' + _table(["核查项", "本次状态", "检查边界", "依据"], rows)
        sources = {(item["source"]["url"], item["source"]["version"]) for item in checks}
        content += _details("规范来源与冻结版本", ''.join('<p><a href="' + _escape(url) + '" target="_blank" rel="noopener noreferrer">Agent Skills规范原文</a> · ' + _escape(version) + '</p>' for url, version in sorted(sources)))
    if reviews:
        rows = [[AUTHORING_RULES[item["id"]][0], AUTHORING_STATES[item["status"]], item["conclusion"], '；'.join(f"{value['path']}:{value['line']}" for value in item["evidence"]) or "未提供证据"] for item in reviews]
        content += '<h4>写作与执行设计评审</h4>' + _table(["评审项", "本次状态", "判断与适用条件", "原文定位"], rows)
        content += '<p class="footnote">这里的“有依据”不是自动触发准确、生产成功率或性能改善的证明；“建议改进”不计为已确认格式违规。</p>'
    return content + '</div>'


def _stage_timing(observations: list[dict]) -> str:
    if not observations:
        return ""
    content = '<div class="stage-timing"><h3>任务阶段耗时</h3>'
    for run_index, observation in enumerate(observations, 1):
        timeline = observation.get("stage_timeline") or {}
        segments = timeline.get("segments") or []
        if not segments:
            content += f'<p class="stage-unavailable">第{run_index}次运行：未采集阶段边界，无法拆分阶段耗时。</p>'
            continue
        total = timeline.get("total_ms")
        valid_total = isinstance(total, (int, float)) and not isinstance(total, bool) and math.isfinite(total) and total >= 0
        horizon = total if valid_total else max((segment["layout_end_offset_ms"] for segment in segments), default=0)
        if not isinstance(horizon, (int, float)) or not math.isfinite(horizon) or horizon < 0:
            raise AuditError("Stage timeline requires finite non-negative durations")
        summary = f"总耗时 {total / 1000:.3f} 秒" if valid_total else "总耗时未计量"
        isolation = "目标智能体区间" if observation.get("isolation") == "agent" else "会话执行区间"
        content += f'<div class="stage-run"><div class="stage-run-heading"><strong>第{run_index}次运行</strong><span>{summary} · {isolation}</span></div>'
        bar = []
        legend = []
        rows = []
        gaps = []
        stage_number = 0
        for index, segment in enumerate(segments):
            started, ended = segment["start_offset_ms"], segment["layout_end_offset_ms"]
            if any(not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) for value in [started, ended]) or not 0 <= started <= ended <= horizon:
                raise AuditError("Stage timeline segments must lie within the displayed interval")
            duration = segment.get("elapsed_ms")
            measured = segment.get("status") == "complete" and duration is not None
            duration_label = f"{duration / 1000:.3f} 秒" if measured else "未计量：阶段未结束"
            share = f"{duration / total * 100:.1f}%" if measured and valid_total and total > 0 else "未知"
            unknown = segment.get("kind") == "unattributed"
            tone = "stage-gap" if unknown else f"stage-color-{index % 5}"
            if not measured:
                tone += " stage-incomplete"
            target = f"stage-{run_index}-{index + 1}"
            name = _escape(segment["name"])
            count = str(segment.get("tool_calls", 0)) if segment.get("has_tool_events") else "调用次数未采集"
            tooltip = _escape(f"{index + 1}. {segment['name']} · {duration_label} · 调用{count}")
            left = started / horizon * 100 if horizon > 0 else 0
            width = (ended - started) / horizon * 100 if horizon > 0 else 0
            if unknown:
                gaps.append(segment)
                target = f"stage-{run_index}-gaps"
            bar.append(f'<a class="stage-segment {tone}" href="#{target}" style="left:{left:.8f}%;width:{width:.8f}%" title="{tooltip}" aria-label="{tooltip}" data-start-ms="{started}" data-end-ms="{ended}"></a>')
            if unknown:
                continue
            stage_number += 1
            legend.append(f'<a class="stage-legend-item" href="#{target}"><span class="stage-swatch {tone}" aria-hidden="true"></span><span>{stage_number}. {name}</span><strong>{duration_label}</strong></a>')
            busy = segment.get("tool_busy_ms")
            busy_label = f"{busy / 1000:.3f} 秒" if busy is not None and segment.get("has_tool_events") else "工具耗时未采集"
            if not segment.get("tool_timing_complete", False) and busy is not None and segment.get("has_tool_events"):
                busy_label += "（部分）"
            tools = "；".join(f"{tool['name']}：{tool['calls']}次" for tool in segment.get("tools", [])) or "工具明细未采集"
            if segment.get("continued_calls"):
                tools += f"；跨阶段延续{segment['continued_calls']}次"
            rows.append(f'<tr id="{target}"><th scope="row">{stage_number}. {name}</th><td>{duration_label}</td><td>{share}</td><td>{count}</td><td>{busy_label}</td><td>{_escape(tools)}</td></tr>')
        if gaps:
            gap_total = sum(segment["elapsed_ms"] for segment in gaps if segment.get("elapsed_ms") is not None)
            gap_complete = all(segment.get("elapsed_ms") is not None for segment in gaps)
            gap_label = f"{gap_total:.3f} 毫秒" if gap_complete else "未计量：区间未结束"
            gap_share = f"{gap_total / total * 100:.3f}%" if gap_complete and valid_total and total > 0 else "未知"
            gap_name = f"阶段间隙（{len(gaps)}段合计）"
            gap_target = f"stage-{run_index}-gaps"
            legend.append(f'<a class="stage-legend-item" href="#{gap_target}"><span class="stage-swatch stage-gap" aria-hidden="true"></span><span>{gap_name}</span><strong>{gap_label}</strong></a>')
            gap_details = _details("查看各段原始边界", _table(["开始偏移（毫秒）", "结束偏移（毫秒）", "间隙耗时（毫秒）"], [[round(segment["start_offset_ms"], 3), round(segment["layout_end_offset_ms"], 3), round(segment["elapsed_ms"], 3) if segment.get("elapsed_ms") is not None else "未结束"] for segment in gaps]))
            rows.append(f'<tr id="{gap_target}"><th scope="row">{gap_name}</th><td>{gap_label}</td><td>{gap_share}</td><td colspan="3">阶段标记未覆盖的时间，不等于模型推理或已证明的调度开销。{gap_details}</td></tr>')
        end_label = f"{horizon / 1000:.3f} 秒" + ("" if valid_total else " · 已观察区间")
        content += '<div class="stage-axis"><span>0 秒</span><span>' + end_label + '</span></div><div class="stage-track" aria-label="按执行时间排列的阶段区间">' + "".join(bar) + '</div><div class="stage-legend">' + "".join(legend) + '</div>'
        content += '<div class="table-scroll stage-table"><table><thead><tr><th>阶段</th><th>阶段耗时</th><th>占总耗时</th><th>调用次数</th><th>已观测工具占用</th><th>工具</th></tr></thead><tbody>' + "".join(rows) + '</tbody></table></div></div>'
    content += '<p class="footnote">调用次数按开始时间归属阶段，跨阶段调用不重复计数；工具占用按已配对调用区间并集计算，不把并行耗时相加。灰色间隙按原时间位置保留，明细合并展示；没有工具事件不代表零调用，阶段内其余时间不能直接归因为模型推理。</p></div>'
    return content


def _execution_steps(report: dict) -> str:
    traces = [report["execution_trace"]] if report.get("execution_trace") else [item["execution_trace"] for item in report.get("observations", []) if item.get("execution_trace")]
    if not traces:
        return '<div class="scope-alert">未采集完整宿主工具轨迹。现有脚本计数不包括Agent的读取、编辑、搜索或子Agent内部调用，不能称为全流程动态检测。</div>' if report.get("observations") else ""
    category_names = {"read": "读取", "search": "搜索", "edit": "编辑", "terminal": "终端", "agent": "子Agent", "browser": "浏览器", "audit": "审计工具", "other": "其他"}
    phase_names = {"preparation": "执行前准备", "business": "业务执行", "validation": "执行后验收", "cross_boundary": "跨业务边界", "unclassified": "阶段未标记"}
    status_names = {"success": "成功", "failure": "失败", "unknown": "结果未知", "unfinished": "缺结束事件", "unpaired": "无法配对"}
    source_names = {"copilot_transcript": "真实转录", "host_hook": "原生Hook", "live_host_trace": "独立进程实时采集", "local_command_supervisor": "脚本监督器"}

    def stamp(value):
        return datetime.fromtimestamp(value / 1000, tz=timezone.utc).isoformat(timespec="milliseconds") if value is not None else "未采集"

    def rows(calls):
        return [[index, phase_names.get(call.get("execution_phase"), "阶段未标记"), call["name"], "；".join(dict.fromkeys([*(call.get("resources") or []), *(call.get("scripts") or [])])) or "未采集资源定位", stamp(call.get("started_ms")), stamp(call.get("ended_ms")), f"{call['elapsed_ms']:.3f}" if call.get("elapsed_ms") is not None else "未计量", status_names.get(call.get("status"), call.get("status", "未知")) + (f" / exit {call['exit_code']}" if "exit_code" in call else ""), source_names.get(call.get("source"), "未标来源"), (call.get("parent_call_id") or "未建立")[:16]] for index, call in enumerate(calls, 1)]

    content = '<div class="execution-trace"><h3>完整执行步骤与工具明细</h3>'
    for index, trace in enumerate(traces, 1):
        host_calls = trace.get("calls", [])
        scripts = trace.get("script_calls", [])
        label = "宿主转录回溯" if trace.get("collection_mode") == "transcript_replay" else "宿主事件采集"
        content += '<p>' + _escape(f"记录{index}：{label}；宿主工具{len(host_calls)}次，其中{trace.get('timed_call_count', 0)}次可配对计时；独立脚本{len(scripts)}次。两层不相加，脚本不是额外的一次Agent工具调用。") + '</p>'
        summary_rows = []
        for category in sorted({call.get("category", "other") for call in host_calls}):
            selected = [call for call in host_calls if call.get("category", "other") == category]
            known = [call["elapsed_ms"] for call in selected if call.get("elapsed_ms") is not None]
            summary_rows.append([category_names.get(category, category), len(selected), len(known), f"{sum(known):.3f}" if known else "未计量", sum(call.get("status") == "failure" for call in selected)])
        content += _table(["工具类别", "已记录次数", "可计时次数", "调用耗时合计（毫秒，不是墙钟）", "明确失败"], summary_rows)
        remainder = trace.get("outside_recorded_tool_ms")
        if remainder is not None:
            content += '<p class="footnote">所选窗口内，已记录工具之外的时间为 ' + f'{remainder / 1000:.3f}' + ' 秒；包含模型处理、等待、调度及未暴露步骤，不能归为纯模型推理。</p>'
        columns = ["序号", "执行范围", "工具或脚本", "文件或代码定位", "开始时间（UTC）", "结束时间（UTC）", "耗时（毫秒）", "结果与退出码", "证据来源", "父调用指纹"]
        content += '<h4>Agent工具调用，按开始时间排列</h4><div class="execution-call-table">' + _table(columns, rows(host_calls)) + '</div>'
        content += '<h4>独立脚本执行</h4>' + ('<div class="execution-call-table">' + _table(columns, rows(scripts)) + '</div>' if scripts else '<p>没有独立脚本起止证据。终端工具的总耗时不冒充内部脚本耗时；需要通过script-run或可信子进程记录采集。</p>')
        if any(call.get("run_binding") == "not_independently_bound" for call in scripts):
            content += '<p class="footnote">导入脚本证据没有正式运行ID绑定，只作为所选原运行时间窗中的历史证据；不升级为当前计划的新执行。</p>'
        uncertain_cleanup = [call for call in scripts if call.get("process_cleanup") not in {None, "not_recorded", "not_required_for_parent_completion"} and call.get("children_verified_stopped") is not True]
        if uncertain_cleanup:
            content += '<div class="scope-alert">' + _escape('、'.join(call["name"] for call in uncertain_cleanup)) + ' 发生超时或进程清理异常，后代进程是否全部停止未独立核实；退出码不等于已证明后台全部终止。</div>'
        content += '<p class="footnote">文件定位只保留已声明资源根下的路径；不展示完整命令参数、简历正文、工具返回全文或模型思维。父子关系若按唯一时间包含建立，只表示有记录的执行包含关系。</p>'
        content += _details("工具轨迹覆盖与证据限制", '<ul class="scope-list">' + ''.join('<li>' + _escape(limit) + '</li>' for limit in trace.get("limitations", [])) + '</ul>')
    return content + '</div>'


def _runtime_detection(report: dict) -> str:
    heading = _heading("05", "运行检测", "按实际用例与宿主事件定位；业务失败、工具异常、候选及采集限制分开。")
    observations = report.get("observations", [])
    cases = (report.get("runtime") or {}).get("cases", [])
    findings = _primary(report, "runtime")
    if not observations and not cases and not findings:
        return f'<section class="section" id="runtime">{heading}<div class="empty-state"><strong>未执行运行检测</strong>没有实际用例或工具事件，不将静态问题改标为运行发现。</div></section>'
    content = '<p class="purpose-lead">' + _escape(_runtime_label(report)) + '</p>'
    monitors = [item["monitor"] for item in observations if item.get("monitor")]
    if monitors:
        content += '<h3>独立采集进程状态</h3>' + _table(["进程PID", "运行状态", "已接收事件", "来源", "停止原因", "采集边界"], [[item.get("pid"), item.get("status"), item.get("events_ingested"), item.get("source"), item.get("stop_reason") or "运行中", "只监控已接入事件，不证明模型或未暴露子步骤全覆盖"] for item in monitors])
    content += _stage_timing(observations)
    content += _execution_steps(report)
    if cases:
        content += _table(["本次用例", "次数", "业务判定", "异常记录"], [[case["case_id"], case["repeat"], CASE_STATUSES[case["status"]], case.get("error") or "未报告"] for case in cases])
    acceptance = (report.get("runtime") or {}).get("acceptance")
    if acceptance and acceptance["status"] in {"predeclared", "predeclared_local_plan"}:
        criteria = acceptance["criteria"]
        outcomes = defaultdict(list)
        for case in cases:
            for assertion in case["assertions"]:
                outcomes[assertion["id"]].append(CASE_STATUSES[assertion["status"]])
        content += '<h3>执行前确定的验收要求</h3>' + _table(["用户要求", "核对方法", "本次结果"], [[item["requirement"], item["check"], "、".join(outcomes.get(item["id"], ["未验收"]))] for item in criteria])
        if acceptance["status"] == "predeclared_local_plan":
            content += '<p class="footnote">本地计划及其时间证据已核对；这不等于原生Hook路径已启用。</p>'
    elif acceptance:
        content += '<p>此记录使用旧协议，未固定执行前验收要求；不补写成已提前确定标准。</p>'
    efficiency = report.get("efficiency")
    if efficiency:
        timing_rows = []
        for index, item in enumerate(efficiency.get("business_runs", []), 1):
            measured = item.get("execution_ms")
            timing_rows.append([f"业务执行区间{index}", f"{measured / 1000:.3f}秒" if measured is not None else "未知：未取得完整执行边界", "按目标agent隔离" if item.get("isolation") == "agent" else "仅为会话区间，可能含其它活动"])
        labels = {"prepare_ms": "准备资料", "intake_ms": "运行准备核对", "validation_ms": "完成核验"}
        timing_rows.extend([labels.get(key, key), f"{value / 1000:.3f}秒", "仅内部程序，不含模型和等待"] for key, value in efficiency.get("audit_operations_ms", {}).items())
        timing_rows.append(["总审计额外耗时", "未知", "未覆盖完整模型、工具启动和人工核验时间，不用局部计时替代"])
        content += _details("业务与审计耗时分开看", _table(["阶段", "耗时", "范围"], timing_rows) + '<ul class="scope-list">' + "".join('<li>' + _escape(item) + '</li>' for item in efficiency.get("limitations", [])) + '</ul>')
    diagnostics = _runtime_diagnostics(report)
    issue_cards = []
    for order, (index, item) in enumerate(findings, start=1):
        location = "；".join(f"{value['path']}:{value.get('line') or '?'}" for value in item["evidence"])
        issue_cards.append(_issue_card(report, item, f"issue-{index}", order, "运行检测", location))
    limitations = [item for item in diagnostics if item["kind"] == "采集限制"]
    candidates = [item for item in diagnostics if item["kind"] in {"过程候选", "时限告警"}]
    for item in diagnostics:
        if item in limitations or item in candidates:
            continue
        issue_cards.append(_issue_card(report, item, item["id"], len(issue_cards) + 1, "运行检测", item["location"]))
    content += '<h3>本次发现的问题</h3>' + ('<div class="issue-list">' + "".join(issue_cards) + '</div>' if issue_cards else '<p>本次未发现已验证的运行问题。监控没有看全的部分另列，不算目标技能的错误。</p>')
    if candidates:
        content += _details("过程线索（未确认为问题）", "".join(_issue_card(report, item, item["id"], index, "运行检测", item["location"]) for index, item in enumerate(candidates, 1)))
    if limitations:
        content += _details("检测工具没看全的部分（不是技能问题）", '<p>以下是采集限制，不等于目标技能缺陷。</p>' + "".join('<div class="scope-alert"><strong>' + _escape(item["title"]) + '</strong><p>' + _escape(item["explanation"]) + '</p>' + _details("采集限制的事件定位", '<p class="evidence-path">' + _escape(item["location"]) + '</p>') + '</div>' for item in limitations))
    if cases:
        content += _details("运行用例与产物验收证据", "".join('<h4>' + _escape(f"用例 {case['case_id']} · 第{case['repeat']}次") + '</h4>' + _table(["断言定位", "判定", "证据"], [[item["id"], CASE_STATUSES[item["status"]], item["evidence"]] for item in case["assertions"]]) for case in cases))
    if not observations:
        content += '<div class="scope-alert">未采集宿主过程事件；产物判定不能证明无重试、无错误或无超时。</div>'
        return f'<section class="section" id="runtime">{heading}{content}</section>'
    rows = [[index, item["metrics"]["tool_calls"], item["metrics"]["completed_calls"], item["metrics"]["tool_failures"], item["metrics"]["retry_candidates"], item["metrics"]["correction_candidates"], round(item["metrics"]["elapsed_ms"] / 1000, 3)] for index, item in enumerate(observations, start=1)]
    process = '<p>以下为宿主观测窗口计数，不保证是目标独占调用量或准确业务耗时；零失败事件不证明无错误。</p>'
    process += _table(["窗口", "开始事件", "完成事件", "已收到失败事件", "重试候选", "参数修正候选", "窗口秒数"], rows)
    process += _table(["检测项", "本次证据与限制"], [["反复重试", "按同一工具和请求指纹的失败后重提识别候选，需核对错误性质及重试必要性。"], ["超时", "检查已确认的观察时限及未结束调用；被动观察器不会自动终止业务。"], ["错误修正率", "错误后参数变化仅为候选，未确认原因和分母时不计算修正率。"], ["成功率与成本", "工具成功不等于业务成功；模型Token与费用未由此Hook提供，保持未知。"], ["输出稳定性", "需要多次相同输入和可比条件下的完成证据，本次观察不能据此判定稳定。"]])
    for index, item in enumerate(observations, start=1):
        profile = item.get("profile")
        if profile:
            profile_tables = _table(["相对较慢的调用", "秒", "结束事件ID"], [[call["name"], round(call["elapsed_ms"] / 1000, 3), call["event_id"]] for call in profile["slow_calls"]])
            profile_tables += _table(["相同参数调用", "次数", "开始事件ID"], [[call["name"], call["count"], "；".join(call["event_ids"])] for call in profile["repeated_requests"]])
            process += _details(f"窗口{index}耗时与重复请求定位", '<p>' + _escape(profile["conclusion"]) + '</p>' + profile_tables)
        process += _details(f"窗口{index}事件定位与摘要", _table(["工具", "事件状态", "毫秒", "错误类型", "事件定位"], [[call["name"], {"success": "结束事件", "failure": "失败事件"}.get(call["status"], call["status"]), round(call["elapsed_ms"], 3) if call["elapsed_ms"] is not None else "无法配对", call["error_kind"] or "未报告", call["event_id"]] for call in item["calls"]]) + '<ul class="scope-list">' + "".join(f'<li>{_escape(limit)}</li>' for limit in item["limitations"]) + '</ul>')
    content += _details("技术记录与检测边界", process)
    return f'<section class="section" id="runtime">{heading}{content}</section>'


def _scope(report: dict, number: str = "06") -> str:
    unread = _unread(report)
    model = report.get("understanding")
    unknowns = list(dict.fromkeys([*(model["unknowns"] if model else []), *report.get("limitations", [])]))
    runtime = _runtime_label(report)
    content = f'<div class="coverage-strip"><div><strong>{len(report["reviewed_files"])}份文件</strong><span>宿主声明已审且出处可核验</span></div><div><strong>{len(unread)}份引用资料未读</strong><span>按目标文件合并，不当作确定缺陷</span></div><div><strong>{_escape(runtime)}</strong><span>检测层级与不可见内容单独记录</span></div></div>'
    if unread:
        content += '<div class="scope-alert">未读内容不计入已确认问题；相关审查范围保持“部分检查”。</div><ul class="scope-list">' + "".join(f'<li><strong>{_escape(target)}</strong><small>引用：{_escape("；".join(locations))}</small></li>' for target, locations in unread.items()) + "</ul>"
    if unknowns:
        content += '<ul class="scope-list">' + "".join(f"<li>{_escape(item)}</li>" for item in unknowns) + "</ul>"
    rows = [[AREAS.get(item["area"], item["area"]), STATUSES.get(item["status"], item["status"]), item["detail"]] for item in report.get("coverage", [])]
    content += _details("逐项检查范围", _table(["检查项", "状态", "说明"], rows))
    return f'<section class="section" id="scope">{_heading(number, "检查范围与限制")}{content}</section>'


def _appendix(report: dict, number: str = "07") -> str:
    content = _details("来源与版本记录", _table(["项目", "值"], [["目标", report["target"]], ["资料指纹", report["target_fingerprint"]], ["评审来源", report["reviewer"]], ["生成时间", report["generated_at"]], ["工具版本", report.get("tool_version", __version__)]]))
    content += _details(f"已审文件 · {len(report['reviewed_files'])}份", _table(["文件"], [[name] for name in report["reviewed_files"]]))
    content += _details("完整引用清单", _table(["来源", "目标", "读取状态"], [[f"{item['source']}:{item['line']}", item["target"], {"read": "已读", "unread": "未读", "missing": "不存在", "external": "范围外"}.get(item["status"], item["status"])] for item in report.get("referenced_files", [])]))
    dismissed = [item for item in report["findings"] if item.get("review_state") == "dismissed"]
    if dismissed:
        content += _details(f"已关闭候选 · {len(dismissed)}项", "".join(f'<h4>{_escape(item["title"])}</h4><p>{_escape(item.get("reviewer_note", ""))}</p>{_evidence(item["evidence"])}' for item in dismissed))
    return f'<section class="section" id="appendix">{_heading(number, "证据附录")}{content}</section>'


def _comparison(report: dict) -> str:
    comparison = report["comparison"]
    content = "<p class=\"purpose-lead\">" + _escape(DECISIONS[comparison["decision"]]) + "</p>"
    content += '<ul class="scope-list">' + "".join(f"<li>{_escape(item)}</li>" for item in comparison["reasons"]) + "</ul>"
    rows = [[item["case_id"], item["pairs"], round(item["median_before_ms"], 2), round(item["median_after_ms"], 2), round(item["median_change_pct"], 2), round(item["p95_before_ms"], 2), round(item["p95_after_ms"], 2)] for item in comparison["cases"]]
    content += _table(["用例", "配对数", "原组中位ms", "候选中位ms", "变化%", "原组P95ms", "候选P95ms"], rows)
    return f'<section class="section" id="comparison">{_heading("01", "配对比较")}{content}</section>'


def render_audit_html(report: dict) -> str:
    name = _name(report)
    purpose = report.get("understanding", {}).get("purpose", "") if report.get("understanding") else "审查记录与验证范围分开呈现；未验证不等于通过。"
    date = str(report["generated_at"]).split("T")[0]
    mode_label = report.get("detection", {}).get("mode_label") or ("运行时观察" if report.get("observations") else "含运行记录" if report.get("runtime") else "只读审查")
    header = f'<header class="report-header" id="overview"><div class="kicker"><strong>技能审查报告</strong><span>{_escape(date)} · V{_escape(report.get("tool_version", __version__))}</span></div><div class="header-title"><h1>{_escape(name)}</h1><div class="header-actions">{_button("printer", "打印报告", "data-print")}</div></div><p class="header-subtitle">{_escape(purpose)}</p><div class="header-meta"><span><strong>{_escape(mode_label)}</strong></span><span>已读{len(report["reviewed_files"])}份文件</span><span>{_escape(_conclusion(report))}</span></div></header>'
    sections = [("purpose", "业务目的"), ("architecture", "技能架构"), ("data_flow", "数据流转"), ("static", "静态检测"), ("runtime", "运行检测"), ("scope", "范围与限制"), ("appendix", "证据附录")]
    if report.get("comparison"):
        sections = [("comparison", "配对比较"), ("scope", "范围与限制"), ("appendix", "证据附录")]
        body = header + _comparison(report) + _scope(report, "02") + _appendix(report, "03")
    else:
        body = header + _purpose(report) + _diagram(report, "architecture", "02", "技能架构") + _diagram(report, "data_flow", "03", "数据流转") + _static_detection(report) + _runtime_detection(report) + _scope(report) + _appendix(report)
    navigation = "".join(f'<a class="nav-link{" active" if index == 1 else ""}" href="#{identifier}"><span>{index:02d}</span>{label}</a>' for index, (identifier, label) in enumerate(sections, start=1))
    data = json.dumps(report, ensure_ascii=False, allow_nan=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    licenses = "Dagre 1.1.5\n" + (ASSETS / "dagre.LICENSE").read_text(encoding="utf-8") + "\nLucide 0.468.0\n" + (ASSETS / "lucide.LICENSE").read_text(encoding="utf-8")
    replacements = {"__AUDIT_TITLE__": _escape(name), "__AUDIT_STYLE__": (ASSETS / "audit.css").read_text(encoding="utf-8"), "__AUDIT_BODY__": body, "__AUDIT_NAV__": navigation, "__AUDIT_VERSION__": _escape(report.get("tool_version", __version__)), "__AUDIT_DATA__": data, "__AUDIT_DIAGRAM_LIBRARY__": (ASSETS / "dagre.min.js").read_text(encoding="utf-8"), "__AUDIT_SCRIPT__": (ASSETS / "audit.js").read_text(encoding="utf-8"), "__AUDIT_LICENSES__": licenses}
    document = (ASSETS / "audit.html").read_text(encoding="utf-8")
    if set(re.findall(r"__AUDIT_[A-Z_]+__", document)) != set(replacements):
        raise AuditError("Audit report template failed its structure check")
    document = re.sub(r"__AUDIT_[A-Z_]+__", lambda match: replacements[match.group()], document)
    return document


def _mermaid(graph: dict) -> str:
    def label(value):
        return html.escape(str(value), quote=True).replace("\n", " ").replace("|", "&#124;")

    lines = ["flowchart TD"]
    for node in graph["nodes"]:
        lines.append(f'  {node["id"]}["{label(node["label"])}"]')
    for edge in graph["edges"]:
        arrow = "-->" if edge["basis"] == "code" else "-.->"
        lines.append(f'  {edge["source"]} {arrow}|"{label(edge["label"])}"| {edge["target"]}')
    return "\n".join(lines)


def markdown_report(spec: dict) -> str:
    lines = ["# " + spec["title"], "", spec["meta"], ""]
    for section in spec["sections"]:
        lines.extend(["## " + section["title"], ""])
        if section["type"] == "table":
            escape = lambda value: html.escape(str(value), quote=False).replace("|", "\\|").replace("\n", " ")
            lines.extend(["| " + " | ".join(section["columns"]) + " |", "| " + " | ".join("---" for column in section["columns"]) + " |"])
            lines.extend("| " + " | ".join(escape(value) for value in row) + " |" for row in section["rows"])
        elif section["type"] == "diagram":
            lines.extend([section["graph"]["description"], "", "```mermaid", _mermaid(section["graph"]), "```", ""])
            for node in section["graph"]["nodes"]:
                lines.extend([f"{node['label']}：{node['responsibility']}（{BASES[node['basis']]}）", ""])
        else:
            for paragraph in section["paragraphs"]:
                lines.extend([html.escape(paragraph, quote=False), ""])
        lines.append("")
    return "\n".join(lines)


def write_skill_reports(report: dict, directory: Path, *, exports: tuple[str, ...] = ()) -> dict[str, str]:
    if any(value not in {"json", "md"} for value in exports) or len(exports) != len(set(exports)):
        raise AuditError("Optional exports must be unique json/md formats")
    if directory.exists():
        raise AuditError("Report directory already exists; preserve the previous review")
    rendered = render_audit_html(report)
    markdown = markdown_report(report_spec(report)) if "md" in exports else None
    directory.mkdir(parents=True)
    (directory / "report.html").write_text(rendered, encoding="utf-8")
    names = ["report.html"]
    if "json" in exports:
        write_json(directory / "report.json", report)
        names.append("report.json")
    if markdown is not None:
        (directory / "report.md").write_text(markdown, encoding="utf-8")
        names.append("report.md")
    return {name: str(directory / name) for name in names}