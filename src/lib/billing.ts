import { useEffect, useState } from 'react'
import type { TaskRecord } from '../types'

export type BillingCurrency = 'CNY' | 'USD'
export type BillingCapsuleMode = 'spent' | 'remaining'

export interface RemoteBalanceSnapshot {
  remainingUsd: number
  usedUsd?: number
  totalUsd?: number
  updatedAt: number
  source: string
}

export interface BillingConfig {
  /** 侧栏/顶栏胶囊展示模式：spent=累计已扣，remaining=剩余可调用额度 */
  capsuleMode: BillingCapsuleMode
  /** 展示币种：默认人民币 ¥ (CNY) 或美元 $ (USD) */
  currency: BillingCurrency
  /** 美元兑人民币汇率（默认 7.2） */
  usdToCnyRate: number
  /** 全局自定义单张生图价格（按 USD 存储，null 表示使用预设模型单价表） */
  customPricePerImageUsd: number | null
  /** 按模型 ID 自定义单张价格覆盖（USD） */
  modelPriceOverridesUsd: Record<string, number>
  /** 各 API Profile 的预设总额度/充值额度（USD），用于计算「剩余可调用费用」 */
  profileBudgetsUsd: Record<string, number>
  /** 从中转站/网关实时查询缓存的远端余额（按 Profile ID 索引） */
  remoteBalances: Record<string, RemoteBalanceSnapshot>
  /** 统计起点时间戳（毫秒），早于该时间的历史任务不计入当前账单周期 */
  resetTimestamp: number
}

export interface ModelPricingPreset {
  pattern: RegExp
  label: string
  /** 默认单张价格（USD） */
  defaultUsd: number
  lowUsd?: number
  mediumUsd?: number
  highUsd?: number
  hdMultiplier?: number
}

/**
 * 参考 CC Switch 的标准化模型价格表（针对主流生图模型按张计费）
 */
export const IMAGE_MODEL_PRICING_PRESETS: ModelPricingPreset[] = [
  {
    pattern: /gpt-image-2\.5|gpt-image-1/i,
    label: 'GPT Image 1 / 2.5',
    defaultUsd: 0.042,
    lowUsd: 0.011,
    mediumUsd: 0.042,
    highUsd: 0.167,
    hdMultiplier: 1.5,
  },
  {
    pattern: /dall-e-3/i,
    label: 'DALL·E 3',
    defaultUsd: 0.04,
    highUsd: 0.08,
    hdMultiplier: 1.5,
  },
  {
    pattern: /dall-e-2/i,
    label: 'DALL·E 2',
    defaultUsd: 0.02,
  },
  {
    pattern: /gpt-4o.*image|sora.*image/i,
    label: 'GPT-4o / Sora Image',
    defaultUsd: 0.04,
  },
  {
    pattern: /flux-1\.1-pro-ultra|flux.*ultra/i,
    label: 'FLUX 1.1 Pro Ultra',
    defaultUsd: 0.06,
  },
  {
    pattern: /flux-1\.1-pro|flux-pro|flux-kontext/i,
    label: 'FLUX Pro / Kontext',
    defaultUsd: 0.04,
  },
  {
    pattern: /flux-dev/i,
    label: 'FLUX Dev',
    defaultUsd: 0.025,
  },
  {
    pattern: /flux-schnell/i,
    label: 'FLUX Schnell',
    defaultUsd: 0.003,
  },
  {
    pattern: /gemini.*image|imagen|nano-banana|banana/i,
    label: 'Gemini Image / Imagen',
    defaultUsd: 0.039,
  },
  {
    pattern: /midjourney|mj/i,
    label: 'Midjourney',
    defaultUsd: 0.05,
  },
  {
    pattern: /ideogram|recraft/i,
    label: 'Ideogram / Recraft',
    defaultUsd: 0.04,
  },
  {
    pattern: /seedream|jimeng|doubao|wanx|qwen-image|kolors|kling|cogview|hunyuan/i,
    label: 'Seedream / 即梦 / 万相 / 可灵',
    defaultUsd: 0.028,
  },
]

export const DEFAULT_FALLBACK_IMAGE_PRICE_USD = 0.04
export const BILLING_STORAGE_KEY = 'siluna_billing_config_v1'
const BILLING_CHANGE_EVENT = 'siluna-billing-config-change'

export const DEFAULT_BILLING_CONFIG: BillingConfig = {
  capsuleMode: 'spent',
  currency: 'CNY',
  usdToCnyRate: 7.2,
  customPricePerImageUsd: null,
  modelPriceOverridesUsd: {},
  profileBudgetsUsd: {},
  remoteBalances: {},
  resetTimestamp: 0,
}

export function loadBillingConfig(): BillingConfig {
  if (typeof window === 'undefined') return DEFAULT_BILLING_CONFIG
  try {
    const raw = localStorage.getItem(BILLING_STORAGE_KEY)
    if (!raw) return DEFAULT_BILLING_CONFIG
    const parsed = JSON.parse(raw) as Partial<BillingConfig>
    return {
      capsuleMode: parsed.capsuleMode === 'remaining' ? 'remaining' : 'spent',
      currency: parsed.currency === 'USD' ? 'USD' : 'CNY',
      usdToCnyRate:
        typeof parsed.usdToCnyRate === 'number' && parsed.usdToCnyRate > 0 ? parsed.usdToCnyRate : 7.2,
      customPricePerImageUsd:
        typeof parsed.customPricePerImageUsd === 'number' && parsed.customPricePerImageUsd >= 0
          ? parsed.customPricePerImageUsd
          : null,
      modelPriceOverridesUsd:
        parsed.modelPriceOverridesUsd && typeof parsed.modelPriceOverridesUsd === 'object'
          ? parsed.modelPriceOverridesUsd
          : {},
      profileBudgetsUsd:
        parsed.profileBudgetsUsd && typeof parsed.profileBudgetsUsd === 'object'
          ? parsed.profileBudgetsUsd
          : {},
      remoteBalances:
        parsed.remoteBalances && typeof parsed.remoteBalances === 'object'
          ? parsed.remoteBalances
          : {},
      resetTimestamp: typeof parsed.resetTimestamp === 'number' ? parsed.resetTimestamp : 0,
    }
  } catch {
    return DEFAULT_BILLING_CONFIG
  }
}

export function saveBillingConfig(patch: Partial<BillingConfig>): BillingConfig {
  const current = loadBillingConfig()
  const next: BillingConfig = {
    ...current,
    ...patch,
  }
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(BILLING_STORAGE_KEY, JSON.stringify(next))
      window.dispatchEvent(new CustomEvent(BILLING_CHANGE_EVENT, { detail: next }))
    } catch {
      // ignore storage quota errors
    }
  }
  return next
}

export function useBillingConfig(): [BillingConfig, (patch: Partial<BillingConfig>) => void] {
  const [config, setConfig] = useState<BillingConfig>(() => loadBillingConfig())

  useEffect(() => {
    const handleUpdate = () => setConfig(loadBillingConfig())
    window.addEventListener(BILLING_CHANGE_EVENT, handleUpdate)
    window.addEventListener('storage', handleUpdate)
    return () => {
      window.removeEventListener(BILLING_CHANGE_EVENT, handleUpdate)
      window.removeEventListener('storage', handleUpdate)
    }
  }, [])

  const update = (patch: Partial<BillingConfig>) => {
    setConfig(saveBillingConfig(patch))
  }

  return [config, update]
}

/**
 * 计算单张图片对应的模型单价（USD）
 */
export function resolveModelUnitPriceUsd(
  modelId: string | undefined,
  size: string | undefined,
  quality: string | undefined,
  config: BillingConfig = DEFAULT_BILLING_CONFIG,
): number {
  if (typeof config.customPricePerImageUsd === 'number' && config.customPricePerImageUsd >= 0) {
    return config.customPricePerImageUsd
  }

  const normalizedModel = (modelId || 'gpt-image-2.5').trim().toLowerCase()
  if (typeof config.modelPriceOverridesUsd[normalizedModel] === 'number') {
    return Math.max(0, config.modelPriceOverridesUsd[normalizedModel])
  }

  const preset = IMAGE_MODEL_PRICING_PRESETS.find((item) => item.pattern.test(normalizedModel))
  if (!preset) return DEFAULT_FALLBACK_IMAGE_PRICE_USD

  let baseUsd = preset.defaultUsd
  const q = (quality || 'auto').toLowerCase()
  if (q === 'low' && typeof preset.lowUsd === 'number') {
    baseUsd = preset.lowUsd
  } else if (q === 'medium' && typeof preset.mediumUsd === 'number') {
    baseUsd = preset.mediumUsd
  } else if ((q === 'high' || q === 'xhigh' || q === 'max') && typeof preset.highUsd === 'number') {
    baseUsd = preset.highUsd
  }

  const s = (size || 'auto').toLowerCase()
  const isWideOrTall = s === '1024x1536' || s === '1536x1024' || s === '1024x1792' || s === '1792x1024'
  if (isWideOrTall && preset.hdMultiplier) {
    baseUsd = Number((baseUsd * preset.hdMultiplier).toFixed(4))
  }

  return baseUsd
}

export interface TaskBillingDetail {
  taskId: string
  billed: boolean
  imageCount: number
  unitPriceUsd: number
  costUsd: number
  modelId: string
  profileId: string
  profileName: string
  size: string
  quality: string
  createdAt: number
  elapsedMs?: number | null
  prompt: string
  firstImageId?: string
}

/**
 * 仅对已成功生成图片（status === 'done' 且有实际输出图）的任务计算扣费；
 * 失败（error）或进行中（running）任务绝不计入已成功扣费。
 */
export function calculateTaskBilling(
  task: TaskRecord,
  config: BillingConfig = DEFAULT_BILLING_CONFIG,
): TaskBillingDetail {
  const imageCount = Array.isArray(task.outputImages) ? task.outputImages.length : 0
  const isSucceeded = task.status === 'done' && imageCount > 0 && task.createdAt >= config.resetTimestamp
  const modelId = task.apiModel || 'gpt-image-2.5'
  const size = task.params?.size || 'auto'
  const quality = task.params?.quality || 'auto'
  const unitPriceUsd = resolveModelUnitPriceUsd(modelId, size, quality, config)
  const costUsd = isSucceeded ? Number((unitPriceUsd * imageCount).toFixed(6)) : 0

  return {
    taskId: task.id,
    billed: isSucceeded,
    imageCount,
    unitPriceUsd,
    costUsd,
    modelId,
    profileId: task.apiProfileId || 'default',
    profileName: task.apiProfileName || task.apiProvider || '默认配置',
    size,
    quality,
    createdAt: task.createdAt,
    elapsedMs: task.elapsed,
    prompt: task.prompt || '',
    firstImageId: task.outputImages?.[0],
  }
}

export interface BillingSummary {
  todaySpentUsd: number
  todayImageCount: number
  todayTaskCount: number
  monthSpentUsd: number
  monthImageCount: number
  monthTaskCount: number
  totalSpentUsd: number
  totalImageCount: number
  totalSuccessTasks: number
  totalFailedTasks: number
  successRate: number
  /** 当前所选或激活 Profile 的剩余可调用额度（USD）；未配置总额度且无远端余额时为 null */
  remainingUsd: number | null
  /** 当前所选或激活 Profile 的总额度（USD） */
  totalQuotaUsd: number | null
  /** 剩余额度来源说明 */
  remainingSource: 'remote' | 'budget' | null
  /** 按当前模型单价估算剩余可生图张数 */
  estimatedRemainingImages: number | null
  /** 已成功扣费流水（按时间倒序） */
  records: TaskBillingDetail[]
}

export function computeBillingSummary(
  tasks: TaskRecord[],
  config: BillingConfig,
  options?: {
    filterProfileId?: string
    activeProfileId?: string
    activeModelId?: string
    now?: number
  },
): BillingSummary {
  const nowMs = options?.now ?? Date.now()
  const nowDate = new Date(nowMs)
  const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime()
  const startOfMonth = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime()
  const filterProfileId = options?.filterProfileId || 'all'

  let todaySpentUsd = 0
  let todayImageCount = 0
  let todayTaskCount = 0
  let monthSpentUsd = 0
  let monthImageCount = 0
  let monthTaskCount = 0
  let totalSpentUsd = 0
  let totalImageCount = 0
  let totalSuccessTasks = 0
  let totalFailedTasks = 0

  const records: TaskBillingDetail[] = []

  for (const task of tasks) {
    if (task.createdAt < config.resetTimestamp) continue
    if (filterProfileId !== 'all' && (task.apiProfileId || 'default') !== filterProfileId) {
      continue
    }

    if (task.status === 'error') {
      totalFailedTasks += 1
      continue
    }
    if (task.status !== 'done' || !Array.isArray(task.outputImages) || task.outputImages.length === 0) {
      continue
    }

    const detail = calculateTaskBilling(task, config)
    if (!detail.billed) continue

    records.push(detail)
    totalSuccessTasks += 1
    totalImageCount += detail.imageCount
    totalSpentUsd += detail.costUsd

    if (task.createdAt >= startOfMonth) {
      monthSpentUsd += detail.costUsd
      monthImageCount += detail.imageCount
      monthTaskCount += 1
    }
    if (task.createdAt >= startOfToday) {
      todaySpentUsd += detail.costUsd
      todayImageCount += detail.imageCount
      todayTaskCount += 1
    }
  }

  records.sort((a, b) => b.createdAt - a.createdAt)

  const finishedCount = totalSuccessTasks + totalFailedTasks
  const successRate = finishedCount > 0 ? Math.round((totalSuccessTasks / finishedCount) * 100) : 100

  const targetProfileId =
    filterProfileId !== 'all' ? filterProfileId : options?.activeProfileId || 'profile-official'
  const remoteSnap = config.remoteBalances[targetProfileId]
  const budgetUsd = config.profileBudgetsUsd[targetProfileId]

  let remainingUsd: number | null = null
  let totalQuotaUsd: number | null = null
  let remainingSource: 'remote' | 'budget' | null = null

  if (remoteSnap && typeof remoteSnap.remainingUsd === 'number') {
    remainingUsd = Math.max(0, remoteSnap.remainingUsd)
    totalQuotaUsd = typeof remoteSnap.totalUsd === 'number' ? remoteSnap.totalUsd : null
    remainingSource = 'remote'
  } else if (typeof budgetUsd === 'number' && budgetUsd > 0) {
    // 计算该 Profile 下的累计已扣费
    const profileSpentUsd =
      filterProfileId !== 'all'
        ? totalSpentUsd
        : tasks.reduce((sum, t) => {
            if ((t.apiProfileId || 'default') !== targetProfileId && tasks.some((x) => x.apiProfileId === targetProfileId)) {
              return sum
            }
            return sum + calculateTaskBilling(t, config).costUsd
          }, 0)
    totalQuotaUsd = budgetUsd
    remainingUsd = Math.max(0, Number((budgetUsd - profileSpentUsd).toFixed(6)))
    remainingSource = 'budget'
  }

  const activeUnitPrice = resolveModelUnitPriceUsd(options?.activeModelId, 'auto', 'auto', config)
  const estimatedRemainingImages =
    remainingUsd !== null && activeUnitPrice > 0 ? Math.floor(remainingUsd / activeUnitPrice) : null

  return {
    todaySpentUsd: Number(todaySpentUsd.toFixed(4)),
    todayImageCount,
    todayTaskCount,
    monthSpentUsd: Number(monthSpentUsd.toFixed(4)),
    monthImageCount,
    monthTaskCount,
    totalSpentUsd: Number(totalSpentUsd.toFixed(4)),
    totalImageCount,
    totalSuccessTasks,
    totalFailedTasks,
    successRate,
    remainingUsd: remainingUsd !== null ? Number(remainingUsd.toFixed(4)) : null,
    totalQuotaUsd: totalQuotaUsd !== null ? Number(totalQuotaUsd.toFixed(4)) : null,
    remainingSource,
    estimatedRemainingImages,
    records,
  }
}

/**
 * 将 USD 金额转换为当前配置币种的展示数值与格式化文本
 */
export function convertFromUsd(amountUsd: number, config: BillingConfig): number {
  const rate = config.currency === 'CNY' ? config.usdToCnyRate || 7.2 : 1
  return amountUsd * rate
}

export function convertToUsd(displayAmount: number, config: BillingConfig): number {
  const rate = config.currency === 'CNY' ? config.usdToCnyRate || 7.2 : 1
  return rate > 0 ? displayAmount / rate : displayAmount
}

export function formatCurrencyAmount(
  amountUsd: number,
  config: BillingConfig,
  options?: { compact?: boolean; precision?: number },
): string {
  const symbol = config.currency === 'CNY' ? '¥' : '$'
  const val = convertFromUsd(amountUsd, config)
  if (options?.compact) {
    if (val >= 1000) return `${symbol}${(val / 1000).toFixed(1)}k`
    if (val >= 100) return `${symbol}${val.toFixed(0)}`
    if (val >= 10) return `${symbol}${val.toFixed(1)}`
    return `${symbol}${val.toFixed(2)}`
  }
  const decimals = options?.precision ?? (val > 0 && val < 0.1 ? 3 : 2)
  return `${symbol}${val.toFixed(decimals)}`
}

/**
 * 探测 OpenAI / OneAPI / NewAPI 兼容网关的远端剩余额度
 * 支持：
 * 1. /v1/dashboard/billing/subscription + /v1/dashboard/billing/usage
 * 2. /v1/token/quota
 */
export async function probeRemoteBalance(
  apiUrl: string,
  apiKey: string,
): Promise<RemoteBalanceSnapshot> {
  const cleanUrl = apiUrl.trim().replace(/\/+$/, '')
  const cleanKey = apiKey.trim()
  if (!cleanUrl || !cleanKey) {
    throw new Error('请先在「API 配置」中填写有效的接口地址与 API Key')
  }

  const baseRoot = cleanUrl.replace(/\/v1$/i, '')
  const v1Root = `${baseRoot}/v1`
  const headers: Record<string, string> = {
    Authorization: `Bearer ${cleanKey}`,
    Accept: 'application/json',
  }

  // 通道 1：标准 OpenAI / OneAPI / NewAPI subscription + usage 接口
  try {
    const subResp = await fetch(`${v1Root}/dashboard/billing/subscription`, {
      method: 'GET',
      headers,
    })
    if (subResp.ok) {
      const subData = (await subResp.json()) as {
        hard_limit_usd?: number
        system_hard_limit_usd?: number
      }
      const totalUsd = Number(subData.hard_limit_usd ?? subData.system_hard_limit_usd ?? 0)
      if (totalUsd > 0) {
        let usedUsd = 0
        try {
          const now = new Date()
          const start = new Date(now.getTime() - 90 * 24 * 3600 * 1000)
          const fmt = (d: Date) => d.toISOString().slice(0, 10)
          const usageResp = await fetch(
            `${v1Root}/dashboard/billing/usage?start_date=${fmt(start)}&end_date=${fmt(now)}`,
            { method: 'GET', headers },
          )
          if (usageResp.ok) {
            const usageData = (await usageResp.json()) as { total_usage?: number }
            if (typeof usageData.total_usage === 'number') {
              usedUsd = usageData.total_usage / 100
            }
          }
        } catch {
          // ignore usage error, still return totalUsd
        }
        return {
          remainingUsd: Math.max(0, Number((totalUsd - usedUsd).toFixed(4))),
          usedUsd: Number(usedUsd.toFixed(4)),
          totalUsd: Number(totalUsd.toFixed(4)),
          updatedAt: Date.now(),
          source: 'dashboard/billing',
        }
      }
    }
  } catch {
    // Try next endpoint
  }

  // 通道 2：OneAPI / NewAPI /v1/token/quota 接口（500000 额度单位 = $1）
  try {
    const quotaResp = await fetch(`${v1Root}/token/quota`, {
      method: 'GET',
      headers,
    })
    if (quotaResp.ok) {
      const quotaData = (await quotaResp.json()) as {
        quota?: number
        used_quota?: number
        data?: { quota?: number; used_quota?: number }
      }
      const rawQuota = quotaData.quota ?? quotaData.data?.quota
      const rawUsed = quotaData.used_quota ?? quotaData.data?.used_quota ?? 0
      if (typeof rawQuota === 'number') {
        const remainingUsd = rawQuota > 10000 ? rawQuota / 500000 : rawQuota
        const usedUsd = rawUsed > 10000 ? rawUsed / 500000 : rawUsed
        return {
          remainingUsd: Math.max(0, Number(remainingUsd.toFixed(4))),
          usedUsd: Number(usedUsd.toFixed(4)),
          totalUsd: Number((remainingUsd + usedUsd).toFixed(4)),
          updatedAt: Date.now(),
          source: 'token/quota',
        }
      }
    }
  } catch {
    // Ignore
  }

  throw new Error('当前网关未开放公开余额查询接口，您可直接下方填写「配置可用总额度」，系统将按成功生图自动扣减剩余可用费用')
}
