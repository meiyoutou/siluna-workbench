"""Stable rule identifiers; detection and evidence level are separate."""

RULES = [
    {"id": "S001", "title": "入口或元数据格式错误", "level": "confirmed", "scope": "SKILL.md / YAML"},
    {"id": "S002", "title": "必要元数据不符合约定", "level": "confirmed", "scope": "name / description"},
    {"id": "S003", "title": "本地引用无法解析", "level": "confirmed", "scope": "Markdown链接与资源路径"},
    {"id": "S004", "title": "声明版本不一致", "level": "confirmed", "scope": "SKILL与包元数据"},
    {"id": "S005", "title": "Python脚本存在语法错误", "level": "confirmed", "scope": "scripts中的Python源码"},
    {"id": "S006", "title": "Skill名称与目录名不一致", "level": "confirmed", "scope": "SKILL.md与父目录"},
    {"id": "S007", "title": "文档命令参数与脚本定义不一致", "level": "confirmed", "scope": "Markdown命令示例与scripts参数"},
    {"id": "S101", "title": "主入口加载量较大", "level": "pending", "scope": "加载策略"},
    {"id": "S102", "title": "跨文件重复约束", "level": "pending", "scope": "信息维护与加载"},
    {"id": "S103", "title": "可能要求无差别加载", "level": "pending", "scope": "资料读取范围"},
    {"id": "S104", "title": "重试或等待边界需核实", "level": "pending", "scope": "流程与恢复"},
    {"id": "S105", "title": "可能绕过业务验收", "level": "pending", "scope": "交付验证"},
    {"id": "S106", "title": "高影响脚本操作需复核", "level": "risk", "scope": "shell / eval / deserialization"},
    {"id": "S107", "title": "可能包含凭据或环境绑定", "level": "risk", "scope": "敏感信息 / 可迁移性"},
    {"id": "S108", "title": "异常被静默忽略", "level": "risk", "scope": "Python异常处理"},
    {"id": "S109", "title": "引用或读取范围未覆盖", "level": "pending", "scope": "外部路径 / 限额 / 符号链接"},
    {"id": "M001", "title": "语义设计审查", "level": "risk", "scope": "五模块上下文审查"},
    {"id": "R001", "title": "业务断言失败", "level": "confirmed", "scope": "实际用例"},
    {"id": "R002", "title": "执行或判定错误", "level": "confirmed", "scope": "运行异常 / 环境 / 缺证据"},
    {"id": "R101", "title": "同范围资料重复读取", "level": "risk", "scope": "有版本/范围/选择器的读取事件"},
    {"id": "R102", "title": "相同配置错误重复请求", "level": "risk", "scope": "授权 / 参数 / 配置失败"},
    {"id": "R103", "title": "原长任务未决时重提交", "level": "risk", "scope": "带任务身份的submit/status事件"},
]

REVIEW_AREAS = {
    "routing": "规范与路由：触发条件、非适用范围、单体/协作职责、元数据与正文一致性",
    "information": "信息与加载：输入来源、按需引用、原文保真、重复读取与上下文成本",
    "workflow": "流程与协作：声明/定义/示例一致，分支出口、工具前置条件与交接",
    "delivery": "工具数据与交付：实际输入输出、契约/调用链、权限与产物验收",
    "recovery": "状态恢复与验收：失败/未知状态、重试边界、真实完成与复验",
}