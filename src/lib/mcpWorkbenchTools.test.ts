// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runMcpWorkbenchTool } from './mcpWorkbenchTools'
import { useWorkspaceStore } from './workspaceStore'

const mocks = vi.hoisted(() => ({
  restoreLocked: vi.fn(() => false),
  flush: vi.fn<() => Promise<void>>(),
  optimize: vi.fn(),
  listSkills: vi.fn(),
  initWorkflows: vi.fn(),
  createWorkflow: vi.fn(),
}))

vi.mock('../store', () => ({ isRestoreWriteLocked: mocks.restoreLocked }))
vi.mock('./tauriStorage', () => ({ flushTauriStorageStrict: mocks.flush }))
vi.mock('./skillPromptOptimizer', () => ({ optimizePromptWithSkill: mocks.optimize }))
vi.mock('./skillRegistry', () => ({ loadRegisteredSkillCatalog: mocks.listSkills }))
vi.mock('../studio/workflows/projectWorkflows', () => ({
  initializeSavedWorkflows: mocks.initWorkflows,
  createWorkflow: mocks.createWorkflow,
}))

describe('MCP workbench tools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.restoreLocked.mockReturnValue(false)
    mocks.flush.mockResolvedValue(undefined)
    useWorkspaceStore.getState().resetWorkspace()
  })

  it('creates a persisted canvas without switching the editor or touching existing canvases', async () => {
    const before = useWorkspaceStore.getState()
    const projectId = before.activeProjectId
    const result = await runMcpWorkbenchTool('canvas.create', { projectId, name: '设计图' })
    const after = useWorkspaceStore.getState()

    expect(after.activeCanvasId).toBe(before.activeCanvasId)
    expect(after.canvases.slice(0, -1)).toEqual(before.canvases)
    const newCanvas = after.canvases[after.canvases.length - 1]
    expect(newCanvas).toMatchObject({ projectId, name: '设计图' })
    expect(result).toEqual({ canvasId: newCanvas?.id, projectId })
    expect(mocks.flush).toHaveBeenCalledTimes(1)
    await expect(runMcpWorkbenchTool('canvas.create', { projectId: 'no-such-project' })).rejects.toThrow('指定项目不存在')
    expect(useWorkspaceStore.getState().canvases).toHaveLength(after.canvases.length)
  })

  it('rejects a non-existent explicit skill instead of silently switching skills', async () => {
    mocks.listSkills.mockResolvedValue([{ registryId: 'prompt:one' }])
    await expect(runMcpWorkbenchTool('skill.optimize', { prompt: '办公楼', skillId: 'prompt:two' })).rejects.toThrow('指定技能不存在')
    expect(mocks.optimize).not.toHaveBeenCalled()
    mocks.optimize.mockResolvedValue({ optimizedPrompt: '优化示例', matchedSkillId: 'prompt:one', matchedSkillName: '设计' })
    await expect(runMcpWorkbenchTool('skill.optimize', { prompt: '办公楼', skillId: 'prompt:one' })).resolves.toMatchObject({
      optimizedPrompt: '优化示例',
      matchedSkillId: 'prompt:one',
    })
  })

  it('uses listed presets and rejects path-like and unknown inputs before saving', async () => {
    const presets = await runMcpWorkbenchTool('workflow.presets', {})
    expect(presets).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'qwen-upscale' })]))
    await expect(runMcpWorkbenchTool('workflow.create', {
      presetId: 'qwen-upscale', values: { image: 'C:\\local.png' },
    })).rejects.toThrow('不支持工作流参数')
    expect(mocks.createWorkflow).not.toHaveBeenCalled()
    mocks.createWorkflow.mockResolvedValue({ id: 'new-wf', presetId: 'qwen-upscale', workspaceProjectId: null })
    await expect(runMcpWorkbenchTool('workflow.create', { presetId: 'qwen-upscale' })).resolves.toMatchObject({ id: 'new-wf' })
    expect(mocks.createWorkflow).toHaveBeenCalledWith(expect.objectContaining({ presetId: 'qwen-upscale', values: {} }))
  })
})
