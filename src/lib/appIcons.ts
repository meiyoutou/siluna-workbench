export type BuiltinAppIconId =
  | 'cinnabar'
  | 'black'
  | 'ivory'
  | 'indigo'
  | 'ink-nest'
  | 'ink-moon'
  | 'oracle-moon-ios'
  | 'c-fold'
  | 'legacy-panda'
  | 'legacy-frame'
  | 'legacy-scroll'
  | 'legacy-p'

export type CustomAppIconId = `custom:${string}`
export type AppIconId = BuiltinAppIconId | CustomAppIconId

export interface CustomAppIconItem {
  id: CustomAppIconId
  name: string
  dataUrl: string
  createdAt: number
}

export interface AppIconPreset {
  id: AppIconId
  name: string
  subtitle: string
  badge?: string
  group: 'calligraphy' | 'history' | 'custom'
  src: string
  svgSrc?: string
  /** 图标本体是否为透明底飞白字纹 */
  isTransparentGlyph?: boolean
  /** 预览底座色（用于保证浅色/深色字纹在任意主题下清晰可见） */
  previewBgClass: string
  accentHex: string
}

export const DEFAULT_APP_ICON_ID: AppIconId = 'cinnabar'
const CUSTOM_APP_ICONS_STORAGE_KEY = 'siluna_custom_app_icons_v1'
const MAX_CUSTOM_APP_ICONS = 24
let memoryCustomAppIcons: CustomAppIconItem[] = []

export function getCustomAppIcons(): CustomAppIconItem[] {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
      return [...memoryCustomAppIcons]
    }
    const raw = localStorage.getItem(CUSTOM_APP_ICONS_STORAGE_KEY)
    if (!raw) return [...memoryCustomAppIcons]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...memoryCustomAppIcons]
    const valid = parsed.filter(
      (item): item is CustomAppIconItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        item.id.startsWith('custom:') &&
        typeof item.dataUrl === 'string' &&
        item.dataUrl.startsWith('data:image/'),
    )
    memoryCustomAppIcons = valid
    return valid
  } catch {
    return [...memoryCustomAppIcons]
  }
}

function notifyAppIconChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('siluna:app-icon-changed'))
  }
}

function writeCustomAppIcons(items: CustomAppIconItem[]): void {
  const bounded = items.slice(0, MAX_CUSTOM_APP_ICONS)
  memoryCustomAppIcons = bounded
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(
        CUSTOM_APP_ICONS_STORAGE_KEY,
        JSON.stringify(bounded),
      )
    }
  } catch {
    // ignore storage errors
  }
  notifyAppIconChanged()
}

export function addCustomAppIcon(name: string, dataUrl: string): CustomAppIconItem {
  const cleanName = (name || '自定义图标').replace(/\.[^.]+$/, '').trim().slice(0, 24) || '自定义图标'
  const item: CustomAppIconItem = {
    id: `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    dataUrl,
    createdAt: Date.now(),
  }
  const next = [item, ...getCustomAppIcons()].slice(0, MAX_CUSTOM_APP_ICONS)
  writeCustomAppIcons(next)
  return item
}

export function removeCustomAppIcon(id: string): CustomAppIconItem[] {
  const next = getCustomAppIcons().filter((item) => item.id !== id)
  writeCustomAppIcons(next)
  return next
}

export async function compressCustomAppIconFile(
  file: File,
  maxSide = 160,
): Promise<{ name: string; dataUrl: string }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图标文件失败'))
    reader.readAsDataURL(file)
  })
  if (typeof document === 'undefined') {
    return { name: file.name, dataUrl: rawDataUrl }
  }
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || maxSide
        const h = img.naturalHeight || img.height || maxSide
        const scale = Math.min(1, maxSide / Math.max(w, h))
        const targetW = Math.max(1, Math.round(w * scale))
        const targetH = Math.max(1, Math.round(h * scale))
        const canvas = document.createElement('canvas')
        canvas.width = targetW
        canvas.height = targetH
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve({ name: file.name, dataUrl: rawDataUrl })
          return
        }
        ctx.drawImage(img, 0, 0, targetW, targetH)
        const compressed = canvas.toDataURL('image/png')
        resolve({ name: file.name, dataUrl: compressed || rawDataUrl })
      } catch {
        resolve({ name: file.name, dataUrl: rawDataUrl })
      }
    }
    img.onerror = () => resolve({ name: file.name, dataUrl: rawDataUrl })
    img.src = rawDataUrl
  })
}

export const APP_ICON_PRESETS: readonly AppIconPreset[] = [
  {
    id: 'cinnabar',
    name: '古印朱砂红',
    subtitle: '品牌印章 · 默认主图标',
    badge: '默认',
    group: 'calligraphy',
    src: './brand-icons/siluna-logo-cinnabar.png',
    svgSrc: './brand-icons/siluna-logo-cinnabar.svg',
    isTransparentGlyph: true,
    previewBgClass: 'bg-[#FAF6EE] dark:bg-[#181414] ring-1 ring-[#C23828]/20',
    accentHex: '#C23828',
  },
  {
    id: 'black',
    name: '松烟焦墨黑',
    subtitle: '浅色 UI 主力 · 浓墨枯笔',
    badge: '浅色主力',
    group: 'calligraphy',
    src: './brand-icons/siluna-logo-black.png',
    svgSrc: './brand-icons/siluna-logo-black.svg',
    isTransparentGlyph: true,
    previewBgClass: 'bg-[#F6F5F1] dark:bg-[#ECE8DF] ring-1 ring-black/10',
    accentHex: '#1A1E26',
  },
  {
    id: 'ivory',
    name: '宣纸象牙白',
    subtitle: '深色模式 · 温润宣纸白',
    badge: '深色模式',
    group: 'calligraphy',
    src: './brand-icons/siluna-logo-ivory.png',
    svgSrc: './brand-icons/siluna-logo-ivory.svg',
    isTransparentGlyph: true,
    previewBgClass: 'bg-[#12151E] dark:bg-[#0D1017] ring-1 ring-white/15',
    accentHex: '#EAE0CC',
  },
  {
    id: 'indigo',
    name: '徽墨青黛',
    subtitle: '科技水墨 · 沉稳青黛墨',
    badge: '科技水墨',
    group: 'calligraphy',
    src: './brand-icons/siluna-logo-indigo.png',
    svgSrc: './brand-icons/siluna-logo-indigo.svg',
    isTransparentGlyph: true,
    previewBgClass: 'bg-[#F2F6FA] dark:bg-[#131C2B] ring-1 ring-[#335882]/25',
    accentHex: '#254467',
  },
  {
    id: 'ink-nest',
    name: '焦墨飞白圆巢',
    subtitle: '12.5 枯笔环巢 · 透明底水墨',
    badge: '12.5',
    group: 'calligraphy',
    src: './brand-icons/siluna-logo-ink-nest.png',
    isTransparentGlyph: true,
    previewBgClass: 'bg-[#FAF6EE] dark:bg-[#22201C] ring-1 ring-black/10 dark:ring-white/15',
    accentHex: '#231F20',
  },
  {
    id: 'ink-moon',
    name: '禅意水墨弦月',
    subtitle: '12.6 泼墨圆相 · 透明底水墨',
    badge: '12.6',
    group: 'calligraphy',
    src: './brand-icons/siluna-logo-ink-moon.png',
    isTransparentGlyph: true,
    previewBgClass: 'bg-[#F4F6F8] dark:bg-[#1A1E29] ring-1 ring-black/10 dark:ring-white/15',
    accentHex: '#2C3545',
  },
  {
    id: 'oracle-moon-ios',
    name: '甲骨玄月 · 手机满幅版',
    subtitle: '满幅玄墨 · 移动端主屏版',
    badge: 'v1.8.8',
    group: 'history',
    src: './brand-icons/siluna-oracle-moon-ios.png',
    previewBgClass: 'bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10',
    accentHex: '#D8893E',
  },
  {
    id: 'c-fold',
    name: '折角画卷 · C-Fold',
    subtitle: '极简黑底折角画卷',
    badge: 'v1.8.0',
    group: 'history',
    src: './brand-icons/history-c-fold.svg',
    svgSrc: './brand-icons/history-c-fold.svg',
    previewBgClass: 'bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10',
    accentHex: '#18181B',
  },
  {
    id: 'legacy-panda',
    name: '星芒灵熊 · 初代经典',
    subtitle: '初代黑白星芒熊猫图标',
    badge: 'v1.0',
    group: 'history',
    src: './brand-icons/history-panda.svg',
    svgSrc: './brand-icons/history-panda.svg',
    previewBgClass: 'bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10',
    accentHex: '#27272A',
  },
  {
    id: 'legacy-frame',
    name: '双叠画框 · 星芒画板',
    subtitle: '历史上传候选图标 B',
    badge: '历史方案',
    group: 'history',
    src: './brand-icons/history-option-b.svg',
    svgSrc: './brand-icons/history-option-b.svg',
    previewBgClass: 'bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10',
    accentHex: '#18181B',
  },
  {
    id: 'legacy-scroll',
    name: '折页画板 · 灵感圆点',
    subtitle: '历史上传候选图标 C',
    badge: '历史方案',
    group: 'history',
    src: './brand-icons/history-option-c.svg',
    svgSrc: './brand-icons/history-option-c.svg',
    previewBgClass: 'bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10',
    accentHex: '#18181B',
  },
  {
    id: 'legacy-p',
    name: '灵动光标 · P 标',
    subtitle: '历史上传候选图标 A',
    badge: '历史方案',
    group: 'history',
    src: './brand-icons/history-option-a.svg',
    svgSrc: './brand-icons/history-option-a.svg',
    previewBgClass: 'bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10',
    accentHex: '#18181B',
  },
] as const

const VALID_APP_ICON_IDS = new Set<AppIconId>(APP_ICON_PRESETS.map((item) => item.id))

export function normalizeAppIconId(value: unknown): AppIconId {
  if (typeof value === 'string') {
    if (value === 'oracle-moon-macos') {
      return 'oracle-moon-ios'
    }
    if (VALID_APP_ICON_IDS.has(value as AppIconId)) {
      return value as AppIconId
    }
    if (value.startsWith('custom:') && getCustomAppIcons().some((item) => item.id === value)) {
      return value as CustomAppIconId
    }
  }
  return DEFAULT_APP_ICON_ID
}

export function getAppIconPreset(id?: string | null): AppIconPreset {
  const normalized = normalizeAppIconId(id)
  if (normalized.startsWith('custom:')) {
    const customItem = getCustomAppIcons().find((item) => item.id === normalized)
    if (customItem) {
      return {
        id: customItem.id,
        name: customItem.name,
        subtitle: '自定义上传图标',
        badge: '自定义',
        group: 'custom',
        src: customItem.dataUrl,
        previewBgClass: 'bg-slate-100/80 dark:bg-white/[0.05] ring-1 ring-black/5 dark:ring-white/10',
        accentHex: '#18181B',
      }
    }
  }
  return APP_ICON_PRESETS.find((item) => item.id === normalized) ?? APP_ICON_PRESETS[0]
}

const GLYPH_BG_HEX: Record<string, { fill: string; stroke: string }> = {
  cinnabar: { fill: '#FAF6EE', stroke: '#E0D4C0' },
  black: { fill: '#F6F5F1', stroke: '#DAD6CC' },
  ivory: { fill: '#12151E', stroke: '#2A3040' },
  indigo: { fill: '#F2F6FA', stroke: '#CCD8E6' },
  'ink-nest': { fill: '#FAF6EE', stroke: '#DED5C3' },
  'ink-moon': { fill: '#F4F6F8', stroke: '#D5DCE6' },
}

export interface DesktopIconPayload {
  pngBytes: Uint8Array
  rgbaBytes: Uint8Array
  size: number
}

export async function renderAppIconDesktopPayload(
  preset: AppIconPreset,
  size = 256,
  options?: { transparentBg?: boolean },
): Promise<DesktopIconPayload | null> {
  if (typeof document === 'undefined') return null
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(null)
          return
        }
        if (preset.isTransparentGlyph && !options?.transparentBg) {
          const palette = GLYPH_BG_HEX[preset.id] ?? GLYPH_BG_HEX.cinnabar
          const pad = Math.round(size * 0.06)
          const box = size - pad * 2
          const radius = Math.round(box * 0.225)
          ctx.beginPath()
          ctx.roundRect(pad, pad, box, box, radius)
          ctx.fillStyle = palette.fill
          ctx.fill()
          ctx.lineWidth = Math.max(1.5, size * 0.015)
          ctx.strokeStyle = palette.stroke
          ctx.stroke()
          const drawSize = Math.round(box * 0.78)
          const offset = Math.round((size - drawSize) / 2)
          ctx.drawImage(img, offset, offset, drawSize, drawSize)
        } else {
          ctx.drawImage(img, 0, 0, size, size)
        }
        const imageData = ctx.getImageData(0, 0, size, size)
        const rgbaBytes = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength)
        canvas.toBlob((blob) => {
          if (!blob) {
            resolve(null)
            return
          }
          blob.arrayBuffer().then((buf) => resolve({
            pngBytes: new Uint8Array(buf),
            rgbaBytes,
            size,
          })).catch(() => resolve(null))
        }, 'image/png')
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = preset.src
  })
}

export async function renderAppIconPngBytes(
  preset: AppIconPreset,
  size = 128,
  options?: { transparentBg?: boolean },
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(null)
          return
        }
        if (preset.isTransparentGlyph && !options?.transparentBg) {
          const palette = GLYPH_BG_HEX[preset.id] ?? GLYPH_BG_HEX.cinnabar
          const pad = Math.round(size * 0.06)
          const box = size - pad * 2
          const radius = Math.round(box * 0.225)
          ctx.beginPath()
          ctx.roundRect(pad, pad, box, box, radius)
          ctx.fillStyle = palette.fill
          ctx.fill()
          ctx.lineWidth = Math.max(1.5, size * 0.015)
          ctx.strokeStyle = palette.stroke
          ctx.stroke()
          const drawSize = Math.round(box * 0.78)
          const offset = Math.round((size - drawSize) / 2)
          ctx.drawImage(img, offset, offset, drawSize, drawSize)
        } else {
          ctx.drawImage(img, 0, 0, size, size)
        }
        canvas.toBlob((blob) => {
          if (!blob) {
            resolve(null)
            return
          }
          blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf))).catch(() => resolve(null))
        }, 'image/png')
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = preset.src
  })
}

export async function renderAppIconDataUrl(
  preset: AppIconPreset,
  size = 192,
  options?: { transparentBg?: boolean },
): Promise<string | null> {
  if (typeof document === 'undefined') return null
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(null)
          return
        }
        if (preset.isTransparentGlyph && !options?.transparentBg) {
          const palette = GLYPH_BG_HEX[preset.id] ?? GLYPH_BG_HEX.cinnabar
          const pad = Math.round(size * 0.04)
          const box = size - pad * 2
          const radius = Math.round(box * 0.225)
          ctx.beginPath()
          ctx.roundRect(pad, pad, box, box, radius)
          ctx.fillStyle = palette.fill
          ctx.fill()
          ctx.lineWidth = Math.max(1.5, size * 0.015)
          ctx.strokeStyle = palette.stroke
          ctx.stroke()
          const drawSize = Math.round(box * 0.8)
          const offset = Math.round((size - drawSize) / 2)
          ctx.drawImage(img, offset, offset, drawSize, drawSize)
        } else {
          ctx.drawImage(img, 0, 0, size, size)
        }
        resolve(canvas.toDataURL('image/png'))
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = preset.src
  })
}

export function hasAndroidAppIconBridge(): boolean {
  if (typeof window === 'undefined') return false
  const bridge = (window as Window & {
    __SILUNA_ANDROID__?: {
      setAppIcon?: (iconId: string, base64Png: string, exitAndRefresh: boolean) => boolean
      getAppIcon?: () => string
    }
  }).__SILUNA_ANDROID__
  return typeof bridge?.setAppIcon === 'function'
}

export function getAndroidSavedAppIcon(): AppIconId | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as Window & {
    __SILUNA_ANDROID__?: {
      getAppIcon?: () => string
    }
  }).__SILUNA_ANDROID__
  if (typeof bridge?.getAppIcon !== 'function') return null
  try {
    const raw = bridge.getAppIcon()
    if (!raw) return null
    return normalizeAppIconId(raw)
  } catch {
    return null
  }
}

export async function syncAndroidTaskIcon(
  iconId?: string | null,
  options?: { transparentBg?: boolean },
): Promise<boolean> {
  if (typeof window === 'undefined') return false
  const bridge = (window as Window & {
    __SILUNA_ANDROID__?: { setTaskIcon?: (base64Png: string) => boolean }
  }).__SILUNA_ANDROID__
  if (typeof bridge?.setTaskIcon !== 'function') return false
  const preset = getAppIconPreset(iconId)
  const dataUrl = await renderAppIconDataUrl(preset, 192, { transparentBg: options?.transparentBg })
  const base64Png = dataUrl && dataUrl.includes(',') ? dataUrl.split(',')[1] || '' : ''
  if (!base64Png) return false
  try {
    return Boolean(bridge.setTaskIcon(base64Png))
  } catch {
    return false
  }
}

export async function syncAndroidLauncherIcon(
  iconId?: string | null,
  options?: { exitAndRefresh?: boolean; transparentBg?: boolean },
): Promise<boolean> {
  if (typeof window === 'undefined') return false
  const bridge = (window as Window & {
    __SILUNA_ANDROID__?: { setAppIcon?: (iconId: string, base64Png: string, exitAndRefresh: boolean) => boolean }
  }).__SILUNA_ANDROID__
  if (typeof bridge?.setAppIcon !== 'function') return false
  const preset = getAppIconPreset(iconId)
  const dataUrl = await renderAppIconDataUrl(preset, 192, { transparentBg: options?.transparentBg })
  const base64Png = dataUrl && dataUrl.includes(',') ? dataUrl.split(',')[1] || '' : ''
  try {
    return Boolean(bridge.setAppIcon(preset.id, base64Png, Boolean(options?.exitAndRefresh)))
  } catch {
    return false
  }
}

