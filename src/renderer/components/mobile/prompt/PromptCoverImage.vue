<!--
  提示词首页的封面图（双列卡片和列表行共用）。单独成一个组件：缩略图是一张张陆续生成的，
  出来一张只重新渲染这一张，不会把整个列表重算一遍。缩略图生成之前只有占位底色，
  知道原图尺寸后写上宽高，图片加载前卡片高度就定了。
-->
<template>
  <img :src="cover?.url" :width="cover?.width || undefined" :height="cover?.height || undefined" decoding="async" alt="" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Prompt } from '@shared/types'
import { promptCoverOf } from './usePromptCovers'

const props = defineProps<{
  prompt: Pick<Prompt, 'id' | 'imageBlobs'>
}>()

const cover = computed(() => promptCoverOf(props.prompt))
</script>
