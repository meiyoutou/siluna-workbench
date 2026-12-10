/**
 * 通用客户端唤醒链接解析与切回前台剪贴板自动识别模块 (`wakeup-receiver.ts`)
 *
 * 配合 `assets/wakeup-bridge.html` 中转页使用，支持：
 * 1. 解析 HTTPS 唤醒链接 (`https://<domain>/open/?prompt=...`)
 * 2. 解析自定义协议与 Web+ 协议 (`<scheme>://generate?...`, `web+<scheme>://generate?...`)
 * 3. 在用户从 DeepSeek / 豆包 / 微信等内置 WebView 切回 App 前台时 (`visibilitychange` / `focus`)，
 *    自动检测剪贴板中的 `<scheme>://generate?...` 口令并无感填入（同一口令防重复触发）。
 */

export interface WakeupPayload {
  prompt: string
  rawJsonPrompt?: string
  size?: string
  dpi?: 'auto' | number
  quality?: 'auto' | 'low' | 'medium' | 'high'
  model?: string
  images?: string[]
  referenceSlots?: (string | null)[]
  autoSubmit?: boolean
}

const imageKey = /^(image|images|ref|refs|ref_image|ref_images|reference_image|reference_images|参考图)$/i
const autoEnabled = (value: unknown) => /^(1|true|yes)$/i.test(String(value).trim())

function imageSlots(value: unknown): (string | null)[] {
  const parse = (entry: unknown) => {
    const text = typeof entry === 'object' && entry && 'url' in entry ? entry.url : entry
    if (typeof text !== 'string' || /\s/.test(text.trim())) return null
    if (/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/i.test(text.trim())) return text.trim()
    try {
      const url = new URL(text)
      return /^https?:$/.test(url.protocol) ? text.trim() : null
    } catch {
      return null
    }
  }
  if (Array.isArray(value)) return value.map(parse)
  if (typeof value !== 'string' || /^data:image\//i.test(value.trim())) return [parse(value)]
  if (value.trimStart().startsWith('[')) {
    try {
      const list: unknown = JSON.parse(value)
      if (Array.isArray(list)) return list.map(parse)
    } catch {
      return [null]
    }
  }
  return value.split(/[\n|]|,\s*(?=https?:\/\/|data:image\/)/i).map(parse)
}

export function parseWakeupUrl(
  rawUrl: string,
  allowedSchemes: string[] = ['siluna', 'siluna-workbench', 'web+siluna'],
): WakeupPayload | null {
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > 262144) return null

  let searchParams: URLSearchParams | null = null
  try {
    const parsed = new URL(trimmed)
    const proto = parsed.protocol.replace(/:$/, '').toLowerCase()
    if (proto === 'http' || proto === 'https' || allowedSchemes.includes(proto)) {
      searchParams = new URLSearchParams(parsed.search)
      const rawHash = parsed.hash ? parsed.hash.slice(1).trim() : ''
      if (rawHash && rawHash.includes('=')) {
        const hashParams = new URLSearchParams(rawHash.replace(/^[/?]+/, ''))
        hashParams.forEach((v, k) => {
          if (imageKey.test(k)) searchParams!.append(k, v)
          else if (!searchParams!.has(k)) searchParams!.set(k, v)
        })
      }
    }
  } catch {
    const qIndex = trimmed.indexOf('?')
    const hIndex = trimmed.indexOf('#')
    const startIdx = qIndex >= 0 ? qIndex : hIndex
    if (startIdx >= 0) {
      searchParams = new URLSearchParams(trimmed.slice(startIdx + 1))
    }
  }

  if (!searchParams) return null
  const rawPrompt = (searchParams.get('prompt') ?? searchParams.get('json') ?? searchParams.get('payload') ?? '').trim()
  if (!rawPrompt) return null

  let prompt = rawPrompt
  let rawJsonPrompt: string | undefined
  let jsonAuto: unknown
  const referenceSlots = Array.from(searchParams).flatMap(([key, value]) => imageKey.test(key) ? imageSlots(value) : [])
  if (rawPrompt.startsWith('{') && rawPrompt.endsWith('}')) {
    try {
      const parsedJson = JSON.parse(rawPrompt) as Record<string, unknown>
      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        rawJsonPrompt = rawPrompt
        for (const [key, value] of Object.entries(parsedJson)) {
          if (imageKey.test(key)) referenceSlots.push(...imageSlots(value))
        }
        jsonAuto = parsedJson.auto ?? parsedJson.submit
        const parts = [parsedJson.subject, parsedJson.scene, parsedJson.prompt, parsedJson.style, parsedJson.lighting]
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        if (typeof parsedJson.natural_prompt === 'string' && parsedJson.natural_prompt.trim()) prompt = parsedJson.natural_prompt
        else if (parts.length > 0) prompt = parts.join('，')
      }
      if (prompt.length > 32000) return null
    } catch {
      // keep rawPrompt as plain text
    }
  }

  if (/^<?\s*编码后的紧凑\s*JSON\s*>?$/i.test(prompt.trim())) return null

  const size = searchParams.get('size') || searchParams.get('ratio') || undefined
  const rawDpi = searchParams.get('dpi')
  const dpi =
    rawDpi === 'auto'
      ? 'auto'
      : rawDpi && Number.isFinite(Number(rawDpi))
        ? Number(rawDpi)
        : undefined
  const rawQuality = searchParams.get('quality')
  const quality =
    rawQuality === 'low' || rawQuality === 'medium' || rawQuality === 'high' || rawQuality === 'auto'
      ? rawQuality
      : undefined
  const model = searchParams.get('model') || undefined
  const images = referenceSlots.filter((url): url is string => url !== null)
  const auto = searchParams.get('auto') ?? searchParams.get('submit') ?? jsonAuto
  // This is a request, not permission to submit without validating the loaded references and draft.
  const autoSubmit = autoEnabled(auto) && referenceSlots.length <= 16 && new Set(images).size === referenceSlots.length

  return {
    prompt,
    ...(rawJsonPrompt ? { rawJsonPrompt } : {}),
    size,
    ...(dpi !== undefined ? { dpi } : {}),
    quality,
    model,
    ...(images.length > 0 ? { images } : {}),
    ...(referenceSlots.length > 0 ? { referenceSlots } : {}),
    autoSubmit,
  }
}

/**
 * 监听窗口切回前台并尝试从剪贴板读取中转页写入的 `<scheme>://generate?...` 唤醒口令
 */
export function registerForegroundClipboardWakeup(options: {
  readClipboardText: () => Promise<string>
  onWakeup: (payload: WakeupPayload) => void
  allowedSchemes?: string[]
}): () => void {
  let lastConsumedToken = ''

  const checkClipboard = async () => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    try {
      const text = (await options.readClipboardText())?.trim()
      if (!text || text === lastConsumedToken) return
      const schemes = options.allowedSchemes ?? ['siluna', 'siluna-workbench', 'web+siluna']
      const matchedScheme = schemes.some((s) => text.toLowerCase().startsWith(`${s.toLowerCase()}://`))
      if (!matchedScheme) return

      const payload = parseWakeupUrl(text, schemes)
      if (!payload) return
      lastConsumedToken = text
      options.onWakeup({ ...payload, autoSubmit: false })
    } catch {
      // 忽略剪贴板权限拒绝或读取异常
    }
  }

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      void checkClipboard()
    }
  }
  const handleFocus = () => {
    void checkClipboard()
  }

  window.addEventListener('focus', handleFocus)
  document.addEventListener('visibilitychange', handleVisibility)

  return () => {
    window.removeEventListener('focus', handleFocus)
    document.removeEventListener('visibilitychange', handleVisibility)
  }
}
