"""Read-only structural checks and explicitly conditional design clues."""

from __future__ import annotations

import ast
import re
from collections import defaultdict
import os
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from markdown_it import MarkdownIt

from .catalog import REVIEW_AREAS
from .io import AuditError, canonical_hash, inside, parse_yaml, read_data
from .standards import format_checks


TEXT_SUFFIXES = {".md", ".txt", ".yaml", ".yml", ".json", ".toml", ".py", ".js", ".mjs", ".cjs", ".ts", ".sh", ".ps1"}
ROOT_FILES = {"SKILL.md", "README.md", "AGENTS.md", "CHANGELOG.md", "package.json", "pyproject.toml", "_meta.json"}
SOURCE_DIRS = {"references", "templates", "scripts", "prompts"}
IGNORED = {".git", "node_modules", "__pycache__", ".venv", "vendor", "assets", "examples", "tests"}
MARKDOWN = MarkdownIt()


class StaticScanner:
    def __init__(self, *, max_files: int = 256, max_file_bytes: int = 2_000_000, max_total_bytes: int = 16_000_000, extra_dirs: list[str] | None = None):
        if min(max_files, max_file_bytes, max_total_bytes) <= 0:
            raise AuditError("Scan limits must be positive")
        self.max_files = max_files
        self.max_file_bytes = max_file_bytes
        self.max_total_bytes = max_total_bytes
        self.extra_dirs = extra_dirs or []

    def scan_data(self, target: Path, *, directory_name: str | None = None) -> dict[str, Any]:
        root = target.resolve()
        directory_name = root.name if directory_name is None else directory_name
        if not root.is_dir():
            raise AuditError(f"Skill directory does not exist: {root}")
        documents: dict[str, str] = {}
        omitted: list[dict[str, str]] = []
        scripts: list[str] = []
        findings: list[dict[str, Any]] = []
        total_bytes = 0
        source_dirs = set(SOURCE_DIRS)
        for name in self.extra_dirs:
            if "/" in name or "\\" in name or name in {".", ".."}:
                raise AuditError("Extra scan directories must name direct child directories, e.g. src")
            inside(root, name)
            source_dirs.add(name)
        for entry in self._entries(root, source_dirs, omitted):
            relative = entry.relative_to(root).as_posix()
            parts = entry.relative_to(root).parts
            if any(part in IGNORED for part in parts):
                continue
            in_scope = len(parts) == 1 and entry.name in ROOT_FILES or parts[0] in source_dirs
            if not in_scope:
                if entry.is_file():
                    omitted.append({"path": relative, "reason": "outside_default_scope"})
                continue
            if entry.is_symlink():
                omitted.append({"path": relative, "reason": "symbolic_link_not_followed"})
                continue
            if not entry.is_file():
                continue
            if parts[0] == "scripts":
                scripts.append(relative)
            if entry.suffix.lower() not in TEXT_SUFFIXES:
                omitted.append({"path": relative, "reason": "binary_or_unsupported_text"})
                continue
            try:
                size = entry.stat().st_size
                if len(documents) >= self.max_files or size > self.max_file_bytes or total_bytes + size > self.max_total_bytes:
                    omitted.append({"path": relative, "reason": "read_limit"})
                    continue
                text = entry.read_text(encoding="utf-8-sig")
                documents[relative] = text
                total_bytes += size
            except (OSError, UnicodeError) as error:
                omitted.append({"path": relative, "reason": f"unreadable:{type(error).__name__}"})
        metadata: dict[str, Any] = {}
        main_text = documents.get("SKILL.md")
        if main_text is None:
            if not (root / "SKILL.md").exists():
                self._add(findings, "S001", "confirmed", "high", "缺少SKILL.md入口", "目标目录不存在SKILL.md，无法验证元数据。", "SKILL.md", 1, "SKILL.md does not exist", "提供UTF-8入口。", "重新扫描，确认入口和元数据均已检查。")
        else:
            metadata = self._metadata(main_text, findings)
            name = metadata.get("name")
            if directory_name and isinstance(name, str) and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name) and name != directory_name:
                name_line = next((index + 1 for index, content in enumerate(main_text.splitlines()) if content.startswith("name:")), 2)
                self._add(findings, "S006", "confirmed", "medium", "Skill名称与目录名不一致", f"Agent Skills名称约定要求name与父目录一致；入口声明{name}，当前目录为{directory_name}。这项是格式约束，不评价正文架构。", "SKILL.md", name_line, main_text.splitlines()[name_line - 1], "统一技能目录名与name；ZIP临时解包目录不作为已声明的技能名称。", "在名称匹配和不匹配的独立目录中分别扫描，确认只拦截不匹配场景。")
        self._versions(root, documents, metadata, findings)
        referenced_files = self._links(root, documents, findings, omitted)
        self._text_clues(documents, findings)
        for relative, text in documents.items():
            if relative.endswith(".py"):
                self._python(relative, text, findings)
        self._script_cli_contracts(documents, findings)
        for omission in omitted:
            if omission["reason"] in {"read_limit", "symbolic_link_not_followed"} or omission["reason"].startswith("unreadable"):
                self._add(findings, "S109", "pending", "info", "存在未读取的资料", "未读取不代表通过或缺陷。", omission["path"], None, omission["reason"], "确认是否需要将此文件纳入本次审查。", "重新扫描并检查read_files和omitted。")
        coverage = [
            {"area": "structure", "status": "partial" if main_text is None or any(item["reason"] != "outside_default_scope" for item in omitted) else "checked", "detail": "检查入口、根说明及明确资料目录；引用未读取时保留局部覆盖，不执行目标源码或联网验证外链。"},
            {"area": "design_clues", "status": "checked", "detail": "启发式只生成待核查线索，不以缺少关键词或脚本判定功能缺失。"},
            {"area": "runtime", "status": "not_run", "detail": "静态扫描没有启动被审Skill，未测量性能。"},
        ]
        coverage.extend({"area": f"semantic.{area}", "status": "not_run", "detail": description} for area, description in REVIEW_AREAS.items())
        checks = format_checks(metadata, findings, directory_name=directory_name, references=referenced_files, python_files=[path for path in documents if path.endswith(".py")], entry_available=main_text is not None)
        fingerprint = canonical_hash({"files": documents, "omitted": omitted})
        return {"path": str(root), "name": metadata.get("name") if isinstance(metadata.get("name"), str) else None, "declared_version": str(metadata["version"]) if "version" in metadata else None, "fingerprint": fingerprint, "read_files": list(documents), "script_files": scripts, "referenced_files": referenced_files, "omitted": omitted, "metrics": {"files_read": len(documents), "bytes_read": total_bytes, "main_lines": len((main_text or "").splitlines()), "main_characters": len(main_text or "")}, "findings": findings, "coverage": coverage, "standard_checks": checks}

    @staticmethod
    def _entries(root: Path, source_dirs: set[str], omitted: list[dict[str, str]]):
        for directory, directories, filenames in os.walk(root, followlinks=False):
            retained = []
            for name in sorted(directories):
                child = Path(directory) / name
                relative = child.relative_to(root)
                if name in IGNORED or name.startswith(".venv") or name.endswith(".egg-info"):
                    continue
                if child.is_symlink():
                    omitted.append({"path": relative.as_posix(), "reason": "symbolic_link_not_followed"})
                elif len(relative.parts) == 1 and name not in source_dirs:
                    omitted.append({"path": relative.as_posix() + "/", "reason": "outside_default_scope"})
                else:
                    retained.append(name)
            directories[:] = retained
            for name in sorted(filenames):
                yield Path(directory) / name

    @staticmethod
    def _add(findings: list[dict[str, Any]], rule: str, category: str, severity: str, title: str, explanation: str, path: str, line: int | None, excerpt: str, recommendation: str, verification: str) -> None:
        identifier = f"{rule}-{canonical_hash([path, line, excerpt])[:10]}"
        if any(finding["id"] == identifier for finding in findings):
            return
        findings.append({"id": identifier, "rule_id": rule, "module": "static", "category": category, "severity": severity, "title": title, "explanation": explanation, "evidence": [{"path": path, "line": line, "excerpt": excerpt[:700], "source": "static"}], "recommendation": recommendation, "verification": verification, "performance_measured": False, "related_ids": [], "review_state": "unreviewed", "reviewer_note": None})

    def _metadata(self, text: str, findings: list[dict[str, Any]]) -> dict[str, Any]:
        lines = text.splitlines()
        if not lines or lines[0].strip() != "---":
            self._add(findings, "S001", "confirmed", "high", "缺少YAML front matter", "SKILL.md必须以独立的---元数据块开头。", "SKILL.md", 1, lines[0] if lines else "empty file", "增加name与description元数据。", "验证合法多行描述仍可解析。")
            return {}
        end = next((index for index in range(1, len(lines)) if lines[index].strip() == "---"), None)
        if end is None:
            self._add(findings, "S001", "confirmed", "high", "YAML元数据未闭合", "没有结束分隔符。", "SKILL.md", 1, "---", "补全结束分隔符并检查YAML。", "重新执行静态扫描。")
            return {}
        try:
            metadata = parse_yaml("\n".join(lines[1:end]))
            if not isinstance(metadata, dict):
                raise AuditError("Front matter must be a mapping")
        except AuditError as error:
            self._add(findings, "S001", "confirmed", "high", "YAML元数据无效", str(error), "SKILL.md", 2, "\n".join(lines[1:min(end, 5)]), "修复解析错误或重复字段。", "使用正式YAML解析器复验。")
            return {}
        for field in ["name", "description"]:
            value = metadata.get(field)
            valid = isinstance(value, str) and bool(value.strip())
            if field == "name" and valid:
                valid = bool(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", value)) and len(value) <= 64
            if field == "description" and valid:
                valid = len(value) <= 1024
            if not valid:
                line = next((index + 1 for index, content in enumerate(lines[:end]) if content.startswith(field + ":")), 2)
                self._add(findings, "S002", "confirmed", "medium", f"{field}不符合元数据约定", "name需为1–64字符小写字母/数字/单连字符；description需为1–1024字符非空文本。这是本工具的Agent Skills兼容配置，不评价描述业务质量。", "SKILL.md", line, f"{field}: {'<missing>' if value is None else str(value)[:100]}", "按目标宿主规范修正元数据，必要时明确平台差异。", "重扫元数据，并由宿主确认触发行为。")
        optional = {
            "compatibility": lambda value: isinstance(value, str) and bool(value.strip()) and len(value) <= 500,
            "metadata": lambda value: isinstance(value, dict) and all(isinstance(key, str) and isinstance(item, str) for key, item in value.items()),
            "allowed-tools": lambda value: isinstance(value, str),
        }
        for field, check in optional.items():
            if field in metadata and not check(metadata[field]):
                line = next((index + 1 for index, content in enumerate(lines[:end]) if content.startswith(field + ":")), 2)
                self._add(findings, "S002", "confirmed", "medium", f"{field}不符合可选字段约定", "可选字段可以省略；提供时compatibility为1–500字符文本、metadata为字符串映射、allowed-tools为文本。平台扩展需另行说明。", "SKILL.md", line, lines[line - 1], "按已选格式规范修正类型，不为通过校验删除实际依赖说明。", "分别测试缺省、合法和错误类型；可选不等于必填。")
        return metadata

    def _versions(self, root: Path, documents: dict[str, str], metadata: dict, findings: list[dict[str, Any]]) -> None:
        version = metadata.get("version")
        nested = metadata.get("metadata")
        if version is None and isinstance(nested, dict):
            version = nested.get("version")
        if version is None:
            return
        for filename in ["package.json", "_meta.json", "pyproject.toml"]:
            if filename not in documents:
                continue
            try:
                if filename.endswith(".toml"):
                    import tomllib

                    package_version = tomllib.loads(documents[filename]).get("project", {}).get("version")
                else:
                    package_version = read_data(root / filename).get("version")
                if package_version is not None and str(package_version) != str(version):
                    self._add(findings, "S004", "confirmed", "medium", "包与Skill声明版本不一致", f"Skill声明{version}，{filename}声明{package_version}。", filename, 1, str(package_version), "统一版本或明确不同组件版本的含义。", "重扫并检查发布物版本。")
            except (AuditError, ValueError, AttributeError) as error:
                self._add(findings, "S001", "confirmed", "medium", "包元数据不可解析", str(error), filename, 1, "Invalid package metadata", "修正包元数据。", "重新扫描。")

    def _links(self, root: Path, documents: dict[str, str], findings: list[dict[str, Any]], omitted: list[dict[str, str]]) -> list[dict[str, Any]]:
        references = []
        for relative, text in documents.items():
            if not relative.endswith(".md"):
                continue
            candidates = []
            source_lines = text.splitlines()
            for token in MARKDOWN.parse(text):
                if token.children:
                    for child in token.children:
                        if child.type in {"link_open", "image"}:
                            destination = child.attrGet("href") if child.type == "link_open" else child.attrGet("src")
                            if destination:
                                line = next((index + 1 for index in range(*token.map) if destination in source_lines[index]), token.map[0] + 1) if token.map else 1
                                candidates.append((destination, line, False))
            for index, content in enumerate(text.splitlines(), start=1):
                for match in re.finditer(r"`((?:scripts|references|templates|prompts|schemas|ontologies)/[^`\s<>*{}]+)`", content):
                    candidates.append((match.group(1), index, True))
            for destination, line, code_path in dict.fromkeys(candidates):
                parsed = urlsplit(destination)
                if parsed.scheme or parsed.netloc or not parsed.path:
                    continue
                local = unquote(parsed.path).replace("\\", "/")
                if "{" in local or "<" in local:
                    continue
                candidate = (root / relative).parent / local
                if code_path and not candidate.exists():
                    candidate = root / local
                resolved = candidate.resolve()
                if not resolved.is_relative_to(root):
                    references.append({"source": relative, "line": line, "target": destination, "status": "external"})
                    self._add(findings, "S109", "pending", "info", "引用超出Skill根目录", "外部依赖可能由宿主管理，本次没有跟随读取。", relative, line, destination, "明确依赖安装与可用范围。", "在实际宿主验证外部依赖。")
                elif not candidate.exists():
                    references.append({"source": relative, "line": line, "target": resolved.relative_to(root).as_posix(), "status": "missing"})
                    self._add(findings, "S003", "confirmed", "medium", "本地引用缺失", "Markdown链接或明确资源路径不存在。", relative, line, destination, "补齐文件或修正相对路径。", "重新扫描并打开对应资源。")
                else:
                    target = resolved.relative_to(root).as_posix()
                    status = "read" if target in documents else "unread"
                    references.append({"source": relative, "line": line, "target": target, "status": status})
                    if status == "unread" and candidate.is_file():
                        if not any(item["path"] == target for item in omitted):
                            omitted.append({"path": target, "reason": "referenced_not_read"})
                        self._add(findings, "S109", "pending", "info", "引用资料存在但内容未读取", "当前只确认文件存在，未检查其规则或实现内容。", relative, line, destination, "明确纳入该文件所在目录并重新准备审查。", "确认referenced_files状态为read，语义评审包含该快照。")
        return references

    def _text_clues(self, documents: dict[str, str], findings: list[dict[str, Any]]) -> None:
        main = documents.get("SKILL.md", "")
        if len(main.splitlines()) > 500 or len(main) > 24_000:
            self._add(findings, "S101", "pending", "low", "主入口加载量需要核实", "字符/行数不是token或性能测量，长文档可能合理。", "SKILL.md", 1, f"{len(main.splitlines())} lines; {len(main)} characters", "核对高频规则与按需资料边界，不盲目删减业务约束。", "运行相同任务比较实际输入token、质量和耗时。")
        repeated: dict[str, list[tuple[str, int]]] = defaultdict(list)
        patterns = [
            ("S103", r"(?:读取|加载|read|load).{0,16}?(?:全部|所有|all).{0,16}?(?:文档|文件|参考|files|documents|references)", "加载策略需核实", "确认是否无条件加载；若是局部任务，检查按需加载是否可保持质量。"),
            ("S104", r"(?:无限重试|一直重试|直到成功|反复重试|retry forever|retry until success)", "重试退出条件需核实", "区分可恢复错误与授权/配置错误，明确次数或人工出口。"),
            ("S105", r"(?:无需|不必|不要|跳过|skip|without).{0,10}(?:验证|校验|验收|verification|validation)", "验收豁免需核实", "核对是否仅豁免重复校验，业务完成仍需实际证据。"),
        ]
        credential = re.compile(r"(?i)(?:api[_-]?key|secret|password|token)\s*[:=]\s*['\"]([A-Za-z0-9_+/=-]{16,})['\"]")
        absolute_path = re.compile(r"(?:[A-Za-z]:[\\/](?:Users|home)[\\/][^\s`]+|/home/[a-zA-Z0-9_-]+/[^\s`]+)")
        for relative, text in documents.items():
            fenced = False
            for line, content in enumerate(text.splitlines(), start=1):
                stripped = content.strip()
                if stripped.startswith(("```", "~~~")):
                    fenced = not fenced
                    continue
                if credential.search(content):
                    self._add(findings, "S107", "risk", "high", "可能存在硬编码敏感值", "命中形似凭据的赋值；报告不回显敏感值。示例或假值仍需人工核实。", relative, line, "[redacted credential-like assignment]", "移除真实凭据并改用环境变量；若为样例明确标识。", "检查发布物与真实身份配置；不要把新凭据写入报告。")
                if absolute_path.search(content):
                    self._add(findings, "S107", "risk", "low", "存在用户目录绑定路径", "可能是说明样例，也可能影响跨环境复用；没有执行验证。", relative, line, absolute_path.sub("[user-path]", content), "确认入口使用可配置路径。", "在不同测试目录运行相应用例。")
                if fenced or not relative.endswith((".md", ".txt")) or stripped.startswith("#"):
                    continue
                for rule, pattern, title, action in patterns:
                    if self._instruction_clue(rule, pattern, content):
                        self._add(findings, rule, "pending", "low", title, "这是字面线索，需结合前后条件和真实业务约束确认，不作为已证实设计问题或提速收益。", relative, line, stripped, action, "结合五模块语义审查并添加相应正常/反例测试。")
                if 40 <= len(stripped) <= 400 and re.search(r"必须|不得|应当|must|shall", stripped, re.IGNORECASE):
                    repeated[stripped].append((relative, line))
        for sentence, locations in repeated.items():
            if len({location[0] for location in locations}) > 1:
                relative, line = locations[0]
                self._add(findings, "S102", "pending", "low", "相同约束出现在多个文件", "重复可能用于独立阅读或安全约束，不代表冲突。位置：" + ", ".join(f"{path}:{number}" for path, number in locations), relative, line, sentence, "核对维护一致性与加载关系，必要时设置唯一权威定义。", "检查各入口独立使用时仍能正确执行。")

    @staticmethod
    def _instruction_clue(rule: str, pattern: str, content: str) -> bool:
        for clause in re.split(r"[。！？；;!?]|\.(?:\s|$)", content):
            for match in re.finditer(pattern, clause, re.IGNORECASE):
                prefix = clause[:match.start()]
                negated = re.search(r"(?:禁止|严禁|不得|不要|不能|不可|不应当?|避免|无需|不必|do not|must not|never|not|avoid)\s*[‘’“”\"']?\s*$", prefix, re.IGNORECASE)
                preserved_validation = rule == "S105" and re.search(r"(?:不得|不要|禁止|严禁|不可|不能|不应当?)\s*跳过|(?:do not|must not|never)\s+skip|without\s+skipping", match.group(), re.IGNORECASE)
                if not negated and not preserved_validation:
                    return True
        return False

    def _python(self, relative: str, text: str, findings: list[dict[str, Any]]) -> None:
        try:
            tree = ast.parse(text, filename=relative)
        except SyntaxError as error:
            self._add(findings, "S005", "confirmed", "high", "Python源码存在语法错误", str(error.msg), relative, error.lineno, (error.text or "").strip(), "修复语法错误，不通过执行业务代码验证。", "用当前解释器解析并运行相应测试。")
            return
        lines = text.splitlines()
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                name = ast.unparse(node.func)
                unsafe = name in {"eval", "exec", "os.system", "pickle.loads", "pickle.load"}
                unsafe = unsafe or name.startswith("subprocess.") and any(keyword.arg == "shell" and isinstance(keyword.value, ast.Constant) and keyword.value.value is True for keyword in node.keywords)
                if unsafe:
                    self._add(findings, "S106", "risk", "medium", "脚本含需审查的动态执行操作", "静态定位调用点，不判断外部输入可达性或实际漏洞。", relative, node.lineno, lines[node.lineno - 1].strip(), "核查调用参数来源，优先使用结构化参数和安全解析。", "添加非可信输入反例并验证授权范围。")
            elif isinstance(node, ast.ExceptHandler) and node.body and all(isinstance(statement, ast.Pass) for statement in node.body):
                self._add(findings, "S108", "risk", "medium", "异常分支只执行pass", "异常可能被有意忽略，也可能掩盖交付失败；需要核实调用方是否能观察失败。", relative, node.lineno, lines[node.lineno - 1].strip(), "明确可忽略异常类型，必要时记录或返回失败状态。", "注入对应失败，确认不会报告错误的成功。")

    def _script_cli_contracts(self, documents: dict[str, str], findings: list[dict[str, Any]]) -> None:
        known_flags: dict[str, set[str]] = {}
        for relative, text in documents.items():
            if not (relative.startswith("scripts/") and relative.endswith(".py")):
                continue
            try:
                tree = ast.parse(text, filename=relative)
            except SyntaxError:
                continue
            has_parser = False
            has_parse_args = False
            dynamic = False
            flags = {"--help"}
            for node in ast.walk(tree):
                if isinstance(node, ast.Call):
                    func_name = ast.unparse(node.func)
                    if func_name.endswith("ArgumentParser"):
                        has_parser = True
                        if any(keyword.arg == "parents" for keyword in node.keywords):
                            dynamic = True
                    elif func_name.endswith(("parse_known_args", "add_subparsers")):
                        dynamic = True
                    elif func_name.endswith("parse_args"):
                        has_parse_args = True
                    elif func_name.endswith("add_argument"):
                        if any(isinstance(arg, ast.Starred) for arg in node.args):
                            dynamic = True
                            continue
                        for arg in node.args:
                            if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                                if arg.value.startswith("--"):
                                    flags.add(arg.value.split("=", 1)[0])
                            else:
                                dynamic = True
            if has_parser and has_parse_args and not dynamic:
                known_flags[relative] = flags
        if not known_flags:
            return
        invocation = re.compile(r"(?:python3?|py)\s+[^\r\n`]*?(scripts/[A-Za-z0-9_.-]+\.py)\b([^\r\n`]*)", re.IGNORECASE)
        negated = re.compile(r"(?:不存在|禁止|严禁|不得|不要|不能|不可|不应当?|避免|do not|must not|never|non-existent|unsupported)", re.IGNORECASE)
        for relative, text in documents.items():
            if not relative.endswith((".md", ".txt")):
                continue
            for line_number, content in enumerate(text.splitlines(), start=1):
                if negated.search(content):
                    continue
                for match in invocation.finditer(content):
                    script_path, tail = match.group(1), match.group(2)
                    if script_path not in known_flags:
                        continue
                    cleaned_tail = re.sub(r"<[^>]+>", "", tail)
                    for flag_match in re.finditer(r"(?<!\w)(--[a-zA-Z0-9][a-zA-Z0-9_-]*)", cleaned_tail):
                        flag = flag_match.group(1)
                        if flag not in known_flags[script_path]:
                            allowed = "、".join(sorted(known_flags[script_path]))
                            self._add(
                                findings,
                                "S007",
                                "confirmed",
                                "medium",
                                "文档命令参数与脚本定义不一致",
                                f"文档调用 {script_path} 使用了未定义参数 {flag}；该脚本当前解析的长参数为：{allowed}。",
                                relative,
                                line_number,
                                content.strip(),
                                "对齐文档中的命令行示例与脚本argparse参数定义，避免Agent按文档调用时报错退出。",
                                "使用文档示例中的命令参数运行脚本--help或参数解析测试，确认参数可被识别。",
                            )


def discover_skills(directory: Path, *, recursive: bool = False) -> list[Path]:
    root = directory.resolve()
    if not root.is_dir():
        raise AuditError(f"Scan directory does not exist: {root}")
    if (root / "SKILL.md").is_file():
        return [root]
    candidates = root.rglob("SKILL.md") if recursive else root.glob("*/SKILL.md")
    return sorted({candidate.parent for candidate in candidates if not candidate.is_symlink() and not any(part in IGNORED for part in candidate.relative_to(root).parts)})