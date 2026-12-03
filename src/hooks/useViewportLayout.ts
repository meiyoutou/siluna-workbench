import { useEffect, useState } from 'react'
import { isTouchDevice } from '../lib/platform'

export type LayoutTier = 'phone' | 'tablet' | 'desktop'

export interface ViewportLayout {
  width: number
  height: number
  /** 按实时窗口宽度划分：phone (<680px，含手机与安卓平板窄分屏) / tablet (680-1079px，含 iPad 竖屏、折叠屏与 50% 分屏) / desktop (≥1080px，含桌面端与安卓宽屏平板横屏) */
  tier: LayoutTier
  isPhone: boolean
  isTablet: boolean
  isDesktop: boolean
  /** 软键盘是否弹起（仅触控设备上依据 visualViewport 差值判定） */
  keyboardOpen: boolean
  /** 软键盘在视口底部占据的高度（px） */
  keyboardInset: number
}

export function classifyLayoutTier(width: number): LayoutTier {
  if (width < 680) return 'phone'
  if (width < 1080) return 'tablet'
  return 'desktop'
}

let maxPortraitHeight = 0
let maxLandscapeHeight = 0

function isEditableElementFocused(): boolean {
  if (typeof document === 'undefined') return false
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable
}

function readNativeImeInset(): number {
  if (typeof window === 'undefined') return 0
  const bridge = (window as unknown as {
    __SILUNA_ANDROID__?: { getSafeAreaInsetsJson?: () => string }
    __SILUNA_KEYBOARD_INSET__?: unknown
  })
  if (typeof bridge.__SILUNA_ANDROID__?.getSafeAreaInsetsJson === 'function') {
    try {
      const rawJson = bridge.__SILUNA_ANDROID__.getSafeAreaInsetsJson()
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as { ime?: number }
        if (typeof parsed.ime === 'number' && Number.isFinite(parsed.ime) && parsed.ime >= 0) {
          bridge.__SILUNA_KEYBOARD_INSET__ = Math.round(parsed.ime)
          return Math.round(parsed.ime)
        }
      }
    } catch {
      // fall through
    }
  }
  const raw = bridge.__SILUNA_KEYBOARD_INSET__
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw)
  }
  const vk = (navigator as unknown as { virtualKeyboard?: { boundingRect?: { height?: number } } }).virtualKeyboard
  const vkHeight = vk?.boundingRect?.height
  if (typeof vkHeight === 'number' && Number.isFinite(vkHeight) && vkHeight > 0) {
    return Math.round(vkHeight)
  }
  return 0
}

function readViewportLayout(): ViewportLayout {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 820,
      tier: 'desktop',
      isPhone: false,
      isTablet: false,
      isDesktop: true,
      keyboardOpen: false,
      keyboardInset: 0,
    }
  }
  const vv = window.visualViewport
  const width = Math.round(vv?.width ?? window.innerWidth)
  const layoutHeight = window.innerHeight
  const visibleHeight = Math.round(vv?.height ?? layoutHeight)
  const offsetTop = Math.round(vv?.offsetTop ?? 0)

  const isPortrait = width <= layoutHeight
  if (isPortrait) {
    if (layoutHeight > maxPortraitHeight) maxPortraitHeight = layoutHeight
  } else if (layoutHeight > maxLandscapeHeight) {
    maxLandscapeHeight = layoutHeight
  }
  const baselineHeight = isPortrait ? maxPortraitHeight : maxLandscapeHeight
  const layoutShrink = Math.max(0, baselineHeight - layoutHeight)

  const vvInset = Math.max(0, Math.round(layoutHeight - visibleHeight - offsetTop))
  const nativeImeInset = readNativeImeInset()
  const touchOrMobile = isTouchDevice || width < 1080

  // 统一计算软键盘覆盖高度：
  // 1) visualViewport 收缩差值 vvInset（iOS / Chrome 108+ visual 模式 / E2E 仿真）
  // 2) Android 原生桥注入的 nativeImeInset 扣除 layoutHeight 已收缩部分 layoutShrink（兼容 edge-to-edge、adjustResize 及混合收缩）
  const remainingNativeInset = Math.max(0, nativeImeInset - layoutShrink)
  const overlayInset = Math.max(vvInset > 80 ? vvInset : 0, remainingNativeInset > 80 ? remainingNativeInset : 0)
  const resizedByKeyboard = touchOrMobile && layoutShrink > 100 && (isEditableElementFocused() || nativeImeInset > 80)
  const keyboardOpen = touchOrMobile && (overlayInset > 80 || resizedByKeyboard)
  const keyboardInset = keyboardOpen ? overlayInset : 0

  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset}px`)
    document.documentElement.style.setProperty('--app-layout-height', `${layoutHeight}px`)
  }

  const tier = classifyLayoutTier(width)
  return {
    width,
    height: Math.max(200, visibleHeight - (vvInset <= 100 && overlayInset > 100 ? overlayInset : 0)),
    tier,
    isPhone: tier === 'phone',
    isTablet: tier === 'tablet',
    isDesktop: tier === 'desktop',
    keyboardOpen,
    keyboardInset,
  }
}

export function useViewportLayout(): ViewportLayout {
  const [layout, setLayout] = useState<ViewportLayout>(() => readViewportLayout())

  useEffect(() => {
    const timerIds: number[] = []
    const clearTimers = () => {
      while (timerIds.length > 0) {
        const id = timerIds.pop()
        if (id !== undefined) window.clearTimeout(id)
      }
    }
    const sync = () => {
      const next = readViewportLayout()
      setLayout((prev) => (
        prev.width === next.width
        && prev.height === next.height
        && prev.tier === next.tier
        && prev.keyboardOpen === next.keyboardOpen
        && prev.keyboardInset === next.keyboardInset
          ? prev
          : next
      ))
    }
    const scheduleSync = () => {
      sync()
      clearTimers()
      for (const delay of [80, 180, 320, 500]) {
        timerIds.push(window.setTimeout(sync, delay))
      }
    }
    window.addEventListener('resize', scheduleSync)
    window.addEventListener('orientationchange', scheduleSync)
    window.addEventListener('focusin', scheduleSync)
    window.addEventListener('focusout', scheduleSync)
    window.addEventListener('siluna:safe-area-insets', scheduleSync as EventListener)
    const vv = window.visualViewport
    vv?.addEventListener('resize', scheduleSync)
    vv?.addEventListener('scroll', scheduleSync)
    sync()
    return () => {
      clearTimers()
      window.removeEventListener('resize', scheduleSync)
      window.removeEventListener('orientationchange', scheduleSync)
      window.removeEventListener('focusin', scheduleSync)
      window.removeEventListener('focusout', scheduleSync)
      window.removeEventListener('siluna:safe-area-insets', scheduleSync as EventListener)
      vv?.removeEventListener('resize', scheduleSync)
      vv?.removeEventListener('scroll', scheduleSync)
    }
  }, [])

  return layout
}
