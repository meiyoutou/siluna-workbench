import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HOME_BG_BLUR,
  DEFAULT_HOME_BG_PRESET,
  getHomeBgPreset,
  HOME_BG_PRESETS,
  normalizeHomeBgBlur,
  normalizeHomeBgPreset,
} from './homeBackgrounds';

describe('homeBackgrounds（首页背景与玻璃模糊度配置）', () => {
  it('提供默认与多款内置艺术背景预设，非法值自动回退默认', () => {
    expect(HOME_BG_PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(normalizeHomeBgPreset(undefined)).toBe(DEFAULT_HOME_BG_PRESET);
    expect(normalizeHomeBgPreset('invalid-preset')).toBe(DEFAULT_HOME_BG_PRESET);
    expect(normalizeHomeBgPreset('moonlight-silk')).toBe('moonlight-silk');
    expect(getHomeBgPreset('cinnabar-dawn').name).toBe('朱砂晨曦');
  });

  it('玻璃模糊度限制在 0~40px 范围内', () => {
    expect(normalizeHomeBgBlur(undefined)).toBe(DEFAULT_HOME_BG_BLUR);
    expect(normalizeHomeBgBlur(-10)).toBe(0);
    expect(normalizeHomeBgBlur(99)).toBe(40);
    expect(normalizeHomeBgBlur(24.4)).toBe(24);
  });
});
