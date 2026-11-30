import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowRight, ArrowUp, BookOpen, BookmarkPlus, Check, CheckCircle2, ChevronDown, ChevronUp, KeyRound, Plus, Sparkles, Trash2, Wallet, X } from 'lucide-react'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
import type { GenerationParams } from '../types'
import type { Skill, SkillSlotValue } from '../../types'
import { useStore } from '../../store'
import { isImageModelConfigured } from '../../lib/apiProfiles'
import { Menu as PopMenu } from '../../ui'
import SizePickerModal from '../../components/SizePickerModal'
import { getAtImageQuery, imageMentionMatches } from '../../lib/promptImageMentions'
import { loadBuiltinSkills, resolveSkillParamPatch, skillSlotImageIds } from '../../lib/capabilitySkills'
import { useCapabilitySkillStore } from '../../lib/capabilitySkillStore'
import { useSkillStore } from '../../lib/skillStore'
import { buildRegisteredSkillCatalog, resolveRegisteredSkill } from '../../lib/skillRegistry'
import { ensureImageCached } from '../../lib/imageCache'
import { addInputImageFile } from '../../lib/canvasImageInput'
import { normalizeDeepLinkDimension, normalizeDeepLinkQuality, parseGenerateDeepLink } from '../../lib/importLink'
import { clampPrompt, MAX_PROMPT_LENGTH } from '../../lib/promptLimits'
import { useWorkspaceStore } from '../../lib/workspaceStore'
import { STUDIO_FORMATS } from '../constants'
import { PromptMentionOverlay } from './PromptMentionOverlay'
import { SkillPickerModal } from './SkillPickerModal'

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
}

const QUALITY_OPTIONS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** 首页灵感中心：中央输入岛 + 模型/尺寸/数量/格式/质量 + 技能入口 */
export function HomeHubView({
  modelOptions,
  params,
  sizeOptions,
  countOptions,
  onParamsChange,
  onGenerate,
  onAddReferenceFile,
  onSaveAsSkill,
  isGenerating,
}: HomeHubViewProps) {
  const prompt = useStore((s) => s.prompt)
  const setPrompt = useStore((s) => s.setPrompt)
  const enterSubmit = useStore((s) => s.settings.enterSubmit)
  const isComposingRef = useRef(false)
  const [focused, setFocused] = useState(false)
  const [promptScrollTop, setPromptScrollTop] = useState(0)
  const [showSkillPicker, setShowSkillPicker] = useState(false)
  const [showSizePicker, setShowSizePicker] = useState(false)
  const [atMenuOpen, setAtMenuOpen] = useState(false)
  const [atMenuIndex, setAtMenuIndex] = useState(0)
  const atMenuRef = useRef<HTMLDivElement>(null)
  const [builtinSkills, setBuiltinSkills] = useState<Skill[]>([])
  const [builtinLoaded, setBuiltinLoaded] = useState(false)
  const [activeMenu, setActiveMenu] = useState<'model' | 'size' | 'count' | 'format' | 'quality' | null>(null)
  const modelRef = useRef<HTMLButtonElement>(null)
  const sizeRef = useRef<HTMLButtonElement>(null)
  const countRef = useRef<HTMLButtonElement>(null)
  const formatRef = useRef<HTMLButtonElement>(null)
  const qualityRef = useRef<HTMLButtonElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const inputImages = useStore((s) => s.inputImages)
  const removeInputImage = useStore((s) => s.removeInputImage)
  const clearInputImages = useStore((s) => s.clearInputImages)
  const reorderInputImages = useStore((s) => s.reorderInputImages)
  const [draggedRefIndex, setDraggedRefIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)
  const [refContextMenu, setRefContextMenu] = useState<{ x: number; y: number; index: number } | null>(null)
  const refLongPressRef = useRef<{ timer: number | null; startX: number; startY: number; triggered: boolean }>({
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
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
  const activeSkill = resolveRegisteredSkill(buildRegisteredSkillCatalog({
    promptSkills,
    capabilitySkills: mineSkills,
    builtinSkills,
    overrides: skillOverrides,
  }), activeSkillId)
  const customAppName = useStore((s) => s.settings.customAppName?.trim())
  const settings = useStore((s) => s.settings)
  const openModelConfigWithHighlight = useStore((s) => s.openModelConfigWithHighlight)
  const setShowSettings = useStore((s) => s.setShowSettings)
  const tasksCount = useStore((s) => s.tasks.length)
  const isModelConfigured = isImageModelConfigured(settings)
  const [guideCollapsed, setGuideCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('siluna_beginner_guide_collapsed_v1') === '1'
    } catch {
      return false
    }
  })
  const toggleGuideCollapsed = () => {
    setGuideCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem('siluna_beginner_guide_collapsed_v1', next ? '1' : '0')
      } catch {
        // ignore storage error
      }
      return next
    })
  }
  const canGenerate = Boolean(prompt.trim() || activeSkill) && !isGenerating
  const sizeLabel = sizeOptions.find((item) => item.res === params.dimension)?.label ?? params.dimension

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
    if (!canGenerate) return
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

  const applySkill = async (skill: Skill, values: Record<string, SkillSlotValue>) => {
    for (const imageId of skillSlotImageIds(skill, values)) {
      if (useStore.getState().inputImages.some((image) => image.id === imageId)) continue
      const dataUrl = await ensureImageCached(imageId)
      if (dataUrl) useStore.getState().addInputImage({ id: imageId, dataUrl })
    }
    const patch = resolveSkillParamPatch(skill, values)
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
    <div className="relative flex h-full w-full select-none flex-col items-center overflow-y-auto overflow-x-hidden bg-[#f3f4f8] px-4 py-6 sm:px-6 transition-colors dark:bg-[#0c0e14]">
      <div data-home-glow className="pointer-events-none absolute left-1/2 top-1/3 h-[340px] w-[720px] max-w-full -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-tr from-slate-400/[0.07] via-slate-300/[0.04] to-transparent blur-3xl" />

      <div data-home-stage className="relative z-10 my-auto flex w-full max-w-[780px] flex-col items-center gap-5 sm:gap-6">
        <div className="flex flex-col items-center gap-2.5 text-center">
          <h1 className="font-display text-balance bg-gradient-to-br from-slate-950 via-slate-800 to-slate-500 bg-clip-text text-[26px] font-black leading-[1.18] tracking-tight text-transparent drop-shadow-sm dark:from-white dark:via-slate-200 dark:to-slate-500 sm:text-[34px] lg:text-[42px]">
            让每一个画面构想，在此精准呈现
          </h1>
          <p className="max-w-md text-[13.5px] leading-relaxed tracking-wide text-slate-600 dark:text-slate-400 sm:text-[14px]">
            输入一段画面描述，秒级生成高保真图像
          </p>
        </div>

        {!isModelConfigured && (
          <div
            data-unconfigured-model-reminder
            className="flex w-full flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/[0.09] px-4 py-2.5 text-caption text-amber-900 shadow-xs dark:border-amber-400/30 dark:bg-amber-500/[0.12] dark:text-amber-200"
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
          className={`flex w-full flex-col gap-3 sm:gap-4 rounded-[24px] border bg-white p-4 sm:p-6 transition-all duration-200 dark:bg-[#141620] ${
            focused
              ? 'scale-[1.006] border-black/15 shadow-[0_20px_48px_rgba(15,23,42,0.13)] ring-2 ring-black/[0.03] dark:border-white/20 dark:ring-white/[0.04]'
              : 'border-black/[0.05] shadow-[0_10px_30px_-4px_rgba(15,23,42,0.05),0_2px_6px_-1px_rgba(15,23,42,0.02)] dark:border-white/[0.06]'
          }`}
        >
          {inputImages.length > 0 && (
            <div
              data-home-reference-shelf
              className="flex flex-col gap-1.5 rounded-xl border border-black/[0.05] bg-black/[0.02] px-3 py-2 dark:border-white/[0.07] dark:bg-white/[0.03]"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="truncate font-medium">
                  已添加 {inputImages.length} 张参考图 · 点击插入 @图N{inputImages.length > 1 ? '，拖动可调整顺序' : ''}
                </span>
                <button
                  type="button"
                  onClick={clearInputImages}
                  className="shrink-0 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-black/[0.06] hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-200 transition cursor-pointer"
                  title="清空全部参考图"
                >
                  <Trash2 className="w-3 h-3 stroke-[1.5]" />
                  <span>清空</span>
                </button>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5 pb-0.5">
                {inputImages.map((img, idx) => (
                  <div
                    key={img.id}
                    data-ref-index={idx}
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
                      refLongPressRef.current.triggered = false
                      if (e.pointerType === 'touch') {
                        const { clientX, clientY } = e
                        refLongPressRef.current.startX = clientX
                        refLongPressRef.current.startY = clientY
                        refLongPressRef.current.timer = window.setTimeout(() => {
                          refLongPressRef.current.timer = null
                          refLongPressRef.current.triggered = true
                          touchRefDragRef.current.pointerId = -1
                          touchRefDragRef.current.dragging = false
                          setDraggedRefIndex(null)
                          setDragOverIndex(null)
                          setRefContextMenu({ x: clientX, y: clientY, index: idx })
                        }, 450)
                      }
                      if (inputImages.length <= 1) return
                      touchRefDragRef.current = {
                        pointerId: e.pointerId,
                        startX: e.clientX,
                        startY: e.clientY,
                        fromIndex: idx,
                        overIndex: idx,
                        dragging: false,
                        suppressClick: false,
                      }
                      try {
                        e.currentTarget.setPointerCapture?.(e.pointerId)
                      } catch {
                        // ignore in synthetic test environments
                      }
                    }}
                    onPointerMove={(e) => {
                      if (refLongPressRef.current.timer !== null) {
                        if (Math.hypot(e.clientX - refLongPressRef.current.startX, e.clientY - refLongPressRef.current.startY) > 6) {
                          clearRefLongPress()
                        }
                      }
                      const state = touchRefDragRef.current
                      if (state.pointerId !== e.pointerId || state.fromIndex < 0) return
                      const dx = Math.abs(e.clientX - state.startX)
                      const dy = Math.abs(e.clientY - state.startY)
                      if (!state.dragging) {
                        if (dx < 6 || dy > dx) return
                        clearRefLongPress()
                        state.dragging = true
                        setDraggedRefIndex(state.fromIndex)
                        setDragOverIndex(state.fromIndex)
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
                      clearRefLongPress()
                      const state = touchRefDragRef.current
                      if (state.pointerId !== e.pointerId) return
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
                      setRefContextMenu({ x: e.clientX, y: e.clientY, index: idx })
                    }}
                    className={`relative group shrink-0 select-none transition-all duration-150 ${
                      inputImages.length > 1 ? 'touch-none' : ''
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
                      className="w-[52px] h-[52px] rounded-xl overflow-hidden border border-black/15 dark:border-white/20 bg-black/5 dark:bg-white/5 shadow-sm relative cursor-pointer hover:scale-105 transition-all duration-150"
                      title={`点击在提示词插入 @图${idx + 1} · 长按或右键更多操作 · 可左右拖动调整顺序`}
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
                      className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black/85 text-white hover:bg-red-600 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity cursor-pointer shadow-xs text-caption"
                      title="移除该参考图"
                    >
                      ×
                    </button>
                  </div>
                ))}
                <label
                  htmlFor="home-prompt-ref-upload"
                  className="w-[52px] h-[52px] rounded-xl border border-dashed border-black/20 dark:border-white/20 hover:border-black/40 dark:hover:border-white/40 bg-black/[0.02] dark:bg-white/[0.02] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] flex flex-col items-center justify-center gap-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition cursor-pointer shrink-0"
                  title="继续添加参考图"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span className="text-caption">添加</span>
                </label>
              </div>
              {refContextMenu && (
                <div
                  className="fixed z-[9999] w-40 rounded-xl border border-black/10 bg-white/98 p-1 text-caption shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#1a1d28]/98"
                  style={{
                    left: Math.min(refContextMenu.x, window.innerWidth - 170),
                    top: Math.max(8, Math.min(refContextMenu.y - 120, window.innerHeight - 160)),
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
                </div>
              )}
            </div>
          )}

          {activeSkill && (
            <div className="flex px-1">
              <span className="inline-flex max-w-[280px] items-center gap-1 rounded-full bg-black/[0.06] py-0.5 pl-2 pr-1 text-caption text-slate-600 dark:bg-white/[0.09] dark:text-slate-300">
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
                  onClick={clearSkillChip}
                  className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/15"
                  title="移除技能（保留输入文字）"
                  aria-label="移除技能"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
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
            <textarea
              ref={textareaRef}
              value={prompt}
              maxLength={MAX_PROMPT_LENGTH}
              onCompositionStart={() => { isComposingRef.current = true }}
              onCompositionEnd={() => { isComposingRef.current = false }}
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
                refreshAtMenu(next, event.target.selectionStart ?? next.length)
              }}
              onScroll={(event) => setPromptScrollTop(event.currentTarget.scrollTop)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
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
              rows={3}
              placeholder="描述你想要的画面，例如：清晨的玻璃中庭，斜射天光，极简建筑摄影，8K 细节…"
              className="relative w-full resize-none border-none bg-transparent p-1 text-[15px] leading-relaxed text-transparent caret-slate-900 outline-none placeholder-slate-400 no-scrollbar dark:caret-slate-100"
              autoFocus
            />
            <PromptMentionOverlay
              prompt={prompt}
              scrollTop={promptScrollTop}
              className="p-1 text-[15px] leading-relaxed text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-col gap-2.5 border-t border-black/[0.04] pt-3 dark:border-white/[0.05] sm:flex-row sm:items-center sm:gap-2">
            <div className="flex min-w-0 w-full items-center gap-2 overflow-x-auto no-scrollbar sm:flex-1">
              <div className="relative shrink-0">
                <button
                  ref={modelRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'model' ? null : 'model')}
                  className="flex h-7 items-center gap-1 rounded-full bg-black/[0.04] px-2.5 text-caption font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="max-w-[120px] truncate font-mono">{params.model}</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>
                <PopMenu open={activeMenu === 'model'} anchorRef={modelRef} width={220} onClose={() => setActiveMenu(null)}>
                  {modelOptions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onParamsChange({ ...params, model: item.id })
                        setActiveMenu(null)
                      }}
                      className={`w-full rounded-md px-2 py-1 text-left text-caption transition ${
                        params.model === item.id
                          ? 'bg-black/[0.08] font-medium text-slate-900 dark:bg-white/[0.12] dark:text-white'
                          : 'text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </PopMenu>
              </div>

              <div className="relative shrink-0">
                <button
                  ref={sizeRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'size' ? null : 'size')}
                  className="flex h-7 max-w-[240px] items-center gap-1 rounded-full bg-black/[0.04] px-2.5 text-caption font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="truncate font-mono">{sizeLabel}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                </button>
                <PopMenu open={activeMenu === 'size'} anchorRef={sizeRef} width={260} onClose={() => setActiveMenu(null)}>
                  {sizeOptions.map((item) => (
                    <button
                      key={item.res}
                      type="button"
                      onClick={() => {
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
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMenu(null)
                      setShowSizePicker(true)
                    }}
                    className="mt-0.5 w-full rounded-md border-t border-black/5 px-2 py-1 text-left text-caption text-slate-500 transition hover:bg-black/5 dark:border-white/10 dark:text-slate-400 dark:hover:bg-white/10 cursor-pointer"
                  >
                    更多尺寸 / 比例…
                  </button>
                </PopMenu>
              </div>

              <div className="relative shrink-0">
                <button
                  ref={countRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'count' ? null : 'count')}
                  className="flex h-7 items-center gap-1 rounded-full bg-black/[0.04] px-2.5 text-caption font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="text-slate-400">数量</span>
                  <span>{params.count}</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>
                <PopMenu open={activeMenu === 'count'} anchorRef={countRef} width={96} onClose={() => setActiveMenu(null)}>
                  {countOptions.map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => {
                        onParamsChange({ ...params, count })
                        setActiveMenu(null)
                      }}
                      className={`w-full rounded-md px-2 py-1 text-left text-caption transition ${
                        params.count === count
                          ? 'bg-black/[0.08] font-medium text-slate-900 dark:bg-white/[0.12] dark:text-white'
                          : 'text-slate-700 hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/10'
                      }`}
                    >
                      {count} 张
                    </button>
                  ))}
                </PopMenu>
              </div>

              <div className="relative shrink-0">
                <button
                  ref={formatRef}
                  type="button"
                  onClick={() => setActiveMenu(activeMenu === 'format' ? null : 'format')}
                  className="flex h-7 items-center gap-1 rounded-full bg-black/[0.04] px-2.5 text-caption font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="text-slate-400">格式</span>
                  <span className="font-mono">{params.format}</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>
                <PopMenu open={activeMenu === 'format'} anchorRef={formatRef} width={112} onClose={() => setActiveMenu(null)}>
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
                  className="flex h-7 items-center gap-1 rounded-full bg-black/[0.04] px-2.5 text-caption font-medium text-slate-700 transition hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                >
                  <span className="text-slate-400">质量</span>
                  <span className="font-mono">{params.quality}</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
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
                <button
                  type="button"
                  onClick={() => onParamsChange({ ...params, transparent: !params.transparent })}
                  aria-pressed={Boolean(params.transparent)}
                  className={`flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-caption font-medium transition ${
                    params.transparent
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.07] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.1]'
                  }`}
                  title="透明背景输出"
                >
                  <span>透明底</span>
                </button>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2">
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
              className="flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-black/[0.04] px-3 text-caption text-slate-600 transition hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.12]"
              title="添加本地参考图（同步加入画布并随提示词发送）"
              aria-label="添加本地参考图"
            >
              <Plus className="h-3.5 w-3.5 stroke-[1.8]" />
              <span>参考图{inputImages.length > 0 ? `(${inputImages.length})` : ''}</span>
            </label>

            <button
              type="button"
              onClick={() => setShowSkillPicker(true)}
              className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-black/[0.04] px-2.5 text-caption text-slate-600 transition hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.12]"
              title="选用技能"
              aria-label="选用技能"
            >
              <Sparkles className="h-3.5 w-3.5 stroke-[1.8]" />
            </button>

            {onSaveAsSkill && (
              <button
                type="button"
                onClick={onSaveAsSkill}
                disabled={!prompt.trim() && !activeSkill}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.04] text-slate-600 transition hover:bg-black/[0.08] disabled:opacity-35 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.12]"
                title="保存为技能"
                aria-label="保存为技能"
              >
                <BookmarkPlus className="h-3.5 w-3.5 stroke-[1.8]" />
              </button>
            )}

            <button
              type="button"
              onClick={() => submit()}
              disabled={!canGenerate}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-black px-5 text-[12px] font-medium text-white shadow-sm transition hover:opacity-90 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-25 dark:bg-white dark:text-black"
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
        </div>

        {/* 现有界面内嵌式新手指南：3 步快速上手 */}
        <section
          data-beginner-guide
          aria-label="新手指南"
          className="w-full rounded-2xl border border-black/[0.06] bg-white/85 p-3.5 sm:p-4 shadow-xs backdrop-blur-md transition-all dark:border-white/[0.07] dark:bg-[#141620]/85"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-black text-white dark:bg-white dark:text-black">
                <BookOpen className="h-3.5 w-3.5" />
              </span>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h2 className="text-caption font-bold text-slate-900 dark:text-white">
                  新手指南 · 3 步快速上手
                </h2>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-micro font-medium text-slate-600 dark:bg-white/[0.08] dark:text-slate-300">
                  已完成 {(isModelConfigured ? 1 : 0) + (prompt.trim() || activeSkill ? 1 : 0) + (tasksCount > 0 ? 1 : 0)}/3
                </span>
              </div>
            </div>
            <button
              type="button"
              data-beginner-guide-toggle
              onClick={toggleGuideCollapsed}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 text-caption font-medium text-slate-500 transition hover:bg-black/[0.05] hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <span>{guideCollapsed ? '展开指南' : '收起'}</span>
              {guideCollapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            </button>
          </div>

          {!guideCollapsed && (
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {/* Step 1 */}
              <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-black/[0.05] bg-[#f8f9fc] p-3 dark:border-white/[0.06] dark:bg-white/[0.03]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <KeyRound className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                      <span>1. 配置生图模型</span>
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-micro font-semibold ${
                        isModelConfigured
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {isModelConfigured ? '已就绪' : '待配置'}
                    </span>
                  </div>
                  <p className="text-micro leading-relaxed text-slate-500 dark:text-slate-400">
                    填写接口地址与 <code className="font-mono">sk-</code> 密钥，点击「测试连接并获取模型」后勾选画图模型保存。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openModelConfigWithHighlight}
                  className="inline-flex h-7 w-fit cursor-pointer items-center gap-1 rounded-lg bg-black/[0.06] px-2.5 text-micro font-semibold text-slate-800 transition hover:bg-black/[0.1] dark:bg-white/[0.09] dark:text-slate-100 dark:hover:bg-white/[0.15]"
                >
                  <span>{isModelConfigured ? '查看 / 切换模型配置' : '去高亮配置模型'}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              {/* Step 2 */}
              <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-black/[0.05] bg-[#f8f9fc] p-3 dark:border-white/[0.06] dark:bg-white/[0.03]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Sparkles className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                      <span>2. 选技能或填提示词</span>
                    </span>
                    {(prompt.trim() || activeSkill) && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-micro font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>已填入</span>
                      </span>
                    )}
                  </div>
                  <p className="text-micro leading-relaxed text-slate-500 dark:text-slate-400">
                    内置 27 个专业生图技能模板，支持上传多张参考图并在输入框用 <code className="font-mono">@图1</code> 精准引用。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowSkillPicker(true)}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg bg-black/[0.06] px-2.5 text-micro font-semibold text-slate-800 transition hover:bg-black/[0.1] dark:bg-white/[0.09] dark:text-slate-100 dark:hover:bg-white/[0.15]"
                  >
                    <span>浏览技能模板</span>
                  </button>
                  <button
                    type="button"
                    data-beginner-fill-demo
                    onClick={() => {
                      setPrompt('清晨阳光穿过玻璃花房，丁达尔光束，极简建筑摄影，8K 细腻光影')
                      textareaRef.current?.focus()
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-black/[0.08] px-2.5 text-micro font-medium text-slate-600 transition hover:bg-black/[0.04] hover:text-slate-900 dark:border-white/[0.1] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
                  >
                    <span>填入示例词</span>
                  </button>
                </div>
              </div>

              {/* Step 3 */}
              <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-black/[0.05] bg-[#f8f9fc] p-3 dark:border-white/[0.06] dark:bg-white/[0.03]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Wallet className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                      <span>3. 画布接图与账单保障</span>
                    </span>
                    <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-micro font-medium text-slate-600 dark:bg-white/[0.08] dark:text-slate-300">
                      防丢图
                    </span>
                  </div>
                  <p className="text-micro leading-relaxed text-slate-500 dark:text-slate-400">
                    请求超时支持后台自动接图并替换报错，或一键退费关闭订单（未成功不计费 ¥0.00）。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSettings(true, 'billing')}
                  className="inline-flex h-7 w-fit cursor-pointer items-center gap-1 rounded-lg bg-black/[0.06] px-2.5 text-micro font-semibold text-slate-800 transition hover:bg-black/[0.1] dark:bg-white/[0.09] dark:text-slate-100 dark:hover:bg-white/[0.15]"
                >
                  <span>查看账单与额度</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {showSizePicker && (
        <SizePickerModal
          currentSize={params.dimension}
          onSelect={(size) => onParamsChange({ ...params, dimension: size })}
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
