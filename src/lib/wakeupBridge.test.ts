// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import bridgeHtml from '../../public/open/index.html?raw'
import wakeupSkill from '../../skills/siluna-wakeup/SKILL.md?raw'
import { parseWakeupUrl } from '../../skills/siluna-wakeup/templates/wakeup-receiver'
import { parseGenerateDeepLink } from './importLink'

const script = bridgeHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1]
if (!script) throw new Error('Wakeup bridge script not found')
const runScript = new Function('window', 'document', 'navigator', 'setTimeout', 'clearTimeout', script)

function openBridge(url: string, userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0') {
  const page = new DOMParser().parseFromString(bridgeHtml, 'text/html')
  const location = Object.assign(new URL(url), { assign: vi.fn() })
  const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined)
  const delay = vi.fn<(run: () => void, ms: number) => number>().mockReturnValue(1)
  const cancelDelay = vi.fn()
  runScript({ location }, page, { userAgent, clipboard: { writeText } }, delay, cancelDelay)
  return { page, location, writeText, delay, cancelDelay }
}

describe('desktop wakeup bridge', () => {
  it('ships a complete fill-only example that decodes to the displayed prompt', () => {
    const example = wakeupSkill.match(/完整 URL 是 `(https:[^`]+)`/)?.[1] ?? ''
    expect(wakeupSkill).not.toContain('prompt=<')
    const { page } = openBridge(example)
    expect(page.querySelector('#prompt-box')?.textContent).toBe('画一只白猫')
    expect(parseGenerateDeepLink(example)).toMatchObject({ prompt: '画一只白猫', auto: false })
  })

  it.each(['<编码后的紧凑JSON', JSON.stringify({ natural_prompt: '<编码后的紧凑JSON>' })])(
    'does not expose a handoff for the placeholder %s even if auto is requested', (payload) => {
      const url = `https://siluna.meiyoutou.top/open/#?prompt=${encodeURIComponent(payload)}&auto=1`
      const { page, location, delay, writeText } = openBridge(url)
      expect(page.querySelector('#prompt-box')?.textContent).toContain('链接未包含真实提示词')
      for (const selector of ['#open-btn', '#open-auto-btn', '#open-web-btn', '#copy-btn']) {
        expect(page.querySelector(selector)?.hasAttribute('hidden')).toBe(true)
      }
      expect(location.assign).not.toHaveBeenCalled()
      expect(delay).not.toHaveBeenCalled()
      expect(writeText).not.toHaveBeenCalled()
      expect(parseWakeupUrl(url)).toBeNull()
    },
  )

  it.each(['#?', '#', '?'])('preserves the complete payload from %s links and makes one native attempt', (prefix) => {
    const prompt = '第一行：灰色（样式 A）\n第二行：100% 保留 + & #'
    const refs = ['https://example.com/a,b.png?v=1&x=2', 'https://example.com/next.png']
    const payload = encodeURIComponent(JSON.stringify({ natural_prompt: prompt, images: refs }))
    const { page, location, cancelDelay, writeText } = openBridge(
      `https://siluna.meiyoutou.top/open/${prefix}prompt=${payload}&auto=0`,
    )

    expect(location.assign).toHaveBeenCalledTimes(1)
    expect(page.querySelector('iframe')).toBeNull()
    expect(page.querySelector('#prompt-box')?.textContent).toBe(prompt)
    const href = page.querySelector('#open-btn')?.getAttribute('href') ?? ''
    expect(location.assign).toHaveBeenCalledWith(href)
    expect(parseGenerateDeepLink(href)).toMatchObject({ prompt, images: refs, auto: false })

    const click = new MouseEvent('click', { cancelable: true })
    page.querySelector('#open-btn')?.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    expect(cancelDelay).toHaveBeenCalled()
    expect(writeText).toHaveBeenCalledWith(href)
    expect(location.assign).toHaveBeenCalledTimes(1)
  })

  it('keeps the complete text in copy and web fallbacks when the Windows handoff is too long', () => {
    const prompt = '灰色'.repeat(2000)
    const { page, location, writeText } = openBridge(
      `https://siluna.meiyoutou.top/open/#?prompt=${encodeURIComponent(prompt)}&auto=0`,
    )
    expect(location.assign).not.toHaveBeenCalled()
    expect(page.querySelector('#open-btn')?.hasAttribute('hidden')).toBe(true)
    expect(page.querySelector('#open-auto-btn')?.hasAttribute('hidden')).toBe(true)
    const web = page.querySelector('#open-web-btn')?.getAttribute('href') ?? ''
    expect(parseGenerateDeepLink(new URL(web, location.href).href)).toMatchObject({ prompt, auto: false })
    page.querySelector('#copy-btn')?.dispatchEvent(new MouseEvent('click'))
    expect(parseGenerateDeepLink(writeText.mock.calls[0][0])).toMatchObject({ prompt, auto: false })
  })

  it('keeps Android launches isolated to a hidden iframe', () => {
    const { page, delay, location } = openBridge(
      'https://siluna.meiyoutou.top/open/#?prompt=example&auto=1',
      'Mozilla/5.0 (Linux; Android 14; wv) Chrome/130.0',
    )
    expect(delay).toHaveBeenCalledWith(expect.any(Function), 180)
    delay.mock.calls[0][0]()
    const href = page.querySelector('iframe')?.getAttribute('src') ?? ''
    expect(parseGenerateDeepLink(href)).toMatchObject({ prompt: 'example', auto: true })
    expect(location.assign).not.toHaveBeenCalled()
  })
})
