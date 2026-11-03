/**
 * 下钻页面留在所属 Tab 里，底栏常驻（Apple HIG：只有模态视图才盖住底栏）
 *
 * 以前提示词详情、模型详情、设置子页面都和 /tabs 同级，推进时整个 Tab 外壳连同底栏一起滑走，
 * iOS 26+ 的系统底栏每次都要在原生和网页之间交接两次（带 180ms 淡化）。现在它们是各 Tab 的
 * 子路由，推进、返回、侧滑返回时底栏不动，一直保持原生。
 *
 * 底栏常驻以后，详情页的变量填写面板要抬到底栏上方；键盘弹出时，WKWebView 默认会平移整页，
 * 把底栏顶到键盘上方，所以 iOS 装了 @capacitor/keyboard（resize 用 ionic），键盘开着时隐藏
 * 底部导航，收起后再显示。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { trackSoftKeyboard } from '~/lib/mobile/soft-keyboard'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('下钻页面是各 Tab 的子路由', () => {
  const router = read('src/renderer/router/mobile.ts')

  it('提示词详情、模型详情、设置子页面都在 /tabs 下', () => {
    for (const path of [
      'prompts/:id',
      'ai-config/:id',
      'settings/general',
      'settings/data-sync',
      'settings/data-backup',
      'settings/data-backup/local',
      'settings/data-backup/cloud/:storageId',
      'settings/about'
    ]) {
      expect(router).toContain(`path: '${path}'`)
    }
  })

  it('旧地址重定向到新地址，历史记录和应用内深链继续可用', () => {
    expect(router).toContain("{ path: '/prompt/detail/:id', redirect: to => `/tabs/prompts/${to.params.id}` }")
    expect(router).toContain("{ path: '/ai-config/:id', redirect: to => `/tabs/ai-config/${to.params.id}` }")
    expect(router).toContain("{ path: '/mobile/about', redirect: '/tabs/settings/about' }")
  })

  it('入口直接跳新地址，不经过重定向', () => {
    expect(read('src/renderer/pages/mobile/MobilePromptPage.vue')).toContain('router.push(`/tabs/prompts/${prompt.id}`)')
    expect(read('src/renderer/pages/mobile/MobileAIConfigPage.vue')).toContain('router.push(`/tabs/ai-config/${config.id}`)')
    for (const page of [
      'src/renderer/pages/mobile/MobileSettingsPage.vue',
      'src/renderer/pages/mobile/settings/MobileDataBackupPage.vue',
      'src/renderer/pages/mobile/settings/MobileLocalBackupPage.vue',
      'src/renderer/pages/mobile/settings/MobileCloudBackupPage.vue'
    ]) {
      expect(read(page), page).not.toMatch(/\/mobile\/settings\/(general|data-backup|data-sync['`])|\/mobile\/about/)
    }
  })

  it('Tab 里的下钻页面给底栏留出空间', () => {
    for (const page of [
      'src/renderer/pages/mobile/MobileAIConfigDetailPage.vue',
      'src/renderer/pages/mobile/settings/MobileGeneralSettingsPage.vue',
      'src/renderer/pages/mobile/settings/MobileDataSyncPage.vue',
      'src/renderer/pages/mobile/settings/MobileDataBackupPage.vue',
      'src/renderer/pages/mobile/settings/MobileLocalBackupPage.vue',
      'src/renderer/pages/mobile/settings/MobileCloudBackupPage.vue',
      'src/renderer/pages/mobile/MobileAboutPage.vue'
    ]) {
      expect(read(page), page).toMatch(/class="m-body m-body--tabbed /)
    }
    const detail = read('src/renderer/pages/mobile/MobilePromptDetailPage.vue')
    expect(detail).toMatch(/ion-tabs \.use-footer \{\s+padding-bottom: calc\(var\(--m-nav-bottom\) \+ var\(--m-nav-row\) \+ 8px\);/)
    expect(detail).toMatch(/html\[data-soft-keyboard\] ion-tabs \.use-footer \{\s+padding-bottom: 0;/)
  })

  it('#88：只有 Tab 之间切换才重置悬浮导航，进出下钻页面不算', async () => {
    const { isTabRootPath } = await import('~/lib/mobile/floating-nav-reset')
    expect(isTabRootPath('/tabs/prompts')).toBe(true)
    expect(isTabRootPath('/tabs/prompts/4')).toBe(false)
  })
})

describe('键盘开着时隐藏底部导航', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  // ion-app 的高度由 resize: ionic 改变；jsdom 没有布局，这里直接给出
  const setup = () => {
    const app = document.createElement('ion-app')
    document.body.appendChild(app)
    let height = 874
    Object.defineProperty(app, 'clientHeight', { get: () => height })
    const observers: (() => void)[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { observers.push(callback) }
      observe = vi.fn()
      disconnect = vi.fn()
    })
    const changes: boolean[] = []
    const stop = trackSoftKeyboard(window, open => changes.push(open))
    return {
      changes,
      stop,
      resize: (value: number) => {
        height = value
        observers.forEach(callback => callback())
      }
    }
  }

  it('键盘要出来时就隐藏，收起后等 ion-app 长回原来的高度再显示', () => {
    const { changes, resize, stop } = setup()
    window.dispatchEvent(new Event('keyboardWillShow'))
    resize(478)
    expect(changes).toEqual([true])
    window.dispatchEvent(new Event('keyboardWillHide'))
    expect(changes).toEqual([true])
    resize(874)
    expect(changes).toEqual([true, false])
    stop()
  })

  it('ion-app 一直没长回去时按时显示', () => {
    vi.useFakeTimers()
    const { changes, resize, stop } = setup()
    window.dispatchEvent(new Event('keyboardWillShow'))
    resize(478)
    window.dispatchEvent(new Event('keyboardWillHide'))
    vi.advanceTimersByTime(1500)
    expect(changes).toEqual([true, false])
    stop()
  })

  it('iOS 用 resize: ionic 的 @capacitor/keyboard，并恢复键盘上方的「完成」工具栏', () => {
    const pkg = JSON.parse(read('package.json'))
    expect(pkg.dependencies['@capacitor/keyboard']).toBeTruthy()
    expect(read('capacitor.config.ts')).toMatch(/Keyboard: \{\s+resize: 'ionic',/)
    // Android 显式列出插件，不带上键盘插件，行为不变
    expect(read('capacitor.config.ts')).not.toContain("'@capacitor/keyboard',")
    expect(read('src/renderer/main.ts')).toContain('Keyboard.setAccessoryBarVisible({ isVisible: true })')
  })

  it('底栏、搜索按钮、附件栏一起隐藏，页面布局也能读到键盘状态', () => {
    const shell = read('src/renderer/pages/MobileMainPage.vue')
    expect(shell.match(/:data-keyboard-open="softKeyboardOpen \? 'true' : undefined"/g)).toHaveLength(3)
    expect(shell).toContain("document.documentElement.toggleAttribute('data-soft-keyboard', open)")
    const css = read('src/renderer/assets/styles/mobile-v5.css')
    expect(css).toMatch(/\.mobile-tab-accessory\[data-keyboard-open\] \{\s+visibility: hidden;/)
  })
})

describe('推进详情时附件栏跟着列表页离开', () => {
  it('网页附件栏只在所属根页面离开和回来时动：推进时淡出，返回和侧滑返回时淡入', async () => {
    document.body.innerHTML = `
      <ion-tabs>
        <ion-router-outlet id="outlet"></ion-router-outlet>
        <div class="mobile-tab-accessory" data-tab-root-accessory></div>
      </ion-tabs>`
    const added: unknown[] = []
    const fake = {
      addAnimation: (child: unknown) => { added.push(child); return fake }
    }
    vi.resetModules()
    vi.doMock('@ionic/vue', async importOriginal => ({
      ...(await importOriginal<typeof import('@ionic/vue')>()),
      iosTransitionAnimation: () => fake,
      mdTransitionAnimation: () => fake
    }))
    const { pageTransition } = await import('~/lib/mobile/page-transitions')
    const baseEl = document.getElementById('outlet') as HTMLElement
    const page = (owner = false) => {
      const el = document.createElement('div')
      if (owner) el.setAttribute('data-tab-root-accessory-owner', '')
      return el
    }
    const run = (direction: string, enteringEl: HTMLElement, leavingEl: HTMLElement) =>
      pageTransition(baseEl, { mode: 'ios', direction, enteringEl, leavingEl } as never)
    run('forward', page(), page(true))
    run('back', page(true), page())
    expect(added).toHaveLength(2)
    // 附件栏收起时在别的 Tab 里推进、返回，不碰它
    run('forward', page(), page())
    run('back', page(), page())
    expect(added).toHaveLength(2)
    vi.doUnmock('@ionic/vue')
    document.body.innerHTML = ''
  })

  it('收起状态靠 CSS 保持透明，转场不留内联样式，侧滑取消后也不会冒出来', () => {
    const transitions = read('src/renderer/lib/mobile/page-transitions.ts')
    expect(transitions).not.toContain('.afterStyles(')
    const css = read('src/renderer/assets/styles/mobile-v5.css')
    expect(css).toMatch(/\.mobile-tab-accessory\[data-parked\] \{\s+opacity: 0;\s+pointer-events: none;/)
    const shell = read('src/renderer/pages/MobileMainPage.vue')
    expect(shell).toContain(':inert="isPromptAccessoryParked"')
  })

  it('附件栏标了 data-tab-root-accessory；网页附件栏出现时淡入，减弱动态效果时不淡入', () => {
    const shell = read('src/renderer/pages/MobileMainPage.vue')
    expect(shell).toMatch(/data-prompt-accessory\s+data-tab-root-accessory\s+:data-fade-in="isNativeTabBar \? undefined : 'true'"/)
    const css = read('src/renderer/assets/styles/mobile-v5.css')
    expect(css).toMatch(/\.mobile-tab-accessory\[data-fade-in\] \{\s+animation: mobile-tab-accessory-in 180ms ease-in-out;/)
    expect(css).toMatch(/\.mobile-tab-accessory\[data-fade-in\] \{\s+animation: none;/)
  })
})

describe('点当前 Tab 回到它的根页面', () => {
  it('根页面没来过时（直接打开详情）由我们替换成根页面，来过就交回 Ionic', () => {
    const shell = read('src/renderer/pages/MobileMainPage.vue')
    const handler = shell.match(/const popToUnvisitedTabRoot = \(event: Event\) => \{([\s\S]*?)\n\}/)?.[1] || ''
    expect(handler).toContain('visitedTabRoots.has(tab)')
    expect(handler).toContain('event.stopPropagation()')
    expect(handler).toContain("ionRouter.navigate(`/tabs/${tab}`, 'back', 'replace')")
    expect(shell).toContain("tabBarRef.value?.$el.addEventListener('click', popToUnvisitedTabRoot, true)")
  })
})
