import React, { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Layers,
  Link2,
  MessageSquare,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react'
import { buildAiLinkPrompt } from '../../components/settings/McpSettingsSection'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
import { useGooeyTabIndicator } from '../../hooks/useMotionEffects'
import { isImageModelConfigured } from '../../lib/apiProfiles'
import { openExternal } from '../../lib/platform'
import { REPO_ISSUES_URL } from '../../lib/repoLinks'
import { useStore } from '../../store'

export const BEGINNER_GUIDE_DISMISSED_KEY = 'siluna_beginner_guide_dismissed_v1'

export function isBeginnerGuideDismissed(): boolean {
  try {
    return localStorage.getItem(BEGINNER_GUIDE_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

export function markBeginnerGuideDismissed(): void {
  try {
    localStorage.setItem(BEGINNER_GUIDE_DISMISSED_KEY, '1')
  } catch {
    // ignore storage errors
  }
}

interface BeginnerGuideModalProps {
  isOpen: boolean
  onClose: () => void
  onSelectHighlightSkillEntry?: () => void
  onFillDemoPrompt?: () => void
  initialSection?: 'quickstart' | 'manual'
}

export const BeginnerGuideModal: React.FC<BeginnerGuideModalProps> = ({
  isOpen,
  onClose,
  onSelectHighlightSkillEntry,
  onFillDemoPrompt,
  initialSection = 'quickstart',
}) => {
  const [section, setSection] = useState<'quickstart' | 'manual'>(initialSection)
  const sectionGooey = useGooeyTabIndicator<HTMLDivElement>(`${section}:${isOpen}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'solid',
  })
  const [wakeupCopied, setWakeupCopied] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const settings = useStore((s) => s.settings)
  const prompt = useStore((s) => s.prompt)
  const activeSkillId = useStore((s) => s.activeSkillId)
  const tasksCount = useStore((s) => s.tasks.length)
  const openModelConfigWithHighlight = useStore((s) => s.openModelConfigWithHighlight)
  const openConcurrencyGuideWithHighlight = useStore((s) => s.openConcurrencyGuideWithHighlight)
  const openBillingWithHighlight = useStore((s) => s.openBillingWithHighlight)
  const setSkillEntryGuideHighlight = useStore((s) => s.setSkillEntryGuideHighlight)
  const setShowSettings = useStore((s) => s.setShowSettings)
  const showToast = useStore((s) => s.showToast)

  const isModelConfigured = isImageModelConfigured(settings)
  const completedCount =
    (isModelConfigured ? 1 : 0) +
    (prompt.trim() || activeSkillId ? 1 : 0) +
    (tasksCount > 0 ? 1 : 0)

  const handleDismissAndClose = () => {
    markBeginnerGuideDismissed()
    onClose()
  }

  useEffect(() => {
    if (!isOpen) return
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (cardRef.current?.contains(target)) return
      if (target.closest('[data-open-beginner-guide-btn]') || target.closest('[data-open-usage-manual]')) return
      markBeginnerGuideDismissed()
      onClose()
    }
    document.addEventListener('pointerdown', onPointerDownOutside, true)
    return () => document.removeEventListener('pointerdown', onPointerDownOutside, true)
  }, [isOpen, onClose])

  useCloseOnEscape(isOpen, handleDismissAndClose)

  if (!isOpen) return null

  const handleGotoModelConfig = () => {
    markBeginnerGuideDismissed()
    onClose()
    openModelConfigWithHighlight()
  }

  const handleHighlightSkillEntry = () => {
    markBeginnerGuideDismissed()
    onClose()
    setSkillEntryGuideHighlight(true)
    onSelectHighlightSkillEntry?.()
  }

  const handleFillDemo = () => {
    markBeginnerGuideDismissed()
    onClose()
    onFillDemoPrompt?.()
    setSkillEntryGuideHighlight(true)
  }

  const handleGotoBillingGuide = () => {
    markBeginnerGuideDismissed()
    onClose()
    openBillingWithHighlight()
  }

  const handleGotoConcurrencyGuide = () => {
    markBeginnerGuideDismissed()
    onClose()
    openConcurrencyGuideWithHighlight()
  }

  const handleCopyAiWakeupPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildAiLinkPrompt(Boolean(settings.aiLinkAutoSubmit)))
      setWakeupCopied(true)
      showToast('已复制外部 AI 唤醒联动提示词，可直接发给 ChatGPT / DeepSeek / 豆包 / Claude', 'success')
      window.setTimeout(() => setWakeupCopied(false), 1800)
    } catch {
      showToast('复制失败，请前往「设置 → 通用 → AI 工具集成」手动复制', 'error')
    }
  }

  const handleGotoMcpSettings = () => {
    markBeginnerGuideDismissed()
    onClose()
    setShowSettings(true, 'general')
  }

  return (
    <div
      data-beginner-guide
      data-beginner-guide-modal
      role="region"
      aria-label="新手指南弹窗"
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/40 backdrop-blur-[2px] px-3.5 py-4 sm:p-6 pointer-events-none"
      style={{
        paddingTop: 'max(16px, calc(var(--safe-area-top, 0px) + 8px))',
        paddingBottom: 'max(16px, calc(var(--safe-area-bottom, 0px) + 8px))',
      }}
    >
      <div
        ref={cardRef}
        className="pointer-events-auto w-full max-w-[680px] max-h-[82dvh] rounded-3xl bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.12] shadow-[0_24px_70px_rgba(15,23,42,0.35)] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Top Header */}
        <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.07] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black text-white dark:bg-white dark:text-black shadow-xs">
              <BookOpen className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-body font-bold text-slate-900 dark:text-white truncate">
                  新手指南 · 3 步快速上手
                </h2>
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-micro font-bold text-amber-800 dark:text-amber-300">
                  进度 {completedCount}/3
                </span>
              </div>
              <p className="text-micro text-slate-500 dark:text-slate-400 truncate mt-0.5">
                仅在未配置生图模型时自动弹出，关闭后不再显示（后续可在「设置 → 关于月帛 → 使用说明」查看）
              </p>
            </div>
          </div>

          <button
            type="button"
            data-beginner-guide-close
            aria-label="关闭新手指南"
            onClick={handleDismissAndClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Switcher Tabs */}
        <div className="px-5 pt-3 pb-2 bg-[#f8f9fc] dark:bg-[#10121a] border-b border-black/[0.05] dark:border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
          <div
            ref={sectionGooey.containerRef}
            {...sectionGooey.hostProps}
            className="siluna-gooey-host flex items-center gap-1.5"
          >
            {sectionGooey.layer}
            <button
              type="button"
              data-gooey-item
              data-active={section === 'quickstart' ? 'true' : undefined}
              data-guide-tab="quickstart"
              onClick={() => setSection('quickstart')}
              className={`h-8 px-3.5 rounded-xl text-caption font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                section === 'quickstart'
                  ? 'bg-black text-white dark:bg-white dark:text-black shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>3 步高亮引导</span>
            </button>
            <button
              type="button"
              data-gooey-item
              data-active={section === 'manual' ? 'true' : undefined}
              data-guide-tab="manual"
              onClick={() => setSection('manual')}
              className={`h-8 px-3.5 rounded-xl text-caption font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                section === 'manual'
                  ? 'bg-black text-white dark:bg-white dark:text-black shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>使用说明与常见问题</span>
            </button>
          </div>

          <a
            href={REPO_ISSUES_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-guide-issues-link
            onClick={(e) => {
              e.preventDefault()
              void openExternal(REPO_ISSUES_URL)
            }}
            className="hidden sm:inline-flex items-center gap-1 text-micro font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition"
          >
            <MessageSquare className="w-3 h-3" />
            <span>反馈问题 (GitHub)</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {!isModelConfigured && (
            <div
              data-unconfigured-model-reminder
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border-2 border-amber-500/70 bg-amber-500/[0.1] px-4 py-3 text-caption text-amber-950 shadow-xs dark:border-amber-400/60 dark:bg-amber-500/[0.15] dark:text-amber-200"
            >
              <div className="flex min-w-0 items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <span className="font-semibold">
                  还未配置生图模型：点击右侧按钮进入「分步窗口高亮引导」完成 API 配置
                </span>
              </div>
              <button
                type="button"
                data-goto-model-config
                onClick={handleGotoModelConfig}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-amber-600 px-3.5 text-caption font-semibold text-white shadow-xs transition hover:bg-amber-700 active:scale-[0.98] dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
              >
                <span>一键去配置</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {section === 'quickstart' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Step 1: 配置生图模型 */}
              <div
                data-guide-card="1"
                className="flex flex-col justify-between gap-3 rounded-2xl border-2 border-amber-500/60 bg-amber-500/[0.05] p-3.5 dark:border-amber-400/50 dark:bg-amber-500/[0.08]"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
                      <span>1. 配置生图模型</span>
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-micro font-bold ${
                        isModelConfigured
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500 text-black'
                      }`}
                    >
                      {isModelConfigured ? '已就绪' : '逐窗引导'}
                    </span>
                  </div>
                  <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                    点击进入后按 <strong>窗口 1/3 填地址 → 窗口 2/3 填 Key 测试 → 窗口 3/3 选模型保存</strong> 依次高亮框选引导。
                  </p>
                </div>
                <button
                  type="button"
                  data-guide-action-model
                  onClick={handleGotoModelConfig}
                  className="inline-flex h-8 w-full justify-center cursor-pointer items-center gap-1 rounded-xl bg-black px-3 text-caption font-semibold text-white transition hover:opacity-90 dark:bg-white dark:text-black"
                >
                  <span>{isModelConfigured ? '查看 / 分步配置模型' : '去高亮分步配置'}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Step 2: 选技能或填提示词 */}
              <div
                data-guide-card="2"
                className="flex flex-col justify-between gap-3 rounded-2xl border-2 border-black/[0.08] bg-[#f8f9fc] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.03]"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
                      <span>2. 选技能或填提示词</span>
                    </span>
                    {(prompt.trim() || activeSkillId) ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-micro font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>已填入</span>
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-micro font-semibold text-amber-800 dark:text-amber-300">
                        高亮入口
                      </span>
                    )}
                  </div>
                  <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                    点击下方按钮将<strong>高亮框选输入框下方的「✦ 选用技能」入口</strong>，可一键选用 27 个内置技能或用 <code className="font-mono">@图1</code> 引用参考图。
                  </p>
                </div>
                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    data-guide-action-skill
                    onClick={handleHighlightSkillEntry}
                    className="inline-flex h-8 w-full justify-center cursor-pointer items-center gap-1 rounded-xl bg-black/[0.08] px-3 text-caption font-semibold text-slate-900 transition hover:bg-black/[0.14] dark:bg-white/[0.12] dark:text-white dark:hover:bg-white/[0.18]"
                  >
                    <span>高亮「选用技能」入口</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  {onFillDemoPrompt && (
                    <button
                      type="button"
                      data-beginner-fill-demo
                      onClick={handleFillDemo}
                      className="inline-flex h-7 w-full justify-center cursor-pointer items-center gap-1 rounded-lg border border-black/[0.08] px-2.5 text-micro font-medium text-slate-600 transition hover:bg-black/[0.04] hover:text-slate-900 dark:border-white/[0.1] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
                    >
                      <span>填入示例词并高亮入口</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Step 3: 并发生成选择模式（同词抽卡 vs 默认子任务防拼图） */}
              <div
                data-guide-card="concurrency"
                className="flex flex-col justify-between gap-3 rounded-2xl border-2 border-amber-500/50 bg-amber-500/[0.04] p-3.5 dark:border-amber-400/40 dark:bg-amber-500/[0.06]"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Layers className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
                      <span>3. 并发生成选择模式</span>
                    </span>
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-micro font-bold text-amber-800 dark:text-amber-300">
                      {settings.concurrencyMode !== 'multiple' ? '当前：默认子任务' : '当前：单纯多生成'}
                    </span>
                  </div>
                  <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                    点击进入<strong>分步高亮选型引导</strong>：对比「<strong>单纯多生成多张</strong>（同词抽卡挑满意款）」与「<strong>默认子任务</strong>（多图分别调整、防四宫格拼图）」，并引导设置后台并发上限。
                  </p>
                </div>
                <button
                  type="button"
                  data-guide-action-concurrency
                  onClick={handleGotoConcurrencyGuide}
                  className="inline-flex h-8 w-full justify-center cursor-pointer items-center gap-1 rounded-xl bg-amber-600 px-3 text-caption font-semibold text-white transition hover:bg-amber-700 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
                >
                  <span>去高亮选择并发模式</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Step 4: 画布接图与账单 */}
              <div
                data-guide-card="3"
                className="flex flex-col justify-between gap-3 rounded-2xl border-2 border-black/[0.08] bg-[#f8f9fc] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.03]"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Wallet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>4. 画布接图与账单</span>
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-micro font-semibold text-emerald-700 dark:text-emerald-300">
                      分步引导
                    </span>
                  </div>
                  <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                    超时支持后台自动接图替换报错或一键退费关闭；点击进入账单将<strong>先高亮「查远端」拉取余额，再引导胶囊与流水筛选</strong>。
                  </p>
                </div>
                <button
                  type="button"
                  data-guide-action-billing
                  onClick={handleGotoBillingGuide}
                  className="inline-flex h-8 w-full justify-center cursor-pointer items-center gap-1 rounded-xl bg-black/[0.08] px-3 text-caption font-semibold text-slate-900 transition hover:bg-black/[0.14] dark:bg-white/[0.12] dark:text-white dark:hover:bg-white/[0.18]"
                >
                  <span>去账单（先查远端）</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Step 5: 外部 AI 唤醒 URL 与本机 MCP 接入 */}
              <div
                data-guide-card="4"
                className="sm:col-span-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border-2 border-black/[0.08] bg-[#f8f9fc] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.03]"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Link2 className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                      <span>5. 外部 AI 唤醒 URL 与本机 MCP 协议接入</span>
                    </span>
                    <code className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-micro text-slate-600 dark:bg-white/[0.09] dark:text-slate-300">
                      siluna://generate · http://127.0.0.1:7331/mcp
                    </code>
                  </div>
                  <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                    <strong>URL 唤醒：</strong>复制联动提示词发给 ChatGPT / DeepSeek / Claude / 豆包，点击 AI 生成的链接（或粘贴至月帛输入框）即可自动带入提示词生图；<strong>MCP 接入：</strong>桌面端在「设置 → 通用 → AI 工具集成」开启本机 MCP 服务后，Claude Desktop / Cursor / Copilot 可直接控制画布生图。
                  </p>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0 max-w-full sm:shrink-0">
                  <button
                    type="button"
                    data-guide-copy-ai-wakeup
                    onClick={() => void handleCopyAiWakeupPrompt()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-black/[0.1] bg-white px-3 text-micro font-semibold text-slate-800 transition hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-[#1a1d2a] dark:text-slate-100 dark:hover:bg-white/[0.08]"
                  >
                    {wakeupCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        <span>已复制唤醒词</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>复制 AI 唤醒词</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    data-guide-goto-mcp
                    onClick={handleGotoMcpSettings}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl bg-black/[0.08] px-3 text-micro font-semibold text-slate-900 transition hover:bg-black/[0.14] dark:bg-white/[0.12] dark:text-white dark:hover:bg-white/[0.18]"
                  >
                    <span>去配置 URL / MCP</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div data-usage-manual-content className="space-y-3">
              {/* 1. 并发生成选择模式深度说明（新手必看） */}
              <div className="rounded-2xl border-2 border-amber-500/40 bg-amber-500/[0.05] dark:border-amber-400/35 dark:bg-amber-500/[0.07] p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                    1. 【核心澄清】并发生成选择模式怎么选？为什么选输出 4 张却出了四宫格拼图？
                  </h3>
                  <button
                    type="button"
                    data-manual-goto-concurrency
                    onClick={handleGotoConcurrencyGuide}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-amber-600 px-3 text-micro font-bold text-white transition hover:bg-amber-700 dark:bg-amber-400 dark:text-slate-950"
                  >
                    <span>去高亮引导配置</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
                <div className="text-micro leading-relaxed text-slate-700 dark:text-slate-200 space-y-1.5">
                  <p>
                    许多新手在上传多张照片并写「分别调整这 4 张照片」、同时将生成数量设为 <code className="font-mono">×4</code> 时，发现模型返回的是一张「四宫格拼图」而非 4 张独立大图。这是因为大模型看到多张图和「4 张」字眼时，默认会在单次请求里把它们拼成网格。月帛在「<strong>设置 → 通用 → 并发生成选择模式</strong>」中提供了两种模式来彻底解决该问题：
                  </p>
                  <p>
                    • <strong>单纯多生成多张（同词抽卡）：</strong>每张并发任务都发送完全相同的提示词与全部参考图。适合<strong>同一段提示词多抽几张图挑最满意的一张</strong>（如：文生图抽卡、单图微调多出几个版本对比）。
                  </p>
                  <p>
                    • <strong>默认子任务（多图分修 · 防拼图，默认推荐）：</strong>当你上传多张参考图且生图数量 &gt; 1 时，系统会自动将任务拆分为<strong>一对一独立子任务</strong>（第 1 个子任务只携带第 1 张参考图、第 2 个子任务只携带第 2 张参考图……），并自动将提示词中的「这 4 张分别调整」改写为针对当前单图的指令，同时追加「严禁拼图/四宫格/多宫格」强约束，确保输出为<strong>多张独立的完整单图</strong>。
                  </p>
                  <p>
                    • <strong>容易混淆的两个数字：</strong>输入框底栏右侧的胶囊（如 <code className="font-mono">×1</code> ~ <code className="font-mono">×4</code>）代表<strong>「单次点击发送按钮生成几张图」</strong>（仅设置数量，切换模式请到设置页）；而设置页里的「连续提交并发数（1~8）」代表<strong>「后台最多同时并行请求几个任务」</strong>，其余任务会自动排队，不会丢失。
                  </p>
                </div>
              </div>

              {/* 2. API 配置与常见报错排查 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                    2. 如何配置生图模型与中转站 API？遇到 401 / 403 / 404 / 429 怎么办？
                  </h3>
                  <button
                    type="button"
                    data-manual-goto-model
                    onClick={handleGotoModelConfig}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-black/[0.08] dark:bg-white/[0.12] px-3 text-micro font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <span>分步配置 API</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>3 步配置流程：</strong>在「设置 → API 配置」中：① 填写接口地址（输入域名如 <code className="font-mono">https://api.openai.com</code> 或中转站地址，系统会自动补全 <code className="font-mono">/v1</code>）；② 粘贴 <code className="font-mono">sk-</code> 开头的 API Key 并点击「测试连接并获取模型」；③ 在列表中点击要使用的生图模型，<strong>最后务必点击顶部或底部的「保存」按钮</strong>（只测试不点保存不会生效）。
                  </p>
                  <p>
                    • <strong>常见报错速查：</strong><code className="font-mono">401 Unauthorized</code> 表示 Key 填错、过期或含多余空格；<code className="font-mono">403 Forbidden</code> 表示中转站令牌分组未勾选该模型权限或余额不足；<code className="font-mono">404 Not Found</code> 表示接口地址路径不对或该站点下架了此模型；<code className="font-mono">429 Too Many Requests</code> 表示触发站点速率限制，可在「设置 → 通用」将「连续提交并发数」调小为 <code className="font-mono">1</code> 或 <code className="font-mono">2</code>。
                  </p>
                  <p>
                    • <strong>请求端点格式（Images API vs Responses API）：</strong>99% 的模型使用默认的 <code className="font-mono">Images API (/v1/images/generations)</code> 即可；仅当使用部分仅支持对话流式生图的特殊端点时，才需在高级选项中切换为 <code className="font-mono">Responses API</code>。
                  </p>
                </div>
              </div>

              {/* 3. 多参考图、@图N 引用与清空策略 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  3. 多参考图怎么滑动、排序与用 <code className="font-mono">@图N</code> 引用？为什么发送后提示词没清空？
                </h3>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>多图横向滑动与拖拽排序：</strong>上传多张参考图（最多 14 张）后，参考图栏支持<strong>左右顺滑滑动浏览</strong>且防误触；<strong>长按缩略图（移动端约 220ms）或直接拖拽（桌面端）</strong>即可自由调整 <code className="font-mono">图1</code>、<code className="font-mono">图2</code> 的先后顺序。
                  </p>
                  <p>
                    • <strong><code className="font-mono">@图N</code> 精准指代：</strong>在输入框键入 <code className="font-mono">@</code> 会弹出参考图选择器，例如写「将 <code className="font-mono">@图1</code> 的角色换上 <code className="font-mono">@图2</code> 的服装，保持 <code className="font-mono">@图3</code> 的光影构图」，模型就能准确区分每张参考图的用途。
                  </p>
                  <p>
                    • <strong>发送后保留 vs 一键清空：</strong>为了方便微调提示词或连续抽卡，<strong>默认提交任务后会保留输入框中的提示词与参考图</strong>。若你想重新开始，只需点击<strong>输入框右上角的红色清空图标</strong>即可一键清空提示词、参考图与已选技能；若习惯每次发送后自动清空，可在「设置 → 通用 → 并发生成选择模式」中开启「提交任务后自动清空提示词与参考图」。
                  </p>
                </div>
              </div>

              {/* 4. 画面尺寸「自动」与 **K *:* 规格说明 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  4. 画面尺寸「自动」与 <code className="font-mono">1K 1:1</code> / <code className="font-mono">2K 16:9</code> / <code className="font-mono">4K 9:16</code> 是什么意思？
                </h3>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>默认「自动」尺寸：</strong>底部工具栏的尺寸按钮默认为「<strong>自动</strong>」，不向模型硬性锁定宽高比，由模型根据你的参考图画幅或提示词语义自适应决定最佳输出比例。
                  </p>
                  <p>
                    • <strong><code className="font-mono">**K *:*</code> 清晰度与画幅选择：</strong>点击尺寸胶囊会弹出分级面板，先选清晰度档位（<code className="font-mono">1K</code> 标准 / <code className="font-mono">2K</code> 高清 / <code className="font-mono">4K</code> 超清），再选画幅比例（如 <code className="font-mono">1:1</code> 方图、<code className="font-mono">16:9</code> 横屏、<code className="font-mono">9:16</code> 手机竖屏、<code className="font-mono">3:4</code> 小红书封面等），选中后会直观显示为 <code className="font-mono">2K 16:9</code> 格式。注意：<code className="font-mono">2K/4K</code> 生成耗时与消耗额度通常高于 <code className="font-mono">1K</code>，且部分老模型仅支持固定像素档位。
                  </p>
                </div>
              </div>

              {/* 5. 27 个内置技能、槽位自动清理与自定义技能 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  5. 27 个内置技能怎么用？技能里的可选槽位不填会怎样？
                </h3>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>选用技能与滑动查看描述：</strong>点击输入框下方的「✦ 选用技能」即可从 27 个内置专业技能中选择；选中后输入框上方的技能描述文字支持上下滑动阅读完整说明，点击「最终发送公式预览」可查看实际组装后的完整 Prompt。
                  </p>
                  <p>
                    • <strong>未填槽位自动清理：</strong>技能模板中的选填参数（如补充细节、负向约束）如果留空不填，系统在发送时会自动剔除对应的引导短语与多余标点，绝不会把空的占位符发给模型。
                  </p>
                  <p>
                    • <strong>AI 定制专属技能：</strong>在左侧「技能库」点击顶部的「AI 生成技能提示词」图标，复制规范发给 ChatGPT / DeepSeek / Claude，描述你想做的风格，再把 AI 输出的 JSON 导入即可拥有自己的专属技能卡片。
                  </p>
                </div>
              </div>

              {/* 6. 下载原图、手机相册路径与文件命名模板 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  6. 下载原图保存在手机/电脑哪里？如何自定义下载文件命名规则？
                </h3>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>保存位置与防重复保存：</strong>Android 端点击「下载原图」会直接写入系统相册 <code className="font-mono">/storage/emulated/0/Pictures/Siluna</code>（每次点击严格只保存 1 张原图，不会重复生成双份）；桌面端可在「设置 → 通用 → 下载与通知」指定本地保存文件夹或开启「每次下载前询问保存位置」。
                  </p>
                  <p>
                    • <strong>预设命名下拉框与编辑模板：</strong>在「设置 → 通用 → 下载文件命名」中，可直接点击<strong>「内置预设模板」下拉框</strong>快速切换（如 <code className="font-mono">自定义文字-序号</code>、<code className="font-mono">日期-序号</code>、<code className="font-mono">模型-提示词摘要-序号</code>），也可点击「编辑模板」在弹窗内通过下拉框自由组合第 1~4 段字段。下方的「自定义文字（如 <code className="font-mono">月帛</code>）」与「起始编号（如 <code className="font-mono">1</code>）」会实时作用于所有含序号与自定义文字的模板。
                  </p>
                </div>
              </div>

              {/* 7. 个性化背景壁纸、多图管理与顶底栏透明 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  7. 如何更换多张背景图、长按批量删除，以及让顶栏和底栏变透明？
                </h3>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>多背景图上传与长按管理：</strong>点击顶部设置按钮旁的「更换背景」图标（或进入「设置 → 外观与质感」），可<strong>连续上传多张自定义背景壁纸</strong>并随时点击切换；<strong>长按任意壁纸缩略图</strong>（或点击「管理删除」）即可勾选删除不需要的背景图。
                  </p>
                  <p>
                    • <strong>上下栏透明与字体防看不清：</strong>开启「<strong>应用上栏与下栏透明</strong>」后，顶部导航栏与底部输入区都会呈现通透毛玻璃效果；系统会自动根据背景明暗增强文字对比度与可读衬底，你还可以自由调节「背景模糊度」与「遮罩浓度」让文字更清晰。
                  </p>
                </div>
              </div>

              {/* 8. 超时自动接图、退费机制与账单查远端 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                    8. 为什么会提示网关超时（60s/120s）？后台自动接图、退费与账单怎么算？
                  </h3>
                  <button
                    type="button"
                    data-manual-goto-billing
                    onClick={handleGotoBillingGuide}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-black/[0.08] dark:bg-white/[0.12] px-3 text-micro font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <span>去账单查远端</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>网关超时与后台自动接图：</strong>2K/4K 或复杂生图常需 1~3 分钟，部分中转站网关会在 60 秒（Nginx）或 120 秒（Cloudflare）断开连接。只要请求已发往上游，月帛会保持后台接图监听，一旦图片生成完毕会自动替换报错卡片；若不想继续等待，可在任务详情点击「退费并关闭订单」，未出图的失败任务本地严格按 <code className="font-mono">$0.00</code> 计费。
                  </p>
                  <p>
                    • <strong>账单「查远端」与货币切换：</strong>在「设置 → 账单」点击「查远端」可一键拉取 OpenAI / NewAPI / OneAPI 站点的实时总额度、已用额度与剩余额度；顶部支持 <code className="font-mono">$ USD</code>（与中转站额度 1:1 对应）与 <code className="font-mono">¥ CNY</code> 切换，并可点击顶部账单胶囊切换外层显示「剩余额度」或「已扣金额」。
                  </p>
                </div>
              </div>

              {/* 9. 外部 AI 唤醒 URL（无大小限制）与本机 MCP 协议 */}
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  9. 外部 AI 唤醒链接（URL）与本机 MCP 协议怎么用？超长提示词会被截断吗？
                </h3>
                <div className="text-micro leading-relaxed text-slate-600 dark:text-slate-300 space-y-1.5">
                  <p>
                    • <strong>① URL 跨端唤醒（支持超长提示词，无大小限制）：</strong>在「设置 → 通用 → AI 工具集成」复制联动提示词发给外部 AI，AI 会在回复末尾生成 <code className="font-mono">https://siluna.meiyoutou.top/open/?prompt=...</code> 或 <code className="font-mono">siluna://generate?prompt=...</code> 链接（已迁移至自建服务器并采用 Hash 载荷传递，突破旧版 GitHub Pages 的 URL 长度限制，万字超长提示词也不会报 414 错误）。点击链接或把链接粘贴到输入框即可自动填入参数，加上 <code className="font-mono">&amp;auto=1</code> 可直接自动开画。
                  </p>
                  <p>
                    • <strong>② 本机 MCP 服务：</strong>桌面端在「设置 → 通用 → AI 工具集成」开启「启用 MCP 服务」（默认 <code className="font-mono">http://127.0.0.1:7331/mcp</code>），将生成的 <code className="font-mono">mcpServers</code> JSON 配置粘贴到 Claude Desktop / Cursor / Windsurf，外部 AI 即可直接调用月帛画布生图。
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="w-full min-w-0 px-5 py-3 border-t border-black/[0.06] dark:border-white/[0.07] bg-[#f8f9fc] dark:bg-[#10121a] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <a
            href={REPO_ISSUES_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-guide-footer-issues
            onClick={(e) => {
              e.preventDefault()
              void openExternal(REPO_ISSUES_URL)
            }}
            className="inline-flex items-center gap-1.5 text-caption font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>反馈问题与功能建议 (GitHub Issues)</span>
            <ExternalLink className="w-3 h-3" />
          </a>

          <div className="flex items-center gap-2 ml-auto">
            {section === 'quickstart' ? (
              <button
                type="button"
                onClick={() => setSection('manual')}
                className="h-8 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] text-caption font-semibold text-slate-700 dark:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition cursor-pointer"
              >
                查看详细使用说明
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSection('quickstart')}
                className="h-8 px-3 rounded-xl border border-black/[0.08] dark:border-white/[0.1] text-caption font-semibold text-slate-700 dark:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition cursor-pointer"
              >
                返回 3 步快速上手
              </button>
            )}
            <button
              type="button"
              onClick={handleDismissAndClose}
              className="h-8 px-4 rounded-xl bg-black text-white dark:bg-white dark:text-black text-caption font-semibold hover:opacity-90 transition cursor-pointer"
            >
              关闭（不再自动弹出）
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
