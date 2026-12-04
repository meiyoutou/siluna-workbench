import { describe, expect, it } from 'vitest';
import {
  appendLightroomDashSuffix,
  DEFAULT_LIGHTROOM_FILE_NAMING,
  formatLightroomFileStem,
  normalizeLightroomFileNaming,
} from './lightroomFileNaming';

describe('lightroomFileNaming（Lightroom Classic 传统版命名规则）', () => {
  it('默认不勾选重命名，沿用相机出厂原始文件名（如 DSC_0001）', () => {
    const cfg = normalizeLightroomFileNaming(undefined);
    expect(cfg.renameEnabled).toBe(false);
    expect(cfg.conflictStrategy).toBe('suffix_dash');
    expect(formatLightroomFileStem(cfg, { index: 0 })).toBe('DSC_0001');
    expect(formatLightroomFileStem(cfg, { index: 4 })).toBe('DSC_0005');
    expect(
      formatLightroomFileStem(cfg, {
        index: 0,
        originalFileName: 'IMG_2048.JPG',
      }),
    ).toBe('IMG_2048');
  });

  it('勾选重命名后支持内置预设：原始文件名、自定义名称、自定义名称+序号、日期+文件名', () => {
    const ts = new Date(2026, 3, 12, 9, 5, 8);
    expect(
      formatLightroomFileStem(
        {
          ...DEFAULT_LIGHTROOM_FILE_NAMING,
          renameEnabled: true,
          preset: 'filename',
        },
        { index: 0, originalFileName: 'DSC_0001.jpg', timestamp: ts },
      ),
    ).toBe('DSC_0001');

    expect(
      formatLightroomFileStem(
        {
          ...DEFAULT_LIGHTROOM_FILE_NAMING,
          renameEnabled: true,
          preset: 'custom_name',
          customText: '商业人像',
        },
        { index: 0, timestamp: ts },
      ),
    ).toBe('商业人像');

    expect(
      formatLightroomFileStem(
        {
          ...DEFAULT_LIGHTROOM_FILE_NAMING,
          renameEnabled: true,
          preset: 'custom_name_seq',
          customText: '外拍',
          startNumber: 18,
        },
        { index: 2, timestamp: ts },
      ),
    ).toBe('外拍_0020');

    expect(
      formatLightroomFileStem(
        {
          ...DEFAULT_LIGHTROOM_FILE_NAMING,
          renameEnabled: true,
          preset: 'date_filename',
        },
        { index: 0, originalFileName: 'DSC_0001.jpg', timestamp: ts },
      ),
    ).toBe('20260412_DSC_0001');
  });

  it('模板编辑器支持自由拼接文件名、副本名称、序号、拍摄日期时间、元数据与自定义文字', () => {
    const ts = new Date(2026, 3, 12, 16, 42, 9);
    const stem = formatLightroomFileStem(
      {
        ...DEFAULT_LIGHTROOM_FILE_NAMING,
        renameEnabled: true,
        preset: 'custom_template',
        template:
          '{date:YYYY-MM-DD}_{time:HHmmss}_{filename}_{copy_name}_{meta:title}_{meta:author}_{meta:camera}_{meta:iso}_{custom_text}_{seq:001}',
        startNumber: 7,
        customText: 'RAW',
        copyName: '精修版',
        metaAuthor: 'StudioX',
        metaCamera: 'A7RM5',
        metaIso: 'ISO400',
      },
      {
        index: 1,
        originalFileName: 'DSC_0008.jpg',
        timestamp: ts,
        title: '月下竹林',
      },
    );

    expect(stem).toBe(
      '2026-04-12_164209_DSC_0008_精修版_月下竹林_StudioX_A7RM5_ISO400_RAW_008',
    );
  });

  it('冲突策略支持自动加 -1, -2 后缀', () => {
    expect(appendLightroomDashSuffix('DSC_0001.jpg', 1)).toBe('DSC_0001-1.jpg');
    expect(appendLightroomDashSuffix('DSC_0001.jpg', 2)).toBe('DSC_0001-2.jpg');
  });

  it('选择任意内置预设模版时，下方的自定义文字与起始编号均遵循自定义规则', () => {
    const ts = new Date(2026, 3, 12, 9, 5, 8);
    expect(
      formatLightroomFileStem(
        {
          ...DEFAULT_LIGHTROOM_FILE_NAMING,
          renameEnabled: true,
          preset: 'filename',
          customText: '棚拍',
          startNumber: 12,
        },
        { index: 0, timestamp: ts },
      ),
    ).toBe('棚拍_0012');

    expect(
      formatLightroomFileStem(
        {
          ...DEFAULT_LIGHTROOM_FILE_NAMING,
          renameEnabled: true,
          preset: 'custom_name_original',
          customText: '客片',
          startNumber: 25,
        },
        { index: 1, timestamp: ts },
      ),
    ).toBe('客片_0026');

    expect(
      formatLightroomFileStem(
        {
          ...DEFAULT_LIGHTROOM_FILE_NAMING,
          renameEnabled: true,
          preset: 'shoot_date_time_seq',
          customText: '夜景',
          startNumber: 5,
        },
        { index: 0, timestamp: ts },
      ),
    ).toBe('夜景_2026-04-12_090508_005');
  });
});
