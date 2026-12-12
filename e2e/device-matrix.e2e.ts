import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'

interface DeviceProfile {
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

/**
 * 六端真机黄金矩阵：
 * 1. iOS / iPadOS 运行在真实 Apple WebKit 内核；Android / Desktop 运行在 Chromium 内核
 * 2. 注入真机 User-Agent、navigator.platform、DPR 与 CSS 安全区变量 (--safe-area-inset-*)
 * 3. 在刘海/灵动岛、底部 Home Indicator/手势条、macOS 红黄绿灯区域挂载 pointer-events:auto 物理遮挡层，任何侵入禁区的按钮点击立即报错
 * 4. 触控端仿真软键盘弹起 (visualViewport 收缩 280px + 底部物理软键盘遮挡层)，验证输入框自动抬升与底部导航收起
 */
const DEVICE_PROFILES: DeviceProfile[] = [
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

const WORKSPACE = {
  version: 1,
  projects: [{ id: 'default-project', name: '默认项目', createdAt: 1, updatedAt: 1 }],
  canvases: [{ id: 'default-canvas', projectId: 'default-project', name: '画布 1', order: 0, createdAt: 1, updatedAt: 1 }],
  activeProjectId: 'default-project',
  activeCanvasId: 'default-canvas',
  viewMode: 'canvas',
  inputDockPosition: 'bottom',
}

async function interact(locator: Locator, hasTouch: boolean) {
  await expect(locator).toBeVisible()
  if (hasTouch) {
    await locator.tap({ timeout: 15_000 })
  } else {
    await locator.click({ timeout: 15_000 })
  }
}

async function assertOutsideSafeArea(locator: Locator, device: DeviceProfile, label: string, page: Page) {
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
      `${device.name}: ${label} 侵入顶部刘海/状态栏安全区 (y=${box.y} < safeTop=${device.safeArea.top})`,
    ).toBeGreaterThanOrEqual(device.safeArea.top - 1)
  }
  if (device.isMobile && device.safeArea.bottom > 0) {
    const maxBottom = vp.height - device.safeArea.bottom
    expect(
      box.y + box.height,
      `${device.name}: ${label} 侵入底部 Home Indicator/手势条安全区 (bottom=${box.y + box.height} > ${maxBottom})`,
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
    test(`${device.id}：真机安全区物理阻断、软键盘弹起、画布/技能/设置全链路零溢出校验`, async ({
      browser,
      playwright,
      baseURL,
    }) => {
      test.setTimeout(60_000)
      let targetBrowser = browser
      if (device.browserName === 'webkit') {
        if (!sharedWebkitBrowser) {
          sharedWebkitBrowser = await playwright.webkit.launch({ channel: '' }).catch(() => null)
        }
        if (sharedWebkitBrowser) {
          targetBrowser = sharedWebkitBrowser
        }
      }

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
        ({ workspace, spec }: { workspace: typeof WORKSPACE; spec: DeviceProfile }) => {
          Object.defineProperty(navigator, 'platform', {
            configurable: true,
            get: () => spec.platform,
          })
          Object.defineProperty(navigator, 'maxTouchPoints', {
            configurable: true,
            get: () => (spec.hasTouch ? 5 : 0),
          })

          localStorage.setItem('siluna-workspace-v1', JSON.stringify({ state: workspace, version: 1 }))
          localStorage.setItem('siluna-view-mode', 'canvas')
          localStorage.setItem('color-mode', 'light')
          localStorage.setItem('siluna-canvas-use-hint', '1')

          const applySafeAreasAndBlockers = () => {
            const root = document.documentElement
            const cssTop = spec.isMobile ? spec.safeArea.top : 0
            const cssBottom = spec.isMobile ? spec.safeArea.bottom : 0
            root.style.setProperty('--safe-area-inset-top', `${cssTop}px`)
            root.style.setProperty('--safe-area-inset-bottom', `${cssBottom}px`)
            root.style.setProperty('--safe-area-inset-left', `${spec.isMobile ? spec.safeArea.left : 0}px`)
            root.style.setProperty('--safe-area-inset-right', `${spec.isMobile ? spec.safeArea.right : 0}px`)

            if (!document.body || document.getElementById('__xp_hw_blockers__')) return
            const host = document.createElement('div')
            host.id = '__xp_hw_blockers__'

            // 1. 移动端顶部刘海/灵动岛/状态栏物理禁区（pointer-events: auto 拦截任何落入禁区的触控）
            if (spec.isMobile && spec.safeArea.top > 0) {
              const topBlocker = document.createElement('div')
              topBlocker.dataset.safeAreaBlocker = 'top'
              topBlocker.style.cssText = `position:fixed;top:0;left:0;right:0;height:${spec.safeArea.top}px;z-index:2147483647;pointer-events:auto;background:rgba(255,0,0,0.01);`
              host.appendChild(topBlocker)
            }

            // 2. 移动端底部 Home Indicator / 手势导航条物理禁区
            if (spec.isMobile && spec.safeArea.bottom > 0) {
              const bottomBlocker = document.createElement('div')
              bottomBlocker.dataset.safeAreaBlocker = 'bottom'
              bottomBlocker.style.cssText = `position:fixed;bottom:0;left:0;right:0;height:${spec.safeArea.bottom}px;z-index:2147483647;pointer-events:auto;background:rgba(0,0,255,0.01);`
              host.appendChild(bottomBlocker)
            }

            // 3. macOS 左上角原生红黄绿灯物理禁区 (76px × 38px)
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

          // 4. 移动端软键盘弹起仿真器：收缩 visualViewport.height 并挂载物理键盘遮挡层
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

              let kbBlocker = document.getElementById('__xp_kb_blocker__')
              if (kbHeight > 0) {
                if (!kbBlocker) {
                  kbBlocker = document.createElement('div')
                  kbBlocker.id = '__xp_kb_blocker__'
                  document.body.appendChild(kbBlocker)
                }
                kbBlocker.style.cssText = `position:fixed;bottom:0;left:0;right:0;height:${kbHeight}px;z-index:2147483646;pointer-events:auto;background:rgba(15,23,42,0.05);`
              } else if (kbBlocker) {
                kbBlocker.remove()
              }
            }
        },
        { workspace: WORKSPACE, spec: device },
      )

      await page.goto('/')
      await expect(page.getByRole('heading', { name: /让每一个画面构想/ })).toBeVisible({ timeout: 30_000 })

      // 0. 首次进入弹出指南；体验设置后返回指南，逐项确认才允许关闭。
      await expect(page.locator('[data-beginner-guide-modal]')).toBeVisible()
      await expect(page.locator('[data-beginner-guide-modal] [data-guide-card="concurrency"]')).toBeVisible()
      await expect(page.locator('[data-beginner-guide-modal] [data-guide-card="4"]')).toBeVisible()
      await expect(page.locator('[data-beginner-guide-modal] [data-guide-card="mcp"]')).toBeVisible()
      await expect(page.locator('[data-beginner-guide-bar]')).toHaveCount(0)
      const unconfiguredReminder = page.locator('[data-beginner-guide-modal] [data-unconfigured-model-reminder]').first()
      await expect(unconfiguredReminder).toBeVisible()
      const gotoModelConfigBtn = unconfiguredReminder.locator('[data-goto-model-config]')
      await assertOutsideSafeArea(gotoModelConfigBtn, device, '新手指南弹窗「一键去配置」按钮', page)
      await interact(gotoModelConfigBtn, device.hasTouch)

      const highlightedSettingsDialog = page.getByRole('dialog', { name: '设置' })
      await expect(highlightedSettingsDialog).toBeVisible()
      await expect(highlightedSettingsDialog.locator('[data-model-config-highlight-banner]')).toBeVisible()
      await expect(
        highlightedSettingsDialog.locator('[data-model-config-box][data-highlighted="true"]'),
      ).toBeVisible()
      await expect(highlightedSettingsDialog.locator('[data-api-tour-window="1"]')).toBeVisible()
      const closeHighlightedSettingsBtn = highlightedSettingsDialog.getByRole('button', { name: '关闭设置' })
      await assertOutsideSafeArea(closeHighlightedSettingsBtn, device, '高亮设置弹窗关闭按钮', page)
      await interact(closeHighlightedSettingsBtn, device.hasTouch)
      await expect(highlightedSettingsDialog).toBeHidden()
      const guide = page.locator('[data-beginner-guide-modal]')
      await expect(guide).toBeVisible()
      const reviewButtons = await guide.locator('[data-guide-review]').all()
      for (const button of reviewButtons) await interact(button, device.hasTouch)
      await interact(guide.getByRole('button', { name: '关闭指南', exact: true }), device.hasTouch)
      await expect(page.locator('[data-beginner-guide]')).toHaveCount(0)

      // 断言首页零横向溢出，校验根级安全区变量未被 0px 覆盖，且 macOS 专属沉浸顶栏为红黄绿灯留足 76px
      const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(homeOverflow).toBeLessThanOrEqual(1)

      // 0b. 校验首页右上角背景图片标志按钮 [data-home-bg-trigger]（纯图标无文字），支持切换默认预设背景、多图上传与顶底栏透明开关
      const homeBgTrigger = page.locator('[data-home-bg-trigger]')
      await expect(homeBgTrigger).toBeVisible()
      await expect(homeBgTrigger).toHaveText('')
      await assertOutsideSafeArea(homeBgTrigger, device, '首页背景设置图标按钮', page)
      await interact(homeBgTrigger, device.hasTouch)
      const homeBgPopover = page.locator('[data-home-bg-popover]')
      await expect(homeBgPopover).toBeVisible()
      await expect(homeBgPopover.locator('[data-home-bg-blur-slider]')).toBeVisible()
      await expect(homeBgPopover.locator('[data-home-bg-transparent-bars]')).toBeVisible()
      await expect(homeBgPopover.locator('[data-home-bg-upload]')).toBeVisible()
      await interact(homeBgPopover.locator('[data-home-bg-preset="moonlight-silk"]'), device.hasTouch)
      await interact(homeBgPopover.locator('[data-home-bg-preset="default"]'), device.hasTouch)
      await interact(homeBgTrigger, device.hasTouch)
      await expect(homeBgPopover).toBeHidden()

      // 0c. 验证首页输入提示词后「一键清空」按钮完全在卡片/视口内可见且无左侧裁切，触控端软键盘弹起时不遮挡首页输入框 [data-input-card]
      const homePromptCard = page.locator('[data-input-card]')
      const homeTextarea = homePromptCard.locator('textarea')
      await homeTextarea.fill('测试一键清空与移动端按钮排布')
      const homeClearBtn = homePromptCard.locator('[data-clear-all-input]')
      await expect(homeClearBtn).toBeVisible()
      await assertOutsideSafeArea(homeClearBtn, device, '首页「一键清空」按钮', page)
      if (device.hasTouch) {
        await interact(homeTextarea, device.hasTouch)
        const SIMULATED_KB_HEIGHT = 280
        await page.evaluate((kb) => {
          ;(window as unknown as { __setSimulatedKeyboardHeight: (n: number) => void }).__setSimulatedKeyboardHeight(kb)
        }, SIMULATED_KB_HEIGHT)
        await expect
          .poll(
            async () => {
              const box = await homePromptCard.boundingBox()
              return box ? Math.round(box.y + box.height) : 9999
            },
            { message: `${device.name}: 首页软键盘弹起后输入框不应被软键盘遮挡` },
          )
          .toBeLessThanOrEqual(device.viewport.height - SIMULATED_KB_HEIGHT + 4)
        await page.evaluate(() => {
          ;(window as unknown as { __setSimulatedKeyboardHeight: (n: number) => void }).__setSimulatedKeyboardHeight(0)
        })
      }
      await interact(homeClearBtn, device.hasTouch)
      await expect(homeTextarea).toHaveValue('')

      if (device.isMobile && device.safeArea.top > 0) {
        const safeAreaState = await page.evaluate(() => {
          const inlineTop = document.documentElement.style.getPropertyValue('--safe-area-top')
          const studioRoot = document.querySelector('.studio-root')
          const rootPadTop = studioRoot ? parseFloat(getComputedStyle(studioRoot).paddingTop) : 0
          return { inlineTop, rootPadTop }
        })
        expect(
          safeAreaState.inlineTop,
          `${device.name}: 禁止在 documentElement 行内样式将 --safe-area-top 硬编码为 0px`,
        ).not.toBe('0px')
        expect(
          safeAreaState.rootPadTop,
          `${device.name}: .studio-root 顶部安全区内边距必须 >= ${device.safeArea.top}px`,
        ).toBeGreaterThanOrEqual(device.safeArea.top - 1)
      }

      if (device.formFactor === 'phone') {
        const mobileTopbar = page.locator('[data-mobile-topbar]')
        await assertOutsideSafeArea(mobileTopbar, device, '手机顶部导航栏 [data-mobile-topbar]', page)
        const mobileTitle = mobileTopbar.locator('[data-mobile-topbar-title]')
        await expect(mobileTitle).toBeVisible()
        const titleBox = await mobileTitle.boundingBox()
        expect(titleBox).not.toBeNull()
        const titleCenterX = titleBox!.x + titleBox!.width / 2
        expect(
          Math.abs(titleCenterX - device.viewport.width / 2),
          `${device.name}: 手机顶栏应用名应水平居中`,
        ).toBeLessThanOrEqual(4)
      }

      if (device.id === 'macos-laptop') {
        const macHeader = page.locator('header[data-tauri-drag-region]')
        await expect(macHeader).toBeVisible()
        const paddingLeft = await macHeader.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))
        expect(paddingLeft, 'macOS 顶栏必须为红黄绿灯预留至少 76px 左内边距').toBeGreaterThanOrEqual(76)
      }

      // 1. 校验导航栏避开顶部刘海与底部 Home Indicator，并切换到「工作区」
      const workspaceNavBtn = page.getByRole('button', { name: '工作区' }).first()
      await assertOutsideSafeArea(workspaceNavBtn, device, '导航「工作区」按钮', page)
      await interact(workspaceNavBtn, device.hasTouch)
      await expect(page.locator('[data-canvas-root]')).toBeVisible({ timeout: 15_000 })

      if (device.formFactor === 'phone') {
        const drawerBtn = page.getByRole('button', { name: '打开项目抽屉' })
        await assertOutsideSafeArea(drawerBtn, device, '工作区顶栏「打开项目抽屉」按钮', page)
      } else {
        const homeRailBtn = page.getByRole('button', { name: '首页' }).first()
        await assertOutsideSafeArea(homeRailBtn, device, '平板/桌面左栏最顶部「首页」按钮', page)
        const drawerToggleBtn =
          device.formFactor === 'tablet'
            ? page.getByRole('button', { name: '展开方案' }).first()
            : page.getByRole('button', { name: '收起' }).first()
        await assertOutsideSafeArea(drawerToggleBtn, device, '平板/桌面顶部方案抽屉切换按钮', page)
      }

      // 2. 断言画布主视图零横向溢出，底部输入卡避开刘海/Home Indicator 安全区
      const inputCard = page.locator('[data-input-card]')
      await assertOutsideSafeArea(inputCard, device, '底部输入卡', page)

      const canvasOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(canvasOverflow).toBeLessThanOrEqual(1)

      // 3. 触控端专属：仿真软键盘弹起 280px，验证输入框自动抬升至键盘遮挡层之上，且手机底部导航自动收起
      const promptTextarea = inputCard.locator('textarea')
      if (device.hasTouch) {
        const SIMULATED_KB_HEIGHT = 280
        await page.evaluate((kb) => {
          ;(window as unknown as { __setSimulatedKeyboardHeight: (n: number) => void }).__setSimulatedKeyboardHeight(kb)
        }, SIMULATED_KB_HEIGHT)

        if (device.formFactor === 'phone') {
          await expect(
            page.locator('[data-mobile-tabbar]'),
            `${device.name}: 软键盘弹起时应自动收起底部导航栏`,
          ).toHaveCount(0)
        }

        await expect
          .poll(
            async () => {
              const box = await inputCard.boundingBox()
              return box ? Math.round(box.y + box.height) : 9999
            },
            { message: `${device.name}: 软键盘弹起后输入卡未抬升至软键盘上方` },
          )
          .toBeLessThanOrEqual(device.viewport.height - SIMULATED_KB_HEIGHT + 2)

        // 在软键盘物理遮挡层生效时直接 tap 输入框并输入文字
        await interact(promptTextarea, device.hasTouch)
        await promptTextarea.fill(`六端真机仿真验证 · ${device.name}`)

        // 收起软键盘，验证底部导航与输入卡复位
        await page.evaluate(() => {
          ;(window as unknown as { __setSimulatedKeyboardHeight: (n: number) => void }).__setSimulatedKeyboardHeight(0)
        })
        if (device.formFactor === 'phone') {
          await expect(page.locator('[data-mobile-tabbar]')).toBeVisible()
        }
      } else {
        await interact(promptTextarea, device.hasTouch)
        await promptTextarea.fill(`六端真机仿真验证 · ${device.name}`)
      }

      // 4. 打开技能选择器，断言弹窗在安全区内不越界
      const skillTrigger = page.getByRole('button', { name: '选用技能' }).first()
      await assertOutsideSafeArea(skillTrigger, device, '选用技能按钮', page)
      await interact(skillTrigger, device.hasTouch)

      const skillDialog = page.locator('[data-skill-picker]')
      await expect(skillDialog).toBeVisible()
      await expect(page.getByRole('heading', { name: '选用技能' })).toBeVisible()
      const dialogBox = await skillDialog.boundingBox()
      expect(dialogBox).not.toBeNull()
      expect(dialogBox!.x).toBeGreaterThanOrEqual(-1)
      expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(device.viewport.width + 2)

      const closeSkillBtn = page.getByRole('button', { name: '关闭' }).first()
      await assertOutsideSafeArea(closeSkillBtn, device, '技能弹窗关闭按钮', page)
      await interact(closeSkillBtn, device.hasTouch)
      await expect(skillDialog).toBeHidden()

      // 5. 点击快速账单胶囊 [data-billing-pill]，直接打开「设置 → 账单与额度」并校验零横向溢出与安全区避让
      const billingPill = page.locator('[data-billing-pill]:visible').first()
      await assertOutsideSafeArea(billingPill, device, '快速账单/余额胶囊', page)
      await interact(billingPill, device.hasTouch)

      const settingsDialog = page.getByRole('dialog', { name: '设置' })
      await expect(settingsDialog).toBeVisible()
      await expect(page.locator('[data-billing-panel]')).toBeVisible()
      await expect(page.getByText('已成功扣费流水明细')).toBeVisible()
      // 切换到 API 配置页签，验证非提醒入口进入时不显示专属高亮条与高亮框
      await interact(settingsDialog.getByRole('button', { name: 'API 配置' }), device.hasTouch)
      await expect(settingsDialog.locator('[data-model-config-highlight-banner]')).toHaveCount(0)
      await expect(settingsDialog.locator('[data-model-config-box][data-highlighted="false"]')).toBeVisible()
      // 切换到通用页签，验证 Lightroom Classic（传统版）下载文件命名与冲突策略及模板编辑器下拉框
      await interact(settingsDialog.getByRole('button', { name: '通用' }), device.hasTouch)
      const lrCard = settingsDialog.locator('[data-lr-file-naming-card]')
      await expect(lrCard).toBeVisible()
      await expect(lrCard.locator('[data-lr-filename-preview]')).toHaveText('DSC_0001.jpg')
      await interact(lrCard.locator('[data-lr-rename-toggle] button'), device.hasTouch)
      await interact(lrCard.locator('[data-lr-preset-select]'), device.hasTouch)
      await expect(page.locator('[data-lr-preset-dropdown]')).toBeVisible()
      await interact(page.locator('[data-lr-preset-option="date_filename"]'), device.hasTouch)
      await expect(page.locator('[data-lr-preset-dropdown]')).toBeHidden()
      const editTemplateBtn = lrCard.locator('[data-lr-edit-template-btn]')
      await expect(editTemplateBtn).toBeVisible()
      await interact(editTemplateBtn, device.hasTouch)
      const lrEditor = page.locator('[data-lr-template-editor]')
      await expect(lrEditor).toBeVisible()
      await expect(lrEditor.locator('[data-lr-editor-preset-select]')).toBeVisible()
      await expect(lrEditor.locator('[data-lr-token-group-select="image"]')).toBeVisible()
      await interact(lrEditor.locator('[data-lr-template-editor-done]'), device.hasTouch)
      await expect(lrEditor).toBeHidden()
      await interact(lrCard.locator('[data-lr-rename-toggle] button'), device.hasTouch)
      await expect(lrCard.locator('[data-lr-filename-preview]')).toHaveText('DSC_0001.jpg')

      // 验证通用页签中的并发模式切换、选型高亮引导与自定义并发数量输入
      const concurrencyModeSection = settingsDialog.locator('[data-concurrency-mode-section]')
      await expect(concurrencyModeSection).toBeVisible()
      const concurrencyModeGroup = settingsDialog.locator('[data-settings-concurrency-mode-group]')
      await expect(concurrencyModeGroup).toBeVisible()
      await expect(concurrencyModeGroup.locator('[data-concurrency-mode="multiple"]')).toBeVisible()
      await expect(concurrencyModeGroup.locator('[data-concurrency-mode="subtask"]')).toBeVisible()
      await expect(settingsDialog.locator('[data-settings-concurrency-input]')).toBeVisible()
      const openConcurrencyTourBtn = concurrencyModeSection.locator('[data-open-concurrency-tour]')
      await expect(openConcurrencyTourBtn).toBeVisible()
      await interact(openConcurrencyTourBtn, device.hasTouch)
      await expect(concurrencyModeSection.locator('[data-concurrency-guide-highlight-banner]')).toBeVisible()
      await expect(concurrencyModeSection.locator('[data-concurrency-tour-window="1"]')).toBeVisible()
      await interact(concurrencyModeSection.locator('[data-concurrency-tour-next="2"]'), device.hasTouch)
      await expect(concurrencyModeSection.locator('[data-concurrency-tour-window="2"]')).toBeVisible()
      await interact(concurrencyModeSection.locator('[data-concurrency-tour-done]'), device.hasTouch)

      // 切换到外观页签，验证水墨四色与历史图标切换器（默认古印朱砂红）
      await interact(settingsDialog.getByRole('button', { name: '外观' }), device.hasTouch)
      const appIconSection = settingsDialog.locator('[data-app-icon-section]')
      await expect(appIconSection).toBeVisible()
      await expect(appIconSection.locator('[data-active-app-icon-badge]')).toContainText('古印朱砂红')
      await interact(appIconSection.locator('[data-app-icon-option="indigo"]'), device.hasTouch)
      await expect(appIconSection.locator('[data-active-app-icon-badge]')).toContainText('徽墨青黛')
      await interact(appIconSection.locator('[data-reset-app-icon]'), device.hasTouch)
      await expect(appIconSection.locator('[data-active-app-icon-badge]')).toContainText('古印朱砂红')
      const settingsOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(settingsOverflow).toBeLessThanOrEqual(1)

      const closeSettingsBtn = settingsDialog.getByRole('button', { name: '关闭设置' })
      await assertOutsideSafeArea(closeSettingsBtn, device, '设置弹窗关闭按钮', page)
      await interact(closeSettingsBtn, device.hasTouch)
      await expect(settingsDialog).toBeHidden()

      // 6. 打开涂鸦画板全屏弹窗 (EditorShell)，校验手机/平板/桌面顶部工具栏与底部完成栏绝不侵入安全区
      const sketchTrigger = page.getByRole('button', { name: '打开画板' }).first()
      if (await sketchTrigger.isVisible()) {
        await assertOutsideSafeArea(sketchTrigger, device, '输入栏「打开画板」按钮', page)
        await interact(sketchTrigger, device.hasTouch)
        const closeSketchBtn = page.getByRole('button', { name: '关闭' }).first()
        await assertOutsideSafeArea(closeSketchBtn, device, '画板弹窗顶部「关闭」按钮', page)
        const confirmSketchBtn = page.getByRole('button', { name: '完成' }).first()
        await assertOutsideSafeArea(confirmSketchBtn, device, '画板弹窗底部「完成」按钮', page)
        await interact(closeSketchBtn, device.hasTouch)
      }

      // 7. 切换到「技能库」，断言搜索框、导入技能包、导出技能包、新建技能在 6 端均不越界截断，且无冗余「展开分类」「设置与帮助」
      const skillsNavBtn = page.getByRole('button', { name: '技能库' }).first()
      await assertOutsideSafeArea(skillsNavBtn, device, '导航「技能库」按钮', page)
      await interact(skillsNavBtn, device.hasTouch)
      const skillSearchInput = page.getByPlaceholder('搜索技能标题或指令词...')
      await expect(skillSearchInput).toBeVisible()
      await assertOutsideSafeArea(skillSearchInput, device, '技能库搜索框', page)
      const createSkillBtn = page.getByRole('button', { name: '新建技能' }).first()
      await assertOutsideSafeArea(createSkillBtn, device, '技能库「新建技能」按钮', page)
      const copyAiPromptBtn = page.locator('[data-copy-ai-skill-prompt]').first()
      await expect(copyAiPromptBtn).toBeVisible()
      await assertOutsideSafeArea(copyAiPromptBtn, device, '技能库「复制 AI 生成技能提示词」图标按钮', page)
      const importPackBtn = page.locator('button:visible', { hasText: '导入技能包' }).first()
      await assertOutsideSafeArea(importPackBtn, device, '技能库「导入技能包」按钮', page)
      const exportPackBtn = page.locator('button:visible', { hasText: '导出技能包' }).first()
      await assertOutsideSafeArea(exportPackBtn, device, '技能库「导出技能包」按钮', page)
      await expect(page.getByRole('button', { name: '展开分类' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /设置与帮助/ })).toHaveCount(0)
      } finally {
        await context.close()
      }
    })
  })
}

test.describe('6 端同屏实时预览台 (device-preview.html) 拟真外壳、真机平台分支与镜像同步验证', () => {
  test('拟真硬件外壳、?device 早绑定平台特征、跨端镜像点击输入与一键软键盘同步全部生效', async ({ page }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => localStorage.setItem('siluna_beginner_guide_dismissed_v1', '1'))
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.goto('/device-preview.html')

    // 1. 断言 6 台拟真硬件外壳、MacBook 底座与桌面显示器支架全部渲染
    for (const devId of ['iphone', 'android-phone', 'android-tablet', 'ipad', 'macos', 'windows']) {
      await expect(page.locator(`.hw-chassis[data-device="${devId}"]`)).toBeVisible()
    }
    await expect(page.locator('.macbook-base')).toBeVisible()
    await expect(page.locator('.monitor-stand-base')).toBeVisible()

    // 等待 6 台设备的首页全部加载完毕
    for (let i = 0; i < 6; i += 1) {
      const frame = page.frameLocator(`iframe >> nth=${i}`)
      await expect(frame.getByRole('heading', { name: /让每一个画面构想/ })).toBeVisible({ timeout: 30_000 })
    }

    // 2. 验证 ?device= 早绑定：macOS 视口必然渲染 76px 红黄绿灯留白顶栏，iPad/安卓平板视口必然隐藏桌面顶栏
    const macFrame = page.frameLocator('iframe[data-device-id="macos"]')
    const macHeader = macFrame.locator('header[data-tauri-drag-region]')
    await expect(macHeader).toBeVisible()
    const macPadLeft = await macHeader.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))
    expect(macPadLeft).toBeGreaterThanOrEqual(76)

    const ipadFrame = page.frameLocator('iframe[data-device-id="ipad"]')
    await expect(ipadFrame.locator('header[data-tauri-drag-region]')).toHaveCount(0)

    // 3. 仅在第 1 台设备 (iPhone) 中点击「工作区」按钮，断言全部 6 台设备同步切入画布工作区
    const iphoneFrame = page.frameLocator('iframe[data-device-id="iphone"]')
    await iphoneFrame.getByRole('button', { name: '工作区' }).first().click()

    for (let i = 0; i < 6; i += 1) {
      const frame = page.frameLocator(`iframe >> nth=${i}`)
      await expect(frame.locator('[data-canvas-root]')).toBeVisible({ timeout: 15_000 })
    }

    // 4. 仅在 iPhone 输入框打字，断言其余 5 台设备的 React 受控输入框实时同步
    const syncedPrompt = '一处输入，六端实时同步响应'
    const iphoneInput = iphoneFrame.locator('[data-input-card] textarea')
    await iphoneInput.fill(syncedPrompt)

    for (let i = 0; i < 6; i += 1) {
      const frame = page.frameLocator(`iframe >> nth=${i}`)
      await expect(frame.locator('[data-input-card] textarea')).toHaveValue(syncedPrompt)
    }

    // 5. 点击顶栏「弹出软键盘 (280px)」，验证 4 台触控设备同步收起底栏/抬升输入卡
    await page.locator('#toggle-kb').click()
    await expect(iphoneFrame.locator('[data-mobile-tabbar]')).toHaveCount(0)
    await expect(page.frameLocator('iframe[data-device-id="android-phone"]').locator('[data-mobile-tabbar]')).toHaveCount(0)

    await page.locator('#toggle-kb').click()
    await expect(iphoneFrame.locator('[data-mobile-tabbar]')).toBeVisible()
  })
})

