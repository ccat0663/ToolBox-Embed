<script setup lang="ts">
import { computed, ref } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import DataModeSelect from '../../components/DataModeSelect.vue';
import DataTextarea from '../../components/DataTextarea.vue';
import ToolCard from '../../components/ToolCard.vue';
import { hexPad, type DataMode } from '../../core/bytes';
import { useByteSource } from '../../core/useByteSource';
import { computeChecksum } from './checksum';

// 嵌入式场景下十六进制字节是主要输入形式，默认即为 HEX 模式
const mode = ref<DataMode>('hex');
const input = ref('48 45 4C 4C 4F');

const { parsed, byteLabel } = useByteSource(input, mode);
const result = computed(() => computeChecksum(parsed.value.bytes));

const rows = computed(() => {
  if (parsed.value.error) return [];
  const r = result.value;
  return [
    { label: 'SUM-8', value: r.sum8, bits: 8 },
    { label: '补码 (8 位)', value: r.complement8, bits: 8 },
    { label: '反码 (8 位)', value: r.onesComplement8, bits: 8 },
    { label: 'SUM-16', value: r.sum16, bits: 16 },
    { label: 'SUM-32', value: r.sum32, bits: 32 },
  ].map((row) => ({
    ...row,
    hex: `0x${hexPad(row.value, row.bits)}`,
    display: `0x${hexPad(row.value, row.bits)}  (${row.value})`,
  }));
});
</script>

<template>
  <div>
    <ToolCard title="数据">
      <template #note>
        <DataModeSelect v-model="mode" />
      </template>
      <div class="field">
        <DataTextarea
          v-model="input"
          :mode="mode"
          :invalid="!!parsed.error"
          placeholder="输入数据，十六进制模式下按字节自动分隔"
        />
        <p v-if="parsed.error" class="error">{{ parsed.error }}</p>
        <p class="hint">{{ byteLabel }}</p>
      </div>
    </ToolCard>

    <ToolCard title="累加校验结果" note="文本按 UTF-8 编码">
      <div class="rows">
        <div v-for="row in rows" :key="row.label" class="row">
          <span class="row-label">{{ row.label }}</span>
          <span class="row-value">{{ row.display }}</span>
          <CopyButton :text="row.hex" />
        </div>
        <div v-if="!rows.length" class="row">
          <span class="row-label">结果</span>
          <span class="row-value">—</span>
          <span />
        </div>
      </div>
      <p class="hint">补码 = (−SUM) &amp; 0xFF，反码 = (~SUM) &amp; 0xFF。</p>
    </ToolCard>
  </div>
</template>
