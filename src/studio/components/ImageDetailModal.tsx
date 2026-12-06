import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Download,
  Copy,
  Check,
  RotateCcw,
  Edit3,
  Trash2,
  Star,
  Layers,
  BookmarkPlus,
  MoveHorizontal,
  Search,
} from 'lucide-react';
import type { Artboard, ReferenceImage } from '../types.ts';
import { getCachedImage } from '../../lib/imageCache';
import { downloadImage } from '../../lib/downloadImage';
import { downloadTaskImages } from '../../lib/taskExport';
import { getDownloadErrorMessage, withSaveLocation } from '../../lib/downloadImages';
import { saveTaskAsSkill, editTaskOutputs } from '../../lib/taskActions';
import { calculateTaskBilling, formatCurrencyAmount, useBillingConfig } from '../../lib/billing';
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape';
import { useScrollEdgeFade, useSharedElementEnter } from '../../hooks/useMotionEffects';
import { useStore } from '../../store';

interface ImageDetailModalProps {
  artboard: Artboard;
  onClose: () => void;
  onRecallPrompt?: (artboard: Artboard) => void;
  onEditOutput?: (artboard: Artboard) => void;
  onSendToCanvas?: (artboard: Artboard) => void;
  onDeleteArtboard?: (id: string) => void;
  onToggleStar?: (id: string) => void;
  onSetAsReference?: (artboard: Artboard) => void;
}

export const ImageDetailModal: React.FC<ImageDetailModalProps> = ({
  artboard,
  onClose,
  onRecallPrompt,
  onEditOutput,
  onSendToCanvas,
  onDeleteArtboard,
  onToggleStar,
}) => {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isStarred, setIsStarred] = useState(artboard.isStarred ?? false);
  const [isDownloading, setIsDownloading] = useState(false);
  const downloadingRef = useRef(false);
  const sharedPreviewRef = useSharedElementEnter<HTMLDivElement>(artboard.imageId || artboard.id);
  const { scrollFadeRef: refStripScrollRef } = useScrollEdgeFade<HTMLDivElement>();
  const { scrollFadeRef: footerActionsScrollRef } = useScrollEdgeFade<HTMLDivElement>();
  const [compareMode, setCompareMode] = useState(false);
  const [comparePercent, setComparePercent] = useState(50);
  const [compareRefIdx, setCompareRefIdx] = useState(0);
  const [isDraggingCompare, setIsDraggingCompare] = useState(false);
  const compareContainerRef = useRef<HTMLDivElement>(null);
  const [lensEnabled, setLensEnabled] = useState(false);
  const [lensPos, setLensPos] = useState<{
    x: number;
    y: number;
    bgW: number;
    bgH: number;
    bgX: number;
    bgY: number;
  } | null>(null);
  const updateImageLens = (clientX: number, clientY: number, el: HTMLElement | null) => {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const relY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const zoom = 2.5;
    const radius = 62;
    setLensPos({
      x: relX,
      y: relY,
      bgW: Math.round(rect.width * zoom),
      bgH: Math.round(rect.height * zoom),
      bgX: Math.round(radius - relX * zoom),
      bgY: Math.round(radius - relY * zoom),
    });
  };
  const [billingConfig] = useBillingConfig();
  const tasks = useStore((s) => s.tasks);
  const matchedTask =
    tasks.find((item) => item.id === artboard.taskId) ??
    tasks.find((item) => Boolean(artboard.imageId) && item.outputImages.includes(artboard.imageId!));
  const billingDetail = matchedTask ? calculateTaskBilling(matchedTask, billingConfig) : null;
  const billedAmountText =
    billingDetail && billingDetail.billed
      ? formatCurrencyAmount(billingDetail.costUsd, billingConfig, { precision: 3 })
      : null;

  useEffect(() => {
    setIsStarred(artboard.isStarred ?? Boolean(matchedTask?.isFavorite));
  }, [artboard.id, artboard.isStarred, matchedTask?.isFavorite]);

  // Close on ESC key or mobile navigation back button (popstate)
  useCloseOnEscape(true, onClose);

  const copyToClipboard = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 1800);
  };

  const handleDownload = async () => {
    if (downloadingRef.current) return;
    const ref = artboard.imageId || artboard.imageUrl;
    if (!ref) return;
    downloadingRef.current = true;
    setIsDownloading(true);
    try {
      const tasks = useStore.getState().tasks;
      const task = tasks.find((item) => item.id === artboard.taskId)
        ?? tasks.find((item) => artboard.imageId && item.outputImages.includes(artboard.imageId));
      const result = task && artboard.imageId
        ? await downloadTaskImages(task, [artboard.imageId], { fileNameBase: artboard.title || 'siluna-artwork' })
        : await downloadImage(ref, artboard.title || 'siluna-artwork', artboard.imageIndex);
      if (result.canceled) return;
      if (result.successCount) {
        useStore.getState().showToast(withSaveLocation('下载成功', result.location), 'success');
        return;
      }
      useStore.getState().showToast(getDownloadErrorMessage(result.error), 'error');
    } finally {
      window.setTimeout(() => {
        downloadingRef.current = false;
        setIsDownloading(false);
      }, 500);
    }
  };

  const refImages: ReferenceImage[] = artboard.referenceImages?.length
    ? artboard.referenceImages
    : (matchedTask?.inputImageIds ?? [])
        .map((id, idx) => ({
          id,
          url: getCachedImage(id) || '',
          name: `参考图 #${idx + 1}`,
          tagNumber: idx + 1,
          weight: 1,
          role: 'ref' as const,
        }))
        .filter((item) => Boolean(item.url));

  const displayResolution = artboard.resolution || matchedTask?.params.size?.replace('x', '×') || 'auto';
  const requestedSize = matchedTask?.params.size || artboard.resolution || 'auto';
  const sourceLabel = [
    matchedTask?.apiProvider || 'OpenAI',
    matchedTask?.apiProfileName,
    artboard.model || matchedTask?.apiModel || '默认模型',
  ]
    .filter(Boolean)
    .join(' · ');

  const taskId = artboard.taskId || matchedTask?.id || '-';
  const imageId = artboard.imageId || '-';
  const createdAt =
    artboard.createdAt || (matchedTask ? new Date(matchedTask.createdAt).toLocaleString('zh-CN') : '-');
  const duration =
    artboard.duration ||
    artboard.renderTime ||
    (matchedTask?.elapsed ? `${(matchedTask.elapsed / 1000).toFixed(1)}s` : '-');

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex items-center justify-center studio-modal-safe-inset sm:p-6 animate-in fade-in duration-150 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="siluna-present-sheet relative w-[960px] max-w-[96vw] max-h-full rounded-2xl overflow-hidden shadow-2xl border border-black/10 dark:border-white/15 bg-white dark:bg-[#161822] text-slate-800 dark:text-slate-100 flex flex-col md:flex-row"
      >
        {/* =========================================================================
            LEFT COLUMN: High-Res Image Canvas Preview (Matches image_7e5123d4.png)
            ========================================================================= */}
        <div className="relative md:w-1/2 bg-[#f0f2f5] dark:bg-[#0c0e14] flex flex-col items-center justify-center p-3 sm:p-4 min-h-[200px] max-h-[42vh] md:max-h-none md:min-h-0 shrink-0 border-b md:border-b-0 md:border-r border-black/[0.06] dark:border-white/[0.08]">
          {/* Top Floating Badge Bar */}
          <div className="absolute top-3.5 left-3.5 right-3.5 flex items-center justify-between z-10 pointer-events-none">
            <div className="flex items-center gap-1.5 pointer-events-auto">
              <span className="px-2 py-0.5 rounded bg-black/60 text-white text-body-sm font-mono font-medium backdrop-blur-md">
                ≈{artboard.aspectRatio || '1:1'}
              </span>
              <span className="px-2 py-0.5 rounded bg-black/60 text-white text-body-sm font-mono font-medium backdrop-blur-md">
                {displayResolution}
              </span>
            </div>

            <div className="flex flex-col items-end gap-1.5 pointer-events-auto">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleDownload}
                  disabled={isDownloading}
                  className="w-7 h-7 rounded bg-black/60 hover:bg-black/85 disabled:opacity-50 text-white flex items-center justify-center backdrop-blur-md transition cursor-pointer shadow-sm"
                  title="下载原图"
                  aria-label="下载原图"
                >
                  <Download className="w-3.5 h-3.5 stroke-[1.7]" />
                </button>
                <button
                  onClick={onClose}
                  className="md:hidden w-7 h-7 rounded bg-black/60 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-md transition cursor-pointer shadow-sm"
                  title="关闭"
                  aria-label="关闭弹窗"
                >
                  <X className="w-4 h-4 stroke-[1.8]" />
                </button>
              </div>
              {Boolean(artboard.imageUrl) && (
                <div className="flex items-center gap-1.5">
                  {refImages.length > 0 && (
                    <button
                      type="button"
                      data-before-after-toggle
                      onClick={() => {
                        setCompareMode((v) => !v);
                        setLensEnabled(false);
                        setLensPos(null);
                      }}
                      className={`w-7 h-7 rounded flex items-center justify-center backdrop-blur-md transition cursor-pointer shadow-sm ${
                        compareMode
                          ? 'bg-white text-black'
                          : 'bg-black/60 hover:bg-black/85 text-white'
                      }`}
                      title="前后对比参考原图与生成图"
                      aria-label="对比"
                    >
                      <MoveHorizontal className="w-3.5 h-3.5 stroke-[1.8]" />
                    </button>
                  )}
                  <button
                    type="button"
                    data-lens-toggle
                    onClick={() => {
                      const next = !lensEnabled;
                      setLensEnabled(next);
                      setCompareMode(false);
                      if (next && compareContainerRef.current) {
                        const r = compareContainerRef.current.getBoundingClientRect();
                        updateImageLens(r.left + r.width / 2, r.top + r.height / 2, compareContainerRef.current);
                      } else {
                        setLensPos(null);
                      }
                    }}
                    className={`w-7 h-7 rounded flex items-center justify-center backdrop-blur-md transition cursor-pointer shadow-sm ${
                      lensEnabled
                        ? 'bg-white text-black'
                        : 'bg-black/60 hover:bg-black/85 text-white'
                    }`}
                    title="局部放大镜检视细节（点击或按住原图任意位置放大该处）"
                    aria-label="放大镜"
                  >
                    <Search className="w-3.5 h-3.5 stroke-[1.8]" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Centered Image / Before-After Compare / Magnifier Lens */}
          <div
            ref={sharedPreviewRef}
            className="w-full h-full flex items-center justify-center max-h-[38vh] md:max-h-[70vh]"
          >
            <div
              ref={compareContainerRef}
              onPointerDown={(e) => {
                if (compareMode && refImages[compareRefIdx]?.url) {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setIsDraggingCompare(true);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.min(98, Math.max(2, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
                  setComparePercent(Math.round(pct));
                } else if (lensEnabled) {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  updateImageLens(e.clientX, e.clientY, e.currentTarget);
                }
              }}
              onPointerMove={(e) => {
                if (compareMode && isDraggingCompare) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.min(98, Math.max(2, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
                  setComparePercent(Math.round(pct));
                } else if (lensEnabled && (e.pointerType !== 'touch' || e.buttons > 0)) {
                  updateImageLens(e.clientX, e.clientY, e.currentTarget);
                }
              }}
              onPointerUp={() => setIsDraggingCompare(false)}
              onPointerCancel={() => {
                setIsDraggingCompare(false);
                setLensPos(null);
              }}
              onPointerLeave={(e) => {
                if (!isDraggingCompare && e.pointerType !== 'touch') setLensPos(null);
              }}
              className={`relative inline-flex items-center justify-center max-h-[36vh] md:max-h-[66vh] max-w-full overflow-hidden rounded-lg shadow-md ${
                compareMode ? 'siluna-before-after cursor-ew-resize' : lensEnabled ? 'cursor-crosshair touch-none' : ''
              }`}
            >
              <img
                src={artboard.imageUrl}
                alt={artboard.title}
                onClick={() => {
                  if (!compareMode && !lensEnabled && artboard.imageId) {
                    useStore.getState().setLightboxImageId(artboard.imageId);
                  }
                }}
                className={`max-h-[36vh] md:max-h-[66vh] max-w-full object-contain rounded-lg select-none ${
                  !compareMode && !lensEnabled && artboard.imageId ? 'cursor-zoom-in' : ''
                }`}
              />
              {compareMode && refImages[compareRefIdx]?.url && (
                <>
                  <div
                    className="absolute inset-0 overflow-hidden pointer-events-none"
                    style={{ clipPath: `inset(0 ${100 - comparePercent}% 0 0)` }}
                  >
                    <img
                      src={refImages[compareRefIdx].url}
                      alt="参考原图"
                      className="w-full h-full object-contain bg-[#f0f2f5] dark:bg-[#0c0e14] select-none"
                    />
                  </div>
                  <div
                    className="siluna-before-after-divider"
                    style={{ left: `${comparePercent}%` }}
                  >
                    <div className="siluna-before-after-handle">
                      <MoveHorizontal className="w-3.5 h-3.5" />
                    </div>
                  </div>
                  <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/65 text-white text-micro font-mono pointer-events-none">
                    参考图 #{compareRefIdx + 1}
                  </span>
                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-white text-micro font-mono pointer-events-none">
                    成图
                  </span>
                </>
              )}
              {lensEnabled && lensPos && artboard.imageUrl && (
                <div
                  className="siluna-lens-loupe"
                  style={{
                    width: 124,
                    height: 124,
                    left: Math.min(Math.max(8, lensPos.x - 62), (compareContainerRef.current?.clientWidth ?? 240) - 132),
                    top: Math.min(Math.max(8, lensPos.y - 62), (compareContainerRef.current?.clientHeight ?? 240) - 132),
                    backgroundImage: `url("${artboard.imageUrl}")`,
                    backgroundRepeat: 'no-repeat',
                    backgroundSize: `${lensPos.bgW}px ${lensPos.bgH}px`,
                    backgroundPosition: `${lensPos.bgX}px ${lensPos.bgY}px`,
                  }}
                />
              )}
            </div>
          </div>
        </div>

        {/* =========================================================================
            RIGHT COLUMN: Generation Prompt & Workflow Parameters
            ========================================================================= */}
        <div className="md:w-1/2 flex flex-col flex-1 min-h-0 md:h-full max-h-[50vh] md:max-h-[92vh] bg-white dark:bg-[#161822]">
          {/* Top Close Button (Desktop right column header) */}
          <div className="hidden md:flex h-10 px-4 items-center justify-end shrink-0 border-b border-black/[0.03] dark:border-white/[0.04]">
            <button
              onClick={onClose}
              className="w-7 h-7 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-slate-400 hover:text-slate-800 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
              title="关闭 (Esc)"
            >
              <X className="w-4 h-4 stroke-[1.6]" />
            </button>
          </div>

          {/* Scrollable Content Body */}
          <div className="flex-1 overflow-y-auto no-scrollbar p-5 space-y-4">
            {/* 1. Prompt Card: Distinct Warm Yellow Note (Matching User's Screenshot) */}
            <div className="relative p-3.5 rounded-xl bg-[#fefce8] dark:bg-[#232115] border border-[#fef08a] dark:border-[#544d1e] text-[#713f12] dark:text-[#fef08a] text-body-sm leading-relaxed shadow-2xs select-text">
              <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-[#fef08a]/60 dark:border-[#544d1e]/80">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-body-sm opacity-80">提示词内容 (Prompt)</span>
                  {matchedTask?.skillContext?.name && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.08] px-2 py-0.5 text-caption font-medium text-[#713f12] dark:bg-white/[0.12] dark:text-[#fef08a]">
                      ✦ 技能：{matchedTask.skillContext.name}
                    </span>
                  )}
                </div>
                <button
                  onClick={() => copyToClipboard(artboard.prompt || artboard.title, 'prompt')}
                  className="flex items-center gap-1 text-caption opacity-80 hover:opacity-100 transition cursor-pointer"
                >
                  {copiedField === 'prompt' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 stroke-[2.2]" />
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 stroke-[1.6]" />
                      <span>复制</span>
                    </>
                  )}
                </button>
              </div>
              <div className="whitespace-pre-wrap max-h-40 overflow-y-auto no-scrollbar font-sans">
                {artboard.prompt || artboard.title}
              </div>
            </div>

            {/* 2. Reference Images Section */}
            {refImages.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-body-sm font-medium text-slate-700 dark:text-slate-300">
                  <div className="flex items-center gap-1.5">
                    <span>参考图</span>
                    <span className="text-caption text-slate-400">({refImages.length})</span>
                  </div>
                  <button
                    onClick={() => copyToClipboard(refImages.map((r) => r.url).join('\n'), 'refs')}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
                    title="复制参考图链接"
                  >
                    <Copy className="w-3.5 h-3.5 stroke-[1.4]" />
                  </button>
                </div>
                <div ref={refStripScrollRef} className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
                  {refImages.map((ref, idx) => (
                    <div
                      key={ref.id || idx}
                      onClick={() => {
                        setCompareRefIdx(idx);
                        setCompareMode(true);
                      }}
                      className={`relative w-14 h-14 rounded-lg overflow-hidden shrink-0 border group cursor-pointer ${
                        compareMode && compareRefIdx === idx
                          ? 'border-black dark:border-white ring-1 ring-black dark:ring-white'
                          : 'border-black/10 dark:border-white/10'
                      }`}
                      title={`${ref.name || '参考图'} · 点击与成图拉帘对比`}
                    >
                      <img
                        src={ref.url}
                        alt={ref.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                      <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-caption text-center font-mono py-0.2">
                        #{idx + 1}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 3. Parameter Grid */}
            <div className="space-y-2 pt-1 border-t border-black/[0.04] dark:border-white/[0.06]">
              <div className="text-body-sm font-medium text-slate-700 dark:text-slate-300">
                参数配置
              </div>

              {/* Source Tagline */}
              <div className="text-body-sm text-slate-500 font-mono flex items-center gap-1">
                <span className="text-slate-400">来源</span>
                <span className="text-slate-800 dark:text-slate-200 font-sans font-medium">
                  {sourceLabel}
                </span>
              </div>

              {/* 2-Column Metric Grid */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-body-sm">
                {/* 尺寸 */}
                <div className="space-y-0.5">
                  <span className="text-slate-400 text-caption">尺寸</span>
                  <div className="flex items-center gap-1.5 font-mono text-slate-700 dark:text-slate-300">
                    <span>{requestedSize}</span>
                    {displayResolution !== requestedSize && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-caption font-medium border border-amber-300/60 dark:border-amber-700/60">
                        {displayResolution}
                      </span>
                    )}
                  </div>
                </div>

                {/* 质量 */}
                <div className="space-y-0.5">
                  <span className="text-slate-400 text-caption">质量</span>
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    {artboard.quality || 'auto'}
                  </div>
                </div>

                {/* 格式 */}
                <div className="space-y-0.5">
                  <span className="text-slate-400 text-caption">格式</span>
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    {artboard.format || 'png'}
                  </div>
                </div>

                {/* 透明背景 */}
                <div className="space-y-0.5">
                  <span className="text-slate-400 text-caption">透明背景</span>
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    {artboard.transparent ? 'true' : 'false'}
                  </div>
                </div>

                {/* 审核 */}
                <div className="space-y-0.5">
                  <span className="text-slate-400 text-caption">审核</span>
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    {artboard.filter || 'auto'}
                  </div>
                </div>

                {/* 数量 */}
                <div className="space-y-0.5">
                  <span className="text-slate-400 text-caption">数量</span>
                  <div className="font-mono text-slate-700 dark:text-slate-300">
                    {artboard.count || 1}
                  </div>
                </div>

                {/* 已成功扣费 */}
                {billedAmountText && (
                  <div className="space-y-0.5 col-span-2 pt-1">
                    <span className="text-slate-400 text-caption">本次扣费</span>
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          useStore.getState().setShowSettings(true, 'billing');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 font-mono text-caption font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition cursor-pointer"
                        title="点击查看完整账单明细"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        <span>已成功扣费 {billedAmountText}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 4. Timestamp & Task / Image IDs */}
            <div className="space-y-1 pt-2 border-t border-black/[0.04] dark:border-white/[0.06] text-caption text-slate-400 font-mono">
              <div>
                创建于 {createdAt} · 耗时 {duration}
              </div>

              {/* Task ID with Copy */}
              <div className="flex items-center gap-1.5">
                <span>任务 ID</span>
                <span className="text-slate-600 dark:text-slate-300">{taskId}</span>
                <button
                  onClick={() => copyToClipboard(taskId, 'taskId')}
                  className="text-blue-500 hover:text-blue-600 text-caption ml-1 transition cursor-pointer"
                >
                  {copiedField === 'taskId' ? '已复制' : '复制'}
                </button>
              </div>

              {/* Image ID with Copy */}
              <div className="flex items-center gap-1.5">
                <span>图片 ID</span>
                <span className="text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                  {imageId}
                </span>
                <button
                  onClick={() => copyToClipboard(imageId, 'imageId')}
                  className="text-blue-500 hover:text-blue-600 text-caption ml-1 transition cursor-pointer"
                >
                  {copiedField === 'imageId' ? '已复制' : '复制'}
                </button>
              </div>
            </div>
          </div>

          {/* =========================================================================
              MODAL BOTTOM ACTIONS (Matching image_7e5123d4.png footer)
              [ ↰ 复用配置 | ✍ 编辑输出 | 🗑 删除任务 | ☆ 收藏 ]
              ========================================================================= */}
          <div className="h-[52px] px-4 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 bg-black/[0.015] dark:bg-white/[0.02] shrink-0">
            {/* Primary Action Group */}
            <div ref={footerActionsScrollRef} className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
              {/* ↰ 复用配置 */}
              {onRecallPrompt && (
                <button
                  onClick={() => {
                    onRecallPrompt(artboard);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-600 dark:text-blue-300 text-body-sm font-medium flex items-center gap-1.5 transition cursor-pointer"
                  title="将该图的提示词与全部参数一键载入生成面板"
                >
                  <RotateCcw className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span>复用配置</span>
                </button>
              )}

              {/* ✍ 编辑输出 */}
              <button
                onClick={() => {
                  if (onEditOutput) onEditOutput(artboard);
                  else if (matchedTask) void editTaskOutputs(matchedTask);
                  else if (onRecallPrompt) onRecallPrompt(artboard);
                  onClose();
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-600 dark:text-emerald-300 text-body-sm font-medium flex items-center gap-1.5 transition cursor-pointer"
                title="将该图载入参考图架进行二次编辑"
              >
                <Edit3 className="w-3.5 h-3.5 stroke-[1.6]" />
                <span>编辑输出</span>
              </button>

              {/* ⧉ 送入主画布 */}
              {onSendToCanvas && (
                <button
                  onClick={() => {
                    onSendToCanvas(artboard);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.14] text-slate-700 dark:text-slate-200 text-body-sm font-medium flex items-center gap-1.5 transition cursor-pointer"
                  title="在主画布中定位并聚焦该作品"
                >
                  <Layers className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span>定位画布</span>
                </button>
              )}

              {/* 🔖 保存为技能 */}
              {matchedTask && (
                <button
                  onClick={() => {
                    const saved = saveTaskAsSkill(matchedTask);
                    useStore.getState().showToast(`已保存为技能「${saved.name}」`, 'success');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-300 text-body-sm font-medium flex items-center gap-1.5 transition cursor-pointer"
                  title="将该任务的提示词或技能配置保存为我的技能"
                >
                  <BookmarkPlus className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span>保存为技能</span>
                </button>
              )}

              {/* 🗑 删除任务 */}
              {onDeleteArtboard && (
                <button
                  onClick={() => {
                    onDeleteArtboard(artboard.id);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 text-body-sm font-medium flex items-center gap-1.5 transition cursor-pointer"
                  title="删除此任务图片"
                >
                  <Trash2 className="w-3.5 h-3.5 stroke-[1.5]" />
                  <span>删除任务</span>
                </button>
              )}
            </div>

            {/* Right: Star / Favorite Button */}
            <button
              onClick={() => {
                const nextState = !isStarred;
                setIsStarred(nextState);
                if (onToggleStar) onToggleStar(artboard.id);
              }}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition cursor-pointer ${
                isStarred
                  ? 'text-amber-500 bg-amber-50 dark:bg-amber-950/40'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10'
              }`}
              title={isStarred ? '已收藏' : '收藏'}
            >
              <Star
                className={`w-4 h-4 stroke-[1.5] ${isStarred ? 'fill-amber-400 text-amber-500' : ''}`}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
