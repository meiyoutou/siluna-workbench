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
  'brief',
  'campaign',
  'target_style',
])

const SKILL_INTENT_KEYWORDS: Record<string, string[]> = {
  'builtin:space.commercial-photo': ['商业空间摄影', '门店摄影', '餐饮空间', '零售门店', '展厅摄影', '酒店公区', '咖啡店空间'],
  'builtin:space.facade': ['建筑外观', '外立面', '建筑效果图', '写字楼外观', '办公楼外观', '鸟瞰效果图', '立面效果图'],
  'builtin:space.landscape': ['景观庭院', '庭院效果图', '园林景观', '酒店景观', '屋顶花园', '住宅庭院', '枯山水'],
  'builtin:space.interior-styling': ['室内软装', '软装方案', '毛坯房', '软装陈设', '全屋软装', '卧室软装', '客厅软装'],
  'builtin:space.lighting': ['灯光时段', '时段变体', '光影时段', '清晨正午黄昏夜晚', '昼夜灯光切换'],
  'builtin:retouch.before-after': ['改造前后', '前后对比', '改造对比', 'before/after', '旧房改造对比'],
  'builtin:retouch.material-swap': ['材质替换', '替换材质', '材质局部替换', '换材质', '地面材质', '墙面材质', '替换成', '换成大理石', '换成木地板'],
  'builtin:product.scene': ['产品场景图', '商品场景', '产品摄影', '展厅台面', '货架场景', '产品摆拍'],
  'builtin:commerce.main-images': ['电商主图', '主图套件', '淘宝主图', '京东主图', '天猫主图', '白底首图', '商品主图'],
  'builtin:commerce.listing': ['跨境', 'listing', 'amazon', '亚马逊', 'shopee', 'tiktok shop', 'temu'],
  'builtin:commerce.detail-page': ['详情页', '详情长图', '商品详情页', '电商详情'],
  'builtin:commerce.promo': ['大促视觉', '双11', '618', '促销主视觉', '会场banner', '大促海报'],
  'builtin:graphic.poster': ['海报设计', '主视觉海报', '活动海报', '音乐节海报', '展览海报', '宣传海报'],
  'builtin:graphic.reference-poster': ['参考图驱动海报', '参考海报排版', '仿版式海报'],
  'builtin:graphic.size-matrix': ['尺寸矩阵', '投放素材', '多尺寸延展', '多比例素材'],
  'builtin:graphic.content-cover': ['内容封面', '小红书封面', '播客封面', '视频封面', '短剧封面', '课程封面'],
  'builtin:graphic.social-cover': ['社媒封面', '公众号首图', '朋友圈封面', '社交封面'],
  'builtin:graphic.proposal-board': ['品牌提案板', '提案板', 'moodboard', '情绪板', '色彩搭配板'],
  'builtin:motion.showcase': ['动态展示', '运镜动画', '循环动图', 'gif', 'mp4动效'],
  'builtin:ui.mobile': ['移动端视觉', 'app界面', '手机ui', '小程序界面', '移动端ui'],
  'builtin:ui.web': ['web视觉', '网页视觉', '官网首屏', 'landing page', '网页ui'],
  'builtin:people.scale-figures': ['配景人物', '人物配景', '点景人物', '加上人物', '植入人物', '添加行人'],
  'builtin:people.character-sheet': ['角色设定', '三视图', 'ip设定', '人设图', '角色三视图', '设定表'],
  'builtin:style.handdrawn': ['手绘咖啡插画', '手绘插画风', '咖啡手绘', '水彩速写插画'],
  'builtin:style.split-abstract': ['对半抽象', '几何色块拼贴', '左右分割抽象'],
  'builtin:style.crayon': ['蜡笔手绘', '油画棒', '蜡笔童趣', '儿童绘本蜡笔'],
  'builtin:style.new-chinese': ['新中式营造', '新中式宋韵', '宋韵美学', '新中式空间', '东方宋氏美学'],
}

/**
 * 从已经过技能模板或智能增强包装的文本中还原用户的原始核心输入，保证多次点击 [AI] 幂等且可无缝切换技能
 */
export function extractCoreUserPrompt(rawPrompt: string): string {
  const trimmed = rawPrompt.trim()
  if (!trimmed) return ''

  // 1. 若包含【用户补充】段落，优先提取最后一段【用户补充】正文
  const supplementMatch = trimmed.match(/【用户补充】\s*\n([\s\S]+)$/)
  if (supplementMatch?.[1]?.trim()) {
    return supplementMatch[1].trim()
  }

  // 2. 若是由智能视觉增强生成的【画面核心】段落，提取第一段核心描述
  const coreHeaderMatch = trimmed.match(/^【画面核心】([^\n]+)/)
  if (coreHeaderMatch?.[1]?.trim()) {
    return coreHeaderMatch[1].trim()
  }

  // 3. 若包含【本次输入】或【负向约束（避免出现）】或【锁定约束】但无【用户补充】，提取首段基座文本
  if (/【(?:本次输入|锁定约束|负向约束（避免出现）|视觉与光影规范)】/.test(trimmed)) {
    const firstBlock = trimmed.split(/\n\s*\n\s*【/)[0]?.trim()
    if (firstBlock) return firstBlock
  }

  return trimmed
}

const ENUM_OPTION_SYNONYMS: Record<string, RegExp> = {
  办公: /写字楼|办公楼|办公室|总部大楼|商务楼|办公空间/,
  住宅: /住宅|公寓|别墅|洋房|小区/,
  商业: /商场|商业综合体|购物中心|商铺|商业街/,
  '文化/展馆': /文化馆|展馆|美术馆|博物馆|艺术中心|展览馆/,
  工业改造: /厂房|工业风|旧改|文创园|loft/i,
  人视: /人视|平视|街景视角|行人视角/,
  鸟瞰: /鸟瞰|航拍|俯瞰|上帝视角|高空视角/,
  仰视: /仰视|仰拍|低角度/,
  街角透视: /街角|转角|十字路口/,
  日景: /日景|白天|晴天|正午|日光/,
  黄昏: /黄昏|傍晚|日落|夕阳|蓝调时刻/,
  夜景: /夜景|夜晚|夜间|夜幕|亮化|夜景灯光/,
  城市街道: /城市街道|街边|市政道路/,
  园区: /园区|产业园|科技园|办公园/,
  自然景观: /自然景观|山林|湖畔|海边|森林|郊野/,
  住宅庭院: /私家花园|别墅庭院|住宅庭院|院子/,
  商业外摆: /外摆|商业外摆|露台外摆/,
  酒店景观: /酒店景观|酒店庭院|度假村|民宿庭院|酒店/,
  屋顶花园: /屋顶花园|露台花园|天台花园/,
  公园节点: /公园节点|口袋公园|市政公园/,
  春: /春季|春天|樱花|春意|新绿/,
  夏: /夏季|夏天|盛夏|绿荫/,
  秋: /秋季|秋天|红叶|银杏|金秋|枫叶/,
  冬: /冬季|冬天|雪景|枯枝|雾凇/,
  淘宝: /淘宝|淘系/,
  天猫: /天猫/,
  京东: /京东|jd\b/i,
  抖音: /抖音|抖店|直播间/,
  自然光: /自然光|自然采光|窗光/,
  棚拍光: /棚拍光|影棚光|柔光箱|棚拍/,
  '16:9': /16\s*[:：]\s*9|横版|横屏|宽屏/,
  '9:16': /9\s*[:：]\s*16|竖版|竖屏/,
  '1:1': /1\s*[:：]\s*1|方图|正方形/,
  '3:4': /3\s*[:：]\s*4|小红书比例/,
  '4:3': /4\s*[:：]\s*3/,
  '3:2': /3\s*[:：]\s*2/,
}

function optionMatchesPrompt(option: string, prompt: string): boolean {
  const cleanOpt = option.trim()
  if (!cleanOpt || cleanOpt === '自动') return false
  const lowerPrompt = prompt.toLowerCase()
  if (lowerPrompt.includes(cleanOpt.toLowerCase())) return true

  const synonymRegex = ENUM_OPTION_SYNONYMS[cleanOpt]
  if (synonymRegex && synonymRegex.test(prompt)) return true

  // 拆分如 "咖啡/餐饮"、"文化/展馆"、"场景（带人）" 的子词进行匹配
  const subParts = cleanOpt
    .split(/[/（()）\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
  for (const part of subParts) {
    if (lowerPrompt.includes(part.toLowerCase())) return true
    const partSyn = ENUM_OPTION_SYNONYMS[part]
    if (partSyn && partSyn.test(prompt)) return true
  }
  return false
}

/**
 * 从自然语言提示词中提取匹配的技能槽位值（enum / multi / bool / number / text），消除默认值与用户意图冲突
 */
export function extractSlotValuesFromPrompt(
  skill: Skill,
  rawPrompt: string,
): Record<string, SkillSlotValue> {
  const prompt = rawPrompt.trim()
  const extracted: Record<string, SkillSlotValue> = {}
  if (!prompt) return extracted

  for (const slot of skill.slots) {
    const key = slot.key.toLowerCase()
    if (slot.type === 'enum' && Array.isArray(slot.options)) {
      const matched = slot.options.find((opt) => opt !== '自动' && optionMatchesPrompt(opt, prompt))
      if (matched) {
        extracted[slot.key] = matched
      }
    } else if (slot.type === 'multi' && Array.isArray(slot.options)) {
      const matchedList = slot.options.filter((opt) => optionMatchesPrompt(opt, prompt))
      if (key === 'views' && /三视图/.test(prompt) && matchedList.length === 0) {
        const standardViews = slot.options.filter((opt) => ['正面', '侧面', '背面'].includes(opt))
        if (standardViews.length > 0) extracted[slot.key] = standardViews
      } else if (matchedList.length > 0) {
        extracted[slot.key] = matchedList
      }
    } else if (slot.type === 'bool') {
      if (key === 'white_bg' || /白底/.test(slot.label)) {
        if (/不要白底|非白底|不白底/.test(prompt)) extracted[slot.key] = false
        else if (/白底|纯白背景|纯白底/.test(prompt)) extracted[slot.key] = true
      } else if (key === 'sheet' || /设定表/.test(slot.label)) {
        if (/不要设定表|不含设定表|无设定表/.test(prompt)) extracted[slot.key] = false
        else if (/设定表|设定卡|色卡/.test(prompt)) extracted[slot.key] = true
      } else if (slot.label && prompt.includes(slot.label)) {
        extracted[slot.key] = !new RegExp(`(?:不要|不含|无|否)${slot.label}`).test(prompt)
      }
    } else if (slot.type === 'number') {
      if (key === 'area' || /面积/.test(slot.label)) {
        const m = prompt.match(/(\d+(?:\.\d+)?)\s*(?:平米|平方米|㎡|平|m2|m²)/i)
        if (m) extracted[slot.key] = Number(m[1])
      } else if (key === 'people_count' || /数量|人数/.test(slot.label)) {
        const m = prompt.match(/(\d+)\s*(?:位|个|名|人)/)
        if (m) extracted[slot.key] = Number(m[1])
      } else if (key === 'duration' || /时长/.test(slot.label)) {
        const m = prompt.match(/(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i)
        if (m) extracted[slot.key] = Number(m[1])
      }
    } else if (slot.type === 'text') {
      if (key === 'keep' || /保留/.test(slot.label)) {
        const m = prompt.match(/(?:保留|不改|留住|不动)\s*([^，,。；;\n]+)/)
        if (m?.[1]?.trim()) extracted[slot.key] = m[1].trim()
      } else if (key === 'material' || /新材质|材质描述/.test(slot.label)) {
        const m = prompt.match(/(?:替换成|换成|改为|改成|采用)\s*([^，,。；;\n]+?)(?:材质)?(?=[，,。；;\n]|$)/)
        if (m?.[1]?.trim()) extracted[slot.key] = m[1].trim()
      } else if (key === 'must_have' || /必备元素/.test(slot.label)) {
        const m = prompt.match(/(?:要有|包含|必备|重点呈现|加入|加上|配置)\s*([^，,。；;\n]+)/)
        if (m?.[1]?.trim()) extracted[slot.key] = m[1].trim()
      } else if (key === 'selling_points' || /卖点/.test(slot.label)) {
        const m = prompt.match(/(?:主打|卖点(?:是|为)?|突出|强调)\s*([^。；;\n]+)/)
        if (m?.[1]?.trim()) extracted[slot.key] = m[1].trim()
      } else if (key === 'title' || key === 'copy' || key === 'copies' || /标题|文案/.test(slot.label)) {
        const quoted = prompt.match(/[“"「『]([^”"」』]+)[”"」』]/)
        const labeled = prompt.match(/(?:主?标题|文案)(?:是|为|[：:])?\s*[“"「『]?([^”"」』，,。；;\n]+)[”"」』]?/)
        if (quoted?.[1]?.trim()) extracted[slot.key] = quoted[1].trim()
        else if (labeled?.[1]?.trim()) extracted[slot.key] = labeled[1].trim()
      } else if (key === 'mood' || /氛围/.test(slot.label)) {
        const m = prompt.match(/([一-龥A-Za-z]{2,8}?)(?:氛围|感|调性)/)
        if (m?.[1]?.trim()) extracted[slot.key] = m[1].trim()
      } else if (key === 'brand_tone' || /调性/.test(slot.label)) {
        const m = prompt.match(/(?:调性|风格)(?:是|为|[：:])?\s*([^，,。；;\n]+)/)
        if (m?.[1]?.trim()) extracted[slot.key] = m[1].trim()
      }
    }
  }

  return extracted
}

function scoreSkillAgainstPrompt(skill: RegisteredSkill, prompt: string): number {
  const normalized = prompt.trim().toLowerCase()
  if (!normalized) return 0

  let score = 0
  const name = (skill.name || '').toLowerCase()
  const desc = (skill.description || '').toLowerCase()
  const category = (skill.category || '').toLowerCase()
  const tags = (skill.tags || []).map((t) => t.toLowerCase())

  if (name && normalized.includes(name)) score += 38
  for (const token of name.split(/[\s/·、，,-]+/).filter((t) => t.length >= 2)) {
    if (normalized.includes(token)) score += 14
  }
  // 针对紧凑中文技能名（如“建筑外观效果图”、“手绘咖啡插画风”）做 2~4 字核心词根匹配
  const cjkName = name.replace(/[^\u4e00-\u9fa5]/g, '')
  if (cjkName.length >= 4) {
    let ngramHits = 0
    for (let i = 0; i <= cjkName.length - 2; i++) {
      const bigram = cjkName.slice(i, i + 2)
      if (!/^(效果图|方案|设计|风格|视觉|套件)$/.test(bigram) && normalized.includes(bigram)) {
        ngramHits++
      }
    }
    score += Math.min(24, ngramHits * 8)
  }

  // 针对 27 个内置技能的领域意图词库匹配
  const domainKeywords = SKILL_INTENT_KEYWORDS[skill.registryId] ?? SKILL_INTENT_KEYWORDS[skill.id] ?? []
  for (const kw of domainKeywords) {
    if (normalized.includes(kw.toLowerCase())) {
      score += 22
    }
  }

  // 槽位枚举项命中加分（排除通用比例词）
  let slotOptionHits = 0
  for (const slot of skill.slots ?? []) {
    if ((slot.type === 'enum' || slot.type === 'multi') && Array.isArray(slot.options)) {
      if (/^(ratio|ratios|size)$/i.test(slot.key)) continue
      if (slot.options.some((opt) => opt !== '自动' && optionMatchesPrompt(opt, prompt))) {
        slotOptionHits++
      }
    }
  }
  score += Math.min(18, slotOptionHits * 6)

  for (const tag of tags) {
    const cleanTag = tag.replace(/^desc:/, '').trim()
    if (cleanTag.length >= 2 && normalized.includes(cleanTag)) {
      score += 12
    }
  }
  for (const token of desc.split(/[\s/·、，,。；;（）()-]+/).filter((t) => t.length >= 2)) {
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

  let negativeDirective =
    '主体结构畸变，透视失真，廉价塑料质感，高光过曝死白，暗部死黑糊片，边缘抠图伪影，画面杂乱，水印与乱码文字'
  if (isPortrait) {
    negativeDirective =
      '面部五官畸变，眼神呆滞，多余手指或肢体错位，塑胶假皮肤感，生硬闪光灯过曝，背景杂乱穿帮，水印与乱码文字'
  } else if (isLogoOrIcon) {
    negativeDirective =
      '复杂杂乱背景，多余装饰线条，透视歪斜，模糊锯齿边缘，廉价渐变伪影，水印与乱码文字'
  }

  const parts = [`【画面核心】${trimmed}`]
  if (refDirective) {
    parts.push(`【参考一致性】${refDirective}`)
  }
  parts.push(`【视觉与光影规范】${styleDirective}。`)
  parts.push(`【负向约束（避免出现）】\n${negativeDirective}`)

  return {
    optimizedPrompt: parts.join('\n\n'),
    skillName,
  }
}

export async function optimizePromptWithSkill(options: {
  rawPrompt: string
  activeSkillId?: string | null
  skillSlotValues?: Record<string, SkillSlotValue>
  referenceImageIds?: string[]
  skills?: Skill[]
}): Promise<SkillPromptOptimizeResult> {
  const { rawPrompt, activeSkillId, skillSlotValues = {}, referenceImageIds = [], skills } = options
  const corePrompt = extractCoreUserPrompt(rawPrompt)
  const trimmed = corePrompt.trim()

  const builtinSkills = skills ?? (await loadBuiltinSkills().catch(() => [] as Skill[]))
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
    const inferredValues = trimmed ? extractSlotValuesFromPrompt(targetSkill, trimmed) : {}
    // Merge order: defaults -> NLP-extracted slot values -> explicit user-selected non-default slot values
    const defaultVals = defaultSkillValues(targetSkill)
    const explicitOverrides: Record<string, SkillSlotValue> = {}
    for (const [k, v] of Object.entries(skillSlotValues)) {
      if (v !== undefined && v !== '' && JSON.stringify(v) !== JSON.stringify(defaultVals[k])) {
        explicitOverrides[k] = v
      }
    }
    const baseValues: Record<string, SkillSlotValue> = {
      ...defaultVals,
      ...inferredValues,
      ...explicitOverrides,
    }
    // Bind reference images to any image/multi-image slots if not already set
    if (referenceImageIds.length > 0) {
      let refCursor = 0
      for (const slot of targetSkill.slots) {
        if (slot.type === 'multi-image' && (!Array.isArray(baseValues[slot.key]) || (baseValues[slot.key] as string[]).length === 0)) {
          baseValues[slot.key] = [...referenceImageIds]
          refCursor = referenceImageIds.length
        } else if (slot.type === 'image' && !baseValues[slot.key]) {
          const picked = referenceImageIds[Math.min(refCursor, referenceImageIds.length - 1)]
          if (picked) {
            baseValues[slot.key] = picked
            refCursor++
          }
        }
      }
    }
    // Fill primary text slot if still empty
    if (trimmed) {
      const primarySlot =
        targetSkill.slots.find((s) => s.type === 'text' && PRIMARY_TEXT_SLOT_KEYS.has(s.key.toLowerCase())) ??
        targetSkill.slots.find((s) => s.type === 'text')
      if (primarySlot && !String(baseValues[primarySlot.key] ?? '').trim()) {
        baseValues[primarySlot.key] = trimmed
      }
    }

    const composed = composeSkillPrompt(
      targetSkill,
      baseValues,
      trimmed,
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
