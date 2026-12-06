<script setup lang="ts">
import { ref } from 'vue';
import { copyText } from '../core/clipboard';

const props = defineProps<{
  /** 实际复制的文本；未提供时复制 value 插槽/属性内容 */
  text?: string | number;
}>();

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

async function onClick(): Promise<void> {
  const value = props.text === undefined ? '' : String(props.text);
  const ok = await copyText(value);
  copied.value = true;
  // 短暂反馈，避免加入全局提示组件
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    copied.value = false;
  }, 1000);
  if (!ok) copied.value = false;
}
</script>

<template>
  <button class="copy" type="button" @click="onClick">
    {{ copied ? '已复制' : '复制' }}
  </button>
</template>
