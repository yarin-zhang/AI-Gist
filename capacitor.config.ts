import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.getaigist.app',
  appName: 'AI Gist',
  webDir: 'build/renderer',
  android: {
    // 原生底栏（@rdlabo/capacitor-native-ui + 折叠屏状态）只在 iOS 上加载（见
    // src/renderer/lib/mobile/native-tab-bar.ts），Android 端不投影任何控件，却会给工程
    // 带进 Jetpack Compose。这里显式列出 Android 需要的插件，新增插件时记得一起加上。
    includePlugins: [
      '@capacitor/app',
      '@capacitor/camera',
      '@capacitor/clipboard',
      '@capacitor/filesystem',
      '@capacitor/preferences',
      '@capacitor/share',
      '@capacitor/splash-screen',
    ],
  },
  plugins: {
    // iOS：键盘出来时只缩小 ion-app，WebView 不变（原因见 src/renderer/lib/mobile/soft-keyboard.ts）
    Keyboard: {
      resize: 'ionic',
    },
    SplashScreen: {
      launchAutoHide: false,   // 由代码手动调用 SplashScreen.hide() 控制隐藏时机
      fadeOutDuration: 300,
      // 不设底色：启动图本身分浅色 / 深色两套（Android drawable-night、iOS dark appearance），跟随系统主题
      androidSplashResourceName: 'splash',
      showSpinner: false,
    },
  },
};

export default config;
