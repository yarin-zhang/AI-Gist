/**
 * 移动端页面转场。
 *
 * 浏览类的下钻页面（提示词详情、模型详情、设置子页面）在所属 Tab 里，用标准的左右推进。
 * 新建、编辑、AI 生成这类专注任务按 Apple HIG 应该以模态呈现、盖住底栏：这些页面的根元素
 * 带 m-cover-page，打开时从底部升起盖住整个 Tab 页面，关闭时往下滑走，底下的页面原地不动，
 * 底栏不会跟着页面左右滑走。导航栏本来就是「取消 / 保存」或「✕」，侧滑返回在这些页面上关闭
 * （见 useSwipeBackGuard），和 iOS 的全屏模态一样只能点按钮关闭。
 *
 * 仍然走路由：页面的参数、router.back()、未保存确认和 Android 返回键都不用改。
 *
 * 附件栏（data-tab-root-accessory）只属于 Tab 根页面，和 UIKit 里各页面自己的 toolbarItems
 * 一样：在 Tab 里推进详情时跟着列表页往左移、淡出，转场结束后才移除。返回时等转场结束
 * 再出现、淡入，见 tab-shell-state.ts。iOS 26+ 的系统附件栏在列表页开始离开时就移除，
 * 这里找不到它，不做动画。
 */
import {
  createAnimation,
  iosTransitionAnimation,
  mdTransitionAnimation,
  type AnimationBuilder
} from '@ionic/vue'

type TransitionOptions = Parameters<AnimationBuilder>[1]

export const COVER_PAGE_CLASS = 'm-cover-page'

// iOS 模态弹出和收起的节奏
const COVER_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)'
const COVER_PRESENT_DURATION = 500
const COVER_DISMISS_DURATION = 350

const isCoverPage = (element: HTMLElement | undefined) => !!element?.classList.contains(COVER_PAGE_CLASS)

export const coverTransition: AnimationBuilder = (_baseEl, opts) => {
  const dismissing = opts.direction === 'back'
  const cover: HTMLElement = dismissing ? opts.leavingEl : opts.enteringEl
  const below: HTMLElement | undefined = dismissing ? opts.enteringEl : opts.leavingEl

  const root = createAnimation()
    .duration(opts.duration ?? (dismissing ? COVER_DISMISS_DURATION : COVER_PRESENT_DURATION))
    .easing(COVER_EASING)
  root.addAnimation(
    createAnimation()
      .addElement(cover)
      .beforeRemoveClass('ion-page-invisible')
      .fromTo('transform', dismissing ? 'translateY(0)' : 'translateY(100%)', dismissing ? 'translateY(100%)' : 'translateY(0)')
  )
  // 底下的页面不动，只确保它在转场期间是可见的
  if (below) root.addAnimation(createAnimation().addElement(below).beforeRemoveClass('ion-page-invisible'))
  return root
}

// 和 iOS 推进时离开的页面一样往左移三分之一；Android 的推进动画里离开的页面不动，只淡出
const accessoryTransition = (baseEl: HTMLElement, opts: TransitionOptions) => {
  const accessory = baseEl.closest('ion-tabs')?.querySelector<HTMLElement>(':scope > [data-tab-root-accessory]')
  if (!accessory || opts.direction === 'back') return undefined
  const moved = opts.mode === 'ios' ? `translateX(${document.dir === 'rtl' ? '' : '-'}33%)` : 'translateX(0)'
  return createAnimation()
    .addElement(accessory)
    .fromTo('opacity', '1', '0')
    .fromTo('transform', 'translateX(0)', moved)
    // 转场结束到附件栏被移除之间别再闪出来
    .afterStyles({ opacity: '0' })
}

const defaultTransition: AnimationBuilder = (baseEl, opts) => {
  const root = (opts?.mode === 'ios' ? iosTransitionAnimation : mdTransitionAnimation)(baseEl, opts)
  const accessory = accessoryTransition(baseEl, opts)
  if (accessory) root.addAnimation(accessory)
  return root
}

/** 打开或关闭的是模态式页面时用升起/滑落，其余用平台默认的推进动画 */
export const pageTransition: AnimationBuilder = (baseEl, opts) => {
  const page = opts?.direction === 'back' ? opts.leavingEl : opts?.enteringEl
  return (isCoverPage(page) ? coverTransition : defaultTransition)(baseEl, opts)
}
