import { describe, expect, it } from 'vitest'
import {
  calculateTaskBilling,
  computeBillingSummary,
  DEFAULT_BILLING_CONFIG,
  formatCurrencyAmount,
  resolveModelUnitPriceUsd,
  type BillingConfig,
} from './billing'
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
    elapsed: overrides.elapsed ?? 3200,
  }
}

describe('billing engine (CC Switch style)', () => {
  it('only bills tasks that succeeded with output images', () => {
    const doneTask = makeTask({ id: 'done-1', status: 'done', outputImages: ['img-1', 'img-2'] })
    const failedTask = makeTask({ id: 'err-1', status: 'error', outputImages: [] })
    const runningTask = makeTask({ id: 'run-1', status: 'running', outputImages: [] })

    const doneBilling = calculateTaskBilling(doneTask, DEFAULT_BILLING_CONFIG)
    expect(doneBilling.billed).toBe(true)
    expect(doneBilling.imageCount).toBe(2)
    expect(doneBilling.unitPriceUsd).toBe(0.042)
    expect(doneBilling.costUsd).toBeCloseTo(0.084, 5)

    expect(calculateTaskBilling(failedTask, DEFAULT_BILLING_CONFIG).billed).toBe(false)
    expect(calculateTaskBilling(failedTask, DEFAULT_BILLING_CONFIG).costUsd).toBe(0)
    expect(calculateTaskBilling(runningTask, DEFAULT_BILLING_CONFIG).billed).toBe(false)
    expect(calculateTaskBilling(runningTask, DEFAULT_BILLING_CONFIG).costUsd).toBe(0)
  })

  it('computes today/total spent, remaining budget, and estimated remaining images', () => {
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
    expect(summary.todaySpentUsd).toBeCloseTo(0.084, 4)
    expect(summary.totalSpentUsd).toBeCloseTo(0.084, 4)
    expect(summary.remainingUsd).toBeCloseTo(0.916, 4)
    expect(summary.estimatedRemainingImages).toBe(Math.floor(0.916 / 0.042))
    expect(formatCurrencyAmount(summary.remainingUsd!, config)).toBe('$0.92')
  })

  it('supports custom per-image price override', () => {
    const config: BillingConfig = {
      ...DEFAULT_BILLING_CONFIG,
      customPricePerImageUsd: 0.05,
    }
    expect(resolveModelUnitPriceUsd('any-custom-model', '1024x1024', 'high', config)).toBe(0.05)
  })
})
