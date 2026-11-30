/**
 * 通用「一键复制给外部 AI 生成结构化技能 + JSON 自动解析器」模板 (`ai-skill-generator.ts`)
 *
 * 适用场景：
 * 在技能中心/工作台「新建技能」弹窗中，仅展示一个轻量图标按钮（「复制 AI 生成提示词」+「从剪贴板解析填入」），
 * 让用户将此提示词发给任意 AI（ChatGPT / Claude / DeepSeek / 豆包 / Kimi）：
 * - 模式 A：如果用户与 AI 已有上下文讨论，AI 直接总结上下文并输出带 `{变量名}` 槽位的技能 JSON；
 * - 模式 B：如果是新对话，AI 先向用户提问 2~3 个关键问题，确认后再输出标准技能 JSON。
 */

export const AI_SKILL_GENERATOR_PROMPT = `你是一位专业的 AI 技能（Skill）架构师。请帮我创建一个可复用的结构化生图/创作技能模板。

请先判断我们当前的对话状态，并按以下两种模式之一执行：

【模式 A：直接总结当前上下文】
如果我们在上文中已经讨论过具体的画面风格、创作需求、提示词或工作流，请直接总结上文经验，提炼出固定风格骨架与可变参数槽位（使用 {变量名} 语法，例如 {主体}、{光影氛围}、{材质细节}），立即输出下方的 JSON 代码块。

【模式 B：按规则询问需求】
如果当前是全新对话或需求尚不明确，请先简短询问我需要什么领域的技能（例如：1. 目标场景/用途是什么？2. 希望固定哪些画面风格或构图规范？3. 哪些部分希望留作每次可填写的 {变量槽位}？），待我回答后再输出下方的 JSON 代码块。

无论哪种模式，最终交付技能时请严格输出以下 JSON 格式（用 \`\`\`json 代码块包裹，便于工作台一键解析导入）：

\`\`\`json
{
  "title": "技能名称（4-10字，简明体现风格或用途）",
  "category": "分类名称（如：人物与角色 / 产品与电商 / 空间与场地 / 艺术与插画 / 通用摄影）",
  "description": "一句话说明该技能适用的生图场景与出图特点",
  "promptTemplate": "结构化提示词模板，固定画质与风格描述 + 可变槽位（如：专业的{主体}商业摄影，采用{主材质}材质，{光影风格}照明，8k超高清细节）",
  "negativePrompt": "可选的负面提示词（如：低画质, 模糊, 变形, 水印）"
}
\`\`\``

export interface ParsedAiSkillDraft {
  title: string
  category?: string
  description?: string
  promptTemplate: string
  negativePrompt?: string
}

/**
 * 从外部 AI 返回的文本或代码块中提取并校验技能草稿 JSON
 */
export function tryParseAiGeneratedSkill(rawText: string): ParsedAiSkillDraft | null {
  const trimmed = rawText.trim()
  if (!trimmed) return null

  const candidates: string[] = []
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fencedMatch?.[1]) {
    candidates.push(fencedMatch[1].trim())
  }
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1))
  }

  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate) as Record<string, unknown>
      const title = typeof obj.title === 'string' ? obj.title.trim() : ''
      const promptTemplate =
        typeof obj.promptTemplate === 'string'
          ? obj.promptTemplate.trim()
          : typeof obj.prompt === 'string'
            ? obj.prompt.trim()
            : ''
      if (!title || !promptTemplate) continue

      return {
        title,
        category: typeof obj.category === 'string' ? obj.category.trim() : undefined,
        description: typeof obj.description === 'string' ? obj.description.trim() : undefined,
        promptTemplate,
        negativePrompt:
          typeof obj.negativePrompt === 'string' ? obj.negativePrompt.trim() : undefined,
      }
    } catch {
      // try next candidate
    }
  }
  return null
}
