import React, { useMemo, useState } from 'react'
import {
  Wallet,
  RefreshCw,
  Download,
  RotateCcw,
  CheckCircle2,
  Sliders,
  ExternalLink,
} from 'lucide-react'
import { useStore } from '../../../store'
import { getCachedImage } from '../../../lib/imageCache'
import {
  computeBillingSummary,
  convertFromUsd,
  convertToUsd,
  formatCurrencyAmount,
  probeRemoteBalance,
  resolveModelUnitPriceUsd,
  useBillingConfig,
} from '../../../lib/billing'
import type { ApiProfile } from './SettingsModal'

interface BillingSettingsSectionProps {
  profiles: ApiProfile[]
  activeProfileId: string
  onNotify: (msg: string) => void
  onCloseSettings?: () => void
}

export const BillingSettingsSection: React.FC<BillingSettingsSectionProps> = ({
  profiles,
  activeProfileId,
  onNotify,
  onCloseSettings,
}) => {
  const tasks = useStore((s) => s.tasks)
  const storeModel = useStore((s) => s.settings.model)
  const [config, updateConfig] = useBillingConfig()
  const [selectedProfileId, setSelectedProfileId] = useState<string>('all')
  const [isProbingBalance, setIsProbingBalance] = useState(false)

  const targetProfile = useMemo(() => {
    const id = selectedProfileId === 'all' ? activeProfileId : selectedProfileId
    return profiles.find((p) => p.id === id) || profiles[0]
  }, [profiles, selectedProfileId, activeProfileId])

  const activeModelId = targetProfile?.models?.[0] || storeModel || 'gpt-image-2.5'

  const summary = useMemo(
    () =>
      computeBillingSummary(tasks, config, {
        filterProfileId: selectedProfileId,
        activeProfileId: targetProfile?.id || activeProfileId,
        activeModelId,
      }),
    [tasks, config, selectedProfileId, targetProfile, activeProfileId, activeModelId],
  )

  const currentBudgetDisplay = useMemo(() => {
    const pid = targetProfile?.id || activeProfileId
    const usd = config.profileBudgetsUsd[pid]
    if (typeof usd !== 'number' || usd <= 0) return ''
    return convertFromUsd(usd, config).toFixed(2)
  }, [config, targetProfile, activeProfileId])

  const [budgetDraft, setBudgetDraft] = useState<string>(currentBudgetDisplay)
  const [customUnitDraft, setCustomUnitDraft] = useState<string>(() =>
    typeof config.customPricePerImageUsd === 'number'
      ? convertFromUsd(config.customPricePerImageUsd, config).toFixed(3)
      : '',
  )

  const symbol = config.currency === 'CNY' ? '¥' : '$'
  const currentUnitUsd = resolveModelUnitPriceUsd(activeModelId, 'auto', 'auto', config)
  const currentUnitFormatted = formatCurrencyAmount(currentUnitUsd, config, { precision: 3 })

  const handleProbeRemote = async () => {
    if (!targetProfile) return
    setIsProbingBalance(true)
    try {
      const snap = await probeRemoteBalance(targetProfile.apiUrl, targetProfile.apiKey)
      updateConfig({
        remoteBalances: {
          ...config.remoteBalances,
          [targetProfile.id]: snap,
        },
        capsuleMode: 'remaining',
      })
      onNotify(
        `已同步「${targetProfile.name}」远端剩余额度：${formatCurrencyAmount(snap.remainingUsd, config)}`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err))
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
      updateConfig({ customPricePerImageUsd: null })
      onNotify('已恢复按 CC Switch 预设模型价格表自动核算')
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 0) {
      onNotify('请输入有效的单张计费金额')
      return
    }
    const usd = Number(convertToUsd(parsed, config).toFixed(6))
    updateConfig({ customPricePerImageUsd: usd })
    onNotify(`已设置全局单张扣费单价为 ${symbol}${parsed.toFixed(3)} / 张`)
  }

  const handleExportCsv = () => {
    if (summary.records.length === 0) {
      onNotify('当前暂无已成功扣费记录可导出')
      return
    }
    const header = ['时间', '任务ID', '配置名称', '模型', '尺寸', '质量', '成功张数', `单价(${config.currency})`, `实扣金额(${config.currency})`, '耗时(秒)', '提示词']
    const rows = summary.records.map((r) => [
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
    onNotify(`已导出 ${summary.records.length} 条成功扣费账单明细`)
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
    <div data-billing-panel className="p-4 sm:p-6 space-y-5">
      {/* 1. 顶部筛选与胶囊展示模式切换栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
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
            className="h-8 rounded-xl border border-black/[0.08] bg-white px-2.5 text-caption font-medium text-slate-800 outline-none dark:border-white/[0.1] dark:bg-[#1a1d2a] dark:text-slate-100"
          >
            <option value="all">全部 API 配置汇总</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 胶囊显示切换：累计已扣 vs 剩余可用 */}
          <div className="inline-flex items-center rounded-xl border border-black/[0.06] bg-black/[0.03] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.05]">
            <button
              type="button"
              onClick={() => updateConfig({ capsuleMode: 'spent' })}
              className={`h-7 rounded-lg px-2.5 text-micro font-semibold transition cursor-pointer ${
                config.capsuleMode === 'spent'
                  ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              胶囊显示：已扣总计
            </button>
            <button
              type="button"
              onClick={() => updateConfig({ capsuleMode: 'remaining' })}
              className={`h-7 rounded-lg px-2.5 text-micro font-semibold transition cursor-pointer ${
                config.capsuleMode === 'remaining'
                  ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              胶囊显示：剩余可用
            </button>
          </div>

          {/* 币种切换 */}
          <div className="inline-flex items-center rounded-xl border border-black/[0.06] bg-black/[0.03] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.05]">
            <button
              type="button"
              onClick={() => {
                const nextConfig = { ...config, currency: 'CNY' as const }
                updateConfig({ currency: 'CNY' })
                if (typeof config.customPricePerImageUsd === 'number') {
                  setCustomUnitDraft(convertFromUsd(config.customPricePerImageUsd, nextConfig).toFixed(3))
                }
              }}
              className={`h-7 rounded-lg px-2 text-micro font-mono font-semibold transition cursor-pointer ${
                config.currency === 'CNY'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              ¥ CNY
            </button>
            <button
              type="button"
              onClick={() => {
                const nextConfig = { ...config, currency: 'USD' as const }
                updateConfig({ currency: 'USD' })
                if (typeof config.customPricePerImageUsd === 'number') {
                  setCustomUnitDraft(convertFromUsd(config.customPricePerImageUsd, nextConfig).toFixed(3))
                }
              }}
              className={`h-7 rounded-lg px-2 text-micro font-mono font-semibold transition cursor-pointer ${
                config.currency === 'USD'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              $ USD
            </button>
          </div>
        </div>
      </div>

      {/* 2. 四宫格核心账单指标卡（CC Switch 风格） */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* 卡片 A：剩余可调用费用 */}
        <div className="rounded-2xl border border-black/[0.06] bg-white p-3.5 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="text-micro font-semibold text-slate-400">剩余可调用费用</span>
            <button
              type="button"
              onClick={() => void handleProbeRemote()}
              disabled={isProbingBalance}
              title="从中转站/网关查询实时剩余额度"
              className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2 py-0.5 text-micro font-medium text-slate-600 hover:bg-black hover:text-white dark:bg-white/[0.08] dark:text-slate-300 dark:hover:bg-white dark:hover:text-black transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-2.5 h-2.5 ${isProbingBalance ? 'animate-spin' : ''}`} />
              <span>{isProbingBalance ? '查询中' : '查远端'}</span>
            </button>
          </div>
          <div className="font-mono text-title font-bold text-slate-900 dark:text-white tabular-nums">
            {summary.remainingUsd !== null ? formatCurrencyAmount(summary.remainingUsd, config) : '未设预算'}
          </div>
          <div className="text-micro text-slate-400 truncate">
            {summary.estimatedRemainingImages !== null
              ? `约可继续生成 ${summary.estimatedRemainingImages} 张图`
              : '可在下方设置总额度或点「查远端」'}
          </div>
        </div>

        {/* 卡片 B：今日已成功扣费 */}
        <div className="rounded-2xl border border-black/[0.06] bg-white p-3.5 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] flex flex-col justify-between gap-1.5">
          <span className="text-micro font-semibold text-slate-400">今日已成功扣费</span>
          <div className="font-mono text-title font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrencyAmount(summary.todaySpentUsd, config)}
          </div>
          <div className="text-micro text-slate-400 truncate">
            今日成功 {summary.todayTaskCount} 次 · 出图 {summary.todayImageCount} 张
          </div>
        </div>

        {/* 卡片 C：本月已成功扣费 */}
        <div className="rounded-2xl border border-black/[0.06] bg-white p-3.5 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] flex flex-col justify-between gap-1.5">
          <span className="text-micro font-semibold text-slate-400">本月已成功扣费</span>
          <div className="font-mono text-title font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrencyAmount(summary.monthSpentUsd, config)}
          </div>
          <div className="text-micro text-slate-400 truncate">
            本月成功 {summary.monthTaskCount} 次 · 出图 {summary.monthImageCount} 张
          </div>
        </div>

        {/* 卡片 D：累计已成功扣费 & 成功率 */}
        <div className="rounded-2xl border border-black/[0.06] bg-white p-3.5 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="text-micro font-semibold text-slate-400">累计已成功扣费</span>
            <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.5 font-mono text-micro font-semibold text-emerald-700 dark:text-emerald-300">
              成功率 {summary.successRate}%
            </span>
          </div>
          <div className="font-mono text-title font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {formatCurrencyAmount(summary.totalSpentUsd, config)}
          </div>
          <div className="text-micro text-slate-400 truncate">
            累计成图 {summary.totalImageCount} 张 · 失败 {summary.totalFailedTasks} 次不计费
          </div>
        </div>
      </div>

      {/* 3. 可用总额度与单价校准（参考 CC Switch 定价面板） */}
      <div className="rounded-2xl border border-black/[0.06] bg-white p-4 shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-caption font-semibold text-slate-800 dark:text-slate-100">
            <Sliders className="w-3.5 h-3.5 text-slate-400" />
            <span>额度预算与单张费率设置（支持计算剩余可调用费用）</span>
          </div>
          <span className="text-micro font-mono text-slate-400">
            当前模型 ({activeModelId}) 核算单价：{currentUnitFormatted}/张
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* 设置配置可用总额度 */}
          <div className="flex flex-col gap-1">
            <label className="text-micro text-slate-500 dark:text-slate-400">
              「{targetProfile?.name || '当前配置'}」初始/充值总额度（{symbol}）
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.01"
                min="0"
                value={budgetDraft}
                onChange={(e) => setBudgetDraft(e.target.value)}
                placeholder={`例如 50.00（自动算剩余额度）`}
                className="h-8 flex-1 min-w-0 rounded-xl border border-black/[0.08] bg-[#f8f9fb] px-3 text-caption font-mono text-slate-800 outline-none focus:border-black dark:border-white/[0.1] dark:bg-[#11131b] dark:text-slate-100 dark:focus:border-white"
              />
              <button
                type="button"
                onClick={handleSaveBudget}
                className="h-8 shrink-0 rounded-xl bg-black px-3 text-micro font-semibold text-white hover:opacity-90 dark:bg-white dark:text-black cursor-pointer"
              >
                保存额度
              </button>
            </div>
          </div>

          {/* 自定义单张生图扣费单价 */}
          <div className="flex flex-col gap-1">
            <label className="text-micro text-slate-500 dark:text-slate-400">
              自定义每张生图单价（{symbol}/张，留空则按模型标准价）
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.01"
                min="0"
                value={customUnitDraft}
                onChange={(e) => setCustomUnitDraft(e.target.value)}
                placeholder={`默认自动匹配（当前 ${currentUnitFormatted}）`}
                className="h-8 flex-1 min-w-0 rounded-xl border border-black/[0.08] bg-[#f8f9fb] px-3 text-caption font-mono text-slate-800 outline-none focus:border-black dark:border-white/[0.1] dark:bg-[#11131b] dark:text-slate-100 dark:focus:border-white"
              />
              <button
                type="button"
                onClick={handleSaveCustomUnitPrice}
                className="h-8 shrink-0 rounded-xl border border-black/[0.1] bg-white px-3 text-micro font-semibold text-slate-700 hover:bg-black hover:text-white dark:border-white/[0.12] dark:bg-[#1a1d2a] dark:text-slate-200 dark:hover:bg-white dark:hover:text-black transition cursor-pointer"
              >
                应用单价
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4. 已成功扣费明细流水表 */}
      <div className="rounded-2xl border border-black/[0.06] bg-white shadow-2xs dark:border-white/[0.07] dark:bg-[#181b26] overflow-hidden">
        <div className="px-4 py-3 border-b border-black/[0.05] dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="text-caption font-bold text-slate-800 dark:text-slate-100">
              已成功扣费流水明细
            </span>
            <span className="text-micro font-mono text-slate-400">
              （共 {summary.records.length} 笔 · 仅统计已成功出图任务）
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

        {summary.records.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-1">
            <Wallet className="w-6 h-6 mx-auto text-slate-300 dark:text-slate-600" />
            <div className="text-caption font-medium text-slate-500 dark:text-slate-400">
              暂无已成功扣费的生图记录
            </div>
            <div className="text-micro text-slate-400">
              当任务成功生成图片后，将在此自动记录每次调用的模型、张数与实扣金额
            </div>
          </div>
        ) : (
          <div className="max-h-[260px] overflow-y-auto divide-y divide-black/[0.04] dark:divide-white/[0.05]">
            {summary.records.slice(0, 100).map((item) => {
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
                    <div className="text-micro text-slate-400">已成功扣费</div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
