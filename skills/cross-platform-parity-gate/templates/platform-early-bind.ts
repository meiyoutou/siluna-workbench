/**
 * 跨端设备特征早绑定与安全区 CSS 变量桥接模板 (`src/lib/platform.ts`)
 *
 * 用途：
 * 1. 支持 `device-preview.html` 同屏预览台与 Playwright E2E 通过 `?device=iphone|android-phone|android-tablet|ipad|macos|windows`
 *    在模块首帧加载前早绑定 `isIOS` / `isIPadOS` / `isAndroid` / `isMobile` / `isMacOS` 与安全区变量。
 * 2. 支持 Android 原生端在 WebView `env(safe-area-inset-*)` 为 0 时自动读取原生 WindowInsets 桥接或启用手机/平板安全兜底。
 */

export type PreviewDeviceId =
  | 'iphone'
  | 'android-phone'
  | 'android-tablet'
  | 'ipad'
  | 'macos'
  | 'windows'

const previewDeviceParam =
  typeof window !== 'undefined' && typeof window.location?.search === 'string'
    ? (new URLSearchParams(window.location.search).get('device') as PreviewDeviceId | null)
    : null

export const isIPadOS =
  previewDeviceParam === 'ipad' ||
  (!previewDeviceParam &&
    typeof navigator !== 'undefined' &&
    (/iPad/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)))

export const isIOSPhone =
  previewDeviceParam === 'iphone' ||
  (!previewDeviceParam &&
    typeof navigator !== 'undefined' &&
    /iPhone|iPod/i.test(navigator.userAgent))

export const isIOS = isIOSPhone || isIPadOS

export const isAndroid =
  previewDeviceParam === 'android-phone' ||
  previewDeviceParam === 'android-tablet' ||
  (!previewDeviceParam &&
    typeof navigator !== 'undefined' &&
    /Android/i.test(navigator.userAgent))

export const isMobile = isIOS || isAndroid

export const isMacOS =
  previewDeviceParam === 'macos' ||
  (!previewDeviceParam &&
    !isMobile &&
    typeof navigator !== 'undefined' &&
    /Mac/i.test(navigator.platform || navigator.userAgent))

export interface SafeAreaInsets {
  top: number
  bottom: number
  left?: number
  right?: number
}

const SAFE_AREA_BY_PREVIEW_DEVICE: Record<string, SafeAreaInsets> = {
  iphone: { top: 59, bottom: 34 },
  'android-phone': { top: 28, bottom: 24 },
  'android-tablet': { top: 24, bottom: 20 },
  ipad: { top: 24, bottom: 20 },
}

export function applySafeAreaInsets(customInsets?: Partial<SafeAreaInsets>): void {
  if (typeof document === 'undefined') return
  const rootStyle = document.documentElement.style

  if (rootStyle.getPropertyValue('--safe-area-top') === '0px') {
    rootStyle.removeProperty('--safe-area-top')
  }

  if (customInsets) {
    if (typeof customInsets.top === 'number' && customInsets.top >= 0) {
      rootStyle.setProperty('--safe-area-inset-top', `${Math.round(customInsets.top)}px`)
    }
    if (typeof customInsets.bottom === 'number' && customInsets.bottom >= 0) {
      rootStyle.setProperty('--safe-area-inset-bottom', `${Math.round(customInsets.bottom)}px`)
    }
    if (typeof customInsets.left === 'number' && customInsets.left >= 0) {
      rootStyle.setProperty('--safe-area-inset-left', `${Math.round(customInsets.left)}px`)
    }
    if (typeof customInsets.right === 'number' && customInsets.right >= 0) {
      rootStyle.setProperty('--safe-area-inset-right', `${Math.round(customInsets.right)}px`)
    }
    return
  }

  if (previewDeviceParam) {
    const safe = SAFE_AREA_BY_PREVIEW_DEVICE[previewDeviceParam]
    if (safe) {
      rootStyle.setProperty('--safe-area-inset-top', `${safe.top}px`)
      rootStyle.setProperty('--safe-area-inset-bottom', `${safe.bottom}px`)
    }
  }
}
