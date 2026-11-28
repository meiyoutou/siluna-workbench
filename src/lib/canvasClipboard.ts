import { copyImageSourceToClipboard } from './clipboard'
import { ensureImageCached, getCachedImage } from './imageCache'

let copiedCanvasImageId: string | null = null

export function getCopiedCanvasImageId(): string | null {
  return copiedCanvasImageId
}

export function setCopiedCanvasImageId(imageId: string | null): void {
  copiedCanvasImageId = imageId
}

export async function copyCanvasImage(imageId: string): Promise<boolean> {
  if (!imageId) return false
  copiedCanvasImageId = imageId
  try {
    const src = getCachedImage(imageId) ?? await ensureImageCached(imageId)
    if (src) {
      await copyImageSourceToClipboard(src)
    }
  } catch {
    // 即使浏览器环境不支持写入系统图片剪贴板，画布内部仍可通过 copiedCanvasImageId 粘贴
  }
  return true
}
