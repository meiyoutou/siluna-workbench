import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  calculateTaskBilling,
  computeBillingSummary,
  DEFAULT_BILLING_CONFIG,
  formatCurrencyAmount,
  getConfiguredModelUnitPriceUsd,
  probeRemoteBalance,
  resolveModelUnitPriceUsd,
  type BillingConfig,
} from './billing'
import { AI_SKILL_GENERATOR_PROMPT, tryParseAiGeneratedSkill } from '../studio/modules/skills/SkillHubView'
import type { TaskRecord } from '../types'

function makeTask(overrides: Partial<TaskRecord>): TaskRecord {
  return {
    id: overrides.id ?? 't-1',
    prompt: overrides.prompt ?? '测试生图提示词',
    params: overrides.params ?? {
      size: '1024x1024',
      quality: 'medium',
      output_format: 'png',
      output_compression: null,
      moderation: 'auto',
      n: 1,
      transparent_output: false,
    },
    apiModel: overrides.apiModel ?? 'gpt-image-2.5',
    apiProfileId: overrides.apiProfileId ?? 'profile-official',
    apiProfileName: overrides.apiProfileName ?? '官方节点',
    status: overrides.status ?? 'done',
    error: overrides.error ?? null,
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
    finishedAt: overrides.finishedAt ?? 1_700_000_003_200,
    inputImageIds: overrides.inputImageIds ?? [],
    outputImages: overrides.outputImages ?? ['img-1'],
    outputErrors: overrides.outputErrors,
    orderClosed: overrides.orderClosed,
    elapsed: overrides.elapsed ?? 3200,
  }
}

describe('billing engine (CC Switch style)', () => {
  it('defaults to USD currency with no preset model price when unconfigured', () => {
    expect(DEFAULT_BILLING_CONFIG.currency).toBe('USD')
    expect(getConfiguredModelUnitPriceUsd('gpt-image-2.5', DEFAULT_BILLING_CONFIG)).toBeNull()
    expect(resolveModelUnitPriceUsd('gpt-image-2.5', '1024x1024', 'medium', DEFAULT_BILLING_CONFIG)).toBe(0)

    const doneTask = makeTask({ id: 'done-1', status: 'done', outputImages: ['img-1', 'img-2'] })
    const failedTask = makeTask({ id: 'err-1', status: 'error', outputImages: [] })
    const runningTask = makeTask({ id: 'run-1', status: 'running', outputImages: [] })

    const unconfiguredBilling = calculateTaskBilling(doneTask, DEFAULT_BILLING_CONFIG)
    expect(unconfiguredBilling.billed).toBe(true)
    expect(unconfiguredBilling.imageCount).toBe(2)
    expect(unconfiguredBilling.unitPriceUsd).toBe(0)
    expect(unconfiguredBilling.costUsd).toBe(0)

    const syncedConfig: BillingConfig = {
      ...DEFAULT_BILLING_CONFIG,
      modelPriceOverridesUsd: {
        'gpt-image-2.5': 0.04,
      },
    }
    const doneBilling = calculateTaskBilling(doneTask, syncedConfig)
    expect(doneBilling.unitPriceUsd).toBe(0.04)
    expect(doneBilling.costUsd).toBeCloseTo(0.08, 5)
    expect(formatCurrencyAmount(doneBilling.unitPriceUsd, syncedConfig, { precision: 3 })).toBe('$0.040')

    expect(calculateTaskBilling(failedTask, syncedConfig).billed).toBe(false)
    expect(calculateTaskBilling(failedTask, syncedConfig).costUsd).toBe(0)
    expect(calculateTaskBilling(runningTask, syncedConfig).billed).toBe(false)
    expect(calculateTaskBilling(runningTask, syncedConfig).costUsd).toBe(0)
  })

  it('computes today/total spent, remaining budget, and estimated remaining images when price is synced', () => {
    const now = new Date('2026-11-30T15:00:00+08:00').getTime()
    const tasks: TaskRecord[] = [
      makeTask({
        id: 'today-ok',
        status: 'done',
        outputImages: ['a', 'b'],
        createdAt: now - 3600_000,
      }),
      makeTask({
        id: 'today-err',
        status: 'error',
        outputImages: [],
        createdAt: now - 1800_000,
      }),
    ]

    const config: BillingConfig = {
      ...DEFAULT_BILLING_CONFIG,
      capsuleMode: 'remaining',
      currency: 'USD',
      modelPriceOverridesUsd: {
        'gpt-image-2.5': 0.04,
      },
      profileBudgetsUsd: {
        'profile-official': 1.0,
      },
    }

    const summary = computeBillingSummary(tasks, config, {
      activeProfileId: 'profile-official',
      activeModelId: 'gpt-image-2.5',
      now,
    })

    expect(summary.totalSuccessTasks).toBe(1)
    expect(summary.totalFailedTasks).toBe(1)
    expect(summary.successRate).toBe(50)
    expect(summary.todaySpentUsd).toBeCloseTo(0.08, 4)
    expect(summary.totalSpentUsd).toBeCloseTo(0.08, 4)
    expect(summary.remainingUsd).toBeCloseTo(0.92, 4)
    expect(summary.estimatedRemainingImages).toBe(Math.floor(0.92 / 0.04))
    expect(formatCurrencyAmount(summary.remainingUsd!, config)).toBe('$0.92')
  })

  it('supports custom per-image price override', () => {
    const config: BillingConfig = {
      ...DEFAULT_BILLING_CONFIG,
      customPricePerImageUsd: 0.05,
    }
    expect(resolveModelUnitPriceUsd('any-custom-model', '1024x1024', 'high', config)).toBe(0.05)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('probes remote balance and auto-syncs actual per-model unit prices (CC Switch style)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/api/pricing')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: [
              { model_name: 'gpt-image-2.6-sunburst', quota_type: 1, model_price: 0.035 },
              { model_name: 'flux-1.1-pro', quota_type: 1, model_price: 0.048 },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.endsWith('/v1/token/quota')) {
        return new Response(
          JSON.stringify({
            quota: 2_500_000, // $5.00
            used_quota: 500_000, // $1.00
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    })

    const snap = await probeRemoteBalance('https://api.example.com/v1', 'sk-test-key', {
      hintModelIds: ['gpt-image-2.6-sunburst'],
      allowPriceOnly: true,
    })

    expect(snap.remainingUsd).toBe(5)
    expect(snap.usedUsd).toBe(1)
    expect(snap.totalUsd).toBe(6)
    expect(snap.syncedModelPricesUsd?.['gpt-image-2.6-sunburst']).toBe(0.035)
    expect(snap.syncedModelPricesUsd?.['flux-1.1-pro']).toBe(0.048)
  })

  it('still syncs model unit prices when gateway disables public balance endpoints', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'gpt-image-2.6-sunburst', pricing: { image: '0.038' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('Not Found', { status: 404 })
    })

    const snap = await probeRemoteBalance('https://api.example.com/v1', 'sk-test-key', {
      hintModelIds: ['gpt-image-2.6-sunburst'],
      allowPriceOnly: true,
    })

    expect(snap.remainingUsd).toBeNull()
    expect(snap.source).toBe('model-pricing')
    expect(snap.syncedModelPricesUsd?.['gpt-image-2.6-sunburst']).toBe(0.038)
  })

  it('throws an explicit error when neither remote balance nor remote model price is available', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/v1/models')) {
        // Returns model list without any price fields
        return new Response(
          JSON.stringify({
            data: [{ id: 'gpt-image-2.5' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('Not Found', { status: 404 })
    })

    await expect(
      probeRemoteBalance('https://api.example.com/v1', 'sk-test-key', {
        hintModelIds: ['gpt-image-2.5'],
        allowPriceOnly: true,
      }),
    ).rejects.toThrow('未获取到远端余额与模型单价')
  })

  it('resolves fallbackApiKey when profile apiKey is masked as __stored__ and supports /api/usage/token/', async () => {
    const seenAuthHeaders: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      seenAuthHeaders.push(headers.get('Authorization') ?? '')
      if (url.endsWith('/api/usage/token/')) {
        return new Response(
          JSON.stringify({
            code: true,
            data: {
              total_available: 1_500_000, // $3.00 in NewAPI quota units
              total_used: 500_000, // $1.00
              total_granted: 2_000_000, // $4.00
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('Not Found', { status: 404 })
    })

    const snap = await probeRemoteBalance('https://api.example.com/v1', '__stored__', {
      fallbackApiKey: 'sk-real-stored-key',
    })

    expect(seenAuthHeaders.some((h) => h === 'Bearer sk-real-stored-key')).toBe(true)
    expect(seenAuthHeaders.some((h) => h.includes('__stored__'))).toBe(false)
    expect(snap.remainingUsd).toBe(3)
    expect(snap.usedUsd).toBe(1)
    expect(snap.totalUsd).toBe(4)
  })

  it('counts upstream-billed subtasks when partial subtasks fail with connection reset and deducts post-snapshot spend from remote balance', () => {
    const snapTs = new Date('2026-11-30T13:10:00+08:00').getTime()
    const taskCreatedAt = new Date('2026-11-30T13:16:35+08:00').getTime()
    const taskFinishedAt = new Date('2026-11-30T13:17:42+08:00').getTime()

    const partialResetTask = makeTask({
      id: 'subtask-5-reset-4',
      status: 'done',
      apiModel: 'gpt-image-2.6-sunburst',
      apiProfileId: 'profile-official',
      createdAt: taskCreatedAt,
      finishedAt: taskFinishedAt,
      elapsed: 67_000,
      params: {
        size: 'auto',
        quality: 'auto',
        output_format: 'png',
        output_compression: null,
        moderation: 'auto',
        n: 5,
        transparent_output: false,
      },
      outputImages: ['img-ok-1'],
      outputErrors: [
        { requestIndex: 1, error: '连接被服务器重置。未通过软件内的自定义代理，连接由系统网络或系统代理处理。' },
        { requestIndex: 2, error: '连接被服务器重置。未通过软件内的自定义代理，连接由系统网络或系统代理处理。' },
        { requestIndex: 3, error: '连接被服务器重置。未通过软件内的自定义代理，连接由系统网络或系统代理处理。' },
        { requestIndex: 4, error: '连接被服务器重置。未通过软件内的自定义代理，连接由系统网络或系统代理处理。' },
      ],
    })

    const config: BillingConfig = {
      ...DEFAULT_BILLING_CONFIG,
      capsuleMode: 'remaining',
      currency: 'USD',
      modelPriceOverridesUsd: {
        'gpt-image-2.6-sunburst': 0.04,
      },
      remoteBalances: {
        'profile-official': {
          remainingUsd: 1.56,
          usedUsd: 1.36,
          totalUsd: 2.92,
          updatedAt: snapTs,
          source: 'token/quota',
        },
      },
    }

    const detail = calculateTaskBilling(partialResetTask, config)
    expect(detail.billed).toBe(true)
    expect(detail.succeededImageCount).toBe(1)
    expect(detail.resetBilledCount).toBe(4)
    expect(detail.imageCount).toBe(5)
    expect(detail.costUsd).toBeCloseTo(0.2, 5)

    const summary = computeBillingSummary([partialResetTask], config, {
      activeProfileId: 'profile-official',
      activeModelId: 'gpt-image-2.6-sunburst',
      now: taskFinishedAt + 1000,
    })
    expect(summary.totalSpentUsd).toBeCloseTo(0.2, 4)
    expect(summary.totalImageCount).toBe(5)
    expect(summary.remainingUsd).toBeCloseTo(1.36, 4)
  })

  it('provides a universal AI skill generator prompt and parses AI JSON output', () => {
    expect(AI_SKILL_GENERATOR_PROMPT).toContain('模式 A：直接总结当前上下文')
    expect(AI_SKILL_GENERATOR_PROMPT).toContain('模式 B：按规则询问需求')

    const parsed = tryParseAiGeneratedSkill(`\`\`\`json
{
  "title": "商业中庭黄昏泛光",
  "category": "空间与场地",
  "description": "高端商业综合体中庭透视效果图",
  "promptTemplate": "现代商业综合体{主体}，采用{主材质}与3000K暖光，8k建筑摄影",
  "negativePrompt": "模糊, 变形, 水印"
}
\`\`\``)
    expect(parsed).toEqual({
      title: '商业中庭黄昏泛光',
      category: '空间与场地',
      description: '高端商业综合体中庭透视效果图',
      promptTemplate: '现代商业综合体{主体}，采用{主材质}与3000K暖光，8k建筑摄影',
      negativePrompt: '模糊, 变形, 水印',
    })
  })
})
