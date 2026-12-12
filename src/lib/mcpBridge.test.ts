// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installMcpWriteBridge } from './mcpBridge'
import type { McpWriteRequest } from './mcpWrite'

const mocks = vi.hoisted(() => ({
  listen: vi.fn<(name: string, handler: (event: { payload: McpWriteRequest }) => Promise<void>) => Promise<() => void>>(),
  invoke: vi.fn(),
  submitTask: vi.fn(),
  ensureImageCached: vi.fn(),
  addInputImage: vi.fn(),
  setConfirmDialog: vi.fn(),
  subscribe: vi.fn(),
}))

vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('./imageCache', () => ({ ensureImageCached: mocks.ensureImageCached }))
vi.mock('../store', () => ({
  submitTask: mocks.submitTask,
  withInputPending: async (action: () => Promise<void>) => action(),
  useStore: {
    getState: () => ({
      addInputImage: mocks.addInputImage,
      setConfirmDialog: mocks.setConfirmDialog,
    }),
    subscribe: mocks.subscribe,
  },
}))

describe('MCP write bridge', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.listen.mockResolvedValue(() => {})
  })

  it('reports readiness only after registering the request listener', async () => {
    const unlisten = vi.fn()
    let finishListening = (_unlisten: () => void) => {}
    mocks.listen.mockReturnValue(new Promise((resolve) => { finishListening = resolve }))
    const installing = installMcpWriteBridge({ reportReady: true })
    expect(mocks.invoke).not.toHaveBeenCalled()
    finishListening(unlisten)
    await expect(installing).resolves.toBe(unlisten)
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('mcp_write_ready')
  })

  it('submits requests directly with their own references and acknowledges the task IDs', async () => {
    mocks.submitTask.mockResolvedValueOnce(['task-a']).mockResolvedValueOnce(['task-b'])
    mocks.ensureImageCached.mockResolvedValue('data:image/png;base64,a')
    await installMcpWriteBridge()
    const dispatch = mocks.listen.mock.calls[0][1]

    await dispatch({ payload: {
      id: 'a', tool: 'task.create', prompt: ' 第一张 ', imageIds: ['image-a'],
      projectId: 'project-a', canvasId: 'canvas-a',
    } })
    await dispatch({ payload: { id: 'b', tool: 'task.create', prompt: '第二张' } })

    expect(mocks.setConfirmDialog).not.toHaveBeenCalled()
    expect(mocks.submitTask).toHaveBeenCalledTimes(2)
    expect(mocks.submitTask).toHaveBeenNthCalledWith(1, {
      input: {
        prompts: ['第一张'],
        inputImages: [{ id: 'image-a', dataUrl: 'data:image/png;base64,a' }],
      },
      projectId: 'project-a',
      canvasId: 'canvas-a',
    })
    expect(mocks.submitTask).toHaveBeenNthCalledWith(2, {
      input: { prompts: ['第二张'], inputImages: [] },
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(1, 'mcp_write_response', {
      id: 'a', approved: true, result: { taskIds: ['task-a'] }, error: null,
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, 'mcp_write_response', {
      id: 'b', approved: true, result: { taskIds: ['task-b'] }, error: null,
    })
  })

  it('rejects a missing reference without opening a dialog or submitting', async () => {
    await installMcpWriteBridge()
    await mocks.listen.mock.calls[0][1]({
      payload: { id: 'missing', tool: 'task.create', prompt: '重绘', imageIds: ['absent'] },
    })

    expect(mocks.setConfirmDialog).not.toHaveBeenCalled()
    expect(mocks.submitTask).not.toHaveBeenCalled()
    expect(mocks.invoke).toHaveBeenCalledWith('mcp_write_response', {
      id: 'missing', approved: false, result: null, error: '参考图不存在：absent',
    })
  })

  it('keeps overlapping submissions separate even when the second finishes first', async () => {
    let finishFirst = (_ids: string[]) => {}
    const firstTask = new Promise<string[]>((resolve) => { finishFirst = resolve })
    mocks.submitTask.mockReturnValueOnce(firstTask).mockResolvedValueOnce(['task-b'])
    await installMcpWriteBridge()
    const dispatch = mocks.listen.mock.calls[0][1]
    const first = dispatch({ payload: { id: 'a', tool: 'task.create', prompt: '第一张' } })
    await vi.waitFor(() => expect(mocks.submitTask).toHaveBeenCalledTimes(1))
    await dispatch({ payload: { id: 'b', tool: 'task.create', prompt: '第二张' } })
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).toHaveBeenNthCalledWith(1, 'mcp_write_response', {
      id: 'b', approved: true, result: { taskIds: ['task-b'] }, error: null,
    })
    finishFirst(['task-a'])
    await first
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, 'mcp_write_response', {
      id: 'a', approved: true, result: { taskIds: ['task-a'] }, error: null,
    })
    expect(mocks.setConfirmDialog).not.toHaveBeenCalled()
  })

  it('still requires confirmation for the separate input-tray attachment tool', async () => {
    mocks.ensureImageCached.mockResolvedValue('data:image/png;base64,a')
    let dismiss: ((state: { confirmDialog: null }) => void) | undefined
    mocks.subscribe.mockImplementation((callback) => {
      dismiss = callback
      return vi.fn()
    })
    await installMcpWriteBridge()
    const pending = mocks.listen.mock.calls[0][1]({
      payload: { id: 'attach', tool: 'image.attach', imageIds: ['image-a'] },
    })
    await vi.waitFor(() => expect(mocks.setConfirmDialog).toHaveBeenCalledTimes(1))
    expect(mocks.addInputImage).not.toHaveBeenCalled()
    if (!dismiss) throw new Error('MCP confirmation listener was not installed')
    dismiss({ confirmDialog: null })
    await pending

    expect(mocks.addInputImage).not.toHaveBeenCalled()
    expect(mocks.invoke).toHaveBeenCalledWith('mcp_write_response', {
      id: 'attach', approved: false, result: null, error: '用户拒绝',
    })
  })
})
