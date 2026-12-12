import { createElement } from 'react'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import type { InputImage } from '../types'
import { buildTaskSubmitInput, requestedImageIds, type McpWriteRequest } from './mcpWrite'

async function respond(id: string, approved: boolean, result?: unknown, error?: string) {
  await invoke('mcp_write_response', { id, approved, result: result ?? null, error: error ?? null })
}

function preview(images: InputImage[]) {
  if (!images.length) return null
  return createElement(
    'div',
    { className: 'flex flex-wrap gap-2 pt-1' },
    images.map((image) => createElement('img', {
      key: image.id,
      src: image.dataUrl,
      alt: '',
      className: 'h-12 w-12 rounded-lg object-cover ring-1 ring-black/10 dark:ring-white/10',
    })),
  )
}

async function confirmImageAttach(images: InputImage[]) {
  const { useStore } = await import('../store')
  let approved = false
  let expired = false
  const dialog = {
    title: 'MCP 写入请求',
    message: `外部 MCP 客户端请求执行写入。\n\n操作：加入当前参考图\n参考图：${images.length} 张`,
    content: preview(images) ?? undefined,
    confirmText: '允许',
    cancelText: '拒绝',
    tone: 'warning' as const,
    action: () => { approved = true },
  }
  const timer = window.setTimeout(() => {
    expired = true
    if (useStore.getState().confirmDialog === dialog) useStore.getState().setConfirmDialog(null)
  }, 60_000)
  useStore.getState().setConfirmDialog(dialog)
  await new Promise<void>((resolve) => {
    const unsubscribe = useStore.subscribe((next) => {
      if (next.confirmDialog === dialog) return
      unsubscribe()
      resolve()
    })
  })
  window.clearTimeout(timer)
  return expired ? '写入确认超时' : approved ? null : '用户拒绝'
}

async function handleWriteRequest(request: McpWriteRequest) {
  if (request.tool === 'canvas.create' || request.tool === 'skill.optimize' ||
      request.tool === 'workflow.presets' || request.tool === 'workflow.create') {
    const { runMcpWorkbenchTool } = await import('./mcpWorkbenchTools')
    const result = await runMcpWorkbenchTool(request.tool, request.arguments ?? {})
    await respond(request.id, true, result)
    return
  }
  const isTask = request.tool === 'task.create'
  if (!isTask && request.tool !== 'image.attach') {
    await respond(request.id, false, null, '未知写入工具')
    return
  }
  if (isTask && !request.prompt?.trim()) {
    await respond(request.id, false, null, '提示词为空')
    return
  }
  const { useStore, submitTask, withInputPending } = await import('../store')
  const { ensureImageCached } = await import('./imageCache')
  const images: InputImage[] = []
  for (const imageId of requestedImageIds(request)) {
    const dataUrl = await ensureImageCached(imageId)
    if (!dataUrl) {
      await respond(request.id, false, null, `参考图不存在：${imageId}`)
      return
    }
    images.push({ id: imageId, dataUrl })
  }

  if (isTask) {
    const taskIds = await submitTask({
      input: buildTaskSubmitInput(request, images),
      projectId: request.projectId ?? undefined,
      canvasId: request.canvasId ?? undefined,
    })
    if (taskIds.length) await respond(request.id, true, { taskIds })
    else await respond(request.id, false, null, '未提交任务，请检查月帛中的模型配置或提示信息')
    return
  }

  const rejection = await confirmImageAttach(images)
  if (rejection) {
    await respond(request.id, false, null, rejection)
    return
  }
  await withInputPending(async () => {
    for (const image of images) useStore.getState().addInputImage(image)
  })
  await respond(request.id, true, { attached: images.map((image) => image.id) })
}

/** 生图直接提交；修改当前输入台的参考图仍需确认。 */
export async function installMcpWriteBridge({ reportReady = false } = {}) {
  const unlisten = await listen<McpWriteRequest>('mcp-write-request', async ({ payload }) => {
    try {
      await handleWriteRequest(payload)
    } catch (err) {
      console.error('处理 MCP 写入请求失败：', err)
      await respond(payload.id, false, null, err instanceof Error ? err.message : String(err))
        .catch((error) => console.error('回传 MCP 写入错误失败：', error))
    }
  })
  if (reportReady) {
    try {
      await invoke('mcp_write_ready')
    } catch (error) {
      unlisten()
      throw error
    }
  }
  return unlisten
}
