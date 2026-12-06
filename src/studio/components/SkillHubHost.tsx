import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, PanelLeftClose, PanelLeftOpen, RotateCcw, Upload } from 'lucide-react'
import { useGooeyTabIndicator, useScrollEdgeFade } from '../../hooks/useMotionEffects'
import { importData, useStore } from '../../store'
import { defaultSkillValues, formatSkillCategory, loadBuiltinSkills, resolveSkillParamPatch } from '../../lib/capabilitySkills'
import { isFavoritesCanvas } from '../../lib/favorites'
import { useCapabilitySkillStore } from '../../lib/capabilitySkillStore'
import { useSkillStore } from '../../lib/skillStore'
import { useWorkspaceStore } from '../../lib/workspaceStore'
import {
  buildRegisteredSkillCatalog,
  getRegisteredSkillSnapshot,
  removeRegisteredSkill,
  replaceRegisteredSkillBackup,
  savePromptSkill,
  toggleRegisteredSkillFavorite,
  updateRegisteredSkill,
} from '../../lib/skillRegistry'
import type { Skill, SkillSlotValue } from '../../types'
import { SkillHubView } from '../modules/skills/SkillHubView'
import type { SkillItem } from '../modules/skills/types'
import {
  SIDEBAR_BODY_CLASS,
  SIDEBAR_FOOTER_BUTTON_CLASS,
  SIDEBAR_FOOTER_CLASS,
  SIDEBAR_GROUP_DIVIDER_CLASS,
  SIDEBAR_GROUP_TITLE_CLASS,
  SIDEBAR_HEADER_CLASS,
  SIDEBAR_ICON_BUTTON_CLASS,
  SIDEBAR_ITEM_ACTIVE_CLASS,
  SIDEBAR_ITEM_CLASS,
  SIDEBAR_ITEM_IDLE_CLASS,
  SIDEBAR_PANEL_CLASS,
  SIDEBAR_SUBTITLE_CLASS,
  SIDEBAR_TITLE_CLASS,
} from './sidebarStyles'

/** 分类显示名按现有 A–H 前缀顺序排列；展示时去掉字母前缀 */
const CATEGORY_LABELS = [
  '空间与场地',
  '改造与材质',
  '产品与电商',
  '平面与传播',
  '动态',
  'UI 与网页',
  '角色与配景',
  '风格包',
]

const DESC_TAG = 'desc:'

function toItem(skill: Skill): SkillItem {
  const label = formatSkillCategory(skill.category)
  const imageSlotLabels = skill.slots
    .filter((slot) => slot.type === 'image' || slot.type === 'multi-image')
    .map((slot) => slot.label)
  return {
    id: skill.registryId ?? skill.id,
    title: skill.name,
    category: label,
    categoryLabel: label,
    description: skill.description,
    recommendedModel: skill.model || '通用',
    promptTemplate: skill.basePrompt,
    negativePrompt: skill.negativePrompt,
    tags: skill.tags ?? [],
    ...(imageSlotLabels.length > 0 ? { imageSlotLabels } : {}),
    variables: skill.slots
      .filter(
        (slot): slot is typeof slot & { type: 'text' | 'enum' | 'multi' | 'number' | 'bool' } =>
          slot.type !== 'image' && slot.type !== 'multi-image',
      )
      .map((slot) => {
        const isAspect =
          slot.type !== 'multi' &&
          (/^(ratio|aspect_ratio|size|dimension)$/i.test(slot.key) || /画幅|比例|尺寸/.test(slot.label))
        return {
          key: slot.key,
          label: slot.label,
          type: slot.type,
          defaultValue: isAspect
            ? '自动'
            : Array.isArray(slot.defaultValue)
              ? slot.defaultValue.join('、')
              : typeof slot.defaultValue === 'boolean'
                ? slot.defaultValue
                  ? '是'
                  : '否'
                : typeof slot.defaultValue === 'number'
                  ? String(slot.defaultValue)
                  : typeof slot.defaultValue === 'string'
                    ? slot.defaultValue
                    : (slot.options?.[0] ?? ''),
          placeholder: slot.placeholder,
          options: slot.options,
        }
      }),
    isFavorite: skill.favorite === true,
    isCustom: skill.source !== 'builtin',
    author: skill.author,
  }
}

function seedFromItem(item: SkillItem, title?: string) {
  return {
    title: title ?? item.title,
    prompt: item.promptTemplate,
    negativePrompt: item.negativePrompt,
    category: item.categoryLabel,
    tags: [DESC_TAG + item.description],
    variables: item.variables,
    author: item.author,
  }
}

/** 技能库：内置 27 条（只读）+ 用户自建（可编辑删除），共用一个列表 */
export function SkillHubHost({ onApplied }: { onApplied: () => void }) {
  const [skills, setSkills] = useState<Skill[]>([])
  const [category, setCategory] = useState('all')
  const [collapsed, setCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem('siluna-skill-sidebar-collapsed')
      if (saved === '1') return true
      if (saved === '0') return window.innerWidth < 680
      return window.innerWidth < 1080
    } catch {
      return window.innerWidth < 1080
    }
  })
  const overrides = useCapabilitySkillStore((state) => state.builtinOverrides)
  const mineCapabilitySkills = useCapabilitySkillStore((state) => state.mine)
  const customSkills = useSkillStore((state) => state.skills)
  const setPrompt = useStore((state) => state.setPrompt)
  const clearSkillChip = useStore((state) => state.clearSkillChip)

  useEffect(() => {
    try {
      localStorage.setItem('siluna-skill-sidebar-collapsed', collapsed ? '1' : '0')
    } catch {
      // 折叠偏好写失败不影响使用
    }
  }, [collapsed])

  useEffect(() => {
    let active = true
    loadBuiltinSkills()
      .then((list) => {
        if (active) setSkills(list)
      })
      .catch((err) => console.error('读取技能库失败：', err))
    return () => {
      active = false
    }
  }, [])

  const registrySkills = useMemo(
    () => buildRegisteredSkillCatalog({
      promptSkills: customSkills,
      capabilitySkills: mineCapabilitySkills,
      builtinSkills: skills,
      overrides,
    }),
    [skills, overrides, customSkills, mineCapabilitySkills],
  )
  const items = useMemo(() => registrySkills.map(toItem), [registrySkills])
  const allCategoryLabels = useMemo(() => {
    const extras: string[] = []
    items.forEach((item) => {
      if (item.category && !CATEGORY_LABELS.includes(item.category) && !extras.includes(item.category)) {
        extras.push(item.category)
      }
    })
    return [...CATEGORY_LABELS, ...extras]
  }, [items])

  const handleApplySkill = (
    item: SkillItem,
    text: string,
    mode: 'replace' | 'append' = 'replace',
    variableValues?: Record<string, string>,
  ) => {
    const storeState = useStore.getState()
    const matchedSkill = registrySkills.find(
      (skill) => (skill.registryId ?? skill.id) === item.id || skill.id === item.id,
    )
    if (matchedSkill) {
      const convertedValues: Record<string, SkillSlotValue> = {}
      if (variableValues) {
        for (const slot of matchedSkill.slots) {
          const raw = variableValues[slot.key]
          if (raw === undefined) continue
          if (slot.type === 'multi') {
            convertedValues[slot.key] = raw.split(/[、,，]/).map((s) => s.trim()).filter(Boolean)
          } else if (slot.type === 'bool') {
            convertedValues[slot.key] = raw === '是' || raw === 'true'
          } else if (slot.type === 'number') {
            convertedValues[slot.key] = raw.trim() === '' ? '' : Number(raw)
          } else if (slot.type !== 'image' && slot.type !== 'multi-image') {
            convertedValues[slot.key] = raw
          }
        }
      }
      const mergedValues: Record<string, SkillSlotValue> = {
        ...defaultSkillValues(matchedSkill),
        ...convertedValues,
      }
      const patch = resolveSkillParamPatch(matchedSkill, mergedValues)
      const paramPatch =
        patch.size || patch.count
          ? {
              ...(patch.size ? { size: patch.size as typeof storeState.params.size } : {}),
              ...(patch.count ? { n: patch.count as typeof storeState.params.n } : {}),
            }
          : null
      if (paramPatch) {
        storeState.setParams(paramPatch)
      }
      const ws = useWorkspaceStore.getState()
      let activeCanvas = ws.canvases.find((c) => c.id === ws.activeCanvasId)
      if (!activeCanvas || isFavoritesCanvas(activeCanvas.id)) {
        const writableCanvases = ws.canvases.filter((c) => !isFavoritesCanvas(c.id))
        if (writableCanvases.length > 0) {
          const fallback = [...writableCanvases].sort((a, b) => b.updatedAt - a.updatedAt)[0]
          ws.setActiveCanvas(fallback.id)
          activeCanvas = fallback
        }
      }
      if (mode === 'replace') {
        const canonicalId = matchedSkill.registryId ?? matchedSkill.id
        storeState.setActiveSkillId(canonicalId)
        storeState.setSkillSlotValues(mergedValues)
        setPrompt('')
        if (activeCanvas && !isFavoritesCanvas(activeCanvas.id)) {
          ws.updateCanvas(activeCanvas.id, {
            activeSkillId: canonicalId,
            skillSlotValues: mergedValues,
            promptDraft: '',
            ...(paramPatch ? { paramsDraft: { ...storeState.params, ...paramPatch } } : {}),
          })
        }
        onApplied()
        return
      }
      if (paramPatch) {
        if (activeCanvas && !isFavoritesCanvas(activeCanvas.id)) {
          ws.updateCanvas(activeCanvas.id, {
            paramsDraft: { ...storeState.params, ...paramPatch },
          })
        }
      }
    }
    const current = useStore.getState().prompt.trim()
    setPrompt(mode === 'append' && current ? `${current}，${text}` : text)
    onApplied()
  }

  const scrollBodyRef = useRef<HTMLDivElement>(null)
  const skillPackInputRef = useRef<HTMLInputElement>(null)
  const [canScrollUp, setCanScrollUp] = useState(false)
  const [canScrollDown, setCanScrollDown] = useState(false)
  const hasPromptOverrides = useMemo(
    () => Object.values(overrides).some((item) => Boolean(item?.basePrompt || item?.negativePrompt)),
    [overrides],
  )

  const handleExportSkillPack = () => {
    const snapshot = getRegisteredSkillSnapshot()
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      capabilitySkills: snapshot.capabilitySkills,
      skills: snapshot.promptSkills,
      capabilityOverrides: snapshot.overrides,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'siluna-skills-pack.json'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    useStore.getState().showToast('已导出技能包', 'success')
  }

  const handleImportSkillPack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text()) as Record<string, unknown> | unknown[]
        const snapshot = getRegisteredSkillSnapshot()

        if (Array.isArray(parsed)) {
          let importedCount = 0
          for (const raw of parsed) {
            if (!raw || typeof raw !== 'object') continue
            const entry = raw as Record<string, unknown>
            const title = String(entry.title ?? entry.name ?? '').trim()
            const prompt = String(entry.promptTemplate ?? entry.basePrompt ?? entry.prompt ?? '').trim()
            if (!title || !prompt) continue
            savePromptSkill({
              title,
              prompt,
              negativePrompt: typeof entry.negativePrompt === 'string' ? entry.negativePrompt : undefined,
              category: String(entry.categoryLabel ?? entry.category ?? '空间与场地'),
              tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
            })
            importedCount += 1
          }
          if (importedCount > 0) {
            useStore.getState().showToast(`已导入 ${importedCount} 条自定义技能`, 'success')
            return
          }
        } else if (parsed && typeof parsed === 'object') {
          const obj = parsed as {
            capabilityOverrides?: typeof snapshot.overrides
            overrides?: typeof snapshot.overrides
            capabilitySkills?: typeof snapshot.capabilitySkills
            skills?: typeof snapshot.promptSkills
            promptSkills?: typeof snapshot.promptSkills
          }
          const incomingOverrides = obj.capabilityOverrides ?? obj.overrides
          const incomingCapSkills = Array.isArray(obj.capabilitySkills) ? obj.capabilitySkills : undefined
          const incomingPromptSkills = Array.isArray(obj.skills)
            ? obj.skills
            : Array.isArray(obj.promptSkills)
            ? obj.promptSkills
            : undefined

          if (incomingOverrides || incomingCapSkills || incomingPromptSkills) {
            const mergedCapMap = new Map(snapshot.capabilitySkills.map((s) => [s.id, s]))
            for (const item of incomingCapSkills ?? []) {
              if (item && typeof item.id === 'string') mergedCapMap.set(item.id, item)
            }
            const mergedPromptMap = new Map(snapshot.promptSkills.map((s) => [s.id, s]))
            for (const item of incomingPromptSkills ?? []) {
              if (item && typeof item.id === 'string') mergedPromptMap.set(item.id, item)
            }
            replaceRegisteredSkillBackup({
              capabilitySkills: Array.from(mergedCapMap.values()),
              promptSkills: Array.from(mergedPromptMap.values()),
              overrides: incomingOverrides
                ? { ...snapshot.overrides, ...incomingOverrides }
                : snapshot.overrides,
            })
            useStore
              .getState()
              .showToast(
                incomingCapSkills || incomingPromptSkills ? '已导入技能包' : '已导入技能精调包',
                'success',
              )
            return
          }

          const singleEntry = parsed as Record<string, unknown>
          const singleTitle = String(singleEntry.title ?? singleEntry.name ?? '').trim()
          const singlePrompt = String(
            singleEntry.promptTemplate ?? singleEntry.basePrompt ?? singleEntry.prompt ?? '',
          ).trim()
          if (singleTitle && singlePrompt) {
            const singleDesc =
              typeof singleEntry.description === 'string' && singleEntry.description.trim()
                ? [DESC_TAG + singleEntry.description.trim()]
                : []
            savePromptSkill({
              title: singleTitle,
              prompt: singlePrompt,
              negativePrompt:
                typeof singleEntry.negativePrompt === 'string'
                  ? singleEntry.negativePrompt
                  : undefined,
              category: String(singleEntry.categoryLabel ?? singleEntry.category ?? '空间与场地'),
              tags: Array.isArray(singleEntry.tags)
                ? singleEntry.tags.map(String)
                : singleDesc,
            })
            useStore.getState().showToast(`已导入自定义技能「${singleTitle}」`, 'success')
            return
          }
        }
      }
      await importData(file, { importConfig: true, importTasks: false })
    } catch (err) {
      useStore.getState().showToast(err instanceof Error ? err.message : '导入技能包失败', 'error')
    }
  }

  const handleResetBuiltinPromptOverrides = () => {
    const nextOverrides = Object.fromEntries(
      Object.entries(overrides).flatMap(([id, item]) => {
        if (!item) return []
        const { basePrompt: _b, negativePrompt: _neg, description: _d, name: _n, slots: _s, ...rest } = item
        return Object.keys(rest).length ? [[id, rest]] : []
      }),
    )
    useCapabilitySkillStore.getState().replaceOverrides(nextOverrides)
    useStore.getState().showToast('已恢复官方默认内置技能提示词', 'info')
  }

  useEffect(() => {
    const el = scrollBodyRef.current
    if (!el || collapsed) {
      setCanScrollUp(false)
      setCanScrollDown(false)
      return
    }
    const updateScrollState = () => {
      setCanScrollUp(el.scrollTop > 4)
      setCanScrollDown(el.scrollHeight - el.scrollTop - el.clientHeight > 4)
    }
    updateScrollState()
    el.addEventListener('scroll', updateScrollState, { passive: true })
    const ro = new ResizeObserver(updateScrollState)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', updateScrollState)
      ro.disconnect()
    }
  }, [collapsed, allCategoryLabels.length, items.length])

  const mobileCategoryGooey = useGooeyTabIndicator<HTMLDivElement>(category, { size: 'sm', variant: 'solid' })
  const { scrollFadeRef: mobileCatScrollRef } = useScrollEdgeFade<HTMLDivElement>()
  const desktopCategoryGooey = useGooeyTabIndicator<HTMLDivElement>(`${category}:${collapsed}`, { size: 'sm', variant: 'solid' })

  const getCategoryCount = (label: string) =>
    label === 'all'
      ? items.length
      : label === 'mine'
      ? items.filter((item) => item.isCustom).length
      : label === 'favorites'
      ? items.filter((item) => item.isFavorite).length
      : items.filter((item) => item.category === label).length

  const renderSidebarItem = (label: string) => {
    const title = label === 'all' ? '全部技能' : label === 'mine' ? '我的技能' : label === 'favorites' ? '我的收藏' : label
    const count = getCategoryCount(label)
    const active = category === label
    return (
      <button
        key={label}
        type="button"
        data-gooey-item
        data-active={active ? 'true' : undefined}
        onClick={() => setCategory(label)}
        className={`${SIDEBAR_ITEM_CLASS} justify-between text-left ${active ? SIDEBAR_ITEM_ACTIVE_CLASS : SIDEBAR_ITEM_IDLE_CLASS}`}
      >
        <span className="truncate">{title}</span>
        <span
          className={`text-micro tabular-nums ${
            active ? 'rounded-md bg-white/15 px-1.5 py-0.5 text-white dark:bg-black/15 dark:text-black' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {count}
        </span>
      </button>
    )
  }

  return (
    <div data-view-surface className="flex h-full min-h-0 flex-col min-[680px]:flex-row bg-[#f3f4f8] dark:bg-[#0c0e14]">
      <input
        ref={skillPackInputRef}
        type="file"
        accept=".zip,.json"
        className="hidden"
        onChange={(e) => { void handleImportSkillPack(e) }}
      />
      <div data-view-subbar className="relative flex min-[680px]:hidden shrink-0 items-center border-b border-black/[0.05] bg-[#fbfcfd] dark:border-white/[0.06] dark:bg-[#12141c]">
        <div
          ref={(node) => {
            mobileCategoryGooey.containerRef.current = node
            mobileCatScrollRef.current = node
          }}
          {...mobileCategoryGooey.hostProps}
          className="siluna-gooey-host relative flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 py-2"
        >
          {mobileCategoryGooey.gooeyOverlay}
          {['all', 'mine', 'favorites', ...allCategoryLabels].map((label, idx) => {
            const title = label === 'all' ? '全部技能' : label === 'mine' ? '我的技能' : label === 'favorites' ? '我的收藏' : label
            const count = getCategoryCount(label)
            const active = category === label
            return (
              <div key={label} className="contents">
                {idx === 3 && <span className="mx-1 h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/[0.1]" aria-hidden="true" />}
                <button
                  type="button"
                  data-gooey-item
                  data-active={active ? 'true' : undefined}
                  onClick={(e) => {
                    setCategory(label)
                    e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
                  }}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-caption font-medium transition ${
                    active
                      ? 'bg-black text-white shadow-sm dark:bg-white dark:text-black'
                      : 'bg-black/[0.04] text-slate-600 dark:bg-white/[0.06] dark:text-slate-300'
                  }`}
                >
                  <span>{title}</span>
                  <span className={`text-micro tabular-nums ${active ? 'opacity-85' : 'text-slate-500 dark:text-slate-400'}`}>{count}</span>
                </button>
              </div>
            )
          })}
        </div>
      </div>
      <aside
        data-skill-rail
        className={`hidden min-[680px]:flex ${collapsed ? 'w-12 shrink-0 flex-col overflow-y-auto border-r border-black/[0.04] bg-[#fbfcfd] p-2 dark:border-white/[0.05] dark:bg-[#12141c]' : SIDEBAR_PANEL_CLASS} transition-[width] duration-150`}
      >
        <div className={`${SIDEBAR_HEADER_CLASS} ${collapsed ? 'items-center justify-center px-0' : ''}`}>
          {!collapsed && (
            <div>
              <h2 className={SIDEBAR_TITLE_CLASS}>技能库</h2>
              <p className={SIDEBAR_SUBTITLE_CLASS}>
                {items.filter((item) => !item.isCustom).length} 条内置 · {items.filter((item) => item.isCustom).length} 条自定义
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            title={collapsed ? '展开左栏' : '收起左栏'}
            className={SIDEBAR_ICON_BUTTON_CLASS}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>
        {!collapsed && (
          <>
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              {canScrollUp && (
                <div
                  className="pointer-events-none absolute inset-x-0 top-0 z-10 h-5 bg-gradient-to-b from-[#fbfcfd] to-transparent dark:from-[#12141c]"
                  aria-hidden="true"
                />
              )}
              <div
                ref={(node) => {
                  scrollBodyRef.current = node
                  desktopCategoryGooey.containerRef.current = node
                }}
                {...desktopCategoryGooey.hostProps}
                className={`siluna-gooey-host relative ${SIDEBAR_BODY_CLASS}`}
              >
                {desktopCategoryGooey.gooeyOverlay}
                <div className="space-y-1">
                  <div className={SIDEBAR_GROUP_TITLE_CLASS}>常用视图</div>
                  {['all', 'mine', 'favorites'].map(renderSidebarItem)}
                </div>

                <div className={SIDEBAR_GROUP_DIVIDER_CLASS} />

                <div className="space-y-1 pb-2">
                  <div className={SIDEBAR_GROUP_TITLE_CLASS}>场景分类</div>
                  {allCategoryLabels.map(renderSidebarItem)}
                </div>
              </div>
              {canScrollDown && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex h-7 items-end justify-center bg-gradient-to-t from-[#fbfcfd] via-[#fbfcfd]/90 to-transparent pb-1 dark:from-[#12141c] dark:via-[#12141c]/90"
                  aria-hidden="true"
                >
                  <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-micro font-medium text-slate-500 dark:bg-white/[0.08] dark:text-slate-400">
                    ↓ 更多分类
                  </span>
                </div>
              )}
            </div>

            <div className={`${SIDEBAR_FOOTER_CLASS} space-y-1.5`}>
              {category !== 'all' && (
                <button
                  type="button"
                  onClick={() => setCategory('all')}
                  className={SIDEBAR_FOOTER_BUTTON_CLASS}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重置分类筛选</span>
                </button>
              )}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => skillPackInputRef.current?.click()}
                  className={`${SIDEBAR_FOOTER_BUTTON_CLASS} flex-1`}
                  title="导入技能包（支持 .json / siluna-pro-skills.zip）"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>导入技能包</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportSkillPack}
                  className="flex h-8 shrink-0 items-center justify-center gap-1 rounded-xl bg-black/[0.04] px-2.5 text-caption font-medium text-slate-600 transition hover:bg-black/[0.08] dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.1]"
                  title="导出自定义技能与精调配置 (.json)"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>导出技能包</span>
                </button>
              </div>
              {hasPromptOverrides && (
                <button
                  type="button"
                  onClick={handleResetBuiltinPromptOverrides}
                  className={SIDEBAR_FOOTER_BUTTON_CLASS}
                  title="还原为官方默认内置技能提示词"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>恢复默认</span>
                </button>
              )}
            </div>
          </>
        )}
      </aside>

      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        <SkillHubView
          skills={items}
          onApplySkill={handleApplySkill}
          onToggleFavorite={toggleRegisteredSkillFavorite}
          onCreateSkill={(item) => {
            try {
              const created = savePromptSkill(seedFromItem(item))
              useStore.getState().showToast(`已保存技能「${created.title}」`, 'success')
            } catch (err) {
              useStore
                .getState()
                .showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error')
            }
          }}
          onUpdateSkill={(id, item) => {
            const existing = registrySkills.find((skill) => skill.registryId === id)
            const preservedImageSlots = (existing?.slots ?? []).filter(
              (slot) => slot.type === 'image' || slot.type === 'multi-image',
            )
            updateRegisteredSkill(id, {
              name: item.title,
              description: item.description,
              basePrompt: item.promptTemplate,
              negativePrompt: item.negativePrompt,
              category: item.categoryLabel,
              slots: [
                ...preservedImageSlots,
                ...(item.variables?.map((variable) => ({
                  key: variable.key,
                  label: variable.label,
                  type: variable.type ?? (variable.options?.length ? 'enum' : 'text'),
                  defaultValue: variable.defaultValue,
                  options: variable.options,
                })) ?? []),
              ],
            })
          }}
          onDeleteSkill={(id) => {
            const skill = registrySkills.find((item) => item.registryId === id)
            if (!skill || skill.source === 'builtin') {
              useStore.getState().showToast('内置技能不能删除，可以复制为自定义后再改', 'info')
              return
            }
            useStore.getState().setConfirmDialog({
              title: '删除自定义技能',
              message: `确定删除自定义技能「${skill.name}」吗？删除后无法恢复。`,
              confirmText: '删除技能',
              cancelText: '取消',
              tone: 'danger',
              action: () => {
                removeRegisteredSkill(id)
                const activeId = useStore.getState().activeSkillId
                if (activeId === id || activeId === skill.sourceId) clearSkillChip()
                useWorkspaceStore.setState((state) => ({
                  canvases: state.canvases.map((canvas) =>
                    canvas.activeSkillId === id || canvas.activeSkillId === skill.sourceId
                      ? { ...canvas, activeSkillId: null, skillSlotValues: {} }
                      : canvas,
                  ),
                }))
                useStore.getState().showToast(`已删除自定义技能「${skill.name}」`, 'success')
              },
            })
          }}
          onDuplicateSkill={(item) => {
            savePromptSkill(seedFromItem(item, `${item.title} 副本`))
            useStore.getState().showToast(`已复制为自定义技能「${item.title} 副本」`, 'success')
          }}
          activeCategory={category}
          onSelectCategory={setCategory}
          isSidebarCollapsed={collapsed}
          onToggleSidebar={() => setCollapsed((value) => !value)}
          onImportSkillPack={() => skillPackInputRef.current?.click()}
          onExportSkillPack={handleExportSkillPack}
          onResetBuiltinOverrides={hasPromptOverrides ? handleResetBuiltinPromptOverrides : undefined}
        />
      </div>
    </div>
  )
}
