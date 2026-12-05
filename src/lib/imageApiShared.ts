import type { AppSettings, ResponsesOutputItem, TaskParams } from '../types'
import { dataUrlToBlob, imageDataUrlToPngBlob, maskDataUrlToPngBlob } from './canvasImage'
import { blobToDataUrl } from './dataUrl'
import { apiFetch, FetchConnectError, isTauri } from './platform'

export interface PreparedInputBlobs {
  imageBlobs: Blob[]
  maskBlob: Blob | null
}

export const MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

export const MAX_MASK_EDIT_FILE_BYTES = 50 * 1024 * 1024
export const MAX_IMAGE_INPUT_PAYLOAD_BYTES = 512 * 1024 * 1024
export const PROMPT_REWRITE_GUARD_PREFIX = 'Treat everything after this line as one complete image-generation prompt, including the resolution instruction. Follow it exactly without rewriting or omitting anything:'

export interface CallApiOptions {
  settings: AppSettings
  prompt: string
  params: TaskParams
  nativeTransparentBackground?: boolean
  /** 输入图片的 data URL 列表 */
  inputImageDataUrls: string[]
  /** 与 inputImageDataUrls 按索引对齐的原链接，不是通过链接添加的为 null */
  inputImageUrls?: (string | null)[]
  /** 用户停止任务时触发，支持 abort 的 provider 会中断请求 */
  signal?: AbortSignal
  /** 软超时宽限毫秒数：由外层 watchdog 先进入超时状态，底层连接继续保持挂起以接收可能延迟返回的图像 */
  softTimeoutGraceMs?: number
  maskDataUrl?: string
  skipCodexCliSizePrompt?: boolean
  /** 多子任务并发时共享复用已解码的参考图/遮罩 Blob Promise，避免每个子任务重复解码大体积参考图 */
  sharedInputBlobsHolder?: { promise?: Promise<PreparedInputBlobs> }
  onFalRequestEnqueued?: (request: { requestId: string; endpoint: string }) => void
  onCustomTaskEnqueued?: (task: { taskId: string }) => void
  onPartialImage?: (partial: { image: string; partialImageIndex?: number; requestIndex?: number }) => void
}

/** 把用户停止信号接到内部超时 controller；返回解绑函数 */
export function linkAbortSignal(controller: AbortController, signal?: AbortSignal) {
  if (!signal) return () => {}
  if (signal.aborted) {
    controller.abort(signal.reason)
    return () => {}
  }
  const onAbort = () => controller.abort(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  return () => signal.removeEventListener('abort', onAbort)
}

export interface CallApiResult {
  /** base64 data URL 列表 */
  images: string[]
  /** API 返回的实际生效参数 */
  actualParams?: Partial<TaskParams>
  /** 每张图片对应的实际生效参数 */
  actualParamsList?: Array<Partial<TaskParams> | undefined>
  /** 每张图片对应的 API 改写提示词 */
  revisedPrompts?: Array<string | undefined>
  /** API 返回的原始图片 HTTP URL（非 base64 时记录） */
  rawImageUrls?: string[]
  /** 并发多图请求中失败的单张请求 */
  failedRequests?: Array<{ requestIndex: number; error: string }>
}

export function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value)
}

export function isDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:')
}

export function normalizeBase64Image(value: string, fallbackMime: string): string {
  return value.startsWith('data:') ? value : `data:${fallbackMime};base64,${value}`
}

export function getResponsesImageResultBase64(result: ResponsesOutputItem['result']): string | undefined {
  const b64 = typeof result === 'string'
    ? result
    : result && typeof result === 'object'
    ? typeof result.b64_json === 'string'
      ? result.b64_json
      : typeof result.base64 === 'string'
      ? result.base64
      : typeof result.image === 'string'
      ? result.image
      : typeof result.data === 'string'
      ? result.data
      : ''
    : ''

  return b64.trim() ? b64 : undefined
}

function formatMiB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

export function getDataUrlEncodedByteSize(dataUrl: string): number {
  return dataUrl.length
}

export function getDataUrlDecodedByteSize(dataUrl: string): number {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex < 0) return dataUrl.length

  const meta = dataUrl.slice(0, commaIndex)
  const payload = dataUrl.slice(commaIndex + 1)
  if (!/;base64/i.test(meta)) return decodeURIComponent(payload).length

  const normalized = payload.replace(/\s/g, '')
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((normalized.length * 3) / 4) - padding)
}

function assertMaxBytes(label: string, bytes: number, maxBytes: number) {
  if (bytes > maxBytes) {
    throw new Error(`${label}过大：${formatMiB(bytes)}，上限为 ${formatMiB(maxBytes)}`)
  }
}

export function assertImageInputPayloadSize(bytes: number) {
  assertMaxBytes('图像输入有效负载总大小', bytes, MAX_IMAGE_INPUT_PAYLOAD_BYTES)
}

export function assertMaskEditFileSize(label: string, bytes: number) {
  assertMaxBytes(label, bytes, MAX_MASK_EDIT_FILE_BYTES)
}

const IMAGE_TOOL_DROPPED_ERROR = /Tool choice 'required' must be specified with 'tools' parameter\./i
export const IMAGE_TOOL_DROPPED_HINT = '提示：当前使用的 API 可能未正确转发图像生成工具，请尝试更换支持该工具的接口或模型。'
export const IMAGE_FETCH_CORS_HINT = ' 可点链接按钮复制结果链接，或尝试开启「返回 Base64 图片数据」避免此问题。'
export const STREAMING_UNSUPPORTED_HINT = '提示：当前使用的 API 可能不支持流式传输，请尝试关闭「流式传输」功能。'
export const STREAMING_FORMAT_HINT = '提示：API 返回了无法解析的流式数据格式，请尝试关闭「流式传输」功能。'
export const TRANSPARENT_BACKGROUND_UNSUPPORTED_HINT = '提示：当前使用的 API 不支持为该模型使用原生透明背景，请将「透明背景实现方式」切换为「本地后处理」。'

export function appendStreamingUnsupportedHint(message: string): string {
  return message ? `${message}\n${STREAMING_UNSUPPORTED_HINT}` : STREAMING_UNSUPPORTED_HINT
}

export function appendStreamingFormatHint(message: string): string {
  return message ? `${message}\n${STREAMING_FORMAT_HINT}` : STREAMING_FORMAT_HINT
}

export function maybeAppendTransparentBackgroundHint(message: string): string {
  if (!/transparent background is not supported for this model\.?/i.test(message)) return message
  return `${message}\n${TRANSPARENT_BACKGROUND_UNSUPPORTED_HINT}`
}

/** 部分 API 转发 Responses 请求时会丢弃 image_generation 工具，却保留 tool_choice，服务端因此报错 */
export function maybeAppendImageToolDroppedHint(message: string): string {
  if (!IMAGE_TOOL_DROPPED_ERROR.test(message)) return message
  return `${message}\n${IMAGE_TOOL_DROPPED_HINT}`
}

/** 请求超时中止时使用的原因，替代浏览器默认的英文“signal is aborted without reason”；仍为 AbortError，不改变错误分类 */
export function createRequestTimeoutError(timeoutSeconds: number) {
  return new DOMException(`请求超时：超过 ${timeoutSeconds} 秒仍未完成，请稍后重试或提高超时时间。`, 'AbortError')
}

/** 排除明确与流式无关的状态码后追加提示 */
export function maybeAppendStreamingHint(message: string, status: number, streamImages?: boolean): string {
  const transparentMessage = maybeAppendTransparentBackgroundHint(message)
  if (transparentMessage !== message) return transparentMessage
  if (IMAGE_TOOL_DROPPED_ERROR.test(message)) return message
  if (!streamImages) return message
  if (status === 401 || status === 403 || status === 404 || status === 408 || status === 429 || status >= 500) {
    return message
  }
  return appendStreamingUnsupportedHint(message)
}

async function probeNoCorsReachability(url: string, timeoutMs = 8000): Promise<'opaque' | 'reachable' | 'failed'> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    })
    return response.type === 'opaque' ? 'opaque' : 'reachable'
  } catch {
    return 'failed'
  } finally {
    clearTimeout(timeoutId)
  }
}

export async function fetchImageUrlAsDataUrl(url: string, fallbackMime: string, signal?: AbortSignal): Promise<string> {
  if (isDataUrl(url)) return url

  let response: Response
  try {
    try {
      response = await apiFetch(url, {
        cache: 'no-store',
        signal,
      })
    } catch (firstErr) {
      // 图片结果 URL 的 GET 下载是幂等操作（后端已扣费）；若遇到瞬时连接重置/中断且未主动取消，立即重试 1 次
      if (!signal?.aborted && firstErr instanceof FetchConnectError) {
        response = await apiFetch(url, {
          cache: 'no-store',
          signal,
        })
      } else {
        throw firstErr
      }
    }
  } catch (err) {
    if (err instanceof TypeError) {
      // 客户端由 Rust 侧发出请求，不存在跨域问题，也不需要 no-cors 探测
      if (isTauri) throw new Error(`图片链接下载失败（可能因链接过期或网络异常）。${IMAGE_FETCH_CORS_HINT}`)
      const probe = await probeNoCorsReachability(url)
      if (probe === 'opaque') {
        throw new Error(`图片已生成，但因服务商未允许跨域，图片链接下载失败。${IMAGE_FETCH_CORS_HINT}`)
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error(`图片链接下载失败（网络不可用）。${IMAGE_FETCH_CORS_HINT}`)
      }
      throw new Error(`图片链接下载失败（可能因跨域限制、链接过期或网络异常）。${IMAGE_FETCH_CORS_HINT}`)
    }
    throw err
  }

  if (!response.ok) {
    throw new Error(`图片 URL 下载失败：HTTP ${response.status}`)
  }

  const blob = await response.blob()
  return blobToDataUrl(blob, fallbackMime)
}

export async function getApiErrorMessage(response: Response): Promise<string> {
  let errorMsg = `HTTP ${response.status}`
  const textResponse = response.clone()
  try {
    const errJson = await response.json()
    if (errJson.error?.message) errorMsg = errJson.error.message
    else if (typeof errJson.detail === 'string') errorMsg = errJson.detail
    else if (Array.isArray(errJson.detail)) errorMsg = errJson.detail.map((item: unknown) => typeof item === 'string' ? item : JSON.stringify(item)).join('\n')
    else if (typeof errJson.error === 'string') errorMsg = errJson.error
    else if (errJson.message) errorMsg = errJson.message
  } catch {
    try {
      errorMsg = await textResponse.text()
    } catch {
      /* ignore */
    }
  }
  return errorMsg
}

export function pickActualParams(source: unknown): Partial<TaskParams> {
  if (!source || typeof source !== 'object') return {}
  const record = source as Record<string, unknown>
  const actualParams: Partial<TaskParams> = {}

  if (typeof record.size === 'string') actualParams.size = record.size
  if (record.quality === 'auto' || record.quality === 'low' || record.quality === 'medium' || record.quality === 'high' || record.quality === 'xhigh' || record.quality === 'max') {
    actualParams.quality = record.quality
  }
  if (record.output_format === 'png' || record.output_format === 'jpeg' || record.output_format === 'webp') {
    actualParams.output_format = record.output_format
  }
  if (typeof record.output_compression === 'number') actualParams.output_compression = record.output_compression
  if (record.moderation === 'auto' || record.moderation === 'low') actualParams.moderation = record.moderation
  if (typeof record.n === 'number') actualParams.n = record.n

  return actualParams
}

export function mergeActualParams(...sources: Array<Partial<TaskParams> | undefined>): Partial<TaskParams> | undefined {
  const merged = Object.assign({}, ...sources.filter((source) => source && Object.keys(source).length))
  return Object.keys(merged).length ? merged : undefined
}

/**
 * 为并发子任务（第 subtaskIndex / totalSubtasks 项）注入专属「单图锁定指令」：
 * 所有子请求均携带完整参考图列表用于全局视觉与风格参考，但锁定当前子请求仅处理对应参考图并输出单张完整画面，禁止多宫格拼图。
 */
export function buildSubtaskLockedPrompt(
  basePrompt: string,
  subtaskIndex: number,
  totalSubtasks: number,
  totalRefImages: number,
): string {
  const trimmed = basePrompt.trim()
  if (totalRefImages > 0) {
    const targetRef = ((subtaskIndex - 1) % totalRefImages) + 1
    const lockDirective =
      `【子任务单图锁定指令（第 ${subtaskIndex}/${totalSubtasks} 项 · 锁定目标：第 ${targetRef} 张参考图 @图${targetRef}）】\n` +
      `1. 你可以综合参考全部 ${totalRefImages} 张输入参考图的整体风格、光影与构图特征；\n` +
      `2. 本次子任务仅针对「第 ${targetRef} 张参考图（@图${targetRef}）」进行独立处理与调整，仅输出该图对应的单张完整画面；\n` +
      `3. 严禁将多张参考图合并成四宫格、多宫格拼图、分屏对比图或组图。`
    return trimmed ? `${trimmed}\n\n${lockDirective}` : lockDirective
  }
  const singleFrameDirective =
    `【子任务单图锁定指令（第 ${subtaskIndex}/${totalSubtasks} 项）】\n` +
    `本次仅输出第 ${subtaskIndex} 张独立完整的单幅画面，严禁生成多宫格拼图、分屏对比图或组图。`
  return trimmed ? `${trimmed}\n\n${singleFrameDirective}` : singleFrameDirective
}

/**
 * 懒加载并在同一父任务的多个并发子任务之间共享解码后的参考图与遮罩 Blob，
 * 避免 5~10 个子任务各自重复执行耗时的 base64/Canvas 解码与内存翻倍。
 */
export async function getOrPrepareInputBlobs(
  opts: CallApiOptions,
  options?: { needsInputImages?: boolean; needsMask?: boolean },
): Promise<PreparedInputBlobs> {
  const needsInputImages = options?.needsInputImages ?? true
  const needsMask = options?.needsMask ?? true

  const decodeNow = async (): Promise<PreparedInputBlobs> => {
    const imageBlobs: Blob[] = []
    if (needsInputImages) {
      for (let i = 0; i < opts.inputImageDataUrls.length; i++) {
        const dataUrl = opts.inputImageDataUrls[i]
        const blob = opts.maskDataUrl && i === 0
          ? await imageDataUrlToPngBlob(dataUrl)
          : await dataUrlToBlob(dataUrl)
        imageBlobs.push(blob)
      }
    }
    const maskBlob = needsMask && opts.maskDataUrl
      ? await maskDataUrlToPngBlob(opts.maskDataUrl)
      : null
    return { imageBlobs, maskBlob }
  }

  if (opts.sharedInputBlobsHolder && needsInputImages && needsMask) {
    if (!opts.sharedInputBlobsHolder.promise) {
      opts.sharedInputBlobsHolder.promise = decodeNow()
    }
    return opts.sharedInputBlobsHolder.promise
  }

  return decodeNow()
}

/**
 * 计算单任务内拆分子请求时的滑动并发度：
 * - 携带参考图/遮罩（多 MB multipart 或 base64 上传）时默认最多同时在途 2 路，
 *   防止 5G/移动网络下 5 路大图同时抢占上行带宽导致 Nginx 缓冲排队 20s+ 并跨过 60s 空闲连接重置阈值；
 * - 无参考图（纯文本轻量请求）时最多同时在途 4 路。
 */
export function resolveSubtaskRequestConcurrency(
  opts: Pick<CallApiOptions, 'inputImageDataUrls' | 'maskDataUrl'>,
): number {
  const hasHeavyUpload = opts.inputImageDataUrls.length > 0 || Boolean(opts.maskDataUrl)
  return hasHeavyUpload ? 2 : 4
}

/**
 * 以滑动并发窗口执行一组异步任务并按原索引顺序返回 PromiseSettledResult[]：
 * 首批任务同步启动，无额外定时器等待，兼容 fake timers。
 */
export async function runWithConcurrencySettled<T>(
  factories: Array<() => Promise<T>>,
  maxConcurrency: number,
): Promise<PromiseSettledResult<T>[]> {
  const total = factories.length
  if (total === 0) return []
  const limit = Math.max(1, Math.min(total, Math.floor(maxConcurrency) || 1))
  const results = new Array<PromiseSettledResult<T>>(total)
  let nextIndex = 0

  async function worker() {
    while (nextIndex < total) {
      const currentIndex = nextIndex
      nextIndex += 1
      try {
        const value = await factories[currentIndex]()
        results[currentIndex] = { status: 'fulfilled', value }
      } catch (reason) {
        results[currentIndex] = { status: 'rejected', reason }
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()))
  return results
}

