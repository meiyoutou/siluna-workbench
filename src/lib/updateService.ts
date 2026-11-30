import { checkResult, type UpdateInfo } from './appUpdate'

export type UpdateInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>

interface SilunaAndroidBridge {
  installApk?: (apkPath: string) => boolean
}

function getAndroidBridge(): SilunaAndroidBridge | null {
  const bridge = (globalThis as unknown as { __SILUNA_ANDROID__?: SilunaAndroidBridge }).__SILUNA_ANDROID__
  return bridge ?? null
}

/** 检查本地是否已有后台下载完成且通过 SHA-256 校验的更新包 */
export async function performUpdateReady(invoke: UpdateInvoke): Promise<string | null> {
  const readyVersion = (await invoke('update_ready')) as string | null | undefined
  return typeof readyVersion === 'string' && readyVersion.trim() ? readyVersion.trim() : null
}

/** 统一检查入口，便于测试时替换 invoke */
export async function performUpdateCheck(invoke: UpdateInvoke) {
  const result = (await invoke('update_check')) as UpdateInfo | null
  return checkResult(result)
}

export async function performUpdateDownload(invoke: UpdateInvoke, version: string, onProgress: unknown) {
  await invoke('update_download', { version, onProgress })
}

export async function performUpdateInstall(invoke: UpdateInvoke) {
  const pkgPath = (await invoke('update_install')) as string | null | undefined
  if (typeof pkgPath === 'string' && pkgPath.trim()) {
    const bridge = getAndroidBridge()
    if (bridge && typeof bridge.installApk === 'function') {
      const ok = bridge.installApk(pkgPath.trim())
      if (!ok) {
        throw new Error('调起安卓应用内安装器失败，请确认已授予安装未知应用权限后重试')
      }
    }
  }
}
