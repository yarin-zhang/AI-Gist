/**
 * 软键盘开着的时候隐藏底部导航（底栏、搜索按钮、附件栏）。
 *
 * UIKit 里键盘直接盖住底栏，底栏一直在原处。WKWebView 默认不缩小，输入框在固定于底部的
 * 面板里（例如提示词详情的变量填写面板）时，WebKit 会把整页可视区域往上平移来露出输入框，
 * 底栏也被顶到键盘上方；iOS 26+ 的系统底栏看到网页源元素移动就退回网页渲染，收起键盘时
 * 网页底栏贴着键盘往下走、系统底栏又在底部淡入，会有两条底栏叠在一起。平移在网页层拦不住，
 * WebKit 收键盘时会立刻把可视区域报成已经还原，画面却还在往下滑，也等不到动画结束。
 *
 * 所以 iOS 装了 @capacitor/keyboard，resize 用 ionic（见 capacitor.config.ts）：键盘出来时只缩小
 * ion-app，WebView 本身不变，页面不再平移，也不会在键盘后面露出窗口的黑底（native 模式缩的是
 * 整个 WebView）。插件发的 keyboardWillShow / keyboardWillHide 也是 Ionic 底栏自己「键盘开着时
 * 隐藏」所依赖的事件。这里照同样的规则管搜索按钮和附件栏：键盘要出来时就隐藏，键盘收起后
 * 等 ion-app 恢复到弹出前的高度再显示，免得显示在还没长回去的页面底部。
 * Android 没有装这个插件，不发这两个事件，行为不变。
 */

// 页面高度一直没恢复时，最多等这么久就照常显示
const RESTORE_TIMEOUT = 1500

/**
 * 监听软键盘的开合，回调的 open 只在变化时调用。返回取消监听的函数。
 */
export function trackSoftKeyboard(target: Window, onChange: (open: boolean) => void): () => void {
  // resize 是 ionic 时变的是 ion-app 的高度，和 Ionic 底栏自己的判断一致
  const resized = () => target.document.querySelector('ion-app') ?? target.document.body
  let open = false
  let fullHeight = 0
  let observer: ResizeObserver | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const stopWaiting = () => {
    observer?.disconnect()
    observer = undefined
    if (timer) clearTimeout(timer)
    timer = undefined
  }

  const set = (value: boolean) => {
    stopWaiting()
    if (open === value) return
    open = value
    onChange(value)
  }

  const onWillShow = () => {
    if (!open) fullHeight = resized().clientHeight
    set(true)
  }

  const onWillHide = () => {
    if (!open) return
    stopWaiting()
    const element = resized()
    if (element.clientHeight >= fullHeight) {
      set(false)
      return
    }
    observer = new ResizeObserver(() => {
      if (element.clientHeight >= fullHeight) set(false)
    })
    observer.observe(element)
    timer = setTimeout(() => set(false), RESTORE_TIMEOUT)
  }

  target.addEventListener('keyboardWillShow', onWillShow)
  target.addEventListener('keyboardWillHide', onWillHide)

  return () => {
    stopWaiting()
    target.removeEventListener('keyboardWillShow', onWillShow)
    target.removeEventListener('keyboardWillHide', onWillHide)
  }
}
