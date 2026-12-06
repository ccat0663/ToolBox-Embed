<script setup lang="ts">
import { computed, ref } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import DataModeSelect from '../../components/DataModeSelect.vue';
import DataTextarea from '../../components/DataTextarea.vue';
import ToolCard from '../../components/ToolCard.vue';
import {
  byteSwapHex,
  formatByteSize,
  hexPad,
  toHexBytes,
  type DataMode,
} from '../../core/bytes';
import { useByteSource } from '../../core/useByteSource';
import {
  CRC_PRESETS,
  CRC_WIDTHS,
  computeCrc,
  parseHexField,
  toHexField,
  validateCrcParams,
  type CrcParams,
} from './crc';

// 嵌入式场景下十六进制字节是主要输入形式，默认即为 HEX 模式
const mode = ref<DataMode>('hex');
// 示例用一条真实 Modbus 请求帧：从站 01、功能码 03、起始 0x0000、数量 0x000A
const input = ref('01 03 00 00 00 0A');

/* ── 文件输入 ──────────────────────────────────────── */
const fileInput = ref<HTMLInputElement | null>(null);
const fileBytes = ref<Uint8Array | null>(null);
const fileName = ref('');
const fileSize = ref(0);
const fileReading = ref(false);
const fileError = ref('');

async function onFileChange(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  // 允许下次重复选择同一个文件
  target.value = '';
  if (!file) return;

  fileName.value = file.name;
  fileSize.value = file.size;
  fileError.value = '';
  fileReading.value = true;

  try {
    const buffer = await file.arrayBuffer();
    fileBytes.value = new Uint8Array(buffer);
  } catch (error) {
    fileBytes.value = null;
    fileError.value = `读取文件失败：${(error as Error).message}`;
  } finally {
    fileReading.value = false;
  }
}

function clearFile(): void {
  fileBytes.value = null;
  fileName.value = '';
  fileSize.value = 0;
  fileError.value = '';
}

function onModeChange(next: DataMode): void {
  // 切走再切回文件模式时保留已读入的内容，不重复读取
  if (next !== 'file' && fileReading.value) fileReading.value = false;
}

/* ── 算法选择：预设或自定义参数 ─────────────────────── */
const CUSTOM_INDEX = -1;
/** 默认选中最常用的 CRC-16/MODBUS，而不是列表第一项。 */
const DEFAULT_PRESET_NAME = 'CRC-16/MODBUS';
const defaultPresetIndex = Math.max(
  0,
  CRC_PRESETS.findIndex((item) => item.name === DEFAULT_PRESET_NAME),
);
const presetIndex = ref(defaultPresetIndex);
const lastPresetIndex = ref(defaultPresetIndex);

const customWidth = ref<number>(16);
const customPoly = ref('0x8005');
const customInit = ref('0xFFFF');
const customXorout = ref('0x0000');
const customRefin = ref(true);
const customRefout = ref(true);

const isCustom = computed(() => presetIndex.value === CUSTOM_INDEX);
const preset = computed(() => CRC_PRESETS[presetIndex.value] ?? CRC_PRESETS[0]);

/** 预设按位宽分组，下拉里用 optgroup 展示，避免一长串平铺。 */
const presetGroups = computed(() => {
  const map = new Map<number, { index: number; name: string }[]>();
  CRC_PRESETS.forEach((item, index) => {
    const list = map.get(item.width) ?? [];
    list.push({ index, name: item.name });
    map.set(item.width, list);
  });
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([width, items]) => ({ width, items }));
});

/** 选定预设时把它的参数填进自定义字段，作为改动的起点。 */
function onPresetChange(): void {
  if (presetIndex.value !== CUSTOM_INDEX) {
    lastPresetIndex.value = presetIndex.value;
    return;
  }

  const base = CRC_PRESETS[lastPresetIndex.value] ?? CRC_PRESETS[0];
  customWidth.value = base.width;
  customPoly.value = toHexField(base.poly, base.width);
  customInit.value = toHexField(base.init, base.width);
  customXorout.value = toHexField(base.xorout, base.width);
  customRefin.value = base.refin;
  customRefout.value = base.refout;
}

/** 位宽变化时把仍能容纳的字段按新位宽重新补零，超范围的保留原样交给校验提示。 */
function onCustomWidthChange(): void {
  const width = customWidth.value;
  for (const field of [customPoly, customInit, customXorout]) {
    const parsed = parseHexField(field.value, width, '');
    if (parsed.value !== undefined) {
      field.value = toHexField(parsed.value, width);
    }
  }
}

/** 自定义参数解析与校验；预设模式下不带错误。 */
const customParsed = computed<{ params?: CrcParams; error?: string }>(() => {
  const width = customWidth.value;
  const poly = parseHexField(customPoly.value, width, '多项式');
  const init = parseHexField(customInit.value, width, '初值');
  const xorout = parseHexField(customXorout.value, width, 'XOROUT');

  const fieldError = poly.error ?? init.error ?? xorout.error;
  if (fieldError) return { error: fieldError };

  const params: CrcParams = {
    width,
    poly: poly.value ?? 0,
    init: init.value ?? 0,
    refin: customRefin.value,
    refout: customRefout.value,
    xorout: xorout.value ?? 0,
  };

  const invalid = validateCrcParams(params);
  return invalid ? { error: invalid } : { params };
});

const activeParams = computed<CrcParams | null>(() =>
  isCustom.value ? (customParsed.value.params ?? null) : preset.value,
);
const paramError = computed(() => (isCustom.value ? (customParsed.value.error ?? '') : ''));

/* ── 计算 ──────────────────────────────────────────── */
const { parsed, byteLabel } = useByteSource(input, mode);

/** 实际参与计算的字节；null 表示当前无可计算的数据（文件未选择）。 */
const sourceBytes = computed<ArrayLike<number> | null>(() => {
  if (mode.value === 'file') return fileBytes.value;
  if (parsed.value.error) return null;
  return parsed.value.bytes;
});

const sourceLabel = computed(() => {
  if (mode.value !== 'file') return byteLabel.value;
  if (fileReading.value) return '读取中…';
  if (!fileBytes.value) return '—';
  return `${formatByteSize(fileSize.value)} · ${fileBytes.value.length} 字节`;
});

/** 计算耗时超过这个字节数才提示，避免小文件也用 Web Worker 的复杂度。 */
const LARGE_FILE_WARNING_BYTES = 16 * 1024 * 1024;

const value = computed(() => {
  if (!activeParams.value || sourceBytes.value === null) return 0;
  return computeCrc(sourceBytes.value, activeParams.value);
});
const valueHex = computed(() =>
  activeParams.value ? hexPad(value.value, activeParams.value.width) : '',
);
const swapped = computed(() =>
  activeParams.value && activeParams.value.width > 8 ? byteSwapHex(valueHex.value) : '—',
);

/** 文件模式下把前若干字节显示出来，便于确认读取的是预期文件。 */
const filePreview = computed(() => {
  if (mode.value !== 'file' || !fileBytes.value || fileBytes.value.length === 0) return '';
  const head = Array.from(fileBytes.value.subarray(0, 32));
  const text = toHexBytes(head);
  return fileBytes.value.length > 32 ? `${text} …` : text;
});

const showLargeFileHint = computed(
  () => mode.value === 'file' && fileSize.value > LARGE_FILE_WARNING_BYTES,
);

const hasResult = computed(
  () =>
    !paramError.value &&
    activeParams.value !== null &&
    sourceBytes.value !== null &&
    sourceBytes.value.length > 0,
);
const displayValue = computed(() => (hasResult.value ? `0x${valueHex.value}` : '—'));

/** 位宽不是 8 的倍数时，hexPad 已按位宽补齐，这里只做展示。 */
const widthLabel = computed(() =>
  activeParams.value ? `${activeParams.value.width} 位` : '—',
);

/** 活动参数的只读摘要，仅预设模式下展示。 */
const presetSummary = computed(() => {
  const p = preset.value;
  return (
    `${p.width} 位 · 多项式 0x${hexPad(p.poly, p.width)} · 初值 0x${hexPad(p.init, p.width)} · ` +
    `REFIN ${p.refin} · REFOUT ${p.refout} · XOROUT 0x${hexPad(p.xorout, p.width)}`
  );
});
</script>

<template>
  <div>
    <ToolCard title="数据">
      <template #note>
        <DataModeSelect v-model="mode" allow-file @update:model-value="onModeChange" />
      </template>

      <div v-if="mode === 'file'" class="field">
        <input ref="fileInput" class="file-native" type="file" @change="onFileChange" />
        <div class="input-row">
          <button class="btn" type="button" :disabled="fileReading" @click="fileInput?.click()">
            {{ fileReading ? '读取中…' : '选择文件…' }}
          </button>
          <span class="file-name" :title="fileName">{{ fileName || '未选择文件' }}</span>
          <button v-if="fileBytes" class="btn" type="button" @click="clearFile">清除</button>
        </div>
        <p v-if="fileError" class="error">{{ fileError }}</p>
        <p class="hint">{{ sourceLabel }}</p>
        <div v-if="filePreview" class="file-preview">{{ filePreview }}</div>
        <p v-if="showLargeFileHint" class="hint">
          文件较大，计算会占用主线程数秒，请稍候。
        </p>
      </div>

      <div v-else class="field">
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

    <ToolCard title="算法">
      <template #note>
        <select
          v-model.number="presetIndex"
          class="select preset-select"
          :aria-label="`CRC 算法，共 ${CRC_PRESETS.length} 个预设`"
          @change="onPresetChange"
        >
          <optgroup v-for="group in presetGroups" :key="group.width" :label="`${group.width} 位`">
            <option v-for="item in group.items" :key="item.index" :value="item.index">
              {{ item.name }}
            </option>
          </optgroup>
          <option :value="CUSTOM_INDEX">自定义参数…</option>
        </select>
      </template>

      <p v-if="!isCustom" class="param-line preset-summary">{{ presetSummary }}</p>

      <div v-else>
        <div class="param-grid">
          <div class="param-field">
            <label class="field-label" for="crc-width">宽度</label>
            <select
              id="crc-width"
              v-model.number="customWidth"
              class="select"
              @change="onCustomWidthChange"
            >
              <option v-for="width in CRC_WIDTHS" :key="width" :value="width">{{ width }} 位</option>
            </select>
          </div>
          <div class="param-field">
            <label class="field-label" for="crc-poly">多项式</label>
            <input
              id="crc-poly"
              v-model="customPoly"
              class="input"
              spellcheck="false"
              autocomplete="off"
              placeholder="0x8005"
            />
          </div>
          <div class="param-field">
            <label class="field-label" for="crc-init">初值</label>
            <input
              id="crc-init"
              v-model="customInit"
              class="input"
              spellcheck="false"
              autocomplete="off"
              placeholder="0xFFFF"
            />
          </div>
          <div class="param-field">
            <label class="field-label" for="crc-xorout">XOROUT</label>
            <input
              id="crc-xorout"
              v-model="customXorout"
              class="input"
              spellcheck="false"
              autocomplete="off"
              placeholder="0x0000"
            />
          </div>
        </div>

        <div class="check-row">
          <label class="check"><input v-model="customRefin" type="checkbox" /> REFIN（输入按字节反转）</label>
          <label class="check"><input v-model="customRefout" type="checkbox" /> REFOUT（结果按位反转）</label>
        </div>

        <p v-if="paramError" class="error">{{ paramError }}</p>
        <p class="hint">十六进制输入，可带 0x 前缀；参数语义按 Rocksoft 模型。</p>
      </div>
    </ToolCard>

    <ToolCard title="校验结果" :note="widthLabel">
      <div class="big-row">
        <span class="big-value">{{ displayValue }}</span>
        <CopyButton v-if="hasResult" :text="displayValue" />
      </div>

      <div class="rows">
        <div class="row">
          <span class="row-label">十进制</span>
          <span class="row-value">{{ hasResult ? value : '—' }}</span>
          <CopyButton v-if="hasResult" :text="value" />
        </div>
        <div class="row">
          <span class="row-label">字节序反转</span>
          <span class="row-value wrap">{{ hasResult ? swapped : '—' }}</span>
          <CopyButton v-if="hasResult && swapped !== '—'" :text="swapped" />
        </div>
      </div>
      <p v-if="hasResult && activeParams && activeParams.width < 8" class="hint">
        位宽不足 8 位，字节序反转不适用；结果按 {{ activeParams.width }} 位显示。
      </p>
    </ToolCard>
  </div>
</template>

<style scoped>
.preset-select {
  width: 210px;
}

.preset-summary {
  margin-top: 0;
}

.param-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.param-field {
  min-width: 0;
}

.check-row {
  display: flex;
  gap: 20px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text);
  cursor: pointer;
}

.check input {
  margin: 0;
  cursor: pointer;
}

/* 原生 file 控件样式无法统一，隐藏后由「选择文件…」按钮触发 */
.file-native {
  display: none;
}

.file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-preview {
  margin-top: 8px;
  padding: 7px 9px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--code-bg);
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted);
  word-break: break-all;
}

@media (max-width: 900px) {
  .param-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 620px) {
  .param-grid {
    grid-template-columns: 1fr;
  }
}
</style>
