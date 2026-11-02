import { createRouter, createWebHashHistory } from '@ionic/vue-router'
import type { RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/tabs/prompts'
  },
  {
    path: '/tabs',
    component: () => import('../pages/MobileMainPage.vue'),
    children: [
      {
        path: '',
        redirect: '/tabs/prompts'
      },
      {
        path: 'prompts',
        component: () => import('../pages/mobile/MobilePromptPage.vue')
      },
      {
        path: 'prompts/:id',
        component: () => import('../pages/mobile/MobilePromptDetailPage.vue')
      },
      {
        path: 'ai-config',
        component: () => import('../pages/mobile/MobileAIConfigPage.vue')
      },
      {
        path: 'ai-config/:id',
        component: () => import('../pages/mobile/MobileAIConfigDetailPage.vue')
      },
      {
        path: 'settings',
        component: () => import('../pages/mobile/MobileSettingsPage.vue')
      },
      // 设置二级页面：设置首页只做导航，具体设置都在这些独立页面里
      {
        path: 'settings/general',
        component: () => import('../pages/mobile/settings/MobileGeneralSettingsPage.vue')
      },
      {
        path: 'settings/data-sync',
        component: () => import('../pages/mobile/settings/MobileDataSyncPage.vue')
      },
      {
        path: 'settings/data-backup',
        component: () => import('../pages/mobile/settings/MobileDataBackupPage.vue')
      },
      {
        path: 'settings/data-backup/local',
        component: () => import('../pages/mobile/settings/MobileLocalBackupPage.vue')
      },
      {
        path: 'settings/data-backup/cloud/:storageId',
        component: () => import('../pages/mobile/settings/MobileCloudBackupPage.vue')
      },
      {
        path: 'settings/about',
        component: () => import('../pages/mobile/MobileAboutPage.vue')
      }
    ]
  },
  // 下钻页面都在所属 Tab 里，底栏常驻（Apple HIG：只有模态视图才盖住底栏）。
  // 推进、返回时底栏不动，iOS 26+ 的系统底栏也不用在原生和网页之间交接。
  // 旧地址（历史记录、应用内深链）重定向过去
  { path: '/prompt/detail/:id', redirect: to => `/tabs/prompts/${to.params.id}` },
  { path: '/mobile/settings/general', redirect: '/tabs/settings/general' },
  { path: '/mobile/settings/data-sync', redirect: '/tabs/settings/data-sync' },
  { path: '/mobile/settings/data-backup', redirect: '/tabs/settings/data-backup' },
  { path: '/mobile/settings/data-backup/local', redirect: '/tabs/settings/data-backup/local' },
  {
    path: '/mobile/settings/data-backup/cloud/:storageId',
    redirect: to => `/tabs/settings/data-backup/cloud/${to.params.storageId}`
  },
  { path: '/mobile/about', redirect: '/tabs/settings/about' },
  {
    path: '/prompt/create',
    component: () => import('../pages/mobile/MobilePromptEditPage.vue')
  },
  {
    path: '/prompt/edit/:id',
    component: () => import('../pages/mobile/MobilePromptEditPage.vue')
  },
  {
    path: '/ai-config/create',
    component: () => import('../pages/mobile/MobileAIConfigEditPage.vue')
  },
  {
    path: '/ai-config/edit/:id',
    component: () => import('../pages/mobile/MobileAIConfigEditPage.vue')
  },
  { path: '/ai-config/:id', redirect: to => `/tabs/ai-config/${to.params.id}` },
  {
    path: '/ai-config/:id/system-prompt',
    component: () => import('../pages/mobile/MobileSystemPromptEditPage.vue')
  },
  {
    path: '/mobile/settings/data-sync/storage/:id',
    component: () => import('../pages/mobile/settings/MobileStorageConfigPage.vue')
  },
  {
    // 旧入口（应用内深链和历史记录）继续可用
    path: '/mobile/cloud-backup',
    redirect: '/tabs/settings/data-sync'
  },
  {
    path: '/ai-generator',
    component: () => import('../pages/mobile/MobileAIGeneratorPage.vue')
  }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes
})

export default router
