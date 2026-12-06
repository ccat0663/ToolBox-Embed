<script setup lang="ts">
import { computed, ref } from 'vue';
import { copyText } from '../../core/clipboard';
import { collectStats, highlightJson, parseJson, sortJsonKeys, utf8Size, type JsonValue } from './json';

const input = ref('');
const copied = ref(false);

const parsed = computed(() => parseJson(input.value));
const isEmpty = computed(() => input.value.trim() === '');

const outputHtml = computed(() => (parsed.value.ok ? highlightJson(parsed.value.pretty) : ''));
const stats = computed(() => {
  if (!parsed.value.ok) return null;
  const info = collectStats(parsed.value.value);
  return { type: info.type, keys: info.keys, depth: info.depth, nodes: info.nodes };
});

const sizeLabel = computed(() => `${utf8Size(input.value)} B`);
const lineLabel = computed(() => `${input.value ? input.value.split('\n').length : 0} 行`);

const status = computed(() => {
  if (isEmpty.value) return { text: '空', class: '' };
  return parsed.value.ok ? { text: '有效', class: 'valid' } : { text: '错误', class: 'invalid' };
});

function transform(mode: 'format' | 'minify' | 'sort'): void {
  if (!parsed.value.ok) return;
  const base: JsonValue = mode === 'sort' ? sortJsonKeys(parsed.value.value) : parsed.value.value;
  input.value = mode === 'minify' ? JSON.stringify(base) : JSON.stringify(base, null, 2);
}

async function copyOutput(): Promise<void> {
  if (!parsed.value.ok) return;
  copied.value = await copyText(parsed.value.pretty);
  setTimeout(() => {
    copied.value = false;
  }, 1000);
}

function clear(): void {
  input.value = '';
}

input.value = JSON.stringify({
  device: 'STM32F407ZGT6',
  baud: 115200,
  channels: [
    { id: 1, name: 'UART1', pins: { tx: 'PA9', rx: 'PA10' } },
    { id: 2, name: 'CAN1', pins: { tx: 'PB9', rx: 'PB8' } },
  ],
  enabled: true,
});
</script>

<template>
  <div class="json-grid">
    <div class="json-col">
      <div class="card-head">
        <h2 class="card-title">源数据</h2>
      </div>
      <textarea v-model="input" class="json-area" spellcheck="false" placeholder='{"hello":"world"}' />
      <div class="json-foot">
        <span :class="status.class">{{ status.text }}</span>
        <span>{{ sizeLabel }}</span>
        <span>{{ lineLabel }}</span>
      </div>
    </div>

    <div class="json-col">
      <div class="card-head">
        <h2 class="card-title">结果</h2>
        <span class="json-tools">
          <button class="btn" type="button" :disabled="!parsed.ok" @click="transform('format')">格式化</button>
          <button class="btn" type="button" :disabled="!parsed.ok" @click="transform('minify')">压缩</button>
          <button class="btn" type="button" :disabled="!parsed.ok" @click="transform('sort')">排序</button>
          <button class="btn" type="button" :disabled="!parsed.ok" @click="copyOutput">
            {{ copied ? '已复制' : '复制' }}
          </button>
          <button class="btn" type="button" @click="clear">清空</button>
        </span>
      </div>

      <pre v-if="parsed.ok" class="json-output" v-html="outputHtml" />
      <pre v-else-if="isEmpty" class="json-output" />
      <div v-else class="json-output json-error-wrap">
        <div class="json-error">
          {{ parsed.message }}
          <template v-if="parsed.line">
            <br /><span class="loc">第 {{ parsed.line }} 行，第 {{ parsed.column }} 列</span>
          </template>
        </div>
      </div>

      <div class="json-foot">
        <span>类型 {{ stats?.type ?? '—' }}</span>
        <span>键 {{ stats?.keys ?? '—' }}</span>
        <span>深度 {{ stats?.depth ?? '—' }}</span>
        <span>节点 {{ stats?.nodes ?? '—' }}</span>
      </div>
    </div>
  </div>
</template>
