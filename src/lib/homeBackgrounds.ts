/**
 * 首页背景预设与毛玻璃模糊度管理
 */

export type HomeBgPresetId =
  | 'default'
  | 'ink-mist'
  | 'moonlight-silk'
  | 'cinnabar-dawn'
  | 'obsidian-nebula'
  | 'custom';

export interface HomeBgPreset {
  id: HomeBgPresetId;
  name: string;
  subtitle: string;
  /** CSS background / gradient preview */
  previewCss: string;
  /** Scene background layer CSS when active on Home page */
  sceneCss: string;
  /** 预设背景明暗基调，用于自适应前景文字对比度 */
  tone?: 'light' | 'dark';
}

export interface CustomHomeBgItem {
  id: string;
  dataUrl: string;
  createdAt: number;
  tone: 'light' | 'dark';
}

export const DEFAULT_HOME_BG_PRESET: HomeBgPresetId = 'default';
export const DEFAULT_HOME_BG_BLUR = 16;
export const MIN_HOME_BG_BLUR = 0;
export const MAX_HOME_BG_BLUR = 40;

const CUSTOM_BG_STORAGE_KEY = 'siluna_home_custom_bg_v1';
const CUSTOM_BG_LIST_STORAGE_KEY = 'siluna_home_custom_bg_list_v1';
const CUSTOM_BG_ACTIVE_ID_KEY = 'siluna_home_custom_bg_active_id_v1';

let memoryCustomBgList: CustomHomeBgItem[] | null = null;
let memoryActiveCustomBgId: string | null = null;

export const HOME_BG_PRESETS: HomeBgPreset[] = [
  {
    id: 'default',
    name: '默认极简',
    subtitle: '纯净留白 · 原生底色',
    previewCss: 'linear-gradient(135deg, #f5f5f7 0%, #e2e8f0 50%, #1e293b 100%)',
    sceneCss: '',
  },
  {
    id: 'ink-mist',
    name: '远山云水',
    subtitle: '东方水墨 · 宣纸青黛',
    previewCss:
      'radial-gradient(circle at 20% 25%, rgba(148, 163, 184, 0.45), transparent 55%), radial-gradient(circle at 80% 70%, rgba(56, 189, 248, 0.25), transparent 60%), linear-gradient(135deg, #e2e8f0 0%, #cbd5e1 48%, #94a3b8 100%)',
    sceneCss:
      'radial-gradient(ellipse 80% 60% at 18% 22%, rgba(71, 85, 105, 0.28), transparent 60%), radial-gradient(ellipse 75% 55% at 82% 78%, rgba(14, 116, 144, 0.22), transparent 62%), radial-gradient(circle at 52% 42%, rgba(248, 250, 252, 0.45), transparent 65%), linear-gradient(160deg, rgba(226, 232, 240, 0.78) 0%, rgba(203, 213, 225, 0.62) 50%, rgba(148, 163, 184, 0.55) 100%)',
    tone: 'light',
  },
  {
    id: 'moonlight-silk',
    name: '月华流光',
    subtitle: '柔雾丝绸 · 银蓝极光',
    previewCss:
      'radial-gradient(circle at 25% 20%, rgba(129, 140, 248, 0.52), transparent 55%), radial-gradient(circle at 75% 80%, rgba(56, 189, 248, 0.45), transparent 55%), linear-gradient(135deg, #e0e7ff 0%, #dbeafe 50%, #f3e8ff 100%)',
    sceneCss:
      'radial-gradient(ellipse 75% 55% at 22% 20%, rgba(99, 102, 241, 0.28), transparent 60%), radial-gradient(ellipse 70% 60% at 78% 75%, rgba(14, 165, 233, 0.25), transparent 62%), radial-gradient(ellipse 60% 50% at 55% 30%, rgba(168, 85, 247, 0.18), transparent 60%), linear-gradient(145deg, rgba(224, 231, 255, 0.65) 0%, rgba(219, 234, 254, 0.55) 52%, rgba(243, 232, 255, 0.6) 100%)',
    tone: 'light',
  },
  {
    id: 'cinnabar-dawn',
    name: '朱砂晨曦',
    subtitle: '古印暖霞 · 琥珀微光',
    previewCss:
      'radial-gradient(circle at 30% 25%, rgba(239, 68, 68, 0.42), transparent 55%), radial-gradient(circle at 75% 75%, rgba(245, 158, 11, 0.38), transparent 55%), linear-gradient(135deg, #fee2e2 0%, #ffedd5 55%, #fef3c7 100%)',
    sceneCss:
      'radial-gradient(ellipse 70% 55% at 24% 24%, rgba(220, 38, 38, 0.22), transparent 62%), radial-gradient(ellipse 75% 55% at 78% 76%, rgba(217, 119, 6, 0.22), transparent 62%), radial-gradient(circle at 50% 45%, rgba(254, 243, 199, 0.35), transparent 65%), linear-gradient(150deg, rgba(254, 226, 226, 0.55) 0%, rgba(255, 237, 213, 0.5) 55%, rgba(254, 243, 199, 0.52) 100%)',
    tone: 'light',
  },
  {
    id: 'obsidian-nebula',
    name: '深空星云',
    subtitle: '暗夜流光 · 靛青星河',
    previewCss:
      'radial-gradient(circle at 25% 30%, rgba(56, 189, 248, 0.38), transparent 55%), radial-gradient(circle at 75% 70%, rgba(139, 92, 246, 0.42), transparent 55%), linear-gradient(135deg, #0f172a 0%, #1e1b4b 52%, #090d16 100%)',
    sceneCss:
      'radial-gradient(ellipse 75% 55% at 22% 26%, rgba(56, 189, 248, 0.26), transparent 62%), radial-gradient(ellipse 75% 60% at 78% 74%, rgba(139, 92, 246, 0.28), transparent 62%), linear-gradient(155deg, rgba(15, 23, 42, 0.86) 0%, rgba(30, 27, 75, 0.82) 52%, rgba(9, 13, 22, 0.9) 100%)',
    tone: 'dark',
  },
];

const VALID_PRESET_IDS = new Set<string>([
  ...HOME_BG_PRESETS.map((item) => item.id),
  'custom',
]);

export function normalizeHomeBgPreset(value: unknown): HomeBgPresetId {
  if (typeof value === 'string' && VALID_PRESET_IDS.has(value.trim())) {
    return value.trim() as HomeBgPresetId;
  }
  return DEFAULT_HOME_BG_PRESET;
}

export function normalizeHomeBgBlur(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_HOME_BG_BLUR;
  return Math.max(MIN_HOME_BG_BLUR, Math.min(MAX_HOME_BG_BLUR, Math.round(num)));
}

export function getHomeBgPreset(id?: unknown): HomeBgPreset {
  const normalized = normalizeHomeBgPreset(id);
  return (
    HOME_BG_PRESETS.find((item) => item.id === normalized) ?? HOME_BG_PRESETS[0]
  );
}

function isValidCustomItem(item: unknown): item is CustomHomeBgItem {
  if (!item || typeof item !== 'object') return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    typeof r.dataUrl === 'string' &&
    r.dataUrl.startsWith('data:image/')
  );
}

export function readCustomHomeBgList(): CustomHomeBgItem[] {
  if (typeof window === 'undefined') return memoryCustomBgList ?? [];
  try {
    const rawList = window.localStorage.getItem(CUSTOM_BG_LIST_STORAGE_KEY);
    if (rawList) {
      const parsed = JSON.parse(rawList);
      if (Array.isArray(parsed)) {
        const list = parsed.filter(isValidCustomItem).map((item) => ({
          id: item.id,
          dataUrl: item.dataUrl,
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
          tone: item.tone === 'dark' ? ('dark' as const) : ('light' as const),
        }));
        if (memoryCustomBgList && memoryCustomBgList.length > list.length) {
          return memoryCustomBgList;
        }
        memoryCustomBgList = list;
        return list;
      }
    }
    // 兼容旧版单张自定义背景存储并自动迁移为列表首项
    const legacySingle = window.localStorage.getItem(CUSTOM_BG_STORAGE_KEY);
    if (legacySingle && legacySingle.startsWith('data:image/')) {
      const migrated: CustomHomeBgItem = {
        id: 'custom-bg-legacy',
        dataUrl: legacySingle,
        createdAt: 1,
        tone: 'dark',
      };
      memoryCustomBgList = [migrated];
      try {
        window.localStorage.setItem(CUSTOM_BG_LIST_STORAGE_KEY, JSON.stringify([migrated]));
        window.localStorage.setItem(CUSTOM_BG_ACTIVE_ID_KEY, migrated.id);
      } catch {
        // ignore storage quota errors
      }
      return [migrated];
    }
  } catch {
    // ignore
  }
  return memoryCustomBgList ?? [];
}

function persistCustomHomeBgList(list: CustomHomeBgItem[], activeId: string | null): void {
  memoryCustomBgList = list;
  memoryActiveCustomBgId = activeId;
  if (typeof window === 'undefined') return;
  const activeItem = list.find((item) => item.id === activeId) ?? list[list.length - 1] ?? null;
  try {
    if (activeItem) {
      window.localStorage.setItem(CUSTOM_BG_ACTIVE_ID_KEY, activeItem.id);
      window.localStorage.setItem(CUSTOM_BG_STORAGE_KEY, activeItem.dataUrl);
    } else {
      window.localStorage.removeItem(CUSTOM_BG_ACTIVE_ID_KEY);
      window.localStorage.removeItem(CUSTOM_BG_STORAGE_KEY);
    }
  } catch {
    // ignore quota error
  }
  try {
    if (list.length === 0) {
      window.localStorage.removeItem(CUSTOM_BG_LIST_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_BG_LIST_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // 若超出 localStorage 5MB 容量上限，在 localStorage 保留最近若干张，同时内存中完整保留全部上传项
    for (let keep = list.length - 1; keep >= 1; keep -= 1) {
      try {
        window.localStorage.setItem(CUSTOM_BG_LIST_STORAGE_KEY, JSON.stringify(list.slice(-keep)));
        break;
      } catch {
        // try fewer
      }
    }
  }
  window.dispatchEvent(new CustomEvent('siluna:home-custom-bg-changed'));
}

export function readActiveCustomHomeBgId(): string | null {
  const list = readCustomHomeBgList();
  if (list.length === 0) return null;
  if (typeof window !== 'undefined') {
    try {
      const savedId = window.localStorage.getItem(CUSTOM_BG_ACTIVE_ID_KEY);
      if (savedId && list.some((item) => item.id === savedId)) {
        memoryActiveCustomBgId = savedId;
        return savedId;
      }
    } catch {
      // ignore
    }
  }
  if (memoryActiveCustomBgId && list.some((item) => item.id === memoryActiveCustomBgId)) {
    return memoryActiveCustomBgId;
  }
  return list[list.length - 1].id;
}

export function readActiveCustomHomeBg(): CustomHomeBgItem | null {
  const list = readCustomHomeBgList();
  if (list.length === 0) return null;
  const activeId = readActiveCustomHomeBgId();
  return list.find((item) => item.id === activeId) ?? list[list.length - 1] ?? null;
}

export function readCustomHomeBgDataUrl(): string | null {
  const active = readActiveCustomHomeBg();
  if (active) return active.dataUrl;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CUSTOM_BG_STORAGE_KEY);
    return raw && raw.startsWith('data:image/') ? raw : null;
  } catch {
    return null;
  }
}

export function addCustomHomeBgItem(
  dataUrl: string,
  tone: 'light' | 'dark' = 'dark',
): CustomHomeBgItem | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const list = [...readCustomHomeBgList()];
  const newItem: CustomHomeBgItem = {
    id: `custom-bg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    dataUrl,
    createdAt: Date.now(),
    tone,
  };
  list.push(newItem);
  persistCustomHomeBgList(list, newItem.id);
  return newItem;
}

export function selectCustomHomeBgItem(id: string): CustomHomeBgItem | null {
  const list = readCustomHomeBgList();
  const target = list.find((item) => item.id === id) ?? null;
  if (!target) return null;
  persistCustomHomeBgList(list, target.id);
  return target;
}

export function deleteCustomHomeBgItems(ids: string[]): CustomHomeBgItem[] {
  const removeSet = new Set(ids);
  if (removeSet.size === 0) return readCustomHomeBgList();
  const prevActiveId = readActiveCustomHomeBgId();
  const nextList = readCustomHomeBgList().filter((item) => !removeSet.has(item.id));
  const nextActiveId =
    prevActiveId && nextList.some((item) => item.id === prevActiveId)
      ? prevActiveId
      : (nextList[nextList.length - 1]?.id ?? null);
  persistCustomHomeBgList(nextList, nextActiveId);
  return nextList;
}

export function writeCustomHomeBgDataUrl(dataUrl: string | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!dataUrl) {
      persistCustomHomeBgList([], null);
    } else {
      addCustomHomeBgItem(dataUrl, 'dark');
    }
    return true;
  } catch {
    return false;
  }
}

export function getEffectiveHomeBgTone(
  presetId: HomeBgPresetId,
  customItem?: CustomHomeBgItem | null,
): 'light' | 'dark' | null {
  if (presetId === 'default') return null;
  if (presetId === 'custom') {
    const active = customItem ?? readActiveCustomHomeBg();
    return active?.tone ?? 'dark';
  }
  const preset = getHomeBgPreset(presetId);
  return preset.tone ?? null;
}

function estimateCanvasLuminanceTone(source: HTMLImageElement | HTMLCanvasElement): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'dark';
  try {
    const sampleSize = 16;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sampleSize;
    sampleCanvas.height = sampleSize;
    const sCtx = sampleCanvas.getContext('2d');
    if (!sCtx) return 'dark';
    sCtx.drawImage(source, 0, 0, sampleSize, sampleSize);
    const data = sCtx.getImageData(0, 0, sampleSize, sampleSize).data;
    let totalLum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      totalLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      count += 1;
    }
    const avgLum = count > 0 ? totalLum / count : 100;
    return avgLum < 138 ? 'dark' : 'light';
  } catch {
    return 'dark';
  }
}

/**
 * 将用户上传的背景图缩放并压缩为适中体积的 DataURL，同时分析图片明暗基调用于自适应前景文字对比度
 */
export async function compressHomeBgImageFileWithMeta(
  file: File,
): Promise<{ dataUrl: string; tone: 'light' | 'dark' }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取背景图片失败'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { dataUrl: rawDataUrl, tone: 'dark' };
  }

  return await new Promise<{ dataUrl: string; tone: 'light' | 'dark' }>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1440;
        let width = img.naturalWidth || img.width || 1280;
        let height = img.naturalHeight || img.height || 720;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: rawDataUrl, tone: 'dark' });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const tone = estimateCanvasLuminanceTone(canvas);
        const compressed = canvas.toDataURL('image/jpeg', 0.82);
        resolve({
          dataUrl: compressed.startsWith('data:image/') ? compressed : rawDataUrl,
          tone,
        });
      } catch {
        resolve({ dataUrl: rawDataUrl, tone: 'dark' });
      }
    };
    img.onerror = () => resolve({ dataUrl: rawDataUrl, tone: 'dark' });
    img.src = rawDataUrl;
  });
}

export async function compressHomeBgImageFile(file: File): Promise<string> {
  const { dataUrl } = await compressHomeBgImageFileWithMeta(file);
  return dataUrl;
}
