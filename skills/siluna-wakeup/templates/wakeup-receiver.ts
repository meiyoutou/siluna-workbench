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
  size?: string
  quality?: 'auto' | 'low' | 'medium' | 'high'
  model?: string
  autoSubmit?: boolean
}

export function parseWakeupUrl(
  rawUrl: string,
  allowedSchemes: string[] = ['siluna', 'siluna-workbench', 'web+siluna'],
): WakeupPayload | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null

  let searchParams: URLSearchParams | null = null
  try {
    const parsed = new URL(trimmed)
    const proto = parsed.protocol.replace(/:$/, '').toLowerCase()
    if (proto === 'http' || proto === 'https') {
      searchParams = parsed.searchParams
    } else if (allowedSchemes.includes(proto)) {
      searchParams = parsed.searchParams
    }
  } catch {
    const qIndex = trimmed.indexOf('?')
    if (qIndex >= 0) {
      searchParams = new URLSearchParams(trimmed.slice(qIndex + 1))
    }
  }

  if (!searchParams) return null
  const prompt = (searchParams.get('prompt') || '').trim()
  if (!prompt || prompt.length > 4000) return null

  const size = searchParams.get('size') || searchParams.get('ratio') || undefined
  const rawQuality = searchParams.get('quality')
  const quality =
    rawQuality === 'low' || rawQuality === 'medium' || rawQuality === 'high' || rawQuality === 'auto'
      ? rawQuality
      : undefined
  const model = searchParams.get('model') || undefined
  const auto = searchParams.get('auto')
  const autoSubmit = auto === '1' || auto === 'true'

  return { prompt, size, quality, model, autoSubmit }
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
      options.onWakeup(payload)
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
