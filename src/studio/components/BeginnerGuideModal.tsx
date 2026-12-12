import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { AlertCircle, ArrowRight, BookOpen, Braces, Check, Copy, ExternalLink, Hand, HelpCircle, KeyRound, Layers, Link2, MessageSquare, Plug, Sparkles, Wallet, X, type LucideIcon } from 'lucide-react'
import { buildAiLinkPrompt } from '../../components/settings/McpSettingsSection'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
import { useGooeyTabIndicator } from '../../hooks/useMotionEffects'
import { usePreventBackgroundScroll } from '../../hooks/usePreventBackgroundScroll'
import { isImageModelConfigured } from '../../lib/apiProfiles'
import { formatPromptAsStructuredJson } from '../../lib/importLink'
import { openExternal } from '../../lib/platform'
import { REPO_ISSUES_URL } from '../../lib/repoLinks'
import { useStore } from '../../store'
import { MAX_INPUT_IMAGES } from '../../types'
import { trapTabKey } from '../../ui/overlay'
import { IMAGE_QUALITY_TARGET, STRUCTURED_PROMPT_DESCRIPTION, STRUCTURED_PROMPT_LABEL } from '../promptGuideCopy'

export const BEGINNER_GUIDE_DISMISSED_KEY = 'siluna_beginner_guide_dismissed_v1'
const GUIDE_PROGRESS_KEY = 'siluna_beginner_guide_reviewed_v1'

export function isBeginnerGuideDismissed(): boolean {
  try {
    return localStorage.getItem(BEGINNER_GUIDE_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

export function hasBegunReadingGuide(): boolean {
  try {
    return localStorage.getItem(GUIDE_PROGRESS_KEY) !== null
  } catch {
    return false
  }
}

function markBeginnerGuideDismissed(): void {
  try {
    localStorage.setItem(BEGINNER_GUIDE_DISMISSED_KEY, '1')
  } catch {
    // Storage may be unavailable in private browsing.
  }
}

function readReviewedTopics(): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(GUIDE_PROGRESS_KEY) ?? '[]')
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

const AI_DEMO_PROMPT = '写字楼外观，鸟瞰夜景'
const JSON_DEMO_PROMPT = '把墙面换成暖白，保留窗框。'
const JSON_DEMO = formatPromptAsStructuredJson(JSON_DEMO_PROMPT)
const BODY_COPY = 'text-caption leading-relaxed text-slate-600 dark:text-slate-300'

type GuideSection = 'quickstart' | 'manual'

interface BeginnerGuideModalProps {
  isOpen: boolean
  firstRun: boolean
  onClose: () => void
  onSelectHighlightSkillEntry?: () => void
  initialSection?: GuideSection
}

interface GuideTopic {
  id: string
  title: string
  icon: LucideIcon
  badge?: string
  summary: ReactNode
  details: ReactNode
  actions?: ReactNode
}

function GuideAction({ children, onClick, secondary = false, ...attributes }: {
  children: ReactNode
  onClick: () => void
  secondary?: boolean
} & Partial<Record<`data-${string}`, boolean>>) {
  return (
    <button
      type="button"
      {...attributes}
      onClick={onClick}
      className={`inline-flex w-full min-w-0 min-h-9 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-center text-caption font-semibold cursor-pointer transition ${
        secondary
          ? 'bg-black/[0.06] text-slate-700 hover:bg-black/[0.1] dark:bg-white/[0.08] dark:text-slate-200'
          : 'bg-black text-white hover:opacity-90 dark:bg-white dark:text-black'
      }`}
    >
      {children}
    </button>
  )
}

export function BeginnerGuideModal({
  isOpen,
  firstRun,
  onClose,
  onSelectHighlightSkillEntry,
  initialSection = 'quickstart',
}: BeginnerGuideModalProps) {
  const [section, setSection] = useState<GuideSection>(initialSection)
  const [reviewed, setReviewed] = useState(readReviewedTopics)
  const [tryingSkill, setTryingSkill] = useState(false)
  const settingsOpen = useStore((s) => s.showSettings)
  const visible = isOpen && !settingsOpen && !tryingSkill
  const sectionGooey = useGooeyTabIndicator<HTMLDivElement>(`${section}:${visible}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'solid',
  })
  const [wakeupCopied, setWakeupCopied] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const settings = useStore((s) => s.settings)
  const isModelConfigured = isImageModelConfigured(settings)
  usePreventBackgroundScroll(visible, scrollRef)

  useLayoutEffect(() => {
    if (!visible) return
    if (scrollRef.current) scrollRef.current.scrollTop = scrollTop.current
    cardRef.current?.focus({ preventScroll: true })
  }, [visible])

  useEffect(() => {
    if (isOpen) setSection(initialSection)
    else setTryingSkill(false)
  }, [isOpen, initialSection])

  useEffect(() => {
    if (!isOpen || !firstRun) return
    try {
      if (localStorage.getItem(GUIDE_PROGRESS_KEY) === null) localStorage.setItem(GUIDE_PROGRESS_KEY, '[]')
    } catch {
      // Progress remains available for this session.
    }
  }, [isOpen, firstRun])

  const markReviewed = (id: string) => {
    if (!firstRun || reviewed.has(id)) return
    const next = new Set(reviewed).add(id)
    setReviewed(next)
    try {
      localStorage.setItem(GUIDE_PROGRESS_KEY, JSON.stringify([...next]))
    } catch {
      // Progress remains available for this session.
    }
  }
  const withReview = (id: string, action: () => void) => () => {
    markReviewed(id)
    action()
  }
  const switchSection = (next: GuideSection) => {
    setSection(next)
    scrollTop.current = 0
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }
  const gotoModel = useStore.getState().openModelConfigWithHighlight
  const gotoConcurrency = useStore.getState().openConcurrencyGuideWithHighlight
  const gotoBilling = useStore.getState().openBillingWithHighlight
  const gotoSettingsSection = (target: 'structured-prompt' | 'ai-integration') =>
    useStore.getState().setShowSettings(true, 'general', target)
  const gotoAi = (fillDemo = false) => {
    const state = useStore.getState()
    if (fillDemo) state.setPrompt(AI_DEMO_PROMPT)
    state.setSkillEntryGuideHighlight(true)
    setTryingSkill(true)
    onSelectHighlightSkillEntry?.()
    if (fillDemo) document.querySelector<HTMLTextAreaElement>('[data-input-card] textarea, [data-input-bar] textarea')?.focus()
  }
  const copyWakeup = async () => {
    const { showToast } = useStore.getState()
    try {
      await navigator.clipboard.writeText(buildAiLinkPrompt())
      setWakeupCopied(true)
      showToast('已复制 AI 唤醒词，可发给外部 AI。', 'success')
      window.setTimeout(() => setWakeupCopied(false), 1800)
    } catch {
      showToast('复制失败，请前往「设置 → 通用 → AI 工具集成」手动复制', 'error')
    }
  }
  const quickstart = section === 'quickstart'
  const topics: GuideTopic[] = [
    {
      id: '1', title: '配置生图模型', icon: KeyRound,
      badge: isModelConfigured ? '已配置' : '三步高亮配置',
      summary: <p>填接口地址 → 测试 API Key → 选生图模型并保存。</p>,
      details: <>
        <p>打开「设置 → API 配置」：① 填入服务商的接口地址；② 粘贴 API Key，再点「测试连接并获取模型」；③ 选生图模型，点「保存」。只测试不保存，配置不会生效。</p>
        <p>遇到 401 先检查 Key；403 检查权限和额度；404 核对地址和模型；429 可等限流解除，或调低「连续提交并发数」。请求格式以服务商文档为准。</p>
      </>,
      actions: <GuideAction data-guide-action-model={quickstart || undefined} data-manual-goto-model={!quickstart || undefined} onClick={withReview('1', gotoModel)}>去高亮分步配置 <ArrowRight className="h-3.5 w-3.5 shrink-0" /></GuideAction>,
    },
    {
      id: '2', title: '[AI] 一键优化', icon: Sparkles,
      summary: <>
        <p>输入「{AI_DEMO_PROMPT}」→ 点 <strong>[AI]</strong> → 智能匹配或手选技能。点「还原」回到原文。</p>
        <p className="font-semibold">{IMAGE_QUALITY_TARGET}</p>
      </>,
      details: <>
        <p>「智能匹配技能一键优化」会按输入挑选技能；也可以搜索并直接指定技能。优化后先检查画面要求与限制，再决定是否发送。想退回时，点输入框旁的「还原」。</p>
        <p>达标图应符合主要指令、保留指定的参考图特征，且没有明显瑕疵。</p>
      </>,
      actions: <>
        <GuideAction data-guide-action-skill onClick={withReview('2', gotoAi)}>高亮 [AI] 优化入口 <ArrowRight className="h-3.5 w-3.5 shrink-0" /></GuideAction>
        <GuideAction data-beginner-fill-demo secondary onClick={withReview('2', () => gotoAi(true))}>填入示例词</GuideAction>
      </>,
    },
    {
      id: 'json', title: 'JSON 结构化发送', icon: Braces, badge: '输入框保留原文',
      summary: <>
        <p>{STRUCTURED_PROMPT_DESCRIPTION}</p>
        <dl className="space-y-1">
          <div><dt className="font-semibold">自然语言</dt><dd>{JSON_DEMO_PROMPT}</dd></div>
          <div><dt className="font-semibold">JSON（同一句）</dt><dd><code className="block rounded-lg bg-black/[0.04] p-2 break-all dark:bg-white/[0.06]" data-guide-json-example>{JSON_DEMO}</code></dd></div>
        </dl>
      </>,
      details: <p>在「设置 → 通用」切换「{STRUCTURED_PROMPT_LABEL}」。关闭后按自然语言发送；你无需手写 JSON。分段批量发送是另一项功能。</p>,
      actions: <GuideAction data-guide-action-json onClick={withReview('json', () => gotoSettingsSection('structured-prompt'))}>去设置 JSON 发送 <ArrowRight className="h-3.5 w-3.5 shrink-0" /></GuideAction>,
    },
    {
      id: 'concurrency', title: '多参考图与并发', icon: Layers,
      summary: <>
        <p>点 <strong>+</strong> 加参考图，左右滑动图栏；在输入框键入 <strong>@图1</strong> 指定第一张图。</p>
        <p><strong>4 张分别修</strong>：加 4 张图、数量设 4，选「默认子任务」。<strong>同词出 4 张</strong>：选「单纯多生成多张」。</p>
      </>,
      details: <>
        <p>最多添加 {MAX_INPUT_IMAGES} 张。手机上长按缩略图再拖动排序；写清每张图的用途，例如「保留 @图1 的结构，参考 @图2 的材质」。不再需要本轮输入时，可用「清空」。</p>
        <p>「默认子任务」为分别修图拆成独立请求，每个请求只带对应图，减少模型误做拼图的机会。「单纯多生成多张」则复用同一段提示词和参考图生成多个版本。输出数量不等于后台同时允许的请求数；其余任务会排队。</p>
      </>,
      actions: <GuideAction data-guide-action-concurrency={quickstart || undefined} data-manual-goto-concurrency={!quickstart || undefined} onClick={withReview('concurrency', gotoConcurrency)}>去高亮选择并发模式 <ArrowRight className="h-3.5 w-3.5 shrink-0" /></GuideAction>,
    },
    {
      id: '4', title: 'AI 唤醒 · 链接导入', icon: Link2, badge: '默认仅填入',
      summary: <p>把唤醒词发给外部 AI。打开链接后，先核对导入的提示词、参考图顺序和参数，再手动发送。</p>,
      details: <p>新链接只有在你明确选择时才自动生图。参考图须另行同意才能随链接分享；需手动添加的图不会随链接导入。图未齐或草稿有冲突时，先核对，不要直接提交。</p>,
      actions: <GuideAction data-guide-copy-ai-wakeup onClick={withReview('4', () => void copyWakeup())}>
        {wakeupCopied ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}
        {wakeupCopied ? '已复制唤醒词' : '复制唤醒词'}
      </GuideAction>,
    },
    {
      id: 'mcp', title: 'AI 唤醒 · MCP 调用', icon: Plug, badge: 'Windows / macOS',
      summary: <p>在 Windows 或 macOS 安装版的「设置 → 通用 → AI 工具集成」启用 MCP。把「本机启动 JSON」复制到同一台电脑的 AI 客户端。第一次调用工具会打开月帛。</p>,
      details: <>
        <p>读取任务不需要开启写入。需要 AI 直接生图时，再开启「允许写入工具」；<code>task.create</code> 会提交真实任务，可能产生费用。若仍在生成，让 AI 用同一任务编号调用 <code>task.get</code>（<code>includeImages: true</code>）接图，不要重新提交。</p>
        <p>仅支持 HTTP 的客户端请用「复制 HTTP JSON」，并保持月帛运行。AI 可以读取任务、接图、优化提示词，以及在授权后新建画布和保存工作流。令牌只填在客户端配置，不要发进对话。手机和网页不运行本机 MCP 服务。</p>
      </>,
      actions: <GuideAction data-guide-goto-mcp onClick={withReview('mcp', () => gotoSettingsSection('ai-integration'))}>去 AI 工具集成 <ArrowRight className="h-3.5 w-3.5 shrink-0" /></GuideAction>,
    },
    {
      id: 'canvas', title: '拖动画布', icon: Hand,
      summary: <p>默认拖动空白处平移画布；鼠标移到图片或任务卡上，仍可直接点选、移动或调整大小。</p>,
      details: <p>关闭缩放栏的「抓手」可在空白处框选。按住空格或鼠标中键可在节点上拖动画布。手机可在空白处单指平移、双指缩放。</p>,
    },
    {
      id: '3', title: '超时接图与账单', icon: Wallet,
      summary: <p>网关超时不等于任务失败。卡片仍显示「后台仍可接图」时先等，别重复提交；需核对额度或扣费时，到「账单 → 查远端」。</p>,
      details: <p>若后台收到图片，任务卡会更新。如果已不再接图、结果仍缺失或账单有疑问，先「查远端」同步余额和用量，再查看服务商的订单或扣费明细，确认后决定是否重试。不同服务商的退费规则可能不同。</p>,
      actions: <GuideAction data-guide-action-billing={quickstart || undefined} data-manual-goto-billing={!quickstart || undefined} onClick={withReview('3', gotoBilling)}>去账单 · 查远端 <ArrowRight className="h-3.5 w-3.5 shrink-0" /></GuideAction>,
    },
  ]
  const title = `${topics.length} 项快速上手`
  const reviewedCount = topics.filter(({ id }) => reviewed.has(id)).length
  const allReviewed = reviewedCount === topics.length
  const canDismiss = !firstRun || allReviewed
  const dismiss = () => {
    if (!canDismiss) return
    scrollTop.current = 0
    if (firstRun) markBeginnerGuideDismissed()
    onClose()
  }
  useCloseOnEscape(visible && canDismiss, dismiss)

  if (!isOpen || settingsOpen) return null
  if (tryingSkill) {
    return (
      <button type="button" onClick={() => setTryingSkill(false)}
        className="fixed left-1/2 top-[calc(var(--safe-area-top,0px)+3.5rem)] z-[85] flex min-h-9 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-black px-3 text-caption font-semibold text-white shadow-lg dark:bg-white dark:text-black">
        <BookOpen className="h-3.5 w-3.5" /> 返回指南{firstRun && ` · ${reviewedCount}/${topics.length} 项已读`}
      </button>
    )
  }
  const issueLink = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    void openExternal(REPO_ISSUES_URL)
  }

  return (
    <div data-beginner-guide data-beginner-guide-modal
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/40 backdrop-blur-[2px] px-3.5 py-4 sm:p-6"
      style={{ paddingTop: 'max(16px, calc(var(--safe-area-top, 0px) + 8px))', paddingBottom: 'max(16px, calc(var(--safe-area-bottom, 0px) + 8px))' }}>
      <div ref={cardRef} role="dialog" aria-modal="true" aria-label="新手指南弹窗" tabIndex={-1}
        onKeyDown={(event) => trapTabKey(event.nativeEvent, cardRef.current)}
        className="siluna-modal-spring flex w-full max-w-[680px] max-h-[82dvh] flex-col overflow-hidden rounded-3xl border border-black/[0.08] bg-white shadow-[0_24px_70px_rgba(15,23,42,0.35)] outline-none dark:border-white/[0.12] dark:bg-[#141620]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/[0.06] px-4 py-3 dark:border-white/[0.07] sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black text-white dark:bg-white dark:text-black">
              <BookOpen className="h-4 w-4" />
            </span>
            <h2 className="text-body font-bold text-slate-900 dark:text-white">新手指南 · {title}</h2>
          </div>
          <button type="button" data-beginner-guide-close aria-label="关闭新手指南" onClick={dismiss} disabled={!canDismiss}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-500 hover:bg-black/[0.05] disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-white/[0.08]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/[0.05] bg-[#f8f9fc] px-4 py-2 dark:border-white/[0.06] dark:bg-[#10121a] sm:px-5">
          <div ref={sectionGooey.containerRef} {...sectionGooey.hostProps} className="siluna-gooey-host flex min-w-0 flex-wrap items-center gap-1.5">
            {sectionGooey.layer}
            {([
              ['quickstart', title, Sparkles],
              ['manual', '详细使用说明', HelpCircle],
            ] as const).map(([tab, label, Icon]) => (
              <button key={tab} type="button" data-gooey-item data-active={section === tab ? 'true' : undefined} data-guide-tab={tab}
                aria-pressed={section === tab} onClick={() => switchSection(tab)}
                className={`flex min-h-8 cursor-pointer items-center gap-1.5 rounded-xl px-2.5 text-caption font-semibold transition sm:px-3.5 ${section === tab
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-slate-600 hover:bg-black/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.07]'}`}>
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {label}
              </button>
            ))}
          </div>
          <a href={REPO_ISSUES_URL} target="_blank" rel="noopener noreferrer" data-guide-issues-link onClick={issueLink}
            className="hidden items-center gap-1 text-micro font-semibold text-slate-500 sm:inline-flex">
            <MessageSquare className="h-3 w-3" /> 反馈问题 <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <div ref={scrollRef} onScroll={(event) => { scrollTop.current = event.currentTarget.scrollTop }}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
          {!isModelConfigured && (
            <div data-unconfigured-model-reminder className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/60 bg-amber-500/10 p-3 text-caption text-amber-950 dark:text-amber-200">
              <p className="flex min-w-0 items-center gap-1.5 font-semibold"><AlertCircle className="h-4 w-4 shrink-0" /> 还未配置生图模型。</p>
              <button type="button" data-goto-model-config onClick={withReview('1', gotoModel)}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-amber-700 px-3 font-semibold text-white dark:bg-amber-400 dark:text-slate-950">
                一键去配置 <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          )}
          <div data-usage-manual-content={quickstart ? undefined : true} className={quickstart ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'space-y-3'}>
            {topics.map(({ id, title: topicTitle, icon: Icon, badge, summary, details, actions }, index) => (
              <article key={id} data-guide-card={quickstart ? id : undefined} data-guide-topic={!quickstart ? id : undefined}
                className="flex min-w-0 flex-col gap-3 rounded-2xl border border-black/[0.08] bg-[#f8f9fc] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.03]">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <h3 className="flex min-w-0 items-center gap-1.5 text-body-sm font-bold text-slate-900 dark:text-white">
                    <Icon className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <span>{index + 1}. {topicTitle}</span>
                  </h3>
                  {badge && <span data-guide-badge className="max-w-full rounded-lg bg-emerald-500/15 px-2 py-0.5 text-micro font-semibold text-emerald-800 dark:text-emerald-200">{badge}</span>}
                </div>
                <div className={`space-y-1.5 ${BODY_COPY}`}>{summary}{!quickstart && details}</div>
                <div className="mt-auto grid min-w-0 gap-1.5">
                  {actions}
                  {firstRun && <button type="button" data-guide-review onClick={() => markReviewed(id)} aria-disabled={reviewed.has(id)}
                    aria-label={`${reviewed.has(id) ? '已读' : '标为已读'}：${topicTitle}`}
                    className="flex min-h-9 items-center justify-center gap-1 rounded-xl border border-black/[0.08] px-2 text-caption font-semibold text-slate-700 hover:bg-black/[0.05] aria-disabled:text-emerald-800 dark:border-white/[0.1] dark:text-slate-200 dark:hover:bg-white/[0.06] dark:aria-disabled:text-emerald-300">
                    {reviewed.has(id) && <Check className="h-3.5 w-3.5 shrink-0" />}
                    {reviewed.has(id) ? '已读' : '标为已读'}
                  </button>}
                </div>
              </article>
            ))}
          </div>
          {!quickstart && (
            <details className={`rounded-2xl border border-black/[0.08] p-3.5 dark:border-white/[0.1] ${BODY_COPY}`}>
              <summary className="cursor-pointer font-bold text-slate-900 dark:text-white">进阶内容</summary>
              <div className="mt-3 space-y-2">
                <p><strong>尺寸与 DPI：</strong>从「尺寸」选像素档位与比例；DPI 是导出密度信息，不会凭空增加像素。</p>
                <p><strong>工作区长按：</strong>在手机长按工作区切换入口（桌面可右键），打开工作区管理。</p>
                <p><strong>外观：</strong>在背景入口连续添加壁纸，长按管理；可选顶底栏透明。在「设置 → 外观与质感」管理应用图标。</p>
                <p><strong>下载与技能库：</strong>Android 原图可保存到系统相册；下载命名在「设置 → 通用」调整。技能库支持选择模板或导入自定义技能。</p>
              </div>
            </details>
          )}
        </div>
        <div className="flex w-full shrink-0 flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] bg-[#f8f9fc] px-4 py-2.5 dark:border-white/[0.07] dark:bg-[#10121a]">
          {firstRun && <p role="status" className={`w-full ${BODY_COPY}`}>
            已读 {reviewedCount}/{topics.length} 项。{allReviewed ? '现在可以关闭指南。' : '点击每项的操作入口或「标为已读」后即可关闭，无需实际调用服务。'}
          </p>}
          <a href={REPO_ISSUES_URL} target="_blank" rel="noopener noreferrer" data-guide-footer-issues onClick={issueLink}
            className="inline-flex items-center gap-1 text-caption text-slate-600 dark:text-slate-300">反馈问题 <ExternalLink className="h-3 w-3" /></a>
          <button type="button" onClick={() => switchSection(quickstart ? 'manual' : 'quickstart')}
            className="ml-auto min-h-8 cursor-pointer rounded-xl bg-black/[0.06] px-2.5 text-caption font-semibold text-slate-700 dark:bg-white/[0.08] dark:text-slate-200">
            {quickstart ? '查看详细使用说明' : `返回 ${title}`}
          </button>
          <button type="button" onClick={dismiss} disabled={!canDismiss}
            className="min-h-8 cursor-pointer rounded-xl bg-black px-3 text-caption font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-black">
            关闭指南
          </button>
        </div>
      </div>
    </div>
  )
}
