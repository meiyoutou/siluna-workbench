import { expect, test } from '@playwright/test'

const existingDraft = '保留这份草稿'
const placeholderMessage = '链接未包含真实提示词，请让发送方重新生成。'
const placeholder = encodeURIComponent('<编码后的紧凑JSON')

test.use({ serviceWorkers: 'block' })
test.describe.configure({ timeout: 60_000 })

test.beforeEach(async ({ context, page, baseURL }) => {
  if (!baseURL) throw new Error('Expected a loopback base URL')
  const origin = new URL(baseURL).origin
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort()
    return route.continue()
  })
  await page.addInitScript((promptDraft) => {
    if (location.pathname === '/open/') {
      // Route native launch through the embedded-browser iframe and keep it detached from the real app.
      Object.defineProperty(navigator, 'userAgent', { value: `${navigator.userAgent} DeepSeek` })
      const appendChild = document.appendChild
      Node.prototype.appendChild = function <T extends Node>(node: T): T {
        if (node instanceof HTMLIFrameElement && node.src.startsWith('siluna:')) return node
        return appendChild.call(this, node) as T
      }
      return
    }
    localStorage.setItem('siluna_beginner_guide_dismissed_v1', '1')
    localStorage.setItem('siluna-start-activity', 'projects')
    localStorage.setItem('siluna-view-mode', 'canvas')
    localStorage.setItem('siluna-canvas-use-hint', '1')
    localStorage.setItem('siluna-workspace-v1', JSON.stringify({
      version: 1,
      state: {
        projects: [{ id: 'default-project', name: '默认项目', createdAt: 1, updatedAt: 1 }],
        canvases: [{ id: 'default-canvas', projectId: 'default-project', name: '画布 1', order: 0, createdAt: 1, updatedAt: 1, promptDraft }],
        activeProjectId: 'default-project',
        activeCanvasId: 'default-canvas',
      },
    }))
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => '' },
    })
  }, existingDraft)
})

test('placeholder links are stopped on the bridge and do not replace an existing web draft', async ({ page }) => {
  await page.goto(`/open/#?prompt=${placeholder}&auto=1`, { waitUntil: 'commit' })
  await expect(page.locator('#prompt-box')).toHaveText(placeholderMessage)
  for (const selector of ['#open-btn', '#open-auto-btn', '#open-web-btn', '#copy-btn']) {
    await expect(page.locator(selector)).toBeHidden()
  }

  await page.goto(`/?prompt=${placeholder}&auto=1`, { waitUntil: 'commit' })
  await expect(page.getByText(placeholderMessage, { exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-input-bar] textarea')).toHaveValue(existingDraft)
})

test('a valid encoded prompt goes from the bridge into the web editor without submitting', async ({ page }) => {
  const prompt = '第一行：灰色（样式 A）\n第二行：100% 保留 + & #'
  const payload = encodeURIComponent(JSON.stringify({ natural_prompt: prompt }))
  const posts: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(request.url())
  })
  await page.goto(`/open/#?prompt=${payload}&size=auto&auto=0`, { waitUntil: 'commit' })
  await expect(page.locator('#prompt-box')).toHaveText(prompt)
  await expect(page.locator('#meta-row')).toContainText('仅填入，不生图')
  await page.locator('#open-web-btn').click()
  await expect(page).toHaveURL('/', { timeout: 20_000 })
  await expect(page.locator('[data-input-bar] textarea')).toHaveValue(prompt)
  expect(posts).toEqual([])
})
