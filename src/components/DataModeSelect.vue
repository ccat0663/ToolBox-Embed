<script setup lang="ts">
import type { DataMode } from '../core/bytes';

withDefaults(
  defineProps<{
    /** 是否提供「文件」选项，仅支持按文件计算字节的工具需要 */
    allowFile?: boolean;
  }>(),
  { allowFile: false },
);

const model = defineModel<DataMode>({ required: true });
</script>

<template>
  <select v-model="model" class="select mode-select" aria-label="数据格式">
    <option value="text">文本</option>
    <option value="hex">十六进制</option>
    <option v-if="allowFile" value="file">文件</option>
  </select>
</template>

<style scoped>
.mode-select {
  width: 110px;
}
</style>
