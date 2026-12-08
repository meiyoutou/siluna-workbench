import type { Skill, SkillSlotValue } from '../types'
import { useCapabilitySkillStore } from './capabilitySkillStore'
import { composeSkillPrompt, defaultSkillValues, loadBuiltinSkills } from './capabilitySkills'
import { buildRegisteredSkillCatalog, type RegisteredSkill } from './skillRegistry'
import { useSkillStore } from './skillStore'

export interface SkillPromptOptimizeResult {
  optimizedPrompt: string
  matchedSkillId: string | null
  matchedSkillName: string
  slotValues: Record<string, SkillSlotValue>
}

const PRIMARY_TEXT_SLOT_KEYS = new Set([
  'subject',
  'main_subject',
  'prompt',
  'scene',
  'content',
  'description',
  'theme',
  'topic',
  'product',
  'character',
  'object',
  'text',
  'title',
])

function scoreSkillAgainstPrompt(skill: RegisteredSkill, prompt: string): number {
  const normalized = prompt.trim().toLowerCase()
  if (!normalized) return 0

  let score = 0
  const name = (skill.name || '').toLowerCase()
  const desc = (skill.description || '').toLowerCase()
  const category = (skill.category || '').toLowerCase()
  const tags = (skill.tags || []).map((t) => t.toLowerCase())

  if (name && normalized.includes(name)) score += 35
  for (const token of name.split(/[\s/·、，,-]+/).filter((t) => t.length >= 2)) {
    if (normalized.includes(token)) score += 14
  }
  for (const tag of tags) {
    const cleanTag = tag.replace(/^desc:/, '').trim()
    if (cleanTag.length >= 2 && normalized.includes(cleanTag)) {
      score += 12
    }
  }
  for (const token of desc.split(/[\s/·、，,。；;-]+/).filter((t) => t.length >= 2)) {
    if (normalized.includes(token)) score += 6
  }
  if (category && normalized.includes(category.replace(/^[a-h][\s.、]*/, ''))) {
    score += 8
  }
  return score
}

function buildSmartVisualEnhancement(
  rawPrompt: string,
  refCount: number,
): { optimizedPrompt: string; skillName: string } {
  const trimmed = rawPrompt.trim()
  // Extract any @图1, @图2 mentions to preserve exact reference bindings
  const refMentions = Array.from(new Set(trimmed.match(/@图\d+/g) ?? []))
  const hasRefContext = refCount > 0 || refMentions.length > 0 || /参考图|原图|这张|照片/.test(trimmed)

  const isPortrait = /人像|人物|少女|少年|女孩|男孩|女人|男人|模特|写真|面部|发型|穿搭|服装|证件照/.test(trimmed)
  const isProduct = /商品|产品|电商|海报|包装|瓶|化妆品|手表|鞋|展示台|白底图|主图/.test(trimmed)
  const isArchitecture = /建筑|室内|空间|客厅|卧室|展厅|庭院|园林|立面|效果图|家装/.test(trimmed)
  const isAnime = /动漫|二次元|插画|手绘|水彩|赛博朋克|奇幻|国风|水墨|原画|厚涂/.test(trimmed)
  const isLogoOrIcon = /图标|logo|徽标|贴纸|透明底|icon|品牌/i.test(trimmed)

  let styleDirective =
    '大师级视觉摄影与光影构图，主体焦点清晰锐利，色彩层次自然通透，光影过渡细腻富有体积感，高动态范围细节丰富'
  let skillName = '大师光影构图优化'

  if (isLogoOrIcon) {
    styleDirective =
      '现代高辨识度品牌图标/视觉符号设计，造型极简凝练、轮廓边缘干净锐利，色彩克制高级，中心构图平衡，材质层次细腻'
    skillName = '品牌图标视觉精修'
  } else if (isPortrait) {
    styleDirective =
      '电影感人像摄影，自然真实肌肤质感与眼神光，柔和立体轮廓布光（伦勃朗光/自然柔光），发丝与织物纹理清晰细腻，景深虚化自然'
    skillName = '电影感人像精修'
  } else if (isProduct) {
    styleDirective =
      '商业级高定产品摄影，专业影棚柔光箱布光，高光与反射边缘干净利落，材质表面微观肌理真实呈现，主体突出、画面纯净高级'
    skillName = '商业产品视觉精修'
  } else if (isArchitecture) {
    styleDirective =
      '建筑与空间大师摄影，严谨透视与几何线条感，自然采光与室内漫反射冷暖层次平衡，材质肌理（石材/木饰面/玻璃）真实细腻'
    skillName = '建筑空间光影精修'
  } else if (isAnime) {
    styleDirective =
      '高完成度艺术插画，极具张力的构图与光影氛围，笔触层次丰富，色彩搭配和谐且富有表现力，细节刻画精致'
    skillName = '艺术插画表现力增强'
  }

  const refDirective = hasRefContext
    ? refMentions.length > 0
      ? `严格遵循参考图（${refMentions.join('、')}）的核心主体特征、结构比例与视觉锚点，在保持参考一致性前提下执行画面生成与调整。`
      : '严格保留参考图的核心主体特征、构图比例与关键细节，确保视觉一致性。'
    : ''

  // Avoid re-optimizing if the prompt already contains our structured markers
  if (trimmed.includes('【画面核心】') || trimmed.includes('【视觉与光影规范】')) {
    return { optimizedPrompt: trimmed, skillName }
  }

  const parts = [`【画面核心】${trimmed}`]
  if (refDirective) {
    parts.push(`【参考一致性】${refDirective}`)
  }
  parts.push(`【视觉与光影规范】${styleDirective}。`)

  return {
    optimizedPrompt: parts.join('\n'),
    skillName,
  }
}

export async function optimizePromptWithSkill(options: {
  rawPrompt: string
  activeSkillId?: string | null
  skillSlotValues?: Record<string, SkillSlotValue>
  referenceImageIds?: string[]
}): Promise<SkillPromptOptimizeResult> {
  const { rawPrompt, activeSkillId, skillSlotValues = {}, referenceImageIds = [] } = options
  const trimmed = rawPrompt.trim()

  const builtinSkills = await loadBuiltinSkills().catch(() => [] as Skill[])
  const capState = useCapabilitySkillStore.getState()
  const promptSkills = useSkillStore.getState().skills
  const catalog = buildRegisteredSkillCatalog({
    promptSkills,
    capabilitySkills: capState.mine,
    builtinSkills,
    overrides: capState.builtinOverrides,
  })

  // 1. If user explicitly selected a skill, apply that skill directly into a clean optimized prompt
  let targetSkill: RegisteredSkill | null = activeSkillId
    ? catalog.find((item) => item.registryId === activeSkillId || item.id === activeSkillId) ?? null
    : null

  // 2. Otherwise find the highest-scoring skill from the catalog if score is strong (>= 18)
  if (!targetSkill && trimmed) {
    let bestScore = 0
    for (const candidate of catalog) {
      const s = scoreSkillAgainstPrompt(candidate, trimmed)
      if (s > bestScore) {
        bestScore = s
        targetSkill = candidate
      }
    }
    if (bestScore < 18) {
      targetSkill = null
    }
  }

  if (targetSkill) {
    const baseValues: Record<string, SkillSlotValue> = {
      ...defaultSkillValues(targetSkill),
      ...skillSlotValues,
    }
    // Bind reference images to any image/multi-image slots if not already set
    if (referenceImageIds.length > 0) {
      for (const slot of targetSkill.slots) {
        if (slot.type === 'multi-image' && (!Array.isArray(baseValues[slot.key]) || (baseValues[slot.key] as string[]).length === 0)) {
          baseValues[slot.key] = [...referenceImageIds]
        } else if (slot.type === 'image' && !baseValues[slot.key]) {
          baseValues[slot.key] = referenceImageIds[0]
        }
      }
    }
    // Put rawPrompt into the primary text slot if the slot is empty, otherwise pass as userPrompt
    let consumedUserPrompt = false
    if (trimmed) {
      const primarySlot =
        targetSkill.slots.find((s) => s.type === 'text' && PRIMARY_TEXT_SLOT_KEYS.has(s.key.toLowerCase())) ??
        targetSkill.slots.find((s) => s.type === 'text')
      if (primarySlot && !String(baseValues[primarySlot.key] ?? '').trim()) {
        baseValues[primarySlot.key] = trimmed
        consumedUserPrompt = true
      }
    }

    const composed = composeSkillPrompt(
      targetSkill,
      baseValues,
      consumedUserPrompt ? '' : trimmed,
    ).trim()

    return {
      optimizedPrompt: composed || trimmed,
      matchedSkillId: targetSkill.registryId,
      matchedSkillName: targetSkill.name,
      slotValues: baseValues,
    }
  }

  // 3. Fallback: Smart intent-aware visual prompt optimization
  const { optimizedPrompt, skillName } = buildSmartVisualEnhancement(trimmed, referenceImageIds.length)
  return {
    optimizedPrompt,
    matchedSkillId: null,
    matchedSkillName: skillName,
    slotValues: skillSlotValues,
  }
}
