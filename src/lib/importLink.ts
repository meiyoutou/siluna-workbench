import { DEFAULT_STREAM_PARTIAL_IMAGES, type ApiProfile, type AppSettings } from '../types'
import { createDefaultOpenAIProfile, getApiProviderLabel, getCustomProviderDefinition, normalizeSettings } from './apiProfiles'
import { normalizeBaseUrl } from './devProxy'
import { getPresetConfig } from './presetConfig'
import { readRuntimeEnv } from './runtimeEnv'
import { buildSettingsFromUrlParams, getExplicitUrlSettingsIds, getUrlSettingsPayload, hasUrlSettingParams } from './urlSettings'

/** 导入确认框中的一个参数变化：before 为删除行，after 为新增行，note 为不变的说明 */
export interface ImportLinkDiffRow {
  label: string
  before?: ImportLinkDiffValue
  after?: ImportLinkDiffValue
  note?: string
}

/**
 * 未标记的是配置中的字面值（地址、模型、名称等）；
 * hint 为说明性的占位值（如“链接中的 Key”“（空）”），fixed 为程序生成的固定标签（如“开启”“Images API”）
 */
export interface ImportLinkDiffValue {
  text: string
  hint?: boolean
  fixed?: boolean
}

export interface ImportLinkDiffGroup {
  title: string
  /** 地址变了而继续使用已保存的 Key，已保存的 Key 会被发往新地址 */
  keyReuse?: boolean
  rows: ImportLinkDiffRow[]
}

/** 本次运行中已提示过的导入链接，只保存在内存中；本机刚复制的导入链接也加入，切回窗口时不再提示 */
export const handledImportLinks = new Set<string>()

/** 客户端分享链接使用的网页版地址，构建时由 VITE_WEB_APP_URL 注入（客户端读取 src-tauri/.env），未设置时为空 */
export const WEB_APP_URL = readRuntimeEnv(import.meta.env.VITE_WEB_APP_URL).replace(/\/+$/, '')

export const DEEP_LINK_PROTOCOL = 'siluna-workbench:'
export const SHORT_DEEP_LINK_PROTOCOL = 'siluna:'

export interface GenerateDeepLinkPayload {
  /** 展示在输入框里的自然语言提示词（当外部 AI 传入 JSON 时已自动合成自然语言） */
  prompt: string
  /** 若外部 AI 传入的是 JSON 结构，保留原始 JSON 文本供发送或调试 */
  rawJsonPrompt?: string
  size?: string
  model?: string
  quality?: string
  count?: number
  format?: 'PNG' | 'WebP' | 'JPEG' | 'GIF' | 'SVG'
  transparent?: boolean
  dpi?: 'auto' | number
  /** 外部唤醒链接附带的参考图 URL 或 data URL 列表 */
  images?: string[]
  /** Each declared image keeps its position, even if it cannot be imported. */
  referenceSlots?: (string | null)[]
  auto?: boolean
}

const DEEP_LINK_RATIO_TO_SIZE: Record<string, string> = {
  '1:1': '1024x1024',
  '16:9': '1536x1024',
  '3:2': '1536x1024',
  '4:3': '1536x1024',
  '21:9': '1536x1024',
  '9:16': '1024x1536',
  '2:3': '1024x1536',
  '3:4': '1024x1536',
  '4:5': '1024x1536',
}

/** 将唤醒链接中的尺寸或画幅比例归一化为工作台 dimension 参数 */
export function normalizeDeepLinkDimension(size?: string): string | undefined {
  const raw = size?.trim()
  if (!raw) return undefined
  return DEEP_LINK_RATIO_TO_SIZE[raw] ?? raw
}

/** 将唤醒链接中的 quality 参数归一化为工作台合法画质档位 */
export function normalizeDeepLinkQuality(quality?: string): 'auto' | 'low' | 'medium' | 'high' | undefined {
  const raw = quality?.trim().toLowerCase()
  if (raw === 'auto' || raw === 'low' || raw === 'medium' || raw === 'high') {
    return raw
  }
  return undefined
}

const CONTROL_JSON_KEYS = new Set([
  'size',
  'ratio',
  'aspect_ratio',
  'aspectratio',
  'dimension',
  '尺寸',
  '比例',
  '画幅',
  'quality',
  '画质',
  '质量',
  'model',
  '模型',
  'count',
  'n',
  'num_images',
  '数量',
  '张数',
  'format',
  'output_format',
  '格式',
  'transparent',
  'transparent_output',
  '透明底',
  'dpi',
  'resolution_dpi',
  '分辨率',
  'image',
  'images',
  'ref',
  'refs',
  'ref_image',
  'ref_images',
  'reference_image',
  'reference_images',
  '参考图',
  'auto',
  'submit',
  'task',
  'version',
])

const NEGATIVE_JSON_KEYS = new Set([
  'negative',
  'negative_prompt',
  'negativeprompt',
  'negative_constraints',
  'avoid',
  'exclude',
  '负向',
  '负向提示词',
  '负向约束',
  '避免',
])

const PRIORITY_VISUAL_KEYS = [
  'natural_prompt',
  'display_prompt',
  'natural',
  'summary',
  'subject',
  'main_subject',
  'subject_and_scene',
  '主体',
  '画面主体',
  '核心主体',
  '核心描述',
  'scene',
  '场景',
  '画面场景',
  'prompt',
  'description',
  '描述',
  'action',
  'pose',
  '动作',
  '姿态',
  'style',
  'art_style',
  'medium',
  '风格',
  '画风',
  '艺术风格',
  'composition',
  'framing',
  'camera',
  'lens',
  'angle',
  'perspective',
  '构图',
  '镜头',
  '视角',
  '景别',
  'lighting',
  'light',
  '光影',
  '光线',
  '布光',
  'color',
  'palette',
  'color_palette',
  '色彩',
  '色调',
  '配色',
  'atmosphere',
  'mood',
  '氛围',
  '情绪',
  'background',
  'environment',
  'setting',
  '背景',
  '环境',
  'details',
  'detail',
  'texture',
  'material',
  'elements',
  '细节',
  '材质',
  '纹理',
  'reference',
  'reference_binding',
  'reference_lock',
  'consistency',
  '参考绑定',
  '参考一致性',
]

function flattenJsonVisualValue(val: unknown): string {
  if (val === null || val === undefined || typeof val === 'boolean') return ''
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : ''
  if (Array.isArray(val)) {
    return val
      .map((item) => flattenJsonVisualValue(item))
      .filter(Boolean)
      .join('，')
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>
    const parts: string[] = []
    for (const [k, v] of Object.entries(obj)) {
      if (CONTROL_JSON_KEYS.has(k.toLowerCase())) continue
      const text = flattenJsonVisualValue(v)
      if (!text) continue
      // Only prefix non-generic subkeys when helpful
      if (/^(description|text|value|prompt|summary|content|描述|内容)$/i.test(k)) {
        parts.push(text)
      } else {
        parts.push(text)
      }
    }
    return parts.join('，')
  }
  return ''
}

/**
 * 尝试将外部 AI 传入的自由 JSON 提示词解析并合成为自然流畅的中文自然语言提示词，
 * 同时提取 JSON 内嵌的尺寸、画质、模型、数量、透明底、DPI 与参考图 URL。
 */
export function parseFlexibleJsonPromptPayload(rawText: string): {
  isJson: boolean
  naturalPrompt: string
  rawJsonPrompt?: string
  extractedParams: Partial<Omit<GenerateDeepLinkPayload, 'prompt' | 'rawJsonPrompt'>>
} {
  const trimmed = rawText.trim()
  // Strip optional markdown code fences ```json ... ```
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed

  if (!candidate.startsWith('{') || !candidate.endsWith('}')) {
    return { isJson: false, naturalPrompt: trimmed, extractedParams: {} }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(candidate)
  } catch {
    return { isJson: false, naturalPrompt: trimmed, extractedParams: {} }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { isJson: false, naturalPrompt: trimmed, extractedParams: {} }
  }

  const record = parsed as Record<string, unknown>
  const extractedParams: Partial<Omit<GenerateDeepLinkPayload, 'prompt' | 'rawJsonPrompt'>> = {}

  // Extract control parameters (case-insensitive)
  const lowerMap = new Map<string, unknown>()
  for (const [k, v] of Object.entries(record)) {
    lowerMap.set(k.toLowerCase(), v)
  }
  // Also check nested specs / params / config object if AI grouped parameters
  for (const nestedKey of ['params', 'parameters', 'settings', 'config', 'visual_specs', 'specs', '参数']) {
    const nested = lowerMap.get(nestedKey)
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      for (const [nk, nv] of Object.entries(nested as Record<string, unknown>)) {
        if (!lowerMap.has(nk.toLowerCase())) {
          lowerMap.set(nk.toLowerCase(), nv)
        }
      }
    }
  }

  const sizeVal =
    lowerMap.get('size') ??
    lowerMap.get('ratio') ??
    lowerMap.get('aspect_ratio') ??
    lowerMap.get('aspectratio') ??
    lowerMap.get('dimension') ??
    lowerMap.get('尺寸') ??
    lowerMap.get('比例') ??
    lowerMap.get('画幅')
  if (typeof sizeVal === 'string' && sizeVal.trim()) {
    extractedParams.size = sizeVal.trim()
  }

  const qualityVal = lowerMap.get('quality') ?? lowerMap.get('画质') ?? lowerMap.get('质量')
  if (typeof qualityVal === 'string' && qualityVal.trim()) {
    extractedParams.quality = qualityVal.trim()
  }

  const modelVal = lowerMap.get('model') ?? lowerMap.get('模型')
  if (typeof modelVal === 'string' && modelVal.trim()) {
    extractedParams.model = modelVal.trim()
  }

  const countVal = lowerMap.get('count') ?? lowerMap.get('n') ?? lowerMap.get('num_images') ?? lowerMap.get('数量') ?? lowerMap.get('张数')
  if (countVal !== undefined) {
    const n = Number.parseInt(String(countVal), 10)
    if (Number.isFinite(n) && n >= 1 && n <= 50) {
      extractedParams.count = n
    }
  }

  const formatVal = lowerMap.get('format') ?? lowerMap.get('output_format') ?? lowerMap.get('格式')
  if (typeof formatVal === 'string' && formatVal.trim()) {
    const up = formatVal.trim().toUpperCase()
    if (up === 'PNG' || up === 'JPEG' || up === 'JPG' || up === 'WEBP' || up === 'GIF' || up === 'SVG') {
      extractedParams.format = up === 'JPG' ? 'JPEG' : up === 'WEBP' ? 'WebP' : (up as GenerateDeepLinkPayload['format'])
    }
  }

  const transparentVal = lowerMap.get('transparent') ?? lowerMap.get('transparent_output') ?? lowerMap.get('透明底')
  if (typeof transparentVal === 'boolean') {
    extractedParams.transparent = transparentVal
  } else if (typeof transparentVal === 'string') {
    const t = transparentVal.trim().toLowerCase()
    if (t === 'true' || t === '1' || t === 'yes' || t === '是') extractedParams.transparent = true
    if (t === 'false' || t === '0' || t === 'no' || t === '否') extractedParams.transparent = false
  }

  const dpiVal = lowerMap.get('dpi') ?? lowerMap.get('resolution_dpi') ?? lowerMap.get('分辨率')
  if (dpiVal !== undefined) {
    const dpiStr = String(dpiVal).trim().toLowerCase().replace(/\s*dpi$/i, '')
    if (dpiStr === 'auto' || dpiStr === '自动') {
      extractedParams.dpi = 'auto'
    } else {
      const d = Number.parseInt(dpiStr, 10)
      if (Number.isFinite(d) && d >= 10 && d <= 2400) {
        extractedParams.dpi = d
      }
    }
  }

  const autoVal = lowerMap.get('auto') ?? lowerMap.get('submit')
  if (typeof autoVal === 'boolean') {
    extractedParams.auto = autoVal
  } else if (lowerMap.has('auto') || lowerMap.has('submit')) {
    extractedParams.auto = parseWakeupAuto(typeof autoVal === 'string' || typeof autoVal === 'number' ? String(autoVal) : null) ?? false
  }

  // Extract reference image URLs inside JSON
  const rawImgCandidates: unknown[] = [
    lowerMap.get('images'),
    lowerMap.get('image'),
    lowerMap.get('ref'),
    lowerMap.get('refs'),
    lowerMap.get('ref_image'),
    lowerMap.get('ref_images'),
    lowerMap.get('reference_image'),
    lowerMap.get('reference_images'),
    lowerMap.get('参考图'),
  ]
  const referenceSlots = rawImgCandidates.flatMap(parseImageReferenceSlots)
  if (referenceSlots.length) extractedParams.referenceSlots = referenceSlots
  const parsedImgUrls = referenceSlots.filter((url): url is string => url !== null)
  if (parsedImgUrls.length) extractedParams.images = parsedImgUrls

  // Synthesize natural language prompt from visual fields
  const consumedKeys = new Set<string>()
  const segments: string[] = []
  const negativeSegments: string[] = []

  // First check if AI provided an explicit natural_prompt / display_prompt
  for (const explicitNaturalKey of ['natural_prompt', 'display_prompt', 'natural', '自然语言', '自然语言提示词']) {
    for (const [k, v] of Object.entries(record)) {
      if (k.toLowerCase() === explicitNaturalKey && typeof v === 'string' && v.trim()) {
        return {
          isJson: true,
          naturalPrompt: v,
          rawJsonPrompt: candidate,
          extractedParams,
        }
      }
    }
  }

  // Collect priority keys in semantic order
  for (const priorityKey of PRIORITY_VISUAL_KEYS) {
    for (const [k, v] of Object.entries(record)) {
      if (consumedKeys.has(k)) continue
      if (k.toLowerCase() === priorityKey.toLowerCase()) {
        consumedKeys.add(k)
        const text = flattenJsonVisualValue(v)
        if (text) segments.push(text)
      }
    }
  }

  // Collect any remaining visual fields generated freely by the AI
  for (const [k, v] of Object.entries(record)) {
    if (consumedKeys.has(k)) continue
    const lowerK = k.toLowerCase()
    if (CONTROL_JSON_KEYS.has(lowerK)) continue
    if (['params', 'parameters', 'settings', 'config', 'visual_specs', 'specs', '参数'].includes(lowerK)) continue
    if (NEGATIVE_JSON_KEYS.has(lowerK)) {
      const negText = flattenJsonVisualValue(v)
      if (negText) negativeSegments.push(negText)
      consumedKeys.add(k)
      continue
    }
    const text = flattenJsonVisualValue(v)
    if (text) {
      segments.push(text)
    }
    consumedKeys.add(k)
  }

  const deduplicated: string[] = []
  for (const seg of segments) {
    const clean = seg.replace(/[。；;，,\s]+$/g, '').trim()
    if (!clean) continue
    if (!deduplicated.some((existing) => existing.includes(clean))) {
      deduplicated.push(clean)
    }
  }

  let naturalPrompt = deduplicated.join('，')
  if (negativeSegments.length > 0) {
    const negJoined = negativeSegments.join('、').replace(/[。；;，,\s]+$/g, '')
    naturalPrompt = naturalPrompt ? `${naturalPrompt}。（避免：${negJoined}）` : `避免：${negJoined}`
  }

  return {
    isJson: true,
    naturalPrompt: naturalPrompt || candidate,
    rawJsonPrompt: candidate,
    extractedParams,
  }
}

function isValidImageReferenceUrl(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('data:image/')) return /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/i.test(trimmed)
  try {
    const u = new URL(trimmed)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function parseImageReferenceSlots(input: unknown): (string | null)[] {
  const parseEntry = (entry: unknown): string | null => {
    const value = typeof entry === 'object' && entry && 'url' in entry ? entry.url : entry
    return typeof value === 'string' && isValidImageReferenceUrl(value) ? value.trim() : null
  }
  if (input === undefined) return []
  if (Array.isArray(input)) return input.map(parseEntry)
  if (typeof input !== 'string' || /^data:image\//i.test(input.trim())) return [parseEntry(input)]
  if (input.trimStart().startsWith('[')) {
    try {
      const list: unknown = JSON.parse(input)
      if (Array.isArray(list)) return list.map(parseEntry)
    } catch {
      return [null]
    }
  }
  // A comma within a URL is not a list separator unless another URL follows it.
  return input.split(/[\n|]|,\s*(?=https?:\/\/|data:image\/)/i).map(parseEntry)
}

/**
 * 将输入框中的自然语言提示词与当前生图参数自动包装为面向 GPT-image 2.6 系列优化的高遵循度 JSON 提示词。
 * 若输入本身已是 JSON 则直接补充缺失的视觉规格并返回。
 */
export function formatPromptAsStructuredJson(
  prompt: string,
  options?: {
    dimension?: string
    size?: string
    quality?: string
    format?: string
    transparent?: boolean
    dpi?: 'auto' | number
    referenceCount?: number
    referenceImageCount?: number
    rawJsonPrompt?: string
  },
): string {
  const trimmed = prompt.trim()
  if (!trimmed) return trimmed

  // If external AI already supplied a valid JSON object, enrich and use it
  const baseCandidate = options?.rawJsonPrompt?.trim() || trimmed
  if (baseCandidate.startsWith('{') && baseCandidate.endsWith('}')) {
    try {
      const existing = JSON.parse(baseCandidate)
      if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
        const enriched: Record<string, unknown> = { ...existing }
        if (options?.dpi && options.dpi !== 'auto' && !enriched.dpi) {
          enriched.dpi = `${options.dpi} DPI`
        }
        if (options?.transparent && enriched.transparent_background === undefined) {
          enriched.transparent_background = true
        }
        return JSON.stringify(enriched)
      }
    } catch {
      // proceed to build structured JSON from natural language
    }
  }

  const refMentions = Array.from(new Set(trimmed.match(/@图\d+/g) ?? []))
  const refCount = options?.referenceCount ?? options?.referenceImageCount ?? 0

  // Decompose structured skill / smart sections into explicit semantic fields
  let workingText = trimmed
  const negativeConstraints: string[] = []
  const slotParameters: Record<string, string> = {}
  const slotImageBindings: string[] = []
  const hardLocks: string[] = []
  const styleAndLighting: string[] = []
  let userSupplements = ''
  let coreSubject = ''

  // 1. Extract 【负向约束（避免出现）】 or Negative prompt: out of positive prompt text
  workingText = workingText.replace(
    /(?:^|\n\s*)【负向约束(?:（避免出现）)?】\s*\n?([\s\S]*?)(?=\n\s*【|$)/g,
    (_m, negBody: string) => {
      for (const item of negBody.split(/[,，、；;\n]+/)) {
        const clean = item.replace(/^[-•*]\s*/, '').trim()
        if (clean && !negativeConstraints.includes(clean)) negativeConstraints.push(clean)
      }
      return '\n'
    },
  )
  workingText = workingText.replace(
    /(?:^|\n\s*)Negative prompt:\s*([^\n]+)/gi,
    (_m, negBody: string) => {
      for (const item of negBody.split(/[,，、；;]+/)) {
        const clean = item.trim()
        if (clean && !negativeConstraints.includes(clean)) negativeConstraints.push(clean)
      }
      return '\n'
    },
  )

  // 2. Extract 【用户补充】
  workingText = workingText.replace(
    /(?:^|\n\s*)【用户补充】\s*\n?([\s\S]*?)(?=\n\s*【|$)/g,
    (_m, body: string) => {
      userSupplements = body.trim()
      return '\n'
    },
  )

  // 3. Extract 【本次输入】 slot key-values & image bindings
  workingText = workingText.replace(
    /(?:^|\n\s*)【本次输入】\s*\n?([\s\S]*?)(?=\n\s*【|$)/g,
    (_m, body: string) => {
      for (const line of body.split(/\r?\n/)) {
        const cleanLine = line.replace(/^[-•*]\s*/, '').trim()
        if (!cleanLine) continue
        const kvMatch = cleanLine.match(/^([^：:]+)[：:]\s*(.+)$/)
        if (kvMatch) {
          const rawLabel = kvMatch[1].replace(/（[^）]+）$/, '').trim()
          const val = kvMatch[2].trim()
          if (val.includes('已附参考图')) {
            slotImageBindings.push(`${rawLabel}: ${val}`)
          } else {
            slotParameters[rawLabel] = val
          }
        }
      }
      return '\n'
    },
  )

  // 4. Extract 【锁定约束】
  workingText = workingText.replace(
    /(?:^|\n\s*)【锁定约束】\s*\n?([\s\S]*?)(?=\n\s*【|$)/g,
    (_m, body: string) => {
      for (const line of body.split(/\r?\n/)) {
        const clean = line.replace(/^[-•*]\s*/, '').trim()
        if (clean && !hardLocks.includes(clean)) hardLocks.push(clean)
      }
      return '\n'
    },
  )

  // 5. Extract inline bracketed sections from skill basePrompt or smart enhancement
  const positiveParagraphs: string[] = []
  for (const rawLine of workingText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const bracketMatch = line.match(/^【([^】]+)】\s*(.*)$/)
    if (bracketMatch) {
      const header = bracketMatch[1].trim()
      const content = bracketMatch[2].trim()
      if (!content) continue
      if (header === '画面核心') {
        coreSubject = content
        positiveParagraphs.push(content)
      } else if (header === '参考一致性' || /锁定|约束|结构|边界/.test(header)) {
        if (!hardLocks.includes(content)) hardLocks.push(content)
        positiveParagraphs.push(`${header}：${content}`)
      } else if (/光影|材质|视觉|色调|植物|表现|风格|纯净/.test(header)) {
        if (!styleAndLighting.includes(content)) styleAndLighting.push(content)
        positiveParagraphs.push(`${header}：${content}`)
      } else {
        positiveParagraphs.push(`${header}：${content}`)
      }
    } else {
      if (!coreSubject) coreSubject = line
      positiveParagraphs.push(line)
    }
  }

  if (userSupplements && !positiveParagraphs.some((p) => p.includes(userSupplements))) {
    positiveParagraphs.push(userSupplements)
  }

  const cleanPositivePrompt = positiveParagraphs.join('\n').trim() || trimmed

  const payload: Record<string, unknown> = {
    task: refCount > 0 || refMentions.length > 0 || slotImageBindings.length > 0
      ? 'image_referenced_generation'
      : 'image_generation',
    prompt: cleanPositivePrompt,
  }

  if (coreSubject) {
    payload.core_subject = coreSubject
  }
  if (Object.keys(slotParameters).length > 0) {
    payload.slot_parameters = slotParameters
  }
  if (styleAndLighting.length > 0) {
    payload.style_and_lighting = styleAndLighting
  }
  if (hardLocks.length > 0) {
    payload.hard_locks = hardLocks
  }
  if (userSupplements) {
    payload.user_supplements = userSupplements
  }
  if (negativeConstraints.length > 0) {
    payload.negative_constraints = negativeConstraints
  }

  if (refCount > 0 || refMentions.length > 0 || slotImageBindings.length > 0) {
    payload.reference_binding = {
      reference_image_count: Math.max(refCount, refMentions.length, slotImageBindings.length),
      ...(refMentions.length > 0 ? { explicit_mentions: refMentions } : {}),
      ...(slotImageBindings.length > 0 ? { slot_bindings: slotImageBindings } : {}),
      instruction: '严格保持各参考图对应主体的外观特征、结构比例与视觉一致性，严禁张冠李戴或漏绘关键特征。',
    }
  }

  const visualSpecs: Record<string, unknown> = {}
  const dim = options?.dimension ?? options?.size
  if (dim && dim !== 'auto') {
    visualSpecs.resolution = dim
  }
  if (options?.dpi && options.dpi !== 'auto') {
    visualSpecs.dpi = `${options.dpi} DPI`
  }
  if (options?.transparent) {
    visualSpecs.background = 'transparent_alpha'
  }
  if (Object.keys(visualSpecs).length > 0) {
    payload.visual_specs = visualSpecs
  }

  return JSON.stringify(payload)
}

const WAKEUP_IMAGE_KEYS = new Set(['image', 'images', 'ref', 'refs', 'ref_image', 'ref_images', 'reference_image', 'reference_images'])
const WAKEUP_QUERY_KEYS = [
  'prompt', 'json', 'payload', 'size', 'ratio', 'aspectRatio', 'model', 'quality', 'count', 'n',
  'format', 'output_format', 'transparent', 'transparent_output', 'dpi', 'auto', 'submit', ...WAKEUP_IMAGE_KEYS,
]

function parseWakeupAuto(input?: string | null): boolean | undefined {
  const value = input?.trim().toLowerCase()
  if (value === '1' || value === 'true' || value === 'yes') return true
  if (value === '0' || value === 'false' || value === 'no') return false
  return undefined
}

export function clearGenerateDeepLinkParams(url: URL): void {
  for (const name of WAKEUP_QUERY_KEYS) url.searchParams.delete(name)
  const hash = extractWakeupHashParams(url.hash)
  if (['prompt', 'json', 'payload'].some((name) => hash.has(name))) url.hash = ''
}

export function looksLikeGenerateDeepLink(text: string): boolean {
  return /(?:siluna(?:-workbench)?:\/\/generate[?#]|https?:\/\/[^\s)\]]*\/open\/?[?#])[^ \n\r\t]*(?:prompt|json|payload)=/i.test(text)
}

function extractWakeupHashParams(hash: string): URLSearchParams {
  const query = hash.slice(1).trim().replace(/^[/?]+/, '').replace(/^[^=&?]*\?/, '')
  return new URLSearchParams(query)
}

function extractMergedUrlParams(url: URL): URLSearchParams {
  const merged = new URLSearchParams(url.search)
  extractWakeupHashParams(url.hash).forEach((value, key) => {
    if (WAKEUP_IMAGE_KEYS.has(key.toLowerCase())) {
      merged.append(key, value)
    } else if (!merged.has(key)) {
      merged.set(key, value)
    }
  })
  return merged
}

type GenerateDeepLinkResult =
  | { kind: 'valid'; payload: GenerateDeepLinkPayload }
  | { kind: 'placeholder' }

/**
 * 解析外部 AI 唤醒生图链接（如 siluna://generate?prompt=...、https://siluna.meiyoutou.top/open/?prompt=... 或 #prompt=...）。
 * 同时支持独立链接或包含在对话文本/Markdown 中的唤醒链接，无短长度截断限制。
 * 支持在链接中塞入自由 JSON 格式载荷（自动提取控制参数并将画面描述合成为输入框自然语言），以及附带参考图 URL。
 */
export function inspectGenerateDeepLink(input: string): GenerateDeepLinkResult | null {
  const raw = input.trim()
  if (!raw || raw.length > 262144) return null

  const candidate = /^[a-z][\w+.-]*:\/\/[^\s]+$/i.test(raw) ? raw : raw.match(
    /(?:(?:siluna(?:-workbench)?:\/\/|https?:\/\/[^\s)>\]"']*\/(?:siluna-workbench\/)?open\/?(?:\?|#)[^\s)>\]"']*(?:prompt|json|payload)=)[^\s)>\]"']+)/i,
  )?.[0]
  if (!candidate) return null

  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return null
  }

  const proto = url.protocol.toLowerCase()
  const isCustomProto = proto === SHORT_DEEP_LINK_PROTOCOL || proto === DEEP_LINK_PROTOCOL
  if (!isCustomProto && proto !== 'http:' && proto !== 'https:') return null

  // 同时支持 query (?prompt=...) 与 hash (#prompt=... / #?prompt=...) 承载超长提示词或 JSON 载荷
  const params = extractMergedUrlParams(url)
  const rawPromptOrJson = (params.get('prompt') ?? params.get('json') ?? params.get('payload') ?? '').trim()
  if (!rawPromptOrJson) return null

  const jsonParsed = parseFlexibleJsonPromptPayload(rawPromptOrJson)
  const prompt = jsonParsed.naturalPrompt
  if (!prompt.trim()) return null
  if (/^<?\s*编码后的紧凑\s*JSON\s*>?$/i.test(prompt.trim())) return { kind: 'placeholder' }

  const size =
    (params.get('size') ?? params.get('ratio') ?? params.get('aspectRatio'))?.trim() ||
    jsonParsed.extractedParams.size ||
    undefined
  const model = params.get('model')?.trim() || jsonParsed.extractedParams.model || undefined
  const quality = params.get('quality')?.trim() || jsonParsed.extractedParams.quality || undefined

  const countRaw = (params.get('count') ?? params.get('n') ?? '').trim()
  const parsedCount = countRaw ? Number.parseInt(countRaw, 10) : undefined
  const count =
    parsedCount && Number.isFinite(parsedCount) && parsedCount >= 1 && parsedCount <= 50
      ? parsedCount
      : jsonParsed.extractedParams.count

  const formatRaw = (params.get('format') ?? params.get('output_format') ?? '').trim().toUpperCase()
  const format =
    formatRaw === 'PNG' || formatRaw === 'JPEG' || formatRaw === 'JPG' || formatRaw === 'WEBP' || formatRaw === 'GIF' || formatRaw === 'SVG'
      ? (formatRaw === 'JPG' ? 'JPEG' : formatRaw === 'WEBP' ? 'WebP' : (formatRaw as GenerateDeepLinkPayload['format']))
      : jsonParsed.extractedParams.format

  const transparentRaw = (params.get('transparent') ?? params.get('transparent_output') ?? '').trim().toLowerCase()
  const transparent =
    transparentRaw === '1' || transparentRaw === 'true' || transparentRaw === 'yes'
      ? true
      : transparentRaw === '0' || transparentRaw === 'false' || transparentRaw === 'no'
        ? false
        : jsonParsed.extractedParams.transparent

  const dpiRaw = (params.get('dpi') ?? '').trim().toLowerCase().replace(/\s*dpi$/i, '')
  let dpi: 'auto' | number | undefined = jsonParsed.extractedParams.dpi
  if (dpiRaw === 'auto' || dpiRaw === '自动') {
    dpi = 'auto'
  } else if (dpiRaw) {
    const parsedDpi = Number.parseInt(dpiRaw, 10)
    if (Number.isFinite(parsedDpi) && parsedDpi >= 10 && parsedDpi <= 2400) {
      dpi = parsedDpi
    }
  }

  const referenceSlots = [
    ...Array.from(params, ([key, value]) => WAKEUP_IMAGE_KEYS.has(key.toLowerCase()) ? parseImageReferenceSlots(value) : []).flat(),
    ...(jsonParsed.extractedParams.referenceSlots ?? []),
  ]
  const images = referenceSlots.filter((url): url is string => url !== null)
  const outerAuto = params.get('auto') ?? params.get('submit')
  const auto = outerAuto === null ? jsonParsed.extractedParams.auto : (parseWakeupAuto(outerAuto) ?? false)

  const payload: GenerateDeepLinkPayload = {
    prompt,
    ...(jsonParsed.rawJsonPrompt ? { rawJsonPrompt: jsonParsed.rawJsonPrompt } : {}),
    ...(size ? { size } : {}),
    ...(model ? { model } : {}),
    ...(quality ? { quality } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(format ? { format } : {}),
    ...(transparent !== undefined ? { transparent } : {}),
    ...(dpi !== undefined ? { dpi } : {}),
    ...(images.length > 0 ? { images } : {}),
    ...(referenceSlots.length > 0 ? { referenceSlots } : {}),
    ...(auto !== undefined ? { auto } : {}),
  }
  return { kind: 'valid', payload }
}

export function parseGenerateDeepLink(input: string): GenerateDeepLinkPayload | null {
  const result = inspectGenerateDeepLink(input)
  return result?.kind === 'valid' ? result.payload : null
}

/** 客户端页面地址是 http://tauri.localhost，复制的导入链接改用网页版地址；未配置网页版地址时改用 deep link，其他客户端可直接打开或复制后切回客户端导入 */
export function getProfileImportBaseUrl(client: boolean, href: string, webAppUrl = WEB_APP_URL) {
  if (!client) return href
  return webAppUrl ? `${webAppUrl}/` : `${DEEP_LINK_PROTOCOL}//`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isHttpUrl(value: string | null) {
  if (!value) return false
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * 判断一段文本是否为导入链接，是则返回其中的查询参数。
 * deep link 只要带有导入参数即可；网页链接可能来自任意域名，要求带有可解析的配置或合法的 apiUrl，避免普通网址被误判。
 */
export function parseImportLink(text: string): URLSearchParams | null {
  const value = text.trim()
  // 剪贴板里可能是大段文本，只识别单独的一条链接
  if (!value || value.length > 262144 || /\s/.test(value)) return null

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }

  const params = extractMergedUrlParams(url)
  const proto = url.protocol.toLowerCase()
  if (proto === DEEP_LINK_PROTOCOL || proto === SHORT_DEEP_LINK_PROTOCOL) {
    return hasUrlSettingParams(params) ? params : null
  }
  if (proto !== 'http:' && proto !== 'https:') return null

  const payload = getUrlSettingsPayload(params)
  if (isRecord(payload) && Array.isArray(payload.profiles) && payload.profiles.length > 0) return params
  return isHttpUrl(params.get('apiUrl')) ? params : null
}

/** 生成导入确认对话框的说明。直接比较导入前后的设置，确认框描述的就是导入后的实际变化；所有展示文本都在这里经过安全处理，渲染层只按原样显示 */
export function describeImportLink(params: URLSearchParams, settings: AppSettings) {
  // 链接指向已删除的预置配置时，实际导入会先恢复它，预览也先补回再比较
  const ids = getExplicitUrlSettingsIds(params)
  const preset = getPresetConfig()
  const restoredProfiles = (preset?.profiles ?? []).filter((profile) =>
    ids.profileIds.includes(profile.id) && !settings.profiles.some((item) => item.id === profile.id))
  const restoredProviders = (preset?.customProviders ?? []).filter((provider) =>
    ids.providerIds.includes(provider.id) && !settings.customProviders.some((item) => item.id === provider.id))
  const current = restoredProfiles.length || restoredProviders.length
    ? normalizeSettings({
        ...settings,
        customProviders: [...settings.customProviders, ...restoredProviders],
        profiles: [...settings.profiles, ...restoredProfiles],
      })
    : settings
  const next = normalizeSettings({ ...current, ...buildSettingsFromUrlParams(current, params) })

  // 链接内容不可信：先把空白折叠成空格，防止伪造换行；名称等过长时截断，主机名始终完整显示
  const text = (value: string) => value.replace(/\s+/g, ' ').trim()
  const clip = (value: string, max = 80) => {
    const v = text(value)
    return v.length > max ? `${v.slice(0, max)}…` : v
  }
  const empty = { text: '（空）', hint: true }
  const name = (value: string) => clip(value) || '（空）'
  const literal = (value: string) => value ? { text: value } : empty
  const formatUrl = (value: string) => {
    try {
      // 输入和流程与 buildApiUrl 发请求时完全一致，不能先折叠空白：URL 解析会删除中间的 Tab 和换行，折叠成空格会让预览与实际主机不符
      const url = new URL(normalizeBaseUrl(value.trim()))
      return `${url.protocol}//${url.host}${clip(`${url.pathname}${url.search}`.replace(/^\/$/, ''), 40)}`
    } catch {
      // 无法解析时不截断，避免藏起真实地址
      return text(value)
    }
  }

  // 名称、地址、模型、Key 之外的配置字段，标签与设置界面一致；取值都转为可读文本并经过 clip
  const fixed = (value: string) => ({ text: value, fixed: true })
  const onOff = (value?: boolean) => fixed(value ? '开启' : '关闭')
  const fields: Array<[string, (profile: ApiProfile) => ImportLinkDiffValue]> = [
    // 自定义服务商的名称来自用户，按字面值显示
    ['服务商类型', (p) => getCustomProviderDefinition(next, p.provider) ? literal(clip(getApiProviderLabel(next, p.provider))) : fixed(getApiProviderLabel(next, p.provider))],
    ['API 代理', (p) => onOff(p.apiProxy)],
    ['API 接口', (p) => p.apiMode === 'responses' ? fixed('Responses API') : p.apiMode === 'images' ? fixed('Images API') : literal(clip(String(p.apiMode)))],
    ['首页选中的模型', (p) => literal(clip(p.selectedModel ?? ''))],
    ['图像生成模型', (p) => literal(clip(p.imageGenerationModel ?? ''))],
    ['推理强度', (p) => p.reasoningEffort ? literal(clip(p.reasoningEffort)) : fixed('默认')],
    ['流式传输', (p) => onOff(p.streamImages)],
    ['请求中间步骤图像数', (p) => literal(String(p.streamPartialImages ?? DEFAULT_STREAM_PARTIAL_IMAGES))],
    ['透明背景实现方式', (p) => p.transparentBackgroundMethod === 'local' ? fixed('本地后处理') : p.transparentBackgroundMethod === 'api' ? fixed('API 原生') : literal(clip(String(p.transparentBackgroundMethod)))],
    ['返回 Base64 图片数据', (p) => onOff(p.responseFormatB64Json)],
    ['Codex CLI 兼容模式', (p) => onOff(p.codexCli)],
    ['请求超时 (秒)', (p) => literal(clip(String(p.timeout)))],
    ['配置说明', (p) => literal(clip(p.description ?? ''))],
  ]
  // 上面已逐项展示的字段；其余字段（如其他服务商的草稿，可能含地址）有变化时统一提示
  const shownKeys = new Set(['name', 'baseUrl', 'model', 'apiKey', 'provider', 'apiProxy', 'apiMode', 'selectedModel', 'imageGenerationModel', 'reasoningEffort', 'streamImages', 'streamPartialImages', 'transparentBackgroundMethod', 'responseFormatB64Json', 'codexCli', 'timeout', 'description'])
  const hidden = (profile: ApiProfile) => JSON.stringify(Object.entries(profile).filter(([key]) => !shownKeys.has(key)))
  // 新增配置只有 + 行，值为空的字段没有意义，不列出
  const fieldRows = (before: ApiProfile, after: ApiProfile, showBefore: boolean): ImportLinkDiffRow[] => fields
    .filter(([, get]) => JSON.stringify(get(before)) !== JSON.stringify(get(after)) && (showBefore || !get(after).hint))
    .map(([label, get]) => showBefore ? { label, before: get(before), after: get(after) } : { label, after: get(after) })

  const oldById = new Map(current.profiles.map((profile) => [profile.id, profile]))
  const added = next.profiles.filter((profile) => !oldById.has(profile.id))
  const modified = next.profiles.filter((profile) => {
    const old = oldById.get(profile.id)
    return old && JSON.stringify(old) !== JSON.stringify(profile)
  })
  const providerIds = new Set(current.customProviders.map((provider) => provider.id))
  const providerNames = next.customProviders.filter((provider) => !providerIds.has(provider.id)).map((provider) => name(provider.name))

  // 改了地址的修改项排在最前；所有项全部列出，过多时由确认框内容区滚动
  modified.sort((a, b) => Number(b.baseUrl !== oldById.get(b.id)!.baseUrl) - Number(a.baseUrl !== oldById.get(a.id)!.baseUrl))
  const groups: ImportLinkDiffGroup[] = [
    ...modified.map((profile) => {
      const old = oldById.get(profile.id)!
      const urlChanged = old.baseUrl !== profile.baseUrl
      const keyKept = old.apiKey === profile.apiKey && Boolean(profile.apiKey)
      const rows: ImportLinkDiffRow[] = []
      if (old.name !== profile.name) rows.push({ label: '名称', before: literal(clip(old.name)), after: literal(clip(profile.name)) })
      if (urlChanged) rows.push({ label: 'API 地址', before: literal(formatUrl(old.baseUrl)), after: literal(formatUrl(profile.baseUrl)) })
      if (old.model !== profile.model) rows.push({ label: '模型', before: literal(clip(old.model)), after: literal(clip(profile.model)) })
      rows.push(...fieldRows(old, profile, true))
      // 只描述 Key 的来源，不显示原文
      if (old.apiKey !== profile.apiKey) rows.push({ label: 'API Key', before: old.apiKey ? { text: '已保存的 Key', hint: true } : empty, after: profile.apiKey ? { text: '链接中的 Key', hint: true } : empty })
      else if (keyKept) rows.push({ label: 'API Key', note: urlChanged ? '将继续使用该配置已保存的 API Key，并发送到新的 API 地址' : '将继续使用该配置已保存的 API Key' })
      if (hidden(old) !== hidden(profile)) rows.push({ label: '其他设置', note: '将修改该配置的其他内部设置' })
      return {
        title: `修改配置「${name(old.name)}」`,
        // 地址变了而 Key 沿用时，已保存的 Key 会被发往新地址，标题旁显示提示
        keyReuse: urlChanged && keyKept ? true : undefined,
        rows,
      }
    }),
    ...added.map((profile) => {
      // 与只含基本字段的同服务商配置比较，列出链接实际设置了的其他字段；旧版地址参数创建的配置会带上默认图像生成模型，基准也带上
      const base = normalizeSettings({
        ...next,
        profiles: [{ id: profile.id, name: profile.name, provider: profile.provider, baseUrl: profile.baseUrl, apiKey: profile.apiKey, model: profile.model, imageGenerationModel: createDefaultOpenAIProfile().imageGenerationModel }],
      }).profiles.find((item) => item.id === profile.id) ?? profile
      return {
        title: `新增配置「${name(profile.name)}」`,
        rows: [
          { label: 'API 地址', after: literal(formatUrl(profile.baseUrl)) },
          { label: '模型', after: literal(clip(profile.model)) },
          ...fieldRows(base, profile, false),
          profile.apiKey ? { label: 'API Key', after: { text: '链接中的 Key', hint: true } } : { label: 'API Key', note: '链接中未包含 API Key' },
        ],
      }
    }),
  ]
  const count = modified.length + added.length
  const insecureHosts = [...new Set([...modified, ...added].flatMap((profile) => {
    const trimmed = profile.baseUrl.trim()
    if (!/^http:\/\//i.test(trimmed)) return []
    try {
      const host = new URL(trimmed).host
      return host === 'localhost' || host.startsWith('127.') ? [] : [host]
    } catch {
      return []
    }
  }))]
  const restoredNames = [...restoredProviders, ...restoredProfiles].map((item) => name(item.name))

  const switched = next.activeProfileId !== current.activeProfileId
    ? next.profiles.find((profile) => profile.id === next.activeProfileId)
    : undefined
  // 只涉及一个配置时下方分组已说明一切，摘要只保留提醒；多个时数量为 0 的分类不写，两类都有时才补充总数
  const counts = [
    ...(modified.length ? [`修改 ${modified.length} 个`] : []),
    ...(added.length ? [`新增 ${added.length} 个`] : []),
  ]
  const summary = count === 1
    ? '请只导入来源可信的链接。'
    : count
      ? `链接将${counts.join('、')}配置${counts.length > 1 ? `，共 ${count} 个` : ''}。请只导入来源可信的链接。`
      : providerNames.length
        ? `链接将新增 ${providerNames.length} 个自定义服务商。请只导入来源可信的链接。`
        : switched
          ? `已存在相同的配置，导入后将切换到「${name(switched.name)}」。`
          : restoredNames.length
            ? '链接将恢复已删除的预置配置。'
            : '链接中的配置不会改变当前设置（已存在相同配置，或受当前部署限制）。'

  return {
    summary,
    notes: [
      ...(restoredNames.length ? [`将恢复预置配置：${restoredNames.join('、')}`] : []),
      ...(providerNames.length ? [`新增自定义服务商：${providerNames.join('、')}`] : []),
      // 只新增服务商时摘要描述服务商，切换信息放在附注中
      ...(!count && providerNames.length && switched ? [`导入后将切换到「${name(switched.name)}」`] : []),
      ...insecureHosts.length ? [`非 HTTPS 地址，请确认来源可信：${insecureHosts.join('、')}`] : [],
    ],
    groups,
  }
}
