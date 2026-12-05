import { getActiveApiProfile, getCustomProviderDefinition } from './apiProfiles'
import { callFalAiImageApi } from './falAiImageApi'
import { callGeminiImageApi } from './geminiImageApi'
import { callOpenAICompatibleImageApi } from './openaiCompatibleImageApi'
import {
  buildSubtaskLockedPrompt,
  mergeActualParams,
  resolveSubtaskRequestConcurrency,
  runWithConcurrencySettled,
  type CallApiOptions,
  type CallApiResult,
} from './imageApiShared'

export type { CallApiOptions, CallApiResult } from './imageApiShared'
export { normalizeBaseUrl } from './devProxy'

async function dispatchSingleProviderCall(opts: CallApiOptions): Promise<CallApiResult> {
  const profile = getActiveApiProfile(opts.settings)
  if (profile.provider === 'fal') return callFalAiImageApi(opts, profile)
  if (profile.provider === 'google') return callGeminiImageApi(opts, profile)

  return callOpenAICompatibleImageApi(opts, profile, getCustomProviderDefinition(opts.settings, profile.provider))
}

export async function callImageApi(opts: CallApiOptions): Promise<CallApiResult> {
  const count = Math.max(1, Math.min(50, opts.params.n || 1))
  const useSubtaskLock = Boolean(
    opts.settings.concurrencyMode === 'subtask' ? count > 1 : opts.params.subtask_lock,
  )

  if (useSubtaskLock && (count > 1 || opts.inputImageDataUrls.length > 0)) {
    const sharedInputBlobsHolder = opts.sharedInputBlobsHolder ?? {}
    const settled = await runWithConcurrencySettled(
      Array.from({ length: count }, (_, requestIndex) => () =>
        dispatchSingleProviderCall({
          ...opts,
          sharedInputBlobsHolder,
          prompt: buildSubtaskLockedPrompt(
            opts.prompt,
            requestIndex + 1,
            count,
            opts.inputImageDataUrls.length,
          ),
          params: {
            ...opts.params,
            n: 1,
            subtask_lock: false,
          },
          onPartialImage: opts.onPartialImage
            ? (partial) => opts.onPartialImage?.({ ...partial, requestIndex })
            : undefined,
        }),
      ),
      resolveSubtaskRequestConcurrency(opts),
    )

    const successful = settled
      .filter((item): item is PromiseFulfilledResult<CallApiResult> => item.status === 'fulfilled')
      .map((item) => item.value)

    if (!successful.length) {
      const firstRejected = settled.find((item): item is PromiseRejectedResult => item.status === 'rejected')!
      throw firstRejected.reason
    }

    const images = successful.flatMap((res) => res.images)
    const actualParamsList = successful.flatMap((res) =>
      res.actualParamsList?.length ? res.actualParamsList : res.images.map(() => res.actualParams),
    )
    const revisedPrompts = successful.flatMap((res) =>
      res.revisedPrompts?.length ? res.revisedPrompts : res.images.map(() => undefined),
    )
    const rawImageUrls = settled.flatMap((res) =>
      res.status === 'fulfilled'
        ? (res.value.rawImageUrls ?? [])
        : ((res.reason as { rawImageUrls?: string[] } | undefined)?.rawImageUrls ?? []),
    )
    const failedRequests = settled.flatMap((res, requestIndex) =>
      res.status === 'rejected'
        ? [{ requestIndex, error: res.reason instanceof Error ? res.reason.message : String(res.reason) }]
        : [],
    )

    return {
      images,
      actualParams: mergeActualParams(successful[0]?.actualParams ?? {}, { n: images.length }),
      actualParamsList,
      revisedPrompts,
      ...(rawImageUrls.length ? { rawImageUrls } : {}),
      ...(failedRequests.length ? { failedRequests } : {}),
    }
  }

  return dispatchSingleProviderCall(opts)
}
