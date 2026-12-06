import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useCloseOnEscape } from '../../../hooks/useCloseOnEscape';
import { useFlipList, useScrollEdgeFade } from '../../../hooks/useMotionEffects';
import {
  Sparkles,
  Search,
  Pencil,
  Star,
  Copy,
  Check,
  Zap,
  X,
  Plus,
  Trash2,
  Upload,
  Download,
  RotateCcw,
  Wand2,
  ChevronDown,
} from 'lucide-react';
import { useStore } from '../../../store';
import { formatCompactSizeLabel } from '../../../lib/size';
import SizePickerModal from '../../../components/SizePickerModal';
import type { SkillItem, SkillVariable } from './types';

/**
 * 基于 skill-creator 规范提炼的「给外部 AI 生成月帛生图技能」通用提示词：
 * - 模式 A（有上下文）：直接总结提炼当前对话中的绘画提示词/视觉需求，转为带 {变量名} 的月帛技能模板；
 * - 模式 B（无上下文）：主动按规则向用户询问 3 个关键问题，再生成标准技能模板与 JSON。
 */
export const AI_SKILL_GENERATOR_PROMPT = `你是「月帛 (Siluna) 生图技能构建专家 (Skill Creator)」。请帮我创建一条可在月帛工作台中复用的纯文生图提示词技能模板。

### 第一步：识别当前上下文或引导提问（二选一）
1. **【模式 A：直接总结当前上下文】**
   如果我们上文的对话中已经包含具体的画面描述、生图提示词、设计方向或参考风格，请**不要重复提问**，直接将上文提炼总结为一条结构化生图技能模板（保留固定的构图、光影、材质、镜头与画质骨架，将每次可变的部分提炼为 \`{变量名}\` 参数槽）。
2. **【模式 B：按规则询问需求】**
   如果当前对话还没有明确的生图内容，请先简短向我询问以下 3 个问题，等我回答后再生成技能：
   - ① **画面主题与用途**：你想生成什么类型的图？（如：商业空间效果图、电商产品海报、建筑鸟瞰、UI 界面概念、IP 角色设定等）
   - ② **可变填空槽位**：每次生图时，你希望哪些词可以做成快速替换的 \`{变量名}\`？（如 \`{主体}\`、\`{主材质}\`、\`{光影时间}\`、\`{色彩氛围}\`）
   - ③ **固定画风与避坑词**：有没有偏好的画风质感，或绝对不想出现的画面瑕疵？

### 第二步：严格按月帛 (Siluna) 技能规范输出
生成技能时，请同时给出以下两部分内容：

#### 1. 技能字段明细（可直接对应填入月帛「新建技能」弹窗）
- **技能名称**：简短清晰（4～12 字，如「商业中庭黄昏泛光」）
- **所属分类**：从 \`空间与场地\`、\`改造与材质\`、\`产品与电商\`、\`平面与传播\`、\`动态\`、\`UI 与网页\`、\`角色与配景\`、\`风格包\` 中选最匹配的一项
- **一句话说明**：20～40 字说明适用场景与出图效果
- **提示词公式模板**：结构化高质量生图指令，可变参数必须使用单花括号 \`{变量名}\` 包裹（建议设计 2～5 个高频变量，如 \`{空间主体}\`、\`{核心材质}\`、\`{光影色温}\`、\`{镜头视角}\`）
- **配套负向过滤词**：逗号分隔的规避词（如 \`模糊, 变形, 透视错误, 塑料廉价感, 水印, 杂乱文字\`）

#### 2. 一键粘贴 JSON（复制此代码块粘贴到月帛「新建技能」任意输入框即可自动填表）
\`\`\`json
{
  "title": "技能名称",
  "category": "空间与场地",
  "description": "一句话说明适用场景",
  "promptTemplate": "结构化生图公式，包含{主体}与{主材质}等可调变量...",
  "negativePrompt": "模糊, 变形, 低分辨率, 塑料质感, 水印"
}
\`\`\``;

export function tryParseAiGeneratedSkill(rawText: string): {
  title: string;
  category?: string;
  description?: string;
  promptTemplate: string;
  negativePrompt?: string;
} | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fencedMatch ? fencedMatch[1] : trimmed).trim();
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    const title = String(parsed.title ?? parsed.name ?? '').trim();
    const promptTemplate = String(
      parsed.promptTemplate ?? parsed.basePrompt ?? parsed.prompt ?? '',
    ).trim();
    if (!title || !promptTemplate) return null;
    const category =
      typeof parsed.category === 'string' && parsed.category.trim()
        ? parsed.category.trim()
        : typeof parsed.categoryLabel === 'string' && parsed.categoryLabel.trim()
          ? parsed.categoryLabel.trim()
          : undefined;
    const description =
      typeof parsed.description === 'string' && parsed.description.trim()
        ? parsed.description.trim()
        : undefined;
    const negativePrompt =
      typeof parsed.negativePrompt === 'string' && parsed.negativePrompt.trim()
        ? parsed.negativePrompt.trim()
        : undefined;
    return {
      title,
      category,
      description,
      promptTemplate,
      negativePrompt,
    };
  } catch {
    return null;
  }
}

interface SkillHubViewProps {
  skills: SkillItem[];
  onApplySkill: (
    skill: SkillItem,
    customizedPrompt: string,
    mode?: 'replace' | 'append',
    variableValues?: Record<string, string>,
  ) => void;
  onToggleFavorite: (skillId: string) => void;
  onCreateSkill: (skill: SkillItem) => void;
  onDeleteSkill: (skillId: string) => void;
  activeCategory?: string;
  onSelectCategory?: (category: string) => void;
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  /** 编辑自定义技能：保存时回写原条目 */
  onUpdateSkill?: (skillId: string, skill: SkillItem) => void;
  /** 复制为自定义技能 */
  onDuplicateSkill?: (skill: SkillItem) => void;
  /** 导入技能精调包（移动端或收起左栏时在顶栏展示） */
  onImportSkillPack?: () => void;
  /** 导出技能包（移动端或收起左栏时在顶栏展示） */
  onExportSkillPack?: () => void;
  /** 恢复官方默认内置技能提示词 */
  onResetBuiltinOverrides?: () => void;
}

const CATEGORY_TITLES: Record<string, string> = {
  all: '全部技能',
  mine: '我的技能',
  空间与场地: '空间与场地',
  改造与材质: '改造与材质',
  产品与电商: '产品与电商',
  平面与传播: '平面与传播',
  动态: '动态',
  'UI 与网页': 'UI 与网页',
  角色与配景: '角色与配景',
  风格包: '风格包',
  favorites: '我的收藏',
};

const CREATE_CATEGORY_OPTIONS: { id: SkillItem['category']; label: string }[] = [
  { id: '空间与场地', label: '空间与场地' },
  { id: '改造与材质', label: '改造与材质' },
  { id: '产品与电商', label: '产品与电商' },
  { id: '平面与传播', label: '平面与传播' },
  { id: '动态', label: '动态' },
  { id: 'UI 与网页', label: 'UI 与网页' },
  { id: '角色与配景', label: '角色与配景' },
  { id: '风格包', label: '风格包' },
];

function renderFormulaWithVariables(template: string) {
  const parts = template.split(/(\{\{?[^}\r\n]+\}?\})/g);
  return parts.map((part, idx) => {
    if (/^\{\{?[^}\r\n]+\}?\}$/.test(part)) {
      const inner = part.replace(/^\{\{?|\}?\}$/g, '').trim();
      return (
        <span
          key={idx}
          className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded-md bg-black text-white dark:bg-white dark:text-black text-micro font-mono font-semibold align-baseline"
        >
          {`{${inner}}`}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function resolvePromptWithValues(skill: SkillItem, values?: Record<string, string>): string {
  let result = skill.promptTemplate;
  const extraLines: string[] = [];
  if (skill.variables) {
    skill.variables.forEach((v) => {
      const val = (values ? values[v.key] : undefined) ?? v.defaultValue ?? '';
      const tokenPattern = new RegExp(`\\{\\{?${v.key}\\}?\\}`, 'g');
      if (tokenPattern.test(result)) {
        result = result.replace(tokenPattern, val);
      } else if (val.trim()) {
        extraLines.push(`- ${v.label}（${v.key}）：${val.trim()}`);
      }
    });
  }
  result = result
    .replace(/参考空间尺度约\s*㎡[，,、]?\s*/g, '')
    .replace(/[，,、；;]\s*[^，,。；;\n（）()]{1,18}[：:]\s*(?=[，,。；;\n（）()]|$)/g, '')
    .replace(/([。！？\n]|^)(?:\s*[^，,。；;\n（）()]{1,18}[：:]\s*[。；;，,、]?)+/g, '$1')
    .replace(/[（(]\s*[，,、；;]?\s*[）)]/g, '')
    .replace(/[ \t]{2,}/g, ' ');
  const parts = [result.trim()];
  if (extraLines.length > 0) {
    parts.push(`【本次输入】\n${extraLines.join('\n')}`);
  }
  if (skill.negativePrompt?.trim()) {
    parts.push(`【负向约束（避免出现）】\n${skill.negativePrompt.trim()}`);
  }
  return parts.join('\n\n');
}

function resolvePromptWithDefaults(skill: SkillItem): string {
  return resolvePromptWithValues(skill);
}

function extractVariablesFromTemplate(template: string): SkillVariable[] {
  const matches = template.match(/\{\{?([^}\r\n]+)\}?\}/g) || [];
  const seen = new Set<string>();
  const vars: SkillVariable[] = [];
  matches.forEach((m) => {
    const key = m.replace(/^\{\{?|\}?\}$/g, '').trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      vars.push({
        key,
        label: key,
        defaultValue: key,
        placeholder: `输入${key}...`,
      });
    }
  });
  return vars;
}

export const SkillHubView: React.FC<SkillHubViewProps> = ({
  skills,
  onApplySkill,
  onToggleFavorite,
  onCreateSkill,
  onDeleteSkill,
  activeCategory: controlledCategory,
  onSelectCategory,
  isSidebarCollapsed = false,
  onToggleSidebar,
  onUpdateSkill,
  onDuplicateSkill,
  onImportSkillPack,
  onExportSkillPack,
  onResetBuiltinOverrides,
}) => {
  const [internalCategory, setInternalCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const activeCategory = controlledCategory ?? internalCategory;
  const setActiveCategory = (cat: string) => {
    setInternalCategory(cat);
    onSelectCategory?.(cat);
  };

  // Pure-Text Variable Slot Inspector Modal
  const [inspectingSkill, setInspectingSkill] = useState<SkillItem | null>(null);
  const [variableValues, setVariableValues] = useState<Record<string, string>>({});
  const [sizePickerVarKey, setSizePickerVarKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create Custom Skill Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<SkillItem['category']>('空间与场地');
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [customCategoryDraft, setCustomCategoryDraft] = useState('');
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [newDesc, setNewDesc] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newNegative, setNewNegative] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [skillContextMenu, setSkillContextMenu] = useState<{ x: number; y: number; skill: SkillItem } | null>(null);
  const skillLongPressRef = useRef<{ timer: number | null; startX: number; startY: number; triggered: boolean }>({
    timer: null,
    startX: 0,
    startY: 0,
    triggered: false,
  });
  const clearSkillLongPress = () => {
    if (skillLongPressRef.current.timer !== null) {
      window.clearTimeout(skillLongPressRef.current.timer);
      skillLongPressRef.current.timer = null;
    }
  };
  useEffect(() => () => clearSkillLongPress(), []);
  useEffect(() => {
    if (!skillContextMenu) return;
    const close = () => setSkillContextMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [skillContextMenu]);

  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    CREATE_CATEGORY_OPTIONS.forEach((opt) => map.set(opt.id, opt.label));
    skills.forEach((s) => {
      const label = (s.categoryLabel || s.category || '').trim();
      if (label && !map.has(label)) map.set(label, label);
    });
    customCategories.forEach((cat) => {
      const trimmed = cat.trim();
      if (trimmed && !map.has(trimmed)) map.set(trimmed, trimmed);
    });
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [skills, customCategories]);

  const handleConfirmCustomCategory = () => {
    const trimmed = customCategoryDraft.trim();
    if (!trimmed) return;
    setCustomCategories((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setNewCategory(trimmed);
    setCustomCategoryDraft('');
    setIsCreatingCategory(false);
  };

  const openCreateModal = (initial?: SkillItem) => {
    setEditingId(initial && initial.isCustom ? initial.id : null);
    setFormError('');
    setIsCreatingCategory(false);
    setCustomCategoryDraft('');
    setNewTitle(initial?.title ?? '');
    setNewDesc(initial?.description ?? '');
    setNewPrompt(initial?.promptTemplate ?? '');
    setNewNegative(initial?.negativePrompt ?? '');
    if (initial) {
      const initialCat = (initial.categoryLabel || initial.category || '').trim();
      setNewCategory(initialCat || '空间与场地');
    } else {
      const activeKnown = activeCategory && !['all', 'mine', 'favorites'].includes(activeCategory) ? activeCategory : '';
      setNewCategory(activeKnown || '空间与场地');
    }
    setIsCreateModalOpen(true);
  };

  useCloseOnEscape(Boolean(inspectingSkill), () => setInspectingSkill(null));
  useCloseOnEscape(isCreateModalOpen, () => {
    setIsCreateModalOpen(false);
    setEditingId(null);
  });
  useCloseOnEscape(Boolean(skillContextMenu), () => setSkillContextMenu(null));

  const handleCopyText = (text: string, id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleCopyAiSkillPrompt = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    void navigator.clipboard?.writeText(AI_SKILL_GENERATOR_PROMPT).catch(() => {});
    setCopiedId('ai-skill-generator-prompt');
    setTimeout(() => setCopiedId((prev) => (prev === 'ai-skill-generator-prompt' ? null : prev)), 2000);
    try {
      useStore
        .getState()
        .showToast('已复制「让 AI 生成技能」通用提示词，可直接发给任意 AI', 'success');
    } catch {
      // ignore in isolated test renders
    }
  };

  const handleSmartPasteSkillJson = (e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const text = e.clipboardData?.getData('text/plain') || '';
    const parsed = tryParseAiGeneratedSkill(text);
    if (!parsed) return;
    e.preventDefault();
    setNewTitle(parsed.title);
    if (parsed.category) {
      if (!categoryOptions.some((c) => c.id === parsed.category)) {
        setCustomCategories((prev) => (prev.includes(parsed.category!) ? prev : [...prev, parsed.category!]));
      }
      setNewCategory(parsed.category);
    }
    if (parsed.description) setNewDesc(parsed.description);
    setNewPrompt(parsed.promptTemplate);
    if (parsed.negativePrompt) setNewNegative(parsed.negativePrompt);
    setFormError('');
    try {
      useStore.getState().showToast('已自动识别并填入 AI 生成的技能配置', 'success');
    } catch {
      // ignore
    }
  };

  const handleOpenDetail = (skill: SkillItem) => {
    setInspectingSkill(skill);
    const defaults: Record<string, string> = {};
    if (skill.variables) {
      skill.variables.forEach((v) => {
        defaults[v.key] = v.defaultValue;
      });
    }
    setVariableValues(defaults);
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setFormError('请填写技能名称');
      return;
    }
    if (!newPrompt.trim()) {
      setFormError('请填写提示词公式模板');
      return;
    }
    setFormError('');
    const resolvedCategory = (isCreatingCategory && customCategoryDraft.trim() ? customCategoryDraft.trim() : newCategory.trim()) || '空间与场地';
    const catOption =
      categoryOptions.find((c) => c.id === resolvedCategory) || { id: resolvedCategory, label: resolvedCategory };
    const extractedVars = extractVariablesFromTemplate(newPrompt);
    const editingSkill = editingId ? skills.find((s) => s.id === editingId) : undefined;
    const existingVars = editingSkill?.variables ?? [];
    const existingByKey = new Map(existingVars.map((v) => [v.key, v]));
    const oldInlineKeys = new Set(
      editingSkill ? extractVariablesFromTemplate(editingSkill.promptTemplate).map((v) => v.key) : [],
    );
    const inlineMerged = extractedVars.map((v) => existingByKey.get(v.key) ?? v);
    const inlineKeySet = new Set(inlineMerged.map((v) => v.key));
    const nonInlineExisting = existingVars.filter((v) => !oldInlineKeys.has(v.key) && !inlineKeySet.has(v.key));
    const mergedVars: SkillVariable[] = editingSkill
      ? [...inlineMerged, ...nonInlineExisting]
      : extractedVars;

    const created: SkillItem = {
      id: editingId ?? `skill-custom-${Date.now()}`,
      title: newTitle.trim(),
      category: catOption.id,
      categoryLabel: catOption.label,
      description: newDesc.trim() || '自定义纯文字提示词技能模板',
      recommendedModel: editingSkill?.recommendedModel || '通用',
      promptTemplate: newPrompt.trim(),
      negativePrompt: newNegative.trim() || undefined,
      tags: editingSkill?.tags ?? [],
      variables: mergedVars.length > 0 ? mergedVars : undefined,
      isFavorite: editingSkill?.isFavorite ?? false,
      isCustom: true,
      author: editingSkill?.author || '我的自建',
    };

    if (editingId) onUpdateSkill?.(editingId, created);
    else onCreateSkill(created);
    setEditingId(null);
    setIsCreatingCategory(false);
    setCustomCategoryDraft('');
    setNewTitle('');
    setNewDesc('');
    setNewPrompt('');
    setNewNegative('');
    setIsCreateModalOpen(false);
    setActiveCategory(catOption.id);
  };

  const assembledPrompt = useMemo(() => {
    if (!inspectingSkill) return '';
    return resolvePromptWithValues(inspectingSkill, variableValues);
  }, [inspectingSkill, variableValues]);

  const filteredSkills = useMemo(() => {
    return skills.filter((s) => {
      if (activeCategory === 'favorites') {
        if (!s.isFavorite) return false;
      } else if (activeCategory === 'mine') {
        if (!s.isCustom) return false;
      } else if (activeCategory !== 'all') {
        if (s.category !== activeCategory) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const inTitle = s.title.toLowerCase().includes(q);
        const inDesc = s.description.toLowerCase().includes(q);
        const inPrompt = s.promptTemplate.toLowerCase().includes(q);
        if (!inTitle && !inDesc && !inPrompt) return false;
      }

      return true;
    });
  }, [skills, activeCategory, searchQuery]);

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const { scrollFadeRef: skillActionsScrollRef } = useScrollEdgeFade<HTMLDivElement>([isSidebarCollapsed, isSearchOpen]);
  const skillGridFlipRef = useFlipList<HTMLDivElement>([
    activeCategory,
    searchQuery,
    filteredSkills.map((s) => s.id).join(','),
  ]);

  return (
    <div data-view-surface className="relative w-full h-full bg-[#f3f4f8] dark:bg-[#0c0e14] text-slate-800 dark:text-slate-100 flex flex-col overflow-hidden font-sans select-none">
      {/* =========================================================================
          MINIMAL TOP HEADER (Search + Pack Actions + New Skill; Responsive & Scrollable)
          ========================================================================= */}
      <div className="px-3 sm:px-6 pt-2.5 sm:pt-4 pb-2 sm:pb-3 shrink-0 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="text-title font-bold tracking-tight text-slate-900 dark:text-white truncate">
              {CATEGORY_TITLES[activeCategory] || activeCategory || '全部技能'}
            </h1>
            <span className="text-caption font-mono text-slate-400 tabular-nums shrink-0">
              {filteredSkills.length} 条技能
            </span>
          </div>
        </div>

        {/* Right: Collapsible Search + Mobile/Collapsed Pack Actions + Create Skill CTA */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full sm:w-auto min-w-0 max-w-full">
          {(isSearchOpen || Boolean(searchQuery)) && (
            <div
              data-skill-search-box
              className="siluna-island-expand h-9 px-3 rounded-full bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.12] soft-card-shadow flex items-center gap-2 w-full sm:w-56 min-w-0"
            >
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onBlur={() => {
                  if (!searchQuery.trim()) setIsSearchOpen(false);
                }}
                placeholder="搜索技能标题或指令词..."
                className="bg-transparent border-none outline-none w-full min-w-0 text-caption text-slate-800 dark:text-slate-100 placeholder-slate-400"
              />
              <button
                type="button"
                data-skill-search-close
                aria-label="收起搜索框"
                onClick={() => {
                  setSearchQuery('');
                  setIsSearchOpen(false);
                }}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white text-caption cursor-pointer shrink-0 px-0.5"
              >
                ✕
              </button>
            </div>
          )}

          <div
            ref={skillActionsScrollRef}
            data-skill-hub-actions
            className={`${
              isSearchOpen || Boolean(searchQuery) ? 'hidden sm:flex' : 'flex'
            } items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full min-w-0 touch-pan-x pb-0.5 sm:pb-0`}
          >
            {!isSearchOpen && !searchQuery && (
              <button
                type="button"
                data-skill-search-toggle
                aria-label="搜索技能"
                title="点击展开搜索框"
                onClick={() => {
                  setIsSearchOpen(true);
                  window.setTimeout(() => searchInputRef.current?.focus(), 20);
                }}
                className="flex h-9 w-9 rounded-full bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.1] soft-card-shadow items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition cursor-pointer shrink-0"
              >
                <Search className="w-3.5 h-3.5 stroke-[1.9]" />
              </button>
            )}
            {onImportSkillPack && (
              <button
                type="button"
                onClick={onImportSkillPack}
                title="导入技能包（支持 .json / siluna-pro-skills.zip）"
                className={`${
                  isSidebarCollapsed ? 'flex' : 'flex min-[680px]:hidden'
                } h-9 px-2.5 sm:px-3 rounded-full bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.1] soft-card-shadow items-center gap-1 sm:gap-1.5 text-caption font-medium text-slate-700 dark:text-slate-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition cursor-pointer shrink-0 whitespace-nowrap`}
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>导入<span className="sr-only sm:not-sr-only">技能包</span></span>
              </button>
            )}

            {onExportSkillPack && (
              <button
                type="button"
                onClick={onExportSkillPack}
                title="导出自定义技能与精调配置 (.json)"
                className={`${
                  isSidebarCollapsed ? 'flex' : 'flex min-[680px]:hidden'
                } h-9 px-2.5 sm:px-3 rounded-full bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.1] soft-card-shadow items-center gap-1 sm:gap-1.5 text-caption font-medium text-slate-700 dark:text-slate-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition cursor-pointer shrink-0 whitespace-nowrap`}
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>导出<span className="sr-only sm:not-sr-only">技能包</span></span>
              </button>
            )}

            {onResetBuiltinOverrides && (
              <button
                type="button"
                onClick={onResetBuiltinOverrides}
                title="还原为官方默认内置技能提示词"
                className={`${
                  isSidebarCollapsed ? 'flex' : 'flex min-[680px]:hidden'
                } h-9 px-2.5 sm:px-3 rounded-full bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.1] soft-card-shadow items-center gap-1 sm:gap-1.5 text-caption font-medium text-slate-600 dark:text-slate-300 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition cursor-pointer shrink-0 whitespace-nowrap`}
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>恢复默认</span>
              </button>
            )}

            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-copy-ai-skill-prompt
                onClick={(e) => handleCopyAiSkillPrompt(e)}
                title="一键复制给 AI 的「生成技能」通用提示词（支持总结对话上下文或按规则引导提问）"
                aria-label="一键复制给 AI 的生成技能提示词"
                className="w-9 h-9 rounded-full bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.1] soft-card-shadow flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black active:scale-95 transition cursor-pointer shrink-0"
              >
                {copiedId === 'ai-skill-generator-prompt' ? (
                  <Check className="w-4 h-4 text-emerald-500 stroke-[2.2]" />
                ) : (
                  <Wand2 className="w-4 h-4 stroke-[2]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => openCreateModal()}
                className="h-9 px-3.5 rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-90 active:scale-95 transition text-caption font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.2] shrink-0" />
                <span>新建技能</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          2-COLUMN PURE-TEXT SKILL INSTRUCTION CARDS (0 Images, 0 Tags)
          ========================================================================= */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-6 pt-1">
        {filteredSkills.length === 0 ? (
          <div className="h-full min-h-[280px] rounded-3xl bg-white/70 dark:bg-[#141620]/70 border border-black/[0.05] dark:border-white/[0.06] flex flex-col items-center justify-center gap-2.5 text-center p-8">
            <Sparkles className="w-7 h-7 text-slate-300 dark:text-slate-600" />
            <div className="text-body font-semibold text-slate-700 dark:text-slate-200">
              未匹配到相关提示词技能
            </div>
            <p className="text-caption text-slate-400 max-w-sm">
              试试更换搜索关键词或在左侧栏切换分类，也可以点击右上角自建纯文指令。
            </p>
          </div>
        ) : (
          <div ref={skillGridFlipRef} className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {filteredSkills.map((skill, index) => {
              const isCustom = skill.isCustom ?? skill.id.startsWith('skill-custom-');
              const resolvedDefaultPrompt = resolvePromptWithDefaults(skill);
              const varCount = skill.variables?.length || 0;

              return (
                <div
                  key={skill.id}
                  data-flip-id={skill.id}
                  data-skill-card={skill.id}
                  style={{ '--stagger-index': Math.min(index, 14) } as React.CSSProperties}
                  onPointerDown={(event) => {
                    clearSkillLongPress();
                    skillLongPressRef.current.triggered = false;
                    if (event.pointerType !== 'touch') return;
                    const { clientX, clientY } = event;
                    skillLongPressRef.current.startX = clientX;
                    skillLongPressRef.current.startY = clientY;
                    skillLongPressRef.current.timer = window.setTimeout(() => {
                      skillLongPressRef.current.timer = null;
                      skillLongPressRef.current.triggered = true;
                      setSkillContextMenu({ x: clientX, y: clientY, skill });
                    }, 450);
                  }}
                  onPointerMove={(event) => {
                    if (skillLongPressRef.current.timer === null) return;
                    if (
                      Math.hypot(
                        event.clientX - skillLongPressRef.current.startX,
                        event.clientY - skillLongPressRef.current.startY,
                      ) > 8
                    ) {
                      clearSkillLongPress();
                    }
                  }}
                  onPointerUp={clearSkillLongPress}
                  onPointerCancel={clearSkillLongPress}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    clearSkillLongPress();
                    setSkillContextMenu({ x: event.clientX, y: event.clientY, skill });
                  }}
                  onClick={() => {
                    if (skillLongPressRef.current.triggered) {
                      skillLongPressRef.current.triggered = false;
                      return;
                    }
                    handleOpenDetail(skill);
                  }}
                  className="siluna-stagger-item group rounded-2xl bg-white dark:bg-[#141620] border border-black/[0.05] dark:border-white/[0.07] soft-card-shadow hover:shadow-lg transition-all duration-150 p-4 cursor-pointer flex flex-col justify-between gap-3"
                >
                  {/* Row 1: Identity Header (Title + Category Badge + Star) */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <h3 className="font-bold text-body text-slate-900 dark:text-white tracking-tight truncate">
                          {skill.title}
                        </h3>
                        <span className="px-2 py-0.5 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 text-micro font-medium shrink-0">
                          {skill.categoryLabel}
                        </span>
                      </div>
                      <p
                        data-skill-card-description
                        onPointerDown={() => clearSkillLongPress()}
                        onWheel={(e) => e.stopPropagation()}
                        className="max-h-9 overflow-y-auto overscroll-contain touch-pan-y no-scrollbar text-caption leading-normal text-slate-400 dark:text-slate-500"
                      >
                        {skill.description}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                        {isCustom && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openCreateModal(skill);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-slate-300 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
                            title="编辑自建技能"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!isCustom && onDuplicateSkill && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDuplicateSkill(skill);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-slate-300 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
                            title="复制为自定义技能"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isCustom && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteSkill(skill.id);
                              if (inspectingSkill?.id === skill.id) setInspectingSkill(null);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-rose-500/10 text-slate-300 hover:text-rose-500 flex items-center justify-center transition cursor-pointer"
                            title="删除自建技能"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(skill.id);
                        }}
                        className="w-7 h-7 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] flex items-center justify-center transition cursor-pointer"
                        title={skill.isFavorite ? '取消收藏' : '加入收藏'}
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            skill.isFavorite
                              ? 'text-amber-500 fill-amber-500'
                              : 'text-slate-300 dark:text-slate-600 hover:text-slate-500'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Row 2: Full-Width Structured Prompt Instruction Block (Scrollable) */}
                  <div
                    data-skill-card-formula
                    onPointerDown={() => clearSkillLongPress()}
                    onWheel={(e) => e.stopPropagation()}
                    className="max-h-[98px] overflow-y-auto overscroll-contain touch-pan-y no-scrollbar rounded-xl bg-[#f7f8fb] dark:bg-black/30 border border-black/[0.04] dark:border-white/[0.06] px-3.5 py-2.5 text-caption leading-normal text-slate-700 dark:text-slate-300"
                  >
                    {renderFormulaWithVariables(skill.promptTemplate)}
                  </div>

                  {/* Row 3: Quiet Metadata + Copy / Append / Replace */}
                  <div className="pt-2 border-t border-black/[0.05] dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-caption text-slate-400 min-w-0">
                      {varCount > 0 ? (
                        <span className="truncate">{varCount} 个可调变量 · 点击卡片微调</span>
                      ) : (
                        <span className="truncate">固定指令 · 开箱即用</span>
                      )}
                      {skill.imageSlotLabels && skill.imageSlotLabels.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded bg-black/[0.04] dark:bg-white/[0.08] text-slate-500 dark:text-slate-400 text-micro shrink-0">
                          {`含 ${skill.imageSlotLabels.length} 个参考图槽`}
                        </span>
                      )}
                      {skill.negativePrompt && (
                        <span className="px-1.5 py-0.2 rounded bg-black/[0.04] dark:bg-white/[0.08] text-slate-500 dark:text-slate-400 text-micro shrink-0">
                          含负向词
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => handleCopyText(resolvedDefaultPrompt, skill.id, e)}
                        className="h-7.5 px-2.5 rounded-full bg-[#f3f4f8] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] flex items-center gap-1 text-caption text-slate-600 dark:text-slate-300 transition cursor-pointer"
                        title="按默认值复制完整指令文本"
                      >
                        {copiedId === skill.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600 stroke-[2]" />
                            <span className="text-emerald-600 font-medium">已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 stroke-[1.7]" />
                            <span>复制</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onApplySkill(skill, resolvedDefaultPrompt, 'append');
                        }}
                        className="h-7.5 px-2.5 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-slate-700 dark:text-slate-200 font-medium text-caption flex items-center gap-1 transition cursor-pointer"
                        title="按默认值合成后追加到当前提示词末尾"
                      >
                        <Plus className="w-3 h-3 stroke-[2]" />
                        <span>追加</span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onApplySkill(skill, resolvedDefaultPrompt, 'replace');
                        }}
                        className="h-7.5 px-3 rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-85 active:scale-95 font-semibold text-caption flex items-center gap-1 transition cursor-pointer"
                        title="按默认值合成后替换当前提示词"
                      >
                        <Zap className="w-3 h-3 fill-current stroke-none" />
                        <span>替换</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {skillContextMenu && (
        <div
          className="fixed z-[9999] w-48 rounded-xl border border-black/10 bg-white/98 p-1 text-caption shadow-2xl backdrop-blur-xl dark:border-white/10 dark:bg-[#1a1d28]/98"
          style={{
            left: Math.min(skillContextMenu.x, window.innerWidth - 200),
            top: Math.min(skillContextMenu.y, window.innerHeight - 210),
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const target = skillContextMenu.skill;
              setSkillContextMenu(null);
              onApplySkill(target, resolvePromptWithDefaults(target), 'replace');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>替换应用此技能</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const target = skillContextMenu.skill;
              setSkillContextMenu(null);
              onApplySkill(target, resolvePromptWithDefaults(target), 'append');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>追加到当前提示词</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const target = skillContextMenu.skill;
              setSkillContextMenu(null);
              onToggleFavorite(target.id);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <Star className="w-3.5 h-3.5" />
            <span>{skillContextMenu.skill.isFavorite ? '取消收藏' : '加入收藏'}</span>
          </button>
          {(skillContextMenu.skill.isCustom ?? skillContextMenu.skill.id.startsWith('skill-custom-')) ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = skillContextMenu.skill;
                  setSkillContextMenu(null);
                  openCreateModal(target);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>编辑自建技能</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = skillContextMenu.skill;
                  setSkillContextMenu(null);
                  onDeleteSkill(target.id);
                  if (inspectingSkill?.id === target.id) setInspectingSkill(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除自建技能</span>
              </button>
            </>
          ) : (
            onDuplicateSkill && (
              <button
                type="button"
                onClick={() => {
                  const target = skillContextMenu.skill;
                  setSkillContextMenu(null);
                  onDuplicateSkill(target);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-700 hover:bg-black/[0.05] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>复制为自定义技能</span>
              </button>
            )
          )}
        </div>
      )}

      {/* =========================================================================
          PURE-TEXT VARIABLE SLOT INSPECTOR MODAL (Zero Images)
          ========================================================================= */}
      {inspectingSkill && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center studio-modal-safe-inset sm:p-6 bg-black/55 backdrop-blur-xs"
          onClick={() => setInspectingSkill(null)}
        >
          <div
            className="w-full max-w-3xl max-h-full rounded-3xl bg-white dark:bg-[#141620] border border-black/10 dark:border-white/10 shadow-2xl flex flex-col overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="h-14 px-5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2.5 py-0.5 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] text-micro font-medium text-slate-600 dark:text-slate-300 shrink-0">
                  {inspectingSkill.categoryLabel}
                </span>
                <span className="font-bold text-body text-slate-900 dark:text-white tracking-tight truncate">
                  {inspectingSkill.title}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setInspectingSkill(null)}
                className="w-8 h-8 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body: Pure Text Slots vs Live Assembled Prompt */}
            <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Left Column: Description & Parameter Slots */}
              <div className="flex flex-col gap-3">
                <div className="p-3.5 rounded-2xl bg-[#f3f4f8] dark:bg-white/[0.04] space-y-1.5">
                  <div className="text-caption font-bold text-slate-800 dark:text-slate-200">
                    适用说明
                  </div>
                  <p className="text-caption text-slate-500 dark:text-slate-400 leading-relaxed">
                    {inspectingSkill.description}
                  </p>
                  {inspectingSkill.imageSlotLabels && inspectingSkill.imageSlotLabels.length > 0 && (
                    <p className="pt-1 text-micro text-slate-500 dark:text-slate-400">
                      {`参考图槽位：${inspectingSkill.imageSlotLabels.join('、')}（点击下方「替换」挂载技能胶囊后可在输入框上传）`}
                    </p>
                  )}
                </div>

                {inspectingSkill.variables && inspectingSkill.variables.length > 0 ? (
                  <div className="p-3.5 rounded-2xl bg-[#f3f4f8] dark:bg-white/[0.04] space-y-2.5 flex-1">
                    <div className="flex items-center justify-between text-caption font-bold text-slate-800 dark:text-slate-200">
                      <span>可调参数槽</span>
                      <span className="text-micro font-normal text-slate-400">
                        修改后实时合成
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {inspectingSkill.variables.map((v) => {
                        const rawVal = variableValues[v.key] ?? v.defaultValue ?? '';
                        const isAspectVar =
                          v.type !== 'multi' &&
                          (/^(ratio|aspect_ratio|size|dimension)$/i.test(v.key) ||
                            /画幅|比例|尺寸/.test(v.label));

                        if (v.type === 'multi' && v.options && v.options.length > 0) {
                          const selectedParts = rawVal
                            .split(/[、,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean);
                          return (
                            <div key={v.key} className="col-span-2 space-y-1.5">
                              <label className="text-micro text-slate-500 dark:text-slate-400 flex items-center justify-between">
                                <span>{v.label}</span>
                                <span className="font-mono opacity-75">{`{${v.key}}`}</span>
                              </label>
                              <div className="flex flex-wrap gap-1.5">
                                {v.options.map((opt) => {
                                  const active = selectedParts.includes(opt);
                                  return (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() => {
                                        const next = active
                                          ? selectedParts.filter((item) => item !== opt)
                                          : [...selectedParts, opt];
                                        setVariableValues({
                                          ...variableValues,
                                          [v.key]: next.join('、'),
                                        });
                                      }}
                                      className={`px-2.5 py-1 rounded-full text-caption font-medium transition cursor-pointer ${
                                        active
                                          ? 'bg-black text-white dark:bg-white dark:text-black'
                                          : 'bg-white dark:bg-[#141620] text-slate-600 dark:text-slate-300 border border-black/[0.08] dark:border-white/[0.08]'
                                      }`}
                                    >
                                      {opt}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        }
                        if (v.type === 'bool') {
                          const checked = rawVal === '是' || rawVal === 'true';
                          return (
                            <div key={v.key} className="col-span-1 space-y-1">
                              <label className="text-micro text-slate-500 dark:text-slate-400 flex items-center justify-between">
                                <span className="truncate">{v.label}</span>
                              </label>
                              <label className="flex items-center justify-between gap-2 h-8 px-2.5 rounded-xl bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.08] text-caption text-slate-800 dark:text-slate-200 cursor-pointer">
                                <span className="truncate">{checked ? '是' : '否'}</span>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setVariableValues({
                                      ...variableValues,
                                      [v.key]: e.target.checked ? '是' : '否',
                                    })
                                  }
                                />
                              </label>
                            </div>
                          );
                        }
                        if (isAspectVar) {
                          return (
                            <div key={v.key} className="col-span-1 space-y-1">
                              <label className="text-micro text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                                <span className="truncate">{v.label}</span>
                                <span className="font-mono opacity-75 shrink-0">{`{${v.key}}`}</span>
                              </label>
                              <button
                                type="button"
                                data-skill-size-picker={v.key}
                                onClick={() => setSizePickerVarKey(v.key)}
                                className="w-full h-8 bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 rounded-xl px-2.5 text-caption text-slate-800 dark:text-slate-200 flex items-center justify-between gap-1.5 cursor-pointer transition"
                              >
                                <span className="font-sans font-semibold tracking-tight truncate">{formatCompactSizeLabel(rawVal || '自动')}</span>
                                <span className="inline-flex items-center gap-0.5 text-micro text-slate-400 shrink-0">
                                  <span>更多尺寸</span>
                                  <ChevronDown className="w-3 h-3" />
                                </span>
                              </button>
                            </div>
                          );
                        }
                        const isFreeText = (!v.options || v.options.length === 0) && v.type !== 'number';
                        return (
                          <div
                            key={v.key}
                            className={`${isFreeText ? 'col-span-2' : 'col-span-1'} space-y-1`}
                          >
                            <label className="text-micro text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                              <span className="truncate">{v.label}</span>
                              <span className="font-mono opacity-75 shrink-0">{`{${v.key}}`}</span>
                            </label>

                            {v.options && v.options.length > 0 ? (
                              <select
                                value={rawVal}
                                onChange={(e) =>
                                  setVariableValues({ ...variableValues, [v.key]: e.target.value })
                                }
                                className="w-full h-8 bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.08] rounded-xl px-2 text-caption text-slate-800 dark:text-slate-200 outline-none"
                              >
                                {v.options.map((opt, i) => (
                                  <option key={i} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={v.type === 'number' ? 'number' : 'text'}
                                value={variableValues[v.key] ?? ''}
                                onChange={(e) =>
                                  setVariableValues({ ...variableValues, [v.key]: e.target.value })
                                }
                                placeholder={v.placeholder || '输入自定义内容...'}
                                className="w-full h-8 bg-white dark:bg-[#141620] border border-black/[0.08] dark:border-white/[0.08] rounded-xl px-2.5 text-caption text-slate-800 dark:text-slate-200 outline-none"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-[#f3f4f8] dark:bg-white/[0.04] text-caption text-slate-500 dark:text-slate-400 leading-relaxed flex-1">
                    该技能为固定指令模板，无可变参数槽，可直接复制或一键追加到现有描述中。
                  </div>
                )}
              </div>

              {/* Right Column: Live Assembled Positive Prompt + Optional Negative Prompt */}
              <div className="flex flex-col gap-3">
                <div className="flex-1 flex flex-col p-3.5 rounded-2xl bg-[#f3f4f8] dark:bg-white/[0.04] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-caption font-bold text-slate-800 dark:text-slate-200">
                      实时合成提示词
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyText(assembledPrompt, 'modal-prompt')}
                      className="text-caption text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === 'modal-prompt' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-500 stroke-[2]" />
                          <span className="text-emerald-500">已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 stroke-[1.6]" />
                          <span>复制全文</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex-1 p-3.5 rounded-xl bg-white dark:bg-[#141620] border border-black/[0.06] dark:border-white/[0.06] text-slate-700 dark:text-slate-200 text-caption leading-relaxed overflow-y-auto min-h-[140px]">
                    {assembledPrompt}
                  </div>
                </div>

                {inspectingSkill.negativePrompt && (
                  <div className="p-3.5 rounded-2xl bg-[#f3f4f8] dark:bg-white/[0.04] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-caption font-bold text-slate-700 dark:text-slate-300">
                        配套负向过滤词
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(inspectingSkill.negativePrompt || '', 'modal-neg')
                        }
                        className="text-caption text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === 'modal-neg' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-500 stroke-[2]" />
                            <span className="text-emerald-500">已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 stroke-[1.6]" />
                            <span>复制负向词</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-caption font-mono text-slate-500 dark:text-slate-400 leading-relaxed">
                      {inspectingSkill.negativePrompt}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="min-h-14 px-4 sm:px-5 py-2.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
              <span className="hidden sm:inline text-caption text-slate-400 truncate">
                可追加到当前底栏提示词末尾，或直接替换
              </span>

              <div className="flex w-full sm:w-auto sm:ml-auto items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectingSkill(null)}
                  className="h-9 sm:h-8.5 flex-1 sm:flex-none px-3.5 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 hover:bg-black/10 transition text-caption font-medium flex items-center justify-center cursor-pointer shrink-0 whitespace-nowrap"
                >
                  关闭
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onApplySkill(inspectingSkill, assembledPrompt, 'append', variableValues);
                    setInspectingSkill(null);
                  }}
                  className="h-9 sm:h-8.5 flex-1 sm:flex-none px-3.5 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-slate-800 dark:text-slate-100 font-semibold text-caption flex items-center justify-center gap-1 transition cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>追加</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onApplySkill(inspectingSkill, assembledPrompt, 'replace', variableValues);
                    setInspectingSkill(null);
                  }}
                  className="h-9 sm:h-8.5 flex-[1.2] sm:flex-none px-4 rounded-full bg-black text-white dark:bg-white dark:text-black font-semibold text-caption flex items-center justify-center gap-1.5 hover:opacity-90 active:scale-95 transition cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Zap className="w-3.5 h-3.5 fill-current stroke-none shrink-0" />
                  <span>替换</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {inspectingSkill && sizePickerVarKey && (
        <SizePickerModal
          currentSize={
            variableValues[sizePickerVarKey] ??
            inspectingSkill.variables?.find((item) => item.key === sizePickerVarKey)?.defaultValue ??
            'auto'
          }
          onSelect={(size) => {
            useStore.getState().setParams({ size });
          }}
          onSelectRatioOrSize={({ size, ratioLabel }) => {
            setVariableValues((prev) => ({ ...prev, [sizePickerVarKey]: ratioLabel }));
            useStore.getState().setParams({ size });
          }}
          onClose={() => setSizePickerVarKey(null)}
        />
      )}

      {/* =========================================================================
          CREATE CUSTOM PURE-TEXT SKILL MODAL (+ 新建技能)
          ========================================================================= */}
      {isCreateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center studio-modal-safe-inset sm:p-6 bg-black/55 backdrop-blur-xs"
          onClick={() => {
            // 已经填了内容时点遮罩不关闭，避免内容丢失且看起来像“静默失败”
            if (newTitle.trim() || newPrompt.trim() || newDesc.trim()) return;
            setIsCreateModalOpen(false);
          }}
        >
          <form
            onSubmit={handleCreateSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl max-h-full rounded-3xl bg-white dark:bg-[#141620] border border-black/10 dark:border-white/10 shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="h-14 px-5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="font-bold text-body text-slate-900 dark:text-white truncate">
                  {editingId ? '编辑纯文提示词技能' : '新建纯文提示词技能'}
                </h2>
                <button
                  type="button"
                  data-modal-copy-ai-skill-prompt
                  onClick={(e) => handleCopyAiSkillPrompt(e)}
                  title="一键复制给 AI 的「生成技能」通用提示词（AI 生成的 JSON 可直接粘贴到下方任意输入框自动填表）"
                  aria-label="复制 AI 生成技能提示词"
                  className="w-8 h-8 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-slate-600 dark:text-slate-300 flex items-center justify-center transition cursor-pointer shrink-0"
                >
                  {copiedId === 'ai-skill-generator-prompt' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500 stroke-[2.2]" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5 stroke-[2]" />
                  )}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="w-9 h-9 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-white transition cursor-pointer"
                aria-label="关闭"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <label className="block text-caption font-semibold text-slate-700 dark:text-slate-200">
                    技能名称 *
                  </label>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    onPaste={handleSmartPasteSkillJson}
                    placeholder="例如：商业中庭黄昏泛光（支持直接粘贴 AI 生成的 JSON）"
                    className="w-full h-10 px-3.5 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] focus:border-black/30 dark:focus:border-white/30 outline-none text-body-sm text-slate-900 dark:text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-caption font-semibold text-slate-700 dark:text-slate-200">
                      所属分类
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingCategory((v) => !v);
                        setCustomCategoryDraft('');
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium text-slate-600 dark:text-slate-300 bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition cursor-pointer"
                    >
                      {isCreatingCategory ? (
                        <span>选择已有</span>
                      ) : (
                        <>
                          <Plus className="w-3 h-3" />
                          <span>新建分类</span>
                        </>
                      )}
                    </button>
                  </div>
                  {isCreatingCategory ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={customCategoryDraft}
                        onChange={(e) => setCustomCategoryDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConfirmCustomCategory();
                          }
                        }}
                        placeholder="输入新分类名称…"
                        className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] focus:border-black/30 dark:focus:border-white/30 outline-none text-body-sm text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={handleConfirmCustomCategory}
                        disabled={!customCategoryDraft.trim()}
                        className="h-10 px-3.5 shrink-0 rounded-xl bg-black text-white dark:bg-white dark:text-black text-caption font-semibold disabled:opacity-35 transition cursor-pointer"
                      >
                        添加
                      </button>
                    </div>
                  ) : (
                    <select
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value as SkillItem['category'])}
                      className="w-full h-10 px-3 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] focus:border-black/30 dark:focus:border-white/30 outline-none text-body-sm text-slate-900 dark:text-white"
                    >
                      {categoryOptions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-caption font-semibold text-slate-700 dark:text-slate-200">
                  一句话说明（可选）
                </label>
                <input
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="说明该条提示词的适用场景"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] focus:border-black/30 dark:focus:border-white/30 outline-none text-body-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <label className="text-caption font-semibold text-slate-700 dark:text-slate-200">
                    提示词公式模板 *
                  </label>
                  <span className="text-micro text-slate-400">
                    用 <code className="font-mono px-1 py-0.5 rounded bg-black/5 dark:bg-white/10">{'{变量名}'}</code> 自动生成可调参数槽
                  </span>
                </div>
                <textarea
                  required
                  rows={4}
                  value={newPrompt}
                  onChange={(e) => setNewPrompt(e.target.value)}
                  onPaste={handleSmartPasteSkillJson}
                  placeholder="例如：现代商业空间{主体}，采用{主材质}与3000K暖光洗墙灯，两点透视建筑摄影，8k高细节。"
                  className="w-full p-3.5 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] focus:border-black/30 dark:focus:border-white/30 outline-none text-body-sm text-slate-900 dark:text-white leading-relaxed resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-caption font-semibold text-slate-700 dark:text-slate-200">
                  配套负向过滤词（可选）
                </label>
                <input
                  type="text"
                  value={newNegative}
                  onChange={(e) => setNewNegative(e.target.value)}
                  placeholder="模糊, 变形, 低分辨率, 塑料质感, 水印"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#f3f4f8] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] focus:border-black/30 dark:focus:border-white/30 outline-none text-body-sm text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="px-5 pb-2">
              {formError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-caption text-rose-600 dark:text-rose-400">
                  {formError}
                </div>
              )}
            </div>

            <div className="min-h-[64px] px-5 py-3 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="flex-1 sm:flex-none min-w-[96px] h-10 px-5 rounded-full bg-[#f3f4f8] dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 hover:bg-black/10 transition text-body font-medium cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                className="flex-1 sm:flex-none min-w-[112px] h-10 px-5 rounded-full bg-black text-white dark:bg-white dark:text-black font-semibold text-body hover:opacity-90 transition cursor-pointer"
              >
                保存技能
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
