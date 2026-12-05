// @vitest-environment jsdom

import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  GooeySvgDefs,
  OdometerText,
  triggerElementShake,
  useGooeyTabIndicator,
  useScrollEdgeFade,
} from './useMotionEffects'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function GooeySwitcherHarness() {
  const [tab, setTab] = useState<'canvas' | 'grid'>('canvas')
  const gooey = useGooeyTabIndicator<HTMLDivElement>(tab, { variant: 'solid', size: 'sm' })
  return (
    <div>
      <GooeySvgDefs />
      <div ref={gooey.containerRef} data-testid="switcher">
        {gooey.gooeyOverlay}
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'canvas'}
          onClick={() => setTab('canvas')}
        >
          画布
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'grid'}
          onClick={() => setTab('grid')}
        >
          网格
        </button>
      </div>
    </div>
  )
}

function ScrollFadeHarness() {
  const { scrollFadeRef } = useScrollEdgeFade<HTMLDivElement>()
  return (
    <div ref={scrollFadeRef} data-testid="scroller">
      <span>Item</span>
    </div>
  )
}

describe('useMotionEffects (Donglang UI motion system)', () => {
  it('renders GooeySvgDefs filters and preserves full tab visibility when unmeasured in jsdom', () => {
    act(() => {
      root.render(<GooeySwitcherHarness />)
    })
    expect(container.querySelector('#siluna-gooey-filter-sm')).not.toBeNull()
    expect(container.querySelector('#siluna-gooey-filter')).not.toBeNull()
    expect(container.querySelector('#siluna-gooey-filter-lg')).not.toBeNull()

    const switcher = container.querySelector('[data-testid="switcher"]')!
    expect(switcher.hasAttribute('data-gooey-host')).toBe(true)
    expect(switcher.getAttribute('data-gooey-ready')).toBeNull()

    const tabs = container.querySelectorAll('[role="tab"]')
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    act(() => {
      ;(tabs[1] as HTMLButtonElement).click()
    })
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')
  })

  it('sets data-scroll-fade="none" when content does not overflow', () => {
    act(() => {
      root.render(<ScrollFadeHarness />)
    })
    const scroller = container.querySelector('[data-testid="scroller"]')!
    expect(scroller.getAttribute('data-scroll-fade')).toBe('none')
  })

  it('renders OdometerText with exact text content and adds siluna-shake on triggerElementShake', () => {
    act(() => {
      root.render(<OdometerText text="$12.50" />)
    })
    expect(container.textContent).toBe('$12.50')
    act(() => {
      root.render(<OdometerText text="$11.80" />)
    })
    expect(container.textContent).toBe('$11.80')

    const div = document.createElement('div')
    triggerElementShake(div)
    expect(div.classList.contains('siluna-shake')).toBe(true)
  })

  it('supports uploading, selecting, and deleting custom app icons in appIcons.ts', async () => {
    const {
      addCustomAppIcon,
      getAppIconPreset,
      getCustomAppIcons,
      normalizeAppIconId,
      removeCustomAppIcon,
      DEFAULT_APP_ICON_ID,
    } = await import('../lib/appIcons')
    const created = addCustomAppIcon('我的专属印章.png', 'data:image/png;base64,iVBORw0KGgo=')
    expect(created.id.startsWith('custom:')).toBe(true)
    expect(created.name).toBe('我的专属印章')
    expect(getCustomAppIcons().some((i) => i.id === created.id)).toBe(true)
    expect(normalizeAppIconId(created.id)).toBe(created.id)
    expect(getAppIconPreset(created.id).src).toBe('data:image/png;base64,iVBORw0KGgo=')

    removeCustomAppIcon(created.id)
    expect(normalizeAppIconId(created.id)).toBe(DEFAULT_APP_ICON_ID)
  })
})
