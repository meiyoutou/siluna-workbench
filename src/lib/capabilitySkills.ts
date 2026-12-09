import type { Skill, SkillSlot, SkillSlotValue } from '../types'
import { calculateImageSize, type SizeTier } from './size'
import { loadSkillKit, type SkillKitEntry, type SkillKitInput } from './skillKit'

const COVER_COLORS = [
  '#E8DCC8', '#D9E2D2', '#D8E0EA', '#E7D9DF', '#E3DDCF', '#D5E3DF',
  '#E9DCCB', '#DAD8E8', '#DCE5D8', '#E8D8D3', '#D7E1E7', '#E4DFD2',
]

/** 统一规范化技能分类展示名：去除内置 A–H 前缀，将空值或「我的」统一展示为「自定义」 */
export function formatSkillCategory(raw: string | undefined): string {
  const trimmed = raw?.trim() || ''
  const stripped = trimmed.replace(/^[A-Ha-h][\s.、]*\s*/, '').trim()
  if (!stripped || stripped === '我的') return '自定义'
  return stripped
}

export function skillCoverColor(id: string) {
  let hash = 0
  for (let index = 0; index < id.length; index++) hash = (hash * 31 + id.charCodeAt(index)) >>> 0
  return COVER_COLORS[hash % COVER_COLORS.length]
}

function isMultiImageInput(input: SkillKitInput) {
  return input.type === 'image' && /images|assets/i.test(input.k)
}

function isRatioOrSizeSlot(key: string, label: string) {
  return /^(ratio|aspect_ratio|size|dimension)$/i.test(key) || /画幅|比例|尺寸/.test(label)
}

function toSlot(input: SkillKitInput): SkillSlot {
  const type = input.type === 'image'
    ? (isMultiImageInput(input) ? 'multi-image' : 'image')
    : input.type
  const isAspect = type === 'enum' && isRatioOrSizeSlot(input.k, input.label)
  const options = isAspect && input.options
    ? ['自动', ...input.options.filter((opt) => opt !== '自动' && opt.toLowerCase() !== 'auto')]
    : input.options
  return {
    key: input.k,
    label: input.label,
    type,
    options,
    required: Boolean(input.required && input.type !== 'image'),
    defaultValue: type === 'multi'
      ? (input.options?.[0] ? [input.options[0]] : [])
      : type === 'multi-image'
        ? []
        : type === 'bool'
          ? false
          : type === 'enum'
            ? (isAspect ? '自动' : (input.options?.[0] ?? ''))
            : '',
  }
}

export function toCapabilitySkill(entry: SkillKitEntry): Skill {
  const id = `builtin:${entry.key}`
  const imageInputs = entry.skill.inputs.filter((input) => input.type === 'image')
  return {
    id,
    name: entry.skill.name,
    description: entry.skill.purpose ?? `${entry.skill.category}技能`,
    category: entry.skill.category,
    tags: [],
    coverColor: skillCoverColor(id),
    basePrompt: entry.prompt.trim(),
    ...(entry.skill.locks?.length ? { locks: entry.skill.locks } : {}),
    ...(entry.skill.negativePrompt ? { negativePrompt: entry.skill.negativePrompt } : {}),
    slots: entry.skill.inputs.map(toSlot),
    requiredImages: imageInputs.length
      ? imageInputs.map((input) => ({
          slotKey: input.k,
          min: input.required ? 1 : 0,
          max: isMultiImageInput(input) ? 6 : 1,
        }))
      : undefined,
    source: 'builtin',
    kind: 'capability',
    sourceId: id,
    version: 1,
    createdAt: 0,
    updatedAt: 0,
  }
}

export async function loadBuiltinSkills(): Promise<Skill[]> {
  const kit = await loadSkillKit()
  return kit.skills.map(toCapabilitySkill)
}

export function defaultSkillValues(skill: Skill): Record<string, SkillSlotValue> {
  return Object.fromEntries(skill.slots.map((slot) => [slot.key, slot.defaultValue ?? (slot.type === 'multi' || slot.type === 'multi-image' ? [] : '')]))
}

function hasValue(value: SkillSlotValue | undefined): boolean {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  return Boolean(String(value ?? '').trim())
}

export function validateSkillValues(skill: Skill, values: Record<string, SkillSlotValue>): string[] {
  const errors: string[] = []
  for (const slot of skill.slots) {
    if (!slot.required) continue
    if (!hasValue(values[slot.key])) {
      errors.push(
        slot.type === 'image' || slot.type === 'multi-image'
          ? `请上传「${slot.label}」`
          : `请填写「${slot.label}」`,
      )
    }
  }
  return errors
}

function getSlotImageIds(value: SkillSlotValue | undefined): string[] {
  if (Array.isArray(value)) return value.filter(Boolean)
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  return []
}

function displayValue(slot: SkillSlot, value: SkillSlotValue | undefined): string {
  if (slot.type === 'bool') return value ? '是' : '否'
  if (slot.type === 'image' || slot.type === 'multi-image') return hasValue(value) ? '已附参考图' : ''
  if (Array.isArray(value)) return value.join('、')
  return String(value ?? '').trim()
}

/** 技能基座里的 {{key}} / {key} / {{label}} / {label} 用本次输入或槽位默认值展开，并记录已内嵌的槽位 key */
function fillBasePrompt(
  skill: Skill,
  values: Record<string, SkillSlotValue>,
): { text: string; inlinedKeys: Set<string> } {
  let prompt = skill.basePrompt
  const inlinedKeys = new Set<string>()
  for (const slot of skill.slots) {
    const value = displayValue(slot, values[slot.key] ?? slot.defaultValue)
    const tokens = [`{{${slot.key}}}`, `{${slot.key}}`]
    if (slot.label && slot.label !== slot.key) {
      tokens.push(`{{${slot.label}}}`, `{${slot.label}}`)
    }
    if (tokens.some((token) => prompt.includes(token))) {
      if (slot.type !== 'image' && slot.type !== 'multi-image') {
        inlinedKeys.add(slot.key)
      }
      for (const token of tokens) {
        prompt = prompt.split(token).join(value)
      }
    }
  }
  prompt = prompt
    .replace(/参考空间尺度约\s*㎡[，,、]?\s*/g, '')
    .replace(/[，,、；;]\s*[^，,。；;\n（）()]{1,18}[：:]\s*(?=[，,。；;\n（）()]|$)/g, '')
    .replace(/([。！？\n]|^)(?:\s*[^，,。；;\n（）()]{1,18}[：:]\s*[。；;，,、]?)+/g, '$1')
    .replace(/[（(]\s*[，,、；;]?\s*[）)]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
  return { text: prompt.trim(), inlinedKeys }
}

/** 合并顺序：技能基座（先展开占位符） → 未内嵌的本次输入槽位 → 负向约束 → 用户补充；用户文字永远在最后 */
export function composeSkillPrompt(skill: Skill, values: Record<string, SkillSlotValue>, userPrompt: string): string {
  const { text: baseText, inlinedKeys } = fillBasePrompt(skill, values)
  const totalAttachedImages = skill.slots
    .filter((slot) => slot.type === 'image' || slot.type === 'multi-image')
    .reduce((sum, slot) => sum + getSlotImageIds(values[slot.key]).length, 0)
  let imageCursor = 0

  const lines = skill.slots
    .map((slot) => {
      if (slot.type === 'image' || slot.type === 'multi-image') {
        const ids = getSlotImageIds(values[slot.key])
        if (!ids.length) return ''
        if (totalAttachedImages <= 1) {
          imageCursor += ids.length
          return `- ${slot.label}（${slot.key}）：已附参考图`
        }
        const refs = ids.map(() => `@图${++imageCursor}`).join('、')
        return `- ${slot.label}（${slot.key}）：已附参考图（对应 ${refs}）`
      }
      if (inlinedKeys.has(slot.key)) return ''
      const value = displayValue(slot, values[slot.key])
      return value ? `- ${slot.label}（${slot.key}）：${value}` : ''
    })
    .filter(Boolean)
  const parts = [baseText]
  if (lines.length) parts.push(`【本次输入】\n${lines.join('\n')}`)
  const locks = (skill.locks ?? []).map((item) => item.trim()).filter(Boolean)
  if (locks.length) {
    parts.push(`【锁定约束】\n${locks.map((item) => `- ${item}`).join('\n')}`)
  }
  const negative = skill.negativePrompt?.trim()
  if (negative) parts.push(`【负向约束（避免出现）】\n${negative}`)
  const user = userPrompt.trim()
  if (user) parts.push(`【用户补充】\n${user}`)
  return parts.join('\n\n')
}

/** 清理槽位中已不在当前底栏 inputImages 里的失效图片 ID，防止连续生图时虚报“已附参考图” */
export function pruneDetachedSkillImages(
  skill: Skill,
  values: Record<string, SkillSlotValue>,
  activeImageIds: Iterable<string>,
): Record<string, SkillSlotValue> {
  const validSet = new Set(activeImageIds)
  const next: Record<string, SkillSlotValue> = { ...values }
  for (const slot of skill.slots) {
    if (slot.type !== 'image' && slot.type !== 'multi-image') continue
    const ids = getSlotImageIds(values[slot.key]).filter((id) => validSet.has(id))
    next[slot.key] = ids
  }
  return next
}

function mapRatioTokenToSize(token: string): string | undefined {
  const text = token.trim().toLowerCase()
  if (!text) return undefined
  if (text === 'auto' || text === '自动') return 'auto'
  const resMatch = text.match(/\b(\d{3,4})\s*[x×]\s*(\d{3,4})\b/)
  if (resMatch) return `${resMatch[1]}x${resMatch[2]}`
  const tierRatioMatch = text.match(/\b(1k|2k|4k)\s+(\d+(?:\.\d+)?:\d+(?:\.\d+)?)\b/)
  if (tierRatioMatch) {
    const calculated = calculateImageSize(tierRatioMatch[1].toUpperCase() as SizeTier, tierRatioMatch[2])
    if (calculated) return calculated
  }
  if (/^(1024x1024|1536x1024|1024x1536|auto)$/.test(text)) return text
  if (text.includes('1:1') || text.includes('方图') || text.includes('正方形')) {
    return '1024x1024'
  }
  if (
    text.includes('16:9') ||
    text.includes('4:3') ||
    text.includes('3:2') ||
    text.includes('21:9') ||
    text.includes('横版') ||
    text.includes('横图') ||
    text.includes('左右并排')
  ) {
    return '1536x1024'
  }
  if (
    text.includes('9:16') ||
    text.includes('3:4') ||
    text.includes('2:3') ||
    text.includes('4:5') ||
    text.includes('竖版') ||
    text.includes('竖图') ||
    text.includes('上下对比')
  ) {
    return '1024x1536'
  }
  return undefined
}

/** 从技能槽位（ratio / ratios / size / layout）解析应同步到工作台的尺寸与张数参数 */
export function resolveSkillParamPatch(
  skill: Skill,
  values: Record<string, SkillSlotValue>,
): { size?: string; count?: number } {
  const patch: { size?: string; count?: number } = {}
  if (skill.params?.size) patch.size = skill.params.size
  if (typeof skill.params?.n === 'number' && skill.params.n > 0) {
    patch.count = skill.params.n
  }

  const ratioCandidates = ['ratio', 'ratios', 'size', 'layout', 'aspect_ratio']
  for (const key of ratioCandidates) {
    const raw = values[key] ?? skill.slots.find((slot) => slot.key === key)?.defaultValue
    const token = Array.isArray(raw) ? (raw[0] ?? '') : typeof raw === 'string' ? raw : ''
    const mapped = mapRatioTokenToSize(token)
    if (mapped) {
      patch.size = mapped
      break
    }
  }
  return patch
}

/** 图片槽里的 imageId，用于保留封面/参考图资源 */
export function skillSlotImageIds(skill: Skill, values: Record<string, SkillSlotValue>): string[] {
  return skill.slots
    .filter((slot) => slot.type === 'image' || slot.type === 'multi-image')
    .flatMap((slot) => {
      const value = values[slot.key]
      return Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
    })
}

/** 从含 {key} 或 {{key}} 的提示词模板中提取可变文本参数槽 */
export function extractSlotsFromPromptTemplate(template: string): SkillSlot[] {
  const matches = template.match(/\{\{?([^}\r\n]+)\}?\}/g) || []
  const seen = new Set<string>()
  const slots: SkillSlot[] = []
  for (const raw of matches) {
    const key = raw.replace(/^\{\{?|\}?\}$/g, '').trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    slots.push({
      key,
      label: key,
      type: 'text',
      defaultValue: key,
    })
    if (slots.length >= 12) break
  }
  return slots
}

