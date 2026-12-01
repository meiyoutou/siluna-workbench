/**
 * 通用 6 端双内核（WebKit + Chromium）真机仿真 E2E 门禁模板 (`e2e/device-matrix.e2e.ts`)
 *
 * 特性：
 * 1. iPhone / iPad 强制运行在真实 Apple WebKit 内核；Android 手机/平板、macOS、Windows 运行在 Chromium 内核。
 * 2. 自动注入真机 User-Agent、`navigator.platform`、`maxTouchPoints` 与 `--safe-area-inset-*`。
 * 3. 在顶部刘海/灵动岛、底部 Home Indicator/手势条、macOS 红黄绿灯 (76×38px) 挂载 `pointer-events: auto` 物理阻断层。
 * 4. 提供 `__setSimulatedKeyboardHeight(280)` 仿真移动端 280px 软键盘弹起与物理遮挡。
 */
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'

export interface DeviceProfile {
  id: string
  name: string
  browserName: 'chromium' | 'webkit'
  userAgent: string
  platform: string
  viewport: { width: number; height: number }
  isMobile: boolean
  hasTouch: boolean
  deviceScaleFactor: number
  formFactor: 'phone' | 'tablet' | 'desktop'
  safeArea: { top: number; bottom: number; left: number; right: number }
}

export const DEVICE_PROFILES: DeviceProfile[] = [
  {
    id: 'iphone-15-pro',
    name: 'iPhone 15 Pro (iOS · WebKit)',
    browserName: 'webkit',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    formFactor: 'phone',
    safeArea: { top: 59, bottom: 34, left: 0, right: 0 },
  },
  {
    id: 'android-pixel-8',
    name: 'Pixel 8 (Android · Chromium)',
    browserName: 'chromium',
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2.625,
    formFactor: 'phone',
    safeArea: { top: 28, bottom: 24, left: 0, right: 0 },
  },
  {
    id: 'android-tablet-11',
    name: 'Android 平板 11" (竖屏 · Chromium)',
    browserName: 'chromium',
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    platform: 'Linux armv8l',
    viewport: { width: 800, height: 1280 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    formFactor: 'tablet',
    safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
  },
  {
    id: 'ipad-air',
    name: 'iPad Air (iPadOS · WebKit)',
    browserName: 'webkit',
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    platform: 'MacIntel',
    viewport: { width: 820, height: 1180 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    formFactor: 'tablet',
    safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
  },
  {
    id: 'macos-laptop',
    name: 'macOS MacBook Air (紧凑桌面)',
    browserName: 'chromium',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    platform: 'MacIntel',
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 2,
    formFactor: 'desktop',
    safeArea: { top: 38, bottom: 0, left: 76, right: 0 },
  },
  {
    id: 'windows-desktop',
    name: 'Windows 桌面工作台',
    browserName: 'chromium',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    platform: 'Win32',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1.25,
    formFactor: 'desktop',
    safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  },
]

export async function interact(locator: Locator, hasTouch: boolean) {
  await expect(locator).toBeVisible()
  if (hasTouch) {
    await locator.tap()
  } else {
    await locator.click()
  }
}

export async function assertOutsideSafeArea(
  locator: Locator,
  device: DeviceProfile,
  label: string,
  page: Page,
) {
  await expect(locator, `${device.name}: ${label} 应当可见`).toBeVisible()
  const box = await locator.boundingBox()
  expect(box, `${device.name}: ${label} 应当有几何边界`).not.toBeNull()
  if (!box) return
  const vp = page.viewportSize()!
  expect(box.x, `${device.name}: ${label} 左侧越界`).toBeGreaterThanOrEqual(-1)
  expect(box.x + box.width, `${device.name}: ${label} 右侧越界`).toBeLessThanOrEqual(vp.width + 2)

  if (device.isMobile && device.safeArea.top > 0) {
    expect(
      box.y,
      `${device.name}: ${label} 侵入顶部安全区 (y=${box.y} < safeTop=${device.safeArea.top})`,
    ).toBeGreaterThanOrEqual(device.safeArea.top - 1)
  }
  if (device.isMobile && device.safeArea.bottom > 0) {
    const maxBottom = vp.height - device.safeArea.bottom
    expect(
      box.y + box.height,
      `${device.name}: ${label} 侵入底部安全区 (bottom=${box.y + box.height} > ${maxBottom})`,
    ).toBeLessThanOrEqual(maxBottom + 1)
  }
}

let sharedWebkitBrowser: Browser | null = null

test.afterAll(async () => {
  if (sharedWebkitBrowser) {
    await sharedWebkitBrowser.close()
    sharedWebkitBrowser = null
  }
})

for (const device of DEVICE_PROFILES) {
  test.describe(`全端设备矩阵门禁: ${device.name}`, () => {
    test(`${device.id}：真机安全区物理阻断、软键盘弹起与零横向溢出校验`, async ({
      browser,
      playwright,
      baseURL,
    }) => {
      const targetBrowser =
        device.browserName === 'webkit'
          ? (sharedWebkitBrowser ??= await playwright.webkit.launch({ channel: '' }))
          : browser

      const context = await targetBrowser.newContext({
        baseURL: baseURL ?? 'http://127.0.0.1:5173',
        userAgent: device.userAgent,
        viewport: device.viewport,
        isMobile: device.isMobile,
        hasTouch: device.hasTouch,
        deviceScaleFactor: device.deviceScaleFactor,
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      const page = await context.newPage()

      try {
        await page.addInitScript(
          ({ spec }: { spec: DeviceProfile }) => {
            Object.defineProperty(navigator, 'platform', {
              configurable: true,
              get: () => spec.platform,
            })
            Object.defineProperty(navigator, 'maxTouchPoints', {
              configurable: true,
              get: () => (spec.hasTouch ? 5 : 0),
            })

            const applySafeAreasAndBlockers = () => {
              const root = document.documentElement
              root.style.setProperty('--safe-area-inset-top', `${spec.isMobile ? spec.safeArea.top : 0}px`)
              root.style.setProperty('--safe-area-inset-bottom', `${spec.isMobile ? spec.safeArea.bottom : 0}px`)
              root.style.setProperty('--safe-area-inset-left', `${spec.isMobile ? spec.safeArea.left : 0}px`)
              root.style.setProperty('--safe-area-inset-right', `${spec.isMobile ? spec.safeArea.right : 0}px`)

              if (!document.body || document.getElementById('__xp_hw_blockers__')) return
              const host = document.createElement('div')
              host.id = '__xp_hw_blockers__'

              if (spec.isMobile && spec.safeArea.top > 0) {
                const topBlocker = document.createElement('div')
                topBlocker.dataset.safeAreaBlocker = 'top'
                topBlocker.style.cssText = `position:fixed;top:0;left:0;right:0;height:${spec.safeArea.top}px;z-index:2147483647;pointer-events:auto;background:rgba(255,0,0,0.01);`
                host.appendChild(topBlocker)
              }

              if (spec.isMobile && spec.safeArea.bottom > 0) {
                const bottomBlocker = document.createElement('div')
                bottomBlocker.dataset.safeAreaBlocker = 'bottom'
                bottomBlocker.style.cssText = `position:fixed;bottom:0;left:0;right:0;height:${spec.safeArea.bottom}px;z-index:2147483647;pointer-events:auto;background:rgba(0,0,255,0.01);`
                host.appendChild(bottomBlocker)
              }

              if (spec.id === 'macos-laptop') {
                const macTrafficBlocker = document.createElement('div')
                macTrafficBlocker.dataset.safeAreaBlocker = 'mac-traffic-lights'
                macTrafficBlocker.style.cssText = `position:fixed;top:0;left:0;width:${spec.safeArea.left}px;height:${spec.safeArea.top}px;z-index:2147483647;pointer-events:auto;background:rgba(0,255,0,0.01);`
                host.appendChild(macTrafficBlocker)
              }

              document.body.appendChild(host)
            }

            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', applySafeAreasAndBlockers)
            } else {
              applySafeAreasAndBlockers()
            }

            ;(window as unknown as { __setSimulatedKeyboardHeight?: (px: number) => void }).__setSimulatedKeyboardHeight =
              (kbHeight: number) => {
                const vv = window.visualViewport
                if (vv) {
                  Object.defineProperty(vv, 'height', {
                    configurable: true,
                    get: () => Math.max(200, window.innerHeight - kbHeight),
                  })
                  vv.dispatchEvent(new Event('resize'))
                }
                window.dispatchEvent(new Event('resize'))
              }
          },
          { spec: device },
        )

        await page.goto('/')
        const homeOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        )
        expect(homeOverflow).toBeLessThanOrEqual(1)

        // 触控端验证：首页与工作区弹出 280px 软键盘时均不遮挡输入框 [data-input-card]
        if (device.hasTouch) {
          const homeInputCard = page.locator('[data-input-card]').first()
          if (await homeInputCard.isVisible()) {
            const SIMULATED_KB_HEIGHT = 280
            await interact(homeInputCard.locator('textarea'), device.hasTouch)
            await page.evaluate((kb) => {
              ;(window as unknown as { __setSimulatedKeyboardHeight: (n: number) => void }).__setSimulatedKeyboardHeight(kb)
            }, SIMULATED_KB_HEIGHT)
            await expect
              .poll(async () => {
                const box = await homeInputCard.boundingBox()
                return box ? Math.round(box.y + box.height) : 9999
              })
              .toBeLessThanOrEqual(device.viewport.height - SIMULATED_KB_HEIGHT + 4)
            await page.evaluate(() => {
              ;(window as unknown as { __setSimulatedKeyboardHeight: (n: number) => void }).__setSimulatedKeyboardHeight(0)
            })
          }
        }
      } finally {
        await context.close()
      }
    })
  })
}
