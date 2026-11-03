/**
 * iOS 系统底栏在页面切换时抖动、位置不对
 *
 * 在 iOS 27 模拟器里逐帧录屏看到的几处问题和对应的修复：
 * - 附件栏按路由显示：切回提示词 Tab 时比页面早约 50ms 冒出来；进入详情时第一帧直接消失，
 *   没有跟着底栏一起滑走；侧滑返回时一直缺席，松手约 150ms 后才冒出来。改成跟着提示词页
 *   自己的 ionViewWillEnter / ionViewWillLeave 显示和隐藏。
 * - Ionic 在路由匹配不到 Tab 时清空底栏选中项：进入二级页面、侧滑返回时底栏没有选中项。
 *   清空后改回进入二级页面之前所在的 Tab，并且要等这次事件分发完再改。
 * - 启动屏在原生底栏投影之前就收起：底栏先按 CSS 宽度画出来，再被改成 UIKit 量出的
 *   宽度，看起来先宽后窄。启动屏等第一次投影完成再收起，最多等 1.5 秒。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isPromptAccessoryParked, isPromptTabVisible, parkPromptAccessory, setPromptTabVisible, tabOfPath } from '~/lib/mobile/tab-shell-state'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('tabOfPath — 当前路由是不是某个 Tab 的根页面', () => {
  it('三个 Tab 根路径', () => {
    expect(tabOfPath('/tabs/prompts')).toBe('prompts')
    expect(tabOfPath('/tabs/ai-config')).toBe('ai-config')
    expect(tabOfPath('/tabs/settings/')).toBe('settings')
  })

  it('二级页面不算 Tab 根路径', () => {
    expect(tabOfPath('/prompt/detail/5')).toBeNull()
    expect(tabOfPath('/mobile/settings/general')).toBeNull()
    expect(tabOfPath('/tabs')).toBeNull()
    expect(tabOfPath('/tabs/prompts/detail/5')).toBeNull()
  })
})

describe('附件栏跟着提示词页的进出显示', () => {
  afterEach(() => setPromptTabVisible(false))

  it('由提示词页设置，底部导航只读', () => {
    expect(isPromptTabVisible.value).toBe(false)
    setPromptTabVisible(true)
    expect(isPromptTabVisible.value).toBe(true)
  })

  it('不再按路由判断附件栏', () => {
    const shell = source('src/renderer/pages/MobileMainPage.vue')
    expect(shell).toMatch(/v-if="isPromptTabVisible"\s+slot="bottom"\s+class="mobile-tab-accessory"/)
    expect(shell).not.toContain('v-if="isPromptsTab"')
  })

  it('提示词页进入完成才显示附件栏，离开完成才移除；iOS 26+ 的系统附件栏开始离开时就移除', () => {
    const page = source('src/renderer/pages/mobile/MobilePromptPage.vue')
    const willEnter = page.match(/onIonViewWillEnter\(\(\) => \{([\s\S]*?)\n\}\)/)?.[1] || ''
    const didEnter = page.match(/onIonViewDidEnter\(async \(\) => \{([\s\S]*?)\n\}\)/)?.[1] || ''
    const willLeave = page.match(/onIonViewWillLeave\(async \(\) => \{([\s\S]*?)\n\}\)/)?.[1] || ''
    const didLeave = page.match(/onIonViewDidLeave\(\(\) => \{([\s\S]*?)\n\}\)/)?.[1] || ''
    expect(willEnter).not.toContain('setPromptTabVisible')
    expect(didEnter).toContain('void showAccessory()')
    expect(willLeave).toContain('if (isNativeAccessory) setPromptTabVisible(false)')
    expect(willLeave).toContain("else if (router.currentRoute.value.path.startsWith('/tabs/prompts/')) parkPromptAccessory(true)")
    expect(didLeave).toContain('if (!isPromptAccessoryParked.value) setPromptTabVisible(false)')
  })

  it('隐藏时一并取消收起；侧滑返回松手、转场一结束就展开', () => {
    setPromptTabVisible(true)
    parkPromptAccessory(true)
    expect(isPromptAccessoryParked.value).toBe(true)
    setPromptTabVisible(false)
    expect(isPromptAccessoryParked.value).toBe(false)
    const page = source('src/renderer/pages/mobile/MobilePromptPage.vue')
    expect(page).toContain('<ion-page ref="ionPageRef" data-tab-root-accessory-owner>')
    expect(page).toContain("ionPageRef.value?.$el.addEventListener('ionViewDidEnter', unparkAccessory)")
  })

  it('iOS 26+ 从详情返回时等插件收完尾再挂上附件栏，网页的先几乎透明，系统接管后恢复', () => {
    const page = source('src/renderer/pages/mobile/MobilePromptPage.vue')
    const show = page.match(/const showAccessory = async \(\) => \{([\s\S]*?)\n\}/)?.[1] || ''
    expect(show).toContain('if (!isNativeAccessory || !isReturningFromDetail())')
    expect(show.match(/await nextFrame\(\)/g)).toHaveLength(3)
    expect(show).toContain('awaitNativePromptAccessory(true)')
    expect(show).toContain("document.querySelector('[data-tab-root-accessory][data-native-ui-projected]')")
    expect(show).toMatch(/for \(let frame = 0; frame < 30; frame\+\+\)/)
    expect(page).toContain("String(window.history.state?.forward ?? '').startsWith('/tabs/prompts/')")
    const shell = source('src/renderer/pages/MobileMainPage.vue')
    expect(shell).toContain(':data-awaiting-native="isPromptAccessoryAwaitingNative ? \'true\' : undefined"')
    // 透明度不能是 0，插件会当成不可见、不去投影
    expect(source('src/renderer/assets/styles/mobile-v5.css')).toMatch(/\.mobile-tab-accessory\[data-awaiting-native\] \{\s+opacity: 0\.01;/)
  })
})

describe('二级页面上保留底栏选中项', () => {
  const shell = source('src/renderer/pages/MobileMainPage.vue')

  it('Ionic 清空选中项后改回所在的 Tab', () => {
    expect(shell).toContain("tabBarRef.value?.$el.addEventListener('ionTabBarChanged', keepCurrentTabSelected)")
    expect(shell).toContain('currentTab = tabOfPath(path) ?? currentTab')
  })

  it('等这次事件分发完再改回，免得清空的事件后到按钮', () => {
    const handler = shell.match(/const keepCurrentTabSelected = \(event: Event\) => \{([\s\S]*?)\n\}/)?.[1] || ''
    expect(handler).toContain('queueMicrotask(')
    expect(handler).toContain('bar.selectedTab = currentTab')
    // 只在二级页面上改回；回到 Tab 根页面时交给 Ionic
    expect(handler).toContain('tabOfPath(router.currentRoute.value.path)')
  })
})

describe('启动屏等原生底栏就位再收起', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.resetModules()
  })

  it('第一次投影完成就继续', async () => {
    const { markNativeTabBarSettled, whenNativeTabBarSettled } = await import('~/lib/mobile/native-tab-bar')
    const settled = whenNativeTabBarSettled(60_000)
    markNativeTabBarSettled()
    await expect(settled).resolves.toBeUndefined()
  })

  it('一直等不到投影就按时继续', async () => {
    vi.useFakeTimers()
    const { whenNativeTabBarSettled } = await import('~/lib/mobile/native-tab-bar')
    const settled = whenNativeTabBarSettled(1500)
    await vi.advanceTimersByTimeAsync(1500)
    await expect(settled).resolves.toBeUndefined()
  })

  it('只在系统底栏模式下等，投影完成、放弃或出错都会放行', () => {
    const main = source('src/renderer/main.ts')
    expect(main).toMatch(/if \(isNativeTabBarEnabled\(\)\) await whenNativeTabBarSettled\(1500\)\s+const \{ SplashScreen \}/)
    const nativeUI = source('src/renderer/lib/mobile/ios-native-ui.ts')
    expect(nativeUI).toContain('void settleAfterFirstProjection(shell)')
    expect(nativeUI).toMatch(/\.catch\(error => \{\s+markNativeTabBarSettled\(\)/)
    expect(nativeUI).toMatch(/if \(projected > 0 \|\| state === 'stopped'\) break/)
  })
})
