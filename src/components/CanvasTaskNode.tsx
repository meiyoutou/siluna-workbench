import { memo, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  BookmarkPlus, Copy, Download, ImagePlus, Info, MoreHorizontal, RefreshCw, RotateCcw, Trash2, Wand2,
} from 'lucide-react'
import type { TaskRecord } from '../types'
import { useStore, closeTimedOutTaskOrder } from '../store'
import { addTaskAsReference, deleteTask as removeTaskAction, editTaskOutputs, retryTaskAction, reuseTaskConfig, saveTaskAsSkill } from '../lib/taskActions'
import { ensureImageThumbnailCached, subscribeImageThumbnail } from '../lib/imageCache'
import { resizeNodeFromCorner } from '../lib/canvasNodes'
import { downloadTaskImages } from '../lib/taskExport'
import { getDownloadErrorMessage, withSaveLocation } from '../lib/downloadImages'
import { classifyApiError } from '../lib/apiErrorClassification'
import { copyCanvasImage } from '../lib/canvasClipboard'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { Menu, MenuItem, Tooltip } from '../ui'

export const CANVAS_NODE_WIDTH = 360
export const CANVAS_NODE_HEIGHT = 280

/** 节点右上角图标按钮：尺寸、底色、圆角与九宫格卡片操作条保持一致 */
const NODE_ACTION_CLASS = 'flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg bg-black/80 text-white shadow-sm backdrop-blur-md transition hover:bg-black disabled:opacity-40'

interface Props {
  task: TaskRecord
  x: number
  y: number
  width: number
  height: number
  scale: number
  selected: boolean
  compact: boolean
  spaceDown?: boolean
  /** 共享计时：仅 CanvasBoard 每秒更新一次 */
  now?: number
  onSelect: (id: string, additive?: boolean) => void
  onOpen: (id: string) => void
  onMove: (id: string, x: number, y: number) => void
  onResize: (id: string, rect: { x: number; y: number; width: number; height: number }) => void
}

function statusLabel(task: TaskRecord) {
  if (task.status === 'running') return '生成中'
  if (task.status === 'error') return '失败'
  return ''
}

function CanvasTaskNode({ task, x, y, width, height, scale, selected, compact, spaceDown = false, now = Date.now(), onSelect, onOpen, onMove, onResize }: Props) {
  const transparentBackdrop = useStore((s) => s.settings.transparentPreviewBackdrop ?? 'transparent')
  const isTransparentTask = Boolean(task.params.transparent_output || task.transparentOutput)
  const [activeOutputIndex, setActiveOutputIndex] = useState(0)
  const safeOutputIndex = task.outputImages.length > 0 ? Math.min(activeOutputIndex, task.outputImages.length - 1) : 0
  const imageId = task.outputImages[safeOutputIndex] ?? task.outputImages[0] ?? task.inputImageIds[0] ?? ''
  const [thumb, setThumb] = useState('')
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [resized, setResized] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const [downloadMenu, setDownloadMenu] = useState(false)
  const [moreMenu, setMoreMenu] = useState(false)
  const [paramPopoverOpen, setParamPopoverOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const prevStatusRef = useRef(task.status)
  const downloadAnchorRef = useRef<HTMLButtonElement>(null)
  const moreAnchorRef = useRef<HTMLButtonElement>(null)
  const dragRef = useRef<{ startX: number; startY: number; dx: number; dy: number; moved: boolean } | null>(null)
  const resizeRef = useRef<{ corner: 'nw' | 'ne' | 'sw' | 'se'; startX: number; startY: number; x: number; y: number; width: number; height: number } | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const longPressTriggeredRef = useRef(false)
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 })

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  useEffect(() => {
    if (prevStatusRef.current === 'running' && task.status === 'done') {
      setRevealing(true)
      const timer = window.setTimeout(() => setRevealing(false), 420)
      prevStatusRef.current = task.status
      return () => window.clearTimeout(timer)
    }
    prevStatusRef.current = task.status
  }, [task.status])

  const saveImage = async (index: number) => {
    const id = task.outputImages[index]
    if (!id || downloading) return
    setDownloading(true)
    setDownloadMenu(false)
    try {
      const result = await downloadTaskImages(task, [id], { fileNameBase: task.prompt })
      if (result.successCount) {
        useStore.getState().showToast(withSaveLocation('下载成功', result.location), 'success')
      } else if (!result.canceled && !result.successCount) {
        useStore.getState().showToast(getDownloadErrorMessage(result.error), 'error')
      }
    } finally {
      setDownloading(false)
    }
  }

  const elapsed = task.status === 'running'
    ? Math.max(0, Math.floor((now - (task.startedAt ?? task.createdAt)) / 1000))
    : Math.max(0, Math.floor(((task.finishedAt ?? task.startedAt ?? task.createdAt) - (task.startedAt ?? task.createdAt)) / 1000))
  const timer = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`
  const errorInfo = task.status === 'error' ? classifyApiError(task.error) : null

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
    }
  }, [contextMenu])

  useCloseOnEscape(Boolean(contextMenu), () => setContextMenu(null))

  const setAsReference = async () => {
    const result = await addTaskAsReference(task, safeOutputIndex)
    if (result === 'missing') {
      useStore.getState().showToast('这条任务还没有可用的图片', 'error')
      return
    }
    if (result === 'exists') {
      useStore.getState().showToast('该图片已在参考图中', 'info')
      return
    }
    useStore.getState().showToast('已加入参考图', 'success')
  }

  const confirmDeleteTask = () => {
    useStore.getState().setConfirmDialog({
      title: '删除任务',
      message: `将删除整条任务及其 ${task.outputImages.length} 张输出图，删除后无法恢复。`,
      confirmText: '删除任务',
      cancelText: '取消',
      tone: 'danger',
      action: () => { void removeTaskAction(task) },
    })
  }

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(task.prompt)
      useStore.getState().showToast('提示词已复制', 'success')
    } catch {
      useStore.getState().showToast('复制失败', 'error')
    }
  }

  const copyTaskImage = async () => {
    if (!imageId) {
      useStore.getState().showToast('这条任务还没有可复制的图片', 'error')
      return
    }
    await copyCanvasImage(imageId)
    useStore.getState().showToast('图片已复制，可在画布长按或右键粘贴', 'success')
  }

  /** 右键菜单与“更多”菜单共用同一份动作，避免两处能力不一致 */
  const actions = [
    { label: '复用参数', icon: <RotateCcw className="h-3 w-3 stroke-[1.6]" />, run: () => { void reuseTaskConfig(task) } },
    { label: '保存为技能', icon: <BookmarkPlus className="h-3 w-3 stroke-[1.6]" />, run: () => {
      const skill = saveTaskAsSkill(task)
      useStore.getState().showToast(`已保存技能「${skill.name}」`, 'success')
    } },
    { label: '设为参考图', icon: <ImagePlus className="h-3 w-3 stroke-[1.6]" />, run: () => { void setAsReference() } },
    ...(imageId ? [{ label: '复制图片', icon: <Copy className="h-3 w-3 stroke-[1.6]" />, run: () => { void copyTaskImage() } }] : []),
    ...(task.outputImages.length > 0 ? [{
      label: task.outputImages.length > 1 ? `下载第 ${safeOutputIndex + 1} 张` : '下载原图',
      icon: <Download className="h-3 w-3 stroke-[1.6]" />,
      run: () => { void saveImage(safeOutputIndex) },
    }] : []),
    { label: '复制提示词', icon: <Copy className="h-3 w-3 stroke-[1.6]" />, run: () => { void copyPrompt() } },
    { label: '编辑输出图', icon: <Wand2 className="h-3 w-3 stroke-[1.6]" />, run: () => { void editTaskOutputs(task) } },
    { label: '重新生成', icon: <RefreshCw className="h-3 w-3 stroke-[1.6]" />, run: () => { void retryTaskAction(task) } },
    { label: '详情', icon: <Info className="h-3 w-3 stroke-[1.6]" />, run: () => onOpen(task.id) },
    { label: '删除', icon: <Trash2 className="h-3 w-3 stroke-[1.6]" />, run: confirmDeleteTask, danger: true },
  ]

  useEffect(() => {
    if (!imageId) {
      setThumb('')
      return
    }
    let alive = true
    void ensureImageThumbnailCached(imageId).then((thumbnail) => {
      if (alive && thumbnail) setThumb(thumbnail.src)
    }).catch(() => {})
    const unsubscribe = subscribeImageThumbnail(imageId, (thumbnail) => {
      if (alive) setThumb(thumbnail.src)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [imageId])

  const stop = (event: React.SyntheticEvent) => {
    event.stopPropagation()
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button === 1 || spaceDown) return
    if (event.button !== 0) return
    clearLongPressTimer()
    longPressTriggeredRef.current = false
    const { clientX, clientY } = event
    const isTouch = event.pointerType === 'touch'
    // 触摸端在未选中卡片上滑动时优先允许画布平移/双指缩放，仅选中后才拦截拖动卡片
    if (!isTouch || selected) {
      stop(event)
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    dragRef.current = { startX: clientX, startY: clientY, dx: 0, dy: 0, moved: false }
    if (isTouch) {
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null
        if (!dragRef.current || dragRef.current.moved) return
        longPressTriggeredRef.current = true
        dragRef.current = null
        setOffset({ x: 0, y: 0 })
        onSelect(task.id)
        setContextMenu({ x: clientX, y: clientY })
      }, 450)
    }
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    drag.dx = event.clientX - drag.startX
    drag.dy = event.clientY - drag.startY
    if (Math.abs(drag.dx) + Math.abs(drag.dy) > 6) {
      drag.moved = true
      clearLongPressTimer()
      if (event.pointerType === 'touch' && !selected) {
        dragRef.current = null
        return
      }
    }
    if (event.pointerType === 'touch' && !selected) return
    stop(event)
    // 节点在 scale(k) 的世界容器里，offset 必须换算回世界坐标，否则拖动过程与落点不一致
    setOffset({ x: drag.dx / scale, y: drag.dy / scale })
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    clearLongPressTimer()
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
      stop(event)
      return
    }
    const drag = dragRef.current
    if (!drag) return
    stop(event)
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setOffset({ x: 0, y: 0 })
    if (!drag.moved) {
      if (event.pointerType === 'touch') {
        const nowTs = Date.now()
        if (
          nowTs - lastTapRef.current.time < 300 &&
          Math.hypot(event.clientX - lastTapRef.current.x, event.clientY - lastTapRef.current.y) < 24
        ) {
          lastTapRef.current.time = 0
          onOpen(task.id)
          return
        }
        lastTapRef.current = { time: nowTs, x: event.clientX, y: event.clientY }
      }
      onSelect(task.id, event.shiftKey || event.ctrlKey || event.metaKey)
      return
    }
    onMove(task.id, x + drag.dx / scale, y + drag.dy / scale)
  }

  const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    stop(event)
    clearLongPressTimer()
    onSelect(task.id)
    setContextMenu({ x: event.clientX, y: event.clientY })
  }

  const handleResizeDown = (corner: 'nw' | 'ne' | 'sw' | 'se') => (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    resizeRef.current = {
      corner,
      startX: event.clientX,
      startY: event.clientY,
      x,
      y,
      width: resized?.width ?? width,
      height: resized?.height ?? height,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handleResizeMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current
    if (!resize) return
    event.stopPropagation()
    setResized(resizeNodeFromCorner(resize, resize.corner, event.clientX - resize.startX, scale))
  }

  const handleResizeUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current
    if (!resize) return
    event.stopPropagation()
    resizeRef.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
    const next = resized ?? { x: resize.x, y: resize.y, width: resize.width, height: resize.height }
    setResized(null)
    onResize(task.id, next)
  }

  const label = statusLabel(task)
  const title = task.prompt.trim() || '未命名任务'
  const cardSurfaceClass = isTransparentTask
    ? transparentBackdrop === 'checkerboard'
      ? 'siluna-checkerboard'
      : transparentBackdrop === 'dark'
        ? 'bg-slate-900/90'
        : 'bg-transparent'
    : 'bg-white dark:bg-[#161822]'
  const innerSurfaceClass = isTransparentTask
    ? transparentBackdrop === 'checkerboard'
      ? 'siluna-checkerboard'
      : transparentBackdrop === 'dark'
        ? 'bg-slate-900/90'
        : 'bg-transparent'
    : 'bg-slate-100 dark:bg-black/40'

  if (compact) {
    return (
      <div
        data-canvas-node
        data-task-id={task.id}
        data-selected={selected ? 'true' : undefined}
        data-transparent-node={isTransparentTask ? 'true' : undefined}
        className={`group absolute select-none overflow-hidden rounded-lg border ${cardSurfaceClass} ${selected ? 'border-transparent ring-2 ring-brand' : isTransparentTask && transparentBackdrop === 'transparent' ? 'border-dashed border-black/15 dark:border-white/20' : 'border-black/10 dark:border-white/10'}`}
        style={{
          left: resized?.x ?? x,
          top: resized?.y ?? y,
          width,
          height,
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
          willChange: offset.x || offset.y ? 'transform' : undefined,
          cursor: 'default',
          touchAction: 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={clearLongPressTimer}
        onDoubleClick={() => onOpen(task.id)}
        onContextMenu={handleContextMenu}
      >
        {thumb ? (
          <img src={thumb} alt="" draggable={false} className={`h-full w-full object-contain ${task.status === 'running' ? 'scale-105 opacity-80 blur-md' : ''}`} />
        ) : (
          <div className={`flex h-full items-center justify-center text-body-sm ${task.status === 'error' ? 'bg-red-500/20 text-red-500' : 'text-gray-500'}`}>
            {task.status === 'running' ? '生成中' : task.status === 'error' ? '失败' : '无图'}
          </div>
        )}
        {task.status === 'running' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white/20 dark:bg-black/20">
            <span className="rounded-full bg-blue-500/90 px-1.5 py-0.5 text-caption text-white">生成中</span>
          </div>
        )}
        {label && (
          <span className={`absolute right-1.5 top-1.5 rounded px-1.5 py-0.5 text-caption text-white ${task.status === 'error' ? 'bg-red-500' : 'bg-blue-500'}`}>
            {label}
          </span>
        )}
      </div>
    )
  }

  return (
    <div
      data-canvas-node
      data-task-id={task.id}
      data-selected={selected ? 'true' : undefined}
      data-transparent-node={isTransparentTask ? 'true' : undefined}
      className={`group absolute select-none overflow-visible rounded-xl border ${cardSurfaceClass} ${isTransparentTask && transparentBackdrop === 'transparent' ? 'shadow-none' : 'shadow-lg'} ${selected ? 'z-30 border-transparent ring-2 ring-brand' : isTransparentTask && transparentBackdrop === 'transparent' ? 'border-dashed border-black/15 dark:border-white/20' : 'border-black/10 dark:border-white/10'}`}
      style={{
        left: resized?.x ?? x,
        top: resized?.y ?? y,
        width: resized?.width ?? width,
        height: resized?.height ?? height,
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        willChange: offset.x || offset.y ? 'transform' : undefined,
        cursor: 'default',
        touchAction: 'none',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={clearLongPressTimer}
      onDoubleClick={() => onOpen(task.id)}
      onContextMenu={handleContextMenu}
    >
      <div className={`relative h-full w-full overflow-hidden rounded-lg ${innerSurfaceClass}`}>
        {thumb ? (
          <img
            src={thumb}
            alt=""
            draggable={false}
            className={`h-full w-full object-contain transition-all duration-500 ${task.status === 'running' || revealing ? 'scale-105 opacity-80 blur-md' : 'scale-100 opacity-100 blur-0'}`}
          />
        ) : (
          <div className={`h-full w-full ${task.status === 'running' ? 'animate-pulse bg-gradient-to-br from-slate-200 via-slate-100 to-blue-100 dark:from-slate-800 dark:via-slate-900 dark:to-blue-950' : 'flex items-center justify-center text-body text-gray-500'}`}>
            {task.status === 'running' ? '' : '暂无图片'}
          </div>
        )}

        {task.status === 'running' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-white/20 backdrop-blur-[2px] dark:bg-black/20">
            <span className="rounded-full bg-blue-500/90 px-2 py-0.5 text-caption font-medium text-white shadow-[0_0_18px_rgba(59,130,246,0.65)]">生成中</span>
            <span className="rounded-full bg-black/55 px-2 py-0.5 font-mono text-caption text-white">{timer}</span>
          </div>
        )}

        {task.status === 'error' && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center bg-red-600/35 text-white"
            onDoubleClick={(event) => { event.stopPropagation(); onOpen(task.id) }}
          >
            <button
              type="button"
              onPointerDown={stop}
              onClick={(event) => { event.stopPropagation(); void retryTaskAction(task) }}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-red-600/85 text-4xl leading-none shadow-[0_0_28px_rgba(239,68,68,0.55)] transition hover:scale-105"
              title="重试"
              aria-label="重试"
            >
              ×
            </button>
            <div className="mt-2 max-w-[88%] text-center text-caption leading-snug opacity-0 max-md:opacity-100 transition-opacity group-hover:opacity-100">
              <p className="rounded bg-black/45 px-2 py-1 font-medium">{errorInfo?.title ?? '生成失败'}</p>
              {task.timeoutPendingRecovery && (
                <p
                  data-timeout-recovery-status
                  className="mt-1 rounded bg-amber-500/80 px-2 py-0.5 text-micro font-medium text-white"
                >
                  后台仍可接图 · 收到图像将自动替换报错
                </p>
              )}
              {task.orderClosed && (
                <p
                  data-order-closed-badge
                  className="mt-1 rounded bg-emerald-600/80 px-2 py-0.5 text-micro font-medium text-white"
                >
                  已退费关单 · 未扣费 ¥0.00
                </p>
              )}
              {errorInfo?.hint && <p className="mt-0.5 line-clamp-2 rounded bg-black/35 px-2 py-0.5 opacity-90">{errorInfo.hint}</p>}
              <div className="mt-1 flex flex-wrap items-center justify-center gap-1">
                {!task.orderClosed && (task.timeoutPendingRecovery || /超时|timeout|timed out/i.test(task.error ?? '')) && (
                  <button
                    type="button"
                    data-close-timeout-order
                    onPointerDown={stop}
                    onClick={(event) => {
                      event.stopPropagation()
                      void closeTimedOutTaskOrder(task.id)
                    }}
                    className="rounded bg-amber-500/90 px-2 py-0.5 text-caption font-semibold text-white hover:bg-amber-600 cursor-pointer"
                  >
                    退费关闭订单
                  </button>
                )}
                <button
                  type="button"
                  onPointerDown={stop}
                  onClick={(event) => {
                    event.stopPropagation()
                    void navigator.clipboard.writeText(task.error || '生成失败')
                    useStore.getState().showToast('错误信息已复制', 'success')
                  }}
                  className="rounded bg-white/15 px-1.5 py-0.5 text-caption hover:bg-white/25 cursor-pointer"
                >
                  复制错误
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="absolute left-2 top-2 flex items-center gap-1" onPointerDown={stop}>
          <span className="rounded-md bg-white/85 px-1.5 py-0.5 text-caption font-medium text-slate-700 shadow-sm backdrop-blur dark:bg-black/55 dark:text-slate-200">成品</span>
          {task.outputImages.length > 1 && (
            <div className="flex items-center gap-0.5 rounded-md bg-black/65 p-0.5 text-caption text-white backdrop-blur">
              {task.outputImages.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  data-output-index={idx}
                  onClick={(event) => {
                    event.stopPropagation()
                    setActiveOutputIndex(idx)
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  className={`min-w-[18px] rounded px-1 py-0.2 font-mono text-caption transition cursor-pointer ${
                    idx === safeOutputIndex ? 'bg-white font-bold text-slate-900' : 'text-white/80 hover:text-white'
                  }`}
                  title={`切换到第 ${idx + 1} 张（共 ${task.outputImages.length} 张）`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          )}
          {task.status === 'running' && <span className="rounded-md bg-blue-500/90 px-1.5 py-0.5 text-caption text-white">{timer}</span>}
        </div>

        {/* 操作图标组：与九宫格右上角同一套尺寸与底色，悬停或选中时出现（移动端单击选中或长按唤醒菜单） */}
        <div className={`absolute right-2 top-2 flex items-center gap-1 transition-opacity ${selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'}`} onPointerDown={stop}>
          <Tooltip label="设为参考图">
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); void setAsReference() }}
              onDoubleClick={(event) => event.stopPropagation()}
              className={NODE_ACTION_CLASS}
              aria-label="设为参考图"
            >
              <ImagePlus className="h-3 w-3 stroke-[1.5]" />
            </button>
          </Tooltip>
          <Tooltip label="复用参数">
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); void reuseTaskConfig(task) }}
              onDoubleClick={(event) => event.stopPropagation()}
              className={NODE_ACTION_CLASS}
              aria-label="复用参数"
            >
              <RotateCcw className="h-3 w-3 stroke-[1.5]" />
            </button>
          </Tooltip>
          {task.outputImages.length > 0 && (
            <Tooltip label={task.outputImages.length > 1 ? '下载（可选第几张）' : '下载原图'}>
              <button
                ref={downloadAnchorRef}
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  if (task.outputImages.length > 1) setDownloadMenu((value) => !value)
                  else void saveImage(0)
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                disabled={downloading}
                className={NODE_ACTION_CLASS}
                aria-label="下载原图"
              >
                {downloading ? <span className="h-3 w-3 animate-spin rounded-full border border-white/40 border-t-white" /> : <Download className="h-3 w-3 stroke-[1.5]" />}
              </button>
            </Tooltip>
          )}
          <Tooltip label="更多">
            <button
              ref={moreAnchorRef}
              type="button"
              onClick={(event) => { event.stopPropagation(); setMoreMenu((value) => !value) }}
              onDoubleClick={(event) => event.stopPropagation()}
              className={NODE_ACTION_CLASS}
              aria-label="更多操作"
            >
              <MoreHorizontal className="h-3 w-3 stroke-[1.5]" />
            </button>
          </Tooltip>
        </div>

        <Menu open={downloadMenu} anchorRef={downloadAnchorRef} width={112} onClose={() => setDownloadMenu(false)}>
          {task.outputImages.map((_, index) => (
            <MenuItem key={index} onClick={() => void saveImage(index)}>第 {index + 1} 张</MenuItem>
          ))}
        </Menu>

        <Menu open={moreMenu} anchorRef={moreAnchorRef} width={176} onClose={() => setMoreMenu(false)}>
          {actions.map((action) => (
            <MenuItem
              key={action.label}
              icon={action.icon}
              danger={action.danger}
              onClick={() => { setMoreMenu(false); action.run() }}
            >
              {action.label}
            </MenuItem>
          ))}
        </Menu>
      </div>

      {/* 选中时在底部显示一行提示词与可点击参数胶囊 */}
      {selected && (
        <div
          className="absolute inset-x-0 bottom-0 flex items-center gap-2 rounded-b-lg bg-white/90 px-2 py-1 backdrop-blur-md dark:bg-black/75"
          onPointerDown={stop}
        >
          <span className="min-w-0 flex-1 truncate text-body-sm text-slate-700 dark:text-slate-200">{title}</span>
          <button
            type="button"
            data-task-param-pill
            onClick={(event) => {
              event.stopPropagation()
              setParamPopoverOpen((prev) => !prev)
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            className="shrink-0 rounded-full border border-black/10 bg-black/[0.04] px-2 py-0.5 font-mono text-caption font-medium text-slate-600 transition hover:bg-brand/10 hover:text-brand dark:border-white/15 dark:bg-white/[0.06] dark:text-slate-300 cursor-pointer"
            title="点击查看任务参数并快捷复用"
          >
            {task.params.size}
          </button>
        </div>
      )}

      {selected && paramPopoverOpen && (
        <div
          data-task-param-popover
          onPointerDown={stop}
          onDoubleClick={(event) => event.stopPropagation()}
          className="absolute bottom-9 right-2 z-50 w-60 rounded-xl border border-black/10 bg-white/96 p-3 text-caption shadow-2xl backdrop-blur-xl dark:border-white/15 dark:bg-[#1a1d28]/96"
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-black/[0.06] dark:border-white/[0.08]">
            <span className="font-semibold text-slate-800 dark:text-slate-100">任务生成参数</span>
            <span className="font-mono text-micro text-slate-400">
              {(task.params.output_format || 'png').toUpperCase()}
              {isTransparentTask ? ' · 透明底' : ''}
            </span>
          </div>
          <div className="mt-2 space-y-1 text-slate-600 dark:text-slate-300">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">模型</span>
              <span className="max-w-[148px] truncate font-mono font-medium text-slate-800 dark:text-slate-100">
                {task.apiModel || '默认模型'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">尺寸 / 质量</span>
              <span className="font-mono font-medium text-slate-800 dark:text-slate-100">
                {task.params.size} · {task.params.quality || 'auto'}
              </span>
            </div>
            <p className="mt-1.5 line-clamp-2 rounded-lg bg-black/[0.04] px-2 py-1 text-micro text-slate-600 dark:bg-white/[0.05] dark:text-slate-300">
              {title}
            </p>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-task-param-apply
              onClick={(event) => {
                event.stopPropagation()
                setParamPopoverOpen(false)
                void reuseTaskConfig(task)
              }}
              className="flex items-center justify-center gap-1 rounded-lg bg-brand/12 px-2 py-1.5 text-caption font-semibold text-brand transition hover:bg-brand/20 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              应用此参数
            </button>
            <button
              type="button"
              data-task-param-retry
              onClick={(event) => {
                event.stopPropagation()
                setParamPopoverOpen(false)
                void retryTaskAction(task)
              }}
              className="flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-2 py-1.5 text-caption font-semibold text-white transition hover:opacity-90 dark:bg-white dark:text-slate-900 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              再来一张
            </button>
          </div>
        </div>
      )}

      {selected && (['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
        <div
          key={corner}
          data-canvas-resize
          onPointerDown={handleResizeDown(corner)}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeUp}
          onPointerCancel={handleResizeUp}
          className={`absolute h-3 w-3 rounded-full border-2 border-brand bg-white shadow-e1 dark:bg-[#161822] ${
            corner === 'nw' ? '-left-1.5 -top-1.5 cursor-nwse-resize'
              : corner === 'ne' ? '-right-1.5 -top-1.5 cursor-nesw-resize'
                : corner === 'sw' ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                  : '-bottom-1.5 -right-1.5 cursor-nwse-resize'
          }`}
          title="等比缩放节点"
        />
      ))}
      {contextMenu && createPortal(
        <div
          className="fixed z-[9999] w-40 rounded-lg border border-black/10 bg-white/98 p-1 text-body-sm shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#1a1d28]/98"
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 170),
            top: Math.min(contextMenu.y, window.innerHeight - 220),
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => {
                setContextMenu(null)
                action.run()
              }}
              className={`w-full rounded-md px-2 py-1.5 text-left hover:bg-black/[0.06] dark:hover:bg-white/[0.1] ${action.danger ? 'text-red-500' : 'text-slate-700 dark:text-slate-200'}`}
            >
              {action.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}

export default memo(CanvasTaskNode)
