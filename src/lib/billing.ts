import { useEffect, useState } from 'react'
import type { TaskRecord } from '../types'
import { normalizeBaseUrl } from './devProxy'
import { apiFetch } from './platform'

export type BillingCurrency = 'CNY' | 'USD'
export type BillingCapsuleMode = 'spent' | 'remaining'

export interface RemoteBalanceSnapshot {
  remainingUsd: number | null
  usedUsd?: number
  totalUsd?: number | null
  unlimited?: boolean
  updatedAt: number
  source: string
  /** 从远端网关自动拉取并解析到的模型实际单价（USD/张） */
  syncedModelPricesUsd?: Record<string, number>
  /** 远端网关返回的可用模型数量 */
  discoveredModelsCount?: number
}

export interface BillingConfig {
  /** 侧栏/顶栏胶囊展示模式：spent=累计已扣，remaining=剩余可调用额度 */
  capsuleMode: BillingCapsuleMode
  /** 展示币种：默认美元 $ (USD，与中转站额度 1:1) 或人民币 ¥ (CNY) */
  currency: BillingCurrency
  /** 标记用户是否手动切换过币种（未手动切换的历史缓存自动对齐为默认 USD） */
  currencyUserSelected?: boolean
  /** 标记已清理旧版自动写入的预设单价缓存 */
  noPresetMigrated?: boolean
  /** 美元兑人民币汇率（默认 7.2） */
  usdToCnyRate: number
  /** 全局自定义单张生图价格（按 USD 存储，null 表示未设置） */
  customPricePerImageUsd: number | null
  /** 按模型 ID 远端同步或手动设置的单张价格（USD） */
  modelPriceOverridesUsd: Record<string, number>
  /** 各 API Profile 的预设总额度/充值额度（USD），用于计算「剩余可调用费用」 */
  profileBudgetsUsd: Record<string, number>
  /** 从中转站/网关实时查询缓存的远端余额（按 Profile ID 索引） */
  remoteBalances: Record<string, RemoteBalanceSnapshot>
  /** 统计起点时间戳（毫秒），早于该时间的历史任务不计入当前账单周期 */
  resetTimestamp: number
}

export const BILLING_STORAGE_KEY = 'siluna_billing_config_v1'
const BILLING_CHANGE_EVENT = 'siluna-billing-config-change'

export const DEFAULT_BILLING_CONFIG: BillingConfig = {
  capsuleMode: 'spent',
  currency: 'USD',
  currencyUserSelected: false,
  noPresetMigrated: true,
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
    const currencyUserSelected = parsed.currencyUserSelected === true
    const resolvedCurrency: BillingCurrency = currencyUserSelected
      ? parsed.currency === 'CNY'
        ? 'CNY'
        : 'USD'
      : 'USD'

    // 清理旧版曾把本地预设（0.042 / 0.04）假同步写入 modelPriceOverridesUsd 的残留数据
    const noPresetMigrated = parsed.noPresetMigrated === true
    const rawOverrides =
      parsed.modelPriceOverridesUsd && typeof parsed.modelPriceOverridesUsd === 'object'
        ? { ...parsed.modelPriceOverridesUsd }
        : {}
    if (!noPresetMigrated) {
      for (const [k, v] of Object.entries(rawOverrides)) {
        if (v === 0.042 || v === 0.04) {
          delete rawOverrides[k]
        }
      }
    }

    return {
      capsuleMode: parsed.capsuleMode === 'remaining' ? 'remaining' : 'spent',
      currency: resolvedCurrency,
      currencyUserSelected,
      noPresetMigrated: true,
      usdToCnyRate:
        typeof parsed.usdToCnyRate === 'number' && parsed.usdToCnyRate > 0 ? parsed.usdToCnyRate : 7.2,
      customPricePerImageUsd:
        typeof parsed.customPricePerImageUsd === 'number' && parsed.customPricePerImageUsd >= 0
          ? parsed.customPricePerImageUsd
          : null,
      modelPriceOverridesUsd: rawOverrides,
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
 * 获取已生效（远端同步或用户手动设置）的单张图片模型单价（USD）；
 * 若既未从远端获取到单价、用户也未手动设置，则返回 null（绝不使用预设假单价）。
 */
export function getConfiguredModelUnitPriceUsd(
  modelId: string | undefined,
  config: BillingConfig = DEFAULT_BILLING_CONFIG,
): number | null {
  if (typeof config.customPricePerImageUsd === 'number' && config.customPricePerImageUsd >= 0) {
    return config.customPricePerImageUsd
  }

  const normalizedModel = (modelId || '').trim().toLowerCase()
  if (normalizedModel && typeof config.modelPriceOverridesUsd[normalizedModel] === 'number') {
    return Math.max(0, config.modelPriceOverridesUsd[normalizedModel])
  }

  if (normalizedModel.includes('/')) {
    const shortModel = normalizedModel.split('/').pop()!
    if (shortModel && typeof config.modelPriceOverridesUsd[shortModel] === 'number') {
      return Math.max(0, config.modelPriceOverridesUsd[shortModel])
    }
  }

  return null
}

/**
 * 计算单张图片对应的模型单价（USD）；未获取/未配置时返回 0（不回退任何预设价）
 */
export function resolveModelUnitPriceUsd(
  modelId: string | undefined,
  _size?: string | undefined,
  _quality?: string | undefined,
  config: BillingConfig = DEFAULT_BILLING_CONFIG,
): number {
  return getConfiguredModelUnitPriceUsd(modelId, config) ?? 0
}

export interface TaskBillingDetail {
  taskId: string
  billed: boolean
  imageCount: number
  /** 实际成功落盘的图片张数 */
  succeededImageCount?: number
  /** 请求已送达服务端并在生成结束回传阶段因连接被重置/中断而上游已实际扣费的子请求数 */
  resetBilledCount?: number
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
 * 判断子请求或长耗时任务报错是否属于「上游已完成生成并扣费，仅在回传响应或下载图片阶段连接被重置/中断」：
 * - 连接被服务器重置（TCP RST，常见于 5G NAT / 反向代理 60s 空闲超时断连）
 * - 服务器未返回响应就关闭了连接（上游长耗时生成后网关断开连接）
 * - 读取响应时连接中断（响应头已返回、传输响应体途中中断）
 * - 图片链接下载失败 / 图片 URL 下载失败（生图已完成扣费并返回 URL，拉取图片文件时中断）
 */
export function isUpstreamBilledSubtaskError(errorText: string | null | undefined): boolean {
  if (!errorText) return false
  return (
    errorText.includes('连接被服务器重置') ||
    errorText.includes('服务器未返回响应就关闭了连接') ||
    errorText.includes('读取响应时连接中断') ||
    errorText.includes('图片链接下载失败') ||
    errorText.includes('图片 URL 下载失败')
  )
}

/**
 * 计算单笔任务的实际扣费：
 * 1. 已完成（status === 'done'）任务：计入成功生成的图片张数 + 同批次中因回传阶段连接被服务器重置/中断而上游已实际扣费的子任务张数；
 * 2. 整单因长耗时（>= 15s）后连接被服务器重置/中断且未手动退单关闭（!orderClosed）的任务：按请求张数计入上游已扣费；
 * 3. 其余立即失败（鉴权失败、参数错误、立即断网）或进行中（running）任务绝不计入扣费。
 */
export function calculateTaskBilling(
  task: TaskRecord,
  config: BillingConfig = DEFAULT_BILLING_CONFIG,
): TaskBillingDetail {
  const succeededImageCount = Array.isArray(task.outputImages) ? task.outputImages.length : 0
  const outputResetErrorCount = Array.isArray(task.outputErrors)
    ? task.outputErrors.filter((item) => isUpstreamBilledSubtaskError(item?.error)).length
    : 0
  const isLateResetErrorTask =
    task.status === 'error' &&
    !task.orderClosed &&
    task.createdAt >= config.resetTimestamp &&
    (task.elapsed ?? 0) >= 15_000 &&
    isUpstreamBilledSubtaskError(task.error)

  const resetBilledCount =
    task.status === 'done' && succeededImageCount > 0 && !task.orderClosed && task.createdAt >= config.resetTimestamp
      ? outputResetErrorCount
      : isLateResetErrorTask
        ? Math.max(1, outputResetErrorCount || task.params?.n || 1)
        : 0

  const imageCount =
    task.status === 'done' && succeededImageCount > 0 && !task.orderClosed && task.createdAt >= config.resetTimestamp
      ? succeededImageCount + resetBilledCount
      : isLateResetErrorTask
        ? resetBilledCount
        : succeededImageCount

  const isBilled =
    !task.orderClosed &&
    task.createdAt >= config.resetTimestamp &&
    ((task.status === 'done' && succeededImageCount > 0) || isLateResetErrorTask)

  const modelId = task.apiModel || 'gpt-image-2.5'
  const size = task.params?.size || 'auto'
  const quality = task.params?.quality || 'auto'
  const unitPriceUsd = resolveModelUnitPriceUsd(modelId, size, quality, config)
  const costUsd = isBilled ? Number((unitPriceUsd * imageCount).toFixed(6)) : 0

  return {
    taskId: task.id,
    billed: isBilled,
    imageCount,
    succeededImageCount,
    resetBilledCount,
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
    }

    const detail = calculateTaskBilling(task, config)
    if (!detail.billed) continue

    records.push(detail)
    if (task.status === 'done') {
      totalSuccessTasks += 1
    }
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
    const snapUpdatedAt = typeof remoteSnap.updatedAt === 'number' ? remoteSnap.updatedAt : 0
    const postSnapSpentUsd =
      snapUpdatedAt > 0
        ? tasks.reduce((sum, t) => {
            if (
              (t.apiProfileId || 'default') !== targetProfileId &&
              tasks.some((x) => x.apiProfileId === targetProfileId)
            ) {
              return sum
            }
            const taskFinishTs = t.finishedAt ?? t.createdAt
            if (taskFinishTs <= snapUpdatedAt) return sum
            return sum + calculateTaskBilling(t, config).costUsd
          }, 0)
        : 0
    remainingUsd = Math.max(0, Number((remoteSnap.remainingUsd - postSnapSpentUsd).toFixed(6)))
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
function parsePositiveUsd(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw < 100) {
    return Number(raw.toFixed(4))
  }
  if (typeof raw === 'string' && raw.trim()) {
    const num = Number(raw.trim().replace(/^\$/, ''))
    if (Number.isFinite(num) && num > 0 && num < 100) {
      return Number(num.toFixed(4))
    }
  }
  return null
}

function extractModelPriceFromEntry(entry: Record<string, unknown>): number | null {
  const directCandidates = [
    entry.model_price,
    entry.per_image_price,
    entry.image_price,
    entry.price,
    entry.unit_price,
    entry.input_cost_per_image,
    entry.output_cost_per_image,
  ]
  for (const cand of directCandidates) {
    const parsed = parsePositiveUsd(cand)
    if (parsed !== null) return parsed
  }

  if (entry.pricing && typeof entry.pricing === 'object') {
    const pricing = entry.pricing as Record<string, unknown>
    const pricingCandidates = [
      pricing.image,
      pricing.per_image,
      pricing.request,
      pricing.model_price,
      pricing.unit_price,
    ]
    for (const cand of pricingCandidates) {
      const parsed = parsePositiveUsd(cand)
      if (parsed !== null) return parsed
    }
  }

  // OneAPI / NewAPI model_ratio (通常 1 倍率 = $0.002/1k tokens，按次生图常见 ratio 如 20 = $0.04)
  if (typeof entry.model_ratio === 'number' && entry.model_ratio > 0) {
    const modelName = String(entry.model_name ?? entry.id ?? '').toLowerCase()
    if (/image|dall-e|flux|midjourney|mj|ideogram|recraft|seedream|jimeng|wanx|banana|imagen/i.test(modelName)) {
      const converted = entry.model_ratio * 0.002
      if (converted >= 0.001 && converted <= 5) {
        return Number(converted.toFixed(4))
      }
    }
  }

  return null
}

/**
 * 从远端网关（/api/pricing、/api/available_model、/api/log/token、/v1/models）自动拉取模型实际单价
 */
export async function probeRemoteModelPrices(
  baseRoot: string,
  v1Root: string,
  headers: Record<string, string>,
  hintModelIds: string[] = [],
  cleanKey = '',
): Promise<{ syncedModelPricesUsd: Record<string, number>; discoveredModelsCount: number; reachable: boolean }> {
  const syncedModelPricesUsd: Record<string, number> = {}
  const discoveredIds = new Set<string>()
  let reachable = false
  const publicHeaders: Record<string, string> = { Accept: 'application/json' }

  // 1. 探测 OneAPI / NewAPI / VoAPI / Veloera 的 /api/pricing 接口（兼容带 Token 与免鉴权公开访问）
  for (const reqHeaders of [headers, publicHeaders]) {
    if (Object.keys(syncedModelPricesUsd).length > 0) break
    try {
      const pricingResp = await apiFetch(`${baseRoot}/api/pricing`, { method: 'GET', headers: reqHeaders })
      if (pricingResp.ok) {
        reachable = true
        const body = (await pricingResp.json()) as {
          data?: unknown[] | Record<string, unknown>
        }
        if (Array.isArray(body.data)) {
          for (const raw of body.data) {
            if (!raw || typeof raw !== 'object') continue
            const item = raw as Record<string, unknown>
            const id = String(item.model_name ?? item.id ?? item.model ?? '').trim().toLowerCase()
            if (!id) continue
            discoveredIds.add(id)
            const price = extractModelPriceFromEntry(item)
            if (price !== null) {
              syncedModelPricesUsd[id] = price
              const shortId = id.includes('/') ? id.split('/').pop()! : ''
              if (shortId && typeof syncedModelPricesUsd[shortId] !== 'number') {
                syncedModelPricesUsd[shortId] = price
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 2. 探测 NewAPI / VoAPI 的 /api/available_model 接口
  if (Object.keys(syncedModelPricesUsd).length === 0) {
    for (const reqHeaders of [headers, publicHeaders]) {
      if (Object.keys(syncedModelPricesUsd).length > 0) break
      try {
        const availResp = await apiFetch(`${baseRoot}/api/available_model`, {
          method: 'GET',
          headers: reqHeaders,
        })
        if (availResp.ok) {
          reachable = true
          const body = (await availResp.json()) as { data?: Record<string, unknown> }
          if (body.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
            for (const [rawKey, rawVal] of Object.entries(body.data)) {
              const id = rawKey.trim().toLowerCase()
              if (!id) continue
              discoveredIds.add(id)
              if (rawVal && typeof rawVal === 'object') {
                const valObj = rawVal as Record<string, unknown>
                const priceObj =
                  valObj.price && typeof valObj.price === 'object'
                    ? (valObj.price as Record<string, unknown>)
                    : valObj
                const price = extractModelPriceFromEntry({ ...priceObj, model_name: id })
                if (price !== null) {
                  syncedModelPricesUsd[id] = price
                }
              }
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // 2.5 探测 NewAPI 的 /api/ratio_config 公开倍率与固定价格接口
  if (Object.keys(syncedModelPricesUsd).length === 0) {
    for (const reqHeaders of [headers, publicHeaders]) {
      if (Object.keys(syncedModelPricesUsd).length > 0) break
      try {
        const ratioResp = await apiFetch(`${baseRoot}/api/ratio_config`, {
          method: 'GET',
          headers: reqHeaders,
        })
        if (ratioResp.ok) {
          reachable = true
          const body = (await ratioResp.json()) as {
            data?: {
              model_price?: Record<string, unknown>
              model_ratio?: Record<string, unknown>
            }
          }
          const modelPriceMap = body.data?.model_price
          if (modelPriceMap && typeof modelPriceMap === 'object') {
            for (const [rawKey, rawVal] of Object.entries(modelPriceMap)) {
              const id = rawKey.trim().toLowerCase()
              const parsed = parsePositiveUsd(rawVal)
              if (id && parsed !== null) {
                syncedModelPricesUsd[id] = parsed
                discoveredIds.add(id)
              }
            }
          }
          const modelRatioMap = body.data?.model_ratio
          if (modelRatioMap && typeof modelRatioMap === 'object') {
            for (const [rawKey, rawVal] of Object.entries(modelRatioMap)) {
              const id = rawKey.trim().toLowerCase()
              if (!id || typeof syncedModelPricesUsd[id] === 'number') continue
              const price = extractModelPriceFromEntry({ model_name: id, model_ratio: rawVal })
              if (price !== null) {
                syncedModelPricesUsd[id] = price
                discoveredIds.add(id)
              }
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // 3. 探测 OneAPI / NewAPI 令牌日志接口 /api/log/token（直接从使用记录的 quota / 500000 还原真实单次扣费）
  if (cleanKey) {
    try {
      const logResp = await apiFetch(
        `${baseRoot}/api/log/token?key=${encodeURIComponent(cleanKey)}`,
        { method: 'GET', headers },
      )
      if (logResp.ok) {
        reachable = true
        const logBody = (await logResp.json()) as {
          data?: unknown[] | { items?: unknown[]; data?: unknown[] }
        }
        const rawList = Array.isArray(logBody.data)
          ? logBody.data
          : Array.isArray(logBody.data?.items)
            ? logBody.data.items
            : Array.isArray(logBody.data?.data)
              ? logBody.data.data
              : []
        for (const rawItem of rawList) {
          if (!rawItem || typeof rawItem !== 'object') continue
          const entry = rawItem as Record<string, unknown>
          const modelId = String(entry.model_name ?? entry.model ?? '').trim().toLowerCase()
          const rawQuota = Number(entry.quota ?? 0)
          if (modelId && rawQuota > 0 && typeof syncedModelPricesUsd[modelId] !== 'number') {
            const unitUsd = rawQuota >= 100 ? Number((rawQuota / 500000).toFixed(4)) : Number(rawQuota.toFixed(4))
            if (unitUsd > 0 && unitUsd < 10) {
              syncedModelPricesUsd[modelId] = unitUsd
              discoveredIds.add(modelId)
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 4. 探测标准 /v1/models（OpenAI / OpenRouter / LiteLLM / OneAPI）
  try {
    const modelsResp = await apiFetch(`${v1Root}/models`, { method: 'GET', headers })
    if (modelsResp.ok) {
      reachable = true
      const body = (await modelsResp.json()) as { data?: unknown[] }
      if (Array.isArray(body.data)) {
        for (const raw of body.data) {
          if (!raw || typeof raw !== 'object') continue
          const item = raw as Record<string, unknown>
          const id = String(item.id ?? item.model_name ?? item.name ?? '').trim().toLowerCase()
          if (!id) continue
          discoveredIds.add(id)
          if (typeof syncedModelPricesUsd[id] !== 'number') {
            const price = extractModelPriceFromEntry(item)
            if (price !== null) {
              syncedModelPricesUsd[id] = price
            }
          }
        }
      }
    }
  } catch {
    // ignore
  }

  // 5. 若网关返回了带厂商前缀的模型价（如 openai/gpt-image-1），对齐映射到当前 hintModelIds
  for (const rawHint of hintModelIds) {
    const hint = rawHint.trim().toLowerCase()
    if (!hint || typeof syncedModelPricesUsd[hint] === 'number') continue
    const shortHint = hint.includes('/') ? hint.split('/').pop()! : hint
    for (const [k, price] of Object.entries(syncedModelPricesUsd)) {
      const shortK = k.includes('/') ? k.split('/').pop()! : k
      if (shortK === shortHint) {
        syncedModelPricesUsd[hint] = price
        break
      }
    }
  }

  return {
    syncedModelPricesUsd,
    discoveredModelsCount: discoveredIds.size,
    reachable,
  }
}

/**
 * 探测 OpenAI / OneAPI / NewAPI / OpenRouter / SiliconFlow 等兼容网关的远端剩余额度与模型实际单价
 * 支持：
 * 1. /v1/dashboard/billing/subscription + /v1/dashboard/billing/usage（及根路径 /dashboard/billing/*）
 * 2. /v1/token/quota 与 /api/user/self（OneAPI / NewAPI 额度单位 500000 = $1）
 * 3. /api/v1/auth/key 与 /api/v1/key（OpenRouter）
 * 4. /v1/user/info（SiliconFlow 等）
 * 5. /api/pricing、/api/available_model、/v1/models（自动拉取模型实际单价）
 */
export async function probeRemoteBalance(
  apiUrl: string,
  apiKey: string,
  options?: {
    hintModelIds?: string[]
    allowPriceOnly?: boolean
    fallbackApiKey?: string
  },
): Promise<RemoteBalanceSnapshot> {
  const cleanUrl = apiUrl.trim().replace(/\/+$/, '')
  const rawKey = apiKey.trim()
  const cleanKey =
    rawKey && rawKey !== '__stored__'
      ? rawKey
      : (options?.fallbackApiKey?.trim() || '').replace(/^__stored__$/, '')
  if (!cleanUrl || !cleanKey) {
    throw new Error('请先在「API 配置」中填写并保存有效的接口地址与 API Key')
  }

  const normalizedUrl = normalizeBaseUrl(cleanUrl).replace(/\/+$/, '')
  const baseRoot = normalizedUrl.replace(/\/v1$/i, '')
  const v1Root = `${baseRoot}/v1`
  const headers: Record<string, string> = {
    Authorization: `Bearer ${cleanKey}`,
    Accept: 'application/json',
  }

  // 并行启动模型实际单价探测
  const pricingPromise = probeRemoteModelPrices(
    baseRoot,
    v1Root,
    headers,
    options?.hintModelIds ?? [],
    cleanKey,
  )

  const attachPricing = async (snap: RemoteBalanceSnapshot): Promise<RemoteBalanceSnapshot> => {
    const pricing = await pricingPromise
    return {
      ...snap,
      syncedModelPricesUsd: pricing.syncedModelPricesUsd,
      discoveredModelsCount: pricing.discoveredModelsCount,
    }
  }

  let unlimitedFallbackSnap: RemoteBalanceSnapshot | null = null

  // 通道 1：标准 OpenAI / OneAPI / NewAPI subscription + usage / credit_grants 接口
  for (const prefix of [v1Root, baseRoot]) {
    try {
      const subResp = await apiFetch(`${prefix}/dashboard/billing/subscription`, {
        method: 'GET',
        headers,
      })
      if (subResp.ok) {
        const subData = (await subResp.json()) as {
          hard_limit_usd?: number
          system_hard_limit_usd?: number
          soft_limit_usd?: number
          has_payment_method?: boolean
        }
        const totalUsd = Number(
          subData.hard_limit_usd ?? subData.system_hard_limit_usd ?? subData.soft_limit_usd ?? 0,
        )
        if (totalUsd > 0) {
          let usedUsd = 0
          const now = new Date()
          const start90 = new Date(now.getTime() - 90 * 24 * 3600 * 1000)
          const start30 = new Date(now.getTime() - 30 * 24 * 3600 * 1000)
          const fmt = (d: Date) => d.toISOString().slice(0, 10)
          const usageUrls = [
            `${prefix}/dashboard/billing/usage?start_date=${fmt(start90)}&end_date=${fmt(now)}`,
            `${prefix}/dashboard/billing/usage?start_date=${fmt(start30)}&end_date=${fmt(now)}`,
            `${prefix}/dashboard/billing/usage`,
          ]
          for (const uUrl of usageUrls) {
            try {
              const usageResp = await apiFetch(uUrl, { method: 'GET', headers })
              if (usageResp.ok) {
                const usageData = (await usageResp.json()) as { total_usage?: number }
                if (typeof usageData.total_usage === 'number') {
                  usedUsd = usageData.total_usage / 100
                  break
                }
              }
            } catch {
              // try next usage url
            }
          }
          const isUnlimited = totalUsd >= 10_000_000
          const candidateSnap: RemoteBalanceSnapshot = {
            remainingUsd: isUnlimited ? null : Math.max(0, Number((totalUsd - usedUsd).toFixed(4))),
            usedUsd: Number(usedUsd.toFixed(4)),
            totalUsd: isUnlimited ? null : Number(totalUsd.toFixed(4)),
            unlimited: isUnlimited,
            updatedAt: Date.now(),
            source: 'dashboard/billing',
          }
          if (!isUnlimited) {
            return attachPricing(candidateSnap)
          }
          unlimitedFallbackSnap = candidateSnap
        }
      }
    } catch {
      // Try next endpoint
    }

    try {
      const grantsResp = await apiFetch(`${prefix}/dashboard/billing/credit_grants`, {
        method: 'GET',
        headers,
      })
      if (grantsResp.ok) {
        const grantsData = (await grantsResp.json()) as {
          total_granted?: number
          total_used?: number
          total_available?: number
        }
        if (typeof grantsData.total_available === 'number') {
          const isUnlimited = grantsData.total_available >= 10_000_000
          const candidateSnap: RemoteBalanceSnapshot = {
            remainingUsd: isUnlimited ? null : Math.max(0, Number(grantsData.total_available.toFixed(4))),
            usedUsd: typeof grantsData.total_used === 'number' ? Number(grantsData.total_used.toFixed(4)) : undefined,
            totalUsd:
              !isUnlimited && typeof grantsData.total_granted === 'number'
                ? Number(grantsData.total_granted.toFixed(4))
                : null,
            unlimited: isUnlimited,
            updatedAt: Date.now(),
            source: 'dashboard/credit_grants',
          }
          if (!isUnlimited) {
            return attachPricing(candidateSnap)
          }
          if (!unlimitedFallbackSnap) unlimitedFallbackSnap = candidateSnap
        }
      }
    } catch {
      // Ignore
    }
  }

  // 通道 2：NewAPI / OneAPI 令牌级额度查询接口（/api/usage/token/、/v1/token/quota、/api/user/self）
  for (const quotaUrl of [
    `${baseRoot}/api/usage/token/`,
    `${baseRoot}/api/usage/token`,
    `${v1Root}/token/quota`,
    `${baseRoot}/api/token/quota`,
    `${baseRoot}/api/user/self`,
  ]) {
    try {
      const quotaResp = await apiFetch(quotaUrl, {
        method: 'GET',
        headers,
      })
      if (quotaResp.ok) {
        const quotaData = (await quotaResp.json()) as {
          quota?: number
          remain_quota?: number
          remaining_quota?: number
          total_available?: number
          total_granted?: number
          used_quota?: number
          total_used?: number
          unlimited_quota?: boolean
          data?: {
            quota?: number
            remain_quota?: number
            remaining_quota?: number
            total_available?: number
            total_granted?: number
            used_quota?: number
            total_used?: number
            unlimited_quota?: boolean
          }
        }
        const d = quotaData.data ?? quotaData
        const rawQuota =
          d.total_available ??
          d.remain_quota ??
          d.remaining_quota ??
          d.quota ??
          quotaData.total_available ??
          quotaData.quota
        const rawUsed = d.total_used ?? d.used_quota ?? quotaData.total_used ?? quotaData.used_quota ?? 0
        const rawGranted = d.total_granted ?? quotaData.total_granted
        const unlimited = Boolean(d.unlimited_quota ?? quotaData.unlimited_quota)
        if (typeof rawQuota === 'number' || unlimited) {
          const norm = (val: number) => (val > 10000 ? val / 500000 : val)
          const remainingUsd = typeof rawQuota === 'number' ? norm(rawQuota) : 0
          const usedUsd = typeof rawUsed === 'number' ? norm(rawUsed) : 0
          const totalUsd =
            typeof rawGranted === 'number' && rawGranted > 0
              ? norm(rawGranted)
              : remainingUsd + usedUsd
          return attachPricing({
            remainingUsd: unlimited ? null : Math.max(0, Number(remainingUsd.toFixed(4))),
            usedUsd: Number(usedUsd.toFixed(4)),
            totalUsd: unlimited ? null : Number(totalUsd.toFixed(4)),
            unlimited,
            updatedAt: Date.now(),
            source: quotaUrl.includes('usage/token')
              ? 'api/usage/token'
              : quotaUrl.includes('user/self')
                ? 'api/user/self'
                : 'token/quota',
          })
        }
      }
    } catch {
      // Ignore
    }
  }

  // 通道 3：OpenRouter /api/v1/auth/key 或 /api/v1/key 接口
  for (const orUrl of [`${baseRoot}/api/v1/auth/key`, `${baseRoot}/api/v1/key`]) {
    try {
      const orResp = await apiFetch(orUrl, { method: 'GET', headers })
      if (orResp.ok) {
        const orData = (await orResp.json()) as {
          data?: { limit?: number | null; usage?: number; limit_remaining?: number | null }
        }
        if (orData.data && typeof orData.data === 'object') {
          const usedUsd = Number(orData.data.usage ?? 0)
          const rem = orData.data.limit_remaining
          const lim = orData.data.limit
          if (typeof rem === 'number' || typeof lim === 'number') {
            const remainingUsd =
              typeof rem === 'number' ? Math.max(0, rem) : Math.max(0, Number(lim) - usedUsd)
            return attachPricing({
              remainingUsd: Number(remainingUsd.toFixed(4)),
              usedUsd: Number(usedUsd.toFixed(4)),
              totalUsd: typeof lim === 'number' ? Number(lim.toFixed(4)) : Number((remainingUsd + usedUsd).toFixed(4)),
              updatedAt: Date.now(),
              source: 'openrouter/key',
            })
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  // 通道 4：SiliconFlow /v1/user/info 接口
  try {
    const sfResp = await apiFetch(`${v1Root}/user/info`, { method: 'GET', headers })
    if (sfResp.ok) {
      const sfData = (await sfResp.json()) as {
        data?: { totalBalance?: string | number; balance?: string | number }
      }
      const rawBal = sfData.data?.totalBalance ?? sfData.data?.balance
      const parsedBal = typeof rawBal === 'string' ? Number(rawBal) : rawBal
      if (typeof parsedBal === 'number' && Number.isFinite(parsedBal) && parsedBal >= 0) {
        return attachPricing({
          remainingUsd: Number(parsedBal.toFixed(4)),
          updatedAt: Date.now(),
          source: 'user/info',
        })
      }
    }
  } catch {
    // Ignore
  }

  if (unlimitedFallbackSnap) {
    return attachPricing(unlimitedFallbackSnap)
  }

  // 通道 5：若网关未公开余额接口，但确实从远端拉取到了真实模型价格，返回已同步的模型实际单价
  const pricing = await pricingPromise
  if (options?.allowPriceOnly && Object.keys(pricing.syncedModelPricesUsd).length > 0) {
    return {
      remainingUsd: null,
      updatedAt: Date.now(),
      source: 'model-pricing',
      syncedModelPricesUsd: pricing.syncedModelPricesUsd,
      discoveredModelsCount: pricing.discoveredModelsCount,
    }
  }

  throw new Error('未获取到远端余额与模型单价（当前中转站未对 API Key 开放余额和价格查询接口），请在下方手动填写单价与总额度')
}

/**
 * 生图任务结束后在后台静默同步当前 Profile 的远端余额与模型真实单价：
 * - 自动更新 remoteBalances[profileId] 与 modelPriceOverridesUsd；
 * - 任何网络或接口不支持错误均静默忽略，不影响主流程；
 * - 单元测试环境跳过自动后台探测，避免干扰测试对 fetch 调用次数的断言。
 */
export async function syncRemoteBillingAfterTask(options: {
  profileId: string
  apiUrl: string
  apiKey: string
  modelId?: string
}): Promise<void> {
  if (typeof window === 'undefined') return
  if (import.meta.env.MODE === 'test' || import.meta.env.VITEST) return
  const cleanUrl = options.apiUrl?.trim()
  const cleanKey = options.apiKey?.trim()
  if (!cleanUrl || !cleanKey || cleanKey === '__stored__') return

  try {
    const hintModels = options.modelId ? [options.modelId] : []
    const snap = await probeRemoteBalance(cleanUrl, cleanKey, {
      hintModelIds: hintModels,
      allowPriceOnly: true,
      fallbackApiKey: cleanKey,
    })
    const current = loadBillingConfig()
    const nextOverrides = {
      ...current.modelPriceOverridesUsd,
      ...(snap.syncedModelPricesUsd ?? {}),
    }
    const prevSnap = current.remoteBalances[options.profileId]
    const nextRemoteSnap: RemoteBalanceSnapshot =
      snap.remainingUsd !== null || !prevSnap
        ? snap
        : {
            ...prevSnap,
            syncedModelPricesUsd: {
              ...(prevSnap.syncedModelPricesUsd ?? {}),
              ...(snap.syncedModelPricesUsd ?? {}),
            },
            discoveredModelsCount: snap.discoveredModelsCount ?? prevSnap.discoveredModelsCount,
          }
    saveBillingConfig({
      modelPriceOverridesUsd: nextOverrides,
      remoteBalances: {
        ...current.remoteBalances,
        [options.profileId]: nextRemoteSnap,
      },
    })
  } catch {
    // 静默忽略不支持公开余额/单价接口的服务商
  }
}

