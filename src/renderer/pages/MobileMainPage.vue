<template>
  <ion-page>
    <ion-tabs>
      <ion-router-outlet></ion-router-outlet>

      <!--
        底部导航照设计稿 V5 的 C-MTabBar 画：附件栏、标签栏和搜索圆按钮，对应 iOS 26
        TabView 的 tabViewBottomAccessory、标签栏和搜索角色的独立按钮。三者都是悬浮在
        内容之上的玻璃层（样式见 assets/styles/mobile-v5.css 的「底部导航」分区）；附件栏
        左右卡在两侧 inset 上，下面一行的标签栏 + 搜索按钮也从左 inset 排到右 inset，两行等宽。

        标签栏必须是 ion-tabs 的直接子元素并自带 slot="bottom"：iOS 26+ 上
        @rdlabo/capacitor-native-ui 以它为锚点投影出系统底栏（slot 决定贴底还是贴顶），
        iPhone Duo 的侧边竖条样式也只认 `ion-tabs > ion-tab-bar`。
        tab-bar-position-start 只给原生投影用，让系统底栏贴着网页占位的左边，右边留给
        搜索按钮。网页底栏（Android、Web、旧版 iOS）向下滚动时三者一起变矮，标签文字
        隐藏；系统底栏不收起，见 isNativeTabBar。收起状态用 data 属性而不是动态
        class：IonTabBar 会把 class 透传到 ion-tab-bar 上，Vue 更新 class 时整体覆写
        className，会把 Stencil 自己加的 hydrated / ios 等 class 一起抹掉。

        附件栏只在提示词 Tab 上出现，左边长按钮、右边「+」圆按钮（见 Gitea issue #7），
        谁占左边由是否已配置 AI 决定，逻辑见 lib/mobile/floating-prompt-actions.ts。
        模型、设置两个 Tab 不显示附件栏（Gitea issue #59）。它跟着提示词页自己的进出显示，
        不看路由（原因见 lib/mobile/tab-shell-state.ts）。在 Tab 里推进详情时它跟着列表页
        淡出、返回和侧滑返回时淡入，网页附件栏在详情页底下收起（data-parked）而不移除
        （data-tab-root-accessory，见 lib/mobile/page-transitions.ts）；模态式页面盖上来时
        它留在原处被一起盖住。
        搜索按钮在所有 Tab 上都有，点了回到提示词页并展开搜索框。

        iOS 26+ 上它们都交给系统渲染：附件栏整体由 ios-native-ui.ts 里的
        prompt-accessory 扩展画成 SwiftUI Liquid Glass 胶囊，搜索按钮和附件栏里的两个
        按钮标了 data-native-ui="button"，投影成系统玻璃按钮。网页元素留在原处提供
        位置、文字、图标和点击处理。系统底栏进入 iPhone Duo 侧边竖条时这三个按钮改为
        placement="rail"，跟标签栏一起放进竖条；没有原生竖条时插件会把 rail 按钮留在
        网页原位，所以平时必须是 element。
      -->
      <div
        v-if="isPromptTabVisible"
        slot="bottom"
        class="mobile-tab-accessory"
        data-prompt-accessory
        data-tab-root-accessory
        :data-fade-in="isNativeTabBar ? undefined : 'true'"
        :data-parked="isPromptAccessoryParked ? 'true' : undefined"
        :data-awaiting-native="isPromptAccessoryAwaitingNative ? 'true' : undefined"
        :inert="isPromptAccessoryParked"
        :aria-hidden="isPromptAccessoryParked ? 'true' : undefined"
        :data-nav-minimized="isNavMinimized ? 'true' : undefined"
        :data-keyboard-open="softKeyboardOpen ? 'true' : undefined"
      >
        <button
          type="button"
          class="mobile-tab-accessory__primary"
          data-accessory-action="primary"
          data-native-ui="button"
          :data-native-ui-placement="nativeActionPlacement"
          :aria-label="promptActionMeta[promptFloatingActions.primary].label"
          @click="promptActionMeta[promptFloatingActions.primary].handler"
        >
          <ion-icon :icon="promptActionMeta[promptFloatingActions.primary].icon"></ion-icon>
          <span class="mobile-tab-accessory__label">{{ promptActionMeta[promptFloatingActions.primary].label }}</span>
        </button>
        <span class="mobile-tab-accessory__separator" aria-hidden="true"></span>
        <button
          type="button"
          class="mobile-tab-accessory__secondary"
          data-accessory-action="secondary"
          data-native-ui="button"
          :data-native-ui-placement="nativeActionPlacement"
          :aria-label="promptActionMeta[promptFloatingActions.secondary].label"
          @click="promptActionMeta[promptFloatingActions.secondary].handler"
        >
          <ion-icon :icon="promptActionMeta[promptFloatingActions.secondary].icon"></ion-icon>
        </button>
      </div>

      <!-- 每项一个实心图标，选中项文字和图标变蓝并铺一层浅灰底，和系统底栏一致 -->
      <ion-tab-bar
        id="mobile-tab-bar"
        ref="tabBarRef"
        slot="bottom"
        class="tab-bar-position-start"
        :aria-label="t('mobileNav.label')"
        :data-nav-minimized="isNavMinimized ? 'true' : undefined"
        :data-keyboard-open="softKeyboardOpen ? 'true' : undefined"
      >
        <ion-tab-button tab="prompts" href="/tabs/prompts">
          <ion-icon :icon="documentText" />
          <ion-label>{{ t('mobileNav.prompts') }}</ion-label>
        </ion-tab-button>

        <ion-tab-button tab="ai-config" href="/tabs/ai-config">
          <ion-icon :icon="cube" />
          <ion-label>{{ t('mobileNav.models') }}</ion-label>
        </ion-tab-button>

        <ion-tab-button tab="settings" href="/tabs/settings">
          <ion-icon :icon="settings" />
          <ion-label>{{ t('mobileNav.settings') }}</ion-label>
        </ion-tab-button>
      </ion-tab-bar>

      <button
        type="button"
        slot="bottom"
        class="mobile-tab-search"
        data-native-ui="button"
        :data-native-ui-placement="nativeActionPlacement"
        :data-nav-minimized="isNavMinimized ? 'true' : undefined"
        :data-keyboard-open="softKeyboardOpen ? 'true' : undefined"
        :aria-label="t('promptManagement.searchPrompt')"
        @click="openPromptSearch"
      >
        <ion-icon :icon="search"></ion-icon>
      </button>
    </ion-tabs>
  </ion-page>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  IonPage,
  IonTabs,
  IonTabBar,
  IonTabButton,
  IonIcon,
  IonLabel,
  IonRouterOutlet,
  useIonRouter
} from '@ionic/vue'
import { add, cube, documentText, search, settings, sparkles } from 'ionicons/icons'
import { useI18n } from '~/composables/useI18n'
import { useAIConfigStatus } from '~/composables/useAIConfigStatus'
import { onDataChange } from '~/lib/services/data-change-events'
import {
  getPromptFloatingActions,
  type PromptFloatingActionKind
} from '~/lib/mobile/floating-prompt-actions'
import { shouldResetFloatingNav } from '~/lib/mobile/floating-nav-reset'
import { isNativeTabBarEnabled, isVerticalBarsActive } from '~/lib/mobile/native-tab-bar'
import { requestPromptSearch } from '~/lib/mobile/prompt-search-request'
import {
  isPromptAccessoryAwaitingNative,
  isPromptAccessoryParked,
  isPromptTabVisible,
  tabOfPath
} from '~/lib/mobile/tab-shell-state'
import { trackSoftKeyboard } from '~/lib/mobile/soft-keyboard'
import { useCloudSyncResultNotices } from '~/composables/useCloudSyncResultNotices'
import { presentMobileToast } from '~/lib/utils/mobile-toast'
import { joinSentences } from '~/pages/mobile/settings/shared'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

// 同步后用户该知道的变化（本机删除的记录恢复了 (#489)、提示词移到了「未分类」等）：合成一条提醒一次。
// 主页面一直在页面栈里，自动同步和手动同步的结果都能收到；放在顶部，不和底部的同步结果提示叠在一起
useCloudSyncResultNotices(messages => {
  void presentMobileToast(messages.reduce((text, sentence) => joinSentences(text, sentence), ''), 'success', {
    position: 'top',
    duration: messages.length > 1 ? 6000 : 4000
  })
})

// ------------------------------------------------------------------
// 附件栏：左边长按钮 + 右边圆按钮（Gitea issue #7）
// 只在提示词 Tab 上生效；模型、设置两个 Tab 不显示附件栏（Gitea issue #59）。
// 没有可用模型时 AI 生成页会先引导去添加配置。
// ------------------------------------------------------------------
const isPromptsTab = computed(() => route.path === '/tabs/prompts')

const { hasAIConfig, refreshAIConfigStatus } = useAIConfigStatus()
const unsubscribeAIConfigChanges = onDataChange('ai_configs', refreshAIConfigStatus)

const promptFloatingActions = computed(() => getPromptFloatingActions(hasAIConfig.value))

interface PromptActionMeta {
  icon: string
  label: string
  handler: () => void
}

const promptActionMeta = computed<Record<PromptFloatingActionKind, PromptActionMeta>>(() => ({
  create: {
    icon: add,
    label: t('promptLibrary.create'),
    handler: () => router.push('/prompt/create')
  },
  'ai-generate': {
    icon: sparkles,
    label: t('promptManagement.aiGenerate'),
    handler: () => router.push('/ai-generator')
  }
}))

// 只有 Native UI 在运行时才有人读这个属性，见模板里的注释
const nativeActionPlacement = computed(() => (isVerticalBarsActive.value ? 'rail' : 'element'))

// ------------------------------------------------------------------
// 二级页面上保留底栏选中项
// Ionic 在路由匹配不到任何 Tab 时会把 ion-tab-bar 的 selectedTab 清空：进入详情时底栏
// 一边滑走一边失去选中项，侧滑返回时露出来的底栏也没有选中项，松手后才重新选上。
// 二级页面属于进入它之前所在的 Tab，清空时改回那个 Tab（见 lib/mobile/tab-shell-state.ts）。
// Ionic 每次重新计算选中项都会发 ionTabBarChanged，这里接着改回。要等这次事件分发完再改：
// 各 ion-tab-button 在 window 上听这个事件，分发途中改回的话，改回发出的事件先到按钮，
// 清空的那次后到，按钮最后还是没选中。
// ------------------------------------------------------------------
type TabBarElement = HTMLElement & { selectedTab?: string }
const tabBarRef = ref<{ $el: TabBarElement } | null>(null)
let currentTab = tabOfPath(route.path)

const keepCurrentTabSelected = (event: Event) => {
  if ((event as CustomEvent<{ tab?: string }>).detail?.tab) return
  queueMicrotask(() => {
    const bar = tabBarRef.value?.$el
    if (!bar || bar.selectedTab || !currentTab || tabOfPath(router.currentRoute.value.path)) return
    bar.selectedTab = currentTab
  })
}

watch(
  () => route.path,
  path => {
    currentTab = tabOfPath(path) ?? currentTab
  }
)

// ------------------------------------------------------------------
// 点当前 Tab 回到它的根页面
// Ionic 靠历史记录回去：router.go 退到这个 Tab 历史里的第一条。直接打开详情页（重新加载、
// 应用内深链）时历史里没有根页面，点了没有反应。这种情况下按返回的方向替换成根页面；
// 根页面来过就交回给 Ionic，保留正常的历史。在捕获阶段拦下，免得 Ionic 再处理一遍。
// ------------------------------------------------------------------
const ionRouter = useIonRouter()
const visitedTabRoots = new Set<string>()

watch(
  () => route.path,
  path => {
    const tab = tabOfPath(path)
    if (tab) visitedTabRoots.add(tab)
  },
  { immediate: true }
)

const popToUnvisitedTabRoot = (event: Event) => {
  const tab = (event.target as Element | null)?.closest<HTMLElement & { tab?: string }>('ion-tab-button')?.tab
  if (!tab || visitedTabRoots.has(tab) || !router.currentRoute.value.path.startsWith(`/tabs/${tab}/`)) return
  event.stopPropagation()
  ionRouter.navigate(`/tabs/${tab}`, 'back', 'replace')
}

// 搜索框属于提示词页；从别的 Tab 点过来时先切回去，页面进入后再取走这次请求
const openPromptSearch = () => {
  requestPromptSearch()
  if (!isPromptsTab.value) {
    router.push('/tabs/prompts')
  }
}

// ------------------------------------------------------------------
// 滚动收起/展开底部导航
// 各 Tab 根页面的 <ion-content :scroll-events="true"> 会派发 ionScroll 事件；该事件
// 默认 bubbles + composed，因此在这里用一个全局监听即可覆盖所有 Tab，无需逐页接线。
//
// iOS 26+ 的标签栏、附件栏和搜索按钮都由系统渲染，不监听滚动、也不收起：独立的
// UITabBar 本身没有滚动收起，而网页源元素一旦做尺寸过渡，Native UI 就会在动画期间
// 退回网页渲染，底栏和按钮会在系统样式和网页样式之间闪烁。启动后不会再变，读一次即可。
// ------------------------------------------------------------------
const isNativeTabBar = isNativeTabBarEnabled()
const isNavMinimized = ref(false)
// 软键盘开着时隐藏底部导航，和 UIKit 里键盘盖住底栏一样（原因见 lib/mobile/soft-keyboard.ts）
const softKeyboardOpen = ref(false)
let stopTrackingKeyboard: (() => void) | undefined
const SCROLL_DELTA_THRESHOLD = 10
const SCROLL_TOP_RESTORE = 24
let lastScrollTop = 0

const handleIonScroll = (event: Event) => {
  const detail = (event as CustomEvent<{ scrollTop?: number }>).detail
  const scrollTop = detail?.scrollTop ?? 0
  const delta = scrollTop - lastScrollTop
  lastScrollTop = scrollTop

  if (scrollTop <= SCROLL_TOP_RESTORE) {
    isNavMinimized.value = false
  } else if (delta > SCROLL_DELTA_THRESHOLD) {
    isNavMinimized.value = true
  } else if (delta < -SCROLL_DELTA_THRESHOLD) {
    isNavMinimized.value = false
  }
}

onMounted(() => {
  stopTrackingKeyboard = trackSoftKeyboard(window, open => {
    softKeyboardOpen.value = open
    // 页面自己的布局（例如详情页给底栏让出的空间）也要跟着键盘变
    document.documentElement.toggleAttribute('data-soft-keyboard', open)
  })
  if (!isNativeTabBar) {
    document.addEventListener('ionScroll', handleIonScroll as EventListener)
  }
  tabBarRef.value?.$el.addEventListener('ionTabBarChanged', keepCurrentTabSelected)
  tabBarRef.value?.$el.addEventListener('click', popToUnvisitedTabRoot, true)
  refreshAIConfigStatus()
})

onUnmounted(() => {
  stopTrackingKeyboard?.()
  document.documentElement.removeAttribute('data-soft-keyboard')
  document.removeEventListener('ionScroll', handleIonScroll as EventListener)
  tabBarRef.value?.$el.removeEventListener('ionTabBarChanged', keepCurrentTabSelected)
  tabBarRef.value?.$el.removeEventListener('click', popToUnvisitedTabRoot, true)
  unsubscribeAIConfigChanges()
})

// 只在三个 Tab 之间互相切换时重置滚动基准并展开导航。进出详情、设置子页面时
// MobileMainPage 并不销毁，这里不能把收起状态清掉（Gitea issue #88，判断见
// lib/mobile/floating-nav-reset.ts）
watch(
  () => route.path,
  (newPath, oldPath) => {
    if (!shouldResetFloatingNav(oldPath, newPath)) {
      return
    }
    lastScrollTop = 0
    isNavMinimized.value = false
  }
)
</script>
