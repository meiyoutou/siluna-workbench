// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
const onCloseRequested = vi.hoisted(() => vi.fn())

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onCloseRequested }) }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))

// 模块内有加载状态和待写队列，每个用例重新加载一份
async function setup(stored: Record<string, string> = {}) {
  vi.resetModules()
  invoke.mockReset()
  invoke.mockImplementation(async (cmd: string) => (cmd === 'kv_get_all' ? stored : undefined))
  const mod = await import('./tauriStorage')
  await mod.loadTauriStorage()
  invoke.mockClear()
  return mod
}

describe('tauriStorage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('读取预加载的数据，并同步返回写入后的值', async () => {
    const { tauriStorage } = await setup({ a: '1' })
    expect(tauriStorage.getItem('a')).toBe('1')
    expect(tauriStorage.getItem('b')).toBeNull()
    tauriStorage.setItem('b', '2')
    expect(tauriStorage.getItem('b')).toBe('2')
    tauriStorage.removeItem('a')
    expect(tauriStorage.getItem('a')).toBeNull()
  })

  it('合并频繁写入，只写最终值', async () => {
    const { tauriStorage } = await setup()
    tauriStorage.setItem('k', '1')
    await vi.advanceTimersByTimeAsync(200)
    tauriStorage.setItem('k', '2')
    tauriStorage.setItem('k', '3')
    await vi.advanceTimersByTimeAsync(200)
    expect(invoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('kv_set', { key: 'k', value: '3' }, undefined)

    tauriStorage.removeItem('k')
    await vi.advanceTimersByTimeAsync(300)
    expect(invoke).toHaveBeenLastCalledWith('kv_remove', { key: 'k' }, undefined)
  })

  it('关闭窗口时先写完再隐藏', async () => {
    const { tauriStorage, installTauriStorageFlush } = await setup()
    await installTauriStorageFlush()
    const handler = onCloseRequested.mock.lastCall?.[0] as (event: { preventDefault: () => void }) => Promise<void>
    const event = { preventDefault: vi.fn() }

    let release = () => {}
    invoke.mockImplementation((cmd: string) => cmd === 'kv_set'
      ? new Promise<void>((resolve) => { release = resolve })
      : Promise.resolve())
    tauriStorage.setItem('k', 'v')
    let closed = false
    const closing = handler(event).then(() => { closed = true })
    await Promise.resolve()
    // 关闭一律阻止销毁；先回执，再写入，最后隐藏
    expect(event.preventDefault).toHaveBeenCalled()
    expect(invoke).toHaveBeenNthCalledWith(1, 'close_ack')
    expect(invoke).toHaveBeenCalledWith('kv_set', { key: 'k', value: 'v' }, undefined)
    expect(invoke).not.toHaveBeenCalledWith('hide_main_window_command')
    expect(closed).toBe(false)
    release()
    await closing
    expect(closed).toBe(true)
    expect(invoke).toHaveBeenCalledWith('hide_main_window_command')

    // 已写入后计时器不会再重复写
    await vi.advanceTimersByTimeAsync(300)
    expect(invoke).toHaveBeenCalledTimes(3)
  })

  it('关闭窗口不经过退出命令', async () => {
    const { installTauriStorageFlush } = await setup()
    await installTauriStorageFlush()
    const handler = onCloseRequested.mock.lastCall?.[0] as (event: { preventDefault: () => void }) => Promise<void>

    await handler({ preventDefault: vi.fn() })

    expect(invoke).not.toHaveBeenCalledWith('exit_app')
    expect(invoke).toHaveBeenCalledWith('hide_main_window_command')
  })

  it('写入挂起时限时后仍继续隐藏', async () => {
    const { tauriStorage, installTauriStorageFlush } = await setup()
    await installTauriStorageFlush()
    const handler = onCloseRequested.mock.lastCall?.[0] as (event: { preventDefault: () => void }) => Promise<void>
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    invoke.mockImplementation((cmd: string) => (cmd === 'kv_set' ? new Promise(() => {}) : Promise.resolve()))
    tauriStorage.setItem('k', 'v')
    let closed = false
    const closing = handler({ preventDefault: vi.fn() }).then(() => { closed = true })
    await vi.advanceTimersByTimeAsync(2900)
    expect(closed).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    await closing
    expect(closed).toBe(true)
    expect(invoke).toHaveBeenCalledWith('hide_main_window_command')
    expect(warn).toHaveBeenCalled()
  })

  it('页面隐藏时立即写入', async () => {
    const { tauriStorage, installTauriStorageFlush } = await setup()
    await installTauriStorageFlush()
    tauriStorage.setItem('k', 'v')
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await Promise.resolve()
    expect(invoke).toHaveBeenCalledWith('kv_set', { key: 'k', value: 'v' }, undefined)
  })

  it('写入失败时记录错误，并在下一次写入时重试，不自动循环重试', async () => {
    const { tauriStorage, flushTauriStorage } = await setup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    invoke.mockRejectedValueOnce({ code: 'db', message: 'disk full' })
    tauriStorage.setItem('k', '1')
    await flushTauriStorage()
    expect(error).toHaveBeenCalled()
    expect(invoke).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(invoke).toHaveBeenCalledTimes(1)

    // 例如关闭窗口时的那次写入
    await flushTauriStorage()
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenLastCalledWith('kv_set', { key: 'k', value: '1' }, undefined)
    await flushTauriStorage()
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it('严格 flush 在写入失败时返回错误，供恢复流程中止', async () => {
    const { tauriStorage, flushTauriStorageStrict } = await setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    invoke.mockRejectedValueOnce({ code: 'db', message: 'disk full' })
    tauriStorage.setItem('restore-key', 'value')
    await expect(flushTauriStorageStrict()).rejects.toThrow('本地设置仍有未写入内容')
  })

  it('严格 flush 成功后不留下 dirty key', async () => {
    const { tauriStorage, flushTauriStorageStrict } = await setup()
    tauriStorage.setItem('restore-key', 'value')
    await expect(flushTauriStorageStrict()).resolves.toBeUndefined()
    await expect(flushTauriStorageStrict()).resolves.toBeUndefined()
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('值没变时跳过写入，也不推迟已有的防抖', async () => {
    const { tauriStorage } = await setup({ k: '1' })
    tauriStorage.setItem('k', '1')
    await vi.advanceTimersByTimeAsync(300)
    expect(invoke).not.toHaveBeenCalled()

    tauriStorage.setItem('k', '2')
    await vi.advanceTimersByTimeAsync(200)
    tauriStorage.setItem('k', '2')
    await vi.advanceTimersByTimeAsync(100)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('kv_set', { key: 'k', value: '2' }, undefined)
  })

  it('读取失败时不回写，避免默认值覆盖已有设置', async () => {
    vi.resetModules()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    invoke.mockReset()
    invoke.mockRejectedValueOnce({ code: 'unavailable', message: '数据目录不可写' })
    const mod = await import('./tauriStorage')
    await mod.loadTauriStorage()
    expect(mod.getTauriStorageLoadError()).toMatchObject({ code: 'unavailable', message: '数据目录不可写' })
    mod.tauriStorage.setItem('k', 'v')
    expect(mod.tauriStorage.getItem('k')).toBe('v')
    await mod.flushTauriStorage()
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('首次迁移当次就执行 storage_secure_cleanup', async () => {
    vi.resetModules()
    invoke.mockReset()
    const raw = JSON.stringify({ state: { settings: { profiles: [{ apiKey: 'sk-old' }] } }, version: 1 })
    invoke.mockImplementation(async (cmd: string, args: { value?: string; key?: string }) => {
      if (cmd === 'kv_get_all') return { 'gpt-image-playground': raw }
      if (cmd === 'secret_encrypt') return `dpapi:v1:enc(${args.value})`
      if (cmd === 'secret_decrypt') return String(args.value).replace(/^dpapi:v1:enc\((.*)\)$/, '$1')
      if (cmd === 'storage_secure_cleanup') return undefined
      return undefined
    })
    const mod = await import('./tauriStorage')
    await mod.loadTauriStorage()

    expect(invoke.mock.calls.some(([cmd]) => cmd === 'kv_set')).toBe(true)
    expect(invoke.mock.calls.some(([cmd]) => cmd === 'storage_secure_cleanup')).toBe(true)
    expect(mod.tauriStorage.getItem('gpt-image-playground')).toContain('sk-old')
  })

  it('清理失败时保留 Key/cache 并记录重试错误', async () => {
    vi.resetModules()
    invoke.mockReset()
    const raw = JSON.stringify({ state: { settings: { profiles: [{ apiKey: 'sk-old' }] } }, version: 1 })
    invoke.mockImplementation(async (cmd: string, args: { value?: string }) => {
      if (cmd === 'kv_get_all') return { 'gpt-image-playground': raw }
      if (cmd === 'secret_encrypt') return `dpapi:v1:enc(${args.value})`
      if (cmd === 'secret_decrypt') return String(args.value).replace(/^dpapi:v1:enc\((.*)\)$/, '$1')
      if (cmd === 'storage_secure_cleanup') throw new Error('vacuum failed')
      return undefined
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const mod = await import('./tauriStorage')
    await mod.loadTauriStorage()

    expect(mod.getSecretCleanupError()).toContain('vacuum failed')
    expect(mod.tauriStorage.getItem('gpt-image-playground')).toContain('sk-old')
    expect(invoke.mock.calls.some(([cmd]) => cmd === 'kv_set')).toBe(true)
    error.mockRestore()
  })

  it('store 加载时同步完成 hydration，修改后以相同的 key 和格式写回', async () => {
    const persisted = JSON.stringify({ state: { supportPromptDismissed: true, agentSidebarCollapsed: true }, version: 2 })
    // setup 已在导入 store 之前把 kv 读入内存，与 main.tsx 的启动顺序一致
    await setup({ 'gpt-image-playground': persisted })
    const { useStore } = await import('../store')
    expect(useStore.persist.hasHydrated()).toBe(true)
    expect(useStore.getState().supportPromptDismissed).toBe(true)
    expect(useStore.getState().agentSidebarCollapsed).toBe(true)

    useStore.setState({ agentSidebarCollapsed: false })
    await vi.advanceTimersByTimeAsync(300)
    const write = invoke.mock.calls.find(([cmd]) => cmd === 'kv_set')
    expect(write?.[1].key).toBe('gpt-image-playground')
    const saved = JSON.parse(write?.[1].value)
    expect(saved.version).toBe(2)
    expect(saved.state.agentSidebarCollapsed).toBe(false)
    expect(saved.state.supportPromptDismissed).toBe(true)
  }, 15_000)
})
