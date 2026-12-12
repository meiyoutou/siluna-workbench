import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isMobile, isTauri } from '../../lib/platform'
import { useStore } from '../../store'
import wakeupSkill from '../../../skills/siluna-wakeup/SKILL.md?raw'

export function buildAiLinkPrompt(): string {
  const prompt = wakeupSkill.match(/<!-- wakeup-prompt -->([\s\S]+?)<!-- \/wakeup-prompt -->/)?.[1].trim()
  if (!prompt) throw new Error('缺少外部 AI 联动提示词')
  return prompt
}

interface McpStatus {
  enabled: boolean
  running: boolean
  port: number
  writeEnabled: boolean
  localLaunchEnabled: boolean
  launcherCommand: string | null
  token: string
  error: string | null
}

interface AuditEntry {
  tool: string
  at: number
  elapsedMs: number
  ok: boolean
  detail: string
}

const ROW = 'flex items-center justify-between gap-3'

export default function McpSettingsSection() {
  const showToast = useStore((s) => s.showToast)
  const aiLinkAutoSubmit = useStore((s) => Boolean(s.settings.aiLinkAutoSubmit))
  const setSettings = useStore((s) => s.setSettings)
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [port, setPort] = useState('7331')
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [promptCopied, setPromptCopied] = useState(false)
  const aiLinkPrompt = buildAiLinkPrompt()

  const copyAiLinkPrompt = async () => {
    try {
      await navigator.clipboard.writeText(aiLinkPrompt)
      setPromptCopied(true)
      showToast('已复制 AI 联动提示词', 'success')
      window.setTimeout(() => setPromptCopied(false), 1600)
    } catch {
      showToast('复制失败，请长按文本手动复制', 'error')
    }
  }

  const refresh = async () => {
    if (!isTauri || isMobile) return
    try {
      const next = await invoke<McpStatus>('mcp_status')
      setStatus(next)
      setPort(String(next.port))
      setAudit(await invoke<AuditEntry[]>('mcp_recent_calls'))
    } catch (err) {
      console.warn('读取 MCP 状态失败：', err)
    }
  }

  useEffect(() => {
    if (!isTauri || isMobile) return
    void refresh()
    const unlisten = listen('mcp-status-changed', () => void refresh())
    const timer = window.setInterval(() => {
      void invoke<AuditEntry[]>('mcp_recent_calls').then(setAudit).catch(() => {})
    }, 5000)
    return () => {
      window.clearInterval(timer)
      void unlisten.then((fn) => fn())
    }
  }, [])

  const configure = async (patch: Partial<Pick<McpStatus, 'enabled' | 'writeEnabled' | 'localLaunchEnabled' | 'port'>>) => {
    if (!status || busy) return
    setBusy(true)
    try {
      const next = await invoke<McpStatus>('mcp_configure', {
        enabled: patch.enabled ?? status.enabled,
        port: patch.port ?? status.port,
        writeEnabled: patch.writeEnabled ?? status.writeEnabled,
        localLaunchEnabled: patch.localLaunchEnabled ?? status.localLaunchEnabled,
      })
      setStatus(next)
      setPort(String(next.port))
      if (next.error) showToast(next.error, 'error')
      else showToast(next.running ? 'MCP 服务已启动' : 'MCP 服务已停止', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const rotate = async () => {
    if (busy) return
    setBusy(true)
    try {
      const next = await invoke<McpStatus>('mcp_rotate_token')
      setStatus(next)
      showToast('MCP token 已轮换', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const token = status?.token ?? ''
  const clientConfig = JSON.stringify({
    mcpServers: {
      'siluna-workbench': {
        type: 'http',
        url: `http://127.0.0.1:${status?.port ?? 7331}/mcp`,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  }, null, 2)
  const localConfig = status?.localLaunchEnabled && status.launcherCommand && token
    ? JSON.stringify({
      mcpServers: {
        'siluna-workbench': {
          type: 'stdio',
          command: status.launcherCommand,
          args: ['--mcp-local'],
          env: { SILUNA_MCP_TOKEN: token },
        },
      },
    }, null, 2)
    : null
  const copyClientConfig = async (config: string) => {
    try {
      await navigator.clipboard.writeText(config)
      showToast('客户端配置已复制', 'success')
    } catch {
      showToast('客户端配置复制失败，请重试', 'error')
    }
  }

  return (
    <section className="space-y-4">
      <div className="space-y-2 rounded-xl bg-black/[0.03] p-3.5 dark:bg-white/[0.04]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-body-sm font-medium text-gray-700 dark:text-gray-200">
              外部 AI 唤醒联动提示词
            </span>
            <code className="shrink-0 rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-micro text-gray-500 dark:bg-white/[0.08] dark:text-gray-400">
              siluna://generate
            </code>
          </div>
          <button
            type="button"
            onClick={() => void copyAiLinkPrompt()}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.06] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white cursor-pointer"
            title="复制 AI 联动提示词"
            aria-label="复制 AI 联动提示词"
          >
            {promptCopied ? (
              <Check className="h-4 w-4 stroke-[2] text-emerald-500" />
            ) : (
              <Copy className="h-4 w-4 stroke-[1.8]" />
            )}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="text-caption text-gray-600 dark:text-gray-300">未声明动作的旧版链接</span>
          <div className="flex items-center gap-1 rounded-full bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
            {[
              { value: false, label: '仅填入输入框' },
              { value: true, label: '自动发送生图' },
            ].map((opt) => (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => setSettings({ aiLinkAutoSubmit: opt.value })}
                className={`h-6.5 rounded-full px-2.5 text-micro font-medium transition cursor-pointer ${
                  aiLinkAutoSubmit === opt.value
                    ? 'bg-black text-white shadow-2xs dark:bg-white dark:text-black'
                    : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <div className="select-all whitespace-pre-wrap break-all rounded-lg bg-white/80 p-2.5 font-mono text-caption leading-relaxed text-gray-600 dark:bg-black/25 dark:text-gray-300">
          {aiLinkPrompt}
        </div>
      </div>

      {isTauri && !isMobile && (
        <>
          <div className="border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
            <h4 className="text-body font-bold text-gray-800 dark:text-gray-100">本机 MCP</h4>
            <p className="mt-1 text-body-sm leading-relaxed text-gray-600 dark:text-gray-400">
              在同一台电脑的 AI 客户端中添加 MCP 服务。Windows 和 macOS 安装版可额外开启本机启动；HTTP 方式仅在月帛运行时可用。令牌只填在客户端配置，不要发进对话。
            </p>
            {status?.running && (
              <div className="mt-1 text-body-sm leading-relaxed text-gray-500 dark:text-gray-500">
                {`运行中：http://127.0.0.1:${status.port}/mcp`}
              </div>
            )}
          </div>

      <div className={ROW}>
        <span className="text-body text-gray-600 dark:text-gray-300">启用 MCP 服务</span>
        <button
          type="button"
          disabled={busy || !status}
          onClick={() => void configure({ enabled: !status?.enabled })}
          className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors disabled:opacity-50 ${status?.enabled ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
          role="switch"
          aria-checked={Boolean(status?.enabled)}
          aria-label="启用 MCP 服务"
        >
          <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${status?.enabled ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
        </button>
      </div>

      {status?.launcherCommand && (
        <div className={ROW}>
          <div className="min-w-0">
            <div className="text-body text-gray-600 dark:text-gray-300">允许本机 MCP 启动月帛</div>
            <p id="mcp-launch-help" className="text-body-sm text-gray-500 dark:text-gray-400">
              开启后复制「本机启动 JSON」。AI 第一次调用工具时才会启动月帛；枚举工具不会启动它。
            </p>
          </div>
          <button
            type="button"
            disabled={busy || !status.enabled}
            onClick={() => void configure({ localLaunchEnabled: !status.localLaunchEnabled })}
            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${status.localLaunchEnabled ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
            role="switch"
            aria-checked={status.localLaunchEnabled}
            aria-label="允许本机 MCP 启动月帛"
            aria-describedby="mcp-launch-help"
          >
            <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${status.localLaunchEnabled ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
          </button>
        </div>
      )}

      <div className={ROW}>
        <span className="text-body text-gray-600 dark:text-gray-300">端口</span>
        <div className="flex items-center gap-2">
          <input
            value={port}
            onChange={(event) => setPort(event.target.value.replace(/[^0-9]/g, ''))}
            className="w-24 rounded-lg border border-transparent bg-black/[0.04] px-2 py-1 text-body-sm outline-none dark:bg-white/[0.06]"
            inputMode="numeric"
            aria-label="MCP 端口"
          />
          <button
            type="button"
            disabled={busy || !status}
            onClick={() => {
              const value = Number(port)
              if (!Number.isInteger(value) || value < 1024 || value > 65535) {
                showToast('端口必须在 1024–65535 之间', 'error')
                return
              }
              void configure({ port: value })
            }}
            className="rounded-lg bg-black/[0.06] px-2 py-1 text-body-sm text-gray-700 hover:bg-black/[0.1] dark:bg-white/[0.08] dark:text-gray-200"
          >
            应用并重启
          </button>
        </div>
      </div>

      <div className={ROW}>
        <div className="min-w-0">
          <div className="text-body text-gray-600 dark:text-gray-300">允许写入工具</div>
          <p id="mcp-write-help" className="text-body-sm text-gray-500 dark:text-gray-400">
            开启后，持有令牌的 AI 可直接提交生图（可能产生费用）、新建画布或保存工作流。单独修改输入台参考图仍需确认。
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !status}
          onClick={() => void configure({ writeEnabled: !status?.writeEnabled })}
          className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${status?.writeEnabled ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}
          role="switch"
          aria-checked={Boolean(status?.writeEnabled)}
          aria-label="允许写入工具"
          aria-describedby="mcp-write-help"
        >
          <span className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${status?.writeEnabled ? 'translate-x-[14px]' : 'translate-x-[2px]'}`} />
        </button>
      </div>

      <div className="space-y-2 rounded-xl bg-black/[0.03] p-3 dark:bg-white/[0.04]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-body-sm font-medium text-gray-600 dark:text-gray-300">Bearer token</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!token}
              onClick={() => void navigator.clipboard.writeText(token).then(() => showToast('token 已复制', 'success'))}
              className="rounded-lg bg-black/[0.06] px-2 py-1 text-body-sm text-gray-700 dark:bg-white/[0.08] dark:text-gray-200"
            >
              复制
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void rotate()}
              className="rounded-lg bg-black/[0.06] px-2 py-1 text-body-sm text-gray-700 dark:bg-white/[0.08] dark:text-gray-200"
            >
              轮换
            </button>
          </div>
        </div>
        <div className="break-all font-mono text-body-sm text-gray-600 dark:text-gray-300">
          {token ? `${token.slice(0, 8)}…${token.slice(-8)}` : '尚未生成'}
        </div>
      </div>

      {status?.error && <div className="rounded-lg bg-red-500/[0.08] px-3 py-2 text-body-sm text-red-600 dark:text-red-400">{status.error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body-sm font-medium text-gray-600 dark:text-gray-300">客户端配置</span>
        <div className="flex flex-wrap gap-2">
          {localConfig && (
            <button
              type="button"
              onClick={() => void copyClientConfig(localConfig)}
              className="rounded-lg bg-black/[0.06] px-2 py-1 text-body-sm text-gray-700 dark:bg-white/[0.08] dark:text-gray-200"
            >
              复制本机启动 JSON
            </button>
          )}
          <button
            type="button"
            disabled={!token || !status?.running}
            onClick={() => void copyClientConfig(clientConfig)}
            className="rounded-lg bg-black/[0.06] px-2 py-1 text-body-sm text-gray-700 dark:bg-white/[0.08] dark:text-gray-200"
          >
            复制 HTTP JSON
          </button>
        </div>
      </div>

      <div>
        <div className="mb-1 text-body-sm font-medium text-gray-600 dark:text-gray-300">最近调用</div>
        {audit.length === 0 ? (
          <div className="text-body-sm text-gray-400">暂无调用</div>
        ) : (
          <div className="max-h-40 space-y-1 overflow-y-auto">
            {audit.map((entry, index) => (
              <div key={`${entry.at}-${index}`} className="flex items-center justify-between gap-2 text-body-sm text-gray-500 dark:text-gray-400">
                <span className="truncate font-mono">{entry.tool}</span>
                <span className={entry.ok ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}>
                  {entry.ok ? '成功' : '失败'} · {entry.elapsedMs}ms
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
        </>
      )}
    </section>
  )
}
