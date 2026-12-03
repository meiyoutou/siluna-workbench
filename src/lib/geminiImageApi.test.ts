import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskParams } from '../types'

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }))

vi.mock('./platform', () => ({ isTauri: true, apiFetch: mocks.apiFetch }))

const { callGeminiImageApi } = await import('./geminiImageApi')
const { createDefaultGoogleProfile, DEFAULT_SETTINGS } = await import('./apiProfiles')
const { DEFAULT_PARAMS } = await import('../types')

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const settings = DEFAULT_SETTINGS
const params: TaskParams = { ...DEFAULT_PARAMS, size: '2560x1440', n: 1 }

describe('callGeminiImageApi', () => {
  beforeEach(() => mocks.apiFetch.mockReset())

  it('调用 v1beta generateContent 并带 imageConfig', async () => {
    mocks.apiFetch.mockResolvedValue(jsonResponse({
      candidates: [{
        content: {
          parts: [
            { text: 'mock revised prompt' },
            { inlineData: { mimeType: 'image/png', data: 'aW1n' } },
          ],
        },
      }],
    }))

    const profile = createDefaultGoogleProfile({ apiKey: 'google-key', model: 'gemini-test-image' })
    const result = await callGeminiImageApi({
      settings,
      prompt: '画一张图',
      params,
      inputImageDataUrls: ['data:image/jpeg;base64,aW5wdXQ='],
    }, profile)

    expect(result.images).toEqual(['data:image/png;base64,aW1n'])
    expect(result.revisedPrompts?.[0]).toBe('mock revised prompt')
    const [url, init] = mocks.apiFetch.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test-image:generateContent')
    expect(init.headers['x-goog-api-key']).toBe('google-key')
    const body = JSON.parse(init.body)
    expect(body.generationConfig.imageConfig).toEqual({ aspectRatio: '16:9', imageSize: '2K' })
    expect(body.contents[0].parts[0]).toEqual({ text: '画一张图' })
    expect(body.contents[0].parts[1].inline_data).toEqual({ mime_type: 'image/jpeg', data: 'aW5wdXQ=' })
  })

  it('没有图片时返回可读原因', async () => {
    mocks.apiFetch.mockResolvedValue(jsonResponse({
      candidates: [{ finishReason: 'SAFETY' }],
    }))
    const profile = createDefaultGoogleProfile({ apiKey: 'google-key' })
    await expect(callGeminiImageApi({
      settings,
      prompt: 'test',
      params,
      inputImageDataUrls: [],
    }, profile)).rejects.toThrow('Gemini 未返回图片：SAFETY')
  })

  it('开启 subtask_lock 且 n>1 时，为每个并发子请求注入单图锁定指令以禁止多图拼图', async () => {
    mocks.apiFetch.mockImplementation(async () => jsonResponse({
      candidates: [{
        content: {
          parts: [
            { inlineData: { mimeType: 'image/png', data: 'aW1n' } },
          ],
        },
      }],
    }))
    const profile = createDefaultGoogleProfile({ apiKey: 'google-key', model: 'gemini-test-image' })
    const result = await callGeminiImageApi({
      settings,
      prompt: '参考全部4张照片统一色调，分别调整每一张',
      params: { ...params, n: 4, subtask_lock: true },
      inputImageDataUrls: [
        'data:image/jpeg;base64,aW1nMQ==',
        'data:image/jpeg;base64,aW1nMg==',
        'data:image/jpeg;base64,aW1nMw==',
        'data:image/jpeg;base64,aW1nNA==',
      ],
    }, profile)

    expect(result.images).toHaveLength(4)
    expect(mocks.apiFetch).toHaveBeenCalledTimes(4)
    const sentPrompts = mocks.apiFetch.mock.calls.map(([, init]) => JSON.parse(init.body).contents[0].parts[0].text as string)
    expect(sentPrompts[0]).toContain('第 1/4 项')
    expect(sentPrompts[0]).toContain('@图1')
    expect(sentPrompts[3]).toContain('第 4/4 项')
    expect(sentPrompts[3]).toContain('@图4')
  })
})
