import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { OdometerText } from '../../hooks/useMotionEffects'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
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
  const [config, updateConfig] = useBillingConfig()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [popoverRect, setPopoverRect] = useState<{ top: number; left: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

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
    '点击查看账单速览或进入完整流水',
  ].join('\n')

  useEffect(() => {
    if (!popoverOpen) return
    const handleOutside = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (
        target &&
        !buttonRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setPopoverOpen(false)
      }
    }
    window.addEventListener('pointerdown', handleOutside)
    return () => window.removeEventListener('pointerdown', handleOutside)
  }, [popoverOpen])

  useCloseOnEscape(popoverOpen, () => setPopoverOpen(false))

  const togglePopover = () => {
    if (popoverOpen) {
      setPopoverOpen(false)
      return
    }
    const rect = buttonRef.current?.getBoundingClientRect()
    if (rect) {
      const popoverWidth = 248
      const left = Math.max(12, Math.min(rect.right - popoverWidth, window.innerWidth - popoverWidth - 12))
      const top = Math.min(rect.bottom + 8, window.innerHeight - 240)
      setPopoverRect({ top, left })
    } else {
      setPopoverRect({ top: 56, left: 16 })
    }
    setPopoverOpen(true)
  }

  const openFullBilling = () => {
    setPopoverOpen(false)
    useStore.getState().setShowSettings(true, 'billing')
  }

  const popoverNode =
    popoverOpen &&
    popoverRect &&
    typeof document !== 'undefined' &&
    createPortal(
      <div
        ref={popoverRef}
        data-billing-popover
        style={{ top: popoverRect.top, left: popoverRect.left }}
        className="siluna-present-popover fixed z-[9999] w-[248px] space-y-2.5 rounded-2xl border border-black/10 bg-white/96 p-3.5 text-caption shadow-2xl backdrop-blur-2xl dark:border-white/15 dark:bg-[#171923]/96"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] pb-2 dark:border-white/[0.08]">
          <span className="font-semibold text-slate-800 dark:text-slate-100">账单消费速览</span>
          <span className="font-mono text-micro text-slate-400">成功率 {summary.successRate}%</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-black/[0.035] p-2 dark:bg-white/[0.05]">
            <div className="text-[11px] text-slate-400">今日消费</div>
            <div className="mt-0.5 font-mono text-[13px] font-bold text-slate-900 dark:text-white">
              {todaySpent}
            </div>
            <div className="text-[10px] text-slate-400">{summary.todayImageCount} 张生图</div>
          </div>
          <div className="rounded-xl bg-black/[0.035] p-2 dark:bg-white/[0.05]">
            <div className="text-[11px] text-slate-400">累计消费</div>
            <div className="mt-0.5 font-mono text-[13px] font-bold text-slate-900 dark:text-white">
              {fullSpent}
            </div>
            <div className="text-[10px] text-slate-400">{summary.totalImageCount} 张生图</div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-black/[0.025] px-2.5 py-1.5 dark:bg-white/[0.04]">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">剩余可用额度</span>
          <span className="font-mono text-caption font-semibold text-slate-800 dark:text-slate-100">
            {fullRemaining}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">胶囊展示</span>
          <div className="flex rounded-lg bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
            <button
              type="button"
              data-billing-capsule-mode="spent"
              onClick={() => updateConfig({ capsuleMode: 'spent' })}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                config.capsuleMode !== 'remaining'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              已扣金额
            </button>
            <button
              type="button"
              data-billing-capsule-mode="remaining"
              onClick={() => updateConfig({ capsuleMode: 'remaining' })}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                config.capsuleMode === 'remaining'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              剩余额度
            </button>
          </div>
        </div>

        <button
          type="button"
          data-open-full-billing
          onClick={openFullBilling}
          className="flex w-full items-center justify-center rounded-xl bg-black py-1.5 text-caption font-semibold text-white transition hover:opacity-90 dark:bg-white dark:text-black cursor-pointer"
        >
          查看完整账单与流水 →
        </button>
      </div>,
      document.body,
    )

  if (variant === 'mobile') {
    return (
      <>
        <button
          ref={buttonRef}
          type="button"
          data-billing-pill
          onClick={togglePopover}
          title={tooltip}
          aria-label="查看账单"
          className={`flex h-6.5 shrink-0 items-center justify-center rounded-full border px-2 text-[11px] font-mono font-semibold tabular-nums transition active:scale-95 ${
            darkChrome
              ? 'border-white/20 bg-white/12 text-white hover:bg-white/20'
              : 'border-black/[0.07] bg-black/[0.03] text-slate-700 hover:bg-black/[0.07] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-slate-200'
          }`}
        >
          <OdometerText text={compactAmount} />
        </button>
        {popoverNode}
      </>
    )
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-billing-pill
        onClick={togglePopover}
        title={tooltip}
        aria-label="查看账单"
        className="group flex h-8 w-[56px] items-center justify-center rounded-xl border border-black/[0.06] bg-black/[0.025] px-1.5 text-slate-700 transition hover:border-black/15 hover:bg-black/[0.06] hover:text-slate-900 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-200 dark:hover:bg-white/[0.09] dark:hover:text-white cursor-pointer"
      >
        <span className="max-w-full truncate font-mono text-micro font-bold leading-none tabular-nums">
          <OdometerText text={compactAmount} />
        </span>
      </button>
      {popoverNode}
    </>
  )
}
