// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store'
import { APP_ICON_PRESETS, addCustomAppIcon, normalizeAppIconId } from '../lib/appIcons'
import { formatDpiLabel, injectDataUrlDpi, injectPngDpiBytes, normalizeImageDpi } from '../lib/imageDpi'
import { formatPromptAsStructuredJson, parseGenerateDeepLink } from '../lib/importLink'
import { optimizePromptWithSkill } from '../lib/skillPromptOptimizer'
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

  it('DPI Resolution & Lossless PNG pHYs Metadata Injection works accurately', () => {
    expect(normalizeImageDpi(undefined)).toBe('auto')
    expect(normalizeImageDpi('auto')).toBe('auto')
    expect(normalizeImageDpi(300)).toBe(300)
    expect(normalizeImageDpi('600')).toBe(600)
    expect(formatDpiLabel('auto')).toBe('自动 DPI')
    expect(formatDpiLabel(300)).toBe('300 DPI')

    const samplePngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    const injectedDataUrl = injectDataUrlDpi(samplePngDataUrl, 300)
    expect(injectedDataUrl).not.toBe(samplePngDataUrl)
    expect(injectedDataUrl.startsWith('data:image/png;base64,')).toBe(true)

    const rawBytes = Uint8Array.from(atob(samplePngDataUrl.split(',')[1]!), (c) => c.charCodeAt(0))
    const withPhys = injectPngDpiBytes(rawBytes, 300)
    const ascii = String.fromCharCode(...withPhys)
    expect(ascii).toContain('pHYs')
  })

  it('Flexible JSON Wakeup converts to natural language in UI and supports reference images & structured JSON conversion', () => {
    const jsonPayload = JSON.stringify({
      subject: '月下竹林中的白衣剑客',
      style: '宋代水墨古风',
      lighting: '清冷月光侧逆光',
      composition: '三分法广角远景',
      size: '1536x1024',
      quality: 'high',
      dpi: 300,
      images: ['https://example.com/ref1.png', 'https://example.com/ref2.jpg'],
    })
    const url = `https://siluna.meiyoutou.top/open/?prompt=${encodeURIComponent(jsonPayload)}&auto=0`
    const parsed = parseGenerateDeepLink(url)
    expect(parsed).not.toBeNull()
    expect(parsed?.prompt).toContain('月下竹林中的白衣剑客')
    expect(parsed?.prompt).toContain('宋代水墨古风')
    expect(parsed?.prompt).not.toContain('"subject"')
    expect(parsed?.rawJsonPrompt).toBeDefined()
    expect(parsed?.size).toBe('1536x1024')
    expect(parsed?.quality).toBe('high')
    expect(parsed?.dpi).toBe(300)
    expect(parsed?.images).toEqual(['https://example.com/ref1.png', 'https://example.com/ref2.jpg'])

    const structured = formatPromptAsStructuredJson('一只坐在宣纸上的橘猫，水彩插画风', {
      dimension: '1024x1024',
      quality: 'high',
      dpi: 300,
      referenceCount: 1,
    })
    const parsedStructured = JSON.parse(structured)
    expect(parsedStructured.prompt).toContain('橘猫')
    expect(parsedStructured.visual_specs.dpi).toBe('300 DPI')
    expect(parsedStructured.reference_binding.reference_image_count).toBe(1)
  })

  it('One-click Skill Prompt Optimizer enriches natural language prompt and AppIcons include 12.5/12.6 with transparent background support', async () => {
    const result = await optimizePromptWithSkill({
      rawPrompt: '一只小猫在看月亮，古风水墨画',
    })
    expect(result.optimizedPrompt).toContain('一只小猫在看月亮')
    expect(result.matchedSkillName).toBeTruthy()

    const presetIds = APP_ICON_PRESETS.map((p) => p.id)
    expect(presetIds).toContain('ink-nest')
    expect(presetIds).toContain('ink-moon')
    expect(presetIds).not.toContain('oracle-moon-macos' as never)
    expect(normalizeAppIconId('oracle-moon-macos')).toBe('oracle-moon-ios')

    act(() => {
      useStore.getState().setSettings({ appIcon: 'ink-nest', appIconTransparentBg: true })
      root.render(<AppLogo className="h-6 w-6" />)
    })
    const logo = container.querySelector<HTMLImageElement>('[data-app-logo="ink-nest"]')
    expect(logo).not.toBeNull()
    expect(logo?.getAttribute('data-transparent-bg')).toBe('true')
    expect(logo?.className).not.toContain('bg-[#F6F5F1]')
  })
})
