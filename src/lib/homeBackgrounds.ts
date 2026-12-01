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
}

export const DEFAULT_HOME_BG_PRESET: HomeBgPresetId = 'default';
export const DEFAULT_HOME_BG_BLUR = 16;
export const MIN_HOME_BG_BLUR = 0;
export const MAX_HOME_BG_BLUR = 40;

const CUSTOM_BG_STORAGE_KEY = 'siluna_home_custom_bg_v1';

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
  },
  {
    id: 'moonlight-silk',
    name: '月华流光',
    subtitle: '柔雾丝绸 · 银蓝极光',
    previewCss:
      'radial-gradient(circle at 25% 20%, rgba(129, 140, 248, 0.52), transparent 55%), radial-gradient(circle at 75% 80%, rgba(56, 189, 248, 0.45), transparent 55%), linear-gradient(135deg, #e0e7ff 0%, #dbeafe 50%, #f3e8ff 100%)',
    sceneCss:
      'radial-gradient(ellipse 75% 55% at 22% 20%, rgba(99, 102, 241, 0.28), transparent 60%), radial-gradient(ellipse 70% 60% at 78% 75%, rgba(14, 165, 233, 0.25), transparent 62%), radial-gradient(ellipse 60% 50% at 55% 30%, rgba(168, 85, 247, 0.18), transparent 60%), linear-gradient(145deg, rgba(224, 231, 255, 0.65) 0%, rgba(219, 234, 254, 0.55) 52%, rgba(243, 232, 255, 0.6) 100%)',
  },
  {
    id: 'cinnabar-dawn',
    name: '朱砂晨曦',
    subtitle: '古印暖霞 · 琥珀微光',
    previewCss:
      'radial-gradient(circle at 30% 25%, rgba(239, 68, 68, 0.42), transparent 55%), radial-gradient(circle at 75% 75%, rgba(245, 158, 11, 0.38), transparent 55%), linear-gradient(135deg, #fee2e2 0%, #ffedd5 55%, #fef3c7 100%)',
    sceneCss:
      'radial-gradient(ellipse 70% 55% at 24% 24%, rgba(220, 38, 38, 0.22), transparent 62%), radial-gradient(ellipse 75% 55% at 78% 76%, rgba(217, 119, 6, 0.22), transparent 62%), radial-gradient(circle at 50% 45%, rgba(254, 243, 199, 0.35), transparent 65%), linear-gradient(150deg, rgba(254, 226, 226, 0.55) 0%, rgba(255, 237, 213, 0.5) 55%, rgba(254, 243, 199, 0.52) 100%)',
  },
  {
    id: 'obsidian-nebula',
    name: '深空星云',
    subtitle: '暗夜流光 · 靛青星河',
    previewCss:
      'radial-gradient(circle at 25% 30%, rgba(56, 189, 248, 0.38), transparent 55%), radial-gradient(circle at 75% 70%, rgba(139, 92, 246, 0.42), transparent 55%), linear-gradient(135deg, #0f172a 0%, #1e1b4b 52%, #090d16 100%)',
    sceneCss:
      'radial-gradient(ellipse 75% 55% at 22% 26%, rgba(56, 189, 248, 0.26), transparent 62%), radial-gradient(ellipse 75% 60% at 78% 74%, rgba(139, 92, 246, 0.28), transparent 62%), linear-gradient(155deg, rgba(15, 23, 42, 0.86) 0%, rgba(30, 27, 75, 0.82) 52%, rgba(9, 13, 22, 0.9) 100%)',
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

export function readCustomHomeBgDataUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CUSTOM_BG_STORAGE_KEY);
    return raw && raw.startsWith('data:image/') ? raw : null;
  } catch {
    return null;
  }
}

export function writeCustomHomeBgDataUrl(dataUrl: string | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!dataUrl) {
      window.localStorage.removeItem(CUSTOM_BG_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_BG_STORAGE_KEY, dataUrl);
    }
    window.dispatchEvent(new CustomEvent('siluna:home-custom-bg-changed'));
    return true;
  } catch {
    return false;
  }
}

/**
 * 将用户上传的背景图缩放并压缩为适中体积的 DataURL，避免撑满 localStorage
 */
export async function compressHomeBgImageFile(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取背景图片失败'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1920;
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
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.84);
        resolve(compressed.startsWith('data:image/') ? compressed : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}
