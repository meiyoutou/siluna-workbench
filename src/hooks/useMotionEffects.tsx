import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/** 检查系统是否开启了「减少动态效果」 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * 全局内联 SVG 粘连融球滤镜定义 (#7 gooey-merge)
 * 挂载在 StudioShell 根节点，供全工作台分段切换器共用
 */
export const GooeySvgDefs: React.FC = () => (
  <svg
    aria-hidden="true"
    focusable="false"
    className="pointer-events-none fixed h-0 w-0 overflow-hidden opacity-0"
    style={{ position: 'fixed', width: 0, height: 0 }}
  >
    <defs>
      {/* 紧凑胶囊 (24px~34px 高度)：细腻拉丝 */}
      <filter id="siluna-gooey-filter-sm" x="-35%" y="-60%" width="170%" height="220%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceGraphic" stdDeviation="4.5" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 19 -8"
          result="goo"
        />
        <feComposite in="SourceGraphic" in2="goo" operator="atop" />
      </filter>

      {/* 标准胶囊与导航栏 (32px~44px 高度)：经典液态水滴融球 */}
      <filter id="siluna-gooey-filter" x="-40%" y="-65%" width="180%" height="230%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9"
          result="goo"
        />
        <feComposite in="SourceGraphic" in2="goo" operator="atop" />
      </filter>

      {/* 大卡片与纵向导航轨：大跨度融球 */}
      <filter id="siluna-gooey-filter-lg" x="-45%" y="-45%" width="190%" height="190%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceGraphic" stdDeviation="8" result="blur" />
        <feColorMatrix
          in="blur"
          mode="matrix"
          values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9"
          result="goo"
        />
        <feComposite in="SourceGraphic" in2="goo" operator="atop" />
      </filter>
    </defs>
  </svg>
)

export interface GooeyIndicatorOptions {
  /** 选择激活项的 CSS 选择器，默认匹配 data-gooey-tab="active" / aria-selected / data-active / aria-current / aria-pressed */
  activeSelector?: string
  /** 滤镜尺寸档位 */
  size?: 'sm' | 'md' | 'lg'
  /** 胶囊色彩风格 */
  variant?: 'solid' | 'light-pill' | 'soft' | 'pill' | 'accent'
  /** 动画时长 (ms)，默认 460ms */
  duration?: number
}

interface BoxRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * #7 液态粘连融球切换器 Hook (gooey-merge + elastic-tab-indicator)
 * 切换时：原胶囊收拢成小圆球 → 与驻留残影球产生粘连拉丝 → 小圆球飞向目标项 → 触达后弹性铺开为胶囊
 */
export function useGooeyTabIndicator<T extends HTMLElement = HTMLDivElement>(
  activeKey: string | number | boolean,
  options: GooeyIndicatorOptions = {},
) {
  const {
    activeSelector = '[data-gooey-tab="active"], [data-gooey-badge-active="true"], [aria-selected="true"], [data-active="true"], [aria-current="page"], [aria-pressed="true"]',
    size = 'sm',
    variant: rawVariant = 'solid',
    duration = 460,
  } = options
  const variant: 'solid' | 'light-pill' | 'soft' =
    rawVariant === 'pill' ? 'light-pill' : rawVariant === 'accent' ? 'solid' : rawVariant

  const containerRef = useRef<T | null>(null)
  const dropRef = useRef<HTMLDivElement | null>(null)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const prevBoxRef = useRef<BoxRect | null>(null)
  const prevKeyRef = useRef<string | number | boolean>(activeKey)
  const [ready, setReady] = useState(false)

  const measureActiveBox = useCallback((): BoxRect | null => {
    const container = containerRef.current
    if (!container) return null
    const target = container.querySelector<HTMLElement>(activeSelector)
    if (!target) return null
    const cRect = container.getBoundingClientRect()
    const tRect = target.getBoundingClientRect()
    if (cRect.width <= 0 || cRect.height <= 0 || tRect.width <= 0 || tRect.height <= 0) {
      return null
    }
    const scaleX = container.offsetWidth > 0 ? cRect.width / container.offsetWidth : 1
    const scaleY = container.offsetHeight > 0 ? cRect.height / container.offsetHeight : 1
    const cHeight = container.offsetHeight > 0 ? container.offsetHeight : cRect.height / scaleY
    let y = (tRect.top - cRect.top) / scaleY + container.scrollTop
    let h = tRect.height / scaleY
    const isVerticallyScrollable = container.scrollHeight > container.clientHeight + 4
    if (!isVerticallyScrollable && h > cHeight) {
      h = Math.max(16, cHeight - 4)
      y = (cHeight - h) / 2
    }
    return {
      x: (tRect.left - cRect.left) / scaleX + container.scrollLeft,
      y,
      w: tRect.width / scaleX,
      h,
    }
  }, [activeSelector])

  const writeStaticBox = useCallback((box: BoxRect) => {
    const drop = dropRef.current
    const anchor = anchorRef.current
    if (drop) {
      drop.style.left = `${box.x}px`
      drop.style.top = `${box.y}px`
      drop.style.width = `${box.w}px`
      drop.style.height = `${box.h}px`
      drop.style.borderRadius = '9999px'
      drop.style.opacity = '1'
      drop.style.transform = 'scale(1)'
    }
    if (anchor) {
      const d = Math.min(box.w, box.h) * 0.78
      anchor.style.left = `${box.x + (box.w - d) / 2}px`
      anchor.style.top = `${box.y + (box.h - d) / 2}px`
      anchor.style.width = `${d}px`
      anchor.style.height = `${d}px`
      anchor.style.borderRadius = '9999px'
      anchor.style.opacity = '0'
      anchor.style.transform = 'scale(0.2)'
    }
  }, [])

  const applyStaticBox = useCallback((box: BoxRect) => {
    const drop = dropRef.current
    const anchor = anchorRef.current
    drop?.getAnimations?.().forEach((anim) => anim.cancel())
    anchor?.getAnimations?.().forEach((anim) => anim.cancel())
    writeStaticBox(box)
  }, [writeStaticBox])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (container) {
      if (!container.hasAttribute('data-gooey-host')) {
        container.setAttribute('data-gooey-host', '')
      }
      container.setAttribute('data-gooey-host-variant', variant)
    }
    const nextBox = measureActiveBox()
    if (!nextBox) {
      setReady(false)
      container?.removeAttribute('data-gooey-ready')
      prevKeyRef.current = activeKey
      return
    }
    setReady(true)
    container?.setAttribute('data-gooey-ready', 'true')

    const prevBox = prevBoxRef.current
    const keyChanged = prevKeyRef.current !== activeKey
    prevKeyRef.current = activeKey
    prevBoxRef.current = nextBox

    const drop = dropRef.current
    const anchor = anchorRef.current
    if (
      !keyChanged ||
      !prevBox ||
      !drop ||
      typeof drop.animate !== 'function' ||
      prefersReducedMotion()
    ) {
      applyStaticBox(nextBox)
      return
    }

    const dx = nextBox.x + nextBox.w / 2 - (prevBox.x + prevBox.w / 2)
    const dy = nextBox.y + nextBox.h / 2 - (prevBox.y + prevBox.h / 2)
    const dist = Math.hypot(dx, dy)
    if (dist < 2) {
      applyStaticBox(nextBox)
      return
    }

    const isHorizontal = Math.abs(dx) >= Math.abs(dy)
    // 小圆球直径：取胶囊高度的 82%，确保原地收缩成明显的小圆球后再滑移铺开
    const sphereD = Math.max(14, Math.min(prevBox.h, nextBox.h, Math.min(prevBox.w, nextBox.w)) * 0.82)
    const startSphereX = prevBox.x + (prevBox.w - sphereD) / 2
    const startSphereY = prevBox.y + (prevBox.h - sphereD) / 2
    const midSphereX = (startSphereX + (nextBox.x + (nextBox.w - sphereD) / 2)) / 2
    const midSphereY = (startSphereY + (nextBox.y + (nextBox.h - sphereD) / 2)) / 2
    const endSphereX = nextBox.x + (nextBox.w - sphereD) / 2
    const endSphereY = nextBox.y + (nextBox.h - sphereD) / 2

    // 先取消上一次残留动画并将底层 style 写为目标位置，再启动本次融球动画（切勿在启动后再次 cancel！）
    drop.getAnimations?.().forEach((anim) => anim.cancel())
    anchor?.getAnimations?.().forEach((anim) => anim.cancel())
    writeStaticBox(nextBox)

    drop.animate(
      [
        {
          left: `${prevBox.x}px`,
          top: `${prevBox.y}px`,
          width: `${prevBox.w}px`,
          height: `${prevBox.h}px`,
          borderRadius: '9999px',
          transform: 'scale(1, 1)',
          offset: 0,
        },
        {
          // 阶段 1：原地迅速聚拢收缩成小圆球
          left: `${startSphereX}px`,
          top: `${startSphereY}px`,
          width: `${sphereD}px`,
          height: `${sphereD}px`,
          borderRadius: '9999px',
          transform: isHorizontal ? 'scale(1.08, 0.92)' : 'scale(0.92, 1.08)',
          offset: 0.22,
        },
        {
          // 阶段 2：小圆球沿移动方向液态拉伸飞跃中点，与锚点球产生粘连拉丝
          left: `${midSphereX}px`,
          top: `${midSphereY}px`,
          width: `${isHorizontal ? sphereD * 1.48 : sphereD * 0.86}px`,
          height: `${isHorizontal ? sphereD * 0.84 : sphereD * 1.48}px`,
          borderRadius: '9999px',
          transform: isHorizontal ? 'scale(1.16, 0.84)' : 'scale(0.84, 1.16)',
          offset: 0.48,
        },
        {
          // 阶段 3：抵达目标中心收成饱满圆球
          left: `${endSphereX}px`,
          top: `${endSphereY}px`,
          width: `${sphereD * 1.06}px`,
          height: `${sphereD * 1.06}px`,
          borderRadius: '9999px',
          transform: 'scale(1, 1)',
          offset: 0.72,
        },
        {
          // 阶段 4：从小圆球向两侧弹簧过冲铺开为目标胶囊
          left: `${nextBox.x - (isHorizontal ? 2 : 0)}px`,
          top: `${nextBox.y - (isHorizontal ? 0 : 1.5)}px`,
          width: `${nextBox.w + (isHorizontal ? 4 : 0)}px`,
          height: `${nextBox.h + (isHorizontal ? 0 : 3)}px`,
          borderRadius: '9999px',
          transform: isHorizontal ? 'scale(1.03, 0.96)' : 'scale(0.96, 1.03)',
          offset: 0.88,
        },
        {
          left: `${nextBox.x}px`,
          top: `${nextBox.y}px`,
          width: `${nextBox.w}px`,
          height: `${nextBox.h}px`,
          borderRadius: '9999px',
          transform: 'scale(1, 1)',
          offset: 1,
        },
      ],
      {
        duration: Math.max(duration, 500),
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    )

    // 驻留残影锚点球：在原位置收缩并拉丝断裂，随后在目标处汇合
    if (anchor && typeof anchor.animate === 'function') {
      const anchorD = sphereD * 0.88
      const aStartX = prevBox.x + (prevBox.w - anchorD) / 2
      const aStartY = prevBox.y + (prevBox.h - anchorD) / 2
      const aEndX = nextBox.x + (nextBox.w - anchorD) / 2
      const aEndY = nextBox.y + (nextBox.h - anchorD) / 2

      anchor.style.width = `${anchorD}px`
      anchor.style.height = `${anchorD}px`
      anchor.animate(
        [
          {
            left: `${aStartX}px`,
            top: `${aStartY}px`,
            width: `${anchorD}px`,
            height: `${anchorD}px`,
            opacity: 0.96,
            transform: 'scale(1)',
            offset: 0,
          },
          {
            left: `${aStartX + dx * 0.16}px`,
            top: `${aStartY + dy * 0.16}px`,
            width: `${anchorD * 0.72}px`,
            height: `${anchorD * 0.72}px`,
            opacity: 0.9,
            transform: 'scale(0.75)',
            offset: 0.34,
          },
          {
            left: `${aStartX + dx * 0.28}px`,
            top: `${aStartY + dy * 0.28}px`,
            width: `${anchorD * 0.35}px`,
            height: `${anchorD * 0.35}px`,
            opacity: 0,
            transform: 'scale(0.2)',
            offset: 0.48,
          },
          {
            left: `${aEndX - dx * 0.12}px`,
            top: `${aEndY - dy * 0.12}px`,
            width: `${anchorD * 0.78}px`,
            height: `${anchorD * 0.78}px`,
            opacity: 0.88,
            transform: 'scale(0.82)',
            offset: 0.64,
          },
          {
            left: `${aEndX}px`,
            top: `${aEndY}px`,
            width: `${anchorD}px`,
            height: `${anchorD}px`,
            opacity: 0,
            transform: 'scale(0.25)',
            offset: 1,
          },
        ],
        {
          duration: Math.max(duration, 500),
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        },
      )
    }
  }, [activeKey, applyStaticBox, duration, measureActiveBox, variant, writeStaticBox])

  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const sync = () => {
      const drop = dropRef.current
      if (drop?.getAnimations?.().some((anim) => anim.playState === 'running')) {
        return
      }
      const box = measureActiveBox()
      if (!box) return
      prevBoxRef.current = box
      writeStaticBox(box)
    }
    const ro = new ResizeObserver(sync)
    ro.observe(container)
    return () => ro.disconnect()
  }, [measureActiveBox, writeStaticBox])

  const layer = (
    <div
      aria-hidden="true"
      data-gooey-layer
      data-gooey-size={size}
      className="siluna-gooey-layer"
      style={{ opacity: ready ? 1 : 0 }}
    >
      <div ref={anchorRef} data-gooey-variant={variant} className="siluna-gooey-blob" style={{ opacity: 0 }} />
      <div ref={dropRef} data-gooey-variant={variant} className="siluna-gooey-blob" />
    </div>
  )

  return {
    containerRef,
    ready,
    layer,
    gooeyOverlay: layer,
    hostProps: {
      'data-gooey-host': '',
      'data-gooey-host-variant': variant,
      'data-gooey-ready': ready ? 'true' : undefined,
    } as Record<string, string | undefined>,
  }
}

/**
 * #1 动态滚动边缘渐隐 Hook (scroll-edge-fade)
 * 根据 scrollLeft / scrollWidth / clientWidth 动态设置 data-scroll-fade="none|left|right|both"
 */
export function useScrollEdgeFade<T extends HTMLElement = HTMLDivElement>(deps: React.DependencyList = []) {
  const ref = useRef<T | null>(null)

  const updateFade = useCallback(() => {
    const el = ref.current
    if (!el) return
    const maxScroll = el.scrollWidth - el.clientWidth
    if (maxScroll <= 6) {
      el.setAttribute('data-scroll-fade', 'none')
      return
    }
    const hasLeft = el.scrollLeft > 6
    const hasRight = el.scrollLeft < maxScroll - 6
    const state = hasLeft && hasRight ? 'both' : hasLeft ? 'left' : hasRight ? 'right' : 'none'
    el.setAttribute('data-scroll-fade', state)
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    updateFade()
    const onScroll = () => updateFade()
    el.addEventListener('scroll', onScroll, { passive: true })
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateFade)
      ro.observe(el)
    }
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updateFade, ...deps])

  return { scrollFadeRef: ref, updateScrollFade: updateFade }
}

/**
 * #11 & #14 FLIP 列表滑动重排与拖拽换位 Hook (layout-flip & drag-reorder)
 * 容器内的子元素标记 data-flip-id="..." 后，在增删、筛选或调序时自动平滑位移过渡
 */
export function useFlipList<T extends HTMLElement = HTMLDivElement>(deps: React.DependencyList) {
  const containerRef = useRef<T | null>(null)
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map())

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const children = Array.from(container.querySelectorAll<HTMLElement>('[data-flip-id]'))
    const nextRects = new Map<string, DOMRect>()

    for (const child of children) {
      const id = child.getAttribute('data-flip-id')
      if (!id) continue
      const rect = child.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        nextRects.set(id, rect)
      }
    }

    if (!prefersReducedMotion() && prevRectsRef.current.size > 0) {
      for (const child of children) {
        const id = child.getAttribute('data-flip-id')
        if (!id || typeof child.animate !== 'function') continue
        const prev = prevRectsRef.current.get(id)
        const next = nextRects.get(id)
        if (!prev || !next) continue
        const dx = prev.left - next.left
        const dy = prev.top - next.top
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue
        child.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          {
            duration: 240,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          },
        )
      }
    }

    prevRectsRef.current = nextRects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return containerRef
}

/**
 * #9 触发元素水平衰减错误抖动 (shake)
 */
export function triggerElementShake(el: Element | HTMLElement | null | undefined) {
  if (!el || prefersReducedMotion()) return
  el.classList.remove('siluna-shake')
  // 强制回流以重启动画
  if ('offsetWidth' in el) {
    void (el as HTMLElement).offsetWidth
  }
  el.classList.add('siluna-shake')
  window.setTimeout(() => {
    el.classList.remove('siluna-shake')
  }, 450)
}

/**
 * #12 主题切换圆形扩散揭幕 (theme-circle-reveal)
 */
export function runThemeCircleReveal(
  applyThemeChange: () => void,
  originEvent?: { clientX?: number; clientY?: number } | HTMLElement | null,
) {
  if (typeof document === 'undefined' || prefersReducedMotion()) {
    applyThemeChange()
    return
  }
  const docWithVT = document as Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void> }
  }
  if (typeof docWithVT.startViewTransition !== 'function') {
    applyThemeChange()
    return
  }

  let x = window.innerWidth / 2
  let y = window.innerHeight / 2
  if (originEvent && 'clientX' in originEvent && typeof originEvent.clientX === 'number') {
    x = originEvent.clientX
    y = originEvent.clientY ?? y
  } else if (originEvent && 'getBoundingClientRect' in originEvent) {
    const r = originEvent.getBoundingClientRect()
    if (r.width > 0) {
      x = r.left + r.width / 2
      y = r.top + r.height / 2
    }
  }

  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  )

  try {
    const transition = docWithVT.startViewTransition(() => {
      applyThemeChange()
    })
    void transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 420,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        )
      })
      .catch(() => {})
  } catch {
    applyThemeChange()
  }
}

/**
 * #12 里程表数字滚动组件 (counter)
 * 保持文本在测试与无障碍读取中完全一致，同时在数值变化时触发轻量纵滚动画
 */
export const OdometerText: React.FC<{
  value?: string | number
  text?: string | number
  className?: string
}> = ({ value, text: textProp, className = '' }) => {
  const text = String(value ?? textProp ?? '')
  const prevRef = useRef(text)
  const spanRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    if (prevRef.current === text) return
    prevRef.current = text
    const el = spanRef.current
    if (!el || typeof el.animate !== 'function' || prefersReducedMotion()) return
    el.animate(
      [
        { transform: 'translateY(38%)', opacity: 0.35 },
        { transform: 'translateY(0)', opacity: 1 },
      ],
      {
        duration: 240,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    )
  }, [text])

  return (
    <span ref={spanRef} className={`inline-block tabular-nums ${className}`}>
      {text}
    </span>
  )
}

/**
 * #13 共享元素一镜到底过渡 (shared-element)
 * 记录卡片缩略图点击时的屏幕位置，在大图弹窗打开时执行无缝 FLIP 飞入
 */
interface SharedOriginRecord {
  key: string
  rect: DOMRect
  timestamp: number
}

let lastSharedOrigin: SharedOriginRecord | null = null

export function recordSharedImageOrigin(key: string | undefined | null, element: HTMLElement | null) {
  if (!key || !element) return
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  lastSharedOrigin = {
    key,
    rect,
    timestamp: Date.now(),
  }
}

export function useSharedElementEnter<T extends HTMLElement = HTMLImageElement>(
  key: string | undefined | null,
) {
  const targetRef = useRef<T | null>(null)

  useLayoutEffect(() => {
    const el = targetRef.current
    if (!el || !key || !lastSharedOrigin || prefersReducedMotion()) return
    if (lastSharedOrigin.key !== key || Date.now() - lastSharedOrigin.timestamp > 800) return
    if (typeof el.animate !== 'function') return

    const dest = el.getBoundingClientRect()
    if (dest.width <= 0 || dest.height <= 0) return

    const src = lastSharedOrigin.rect
    const dx = src.left + src.width / 2 - (dest.left + dest.width / 2)
    const dy = src.top + src.height / 2 - (dest.top + dest.height / 2)
    const sx = Math.max(0.15, Math.min(2.5, src.width / dest.width))
    const sy = Math.max(0.15, Math.min(2.5, src.height / dest.height))

    el.animate(
      [
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
          opacity: 0.65,
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
          opacity: 1,
        },
      ],
      {
        duration: 350,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    )
  }, [key])

  return targetRef
}
