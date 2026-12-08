// @vitest-environment jsdom
/**
 * 组件级交互回归：v1.0.0 曾出现「下拉能弹出、但 22 个选项真实鼠标点击 100% 失效」的 P0 缺陷。
 * 根因是宿主的 document mousedown 外部点击监听把 portal 菜单当作「点在外面」，
 * 菜单在 click 之前被卸载。纯函数单测与「只验证弹出/字号」的脚本都测不到这个事件顺序，
 * 所以这里用真实事件序列把整条链路钉死。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BottomPromptBar } from './BottomPromptBar'
import { useStore } from '../../store'
import type { GenerationParams } from '../types'

const BASE_PARAMS: GenerationParams = {
  model: 'gpt-image-2.5',
  dimension: 'auto',
  quality: 'auto',
  count: 1,
  format: 'PNG',
  transparent: false,
  filter: 'auto',
}

type ParamsSpy = ReturnType<typeof vi.fn<(params: GenerationParams) => void>>

function mouse(el: EventTarget, type: string) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
}

function key(el: EventTarget, name: string) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
}

function openMenu(): HTMLElement {
  const menu = document.body.querySelector<HTMLElement>('[role="menu"]')
  if (!menu) throw new Error('下拉菜单没有打开')
  return menu
}

function menuItems(): HTMLElement[] {
  return Array.from(openMenu().querySelectorAll<HTMLElement>('[role="menuitem"], button'))
}

/** 找到胶囊按钮：文案包含给定前缀 */
function capsule(text: string): HTMLElement {
  const button = Array.from(document.querySelectorAll<HTMLElement>('button'))
    .find((el) => el.textContent?.includes(text))
  if (!button) throw new Error(`找不到胶囊按钮：${text}`)
  return button
}

describe('BottomPromptBar 下拉交互（防 BUG-01 回归）', () => {
  let container: HTMLDivElement
  let root: Root
  let onParamsChange: ParamsSpy

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    onParamsChange = vi.fn()
    act(() => {
      root.render(
        <BottomPromptBar
          prompt="一张海报"
          onPromptChange={() => {}}
          onGenerate={() => {}}
          isGenerating={false}
          referenceImages={[]}
          params={BASE_PARAMS}
          onParamsChange={onParamsChange}
          modelOptions={[{ id: 'gpt-image-2.5', label: 'gpt-image-2.5' }]}
          aspectRatios={[
            { label: '自动', res: 'auto' },
            { label: '1:1', res: '1024x1024' },
          ]}
          countOptions={[1, 2, 4]}
          onToggleBatch={() => {}}
        />,
      )
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.querySelectorAll('[role="menu"]').forEach((el) => el.remove())
    vi.clearAllMocks()
  })

  it('真实鼠标事件序列点选质量 high：mousedown 后菜单仍存活，参数写回', () => {
    act(() => mouse(capsule('质量'), 'click'))
    const high = menuItems().find((el) => el.textContent?.trim() === 'high')
    expect(high).toBeTruthy()

    // 浏览器真实顺序：pointerdown → mousedown → mouseup → click
    act(() => mouse(high!, 'pointerdown'))
    act(() => mouse(high!, 'mousedown'))
    // 核心断言：菜单内容若被外部点击监听提前卸载，这一行会失败（旧版缺陷）
    expect(document.body.contains(high!)).toBe(true)

    act(() => {
      mouse(high!, 'mouseup')
      mouse(high!, 'click')
    })

    expect(onParamsChange).toHaveBeenCalledTimes(1)
    expect(onParamsChange.mock.calls[0][0]).toMatchObject({ quality: 'high' })
  })

  it('尺寸 / 数量（仅支持输入数量，不在此处调整两种并发模式） / 更多面板的选项都能正常生效', () => {
    act(() => mouse(capsule('尺寸'), 'click'))
    const ratio = menuItems().find((el) => el.textContent?.trim() === '1:1')
    expect(ratio).toBeTruthy()
    act(() => {
      mouse(ratio!, 'pointerdown')
      mouse(ratio!, 'mousedown')
      expect(document.body.contains(ratio!)).toBe(true)
      mouse(ratio!, 'mouseup')
      mouse(ratio!, 'click')
    })
    expect(onParamsChange.mock.calls[onParamsChange.mock.calls.length - 1]?.[0]).toMatchObject({ dimension: '1024x1024' })

    act(() => mouse(capsule('数量'), 'click'))
    const countInput = openMenu().querySelector<HTMLInputElement>('[data-count-input]')
    expect(countInput).toBeTruthy()
    expect(openMenu().querySelector('[data-subtask-lock-toggle]')).toBeNull()
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(countInput!, '4')
      countInput!.dispatchEvent(new Event('input', { bubbles: true }))
      countInput!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onParamsChange.mock.calls[onParamsChange.mock.calls.length - 1]?.[0]).toMatchObject({ count: 4 })

    act(() => mouse(capsule('更多'), 'click'))
    const webp = menuItems().find((el) => el.textContent?.trim() === 'WebP')
    expect(webp).toBeTruthy()
    act(() => {
      mouse(webp!, 'pointerdown')
      mouse(webp!, 'mousedown')
      mouse(webp!, 'mouseup')
      mouse(webp!, 'click')
    })
    expect(onParamsChange.mock.calls[onParamsChange.mock.calls.length - 1]?.[0]).toMatchObject({ format: 'WebP' })
  })

  it('有提示词或参考图时显示「一键清空」按钮，点击后一键清空提示词与参考图', () => {
    const onPromptChange = vi.fn()
    const onClearReferenceImages = vi.fn()
    act(() => {
      root.render(
        <BottomPromptBar
          prompt="待清空提示词"
          onPromptChange={onPromptChange}
          onGenerate={() => {}}
          isGenerating={false}
          referenceImages={[
            { id: 'r1', url: 'data:image/png;base64,AAA', name: '图一', tagNumber: 1, weight: 0.8, role: 'ref' },
          ]}
          onClearReferenceImages={onClearReferenceImages}
          params={BASE_PARAMS}
          onParamsChange={onParamsChange}
        />,
      )
    })
    const clearBtn = container.querySelector<HTMLButtonElement>('[data-clear-all-input]')
    expect(clearBtn).toBeTruthy()
    act(() => {
      clearBtn!.click()
    })
    expect(onPromptChange).toHaveBeenCalledWith('')
    expect(onClearReferenceImages).toHaveBeenCalledTimes(1)
  })

  it('键盘 ↑↓ / Enter 能激活选项（BUG-06）', () => {
    act(() => mouse(capsule('质量'), 'click'))
    const items = menuItems()
    expect(items.length).toBeGreaterThan(1)
    act(() => items[0].focus())
    act(() => key(openMenu(), 'ArrowDown'))
    expect(document.activeElement).toBe(items[1])
    act(() => key(openMenu(), 'Enter'))
    expect(onParamsChange.mock.calls[onParamsChange.mock.calls.length - 1]?.[0]).toMatchObject({ quality: items[1].textContent?.trim() })
  })

  it('点击菜单外的空白区域仍能正常关闭下拉', () => {
    act(() => mouse(capsule('更多'), 'click'))
    expect(openMenuSafe()).not.toBeNull()
    act(() => mouse(document.body, 'pointerdown'))
    expect(openMenuSafe()).toBeNull()
  })

  it('模型菜单提供直达模型配置的入口（BUG-03）', () => {
    const onManageModels = vi.fn()
    act(() => {
      root.render(
        <BottomPromptBar
          prompt=""
          onPromptChange={() => {}}
          onGenerate={() => {}}
          isGenerating={false}
          referenceImages={[]}
          params={BASE_PARAMS}
          onParamsChange={onParamsChange}
          modelOptions={[{ id: 'gpt-image-2.5', label: 'gpt-image-2.5' }]}
          onManageModels={onManageModels}
        />,
      )
    })
    act(() => mouse(capsule('gpt-image-2.5'), 'click'))
    const manage = menuItems().find((el) => el.textContent?.includes('管理模型列表'))
    expect(manage).toBeTruthy()
    act(() => {
      mouse(manage!, 'pointerdown')
      mouse(manage!, 'mousedown')
      mouse(manage!, 'mouseup')
      mouse(manage!, 'click')
    })
    expect(onManageModels).toHaveBeenCalledTimes(1)
  })

  it('多张参考图时支持通过触控指针拖拽前后调整顺序', () => {
    const onReorderReferenceImages = vi.fn()
    act(() => {
      root.render(
        <BottomPromptBar
          prompt=""
          onPromptChange={() => {}}
          onGenerate={() => {}}
          isGenerating={false}
          referenceImages={[
            { id: 'r1', url: 'data:image/png;base64,AAA', name: '图一', tagNumber: 1, weight: 0.8, role: 'ref' },
            { id: 'r2', url: 'data:image/png;base64,BBB', name: '图二', tagNumber: 2, weight: 0.8, role: 'ref' },
          ]}
          onReorderReferenceImages={onReorderReferenceImages}
          params={BASE_PARAMS}
          onParamsChange={onParamsChange}
        />,
      )
    })
    const items = container.querySelectorAll<HTMLElement>('[data-ref-index]')
    expect(items.length).toBe(2)
    act(() => {
      items[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 10, clientY: 20, pointerType: 'touch' }))
      items[1].dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 80, clientY: 20, pointerType: 'touch' }))
      items[0].dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 80, clientY: 20, pointerType: 'touch' }))
    })
    expect(onReorderReferenceImages).toHaveBeenCalledTimes(1)
    expect(onReorderReferenceImages.mock.calls[0][0].map((r: { id: string }) => r.id)).toEqual(['r2', 'r1'])
  })

  it('removes the save-as-skill shortcut button and opens AI skill optimize menu on clicking AI', () => {
    const onSaveAsSkill = vi.fn()
    act(() => {
      root.render(
        <BottomPromptBar
          prompt="测试移动端技能AI优化"
          onPromptChange={() => {}}
          onGenerate={() => {}}
          isGenerating={false}
          referenceImages={[]}
          params={BASE_PARAMS}
          onParamsChange={onParamsChange}
          onSaveAsSkill={onSaveAsSkill}
          compactMobile={true}
        />,
      )
    })
    const saveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="保存为技能"]')
    expect(saveBtn).toBeNull()

    const refLabel = container.querySelector<HTMLElement>('label[aria-label="添加本地参考图"]')
    expect(refLabel?.textContent?.trim()).toBe('')

    const aiBtn = container.querySelector<HTMLButtonElement>('[data-skill-optimize-btn]')
    expect(aiBtn).toBeTruthy()
    act(() => {
      aiBtn!.click()
    })
    expect(document.body.querySelector('[data-ai-optimize-menu]')).toBeTruthy()
    expect(document.body.querySelector('[data-ai-optimize-smart]')).toBeTruthy()
  })

  it('开启透明底输出后，更多菜单中支持切换画布预览衬底模式（透底直显 / 棋盘格 / 深色底）', () => {
    act(() => {
      root.render(
        <BottomPromptBar
          prompt=""
          onPromptChange={() => {}}
          onGenerate={() => {}}
          isGenerating={false}
          referenceImages={[]}
          params={{ ...BASE_PARAMS, transparent: true }}
          onParamsChange={onParamsChange}
        />,
      )
    })
    act(() => mouse(capsule('更多'), 'click'))
    const checkerboardBtn = openMenu().querySelector<HTMLButtonElement>('[data-transparent-backdrop-option="checkerboard"]')
    expect(checkerboardBtn).toBeTruthy()
    act(() => {
      checkerboardBtn!.click()
    })
    expect(useStore.getState().settings.transparentPreviewBackdrop).toBe('checkerboard')
  })
})

function openMenuSafe(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('[role="menu"]')
}
