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
  Link2,
  MessageSquare,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react'
import { buildAiLinkPrompt } from '../../components/settings/McpSettingsSection'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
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
  const [wakeupCopied, setWakeupCopied] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const settings = useStore((s) => s.settings)
  const prompt = useStore((s) => s.prompt)
  const activeSkillId = useStore((s) => s.activeSkillId)
  const tasksCount = useStore((s) => s.tasks.length)
  const openModelConfigWithHighlight = useStore((s) => s.openModelConfigWithHighlight)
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
          <div className="flex items-center gap-1.5">
            <button
              type="button"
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
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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

              {/* Step 3: 画布接图与账单 */}
              <div
                data-guide-card="3"
                className="flex flex-col justify-between gap-3 rounded-2xl border-2 border-black/[0.08] bg-[#f8f9fc] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.03]"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Wallet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>3. 画布接图与账单</span>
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

              {/* Step 4: 外部 AI 唤醒 URL 与本机 MCP 接入 */}
              <div
                data-guide-card="4"
                className="sm:col-span-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border-2 border-black/[0.08] bg-[#f8f9fc] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.03]"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-caption font-bold text-slate-900 dark:text-white">
                      <Link2 className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                      <span>4. 外部 AI 唤醒 URL 与本机 MCP 协议接入</span>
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
              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  1. 如何配置生图模型与中转站 API？
                </h3>
                <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                  在「设置 → API 配置」中，按 3 个步骤窗口操作：① 填写接口地址（支持 OpenAI 官方或兼容中转站如 <code className="font-mono">https://xxx/v1</code>）；② 粘贴 <code className="font-mono">sk-</code> 开头的密钥并点击「测试连接并获取模型」；③ 勾选要使用的画图模型（如 <code className="font-mono">gpt-image-1</code>、<code className="font-mono">flux</code>、<code className="font-mono">dall-e-3</code>）并点击右下角「保存当前配置」。
                </p>
              </div>

              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  2. 如何使用 27 个内置技能与 @图N 多参考图？
                </h3>
                <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                  点击输入框下方的「✦ 选用技能」按钮即可浏览并套用内置专业模板；在左侧「技能库」还可点击「AI 生成技能提示词」图标一键复制规范给外部 AI 定制专属技能。上传参考图后，在输入框键入 <code className="font-mono">@图1</code>、<code className="font-mono">@图2</code> 可精确指定参考图角色。
                </p>
              </div>

              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  3. 外部 AI 唤醒链接（URL）与本机 MCP 协议怎么用？
                </h3>
                <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                  <strong>① URL 跨端唤醒：</strong>在「设置 → 通用 → AI 工具集成」复制联动提示词发给外部 AI，AI 会在回复末尾附上 <code className="font-mono">https://siluna.meiyoutou.top/open/?prompt=...&amp;size=1024x1024</code> 或 <code className="font-mono">siluna://generate?prompt=...</code> 链接；点击链接或将链接直接粘贴到月帛输入框即可自动填入提示词（附加 <code className="font-mono">&amp;auto=1</code> 可直接触发生成）。<br />
                  <strong>② 本机 MCP 服务：</strong>桌面端在「设置 → 通用 → AI 工具集成」开启「启用 MCP 服务」（默认地址 <code className="font-mono">http://127.0.0.1:7331/mcp</code>），复制生成的 <code className="font-mono">mcpServers</code> JSON 配置到 Claude Desktop / Cursor / Windsurf，即可让外部 Agent 直接读写画布与发起生图任务。
                </p>
              </div>

              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  4. 为什么连接超时？后台自动接图与退费如何工作？
                </h3>
                <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                  高分辨率生图耗时较长（默认超时上限 10 分钟）。若超时但请求已送达上游，月帛会保留后台接图通道，一旦上游返回图片将自动替换报错卡片；若不想继续等待，可在任务详情点击「退费并关闭订单」，未成功任务严格按 <code className="font-mono">$0.00</code> 计费。
                </p>
              </div>

              <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-[#f8f9fc] dark:bg-white/[0.03] p-3.5 space-y-1.5">
                <h3 className="text-caption font-bold text-slate-900 dark:text-white">
                  5. 账单「查远端」与流水筛选怎么用？
                </h3>
                <p className="text-micro leading-relaxed text-slate-600 dark:text-slate-300">
                  在「设置 → 账单」中，默认以美元/额度（<code className="font-mono">$ USD</code>，与中转站额度 1:1）展示；第 1 步点击「查远端」即可自动探测 OpenAI / NewAPI / OneAPI 站点的剩余额度与模型单价；第 2 步可切换外层数字胶囊展示「剩余额度」或「已扣」，并按时间（今日/近7天/近30天）、模型与关键词筛选流水。
                </p>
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
