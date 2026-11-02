/**
 * 移动端 Ionic 初始化
 * 确保 Ionic 样式和插件在应用启动前加载
 */

// 导入所有 Ionic 核心样式
import '@ionic/vue/css/core.css'
import '@ionic/vue/css/normalize.css'
import '@ionic/vue/css/structure.css'
import '@ionic/vue/css/typography.css'
import '@ionic/vue/css/padding.css'
import '@ionic/vue/css/float-elements.css'
import '@ionic/vue/css/text-alignment.css'
import '@ionic/vue/css/text-transformation.css'
import '@ionic/vue/css/flex-utils.css'
import '@ionic/vue/css/display.css'

// 导入 Ionic 暗色模式调色板
import '@ionic/vue/css/palettes/dark.class.css'
import './assets/styles/mobile.css'
import './assets/styles/mobile-v5.css'

import { IonicVue, type AnimationBuilder } from '@ionic/vue'
import { Capacitor } from '@capacitor/core'
import type { App } from 'vue'
import { PlatformDetector } from '@shared/platform'
import { NATIVE_TAB_BAR_CLASS, supportsNativeTabBar } from './lib/mobile/native-tab-bar'
import { pageTransition } from './lib/mobile/page-transitions'

/**
 * 初始化 Ionic
 */
export async function setupIonic(app: App) {
  document.documentElement.classList.add('ai-gist-mobile')
  document.body.classList.add('ai-gist-mobile')

  // Web 移动版没有原生平台信息，Ionic 默认会回退到 Material Design。
  // 只为 Web 移动壳固定 iOS 模式；原生 Android/iOS 继续使用平台默认行为。
  const platformConfig = PlatformDetector.isWeb() ? { mode: 'ios' as const } : undefined

  // iOS 26+ 把底栏交给系统渲染（见 lib/mobile/native-tab-bar.ts）。转场动画必须在
  // IonicVue 初始化时传入，所以原生底栏的模块要在这里、而不是等 App 挂载后才加载。
  // 新建、编辑这类模态式页面用升起/滑落，其余用平台默认的推进（见 lib/mobile/page-transitions.ts）
  let navAnimation: AnimationBuilder = pageTransition
  if (supportsNativeTabBar(Capacitor.getPlatform(), window.CSS)) {
    document.documentElement.classList.add(NATIVE_TAB_BAR_CLASS)
    navAnimation = (await import('./lib/mobile/ios-native-ui')).nativeUINavAnimation
  }

  const ionicConfig = { ...platformConfig, navAnimation }
  app.use(IonicVue, ionicConfig)
}
