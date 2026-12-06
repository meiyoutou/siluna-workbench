// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store'
import { addCustomAppIcon } from '../lib/appIcons'
import { AppLogo } from './components/AppLogo'
import { BillingEntry } from './components/BillingEntry'
import CanvasTaskNode from '../components/CanvasTaskNode'
import type { TaskRecord } from '../types'
import { DEFAULT_PARAMS } from '../types'

describe('Four-Part UI & Feature Enhancements Verification', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    localStorage.clear()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.querySelectorAll('[role="menu"]').forEach((el) => el.remove())
    vi.clearAllMocks()
  })

  it('Part 一: homeBgSyncAllTabs & transparentPreviewBackdrop settings persist and toggle', () => {
    const state = useStore.getState()
    expect(state.settings.homeBgSyncAllTabs ?? true).toBe(true)
    expect(state.settings.transparentPreviewBackdrop ?? 'transparent').toBe('transparent')

    act(() => {
      useStore.getState().setSettings({
        homeBgSyncAllTabs: false,
        transparentPreviewBackdrop: 'checkerboard',
      })
    })

    expect(useStore.getState().settings.homeBgSyncAllTabs).toBe(false)
    expect(useStore.getState().settings.transparentPreviewBackdrop).toBe('checkerboard')
  })

  it('Part 二: AppLogo immediately reacts to appIcon changes and custom icon uploads and renders contrast badge', () => {
    act(() => {
      useStore.getState().setSettings({ appIcon: 'cinnabar' })
      root.render(<AppLogo className="h-6 w-6" />)
    })

    expect(container.querySelector('[data-app-logo="cinnabar"]')).not.toBeNull()

    act(() => {
      useStore.getState().setSettings({ appIcon: 'ivory' })
    })

    // Contrast pill styling should be applied directly on the img element for ivory glyph
    const ivoryLogo = container.querySelector<HTMLImageElement>('[data-app-logo="ivory"]')
    expect(ivoryLogo).not.toBeNull()
    expect(ivoryLogo?.className).toContain('bg-[#12151E]')

    // Custom icon upload triggers siluna:app-icon-changed event
    act(() => {
      const custom = addCustomAppIcon('我的图标', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
      useStore.getState().setSettings({ appIcon: custom.id })
    })
    const imgEl = container.querySelector('img')
    expect(imgEl?.getAttribute('src')).toContain('data:image/png;base64,')
  })

  it('Part 三 & Capsule 10: CanvasTaskNode renders transparent/checkerboard/dark surface for transparent tasks and opens parameter popover', () => {
    const mockTask: TaskRecord = {
      id: 'task-trans-1',
      prompt: '透明底水晶图标',
      status: 'done',
      createdAt: Date.now() - 5000,
      finishedAt: Date.now(),
      elapsed: 5000,
      error: null,
      params: {
        ...DEFAULT_PARAMS,
        size: '1024x1024',
        quality: 'high',
        output_format: 'png',
        transparent_output: true,
      },
      inputImageIds: [],
      outputImages: [],
      isFavorite: false,
      apiModel: 'gpt-image-1.5',
    }

    act(() => {
      useStore.getState().setSettings({ transparentPreviewBackdrop: 'transparent' })
      root.render(
        <CanvasTaskNode
          task={mockTask}
          x={0}
          y={0}
          width={240}
          height={240}
          scale={1}
          selected={true}
          compact={false}
          onSelect={() => {}}
          onOpen={() => {}}
          onMove={() => {}}
          onResize={() => {}}
        />,
      )
    })

    const nodeEl = container.querySelector<HTMLElement>('[data-transparent-node="true"]')
    expect(nodeEl).not.toBeNull()
    expect(nodeEl?.className).toContain('bg-transparent')

    // Switch backdrop to checkerboard
    act(() => {
      useStore.getState().setSettings({ transparentPreviewBackdrop: 'checkerboard' })
    })
    expect(nodeEl?.className).toContain('siluna-checkerboard')

    // Capsule 10: Click bottom parameter pill to open parameter popover
    const paramPill = container.querySelector<HTMLButtonElement>('[data-task-param-pill]')
    expect(paramPill).not.toBeNull()
    act(() => {
      paramPill!.click()
    })

    const paramPopover = container.querySelector<HTMLElement>('[data-task-param-popover]')
    expect(paramPopover).not.toBeNull()
    expect(paramPopover?.textContent).toContain('gpt-image-1.5')
    expect(paramPopover?.textContent).toContain('透明底')
    expect(paramPopover?.querySelector('[data-task-param-apply]')).not.toBeNull()
    expect(paramPopover?.querySelector('[data-task-param-retry]')).not.toBeNull()
  })

  it('Capsule 8: BillingEntry opens floating billing summary popover and opens full billing settings', () => {
    act(() => {
      useStore.getState().setShowSettings(false)
      root.render(<BillingEntry />)
    })

    const pillBtn = container.querySelector<HTMLButtonElement>('[data-billing-pill]')
    expect(pillBtn).not.toBeNull()

    act(() => {
      pillBtn!.click()
    })

    const popover = document.body.querySelector<HTMLElement>('[data-billing-popover]')
    expect(popover).not.toBeNull()
    expect(popover?.textContent).toContain('账单消费速览')

    const remainingModeBtn = popover?.querySelector<HTMLButtonElement>('[data-billing-capsule-mode="remaining"]')
    expect(remainingModeBtn).not.toBeNull()
    act(() => {
      remainingModeBtn!.click()
    })

    const openFullBtn = popover?.querySelector<HTMLButtonElement>('[data-open-full-billing]')
    expect(openFullBtn).not.toBeNull()
    act(() => {
      openFullBtn!.click()
    })
    expect(useStore.getState().showSettings).toBe(true)
    expect(useStore.getState().settingsTabRequest).toBe('billing')
  })
})
