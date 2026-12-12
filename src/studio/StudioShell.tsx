import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { addImageFromUrl, stopBatchPrompts, submitTask, updateTaskInStore, useStore, withInputPending } from '../store'
import { splitBatchPrompts } from '../lib/batchPrompts'
import { deleteTask, deleteTasks, editTaskOutputs, retryTaskAction, reuseTaskConfig } from '../lib/taskActions'
import { useCanvasTasks } from '../hooks/useCanvasTasks'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { useViewportLayout } from '../hooks/useViewportLayout'
import { isMobile, isTauri, isTouchDevice } from '../lib/platform'
import { getAndroidSavedAppIcon, getAppIconPreset, normalizeAppIconId, renderAppIconDesktopPayload, syncAndroidTaskIcon } from '../lib/appIcons'
import { getActiveApiProfile, isImageModelConfigured, resolveApiProfileModel, splitModelList } from '../lib/apiProfiles'
import { ensureImageCached } from '../lib/imageCache'
import { formatCompactSizeLabel } from '../lib/size'
import { addInputImageFile, ensureInputImageOnCanvas } from '../lib/canvasImageInput'
import { formatPromptAsStructuredJson, normalizeDeepLinkDimension, normalizeDeepLinkQuality, type GenerateDeepLinkPayload } from '../lib/importLink'
import { importPastedGenerateLink, takePendingGenerateDeepLink } from '../hooks/useImportLinks'
import { getDownloadErrorMessage, withSaveLocation } from '../lib/downloadImages'
import { downloadTasksImages } from '../lib/taskExport'
import { pickSaveDir, type SaveDir } from '../lib/saveFile'
import { pickSelectedTasks } from '../lib/taskSelection'
import { useCanvasViewStore } from '../lib/canvasViewStore'
import { removedInputImageIds } from '../lib/canvasImageNodes'
import { filterStudioTasks } from '../lib/studioGrid'
import { deleteCanvas, deleteProject, enqueueWorkspaceAction, getCanvasTasks, getProjectTasks, getRunningTasks, restoreActiveCanvasSnapshot, saveActiveCanvasSnapshot, stopTasks, switchCanvas } from '../lib/workspaceActions'
import { clearAllSelection } from '../lib/selection'
import { clearCanvasUndo, retainCanvasUndo } from '../lib/canvasUndo'
import { composeSkillPrompt, extractSlotsFromPromptTemplate, loadBuiltinSkills, pruneDetachedSkillImages, skillCoverColor } from '../lib/capabilitySkills'
import { useCapabilitySkillStore } from '../lib/capabilitySkillStore'
import { useSkillStore } from '../lib/skillStore'
import { buildRegisteredSkillCatalog, resolveRegisteredSkill, saveCapabilitySkill } from '../lib/skillRegistry'
import { MAX_PROMPT_LENGTH } from '../lib/promptLimits'
import { useWorkspaceStore } from '../lib/workspaceStore'
import CanvasBoard from '../components/CanvasBoard'
import DragUploadOverlay from '../components/input/dragUploadOverlay'
import { MAX_INPUT_IMAGES } from '../types'
import type { Skill, TaskSkillContext } from '../types'
import type { ActiveActivity } from './types'
import type { ProjectFolder, ProjectScheme } from './types'
import { AppLogo } from './components/AppLogo'
import { AppSidebar } from './components/AppSidebar'
import { BeginnerGuideModal, hasBegunReadingGuide, isBeginnerGuideDismissed } from './components/BeginnerGuideModal'
import { BillingEntry } from './components/BillingEntry'
import { UpdateEntry } from './components/UpdateEntry'
import { BottomPromptBar } from './components/BottomPromptBar'
import { CardGridView } from './components/CardGridView'
import { DeleteWorkspaceDialog } from './components/DeleteWorkspaceDialog'
import { TitleBar } from './components/TitleBar'
import { StudioHeader } from './components/StudioHeader'
import { createFavoritesEntries, FAVORITES_CANVAS_ID, isFavoritesCanvas, isFavoritesProject } from '../lib/favorites'
import { StudioViewToolbar, selectAllTaskIds, type StudioStatusFilter } from './components/StudioViewToolbar'
import { CanvasCapsuleBar } from './components/CanvasCapsuleBar'
import type { SidebarProject } from './components/AppSidebar'
import { HomeHubView } from './components/HomeHubView'
import { SkillHubHost } from './components/SkillHubHost'
import { WorkflowHub } from './components/WorkflowHub'
import {
  getEffectiveHomeBgTone,
  getHomeBgPreset,
  normalizeHomeBgBlur,
  normalizeHomeBgPreset,
  readActiveCustomHomeBg,
  readCustomHomeBgDataUrl,
} from '../lib/homeBackgrounds'

import { getStudioSizeOptions, getGenerationParams, toReferenceImages, toTaskParams, useArtboards } from './adapters'
import { GooeySvgDefs, useGooeyTabIndicator } from '../hooks/useMotionEffects'
import './studio.css'
import './motion.css'

export default function StudioShell() {
  const settings = useStore((s) => s.settings)
  const prompt = useStore((s) => s.prompt)
  const params = useStore((s) => s.params)
  const inputImages = useStore((s) => s.inputImages)
  const setPrompt = useStore((s) => s.setPrompt)
  const setParams = useStore((s) => s.setParams)
  const setSettings = useStore((s) => s.setSettings)
  const setShowSettings = useStore((s) => s.setShowSettings)
  const showToast = useStore((s) => s.showToast)
  const addInputImage = useStore((s) => s.addInputImage)
  const clearInputImages = useStore((s) => s.clearInputImages)


  const workspace = useWorkspaceStore()
  const favoritesEntries = useMemo(() => createFavoritesEntries(), [])
  const activeProject = isFavoritesProject(workspace.activeProjectId)
    ? favoritesEntries.project
    : workspace.projects.find((project) => project.id === workspace.activeProjectId) ?? workspace.projects[0]
  const activeCanvas = isFavoritesCanvas(workspace.activeCanvasId)
    ? favoritesEntries.canvas
    : workspace.canvases.find((canvas) => canvas.id === workspace.activeCanvasId && canvas.projectId === activeProject?.id)
  const tasks = useCanvasTasks(activeCanvas?.id ?? '')
  const runningCount = tasks.filter((task) => task.status === 'running').length
  const batchProgress = useStore((s) => s.batchProgress)
  const maskDraft = useStore((s) => s.maskDraft)

  const [activeActivity, setActiveActivity] = useState<ActiveActivity>(() =>
    localStorage.getItem('siluna-start-activity') === 'projects' ? 'projects' : 'home',
  )
  const viewportLayout = useViewportLayout()
  const isOverlaySidebar = viewportLayout.isPhone || (viewportLayout.isTablet && (isTouchDevice || viewportLayout.width < 900))
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.innerWidth < 900 || (isTouchDevice && window.innerWidth < 1080))
  const [mobileCanvasSheetOpen, setMobileCanvasSheetOpen] = useState(false)
  const prevOverlayRef = useRef(isOverlaySidebar)
  useEffect(() => {
    if (prevOverlayRef.current !== isOverlaySidebar) {
      prevOverlayRef.current = isOverlaySidebar
      if (isOverlaySidebar) {
        setSidebarCollapsed(true)
      }
    }
    if (!viewportLayout.isPhone) {
      setMobileCanvasSheetOpen(false)
    }
  }, [isOverlaySidebar, viewportLayout.isPhone])
  useEffect(() => {
    if (!mobileCanvasSheetOpen && (sidebarCollapsed || !isOverlaySidebar)) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (mobileCanvasSheetOpen) {
        setMobileCanvasSheetOpen(false)
      } else if (!sidebarCollapsed && isOverlaySidebar) {
        setSidebarCollapsed(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileCanvasSheetOpen, sidebarCollapsed, isOverlaySidebar])
  const [selectedArtboardId, setSelectedArtboardId] = useState<string | null>(null)
  const [isMaximized, setIsMaximized] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'canvas' | 'project'; id: string; name: string; taskCount: number } | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StudioStatusFilter>('all')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [modelFilter, setModelFilter] = useState('')
  const [cardSort, setCardSort] = useState<'newest' | 'oldest' | 'prompt'>('newest')
  const [selectionMode, setSelectionMode] = useState(false)
  const [editingCanvasId, setEditingCanvasId] = useState<string | null>(null)
  const [mobileEditingCanvasId, setMobileEditingCanvasId] = useState<string | null>(null)
  const [mobileEditingCanvasName, setMobileEditingCanvasName] = useState('')
  const [mobileCanvasMenu, setMobileCanvasMenu] = useState<{ x: number; y: number; canvasId: string; name: string } | null>(null)
  const mobileCanvasLongPressRef = useRef<{ timer: number | null; startX: number; startY: number; triggered: boolean }>({
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
  })
  const clearMobileCanvasLongPress = () => {
    if (mobileCanvasLongPressRef.current.timer !== null) {
      window.clearTimeout(mobileCanvasLongPressRef.current.timer)
      mobileCanvasLongPressRef.current.timer = null
    }
  }
  useEffect(() => {
    if (!mobileCanvasMenu) return
    const close = () => setMobileCanvasMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
    }
  }, [mobileCanvasMenu])
  useCloseOnEscape(
    isOverlaySidebar && !sidebarCollapsed && activeActivity === 'projects',
    () => setSidebarCollapsed(true),
  )
  useCloseOnEscape(viewportLayout.isPhone && mobileCanvasSheetOpen, () => {
    setMobileEditingCanvasId(null)
    setMobileCanvasMenu(null)
    setMobileCanvasSheetOpen(false)
  })
  useCloseOnEscape(Boolean(mobileCanvasMenu), () => setMobileCanvasMenu(null))
  useCloseOnEscape(Boolean(deleteTarget), () => setDeleteTarget(null))
  const [localExportFormat, setLocalExportFormat] = useState<'gif' | 'svg' | null>(() => {
    const saved = localStorage.getItem('siluna-local-export-format')
    return saved === 'gif' || saved === 'svg' ? saved : null
  })
  const lastCanvasByProjectRef = useRef<Map<string, string>>(new Map())
  const lastUndoCanvasRef = useRef('')
  useEffect(() => {
    if (localExportFormat) localStorage.setItem('siluna-local-export-format', localExportFormat)
    else localStorage.removeItem('siluna-local-export-format')
  }, [localExportFormat])
  const selectedTaskIdsState = useStore((s) => s.selectedTaskIds)
  const setSelectedTaskIdsState = useStore((s) => s.setSelectedTaskIds)
  const selectedTaskIds = useMemo(() => new Set(selectedTaskIdsState), [selectedTaskIdsState])
  const setSelectedTaskIds = (updater: Set<string> | ((previous: Set<string>) => Set<string>)) => {
    setSelectedTaskIdsState((previous) => {
      const previousSet = new Set(previous)
      const next = typeof updater === 'function' ? updater(previousSet) : updater
      return next === previousSet ? previous : [...next]
    })
  }
  const selectedCanvasTaskId = selectedTaskIdsState[0] ?? null
  const [canvasPickMode, setCanvasPickMode] = useState(false)
  const [batchDownloadProgress, setBatchDownloadProgress] = useState<{ done: number; total: number } | null>(null)
  const beginnerGuideModalOpen = useStore((s) => s.beginnerGuideModalOpen)
  const beginnerGuideFirstRun = useStore((s) => s.beginnerGuideFirstRun)
  const setBeginnerGuideModalOpen = useStore((s) => s.setBeginnerGuideModalOpen)
  useEffect(() => {
    const state = useStore.getState()
    if (!state.beginnerGuideModalOpen && !isBeginnerGuideDismissed() && (hasBegunReadingGuide()
      || (activeActivity === 'home' && !isImageModelConfigured(state.settings)))) {
      setBeginnerGuideModalOpen(true, true)
    }
  }, [activeActivity, setBeginnerGuideModalOpen])
  const clearSkillChip = useStore((s) => s.clearSkillChip)
  const mineCapabilitySkills = useCapabilitySkillStore((s) => s.mine)
  const promptSkills = useSkillStore((s) => s.skills)
  const skillOverrides = useCapabilitySkillStore((s) => s.builtinOverrides)
  const [builtinCapabilitySkills, setBuiltinCapabilitySkills] = useState<Skill[]>([])

  useEffect(() => {
    let cancelled = false
    void loadBuiltinSkills()
      .then((skills) => { if (!cancelled) setBuiltinCapabilitySkills(skills) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  const filteredTasks = useMemo(() => {
    const list = filterStudioTasks(tasks, { query, status: statusFilter, favoriteOnly, model: modelFilter || undefined })
    if (cardSort === 'oldest') return [...list].sort((a, b) => a.createdAt - b.createdAt)
    if (cardSort === 'prompt') return [...list].sort((a, b) => a.prompt.localeCompare(b.prompt, 'zh-CN'))
    return [...list].sort((a, b) => b.createdAt - a.createdAt)
  }, [tasks, query, statusFilter, favoriteOnly, modelFilter, cardSort])
  // 画布视图不再常驻搜索/筛选，避免过滤条件把画布节点藏起来；卡片视图继续使用筛选结果
  const tasksInView = workspace.viewMode === 'grid' ? filteredTasks : tasks
  const taskModelOptions = useMemo(() => {
    const models = new Set<string>()
    for (const task of tasks) {
      if (task.apiModel) models.add(task.apiModel)
    }
    for (const profile of settings.profiles) {
      for (const item of splitModelList(profile.model)) {
        if (item) models.add(item)
      }
    }
    if (modelFilter) models.add(modelFilter)
    return [...models].sort((a, b) => a.localeCompare(b, 'en'))
  }, [tasks, settings.profiles, modelFilter])
  const activeCanvasNodes = useMemo(
    () => workspace.canvases.find((canvas) => canvas.id === workspace.activeCanvasId)?.imageNodes ?? [],
    [workspace.canvases, workspace.activeCanvasId],
  )
  // 参考图素材也要在九宫格里可见，不再只存在于画布与输入台
  const artboards = useArtboards(filteredTasks, activeCanvasNodes)
  // 抽屉的「历史流」只统计生成结果，素材不混进去
  const resultArtboards = useMemo(() => artboards.filter((item) => !item.isAsset), [artboards])
  const missingInputIds = useMemo(
    () => removedInputImageIds(inputImages.map((image) => image.id), activeCanvas?.removedImageIds ?? []),
    [inputImages, activeCanvas?.removedImageIds],
  )
  const canvasViewport = useCanvasViewStore((s) => s.viewport)
  const bottomBarRef = useRef<HTMLDivElement>(null)
  const pendingInputs = useStore((s) => s.pendingInputs)
  const dragCounterRef = useRef(0)
  const dragResetTimerRef = useRef<number | null>(null)
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)

  useEffect(() => {
    if (workspace.inputDockPosition !== 'bottom') {
      document.documentElement.style.removeProperty('--input-bar-clearance')
      useCanvasViewStore.getState().setBottomInset(0)
      return
    }
    const el = bottomBarRef.current
    if (!el) return
    const update = () => {
      // 输入台固定在画布底部上方 64px，避让区要把这段空白一起算入
      const clearance = el.offsetHeight + 64
      document.documentElement.style.setProperty('--input-bar-clearance', `${clearance}px`)
      useCanvasViewStore.getState().setBottomInset(clearance)
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    update()
    return () => {
      observer.disconnect()
      document.documentElement.style.removeProperty('--input-bar-clearance')
      useCanvasViewStore.getState().setBottomInset(0)
    }
  }, [workspace.inputDockPosition, activeActivity, activeCanvas?.id])

  useEffect(() => {
    if (!activeCanvas?.id) return
    const timer = setTimeout(() => useWorkspaceStore.getState().setCanvasViewport(activeCanvas.id, canvasViewport), 300)
    return () => clearTimeout(timer)
  }, [activeCanvas?.id, canvasViewport])

  // 项目上次画布只放内存：重启回到项目第一张画布
  useEffect(() => {
    const canvas = workspace.canvases.find((item) => item.id === workspace.activeCanvasId)
    if (canvas) lastCanvasByProjectRef.current.set(canvas.projectId, canvas.id)
  }, [workspace.activeCanvasId, workspace.canvases])

  // 切换画布清掉原画布撤销栈；画布被删除后也清掉对应栈
  useEffect(() => {
    const canvasId = activeCanvas?.id ?? ''
    const previous = lastUndoCanvasRef.current
    if (previous && previous !== canvasId) clearCanvasUndo(previous)
    lastUndoCanvasRef.current = canvasId
  }, [activeCanvas?.id])

  useEffect(() => {
    retainCanvasUndo(workspace.canvases.map((canvas) => canvas.id))
  }, [workspace.canvases])

  useEffect(() => {
    clearAllSelection()
    setSelectionMode(false)
  }, [activeCanvas?.id])

  useEffect(() => {
    const visible = new Set(tasksInView.map((task) => task.id))
    setSelectedTaskIds((previous) => {
      let changed = false
      const next = new Set<string>()
      for (const id of previous) {
        if (visible.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : previous
    })
  }, [tasksInView])

  useEffect(() => () => saveActiveCanvasSnapshot(), [])

  useEffect(() => {
    const workspaceState = useWorkspaceStore.getState()
    const canvas = workspaceState.canvases.find((item) => item.id === workspaceState.activeCanvasId)
    if (canvas && (canvas.promptDraft != null || canvas.paramsDraft || canvas.referenceImageIds?.length || canvas.maskDraft)) {
      void enqueueWorkspaceAction(() => restoreActiveCanvasSnapshot())
    }
  }, [])

  const activeActivityRef = useRef<ActiveActivity>(activeActivity)
  activeActivityRef.current = activeActivity

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return
      if (activeActivityRef.current === 'workflow' || activeActivityRef.current === 'skills') return
      const files = Array.from(event.clipboardData?.items ?? [])
        .filter((item) => item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file))
      if (!files.length) return
      event.preventDefault()
      void withInputPending(async () => {
        for (const file of files) {
          await addInputImageFile(file)
        }
      })
    }
    const clearTimer = () => {
      if (dragResetTimerRef.current !== null) {
        window.clearTimeout(dragResetTimerRef.current)
        dragResetTimerRef.current = null
      }
    }
    const reset = () => {
      clearTimer()
      dragCounterRef.current = 0
      setIsDraggingFiles(false)
    }
    const armTimer = () => {
      clearTimer()
      dragResetTimerRef.current = window.setTimeout(reset, 1500)
    }
    const onDragOver = (event: DragEvent) => {
      if (activeActivityRef.current === 'workflow' || activeActivityRef.current === 'skills') return
      if (!event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      armTimer()
    }
    const onDragEnter = (event: DragEvent) => {
      if (activeActivityRef.current === 'workflow' || activeActivityRef.current === 'skills') return
      if (!event.dataTransfer?.types.includes('Files')) return
      dragCounterRef.current++
      setIsDraggingFiles(true)
      armTimer()
    }
    const onDragLeave = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
      if (dragCounterRef.current === 0) reset()
      else armTimer()
    }
    // CanvasBoard 内部已 stopPropagation；在首页、九宫格或画布外围松手时由这里兜底入库到参考图架
    const onDrop = (event: DragEvent) => {
      reset()
      if (activeActivityRef.current === 'workflow' || activeActivityRef.current === 'skills') return
      if (event.defaultPrevented) return
      const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
        file.type.startsWith('image/'),
      )
      if (!files.length) return
      event.preventDefault()
      void withInputPending(async () => {
        for (const file of files) {
          await addInputImageFile(file)
        }
      })
    }
    const onDragEnd = () => reset()
    const onBlur = () => reset()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') reset()
    }
    const onReset = () => reset()
    document.addEventListener('paste', onPaste)
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragend', onDragEnd)
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('studio-drag-reset', onReset)
    return () => {
      clearTimer()
      document.removeEventListener('paste', onPaste)
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragend', onDragEnd)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('studio-drag-reset', onReset)
    }
  }, [])

  useEffect(() => {
    if (!isTauri && !isMobile) return
    try {
      const migrated = localStorage.getItem('siluna_size_default_auto_v1')
      if (!migrated) {
        localStorage.setItem('siluna_size_default_auto_v1', '1')
        if (useStore.getState().params.size !== 'auto') {
          useStore.getState().setParams({ size: 'auto' })
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [])

  useEffect(() => {
    if (!isTauri || isMobile) return
    void getCurrentWindow().isMaximized().then(setIsMaximized).catch(() => {})
  }, [])

  const activeProfile = getActiveApiProfile(settings)
  const model = resolveApiProfileModel(activeProfile).model
  const modelOptions = useMemo(
    () => splitModelList(settings.profiles.find((profile) => profile.id === activeProfile.id)?.model ?? activeProfile.model)
      .map((item) => ({ id: item, label: item })),
    [activeProfile.id, activeProfile.model, settings.profiles],
  )
  const generationParams = useMemo<ReturnType<typeof getGenerationParams>>(() => {
    const base = getGenerationParams(params, model)
    const withFormat = localExportFormat
      ? { ...base, format: localExportFormat === 'gif' ? 'GIF' as const : 'SVG' as const }
      : base
    return {
      ...withFormat,
      subtaskLock: settings.concurrencyMode === 'subtask' ? true : Boolean(withFormat.subtaskLock),
    }
  }, [params, model, localExportFormat, settings.concurrencyMode])
  const sizeOptions = useMemo(() => {
    const options = getStudioSizeOptions(model)
    return options.some((option) => option.res === params.size)
      ? options
      // 自定义尺寸统一展示为 **K *:*
      : [{ label: formatCompactSizeLabel(params.size), res: params.size }, ...options]
  }, [model, params.size])

  const folders = useMemo<ProjectFolder[]>(() => {
    const favoriteScheme: ProjectScheme = {
      id: favoritesEntries.canvas.id,
      title: favoritesEntries.canvas.name,
      prompt: '',
      updatedAt: '',
      params: generationParams,
      artboards: [],
    }
    const list: ProjectFolder[] = workspace.projects.map((project) => ({
    id: project.id,
    name: project.name,
    isExpanded: true,
    schemes: workspace.canvases
      .filter((canvas) => canvas.projectId === project.id)
      .map<ProjectScheme>((canvas) => ({
        id: canvas.id,
        title: canvas.name,
        prompt: canvas.promptDraft ?? '',
        updatedAt: new Date(canvas.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        params: getGenerationParams(canvas.paramsDraft ? { ...params, ...canvas.paramsDraft } : params, model),
        artboards: [],
      })),
    }))
    return [{
      id: favoritesEntries.project.id,
      name: favoritesEntries.project.name,
      isExpanded: true,
      schemes: [favoriteScheme],
    }, ...list]
  }, [workspace.projects, workspace.canvases, params, model, generationParams, favoritesEntries])

  const sidebarProjects = useMemo<SidebarProject[]>(() => [{
    id: favoritesEntries.project.id,
    name: favoritesEntries.project.name,
    canvasCount: 1,
    isFavorites: true,
  }, ...workspace.projects.map((project) => ({
    id: project.id,
    name: project.name,
    canvasCount: workspace.canvases.filter((canvas) => canvas.projectId === project.id).length,
  }))], [workspace.projects, workspace.canvases, favoritesEntries])

  const currentScheme = useMemo<ProjectScheme>(() => ({
    id: activeCanvas?.id ?? '',
    title: activeCanvas?.name ?? '画布 1',
    prompt,
    updatedAt: '',
    params: generationParams,
    artboards: [],
  }), [activeCanvas?.id, activeCanvas?.name, prompt, generationParams])

  const selectScheme = (folderId: string, scheme: ProjectScheme) => {
    if (folderId) lastCanvasByProjectRef.current.set(folderId, scheme.id)
    void switchCanvas(scheme.id)
    setSelectedArtboardId(null)
  }

  const selectProject = (projectId: string) => {
    if (isFavoritesProject(projectId)) {
      setActiveActivity('projects')
      void switchCanvas(FAVORITES_CANVAS_ID)
      return
    }
    const canvases = useWorkspaceStore.getState().canvases.filter((canvas) => canvas.projectId === projectId)
    if (!canvases.length) {
      showToast('这个项目还没有画布', 'info')
      return
    }
    const remembered = lastCanvasByProjectRef.current.get(projectId)
    const target = canvases.find((canvas) => canvas.id === remembered) ?? canvases[0]
    setActiveActivity('projects')
    void switchCanvas(target.id)
  }

  const handleParamsChange = (next: typeof generationParams) => {
    setLocalExportFormat(next.format === 'GIF' ? 'gif' : next.format === 'SVG' ? 'svg' : null)
    if (next.model !== model) {
      setSettings({
        profiles: settings.profiles.map((profile) => profile.id === activeProfile.id ? { ...profile, selectedModel: next.model } : profile),
      })
    }
    setParams(toTaskParams(next))
  }

  const savePromptAsSkill = () => {
    const liveState = useStore.getState()
    const liveSkill = resolveRegisteredSkill(
      buildRegisteredSkillCatalog({
        promptSkills,
        capabilitySkills: mineCapabilitySkills,
        builtinSkills: builtinCapabilitySkills,
        overrides: skillOverrides,
      }),
      liveState.activeSkillId,
    )
    const trimmedPrompt = prompt.trim()
    if (!trimmedPrompt && !liveSkill) {
      showToast('提示词为空，无法保存为技能', 'info')
      return
    }
    const now = Date.now()
    const id = `mine:${crypto.randomUUID()}`
    const firstLine = trimmedPrompt.split(/\r?\n/)[0]?.slice(0, 40)
    const basePrompt = liveSkill
      ? (trimmedPrompt ? `${liveSkill.basePrompt.trim()}\n\n${trimmedPrompt}` : liveSkill.basePrompt)
      : trimmedPrompt
    const slots = liveSkill
      ? liveSkill.slots.map((slot) => ({
          ...slot,
          defaultValue:
            slot.type === 'image' || slot.type === 'multi-image'
              ? undefined
              : (liveState.skillSlotValues[slot.key] ?? slot.defaultValue),
        }))
      : extractSlotsFromPromptTemplate(trimmedPrompt)
    saveCapabilitySkill({
      id,
      name: liveSkill
        ? (firstLine ? `${liveSkill.name} · ${firstLine.slice(0, 20)}` : `${liveSkill.name}（预设）`)
        : (firstLine || '未命名技能'),
      description: liveSkill ? (liveSkill.description || '从当前技能与提示词保存') : '从当前提示词保存',
      category: liveSkill?.category || '我的',
      coverColor: skillCoverColor(id),
      basePrompt,
      ...(liveSkill?.negativePrompt ? { negativePrompt: liveSkill.negativePrompt } : {}),
      slots,
      params: { size: params.size, quality: params.quality, model, n: params.n },
      source: 'mine',
      favorite: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    })
    showToast('已保存为技能', 'success')
  }

  const submittingRef = useRef<symbol | null>(null)
  const handleGenerate = async (promptText: string, nextParams: typeof generationParams, wakeupCanvasId?: string) => {
    if (!wakeupCanvasId && importPastedGenerateLink(promptText)) return
    const wsState = useWorkspaceStore.getState()
    let targetCanvas = wakeupCanvasId ? wsState.canvases.find((c) => c.id === wakeupCanvasId) : activeCanvas
    if (wakeupCanvasId && (!targetCanvas || wsState.activeCanvasId !== wakeupCanvasId)) return
    let targetProjectId = targetCanvas?.projectId ?? activeProject?.id
    if (!targetCanvas || isFavoritesCanvas(targetCanvas.id)) {
      const writableCanvases = wsState.canvases.filter((c) => !isFavoritesCanvas(c.id))
      if (!writableCanvases.length) {
        showToast('请先新建项目和画布', 'info')
        return
      }
      const remembered = lastCanvasByProjectRef.current.get(wsState.activeProjectId)
      const fallback =
        writableCanvases.find((c) => c.id === remembered) ??
        writableCanvases.find((c) => c.projectId === wsState.activeProjectId) ??
        [...writableCanvases].sort((a, b) => b.updatedAt - a.updatedAt)[0]
      wsState.setActiveCanvas(fallback.id)
      targetCanvas = fallback
      targetProjectId = fallback.projectId
    }
    if (submittingRef.current) return
    if (useStore.getState().pendingInputs > 0) {
      showToast('参考图正在加入，请稍候再提交。', 'info')
      return
    }
    const liveState = useStore.getState()
    const liveSkill = resolveRegisteredSkill(buildRegisteredSkillCatalog({
      promptSkills,
      capabilitySkills: mineCapabilitySkills,
      builtinSkills: builtinCapabilitySkills,
      overrides: skillOverrides,
    }), liveState.activeSkillId)
    const liveSlotValues = liveState.skillSlotValues
    if (!promptText.trim() && !liveSkill) {
      showToast('请输入提示词或先选用技能', 'error')
      return
    }
    setPrompt(promptText)
    if (!wakeupCanvasId) handleParamsChange(nextParams)
    const skill = liveSkill
    let finalPrompt = promptText
    let skillContext: TaskSkillContext | undefined
    if (skill) {
      if (/\n\s*\n/.test(promptText)) {
        showToast('技能暂不支持批量提交，请先关闭批量或只保留一条提示词', 'info')
        return
      }
      const activeImageIds = liveState.inputImages.map((img) => img.id)
      const effectiveSlotValues = pruneDetachedSkillImages(skill, liveSlotValues, activeImageIds)
      finalPrompt = composeSkillPrompt(skill, effectiveSlotValues, promptText)
      if (finalPrompt.length > MAX_PROMPT_LENGTH) {
        showToast(`技能与输入合并后超过 ${MAX_PROMPT_LENGTH} 字上限，请精简后再试`, 'error')
        return
      }
      skillContext = {
        id: skill.registryId ?? skill.id,
        name: skill.name,
        basePrompt: skill.basePrompt,
        ...(skill.negativePrompt ? { negativePrompt: skill.negativePrompt } : {}),
        category: skill.category,
        slots: skill.slots,
        slotValues: effectiveSlotValues,
        userPrompt: promptText,
        version: skill.version,
      }
    }
    const submission = Symbol()
    submittingRef.current = submission
    setSubmitting(true)
    const finishSubmitting = () => {
      if (submittingRef.current !== submission) return
      submittingRef.current = null
      setSubmitting(false)
    }
    try {
      const latestState = useStore.getState()
      const canClearAfterSubmit = () => {
        const current = useStore.getState()
        return current.settings.clearInputAfterSubmit !== false && (!wakeupCanvasId || (
          useWorkspaceStore.getState().activeCanvasId === wakeupCanvasId &&
          current.prompt === promptText && current.inputImages === latestState.inputImages &&
          !current.maskDraft && !current.activeSkillId
        ))
      }
      const isBatchSplitActive =
        !wakeupCanvasId &&
        Boolean(latestState.settings.showBatchPrompt && latestState.settings.batchPromptEnabled) &&
        splitBatchPrompts(finalPrompt).length > 1
      const shouldSendAsJson =
        latestState.settings.sendPromptAsJson !== false &&
        !isBatchSplitActive
      const apiPromptOverride = shouldSendAsJson
        ? formatPromptAsStructuredJson(finalPrompt, {
            referenceCount: latestState.inputImages.length,
            size: nextParams.dimension,
            quality: nextParams.quality,
            dpi: nextParams.dpi,
            transparent: nextParams.transparent,
          })
        : undefined
      const canvas = useWorkspaceStore.getState().canvases.find((item) => item.id === targetCanvas?.id)
      const pending = submitTask({
        projectId: targetProjectId,
        canvasId: targetCanvas?.id,
        viewport: canvas?.viewport,
        anchorTaskId: selectedCanvasTaskId ?? undefined,
        promptOverride: finalPrompt,
        apiPromptOverride,
        ...(wakeupCanvasId ? { input: { prompts: [finalPrompt], inputImages: latestState.inputImages }, splitBatch: false as const } : {}),
        skillContext,
        localExportFormat: nextParams.format === 'GIF' ? 'gif' : nextParams.format === 'SVG' ? 'svg' : undefined,
        onBeforePlaceTasks: async (images, targetCanvasId) => {
          if (!targetCanvasId || isFavoritesCanvas(targetCanvasId)) return
          for (const img of images) {
            await ensureInputImageOnCanvas(img, targetCanvasId)
          }
        },
        onTaskDispatched: (taskId, targetCanvasId) => {
          setSubmitting(false)
          const currentState = useStore.getState()
          const hadOtherRunningOnCanvas = currentState.tasks.some(
            (t) => t.canvasId === targetCanvasId && t.status === 'running' && t.id !== taskId,
          )
          if (!hadOtherRunningOnCanvas) {
            currentState.setSelectedTaskIds([taskId])
            useCanvasViewStore.getState().requestFocusTask(taskId)
          }
          if (canClearAfterSubmit()) {
            currentState.clearInputImages()
            currentState.clearMaskDraft()
            setPrompt('')
            clearSkillChip()
            if (targetCanvasId && !isFavoritesCanvas(targetCanvasId)) {
              useWorkspaceStore.getState().updateCanvas(targetCanvasId, {
                referenceImageIds: [],
                maskDraft: null,
                maskEditorImageId: null,
              })
            }
          }
        },
      })
      const taskIds = await pending
      if (taskIds.length) {
        if (canClearAfterSubmit()) {
          useStore.getState().clearInputImages()
          useStore.getState().clearMaskDraft()
          setPrompt('')
          clearSkillChip()
        }
      }
    } finally {
      finishSubmitting()
    }
  }

  const handleGenerateRef = useRef(handleGenerate)
  handleGenerateRef.current = handleGenerate
  const generationParamsRef = useRef(generationParams)
  generationParamsRef.current = generationParams
  const handleParamsChangeRef = useRef(handleParamsChange)
  handleParamsChangeRef.current = handleParamsChange
  const wakeupImporting = useRef(false)

  useEffect(() => {
    let mounted = true
    const applyDeepLink = async (payload: GenerateDeepLinkPayload) => {
      if (wakeupImporting.current || submittingRef.current) {
        showToast('正在导入或提交，请稍后重新打开联动链接', 'info')
        return
      }
      if (payload.prompt.length > MAX_PROMPT_LENGTH) {
        showToast(`联动提示词超过 ${MAX_PROMPT_LENGTH} 字上限，请精简后重试`, 'error')
        return
      }
      wakeupImporting.current = true
      const wasAddingImages = useStore.getState().pendingInputs > 0
      try {
        const readyToSubmit = await withInputPending(async () => {
          // Wait for a cold-start restore or a queued canvas switch before reading the draft.
          await enqueueWorkspaceAction(() => {})
          if (!mounted) return
          const ws = useWorkspaceStore.getState()
          const target = ws.canvases.find((c) => c.id === ws.activeCanvasId && !isFavoritesCanvas(c.id))
            ?? [...ws.canvases].filter((c) => !isFavoritesCanvas(c.id)).sort((a, b) => b.updatedAt - a.updatedAt)[0]
          if (!target) {
            showToast('请先新建项目和画布，然后重新打开联动链接', 'info')
            return
          }
          if (target.id !== ws.activeCanvasId) await switchCanvas(target.id)
          if (!mounted || useWorkspaceStore.getState().activeCanvasId !== target.id) {
            if (mounted) showToast('画布已切换，请重新打开联动链接', 'info')
            return
          }

          setShowSettings(false)
          setActiveActivity('projects')
          clearSkillChip()
          setPrompt(payload.prompt)
          ws.updateCanvas(target.id, {
            promptDraft: payload.prompt,
            activeSkillId: null,
            skillSlotValues: {},
          })
          const resolvedDimension = normalizeDeepLinkDimension(payload.size)
          const resolvedQuality = normalizeDeepLinkQuality(payload.quality)
          const nextParams = {
            ...generationParamsRef.current,
            ...(resolvedDimension ? { dimension: resolvedDimension } : {}),
            ...(resolvedQuality ? { quality: resolvedQuality } : {}),
            ...(payload.model ? { model: payload.model } : {}),
            ...(payload.count ? { count: payload.count } : {}),
            ...(payload.format ? { format: payload.format } : {}),
            ...(typeof payload.transparent === 'boolean' ? { transparent: payload.transparent } : {}),
            ...(payload.dpi !== undefined ? { dpi: payload.dpi } : {}),
          }
          handleParamsChangeRef.current(nextParams)
          const draft = useStore.getState()
          const shouldAutoSubmit = payload.auto ?? Boolean(draft.settings.aiLinkAutoSubmit)
          const hasDraftReferences = draft.inputImages.length > 0 || Boolean(draft.maskDraft)
          let expectedImages = draft.inputImages
          let changedCanvas = false
          const canAttach = () => {
            const state = useStore.getState()
            return mounted && !changedCanvas && useWorkspaceStore.getState().activeCanvasId === target.id &&
              state.prompt === payload.prompt && state.inputImages === expectedImages && state.maskDraft === draft.maskDraft &&
              state.params === draft.params && state.settings === draft.settings && state.appMode === draft.appMode && !state.activeSkillId
          }
          const unsubscribe = useWorkspaceStore.subscribe((state) => {
            if (state.activeCanvasId !== target.id) changedCanvas = true
          })
          const refs = payload.referenceSlots ?? payload.images ?? []
          const failed: number[] = []
          const seen = new Set<string>()
          let loadedCount = 0
          try {
            for (const [index, url] of refs.entries()) {
              if (!canAttach()) break
              if (!url || index >= MAX_INPUT_IMAGES || expectedImages.length >= MAX_INPUT_IMAGES || seen.has(url)) {
                failed.push(index + 1)
                continue
              }
              seen.add(url)
              try {
                const id = await addImageFromUrl(url, canAttach)
                if (!id) {
                  failed.push(index + 1)
                  continue
                }
                const attached = useStore.getState().inputImages
                if (attached.length !== expectedImages.length + 1 || attached[expectedImages.length]?.id !== id ||
                  expectedImages.some((image, position) => attached[position]?.id !== image.id)) break
                expectedImages = attached
                loadedCount++
              } catch (error) {
                failed.push(index + 1)
                console.warn('[siluna] failed to load deep-link reference image:', index + 1, error)
              }
            }
          } finally {
            unsubscribe()
          }
          if (!canAttach()) {
            if (mounted) showToast('导入期间输入或画布已变更，已停止导入，未发起生图', 'info')
            return
          }
          if (failed.length) {
            showToast(`第 ${failed.join('、')} 张参考图加载失败，未发起生图`, 'error')
            return
          }
          if (hasDraftReferences && (shouldAutoSubmit || refs.length)) {
            showToast('草稿已有参考图或遮罩，未发起生图；请核对参考图顺序后再提交', 'info')
            return
          }
          if (!shouldAutoSubmit) {
            showToast(loadedCount ? `已从外部 AI 载入提示词与 ${loadedCount} 张参考图` : '已从外部 AI 载入提示词', 'success')
            return
          }
          if (wasAddingImages || useStore.getState().pendingInputs !== 1 || submittingRef.current) {
            showToast('有其他输入或提交正在处理，已填入但未发起生图', 'info')
            return
          }
          return { canAttach, nextParams, canvasId: target.id }
        })
        if (readyToSubmit) {
          if (readyToSubmit.canAttach() && useStore.getState().pendingInputs === 0) {
            await handleGenerateRef.current(payload.prompt, readyToSubmit.nextParams, readyToSubmit.canvasId)
          } else if (mounted) {
            showToast('输入已变更，未发起生图', 'info')
          }
        }
      } catch (error) {
        console.error('[siluna] wakeup import failed:', error)
        if (mounted) showToast('月帛联动处理失败，请核对输入后重试', 'error')
      } finally {
        wakeupImporting.current = false
      }
    }

    const onDeepLink = (event: Event) => {
      const detail = takePendingGenerateDeepLink() ?? (event as CustomEvent<GenerateDeepLinkPayload>).detail
      if (detail?.prompt) void applyDeepLink(detail)
    }
    window.addEventListener('siluna:deep-link-generate', onDeepLink)
    queueMicrotask(() => {
      if (!mounted) return
      const pending = takePendingGenerateDeepLink()
      if (pending) void applyDeepLink(pending)
    })
    return () => {
      mounted = false
      window.removeEventListener('siluna:deep-link-generate', onDeepLink)
    }
  }, [])

  const findTask = (taskId?: string) => tasks.find((task) => task.id === taskId)
  const selectedTasks = pickSelectedTasks(filteredTasks, selectedTaskIds)

  const toggleTaskSelection = (taskId: string) => {
    setSelectedTaskIds((prev) => {
      const next = new Set(prev)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return next
    })
  }

  const batchFavorite = () => {
    for (const task of selectedTasks) updateTaskInStore(task.id, { isFavorite: true })
    showToast(`已收藏 ${selectedTasks.length} 个任务`, 'success')
  }

  const batchDownload = async () => {
    if (batchDownloadProgress || !selectedTasks.length) return
    const total = selectedTasks.reduce((sum, task) => sum + task.outputImages.length, 0)
    if (!total) return
    let dir: SaveDir | null = null
    if (isTauri) {
      try {
        dir = await pickSaveDir()
      } catch (err) {
        showToast(getDownloadErrorMessage(err), 'error')
        return
      }
      if (!dir) return
    }
    setBatchDownloadProgress({ done: 0, total })
    const useZip = useStore.getState().settings.zipDownloadRoutes.includes('task-selection')
    let failed = 0
    let done = 0
    let location: string | undefined
    let error: string | undefined
    try {
      const result = await downloadTasksImages(selectedTasks, {
        zip: useZip,
        zipFileNameBase: `batch-${Date.now()}`,
        dir,
        onProgress: (nextDone) => setBatchDownloadProgress({ done: nextDone, total }),
      })
      if (result.canceled) return
      done = total
      failed = result.failCount
      location = result.location
      error = result.error
      setBatchDownloadProgress({ done, total })
    } finally {
      setBatchDownloadProgress(null)
    }
    if (failed) showToast(`有 ${failed} 张图片下载失败${error ? `：${error}` : ''}`, 'error')
    else showToast(withSaveLocation('下载完成', location), 'success')
  }

  const batchDelete = () => {
    if (!selectedTasks.length) return
    useStore.getState().setConfirmDialog({
      title: '删除所选任务',
      message: `将删除 ${selectedTasks.length} 个任务及其输出图，删除后无法恢复。`,
      confirmText: '删除',
      cancelText: '取消',
      tone: 'danger',
      action: () => {
        void deleteTasks(selectedTasks.map((task) => task.id)).then(() => clearAllSelection())
      },
    })
  }

  const selectAllTasks = () => {
    setSelectedTaskIds(selectAllTaskIds(filteredTasks))
  }

  const clearTaskSelection = () => {
    clearAllSelection()
  }

  const addArtboardImage = async (artboard: { taskId?: string; imageId?: string }) => {
    if (!artboard.imageId) return
    if (useStore.getState().inputImages.some((image) => image.id === artboard.imageId)) return
    await withInputPending(async () => {
      const dataUrl = await ensureImageCached(artboard.imageId!)
      if (dataUrl) useStore.getState().addInputImage({ id: artboard.imageId!, dataUrl })
    })
  }

  const openMask = () => {
    const target = useStore.getState().maskDraft?.targetImageId ?? inputImages[0]?.id
    if (!target) {
      showToast('请先添加参考图再使用遮罩', 'error')
      return
    }
    useStore.getState().setMaskEditorImageId(target)
  }

  const focusTask = (taskId: string) => {
    const task = useStore.getState().tasks.find((item) => item.id === taskId)
    if (!task) return
    useWorkspaceStore.getState().setViewMode('canvas')
    const apply = () => {
      const meta = task.canvas
      if (!meta) return
      const view = useCanvasViewStore.getState()
      const k = Math.max(0.6, Math.min(1, view.viewport.k))
      const width = meta.w ?? 360
      const height = meta.h ?? 280
      view.setViewport({
        k,
        x: view.size.width / 2 - (meta.x + width / 2) * k,
        y: Math.max(1, view.size.height - view.bottomInset) / 2 - (meta.y + height / 2) * k,
      })
    }
    if (task.canvasId && task.canvasId !== activeCanvas?.id) {
      void switchCanvas(task.canvasId).then(apply)
    } else {
      apply()
    }
  }

  const confirmDeleteArtboard = (artboardId: string) => {
    const task = findTask(artboardId.split(':')[0])
    if (!task) return
    useStore.getState().setConfirmDialog({
      title: '删除任务',
      message: `将删除整条任务及其 ${task.outputImages.length} 张输出图，删除后无法恢复。`,
      confirmText: '删除任务',
      cancelText: '取消',
      tone: 'danger',
      action: () => { void deleteTask(task) },
    })
  }

  const createStudioProject = () => {
    setActiveActivity('projects')
    void enqueueWorkspaceAction(async () => {
      saveActiveCanvasSnapshot()
      const project = useWorkspaceStore.getState().createProject()
      lastCanvasByProjectRef.current.set(project.projectId, project.canvasId)
      await restoreActiveCanvasSnapshot()
    })
  }

  const createStudioCanvas = (projectId: string) => {
    if (!projectId && !useWorkspaceStore.getState().projects.length) {
      createStudioProject()
      return
    }
    void enqueueWorkspaceAction(async () => {
      saveActiveCanvasSnapshot()
      const targetProjectId = projectId || useWorkspaceStore.getState().activeProjectId
      const canvasId = useWorkspaceStore.getState().createCanvas(targetProjectId)
      lastCanvasByProjectRef.current.set(targetProjectId, canvasId)
      setEditingCanvasId(canvasId)
      await restoreActiveCanvasSnapshot()
    })
  }

  const duplicateStudioCanvas = (canvasId: string) => {
    void enqueueWorkspaceAction(async () => {
      saveActiveCanvasSnapshot()
      const copyId = useWorkspaceStore.getState().duplicateCanvas(canvasId)
      if (!copyId) return
      const canvas = useWorkspaceStore.getState().canvases.find((item) => item.id === copyId)
      if (canvas) lastCanvasByProjectRef.current.set(canvas.projectId, canvas.id)
      await restoreActiveCanvasSnapshot()
      showToast('已复制画布（含布局、参考图、草稿、参数与技能上下文；任务不复制）', 'success')
    })
  }

  const requestDeleteCanvas = (canvasId: string) => {
    const workspaceState = useWorkspaceStore.getState()
    const target = workspaceState.canvases.find((canvas) => canvas.id === canvasId)
    if (!target) return
    if (workspaceState.canvases.filter((canvas) => canvas.projectId === target.projectId).length <= 1) {
      showToast('至少保留一个画布，最后一个画布不能删除', 'info')
      return
    }
    if (editingCanvasId === canvasId) setEditingCanvasId(null)
    const tasks = getCanvasTasks(canvasId)
    const running = getRunningTasks(tasks)
    const openDialog = () => setDeleteTarget({ kind: 'canvas', id: canvasId, name: target.name, taskCount: tasks.length })
    if (!running.length) {
      openDialog()
      return
    }
    useStore.getState().setConfirmDialog({
      title: '先停止运行中的任务',
      message: `画布「${target.name}」还有 ${running.length} 个任务正在生成。继续会先停止这些任务，再选择迁移或删除。`,
      confirmText: '停止并继续',
      cancelText: '取消',
      tone: 'warning',
      action: () => {
        stopTasks(tasks)
        openDialog()
      },
    })
  }

  const requestDeleteProject = (projectId: string) => {
    const target = useWorkspaceStore.getState().projects.find((project) => project.id === projectId)
    if (!target) return
    const tasks = getProjectTasks(projectId)
    const running = getRunningTasks(tasks)
    const openDialog = () => setDeleteTarget({ kind: 'project', id: projectId, name: target.name, taskCount: tasks.length })
    if (!running.length) {
      openDialog()
      return
    }
    useStore.getState().setConfirmDialog({
      title: '先停止运行中的任务',
      message: `项目「${target.name}」还有 ${running.length} 个任务正在生成。继续会先停止这些任务，再选择迁移或删除。`,
      confirmText: '停止并继续',
      cancelText: '取消',
      tone: 'warning',
      action: () => {
        stopTasks(tasks)
        openDialog()
      },
    })
  }

  const activeProjectCanvases = useMemo(
    () => workspace.canvases.filter((canvas) => canvas.projectId === activeProject?.id && !isFavoritesCanvas(canvas.id)),
    [workspace.canvases, activeProject?.id],
  )

  const appDisplayName = settings.customAppName?.trim() || '月帛'
  const [iconEpoch, setIconEpoch] = useState(0)
  useEffect(() => {
    const onIconChanged = () => setIconEpoch((v) => v + 1)
    window.addEventListener('siluna:app-icon-changed', onIconChanged)
    return () => window.removeEventListener('siluna:app-icon-changed', onIconChanged)
  }, [])
  const appIconPreset = useMemo(
    () => getAppIconPreset(settings.appIcon),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.appIcon, iconEpoch],
  )

  useEffect(() => {
    document.title = appDisplayName
    if (isTauri && !isMobile) {
      void getCurrentWindow().setTitle(appDisplayName).catch(() => {})
    }
    const androidBridge = (window as unknown as { __SILUNA_ANDROID__?: { setAppTitle?: (t: string) => void } }).__SILUNA_ANDROID__
    try {
      androidBridge?.setAppTitle?.(appDisplayName)
    } catch {
      // ignore
    }
  }, [appDisplayName])

  useEffect(() => {
    try {
      const MIGRATION_KEY = 'siluna_clear_input_default_v2'
      if (!localStorage.getItem(MIGRATION_KEY)) {
        localStorage.setItem(MIGRATION_KEY, '1')
        useStore.getState().setSettings({ clearInputAfterSubmit: true })
      }
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    const applySavedNativeIcon = () => {
      const savedAndroidIcon = getAndroidSavedAppIcon()
      let fallbackLocalIcon: string | null = null
      try {
        fallbackLocalIcon = localStorage.getItem('siluna_active_app_icon_v1')
      } catch {
        // ignore
      }
      const preferred = savedAndroidIcon || (fallbackLocalIcon ? normalizeAppIconId(fallbackLocalIcon) : null)
      if (preferred && preferred !== useStore.getState().settings.appIcon) {
        useStore.getState().setSettings({ appIcon: preferred })
      }
    }
    applySavedNativeIcon()
    const unsub = useStore.persist?.onFinishHydration?.(() => {
      applySavedNativeIcon()
    })
    return () => {
      if (typeof unsub === 'function') unsub()
    }
  }, [])

  useEffect(() => {
    const iconLinks = document.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')
    iconLinks.forEach((link) => {
      if (link.type === 'image/svg+xml' && appIconPreset.svgSrc) {
        link.href = appIconPreset.svgSrc
      } else {
        link.href = appIconPreset.src
      }
    })
    const transparentBg = Boolean(settings.appIconTransparentBg)
    if (isTauri && !isMobile) {
      void renderAppIconDesktopPayload(appIconPreset, 256, { transparentBg })
        .then((payload) => {
          if (payload) {
            void invoke('set_desktop_app_icon', {
              pngBytes: Array.from(payload.pngBytes),
              rgbaBytes: Array.from(payload.rgbaBytes),
              width: payload.size,
              height: payload.size,
              iconId: appIconPreset.id,
            }).catch(() => {})
          }
        })
        .catch(() => {})
    } else {
      void syncAndroidTaskIcon(appIconPreset.id, { transparentBg })
    }
  }, [appIconPreset, settings.appIconTransparentBg])

  const [shellCustomBgUrl, setShellCustomBgUrl] = useState<string | null>(() => readCustomHomeBgDataUrl())
  const [shellCustomBgTone, setShellCustomBgTone] = useState<'light' | 'dark'>(() => readActiveCustomHomeBg()?.tone ?? 'dark')
  useEffect(() => {
    const syncBg = () => {
      setShellCustomBgUrl(readCustomHomeBgDataUrl())
      setShellCustomBgTone(readActiveCustomHomeBg()?.tone ?? 'dark')
    }
    window.addEventListener('siluna:home-custom-bg-changed', syncBg)
    return () => window.removeEventListener('siluna:home-custom-bg-changed', syncBg)
  }, [])

  const homeBgPreset = normalizeHomeBgPreset(settings.homeBgPreset)
  const homeBgBlur = normalizeHomeBgBlur(settings.homeBgBlur)
  const activeBgPreset = getHomeBgPreset(homeBgPreset)
  const hasConfiguredHomeWallpaper =
    (homeBgPreset === 'custom' && Boolean(shellCustomBgUrl)) ||
    (homeBgPreset !== 'default' && homeBgPreset !== 'custom')
  const syncBgAllTabs = settings.homeBgSyncAllTabs !== false
  const hasActiveHomeWallpaper =
    hasConfiguredHomeWallpaper && (activeActivity === 'home' || syncBgAllTabs)
  const globalBgTone: 'light' | 'dark' | null = hasActiveHomeWallpaper
    ? homeBgPreset === 'custom'
      ? shellCustomBgTone
      : getEffectiveHomeBgTone(homeBgPreset)
    : null
  const effectiveHomeBgTone: 'light' | 'dark' | null =
    activeActivity === 'home' ? globalBgTone : null

  const useTransparentChrome = Boolean(
    settings.homeBgTransparentBars && hasActiveHomeWallpaper,
  )
  const isDarkTransparentChrome = Boolean(
    useTransparentChrome && activeActivity === 'home' && effectiveHomeBgTone === 'dark',
  )
  const mobileViewGooey = useGooeyTabIndicator<HTMLDivElement>(
    `${workspace.viewMode}:${activeActivity === 'projects' && Boolean(activeCanvas)}`,
    { size: 'sm', variant: 'solid' },
  )
  const mobileTabGooey = useGooeyTabIndicator<HTMLElement>(
    `${activeActivity === 'models' ? 'skills' : activeActivity}:${isDarkTransparentChrome ? 'dark-chrome' : 'default'}`,
    {
      activeSelector: '[data-gooey-badge-active="true"]',
      size: 'sm',
      variant: isDarkTransparentChrome ? 'light-pill' : 'solid',
    },
  )

  useEffect(() => {
    const androidBridge = (window as unknown as { __SILUNA_ANDROID__?: { setSystemBarStyle?: (darkIcons: boolean) => void } }).__SILUNA_ANDROID__
    if (!androidBridge?.setSystemBarStyle) return
    const isDarkDoc = document.documentElement.classList.contains('dark')
    const darkIcons = isDarkTransparentChrome ? false : useTransparentChrome && effectiveHomeBgTone === 'light' ? true : !isDarkDoc
    try {
      androidBridge.setSystemBarStyle(darkIcons)
    } catch {
      // ignore
    }
  }, [isDarkTransparentChrome, useTransparentChrome, effectiveHomeBgTone])

  return (
    <div
      data-global-wallpaper={hasActiveHomeWallpaper ? 'true' : undefined}
      className={`studio-root ${isMobile || viewportLayout.isPhone || viewportLayout.isTablet ? 'studio-safe-top' : ''} ${
        hasActiveHomeWallpaper ? '!bg-transparent' : ''
      }`}
    >
      <GooeySvgDefs />
      {hasActiveHomeWallpaper && (
        <div
          aria-hidden="true"
          data-global-bg-layer
          data-home-bg-layer
          data-bg-preset={homeBgPreset}
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden transition-all duration-300"
        >
          {homeBgPreset === 'custom' && shellCustomBgUrl ? (
            <img
              src={shellCustomBgUrl}
              alt=""
              className="h-full w-full object-cover scale-[1.03] transition-transform duration-500"
            />
          ) : (
            <div
              className="h-full w-full"
              style={{ background: activeBgPreset.sceneCss }}
            />
          )}
          <div
            data-home-bg-frosted
            className={`absolute inset-0 transition-all duration-300 ${
              activeActivity === 'home'
                ? effectiveHomeBgTone === 'dark'
                  ? 'bg-slate-950/40'
                  : effectiveHomeBgTone === 'light'
                    ? 'bg-white/40'
                    : 'bg-white/30 dark:bg-[#0c0e14]/45'
                : 'bg-white/68 dark:bg-[#0c0e14]/74'
            }`}
            style={{
              backdropFilter: `blur(${activeActivity === 'home' ? homeBgBlur : Math.max(homeBgBlur, 16)}px)`,
              WebkitBackdropFilter: `blur(${activeActivity === 'home' ? homeBgBlur : Math.max(homeBgBlur, 16)}px)`,
            }}
          />
        </div>
      )}
      <div className="relative z-10 flex-1 w-full flex overflow-hidden">
        {canvasPickMode && (
          <div className={`siluna-dynamic-island absolute left-1/2 ${viewportLayout.isPhone ? 'top-14' : 'top-2'} z-40 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full border border-black/10 bg-white/95 px-3 py-1.5 text-caption text-slate-600 shadow-lg backdrop-blur dark:border-white/10 dark:bg-[#161822]/95 dark:text-slate-300`}>
            <span className="truncate">
              {isTouchDevice ? '点选画布中的一张图片加入参考图' : '点选画布中的一张图片加入参考图 · Esc 取消'}
            </span>
            <button onClick={() => setCanvasPickMode(false)} className="shrink-0 rounded-full bg-black/[0.08] px-2.5 py-0.5 font-medium text-slate-700 dark:bg-white/[0.12] dark:text-slate-100">取消</button>
          </div>
        )}
        {maskDraft && (
          <div className={`siluna-dynamic-island absolute left-2 ${viewportLayout.isPhone ? 'top-14' : 'top-2'} z-40 flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-50/95 px-3 py-1 text-caption text-amber-700 shadow-lg backdrop-blur dark:bg-amber-950/80 dark:text-amber-200`}>
            <span>遮罩已启用 · 目标图 {Math.max(1, inputImages.findIndex((image) => image.id === maskDraft.targetImageId) + 1)}</span>
            <button onClick={() => useStore.getState().clearMaskDraft()} className="rounded-full bg-amber-500/15 px-2 py-0.5">清除</button>
          </div>
        )}
        {batchProgress && (
          <div className={`siluna-dynamic-island absolute left-1/2 ${viewportLayout.isPhone ? 'top-14' : 'top-2'} z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-black/10 bg-white/95 px-3 py-1 text-caption shadow-lg backdrop-blur dark:border-white/10 dark:bg-[#161822]/95`}>
            <span className="text-slate-600 dark:text-slate-300">批量 {batchProgress.finished}/{batchProgress.total}</span>
            <span className="h-1 w-24 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <span className="siluna-smooth-progress-bar block h-full bg-black dark:bg-white" style={{ width: `${Math.round((batchProgress.finished / Math.max(1, batchProgress.total)) * 100)}%` }} />
            </span>
            <button onClick={() => stopBatchPrompts()} className="rounded-full bg-red-500/10 px-2 py-0.5 text-red-500">停止</button>
          </div>
        )}
        <AppSidebar
          projects={sidebarProjects}
          activeProjectId={activeProject?.id ?? ''}
          onSelectProject={selectProject}
          onNewProject={createStudioProject}
          onRenameProject={(projectId, name) => useWorkspaceStore.getState().renameProject(projectId, name)}
          onDeleteProject={requestDeleteProject}
          onCollapse={() => setSidebarCollapsed(true)}
          activeActivity={activeActivity}
          onSelectActivity={setActiveActivity}
          onOpenSettings={() => setShowSettings(true)}
          isCollapsed={sidebarCollapsed || activeActivity === 'home' || activeActivity === 'skills' || activeActivity === 'workflow'}
          enabledActivities={['home', 'projects', 'workflow', 'skills']}
          canManageProjects={true}
          hideRail={viewportLayout.isPhone}
          overlayDrawer={isOverlaySidebar}
          appName={appDisplayName}
          transparentRail={useTransparentChrome}
        />

        <div className="relative flex flex-1 overflow-hidden">
          <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <TitleBar
            currentProjectTitle={settings.customAppName?.trim() ? `${appDisplayName} · ${activeProject?.name ?? ''}`.replace(/ · $/, '') : (activeProject?.name ?? appDisplayName)}
            folders={folders}
            activeFolderId={activeProject?.id ?? ''}
            activeSchemeId={activeCanvas?.id ?? ''}
            onSelectScheme={selectScheme}
            onNewScheme={() => {
              if (activeProject) createStudioCanvas(activeProject.id)
            }}
            onNewFolder={createStudioProject}
            canUndo={false}
            canRedo={false}
            onUndo={() => {}}
            onRedo={() => {}}
            onClearPrompt={() => {
              setPrompt('')
              clearSkillChip()
            }}
            onCopyConfig={() => {
              void navigator.clipboard.writeText(JSON.stringify({ prompt, params }, null, 2))
              showToast('已复制当前方案配置', 'success')
            }}
            isMaximized={isMaximized}
            onToggleMaximize={() => {
              if (!isTauri) return
              const win = getCurrentWindow()
              void win.toggleMaximize().then(() => win.isMaximized()).then(setIsMaximized).catch(() => {})
            }}
            onMinimize={() => {
              if (isTauri) void getCurrentWindow().minimize()
            }}
            onClose={() => {
              if (isTauri) void getCurrentWindow().close()
            }}
            onOpenSettings={() => setShowSettings(true)}
            isSidebarCollapsed={sidebarCollapsed}
            onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
            canManageProjects={true}
            showWindowControls={isTauri && !isMobile}
          />
          {viewportLayout.isPhone && (
            <header
              data-mobile-topbar
              className={`relative z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2.5 backdrop-blur-xl transition-colors before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-[var(--safe-area-top,env(safe-area-inset-top,0px))] before:bg-inherit before:backdrop-blur-xl ${
                isDarkTransparentChrome
                  ? 'border-white/[0.1] bg-black/28 text-white'
                  : useTransparentChrome
                    ? 'border-black/[0.06] bg-white/32 dark:border-white/[0.1] dark:bg-black/32'
                    : 'border-black/[0.06] bg-white/95 dark:border-white/[0.08] dark:bg-[#10121a]/95'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1">
                {activeActivity === 'projects' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setSidebarCollapsed((value) => !value)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08]"
                      title="打开项目抽屉"
                      aria-label="打开项目抽屉"
                    >
                      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                        <path d="M2.5 5h13M2.5 9h13M2.5 13h9" />
                      </svg>
                    </button>
                    {activeCanvas && !isFavoritesCanvas(activeCanvas.id) && (
                      <button
                        type="button"
                        data-mobile-canvas-capsule
                        onPointerDown={(event) => {
                          clearMobileCanvasLongPress()
                          mobileCanvasLongPressRef.current.triggered = false
                          if (event.button !== 0 && event.pointerType === 'mouse') return
                          const { clientX, clientY } = event
                          mobileCanvasLongPressRef.current.startX = clientX
                          mobileCanvasLongPressRef.current.startY = clientY
                          mobileCanvasLongPressRef.current.timer = window.setTimeout(() => {
                            mobileCanvasLongPressRef.current.timer = null
                            mobileCanvasLongPressRef.current.triggered = true
                            setMobileCanvasSheetOpen(true)
                            setMobileCanvasMenu({ x: clientX, y: Math.max(120, clientY + 16), canvasId: activeCanvas.id, name: activeCanvas.name })
                          }, 420)
                        }}
                        onPointerMove={(event) => {
                          if (mobileCanvasLongPressRef.current.timer === null) return
                          if (Math.hypot(event.clientX - mobileCanvasLongPressRef.current.startX, event.clientY - mobileCanvasLongPressRef.current.startY) > 8) {
                            clearMobileCanvasLongPress()
                          }
                        }}
                        onPointerUp={clearMobileCanvasLongPress}
                        onPointerCancel={clearMobileCanvasLongPress}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          clearMobileCanvasLongPress()
                          setMobileCanvasSheetOpen(true)
                          setMobileCanvasMenu({ x: event.clientX, y: Math.max(120, event.clientY + 12), canvasId: activeCanvas.id, name: activeCanvas.name })
                        }}
                        onClick={() => {
                          if (mobileCanvasLongPressRef.current.triggered) {
                            mobileCanvasLongPressRef.current.triggered = false
                            return
                          }
                          setMobileCanvasSheetOpen(true)
                        }}
                        className="select-none flex min-w-0 max-w-[100px] items-center gap-1 rounded-full border border-black/[0.08] bg-black/[0.03] px-2 py-0.5 text-[11.5px] font-medium text-slate-800 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-slate-100"
                        title="点击切换画布，长按或右键可重命名/复制/删除"
                        aria-label="切换画布"
                      >
                        <span className="truncate">{activeCanvas.name}</span>
                        <span className="text-[10px] text-slate-400 shrink-0">▾</span>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="h-9 w-9 shrink-0" aria-hidden="true" />
                )}
              </div>

              {activeActivity === 'projects' && activeCanvas ? (
                <div
                  ref={mobileViewGooey.containerRef}
                  {...mobileViewGooey.hostProps}
                  role="tablist"
                  aria-label="移动端视图切换"
                  className="siluna-gooey-host absolute left-1/2 -translate-x-1/2 flex h-8 items-center rounded-full border border-black/[0.07] bg-black/[0.04] p-0.5 dark:border-white/[0.1] dark:bg-white/[0.07]"
                >
                  {mobileViewGooey.layer}
                  <button
                    type="button"
                    role="tab"
                    data-gooey-item
                    aria-selected={workspace.viewMode === 'canvas'}
                    onClick={() => useWorkspaceStore.getState().setViewMode('canvas')}
                    className={`flex h-7 items-center rounded-full px-3 text-[12px] font-semibold transition ${
                      workspace.viewMode === 'canvas'
                        ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                    title="切换到无限画布"
                  >
                    画布
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-gooey-item
                    aria-selected={workspace.viewMode === 'grid'}
                    onClick={() => useWorkspaceStore.getState().setViewMode('grid')}
                    className={`flex h-7 items-center rounded-full px-3 text-[12px] font-semibold transition ${
                      workspace.viewMode === 'grid'
                        ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                    title="切换到卡片网格"
                  >
                    网格
                  </button>
                </div>
              ) : (
                <span
                  data-mobile-topbar-title
                  className={`pointer-events-none absolute left-1/2 max-w-[44%] -translate-x-1/2 truncate text-center text-[14px] font-semibold ${
                    isDarkTransparentChrome ? 'text-white drop-shadow-xs' : 'text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {activeActivity === 'home'
                    ? appDisplayName
                    : activeActivity === 'workflow'
                      ? '工作流'
                      : activeActivity === 'skills'
                        ? '技能库'
                        : activeProject?.name ?? appDisplayName}
                </span>
              )}

              <div className="flex shrink-0 items-center gap-1">
                <BillingEntry variant="mobile" darkChrome={isDarkTransparentChrome} />
                <UpdateEntry variant="mobile" />
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                    isDarkTransparentChrome
                      ? 'text-white/90 hover:bg-white/15'
                      : 'text-slate-600 hover:bg-black/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.08]'
                  }`}
                  title="设置"
                  aria-label="设置"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </button>
              </div>
            </header>
          )}
          {sidebarCollapsed && !viewportLayout.isPhone && activeActivity === 'projects' && (
            <div className="absolute left-4 top-14 z-40">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                className="flex h-[34px] items-center gap-1.5 rounded-full border border-black/[0.04] bg-white/90 px-3 text-[11.5px] font-medium text-slate-700 shadow-[0_10px_30px_-4px_rgba(15,23,42,0.05)] backdrop-blur-xl transition hover:text-black dark:border-white/[0.06] dark:bg-[#141620]/90 dark:text-slate-200 dark:hover:text-white"
                title="展开方案抽屉"
              >
                <span className="text-[13px]">▤</span>
                <span>展开方案</span>
              </button>
            </div>
          )}
          {activeActivity === 'projects' && activeCanvas && workspace.viewMode === 'grid' && (
            <StudioHeader
              title={activeCanvas.name}
              projectName={activeProject?.name}
              count={artboards.length}
              runningCount={runningCount}
            >
              <StudioViewToolbar
                query={query}
                status={statusFilter}
                favoriteOnly={favoriteOnly}
                model={modelFilter}
                models={taskModelOptions}
                selectionMode={selectionMode}
                selectedCount={selectedTaskIds.size}
                sort={cardSort}
                onQueryChange={setQuery}
                onStatusChange={setStatusFilter}
                onModelChange={setModelFilter}
                onToggleFavorite={() => setFavoriteOnly((value) => !value)}
                onToggleSelectionMode={() => {
                  setSelectionMode((value) => !value)
                  clearTaskSelection()
                }}
                onSelectAll={selectAllTasks}
                onClearSelection={clearTaskSelection}
                onBatchFavorite={batchFavorite}
                onBatchDownload={() => void batchDownload()}
                batchDownloadProgress={batchDownloadProgress}
                onBatchDelete={batchDelete}
                onSortChange={setCardSort}
              />
            </StudioHeader>
          )}
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {activeActivity === 'home' ? (
              <HomeHubView
                modelOptions={modelOptions}
                params={generationParams}
                sizeOptions={sizeOptions}
                countOptions={[1, 2, 4]}
                onParamsChange={handleParamsChange}
                onAddReferenceFile={async (file) => {
                  try {
                    const added = await addInputImageFile(file)
                    if (!added) {
                      useStore.getState().showToast('未能识别该图片文件，请选择 PNG / JPG / WebP 等图片', 'error')
                    }
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err)
                    useStore.getState().showToast(`导入图片失败：${msg}`, 'error')
                  }
                }}
                onGenerate={(text, nextParams) => {
                  const ws = useWorkspaceStore.getState()
                  const writableCanvases = ws.canvases.filter((c) => !isFavoritesCanvas(c.id))
                  if (!writableCanvases.length) {
                    showToast('请先新建项目和画布', 'info')
                    return
                  }
                  setActiveActivity('projects')
                  void handleGenerate(text, nextParams)
                }}
                onSaveAsSkill={savePromptAsSkill}
                isGenerating={submitting || pendingInputs > 0}
                globalBgManaged={hasActiveHomeWallpaper}
              />
            ) : activeActivity === 'projects' ? (
              !workspace.projects.length ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[#fbfcfd] text-center dark:bg-[#0c0e14]">
                  <div>
                    <p className="text-[16px] font-semibold text-slate-800 dark:text-slate-100">还没有项目</p>
                    <p className="mt-1 text-body text-slate-500 dark:text-slate-400">新建项目后即可开始创作。</p>
                  </div>
                  <button type="button" onClick={createStudioProject} className="rounded-full bg-black px-5 py-2 text-body text-white dark:bg-white dark:text-black">
                    新建项目
                  </button>
                </div>
              ) : !activeCanvas ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[#fbfcfd] text-center dark:bg-[#0c0e14]">
                  <div>
                    <p className="text-[16px] font-semibold text-slate-800 dark:text-slate-100">这个项目还没有画布</p>
                    <p className="mt-1 text-body text-slate-500 dark:text-slate-400">新建画布后即可开始创作。</p>
                  </div>
                  <button type="button" onClick={() => createStudioCanvas(activeProject?.id ?? '')} className="rounded-full bg-black px-5 py-2 text-body text-white dark:bg-white dark:text-black">
                    新建画布
                  </button>
                </div>
              ) : (
                <>
                  {!isFavoritesCanvas(activeCanvas?.id) && !viewportLayout.isPhone && (
                    <CanvasCapsuleBar
                      canvases={activeProjectCanvases}
                      activeCanvasId={activeCanvas?.id ?? ''}
                      editingCanvasId={editingCanvasId}
                      onEditingChange={setEditingCanvasId}
                      onSwitch={(canvasId) => void switchCanvas(canvasId)}
                      onCreate={() => { if (activeProject) createStudioCanvas(activeProject.id) }}
                      onRename={(canvasId, name) => useWorkspaceStore.getState().renameCanvas(canvasId, name)}
                      onDuplicate={duplicateStudioCanvas}
                      onDelete={requestDeleteCanvas}
                    />
                  )}
                  {workspace.viewMode === 'grid' ? (
                    <CardGridView
                      artboards={artboards}
                      currentScheme={currentScheme}
                      onSendToCanvas={(artboard) => {
                        if (artboard.taskId) focusTask(artboard.taskId)
                      }}
                      onSetAsReference={(artboard) => void addArtboardImage(artboard)}
                      onRecallPrompt={(artboard) => {
                        const task = findTask(artboard.taskId)
                        if (task) void reuseTaskConfig(task)
                      }}
                      onEditOutput={(artboard) => {
                        const task = findTask(artboard.taskId)
                        if (task) void editTaskOutputs(task)
                      }}
                      onDeleteArtboard={confirmDeleteArtboard}
                      onToggleStar={(id) => {
                        const task = findTask(id.split(':')[0])
                        if (task) updateTaskInStore(task.id, { isFavorite: !task.isFavorite })
                      }}
                      onInspectArtboard={(artboard) => useStore.getState().setDetailTaskId(artboard.taskId ?? null)}
                      onRetryTask={(taskId) => {
                        const task = findTask(taskId)
                        if (task) void retryTaskAction(task)
                      }}
                      isGenerating={runningCount > 0}
                      emptyTitle={isFavoritesCanvas(activeCanvas?.id) ? '还没有收藏' : undefined}
                      emptyDescription={isFavoritesCanvas(activeCanvas?.id) ? '在任意图片上点星标，收藏的内容会汇总到这里。' : undefined}
                      runningCount={runningCount}
                      selectionMode={selectionMode}
                      selectedTaskIds={selectedTaskIds}
                      onToggleTaskSelection={toggleTaskSelection}
                    />
                  ) : (
                    <div className="relative w-full h-full overflow-hidden">
                      <div className="absolute inset-0 stitch-dot-canvas opacity-50 dark:opacity-35 pointer-events-none" />
                      <CanvasBoard
                        tasks={tasksInView}
                        allTaskCount={tasks.length}
                        canvasId={activeCanvas?.id ?? ''}
                        pickMode={canvasPickMode}
                        onCancelPick={() => setCanvasPickMode(false)}
                        onPickImage={(imageId) => {
                          void withInputPending(async () => {
                            const dataUrl = await ensureImageCached(imageId)
                            if (!dataUrl) {
                              showToast('读取画布图片失败，未加入参考图。', 'error')
                              return
                            }
                            addInputImage({ id: imageId, dataUrl })
                            const added = useStore.getState().inputImages.some((image) => image.id === imageId)
                            if (!added) return
                            const ws = useWorkspaceStore.getState()
                            const currentCanvas = ws.canvases.find((item) => item.id === ws.activeCanvasId)
                            if (currentCanvas?.removedImageIds?.includes(imageId)) {
                              ws.updateCanvas(currentCanvas.id, {
                                removedImageIds: currentCanvas.removedImageIds.filter((id) => id !== imageId),
                              })
                            }
                            setCanvasPickMode(false)
                            showToast('已加入参考图')
                          })
                        }}
                      />
                    </div>
                  )}
                </>
              )
            ) : activeActivity === 'skills' ? (
              <SkillHubHost onApplied={() => setActiveActivity('projects')} />
            ) : activeActivity === 'workflow' ? (
              <WorkflowHub />
            ) : null}
          </div>

          {workspace.inputDockPosition === 'bottom' && activeActivity === 'projects' && activeCanvas && (
            <div
              ref={bottomBarRef}
              data-input-bar
              className={`ui-scale-chrome absolute left-0 right-0 z-30 pointer-events-none flex justify-center ${
                viewportLayout.isPhone ? 'px-2' : 'bottom-4 studio-safe-bottom'
              }`}
              style={
                viewportLayout.keyboardOpen
                  ? {
                      bottom: `${Math.max(8, viewportLayout.keyboardInset + 8)}px`,
                    }
                  : viewportLayout.isPhone
                    ? {
                        bottom: 'calc(64px + var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)))',
                      }
                    : undefined
              }
            >
              <BottomPromptBar
                prompt={prompt}
                onPromptChange={setPrompt}
                onGenerate={(text, nextParams) => void handleGenerate(text, nextParams)}
                isGenerating={submitting || pendingInputs > 0}
                referenceImages={toReferenceImages(inputImages, missingInputIds)}
                onAddReferenceImage={(image) => addInputImage({ id: image.id, dataUrl: image.url })}
                onAddReferenceFile={async (file) => {
                  try {
                    const added = await addInputImageFile(file)
                    if (!added) {
                      useStore.getState().showToast('未能识别该图片文件，请选择 PNG / JPG / WebP 等图片', 'error')
                    }
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : String(err)
                    useStore.getState().showToast(`导入图片失败：${msg}`, 'error')
                  }
                }}
                onRemoveReferenceImage={(id) => {
                  const index = inputImages.findIndex((image) => image.id === id)
                  if (index >= 0) useStore.getState().removeInputImage(index)
                }}
                onClearReferenceImages={clearInputImages}
                onReorderReferenceImages={(next) => {
                  useStore.getState().reorderInputImages(next.map((ref) => ref.id))
                }}
                params={generationParams}
                onParamsChange={handleParamsChange}
                modelOptions={modelOptions}
                aspectRatios={sizeOptions}
                countOptions={[1, 2, 4]}
                onOpenMask={openMask}
                batchEnabled={settings.batchPromptEnabled}
                onToggleBatch={() => setSettings({ showBatchPrompt: true, batchPromptEnabled: !settings.batchPromptEnabled })}
                onStartCanvasPick={() => setCanvasPickMode((value) => !value)}
                canvasPickActive={canvasPickMode}
                onSaveAsSkill={savePromptAsSkill}
                onManageModels={() => setShowSettings(true, 'api')}
                viewMode={workspace.viewMode}
                onViewModeChange={(mode) => useWorkspaceStore.getState().setViewMode(mode)}
                compactMobile={viewportLayout.isPhone}
              />
            </div>
          )}

          {viewportLayout.isPhone && !viewportLayout.keyboardOpen && (
            <nav
              ref={mobileTabGooey.containerRef}
              {...mobileTabGooey.hostProps}
              data-mobile-tabbar
              aria-label="主导航"
              className={`siluna-gooey-host studio-safe-bottom z-30 flex shrink-0 items-center justify-around border-t px-2 pt-1.5 backdrop-blur-xl transition-colors ${
                isDarkTransparentChrome
                  ? 'siluna-liquid-glass border-white/[0.1] bg-black/28 text-white'
                  : useTransparentChrome
                    ? 'siluna-liquid-glass border-black/[0.06] bg-white/32 dark:border-white/[0.1] dark:bg-black/32'
                    : 'border-black/[0.06] bg-white/95 dark:border-white/[0.08] dark:bg-[#10121a]/95'
              }`}
            >
              {mobileTabGooey.layer}
              {(
                [
                  {
                    id: 'home',
                    label: '首页',
                    title: '首页灵感中心',
                    icon: (
                      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
                        <path d="M3 9.5L10 3L17 9.5V17C17 17.5523 16.5523 18 16 18H4C3.44772 18 3 17.5523 3 17V9.5Z" />
                        <path d="M9 18V12H11V18" />
                      </svg>
                    ),
                  },
                  {
                    id: 'projects',
                    label: '工作区',
                    title: '工作区与设计方案',
                    icon: (
                      <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
                        <rect x="2" y="3" width="12" height="10" rx="1.5" />
                        <line x1="2" y1="6.5" x2="14" y2="6.5" />
                        <line x1="6.5" y1="3" x2="6.5" y2="6.5" />
                      </svg>
                    ),
                  },
                  {
                    id: 'workflow',
                    label: '工作流',
                    title: '工作流',
                    icon: (
                      <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
                        <rect x="2" y="2.5" width="4.5" height="4.5" rx="1" />
                        <rect x="9.5" y="9" width="4.5" height="4.5" rx="1" />
                        <path d="M6.5 4.8h2a2 2 0 0 1 2 2v2.2" />
                        <circle cx="6.5" cy="4.8" r="0.8" fill="currentColor" />
                        <circle cx="9.5" cy="11.2" r="0.8" fill="currentColor" />
                      </svg>
                    ),
                  },
                  {
                    id: 'skills',
                    label: '技能库',
                    title: '技能库',
                    icon: (
                      <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
                        <path d="M8 1.5l1.5 4.5 4.5 1.5-4.5 1.5L8 13.5 6.5 9 2 7.5l4.5-1.5L8 1.5z" />
                        <circle cx="13" cy="3" r="1" fill="currentColor" />
                      </svg>
                    ),
                  },
                ] as const
              ).map((tab) => {
                const active = activeActivity === tab.id || (tab.id === 'skills' && activeActivity === 'models')
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveActivity(tab.id)}
                    title={tab.title}
                    aria-label={tab.label}
                    className="relative z-10 flex flex-1 flex-col items-center justify-center gap-0.5 py-0.5 transition-all"
                    aria-current={active ? 'page' : undefined}
                  >
                    <span
                      data-gooey-badge-active={active ? 'true' : undefined}
                      className={`flex h-9 w-9 items-center justify-center rounded-full transition-all ${
                        active
                          ? isDarkTransparentChrome
                            ? 'bg-white text-slate-950 shadow-md'
                            : 'bg-black text-white shadow-md dark:bg-white dark:text-black'
                          : isDarkTransparentChrome
                            ? 'text-white/80 hover:bg-white/15 hover:text-white'
                            : useTransparentChrome
                              ? 'text-slate-700 hover:bg-black/[0.06] hover:text-slate-950 dark:text-slate-200 dark:hover:bg-white/[0.1] dark:hover:text-white'
                              : 'text-slate-400 hover:bg-black/[0.04] hover:text-slate-800 dark:hover:bg-white/[0.06] dark:hover:text-slate-200'
                      }`}
                    >
                      {tab.icon}
                    </span>
                    <span
                      className={`text-[10px] leading-tight transition-colors ${
                        active
                          ? isDarkTransparentChrome
                            ? 'font-semibold text-white'
                            : 'font-semibold text-slate-900 dark:text-white'
                          : isDarkTransparentChrome
                            ? 'font-medium text-white/80'
                            : useTransparentChrome
                              ? 'font-medium text-slate-700 dark:text-slate-200'
                              : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {tab.label}
                    </span>
                  </button>
                )
              })}
            </nav>
          )}

          {viewportLayout.isPhone && mobileCanvasSheetOpen && activeProject && (
            <div
              className="fixed inset-0 z-50 flex flex-col justify-end bg-black/35 backdrop-blur-[1px]"
              onClick={() => {
                setMobileEditingCanvasId(null)
                setMobileCanvasSheetOpen(false)
              }}
            >
              <div
                className="siluna-present-sheet studio-safe-bottom-padded max-h-[70vh] overflow-y-auto rounded-t-2xl border-t border-black/10 bg-white p-4 shadow-2xl dark:border-white/10 dark:bg-[#141720]"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-black/15 dark:bg-white/20" />
                {workspace.projects.length > 0 && (
                  <div className="mb-3.5 border-b border-black/[0.06] pb-3 dark:border-white/[0.08]">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-slate-500 dark:text-slate-400">
                        切换所属项目 ({workspace.projects.length})
                      </span>
                      <button
                        type="button"
                        data-mobile-create-project
                        onClick={() => {
                          setMobileEditingCanvasId(null)
                          const created = useWorkspaceStore.getState().createProject()
                          selectProject(created.projectId)
                        }}
                        className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-slate-200"
                      >
                        + 新建项目
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {workspace.projects.map((proj) => {
                        const isCurrentProj = proj.id === activeProject.id
                        return (
                          <button
                            key={proj.id}
                            type="button"
                            data-mobile-project-pill={proj.id}
                            onClick={() => {
                              setMobileEditingCanvasId(null)
                              selectProject(proj.id)
                            }}
                            className={`max-w-[148px] truncate rounded-full px-3 py-1 text-[12px] font-medium transition ${
                              isCurrentProj
                                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                                : 'bg-black/[0.04] text-slate-700 hover:bg-black/[0.08] dark:bg-white/[0.06] dark:text-slate-200'
                            }`}
                          >
                            {proj.name}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <div className="text-[14px] font-semibold text-slate-900 dark:text-white">
                      {activeProject.name} · 画布 ({activeProjectCanvases.length})
                    </div>
                    <div className="text-[11px] text-slate-400">长按画布可重命名、复制或删除</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileEditingCanvasId(null)
                      createStudioCanvas(activeProject.id)
                      setMobileCanvasSheetOpen(false)
                    }}
                    className="rounded-full bg-slate-900 px-3 py-1.5 text-[12px] font-medium text-white dark:bg-white dark:text-slate-900"
                  >
                    + 新建画布
                  </button>
                </div>
                <div className="space-y-1.5">
                  {activeProjectCanvases.map((canvas) => {
                    const isCurrent = canvas.id === activeCanvas?.id
                    const isEditing = mobileEditingCanvasId === canvas.id
                    if (isEditing) {
                      return (
                        <div
                          key={canvas.id}
                          className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-black/15 bg-black/[0.03] px-3 py-1.5 dark:border-white/15 dark:bg-white/[0.06]"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={mobileEditingCanvasName}
                            onChange={(event) => setMobileEditingCanvasName(event.target.value)}
                            onKeyDown={(event) => {
                              event.stopPropagation()
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                const nextName = mobileEditingCanvasName.trim()
                                if (nextName) useWorkspaceStore.getState().renameCanvas(canvas.id, nextName)
                                setMobileEditingCanvasId(null)
                              }
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                setMobileEditingCanvasId(null)
                              }
                            }}
                            aria-label="画布名称"
                            className="select-text min-w-0 flex-1 rounded-lg border border-black/15 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 outline-none dark:border-white/15 dark:bg-[#1a1c28] dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const nextName = mobileEditingCanvasName.trim()
                              if (nextName) useWorkspaceStore.getState().renameCanvas(canvas.id, nextName)
                              setMobileEditingCanvasId(null)
                            }}
                            className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-[12px] font-medium text-white dark:bg-white dark:text-slate-900"
                          >
                            保存
                          </button>
                        </div>
                      )
                    }
                    return (
                      <div
                        key={canvas.id}
                        data-mobile-canvas-row={canvas.id}
                        onPointerDown={(event) => {
                          clearMobileCanvasLongPress()
                          mobileCanvasLongPressRef.current.triggered = false
                          if (event.button !== 0 && event.pointerType === 'mouse') return
                          const { clientX, clientY } = event
                          mobileCanvasLongPressRef.current.startX = clientX
                          mobileCanvasLongPressRef.current.startY = clientY
                          mobileCanvasLongPressRef.current.timer = window.setTimeout(() => {
                            mobileCanvasLongPressRef.current.timer = null
                            mobileCanvasLongPressRef.current.triggered = true
                            setMobileCanvasMenu({ x: clientX, y: clientY, canvasId: canvas.id, name: canvas.name })
                          }, 420)
                        }}
                        onPointerMove={(event) => {
                          if (mobileCanvasLongPressRef.current.timer === null) return
                          if (Math.hypot(event.clientX - mobileCanvasLongPressRef.current.startX, event.clientY - mobileCanvasLongPressRef.current.startY) > 8) {
                            clearMobileCanvasLongPress()
                          }
                        }}
                        onPointerUp={clearMobileCanvasLongPress}
                        onPointerCancel={clearMobileCanvasLongPress}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          clearMobileCanvasLongPress()
                          setMobileCanvasMenu({ x: event.clientX, y: event.clientY, canvasId: canvas.id, name: canvas.name })
                        }}
                        className={`select-none flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-[13px] transition ${
                          isCurrent
                            ? 'bg-slate-900 font-medium text-white dark:bg-white dark:text-slate-900'
                            : 'bg-black/[0.03] text-slate-700 hover:bg-black/[0.06] dark:bg-white/[0.05] dark:text-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (mobileCanvasLongPressRef.current.triggered) {
                              mobileCanvasLongPressRef.current.triggered = false
                              return
                            }
                            void switchCanvas(canvas.id)
                            setMobileCanvasSheetOpen(false)
                          }}
                          className="select-none min-w-0 flex-1 truncate text-left"
                        >
                          {canvas.name}
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {isCurrent && <span className="shrink-0 text-[11px] opacity-75">当前</span>}
                          <button
                            type="button"
                            data-mobile-canvas-more={canvas.id}
                            aria-label={`管理画布 ${canvas.name}`}
                            title="重命名 / 复制 / 删除"
                            onClick={(event) => {
                              event.stopPropagation()
                              const rect = event.currentTarget.getBoundingClientRect()
                              setMobileCanvasMenu({
                                x: rect.left,
                                y: rect.bottom + 4,
                                canvasId: canvas.id,
                                name: canvas.name,
                              })
                            }}
                            className={`flex h-7 w-7 items-center justify-center rounded-lg text-[14px] leading-none transition ${
                              isCurrent
                                ? 'text-white/80 hover:bg-white/15 dark:text-slate-900/80 dark:hover:bg-black/10'
                                : 'text-slate-400 hover:bg-black/[0.06] hover:text-slate-700 dark:hover:bg-white/[0.1] dark:hover:text-white'
                            }`}
                          >
                            ⋯
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {mobileCanvasMenu && (
                  <div
                    className="fixed z-[9999] w-36 rounded-lg border border-black/10 bg-white/98 p-1 text-body-sm shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#1a1d28]/98"
                    style={{
                      left: Math.min(mobileCanvasMenu.x, window.innerWidth - 154),
                      top: Math.min(mobileCanvasMenu.y, window.innerHeight - 124),
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMobileEditingCanvasId(mobileCanvasMenu.canvasId)
                        setMobileEditingCanvasName(mobileCanvasMenu.name)
                        setMobileCanvasMenu(null)
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      重命名画布
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        duplicateStudioCanvas(mobileCanvasMenu.canvasId)
                        setMobileCanvasMenu(null)
                        setMobileCanvasSheetOpen(false)
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      复制画布
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const targetId = mobileCanvasMenu.canvasId
                        setMobileCanvasMenu(null)
                        setMobileCanvasSheetOpen(false)
                        requestDeleteCanvas(targetId)
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-red-500 hover:bg-red-500/10"
                    >
                      删除画布
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          </div>

        </div>
      </div>

      {deleteTarget && (
        <DeleteWorkspaceDialog
          title={deleteTarget.kind === 'canvas' ? `删除画布「${deleteTarget.name}」` : `删除项目「${deleteTarget.name}」`}
          message={deleteTarget.kind === 'canvas'
            ? `该画布有 ${deleteTarget.taskCount} 个任务。可以移到当前项目的默认画布，或连同任务一起删除。`
            : `该项目有 ${deleteTarget.taskCount} 个任务。可以移到默认项目，或连同任务一起删除。`}
          moveLabel={deleteTarget.kind === 'canvas' ? '移到当前项目的默认画布' : '移到默认项目'}
          deleteLabel={deleteTarget.kind === 'canvas' ? '删除画布及其任务' : '删除项目及其任务'}
          onCancel={() => setDeleteTarget(null)}
          onMove={() => {
            const target = deleteTarget
            setDeleteTarget(null)
            if (target.kind === 'canvas') void deleteCanvas(target.id, 'move')
            else void deleteProject(target.id, 'move')
          }}
          onDelete={() => {
            const target = deleteTarget
            setDeleteTarget(null)
            if (target.kind === 'canvas') void deleteCanvas(target.id, 'delete')
            else void deleteProject(target.id, 'delete')
          }}
        />
      )}

      <DragUploadOverlay visible={isDraggingFiles} atImageLimit={inputImages.length >= MAX_INPUT_IMAGES} maxImages={MAX_INPUT_IMAGES} />

      <BeginnerGuideModal
        isOpen={beginnerGuideModalOpen}
        firstRun={beginnerGuideFirstRun}
        onClose={() => setBeginnerGuideModalOpen(false)}
        onSelectHighlightSkillEntry={() => {
          if (activeActivity !== 'home') setActiveActivity('projects')
        }}
        initialSection={activeActivity === 'home' ? 'quickstart' : 'manual'}
      />
    </div>
  )
}
