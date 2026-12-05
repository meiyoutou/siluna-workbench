import { zipSync } from 'fflate'
import type { TaskRecord } from '../types'
import { useStore } from '../store'
import { notifyDownloadCompletion } from './browserNotification'
import { trackDataTransfer } from './dataOperations'
import { buildImageFileName, getNumberedFileNameBase, getImageExtensionFromMime, sanitizeFileNamePart } from './exportFileName'
import { ensureImageCached } from './imageCache'
import {
  formatLightroomFileStem,
  getActiveFileNaming,
  type LightroomNamingContext,
} from './lightroomFileNaming'
import { apiFetch, isTauri } from './platform'
import { pickSaveDir, saveFile, saveFileToDir, type SaveDir } from './saveFile'

const DOWNLOADED_IMAGE_IDS_STORAGE_KEY = 'siluna_downloaded_image_ids_v1'
const MAX_RECORDED_DOWNLOAD_IDS = 500
let memoryDownloadedKeys: string[] = []

function normalizeDownloadHistoryKey(imageIdOrUrl: string): string {
  const trimmed = (imageIdOrUrl || '').trim()
  if (!trimmed) return ''
  if (trimmed.length > 180) {
    return `${trimmed.slice(0, 64)}::${trimmed.length}::${trimmed.slice(-64)}`
  }
  return trimmed
}

function readDownloadedImageKeys(): string[] {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
      return [...memoryDownloadedKeys]
    }
    const raw = localStorage.getItem(DOWNLOADED_IMAGE_IDS_STORAGE_KEY)
    if (!raw) return [...memoryDownloadedKeys]
    const parsed = JSON.parse(raw)
    const fromStorage = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && Boolean(item))
      : []
    const merged = Array.from(new Set([...memoryDownloadedKeys, ...fromStorage])).slice(-MAX_RECORDED_DOWNLOAD_IDS)
    memoryDownloadedKeys = merged
    return merged
  } catch {
    return [...memoryDownloadedKeys]
  }
}

export function hasDownloadedImage(imageIdOrUrl: string): boolean {
  const key = normalizeDownloadHistoryKey(imageIdOrUrl)
  if (!key) return false
  return readDownloadedImageKeys().includes(key)
}

export function recordDownloadedImage(imageIdOrUrl: string): void {
  const key = normalizeDownloadHistoryKey(imageIdOrUrl)
  if (!key) return
  const current = readDownloadedImageKeys().filter((k) => k !== key)
  current.push(key)
  const bounded = current.slice(-MAX_RECORDED_DOWNLOAD_IDS)
  memoryDownloadedKeys = bounded
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(DOWNLOADED_IMAGE_IDS_STORAGE_KEY, JSON.stringify(bounded))
    }
  } catch {
    // ignore storage quota errors
  }
}

export function clearDownloadedImagesHistory(): void {
  memoryDownloadedKeys = []
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
      localStorage.removeItem(DOWNLOADED_IMAGE_IDS_STORAGE_KEY)
    }
  } catch {
    // ignore
  }
}

export async function confirmDuplicateImageDownload(
  imageIds: string[],
  opts?: { confirmDuplicate?: boolean },
): Promise<boolean> {
  if (opts?.confirmDuplicate === false) return true
  const duplicateIds = imageIds.filter((id) => hasDownloadedImage(id))
  if (duplicateIds.length === 0) return true

  const hasMountedUi =
    opts?.confirmDuplicate === true ||
    (typeof document !== 'undefined' && (document.body?.children?.length ?? 0) > 0)
  if (!hasMountedUi) return true

  const message =
    imageIds.length === 1
      ? '该图片已保存过，是否再次下载保存？'
      : duplicateIds.length === imageIds.length
        ? `所选 ${imageIds.length} 张图片均已保存过，是否再次下载保存？`
        : `所选 ${imageIds.length} 张图片中有 ${duplicateIds.length} 张已保存过，是否继续下载？`

  return new Promise<boolean>((resolve) => {
    let settled = false
    let unsubscribe: (() => void) | null = null
    const finish = (confirmed: boolean) => {
      if (settled) return
      settled = true
      if (unsubscribe) {
        unsubscribe()
        unsubscribe = null
      }
      resolve(confirmed)
    }

    useStore.getState().setConfirmDialog({
      title: '重复下载提醒',
      message,
      icon: 'info',
      confirmText: '再次下载',
      cancelText: '取消',
      action: () => finish(true),
      cancelAction: () => finish(false),
    })

    unsubscribe = useStore.subscribe((state) => {
      if (!state.confirmDialog) {
        finish(false)
      }
    })
  })
}

export interface DownloadImagesResult {
  successCount: number
  failCount: number
  skippedCount?: number
  /** 客户端中用户取消了保存对话框，调用方应静默返回 */
  canceled?: boolean
  /** 客户端中的保存位置：保存到目录时为目录，否则为文件路径 */
  location?: string
  /** 最后一个写入失败的原因（Rust 命令的错误），例如默认保存地址不可用 */
  error?: string
}

export interface DownloadImageZipEntry {
  imageId: string
  fileNameBase?: string
}

/** 已生成好的文件条目，fileName 需要带扩展名；用于本地转换后的 ZIP */
export interface DownloadFileEntry {
  fileName: string
  bytes: Uint8Array
}

type TaskOutputZipTask = Pick<TaskRecord, 'id' | 'createdAt' | 'outputImages'>

export { formatExportFileTime } from './exportFileName'

/** 客户端的下载成功提示附上保存位置，便于找到文件；若开启了系统通知则同步发送下载完成通知 */
export function withSaveLocation(msg: string, location?: string) {
  const text = location ? `${msg}，已保存到 ${location}` : msg
  notifyDownloadCompletion(msg, location)
  return text
}

/** Rust 命令的错误是字符串（例如默认保存地址不可用），附上原因；其他错误只提示下载失败 */
export function getDownloadErrorMessage(err: unknown) {
  if (typeof err === 'string') return `下载失败，${err}`
  if (err instanceof Error && err.message) return `下载失败，${err.message}`
  return '下载失败'
}

export interface DownloadImagesOptions {
  /** 每处理完一张图片调用一次，done 从 1 开始 */
  onProgress?: (done: number, total: number) => void
  /** Lightroom Classic 文件命名上下文（拍摄时间、标题、相机/模型、起始偏移等） */
  namingContext?: Partial<LightroomNamingContext>
  /** 是否在检测到已保存图片时弹出微信式重复下载确认弹窗 */
  confirmDuplicate?: boolean
}

const inFlightDownloads = new Map<string, Promise<DownloadImagesResult>>()

/** dir 为客户端中已选好的保存目录；未传入时，客户端下载多张会先弹出一次目录选择框，单张弹出保存对话框（“默认地址”模式下都直接写入默认保存地址） */
export async function downloadImageIds(imageIds: string[], fileNameBase = 'images', dir?: SaveDir | null, opts?: DownloadImagesOptions): Promise<DownloadImagesResult> {
  if (imageIds.length === 0) return { successCount: 0, failCount: 0 }

  const dedupKey = `${imageIds.join('|')}::${fileNameBase}::${dir?.path ?? ''}`
  const existing = inFlightDownloads.get(dedupKey)
  if (existing) {
    return existing
  }

  const runPromise = (async (): Promise<DownloadImagesResult> => {
    const confirmed = await confirmDuplicateImageDownload(imageIds, opts)
    if (!confirmed) {
      return { successCount: 0, failCount: 0, canceled: true }
    }

    let successCount = 0
    let failCount = 0
    let skippedCount = 0
    let location: string | undefined
    let error: string | undefined
    const multiple = imageIds.length > 1
    const activeNaming = getActiveFileNaming()
    let targetDir = dir
    if (isTauri && multiple && !targetDir) {
      try {
        targetDir = await pickSaveDir()
      } catch (err) {
        console.error(err)
        return { successCount, failCount, error: typeof err === 'string' ? err : undefined }
      }
      if (!targetDir) return { successCount, failCount, canceled: true }
    }

    // 逐张写入期间计入进行中的数据操作，客户端关闭窗口时会先确认
    return trackDataTransfer(async () => {
      for (let index = 0; index < imageIds.length; index++) {
        try {
          const blob = await getImageBlob(imageIds[index])
          const order = String(index + 1).padStart(2, '0')
          const base = activeNaming
            ? formatLightroomFileStem(activeNaming, {
                index: (opts?.namingContext?.index ?? 0) + index,
                originalFileName: opts?.namingContext?.originalFileName,
                timestamp: opts?.namingContext?.timestamp,
                title: opts?.namingContext?.title ?? fileNameBase,
                author: opts?.namingContext?.author,
                camera: opts?.namingContext?.camera,
                iso: opts?.namingContext?.iso,
                dimensions: opts?.namingContext?.dimensions,
                copyName: opts?.namingContext?.copyName,
              })
            : multiple
              ? `${fileNameBase}-${order}`
              : fileNameBase
          // 主名与扩展名分开清洗：长提示词不会把 .png/.jpg 截掉，未知 MIME 也只会回退 png
          const name = buildImageFileName(base, blob.type)
          const saved = targetDir ? await saveFileToDir(targetDir, blob, name) : await saveFile(blob, name)
          if (!saved) {
            opts?.onProgress?.(index + 1, imageIds.length)
            return { successCount, failCount, ...(skippedCount ? { skippedCount } : {}), canceled: true }
          }
          if (saved === '__SKIPPED__') {
            skippedCount++
            if (isTauri && targetDir) location = targetDir.path
            recordDownloadedImage(imageIds[index])
            opts?.onProgress?.(index + 1, imageIds.length)
            continue
          }
          if (isTauri) location = targetDir?.path ?? saved
          recordDownloadedImage(imageIds[index])
          successCount++
          if (multiple && !targetDir) await delay(100)
        } catch (err) {
          console.error(err)
          error = errorReason(err)
          failCount++
        }
        opts?.onProgress?.(index + 1, imageIds.length)
      }

      return {
        successCount,
        failCount,
        ...(skippedCount ? { skippedCount } : {}),
        location,
        error,
      }
    })
  })()

  inFlightDownloads.set(dedupKey, runPromise)
  try {
    return await runPromise
  } finally {
    inFlightDownloads.delete(dedupKey)
  }
}

/** dir 为客户端中已选好的保存目录；未传入时客户端弹出保存对话框 */
export async function downloadImageEntriesAsZip(entries: DownloadImageZipEntry[], zipFileNameBase = 'images', dir?: SaveDir | null): Promise<DownloadImagesResult> {
  if (entries.length === 0) return { successCount: 0, failCount: 0 }
  // 打包期间计入进行中的数据操作，客户端关闭窗口时会先确认
  return trackDataTransfer(async () => {
    let failCount = 0
    const files: DownloadFileEntry[] = []
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      try {
        const blob = await getImageBlob(entry.imageId)
        const order = String(index + 1).padStart(2, '0')
        const ext = getImageExtensionFromMime(blob.type) || 'png'
        const fileName = buildImageFileName(entry.fileNameBase || `image-${order}`, ext)
        files.push({ fileName, bytes: new Uint8Array(await blob.arrayBuffer()) })
      } catch (err) {
        console.error(err)
        failCount++
      }
    }
    const result = await zipEntries(files, zipFileNameBase, dir)
    return { ...result, failCount: result.failCount + failCount }
  })
}

/** 把已生成好的文件打包下载；本地转换的 GIF/SVG 走这里，和普通图片 ZIP 保持同一套命名/保存规则 */
export async function downloadFilesAsZip(entries: DownloadFileEntry[], zipFileNameBase = 'images', dir?: SaveDir | null): Promise<DownloadImagesResult> {
  if (entries.length === 0) return { successCount: 0, failCount: 0 }
  return trackDataTransfer(() => zipEntries(entries, zipFileNameBase, dir))
}

async function zipEntries(entries: DownloadFileEntry[], zipFileNameBase: string, dir?: SaveDir | null): Promise<DownloadImagesResult> {
  const zipFiles: Record<string, [Uint8Array, { mtime: Date }]> = {}
  const usedNames = new Set<string>()
  for (const entry of entries) {
    const fileName = uniqueZipName(usedNames, entry.fileName)
    zipFiles[fileName] = [entry.bytes, { mtime: new Date() }]
  }
  const successCount = entries.length
  try {
    const zipped = zipSync(zipFiles, { level: 6 })
    const fileName = `${sanitizeFileNamePart(zipFileNameBase) || 'images'}.zip`
    let location: string | undefined
    if (dir) {
      await saveFileToDir(dir, zipped, fileName)
      location = dir.path
    } else if (isTauri) {
      const saved = await saveFile(zipped, fileName)
      if (!saved) return { successCount: 0, failCount: successCount, canceled: true }
      location = saved
    } else {
      const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer
      await saveFile(new Blob([buffer], { type: 'application/zip' }), fileName)
    }
    return { successCount, failCount: 0, location }
  } catch (err) {
    console.error(err)
    return { successCount: 0, failCount: successCount, error: errorReason(err) }
  }
}

function uniqueZipName(usedNames: Set<string>, fileName: string) {
  if (!usedNames.has(fileName)) {
    usedNames.add(fileName)
    return fileName
  }
  const dot = fileName.lastIndexOf('.')
  const base = dot > 0 ? fileName.slice(0, dot) : fileName
  const ext = dot > 0 ? fileName.slice(dot) : ''
  let duplicateIndex = 2
  while (usedNames.has(`${base}-${String(duplicateIndex).padStart(2, '0')}${ext}`)) duplicateIndex++
  const next = `${base}-${String(duplicateIndex).padStart(2, '0')}${ext}`
  usedNames.add(next)
  return next
}

export function getTaskOutputImageZipEntries(tasks: TaskOutputZipTask[]): DownloadImageZipEntry[] {
  return [...tasks]
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((task) => getImageZipEntries(task.outputImages || [], `task-${task.id}`))
}

export function getImageZipEntries(imageIds: string[], fileNameBase = 'image'): DownloadImageZipEntry[] {
  return imageIds.map((imageId, index) => ({
    imageId,
    fileNameBase: getNumberedFileNameBase(fileNameBase, index, imageIds.length),
  }))
}

export async function fetchImageBlob(imageIdOrUrl: string): Promise<Blob> {
  return getImageBlob(imageIdOrUrl)
}

async function getImageBlob(imageIdOrUrl: string): Promise<Blob> {
  let src = imageIdOrUrl
  if (!imageIdOrUrl.startsWith('data:') && !imageIdOrUrl.startsWith('http://') && !imageIdOrUrl.startsWith('https://')) {
    src = await ensureImageCached(imageIdOrUrl) ?? imageIdOrUrl
  }

  const res = await apiFetch(src)
  if (!res.ok && !src.startsWith('data:')) throw new Error(`读取图片失败：${imageIdOrUrl}`)
  return await res.blob()
}

function errorReason(err: unknown) {
  if (typeof err === 'string') return err
  if (err instanceof Error && err.message) return err.message
  return undefined
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

