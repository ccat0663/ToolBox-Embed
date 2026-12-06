<script setup lang="ts">
import { computed, ref } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import ToolCard from '../../components/ToolCard.vue';
import { BASE_WIDTHS, convertBase, wordViews } from './base';

const BASE_OPTIONS = [
  { value: 2, label: '二进制' },
  { value: 8, label: '八进制' },
  { value: 10, label: '十进制' },
  { value: 16, label: '十六进制' },
];

const base = ref(10);
const input = ref('255');
/** 负数显示补码时使用的位宽，默认 32 位（嵌入式最常见）。 */
const twosWidth = ref<number>(32);

const result = computed(() => convertBase(input.value, base.value, twosWidth.value));
const conversion = computed(() => result.value.data);
const wordList = computed(() => (conversion.value ? wordViews(conversion.value.value) : null));

/** 负数才按补码显示，此时结果区不出现负号。 */
const isTwos = computed(() => Boolean(conversion.value?.negative));

function onBaseChange(event: Event): void {
  const nextBase = Number((event.target as HTMLSelectElement).value);
  // 切换进制时保留数值，避免用户重新输入；负数按绝对值转换后补回负号
  if (conversion.value) {
    const { value } = conversion.value;
    const magnitude = value < 0n ? -value : value;
    const sign = value < 0n ? '-' : '';
    input.value = sign + magnitude.toString(nextBase).toUpperCase();
  }
}

function clear(): void {
  input.value = '';
}

/** 位宽视图标题：负数显示的是补码，需要说清楚，否则 0xFF 容易被误读。 */
const wordNote = computed(() => {
  if (!conversion.value) return '超出位宽显示 —';
  return conversion.value.negative ? '负数按补码显示，范围为有符号区间' : '超出位宽显示 —';
});

/** 位宽标签：负数时用 INT（有符号）更准确。 */
function widthLabel(width: number): string {
  return conversion.value?.negative ? `INT${width}` : `UINT${width}`;
}
</script>

<template>
  <div>
    <ToolCard title="输入">
      <div class="field">
        <label class="field-label" for="base-input">输入数值</label>
        <div class="input-row">
          <select v-model.number="base" class="select base-select" @change="onBaseChange">
            <option v-for="option in BASE_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
          <input
            id="base-input"
            v-model="input"
            class="input"
            :class="{ invalid: result.error }"
            spellcheck="false"
            autocomplete="off"
          />
          <button class="btn" type="button" @click="clear">清空</button>
        </div>
        <p v-if="result.error" class="error">{{ result.error }}</p>
        <p class="hint">支持任意精度整数与负数；十六进制可带 0x 前缀，输入中的空格会被忽略。</p>
      </div>
    </ToolCard>

    <ToolCard title="转换结果" :note="conversion ? `${conversion.bitLength} 位 · ${conversion.byteLength} 字节` : ''">
      <div v-if="isTwos" class="width-row">
        <span class="width-label">补码位宽</span>
        <select v-model.number="twosWidth" class="select width-select" aria-label="补码位宽">
          <option v-for="width in BASE_WIDTHS" :key="width" :value="width">{{ width }} 位</option>
        </select>
        <span class="card-note">负数按无符号补码显示</span>
      </div>

      <div class="rows">
        <div class="row">
          <span class="row-label">二进制</span>
          <span class="row-value wrap">{{ conversion?.binaryGrouped ?? '—' }}</span>
          <CopyButton :text="conversion?.binary" />
        </div>
        <div class="row">
          <span class="row-label">八进制</span>
          <span class="row-value">{{ conversion?.octal ?? '—' }}</span>
          <CopyButton :text="conversion?.octal" />
        </div>
        <div class="row">
          <span class="row-label">十进制</span>
          <span class="row-value">{{ conversion?.decimal ?? '—' }}</span>
          <CopyButton :text="conversion?.decimal" />
        </div>
        <div class="row">
          <span class="row-label">十六进制</span>
          <span class="row-value">{{ conversion?.hex ?? '—' }}</span>
          <CopyButton :text="conversion?.hex" />
        </div>
      </div>
    </ToolCard>

    <ToolCard title="位宽视图" :note="wordNote">
      <div class="word-grid">
        <div v-for="word in wordList ?? []" :key="word.width" class="word">
          <span>{{ widthLabel(word.width) }}</span>
          <b :class="{ set: word.inRange }">{{ word.text }}</b>
        </div>
        <template v-if="!wordList">
          <div v-for="width in [8, 16, 32, 64]" :key="width" class="word">
            <span>UINT{{ width }}</span>
            <b>—</b>
          </div>
        </template>
      </div>
    </ToolCard>
  </div>
</template>

<style scoped>
.base-select {
  flex: 0 0 110px;
}

.width-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-soft);
}

.width-label {
  font-size: 12px;
  color: var(--muted);
}

.width-select {
  width: 96px;
  font-family: inherit;
}
</style>
