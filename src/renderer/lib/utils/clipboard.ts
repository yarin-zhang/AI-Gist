import { Capacitor } from '@capacitor/core'
import { Clipboard } from '@capacitor/clipboard'

/** navigator.clipboard.writeText 最多等这么久，超时就改用 execCommand。 */
export const ASYNC_CLIPBOARD_TIMEOUT_MS = 1500

/**
 * 把一段文本写进系统剪贴板，成功时 resolve，失败时抛错。
 *
 * - iOS / Android App：走 Capacitor Clipboard 插件，直接写系统剪贴板
 *   （UIPasteboard / ClipboardManager），不经过 WebView 的 navigator.clipboard。
 *   Gitea #523：装在鸿蒙手机上的 Android APK 点复制完全没有反应。各家 WebView
 *   对异步剪贴板接口的支持不一致，系统剪贴板接口则是所有 Android 兼容系统都有的。
 * - 浏览器（Web 版的移动壳）：先用 navigator.clipboard.writeText；接口不存在
 *   （HTTP 部署不是安全上下文）、被拒绝或迟迟不返回时，改用 execCommand('copy')。
 *
 * 不管走哪条路，这个函数都会在有限时间内返回或抛错，调用方的「复制中」状态不会一直卡住。
 */
export const copyTextToClipboard = async (text: string): Promise<void> => {
  if (Capacitor.isNativePlatform()) {
    try {
      await Clipboard.write({ string: text })
      return
    } catch (error) {
      console.warn('系统剪贴板写入失败，改用 WebView 剪贴板:', error)
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await withTimeout(navigator.clipboard.writeText(text), ASYNC_CLIPBOARD_TIMEOUT_MS)
      return
    } catch (error) {
      console.warn('navigator.clipboard 写入失败，改用 execCommand:', error)
    }
  }

  if (!copyWithExecCommand(text)) {
    throw new Error('Clipboard is not available')
  }
}

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Clipboard write timed out after ${timeoutMs}ms`)), timeoutMs)
    promise.then(
      value => {
        clearTimeout(timer)
        resolve(value)
      },
      error => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })

/**
 * 旧式复制：选中一个看不见的 textarea 再执行 copy 命令。
 * 不要求安全上下文，HTTP 部署和不支持异步剪贴板接口的 WebView 都能用。
 * 复制完把焦点和原来的选区还回去，不打断用户正在填写的输入框。
 */
const copyWithExecCommand = (text: string): boolean => {
  if (typeof document === 'undefined' || !document.body) return false

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const selection = document.getSelection()
  const previousRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null

  const textarea = document.createElement('textarea')
  textarea.value = text
  // readonly：移动端聚焦时不弹出键盘；放到视口外，避免页面跳动
  textarea.setAttribute('readonly', '')
  textarea.setAttribute('aria-hidden', 'true')
  Object.assign(textarea.style, { position: 'fixed', top: '0', left: '-9999px', opacity: '0' })
  document.body.appendChild(textarea)

  let copied = false
  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    // iOS Safari 对 readonly 文本框的 select() 不生效，需要显式设置选区
    textarea.setSelectionRange(0, text.length)
    copied = document.execCommand('copy')
  } catch {
    copied = false
  } finally {
    textarea.remove()
    if (selection && previousRange) {
      selection.removeAllRanges()
      selection.addRange(previousRange)
    }
    previousFocus?.focus({ preventScroll: true })
  }
  return copied
}
