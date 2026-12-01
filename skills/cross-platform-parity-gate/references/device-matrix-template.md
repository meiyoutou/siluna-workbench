# 6 端并发仿真门禁与单屏多设备预览模板

## 1. Playwright 6 端矩阵测试模板 (`e2e/device-matrix.e2e.ts`)

将 iPhone、Android 手机、Android 平板、iPad、macOS、Windows 6 种典型形态封装在同一套数据驱动测试中：

```ts
import { expect, test } from '@playwright/test'

export interface DeviceProfile {
  id: string
  name: string
  viewport: { width: number; height: number }
  isMobile: boolean
  hasTouch: boolean
  platformClass: 'mobile' | 'tablet' | 'desktop'
  safeArea: { top: number; bottom: number; left: number; right: number }
}

export const DEVICE_PROFILES: DeviceProfile[] = [
  {
    id: 'iphone-15-pro',
    name: 'iPhone 15 Pro (iOS 手机)',
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    platformClass: 'mobile',
    safeArea: { top: 47, bottom: 34, left: 0, right: 0 },
  },
  {
    id: 'android-pixel-8',
    name: 'Pixel 8 (Android 手机)',
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    platformClass: 'mobile',
    safeArea: { top: 28, bottom: 24, left: 0, right: 0 },
  },
  {
    id: 'android-tablet-11',
    name: 'Android 平板 11" (竖屏)',
    viewport: { width: 800, height: 1280 },
    isMobile: true,
    hasTouch: true,
    platformClass: 'tablet',
    safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
  },
  {
    id: 'ipad-air',
    name: 'iPad Air (iPadOS 平板)',
    viewport: { width: 820, height: 1180 },
    isMobile: true,
    hasTouch: true,
    platformClass: 'tablet',
    safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
  },
  {
    id: 'macos-laptop',
    name: 'macOS MacBook Air (紧凑桌面)',
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    platformClass: 'desktop',
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
  {
    id: 'windows-desktop',
    name: 'Windows 桌面工作台',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    platformClass: 'desktop',
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
]
```

## 2. 单屏 6 端实时预览页 (`public/device-preview.html`)

在项目的 `public/device-preview.html` 放置一个纯静态多设备仿真器，开发时访问 `http://127.0.0.1:5173/device-preview.html` 即可：
- 支持 **「6 端同屏矩阵」** 与 **「单设备 1:1 聚焦」** 一键切换。
- **拟真硬件外壳与大圆角裁切**：内置 iPhone 15 Pro 钛金属机身（含物理动作键/音量键/电源键、`44px` 屏幕圆角裁切、双镜头灵动岛、信号/Wi-Fi/电池状态栏）、Pixel 8 挖孔屏机身、iPad Air 太空灰一体机身、MacBook Air 铝合金底座与显示器支架。
- **模块加载前早绑定平台特征 (`?device=`)**：在 `platform.ts` 初始化阶段读取 `?device=iphone|android-phone|android-tablet|ipad|macos|windows`，确保在桌面浏览器打开同屏预览时，各 iframe 在首帧挂载前即获得真实的 `isIOS`、`isAndroid`、`isMobile`、`isMacOS`、`isTouchDevice` 与 `--safe-area-inset-*`。
- **真机触控指针 1:1 映射 (`pointerType = 'touch'`) + 44px 电容触点环**：触控设备视口内将鼠标 `PointerEvent.prototype.pointerType` 映射为 `'touch'`，并渲染 `44×44px` 电容手指触点指示环，确保画布单指拖拽平移、无悬停粘滞与真机完全一致。
- 提供 **「弹出/收起软键盘 (280px)」** 按钮，一键同时收缩所有触控设备的 `visualViewport.height` 并挂载软键盘遮挡层，直观验证手机与平板输入框抬升及底部导航自动收起。
- 内置 **「🔗 镜像同步」** 引擎：监听任一同源 iframe 的真实 `click`、`input`、`scroll` 事件，提取跨形态语义描述符（优先匹配 `data-skill-id`、`aria-label`、`title`、`placeholder`、按钮文本，兜底 DOM 路径），并通过 `HTMLTextAreaElement.prototype` / `HTMLInputElement.prototype` 原生 setter 驱动 React 受控状态，实现「操作 1 台设备，其余 5 台设备实时同步点击、输入与滚动」。

## 3. 核心断言流示例

```ts
await page.goto('/')
// 1. 首页零横向溢出
expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)

// 2. 按设备真实输入方式（Touch tap vs Pointer click）切换工作区
const workspaceNavBtn = page.getByRole('button', { name: '工作区' }).first()
device.hasTouch ? await workspaceNavBtn.tap() : await workspaceNavBtn.click()
await expect(page.locator('[data-canvas-root]')).toBeVisible()

// 3. 断言首页与工作区输入栏在 280px 软键盘弹起后下缘均高于软键盘顶边（绝不遮挡输入框）
if (device.hasTouch) {
  const inputCard = page.locator('[data-input-card]')
  await inputCard.locator('textarea').tap()
  await page.evaluate(() => (window as any).__setSimulatedKeyboardHeight(280))
  await expect.poll(async () => {
    const box = await inputCard.boundingBox()
    return box ? Math.round(box.y + box.height) : 9999
  }).toBeLessThanOrEqual(device.viewport.height - 280 + 4)
}
```

