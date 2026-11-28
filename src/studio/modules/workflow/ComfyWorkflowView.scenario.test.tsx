// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ComfyWorkflowView } from './ComfyWorkflowView'
import { MOCK_WORKFLOW_PRESETS } from './mockWorkflows'
import type { WorkflowHistoryRecord, WorkflowProject } from './types'

const runWorkflowMock = vi.fn()
const fetchOutputImageMock = vi.fn()

vi.mock('../../adapters/workflow', () => ({
  runWorkflow: (...args: unknown[]) => runWorkflowMock(...args),
}))

vi.mock('../../../lib/comfyClient', () => ({
  fetchOutputImage: (...args: unknown[]) => fetchOutputImageMock(...args),
}))

const TINY_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII='

describe('ComfyWorkflowView 场景回归测试 (Scenarios 1-4)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    runWorkflowMock.mockReset()
    fetchOutputImageMock.mockReset()
    runWorkflowMock.mockResolvedValue({
      promptId: 'test-prompt-id',
      images: [{ filename: 'out.png', subfolder: '', type: 'output' }],
    })
    fetchOutputImageMock.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.clearAllMocks()
  })

  it('场景 1 & 2 & 3：从画布选图可直接解锁运行，读取真实步数/重绘幅度/固定种子并写入完整历史参数快照', async () => {
    const modelPreset = MOCK_WORKFLOW_PRESETS.find((p) => p.category === 'model-to-render')!
    const addedRecords: WorkflowHistoryRecord[] = []
    const saveAsSpy = vi.fn()
    const project: WorkflowProject = {
      id: 'proj-1',
      name: '测试效果图项目',
      updatedAt: new Date().toISOString(),
      values: {
        flow: 'model-to-render',
        positivePrompt: '黄昏暖光极简美术馆',
        denoise: 0.62,
        steps: 28,
        seed: 777888,
        control_after_generate: 'fixed',
      },
      records: [],
    }

    await act(async () => {
      root.render(
        <ComfyWorkflowView
          activePreset={modelPreset}
          workflowProjects={[project]}
          activeProjectId="proj-1"
          onSelectProject={() => {}}
          onCreateProject={() => {}}
          onSaveProject={() => {}}
          onSavePreset={saveAsSpy}
          onAddHistoryRecord={(_pid, rec) => addedRecords.push(rec)}
          onDeleteHistoryRecord={() => {}}
          canvasArtboards={[
            {
              id: 'ab-1',
              title: '画布白模图',
              imageUrl: TINY_DATA_URL,
              aspectRatio: '16:9',
              resolution: '1024x1024',
              model: 'gpt-image-2.5',
              x: 0,
              y: 0,
              width: 512,
              height: 512,
            },
          ]}
        />,
      )
    })

    // 1. 打开「画布选图」并点选第一张画板
    const openPickerBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('画布选图'),
    )
    expect(openPickerBtn).toBeTruthy()
    await act(async () => {
      openPickerBtn!.click()
    })

    const artboardBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('画布白模图'),
    )
    expect(artboardBtn).toBeTruthy()
    await act(async () => {
      artboardBtn!.click()
    })

    // 2. 验证运行按钮不再被「请先上传一张原图」禁用
    const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('运行电池组'),
    )
    expect(runBtn).toBeTruthy()
    expect(runBtn!.hasAttribute('disabled')).toBe(false)

    // 3. 点击运行，验证传入 runWorkflow 的参数来自节点配置而非硬编码常量
    await act(async () => {
      runBtn!.click()
    })

    expect(runWorkflowMock).toHaveBeenCalledTimes(1)
    const [manifestId, params] = runWorkflowMock.mock.calls[0]
    expect(manifestId).toBe('qwen-su-render')
    expect(params.image).toBeInstanceOf(File)
    expect(params.prompt).toBe('黄昏暖光极简美术馆')
    expect(params.denoise).toBeCloseTo(0.62)
    expect(params.steps).toBe(28)
    expect(params.seed).toBe(777888)

    // 4. 验证历史记录快照保存了完整的节点参数
    expect(addedRecords).toHaveLength(1)
    expect(addedRecords[0].paramsSnapshot).toMatchObject({
      flow: 'model-to-render',
      positivePrompt: '黄昏暖光极简美术馆',
      denoise: 0.62,
      steps: 28,
      seed: 777888,
    })

    // 5. 验证「另存为」传递项目副本名称与参数快照
    const moreBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('title') === '工作流预设',
    )
    expect(moreBtn).toBeTruthy()
    await act(async () => {
      moreBtn!.click()
    })
    const saveAsBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '另存为',
    )
    expect(saveAsBtn).toBeTruthy()
    await act(async () => {
      saveAsBtn!.click()
    })
    expect(saveAsSpy).toHaveBeenCalledTimes(1)
    expect(saveAsSpy.mock.calls[0][0]).toBe('测试效果图项目 副本')
    expect(saveAsSpy.mock.calls[0][1]).toMatchObject({
      flow: 'model-to-render',
      positivePrompt: '黄昏暖光极简美术馆',
      denoise: 0.62,
      steps: 28,
      seed: 777888,
    })
  })
})
