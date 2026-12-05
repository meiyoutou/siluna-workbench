import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Channel, invoke } from '@tauri-apps/api/core'
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape'
import { OdometerText } from '../../hooks/useMotionEffects'
import { isMobile, isTauri } from '../../lib/platform'
import { progressPercent, type UpdateProgress } from '../../lib/appUpdate'
import { useAppUpdateStore } from '../../lib/appUpdateStore'
import {
  performUpdateCheck,
  performUpdateDownload,
  performUpdateInstall,
  performUpdateReady,
} from '../../lib/updateService'
import { useStore } from '../../store'

const AUTO_CHECK_DELAY_MS = 4_000
const BACKGROUND_CHECK_INTERVAL_MS = 30 * 60 * 1000
const FOREGROUND_RECHECK_COOLDOWN_MS = 5 * 60 * 1000

let schedulerMounted = false
let lastCheckTimestamp = 0
let activeDownloadPromise: Promise<void> | null = null

function messageOf(err: unknown) {
  return err instanceof Error ? err.message : String(err)
}

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec <= 0) return ''
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`
  }
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`
}

/** 启动后台或前台更新包下载（幂等防重入） */
export async function runAppUpdateDownload(targetVersion?: string, background = false): Promise<void> {
  if (!isTauri) return
  if (activeDownloadPromise) return activeDownloadPromise

  const store = useAppUpdateStore.getState()
  const version = targetVersion || store.info?.version
  if (!version) return

  store.dispatch({ type: 'download' })
  if (!background) {
    store.setDialogOpen(true)
  }

  activeDownloadPromise = (async () => {
    try {
      const channel = new Channel<UpdateProgress>()
      channel.onmessage = (progress) => {
        useAppUpdateStore.getState().dispatch({ type: 'progress', progress })
      }
      await performUpdateDownload(invoke, version, channel)
      const latestStore = useAppUpdateStore.getState()
      latestStore.dispatch({ type: 'ready' })
      useStore
        .getState()
        .showToast(`✨ 新版本 v${version} 已在后台下载完成，点击可立即安装`, 'success')
      latestStore.setDialogOpen(true)
    } catch (err) {
      const msg = messageOf(err)
      useAppUpdateStore.getState().dispatch({ type: 'error', message: msg })
      if (!background) {
        useAppUpdateStore.getState().setDialogOpen(true)
      }
    } finally {
      activeDownloadPromise = null
    }
  })()

  return activeDownloadPromise
}

function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0)
  const pa = clean(a)
  const pb = clean(b)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/** 检查更新（silent=true 时发现新版本自动在后台静默下载，不打断当前创作） */
export async function runAppUpdateCheck(silent = false): Promise<void> {
  if (!isTauri) return
  const store = useAppUpdateStore.getState()
  if (store.phase === 'downloading') {
    if (!silent) store.setDialogOpen(true)
    return
  }

  lastCheckTimestamp = Date.now()
  store.dispatch({ type: 'check' })
  if (!silent) {
    store.setDialogOpen(true)
  }

  try {
    // 1. 并发查询远端最新版本与本地已就绪安装包，确保远端有更高版本时始终提示最新版
    const [readyVer, remote] = await Promise.all([
      performUpdateReady(invoke).catch(() => null),
      performUpdateCheck(invoke).catch((err) => {
        if (!silent) throw err
        return null
      }),
    ])

    const remoteVer = remote?.info?.version ?? null
    if (readyVer && (!remoteVer || compareSemver(readyVer, remoteVer) >= 0)) {
      const notes =
        remote?.info?.version === readyVer ? remote.info.notes ?? undefined : undefined
      const nextStore = useAppUpdateStore.getState()
      nextStore.dispatch({
        type: 'checked',
        info: {
          version: readyVer,
          currentVersion: __APP_VERSION__,
          notes: notes || '更新包已在后台下载完成并通过完整性校验，可立即安装。',
        },
      })
      nextStore.dispatch({ type: 'ready' })
      nextStore.setDialogOpen(true)
      return
    }

    // 2. 联网多源检查更新清单（siluna.meiyoutou.top -> 国内镜像 -> GitHub Release）
    const next = remote ?? (await performUpdateCheck(invoke))
    const nextStore = useAppUpdateStore.getState()
    nextStore.dispatch({ type: 'checked', info: next.info })

    if (next.phase === 'available' && next.info) {
      if (silent) {
        useStore
          .getState()
          .showToast(`发现新版本 v${next.info.version}，正在后台为您静默下载…`, 'info')
        void runAppUpdateDownload(next.info.version, true)
      } else {
        nextStore.setDialogOpen(true)
      }
    } else if (!silent) {
      nextStore.setDialogOpen(true)
    }
  } catch (err) {
    const nextStore = useAppUpdateStore.getState()
    nextStore.dispatch({ type: 'error', message: messageOf(err) })
    if (!silent) {
      nextStore.setDialogOpen(true)
    }
  }
}

/** 触发应用内覆盖安装（Windows 被动重启更新 / macOS 挂载安装 / Android 原生 PackageInstaller） */
export async function runAppUpdateInstall(): Promise<void> {
  if (!isTauri) return
  try {
    await performUpdateInstall(invoke)
  } catch (err) {
    const store = useAppUpdateStore.getState()
    store.dispatch({ type: 'error', message: messageOf(err) })
    store.setDialogOpen(true)
  }
}

interface UpdateEntryProps {
  variant?: 'rail' | 'mobile'
}

export function UpdateEntry({ variant = 'rail' }: UpdateEntryProps) {
  const state = useAppUpdateStore()
  const { dialogOpen, setDialogOpen, dispatch } = state
  const isChecking = state.phase === 'checking'
  const speedRef = useRef<{ time: number; bytes: number; speedBps: number }>({
    time: 0,
    bytes: 0,
    speedBps: 0,
  })
  const [speedBps, setSpeedBps] = useState(0)

  useEffect(() => {
    if (state.phase !== 'downloading' || !state.progress) {
      speedRef.current = { time: 0, bytes: 0, speedBps: 0 }
      setSpeedBps(0)
      return
    }
    const now = performance.now()
    const downloaded = state.progress.downloaded
    const prev = speedRef.current
    if (prev.time === 0 || downloaded < prev.bytes) {
      speedRef.current = { time: now, bytes: downloaded, speedBps: 0 }
      return
    }
    const dtSec = (now - prev.time) / 1000
    if (dtSec >= 0.25) {
      const instantBps = (downloaded - prev.bytes) / dtSec
      const smoothed = prev.speedBps > 0 ? prev.speedBps * 0.6 + instantBps * 0.4 : instantBps
      speedRef.current = { time: now, bytes: downloaded, speedBps: smoothed }
      setSpeedBps(smoothed)
    }
  }, [state.phase, state.progress])

  useEffect(() => {
    if (!isTauri || schedulerMounted) return
    schedulerMounted = true

    const startupTimer = window.setTimeout(() => {
      void runAppUpdateCheck(true)
    }, AUTO_CHECK_DELAY_MS)

    const intervalTimer = window.setInterval(() => {
      const currentPhase = useAppUpdateStore.getState().phase
      if (currentPhase !== 'downloading' && currentPhase !== 'ready') {
        void runAppUpdateCheck(true)
      }
    }, BACKGROUND_CHECK_INTERVAL_MS)

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      const currentPhase = useAppUpdateStore.getState().phase
      if (currentPhase === 'downloading' || currentPhase === 'ready') return
      if (Date.now() - lastCheckTimestamp >= FOREGROUND_RECHECK_COOLDOWN_MS) {
        void runAppUpdateCheck(true)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      schedulerMounted = false
      window.clearTimeout(startupTimer)
      window.clearInterval(intervalTimer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  const close = () => {
    if (isChecking) return
    setDialogOpen(false)
    if (state.phase === 'latest' || state.phase === 'error') {
      dispatch({ type: 'reset' })
    }
  }

  useCloseOnEscape(dialogOpen && !isChecking, close)

  if (!isTauri) return null

  const percent = progressPercent(state.progress)
  const version = `v${__APP_VERSION__}`
  const title =
    state.phase === 'ready'
      ? `新版本 v${state.info?.version ?? ''} 已就绪`
      : state.phase === 'downloading'
        ? `正在后台下载 v${state.info?.version ?? ''}`
        : state.phase === 'available'
          ? `发现新版本 v${state.info?.version ?? ''}`
          : '软件版本更新'

  const installLabel = isMobile ? '立即覆盖安装' : '立即重启更新'

  const handleEntryClick = () => {
    if (
      state.phase === 'ready' ||
      state.phase === 'available' ||
      state.phase === 'downloading'
    ) {
      setDialogOpen(true)
    } else {
      void runAppUpdateCheck(false)
    }
  }

  return (
    <>
      {variant === 'mobile' ? (
        (state.phase === 'available' ||
          state.phase === 'downloading' ||
          state.phase === 'ready') && (
          <button
            type="button"
            onClick={handleEntryClick}
            className="relative flex h-7 items-center gap-1 rounded-full bg-black/[0.05] px-2.5 text-[11px] font-semibold text-slate-700 transition active:scale-95 dark:bg-white/[0.08] dark:text-slate-200"
            title={title}
            aria-label={title}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                state.phase === 'downloading'
                  ? 'animate-pulse bg-sky-500'
                  : 'bg-red-500'
              }`}
            />
            <span className="font-mono tabular-nums">
              {state.phase === 'downloading'
                ? `${percent ?? 0}%`
                : state.phase === 'ready'
                  ? '可安装'
                  : `v${state.info?.version ?? ''}`}
            </span>
          </button>
        )
      ) : (
        <button
          type="button"
          onClick={handleEntryClick}
          className="relative flex h-5 max-w-[44px] items-center justify-center rounded-md px-1 text-micro font-mono text-slate-400 transition hover:bg-black/[0.04] hover:text-slate-700 dark:hover:bg-white/[0.06] dark:hover:text-slate-200"
          title={
            state.phase === 'downloading'
              ? `正在后台下载更新 ${percent ?? 0}% · 点击查看`
              : state.phase === 'ready'
                ? `新版本 v${state.info?.version ?? ''} 已下载就绪 · 点击立即安装`
                : `当前版本 ${version} · 点击检查更新`
          }
          aria-label={`当前版本 ${version}，检查更新`}
        >
          {state.phase === 'downloading' && percent !== null ? `${percent}%` : version}
          {state.phase === 'downloading' && (
            <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
          )}
          {(state.phase === 'available' || state.phase === 'ready') && (
            <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-red-500" />
          )}
        </button>
      )}

      {dialogOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
            onClick={close}
          >
            <div
              className="siluna-present-sheet w-full max-w-sm rounded-2xl border border-black/10 bg-white p-5 text-slate-800 shadow-2xl dark:border-white/10 dark:bg-[#161822] dark:text-slate-100"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="客户端更新"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-semibold">{title}</h3>
                {!isChecking && (
                  <button
                    type="button"
                    onClick={close}
                    className="rounded-md px-1.5 py-0.5 text-slate-400 hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
                    aria-label="关闭"
                  >
                    ×
                  </button>
                )}
              </div>

              <div className="mt-3 space-y-2 text-body leading-relaxed text-slate-600 dark:text-slate-300">
                {state.phase === 'checking' && <p>正在检查应用内更新…</p>}

                {state.phase === 'latest' && <p>当前已是最新版本 {version}。</p>}

                {state.phase === 'available' && (
                  <>
                    <p>
                      当前版本 {version}，发现新版本 v{state.info?.version}。可在软件内直接下载更新（支持转入后台继续下载）。
                    </p>
                    {state.info?.notes && (
                      <div className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/[0.04] p-2.5 text-body-sm dark:bg-white/[0.06]">
                        {state.info.notes}
                      </div>
                    )}
                  </>
                )}

                {state.phase === 'downloading' && (
                  <>
                    <div className="flex items-center justify-between gap-2 text-body-sm">
                      <span>正在多镜像加速下载更新包…</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                        {percent === null ? '' : <OdometerText text={`${percent}%`} />}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                      <div
                        className="siluna-smooth-progress-bar h-full rounded-full bg-black transition-all dark:bg-white"
                        style={{ width: `${percent ?? 15}%` }}
                      />
                    </div>
                    {state.progress && state.progress.downloaded > 0 && (
                      <div className="flex items-center justify-between text-micro font-mono text-slate-500 dark:text-slate-400">
                        <span>
                          {formatBytesMb(state.progress.downloaded)}
                          {state.progress.total ? ` / ${formatBytesMb(state.progress.total)}` : ''}
                        </span>
                        {speedBps > 0 && <span>{formatSpeed(speedBps)}</span>}
                      </div>
                    )}
                    <p className="text-caption text-slate-400 dark:text-slate-500">
                      您可以点击「后台继续下载」关闭此窗口，下载完成后会自动提醒您一键安装。
                    </p>
                  </>
                )}

                {state.phase === 'ready' && (
                  <>
                    <p>
                      {isMobile
                        ? `新版本 v${state.info?.version ?? ''} 安装包已在应用内下载并校验完成，点击「${installLabel}」即可直接升级，现有数据完整保留。`
                        : `新版本 v${state.info?.version ?? ''} 安装包已在后台下载并通过完整性校验，点击「${installLabel}」将自动完成升级并重新打开月帛。`}
                    </p>
                    {state.info?.notes && (
                      <div className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/[0.04] p-2.5 text-body-sm dark:bg-white/[0.06]">
                        {state.info.notes}
                      </div>
                    )}
                  </>
                )}

                {state.phase === 'error' && (
                  <p className="text-red-500">{state.error}</p>
                )}
              </div>

              <div className="mt-5 flex justify-end gap-2 text-body-sm">
                {state.phase === 'available' && (
                  <>
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-lg px-3 py-1.5 text-slate-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      稍后
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAppUpdateDownload(state.info?.version, false)}
                      className="rounded-lg bg-black px-3.5 py-1.5 font-medium text-white dark:bg-white dark:text-black"
                    >
                      立即下载更新
                    </button>
                  </>
                )}
                {state.phase === 'downloading' && (
                  <button
                    type="button"
                    onClick={() => setDialogOpen(false)}
                    className="rounded-lg bg-black px-3.5 py-1.5 font-medium text-white dark:bg-white dark:text-black"
                  >
                    后台继续下载
                  </button>
                )}
                {state.phase === 'ready' && (
                  <>
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-lg px-3 py-1.5 text-slate-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      稍后安装
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAppUpdateInstall()}
                      className="rounded-lg bg-black px-3.5 py-1.5 font-medium text-white dark:bg-white dark:text-black"
                    >
                      {installLabel}
                    </button>
                  </>
                )}
                {state.phase === 'error' && (
                  <>
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-lg px-3 py-1.5 text-slate-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      关闭
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAppUpdateCheck(false)}
                      className="rounded-lg bg-black px-3.5 py-1.5 font-medium text-white dark:bg-white dark:text-black"
                    >
                      重试
                    </button>
                  </>
                )}
                {(state.phase === 'latest' || state.phase === 'checking') && (
                  <button
                    type="button"
                    disabled={isChecking}
                    onClick={close}
                    className="rounded-lg bg-black px-3.5 py-1.5 font-medium text-white disabled:opacity-40 dark:bg-white dark:text-black"
                  >
                    关闭
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

