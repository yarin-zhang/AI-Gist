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
 * 模态式页面盖上来时提示词页收不到离开事件，附件栏留在原处被盖住。
 *
 * 在 Tab 里推进详情时，网页附件栏不移除，而是收起（parked：透明、不可点、读屏跳过），跟着
 * 列表页淡出；返回和侧滑返回时跟着列表页淡入，侧滑中途松手取消时留在收起状态（转场见
 * page-transitions.ts）。iOS 26+ 的系统附件栏在转场期间被插件冻结，不跟着网页元素变，
 * 列表页开始离开时就移除，进入完成再挂上。离开 Tab 根页面后，底栏选中项留在所属的 Tab 上。
 */
import { readonly, ref } from 'vue'

const promptTabVisible = ref(false)

/** 提示词 Tab 页当前是否是显示中的 Tab 页（二级页面盖在上面时仍算显示中） */
export const isPromptTabVisible = readonly(promptTabVisible)

export function setPromptTabVisible(visible: boolean): void {
  promptTabVisible.value = visible
  if (!visible) promptAccessoryParked.value = false
}

const promptAccessoryParked = ref(false)

/** 附件栏是否收起在详情页底下（只在网页附件栏上用，见文件开头） */
export const isPromptAccessoryParked = readonly(promptAccessoryParked)

export function parkPromptAccessory(parked: boolean): void {
  promptAccessoryParked.value = parked
}

const promptAccessoryAwaitingNative = ref(false)

/**
 * iOS 26+ 从详情返回时，网页附件栏先几乎透明地挂上，等系统附件栏接管再恢复：插件交接时
 * 网页的淡出、系统的淡入同时进行，两层都半透明，附件栏会先变淡再变实；网页的先藏起来，
 * 看到的就只是系统附件栏淡入
 */
export const isPromptAccessoryAwaitingNative = readonly(promptAccessoryAwaitingNative)

export function awaitNativePromptAccessory(awaiting: boolean): void {
  promptAccessoryAwaitingNative.value = awaiting
}

/** /tabs/prompts → prompts；不是 Tab 根路径时返回 null */
export function tabOfPath(path: string): string | null {
  const match = /^\/tabs\/([^/?#]+)\/?$/.exec(path)
  return match ? match[1] : null
}
