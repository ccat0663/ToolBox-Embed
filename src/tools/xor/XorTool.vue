<script setup lang="ts">
import { computed, ref } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import DataModeSelect from '../../components/DataModeSelect.vue';
import DataTextarea from '../../components/DataTextarea.vue';
import ToolCard from '../../components/ToolCard.vue';
import { parseHexBytes, toHexByte, toHexBytes, type DataMode } from '../../core/bytes';
import { useByteSource } from '../../core/useByteSource';
import { xorAll, xorWithKey } from './xor';

// 嵌入式场景下十六进制字节是主要输入形式，默认即为 HEX 模式
const mode = ref<DataMode>('hex');
const input = ref('48 45 4C 4C 4F');
const keyInput = ref('AA 55');

const { parsed, byteLabel } = useByteSource(input, mode);

const value = computed(() => xorAll(parsed.value.bytes));
const valueHex = computed(() => `0x${toHexByte(value.value)}`);
const valueBin = computed(() => value.value.toString(2).padStart(8, '0'));

interface KeyResult {
  error: string;
  text: string;
}

const keyResult = computed<KeyResult>(() => {
  const raw = keyInput.value.trim();
  if (!raw) return { error: '', text: '—' };
  if (parsed.value.error) return { error: '', text: '—' };

  try {
    const key = parseHexBytes(raw);
    if (!key.length) return { error: '密钥解析为空', text: '—' };
    return { error: '', text: toHexBytes(xorWithKey(parsed.value.bytes, key)) || '—' };
  } catch (error) {
    return { error: (error as Error).message, text: '—' };
  }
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

    <ToolCard title="异或结果">
      <div class="big-row">
        <span class="big-value">{{ parsed.error ? '—' : valueHex }}</span>
        <CopyButton :text="parsed.error ? undefined : valueHex" />
      </div>
      <div class="rows">
        <div class="row">
          <span class="row-label">十进制</span>
          <span class="row-value">{{ parsed.error ? '—' : value }}</span>
          <CopyButton :text="parsed.error ? undefined : value" />
        </div>
        <div class="row">
          <span class="row-label">二进制</span>
          <span class="row-value">{{ parsed.error ? '—' : valueBin }}</span>
          <CopyButton :text="parsed.error ? undefined : valueBin" />
        </div>
        <div class="row">
          <span class="row-label">数据长度</span>
          <span class="row-value">{{ byteLabel }}</span>
          <span />
        </div>
      </div>
      <p class="hint">所有字节逐位异或，结果为一个字节。</p>
    </ToolCard>

    <ToolCard title="密钥循环异或" note="密钥为十六进制">
      <div class="field">
        <label class="field-label" for="xor-key">密钥</label>
        <div class="input-row">
          <input
            id="xor-key"
            v-model="keyInput"
            class="input"
            :class="{ invalid: keyResult.error }"
            spellcheck="false"
            autocomplete="off"
          />
          <button class="btn" type="button" @click="keyInput = ''">清空</button>
        </div>
        <p v-if="keyResult.error" class="error">{{ keyResult.error }}</p>
      </div>
      <div class="bytes-out">{{ keyResult.text }}</div>
    </ToolCard>
  </div>
</template>
