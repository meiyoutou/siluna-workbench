import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowRight,
  Plus,
  ArrowUp,
  Check,
  Trash2,
  X,
  Sliders,
  Layers,
  Crosshair,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape';
import {
  triggerElementShake,
  useFlipList,
  useGooeyTabIndicator,
  useScrollEdgeFade,
} from '../../hooks/useMotionEffects';
import { useViewportLayout } from '../../hooks/useViewportLayout';
import type { GenerationParams, ReferenceImage } from '../types.ts';
import type { Skill, SkillSlotValue } from '../../types';
import { formatCompactModelName, getActiveApiProfile, isImageModelConfigured, splitModelList } from '../../lib/apiProfiles';
import { getAtImageQuery, imageMentionMatches } from '../../lib/promptImageMentions';
import { normalizeDeepLinkDimension, normalizeDeepLinkQuality, parseGenerateDeepLink } from '../../lib/importLink';
import { MAX_PROMPT_LENGTH, clampPrompt } from '../../lib/promptLimits';
import { isMobile, isTouchDevice, submitShortcutHint } from '../../lib/platform';
import { formatCompactSizeLabel } from '../../lib/size';
import { useStore } from '../../store';
import { Menu as PopMenu } from '../../ui';
import { PromptMentionOverlay } from './PromptMentionOverlay';
import SizePickerModal from '../../components/SizePickerModal';
import { loadBuiltinSkills, resolveSkillParamPatch, skillSlotImageIds } from '../../lib/capabilitySkills';
import { useCapabilitySkillStore } from '../../lib/capabilitySkillStore';
import { useSkillStore } from '../../lib/skillStore';
import { buildRegisteredSkillCatalog, resolveRegisteredSkill } from '../../lib/skillRegistry';
import { ensureImageCached } from '../../lib/imageCache';
import { PRESET_DPI_OPTIONS } from '../../lib/imageDpi';
import { optimizePromptWithSkill } from '../../lib/skillPromptOptimizer';
import { SkillPickerModal } from './SkillPickerModal';
import { STUDIO_FORMATS } from '../constants.ts';

interface BottomPromptBarProps {
  prompt: string;
  onPromptChange: (newPrompt: string) => void;
  onGenerate: (promptText: string, params: GenerationParams) => void;
  isGenerating: boolean;
  referenceImages: ReferenceImage[];
  onAddReferenceImage?: (image: ReferenceImage) => void;
  onAddReferenceFile?: (file: File) => Promise<void> | void;
  onOpenMask?: () => void;
  batchEnabled?: boolean;
  onToggleBatch?: () => void;
  onRemoveReferenceImage?: (id: string) => void;
  onClearReferenceImages?: () => void;
  onReorderReferenceImages?: (newOrder: ReferenceImage[]) => void;
  params?: GenerationParams;
  onParamsChange?: (params: GenerationParams) => void;
  modelOptions?: Array<{ id: string; label: string }>;
  aspectRatios?: Array<{ label: string; res: string }>;
  countOptions?: number[];
  onStartCanvasPick?: () => void;
  canvasPickActive?: boolean;
  onSaveAsSkill?: () => void;
  /** 打开设置里的模型配置（模型列表由 API profile 的逗号分隔字段决定） */
  onManageModels?: () => void;
  viewMode?: 'canvas' | 'grid';
  onViewModeChange?: (mode: 'canvas' | 'grid') => void;
  /** 手机窄屏模式：折叠参数胶囊为摘要条，点击展开完整参数 */
  compactMobile?: boolean;
}

export const BottomPromptBar: React.FC<BottomPromptBarProps> = ({
  prompt,
  onPromptChange,
  onGenerate,
  isGenerating,
  referenceImages,
  onAddReferenceImage,
  onAddReferenceFile,
  onOpenMask,
  batchEnabled = false,
  onToggleBatch,
  onRemoveReferenceImage,
  onClearReferenceImages,
  onReorderReferenceImages,
  params: externalParams,
  onParamsChange,
  onStartCanvasPick,
  canvasPickActive = false,
  onSaveAsSkill: _onSaveAsSkill,
  onManageModels,
  viewMode = 'canvas',
  onViewModeChange,
  compactMobile = false,
  modelOptions = [{ id: 'gpt-image-2.5', label: 'gpt-image-2.5' }],
  aspectRatios = [
    { label: '自动', res: 'auto' },
    { label: '1K 1:1', res: '1024x1024' },
    { label: '1K 3:2', res: '1536x1024' },
    { label: '1K 2:3', res: '1024x1536' },
  ],
  countOptions: _countOptions = [1, 2, 4],
}) => {
  const [internalParams, setInternalParams] = useState<GenerationParams>({
    model: 'gpt-image-2.5',
    dimension: 'auto',
    quality: 'auto',
    count: 1,
    format: 'PNG',
    transparent: false,
    filter: 'auto',
  });

  const params = externalParams || internalParams;
  const setParams = (newP: GenerationParams) => {
    if (onParamsChange) {
      onParamsChange(newP);
    } else {
      setInternalParams(newP);
    }
  };

  const viewportLayout = useViewportLayout();
  const compactKeyboardOpen = compactMobile && viewportLayout.keyboardOpen;
  const inputCardRef = useRef<HTMLDivElement>(null);
  const { scrollFadeRef: refStripScrollRef } = useScrollEdgeFade<HTMLDivElement>([referenceImages.length]);
  const refFlipRef = useFlipList<HTMLDivElement>([referenceImages.map((r) => r.id).join(',')]);
  const setRefStripNodes = (node: HTMLDivElement | null) => {
    refStripScrollRef.current = node;
    refFlipRef.current = node;
  };
  const { scrollFadeRef: paramsScrollRef } = useScrollEdgeFade<HTMLDivElement>([
    params.model,
    params.dimension,
    params.count,
    params.quality,
    params.format,
    compactKeyboardOpen,
  ]);
  const desktopViewGooey = useGooeyTabIndicator<HTMLDivElement>(`${viewMode}:${!compactMobile && Boolean(onViewModeChange)}`, {
    size: 'sm',
    variant: 'solid',
  });
  const [draggedRefIndex, setDraggedRefIndex] = useState<number | null>(null);
  const [modelSearchQuery, setModelSearchQuery] = useState('');
  const setSettings = useStore((s) => s.setSettings);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [refContextMenu, setRefContextMenu] = useState<{ x: number; y: number; index: number; refItem: ReferenceImage } | null>(null);
  const refLongPressRef = useRef<{ timer: number | null; startX: number; startY: number; triggered: boolean; dragMoved: boolean }>({
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
    dragMoved: false,
  });
  const clearRefLongPress = () => {
    if (refLongPressRef.current.timer !== null) {
      window.clearTimeout(refLongPressRef.current.timer);
      refLongPressRef.current.timer = null;
    }
  };
  const touchDragTimerRef = useRef<number | null>(null);
  const clearTouchDragTimer = () => {
    if (touchDragTimerRef.current !== null) {
      window.clearTimeout(touchDragTimerRef.current);
      touchDragTimerRef.current = null;
    }
  };
  useEffect(() => () => {
    clearRefLongPress();
    clearTouchDragTimer();
  }, []);
  useEffect(() => {
    if (!refContextMenu) return;
    const close = () => setRefContextMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [refContextMenu]);
  useCloseOnEscape(Boolean(refContextMenu), () => setRefContextMenu(null));
  const touchRefDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    fromIndex: number;
    overIndex: number;
    dragging: boolean;
    suppressClick: boolean;
  }>({
    pointerId: -1,
    startX: 0,
    startY: 0,
    fromIndex: -1,
    overIndex: -1,
    dragging: false,
    suppressClick: false,
  });

  const [promptHeight, setPromptHeight] = useState(64)
  const [promptScrollTop, setPromptScrollTop] = useState(0);
  const [isResizingPromptHeight, setIsResizingPromptHeight] = useState(false);
  const startDragYRef = useRef(0);
  const startPromptHeightRef = useRef(64);

  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const [showSizePicker, setShowSizePicker] = useState(false);
  const [showSkillPicker, setShowSkillPicker] = useState(false);
  const [builtinSkills, setBuiltinSkills] = useState<Skill[]>([]);
  const [builtinLoaded, setBuiltinLoaded] = useState(false);
  const activeSkillId = useStore((s) => s.activeSkillId);
  const skillSlotValues = useStore((s) => s.skillSlotValues);
  const setActiveSkillId = useStore((s) => s.setActiveSkillId);
  const setSkillSlotValues = useStore((s) => s.setSkillSlotValues);
  const clearSkillChip = useStore((s) => s.clearSkillChip);
  const skillEntryGuideHighlight = useStore((s) => s.skillEntryGuideHighlight);
  const setSkillEntryGuideHighlight = useStore((s) => s.setSkillEntryGuideHighlight);
  const settings = useStore((s) => s.settings);
  const openModelConfigWithHighlight = useStore((s) => s.openModelConfigWithHighlight);
  const isModelConfigured = isImageModelConfigured(settings);
  const mineSkills = useCapabilitySkillStore((s) => s.mine);
  const promptSkills = useSkillStore((s) => s.skills);
  const skillOverrides = useCapabilitySkillStore((s) => s.builtinOverrides);
  const [aiSkillSearch, setAiSkillSearch] = useState('');
  const skillCatalog = useMemo(
    () =>
      buildRegisteredSkillCatalog({
        promptSkills,
        capabilitySkills: mineSkills,
        builtinSkills,
        overrides: skillOverrides,
      }),
    [promptSkills, mineSkills, builtinSkills, skillOverrides],
  );
  const activeSkill = resolveRegisteredSkill(skillCatalog, activeSkillId);
  const filteredAiSkills = useMemo(() => {
    const q = aiSkillSearch.trim().toLowerCase();
    if (!q) return skillCatalog;
    return skillCatalog.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q),
    );
  }, [skillCatalog, aiSkillSearch]);

  useEffect(() => {
    let cancelled = false;
    void loadBuiltinSkills()
      .then((skills) => {
        if (!cancelled) {
          setBuiltinSkills(skills);
          setBuiltinLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setBuiltinLoaded(true);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (builtinLoaded && activeSkillId && !activeSkill) {
      clearSkillChip();
    }
  }, [builtinLoaded, activeSkillId, activeSkill, clearSkillChip]);

  const skillPrevDimensionRef = useRef<string | null>(null);
  const handleRemoveSkillChip = () => {
    clearSkillChip();
    if (skillPrevDimensionRef.current !== null) {
      const prevDim = skillPrevDimensionRef.current;
      skillPrevDimensionRef.current = null;
      if (params.dimension !== prevDim) {
        onParamsChange?.({ ...params, dimension: prevDim });
      }
    }
  };

  const applySkill = async (skill: Skill, values: Record<string, SkillSlotValue>) => {
    for (const imageId of skillSlotImageIds(skill, values)) {
      if (useStore.getState().inputImages.some((image) => image.id === imageId)) continue;
      const dataUrl = await ensureImageCached(imageId);
      if (dataUrl) useStore.getState().addInputImage({ id: imageId, dataUrl });
    }
    const patch = resolveSkillParamPatch(skill, values);
    if (patch.size && skillPrevDimensionRef.current === null) {
      skillPrevDimensionRef.current = params.dimension;
    }
    const nextParams = {
      ...params,
      ...(patch.size ? { dimension: patch.size } : {}),
      ...(patch.count ? { count: patch.count } : {}),
    };
    if (patch.size || patch.count) {
      onParamsChange?.(nextParams);
    }
    setActiveSkillId(skill.registryId ?? skill.id);
    setSkillSlotValues(values);
    setShowSkillPicker(false);
    return nextParams;
  };

  const applySkillAndGenerate = async (skill: Skill, values: Record<string, SkillSlotValue>) => {
    const nextParams = await applySkill(skill, values);
    onGenerate(prompt, nextParams);
  };

  const atMenuRef = useRef<HTMLDivElement>(null);
  const submitHint = submitShortcutHint;
  const modelMenuRef = useRef<HTMLButtonElement>(null);
  const sizeMenuRef = useRef<HTMLButtonElement>(null);
  const countMenuRef = useRef<HTMLButtonElement>(null);
  const qualityMenuRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLButtonElement>(null);
  const aiOptimizeBtnRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Upward pull handle drag logic (supports both mouse and touch pointer events)
  useEffect(() => {
    const updateHeight = (clientY: number) => {
      if (!isResizingPromptHeight) return;
      const deltaY = startDragYRef.current - clientY;
      const newHeight = Math.max(50, Math.min(240, startPromptHeightRef.current + deltaY));
      setPromptHeight(newHeight);
    };

    const handlePointerMove = (e: PointerEvent) => updateHeight(e.clientY);
    const handleMouseMove = (e: MouseEvent) => updateHeight(e.clientY);

    const handleEnd = () => {
      setIsResizingPromptHeight(false);
    };

    if (isResizingPromptHeight) {
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handleEnd);
      window.addEventListener('pointercancel', handleEnd);
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleEnd);
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
    }

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleEnd);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizingPromptHeight]);

  const moveReferenceImage = (fromIndex: number, toIndex: number) => {
    if (!onReorderReferenceImages) return;
    if (toIndex < 0 || toIndex >= referenceImages.length || fromIndex === toIndex) return;
    const next = [...referenceImages];
    const [removed] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, removed);
    onReorderReferenceImages(next);
  };

  const missingReference = referenceImages.some((ref) => ref.missing);
  const handleSend = () => {
    if (isGenerating) return;
    if (!prompt.trim() && !activeSkill) {
      triggerElementShake(inputCardRef.current);
      return;
    }
    if (missingReference) {
      triggerElementShake(inputCardRef.current);
      useStore.getState().showToast('参考图中有已被删除的素材，请先移除后再提交。', 'error');
      return;
    }
    if (!isModelConfigured) {
      triggerElementShake(document.querySelector('[data-unconfigured-model-reminder]'));
    }
    onGenerate(clampPrompt(prompt), params);
  };

  const enterSubmit = useStore((s) => s.settings.enterSubmit);
  const isComposingRef = useRef(false);
  const [isComposing, setIsComposing] = useState(false);
  const showMentionOverlay = !isComposing && /@图\d+/.test(prompt);
  const [countInputText, setCountInputText] = useState(String(params.count || 1));
  useEffect(() => {
    setCountInputText(String(params.count || 1));
  }, [params.count]);
  const hasAnyDraftInput = Boolean(prompt.trim() || referenceImages.length > 0 || activeSkillId);
  const handleClearAllInput = () => {
    onPromptChange('');
    onClearReferenceImages?.();
    useStore.getState().clearMaskDraft();
    handleRemoveSkillChip();
    setAtMenuOpen(false);
    setAtMenuIndex(0);
    useStore.getState().showToast('已一键清空提示词与参考图', 'info');
  };
  const [atMenuOpen, setAtMenuOpen] = useState(false);
  const [atMenuIndex, setAtMenuIndex] = useState(0);

  // 下拉菜单的外部点击由 Menu 组件自己用 pointerdown 处理（它会同时排除锚点与 portal 内容）。
  // 这里只负责内联的 @参考图候选层：早期版本在此监听 document mousedown 并用
  // dropdownRef.contains 判断外部点击，但 P5 把 Menu 改成 portal 挂到 document.body 后，
  // 菜单不在 dropdownRef 内，mousedown 会把「点选项」误判成「点在外面」，
  // 菜单在 click 之前被卸载，导致所有下拉选项静默失效（BUG-01）。
  useEffect(() => {
    if (!atMenuOpen) return;
    const handleAtMenuOutside = (event: PointerEvent) => {
      if (atMenuRef.current?.contains(event.target as Node)) return;
      setAtMenuOpen(false);
      setAtMenuIndex(0);
    };
    document.addEventListener('pointerdown', handleAtMenuOutside);
    return () => document.removeEventListener('pointerdown', handleAtMenuOutside);
  }, [atMenuOpen]);

  const atOptions = referenceImages.filter((_, index) => {
    const cursor = textareaRef.current?.selectionStart ?? prompt.length;
    const query = getAtImageQuery(prompt, cursor, referenceImages);
    return query ? imageMentionMatches(query.query, index) : false;
  });

  const closeAtMenu = () => {
    setAtMenuOpen(false);
    setAtMenuIndex(0);
  };
  useCloseOnEscape(atMenuOpen && atOptions.length > 0, closeAtMenu);

  const refreshAtMenu = (value: string, cursor: number) => {
    setAtMenuOpen(Boolean(getAtImageQuery(value, cursor, referenceImages)));
    setAtMenuIndex(0);
  };

  // 选中候选或点击参考图：把 @ 查询替换为 @图N
  const insertImageTag = (tagNum: number, replaceQuery = false) => {
    const tag = `@图${tagNum} `;
    const el = textareaRef.current;
    if (!el) {
      onPromptChange(clampPrompt(`${prompt} ${tag}`));
      closeAtMenu();
      return;
    }
    const cursor = el.selectionStart ?? prompt.length;
    const query = replaceQuery ? getAtImageQuery(prompt, cursor, referenceImages) : null;
    const start = query ? query.start : (el.selectionStart ?? prompt.length);
    const end = query ? cursor : (el.selectionEnd ?? prompt.length);
    const updated = clampPrompt(prompt.slice(0, start) + tag + prompt.slice(end));
    onPromptChange(updated);
    closeAtMenu();
    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(start + tag.length, start + tag.length);
      }
    }, 10);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 中文输入法组字期间用 Enter 选词，不能当作提交
    if (e.key === 'Enter' && (e.nativeEvent.isComposing || isComposingRef.current || e.nativeEvent.keyCode === 229)) {
      return;
    }
    if (atMenuOpen && atOptions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAtMenuIndex((idx) => (idx + 1) % atOptions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAtMenuIndex((idx) => (idx - 1 + atOptions.length) % atOptions.length);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault();
        const option = atOptions[atMenuIndex] ?? atOptions[0];
        if (option) insertImageTag(option.tagNumber, true);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAtMenu();
        return;
      }
    }
    if (e.key === 'Enter') {
      const withModifier = e.metaKey || e.ctrlKey;
      if ((enterSubmit && !e.shiftKey) || withModifier) {
        e.preventDefault();
        handleSend();
      }
    }
  };

  // Handle local file upload as reference
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const files = inputEl.files ? Array.from(inputEl.files) : [];
    if (files.length === 0) {
      inputEl.value = '';
      return;
    }
    try {
      if (onAddReferenceFile) {
        for (const file of files) {
          await onAddReferenceFile(file);
        }
        return;
      }
      const file = files[0];
      await new Promise<void>((resolve) => {
        const reader = new FileReader();
        reader.onload = (event) => {
          if (event.target?.result && onAddReferenceImage) {
            const newRef: ReferenceImage = {
              id: `ref-${Date.now()}`,
              url: event.target.result as string,
              name: file.name,
              tagNumber: (referenceImages?.length || 0) + 1,
              weight: 0.75,
              role: 'ref',
            };
            onAddReferenceImage(newRef);
          }
          resolve();
        };
        reader.onerror = () => resolve();
        reader.readAsDataURL(file);
      });
    } finally {
      inputEl.value = '';
    }
  };

  const [preOptimizedPrompt, setPreOptimizedPrompt] = useState<string | null>(null);
  const [optimizingPrompt, setOptimizingPrompt] = useState(false);
  const lastOptimizedOutputRef = useRef<string | null>(null);

  const handleSkillOptimizePrompt = async (overrideSkillId?: string | null) => {
    const targetSkillId = overrideSkillId !== undefined ? overrideSkillId : activeSkillId;
    const basePrompt =
      preOptimizedPrompt !== null && prompt === lastOptimizedOutputRef.current ? preOptimizedPrompt : prompt;
    if (!basePrompt.trim() && !targetSkillId) {
      useStore.getState().showToast('请先输入提示词，或在列表点击一个技能直接优化', 'info');
      return;
    }
    if (optimizingPrompt) return;
    setOptimizingPrompt(true);
    try {
      const res = await optimizePromptWithSkill({
        rawPrompt: basePrompt,
        activeSkillId: targetSkillId,
        skillSlotValues,
        referenceImageIds: referenceImages.map((img) => img.id),
      });
      if (overrideSkillId) {
        setActiveSkillId(overrideSkillId);
      }
      if (res.optimizedPrompt && res.optimizedPrompt !== prompt) {
        if (preOptimizedPrompt === null || prompt !== lastOptimizedOutputRef.current) {
          setPreOptimizedPrompt(prompt);
        }
        lastOptimizedOutputRef.current = res.optimizedPrompt;
        onPromptChange(res.optimizedPrompt);
        useStore.getState().showToast(`已用「${res.matchedSkillName}」一键优化提示词`, 'success');
      } else {
        useStore.getState().showToast('当前提示词已是结构化精修状态', 'info');
      }
    } finally {
      setOptimizingPrompt(false);
    }
  };

  const handleRestoreOptimizedPrompt = () => {
    if (preOptimizedPrompt === null) return;
    onPromptChange(preOptimizedPrompt);
    setPreOptimizedPrompt(null);
    lastOptimizedOutputRef.current = null;
    useStore.getState().showToast('已还原优化前的提示词', 'info');
  };

  // 输入台宽度随窗口自适应，大屏封顶保证行长可读；缩放控件在输入台下方的右侧角落
  return (
    <div className={`w-full max-w-[1320px] mx-auto ${compactMobile ? 'px-1' : 'px-4 lg:px-6'} z-30 shrink-0 pointer-events-none`}>
      {/* Visually hidden file input for uploading references (avoid display:none for Android WebView compatibility) */}
      <input
        id="bottom-prompt-ref-upload"
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => { void handleFileUpload(e); }}
        className="sr-only"
      />

      {!isModelConfigured && !compactKeyboardOpen && (
        <div
          data-unconfigured-model-reminder
          className="pointer-events-auto mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-50/95 px-2.5 py-1.5 text-caption text-amber-900 shadow-xs backdrop-blur-md dark:border-amber-400/30 dark:bg-[#221c12]/95 dark:text-amber-200"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
            <span className="truncate font-medium">
              <span className="sm:hidden">未配置生图模型 · 请配置 API 与模型</span>
              <span className="hidden sm:inline">还未配置生图模型 · 请先配置 API Key 与画图模型</span>
            </span>
          </div>
          <button
            type="button"
            data-goto-model-config
            onClick={openModelConfigWithHighlight}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-amber-600 px-2.5 text-micro font-semibold text-white transition hover:bg-amber-700 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
          >
            <span>去配置</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Upward Drag Gripper Bar (Minimalist Monochrome, Touch + Mouse compatible) */}
      {!compactKeyboardOpen && (
        <div
          onPointerDown={(e) => {
            e.preventDefault();
            startDragYRef.current = e.clientY;
            startPromptHeightRef.current = promptHeight;
            setIsResizingPromptHeight(true);
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            startDragYRef.current = e.clientY;
            startPromptHeightRef.current = promptHeight;
            setIsResizingPromptHeight(true);
          }}
          style={{ touchAction: 'none' }}
          className="pointer-events-auto w-full h-[10px] cursor-row-resize hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:bg-black/[0.08] flex items-center justify-center transition-colors group mb-1"
          title="按住向上拉伸提示词输入框"
        >
          <div className="w-8 h-[2.5px] rounded-full bg-black/15 dark:bg-white/20 group-hover:bg-black/40 dark:group-hover:bg-white/50 transition-colors"></div>
        </div>
      )}

      {/* Main Generative Prompt Card (Frosted Floating Acrylic Glass HUD, 12px rounded-xl) */}
      <div
        ref={inputCardRef}
        data-input-card
        className={`pointer-events-auto relative flex flex-col ${compactKeyboardOpen ? 'gap-1.5 p-2.5' : 'gap-2 p-3'} rounded-[20px] border shadow-[0_16px_40px_-6px_rgba(15,23,42,0.09),0_0_0_1px_rgba(15,23,42,0.03)] backdrop-blur-xl transition-all duration-150 focus-within:shadow-[0_20px_48px_rgba(15,23,42,0.13)] ${
          settings.homeBgTransparentBars
            ? 'siluna-liquid-glass border-black/[0.08] bg-white/75 backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#151824]/75'
            : 'border-black/[0.05] bg-white/95 dark:border-white/[0.08] dark:bg-[#151824]/95'
        }`}
      >
        {/* 1. INLINE REFERENCE IMAGE PREVIEW SHELF (Inside prompt card so user clearly sees references sent with prompt) */}
        {referenceImages && referenceImages.length > 0 && (
          <div
            data-reference-shelf
            className="flex flex-col rounded-xl border border-black/[0.05] bg-black/[0.02] px-2.5 py-1.5 dark:border-white/[0.07] dark:bg-white/[0.03]"
          >
            <div
              ref={setRefStripNodes}
              onWheel={(e) => {
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  e.currentTarget.scrollLeft += e.deltaY;
                }
              }}
              className="flex items-center gap-2 overflow-x-auto overscroll-x-contain touch-pan-x no-scrollbar pt-0.5 pb-0.5"
            >
              {referenceImages.map((ref, idx) => (
                <div
                  key={ref.id}
                  data-flip-id={ref.id}
                  data-ref-index={idx}
                  data-dragging={draggedRefIndex === idx ? 'true' : undefined}
                  data-drag-target={dragOverIndex === idx && draggedRefIndex !== idx ? 'true' : undefined}
                  draggable
                  onDragStart={(e) => {
                    setDraggedRefIndex(idx);
                    e.dataTransfer.effectAllowed = 'copyMove';
                    e.dataTransfer.setData('application/x-studio-image', JSON.stringify({ imageId: ref.id, url: ref.url, name: ref.name }));
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverIndex !== idx) setDragOverIndex(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggedRefIndex !== null && draggedRefIndex !== idx && onReorderReferenceImages) {
                      moveReferenceImage(draggedRefIndex, idx);
                    }
                    setDraggedRefIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDraggedRefIndex(null);
                    setDragOverIndex(null);
                  }}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement | null)?.closest('button')) return;
                    clearRefLongPress();
                    clearTouchDragTimer();
                    refLongPressRef.current.triggered = false;
                    refLongPressRef.current.dragMoved = false;
                    const stripEl = e.currentTarget.parentElement;
                    const isStripOverflowing = stripEl ? stripEl.scrollWidth > stripEl.clientWidth + 4 : false;
                    const targetEl = e.currentTarget;
                    const pointerId = e.pointerId;
                    const { clientX, clientY } = e;
                    const canReorder = Boolean(onReorderReferenceImages && referenceImages.length > 1);
                    touchRefDragRef.current = {
                      pointerId,
                      startX: clientX,
                      startY: clientY,
                      fromIndex: canReorder ? idx : -1,
                      overIndex: canReorder ? idx : -1,
                      dragging: false,
                      suppressClick: false,
                    };
                    if (e.pointerType === 'touch') {
                      refLongPressRef.current.startX = clientX;
                      refLongPressRef.current.startY = clientY;
                      refLongPressRef.current.timer = window.setTimeout(() => {
                        refLongPressRef.current.timer = null;
                        refLongPressRef.current.triggered = true;
                        refLongPressRef.current.dragMoved = false;
                        try {
                          navigator.vibrate?.(12);
                        } catch {
                          // ignore
                        }
                        if (canReorder) {
                          const st = touchRefDragRef.current;
                          if (st.pointerId === pointerId && !st.suppressClick) {
                            st.dragging = true;
                            setDraggedRefIndex(idx);
                            setDragOverIndex(idx);
                            try {
                              targetEl.setPointerCapture?.(pointerId);
                            } catch {
                              // ignore
                            }
                          }
                        } else {
                          setRefContextMenu({ x: clientX, y: clientY, index: idx, refItem: ref });
                        }
                      }, 300);
                    }
                    if (!(e.pointerType === 'touch' && isStripOverflowing) && canReorder) {
                      try {
                        targetEl.setPointerCapture?.(pointerId);
                      } catch {
                        // ignore in synthetic test environments
                      }
                    }
                  }}
                  onPointerMove={(e) => {
                    const movedDist = Math.hypot(
                      e.clientX - touchRefDragRef.current.startX,
                      e.clientY - touchRefDragRef.current.startY,
                    );
                    if (movedDist > 8) {
                      touchRefDragRef.current.suppressClick = true;
                    }
                    if (refLongPressRef.current.timer !== null) {
                      if (Math.hypot(e.clientX - refLongPressRef.current.startX, e.clientY - refLongPressRef.current.startY) > 8) {
                        clearRefLongPress();
                        const stripEl = e.currentTarget.parentElement;
                        const isStripOverflowing = stripEl ? stripEl.scrollWidth > stripEl.clientWidth + 4 : false;
                        if (e.pointerType === 'touch' && isStripOverflowing) {
                          touchRefDragRef.current.pointerId = -1;
                          touchRefDragRef.current.fromIndex = -1;
                          return;
                        }
                      }
                    }
                    const state = touchRefDragRef.current;
                    if (state.pointerId !== e.pointerId || state.fromIndex < 0) return;
                    const dx = Math.abs(e.clientX - state.startX);
                    const dy = Math.abs(e.clientY - state.startY);
                    if (!state.dragging) {
                      if (refLongPressRef.current.timer !== null) {
                        const stripEl = e.currentTarget.parentElement;
                        const isStripOverflowing = stripEl ? stripEl.scrollWidth > stripEl.clientWidth + 4 : false;
                        if (e.pointerType === 'touch' && isStripOverflowing) {
                          return;
                        }
                      }
                      if (dx < 6 || dy > dx) return;
                      clearRefLongPress();
                      state.dragging = true;
                      setDraggedRefIndex(state.fromIndex);
                      setDragOverIndex(state.fromIndex);
                    } else if (movedDist > 8) {
                      refLongPressRef.current.dragMoved = true;
                    }
                    const shelf = e.currentTarget.parentElement;
                    let hitEl = typeof document.elementFromPoint === 'function'
                      ? (document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-ref-index]') as HTMLElement | null)
                      : null;
                    if (!hitEl && shelf) {
                      const items = Array.from(shelf.querySelectorAll<HTMLElement>('[data-ref-index]'));
                      hitEl = items.find((item) => {
                        const rect = item.getBoundingClientRect();
                        return rect.width > 0 && e.clientX >= rect.left && e.clientX <= rect.right;
                      }) ?? null;
                    }
                    if (!hitEl) {
                      hitEl = (e.target as HTMLElement | null)?.closest?.('[data-ref-index]') as HTMLElement | null;
                    }
                    const nextIdx = hitEl ? Number(hitEl.dataset.refIndex) : Number.NaN;
                    if (Number.isInteger(nextIdx) && nextIdx >= 0 && nextIdx < referenceImages.length) {
                      state.overIndex = nextIdx;
                      if (dragOverIndex !== nextIdx) setDragOverIndex(nextIdx);
                    }
                  }}
                  onPointerUp={(e) => {
                    const wasLongPressTriggered = refLongPressRef.current.triggered;
                    const wasLongPressMoved = refLongPressRef.current.dragMoved;
                    clearRefLongPress();
                    clearTouchDragTimer();
                    const state = touchRefDragRef.current;
                    if (wasLongPressTriggered && !wasLongPressMoved) {
                      state.suppressClick = true;
                      state.pointerId = -1;
                      state.fromIndex = -1;
                      state.overIndex = -1;
                      state.dragging = false;
                      setDraggedRefIndex(null);
                      setDragOverIndex(null);
                      setRefContextMenu({ x: refLongPressRef.current.startX, y: refLongPressRef.current.startY, index: idx, refItem: ref });
                      return;
                    }
                    if (state.pointerId !== e.pointerId && !state.dragging) return;
                    if (state.dragging) {
                      state.suppressClick = true;
                      if (state.fromIndex !== state.overIndex) {
                        moveReferenceImage(state.fromIndex, state.overIndex);
                      }
                    }
                    state.pointerId = -1;
                    state.fromIndex = -1;
                    state.overIndex = -1;
                    state.dragging = false;
                    setDraggedRefIndex(null);
                    setDragOverIndex(null);
                  }}
                  onPointerCancel={() => {
                    clearRefLongPress();
                    clearTouchDragTimer();
                    touchRefDragRef.current.pointerId = -1;
                    touchRefDragRef.current.fromIndex = -1;
                    touchRefDragRef.current.overIndex = -1;
                    touchRefDragRef.current.dragging = false;
                    setDraggedRefIndex(null);
                    setDragOverIndex(null);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    clearRefLongPress();
                    clearTouchDragTimer();
                    setRefContextMenu({ x: e.clientX, y: e.clientY, index: idx, refItem: ref });
                  }}
                  className={`relative group shrink-0 select-none transition-all duration-150 ${
                    draggedRefIndex !== null ? 'touch-none' : 'touch-pan-x'
                  } ${
                    draggedRefIndex === idx ? 'opacity-30 scale-95' : ''
                  } ${
                    dragOverIndex === idx && draggedRefIndex !== idx
                      ? 'ring-2 ring-black/40 dark:ring-white/40 scale-105'
                      : ''
                  }`}
                >
                  {/* Thumbnail card */}
                  <div
                    onClick={() => {
                      if (refLongPressRef.current.triggered) {
                        refLongPressRef.current.triggered = false;
                        return;
                      }
                      if (touchRefDragRef.current.suppressClick) {
                        touchRefDragRef.current.suppressClick = false;
                        return;
                      }
                      if (!ref.missing) insertImageTag(ref.tagNumber);
                    }}
                    className={`h-12 w-12 sm:w-[52px] sm:h-[52px] rounded-xl overflow-hidden border border-black/15 dark:border-white/20 bg-black/5 dark:bg-white/5 shadow-sm relative ${ref.missing ? 'cursor-not-allowed' : 'cursor-pointer hover:scale-105 transition-all duration-150'}`}
                    title={ref.missing ? `${ref.name}：画布素材已删除，请移除该参考图` : `点击在提示词插入 @图${ref.tagNumber} (${ref.name}) · 长按可拖动排序或打开操作菜单`}
                  >
                    {ref.missing ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 bg-black/[0.08] px-1 text-center text-caption leading-tight text-slate-500 dark:bg-white/[0.1] dark:text-slate-300">
                        <span className="text-body-sm">×</span>
                        <span>素材已删除</span>
                      </div>
                    ) : (
                      <img
                        src={ref.url}
                        alt={ref.name}
                        className="w-full h-full object-cover pointer-events-none"
                        referrerPolicy="no-referrer"
                      />
                    )}
                    {/* Number Badge */}
                    <div className="absolute bottom-1 left-1 min-w-4 rounded-full bg-black/80 px-1 text-white flex items-center justify-center text-caption font-mono font-bold shadow-xs">
                      图{ref.tagNumber}
                    </div>
                  </div>

                  {/* Floating Micro Delete Cross (Always visible on touch, hover/focus on desktop) */}
                  {onRemoveReferenceImage && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveReferenceImage(ref.id);
                      }}
                      className={`absolute top-0.5 right-0.5 z-10 w-4 h-4 rounded-full bg-black/85 text-white hover:bg-red-600 flex items-center justify-center transition-opacity cursor-pointer shadow-xs text-caption ${
                        isTouchDevice ? 'opacity-95' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                      }`}
                      title="移除该参考图"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}

              {/* Add more reference images button inside shelf */}
              <label
                htmlFor="bottom-prompt-ref-upload"
                className="h-12 w-12 sm:w-[52px] sm:h-[52px] rounded-xl border border-dashed border-black/20 dark:border-white/20 hover:border-black/40 dark:hover:border-white/40 bg-black/[0.02] dark:bg-white/[0.02] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] flex flex-col items-center justify-center gap-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition cursor-pointer shrink-0"
                title="继续添加参考图"
              >
                <Plus className="w-3.5 h-3.5 stroke-[1.6]" />
                <span className="text-caption">添加</span>
              </label>
            </div>
            {refContextMenu && createPortal(
              <div
                data-ref-context-menu
                className="fixed z-[9999] w-40 rounded-xl border border-black/10 bg-white/98 p-1 text-caption shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#1a1d28]/98"
                style={{
                  left: Math.max(8, Math.min(refContextMenu.x - 40, window.innerWidth - 170)),
                  top: Math.max(8, Math.min(refContextMenu.y - 160, window.innerHeight - 230)),
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
              >
                {!refContextMenu.refItem.missing && (
                  <button
                    type="button"
                    onClick={() => {
                      const tagNum = refContextMenu.refItem.tagNumber;
                      setRefContextMenu(null);
                      insertImageTag(tagNum);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{`插入 @图${refContextMenu.refItem.tagNumber}`}</span>
                  </button>
                )}
                {refContextMenu.index > 0 && onReorderReferenceImages && (
                  <button
                    type="button"
                    onClick={() => {
                      const fromIdx = refContextMenu.index;
                      setRefContextMenu(null);
                      moveReferenceImage(fromIdx, 0);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                    <span>置顶设为图1</span>
                  </button>
                )}
                {refContextMenu.index > 0 && onReorderReferenceImages && (
                  <button
                    type="button"
                    onClick={() => {
                      const fromIdx = refContextMenu.index;
                      setRefContextMenu(null);
                      moveReferenceImage(fromIdx, fromIdx - 1);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5 rotate-180" />
                    <span>前移一位</span>
                  </button>
                )}
                {refContextMenu.index < referenceImages.length - 1 && onReorderReferenceImages && (
                  <button
                    type="button"
                    onClick={() => {
                      const fromIdx = refContextMenu.index;
                      setRefContextMenu(null);
                      moveReferenceImage(fromIdx, fromIdx + 1);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>后移一位</span>
                  </button>
                )}
                {onRemoveReferenceImage && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = refContextMenu.refItem.id;
                      setRefContextMenu(null);
                      onRemoveReferenceImage(targetId);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>移除该参考图</span>
                  </button>
                )}
                {referenceImages.length > 1 && onClearReferenceImages && (
                  <button
                    type="button"
                    onClick={() => {
                      setRefContextMenu(null);
                      onClearReferenceImages();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>清空全部参考图</span>
                  </button>
                )}
              </div>,
              document.body,
            )}
          </div>
        )}

        {/* Textarea */}
        <div className="relative">
          {(activeSkill || preOptimizedPrompt !== null || hasAnyDraftInput) && (
            <div className="flex items-center justify-between gap-2 px-0.5 pb-1">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {activeSkill && (
                  <span className="siluna-island-expand inline-flex max-w-[200px] items-center gap-1 rounded-full bg-black/[0.06] py-0.5 pl-2 pr-1 text-caption text-slate-600 dark:bg-white/[0.09] dark:text-slate-300">
                    <button
                      type="button"
                      onClick={() => setShowSkillPicker(true)}
                      className="inline-flex min-w-0 items-center gap-1 rounded-full pr-0.5 transition hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      title="点击调整技能参数"
                      aria-label={`编辑技能：${activeSkill.name}`}
                    >
                      <Sparkles className="h-3 w-3 shrink-0 opacity-70" />
                      <span className="truncate font-medium">{activeSkill.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveSkillChip}
                      className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/15"
                      title="移除技能（保留输入文字）"
                      aria-label="移除技能"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
                {preOptimizedPrompt !== null && (
                  <button
                    type="button"
                    data-skill-restore-btn
                    onClick={handleRestoreOptimizedPrompt}
                    className="inline-flex h-5.5 shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 text-caption font-medium text-amber-800 transition hover:bg-amber-500/25 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25 cursor-pointer"
                    title="还原优化前的提示词"
                    aria-label="还原优化前的提示词"
                  >
                    <RotateCcw className="h-3 w-3 stroke-[2]" />
                    <span>还原</span>
                  </button>
                )}
              </div>
              {hasAnyDraftInput && (
                <button
                  type="button"
                  data-clear-all-input
                  onClick={handleClearAllInput}
                  className="ml-auto flex h-5.5 shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 text-caption text-rose-500 transition hover:bg-rose-500/10 hover:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-500/15"
                  title="一键清空当前提示词、参考图与选定技能"
                  aria-label="一键清空"
                >
                  <Trash2 className="h-3.5 w-3.5 stroke-[1.9]" />
                  <span className="text-[11px]">清空</span>
                </button>
              )}
            </div>
          )}
          {atMenuOpen && atOptions.length > 0 && (
            <div ref={atMenuRef} className="absolute bottom-full left-0 z-50 mb-1 w-56 overflow-hidden rounded-xl border border-black/[0.08] bg-white/95 p-1 shadow-xl backdrop-blur-xl dark:border-white/[0.1] dark:bg-[#1c1e29]/95">
              <div className="px-2 pb-1 pt-0.5 text-caption text-slate-400">选择参考图</div>
              <div className="max-h-52 overflow-y-auto">
                {atOptions.map((ref, optionIndex) => (
                  <button
                    key={ref.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertImageTag(ref.tagNumber, true);
                    }}
                    onMouseEnter={() => setAtMenuIndex(optionIndex)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-body-sm transition ${
                      optionIndex === atMenuIndex
                        ? 'bg-black/[0.06] text-slate-900 dark:bg-white/[0.1] dark:text-white'
                        : 'text-slate-600 hover:bg-black/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <img src={ref.url} alt="" className="h-6 w-6 rounded object-cover" referrerPolicy="no-referrer" />
                    <span className="min-w-0 flex-1 truncate font-medium">@图{ref.tagNumber}</span>
                    <span className="shrink-0 text-caption text-slate-400">{ref.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="relative">
            {showMentionOverlay && (
              <PromptMentionOverlay
                prompt={prompt}
                scrollTop={promptScrollTop}
                className="p-1 text-body-sm leading-[20px] font-sans text-slate-800 dark:text-slate-100"
              />
            )}
            <textarea
              ref={textareaRef}
              style={{ height: `${compactKeyboardOpen ? Math.min(promptHeight, 48) : promptHeight}px` }}
              value={prompt}
              maxLength={MAX_PROMPT_LENGTH}
              onChange={(e) => {
                const rawVal = e.target.value;
                if (/(?:siluna(?:-workbench)?:\/\/|\/open\/?\?[^\s]*prompt=)/i.test(rawVal)) {
                  const parsed = parseGenerateDeepLink(rawVal);
                  if (parsed) {
                    if (activeSkillId) clearSkillChip();
                    const unpacked = clampPrompt(parsed.prompt);
                    onPromptChange(unpacked);
                    if (parsed.size || parsed.model || parsed.quality) {
                      const resolvedDimension = normalizeDeepLinkDimension(parsed.size);
                      const resolvedQuality = normalizeDeepLinkQuality(parsed.quality);
                      onParamsChange?.({
                        ...params,
                        ...(resolvedDimension ? { dimension: resolvedDimension } : {}),
                        ...(resolvedQuality ? { quality: resolvedQuality } : {}),
                        ...(parsed.model ? { model: parsed.model } : {}),
                      });
                    }
                    useStore.getState().showToast('已解析外部 AI 联动提示词', 'success');
                    refreshAtMenu(unpacked, unpacked.length);
                    return;
                  }
                }
                const next = clampPrompt(rawVal);
                onPromptChange(next);
                setPromptScrollTop(e.target.scrollTop);
                refreshAtMenu(next, e.target.selectionStart ?? next.length);
              }}
              onScroll={(e) => setPromptScrollTop(e.currentTarget.scrollTop)}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => {
                isComposingRef.current = true;
                setIsComposing(true);
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                setIsComposing(false);
                setPromptScrollTop(e.currentTarget.scrollTop);
              }}
              onBlur={() => {
                isComposingRef.current = false;
                setIsComposing(false);
              }}
              placeholder={
                compactMobile
                  ? '描述你想生成的设计方案…（可输入 @图1 引用参考图）'
                  : `描述你想生成的设计方案... (可输入 @图1、@图2 引用上方参考图，${enterSubmit ? 'Enter' : 'Ctrl+Enter'} 发送)`
              }
              className={`relative z-10 w-full bg-transparent resize-none overflow-y-auto border-none p-1 text-body-sm leading-[20px] caret-slate-800 dark:caret-slate-100 placeholder-slate-400 focus:ring-0 outline-none font-sans no-scrollbar ${
                showMentionOverlay ? 'text-transparent' : 'text-slate-800 dark:text-slate-100'
              }`}
            />
          </div>
          {prompt.length >= MAX_PROMPT_LENGTH && (
            <div className="pointer-events-none absolute bottom-1 right-2 text-caption text-amber-600 dark:text-amber-400">
              已达 {MAX_PROMPT_LENGTH} 字上限
            </div>
          )}
        </div>

        {/* Single-line Pill Options Row + Action Row */}
        <div
          data-params-row
          className="flex flex-col gap-2 pt-1.5 border-t border-black/[0.04] dark:border-white/[0.05] relative text-caption select-none sm:flex-row sm:items-center sm:gap-2"
        >
          {/* Left: Scrollable single row of parameter pills (no duplicate summary button) */}
          <div
            ref={paramsScrollRef}
            className={
              compactKeyboardOpen
                ? 'hidden'
                : 'flex min-w-0 w-full items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-1'
            }
          >
            {/* 1. Model Capsule */}
            <div className="relative shrink-0">
              <button
                ref={modelMenuRef}
                onClick={() => setActiveDropdown(activeDropdown === 'model' ? null : 'model')}
                title={params.model}
                className="flex items-center justify-center gap-1 px-2.5 sm:px-3 h-7 sm:h-8 max-w-[122px] sm:max-w-none sm:w-[156px] rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 text-caption sm:text-body-sm font-medium transition cursor-pointer"
              >
                <span
                  data-compact-label={formatCompactModelName(params.model)}
                  className="w-full truncate text-center font-sans font-semibold tracking-tight after:content-[attr(data-compact-label)]"
                >
                  <span className="sr-only">{params.model}</span>
                </span>
              </button>
              <PopMenu
                open={activeDropdown === 'model'}
                anchorRef={modelMenuRef}
                width={268}
                onClose={() => {
                  setActiveDropdown(null);
                  setModelSearchQuery('');
                }}
              >
                {settings.profiles.length > 0 && (
                  <div
                    className="mb-1.5 border-b border-black/[0.06] px-1.5 pb-2 pt-1 dark:border-white/[0.08]"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                      <span>API 渠道切换</span>
                      <span className="font-mono">{settings.profiles.length} 个渠道</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {settings.profiles.map((profile) => {
                        const isCurrentProfile = profile.id === getActiveApiProfile(settings).id;
                        return (
                          <button
                            key={profile.id}
                            type="button"
                            data-model-profile-id={profile.id}
                            onClick={() => {
                              const firstModel = splitModelList(profile.model)[0] || profile.model;
                              setSettings({ activeProfileId: profile.id });
                              if (firstModel) {
                                setParams({ ...params, model: firstModel });
                              }
                            }}
                            className={`max-w-[120px] truncate rounded-full px-2 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                              isCurrentProfile
                                ? 'bg-black text-white dark:bg-white dark:text-black'
                                : 'bg-black/[0.05] text-slate-600 hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-slate-300'
                            }`}
                            title={profile.name}
                          >
                            {profile.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {modelOptions.length > 5 && (
                  <div className="mb-1 px-1" onPointerDown={(e) => e.stopPropagation()}>
                    <input
                      type="text"
                      value={modelSearchQuery}
                      onChange={(e) => setModelSearchQuery(e.target.value)}
                      placeholder="搜索模型名称…"
                      className="h-7 w-full rounded-md border border-black/10 bg-black/[0.03] px-2 text-caption text-slate-800 outline-none focus:border-black/30 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-100"
                    />
                  </div>
                )}
                {modelOptions
                  .filter((m) => {
                    const q = modelSearchQuery.trim().toLowerCase();
                    if (!q) return true;
                    return m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q);
                  })
                  .map((m) => {
                    const compact = formatCompactModelName(m.label);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="menuitem"
                        aria-label={m.label}
                        tabIndex={-1}
                        data-active={params.model === m.id ? 'true' : undefined}
                        onClick={() => {
                          setParams({ ...params, model: m.id });
                          setActiveDropdown(null);
                          setModelSearchQuery('');
                        }}
                        className={`text-caption w-full text-left px-2 py-1.5 rounded-md cursor-pointer transition flex items-center justify-between gap-2 ${
                          params.model === m.id
                            ? 'bg-black/[0.08] dark:bg-white/[0.12] text-slate-900 dark:text-white font-medium'
                            : 'hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold">{compact}</div>
                          {compact !== m.label && (
                            <div className="truncate font-mono text-micro text-slate-400 dark:text-slate-500">
                              {m.label}
                            </div>
                          )}
                        </div>
                        {params.model === m.id && <Check className="w-3 h-3 shrink-0 stroke-[2.5]" />}
                      </button>
                    );
                  })}
                {onManageModels && (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => {
                      setActiveDropdown(null);
                      setModelSearchQuery('');
                      onManageModels();
                    }}
                    className="mt-0.5 w-full text-left cursor-pointer rounded-md border-t border-black/5 px-2 py-1 text-caption text-slate-500 hover:bg-black/5 dark:border-white/10 dark:text-slate-400 dark:hover:bg-white/10"
                  >
                    管理模型列表 / 渠道…
                  </button>
                )}
              </PopMenu>
            </div>

            {/* 2. Dimension Capsule: 自动 / **K *:* ⌵ */}
            <div className="relative shrink-0">
              <button
                ref={sizeMenuRef}
                onClick={() => {
                  if (compactMobile) {
                    setActiveDropdown(null);
                    setShowSizePicker(true);
                    return;
                  }
                  setActiveDropdown(activeDropdown === 'dimension' ? null : 'dimension');
                }}
                className="flex items-center justify-center gap-1 px-2.5 sm:px-3 h-7 sm:h-8 min-w-[74px] sm:min-w-[96px] rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 text-caption sm:text-body-sm font-medium transition cursor-pointer"
              >
                <span className="shrink-0 text-slate-400">尺寸</span>
                <span className="truncate font-sans font-semibold tracking-tight">
                  {formatCompactSizeLabel(params.dimension)}
                  {params.dpi && params.dpi !== 'auto' ? ` · ${params.dpi}DPI` : ''}
                </span>
              </button>
              <PopMenu open={activeDropdown === 'dimension'} anchorRef={sizeMenuRef} width={212} onClose={() => setActiveDropdown(null)}>
                {aspectRatios.map((d) => (
                  <button
                    key={d.res}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    data-active={params.dimension === d.res ? 'true' : undefined}
                    onClick={() => {
                      skillPrevDimensionRef.current = null;
                      setParams({ ...params, dimension: d.res });
                      setActiveDropdown(null);
                    }}
                    className={`text-caption w-full text-left px-2 py-1 rounded-md cursor-pointer transition flex items-center justify-between ${
                      params.dimension === d.res
                        ? 'bg-black/[0.08] dark:bg-white/[0.12] text-slate-900 dark:text-white font-medium'
                        : 'hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <span className="whitespace-nowrap">{d.label}</span>
                  </button>
                ))}
                <div
                  className="mt-1 border-t border-black/5 px-2 pt-1.5 pb-1 dark:border-white/10"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                    <span>分辨率 (DPI)</span>
                    <span>{(params.dpi ?? 'auto') === 'auto' ? '默认自动' : `${params.dpi} DPI`}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {PRESET_DPI_OPTIONS.slice(0, 6).map((dpiOpt) => {
                      const isSelected = (params.dpi ?? 'auto') === dpiOpt.value;
                      return (
                        <button
                          key={String(dpiOpt.value)}
                          type="button"
                          data-dpi-option={String(dpiOpt.value)}
                          onClick={() => setParams({ ...params, dpi: dpiOpt.value })}
                          className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                            isSelected
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'bg-black/[0.04] text-slate-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-300'
                          }`}
                        >
                          {dpiOpt.value === 'auto' ? '自动' : `${dpiOpt.value}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => {
                    setActiveDropdown(null);
                    setShowSizePicker(true);
                  }}
                  className="mt-0.5 w-full text-left cursor-pointer rounded-md border-t border-black/5 px-2 py-1 text-caption text-slate-500 hover:bg-black/5 dark:border-white/10 dark:text-slate-400 dark:hover:bg-white/10"
                >
                  更多尺寸 / 比例 / DPI…
                </button>
              </PopMenu>
            </div>

            {/* 3. Count Capsule: 数量 1 ⌵ */}
            <div className="relative shrink-0">
              <button
                ref={countMenuRef}
                onClick={() => setActiveDropdown(activeDropdown === 'count' ? null : 'count')}
                className="flex items-center justify-center gap-1 px-2.5 sm:px-3 h-7 sm:h-8 min-w-[64px] sm:min-w-[92px] rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 text-caption sm:text-body-sm font-medium transition cursor-pointer"
              >
                <span className="shrink-0 text-slate-400">数量</span>
                <span className="font-semibold">{params.count}</span>
                {params.subtaskLock && (
                  <span
                    data-count-subtask-badge
                    className="rounded-full bg-black/10 px-1.5 py-0.2 studio-text-micro font-semibold text-slate-800 dark:bg-white/15 dark:text-slate-100"
                  >
                    子任务
                  </span>
                )}
              </button>
              <PopMenu open={activeDropdown === 'count'} anchorRef={countMenuRef} width={200} onClose={() => setActiveDropdown(null)}>
                <div className="space-y-2 p-1.5" onPointerDown={(e) => e.stopPropagation()}>
                  <div>
                    <div className="text-caption font-semibold text-slate-800 dark:text-slate-100">
                      并发生成数量
                    </div>
                    <div className="studio-text-micro text-slate-500 dark:text-slate-400">
                      输入本次生成张数 (1–50)
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={50}
                      step={1}
                      inputMode="numeric"
                      data-count-input
                      aria-label="自定义并发生成数量"
                      value={countInputText}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setCountInputText(raw);
                        const parsed = Number.parseInt(raw, 10);
                        if (Number.isFinite(parsed) && parsed >= 1) {
                          const clamped = Math.max(1, Math.min(50, parsed));
                          setParams({ ...params, count: clamped });
                        }
                      }}
                      onBlur={() => {
                        const parsed = Number.parseInt(countInputText, 10);
                        const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(50, parsed)) : Math.max(1, params.count || 1);
                        setCountInputText(String(clamped));
                        if (clamped !== params.count) {
                          setParams({ ...params, count: clamped });
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const parsed = Number.parseInt(countInputText, 10);
                          const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(50, parsed)) : Math.max(1, params.count || 1);
                          setCountInputText(String(clamped));
                          setParams({ ...params, count: clamped });
                          setActiveDropdown(null);
                        }
                      }}
                      className="h-8 w-full rounded-lg border border-black/15 bg-white px-2.5 text-center font-mono text-caption font-bold text-slate-900 outline-none focus:border-black dark:border-white/15 dark:bg-black/30 dark:text-white dark:focus:border-white"
                    />
                    <span className="shrink-0 text-caption font-medium text-slate-500 dark:text-slate-400">张</span>
                  </div>
                </div>
              </PopMenu>
            </div>

            {/* 4. Quality Capsule: 质量 自动 ⌵ */}
            <div className="relative shrink-0">
              <button
                ref={qualityMenuRef}
                onClick={() => setActiveDropdown(activeDropdown === 'quality' ? null : 'quality')}
                className="flex items-center justify-center gap-1 px-2.5 sm:px-3 h-7 sm:h-8 min-w-[74px] sm:w-[96px] rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 text-caption sm:text-body-sm font-medium transition cursor-pointer"
              >
                <span className="shrink-0 text-slate-400">质量</span>
                <span className="truncate font-mono">{params.quality}</span>
              </button>
              <PopMenu open={activeDropdown === 'quality'} anchorRef={qualityMenuRef} width={112} onClose={() => setActiveDropdown(null)}>
                {(['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const).map((quality) => (
                  <button
                    key={quality}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    data-active={params.quality === quality ? 'true' : undefined}
                    onClick={() => {
                      setParams({ ...params, quality });
                      setActiveDropdown(null);
                    }}
                    className={`w-full text-left px-2 py-1 rounded-md text-caption font-mono cursor-pointer transition ${
                      params.quality === quality
                        ? 'bg-black/[0.08] dark:bg-white/[0.12] text-slate-900 dark:text-white font-medium'
                        : 'hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {quality}
                  </button>
                ))}
              </PopMenu>
            </div>

            {/* 5. More Capsule: 导出格式、透明背景、内容审核、批量 */}
            <div className="relative shrink-0">
              <button
                ref={moreMenuRef}
                onClick={() => setActiveDropdown(activeDropdown === 'more' ? null : 'more')}
                className="flex items-center justify-center gap-1 px-2.5 sm:px-3 h-7 sm:h-8 min-w-[72px] sm:w-[92px] rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 text-caption sm:text-body-sm font-medium transition cursor-pointer"
              >
                <span className="shrink-0">更多</span>
                <span className="truncate font-mono text-caption opacity-60">
                  {params.format}
                </span>
              </button>
              <PopMenu
                open={activeDropdown === 'more'}
                anchorRef={moreMenuRef}
                width={compactMobile ? Math.min(268, (typeof window !== 'undefined' ? window.innerWidth : 360) - 24) : 280}
                onClose={() => setActiveDropdown(null)}
              >
                  <div className="text-body-sm font-semibold text-slate-800 dark:text-white pb-1 border-b border-black/5 dark:border-white/10 flex items-center justify-between">
                    <span>通道与元数据设置</span>
                    <Sliders className="w-3 h-3 stroke-[1.4]" />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-caption text-slate-500">导出格式</span>
                    <div className="flex flex-wrap justify-end gap-1">
                      {STUDIO_FORMATS.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          onClick={() => setParams({ ...params, format: fmt })}
                          className={`px-2 py-0.5 rounded text-caption font-mono transition cursor-pointer ${
                            params.format === fmt
                              ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                              : 'bg-black/5 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  </div>
                  {(params.format === 'GIF' || params.format === 'SVG') && (
                    <p className="text-caption leading-relaxed text-slate-400">GIF/SVG 不直接发给 API，生成后用本地转换保存；GIF 最长边上限 2048px，超出会等比缩小。</p>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-caption text-slate-500">透明背景通道</span>
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      onClick={() => setParams({ ...params, transparent: !params.transparent })}
                      className={`px-2 py-0.5 rounded text-caption font-mono transition cursor-pointer ${
                        params.transparent
                          ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                          : 'bg-black/5 dark:bg-white/10 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {params.transparent ? '开启' : '关闭'}
                    </button>
                  </div>
                  {params.transparent && (
                    <div className="flex items-center justify-between">
                      <span className="text-caption text-slate-500">画布预览衬底</span>
                      <div className="flex gap-1">
                        {([
                          { value: 'transparent', label: '透底直显' },
                          { value: 'checkerboard', label: '棋盘格' },
                          { value: 'dark', label: '深色底' },
                        ] as const).map((item) => (
                          <button
                            key={item.value}
                            type="button"
                            role="menuitem"
                            tabIndex={-1}
                            data-transparent-backdrop-option={item.value}
                            onClick={() => setSettings({ transparentPreviewBackdrop: item.value })}
                            className={`px-2 py-0.5 rounded text-caption transition cursor-pointer ${
                              (settings.transparentPreviewBackdrop ?? 'transparent') === item.value
                                ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                                : 'bg-black/5 dark:bg-white/10 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-caption text-slate-500">内容审核</span>
                    <div className="flex gap-1">
                      {[
                        { value: 'auto', label: 'auto' },
                        { value: 'standard', label: 'low' },
                      ].map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          onClick={() => setParams({ ...params, filter: item.value as GenerationParams['filter'] })}
                          className={`px-2 py-0.5 rounded text-caption font-mono transition cursor-pointer ${
                            params.filter === item.value
                              ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                              : 'bg-black/5 dark:bg-white/10 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {onToggleBatch && (
                    <div className="flex items-center justify-between">
                      <span className="text-caption text-slate-500">批量提交</span>
                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        onClick={onToggleBatch}
                        className={`px-2 py-0.5 rounded text-caption font-mono transition cursor-pointer ${
                          batchEnabled
                            ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                            : 'bg-black/5 dark:bg-white/10 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {batchEnabled ? '开启' : '关闭'}
                      </button>
                    </div>
                  )}
              </PopMenu>
            </div>
          </div>

          {/* Right Action Buttons: [+] Upload Reference, [◨] Canvas Pick, [✦] Skill, [AI] Optimize, [↑] Generate */}
          <div className="flex w-full flex-nowrap items-center justify-between gap-1.5 sm:ml-auto sm:w-auto sm:shrink-0 sm:justify-end">
            <div className="flex items-center gap-1.5">
              {/* [+] Button: Trigger reference image upload via native label association for reliable mobile WebView activation */}
              <label
                htmlFor="bottom-prompt-ref-upload"
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className="w-7 h-7 sm:w-6 sm:h-6 shrink-0 rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-slate-600 dark:text-slate-200 flex items-center justify-center text-caption transition cursor-pointer"
                title="添加本地参考图（发送前预览在参考图框，发送后进入画布）"
                aria-label="添加本地参考图"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2]" />
              </label>

              {onStartCanvasPick && (
                <button
                  onClick={onStartCanvasPick}
                  className={`w-7 h-7 sm:w-6 sm:h-6 rounded-full flex items-center justify-center transition cursor-pointer ${
                    canvasPickActive
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-slate-600 dark:text-slate-200'
                  }`}
                  title={isTouchDevice ? '从画布选择参考图' : '从画布选择参考图（Esc 取消）'}
                  aria-label="从画布选择参考图"
                  aria-pressed={canvasPickActive}
                >
                  <Crosshair className="w-3.5 h-3.5 stroke-[1.8]" />
                </button>
              )}

              {onOpenMask && (
                <button
                  onClick={onOpenMask}
                  className="w-7 h-7 sm:w-6 sm:h-6 rounded-full bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-slate-600 dark:text-slate-200 flex items-center justify-center transition cursor-pointer"
                  title="遮罩编辑器"
                  aria-label="遮罩编辑器"
                >
                  <Layers className="w-3.5 h-3.5 stroke-[1.8]" />
                </button>
              )}

              <button
                data-skill-entry-btn
                data-highlighted={skillEntryGuideHighlight ? 'true' : 'false'}
                onClick={() => {
                  setSkillEntryGuideHighlight(false);
                  setShowSkillPicker(true);
                }}
                className={`flex h-7 sm:h-6 items-center justify-center gap-1 rounded-full text-caption transition cursor-pointer ${
                  skillEntryGuideHighlight
                    ? 'border-2 border-amber-500 bg-amber-500/20 px-2 font-bold text-amber-950 ring-4 ring-amber-500/30 dark:border-amber-400 dark:bg-amber-500/25 dark:text-amber-200 dark:ring-amber-400/25'
                    : `bg-black/[0.04] text-slate-600 hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.12] ${compactMobile ? 'px-2' : 'px-2'}`
                }`}
                title="选用技能"
                aria-label="选用技能"
              >
                <Sparkles className="h-3 w-3 stroke-[1.8]" />
                <span>选用技能</span>
              </button>

              <div className="relative shrink-0">
                <button
                  ref={aiOptimizeBtnRef}
                  type="button"
                  data-skill-optimize-btn
                  disabled={optimizingPrompt}
                  onClick={() => {
                    setActiveDropdown(activeDropdown === 'aiOptimize' ? null : 'aiOptimize');
                  }}
                  className={`inline-flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-[6px] border-[1.5px] px-1.5 font-mono text-[11px] font-bold leading-none tracking-tight transition disabled:opacity-35 cursor-pointer ${
                    activeDropdown === 'aiOptimize'
                      ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                      : 'border-slate-500/75 bg-black/[0.02] text-slate-700 hover:border-slate-800 hover:bg-black/[0.06] dark:border-slate-300/75 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:border-white dark:hover:bg-white/[0.1]'
                  }`}
                  title="选择技能 AI 一键优化提示词"
                  aria-label="选择技能 AI 一键优化提示词"
                >
                  AI
                </button>

                <PopMenu
                  open={activeDropdown === 'aiOptimize'}
                  anchorRef={aiOptimizeBtnRef}
                  width={248}
                  onClose={() => {
                    setActiveDropdown(null);
                    setAiSkillSearch('');
                  }}
                >
                  <div
                    data-ai-optimize-menu
                    className="space-y-1.5 p-1"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between px-1.5 pt-0.5">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        选择技能 AI 优化提示词
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {skillCatalog.length} 个技能
                      </span>
                    </div>

                    <button
                      type="button"
                      data-ai-optimize-smart
                      onClick={() => {
                        setActiveDropdown(null);
                        setAiSkillSearch('');
                        void handleSkillOptimizePrompt(null);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg bg-black px-2.5 py-1.5 text-left text-caption font-semibold text-white transition hover:opacity-90 dark:bg-white dark:text-black cursor-pointer"
                    >
                      <span className="truncate">⚡ 智能匹配技能一键优化</span>
                    </button>

                    {activeSkill && (
                      <button
                        type="button"
                        data-ai-optimize-current
                        onClick={() => {
                          setActiveDropdown(null);
                          setAiSkillSearch('');
                          void handleSkillOptimizePrompt(activeSkill.registryId);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-black/10 bg-black/[0.04] px-2.5 py-1.5 text-left text-caption font-semibold text-slate-800 transition hover:bg-black/[0.08] dark:border-white/15 dark:bg-white/[0.08] dark:text-slate-100 dark:hover:bg-white/[0.14] cursor-pointer"
                      >
                        <span className="truncate">✨ 用当前「{activeSkill.name}」优化</span>
                      </button>
                    )}

                    <div className="pt-0.5">
                      <input
                        type="text"
                        data-ai-optimize-search
                        value={aiSkillSearch}
                        onChange={(e) => setAiSkillSearch(e.target.value)}
                        placeholder="搜索指定技能直接优化…"
                        className="h-7 w-full rounded-lg border border-black/10 bg-black/[0.03] px-2.5 text-caption text-slate-800 outline-none placeholder:text-slate-400 focus:border-black/25 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-100 dark:focus:border-white/25"
                      />
                    </div>

                    <div className="max-h-40 space-y-0.5 overflow-y-auto overscroll-y-contain touch-pan-y no-scrollbar pt-0.5">
                      {filteredAiSkills.map((item) => {
                        const isCurrent = activeSkill?.registryId === item.registryId;
                        return (
                          <button
                            key={item.registryId}
                            type="button"
                            data-ai-optimize-skill={item.registryId}
                            onClick={() => {
                              setActiveDropdown(null);
                              setAiSkillSearch('');
                              void handleSkillOptimizePrompt(item.registryId);
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-caption transition cursor-pointer ${
                              isCurrent
                                ? 'bg-black/[0.08] font-semibold text-slate-900 dark:bg-white/[0.12] dark:text-white'
                                : 'text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08]'
                            }`}
                          >
                            <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                            {isCurrent && <Check className="h-3 w-3 shrink-0 stroke-[2.2]" />}
                          </button>
                        );
                      })}
                      {filteredAiSkills.length === 0 && (
                        <div className="py-3 text-center text-micro text-slate-400">
                          未找到匹配的技能
                        </div>
                      )}
                    </div>
                  </div>
                </PopMenu>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {onViewModeChange && !compactMobile && (
                <div
                  ref={desktopViewGooey.containerRef}
                  {...desktopViewGooey.hostProps}
                  role="tablist"
                  aria-label="视图切换"
                  className="siluna-gooey-host flex h-6 items-center rounded-full bg-black/[0.04] p-0.5 dark:bg-white/[0.07]"
                >
                  {desktopViewGooey.layer}
                  <button
                    type="button"
                    role="tab"
                    data-gooey-item
                    aria-selected={viewMode === 'canvas'}
                    onClick={() => onViewModeChange('canvas')}
                    className={`flex h-5 items-center rounded-full px-1.5 text-caption transition ${
                      viewMode === 'canvas'
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white'
                    }`}
                    title="画布视图"
                  >
                    画布
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-gooey-item
                    aria-selected={viewMode === 'grid'}
                    onClick={() => onViewModeChange('grid')}
                    className={`flex h-5 items-center rounded-full px-1.5 text-caption transition ${
                      viewMode === 'grid'
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white'
                    }`}
                    title="卡片视图"
                  >
                    卡片
                  </button>
                </div>
              )}

              {/* Pure Monochrome Send Button with embedded micro shortcut badge */}
              <button
                onClick={handleSend}
                disabled={isGenerating || (!prompt.trim() && !activeSkill) || missingReference}
                className="h-7 px-3 rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-85 active:scale-95 flex items-center justify-center gap-1 transition shadow-xs disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                title={isMobile || compactMobile ? '立即生成方案' : `立即生成方案 (${submitHint})`}
              >
                {isGenerating ? (
                  <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white dark:border-black/30 dark:border-t-black rounded-full animate-spin"></div>
                ) : (
                  <>
                    <ArrowUp className="w-3.5 h-3.5 stroke-[2.2]" />
                    {isMobile || compactMobile ? (
                      <span className="text-caption font-medium">生成</span>
                    ) : (
                      <span className="text-caption font-mono opacity-50 font-normal">{submitHint}</span>
                    )}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {showSizePicker && (
        <SizePickerModal
          currentSize={params.dimension}
          currentDpi={params.dpi ?? 'auto'}
          onSelect={(size) => {
            skillPrevDimensionRef.current = null;
            setParams({ ...params, dimension: size });
          }}
          onSelectDpi={(dpi) => {
            setParams({ ...params, dpi });
          }}
          onSelectRatioOrSize={({ size, dpi }) => {
            skillPrevDimensionRef.current = null;
            setParams({ ...params, dimension: size, dpi });
          }}
          onClose={() => setShowSizePicker(false)}
        />
      )}

      {showSkillPicker && (
        <SkillPickerModal
          onClose={() => setShowSkillPicker(false)}
          onApply={(skill, values) => { void applySkill(skill, values) }}
          onApplyAndGenerate={(skill, values) => { void applySkillAndGenerate(skill, values) }}
          activeSkillId={activeSkillId}
          initialValues={skillSlotValues}
        />
      )}
    </div>
  );
};
