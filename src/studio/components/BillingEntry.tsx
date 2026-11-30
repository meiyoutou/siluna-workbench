import { useMemo } from 'react'
import { Wallet } from 'lucide-react'
import { useStore } from '../../store'
import { computeBillingSummary, formatCurrencyAmount, useBillingConfig } from '../../lib/billing'

interface BillingEntryProps {
  variant?: 'rail' | 'mobile'
}

export function BillingEntry({ variant = 'rail' }: BillingEntryProps) {
  const tasks = useStore((s) => s.tasks)
  const activeProfileId = useStore((s) => s.settings.activeProfileId)
  const activeModelId = useStore((s) => s.settings.model)
  const [config] = useBillingConfig()

  const summary = useMemo(() => {
    let resolvedProfileId = activeProfileId
    try {
      const savedV2 = localStorage.getItem('siluna_active_profile_id_v2')
      if (savedV2) resolvedProfileId = savedV2
    } catch {
      // ignore
    }
    return computeBillingSummary(tasks, config, {
      activeProfileId: resolvedProfileId,
      activeModelId,
    })
  }, [tasks, config, activeProfileId, activeModelId])

  const showRemaining = config.capsuleMode === 'remaining' && summary.remainingUsd !== null
  const primaryAmountUsd = showRemaining ? summary.remainingUsd! : summary.totalSpentUsd
  const compactAmount = formatCurrencyAmount(primaryAmountUsd, config, { compact: true })
  const fullSpent = formatCurrencyAmount(summary.totalSpentUsd, config)
  const todaySpent = formatCurrencyAmount(summary.todaySpentUsd, config)
  const fullRemaining =
    summary.remainingUsd !== null ? formatCurrencyAmount(summary.remainingUsd, config) : '未设置总额度'

  const tooltip = [
    `今日已成功扣费：${todaySpent}（${summary.todayImageCount} 张）`,
    `累计已成功扣费：${fullSpent}（${summary.totalImageCount} 张 / 成功率 ${summary.successRate}%）`,
    `当前剩余可调用：${fullRemaining}${
      summary.estimatedRemainingImages !== null ? `（约可生图 ${summary.estimatedRemainingImages} 张）` : ''
    }`,
    '点击查看扣费明细或切换「已扣/剩余」展示',
  ].join('\n')

  const openBilling = () => {
    useStore.getState().setShowSettings(true, 'billing')
  }

  if (variant === 'mobile') {
    return (
      <button
        type="button"
        data-billing-pill
        onClick={openBilling}
        title={tooltip}
        aria-label="查看账单与额度"
        className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-black/[0.07] bg-black/[0.03] px-2.5 text-micro font-mono font-semibold text-slate-700 transition hover:bg-black/[0.07] active:scale-95 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-slate-200"
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            showRemaining
              ? summary.remainingUsd! <= 0.5
                ? 'bg-amber-500'
                : 'bg-emerald-500'
              : summary.totalSpentUsd > 0
                ? 'bg-emerald-500'
                : 'bg-slate-400'
          }`}
        />
        <span>{showRemaining ? `余${compactAmount}` : compactAmount}</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      data-billing-pill
      onClick={openBilling}
      title={tooltip}
      aria-label="查看账单与额度"
      className="group flex w-[56px] flex-col items-center justify-center gap-0.5 rounded-xl border border-black/[0.06] bg-black/[0.025] px-1 py-1.5 text-slate-600 transition hover:border-black/15 hover:bg-black/[0.06] hover:text-slate-900 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.09] dark:hover:text-white cursor-pointer"
    >
      <div className="flex items-center gap-1 text-micro font-medium leading-none text-slate-400 dark:text-slate-400">
        <Wallet className="h-2.5 w-2.5 stroke-[2]" />
        <span>{showRemaining ? '余额' : '已扣'}</span>
      </div>
      <span className="max-w-full truncate font-mono text-micro font-bold leading-tight tabular-nums text-slate-800 dark:text-slate-100">
        {compactAmount}
      </span>
    </button>
  )
}
