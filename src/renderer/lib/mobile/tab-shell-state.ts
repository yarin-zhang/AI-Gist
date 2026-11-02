/**
 * 底部导航（MobileMainPage.vue）和各 Tab 页之间共享的状态。
 *
 * 附件栏和选中项都不能直接按当前路由判断：
 * - 路由在 Ionic 真正切换 Tab 页之前就变了，附件栏会比页面早一两帧出现、晚一两帧消失。
 * - 新建、编辑等模态式页面和 /tabs 同级，进入时路由离开 /tabs，Ionic 会清空底栏选中项，
 *   附件栏也会在页面升起前直接消失，而不是留在原处被盖住。
 * - 侧滑返回时路由要等手势结束才变回来，露出来的底栏既没有选中项也没有附件栏，
 *   松手后才一起冒出来。
 *
 * 所以附件栏跟着提示词页自己的 ionViewDidEnter / ionViewDidLeave 显示和隐藏：页面进入完成
 * 才出现（iOS 26+ 的系统附件栏一挂上就整个画出来，提前出现会盖在别的页面上），出现时淡入；
 * 在 Tab 里推进详情时，转场期间附件栏还在，跟着列表页淡出（见 page-transitions.ts），
 * 转场结束才移除（iOS 26+ 的系统附件栏在转场期间被插件冻结，列表页开始离开时就移除）；
 * 模态式页面盖上来时提示词页收不到离开事件，附件栏留在原处被盖住。离开 Tab 根页面后，底栏选中项留在所属的 Tab 上。
 */
import { readonly, ref } from 'vue'

const promptTabVisible = ref(false)

/** 提示词 Tab 页当前是否是显示中的 Tab 页（二级页面盖在上面时仍算显示中） */
export const isPromptTabVisible = readonly(promptTabVisible)

export function setPromptTabVisible(visible: boolean): void {
  promptTabVisible.value = visible
}

/** /tabs/prompts → prompts；不是 Tab 根路径时返回 null */
export function tabOfPath(path: string): string | null {
  const match = /^\/tabs\/([^/?#]+)\/?$/.exec(path)
  return match ? match[1] : null
}
