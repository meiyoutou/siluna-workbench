import { isRestoreWriteLocked } from '../store'
import { WORKFLOWS, findWorkflow } from '../studio/workflows/manifest'
import { createWorkflow, initializeSavedWorkflows } from '../studio/workflows/projectWorkflows'
import { loadRegisteredSkillCatalog } from './skillRegistry'
import { optimizePromptWithSkill } from './skillPromptOptimizer'
import { flushTauriStorageStrict } from './tauriStorage'
import { useWorkspaceStore } from './workspaceStore'

type WorkbenchTool = 'canvas.create' | 'skill.optimize' | 'workflow.presets' | 'workflow.create'

const ALLOWED_FIELDS: Record<WorkbenchTool, readonly string[]> = {
  'canvas.create': ['projectId', 'name'],
  'skill.optimize': ['prompt', 'skillId'],
  'workflow.presets': [],
  'workflow.create': ['presetId', 'name', 'projectId', 'values'],
}

function getText(args: Record<string, unknown>, key: string, max: number, optional?: false): string
function getText(args: Record<string, unknown>, key: string, max: number, optional: boolean): string | undefined
function getText(args: Record<string, unknown>, key: string, max: number, optional = false) {
  const value = args[key]
  if (value === undefined && optional) return undefined
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${key} 必须是 1–${max} 个字符的非空文本`)
  }
  return value.trim()
}

function getProject(args: Record<string, unknown>, optional?: false): string
function getProject(args: Record<string, unknown>, optional: boolean): string | undefined
function getProject(args: Record<string, unknown>, optional = false) {
  const projectId = getText(args, 'projectId', 256, optional)
  if (projectId && !useWorkspaceStore.getState().projects.some((project) => project.id === projectId)) {
    throw new Error('指定项目不存在')
  }
  return projectId
}

function workflowValues(preset: NonNullable<ReturnType<typeof findWorkflow>>, input: unknown) {
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) {
    throw new Error('values 必须是参数对象')
  }
  const values: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(input ?? {})) {
    const param = preset.params.find((candidate) => candidate.key === key && candidate.type !== 'image')
    if (!param || !param.anchor) throw new Error(`不支持工作流参数：${key}`)
    if (typeof value === 'number' && typeof param.defaultValue === 'number' &&
      Number.isFinite(value) && value >= (param.min ?? -Infinity) && value <= (param.max ?? Infinity)) {
      values[key] = value
    } else if (typeof value === 'boolean' && param.type === 'boolean') {
      values[key] = value
    } else if (typeof value === 'string' && value.length <= 32_000 &&
      (param.type === 'text' || (param.type === 'select' && param.options?.includes(value)))) {
      values[key] = value
    } else {
      throw new Error(`不合法的工作流参数：${key}`)
    }
  }
  return values
}

function checkWritable() {
  if (isRestoreWriteLocked()) throw new Error('月帛正在恢复备份，请等待恢复完成')
}

export async function runMcpWorkbenchTool(tool: WorkbenchTool, args: Record<string, unknown>) {
  const unknownField = Object.keys(args).find((key) => !ALLOWED_FIELDS[tool].includes(key))
  if (unknownField) throw new Error(`不支持的参数：${unknownField}`)
  switch (tool) {
    case 'canvas.create': {
      checkWritable()
      const projectId = getProject(args)
      const name = getText(args, 'name', 120, true)
      const canvasId = useWorkspaceStore.getState().createCanvas(projectId, name, false)
      await flushTauriStorageStrict()
      return { canvasId, projectId }
    }
    case 'skill.optimize': {
      const rawPrompt = getText(args, 'prompt', 32_000)
      const skillId = getText(args, 'skillId', 256, true)
      if (skillId && !(await loadRegisteredSkillCatalog()).some((skill) => skill.registryId === skillId)) {
        throw new Error('指定技能不存在，请使用 skill.list 返回的技能 ID')
      }
      const result = await optimizePromptWithSkill({ rawPrompt, activeSkillId: skillId })
      if (skillId && result.matchedSkillId !== skillId) throw new Error('指定技能未能应用')
      return {
        optimizedPrompt: result.optimizedPrompt,
        matchedSkillId: result.matchedSkillId,
        matchedSkillName: result.matchedSkillName,
      }
    }
    case 'workflow.presets':
      return WORKFLOWS.map(({ id, name, description, params, requiresImage }) => ({
        id, name, description, requiresImage,
        parameters: params.filter((param) => param.type !== 'image' && param.anchor).map(
          ({ key, type, defaultValue, min, max, options }) => ({ key, type, defaultValue, min, max, options }),
        ),
      }))
    case 'workflow.create': {
      checkWritable()
      const presetId = getText(args, 'presetId', 120)
      const preset = findWorkflow(presetId)
      if (!preset) throw new Error('指定预设不存在，请先调用 workflow.presets')
      const values = workflowValues(preset, args.values)
      const name = getText(args, 'name', 120, true) ?? preset.name
      await initializeSavedWorkflows()
      checkWritable()
      const workspaceProjectId = getProject(args, true)
      const saved = await createWorkflow({ workspaceProjectId, presetId: preset.id, name, values })
      return { id: saved.id, presetId: saved.presetId, workspaceProjectId: saved.workspaceProjectId }
    }
  }
}
