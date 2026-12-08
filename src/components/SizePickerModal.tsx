import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDpiLabel, normalizeImageDpi, PRESET_DPI_OPTIONS, type ImageDpiValue } from '../lib/imageDpi'
import { calculateImageSize, formatCompactSizeLabel, normalizeCodexCliImageSize, normalizeImageSize, parseRatio, type SizeTier } from '../lib/size'
import { useCloseOnEscape } from '../hooks/useCloseOnEscape'
import { useGooeyTabIndicator } from '../hooks/useMotionEffects'
import { usePreventBackgroundScroll } from '../hooks/usePreventBackgroundScroll'
import ViewportTooltip from './ViewportTooltip'

const TIERS: SizeTier[] = ['1K', '2K', '4K']
const SIZE_LIMIT_TEXT = '由于模型限制，不符合要求的分辨率会被自动规整：\n宽高均为 16 的倍数，最大边长 3840px，宽高比不超过 3:1，总像素限制为 655360-8294400。'
const CODEX_CLI_SIZE_LIMIT_TEXT = '由于模型和 Codex CLI 限制，不符合要求的分辨率会被自动规整：\n宽高均为 16 的倍数，宽高比不超过 3:1，分辨率不超过 1K。'
const CLAMPED_SIZE_TEXT = '由于模型限制，原始分辨率已被自动规整'
const RATIOS = [
  { label: '1:1', value: '1:1' },
  { label: '3:2', value: '3:2' },
  { label: '2:3', value: '2:3' },
  { label: '16:9', value: '16:9' },
  { label: '9:16', value: '9:16' },
  { label: '4:3', value: '4:3' },
  { label: '3:4', value: '3:4' },
  { label: '21:9', value: '21:9' },
]

interface Props {
  currentSize: string
  currentDpi?: ImageDpiValue
  onSelect: (size: string) => void
  onSelectDpi?: (dpi: ImageDpiValue) => void
  onSelectRatioOrSize?: (info: { size: string; ratioLabel: string; dpi: ImageDpiValue }) => void
  onClose: () => void
  allowAuto?: boolean
  codexCli?: boolean
}

type Mode = 'auto' | 'ratio' | 'resolution'

function parseSize(size: string) {
  const match = size.match(/^\s*(\d+)\s*[xX×]\s*(\d+)\s*$/)
  if (!match) return null
  return { width: match[1], height: match[2] }
}

function extractDirectRatio(raw: string): { tier?: SizeTier; ratio: string } | null {
  const trimmed = raw.trim()
  const tierRatioMatch = trimmed.match(/^(?:(1K|2K|4K)\s+)?(\d+(?:\.\d+)?:\d+(?:\.\d+)?)/i)
  if (tierRatioMatch && parseRatio(tierRatioMatch[2])) {
    const tier = tierRatioMatch[1] ? (tierRatioMatch[1].toUpperCase() as SizeTier) : undefined
    return { tier, ratio: tierRatioMatch[2] }
  }
  const direct = RATIOS.find((item) => item.value === trimmed)
  if (direct) return { ratio: direct.value }
  return null
}

function findPresetForSize(size: string) {
  const normalized = normalizeImageSize(size)
  for (const tier of TIERS) {
    for (const ratio of RATIOS) {
      if (calculateImageSize(tier, ratio.value) === normalized) {
        return { tier, ratio: ratio.value }
      }
    }
  }
  return null
}

export default function SizePickerModal({
  currentSize,
  currentDpi = 'auto',
  onSelect,
  onSelectDpi,
  onSelectRatioOrSize,
  onClose,
  allowAuto = true,
  codexCli = false,
}: Props) {
  const modalRef = useRef<HTMLDivElement>(null)
  usePreventBackgroundScroll(true, modalRef)
  useCloseOnEscape(true, onClose)

  const mouseDownTargetRef = useRef<EventTarget | null>(null)

  const handleMouseDown = (e: React.MouseEvent) => {
    mouseDownTargetRef.current = e.target
  }

  const handleMouseUp = (e: React.MouseEvent) => {
    const mouseDownTarget = mouseDownTargetRef.current
    const mouseUpTarget = e.target

    if (
      modalRef.current &&
      mouseDownTarget &&
      !modalRef.current.contains(mouseDownTarget as Node) &&
      mouseUpTarget &&
      !modalRef.current.contains(mouseUpTarget as Node)
    ) {
      onClose()
    }
    mouseDownTargetRef.current = null
  }

  const currentDirectRatio = extractDirectRatio(currentSize)
  const currentPreset = findPresetForSize(currentSize)
  const currentParsedSize = parseSize(currentSize)
  const [mode, setMode] = useState<Mode>(() => {
    if (!currentSize || currentSize === 'auto' || currentSize === '自动') return allowAuto ? 'auto' : 'ratio'
    if (currentPreset || currentDirectRatio) return 'ratio'
    return 'resolution'
  })

  // Ratio mode state
  const [tier, setTier] = useState<SizeTier>(currentPreset?.tier ?? currentDirectRatio?.tier ?? '1K')
  const modeGooey = useGooeyTabIndicator<HTMLDivElement>(`${mode}:${allowAuto}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'light-pill',
  })
  const tierGooey = useGooeyTabIndicator<HTMLDivElement>(`${tier}:${mode}`, {
    activeSelector: '[data-active="true"]',
    size: 'sm',
    variant: 'accent',
  })
  const [ratio, setRatio] = useState(() => {
    if (currentPreset) return currentPreset.ratio
    if (currentDirectRatio) {
      return RATIOS.some((r) => r.value === currentDirectRatio.ratio) ? currentDirectRatio.ratio : 'custom'
    }
    return allowAuto ? '1:1' : '4:3'
  })
  const [customRatio, setCustomRatio] = useState(
    currentDirectRatio && !RATIOS.some((r) => r.value === currentDirectRatio.ratio) ? currentDirectRatio.ratio : '16:9',
  )

  // Resolution mode state
  const [customW, setCustomW] = useState(currentParsedSize?.width ?? '1024')
  const [customH, setCustomH] = useState(currentParsedSize?.height ?? '1024')

  // DPI resolution state (default 'auto')
  const normalizedInitialDpi = normalizeImageDpi(currentDpi)
  const isInitialPresetDpi = PRESET_DPI_OPTIONS.some((opt) => opt.value === normalizedInitialDpi)
  const [dpiOption, setDpiOption] = useState<'auto' | number | 'custom'>(() =>
    isInitialPresetDpi ? normalizedInitialDpi : 'custom',
  )
  const [customDpiInput, setCustomDpiInput] = useState<string>(() =>
    typeof normalizedInitialDpi === 'number' && !isInitialPresetDpi ? String(normalizedInitialDpi) : '300',
  )

  const previewDpi = useMemo<ImageDpiValue>(() => {
    if (dpiOption === 'auto') return 'auto'
    if (dpiOption === 'custom') {
      const parsed = Number.parseInt(customDpiInput.trim(), 10)
      if (!Number.isFinite(parsed) || parsed <= 0) return 'auto'
      return Math.max(10, Math.min(2400, Math.round(parsed)))
    }
    return dpiOption
  }, [dpiOption, customDpiInput])

  const [hintVisible, setHintVisible] = useState(false)
  const hintTimerRef = useRef<number | null>(null)
  const [tierHint, setTierHint] = useState<SizeTier | null>(null)
  const tierHintTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (hintTimerRef.current != null) window.clearTimeout(hintTimerRef.current)
    if (tierHintTimerRef.current != null) window.clearTimeout(tierHintTimerRef.current)
  }, [])

  const normalizeSize = codexCli ? normalizeCodexCliImageSize : normalizeImageSize
  const sizeLimitText = codexCli ? CODEX_CLI_SIZE_LIMIT_TEXT : SIZE_LIMIT_TEXT

  const activeRatio = ratio === 'custom' ? customRatio : ratio
  const parsedCustomRatio = parseRatio(customRatio)
  const customRatioValid = ratio !== 'custom' || Boolean(parsedCustomRatio)
  const customRatioClamped = Boolean(
    ratio === 'custom' &&
    parsedCustomRatio &&
    Math.max(parsedCustomRatio.width, parsedCustomRatio.height) / Math.min(parsedCustomRatio.width, parsedCustomRatio.height) > 3,
  )

  const previewSize = useMemo(() => {
    if (mode === 'auto') return 'auto'
    
    if (mode === 'ratio') {
      const size = calculateImageSize(tier, activeRatio)
      return size ? normalizeSize(size) : ''
    }
    
    if (mode === 'resolution') {
      const w = parseInt(customW, 10)
      const h = parseInt(customH, 10)
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return normalizeSize(`${w}x${h}`)
      }
      return ''
    }
    
    return ''
  }, [mode, tier, activeRatio, customW, customH, normalizeSize])

  const isClamped = useMemo(() => {
    if (!previewSize || previewSize === 'auto') return false
    if (mode === 'ratio' && ratio === 'custom') return customRatioClamped
    if (mode === 'resolution') {
      const w = parseInt(customW, 10)
      const h = parseInt(customH, 10)
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return `${w}x${h}` !== previewSize
      }
    }
    return false
  }, [mode, ratio, customRatioClamped, customW, customH, previewSize])

  const showHint = () => setHintVisible(true)
  const hideHint = () => {
    setHintVisible(false)
    clearHintTimer()
  }
  const clearHintTimer = () => {
    if (hintTimerRef.current != null) {
      window.clearTimeout(hintTimerRef.current)
      hintTimerRef.current = null
    }
  }
  const startHintTouch = () => {
    hintTimerRef.current = window.setTimeout(() => {
      setHintVisible(true)
      hintTimerRef.current = null
    }, 450)
  }

  const applySize = () => {
    if (!previewSize) return
    const ratioLabel =
      mode === 'auto'
        ? '自动'
        : mode === 'ratio'
          ? `${tier} ${activeRatio}`
          : formatCompactSizeLabel(previewSize)
    onSelectDpi?.(previewDpi)
    onSelectRatioOrSize?.({ size: previewSize, ratioLabel, dpi: previewDpi })
    onSelect(previewSize)
    onClose()
  }

  const buttonClass = (active: boolean) => {
    return `rounded-xl border px-3 py-2 text-body transition ${active
      ? 'border-blue-400 bg-blue-50 text-blue-600 dark:border-blue-500/50 dark:bg-blue-500/10 dark:text-blue-300'
      : 'border-transparent bg-black/[0.04] text-gray-600 hover:bg-black/[0.07] dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1]'
    }`
  }

  return (
    <div
      data-no-drag-select
      className="pointer-events-auto fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4"
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
    >
      <div className="absolute inset-0 bg-black/30 backdrop-blur-sm animate-overlay-in" />
      <div
        ref={modalRef}
        className="relative z-10 flex max-h-[84vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-white/50 bg-white/95 p-4 sm:p-5 shadow-2xl ring-1 ring-black/5 animate-modal-in dark:border-white/[0.08] dark:bg-gray-900/95 dark:ring-white/10"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-gray-800 dark:text-gray-100">设置图像尺寸</h3>
            <p className="mt-0.5 text-caption text-gray-400 dark:text-gray-500">
              当前：{formatCompactSizeLabel(currentSize)} · {formatDpiLabel(currentDpi)}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
            aria-label="关闭"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div
            ref={modeGooey.containerRef}
            {...modeGooey.hostProps}
            className="siluna-gooey-host flex shrink-0 rounded-xl bg-gray-100/80 p-1 dark:bg-white/[0.04]"
          >
            {modeGooey.layer}
            {allowAuto && (
              <button
                data-gooey-item
                data-active={mode === 'auto' ? 'true' : undefined}
                onClick={() => setMode('auto')}
                className={`flex-1 rounded-lg py-1.5 text-body-sm font-medium transition ${mode === 'auto' ? 'bg-white text-gray-800 shadow-sm dark:bg-gray-700 dark:text-gray-100' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
              >
                自动
              </button>
            )}
            <button
              data-gooey-item
              data-active={mode === 'ratio' ? 'true' : undefined}
              onClick={() => setMode('ratio')}
              className={`flex-1 rounded-lg py-1.5 text-body-sm font-medium transition ${mode === 'ratio' ? 'bg-white text-gray-800 shadow-sm dark:bg-gray-700 dark:text-gray-100' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
            >
              按比例
            </button>
            <button
              data-gooey-item
              data-active={mode === 'resolution' ? 'true' : undefined}
              onClick={() => setMode('resolution')}
              className={`flex-1 rounded-lg py-1.5 text-body-sm font-medium transition ${mode === 'resolution' ? 'bg-white text-gray-800 shadow-sm dark:bg-gray-700 dark:text-gray-100' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
            >
              自定义宽高
            </button>
          </div>

          <div
            data-size-picker-scroll
            className="min-h-0 max-h-[54vh] flex-1 overflow-y-auto overscroll-y-contain touch-pan-y no-scrollbar border-y border-black/[0.05] py-2.5 pr-1 -mr-1 dark:border-white/[0.06]"
          >
            {mode === 'auto' && (
              <div className="flex flex-col items-center justify-center py-6 text-center animate-fade-in">
                <div className="mb-3 inline-flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-blue-500 dark:bg-blue-500/10">
                  <svg className="h-7 w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                </div>
                <h4 className="text-body font-medium text-gray-800 dark:text-gray-200">自动尺寸</h4>
                <p className="mt-1.5 text-body-sm text-gray-400 leading-relaxed dark:text-gray-500">
                  不向模型传递具体的像素宽高参数，由模型自动决定生成尺寸
                </p>
              </div>
            )}

            {mode === 'ratio' && (
              <div className="space-y-5 animate-fade-in">
                <section>
                  <div className="mb-2 text-body-sm font-medium text-gray-400 dark:text-gray-500">基准分辨率</div>
                  <div
                    ref={tierGooey.containerRef}
                    {...tierGooey.hostProps}
                    className="siluna-gooey-host grid grid-cols-3 gap-2"
                  >
                    {tierGooey.layer}
                    {TIERS.map((item) => {
                      const disabled = codexCli && item !== '1K'
                      return (
                        <div
                          key={item}
                          className="relative"
                          onMouseEnter={() => {
                            if (tierHintTimerRef.current != null) window.clearTimeout(tierHintTimerRef.current)
                            if (disabled) setTierHint(item)
                          }}
                          onMouseLeave={() => setTierHint(null)}
                          onTouchStart={() => {
                            if (!disabled) return
                            if (tierHintTimerRef.current != null) window.clearTimeout(tierHintTimerRef.current)
                            tierHintTimerRef.current = window.setTimeout(() => {
                              setTierHint(item)
                              tierHintTimerRef.current = null
                            }, 450)
                          }}
                          onTouchEnd={() => {
                            if (tierHintTimerRef.current != null) window.clearTimeout(tierHintTimerRef.current)
                            tierHintTimerRef.current = window.setTimeout(() => {
                              setTierHint(null)
                              tierHintTimerRef.current = null
                            }, 1500)
                          }}
                          onTouchCancel={() => {
                            if (tierHintTimerRef.current != null) window.clearTimeout(tierHintTimerRef.current)
                            tierHintTimerRef.current = null
                            setTierHint(null)
                          }}
                        >
                          <button
                            data-gooey-item
                            data-active={tier === item ? 'true' : undefined}
                            className={`${buttonClass(tier === item)} w-full disabled:cursor-not-allowed disabled:opacity-40`}
                            onClick={() => setTier(item)}
                            disabled={disabled}
                          >
                            {item}
                          </button>
                          <ViewportTooltip visible={tierHint === item} className="w-52 text-center">
                            Codex CLI 不支持 1K 以上的分辨率
                          </ViewportTooltip>
                        </div>
                      )
                    })}
                  </div>
                </section>

                <section>
                  <div className="mb-2 text-body-sm font-medium text-gray-400 dark:text-gray-500">图像比例</div>
                  <div className="grid grid-cols-4 gap-2">
                    {RATIOS.map((item) => {
                      const [w, h] = item.value.split(':').map(Number)
                      const isHorizontal = w > h
                      const isSquare = w === h
                      return (
                        <button
                          key={item.value}
                          className={`${buttonClass(ratio === item.value)} flex flex-col items-center justify-center gap-1.5 !py-2.5`}
                          onClick={() => setRatio(item.value)}
                        >
                          <div className="flex h-5 w-5 items-center justify-center">
                            <div
                              className="border-[1.5px] border-current rounded-[3px] opacity-60"
                              style={{
                                width: isHorizontal || isSquare ? '100%' : `${(w / h) * 100}%`,
                                height: !isHorizontal || isSquare ? '100%' : `${(h / w) * 100}%`,
                              }}
                            />
                          </div>
                          <span className="text-body-sm">{item.label}</span>
                        </button>
                      )
                    })}
                    <button className={`${buttonClass(ratio === 'custom')} col-span-4`} onClick={() => setRatio('custom')}>
                      自定义比例
                    </button>
                  </div>
                </section>

                {ratio === 'custom' && (
                  <label className="block animate-fade-in">
                    <span className="mb-2 block text-body-sm font-medium text-gray-400 dark:text-gray-500">输入自定义比例</span>
                    <input
                      value={customRatio}
                      onChange={(e) => setCustomRatio(e.target.value)}
                      placeholder="例如 5:4 / 2.39:1"
                      className={`w-full rounded-xl border px-3 py-2 text-body outline-none transition ${
                        customRatioValid
                          ? 'border-transparent bg-black/[0.04] text-gray-700 focus:border-blue-300 dark:bg-white/[0.06] dark:text-gray-200 dark:focus:border-blue-500/50'
                          : 'border-red-300 bg-white/60 text-gray-700 focus:border-red-400 dark:border-red-500/40 dark:bg-white/[0.03] dark:text-gray-200'
                      }`}
                    />
                  </label>
                )}
              </div>
            )}

            {mode === 'resolution' && (
              <div className="space-y-5 animate-fade-in">
                <section>
                  <div className="mb-4 text-body-sm font-medium text-gray-400 dark:text-gray-500">输入具体像素值</div>
                  <div className="flex items-center gap-4">
                    <label className="flex-1">
                      <span className="mb-1.5 block text-body-sm text-gray-500 dark:text-gray-400">宽度 (Width)</span>
                      <input
                        type="number"
                        value={customW}
                        onChange={(e) => setCustomW(e.target.value)}
                        className="w-full rounded-xl border border-transparent bg-black/[0.04] px-3 py-2 text-body text-gray-700 outline-none transition focus:border-blue-300 dark:bg-white/[0.06] dark:text-gray-200 dark:focus:border-blue-500/50"
                        placeholder="例如 1024"
                      />
                    </label>
                    <div className="mt-5 text-gray-300 dark:text-gray-600">
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </div>
                    <label className="flex-1">
                      <span className="mb-1.5 block text-body-sm text-gray-500 dark:text-gray-400">高度 (Height)</span>
                      <input
                        type="number"
                        value={customH}
                        onChange={(e) => setCustomH(e.target.value)}
                        className="w-full rounded-xl border border-transparent bg-black/[0.04] px-3 py-2 text-body text-gray-700 outline-none transition focus:border-blue-300 dark:bg-white/[0.06] dark:text-gray-200 dark:focus:border-blue-500/50"
                        placeholder="例如 1024"
                      />
                    </label>
                  </div>
                </section>
                <div className="rounded-xl border border-transparent bg-black/[0.04] p-3 text-body-sm text-gray-600 dark:bg-white/[0.06] dark:text-gray-400">
                  <div className="flex items-start gap-2">
                    <svg className="mt-[2px] h-4 w-4 flex-shrink-0 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <div className="whitespace-pre-line leading-relaxed">{sizeLimitText}</div>
                  </div>
                </div>
              </div>
            )}

            <section className="mt-5 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-body-sm font-medium text-gray-400 dark:text-gray-500">图像分辨率 (DPI)</span>
                <span className="text-caption text-gray-400 dark:text-gray-500">单位：DPI · 默认自动</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {PRESET_DPI_OPTIONS.map((item) => (
                  <button
                    key={String(item.value)}
                    type="button"
                    className={`${buttonClass(dpiOption === item.value)} flex flex-col items-center justify-center py-2`}
                    onClick={() => setDpiOption(item.value)}
                  >
                    <span className="text-body-sm font-medium">{item.label}</span>
                    <span className="mt-0.5 text-[10px] opacity-65">{item.hint}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className={`${buttonClass(dpiOption === 'custom')} col-span-3 py-2 text-body-sm`}
                  onClick={() => setDpiOption('custom')}
                >
                  自定义分辨率 (DPI)
                </button>
              </div>
              {dpiOption === 'custom' && (
                <div className="mt-2.5 flex items-center gap-2 animate-fade-in">
                  <input
                    type="number"
                    min={10}
                    max={2400}
                    value={customDpiInput}
                    onChange={(e) => setCustomDpiInput(e.target.value)}
                    placeholder="例如 300"
                    className="flex-1 rounded-xl border border-transparent bg-black/[0.04] px-3 py-2 text-body text-gray-700 outline-none transition focus:border-blue-300 dark:bg-white/[0.06] dark:text-gray-200 dark:focus:border-blue-500/50"
                  />
                  <span className="rounded-lg bg-black/[0.04] px-2.5 py-2 font-mono text-body-sm text-gray-500 dark:bg-white/[0.06] dark:text-gray-400">
                    DPI
                  </span>
                </div>
              )}
            </section>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl bg-gray-50 px-3 py-2 dark:bg-white/[0.03]">
            <span className="shrink-0 text-caption text-gray-400 dark:text-gray-500">将使用</span>
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-xs sm:text-sm font-semibold text-gray-800 dark:text-gray-100">
                {previewSize === 'auto'
                  ? `自动 · ${formatDpiLabel(previewDpi)}`
                  : previewSize
                    ? `${formatCompactSizeLabel(previewSize)} · ${previewSize} · ${formatDpiLabel(previewDpi)}`
                    : '尺寸无效'}
              </span>
              {isClamped && (
                <div
                  className="relative flex shrink-0 items-center"
                  onMouseEnter={showHint}
                  onMouseLeave={hideHint}
                  onTouchStart={startHintTouch}
                  onTouchEnd={clearHintTimer}
                  onTouchCancel={hideHint}
                  onClick={showHint}
                >
                  <svg className="w-4 h-4 text-yellow-500 cursor-pointer" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <ViewportTooltip visible={hintVisible} className="w-56 whitespace-pre-line text-center">
                    {CLAMPED_SIZE_TEXT}
                  </ViewportTooltip>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-3 flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 rounded-xl bg-gray-100 px-4 py-2 text-body-sm text-gray-600 transition hover:bg-gray-200 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1]"
          >
            取消
          </button>
          <button
            onClick={applySize}
            disabled={!previewSize}
            className="flex-1 rounded-xl bg-blue-500 px-4 py-2 text-body-sm font-medium text-white transition hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            确定
          </button>
        </div>
      </div>
    </div>
  )
}
