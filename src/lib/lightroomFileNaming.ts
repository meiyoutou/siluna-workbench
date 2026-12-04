/**
 * Lightroom Classic（传统版）下载文件命名与冲突策略引擎
 *
 * 1. 不勾选重命名（renameEnabled = false）：直接沿用原始文件名（相机出厂文件名，如 DSC_0001.jpg）。
 * 2. 勾选重命名（renameEnabled = true）：
 *    - 内置预设模板：原始文件名、自定义名称、自定义名称+序号、日期+文件名、拍摄日期时间+序号等；
 *    - 点击「编辑」打开模板编辑器，自由拼接变量：
 *      - 文件名、副本名称、序号（可设置起始编号，支持 1~5 位补零）
 *      - 拍摄日期、时间（YYYYMMDD、YYYY-MM-DD、YYMMDD、HHmmss 等多种格式）
 *      - 元数据：标题、作者、相机、ISO 等、自定义文字
 * 3. 冲突策略（conflictStrategy）：
 *    - ask：弹窗询问
 *    - suffix_dash：自动加 -1 后缀（如 DSC_0001-1.jpg）
 *    - skip：跳过
 *    - overwrite：直接覆盖
 */

import { sanitizeFileNamePart } from './exportFileName';

export type LightroomPresetId =
  | 'filename'
  | 'custom_name'
  | 'custom_name_seq'
  | 'date_filename'
  | 'custom_name_original'
  | 'shoot_date_time_seq'
  | 'metadata_camera_seq'
  | 'custom_template';

export type LightroomConflictStrategy =
  | 'ask'
  | 'suffix_dash'
  | 'skip'
  | 'overwrite';

export interface LightroomFileNamingSettings {
  /** 是否勾选「重命名文件」；不勾选时直接沿用原始文件名（如 DSC_0001.jpg） */
  renameEnabled: boolean;
  /** 预设模板 ID */
  preset: LightroomPresetId;
  /** 自定义模板表达式（如 "{custom_text}_{seq:0001}"） */
  template: string;
  /** 起始编号（默认 1） */
  startNumber: number;
  /** 自定义名称/自定义文字（默认 "DSC"） */
  customText: string;
  /** 副本名称（默认 "副本"） */
  copyName: string;
  /** 元数据：标题（留空时回退为提示词摘要或原始标题） */
  metaTitle: string;
  /** 元数据：作者/创作者 */
  metaAuthor: string;
  /** 元数据：相机/生成模型 */
  metaCamera: string;
  /** 元数据：ISO/画质档位 */
  metaIso: string;
  /** 目标重名时的冲突策略 */
  conflictStrategy: LightroomConflictStrategy;
}

export interface LightroomPresetDefinition {
  id: LightroomPresetId;
  label: string;
  description: string;
  template: string;
}

export interface LightroomTemplateToken {
  token: string;
  label: string;
  category: 'image' | 'sequence' | 'datetime' | 'metadata';
  example: string;
}

export const LIGHTROOM_PRESETS: LightroomPresetDefinition[] = [
  {
    id: 'filename',
    label: '原始文件名',
    description: 'DSC_0001',
    template: '{filename}',
  },
  {
    id: 'custom_name',
    label: '自定义名称',
    description: '自定义文字',
    template: '{custom_text}',
  },
  {
    id: 'custom_name_seq',
    label: '自定义名称 + 序号',
    description: '作品_0001',
    template: '{custom_text}_{seq:0001}',
  },
  {
    id: 'date_filename',
    label: '日期 + 文件名',
    description: '20260412_DSC_0001',
    template: '{date:YYYYMMDD}_{filename}',
  },
  {
    id: 'custom_name_original',
    label: '自定义名称 + 编号',
    description: '作品_0001',
    template: '{custom_text}_{original_number}',
  },
  {
    id: 'shoot_date_time_seq',
    label: '日期时间 + 序号',
    description: '2026-04-12_143000_001',
    template: '{date:YYYY-MM-DD}_{time:HHmmss}_{seq:001}',
  },
  {
    id: 'metadata_camera_seq',
    label: '模型 + 标题 + 序号',
    description: '相机_标题_0001',
    template: '{meta:camera}_{meta:title}_{seq:0001}',
  },
  {
    id: 'custom_template',
    label: '自定义模板…',
    description: '自由组合命名变量',
    template: '{custom_text}_{date:YYYYMMDD}_{seq:0001}',
  },
];

export const LIGHTROOM_TEMPLATE_TOKENS: LightroomTemplateToken[] = [
  // 图像名称與副本
  { token: '{filename}', label: '文件名', category: 'image', example: 'DSC_0001' },
  { token: '{original_filename}', label: '原始文件名', category: 'image', example: 'DSC_0001' },
  { token: '{original_number}', label: '原始文件编号', category: 'image', example: '0001' },
  { token: '{copy_name}', label: '副本名称', category: 'image', example: '副本' },

  // 序号（可设置起始编号）
  { token: '{seq:1}', label: '序号 (1)', category: 'sequence', example: '1' },
  { token: '{seq:01}', label: '序号 (01)', category: 'sequence', example: '01' },
  { token: '{seq:001}', label: '序号 (001)', category: 'sequence', example: '001' },
  { token: '{seq:0001}', label: '序号 (0001)', category: 'sequence', example: '0001' },
  { token: '{seq:00001}', label: '序号 (00001)', category: 'sequence', example: '00001' },

  // 拍摄日期与时间（多种日期格式）
  { token: '{date:YYYYMMDD}', label: '日期 (YYYYMMDD)', category: 'datetime', example: '20260412' },
  { token: '{date:YYYY-MM-DD}', label: '日期 (YYYY-MM-DD)', category: 'datetime', example: '2026-04-12' },
  { token: '{date:YYMMDD}', label: '日期 (YYMMDD)', category: 'datetime', example: '260412' },
  { token: '{date:YYYY}', label: '年份 (YYYY)', category: 'datetime', example: '2026' },
  { token: '{date:MM}', label: '月份 (MM)', category: 'datetime', example: '04' },
  { token: '{date:DD}', label: '日期 (DD)', category: 'datetime', example: '12' },
  { token: '{time:HHmmss}', label: '时间 (HHmmss)', category: 'datetime', example: '143025' },
  { token: '{time:HH-mm-ss}', label: '时间 (HH-mm-ss)', category: 'datetime', example: '14-30-25' },
  { token: '{time:HHmm}', label: '时间 (HHmm)', category: 'datetime', example: '1430' },

  // 元数据與自定义文字
  { token: '{meta:title}', label: '元数据：标题', category: 'metadata', example: '月下竹林' },
  { token: '{meta:author}', label: '元数据：作者', category: 'metadata', example: 'Siluna' },
  { token: '{meta:camera}', label: '元数据：相机', category: 'metadata', example: 'ILCE-7RM5' },
  { token: '{meta:iso}', label: '元数据：ISO', category: 'metadata', example: 'ISO100' },
  { token: '{meta:dimensions}', label: '元数据：尺寸', category: 'metadata', example: '1024x1024' },
  { token: '{custom_text}', label: '自定义文字', category: 'metadata', example: '月帛作品' },
];

export const LIGHTROOM_CONFLICT_OPTIONS: Array<{
  id: LightroomConflictStrategy;
  label: string;
  description: string;
}> = [
  {
    id: 'ask',
    label: '弹窗询问',
    description: '目标存在同名文件时弹出对话框询问处理方式',
  },
  {
    id: 'suffix_dash',
    label: '自动加 -1 后缀',
    description: 'Lightroom 传统防覆盖，重名时自动存为 DSC_0001-1.jpg',
  },
  {
    id: 'skip',
    label: '跳过',
    description: '保留目标已有同名文件，跳过当前文件不导出',
  },
  {
    id: 'overwrite',
    label: '直接覆盖',
    description: '直接替换目标目录下的同名文件',
  },
];

export const DEFAULT_LIGHTROOM_FILE_NAMING: LightroomFileNamingSettings = {
  renameEnabled: false,
  preset: 'custom_name_seq',
  template: '{custom_text}_{seq:0001}',
  startNumber: 1,
  customText: 'DSC',
  copyName: '副本',
  metaTitle: '',
  metaAuthor: '',
  metaCamera: 'ILCE-7RM5',
  metaIso: 'ISO100',
  conflictStrategy: 'suffix_dash',
};

const VALID_PRESETS = new Set<string>(LIGHTROOM_PRESETS.map((item) => item.id));
const VALID_CONFLICTS = new Set<string>(LIGHTROOM_CONFLICT_OPTIONS.map((item) => item.id));

export function normalizeLightroomFileNaming(
  raw: unknown,
): LightroomFileNamingSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LIGHTROOM_FILE_NAMING };
  }
  const input = raw as Partial<LightroomFileNamingSettings>;
  const preset: LightroomPresetId =
    typeof input.preset === 'string' && VALID_PRESETS.has(input.preset)
      ? (input.preset as LightroomPresetId)
      : DEFAULT_LIGHTROOM_FILE_NAMING.preset;
  const presetDef = LIGHTROOM_PRESETS.find((item) => item.id === preset);
  const rawTemplate =
    typeof input.template === 'string' && input.template.trim()
      ? input.template.trim()
      : presetDef?.template ?? DEFAULT_LIGHTROOM_FILE_NAMING.template;
  const startNum = Number(input.startNumber);
  const startNumber =
    Number.isFinite(startNum) && startNum >= 0
      ? Math.min(999999, Math.floor(startNum))
      : DEFAULT_LIGHTROOM_FILE_NAMING.startNumber;
  const conflictStrategy: LightroomConflictStrategy =
    typeof input.conflictStrategy === 'string' && VALID_CONFLICTS.has(input.conflictStrategy)
      ? (input.conflictStrategy as LightroomConflictStrategy)
      : DEFAULT_LIGHTROOM_FILE_NAMING.conflictStrategy;

  return {
    renameEnabled: Boolean(input.renameEnabled),
    preset,
    template: rawTemplate,
    startNumber,
    customText:
      typeof input.customText === 'string'
        ? input.customText.slice(0, 80)
        : DEFAULT_LIGHTROOM_FILE_NAMING.customText,
    copyName:
      typeof input.copyName === 'string'
        ? input.copyName.slice(0, 60)
        : DEFAULT_LIGHTROOM_FILE_NAMING.copyName,
    metaTitle:
      typeof input.metaTitle === 'string'
        ? input.metaTitle.slice(0, 80)
        : DEFAULT_LIGHTROOM_FILE_NAMING.metaTitle,
    metaAuthor:
      typeof input.metaAuthor === 'string'
        ? input.metaAuthor.slice(0, 60)
        : DEFAULT_LIGHTROOM_FILE_NAMING.metaAuthor,
    metaCamera:
      typeof input.metaCamera === 'string'
        ? input.metaCamera.slice(0, 60)
        : DEFAULT_LIGHTROOM_FILE_NAMING.metaCamera,
    metaIso:
      typeof input.metaIso === 'string'
        ? input.metaIso.slice(0, 40)
        : DEFAULT_LIGHTROOM_FILE_NAMING.metaIso,
    conflictStrategy,
  };
}

export interface LightroomNamingContext {
  /** 0-based index in current export batch */
  index?: number;
  /** Original file name (e.g. "DSC_0001.jpg" or "DSC_0001") */
  originalFileName?: string;
  /** Task or image creation timestamp (ms) */
  timestamp?: number | Date;
  /** Prompt / task title metadata */
  title?: string;
  /** Author metadata override */
  author?: string;
  /** Camera / AI model name metadata */
  camera?: string;
  /** ISO / quality metadata */
  iso?: string;
  /** Dimensions metadata */
  dimensions?: string;
  /** Copy name override */
  copyName?: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function stripExtension(name: string): string {
  const trimmed = name.trim();
  const match = /^(.+?)\.[a-z0-9]{2,5}$/i.exec(trimmed);
  return match ? match[1] : trimmed;
}

function extractTrailingNumber(stem: string, fallbackSeq: number): string {
  const match = /(\d{1,6})$/.exec(stem);
  if (match) return match[1].padStart(4, '0');
  return String(fallbackSeq).padStart(4, '0');
}

// 运行时当前生效的 Lightroom Classic 命名配置（由 App / store 同步，未初始化时为 null 以保持底层单测兼容）
let activeFileNaming: LightroomFileNamingSettings | null = null;

export function setActiveFileNaming(config: Partial<LightroomFileNamingSettings> | null | undefined): void {
  activeFileNaming = config ? normalizeLightroomFileNaming(config) : null;
}

export function getActiveFileNaming(): LightroomFileNamingSettings | null {
  return activeFileNaming;
}

function sanitizePart(value: string, maxLen = 120): string {
  return sanitizeFileNamePart(value).slice(0, maxLen);
}

/**
 * 生成默认相机出厂风格原始文件名（如 DSC_0001），当启用重命名且用户设置了自定义文字时遵循自定义前缀与起始编号
 */
export function buildDefaultCameraStem(
  seqNumber: number,
  rawOriginal?: string,
  customPrefix = 'DSC',
): string {
  if (rawOriginal && rawOriginal.trim()) {
    const rawTrimmed = rawOriginal.trim();
    const looksLikeCameraFile =
      /\.(jpe?g|png|webp|gif|svg|tiff?|dng|cr[23]|nef|arw|raf|orf|rw2)$/i.test(rawTrimmed) ||
      /^(DSC|IMG|_DSC|_MG|DSCF|DJI_|P\d{3,}|L\d{4,})/i.test(rawTrimmed);
    if (looksLikeCameraFile) {
      const cleaned = sanitizePart(stripExtension(rawTrimmed), 80);
      if (cleaned) return cleaned;
    }
  }
  const prefix = sanitizePart(customPrefix || 'DSC', 60) || 'DSC';
  const padded = String(Math.max(1, seqNumber)).padStart(4, '0');
  return `${prefix}_${padded}`;
}

/**
 * 根据 Lightroom Classic 命名配置生成不含扩展名的目标文件主名
 */
export function formatLightroomFileStem(
  configInput: Partial<LightroomFileNamingSettings> | undefined,
  ctx: LightroomNamingContext = {},
): string {
  const config = normalizeLightroomFileNaming(configInput);
  const index = Math.max(0, Math.floor(ctx.index ?? 0));
  const seqNumber = Math.max(0, config.startNumber) + index;

  // 1. 不勾选重命名：直接沿用原始文件名（相机出厂文件名，如 DSC_0001）
  if (!config.renameEnabled) {
    return buildDefaultCameraStem(seqNumber, ctx.originalFileName, 'DSC');
  }

  const cameraStem = buildDefaultCameraStem(
    seqNumber,
    ctx.originalFileName,
    config.customText,
  );

  const presetDef = LIGHTROOM_PRESETS.find((item) => item.id === config.preset);
  let activeTemplate =
    config.preset === 'custom_template'
      ? config.template || '{custom_text}_{seq:0001}'
      : presetDef?.template || config.template || '{filename}';

  const hasCustomTextOverride =
    Boolean(config.customText && config.customText.trim()) &&
    config.customText.trim() !== 'DSC';

  if (config.preset === 'custom_name' && config.startNumber > 1) {
    activeTemplate = '{custom_text}_{seq:0001}';
  } else if (
    (config.preset === 'shoot_date_time_seq' ||
      config.preset === 'metadata_camera_seq') &&
    hasCustomTextOverride &&
    !activeTemplate.includes('{custom_text}')
  ) {
    activeTemplate = `{custom_text}_${activeTemplate}`;
  }

  const dateObj =
    ctx.timestamp instanceof Date
      ? ctx.timestamp
      : typeof ctx.timestamp === 'number' && Number.isFinite(ctx.timestamp)
      ? new Date(ctx.timestamp)
      : new Date();

  const yyyy = String(dateObj.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = pad2(dateObj.getMonth() + 1);
  const dd = pad2(dateObj.getDate());
  const hh = pad2(dateObj.getHours());
  const min = pad2(dateObj.getMinutes());
  const ss = pad2(dateObj.getSeconds());

  const customText = sanitizePart(config.customText || 'DSC', 60) || 'DSC';
  const copyName = sanitizePart(ctx.copyName || config.copyName || '副本', 40) || '副本';
  const metaTitle =
    sanitizePart(ctx.title || config.metaTitle || cameraStem, 48) || cameraStem;
  const metaAuthor =
    sanitizePart(ctx.author || config.metaAuthor || 'Siluna', 40) || 'Siluna';
  const metaCamera =
    sanitizePart(ctx.camera || config.metaCamera || 'ILCE-7RM5', 40) || 'ILCE-7RM5';
  const metaIso =
    sanitizePart(ctx.iso || config.metaIso || 'ISO100', 24) || 'ISO100';
  const metaDimensions =
    sanitizePart(ctx.dimensions || '1024x1024', 24) || '1024x1024';
  const originalNum = extractTrailingNumber(cameraStem, seqNumber);

  const rendered = activeTemplate.replace(/\{([a-z0-9_:-]+)\}/gi, (full, rawKey: string) => {
    const key = rawKey.trim();
    const lower = key.toLowerCase();

    if (lower === 'filename' || lower === 'original_filename') return cameraStem;
    if (lower === 'original_number') return originalNum;
    if (lower === 'copy_name') return copyName;
    if (lower === 'custom_text') return customText;

    if (lower.startsWith('seq')) {
      const formatPart = key.split(':')[1] || '0001';
      const width = Math.max(1, Math.min(8, formatPart.length));
      return String(seqNumber).padStart(width, '0');
    }

    if (lower.startsWith('date:')) {
      const fmt = key.slice(5);
      switch (fmt) {
        case 'YYYY-MM-DD':
          return `${yyyy}-${mm}-${dd}`;
        case 'YYMMDD':
          return `${yy}${mm}${dd}`;
        case 'YYYY':
          return yyyy;
        case 'MM':
          return mm;
        case 'DD':
          return dd;
        case 'YYYYMMDD':
        default:
          return `${yyyy}${mm}${dd}`;
      }
    }

    if (lower.startsWith('time:')) {
      const fmt = key.slice(5);
      switch (fmt) {
        case 'HH-mm-ss':
          return `${hh}-${min}-${ss}`;
        case 'HHmm':
          return `${hh}${min}`;
        case 'HHmmss':
        default:
          return `${hh}${min}${ss}`;
      }
    }

    if (lower.startsWith('meta:')) {
      const field = lower.slice(5);
      switch (field) {
        case 'title':
          return metaTitle;
        case 'author':
          return metaAuthor;
        case 'camera':
          return metaCamera;
        case 'iso':
          return metaIso;
        case 'dimensions':
          return metaDimensions;
        default:
          return '';
      }
    }

    return full;
  });

  const sanitized = sanitizePart(rendered, 120);
  if (!sanitized) return cameraStem;

  // 若模板不含任何序号/文件名变量且是批量第 2 张起，追加 -序号 避免同批次自撞
  const hasDynamicIndex = /\{(seq|filename|original_filename|original_number)/i.test(
    activeTemplate,
  );
  if (!hasDynamicIndex && index > 0) {
    return `${sanitized}-${index + 1}`;
  }
  return sanitized;
}

/**
 * 为已包含扩展名的文件名添加 Lightroom Classic 风格的 -1, -2 后缀
 */
export function appendLightroomDashSuffix(fileName: string, copyNumber = 1): string {
  const n = Math.max(1, Math.floor(copyNumber));
  const match = /^(.+)(\.[a-z0-9]{2,5})$/i.exec(fileName.trim());
  if (!match) return `${fileName}-${n}`;
  return `${match[1]}-${n}${match[2]}`;
}
