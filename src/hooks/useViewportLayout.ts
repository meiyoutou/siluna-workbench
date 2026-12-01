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
  const raw = (window as unknown as { __SILUNA_KEYBOARD_INSET__?: unknown }).__SILUNA_KEYBOARD_INSET__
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

  // 1) visualViewport 覆盖型软键盘（iOS / WebKit / Android overlay / 预览台仿真）
  // 2) Android edge-to-edge WindowInsets IME（WebView 未收缩时由原生桥注入 nativeImeInset）
  // 3) Android adjustResize（layoutHeight 已随软键盘收缩，此时隐藏底栏但不再重复叠加 bottom 偏移）
  const overlayInset = vvInset > 100
    ? vvInset
    : (layoutShrink <= 100 && nativeImeInset > 100 ? nativeImeInset : 0)
  const resizedByKeyboard = touchOrMobile && layoutShrink > 120 && (isEditableElementFocused() || nativeImeInset > 100)
  const keyboardOpen = touchOrMobile && (overlayInset > 100 || resizedByKeyboard)
  const keyboardInset = keyboardOpen ? overlayInset : 0

  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset}px`)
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
    let timerId: number | null = null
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
      if (timerId !== null) window.clearTimeout(timerId)
      timerId = window.setTimeout(sync, 120)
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
      if (timerId !== null) window.clearTimeout(timerId)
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
