import { describe, expect, it } from 'vitest'
import rawBundle from '../../public/skill-kit/BUNDLE.json'
import { splitBatchPrompts } from './batchPrompts'
import { toCapabilitySkill } from './capabilitySkills'
import { useCapabilitySkillStore } from './capabilitySkillStore'
import { formatPromptAsStructuredJson, parseFlexibleJsonPromptPayload, parseGenerateDeepLink } from './importLink'
import { extractCoreUserPrompt, extractSlotValuesFromPrompt, optimizePromptWithSkill } from './skillPromptOptimizer'

const builtinSkills = rawBundle.skills.map((entry) =>
  toCapabilitySkill(entry as Parameters<typeof toCapabilitySkill>[0]),
)

const BENCHMARK_CASES = [
  {
    id: 'C01',
    raw: '帮我生成一张写字楼办公建筑外观效果图，鸟瞰视角，夜景灯光，园区环境',
    expectedSkill: 'builtin:space.facade',
    expectedTokens: ['办公', '鸟瞰', '夜景', '园区'],
    forbiddenContradictions: ['生成一张 住宅', '拍摄视角为 人视', '时段天光为 日景', '周边环境为 城市街道'],
    refIds: ['img-1'],
  },
  {
    id: 'C02',
    raw: '把这张毛坯房照片做成卧室室内软装方案，面积35平米，高端质感，保留落地窗',
    expectedSkill: 'builtin:space.interior-styling',
    expectedTokens: ['卧室', '35', '高端', '落地窗'],
    forbiddenContradictions: ['生成一张 客厅', '质感档位：经济'],
    refIds: ['img-1'],
  },
  {
    id: 'C03',
    raw: '给这款蓝牙耳机做一张京东电商主图，白底，主打ANC深度降噪与60小时续航',
    expectedSkill: 'builtin:commerce.main-images',
    expectedTokens: ['京东', '是', '降噪'],
    forbiddenContradictions: ['【淘宝】', '白底首图模式：否'],
    refIds: ['img-1'],
  },
  {
    id: 'C04',
    raw: '把客厅地面材质替换成鱼肚白大理石，棚拍光效，参考@图1和@图2',
    expectedSkill: 'builtin:retouch.material-swap',
    expectedTokens: ['地面', '鱼肚白大理石', '棚拍光'],
    forbiddenContradictions: ['在【自然光】条件下'],
    refIds: ['img-1', 'img-2'],
  },
  {
    id: 'C05',
    raw: '为这款香水生成展厅台面产品场景图，清冷高级氛围，16:9横版',
    expectedSkill: 'builtin:product.scene',
    expectedTokens: ['展厅台面', '清冷高级', '16:9'],
    forbiddenContradictions: ['【咖啡】场景摄影图', '画幅比例 自动'],
    refIds: ['img-1'],
  },
  {
    id: 'C06',
    raw: '设计一张赛博朋克机甲少女IP角色设定三视图，包含正面、侧面、背面和设定表',
    expectedSkill: 'builtin:people.character-sheet',
    expectedTokens: ['赛博朋克机甲少女', '正面', '侧面', '背面', '是'],
    forbiddenContradictions: ['包含完整角色设定表排版：否'],
    refIds: [],
  },
  {
    id: 'C07',
    raw: '把这张街景照片转成莫兰迪配色的手绘咖啡插画风格',
    expectedSkill: 'builtin:style.handdrawn',
    expectedTokens: ['莫兰迪'],
    forbiddenContradictions: ['【奶油大地色】'],
    refIds: ['img-1'],
  },
  {
    id: 'C08',
    raw: '生成一张墨黑色系的新中式宋韵茶室空间视觉图',
    expectedSkill: 'builtin:style.new-chinese',
    expectedTokens: ['墨黑'],
    forbiddenContradictions: ['【黛青】'],
    refIds: ['img-1'],
  },
  {
    id: 'C09',
    raw: '在这张商业街建筑图里加上5位正在交谈的配景人物',
    expectedSkill: 'builtin:people.scale-figures',
    expectedTokens: ['5', '交谈'],
    forbiddenContradictions: ['正在【行走】'],
    refIds: ['img-1'],
  },
  {
    id: 'C10',
    raw: '设计一张小红书播客内容封面，标题是“AI时代的独立开发者”，16:9比例',
    expectedSkill: 'builtin:graphic.content-cover',
    expectedTokens: ['播客', 'AI时代的独立开发者', '16:9'],
    forbiddenContradictions: ['面向【短剧】平台'],
    refIds: ['img-1'],
  },
  {
    id: 'C11',
    raw: '做一张酒店景观庭院效果图，新中式风格，秋季红叶氛围，要有枯山水与汀步',
    expectedSkill: 'builtin:space.landscape',
    expectedTokens: ['酒店景观', '新中式', '秋', '枯山水'],
    forbiddenContradictions: ['生成一张 住宅庭院', '整体设计风格为 现代简约', '季节氛围为 春'],
    refIds: ['img-1'],
  },
  {
    id: 'C12',
    raw: '制作一张音乐节主视觉海报设计，横版16:9，主标题“声浪2026”',
    expectedSkill: 'builtin:graphic.poster',
    expectedTokens: ['音乐节', '16:9', '声浪2026'],
    forbiddenContradictions: ['画幅比例 2:3'],
    refIds: [],
  },
]

describe('skillPromptOptimizer & JSON semantic decomposition benchmark', () => {
  it('achieves 100% auto-match, 100% slot extraction, 0% default contradiction, and 100% idempotency across 12 domain cases', async () => {
    useCapabilitySkillStore.setState({ mine: builtinSkills })
    const separatesConstraints = (prompt: string) =>
      /^【锁定约束】$/m.test(prompt) && /^【负向约束（避免出现）】$/m.test(prompt)
    expect(BENCHMARK_CASES).toHaveLength(12)
    expect(BENCHMARK_CASES.filter(({ raw }) => separatesConstraints(raw))).toHaveLength(0)

    for (const c of BENCHMARK_CASES) {
      const autoRes = await optimizePromptWithSkill({
        rawPrompt: c.raw,
        activeSkillId: null,
        referenceImageIds: c.refIds,
        skills: builtinSkills,
      })
      expect(autoRes.matchedSkillId, `${c.id} auto-match`).toBe(c.expectedSkill)

      for (const bad of c.forbiddenContradictions) {
        expect(autoRes.optimizedPrompt, `${c.id} no contradiction: ${bad}`).not.toContain(bad)
      }

      const mainBody = autoRes.optimizedPrompt.split('【用户补充】')[0] || ''
      for (const tok of c.expectedTokens) {
        expect(mainBody, `${c.id} slot token ${tok}`).toContain(tok)
      }

      expect(separatesConstraints(autoRes.optimizedPrompt), `${c.id} separates lock and negative constraints`).toBe(true)

      // Idempotency when clicking [AI] a second time
      const secondRes = await optimizePromptWithSkill({
        rawPrompt: autoRes.optimizedPrompt,
        activeSkillId: c.expectedSkill,
        referenceImageIds: c.refIds,
        skills: builtinSkills,
      })
      expect(secondRes.optimizedPrompt, `${c.id} idempotent second run`).toBe(autoRes.optimizedPrompt)

      // Compatible with StudioShell JSON gate (not split as multi-batch)
      expect(splitBatchPrompts(autoRes.optimizedPrompt).length).toBe(1)
    }
  })

  it('cleanly switches from one skill to another without nesting previous template headers', async () => {
    const raw = '把这张街景照片做成建筑立面效果图，之后切换为莫兰迪手绘插画风'
    const first = await optimizePromptWithSkill({
      rawPrompt: raw,
      activeSkillId: 'builtin:space.facade',
      referenceImageIds: ['img-1'],
      skills: builtinSkills,
    })
    expect(extractCoreUserPrompt(first.optimizedPrompt)).toBe(raw)

    const switched = await optimizePromptWithSkill({
      rawPrompt: first.optimizedPrompt,
      activeSkillId: 'builtin:style.handdrawn',
      referenceImageIds: ['img-1'],
      skills: builtinSkills,
    })
    expect(switched.matchedSkillId).toBe('builtin:style.handdrawn')
    expect(switched.optimizedPrompt).toContain('莫兰迪')
    expect(switched.optimizedPrompt.match(/【负向约束（避免出现）】/g)?.length).toBe(1)
    expect(switched.optimizedPrompt.match(/【锁定约束】/g)?.length).toBe(1)
  })

  it('decomposes skill-optimized prompts into multi-field JSON and isolates negative constraints from positive prompt text', async () => {
    const raw = '把客厅地面材质替换成鱼肚白大理石，棚拍光效，参考@图1和@图2'
    const opt = await optimizePromptWithSkill({
      rawPrompt: raw,
      activeSkillId: 'builtin:retouch.material-swap',
      referenceImageIds: ['img-1', 'img-2'],
      skills: builtinSkills,
    })

    const jsonStr = formatPromptAsStructuredJson(opt.optimizedPrompt, {
      size: '1536x1024',
      quality: 'high',
      dpi: 300,
      transparent: false,
      referenceCount: 2,
    })
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>

    expect(parsed.task).toBe('image_referenced_generation')
    expect(typeof parsed.core_subject).toBe('string')
    expect((parsed.core_subject as string)).toContain('鱼肚白大理石')
    expect(Array.isArray(parsed.hard_locks)).toBe(true)
    expect((parsed.hard_locks as string[]).length).toBeGreaterThanOrEqual(3)
    expect(Array.isArray(parsed.style_and_lighting)).toBe(true)
    expect(Array.isArray(parsed.negative_constraints)).toBe(true)
    expect((parsed.negative_constraints as string[])).toContain('非目标区域被篡改')
    // Positive prompt must NOT contain the negative constraint section
    expect(String(parsed.prompt)).not.toContain('【负向约束')
    expect(String(parsed.prompt)).not.toContain('非目标区域被篡改')
    expect(parsed.reference_binding).toMatchObject({
      reference_image_count: 2,
      explicit_mentions: ['@图1', '@图2'],
    })
    expect(parsed.visual_specs).toMatchObject({
      resolution: '1536x1024',
      dpi: '300 DPI',
    })
  })

  it('round-trips external AI JSON wakeup links into readable natural language while preserving rawJsonPrompt and control params', () => {
    const aiJson = {
      subject: '赛博朋克雨夜霓虹街头的机械猫少女',
      scene: '全息广告牌林立的近未来东京巷道',
      style: '电影级概念原画与高动态范围冷暖撞色',
      lighting: '青色与品红霓虹边缘轮廓光，积水地面真实反射',
      negative_constraints: ['多余手指', '文字乱码', '低分辨率模糊'],
      size: '16:9',
      dpi: 300,
      quality: 'high',
      count: 2,
      images: ['https://example.com/ref1.png', 'https://example.com/ref2.png'],
    }
    const wakeupUrl = `https://siluna.meiyoutou.top/open/?prompt=${encodeURIComponent(JSON.stringify(aiJson))}&auto=0`
    const parsed = parseGenerateDeepLink(wakeupUrl)
    expect(parsed).not.toBeNull()
    expect(parsed?.prompt).toContain('赛博朋克雨夜霓虹街头的机械猫少女')
    expect(parsed?.prompt).toContain('避免：多余手指')
    expect(parsed?.prompt.startsWith('{')).toBe(false)
    expect(parsed?.rawJsonPrompt).toBe(JSON.stringify(aiJson))
    expect(parsed?.size).toBe('16:9')
    expect(parsed?.dpi).toBe(300)
    expect(parsed?.quality).toBe('high')
    expect(parsed?.count).toBe(2)
    expect(parsed?.images).toEqual(['https://example.com/ref1.png', 'https://example.com/ref2.png'])

    const flex = parseFlexibleJsonPromptPayload(JSON.stringify(aiJson))
    expect(flex.isJson).toBe(true)
    expect(extractSlotValuesFromPrompt(builtinSkills[1], '写字楼鸟瞰夜景')).toMatchObject({
      building_type: '办公',
      view: '鸟瞰',
      time_of_day: '夜景',
    })
  })
})
