export type ImageDpiValue = 'auto' | number

export const PRESET_DPI_OPTIONS: ReadonlyArray<{ value: ImageDpiValue; label: string; hint: string }> = [
  { value: 'auto', label: '自动', hint: '默认自动' },
  { value: 72, label: '72 DPI', hint: 'Web / 屏幕' },
  { value: 96, label: '96 DPI', hint: '桌面显示' },
  { value: 150, label: '150 DPI', hint: '轻度印刷' },
  { value: 300, label: '300 DPI', hint: '高清印刷' },
  { value: 600, label: '600 DPI', hint: '出版级' },
]

export function normalizeImageDpi(value: unknown): ImageDpiValue {
  if (value === 'auto' || value === undefined || value === null || value === '') {
    return 'auto'
  }
  const num = typeof value === 'number' ? value : Number.parseInt(String(value).trim(), 10)
  if (!Number.isFinite(num) || num <= 0) return 'auto'
  return Math.max(10, Math.min(2400, Math.round(num)))
}

export function formatDpiLabel(dpi?: ImageDpiValue): string {
  const normalized = normalizeImageDpi(dpi)
  return normalized === 'auto' ? '自动 DPI' : `${normalized} DPI`
}

// CRC32 Lookup Table for PNG pHYs chunk
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function writeUint32BE(target: Uint8Array, offset: number, value: number) {
  target[offset] = (value >>> 24) & 0xff
  target[offset + 1] = (value >>> 16) & 0xff
  target[offset + 2] = (value >>> 8) & 0xff
  target[offset + 3] = value & 0xff
}

/**
 * 在 PNG 二进制字节中无损写入或更新 pHYs 物理像素密度块（1 英寸 = 0.0254 米）
 */
export function injectPngDpiBytes(pngBytes: Uint8Array, dpi: number): Uint8Array {
  // PNG Signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    pngBytes.length < 33 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes
  }
  const ppm = Math.max(1, Math.round(dpi / 0.0254))
  // Construct 21-byte pHYs chunk: length(4)=9 + 'pHYs'(4) + data(9) + crc(4)
  const physChunk = new Uint8Array(21)
  writeUint32BE(physChunk, 0, 9)
  physChunk[4] = 0x70 // 'p'
  physChunk[5] = 0x48 // 'H'
  physChunk[6] = 0x59 // 'Y'
  physChunk[7] = 0x73 // 's'
  writeUint32BE(physChunk, 8, ppm)
  writeUint32BE(physChunk, 12, ppm)
  physChunk[16] = 1 // unit specifier: 1 = meter
  const crc = crc32(physChunk.subarray(4, 17))
  writeUint32BE(physChunk, 17, crc)

  // Remove any existing pHYs chunk and insert right after IHDR
  const chunks: Uint8Array[] = [pngBytes.subarray(0, 8)]
  let offset = 8
  let inserted = false
  while (offset + 8 <= pngBytes.length) {
    const length =
      ((pngBytes[offset] << 24) |
        (pngBytes[offset + 1] << 16) |
        (pngBytes[offset + 2] << 8) |
        pngBytes[offset + 3]) >>>
      0
    const chunkEnd = offset + 12 + length
    if (chunkEnd > pngBytes.length) {
      chunks.push(pngBytes.subarray(offset))
      break
    }
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7],
    )
    if (type !== 'pHYs') {
      chunks.push(pngBytes.subarray(offset, chunkEnd))
    }
    if (type === 'IHDR' && !inserted) {
      chunks.push(physChunk)
      inserted = true
    }
    offset = chunkEnd
  }
  if (!inserted) return pngBytes
  const totalLen = chunks.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(totalLen)
  let pos = 0
  for (const part of chunks) {
    out.set(part, pos)
    pos += part.length
  }
  return out
}

/**
 * 在 JPEG 二进制字节的 JFIF APP0 段中写入 DPI 密度
 */
export function injectJpegDpiBytes(jpegBytes: Uint8Array, dpi: number): Uint8Array {
  if (jpegBytes.length < 20 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes
  }
  const clampedDpi = Math.max(1, Math.min(65535, Math.round(dpi)))
  // Check if APP0 JFIF segment is at offset 2
  if (
    jpegBytes[2] === 0xff &&
    jpegBytes[3] === 0xe0 &&
    jpegBytes[6] === 0x4a && // 'J'
    jpegBytes[7] === 0x46 && // 'F'
    jpegBytes[8] === 0x49 && // 'I'
    jpegBytes[9] === 0x46 && // 'F'
    jpegBytes[10] === 0x00
  ) {
    const out = new Uint8Array(jpegBytes)
    out[13] = 1 // 1 = dots per inch
    out[14] = (clampedDpi >> 8) & 0xff
    out[15] = clampedDpi & 0xff
    out[16] = (clampedDpi >> 8) & 0xff
    out[17] = clampedDpi & 0xff
    return out
  }
  return jpegBytes
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...sub)
  }
  return btoa(binary)
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export function injectDataUrlDpi(dataUrl: string, dpi?: ImageDpiValue): string {
  const normalized = normalizeImageDpi(dpi)
  if (normalized === 'auto' || !dataUrl.startsWith('data:image/')) {
    return dataUrl
  }
  const commaIdx = dataUrl.indexOf(',')
  if (commaIdx < 0) return dataUrl
  const header = dataUrl.slice(0, commaIdx)
  if (!header.includes(';base64')) return dataUrl
  const b64 = dataUrl.slice(commaIdx + 1)
  try {
    const bytes = base64ToUint8(b64)
    if (header.startsWith('data:image/png')) {
      const updated = injectPngDpiBytes(bytes, normalized)
      return `${header},${uint8ToBase64(updated)}`
    }
    if (header.startsWith('data:image/jpeg') || header.startsWith('data:image/jpg')) {
      const updated = injectJpegDpiBytes(bytes, normalized)
      return `${header},${uint8ToBase64(updated)}`
    }
  } catch {
    // fallback to original dataUrl
  }
  return dataUrl
}
