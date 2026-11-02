/**
 * Gitea #523：鸿蒙手机上的 Android APK 点复制完全没有反应。
 * 移动端复制统一走 copyTextToClipboard：App 里写系统剪贴板，浏览器里
 * navigator.clipboard 不可用、被拒或不返回时退回 execCommand，且一定在有限时间内结束。
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { isNativePlatform, clipboardWrite } = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  clipboardWrite: vi.fn(async (_options: { string?: string }) => undefined)
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform }
}))

vi.mock('@capacitor/clipboard', () => ({
  Clipboard: { write: clipboardWrite }
}))

import { ASYNC_CLIPBOARD_TIMEOUT_MS, copyTextToClipboard } from '~/lib/utils/clipboard'

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')

const setNavigatorClipboard = (clipboard: { writeText: (text: string) => Promise<void> } | undefined) => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
}

/** jsdom 没有实现 execCommand，测试里装一个能记下「复制时选中了什么」的替身。 */
const installExecCommand = (result: boolean) => {
  const copied: string[] = []
  const execCommand = vi.fn((command: string) => {
    if (command !== 'copy') return false
    const active = document.activeElement
    if (active instanceof HTMLTextAreaElement) {
      copied.push(active.value.slice(active.selectionStart, active.selectionEnd))
    }
    return result
  })
  Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
  return { execCommand, copied }
}

beforeEach(() => {
  isNativePlatform.mockReturnValue(false)
  clipboardWrite.mockResolvedValue(undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
  else delete (navigator as { clipboard?: unknown }).clipboard
  delete (document as { execCommand?: unknown }).execCommand
  document.body.innerHTML = ''
})

describe('copyTextToClipboard', () => {
  it('App 里直接写系统剪贴板，不碰 WebView 的 navigator.clipboard', async () => {
    isNativePlatform.mockReturnValue(true)
    const writeText = vi.fn(async () => undefined)
    setNavigatorClipboard({ writeText })

    await copyTextToClipboard('你好 {{name}}')

    expect(clipboardWrite).toHaveBeenCalledWith({ string: '你好 {{name}}' })
    expect(writeText).not.toHaveBeenCalled()
  })

  it('系统剪贴板插件出错时，退回 WebView 的剪贴板接口', async () => {
    isNativePlatform.mockReturnValue(true)
    clipboardWrite.mockRejectedValue(new Error('"Clipboard" plugin is not implemented on android'))
    const writeText = vi.fn(async () => undefined)
    setNavigatorClipboard({ writeText })

    await copyTextToClipboard('fallback')

    expect(writeText).toHaveBeenCalledWith('fallback')
  })

  it('浏览器里优先用 navigator.clipboard.writeText', async () => {
    const writeText = vi.fn(async () => undefined)
    setNavigatorClipboard({ writeText })
    const { execCommand } = installExecCommand(true)

    await copyTextToClipboard('web')

    expect(clipboardWrite).not.toHaveBeenCalled()
    expect(writeText).toHaveBeenCalledWith('web')
    expect(execCommand).not.toHaveBeenCalled()
  })

  it('navigator.clipboard 不存在（HTTP 部署）时用 execCommand 复制', async () => {
    setNavigatorClipboard(undefined)
    const { copied } = installExecCommand(true)

    await copyTextToClipboard('第一行\n第二行')

    expect(copied).toEqual(['第一行\n第二行'])
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('navigator.clipboard 拒绝写入时用 execCommand 复制', async () => {
    setNavigatorClipboard({ writeText: vi.fn(async () => { throw new DOMException('Write permission denied.', 'NotAllowedError') }) })
    const { copied } = installExecCommand(true)

    await copyTextToClipboard('denied')

    expect(copied).toEqual(['denied'])
  })

  it('navigator.clipboard 一直不返回时，超时后用 execCommand 复制，不会卡住', async () => {
    vi.useFakeTimers()
    setNavigatorClipboard({ writeText: vi.fn(() => new Promise<void>(() => undefined)) })
    const { copied } = installExecCommand(true)

    const pending = copyTextToClipboard('hang')
    await vi.advanceTimersByTimeAsync(ASYNC_CLIPBOARD_TIMEOUT_MS)
    await pending

    expect(copied).toEqual(['hang'])
  })

  it('所有方式都失败时抛错，让调用方提示「复制失败」', async () => {
    setNavigatorClipboard(undefined)
    installExecCommand(false)

    await expect(copyTextToClipboard('nope')).rejects.toThrow()
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('execCommand 复制后把焦点还给原来的输入框', async () => {
    setNavigatorClipboard(undefined)
    installExecCommand(true)
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    await copyTextToClipboard('keep focus')

    expect(document.activeElement).toBe(input)
  })
})

describe('移动端复制入口', () => {
  const sources = [
    'src/renderer/pages/mobile/MobilePromptDetailPage.vue',
    'src/renderer/components/mobile/prompt/MobileTryRunSheet.vue',
    'src/renderer/pages/mobile/settings/shared.ts'
  ]

  it('都走 copyTextToClipboard，不再直接调用 navigator.clipboard', () => {
    for (const path of sources) {
      const source = readFileSync(path, 'utf8')
      expect(source, path).toContain('copyTextToClipboard(')
      expect(source, path).not.toContain('navigator.clipboard')
    }
  })

  it('Android 工程带上了 Clipboard 插件', () => {
    expect(readFileSync('capacitor.config.ts', 'utf8')).toContain("'@capacitor/clipboard'")
    expect(readFileSync('android/capacitor.settings.gradle', 'utf8')).toContain(':capacitor-clipboard')
    expect(readFileSync('ios/App/CapApp-SPM/Package.swift', 'utf8')).toContain('CapacitorClipboard')
  })
})
