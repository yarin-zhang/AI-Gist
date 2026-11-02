import { Capacitor } from '@capacitor/core'
import { Clipboard } from '@capacitor/clipboard'

/**
 * 把一段文本写进系统剪贴板，成功时 resolve，失败时抛错。
 *
 * - iOS / Android App：走 Capacitor Clipboard 插件，直接写系统剪贴板
 *   （UIPasteboard / ClipboardManager），不经过 WebView 的 navigator.clipboard。
 *   Android WebView 在 Chromium 118 之前一律拒绝 writeText（"Write permission denied."，
 *   crbug.com/1271620），系统 WebView 停在旧版本的设备上复制必定失败（Gitea #523：
 *   鸿蒙手机上的 APK 点复制无效）。写系统剪贴板不需要申请权限。
 * - 浏览器（Web 版的移动壳）：先用 navigator.clipboard.writeText；接口不存在
 *   （HTTP 部署不是安全上下文）或被拒绝时，改用 execCommand('copy')。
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
      await navigator.clipboard.writeText(text)
      return
    } catch (error) {
      console.warn('navigator.clipboard 写入失败，改用 execCommand:', error)
    }
  }

  if (!copyWithExecCommand(text)) {
    throw new Error('Clipboard is not available')
  }
}

/**
 * 旧式复制：选中一个看不见的 textarea 再执行 copy 命令。
 * 不要求安全上下文，HTTP 部署的 Web 版也能用。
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
