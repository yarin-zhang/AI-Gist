/**
 * 底部导航（MobileMainPage.vue）和各 Tab 页之间共享的状态。
 *
 * 附件栏和选中项都不能直接按当前路由判断：
 * - 路由在 Ionic 真正切换 Tab 页之前就变了，附件栏会比页面早一两帧出现、晚一两帧消失。
 * - 详情、编辑、设置子页面等二级页面和 /tabs 同级，进入时路由离开 /tabs，Ionic 会清空
 *   底栏选中项，附件栏也会在转场第一帧直接消失，而不是跟着底栏一起滑走。
 * - 侧滑返回时路由要等手势结束才变回来，露出来的底栏既没有选中项也没有附件栏，
 *   松手后才一起冒出来。
 *
 * 所以附件栏跟着提示词页自己的 ionViewWillEnter / ionViewWillLeave 显示和隐藏：Tab 之间
 * 切换时和页面在同一帧变化；二级页面盖上来时提示词页收不到离开事件，附件栏留在原处，
 * 随底栏一起滑走、滑回。二级页面属于进入它之前所在的 Tab，底栏选中项也留在那个 Tab 上。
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
