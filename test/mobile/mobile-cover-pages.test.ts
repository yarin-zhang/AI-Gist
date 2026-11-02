/**
 * 新建、编辑、AI 生成这类专注任务以模态式呈现（Apple HIG：只有模态视图才盖住底栏）
 *
 * 它们仍是和 /tabs 同级的路由，但打开时从底部升起盖住整个 Tab 页面、关闭时往下滑走，底下的
 * 页面和底栏原地不动，不再跟着左右推进动画一起滑走。页面参数、router.back()、未保存确认
 * 都不变；侧滑返回关闭，和 iOS 的全屏模态一样只能点「取消 / ✕」。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

const COVER_PAGES = [
  'src/renderer/pages/mobile/MobilePromptEditPage.vue',
  'src/renderer/pages/mobile/MobileAIGeneratorPage.vue',
  'src/renderer/pages/mobile/MobileAIConfigEditPage.vue',
  'src/renderer/pages/mobile/MobileSystemPromptEditPage.vue',
  'src/renderer/pages/mobile/settings/MobileStorageConfigPage.vue'
]

describe('模态式页面', () => {
  it('专注任务页面都标成模态式，并关闭侧滑返回', () => {
    for (const page of COVER_PAGES) {
      const source = read(page)
      expect(source, page).toContain('<ion-page class="m-cover-page">')
      expect(source, page).toContain('useSwipeBackGuard(() => true)')
    }
  })

  it('下钻页面仍用左右推进', () => {
    for (const page of [
      'src/renderer/pages/mobile/MobilePromptDetailPage.vue',
      'src/renderer/pages/mobile/MobileAIConfigDetailPage.vue',
      'src/renderer/pages/mobile/settings/MobileDataSyncPage.vue'
    ]) {
      expect(read(page), page).not.toContain('m-cover-page')
    }
  })

  it('按页面选择转场：模态式页面升起/滑落，底下的页面不动', () => {
    const transitions = read('src/renderer/lib/mobile/page-transitions.ts')
    expect(transitions).toContain("export const COVER_PAGE_CLASS = 'm-cover-page'")
    expect(transitions).toContain("const page = opts?.direction === 'back' ? opts.leavingEl : opts?.enteringEl")
    expect(transitions).toContain("dismissing ? 'translateY(0)' : 'translateY(100%)'")
    // 底下的页面只取消隐藏，不加任何位移
    expect(transitions).toMatch(/if \(below\) root\.addAnimation\(createAnimation\(\)\.addElement\(below\)\.beforeRemoveClass\('ion-page-invisible'\)\)/)
  })

  it('所有平台都用这套转场，iOS 26+ 再套上系统底栏的交接协调', () => {
    expect(read('src/renderer/setup-ionic.ts')).toContain('let navAnimation: AnimationBuilder = pageTransition')
    expect(read('src/renderer/lib/mobile/ios-native-ui.ts')).toContain('export const nativeUINavAnimation = withNativeUITransition(pageTransition)')
  })
})
