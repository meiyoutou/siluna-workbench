import { createElement, useEffect } from 'react'
import { readText as readTauriClipboardText } from '@tauri-apps/plugin-clipboard-manager'
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link'
import type { AppSettings } from '../types'
import { restoreExplicitPresetConfig, useStore } from '../store'
import { normalizeSettings } from '../lib/apiProfiles'
import { clearGenerateDeepLinkParams, describeImportLink, handledImportLinks, inspectGenerateDeepLink, looksLikeGenerateDeepLink, parseImportLink, type GenerateDeepLinkPayload } from '../lib/importLink'
import { isTauri } from '../lib/platform'
import { buildSettingsFromUrlParams, getExplicitUrlSettingsIds } from '../lib/urlSettings'
import ImportLinkDiff from '../components/ImportLinkDiff'

/** 按链接参数计算导入后的设置；需在预置配置加载完成后调用 */
export async function applyUrlSettings(baseSettings: Partial<AppSettings>, searchParams: URLSearchParams) {
  const ids = getExplicitUrlSettingsIds(searchParams)
  const restored = await restoreExplicitPresetConfig(ids)
  const restoredSettings = useStore.getState().settings
  const sourceSettings = restored
    ? { ...restoredSettings, ...baseSettings, customProviders: restoredSettings.customProviders, profiles: restoredSettings.profiles }
    : baseSettings
  const nextSettings = buildSettingsFromUrlParams(sourceSettings, searchParams)
  return Object.keys(nextSettings).length ? nextSettings : sourceSettings
}

let promptQueue = Promise.resolve()
// 冷启动的 deep link 只读取一次，StrictMode 下 effect 会执行两次
let launchLinkChecked = false
let pendingGenerateLink: GenerateDeepLinkPayload | null = null
let lastDispatchedSignature = ''
let lastDispatchedAt = 0
const copiedGenerateSignatures = new Set<string>()
const placeholderLinkMessage = '链接未包含真实提示词，请让发送方重新生成。'

declare global {
  interface Window {
    __SILUNA_INITIAL_DEEP_LINK__?: string
  }
}

export function takePendingGenerateDeepLink(): GenerateDeepLinkPayload | null {
  const next = pendingGenerateLink
  pendingGenerateLink = null
  return next
}

function dispatchGenerateDeepLink(payload: GenerateDeepLinkPayload, source: 'opened' | 'clipboard' | 'paste') {
  const sig = JSON.stringify(payload)
  const now = Date.now()
  if (source === 'clipboard' && copiedGenerateSignatures.has(sig)) return
  if (source !== 'paste' && sig === lastDispatchedSignature && now - lastDispatchedAt < 2500) return
  if (source !== 'paste') copiedGenerateSignatures.add(sig)
  lastDispatchedSignature = sig
  lastDispatchedAt = now
  pendingGenerateLink = payload
  window.dispatchEvent(new CustomEvent<GenerateDeepLinkPayload>('siluna:deep-link-generate', { detail: payload }))
}

export function importPastedGenerateLink(text: string): boolean {
  if (!looksLikeGenerateDeepLink(text)) return false
  const result = inspectGenerateDeepLink(text)
  if (result?.kind === 'valid') dispatchGenerateDeepLink({ ...result.payload, auto: false }, 'paste')
  else useStore.getState().showToast(result?.kind === 'placeholder' ? placeholderLinkMessage : '联动链接无效或过长，未导入', 'error')
  return true
}

/** 等待没有其他对话框且设置弹窗已关闭；设置弹窗中的草稿会在保存时覆盖导入结果 */
function waitIdle() {
  const idle = () => {
    const state = useStore.getState()
    return !state.confirmDialog && !state.showSettings
  }
  return new Promise<void>((resolve) => {
    if (idle()) return resolve()
    const unsubscribe = useStore.subscribe(() => {
      if (!idle()) return
      unsubscribe()
      resolve()
    })
  })
}

/**
 * 提示导入链接中的配置。input 为链接文本，或网页版启动时已从地址栏取出的参数。
 * opened 表示用户主动打开的链接（deep link 或网页链接），每次都提示；剪贴板中的同一条链接本次运行只提示一次
 */
export function promptImportLink(input: string | URLSearchParams, opened = false) {
  const link = typeof input === 'string' ? input.trim() : ''
  if (typeof input === 'string' && link) {
    const result = inspectGenerateDeepLink(link)
    if (result) {
      if (!opened && handledImportLinks.has(link)) return
      handledImportLinks.add(link)
      if (result.kind === 'placeholder') useStore.getState().showToast(placeholderLinkMessage, 'error')
      else dispatchGenerateDeepLink(opened ? result.payload : { ...result.payload, auto: false }, opened ? 'opened' : 'clipboard')
      return
    }
    if (looksLikeGenerateDeepLink(link)) {
      if (opened) useStore.getState().showToast('联动链接无效或过长，未导入', 'error')
      return
    }
  }
  if (!opened && handledImportLinks.has(link)) return
  const params = typeof input === 'string' ? parseImportLink(link) : input
  if (!params) return
  if (link) handledImportLinks.add(link)

  // 对话框只有一个，多个链接同时到达时依次提示，也不覆盖其他正在显示的对话框
  promptQueue = promptQueue.then(async () => {
    // 用户刚打开的链接暂缓时告知原因；剪贴板触发的不提示，避免打扰
    if (opened && useStore.getState().showSettings) useStore.getState().showToast('关闭设置后将提示导入配置', 'info')
    await waitIdle()
    const desc = describeImportLink(params, useStore.getState().settings)
    const dialog: NonNullable<ReturnType<typeof useStore.getState>['confirmDialog']> = {
      title: '导入配置',
      message: desc.summary,
      content: desc.notes.length || desc.groups.length ? createElement(ImportLinkDiff, { desc }) : undefined,
      confirmText: '导入',
      icon: 'info',
      awaitAction: true,
      action: async () => {
        try {
          const state = useStore.getState()
          const before = JSON.stringify(normalizeSettings(state.settings))
          state.setSettings(await applyUrlSettings(state.settings, params))
          // 以写入后 store 中的实际结果判断，部署策略可能把修改还原
          const changed = JSON.stringify(normalizeSettings(useStore.getState().settings)) !== before
          state.showToast(changed ? '配置已导入' : '链接中的配置未生效（已存在相同配置或受当前部署限制）', changed ? 'success' : 'info')
        } catch (err) {
          console.error('导入链接中的配置失败：', err)
          useStore.getState().showToast('导入配置失败', 'error')
        }
      },
    }
    useStore.getState().setConfirmDialog(dialog)
    await new Promise<void>((resolve) => {
      const unsubscribe = useStore.subscribe((state) => {
        if (state.confirmDialog === dialog) return
        // 被其他对话框替换或因进入隐私模式关闭时用户没有做出选择，允许下次再提示
        if (state.confirmDialog || state.privacyMode) handledImportLinks.delete(link)
        unsubscribe()
        resolve()
      })
    })
  })
}

/** 客户端中识别 deep link 里的导入链接；不再自动读取剪贴板，避免启动时误导入 */ 
export function useImportLinks(ready: boolean) {
  useEffect(() => {
    if (!ready) return

    // 支持带 ?prompt=... 参数的链接直接载入提示词
    const webWakeup = inspectGenerateDeepLink(window.location.href)
    if (webWakeup) {
      const url = new URL(window.location.href)
      clearGenerateDeepLinkParams(url)
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
      if (webWakeup.kind === 'placeholder') useStore.getState().showToast(placeholderLinkMessage, 'error')
      else dispatchGenerateDeepLink(webWakeup.payload, 'opened')
    }

    const onNativeDeepLink = (event: Event) => {
      const url = (event as CustomEvent<string>).detail
      if (typeof url === 'string' && url.trim()) {
        promptImportLink(url, true)
      }
    }
    window.addEventListener('siluna:native-deep-link', onNativeDeepLink)

    if (typeof window.__SILUNA_INITIAL_DEEP_LINK__ === 'string' && window.__SILUNA_INITIAL_DEEP_LINK__.trim()) {
      const initUrl = window.__SILUNA_INITIAL_DEEP_LINK__
      window.__SILUNA_INITIAL_DEEP_LINK__ = ''
      promptImportLink(initUrl, true)
    }

    // 当用户从 ChatGPT 或跳转页复制了包含唤醒链接的文本切回工作台时，仅识别含生图唤醒协议的剪贴板内容（不读取普通配置链接）
    const checkClipboardGenerateLink = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const readClip = isTauri
        ? () => readTauriClipboardText().catch(() => (navigator.clipboard?.readText ? navigator.clipboard.readText() : ''))
        : () => (navigator.clipboard?.readText ? navigator.clipboard.readText() : Promise.resolve(''))
      void readClip()
        .then((text) => {
          const trimmed = text?.trim() ?? ''
          if (!trimmed || handledImportLinks.has(trimmed)) return
          if (looksLikeGenerateDeepLink(trimmed)) promptImportLink(trimmed)
        })
        .catch(() => {})
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkClipboardGenerateLink()
    }
    window.addEventListener('focus', checkClipboardGenerateLink)
    document.addEventListener('visibilitychange', onVisibilityChange)

    if (!isTauri) {
      return () => {
        window.removeEventListener('siluna:native-deep-link', onNativeDeepLink)
        window.removeEventListener('focus', checkClipboardGenerateLink)
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }

    const unlisteners = [
      onOpenUrl((urls) => urls.forEach((url) => promptImportLink(url, true))),
    ]
    // 通过 deep link 启动时，链接在前端监听之前就已到达，需主动读取一次
    if (!launchLinkChecked) {
      launchLinkChecked = true
      getCurrent()
        .then((urls) => urls?.forEach((url) => promptImportLink(url, true)))
        .catch((err) => console.warn('读取启动链接失败：', err))
    }

    return () => {
      window.removeEventListener('siluna:native-deep-link', onNativeDeepLink)
      window.removeEventListener('focus', checkClipboardGenerateLink)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      for (const unlisten of unlisteners) void unlisten.then((fn) => fn())
    }
  }, [ready])
}
