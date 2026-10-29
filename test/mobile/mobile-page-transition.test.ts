/**
 * 移动端页面切换不卡顿（Gitea issue #512）
 *
 * 提示词多的时候从别的 Tab 切回「提示词」、从详情页返回，都要先停一下才切过去。
 * 原因和对应的修复：
 * - Ionic 给隐藏的页面设 display: none，切回来要整页重新算样式、排版：改成
 *   content-visibility: hidden，保留布局（mobile.css）。
 * - 进入页面时立刻重新读库、整列表换成转圈再重建，和切换抢主线程：等切换完成再刷新，
 *   按已经加载的条数原地更新；模型配置变化不再重载列表（MobilePromptPage.vue）。
 * - 封面直接用手机原图，每次显示都要解码几十 MB：在后台线程缩成卡片大小的缩略图，
 *   按记录缓存（usePromptCovers.ts）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { thumbnailSize, thumbnailType } from '~/components/mobile/prompt/cover-thumbnail'
import { usePromptCovers } from '~/components/mobile/prompt/usePromptCovers'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('隐藏的页面保留渲染状态', () => {
  const mobileCss = read('src/renderer/assets/styles/mobile.css')

  it('.ion-page-hidden 改用 content-visibility: hidden，不支持的系统继续用 display: none', () => {
    const block = mobileCss.match(/@supports \(content-visibility: hidden\) \{([\s\S]*?)\n\}/)?.[1] || ''
    const rule = block.match(/html\.ai-gist-mobile \.ion-page\.ion-page-hidden \{([^}]*)\}/)?.[1] || ''
    expect(rule).toContain('display: flex !important')
    expect(rule).toContain('content-visibility: hidden')
    // 隐藏的页面可能叠在可见页面上面（z-index 由 Ionic 按转场方向设置），不能挡住点击
    expect(rule).toContain('pointer-events: none')
  })

  it('双列卡片屏幕外跳过排版，封面只取 <img> 宽高属性的比例', () => {
    const v5 = read('src/renderer/assets/styles/mobile-v5.css')
    const card = v5.match(/html\.ai-gist-mobile \.m-wf \{([^}]*)\}/)?.[1] || ''
    expect(card).toContain('content-visibility: auto')
    expect(card).toContain('contain-intrinsic-block-size: auto')
    const cover = v5.match(/html\.ai-gist-mobile \.m-wf > img \{([^}]*)\}/)?.[1] || ''
    expect(cover).toContain('height: auto')
  })
})

describe('提示词页进入时不抢切换的主线程', () => {
  const promptPage = read('src/renderer/pages/mobile/MobilePromptPage.vue')

  it('模型配置变化不重载提示词列表', () => {
    expect(promptPage).toContain("onDataChange(['prompts', 'categories'], scheduleRealtimeRefresh)")
    expect(promptPage).not.toContain("'ai_configs'], scheduleRealtimeRefresh")
  })

  it('「即将进入」里不重新加载，等页面进入完成再处理离开期间的数据变化', () => {
    const willEnter = promptPage.match(/onIonViewWillEnter\(\(\) => \{([\s\S]*?)\n\}\)/)?.[1] || ''
    expect(willEnter).not.toMatch(/runRealtimeRefresh|scheduleRealtimeRefresh|loadPrompts/)
    const didEnter = promptPage.match(/onIonViewDidEnter\(async \(\) => \{([\s\S]*?)\n\}\)/)?.[1] || ''
    expect(didEnter).toContain('if (pendingRealtimeRefresh) scheduleRealtimeRefresh()')
  })

  it('后台刷新按已经加载的条数原地更新，有内容时不切成加载状态', () => {
    expect(promptPage).toContain("loadPrompts(false, { showLoading: prompts.value.length === 0, keepLoaded: true })")
    expect(promptPage).toContain('const pages = !append && options.keepLoaded ? Math.max(1, Math.ceil(prompts.value.length / pageSize)) : 1')
    expect(promptPage).toContain('limit: pageSize * pages,')
    expect(promptPage).not.toContain('lastNavIntent')
  })

  it('卡片按有没有附图决定版式，缩略图出来之前不会先显示成文字卡片', () => {
    const waterfall = read('src/renderer/components/mobile/MobileWaterfallView.vue')
    expect(waterfall).toContain('<PromptCoverImage v-if="item.hasCover" :prompt="item.prompt" />')
    expect(waterfall).toContain(":class=\"{ 'waterfall__text-body': !item.hasCover }\"")
    expect(promptPage).toContain('<PromptCoverImage v-if="hasCover(prompt)" :prompt="prompt" class="prompt-row__thumb" />')
  })

  it('封面图单独成组件，缩略图陆续出来时列表本身不重新渲染', () => {
    const waterfall = read('src/renderer/components/mobile/MobileWaterfallView.vue')
    const cover = read('src/renderer/components/mobile/prompt/PromptCoverImage.vue')
    // 列表的模板不读封面缓存，只有 PromptCoverImage 读
    expect(waterfall).not.toContain('coverOf(')
    expect(promptPage).not.toContain('coverOf(')
    expect(cover).toContain('const cover = computed(() => promptCoverOf(props.prompt))')
    expect(cover).toContain(':width="cover?.width || undefined" :height="cover?.height || undefined"')
  })
})

describe('封面缩略图尺寸', () => {
  // iPhone：393 宽的一半 × 3 倍屏；卡片最矮 96 × 3
  const phone = { width: 589.5, minHeight: 288 }

  it('手机原图缩到卡片宽度', () => {
    expect(thumbnailSize(4032, 3024, phone)).toEqual({ width: 590, height: 442 })
    expect(thumbnailSize(3024, 4032, phone)).toEqual({ width: 590, height: 786 })
  })

  it('很宽的图按最矮高度取，裁切后也不会糊', () => {
    const size = thumbnailSize(8000, 1000, phone)!
    expect(size.height).toBe(288)
    expect(size.width).toBe(2304)
  })

  it('本来就够小的图不再编码一次', () => {
    expect(thumbnailSize(800, 200, phone)).toBeNull()
    expect(thumbnailSize(600, 450, phone)).toBeNull()
  })

  it('照片出 JPEG，其他格式出 PNG 保留透明背景', () => {
    expect(thumbnailType(new Blob([], { type: 'image/jpeg' }))).toBe('image/jpeg')
    expect(thumbnailType(new Blob([], { type: 'image/png' }))).toBe('image/png')
    expect(thumbnailType(new Blob([], { type: 'image/webp' }))).toBe('image/png')
  })
})

describe('usePromptCovers', () => {
  let created = 0
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setTimeout(resolve, 0))
      await nextTick()
    }
  }

  beforeEach(() => {
    created = 0
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn(() => `blob:test-${++created}`),
      revokeObjectURL: vi.fn()
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('有附图才算有封面，空文件不算', () => {
    const { hasCover } = usePromptCovers(() => [])
    expect(hasCover({ id: 1, imageBlobs: [new Blob(['x'], { type: 'image/png' })] })).toBe(true)
    expect(hasCover({ id: 2, imageBlobs: [new Blob([], { type: 'image/png' })] })).toBe(false)
    expect(hasCover({ id: 3, imageBlobs: [] })).toBe(false)
  })

  it('同一条记录重新读出来是新的 Blob 实例，封面直接复用，不重新生成', async () => {
    const first = { id: 9001, imageBlobs: [new Blob(['photo'], { type: 'image/jpeg' })] }
    const { coverOf } = usePromptCovers(() => [first])
    expect(coverOf(first)).toBeNull()
    await flush()
    const cover = coverOf(first)
    expect(cover?.url).toMatch(/^blob:test-/)
    const calls = created

    const reloaded = { id: 9001, imageBlobs: [new Blob(['photo'], { type: 'image/jpeg' })] }
    const again = usePromptCovers(() => [reloaded])
    await flush()
    expect(again.coverOf(reloaded)?.url).toBe(cover?.url)
    expect(created).toBe(calls)
  })
})
