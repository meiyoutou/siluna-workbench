import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, RotateCcw, Search, Sparkles, Star, X } from 'lucide-react'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
import { useFlipList, useGooeyTabIndicator, useScrollEdgeFade } from '../../hooks/useMotionEffects'
import SizePickerModal from '../../components/SizePickerModal'
import { formatCompactSizeLabel } from '../../lib/size'
import type { Skill, SkillSlot, SkillSlotValue } from '../../types'
import { createInputImageFromFile, useStore } from '../../store'
import { composeSkillPrompt, defaultSkillValues, formatSkillCategory, loadBuiltinSkills, pruneDetachedSkillImages, validateSkillValues } from '../../lib/capabilitySkills'
import { useCapabilitySkillStore } from '../../lib/capabilitySkillStore'
import { useSkillStore } from '../../lib/skillStore'
import {
  buildRegisteredSkillCatalog,
  resolveRegisteredSkill,
  setRegisteredSkillCoverImage,
  setRegisteredSkillReferenceImages,
  toggleRegisteredSkillFavorite,
} from '../../lib/skillRegistry'
import { ensureImageCached } from '../../lib/imageCache'
import { Button } from '../../ui'

interface SkillPickerModalProps {
  onClose: () => void
  onApply: (skill: Skill, values: Record<string, SkillSlotValue>) => void
  onApplyAndGenerate?: (skill: Skill, values: Record<string, SkillSlotValue>) => void
  onSave?: (skill: Skill) => void
  onReset?: () => void
  canReset?: boolean
  detailOnly?: boolean
  activeSkillId?: string | null
  initialValues?: Record<string, SkillSlotValue>
}

export function SkillPickerModal({ onClose, onApply, onApplyAndGenerate, onSave, onReset, canReset = false, detailOnly = false, activeSkillId, initialValues }: SkillPickerModalProps) {
  useCloseOnEscape(true, onClose)
  const mine = useCapabilitySkillStore((s) => s.mine)
  const promptSkills = useSkillStore((s) => s.skills)
  const overrides = useCapabilitySkillStore((s) => s.builtinOverrides)
  const [builtin, setBuiltin] = useState<Skill[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('全部')
  const [selected, setSelected] = useState<Skill | null>(null)
  const [values, setValues] = useState<Record<string, SkillSlotValue>>({})
  const [sizePickerSlotKey, setSizePickerSlotKey] = useState<string | null>(null)
  const [basePrompt, setBasePrompt] = useState('')
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void loadBuiltinSkills()
      .then((skills) => { if (!cancelled) setBuiltin(skills) })
      .catch((err) => { if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const skills = useMemo(
    () => buildRegisteredSkillCatalog({
      promptSkills,
      capabilitySkills: mine,
      builtinSkills: builtin,
      overrides,
    }),
    [promptSkills, mine, builtin, overrides],
  )
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const skill of skills) {
      const cat = formatSkillCategory(skill.category)
      counts.set(cat, (counts.get(cat) ?? 0) + 1)
    }
    return counts
  }, [skills])
  const mineCount = useMemo(() => skills.filter((skill) => skill.source !== 'builtin').length, [skills])
  const favoriteCount = useMemo(() => skills.filter((skill) => skill.favorite === true).length, [skills])
  const quickCategories = useMemo(
    () => [
      { key: '全部', count: skills.length },
      { key: '我的技能', count: mineCount },
      { key: '我的收藏', count: favoriteCount },
    ],
    [skills.length, mineCount, favoriteCount],
  )
  const sceneCategories = useMemo(() => [...categoryCounts.keys()], [categoryCounts])
  const categories = useMemo(
    () => ['全部', '我的技能', '我的收藏', ...sceneCategories],
    [sceneCategories],
  )
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return skills.filter((skill) => {
      const formattedCategory = formatSkillCategory(skill.category)
      if (category === '我的技能') {
        if (skill.source === 'builtin') return false
      } else if (category === '我的收藏') {
        if (skill.favorite !== true) return false
      } else if (category !== '全部' && formattedCategory !== category) {
        return false
      }
      if (!keyword) return true
      return `${skill.name} ${skill.description} ${skill.category} ${formattedCategory}`.toLowerCase().includes(keyword)
    })
  }, [skills, category, query])

  const catScrollRef = useRef<HTMLDivElement>(null)
  const [catScrollUp, setCatScrollUp] = useState(false)
  const [catScrollDown, setCatScrollDown] = useState(false)
  const { scrollFadeRef: mobileCatScrollRef } = useScrollEdgeFade<HTMLDivElement>([detailOnly, categories.length])
  const mobileCatGooey = useGooeyTabIndicator<HTMLDivElement>(`${category}:${detailOnly}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'solid',
  })
  const setMobileCatNodes = (node: HTMLDivElement | null) => {
    mobileCatScrollRef.current = node
    mobileCatGooey.containerRef.current = node
  }
  const desktopCatGooey = useGooeyTabIndicator<HTMLDivElement>(`${category}:${detailOnly}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'solid',
  })
  const setDesktopCatNodes = (node: HTMLDivElement | null) => {
    catScrollRef.current = node
    desktopCatGooey.containerRef.current = node
  }
  const pickerListFlipRef = useFlipList<HTMLDivElement>([
    category,
    query,
    filtered.map((s) => s.registryId ?? s.id).join(','),
  ])

  useEffect(() => {
    const el = catScrollRef.current
    if (!el || detailOnly) {
      setCatScrollUp(false)
      setCatScrollDown(false)
      return
    }
    const updateScroll = () => {
      setCatScrollUp(el.scrollTop > 4)
      setCatScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 4)
    }
    updateScroll()
    el.addEventListener('scroll', updateScroll, { passive: true })
    const ro = new ResizeObserver(updateScroll)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', updateScroll)
      ro.disconnect()
    }
  }, [detailOnly, sceneCategories.length, skills.length])

  const buildInitialStateForSkill = (
    skill: Skill,
    seed?: Record<string, SkillSlotValue>,
  ): { nextValues: Record<string, SkillSlotValue>; nextPreviews: Record<string, string> } => {
    const existingImages = useStore.getState().inputImages
    const nextValues: Record<string, SkillSlotValue> = pruneDetachedSkillImages(
      skill,
      {
        ...defaultSkillValues(skill),
        ...(seed ?? {}),
      },
      existingImages.map((img) => img.id),
    )
    const nextPreviews: Record<string, string> = {}
    for (const img of existingImages) {
      nextPreviews[img.id] = img.dataUrl
    }

    const imageSlots = skill.slots.filter((slot) => slot.type === 'image' || slot.type === 'multi-image')
    const hasAnySlotImage = imageSlots.some((slot) => {
      const current = nextValues[slot.key]
      return Array.isArray(current) ? current.length > 0 : Boolean(current)
    })
    if (!hasAnySlotImage && existingImages.length > 0 && imageSlots.length > 0) {
      let cursor = 0
      for (const slot of imageSlots) {
        if (cursor >= existingImages.length) break
        if (slot.type === 'multi-image') {
          const slice = existingImages.slice(cursor, cursor + 6).map((img) => img.id)
          nextValues[slot.key] = slice
          cursor += slice.length
        } else {
          nextValues[slot.key] = [existingImages[cursor].id]
          cursor += 1
        }
      }
    }
    return { nextValues, nextPreviews }
  }

  const initializedActiveSkillRef = useRef<string | null>(null)
  useEffect(() => {
    if (!activeSkillId) {
      initializedActiveSkillRef.current = null
      return
    }
    if (initializedActiveSkillRef.current === activeSkillId) return
    const skill = resolveRegisteredSkill(skills, activeSkillId)
    if (!skill) return
    initializedActiveSkillRef.current = activeSkillId
    const { nextValues, nextPreviews } = buildInitialStateForSkill(skill, initialValues)
    setSelected(skill)
    setValues(nextValues)
    setPreviews((prev) => ({ ...prev, ...nextPreviews }))
    setBasePrompt(skill.basePrompt)
  }, [activeSkillId, initialValues, skills])

  const choose = (skill: Skill) => {
    const { nextValues, nextPreviews } = buildInitialStateForSkill(skill)
    setSelected(skill)
    setValues(nextValues)
    setBasePrompt(skill.basePrompt)
    setPreviews(nextPreviews)
    setError('')
  }

  const setValue = (key: string, value: SkillSlotValue) => {
    setValues((previous) => ({ ...previous, [key]: value }))
    setError('')
  }

  const addImages = async (slot: SkillSlot, files: FileList | null) => {
    if (!files?.length) return
    const images = await Promise.all([...files].map((file) => createInputImageFromFile(file)))
    const valid = images.filter((image): image is NonNullable<typeof image> => Boolean(image))
    if (!valid.length) return
    const current = values[slot.key]
    const existing = Array.isArray(current) ? current : typeof current === 'string' && current ? [current] : []
    const next = slot.type === 'multi-image'
      ? [...new Set([...existing, ...valid.map((image) => image.id)])].slice(0, 6)
      : [valid[0].id]
    setValue(slot.key, next)
    setPreviews((previous) => ({ ...previous, ...Object.fromEntries(valid.map((image) => [image.id, image.dataUrl])) }))
  }

  const removeImage = async (slot: SkillSlot, imageId: string) => {
    const current = values[slot.key]
    const next = Array.isArray(current) ? current.filter((id) => id !== imageId) : []
    setValue(slot.key, next)
  }

  const apply = () => {
    if (!selected) return
    const errors = validateSkillValues(selected, values)
    if (errors.length) {
      setError(errors[0])
      return
    }
    onApply(selected, values)
  }

  const preview = selected ? composeSkillPrompt(selected, values, '') : ''

  const addReferenceFiles = async (skill: Skill, files: FileList | null) => {
    if (!files?.length) return
    const ids: string[] = []
    for (const file of Array.from(files)) {
      const image = await createInputImageFromFile(file)
      if (image) ids.push(image.id)
    }
    if (!ids.length) return
    const next = [...(skill.referenceImageIds ?? []), ...ids]
    setRegisteredSkillReferenceImages(skill.registryId ?? skill.id, next)
    setSelected({ ...skill, referenceImageIds: next })
  }

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/50 studio-modal-safe-inset backdrop-blur-sm" onClick={onClose}>
      <div
        data-skill-picker
        style={{ height: 'min(640px, 100%)' }}
        className="flex max-h-full w-[880px] max-w-[96vw] flex-col overflow-hidden rounded-2xl border border-black/10 bg-white text-slate-800 shadow-2xl dark:border-white/15 dark:bg-[#161822] dark:text-slate-100"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-black/[0.06] px-4 dark:border-white/[0.08]">
          <Sparkles size={16} className="text-slate-500" />
          <h2 className="text-body font-semibold">{detailOnly ? '技能详情' : '选用技能'}</h2>
          <button type="button" onClick={onClose} className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]" aria-label="关闭">
            <X size={15} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {!detailOnly && (
            <div className="relative flex sm:hidden shrink-0 items-center border-b border-black/[0.06] dark:border-white/[0.08]">
              <div
                ref={setMobileCatNodes}
                {...mobileCatGooey.hostProps}
                className="siluna-gooey-host flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 py-2 pr-8"
              >
                {mobileCatGooey.layer}
                {categories.map((item, idx) => {
                  const count =
                    item === '全部'
                      ? skills.length
                      : item === '我的技能'
                      ? mineCount
                      : item === '我的收藏'
                      ? favoriteCount
                      : categoryCounts.get(item) ?? 0
                  const active = category === item
                  return (
                    <div key={item} className="contents">
                      {idx === 3 && <span className="mx-1 h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/[0.1]" aria-hidden="true" />}
                      <button
                        type="button"
                        data-gooey-item
                        data-active={active ? 'true' : undefined}
                        onClick={(e) => {
                          setCategory(item)
                          setSelected(null)
                          e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
                        }}
                        className={`shrink-0 inline-flex items-center gap-1 rounded-full px-3 py-1 text-caption font-medium transition-colors ${
                          active
                            ? 'bg-black text-white shadow-sm dark:bg-white dark:text-black'
                            : 'bg-black/[0.04] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300'
                        }`}
                      >
                        <span>{item}</span>
                        <span className={`font-mono text-micro ${active ? 'opacity-80' : 'text-slate-500 dark:text-slate-400'}`}>{count}</span>
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {!detailOnly && (
            <aside className="hidden sm:flex w-[156px] md:w-[178px] shrink-0 flex-col border-r border-black/[0.06] bg-[#fbfcfd] dark:border-white/[0.08] dark:bg-[#13151e]">
              <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                {catScrollUp && (
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 z-10 h-5 bg-gradient-to-b from-[#fbfcfd] to-transparent dark:from-[#13151e]"
                    aria-hidden="true"
                  />
                )}
                <div
                  ref={setDesktopCatNodes}
                  {...desktopCatGooey.hostProps}
                  data-skill-categories
                  className="siluna-gooey-host sidebar-scroll-hint min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-2"
                >
                  {desktopCatGooey.layer}
                  <div className="space-y-0.5">
                    <div className="px-2.5 pb-1 pt-0.5 text-micro font-semibold tracking-wider text-slate-400 dark:text-slate-500 select-none">
                      常用视图
                    </div>
                    {quickCategories.map(({ key: item, count }) => {
                      const active = category === item
                      return (
                        <button
                          key={item}
                          type="button"
                          data-gooey-item
                          data-active={active ? 'true' : undefined}
                          onClick={() => setCategory(item)}
                          className={`flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-caption transition-colors ${
                            active
                              ? 'bg-black font-semibold text-white shadow-sm dark:bg-white dark:text-black'
                              : 'font-medium text-slate-600 hover:bg-black/[0.05] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-white'
                          }`}
                        >
                          <span className="truncate">{item}</span>
                          <span
                            className={`shrink-0 font-mono text-micro tabular-nums ${
                              active ? 'rounded bg-white/15 px-1.5 py-0.5 text-white dark:bg-black/15 dark:text-black' : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  <div className="my-2.5 border-t border-black/[0.05] dark:border-white/[0.06]" />

                  <div className="space-y-0.5">
                    <div className="px-2.5 pb-1 pt-0.5 text-micro font-semibold tracking-wider text-slate-400 dark:text-slate-500 select-none">
                      场景分类
                    </div>
                    {sceneCategories.map((item) => {
                      const count = categoryCounts.get(item) ?? 0
                      const active = category === item
                      return (
                        <button
                          key={item}
                          type="button"
                          data-gooey-item
                          data-active={active ? 'true' : undefined}
                          onClick={() => setCategory(item)}
                          className={`flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-caption transition-colors ${
                            active
                              ? 'bg-black font-semibold text-white shadow-sm dark:bg-white dark:text-black'
                              : 'font-medium text-slate-600 hover:bg-black/[0.05] hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-white'
                          }`}
                        >
                          <span className="truncate">{item}</span>
                          <span
                            className={`shrink-0 font-mono text-micro tabular-nums ${
                              active ? 'rounded bg-white/15 px-1.5 py-0.5 text-white dark:bg-black/15 dark:text-black' : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                {catScrollDown && (
                  <div
                    className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex h-7 items-end justify-center bg-gradient-to-t from-[#fbfcfd] via-[#fbfcfd]/90 to-transparent pb-1 dark:from-[#13151e] dark:via-[#13151e]/90"
                    aria-hidden="true"
                  >
                    <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-micro font-medium text-slate-500 dark:bg-white/[0.08] dark:text-slate-400">
                      ↓ 更多分类
                    </span>
                  </div>
                )}
              </div>

              {(category !== '全部' || query.trim() !== '') && (
                <div className="shrink-0 space-y-1 border-t border-black/[0.05] p-2 dark:border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => { setCategory('全部'); setQuery('') }}
                    className="flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-black/[0.04] text-caption font-medium text-slate-700 transition hover:bg-black/[0.08] dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                  >
                    <RotateCcw size={12} />
                    <span>重置筛选</span>
                  </button>
                </div>
              )}
            </aside>
          )}

          {!detailOnly && (
            <div className={`${selected ? 'hidden sm:flex' : 'flex'} w-full sm:w-[240px] md:w-[300px] min-h-0 flex-1 sm:flex-none shrink-0 flex-col sm:border-r border-black/[0.06] dark:border-white/[0.08]`}>
              <div className="shrink-0 px-3 pb-2 pt-3">
                <div className="relative">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索技能"
                    className="h-9 sm:h-8 w-full rounded-lg border border-black/10 bg-white pl-8 pr-2 text-body-sm outline-none focus:border-black/30 dark:border-white/15 dark:bg-black/20 dark:focus:border-white/30"
                  />
                </div>
              </div>
              <div data-skill-list className="sidebar-scroll-hint min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                {loading ? (
                  <p className="px-2 py-8 text-center text-body-sm text-slate-400">正在加载技能…</p>
                ) : loadError ? (
                  <p className="px-2 py-8 text-center text-body-sm text-red-500 break-words">{loadError}</p>
                ) : filtered.length === 0 ? (
                  <p className="px-2 py-8 text-center text-body-sm text-slate-400">没有匹配的技能</p>
                ) : (
                  <div ref={pickerListFlipRef} className="grid grid-cols-1 gap-2">
                    {filtered.map((skill, index) => {
                      const skillKey = skill.registryId ?? skill.id
                      const isSelected = Boolean(selected && (selected.registryId ?? selected.id) === skillKey)
                      return (
                        <div
                          key={skillKey}
                          data-flip-id={skillKey}
                          style={{ '--stagger-index': Math.min(index, 14) } as React.CSSProperties}
                          className={`siluna-stagger-item group relative overflow-hidden rounded-xl border transition-all ${isSelected ? 'border-black/40 ring-1 ring-black/30 dark:border-white/40 dark:ring-white/30' : 'border-black/[0.08] hover:border-black/25 dark:border-white/[0.1] dark:hover:border-white/25'}`}
                        >
                          <button
                            type="button"
                            onClick={() => choose(skill)}
                            className="w-full text-left"
                          >
                            <div className="relative flex h-16 items-center justify-center" style={{ backgroundColor: skill.coverColor }}>
                              <span className="text-body font-semibold text-black/60">{skill.name.slice(0, 6)}</span>
                              {skill.source === 'builtin' && (
                                <span className="absolute left-1.5 top-1.5 rounded bg-black/20 px-1 py-0.5 text-[10px] text-black/60">内置</span>
                              )}
                            </div>
                            <div className="p-2">
                              <p className="truncate text-body-sm font-medium">{skill.name}</p>
                              <p className="mt-0.5 max-h-9 overflow-y-auto overscroll-contain touch-pan-y no-scrollbar text-caption leading-normal text-slate-500 dark:text-slate-400">{skill.description}</p>
                              <p className="mt-1 text-[10px] text-slate-400">{formatSkillCategory(skill.category)}</p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              toggleRegisteredSkillFavorite(skillKey)
                              setSelected((prev) =>
                                prev && (prev.registryId ?? prev.id) === skillKey
                                  ? { ...prev, favorite: !prev.favorite }
                                  : prev,
                              )
                            }}
                            aria-label={skill.favorite ? '取消收藏' : '加入收藏'}
                            title={skill.favorite ? '取消收藏' : '加入收藏'}
                            className={`absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full backdrop-blur-sm transition ${
                              skill.favorite
                                ? 'bg-black/70 text-amber-400 shadow-xs'
                                : 'bg-black/20 text-black/60 opacity-80 hover:bg-black/35 hover:opacity-100'
                            }`}
                          >
                            <Star size={12} className={skill.favorite ? 'fill-current' : ''} />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className={`${!detailOnly && !selected ? 'hidden sm:flex' : 'flex'} min-h-0 min-w-0 flex-col ${detailOnly ? 'w-full flex-1' : 'flex-1'}`}>
            {!selected ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                <Sparkles size={22} className="text-slate-300" />
                <p className="text-body text-slate-500">选择一个技能查看输入项</p>
                <p className="text-caption text-slate-400">应用后会合并成输入框里的一个技能胶囊。</p>
              </div>
            ) : (
              <>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  {!detailOnly && (
                    <button
                      type="button"
                      onClick={() => setSelected(null)}
                      className="mb-3 inline-flex sm:hidden items-center gap-1 rounded-full bg-black/[0.05] px-3 py-1 text-caption font-medium text-slate-600 dark:bg-white/[0.08] dark:text-slate-300"
                    >
                      ← 返回技能列表
                    </button>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-body font-semibold">{selected.name}</h3>
                    <button
                      type="button"
                      onClick={() => {
                        const skillKey = selected.registryId ?? selected.id
                        toggleRegisteredSkillFavorite(skillKey)
                        setSelected((prev) => (prev ? { ...prev, favorite: !prev.favorite } : prev))
                      }}
                      aria-label={selected.favorite ? '取消收藏' : '加入收藏'}
                      title={selected.favorite ? '取消收藏' : '加入收藏'}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-caption font-medium transition ${
                        selected.favorite
                          ? 'bg-amber-500/15 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300'
                          : 'bg-black/[0.04] text-slate-500 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-300 dark:hover:bg-white/[0.12]'
                      }`}
                    >
                      <Star size={12} className={selected.favorite ? 'fill-current' : ''} />
                      <span>{selected.favorite ? '已收藏' : '收藏'}</span>
                    </button>
                  </div>
                  <p className="mt-1 text-caption leading-relaxed text-slate-500 dark:text-slate-400">{selected.description}</p>
                  {detailOnly && (
                    <label className="mt-3 block">
                      <span className="mb-1 flex items-center justify-between gap-2 text-caption text-slate-500">
                        <span>基座提示词</span>
                        {canReset && onReset && (
                          <button
                            type="button"
                            onClick={onReset}
                            className="rounded-full px-2 py-0.5 text-[11px] text-slate-400 hover:bg-black/[0.05] hover:text-slate-700 dark:hover:bg-white/[0.08] dark:hover:text-white"
                          >
                            恢复默认
                          </button>
                        )}
                      </span>
                      <textarea
                        value={basePrompt}
                        onChange={(event) => setBasePrompt(event.target.value)}
                        className="min-h-24 w-full rounded-lg border border-black/10 bg-white p-2 text-body-sm leading-relaxed outline-none focus:border-black/30 dark:border-white/15 dark:bg-black/20 dark:focus:border-white/30"
                      />
                    </label>
                  )}
                  {detailOnly && (
                    <div className="mt-4">
                      <div className="flex items-center justify-between">
                        <span className="text-caption text-slate-500">主图 / 参考图</span>
                        <label className="flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-slate-400 hover:bg-black/[0.05] hover:text-slate-700 dark:hover:bg-white/[0.08] dark:hover:text-white">
                          + 添加图片
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="sr-only"
                            onChange={(event) => {
                              const inputEl = event.target
                              void addReferenceFiles(selected, inputEl.files).finally(() => {
                                inputEl.value = ''
                              })
                            }}
                          />
                        </label>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {selected.coverImageId && (
                          <SkillAssetThumb
                            imageId={selected.coverImageId}
                            label="主图"
                            onRemove={() => {
                              setRegisteredSkillCoverImage(selected.registryId ?? selected.id, undefined)
                              setSelected({ ...selected, coverImageId: undefined })
                            }}
                          />
                        )}
                        {(selected.referenceImageIds ?? []).map((imageId) => (
                          <SkillAssetThumb
                            key={imageId}
                            imageId={imageId}
                            label="参考"
                            onSetCover={() => {
                              setRegisteredSkillCoverImage(selected.registryId ?? selected.id, imageId)
                              setSelected({ ...selected, coverImageId: imageId })
                            }}
                            onRemove={() => {
                              const next = (selected.referenceImageIds ?? []).filter((id) => id !== imageId)
                              setRegisteredSkillReferenceImages(selected.registryId ?? selected.id, next)
                              setSelected({ ...selected, referenceImageIds: next })
                            }}
                          />
                        ))}
                        {!selected.coverImageId && !(selected.referenceImageIds ?? []).length && (
                          <span className="text-[11px] text-slate-400">还没有图片；可添加主图和参考图。</span>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="mt-4 grid grid-cols-2 gap-2.5">
                    {selected.slots.map((slot) => (
                      <SkillSlotField
                        key={slot.key}
                        slot={slot}
                        value={values[slot.key]}
                        previews={previews}
                        onChange={(value) => setValue(slot.key, value)}
                        onOpenSizePicker={() => setSizePickerSlotKey(slot.key)}
                        onFiles={(files) => addImages(slot, files)}
                        onRemoveImage={(imageId) => { void removeImage(slot, imageId) }}
                      />
                    ))}
                  </div>
                  <div className="mt-4 rounded-xl border border-black/[0.06] bg-black/[0.02] p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <p className="text-caption font-medium text-slate-500">最终提示词预览</p>
                    <pre className="mt-1 max-h-40 overflow-y-auto no-scrollbar whitespace-pre-wrap text-caption leading-relaxed text-slate-600 dark:text-slate-300">{preview}</pre>
                  </div>
                  {error && <p className="mt-2 text-caption text-red-500">{error}</p>}
                </div>
                <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-black/[0.06] px-4 py-3 dark:border-white/[0.08]">
                  <Button variant="ghost" size="md" className="h-9 sm:h-10 min-w-[72px] sm:min-w-[88px] px-3 sm:px-4 shrink-0 whitespace-nowrap" onClick={onClose}>取消</Button>
                  {detailOnly && onSave && selected && (
                    <Button variant="primary" size="md" className="h-9 sm:h-10 min-w-[80px] sm:min-w-[96px] px-3 sm:px-4 shrink-0 whitespace-nowrap" onClick={() => onSave({ ...selected, basePrompt })}>保存</Button>
                  )}
                  {!detailOnly && <Button variant="primary" size="md" className="h-9 sm:h-10 min-w-[88px] sm:min-w-[104px] px-3 sm:px-4 shrink-0 whitespace-nowrap" onClick={apply}>应用技能</Button>}
                  {!detailOnly && onApplyAndGenerate && (
                    <Button variant="secondary" size="md" className="h-9 sm:h-10 min-w-[96px] sm:min-w-[104px] px-3 sm:px-4 shrink-0 whitespace-nowrap" onClick={() => {
                      if (!selected) return
                      const errors = validateSkillValues(selected, values)
                      if (errors.length) {
                        setError(errors[0])
                        return
                      }
                      onApplyAndGenerate(selected, values)
                    }}>应用并生成</Button>
                  )}
                </footer>
              </>
            )}
          </div>
        </div>
      </div>

      {selected && sizePickerSlotKey && (
        <SizePickerModal
          currentSize={String(values[sizePickerSlotKey] ?? 'auto')}
          onSelect={(size) => {
            useStore.getState().setParams({ size })
          }}
          onSelectRatioOrSize={({ size, ratioLabel }) => {
            setValue(sizePickerSlotKey, ratioLabel)
            useStore.getState().setParams({ size })
          }}
          onClose={() => setSizePickerSlotKey(null)}
        />
      )}
    </div>
  )
}

function SkillSlotField({ slot, value, previews, onChange, onOpenSizePicker, onFiles, onRemoveImage }: {
  slot: SkillSlot
  value: SkillSlotValue | undefined
  previews: Record<string, string>
  onChange: (value: SkillSlotValue) => void
  onOpenSizePicker?: () => void
  onFiles: (files: FileList | null) => Promise<void> | void
  onRemoveImage: (imageId: string) => void
}) {
  const inputClass = 'h-8 w-full rounded-lg border border-black/10 bg-white px-2 text-caption outline-none focus:border-black/30 dark:border-white/15 dark:bg-black/20 dark:focus:border-white/30'
  const isAspectSlot =
    slot.type === 'enum' &&
    (/^(ratio|aspect_ratio|size|dimension)$/i.test(slot.key) || /画幅|比例|尺寸/.test(slot.label))

  if (slot.type === 'bool') {
    return (
      <label className="col-span-1 flex items-center gap-2 text-caption">
        <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
        <span className="truncate">{slot.label}</span>
      </label>
    )
  }

  if (isAspectSlot && onOpenSizePicker) {
    const currentText = formatCompactSizeLabel(String(value ?? '').trim() || '自动')
    return (
      <div className="col-span-1">
        <span className="mb-1 block truncate text-caption text-slate-500">{slot.label}{slot.required ? ' *' : ''}</span>
        <button
          type="button"
          data-skill-slot-size-picker={slot.key}
          onClick={onOpenSizePicker}
          aria-label={slot.label}
          className={`${inputClass} flex items-center justify-between gap-1.5 cursor-pointer hover:border-black/25 dark:hover:border-white/25`}
        >
          <span className="font-sans font-semibold tracking-tight truncate">{currentText}</span>
          <span className="inline-flex items-center gap-0.5 text-[11px] text-slate-400 shrink-0">
            <span>更多尺寸</span>
            <ChevronDown size={12} />
          </span>
        </button>
      </div>
    )
  }

  if (slot.type === 'enum') {
    return (
      <label className="col-span-1 block">
        <span className="mb-1 block truncate text-caption text-slate-500">{slot.label}{slot.required ? ' *' : ''}</span>
        <select className={inputClass} value={String(value ?? '')} onChange={(event) => onChange(event.target.value)} aria-label={slot.label}>
          <option value="">请选择</option>
          {(slot.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
    )
  }

  if (slot.type === 'multi') {
    const selected = Array.isArray(value) ? value : []
    return (
      <div className="col-span-2">
        <span className="mb-1 block text-caption text-slate-500">{slot.label}{slot.required ? ' *' : ''}</span>
        <div className="flex flex-wrap gap-1.5">
          {(slot.options ?? []).map((option) => {
            const active = selected.includes(option)
            return (
              <button
                key={option}
                type="button"
                onClick={() => onChange(active ? selected.filter((item) => item !== option) : [...selected, option])}
                className={`rounded-full px-2 py-1 text-caption transition-colors ${active ? 'bg-black text-white dark:bg-white dark:text-black' : 'bg-black/[0.05] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300'}`}
              >
                {option}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  if (slot.type === 'image' || slot.type === 'multi-image') {
    const selected = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
    return (
      <div className="col-span-2">
        <span className="mb-1 block text-caption text-slate-500">{slot.label}{slot.required ? ' *' : ''}</span>
        <div className="flex flex-wrap items-center gap-2">
          {selected.map((imageId) => (
            <SkillImageThumb key={imageId} imageId={imageId} src={previews[imageId]} onRemove={() => onRemoveImage(imageId)} />
          ))}
          {(slot.type === 'multi-image' || selected.length === 0) && (
            <label className="flex h-14 w-14 cursor-pointer items-center justify-center rounded-lg border border-dashed border-black/20 text-caption text-slate-400 hover:border-black/40 dark:border-white/20 dark:hover:border-white/40">
              +
              <input
                type="file"
                accept="image/*"
                multiple={slot.type === 'multi-image'}
                className="sr-only"
                onChange={(event) => {
                  const inputEl = event.target
                  Promise.resolve(onFiles(inputEl.files)).finally(() => {
                    inputEl.value = ''
                  })
                }}
              />
            </label>
          )}
        </div>
        <p className="mt-1 text-[10px] text-slate-400">图片会加入参考图，随任务一起提交。</p>
      </div>
    )
  }

  return (
    <label className={`${slot.type === 'number' ? 'col-span-1' : 'col-span-2'} block`}>
      <span className="mb-1 block truncate text-caption text-slate-500">{slot.label}{slot.required ? ' *' : ''}</span>
      <input
        className={inputClass}
        type={slot.type === 'number' ? 'number' : 'text'}
        value={value === undefined || Array.isArray(value) ? '' : String(value)}
        placeholder={slot.placeholder}
        aria-label={slot.label}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

function SkillAssetThumb({ imageId, label, onSetCover, onRemove }: {
  imageId: string
  label: string
  onSetCover?: () => void
  onRemove: () => void
}) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let cancelled = false
    void ensureImageCached(imageId).then((url) => { if (!cancelled) setSrc(url ?? '') })
    return () => { cancelled = true }
  }, [imageId])
  return (
    <div className="relative h-20 w-20 overflow-hidden rounded-xl border border-black/[0.08] bg-black/[0.04] dark:border-white/[0.1] dark:bg-white/[0.05]">
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : null}
      <span className="absolute left-1 top-1 rounded bg-black/60 px-1 py-0.5 text-[9px] text-white">{label}</span>
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-1 bg-gradient-to-t from-black/70 to-transparent px-1 pb-1 pt-3">
        {onSetCover && (
          <button type="button" onClick={onSetCover} className="rounded bg-white/20 px-1 text-[9px] text-white hover:bg-white/35" title="设为主图">主图</button>
        )}
        <button type="button" onClick={onRemove} className="rounded bg-red-500/80 px-1 text-[9px] text-white hover:bg-red-500" title="移除">删除</button>
      </div>
    </div>
  )
}

function SkillImageThumb({ imageId, src: initialSrc, onRemove }: { imageId: string; src?: string; onRemove: () => void }) {
  const [src, setSrc] = useState(initialSrc ?? '')
  useEffect(() => {
    if (src) return
    void ensureImageCached(imageId).then((url) => { if (url) setSrc(url) })
  }, [imageId, src])
  return (
    <div className="relative h-14 w-14 overflow-hidden rounded-lg border border-black/10 dark:border-white/15">
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <div className="h-full w-full animate-pulse bg-black/[0.06]" />}
      <button type="button" onClick={onRemove} className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-[10px] text-white" aria-label="移除图片">×</button>
    </div>
  )
}
