"""Explicit format checks and evidence-backed authoring review contracts."""

from __future__ import annotations

from .io import AuditError


SPEC_VERSION = "217be548739f21d6008915c29aefe320ea1a90af"
SPEC_URL = f"https://github.com/agentskills/agentskills/blob/{SPEC_VERSION}/docs/specification.mdx"
AUTHORING_RULES = {
    "A01": ("用途与触发", "描述能力、适用请求和排除边界；触发效果需要正反例实测。", "description-field"),
    "A02": ("输入与前置条件", "明确输入来源、必需值、合法空值和工具前置条件，不向用户索取内部对象。", "body-content"),
    "A03": ("流程与分支", "动作可执行、顺序和分支明确，说明由谁计算、谁判断、谁接收。", "body-content"),
    "A04": ("输出与验收", "交付物、完成依据和失败出口对应，工具成功不代替业务完成。", "body-content"),
    "A05": ("权限与恢复", "副作用和批准边界明确；重试有进展和停止条件，不取消必要校验。", "scripts"),
    "A06": ("按需加载与资源", "入口保留必要流程，详细合同和维护说明按需读取；不强制固定目录或章节。", "progressive-disclosure"),
    "A07": ("规则与示例一致性", "区分权威规则、示例和历史提醒；引用、命令、状态与实际实现一致。", "file-references"),
    "A08": ("测试与可复验性", "分别验证脚本、自动触发、真实业务及性能；不得以模板或单次API成功代替验收。", "validation"),
}
AUTHORING_STATES = {"conforms": "有依据", "improve": "建议改进", "unknown": "未核验", "not_applicable": "不适用"}


def format_checks(metadata: dict, findings: list[dict], *, directory_name: str, references: list[dict], python_files: list[str], entry_available: bool) -> list[dict]:
    def matched(rule, field=None):
        return [finding for finding in findings if finding["rule_id"] == rule and (field is None or finding["title"].startswith(field))]

    yaml_failures = [finding for finding in matched("S001") if finding["evidence"][0]["path"] == "SKILL.md"]
    parsed = entry_available and not yaml_failures and isinstance(metadata, dict)
    definitions = [
        ("F01", "入口与YAML", "SKILL.md-format", yaml_failures, "PASS" if parsed else "FAIL" if yaml_failures else "NOT_CHECKED", "解析入口，不将未读取当作入口缺失。"),
        ("F02", "名称字段", "name-field", matched("S002", "name"), "PASS" if parsed else "NOT_CHECKED", "采用当前ASCII兼容命名约定，不宣称支持所有宿主扩展。"),
        ("F03", "描述字段", "description-field", matched("S002", "description"), "PASS" if parsed else "NOT_CHECKED", "只核验字段类型与长度；触发质量另按A01核验。"),
        ("F04", "名称与目录一致", "name-field", matched("S006"), "PASS" if parsed and directory_name else "NOT_CHECKED", "使用原技能目录名；扁平ZIP没有目录声明时不使用临时解包目录猜测。"),
        ("F05", "可选元数据类型", "frontmatter", [finding for finding in matched("S002") if any(finding["title"].startswith(field) for field in ["compatibility", "metadata", "allowed-tools"])], "PASS" if parsed else "NOT_CHECKED", "字段缺省合法；compatibility、metadata和allowed-tools只在提供时验证。"),
        ("F06", "本地引用可达性", "file-references", matched("S003"), "PARTIAL" if any(item["status"] == "external" for item in references) else "PASS" if entry_available else "NOT_CHECKED", "已存在文件不等于内容已审；外部依赖需要单独核验。"),
        ("F07", "Python语法", "scripts", matched("S005"), "PASS" if python_files else "NOT_APPLICABLE", "仅解析已读取Python源码，不执行代码或证明业务逻辑正确。"),
        ("F08", "脚本命令参数契约", "scripts", matched("S007"), "PASS" if python_files else "NOT_APPLICABLE", "核对文档命令示例中的长参数是否与脚本argparse定义一致。"),
    ]
    checks = []
    for identifier, label, section, failures, status, detail in definitions:
        checks.append({"id": identifier, "label": label, "status": "FAIL" if failures else status, "requirement_level": "required_when_applicable", "method": "program", "source": {"name": "Agent Skills兼容格式及语言检查", "version": SPEC_VERSION, "url": SPEC_URL, "section": section}, "detail": detail, "evidence": [item for finding in failures for item in finding["evidence"]]})
    return checks


def authoring_schema(evidence_schema: dict) -> dict:
    fields = {"id": {"enum": list(AUTHORING_RULES)}, "status": {"enum": list(AUTHORING_STATES)}, "conclusion": {"type": "string", "minLength": 1}, "evidence": {"type": "array", "items": evidence_schema}}
    return {"type": "array", "minItems": len(AUTHORING_RULES), "maxItems": len(AUTHORING_RULES), "items": {"type": "object", "additionalProperties": False, "required": list(fields), "properties": fields}}


def validate_authoring_review(values, verify_evidence) -> list[dict]:
    if not isinstance(values, list) or len(values) != len(AUTHORING_RULES):
        raise AuditError("Authoring review must address all eight declared guidance checks; unknown is allowed")
    checked = {}
    for item in values:
        if not isinstance(item, dict) or set(item) != {"id", "status", "conclusion", "evidence"}:
            raise AuditError("Authoring review requires id, status, conclusion and source evidence")
        identifier = item["id"]
        if identifier not in AUTHORING_RULES or identifier in checked or item["status"] not in AUTHORING_STATES:
            raise AuditError("Authoring review has an unknown or duplicate check/state")
        if not isinstance(item["conclusion"], str) or not item["conclusion"].strip() or not isinstance(item["evidence"], list):
            raise AuditError("Every authoring check must explain its evidence or unverified scope")
        if item["status"] in {"conforms", "improve"} and not item["evidence"]:
            raise AuditError("Authoring conclusions require actual snapshot evidence")
        checked[identifier] = {**item, "conclusion": item["conclusion"].strip(), "evidence": verify_evidence(item["evidence"]) if item["evidence"] else []}
    return [checked[identifier] for identifier in AUTHORING_RULES]