<!--
  桌面卡片和工作区列表里的提示词封面（第一张附图）。缩略图和移动端共用一份缓存
  （见 mobile/prompt/usePromptCovers.ts），生成之前先显示占位底色；图片坏了就整块不显示，
  卡片和列表行照旧只显示文字。
-->
<template>
  <img v-if="!failed" class="prompt-card-cover" :src="cover?.url" alt="" decoding="async" @error="failed = true" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Prompt } from '@shared/types'
import { promptCoverOf } from '@/components/mobile/prompt/usePromptCovers'

const props = defineProps<{
  prompt: Pick<Prompt, 'id' | 'imageBlobs'>
}>()

const cover = computed(() => promptCoverOf(props.prompt))
const failed = ref(false)

// 换了图（或缩略图刚生成好）重新试一次
watch(() => cover.value?.url, () => {
  failed.value = false
})
</script>

<style scoped>
.prompt-card-cover {
  display: block;
  object-fit: cover;
  background: var(--surface-secondary);
}
</style>
