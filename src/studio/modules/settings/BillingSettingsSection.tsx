import React, { useEffect, useMemo, useState } from 'react'
import {
  Wallet,
  RefreshCw,
  Download,
  RotateCcw,
  CheckCircle2,
  Sliders,
  ExternalLink,
  Search,
  Filter,
} from 'lucide-react'
import { useStore } from '../../../store'
import { OdometerText, useGooeyTabIndicator } from '../../../hooks/useMotionEffects'
import { getCachedImage } from '../../../lib/imageCache'
import {
  computeBillingSummary,
  convertFromUsd,
  convertToUsd,
  formatCurrencyAmount,
  getConfiguredModelUnitPriceUsd,
  probeRemoteBalance,
  useBillingConfig,
} from '../../../lib/billing'
import type { ApiProfile } from './SettingsModal'

interface BillingSettingsSectionProps {
  profiles: ApiProfile[]
  activeProfileId: string
  onNotify: (msg: string) => void
  onCloseSettings?: () => void
  highlightBillingGuide?: boolean
  onDismissBillingGuide?: () => void
}

export const BillingSettingsSection: React.FC<BillingSettingsSectionProps> = ({
  profiles,
  activeProfileId,
  onNotify,
  onCloseSettings,
  highlightBillingGuide = false,
  onDismissBillingGuide,
}) => {
  const tasks = useStore((s) => s.tasks)
  const storeSettings = useStore((s) => s.settings)
  const storeModel = storeSettings.model
  const [config, updateConfig] = useBillingConfig()
  const [selectedProfileId, setSelectedProfileId] = useState<string>('all')
  const [isProbingBalance, setIsProbingBalance] = useState(false)
  const capsuleModeGooey = useGooeyTabIndicator<HTMLDivElement>(config.capsuleMode, { variant: 'solid' })
  const currencyGooey = useGooeyTabIndicator<HTMLDivElement>(config.currency, { variant: 'solid' })

  // 账单分步高亮引导窗口（步骤 1：先查远端；步骤 2：再选择胶囊/币种/筛选功能）
  const [billingTourStep, setBillingTourStep] = useState<1 | 2 | null>(
    highlightBillingGuide ? 1 : null,
  )
  useEffect(() => {
    if (highlightBillingGuide) {
      setBillingTourStep(1)
    }
  }, [highlightBillingGuide])

  const closeBillingTour = () => {
    setBillingTourStep(null)
    onDismissBillingGuide?.()
  }

  // 扣费流水筛选状态（时间范围 / 模型 / 关键词）
  const [ledgerTimeFilter, setLedgerTimeFilter] = useState<'all' | 'today' | '7d' | '30d'>('all')
  const [ledgerModelFilter, setLedgerModelFilter] = useState<string>('all')
  const [ledgerSearchQuery, setLedgerSearchQuery] = useState<string>('')

  const targetProfile = useMemo(() => {
    const id = selectedProfileId === 'all' ? activeProfileId : selectedProfileId
    return profiles.find((p) => p.id === id) || profiles[0]
  }, [profiles, selectedProfileId, activeProfileId])

  // 从真实 Store 中解析被 KEY_SENTINEL ('__stored__') 隐藏的明文 API Key 与地址
  const resolvedStoreProfile = useMemo(() => {
    if (!targetProfile) return undefined
    const cleanTargetUrl = (targetProfile.apiUrl || '').trim().replace(/\/+$/, '')
    return (
      storeSettings.profiles.find((p) => p.id === targetProfile.id && p.apiKey) ||
      (cleanTargetUrl
        ? storeSettings.profiles.find(
            (p) => p.baseUrl.trim().replace(/\/+$/, '') === cleanTargetUrl && p.apiKey,
          )
        : undefined) ||
      storeSettings.profiles.find((p) => p.id === storeSettings.activeProfileId && p.apiKey)
    )
  }, [targetProfile, storeSettings])

  const activeModelId =
    resolvedStoreProfile?.selectedModel?.trim() ||
    targetProfile?.models?.[0] ||
    resolvedStoreProfile?.model?.split(',')[0]?.trim() ||
    storeModel ||
    'gpt-image-2.5'

  const summary = useMemo(
    () =>
      computeBillingSummary(tasks, config, {
        filterProfileId: selectedProfileId,
        activeProfileId: targetProfile?.id || activeProfileId,
        activeModelId,
      }),
    [tasks, config, selectedProfileId, targetProfile, activeProfileId, activeModelId],
  )

  // 提取流水中出现过的全部模型供下拉筛选
  const availableLedgerModels = useMemo(() => {
    const set = new Set<string>()
    for (const r of summary.records) {
      if (r.modelId) set.add(r.modelId)
    }
    return Array.from(set)
  }, [summary.records])

  // 按时间、模型、关键词过滤后的流水记录
  const filteredRecords = useMemo(() => {
    const now = Date.now()
    const startOfToday = new Date()
    startOfToday.setHours(0, 0, 0, 0)
    const todayTs = startOfToday.getTime()
    const kw = ledgerSearchQuery.trim().toLowerCase()

    return summary.records.filter((r) => {
      if (ledgerTimeFilter === 'today' && r.createdAt < todayTs) return false
      if (ledgerTimeFilter === '7d' && r.createdAt < now - 7 * 24 * 3600 * 1000) return false
      if (ledgerTimeFilter === '30d' && r.createdAt < now - 30 * 24 * 3600 * 1000) return false
      if (ledgerModelFilter !== 'all' && r.modelId !== ledgerModelFilter) return false
      if (kw) {
        const hay = `${r.prompt || ''} ${r.modelId} ${r.profileName} ${r.size} ${r.quality}`.toLowerCase()
        if (!hay.includes(kw)) return false
      }
      return true
    })
  }, [summary.records, ledgerTimeFilter, ledgerModelFilter, ledgerSearchQuery])

  const filteredStats = useMemo(() => {
    let totalUsd = 0
    let totalImages = 0
    for (const r of filteredRecords) {
      totalUsd += r.costUsd
      totalImages += r.imageCount
    }
    return {
      count: filteredRecords.length,
      totalUsd: Number(totalUsd.toFixed(6)),
      totalImages,
    }
  }, [filteredRecords])

  const currentBudgetDisplay = useMemo(() => {
    const pid = targetProfile?.id || activeProfileId
    const usd = config.profileBudgetsUsd[pid]
    if (typeof usd !== 'number' || usd <= 0) return ''
    return convertFromUsd(usd, config).toFixed(2)
  }, [config, targetProfile, activeProfileId])

  const [budgetDraft, setBudgetDraft] = useState<string>(currentBudgetDisplay)
  const normalizedActiveModel = activeModelId.trim().toLowerCase()
  const syncedOrOverrideUsd =
    config.customPricePerImageUsd ?? config.modelPriceOverridesUsd[normalizedActiveModel]
  const [customUnitDraft, setCustomUnitDraft] = useState<string>(() =>
    typeof syncedOrOverrideUsd === 'number'
      ? convertFromUsd(syncedOrOverrideUsd, config).toFixed(3)
      : '',
  )
  const [probeStatus, setProbeStatus] = useState<{
    tone: 'ok' | 'info' | 'warn'
    text: string
  } | null>(null)

  const symbol = config.currency === 'CNY' ? '¥' : '$'
  const configuredUnitUsd = getConfiguredModelUnitPriceUsd(activeModelId, config)
  const currentUnitFormatted =
    configuredUnitUsd !== null ? formatCurrencyAmount(configuredUnitUsd, config, { precision: 3 }) : null
  const hasSyncedModelPrice = configuredUnitUsd !== null
  const remoteSnap = targetProfile ? config.remoteBalances[targetProfile.id] : undefined

  const handleProbeRemote = async () => {
    if (!targetProfile) return
    setIsProbingBalance(true)
    setProbeStatus(null)
    try {
      const realApiKey =
        targetProfile.apiKey && targetProfile.apiKey !== '__stored__'
          ? targetProfile.apiKey
          : resolvedStoreProfile?.apiKey || storeSettings.apiKey || ''
      const realApiUrl =
        targetProfile.apiUrl || resolvedStoreProfile?.baseUrl || storeSettings.baseUrl || ''

      const hintModels = Array.from(
        new Set([activeModelId, ...(targetProfile.models || [])].filter(Boolean)),
      )
      const snap = await probeRemoteBalance(realApiUrl, realApiKey, {
        hintModelIds: hintModels,
        allowPriceOnly: true,
        fallbackApiKey: realApiKey,
      })

      const remotelySyncedUnitUsd = snap.syncedModelPricesUsd?.[normalizedActiveModel]
      const nextModelOverrides: Record<string, number> = {
        ...config.modelPriceOverridesUsd,
        ...(snap.syncedModelPricesUsd || {}),
      }

      updateConfig({
        remoteBalances: {
          ...config.remoteBalances,
          [targetProfile.id]: snap,
        },
        modelPriceOverridesUsd: nextModelOverrides,
        ...(typeof snap.remainingUsd === 'number' ? { capsuleMode: 'remaining' as const } : {}),
      })

      if (typeof remotelySyncedUnitUsd === 'number') {
        setCustomUnitDraft(convertFromUsd(remotelySyncedUnitUsd, config).toFixed(3))
      }

      const syncedCount = Object.keys(snap.syncedModelPricesUsd || {}).length
      const hasRemotePrice = typeof remotelySyncedUnitUsd === 'number'
      const formattedModelPrice = hasRemotePrice
        ? formatCurrencyAmount(remotelySyncedUnitUsd, config, { precision: 3 })
        : null

      if (typeof snap.remainingUsd === 'number' && hasRemotePrice) {
        setProbeStatus({
          tone: 'ok',
          text: `已同步「${targetProfile.name}」远端余额 ${formatCurrencyAmount(snap.remainingUsd, config)}，已获取模型 ${activeModelId} 远端单价 ${formattedModelPrice}/张`,
        })
      } else if (typeof snap.remainingUsd === 'number' && !hasRemotePrice) {
        setProbeStatus({
          tone: 'warn',
          text: `已同步「${targetProfile.name}」远端余额 ${formatCurrencyAmount(snap.remainingUsd, config)}；未获取到模型 ${activeModelId} 的远端单价，请在下方手动输入单张价格`,
        })
      } else if (snap.unlimited && hasRemotePrice) {
        setProbeStatus({
          tone: 'ok',
          text: `远端令牌为无限额度（已用 ${formatCurrencyAmount(snap.usedUsd ?? 0, config)}），已获取模型 ${activeModelId} 远端单价 ${formattedModelPrice}/张`,
        })
      } else if (snap.unlimited && !hasRemotePrice) {
        setProbeStatus({
          tone: 'warn',
          text: `远端令牌为无限额度（已用 ${formatCurrencyAmount(snap.usedUsd ?? 0, config)}）；未获取到模型 ${activeModelId} 的远端单价，请在下方手动输入单张价格`,
        })
      } else if (hasRemotePrice) {
        setProbeStatus({
          tone: 'warn',
          text: `未获取到「${targetProfile.name}」远端余额；已获取模型 ${activeModelId} 远端单价 ${formattedModelPrice}/张（可在下方手动填写总额度）`,
        })
      } else if (syncedCount > 0) {
        setProbeStatus({
          tone: 'warn',
          text: `未获取到「${targetProfile.name}」远端余额，且未获取到当前模型 ${activeModelId} 的单价（远端仅返回其他 ${syncedCount} 个模型价格），请在下方手动填写`,
        })
      } else {
        setProbeStatus({
          tone: 'warn',
          text: `未获取到「${targetProfile.name}」远端余额与模型 ${activeModelId} 单价，请在下方手动填写单价与总额度`,
        })
      }
    } catch (err) {
      setProbeStatus({
        tone: 'warn',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setIsProbingBalance(false)
    }
  }

  const handleSaveBudget = () => {
    const pid = targetProfile?.id || activeProfileId
    const trimmed = budgetDraft.trim()
    if (!trimmed) {
      const nextBudgets = { ...config.profileBudgetsUsd }
      delete nextBudgets[pid]
      const nextRemotes = { ...config.remoteBalances }
      delete nextRemotes[pid]
      updateConfig({ profileBudgetsUsd: nextBudgets, remoteBalances: nextRemotes })
      onNotify('已清除该配置的总额度设置')
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 0) {
      onNotify('请输入有效的额度金额数字')
      return
    }
    const usd = Number(convertToUsd(parsed, config).toFixed(6))
    const nextRemotes = { ...config.remoteBalances }
    delete nextRemotes[pid]
    updateConfig({
      profileBudgetsUsd: {
        ...config.profileBudgetsUsd,
        [pid]: usd,
      },
      remoteBalances: nextRemotes,
      capsuleMode: 'remaining',
    })
    onNotify(`已设置「${targetProfile?.name || '当前配置'}」总额度为 ${symbol}${parsed.toFixed(2)}，外层胶囊已切换为显示剩余可用费用`)
  }

  const handleSaveCustomUnitPrice = () => {
    const trimmed = customUnitDraft.trim()
    if (!trimmed) {
      const nextOverrides = { ...config.modelPriceOverridesUsd }
      delete nextOverrides[normalizedActiveModel]
      updateConfig({
        customPricePerImageUsd: null,
        modelPriceOverridesUsd: nextOverrides,
      })
      onNotify(`已清除模型 ${activeModelId} 的单价设置`)
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 0) {
      onNotify('请输入有效的单张计费金额')
      return
    }
    const usd = Number(convertToUsd(parsed, config).toFixed(6))
    updateConfig({
      customPricePerImageUsd: null,
      modelPriceOverridesUsd: {
        ...config.modelPriceOverridesUsd,
        [normalizedActiveModel]: usd,
      },
    })
    onNotify(`已设置模型 ${activeModelId} 扣费单价为 ${symbol}${parsed.toFixed(3)} / 张`)
  }

  const handleExportCsv = () => {
    if (filteredRecords.length === 0) {
      onNotify('当前筛选条件下暂无已成功扣费记录可导出')
      return
    }
    const header = ['时间', '任务ID', '配置名称', '模型', '尺寸', '质量', '成功张数', `单价(${config.currency})`, `实扣金额(${config.currency})`, '耗时(秒)', '提示词']
    const rows = filteredRecords.map((r) => [
      new Date(r.createdAt).toLocaleString('zh-CN'),
      r.taskId,
      r.profileName,
      r.modelId,
      r.size,
      r.quality,
      String(r.imageCount),
      convertFromUsd(r.unitPriceUsd, config).toFixed(4),
      convertFromUsd(r.costUsd, config).toFixed(4),
      r.elapsedMs ? (r.elapsedMs / 1000).toFixed(1) : '-',
      `"${(r.prompt || '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`,
    ])
    const csv = '\uFEFF' + [header.join(','), ...rows.map((row) => row.join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `siluna-billing-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
    onNotify(`已导出 ${filteredRecords.length} 条成功扣费账单明细`)
  }

  const handleResetBaseline = () => {
    updateConfig({ resetTimestamp: Date.now() })
    onNotify('已重置账单统计起点，后续新生成的成功图片将从 0 开始累计')
  }

  const handleRestoreAllHistory = () => {
    updateConfig({ resetTimestamp: 0 })
    onNotify('已恢复统计全部历史成功生图账单')
  }

  return (
    <div data-billing-panel className="space-y-4">
      {/* 步骤 1/2 引导窗口（置于顶部首屏，避免小屏被折叠至下方） */}
      {billingTourStep === 1 && (
        <div
          data-billing-tour-window="1"
          className="rounded-2xl border-2 border-amber-500 bg-amber-50/95 p-3 text-slate-900 shadow-lg dark:border-amber-400 dark:bg-[#231d10] dark:text-amber-100 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-caption font-bold text-amber-900 dark:text-amber-200 min-w-0">
              <span className="rounded-full bg-amber-500 px-2 py-0.5 text-micro font-bold text-slate-950 shrink-0">
                引导 1/2
              </span>
              <span className="truncate">先点下方高亮卡内的「查远端」同步余额与单价</span>
            </span>
            <button
              type="button"
              onClick={closeBillingTour}
              className="text-micro font-medium text-amber-800/70 hover:text-amber-950 dark:text-amber-200/70 dark:hover:text-white cursor-pointer shrink-0"
            >
              跳过
            </button>
          </div>
          <p className="text-micro leading-relaxed text-amber-900/90 dark:text-amber-100/90">
            点击下方高亮卡片中的<strong>「查远端」</strong>，自动查询当前 API Key 远端剩余额度并同步模型单价（也可在下方手动填写预算）。
          </p>
          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => void handleProbeRemote()}
              className="h-7 rounded-lg border border-amber-500/50 bg-white/80 px-2.5 text-micro font-semibold text-amber-900 hover:bg-amber-500/15 dark:bg-white/10 dark:text-amber-200 cursor-pointer"
            >
              立即查远端
            </button>
            <button
              type="button"
              data-billing-tour-next
              onClick={() => setBillingTourStep(2)}
              className="h-7 rounded-lg bg-amber-500 px-3 text-micro font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              下一步：选择功能 (1/2) →
            </button>
          </div>
        </div>
      )}

      {/* 步骤 2/2 引导窗口：选择胶囊展示、币种与流水筛选功能 */}
      {billingTourStep === 2 && (
        <div
          data-billing-tour-window="2"
          className="rounded-2xl border-2 border-amber-500 bg-amber-50/95 p-3 text-slate-900 shadow-lg dark:border-amber-400 dark:bg-[#231d10] dark:text-amber-100 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-caption font-bold text-amber-900 dark:text-amber-200 min-w-0">
              <span className="rounded-full bg-amber-500 px-2 py-0.5 text-micro font-bold text-slate-950 shrink-0">
                引导 2/2
              </span>
              <span className="truncate">再选择需要展示的胶囊模式、币种与流水筛选</span>
            </span>
            <button
              type="button"
              onClick={closeBillingTour}
              className="text-micro font-medium text-amber-800/70 hover:text-amber-950 dark:text-amber-200/70 dark:hover:text-white cursor-pointer shrink-0"
            >
              关闭
            </button>
          </div>
          <p className="text-micro leading-relaxed text-amber-900/90 dark:text-amber-100/90">
            下方高亮区可切换外层胶囊显示<strong>「已扣」</strong>或<strong>「剩余」</strong>数字、切换<strong>人民币 / 美元</strong>；流水区支持按<strong>时间、模型、关键词</strong>筛选并导出 CSV。
          </p>
          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setBillingTourStep(1)}
              className="h-7 rounded-lg border border-amber-500/40 px-2.5 text-micro font-semibold text-amber-900 hover:bg-amber-500/10 dark:text-amber-200 cursor-pointer"
            >
              上一步
            </button>
            <button
              type="button"
              data-billing-tour-finish
              onClick={closeBillingTour}
              className="h-7 rounded-lg bg-amber-500 px-3 text-micro font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              完成引导
            </button>
          </div>
        </div>
      )}

      {/* 1. 顶部筛选与胶囊展示模式切换栏 */}
      <div
        data-billing-feature-bar
        data-highlighted={billingTourStep === 2 ? 'true' : 'false'}
        className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-2xl transition-all ${
          billingTourStep === 2
            ? 'p-2.5 border-2 border-amber-500 ring-4 ring-amber-500/20 bg-amber-500/[0.06]'
            : ''
        }`}
      >
        <div className="flex items-center justify-between sm:justify-start gap-2 min-w-0">
          <span className="text-caption font-semibold text-slate-500 dark:text-slate-400 shrink-0">
            统计范围
          </span>
          <select
            value={selectedProfileId}
            onChange={(e) => {
              const nextId = e.target.value
              setSelectedProfileId(nextId)
              const pid = nextId === 'all' ? activeProfileId : nextId
              const usd = config.profileBudgetsUsd[pid]
              setBudgetDraft(typeof usd === 'number' && usd > 0 ? convertFromUsd(usd, config).toFixed(2) : '')
            }}
            className="h-8 flex-1 sm:flex-initial max-w-[220px] rounded-xl border border-black/[0.08] bg-white px-2.5 text-caption font-medium text-slate-800 outline-none dark:border-white/[0.1] dark:bg-[#1a1d2a] dark:text-slate-100"
          >
            <option value="all">全部 API 配置汇总</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2">
          {/* 胶囊显示切换：已扣 vs 剩余 */}
          <div
            ref={capsuleModeGooey.containerRef}
            {...capsuleModeGooey.hostProps}
            className="siluna-gooey-host inline-flex items-center rounded-xl border border-black/[0.06] bg-black/[0.03] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.05]"
          >
            {capsuleModeGooey.gooeyOverlay}
            <button
              type="button"
              data-gooey-tab={config.capsuleMode === 'spent' ? 'active' : undefined}
              onClick={() => updateConfig({ capsuleMode: 'spent' })}
              className={`relative z-[2] h-7 rounded-lg px-2.5 text-micro font-semibold whitespace-nowrap transition cursor-pointer ${
                config.capsuleMode === 'spent'
                  ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              胶囊：已扣
            </button>
            <button
              type="button"
              data-gooey-tab={config.capsuleMode === 'remaining' ? 'active' : undefined}
              onClick={() => updateConfig({ capsuleMode: 'remaining' })}
              className={`relative z-[2] h-7 rounded-lg px-2.5 text-micro font-semibold whitespace-nowrap transition cursor-pointer ${
                config.capsuleMode === 'remaining'
                  ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              胶囊：剩余
            </button>
          </div>

          {/* 币种切换（默认 $ USD 与中转站额度 1:1 对齐） */}
          <div
            ref={currencyGooey.containerRef}
            {...currencyGooey.hostProps}
            className="siluna-gooey-host inline-flex items-center rounded-xl border border-black/[0.06] bg-black/[0.03] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.05]"
          >
            {currencyGooey.gooeyOverlay}
            <button
              type="button"
              data-gooey-tab={config.currency === 'USD' ? 'active' : undefined}
              onClick={() => {
                const nextConfig = { ...config, currency: 'USD' as const, currencyUserSelected: true }
                updateConfig({ currency: 'USD', currencyUserSelected: true })
                const activeOverride =
                  config.customPricePerImageUsd ?? config.modelPriceOverridesUsd[normalizedActiveModel]
                if (typeof activeOverride === 'number') {
                  setCustomUnitDraft(convertFromUsd(activeOverride, nextConfig).toFixed(3))
                }
              }}
              className={`relative z-[2] h-7 rounded-lg px-2 text-micro font-mono font-semibold whitespace-nowrap transition cursor-pointer ${
                config.currency === 'USD'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              $ USD
            </button>
            <button
              type="button"
              data-gooey-tab={config.currency === 'CNY' ? 'active' : undefined}
              onClick={() => {
                const nextConfig = { ...config, currency: 'CNY' as const, currencyUserSelected: true }
                updateConfig({ currency: 'CNY', currencyUserSelected: true })
                const activeOverride =
                  config.customPricePerImageUsd ?? config.modelPriceOverridesUsd[normalizedActiveModel]
                if (typeof activeOverride === 'number') {
                  setCustomUnitDraft(convertFromUsd(activeOverride, nextConfig).toFixed(3))
                }
              }}
              className={`relative z-[2] h-7 rounded-lg px-2 text-micro font-mono font-semibold whitespace-nowrap transition cursor-pointer ${
                config.currency === 'CNY'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              ¥ CNY
            </button>
          </div>
        </div>
      </div>

      {/* 2. 2×2 账单核心指标卡（移动端与桌面端均保持两两并列排布） */}
      <div data-billing-summary-grid className="grid grid-cols-2 gap-2.5 sm:gap-3">
        {/* 卡片 A：剩余可调用费用 */}
        <div
          data-billing-remote-card
          data-highlighted={billingTourStep === 1 ? 'true' : 'false'}
          className={`min-w-0 rounded-2xl p-3 sm:p-3.5 shadow-2xs flex flex-col justify-between gap-1.5 transition-all ${
            billingTourStep === 1
              ? 'border-2 border-amber-500 ring-4 ring-amber-500/25 bg-amber-500/[0.06] dark:border-amber-400 dark:bg-amber-500/[0.1]'
              : 'border border-black/[0.06] bg-white dark:border-white/[0.07] dark:bg-[#181b26]'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-micro font-semibold text-slate-400 truncate">
              剩余可调用额度
            </span>
            <button
              type="button"
              data-probe-remote-balance
              onClick={() => void handleProbeRemote()}
              disabled={isProbingBalance}
              title="从远端网关同步实时余额并自动拉取模型实际单价"
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-micro font-semibold transition cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap ${
                billingTourStep === 1
                  ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-500/40 hover:bg-amber-400 font-bold'
                  : 'bg-black/[0.05] text-slate-700 hover:bg-black hover:text-white dark:bg-white/[0.08] dark:text-slate-200 dark:hover:bg-white dark:hover:text-black'
              }`}
            >
              <RefreshCw className={`w-2.5 h-2.5 shrink-0 ${isProbingBalance ? 'animate-spin' : ''}`} />
              <span>{isProbingBalance ? '同步中' : '查远端'}</span>
            </button>
          </div>
          <div className="font-mono text-body sm:text-title font-bold text-slate-900 dark:text-white tabular-nums truncate">
            {summary.remainingUsd !== null ? (
              <OdometerText text={formatCurrencyAmount(summary.remainingUsd, config)} />
            ) : remoteSnap?.unlimited ? (
              '无限额度'
            ) : (
              '未设预算'
            )}
          </div>
          <div className="text-micro text-slate-400 line-clamp-2 leading-snug">
            {summary.estimatedRemainingImages !== null
              ? `按当前单价约可生图 ${summary.estimatedRemainingImages} 张`
              : remoteSnap?.unlimited && typeof remoteSnap.usedUsd === 'number'
                ? `远端累计已用 ${formatCurrencyAmount(remoteSnap.usedUsd, config)}`
                : '点「查远端」同步或下方设总额度'}
          </div>
        </div>

        {/* 卡片 B：累计已成功扣费 & 成功率 */}
        <div className="min-w-0 rounded-2xl border border-black/[0.06] bg-white p-3 sm:p-3.5 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <span className="text-micro font-semibold text-slate-400 truncate">
              累计已成功扣费
            </span>
            <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.5 font-mono text-micro font-semibold text-emerald-700 dark:text-emerald-300 shrink-0 whitespace-nowrap">
              {summary.successRate}%
            </span>
          </div>
          <div className="font-mono text-body sm:text-title font-bold text-emerald-600 dark:text-emerald-400 tabular-nums truncate">
            <OdometerText text={formatCurrencyAmount(summary.totalSpentUsd, config)} />
          </div>
          <div className="text-micro text-slate-400 line-clamp-2 leading-snug">
            成图 {summary.totalImageCount} 张 · 失败 {summary.totalFailedTasks} 次不计费
          </div>
        </div>

        {/* 卡片 C：今日已成功扣费 */}
        <div className="min-w-0 rounded-2xl border border-black/[0.06] bg-white p-3 sm:p-3.5 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] flex flex-col justify-between gap-1.5">
          <span className="text-micro font-semibold text-slate-400 truncate">今日已成功扣费</span>
          <div className="font-mono text-body sm:text-title font-bold text-slate-900 dark:text-white tabular-nums truncate">
            <OdometerText text={formatCurrencyAmount(summary.todaySpentUsd, config)} />
          </div>
          <div className="text-micro text-slate-400 line-clamp-2 leading-snug">
            今日 {summary.todayTaskCount} 次 · 出图 {summary.todayImageCount} 张
          </div>
        </div>

        {/* 卡片 D：本月已成功扣费 */}
        <div className="min-w-0 rounded-2xl border border-black/[0.06] bg-white p-3 sm:p-3.5 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] flex flex-col justify-between gap-1.5">
          <span className="text-micro font-semibold text-slate-400 truncate">本月已成功扣费</span>
          <div className="font-mono text-body sm:text-title font-bold text-slate-900 dark:text-white tabular-nums truncate">
            <OdometerText text={formatCurrencyAmount(summary.monthSpentUsd, config)} />
          </div>
          <div className="text-micro text-slate-400 line-clamp-2 leading-snug">
            本月 {summary.monthTaskCount} 次 · 出图 {summary.monthImageCount} 张
          </div>
        </div>
      </div>

      {/* 远端同步内联状态条（替代底部巨型悬浮报错 Toast） */}
      {probeStatus && (
        <div
          data-remote-probe-status={probeStatus.tone}
          className={`rounded-xl border px-3.5 py-2 text-micro flex items-center justify-between gap-2 ${
            probeStatus.tone === 'ok'
              ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300'
              : probeStatus.tone === 'info'
                ? 'border-sky-500/25 bg-sky-500/[0.06] text-sky-700 dark:text-sky-300'
                : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-800 dark:text-amber-300'
          }`}
        >
          <span className="leading-relaxed">{probeStatus.text}</span>
          <button
            type="button"
            onClick={() => setProbeStatus(null)}
            className="text-current opacity-60 hover:opacity-100 px-1 cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* 3. 可用总额度与单价校准（参考 CC Switch 定价面板） */}
      <div className="rounded-2xl border border-black/[0.06] bg-white p-4 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-caption font-semibold text-slate-800 dark:text-slate-100">
            <Sliders className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>额度预算与模型单价校准</span>
          </div>
          <div className="flex items-center gap-1.5 text-micro font-mono text-slate-500 dark:text-slate-400">
            <span className="truncate max-w-[200px]">{activeModelId}</span>
            {currentUnitFormatted !== null ? (
              <>
                <span className="rounded-md bg-black/[0.04] dark:bg-white/[0.08] px-1.5 py-0.5 font-semibold text-slate-700 dark:text-slate-200">
                  {currentUnitFormatted}/张
                </span>
                {hasSyncedModelPrice && (
                  <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-emerald-600 dark:text-emerald-400 font-sans">
                    已生效单价
                  </span>
                )}
              </>
            ) : (
              <span className="rounded-md bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-300 font-sans">
                未获取单价
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {/* 设置配置可用总额度 */}
          <div className="flex flex-col gap-1 min-w-0">
            <label className="text-micro text-slate-500 dark:text-slate-400 truncate">
              「{targetProfile?.name || '当前配置'}」总额度（{symbol}）
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                step="0.01"
                min="0"
                value={budgetDraft}
                onChange={(e) => setBudgetDraft(e.target.value)}
                placeholder="例如 50.00"
                className="h-8 flex-1 min-w-0 rounded-xl border border-black/[0.08] bg-[#f8f9fb] px-2.5 text-caption font-mono text-slate-800 outline-none focus:border-black dark:border-white/[0.1] dark:bg-[#11131b] dark:text-slate-100 dark:focus:border-white"
              />
              <button
                type="button"
                onClick={handleSaveBudget}
                className="h-8 shrink-0 rounded-xl bg-black px-2.5 text-micro font-semibold text-white hover:opacity-90 dark:bg-white dark:text-black cursor-pointer whitespace-nowrap"
              >
                保存
              </button>
            </div>
          </div>

          {/* 当前模型单张生图扣费单价 */}
          <div className="flex flex-col gap-1 min-w-0">
            <label className="text-micro text-slate-500 dark:text-slate-400 truncate">
              模型单价（{symbol}/张）
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                step="0.001"
                min="0"
                data-model-unit-price-input
                value={customUnitDraft}
                onChange={(e) => setCustomUnitDraft(e.target.value)}
                placeholder={currentUnitFormatted ? `当前 ${currentUnitFormatted}` : '查远端或手填'}
                className="h-8 flex-1 min-w-0 rounded-xl border border-black/[0.08] bg-[#f8f9fb] px-2.5 text-caption font-mono text-slate-800 outline-none focus:border-black dark:border-white/[0.1] dark:bg-[#11131b] dark:text-slate-100 dark:focus:border-white"
              />
              <button
                type="button"
                onClick={handleSaveCustomUnitPrice}
                className="h-8 shrink-0 rounded-xl border border-black/[0.1] bg-white px-2.5 text-micro font-semibold text-slate-700 hover:bg-black hover:text-white dark:border-white/[0.12] dark:bg-[#1a1d2a] dark:text-slate-200 dark:hover:bg-white dark:hover:text-black transition cursor-pointer whitespace-nowrap"
              >
                应用
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4. 已成功扣费明细流水表（支持时间 / 模型 / 关键词多维筛选） */}
      <div
        className={`rounded-2xl bg-white shadow-2xs dark:bg-[#181b26] overflow-hidden transition-all ${
          billingTourStep === 2
            ? 'border-2 border-amber-500 ring-4 ring-amber-500/20'
            : 'border border-black/[0.06] dark:border-white/[0.07]'
        }`}
      >
        <div className="px-4 py-3 border-b border-black/[0.05] dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="text-caption font-bold text-slate-800 dark:text-slate-100">
              已成功扣费流水明细
            </span>
            <span className="text-micro font-mono text-slate-400">
              （筛选 {filteredStats.count}/{summary.records.length} 笔 · {filteredStats.totalImages} 张 · 合计{' '}
              {formatCurrencyAmount(filteredStats.totalUsd, config)}）
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {config.resetTimestamp > 0 ? (
              <button
                type="button"
                onClick={handleRestoreAllHistory}
                className="h-7 px-2.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] text-micro font-medium text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复历史账单</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleResetBaseline}
                className="h-7 px-2.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] text-micro font-medium text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>从当前清零重计</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="h-7 px-2.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] text-micro font-medium text-slate-700 dark:text-slate-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>导出 CSV</span>
            </button>
          </div>
        </div>

        {/* 流水多维筛选栏：时间范围 + 模型筛选 + 关键词搜索 */}
        <div
          data-billing-ledger-filters
          className="px-4 py-2.5 border-b border-black/[0.04] dark:border-white/[0.05] bg-[#f8f9fb] dark:bg-[#141722] flex flex-wrap items-center gap-2"
        >
          <div className="inline-flex items-center gap-1 text-micro font-medium text-slate-500 dark:text-slate-400 shrink-0">
            <Filter className="w-3 h-3" />
            <span>筛选</span>
          </div>

          {/* 时间筛选分段胶囊 */}
          <div className="inline-flex items-center rounded-lg border border-black/[0.06] bg-white p-0.5 dark:border-white/[0.08] dark:bg-[#1a1d2a]">
            {(
              [
                { id: 'all', label: '全部时间' },
                { id: 'today', label: '今日' },
                { id: '7d', label: '近7天' },
                { id: '30d', label: '近30天' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-ledger-time-filter={opt.id}
                onClick={() => setLedgerTimeFilter(opt.id)}
                className={`h-6 rounded-md px-2 text-micro font-medium whitespace-nowrap transition cursor-pointer ${
                  ledgerTimeFilter === opt.id
                    ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 按模型下拉筛选 */}
          <select
            data-ledger-model-filter
            value={ledgerModelFilter}
            onChange={(e) => setLedgerModelFilter(e.target.value)}
            className="h-7 rounded-lg border border-black/[0.08] bg-white px-2 text-micro font-mono text-slate-700 outline-none dark:border-white/[0.1] dark:bg-[#1a1d2a] dark:text-slate-200"
          >
            <option value="all">全部模型</option>
            {availableLedgerModels.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          {/* 关键词搜索框 */}
          <div className="relative flex-1 min-w-[140px]">
            <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-ledger-search-input
              value={ledgerSearchQuery}
              onChange={(e) => setLedgerSearchQuery(e.target.value)}
              placeholder="搜索提示词、模型或尺寸…"
              className="h-7 w-full rounded-lg border border-black/[0.08] bg-white pl-7 pr-6 text-micro text-slate-800 outline-none focus:border-black dark:border-white/[0.1] dark:bg-[#1a1d2a] dark:text-slate-100 dark:focus:border-white"
            />
            {ledgerSearchQuery && (
              <button
                type="button"
                onClick={() => setLedgerSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-micro text-slate-400 hover:text-slate-700 dark:hover:text-white px-1 cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        <div
          data-billing-ledger-scroll
          className="h-[220px] sm:h-[260px] overflow-y-auto overscroll-y-contain touch-pan-y divide-y divide-black/[0.04] dark:divide-white/[0.05]"
        >
          {filteredRecords.length === 0 ? (
            <div className="h-full px-4 flex flex-col items-center justify-center text-center space-y-1">
              <Wallet className="w-6 h-6 mx-auto text-slate-300 dark:text-slate-600" />
              <div className="text-caption font-medium text-slate-500 dark:text-slate-400">
                {summary.records.length === 0
                  ? '暂无已成功扣费的生图记录'
                  : '当前筛选条件下没有匹配的扣费流水'}
              </div>
              <div className="text-micro text-slate-400">
                {summary.records.length === 0
                  ? '当任务成功生成图片后，将在此自动记录每次调用的模型、张数与实扣金额（固定高度可上下滚动查看）'
                  : '可点击上方「全部时间 / 全部模型」或清空搜索词查看全部流水'}
              </div>
            </div>
          ) : (
            filteredRecords.slice(0, 100).map((item) => {
              const thumbUrl = item.firstImageId ? getCachedImage(item.firstImageId) : undefined
              const costFormatted = formatCurrencyAmount(item.costUsd, config, { precision: 3 })
              const timeStr = new Date(item.createdAt).toLocaleString('zh-CN', {
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })
              return (
                <div
                  key={item.taskId}
                  onClick={() => {
                    useStore.getState().setDetailTaskId(item.taskId)
                    onCloseSettings?.()
                  }}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition cursor-pointer group"
                  title="点击查看该次生图详情"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt=""
                        className="w-9 h-9 rounded-lg object-cover shrink-0 border border-black/10 dark:border-white/10"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] flex items-center justify-center shrink-0 text-micro font-mono text-slate-400">
                        {item.imageCount}张
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-caption font-medium text-slate-800 dark:text-slate-100">
                          {item.prompt || '（无文本提示词）'}
                        </span>
                        <ExternalLink className="w-3 h-3 text-slate-300 opacity-0 group-hover:opacity-100 max-md:opacity-60 transition shrink-0" />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-micro font-mono text-slate-400">
                        <span className="text-slate-600 dark:text-slate-300 font-semibold">
                          {item.modelId}
                        </span>
                        <span>· {item.profileName}</span>
                        <span>
                          · {item.size} / {item.quality} / {item.imageCount}张
                          {item.resetBilledCount
                            ? `（成图${item.succeededImageCount ?? 0}·重置已扣${item.resetBilledCount}）`
                            : ''}
                        </span>
                        <span>· {timeStr}</span>
                        {item.elapsedMs ? <span>· {(item.elapsedMs / 1000).toFixed(1)}s</span> : null}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="font-mono text-caption font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      -{costFormatted}
                    </div>
                    <div className="text-micro text-slate-400">
                      {item.resetBilledCount ? '含连接重置已扣' : '已成功扣费'}
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
