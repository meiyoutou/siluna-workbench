import { devices, expect, test, type Page } from '@playwright/test'

test.use({ ...devices['Pixel 7'], viewport: { width: 320, height: 685 }, channel: 'msedge' })

const cardTitles = [
  '1. 配置生图模型',
  '2. [AI] 一键优化',
  '3. JSON 结构化发送',
  '4. 多参考图与并发',
  '5. AI 唤醒 · 链接导入',
  '6. AI 唤醒 · MCP 调用',
  '7. 拖动画布',
  '8. 超时接图与账单',
]

async function openQuickstart(page: Page) {
  await page.goto('/')
  const guide = page.getByRole('dialog', { name: '新手指南弹窗' })
  await expect(guide).toBeVisible({ timeout: 20000 })
  return guide
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('siluna-start-activity', 'home')
    localStorage.setItem('siluna-view-mode', 'canvas')
    const fixture = document.createElement('meta')
    fixture.name = 'siluna-test-clipboard'
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => '', writeText: async (text: string) => { fixture.content = text; document.head.append(fixture) } },
    })
  })
})

test('phone quickstart and manual cover the same eight topics without squeezing actions', async ({ page }) => {
  const guide = await openQuickstart(page)
  await expect(guide.getByRole('heading', { name: '新手指南 · 8 项快速上手' })).toBeVisible()
  const cards = guide.locator('[data-guide-card]')
  await expect(cards.getByRole('heading')).toHaveText(cardTitles)
  for (const card of [cards.nth(1), cards.nth(2)]) {
    await expect(card).toContainText('出图质量目标：达标率相对提升 20%。')
    await expect(card).not.toContainText('待实测')
  }
  await expect(cards.nth(1)).not.toContainText('100%')
  const json = JSON.parse((await guide.locator('[data-guide-json-example]').textContent()) ?? '{}')
  expect(json.prompt).toBe('把墙面换成暖白，保留窗框。')

  for (const card of await cards.all()) {
    const layout = await card.evaluate((element) => {
      const cardRect = element.getBoundingClientRect()
      const badge = element.querySelector('[data-guide-badge]')
      return {
        cardFits: element.scrollWidth <= element.clientWidth + 1,
        badgeFits: !badge || badge.scrollWidth <= badge.clientWidth + 1,
        actionsFit: Array.from(element.querySelectorAll('button')).every((button) => {
          const bounds = button.getBoundingClientRect()
          return bounds.left >= cardRect.left && bounds.right <= cardRect.right &&
            button.scrollWidth <= button.clientWidth + 1 &&
            (!badge || bounds.top >= badge.getBoundingClientRect().bottom)
        }),
      }
    })
    expect(layout).toEqual({ cardFits: true, badgeFits: true, actionsFit: true })
  }
  await guide.locator('[data-guide-tab="manual"]').tap()
  await expect(guide.locator('[data-guide-topic]').getByRole('heading')).toHaveText(cardTitles)
  await expect(guide.locator('[data-guide-topic="mcp"]')).toContainText('第一次调用工具会打开月帛')
  await expect(guide.locator('[data-guide-topic="mcp"]')).toContainText('Windows 或 macOS 安装版')
  await expect(guide.locator('[data-guide-topic="mcp"]')).toContainText('仅支持 HTTP 的客户端')
  await guide.locator('[data-guide-goto-mcp]').tap()
  await expect(page.locator('[data-settings-ai-integration]').getByRole('button', { name: '复制 AI 联动提示词' })).toBeInViewport()
})

test('each topic must be acknowledged before closing and progress survives a reload', async ({ page }) => {
  const guide = await openQuickstart(page)
  const headerClose = guide.getByRole('button', { name: '关闭新手指南' })
  const footerClose = guide.getByRole('button', { name: '关闭指南', exact: true })
  await expect(headerClose).toBeDisabled()
  await expect(footerClose).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.touchscreen.tap(2, 2)
  await expect(guide).toBeVisible()
  await guide.locator('[data-guide-goto-mcp]').tap()
  await page.getByRole('dialog', { name: '设置' }).getByRole('button', { name: '关闭设置' }).tap()
  await expect(guide.getByRole('status')).toContainText('已读 1/8 项')
  await page.reload()
  await expect(guide.locator('[data-guide-card="mcp"] [data-guide-review]')).toBeDisabled()

  await guide.locator('[data-guide-tab="manual"]').tap()
  await expect(guide.locator('[data-guide-topic="mcp"] [data-guide-review]')).toBeDisabled()
  const remaining = guide.locator('[data-guide-review][aria-disabled="false"]')
  for (let index = 0; index < 6; index += 1) {
    await remaining.first().tap()
  }
  await expect(guide.getByRole('status')).toContainText('已读 7/8 项')
  await expect(footerClose).toBeDisabled()
  await remaining.tap()
  await expect(headerClose).toBeEnabled()
  await footerClose.tap()
  await expect(guide).toBeHidden()
  await page.reload()
  await expect(page.locator('[data-input-card]')).toBeVisible()
  await expect(guide).toBeHidden()
})

test('opening the manual from About requires no acknowledgements', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('siluna_beginner_guide_dismissed_v1', '1')
    localStorage.removeItem('siluna_beginner_guide_reviewed_v1')
  })
  await page.goto('/')
  await page.getByRole('button', { name: '设置', exact: true }).tap()
  const settings = page.getByRole('dialog', { name: '设置' })
  await settings.getByRole('button', { name: '关于', exact: true }).tap()
  await settings.locator('[data-open-usage-manual]').tap()
  const guide = page.getByRole('dialog', { name: '新手指南弹窗' })
  await expect(guide).toBeVisible()
  await expect(guide.locator('[data-guide-review]')).toHaveCount(0)
  await expect(guide.getByRole('button', { name: '关闭新手指南' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(guide).toBeHidden()
})

test('phone guide reaches model steps, JSON toggle, concurrency and remote billing', async ({ page }) => {
  test.setTimeout(60000)
  const settings = page.getByRole('dialog', { name: '设置' })
  const closeSettings = () => settings.getByRole('button', { name: '关闭设置' }).tap()
  const guide = await openQuickstart(page)
  await guide.locator('[data-guide-action-model]').tap()
  await expect(settings.locator('[data-api-tour-window="1"]')).toContainText('窗口 1 / 3')
  await settings.locator('[data-api-tour-next="2"]').tap()
  await expect(settings.locator('[data-api-tour-window="2"]')).toContainText('窗口 2 / 3')
  await settings.locator('[data-api-tour-next="3"]').tap()
  await expect(settings.locator('[data-api-tour-window="3"]')).toContainText('窗口 3 / 3')
  await closeSettings()

  await expect(guide).toBeVisible()
  await guide.locator('[data-guide-action-json]').tap()
  const section = settings.locator('[data-settings-structured-prompt]')
  await expect(section).toBeInViewport()
  await expect(section).toBeFocused()
  await expect(section).toContainText('达标率相对提升 20%')
  const jsonSwitch = section.getByRole('switch')
  const oldValue = await jsonSwitch.getAttribute('aria-checked')
  await jsonSwitch.tap()
  await expect(jsonSwitch).toHaveAttribute('aria-checked', oldValue === 'true' ? 'false' : 'true')
  await closeSettings()

  await expect(guide).toBeVisible()
  await guide.locator('[data-guide-action-concurrency]').tap()
  await expect(settings.locator('[data-concurrency-tour-window="1"]')).toBeVisible()
  await expect(settings.locator('[data-settings-concurrency-mode-group]')).toContainText('默认子任务')
  await expect(settings.locator('[data-settings-concurrency-mode-group]')).toContainText('单纯多生成多张')
  await closeSettings()

  await expect(guide).toBeVisible()
  await guide.locator('[data-guide-action-billing]').tap()
  await expect(settings.getByRole('button', { name: '立即查远端' })).toBeVisible()
})

test('phone AI demo can be tried without dismissing the guide and wakeup copies a fill-only directive', async ({ page }) => {
  const guide = await openQuickstart(page)
  await guide.locator('[data-guide-copy-ai-wakeup]').tap()
  await expect(guide.locator('[data-guide-copy-ai-wakeup]')).toContainText('已复制唤醒词')
  await expect(page.locator('meta[name="siluna-test-clipboard"]')).toHaveAttribute('content', /不能替我做决定[\s\S]+&size=auto&auto=0/)

  await guide.locator('[data-guide-action-skill]').tap()
  const home = page.locator('[data-input-card]')
  await expect(home.locator('[data-skill-optimize-btn]')).toHaveAttribute('data-highlighted', 'true')

  const resume = page.getByRole('button', { name: /返回指南/ })
  await resume.tap()
  await guide.locator('[data-beginner-fill-demo]').tap()
  const textarea = home.locator('textarea')
  await expect(textarea).toHaveValue('写字楼外观，鸟瞰夜景')
  await home.locator('[data-skill-optimize-btn]').tap()
  const menu = page.locator('[data-ai-optimize-menu]')
  await expect(menu).toContainText('样例技能匹配 100%（12/12）')
  await expect(menu.locator('[data-ai-optimize-search]')).toBeVisible()
  await menu.locator('[data-ai-optimize-smart]').tap()
  await expect(home.getByRole('button', { name: '还原优化前的提示词' })).toBeVisible()
  await home.getByRole('button', { name: '还原优化前的提示词' }).tap()
  await expect(textarea).toHaveValue('写字楼外观，鸟瞰夜景')
  await page.getByRole('button', { name: '工作区', exact: true }).tap()
  await page.locator('[data-input-bar] [data-skill-optimize-btn]').tap()
  await expect(page.locator('[data-ai-optimize-menu]')).toContainText('样例技能匹配 100%（12/12）')
  await expect(resume).toBeVisible()
})
