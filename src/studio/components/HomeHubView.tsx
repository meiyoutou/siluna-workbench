import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, ArrowRight, ArrowUp, Check, Image as ImageIcon, Plus, RotateCcw, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
import {
  triggerElementShake,
  useFlipList,
  useScrollEdgeFade,
} from '../../hooks/useMotionEffects'
import { useViewportLayout } from '../../hooks/useViewportLayout'
import type { GenerationParams } from '../types'
import type { Skill, SkillSlotValue } from '../../types'
import { useStore } from '../../store'
import { formatCompactModelName, getActiveApiProfile, isImageModelConfigured, splitModelList } from '../../lib/apiProfiles'
import {
  addCustomHomeBgItem,
  compressHomeBgImageFileWithMeta,
  type CustomHomeBgItem,
  DEFAULT_HOME_BG_BLUR,
  DEFAULT_HOME_BG_PRESET,
  deleteCustomHomeBgItems,
  getEffectiveHomeBgTone,
  getHomeBgPreset,
  HOME_BG_PRESETS,
  type HomeBgPresetId,
  MAX_HOME_BG_BLUR,
  MIN_HOME_BG_BLUR,
  normalizeHomeBgBlur,
  normalizeHomeBgPreset,
  readActiveCustomHomeBg,
  readActiveCustomHomeBgId,
  readCustomHomeBgDataUrl,
  readCustomHomeBgList,
  selectCustomHomeBgItem,
} from '../../lib/homeBackgrounds'
import { isTouchDevice } from '../../lib/platform'
import { formatCompactSizeLabel } from '../../lib/size'
import { Menu as PopMenu } from '../../ui'
import SizePickerModal from '../../components/SizePickerModal'
import { getAtImageQuery, imageMentionMatches } from '../../lib/promptImageMentions'
import { loadBuiltinSkills, resolveSkillParamPatch, skillSlotImageIds } from '../../lib/capabilitySkills'
import { useCapabilitySkillStore } from '../../lib/capabilitySkillStore'
import { useSkillStore } from '../../lib/skillStore'
import { buildRegisteredSkillCatalog, resolveRegisteredSkill } from '../../lib/skillRegistry'
import { ensureImageCached } from '../../lib/imageCache'
import { PRESET_DPI_OPTIONS } from '../../lib/imageDpi'
import { optimizePromptWithSkill } from '../../lib/skillPromptOptimizer'
import { addInputImageFile } from '../../lib/canvasImageInput'
import { normalizeDeepLinkDimension, normalizeDeepLinkQuality, parseGenerateDeepLink } from '../../lib/importLink'
import { clampPrompt, MAX_PROMPT_LENGTH } from '../../lib/promptLimits'
import { useWorkspaceStore } from '../../lib/workspaceStore'
import { STUDIO_FORMATS } from '../constants'
import { PromptMentionOverlay } from './PromptMentionOverlay'
import { SkillPickerModal } from './SkillPickerModal'
import {
  BeginnerGuideModal,
  isBeginnerGuideDismissed,
  markBeginnerGuideDismissed,
} from './BeginnerGuideModal'

interface HomeHubViewProps {
  modelOptions: Array<{ id: string; label: string }>
  params: GenerationParams
  sizeOptions: Array<{ label: string; res: string }>
  countOptions: number[]
  onParamsChange: (params: GenerationParams) => void
  onGenerate: (prompt: string, params: GenerationParams) => void
  onAddReferenceFile?: (file: File) => Promise<void> | void
  onSaveAsSkill?: () => void
  isGenerating: boolean
  globalBgManaged?: boolean
}

const QUALITY_OPTIONS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** 首页灵感中心：中央输入岛 + 模型/尺寸/数量/格式/质量 + 技能入口 */
export function HomeHubView({
  modelOptions,
  params,
  sizeOptions,
  countOptions: _countOptions,
  onParamsChange,
  onGenerate,
  onAddReferenceFile,
  onSaveAsSkill: _onSaveAsSkill,
  isGenerating,
  globalBgManaged = false,
}: HomeHubViewProps) {
  const prompt = useStore((s) => s.prompt)
  const setPrompt = useStore((s) => s.setPrompt)
  const enterSubmit = useStore((s) => s.settings.enterSubmit)
  const isComposingRef = useRef(false)
  const [isComposing, setIsComposing] = useState(false)
  const [focused, setFocused] = useState(false)
  const [promptScrollTop, setPromptScrollTop] = useState(0)
  const [countInputText, setCountInputText] = useState(String(params.count || 1))
  useEffect(() => {
    setCountInputText(String(params.count || 1))
  }, [params.count])
  const [showSkillPicker, setShowSkillPicker] = useState(false)
  const [showSizePicker, setShowSizePicker] = useState(false)
  const [atMenuOpen, setAtMenuOpen] = useState(false)
  const [atMenuIndex, setAtMenuIndex] = useState(0)
  const atMenuRef = useRef<HTMLDivElement>(null)
  const [builtinSkills, setBuiltinSkills] = useState<Skill[]>([])
  const [builtinLoaded, setBuiltinLoaded] = useState(false)
  const [activeMenu, setActiveMenu] = useState<'model' | 'size' | 'count' | 'format' | 'quality' | 'transparent' | 'aiOptimize' | null>(null)
  const [modelSearchQuery, setModelSearchQuery] = useState('')
  const [aiSkillSearch, setAiSkillSearch] = useState('')
  const modelRef = useRef<HTMLButtonElement>(null)
  const sizeRef = useRef<HTMLButtonElement>(null)
  const countRef = useRef<HTMLButtonElement>(null)
  const formatRef = useRef<HTMLButtonElement>(null)
  const qualityRef = useRef<HTMLButtonElement>(null)
  const transparentRef = useRef<HTMLButtonElement>(null)
  const aiOptimizeBtnRef = useRef<HTMLButtonElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const inputImages = useStore((s) => s.inputImages)
  const { scrollFadeRef: homeRefStripScrollRef } = useScrollEdgeFade<HTMLDivElement>([inputImages.length])
  const homeRefFlipRef = useFlipList<HTMLDivElement>([inputImages.map((img) => img.id).join(',')])
  const setHomeRefStripNodes = (node: HTMLDivElement | null) => {
    homeRefStripScrollRef.current = node
    homeRefFlipRef.current = node
  }
  const { scrollFadeRef: homeParamsScrollRef } = useScrollEdgeFade<HTMLDivElement>([
    params.model,
    params.dimension,
    params.count,
    params.quality,
    params.format,
  ])
  const removeInputImage = useStore((s) => s.removeInputImage)
  const clearInputImages = useStore((s) => s.clearInputImages)
  const reorderInputImages = useStore((s) => s.reorderInputImages)
  const [draggedRefIndex, setDraggedRefIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)
  const [refContextMenu, setRefContextMenu] = useState<{ x: number; y: number; index: number } | null>(null)
  const refLongPressRef = useRef<{ timer: number | null; startX: number; startY: number; triggered: boolean; dragMoved: boolean }>({
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
    dragMoved: false,
  })
  const clearRefLongPress = () => {
    if (refLongPressRef.current.timer !== null) {
      window.clearTimeout(refLongPressRef.current.timer)
      refLongPressRef.current.timer = null
    }
  }
  useEffect(() => () => clearRefLongPress(), [])
  useEffect(() => {
    if (!refContextMenu) return
    const close = () => setRefContextMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
    }
  }, [refContextMenu])
  useCloseOnEscape(Boolean(refContextMenu), () => setRefContextMenu(null))
  const touchRefDragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    fromIndex: number
    overIndex: number
    dragging: boolean
    suppressClick: boolean
  }>({
    pointerId: -1,
    startX: 0,
    startY: 0,
    fromIndex: -1,
    overIndex: -1,
    dragging: false,
    suppressClick: false,
  })

  const moveInputImage = (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= inputImages.length || fromIndex === toIndex) return
    const nextIds = inputImages.map((img) => img.id)
    const [moved] = nextIds.splice(fromIndex, 1)
    nextIds.splice(toIndex, 0, moved)
    reorderInputImages(nextIds)
  }
  const activeSkillId = useStore((s) => s.activeSkillId)
  const skillSlotValues = useStore((s) => s.skillSlotValues)
  const setActiveSkillId = useStore((s) => s.setActiveSkillId)
  const setSkillSlotValues = useStore((s) => s.setSkillSlotValues)
  const clearSkillChip = useStore((s) => s.clearSkillChip)
  const mineSkills = useCapabilitySkillStore((s) => s.mine)
  const promptSkills = useSkillStore((s) => s.skills)
  const skillOverrides = useCapabilitySkillStore((s) => s.builtinOverrides)
  const skillCatalog = useMemo(
    () =>
      buildRegisteredSkillCatalog({
        promptSkills,
        capabilitySkills: mineSkills,
        builtinSkills,
        overrides: skillOverrides,
      }),
    [promptSkills, mineSkills, builtinSkills, skillOverrides],
  )
  const activeSkill = resolveRegisteredSkill(skillCatalog, activeSkillId)
  const filteredAiSkills = useMemo(() => {
    const q = aiSkillSearch.trim().toLowerCase()
    if (!q) return skillCatalog
    return skillCatalog.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q),
    )
  }, [skillCatalog, aiSkillSearch])
  const customAppName = useStore((s) => s.settings.customAppName?.trim())
  const settings = useStore((s) => s.settings)
  const setSettings = useStore((s) => s.setSettings)
  const viewportLayout = useViewportLayout()
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const inputCardRef = useRef<HTMLDivElement>(null)
  const bgUploadInputRef = useRef<HTMLInputElement>(null)
  const bgPopoverRef = useRef<HTMLDivElement>(null)
  const [showBgPopover, setShowBgPopover] = useState(false)
  const [customBgUrl, setCustomBgUrl] = useState<string | null>(() => readCustomHomeBgDataUrl())
  const [customBgList, setCustomBgList] = useState<CustomHomeBgItem[]>(() => readCustomHomeBgList())
  const [activeCustomBgId, setActiveCustomBgId] = useState<string | null>(() => readActiveCustomHomeBgId())
  const [customBgManageMode, setCustomBgManageMode] = useState(false)
  const [selectedCustomBgIds, setSelectedCustomBgIds] = useState<string[]>([])
  const customBgLongPressRef = useRef<{ timer: number | null; startX: number; startY: number; triggered: boolean }>({
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
  })
  const clearCustomBgLongPress = () => {
    if (customBgLongPressRef.current.timer !== null) {
      window.clearTimeout(customBgLongPressRef.current.timer)
      customBgLongPressRef.current.timer = null
    }
  }
  const touchDragTimerRef = useRef<number | null>(null)
  const clearTouchDragTimer = () => {
    if (touchDragTimerRef.current !== null) {
      window.clearTimeout(touchDragTimerRef.current)
      touchDragTimerRef.current = null
    }
  }
  const homeBgPreset = normalizeHomeBgPreset(settings.homeBgPreset)
  const homeBgBlur = normalizeHomeBgBlur(settings.homeBgBlur)
  const activeBgPreset = getHomeBgPreset(homeBgPreset)
  const activeCustomBgItem = customBgList.find((item) => item.id === activeCustomBgId) ?? customBgList[0] ?? readActiveCustomHomeBg()
  const effectiveBgTone = getEffectiveHomeBgTone(homeBgPreset, activeCustomBgItem)
  const hasActiveWallpaper =
    (homeBgPreset === 'custom' && Boolean(customBgUrl)) ||
    (homeBgPreset !== 'default' && homeBgPreset !== 'custom')
  const showMentionOverlay = !isComposing && /@图\d+/.test(prompt)

  useEffect(() => {
    const syncCustomBg = () => {
      setCustomBgUrl(readCustomHomeBgDataUrl())
      setCustomBgList(readCustomHomeBgList())
      setActiveCustomBgId(readActiveCustomHomeBgId())
    }
    window.addEventListener('siluna:home-custom-bg-changed', syncCustomBg)
    return () => window.removeEventListener('siluna:home-custom-bg-changed', syncCustomBg)
  }, [])

  useEffect(() => {
    const handleToggleBgPopover = () => setShowBgPopover((prev) => !prev)
    window.addEventListener('siluna:toggle-home-bg-popover', handleToggleBgPopover)
    return () => window.removeEventListener('siluna:toggle-home-bg-popover', handleToggleBgPopover)
  }, [])

  useEffect(() => {
    if (!showBgPopover) {
      setCustomBgManageMode(false)
      setSelectedCustomBgIds([])
      return
    }
    const handleOutside = (event: PointerEvent) => {
      if (bgPopoverRef.current && !bgPopoverRef.current.contains(event.target as Node)) {
        setShowBgPopover(false)
      }
    }
    window.addEventListener('pointerdown', handleOutside)
    return () => window.removeEventListener('pointerdown', handleOutside)
  }, [showBgPopover])
  useCloseOnEscape(showBgPopover, () => setShowBgPopover(false))

  // 动态计算输入框高度，并在软键盘弹出或聚焦时确保输入框位于键盘上方可视区域
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const minH = viewportLayout.keyboardOpen && viewportLayout.isPhone ? 48 : 68
    const maxH = viewportLayout.keyboardOpen && viewportLayout.isPhone ? 96 : 136
    const nextH = Math.max(minH, Math.min(el.scrollHeight, maxH))
    el.style.height = `${nextH}px`
    setPromptScrollTop(el.scrollTop)
  }, [prompt, viewportLayout.keyboardOpen, viewportLayout.isPhone])

  useEffect(() => {
    if (!viewportLayout.keyboardOpen && !(focused && isTouchDevice)) return
    const alignAboveKeyboard = () => {
      const container = scrollContainerRef.current
      const card = inputCardRef.current
      if (!container || !card) return
      const kbInset = viewportLayout.keyboardInset
      const visibleBottom = window.innerHeight - kbInset - 12
      const rect = card.getBoundingClientRect()
      if (rect.bottom > visibleBottom) {
        container.scrollTop += rect.bottom - visibleBottom
      } else if (rect.top < 12) {
        container.scrollTop = Math.max(0, container.scrollTop - (12 - rect.top))
      }
    }
    alignAboveKeyboard()
    const timer = window.setTimeout(alignAboveKeyboard, 60)
    return () => window.clearTimeout(timer)
  }, [viewportLayout.keyboardOpen, viewportLayout.keyboardInset, focused, prompt, inputImages.length])

  const handleSelectHomeBgPreset = (presetId: HomeBgPresetId) => {
    setSettings({ homeBgPreset: presetId })
  }

  const handleChangeHomeBgBlur = (nextBlur: number) => {
    setSettings({ homeBgBlur: normalizeHomeBgBlur(nextBlur) })
  }

  const handleUploadCustomHomeBg = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : []
    event.target.value = ''
    if (!files.length) return
    let addedCount = 0
    for (const file of files) {
      try {
        const compressed = await compressHomeBgImageFileWithMeta(file)
        const item = addCustomHomeBgItem(compressed.dataUrl, compressed.tone)
        if (item) {
          addedCount += 1
        }
      } catch {
        // ignore single file failure
      }
    }
    if (addedCount === 0) {
      useStore.getState().showToast('保存自定义背景图失败（存储空间不足或图片无效）', 'error')
      return
    }
    setCustomBgUrl(readCustomHomeBgDataUrl())
    setCustomBgList(readCustomHomeBgList())
    setActiveCustomBgId(readActiveCustomHomeBgId())
    setSettings({ homeBgPreset: 'custom' })
    useStore.getState().showToast(
      addedCount > 1 ? `已上传 ${addedCount} 张背景图并切换至最新背景` : '已上传并切换至自定义背景图',
      'success',
    )
  }

  const handleDeleteSelectedCustomBgs = (idsToRemove: string[]) => {
    if (!idsToRemove.length) return
    const remaining = deleteCustomHomeBgItems(idsToRemove)
    setCustomBgList(remaining)
    setCustomBgUrl(readCustomHomeBgDataUrl())
    setActiveCustomBgId(readActiveCustomHomeBgId())
    setSelectedCustomBgIds((prev) => prev.filter((id) => !idsToRemove.includes(id)))
    if (remaining.length === 0) {
      setCustomBgManageMode(false)
      if (homeBgPreset === 'custom') {
        setSettings({ homeBgPreset: DEFAULT_HOME_BG_PRESET })
      }
    }
    useStore.getState().showToast(`已删除 ${idsToRemove.length} 张背景图`, 'info')
  }

  const clearMaskDraft = useStore((s) => s.clearMaskDraft)
  const skillPrevDimensionRef = useRef<string | null>(null)
  const handleRemoveSkillChip = () => {
    clearSkillChip()
    if (skillPrevDimensionRef.current !== null) {
      const prevDim = skillPrevDimensionRef.current
      skillPrevDimensionRef.current = null
      if (params.dimension !== prevDim) {
        onParamsChange({ ...params, dimension: prevDim })
      }
    }
  }
  const hasAnyDraftInput = Boolean(prompt.trim() || inputImages.length > 0 || activeSkillId)
  const handleClearAllInput = () => {
    setPrompt('')
    clearInputImages()
    clearMaskDraft()
    handleRemoveSkillChip()
    setAtMenuOpen(false)
    setAtMenuIndex(0)
    useStore.getState().showToast('已一键清空提示词与参考图', 'info')
  }

  const openModelConfigWithHighlight = useStore((s) => s.openModelConfigWithHighlight)
  const skillEntryGuideHighlight = useStore((s) => s.skillEntryGuideHighlight)
  const setSkillEntryGuideHighlight = useStore((s) => s.setSkillEntryGuideHighlight)
  const beginnerGuideModalOpen = useStore((s) => s.beginnerGuideModalOpen)
  const setBeginnerGuideModalOpen = useStore((s) => s.setBeginnerGuideModalOpen)
  const isModelConfigured = isImageModelConfigured(settings)
  const skillEntryBtnRef = useRef<HTMLButtonElement>(null)
  const [autoGuideOpen, setAutoGuideOpen] = useState<boolean>(
    () => !isImageModelConfigured(useStore.getState().settings) && !isBeginnerGuideDismissed(),
  )
  const isGuideModalVisible = beginnerGuideModalOpen || (!isModelConfigured && autoGuideOpen)
  const closeGuideModal = () => {
    markBeginnerGuideDismissed()
    setAutoGuideOpen(false)
    setBeginnerGuideModalOpen(false)
  }
  useEffect(() => {
    if (!skillEntryGuideHighlight) return
    const timer = window.setTimeout(() => {
      skillEntryBtnRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [skillEntryGuideHighlight])
  const canGenerate = Boolean(prompt.trim() || activeSkill) && !isGenerating
  const sizeLabel = formatCompactSizeLabel(params.dimension)

  useEffect(() => {
    let cancelled = false
    void loadBuiltinSkills()
      .then((skills) => {
        if (!cancelled) {
          setBuiltinSkills(skills)
          setBuiltinLoaded(true)
        }
      })
      .catch(() => {
        if (!cancelled) setBuiltinLoaded(true)
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (builtinLoaded && activeSkillId && !activeSkill) {
      clearSkillChip()
    }
  }, [builtinLoaded, activeSkillId, activeSkill, clearSkillChip])

  const submit = (nextParams = params) => {
    if (isGenerating) return
    if (!canGenerate) {
      triggerElementShake(inputCardRef.current)
      return
    }
    if (!isModelConfigured) {
      triggerElementShake(document.querySelector('[data-unconfigured-model-reminder]'))
    }
    onGenerate(clampPrompt(prompt).trim(), nextParams)
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target
    const files = inputEl.files ? Array.from(inputEl.files) : []
    if (files.length === 0) {
      inputEl.value = ''
      return
    }
    try {
      for (const file of files) {
        if (onAddReferenceFile) {
          await onAddReferenceFile(file)
        } else {
          await addInputImageFile(file)
        }
      }
    } finally {
      inputEl.value = ''
    }
  }

  const insertImageTag = (tagNum: number, replaceQuery = false) => {
    const tag = `@图${tagNum} `
    const el = textareaRef.current
    if (!el) {
      setPrompt(clampPrompt(`${prompt}${prompt && !prompt.endsWith(' ') ? ' ' : ''}${tag}`))
      setAtMenuOpen(false)
      setAtMenuIndex(0)
      return
    }
    const cursor = el.selectionStart ?? prompt.length
    const query = replaceQuery ? getAtImageQuery(prompt, cursor, inputImages) : null
    const start = query ? query.start : (el.selectionStart ?? prompt.length)
    const end = query ? cursor : (el.selectionEnd ?? prompt.length)
    const next = clampPrompt(prompt.slice(0, start) + tag + prompt.slice(end))
    setPrompt(next)
    setAtMenuOpen(false)
    setAtMenuIndex(0)
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus()
        textareaRef.current.setSelectionRange(start + tag.length, start + tag.length)
      }
    }, 10)
  }

  useEffect(() => {
    if (!atMenuOpen) return
    const handleAtMenuOutside = (event: PointerEvent) => {
      if (atMenuRef.current?.contains(event.target as Node)) return
      setAtMenuOpen(false)
      setAtMenuIndex(0)
    }
    document.addEventListener('pointerdown', handleAtMenuOutside)
    return () => document.removeEventListener('pointerdown', handleAtMenuOutside)
  }, [atMenuOpen])

  const atOptions = inputImages.map((img, index) => ({
    ...img,
    tagNumber: index + 1,
    index,
  })).filter((item) => {
    const cursor = textareaRef.current?.selectionStart ?? prompt.length
    const query = getAtImageQuery(prompt, cursor, inputImages)
    return query ? imageMentionMatches(query.query, item.index) : false
  })

  useCloseOnEscape(atMenuOpen && atOptions.length > 0, () => {
    setAtMenuOpen(false)
    setAtMenuIndex(0)
  })

  const refreshAtMenu = (value: string, cursor: number) => {
    setAtMenuOpen(Boolean(getAtImageQuery(value, cursor, inputImages)))
    setAtMenuIndex(0)
  }

  const [preOptimizedPrompt, setPreOptimizedPrompt] = useState<string | null>(null)
  const [optimizingPrompt, setOptimizingPrompt] = useState(false)
  const lastOptimizedOutputRef = useRef<string | null>(null)

  const handleSkillOptimizePrompt = async (overrideSkillId?: string | null) => {
    const targetSkillId = overrideSkillId !== undefined ? overrideSkillId : activeSkillId
    const basePrompt =
      preOptimizedPrompt !== null && prompt === lastOptimizedOutputRef.current ? preOptimizedPrompt : prompt
    if (!basePrompt.trim() && !targetSkillId) {
      useStore.getState().showToast('请先输入提示词，或在列表点击一个技能直接优化', 'info')
      return
    }
    if (optimizingPrompt) return
    setOptimizingPrompt(true)
    try {
      const res = await optimizePromptWithSkill({
        rawPrompt: basePrompt,
        activeSkillId: targetSkillId,
        skillSlotValues,
        referenceImageIds: inputImages.map((img) => img.id),
      })
      if (overrideSkillId) {
        setActiveSkillId(overrideSkillId)
      }
      if (res.optimizedPrompt && res.optimizedPrompt !== prompt) {
        if (preOptimizedPrompt === null || prompt !== lastOptimizedOutputRef.current) {
          setPreOptimizedPrompt(prompt)
        }
        lastOptimizedOutputRef.current = res.optimizedPrompt
        setPrompt(res.optimizedPrompt)
        useStore.getState().showToast(`已用「${res.matchedSkillName}」一键优化提示词`, 'success')
      } else {
        useStore.getState().showToast('当前提示词已是结构化精修状态', 'info')
      }
    } finally {
      setOptimizingPrompt(false)
    }
  }

  const handleRestoreOptimizedPrompt = () => {
    if (preOptimizedPrompt === null) return
    setPrompt(preOptimizedPrompt)
    setPreOptimizedPrompt(null)
    lastOptimizedOutputRef.current = null
    useStore.getState().showToast('已还原优化前的提示词', 'info')
  }

  const applySkill = async (skill: Skill, values: Record<string, SkillSlotValue>) => {
    for (const imageId of skillSlotImageIds(skill, values)) {
      if (useStore.getState().inputImages.some((image) => image.id === imageId)) continue
      const dataUrl = await ensureImageCached(imageId)
      if (dataUrl) useStore.getState().addInputImage({ id: imageId, dataUrl })
    }
    const patch = resolveSkillParamPatch(skill, values)
    if (patch.size && skillPrevDimensionRef.current === null) {
      skillPrevDimensionRef.current = params.dimension
    }
    const nextParams = {
      ...params,
      ...(patch.size ? { dimension: patch.size } : {}),
      ...(patch.count ? { count: patch.count } : {}),
    }
    if (patch.size || patch.count) {
      onParamsChange(nextParams)
    }
    setActiveSkillId(skill.registryId ?? skill.id)
    setSkillSlotValues(values)
    setShowSkillPicker(false)
    return nextParams
  }

  return (
    <div
      ref={scrollContainerRef}
      style={
        viewportLayout.keyboardOpen
          ? { paddingBottom: `${viewportLayout.keyboardInset + 24}px` }
          : undefined
      }
      className={`relative flex h-full w-full select-none flex-col items-center overflow-y-auto overflow-x-hidden px-4 py-6 sm:px-6 transition-colors ${
        hasActiveWallpaper
          ? 'bg-transparent'
          : 'bg-[#f3f4f8] dark:bg-[#0c0e14]'
      }`}
    >
      {/* 首页自定义背景层与毛玻璃遮罩层（当外层 StudioShell 已统一接管全局背景时跳过重复渲染） */}
      {hasActiveWallpaper && !globalBgManaged && (
        <div
          data-home-bg-layer
          data-bg-preset={homeBgPreset}
          className={`pointer-events-none ${
            settings.homeBgTransparentBars ? 'fixed inset-0' : 'absolute inset-0'
          } z-0 overflow-hidden transition-all duration-300`}
        >
          {homeBgPreset === 'custom' && customBgUrl ? (
            <img
              src={customBgUrl}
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
            className={`absolute inset-0 transition-all duration-200 ${
              effectiveBgTone === 'dark'
                ? 'bg-slate-950/40'
                : effectiveBgTone === 'light'
                  ? 'bg-white/40'
                  : 'bg-white/30 dark:bg-[#0c0e14]/45'
            }`}
            style={{
              backdropFilter: `blur(${homeBgBlur}px)`,
              WebkitBackdropFilter: `blur(${homeBgBlur}px)`,
            }}
          />
        </div>
      )}

      <div data-home-glow className="siluna-diffused-aura pointer-events-none absolute left-1/2 top-1/3 h-[340px] w-[720px] max-w-full -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-slate-400/[0.07] via-slate-300/[0.04] to-transparent blur-3xl" />

      {/* 右上角：首页背景与毛玻璃设置入口（纯图标按钮，横竖屏均不显示文字） */}
      <div
        ref={bgPopoverRef}
        className="absolute right-3.5 top-3 z-30 sm:right-5 sm:top-4"
      >
        <input
          ref={bgUploadInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => { void handleUploadCustomHomeBg(e) }}
          className="sr-only"
        />
        <button
          type="button"
          data-home-bg-trigger
          onClick={() => setShowBgPopover((prev) => !prev)}
          title="更换首页背景与调整玻璃模糊度"
          aria-label="更换首页背景与调整玻璃模糊度"
          aria-expanded={showBgPopover}
          className={`inline-flex h-8.5 w-8.5 items-center justify-center rounded-full border shadow-xs transition cursor-pointer ${
            showBgPopover || hasActiveWallpaper
              ? 'border-black/15 bg-white/90 text-slate-900 dark:border-white/20 dark:bg-[#181b26]/90 dark:text-white'
              : 'border-black/[0.07] bg-white/75 text-slate-600 hover:bg-white/95 hover:text-slate-900 dark:border-white/[0.09] dark:bg-[#141620]/75 dark:text-slate-300 dark:hover:bg-[#181b26]/95 dark:hover:text-white'
          }`}
          style={{
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
          }}
        >
          <ImageIcon className="h-4 w-4 shrink-0" />
        </button>

        {showBgPopover && (
          <div
            data-home-bg-popover
            className="
              absolute right-0 top-full mt-2 w-[336px] sm:w-[356px] max-w-[calc(100vw-24px)] max-h-[82vh] overflow-y-auto no-scrollbar rounded-2xl border border-black/[0.08] bg-white/95 p-4 text-caption shadow-2xl backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#161925]/95 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-slate-900 dark:text-white">
                  全局背景与毛玻璃
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  支持持续上传多张背景图，长按可勾选删除
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-home-bg-upload-header
                  onClick={() => bgUploadInputRef.current?.click()}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-black px-2.5 text-micro font-semibold text-white hover:opacity-90 dark:bg-white dark:text-black transition cursor-pointer"
                  title="上传自定义背景图片"
                >
                  <Upload className="h-3 w-3" />
                  <span>+ 上传图片</span>
                </button>
                {(homeBgPreset !== DEFAULT_HOME_BG_PRESET || homeBgBlur !== DEFAULT_HOME_BG_BLUR || settings.homeBgTransparentBars || settings.homeBgSyncAllTabs === false) && (
                  <button
                    type="button"
                    data-home-bg-reset
                    onClick={() => {
                      setSettings({
                        homeBgPreset: DEFAULT_HOME_BG_PRESET,
                        homeBgBlur: DEFAULT_HOME_BG_BLUR,
                        homeBgTransparentBars: false,
                        homeBgSyncAllTabs: true,
                      })
                    }}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-black/[0.05] px-2.5 text-micro font-medium text-slate-600 hover:bg-black hover:text-white dark:bg-white/[0.08] dark:text-slate-300 dark:hover:bg-white dark:hover:text-black transition cursor-pointer"
                    title="恢复默认极简背景与模糊度"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>默认</span>
                  </button>
                )}
              </div>
            </div>

            <div
              data-home-bg-grid-scroll
              className="grid grid-cols-3 content-start gap-2 h-[168px] overflow-y-auto overscroll-y-contain touch-pan-y pr-1"
            >
              {HOME_BG_PRESETS.map((preset) => {
                const selected = homeBgPreset === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-home-bg-option={preset.id}
                    data-home-bg-preset={preset.id}
                    aria-pressed={selected}
                    onClick={() => handleSelectHomeBgPreset(preset.id)}
                    className={`group flex flex-col items-start gap-1.5 rounded-xl border p-2 text-left transition cursor-pointer ${
                      selected
                        ? 'border-black bg-black/[0.04] ring-1 ring-black dark:border-white dark:bg-white/[0.08] dark:ring-white'
                        : 'border-black/[0.07] hover:border-black/25 dark:border-white/[0.08] dark:hover:border-white/25'
                    }`}
                  >
                    <div
                      className="h-10 w-full rounded-lg border border-black/10 dark:border-white/10"
                      style={{ background: preset.previewCss }}
                    />
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="truncate text-micro font-semibold text-slate-800 dark:text-slate-100">
                        {preset.name}
                      </span>
                      {selected && <Check className="h-3 w-3 shrink-0 text-slate-900 dark:text-white" />}
                    </div>
                  </button>
                )
              })}

              {/* 已上传的多张自定义背景图卡片 */}
              {customBgList.map((item, index) => {
                const isActiveCustom = homeBgPreset === 'custom' && activeCustomBgItem?.id === item.id
                const isCheckedForDelete = selectedCustomBgIds.includes(item.id)
                return (
                  <div
                    key={item.id}
                    data-home-bg-custom-item={index}
                    onPointerDown={(e) => {
                      clearCustomBgLongPress()
                      customBgLongPressRef.current.triggered = false
                      customBgLongPressRef.current.startX = e.clientX
                      customBgLongPressRef.current.startY = e.clientY
                      customBgLongPressRef.current.timer = window.setTimeout(() => {
                        customBgLongPressRef.current.timer = null
                        customBgLongPressRef.current.triggered = true
                        setCustomBgManageMode(true)
                        setSelectedCustomBgIds((prev) =>
                          prev.includes(item.id) ? prev : [...prev, item.id],
                        )
                      }, 380)
                    }}
                    onPointerMove={(e) => {
                      if (
                        customBgLongPressRef.current.timer !== null &&
                        Math.hypot(
                          e.clientX - customBgLongPressRef.current.startX,
                          e.clientY - customBgLongPressRef.current.startY,
                        ) > 8
                      ) {
                        clearCustomBgLongPress()
                      }
                    }}
                    onPointerUp={() => clearCustomBgLongPress()}
                    onPointerCancel={() => clearCustomBgLongPress()}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      clearCustomBgLongPress()
                      setCustomBgManageMode(true)
                      setSelectedCustomBgIds((prev) =>
                        prev.includes(item.id) ? prev : [...prev, item.id],
                      )
                    }}
                    onClick={() => {
                      if (customBgLongPressRef.current.triggered) {
                        customBgLongPressRef.current.triggered = false
                        return
                      }
                      if (customBgManageMode) {
                        setSelectedCustomBgIds((prev) =>
                          prev.includes(item.id)
                            ? prev.filter((id) => id !== item.id)
                            : [...prev, item.id],
                        )
                        return
                      }
                      selectCustomHomeBgItem(item.id)
                      setActiveCustomBgId(item.id)
                      setCustomBgUrl(item.dataUrl)
                      setSettings({ homeBgPreset: 'custom' })
                    }}
                    className={`group relative flex flex-col items-start gap-1.5 rounded-xl border p-2 text-left transition cursor-pointer select-none ${
                      customBgManageMode && isCheckedForDelete
                        ? 'border-rose-500 bg-rose-500/10 ring-1 ring-rose-500'
                        : isActiveCustom
                          ? 'border-black bg-black/[0.04] ring-1 ring-black dark:border-white dark:bg-white/[0.08] dark:ring-white'
                          : 'border-black/[0.07] hover:border-black/25 dark:border-white/[0.08] dark:hover:border-white/25'
                    }`}
                  >
                    <img
                      src={item.dataUrl}
                      alt={`自定义图 ${index + 1}`}
                      className="h-10 w-full rounded-lg object-cover border border-black/10 dark:border-white/10 pointer-events-none"
                    />
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="truncate text-micro font-semibold text-slate-800 dark:text-slate-100">
                        {`自定义 ${index + 1}`}
                      </span>
                      {customBgManageMode ? (
                        <span
                          className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] font-bold ${
                            isCheckedForDelete
                              ? 'border-rose-600 bg-rose-600 text-white'
                              : 'border-slate-400 bg-white dark:bg-slate-800'
                          }`}
                        >
                          {isCheckedForDelete ? '✓' : ''}
                        </span>
                      ) : (
                        isActiveCustom && <Check className="h-3 w-3 shrink-0 text-slate-900 dark:text-white" />
                      )}
                    </div>
                  </div>
                )
              })}

              {/* 持续上传新背景图卡片 */}
              <button
                type="button"
                data-home-bg-upload
                onClick={() => bgUploadInputRef.current?.click()}
                className="group flex flex-col items-start gap-1.5 rounded-xl border border-dashed border-black/20 p-2 text-left transition hover:border-black/45 dark:border-white/20 dark:hover:border-white/45 cursor-pointer"
              >
                <div className="flex h-10 w-full items-center justify-center rounded-lg bg-black/[0.03] dark:bg-white/[0.04] text-slate-500 dark:text-slate-400">
                  <Upload className="h-4 w-4" />
                </div>
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="truncate text-micro font-semibold text-slate-800 dark:text-slate-100">
                    + 上传图片
                  </span>
                </div>
              </button>
            </div>

            {customBgList.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/[0.03] px-2.5 py-1.5 dark:bg-white/[0.04]">
                <span className="text-micro text-slate-500 dark:text-slate-400">
                  {customBgManageMode
                    ? `已选 ${selectedCustomBgIds.length} 张自定义图`
                    : `共 ${customBgList.length} 张自定义图 · 长按可多选删除`}
                </span>
                <div className="flex items-center gap-2">
                  {customBgManageMode && selectedCustomBgIds.length > 0 && (
                    <button
                      type="button"
                      data-home-bg-delete-selected
                      onClick={() => handleDeleteSelectedCustomBgs(selectedCustomBgIds)}
                      className="rounded-lg bg-rose-600 px-2 py-0.5 text-micro font-semibold text-white hover:bg-rose-700 transition cursor-pointer"
                    >
                      删除({selectedCustomBgIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    data-home-bg-manage-toggle
                    onClick={() => {
                      setCustomBgManageMode((prev) => {
                        if (prev) setSelectedCustomBgIds([])
                        return !prev
                      })
                    }}
                    className="text-micro font-semibold text-slate-700 hover:text-slate-950 dark:text-slate-200 dark:hover:text-white underline cursor-pointer"
                  >
                    {customBgManageMode ? '完成' : '批量管理'}
                  </button>
                </div>
              </div>
            )}

            {/* 顶栏与底栏透明开关 */}
            <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  顶栏与底栏透明
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  开启后应用上栏与下栏变为沉浸透明毛玻璃
                </div>
              </div>
              <button
                type="button"
                role="switch"
                data-home-bg-transparent-bars
                aria-checked={Boolean(settings.homeBgTransparentBars)}
                onClick={() => setSettings({ homeBgTransparentBars: !settings.homeBgTransparentBars })}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                  settings.homeBgTransparentBars
                    ? 'bg-black dark:bg-white'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full bg-white transition-transform dark:bg-slate-950 ${
                    settings.homeBgTransparentBars ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* 同步背景到其他界面开关 */}
            <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
              <div className="min-w-0">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  同步背景到其他界面
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  开启后工作区、工作流与技能库共享此背景；关闭仅在首页生效
                </div>
              </div>
              <button
                type="button"
                role="switch"
                data-home-bg-sync-tabs
                aria-checked={settings.homeBgSyncAllTabs !== false}
                onClick={() => setSettings({ homeBgSyncAllTabs: settings.homeBgSyncAllTabs === false })}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                  settings.homeBgSyncAllTabs !== false
                    ? 'bg-black dark:bg-white'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full bg-white transition-transform dark:bg-slate-950 ${
                    settings.homeBgSyncAllTabs !== false ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* 毛玻璃模糊程度滑块 */}
            <div className="space-y-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
              <div className="flex items-center justify-between text-caption">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  玻璃模糊程度
                </span>
                <span className="font-mono text-micro font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                  {homeBgBlur}px
                </span>
              </div>
              <input
                type="range"
                data-home-bg-blur-slider
                min={MIN_HOME_BG_BLUR}
                max={MAX_HOME_BG_BLUR}
                step={1}
                value={homeBgBlur}
                onChange={(e) => handleChangeHomeBgBlur(Number(e.target.value))}
                className="w-full accent-black dark:accent-white cursor-pointer"
              />
              <div className="flex items-center justify-between gap-1.5">
                {[
                  { label: '清晰 0px', value: 0 },
                  { label: '轻透 10px', value: 10 },
                  { label: '柔雾 18px', value: 18 },
                  { label: '深磨砂 32px', value: 32 },
                ].map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => handleChangeHomeBgBlur(item.value)}
                    className={`flex-1 rounded-lg py-1 text-micro font-medium transition cursor-pointer ${
                      homeBgBlur === item.value
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div
        data-home-stage
        className={`relative z-10 flex w-full max-w-[780px] flex-col items-center gap-4 sm:gap-6 ${
          viewportLayout.keyboardOpen ? 'mt-2 mb-auto' : 'my-auto'
        }`}
      >
        {!(viewportLayout.keyboardOpen && viewportLayout.isPhone) && (
          <div className="flex flex-col items-center gap-2.5 text-center">
            <h1
              className={`font-display text-balance text-[26px] font-black leading-[1.18] tracking-tight sm:text-[34px] lg:text-[42px] ${
                effectiveBgTone === 'dark'
                  ? 'text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.78)]'
                  : effectiveBgTone === 'light'
                    ? 'text-slate-900 drop-shadow-[0_1px_12px_rgba(255,255,255,0.92)]'
                    : 'bg-gradient-to-br from-slate-950 via-slate-800 to-slate-500 bg-clip-text text-transparent drop-shadow-sm dark:from-white dark:via-slate-200 dark:to-slate-500'
              }`}
            >
              让每一个画面构想，在此精准呈现
            </h1>
            <p
              className={`max-w-md text-[13.5px] leading-relaxed tracking-wide sm:text-[14px] ${
                effectiveBgTone === 'dark'
                  ? 'font-medium text-slate-100/95 drop-shadow-[0_1px_8px_rgba(0,0,0,0.72)]'
                  : effectiveBgTone === 'light'
                    ? 'font-medium text-slate-700 drop-shadow-[0_1px_8px_rgba(255,255,255,0.85)]'
                    : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              输入一段画面描述，秒级生成高保真图像
            </p>
          </div>
        )}

        {!isModelConfigured && (
          <div
            data-unconfigured-model-reminder
            className="flex w-full flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-50/95 px-4 py-2.5 text-caption text-amber-950 shadow-sm backdrop-blur-md dark:border-amber-400/40 dark:bg-[#231d10]/90 dark:text-amber-100"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
              <span className="font-medium">
                还未配置生图模型：请先填写 API Key 并勾选要使用的画图模型后再开始生图
              </span>
            </div>
            <button
              type="button"
              data-goto-model-config
              onClick={openModelConfigWithHighlight}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-amber-600 px-3.5 text-caption font-semibold text-white shadow-xs transition hover:bg-amber-700 active:scale-[0.98] dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
            >
              <span>一键去配置</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <input
          id="home-prompt-ref-upload"
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => { void handleFileUpload(e) }}
          className="sr-only"
        />

        <div
          ref={inputCardRef}
          data-input-card
          onPaste={(e) => {
            const files = [
              ...Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/')),
              ...Array.from(e.clipboardData?.items ?? [])
                .filter((item) => item.type.startsWith('image/'))
                .map((item) => item.getAsFile())
                .filter((file): file is File => Boolean(file)),
            ]
            if (!files.length) return
            e.preventDefault()
            e.stopPropagation()
            const uniqueFiles = files.filter((file, index, arr) => arr.findIndex((f) => f.name === file.name && f.size === file.size) === index)
            void (async () => {
              for (const file of uniqueFiles) {
                if (onAddReferenceFile) await onAddReferenceFile(file)
                else await addInputImageFile(file)
              }
            })()
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer?.types.includes('Files')) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
          }}
          onDrop={(e) => {
            const files = Array.from(e.dataTransfer?.files ?? []).filter((file) => file.type.startsWith('image/'))
            if (!files.length) return
            e.preventDefault()
            e.stopPropagation()
            void (async () => {
              for (const file of files) {
                if (onAddReferenceFile) await onAddReferenceFile(file)
                else await addInputImageFile(file)
              }
            })()
          }}
          style={
            hasActiveWallpaper || homeBgBlur !== DEFAULT_HOME_BG_BLUR
              ? {
                  backdropFilter: `blur(${Math.max(8, homeBgBlur)}px)`,
                  WebkitBackdropFilter: `blur(${Math.max(8, homeBgBlur)}px)`,
                }
              : undefined
          }
          className={`flex w-full flex-col gap-3 sm:gap-4 rounded-[24px] border p-4 sm:p-6 transition-all duration-200 ${
            hasActiveWallpaper
              ? 'siluna-liquid-glass bg-white/90 dark:bg-[#141620]/90'
              : 'bg-white dark:bg-[#141620]'
          } ${
            focused
              ? 'siluna-focus-glow scale-[1.006] border-black/15 shadow-[0_20px_48px_rgba(15,23,42,0.13)] ring-2 ring-black/[0.03] dark:border-white/20 dark:ring-white/[0.04]'
              : 'border-black/[0.05] shadow-[0_10px_30px_-4px_rgba(15,23,42,0.05),0_2px_6px_-1px_rgba(15,23,42,0.02)] dark:border-white/[0.06]'
          }`}
        >
          {inputImages.length > 0 && (
            <div
              data-home-reference-shelf
              className="flex flex-col rounded-xl border border-black/[0.05] bg-black/[0.02] px-2.5 py-2 dark:border-white/[0.07] dark:bg-white/[0.03]"
            >
              <div
                ref={setHomeRefStripNodes}
                onWheel={(e) => {
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    e.currentTarget.scrollLeft += e.deltaY
                  }
                }}
                className="flex items-center gap-2 overflow-x-auto overscroll-x-contain touch-pan-x no-scrollbar pt-0.5 pb-0.5"
              >
                {inputImages.map((img, idx) => (
                  <div
                    key={img.id}
                    data-flip-id={img.id}
                    data-ref-index={idx}
                    data-dragging={draggedRefIndex === idx ? 'true' : undefined}
                    data-drag-target={dragOverIndex === idx && draggedRefIndex !== idx ? 'true' : undefined}
                    draggable
                    onDragStart={(e) => {
                      setDraggedRefIndex(idx)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      if (dragOverIndex !== idx) setDragOverIndex(idx)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      if (draggedRefIndex !== null && draggedRefIndex !== idx) {
                        moveInputImage(draggedRefIndex, idx)
                      }
                      setDraggedRefIndex(null)
                      setDragOverIndex(null)
                    }}
                    onDragEnd={() => {
                      setDraggedRefIndex(null)
                      setDragOverIndex(null)
                    }}
                    onPointerDown={(e) => {
                      if ((e.target as HTMLElement | null)?.closest('button')) return
                      clearRefLongPress()
                      clearTouchDragTimer()
                      refLongPressRef.current.triggered = false
                      refLongPressRef.current.dragMoved = false
                      const stripEl = e.currentTarget.parentElement
                      const isStripOverflowing = stripEl ? stripEl.scrollWidth > stripEl.clientWidth + 4 : false
                      const targetEl = e.currentTarget
                      const pointerId = e.pointerId
                      const { clientX, clientY } = e
                      touchRefDragRef.current = {
                        pointerId,
                        startX: clientX,
                        startY: clientY,
                        fromIndex: inputImages.length > 1 ? idx : -1,
                        overIndex: inputImages.length > 1 ? idx : -1,
                        dragging: false,
                        suppressClick: false,
                      }
                      if (e.pointerType === 'touch') {
                        refLongPressRef.current.startX = clientX
                        refLongPressRef.current.startY = clientY
                        refLongPressRef.current.timer = window.setTimeout(() => {
                          refLongPressRef.current.timer = null
                          refLongPressRef.current.triggered = true
                          refLongPressRef.current.dragMoved = false
                          try {
                            navigator.vibrate?.(12)
                          } catch {
                            // ignore
                          }
                          if (inputImages.length > 1) {
                            const st = touchRefDragRef.current
                            if (st.pointerId === pointerId && !st.suppressClick) {
                              st.dragging = true
                              setDraggedRefIndex(idx)
                              setDragOverIndex(idx)
                              try {
                                targetEl.setPointerCapture?.(pointerId)
                              } catch {
                                // ignore
                              }
                            }
                          } else {
                            setRefContextMenu({ x: clientX, y: clientY, index: idx })
                          }
                        }, 300)
                      }
                      if (!(e.pointerType === 'touch' && isStripOverflowing) && inputImages.length > 1) {
                        try {
                          targetEl.setPointerCapture?.(pointerId)
                        } catch {
                          // ignore in synthetic test environments
                        }
                      }
                    }}
                    onPointerMove={(e) => {
                      const movedDist = Math.hypot(
                        e.clientX - touchRefDragRef.current.startX,
                        e.clientY - touchRefDragRef.current.startY,
                      )
                      if (movedDist > 8) {
                        touchRefDragRef.current.suppressClick = true
                      }
                      if (refLongPressRef.current.timer !== null) {
                        if (Math.hypot(e.clientX - refLongPressRef.current.startX, e.clientY - refLongPressRef.current.startY) > 8) {
                          clearRefLongPress()
                          const stripEl = e.currentTarget.parentElement
                          const isStripOverflowing = stripEl ? stripEl.scrollWidth > stripEl.clientWidth + 4 : false
                          if (e.pointerType === 'touch' && isStripOverflowing) {
                            touchRefDragRef.current.pointerId = -1
                            touchRefDragRef.current.fromIndex = -1
                            return
                          }
                        }
                      }
                      const state = touchRefDragRef.current
                      if (state.pointerId !== e.pointerId || state.fromIndex < 0) return
                      const dx = Math.abs(e.clientX - state.startX)
                      const dy = Math.abs(e.clientY - state.startY)
                      if (!state.dragging) {
                        if (refLongPressRef.current.timer !== null) {
                          const stripEl = e.currentTarget.parentElement
                          const isStripOverflowing = stripEl ? stripEl.scrollWidth > stripEl.clientWidth + 4 : false
                          if (e.pointerType === 'touch' && isStripOverflowing) {
                            return
                          }
                        }
                        if (dx < 6 || dy > dx) return
                        clearRefLongPress()
                        state.dragging = true
                        setDraggedRefIndex(state.fromIndex)
                        setDragOverIndex(state.fromIndex)
                      } else if (movedDist > 8) {
                        refLongPressRef.current.dragMoved = true
                      }
                      const shelf = e.currentTarget.parentElement
                      let hitEl = typeof document.elementFromPoint === 'function'
                        ? (document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-ref-index]') as HTMLElement | null)
                        : null
                      if (!hitEl && shelf) {
                        const items = Array.from(shelf.querySelectorAll<HTMLElement>('[data-ref-index]'))
                        hitEl = items.find((item) => {
                          const rect = item.getBoundingClientRect()
                          return rect.width > 0 && e.clientX >= rect.left && e.clientX <= rect.right
                        }) ?? null
                      }
                      if (!hitEl) {
                        hitEl = (e.target as HTMLElement | null)?.closest?.('[data-ref-index]') as HTMLElement | null
                      }
                      const nextIdx = hitEl ? Number(hitEl.dataset.refIndex) : Number.NaN
                      if (Number.isInteger(nextIdx) && nextIdx >= 0 && nextIdx < inputImages.length) {
                        state.overIndex = nextIdx
                        if (dragOverIndex !== nextIdx) setDragOverIndex(nextIdx)
                      }
                    }}
                    onPointerUp={(e) => {
                      const wasLongPressTriggered = refLongPressRef.current.triggered
                      const wasLongPressMoved = refLongPressRef.current.dragMoved
                      clearRefLongPress()
                      clearTouchDragTimer()
                      const state = touchRefDragRef.current
                      if (wasLongPressTriggered && !wasLongPressMoved) {
                        state.suppressClick = true
                        state.pointerId = -1
                        state.fromIndex = -1
                        state.overIndex = -1
                        state.dragging = false
                        setDraggedRefIndex(null)
                        setDragOverIndex(null)
                        setRefContextMenu({ x: refLongPressRef.current.startX, y: refLongPressRef.current.startY, index: idx })
                        return
                      }
                      if (state.pointerId !== e.pointerId && !state.dragging) return
                      if (state.dragging) {
                        state.suppressClick = true
                        if (state.fromIndex !== state.overIndex) {
                          moveInputImage(state.fromIndex, state.overIndex)
                        }
                      }
                      state.pointerId = -1
                      state.fromIndex = -1
                      state.overIndex = -1
                      state.dragging = false
                      setDraggedRefIndex(null)
                      setDragOverIndex(null)
                    }}
                    onPointerCancel={() => {
                      clearRefLongPress()
                      clearTouchDragTimer()
                      touchRefDragRef.current.pointerId = -1
                      touchRefDragRef.current.fromIndex = -1
                      touchRefDragRef.current.overIndex = -1
                      touchRefDragRef.current.dragging = false
                      setDraggedRefIndex(null)
                      setDragOverIndex(null)
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      clearRefLongPress()
                      clearTouchDragTimer()
                      setRefContextMenu({ x: e.clientX, y: e.clientY, index: idx })
                    }}
                    className={`relative group shrink-0 select-none transition-all duration-150 ${
                      draggedRefIndex !== null ? 'touch-none' : 'touch-pan-x'
                    } ${
                      draggedRefIndex === idx ? 'opacity-30 scale-95' : ''
                    } ${
                      dragOverIndex === idx && draggedRefIndex !== idx
                        ? 'ring-2 ring-black/40 dark:ring-white/40 scale-105'
                        : ''
                    }`}
                  >
                    <div
                      onClick={() => {
                        if (refLongPressRef.current.triggered) {
                          refLongPressRef.current.triggered = false
                          return
                        }
                        if (touchRefDragRef.current.suppressClick) {
                          touchRefDragRef.current.suppressClick = false
                          return
                        }
                        insertImageTag(idx + 1)
                      }}
                      className="h-12 w-12 sm:h-[52px] sm:w-[52px] rounded-xl overflow-hidden border border-black/15 dark:border-white/20 bg-black/5 dark:bg-white/5 shadow-sm relative cursor-pointer hover:scale-105 transition-all duration-150"
                      title={`点击在提示词插入 @图${idx + 1} · 长按可拖动排序或打开操作菜单`}
                    >
                      <img
                        src={img.dataUrl}
                        alt={`图${idx + 1}`}
                        className="w-full h-full object-cover pointer-events-none"
                        referrerPolicy="no-referrer"
                      />
                      <div className="absolute bottom-1 left-1 min-w-4 rounded-full bg-black/80 px-1 text-white flex items-center justify-center text-caption font-mono font-bold shadow-xs">
                        图{idx + 1}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        removeInputImage(idx)
                      }}
                      className={`absolute top-0.5 right-0.5 z-10 w-4 h-4 rounded-full bg-black/85 text-white hover:bg-red-600 flex items-center justify-center transition-opacity cursor-pointer shadow-xs text-caption ${
                        isTouchDevice ? 'opacity-95' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                      }`}
                      title="移除该参考图"
                    >
                      ×
                    </button>
                  </div>
                ))}
                <label
                  htmlFor="home-prompt-ref-upload"
                  className="h-12 w-12 sm:h-[52px] sm:w-[52px] rounded-xl border border-dashed border-black/20 dark:border-white/20 hover:border-black/40 dark:hover:border-white/40 bg-black/[0.02] dark:bg-white/[0.02] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] flex flex-col items-center justify-center gap-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition cursor-pointer shrink-0"
                  title="继续添加参考图"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span className="text-caption">添加</span>
                </label>
              </div>
              {refContextMenu && createPortal(
                <div
                  data-ref-context-menu
                  className="fixed z-[9999] w-40 rounded-xl border border-black/10 bg-white/98 p-1 text-caption shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#1a1d28]/98"
                  style={{
                    left: Math.max(8, Math.min(refContextMenu.x - 40, window.innerWidth - 170)),
                    top: Math.max(8, Math.min(refContextMenu.y + 12, window.innerHeight - 230)),
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation() }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const tagNum = refContextMenu.index + 1
                      setRefContextMenu(null)
                      insertImageTag(tagNum)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{`插入 @图${refContextMenu.index + 1}`}</span>
                  </button>
                  {refContextMenu.index > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const fromIdx = refContextMenu.index
                        setRefContextMenu(null)
                        moveInputImage(fromIdx, 0)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                      <span>置顶设为图1</span>
                    </button>
                  )}
                  {refContextMenu.index > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const fromIdx = refContextMenu.index
                        setRefContextMenu(null)
                        moveInputImage(fromIdx, fromIdx - 1)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                    >
                      <ArrowRight className="w-3.5 h-3.5 rotate-180" />
                      <span>前移一位</span>
                    </button>
                  )}
                  {refContextMenu.index < inputImages.length - 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const fromIdx = refContextMenu.index
                        setRefContextMenu(null)
                        moveInputImage(fromIdx, fromIdx + 1)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                      <span>后移一位</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const targetIdx = refContextMenu.index
                      setRefContextMenu(null)
                      removeInputImage(targetIdx)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>移除该参考图</span>
                  </button>
                  {inputImages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setRefContextMenu(null)
                        clearInputImages()
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>清空全部参考图</span>
                    </button>
                  )}
                </div>,
                document.body,
              )}
            </div>
          )}

          {(activeSkill || preOptimizedPrompt !== null || hasAnyDraftInput) && (
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {activeSkill && (
                  <span className="siluna-island-expand inline-flex max-w-[220px] items-center gap-1 rounded-full bg-black/[0.06] py-0.5 pl-2 pr-1 text-caption text-slate-600 dark:bg-white/[0.09] dark:text-slate-300">
                    <button
                      type="button"
                      onClick={() => setShowSkillPicker(true)}
                      className="inline-flex min-w-0 items-center gap-1 rounded-full pr-0.5 transition hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      title="点击调整技能参数"
                      aria-label={`编辑技能：${activeSkill.name}`}
                    >
                      <Sparkles className="h-3 w-3 shrink-0 opacity-70" />
                      <span className="truncate font-medium">{activeSkill.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveSkillChip}
                      className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/15"
                      title="移除技能（保留输入文字）"
                      aria-label="移除技能"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
                {preOptimizedPrompt !== null && (
                  <button
                    type="button"
                    data-skill-restore-btn
                    onClick={handleRestoreOptimizedPrompt}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 text-caption font-medium text-amber-800 transition hover:bg-amber-500/25 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25 cursor-pointer"
                    title="还原优化前的提示词"
                    aria-label="还原优化前的提示词"
                  >
                    <RotateCcw className="h-3 w-3 stroke-[2]" />
                    <span>还原</span>
                  </button>
                )}
              </div>
              {hasAnyDraftInput && (
                <button
                  type="button"
                  data-clear-all-input
                  onClick={handleClearAllInput}
                  className="ml-auto flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-caption text-rose-500 transition hover:bg-rose-500/10 hover:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-500/15"
                  title="一键清空当前提示词、参考图与选定技能"
                  aria-label="一键清空"
                >
                  <Trash2 className="h-3.5 w-3.5 stroke-[1.9]" />
                  <span className="text-[11px]">清空</span>
                </button>
              )}
            </div>
          )}

          <div className="relative">
            {atMenuOpen && atOptions.length > 0 && (
              <div
                ref={atMenuRef}
                className="absolute bottom-full left-0 z-50 mb-1 w-56 overflow-hidden rounded-xl border border-black/[0.08] bg-white/95 p-1 shadow-xl backdrop-blur-xl dark:border-white/[0.1] dark:bg-[#1c1e29]/95"
              >
                <div className="px-2 pb-1 pt-0.5 text-caption text-slate-400">选择参考图</div>
                <div className="max-h-52 overflow-y-auto">
                  {atOptions.map((ref, optionIndex) => (
                    <button
                      key={ref.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        insertImageTag(ref.tagNumber, true)
                      }}
                      onMouseEnter={() => setAtMenuIndex(optionIndex)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-body-sm transition ${
                        optionIndex === atMenuIndex
                          ? 'bg-black/[0.06] text-slate-900 dark:bg-white/[0.1] dark:text-white'
                          : 'text-slate-600 hover:bg-black/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <img src={ref.dataUrl} alt="" className="h-6 w-6 rounded object-cover" referrerPolicy="no-referrer" />
                      <span className="min-w-0 flex-1 truncate font-medium">@图{ref.tagNumber}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {showMentionOverlay && (
              <PromptMentionOverlay
                prompt={prompt}
                scrollTop={promptScrollTop}
                className="p-1 text-[14px] sm:text-[15px] leading-[22px] text-slate-900 dark:text-slate-100"
              />
            )}
            <textarea
              ref={textareaRef}
              value={prompt}
              maxLength={MAX_PROMPT_LENGTH}
              onCompositionStart={() => {
                isComposingRef.current = true
                setIsComposing(true)
              }}
              onCompositionEnd={(event) => {
                isComposingRef.current = false
                setIsComposing(false)
                setPromptScrollTop(event.currentTarget.scrollTop)
              }}
              onChange={(event) => {
                const rawVal = event.target.value
                if (/(?:siluna(?:-workbench)?:\/\/|\/open\/?\?[^\s]*prompt=)/i.test(rawVal)) {
                  const parsed = parseGenerateDeepLink(rawVal)
                  if (parsed) {
                    if (activeSkillId) clearSkillChip()
                    const unpacked = clampPrompt(parsed.prompt)
                    setPrompt(unpacked)
                    if (parsed.size || parsed.model || parsed.quality) {
                      const resolvedDimension = normalizeDeepLinkDimension(parsed.size)
                      const resolvedQuality = normalizeDeepLinkQuality(parsed.quality)
                      onParamsChange({
                        ...params,
                        ...(resolvedDimension ? { dimension: resolvedDimension } : {}),
                        ...(resolvedQuality ? { quality: resolvedQuality } : {}),
                        ...(parsed.model ? { model: parsed.model } : {}),
                      })
                    }
                    useStore.getState().showToast('已解析外部 AI 联动提示词', 'success')
                    refreshAtMenu(unpacked, unpacked.length)
                    return
                  }
                }
                const next = clampPrompt(rawVal)
                setPrompt(next)
                setPromptScrollTop(event.currentTarget.scrollTop)
                refreshAtMenu(next, event.target.selectionStart ?? next.length)
              }}
              onScroll={(event) => setPromptScrollTop(event.currentTarget.scrollTop)}
              onFocus={() => setFocused(true)}
              onBlur={() => {
                setFocused(false)
                isComposingRef.current = false
                setIsComposing(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (isComposingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
                  return
                }
                if (atMenuOpen && atOptions.length > 0) {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    setAtMenuIndex((idx) => (idx + 1) % atOptions.length)
                    return
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    setAtMenuIndex((idx) => (idx - 1 + atOptions.length) % atOptions.length)
                    return
                  }
                  if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
                    event.preventDefault()
                    const option = atOptions[atMenuIndex] ?? atOptions[0]
                    if (option) insertImageTag(option.tagNumber, true)
                    return
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    setAtMenuOpen(false)
                    setAtMenuIndex(0)
                    return
                  }
                }
                if (event.key === 'Enter') {
                  if (enterSubmit ? !event.shiftKey : (event.metaKey || event.ctrlKey)) {
                    event.preventDefault()
                    submit()
                  }
                }
              }}
              rows={viewportLayout.keyboardOpen && viewportLayout.isPhone ? 2 : 3}
              placeholder="描述你想要的画面，例如：清晨的玻璃中庭，斜射天光，极简建筑摄影，8K 细节…"
              className={`relative z-10 w-full resize-none overflow-y-auto border-none bg-transparent p-1 text-[14px] sm:text-[15px] leading-[22px] caret-slate-900 outline-none placeholder-slate-400 no-scrollbar dark:caret-slate-100 ${
                showMentionOverlay ? 'text-transparent' : 'text-slate-900 dark:text-slate-100'
              }`}
              autoFocus={!isTouchDevice}
            />
          </div>

          <div className="flex flex-col gap-2 border-t border-black/[0.04] pt-2.5 dark:border-white/[0.05] sm:flex-row sm:items-center sm:gap-2">
            <div
              ref={homeParamsScrollRef}
              className="flex min-w-0 w-full items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-1 sm:gap-2"
            >
              <div className="relative shrink-0">
                <button
                  ref={modelRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'model' ? null : 'model')}
                  title={params.model}
                  className="flex h-7 sm:h-8 max-w-[122px] sm:max-w-none sm:w-[156px] items-center justify-center gap-1 rounded-full bg-black/[0.04] px-2.5 sm:px-3 text-caption sm:text-body-sm font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span
                    data-compact-label={formatCompactModelName(params.model)}
                    className="w-full truncate text-center font-sans font-semibold tracking-tight after:content-[attr(data-compact-label)]"
                  >
                    <span className="sr-only">{params.model}</span>
                  </span>
                </button>
                <PopMenu
                  open={activeMenu === 'model'}
                  anchorRef={modelRef}
                  width={268}
                  onClose={() => {
                    setActiveMenu(null)
                    setModelSearchQuery('')
                  }}
                >
                  {settings.profiles.length > 0 && (
                    <div
                      className="mb-1.5 border-b border-black/[0.06] px-1.5 pb-2 pt-1 dark:border-white/[0.08]"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                        <span>API 渠道切换</span>
                        <span className="font-mono">{settings.profiles.length} 个渠道</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {settings.profiles.map((profile) => {
                          const isCurrentProfile = profile.id === getActiveApiProfile(settings).id
                          return (
                            <button
                              key={profile.id}
                              type="button"
                              data-model-profile-id={profile.id}
                              onClick={() => {
                                const firstModel = splitModelList(profile.model)[0] || profile.model
                                setSettings({ activeProfileId: profile.id })
                                if (firstModel) {
                                  onParamsChange({ ...params, model: firstModel })
                                }
                              }}
                              className={`max-w-[120px] truncate rounded-full px-2 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                                isCurrentProfile
                                  ? 'bg-black text-white dark:bg-white dark:text-black'
                                  : 'bg-black/[0.05] text-slate-600 hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-slate-300'
                              }`}
                              title={profile.name}
                            >
                              {profile.name}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                  {modelOptions.length > 5 && (
                    <div className="mb-1 px-1" onPointerDown={(e) => e.stopPropagation()}>
                      <input
                        type="text"
                        value={modelSearchQuery}
                        onChange={(e) => setModelSearchQuery(e.target.value)}
                        placeholder="搜索模型名称…"
                        className="h-7 w-full rounded-md border border-black/10 bg-black/[0.03] px-2 text-caption text-slate-800 outline-none focus:border-black/30 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-100"
                      />
                    </div>
                  )}
                  {modelOptions
                    .filter((item) => {
                      const q = modelSearchQuery.trim().toLowerCase()
                      if (!q) return true
                      return item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q)
                    })
                    .map((item) => {
                      const compact = formatCompactModelName(item.label)
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={item.label}
                          onClick={() => {
                            onParamsChange({ ...params, model: item.id })
                            setActiveMenu(null)
                            setModelSearchQuery('')
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-caption transition ${
                            params.model === item.id
                              ? 'bg-black/[0.08] font-medium text-slate-900 dark:bg-white/[0.12] dark:text-white'
                              : 'text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold">{compact}</div>
                            {compact !== item.label && (
                              <div className="truncate font-mono text-micro text-slate-400 dark:text-slate-500">
                                {item.label}
                              </div>
                            )}
                          </div>
                          {params.model === item.id && <Check className="h-3 w-3 shrink-0 stroke-[2.4]" />}
                        </button>
                      )
                    })}
                  <button
                    type="button"
                    data-manage-models-btn
                    onClick={() => {
                      setActiveMenu(null)
                      setModelSearchQuery('')
                      useStore.getState().setShowSettings(true, 'api')
                    }}
                    className="mt-1 w-full rounded-md border-t border-black/5 px-2 py-1.5 text-left text-caption text-slate-500 transition hover:bg-black/5 dark:border-white/10 dark:text-slate-400 dark:hover:bg-white/10 cursor-pointer"
                  >
                    管理模型列表 / 渠道…
                  </button>
                </PopMenu>
              </div>

              <div className="relative shrink-0">
                <button
                  ref={sizeRef}
                  type="button"
                  onClick={() => {
                    if (viewportLayout.isPhone) {
                      setActiveMenu(null)
                      setShowSizePicker(true)
                      return
                    }
                    setActiveMenu(activeMenu === 'size' ? null : 'size')
                  }}
                  className="flex h-7 sm:h-8 min-w-[74px] sm:min-w-[96px] items-center justify-center gap-1 rounded-full bg-black/[0.04] px-2.5 sm:px-3 text-caption sm:text-body-sm font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="shrink-0 text-slate-400">尺寸</span>
                  <span className="truncate font-sans font-semibold tracking-tight">
                    {sizeLabel}
                    {params.dpi && params.dpi !== 'auto' ? ` · ${params.dpi}DPI` : ''}
                  </span>
                </button>
                <PopMenu open={activeMenu === 'size'} anchorRef={sizeRef} width={212} onClose={() => setActiveMenu(null)}>
                  {sizeOptions.map((item) => (
                    <button
                      key={item.res}
                      type="button"
                      onClick={() => {
                        skillPrevDimensionRef.current = null
                        onParamsChange({ ...params, dimension: item.res })
                        setActiveMenu(null)
                      }}
                      className={`w-full rounded-md px-2 py-1 text-left text-caption transition ${
                        params.dimension === item.res
                          ? 'bg-black/[0.08] font-medium text-slate-900 dark:bg-white/[0.12] dark:text-white'
                          : 'text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                  <div
                    className="mt-1 border-t border-black/5 px-2 pt-1.5 pb-1 dark:border-white/10"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                      <span>分辨率 (DPI)</span>
                      <span>{(params.dpi ?? 'auto') === 'auto' ? '默认自动' : `${params.dpi} DPI`}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {PRESET_DPI_OPTIONS.slice(0, 6).map((dpiOpt) => {
                        const isSelected = (params.dpi ?? 'auto') === dpiOpt.value
                        return (
                          <button
                            key={String(dpiOpt.value)}
                            type="button"
                            data-dpi-option={String(dpiOpt.value)}
                            onClick={() => onParamsChange({ ...params, dpi: dpiOpt.value })}
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                              isSelected
                                ? 'bg-black text-white dark:bg-white dark:text-black'
                                : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-300'
                            }`}
                          >
                            {dpiOpt.value === 'auto' ? '自动' : `${dpiOpt.value}`}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMenu(null)
                      setShowSizePicker(true)
                    }}
                    className="mt-0.5 w-full rounded-md border-t border-black/5 px-2 py-1 text-left text-caption text-slate-500 transition hover:bg-black/5 dark:border-white/10 dark:text-slate-400 dark:hover:bg-white/10 cursor-pointer"
                  >
                    更多尺寸 / 比例 / DPI…
                  </button>
                </PopMenu>
              </div>

              <div className="relative shrink-0">
                <button
                  ref={countRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'count' ? null : 'count')}
                  className="flex h-7 sm:h-8 min-w-[64px] sm:min-w-[92px] items-center justify-center gap-1 rounded-full bg-black/[0.04] px-2.5 sm:px-3 text-caption sm:text-body-sm font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="shrink-0 text-slate-400">数量</span>
                  <span className="font-semibold">{params.count}</span>
                  {params.subtaskLock && (
                    <span
                      data-count-subtask-badge
                      className="rounded-full bg-black/10 px-1.5 py-0.2 text-[10px] font-semibold text-slate-800 dark:bg-white/15 dark:text-slate-100"
                    >
                      子任务
                    </span>
                  )}
                </button>
                <PopMenu open={activeMenu === 'count'} anchorRef={countRef} width={200} onClose={() => setActiveMenu(null)}>
                  <div className="space-y-2 p-1.5" onPointerDown={(e) => e.stopPropagation()}>
                    <div>
                      <div className="text-caption font-semibold text-slate-800 dark:text-slate-100">
                        并发生成数量
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        输入本次生成张数 (1–50)
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={50}
                        step={1}
                        inputMode="numeric"
                        data-count-input
                        aria-label="自定义并发生成数量"
                        value={countInputText}
                        onChange={(e) => {
                          const raw = e.target.value
                          setCountInputText(raw)
                          const parsed = Number.parseInt(raw, 10)
                          if (Number.isFinite(parsed) && parsed >= 1) {
                            const clamped = Math.max(1, Math.min(50, parsed))
                            onParamsChange({ ...params, count: clamped })
                          }
                        }}
                        onBlur={() => {
                          const parsed = Number.parseInt(countInputText, 10)
                          const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(50, parsed)) : Math.max(1, params.count || 1)
                          setCountInputText(String(clamped))
                          if (clamped !== params.count) {
                            onParamsChange({ ...params, count: clamped })
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            const parsed = Number.parseInt(countInputText, 10)
                            const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(50, parsed)) : Math.max(1, params.count || 1)
                            setCountInputText(String(clamped))
                            onParamsChange({ ...params, count: clamped })
                            setActiveMenu(null)
                          }
                        }}
                        className="h-8 w-full rounded-lg border border-black/15 bg-white px-2.5 text-center font-mono text-caption font-bold text-slate-900 outline-none focus:border-black dark:border-white/15 dark:bg-black/30 dark:text-white dark:focus:border-white"
                      />
                      <span className="shrink-0 text-caption font-medium text-slate-500 dark:text-slate-400">张</span>
                    </div>
                  </div>
                </PopMenu>
              </div>

              <div className="relative shrink-0">
                <button
                  ref={formatRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'format' ? null : 'format')}
                  className="flex h-7 sm:h-8 min-w-[70px] sm:w-[92px] items-center justify-center gap-1 rounded-full bg-black/[0.04] px-2.5 sm:px-3 text-caption sm:text-body-sm font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="shrink-0 text-slate-400">格式</span>
                  <span className="truncate font-mono">{params.format}</span>
                </button>
                <PopMenu open={activeMenu === 'format'} anchorRef={formatRef} width={212} onClose={() => setActiveMenu(null)}>
                  {STUDIO_FORMATS.map((format) => (
                    <button
                      key={format}
                      type="button"
                      onClick={() => {
                        onParamsChange({ ...params, format })
                        setActiveMenu(null)
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-caption transition ${
                        params.format === format
                          ? 'bg-black/[0.08] font-medium text-slate-900 dark:bg-white/[0.12] dark:text-white'
                          : 'text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10'
                      }`}
                    >
                      <span className="font-mono">{format}</span>
                      {params.format === format ? <Check className="h-3 w-3" /> : null}
                    </button>
                  ))}
                  {(params.format === 'PNG' || params.format === 'WebP') && (
                    <div
                      className="mt-1 border-t border-black/[0.06] px-2 pt-2 pb-1 dark:border-white/[0.08]"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-caption font-medium text-slate-600 dark:text-slate-300">透明底通道</span>
                        <button
                          type="button"
                          data-format-transparent-toggle
                          onClick={() => onParamsChange({ ...params, transparent: !params.transparent })}
                          className={`rounded-md px-2 py-0.5 text-micro font-semibold transition cursor-pointer ${
                            params.transparent
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'bg-black/[0.05] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300'
                          }`}
                        >
                          {params.transparent ? '已开启' : '未开启'}
                        </button>
                      </div>
                    </div>
                  )}
                  {(params.format === 'GIF' || params.format === 'SVG') && (
                    <p className="px-2 pb-1 pt-1.5 text-caption leading-relaxed text-slate-400">
                      {params.format === 'GIF' ? '本地转换；GIF 最长边上限 2048px，超出等比缩小。' : '本地转换；SVG 内嵌位图。'}
                    </p>
                  )}
                </PopMenu>
              </div>

              <div className="relative shrink-0">
                <button
                  ref={qualityRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'quality' ? null : 'quality')}
                  className="flex h-7 sm:h-8 min-w-[74px] sm:w-[96px] items-center justify-center gap-1 rounded-full bg-black/[0.04] px-2.5 sm:px-3 text-caption sm:text-body-sm font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="shrink-0 text-slate-400">质量</span>
                  <span className="truncate font-mono">{params.quality}</span>
                </button>
                <PopMenu open={activeMenu === 'quality'} anchorRef={qualityRef} width={112} onClose={() => setActiveMenu(null)}>
                  {QUALITY_OPTIONS.map((quality) => (
                    <button
                      key={quality}
                      type="button"
                      onClick={() => {
                        onParamsChange({ ...params, quality })
                        setActiveMenu(null)
                      }}
                      className={`w-full rounded-md px-2 py-1 text-left text-caption font-mono transition ${
                        params.quality === quality
                          ? 'bg-black/[0.08] font-medium text-slate-900 dark:bg-white/[0.12] dark:text-white'
                          : 'text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10'
                      }`}
                    >
                      {quality}
                    </button>
                  ))}
                </PopMenu>
              </div>

              {(params.format === 'PNG' || params.format === 'WebP') && (
                <div className="relative shrink-0">
                  <button
                    ref={transparentRef}
                    type="button"
                    data-transparent-capsule
                    onClick={() => {
                      if (!params.transparent) {
                        onParamsChange({ ...params, transparent: true })
                        setActiveMenu('transparent')
                      } else {
                        setActiveMenu(activeMenu === 'transparent' ? null : 'transparent')
                      }
                    }}
                    aria-pressed={Boolean(params.transparent)}
                    className={`flex h-8 w-[84px] shrink-0 items-center justify-center gap-1 rounded-full px-3 text-body-sm font-medium transition ${
                      params.transparent
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]'
                    }`}
                    title="透明背景输出与画布预览衬底设置"
                  >
                    <span>透明底</span>
                  </button>
                  <PopMenu
                    open={activeMenu === 'transparent'}
                    anchorRef={transparentRef}
                    width={240}
                    onClose={() => setActiveMenu(null)}
                  >
                    <div
                      data-transparent-popover
                      className="space-y-2.5 p-1.5 text-caption"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-800 dark:text-slate-100">启用透明底输出</div>
                          <div className="text-[11px] text-slate-400">输出带 Alpha 通道的透明图像</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          data-transparent-output-switch
                          aria-checked={Boolean(params.transparent)}
                          onClick={() => onParamsChange({ ...params, transparent: !params.transparent })}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                            params.transparent ? 'bg-black dark:bg-white' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span
                            className={`h-4 w-4 rounded-full bg-white transition-transform dark:bg-slate-950 ${
                              params.transparent ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="space-y-1 border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
                        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          画布预览衬底
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {([
                            { id: 'transparent', label: '透底直显' },
                            { id: 'checkerboard', label: '棋盘格' },
                            { id: 'dark', label: '深色底' },
                          ] as const).map((item) => {
                            const activeBackdrop = (settings.transparentPreviewBackdrop ?? 'transparent') === item.id
                            return (
                              <button
                                key={item.id}
                                type="button"
                                data-transparent-backdrop-option={item.id}
                                onClick={() => setSettings({ transparentPreviewBackdrop: item.id })}
                                className={`rounded-lg py-1 text-micro font-medium transition cursor-pointer ${
                                  activeBackdrop
                                    ? 'bg-black text-white dark:bg-white dark:text-black'
                                    : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-300'
                                }`}
                              >
                                {item.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      <div className="space-y-1 border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
                        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          去背抠图引擎
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {([
                            { id: 'local', label: '智能本地去背' },
                            { id: 'api', label: 'API 原生直出' },
                          ] as const).map((item) => {
                            const activeProfile = getActiveApiProfile(settings)
                            const isSelected = activeProfile.transparentBackgroundMethod === item.id
                            return (
                              <button
                                key={item.id}
                                type="button"
                                data-transparent-method-option={item.id}
                                onClick={() => {
                                  const nextProfiles = settings.profiles.map((p) =>
                                    p.id === activeProfile.id ? { ...p, transparentBackgroundMethod: item.id } : p,
                                  )
                                  setSettings({ profiles: nextProfiles })
                                }}
                                className={`rounded-lg py-1 text-micro font-medium transition cursor-pointer ${
                                  isSelected
                                    ? 'bg-black text-white dark:bg-white dark:text-black'
                                    : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-300'
                                }`}
                              >
                                {item.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  </PopMenu>
                </div>
              )}
            </div>

            <div className="flex w-full flex-nowrap items-center justify-between gap-1.5 sm:w-auto sm:shrink-0 sm:justify-end sm:gap-2">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="home-prompt-ref-upload"
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      fileInputRef.current?.click()
                    }
                  }}
                  className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-black/[0.04] text-caption text-slate-600 transition hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.12]"
                  title="添加本地参考图（同步加入画布并随提示词发送）"
                  aria-label="添加本地参考图"
                >
                  <Plus className="h-4 w-4 stroke-[2]" />
                </label>

                <button
                  ref={skillEntryBtnRef}
                  type="button"
                  data-skill-entry-btn
                  data-highlighted={skillEntryGuideHighlight ? 'true' : 'false'}
                  onClick={() => {
                    setSkillEntryGuideHighlight(false)
                    setShowSkillPicker(true)
                  }}
                  className={`flex h-8 sm:h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-caption transition cursor-pointer sm:px-3 ${
                    skillEntryGuideHighlight
                      ? 'border-2 border-amber-500 bg-amber-500/20 font-bold text-amber-950 ring-4 ring-amber-500/30 dark:border-amber-400 dark:bg-amber-500/25 dark:text-amber-200 dark:ring-amber-400/25'
                      : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.12]'
                  }`}
                  title="选用技能"
                  aria-label="选用技能"
                >
                  <Sparkles className="h-3.5 w-3.5 stroke-[1.8]" />
                  <span>选用技能</span>
                </button>

                <div className="relative shrink-0">
                  <button
                    ref={aiOptimizeBtnRef}
                    type="button"
                    data-skill-optimize-btn
                    disabled={optimizingPrompt}
                    onClick={() => {
                      setActiveMenu(activeMenu === 'aiOptimize' ? null : 'aiOptimize')
                    }}
                    className={`inline-flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-[6px] border-[1.5px] px-1.5 font-mono text-[11px] font-bold leading-none tracking-tight transition disabled:opacity-35 cursor-pointer ${
                      activeMenu === 'aiOptimize'
                        ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                        : 'border-slate-500/75 bg-black/[0.02] text-slate-700 hover:border-slate-800 hover:bg-black/[0.06] dark:border-slate-300/75 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:border-white dark:hover:bg-white/[0.1]'
                    }`}
                    title="选择技能 AI 一键优化提示词"
                    aria-label="选择技能 AI 一键优化提示词"
                  >
                    AI
                  </button>

                  <PopMenu
                    open={activeMenu === 'aiOptimize'}
                    anchorRef={aiOptimizeBtnRef}
                    width={248}
                    onClose={() => {
                      setActiveMenu(null)
                      setAiSkillSearch('')
                    }}
                  >
                    <div
                      data-ai-optimize-menu
                      className="space-y-1.5 p-1"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between px-1.5 pt-0.5">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          选择技能 AI 优化提示词
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {skillCatalog.length} 个技能
                        </span>
                      </div>

                      <button
                        type="button"
                        data-ai-optimize-smart
                        onClick={() => {
                          setActiveMenu(null)
                          setAiSkillSearch('')
                          void handleSkillOptimizePrompt(null)
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg bg-black px-2.5 py-1.5 text-left text-caption font-semibold text-white transition hover:opacity-90 dark:bg-white dark:text-black cursor-pointer"
                      >
                        <span className="truncate">⚡ 智能匹配技能一键优化</span>
                      </button>

                      {activeSkill && (
                        <button
                          type="button"
                          data-ai-optimize-current
                          onClick={() => {
                            setActiveMenu(null)
                            setAiSkillSearch('')
                            void handleSkillOptimizePrompt(activeSkill.registryId)
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-black/10 bg-black/[0.04] px-2.5 py-1.5 text-left text-caption font-semibold text-slate-800 transition hover:bg-black/[0.08] dark:border-white/15 dark:bg-white/[0.08] dark:text-slate-100 dark:hover:bg-white/[0.14] cursor-pointer"
                        >
                          <span className="truncate">✨ 用当前「{activeSkill.name}」优化</span>
                        </button>
                      )}

                      <div className="pt-0.5">
                        <input
                          type="text"
                          data-ai-optimize-search
                          value={aiSkillSearch}
                          onChange={(e) => setAiSkillSearch(e.target.value)}
                          placeholder="搜索指定技能直接优化…"
                          className="h-7 w-full rounded-lg border border-black/10 bg-black/[0.03] px-2.5 text-caption text-slate-800 outline-none placeholder:text-slate-400 focus:border-black/25 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-100 dark:focus:border-white/25"
                        />
                      </div>

                      <div className="max-h-40 space-y-0.5 overflow-y-auto overscroll-y-contain touch-pan-y no-scrollbar pt-0.5">
                        {filteredAiSkills.map((item) => {
                          const isCurrent = activeSkill?.registryId === item.registryId
                          return (
                            <button
                              key={item.registryId}
                              type="button"
                              data-ai-optimize-skill={item.registryId}
                              onClick={() => {
                                setActiveMenu(null)
                                setAiSkillSearch('')
                                void handleSkillOptimizePrompt(item.registryId)
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-caption transition cursor-pointer ${
                                isCurrent
                                  ? 'bg-black/[0.08] font-semibold text-slate-900 dark:bg-white/[0.12] dark:text-white'
                                  : 'text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08]'
                              }`}
                            >
                              <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                              {isCurrent && <Check className="h-3 w-3 shrink-0 stroke-[2.2]" />}
                            </button>
                          )
                        })}
                        {filteredAiSkills.length === 0 && (
                          <div className="py-3 text-center text-micro text-slate-400">
                            未找到匹配的技能
                          </div>
                        )}
                      </div>
                    </div>
                  </PopMenu>
                </div>
              </div>

              <button
                type="button"
                onClick={() => submit()}
                disabled={!canGenerate}
                className="flex h-8 sm:h-9 shrink-0 items-center gap-1.5 rounded-full bg-black px-3.5 text-[12px] font-medium text-white shadow-sm transition hover:opacity-90 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-25 dark:bg-white dark:text-black sm:px-5"
              >
              {isGenerating ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white dark:border-black/30 dark:border-t-black" />
                  <span>生成中…</span>
                </>
              ) : (
                <>
                  <span>立即生成</span>
                  <ArrowUp className="h-3.5 w-3.5" />
                </>
              )}
            </button>
            </div>
          </div>

          {skillEntryGuideHighlight && (
            <div
              data-skill-entry-highlight-callout
              className="mt-1 rounded-2xl border-2 border-amber-500 bg-amber-500/[0.12] px-4 py-3 text-caption shadow-sm dark:border-amber-400 dark:bg-amber-500/[0.18]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-amber-950 dark:text-amber-200">
                  <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-300 shrink-0" />
                  <span>已高亮输入框下方的「✦ 选用技能」入口</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-open-skill-from-highlight
                    onClick={() => {
                      setSkillEntryGuideHighlight(false)
                      setShowSkillPicker(true)
                    }}
                    className="h-7 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-micro font-bold transition cursor-pointer"
                  >
                    立即打开选用技能 →
                  </button>
                  <button
                    type="button"
                    data-dismiss-skill-highlight
                    onClick={() => setSkillEntryGuideHighlight(false)}
                    className="h-7 px-2.5 rounded-lg border border-amber-600/30 text-micro font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-500/15 transition cursor-pointer"
                  >
                    我知道了
                  </button>
                </div>
              </div>
              <p className="mt-1 text-micro leading-relaxed text-amber-900/90 dark:text-amber-100/90">
                点击输入框右下角的琥珀色高亮按钮「✦ 选用技能」，即可从 27 个内置专业生图模板中选填参数；也可直接在输入框输入提示词或用 <code className="font-mono">@图1</code> 引用参考图。
              </p>
            </div>
          )}
        </div>
      </div>

      <BeginnerGuideModal
        isOpen={isGuideModalVisible}
        onClose={closeGuideModal}
        onFillDemoPrompt={() => {
          setPrompt('清晨阳光穿过玻璃花房，丁达尔光束，极简建筑摄影，8K 细腻光影')
          textareaRef.current?.focus()
        }}
      />

      {showSizePicker && (
        <SizePickerModal
          currentSize={params.dimension}
          currentDpi={params.dpi ?? 'auto'}
          onSelect={(size) => {
            skillPrevDimensionRef.current = null
            onParamsChange({ ...params, dimension: size })
          }}
          onSelectDpi={(dpi) => {
            onParamsChange({ ...params, dpi })
          }}
          onSelectRatioOrSize={({ size, dpi }) => {
            skillPrevDimensionRef.current = null
            onParamsChange({ ...params, dimension: size, dpi })
          }}
          onClose={() => setShowSizePicker(false)}
        />
      )}

      {showSkillPicker && (
        <SkillPickerModal
          onClose={() => setShowSkillPicker(false)}
          onApply={(skill, values) => { void applySkill(skill, values) }}
          onApplyAndGenerate={(skill, values) => {
            void applySkill(skill, values).then((nextParams) => onGenerate(prompt.trim(), nextParams))
          }}
          activeSkillId={activeSkillId}
          initialValues={skillSlotValues}
        />
      )}
    </div>
  )
}
