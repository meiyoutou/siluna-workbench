import { useMemo } from 'react'
import { OdometerText } from '../../hooks/useMotionEffects'
import { useStore } from '../../store'
import { computeBillingSummary, formatCurrencyAmount, useBillingConfig } from '../../lib/billing'

interface BillingEntryProps {
  variant?: 'rail' | 'mobile'
  darkChrome?: boolean
}

export function BillingEntry({ variant = 'rail', darkChrome = false }: BillingEntryProps) {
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
        aria-label="查看账单"
        className={`flex h-8 shrink-0 items-center justify-center rounded-full border px-2.5 text-micro font-mono font-bold tabular-nums transition active:scale-95 ${
          darkChrome
            ? 'border-white/20 bg-white/12 text-white hover:bg-white/20'
            : 'border-black/[0.07] bg-black/[0.03] text-slate-700 hover:bg-black/[0.07] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-slate-200'
        }`}
      >
        <OdometerText text={compactAmount} />
      </button>
    )
  }

  return (
    <button
      type="button"
      data-billing-pill
      onClick={openBilling}
      title={tooltip}
      aria-label="查看账单"
      className="group flex h-8 w-[56px] items-center justify-center rounded-xl border border-black/[0.06] bg-black/[0.025] px-1.5 text-slate-700 transition hover:border-black/15 hover:bg-black/[0.06] hover:text-slate-900 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-200 dark:hover:bg-white/[0.09] dark:hover:text-white cursor-pointer"
    >
      <span className="max-w-full truncate font-mono text-micro font-bold leading-none tabular-nums">
        <OdometerText text={compactAmount} />
      </span>
    </button>
  )
}
