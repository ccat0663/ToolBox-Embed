<script setup lang="ts">
import { computed, ref } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import DataTextarea from '../../components/DataTextarea.vue';
import ToolCard from '../../components/ToolCard.vue';
import { formatByteSize, parseHexBytes, toHexBytes } from '../../core/bytes';
import {
  decodeUtf8,
  describeByte,
  isPrintableAsciiBytes,
  toDumpRows,
} from './ascii';

/** ASCII → HEX 的输入编码：ASCII 只取单字节，UTF-8 支持中文等。 */
type TextEncoding = 'ascii' | 'utf8';

/**
 * HEX → ASCII 的输出形式：
 * - text 按 UTF-8 解码整段
 * - ascii 逐字节取可打印字符，非可打印用 `.` 代替
 * - table 逐字节列出值、字符与助记符
 */
type HexOutput = 'text' | 'ascii' | 'table';

/* ── 方向：ASCII → HEX ────────────────────────────── */
const textInput = ref('Hello, ToolBox!');
const encoding = ref<TextEncoding>('utf8');

const hexResult = computed(() => {
  if (!textInput.value) return { text: '', error: '', byteCount: 0 };

  const encoder = new TextEncoder();
  const bytes = Array.from(encoder.encode(textInput.value));

  if (encoding.value === 'ascii') {
    const bad = bytes.find((byte) => byte > 0x7f);
    if (bad !== undefined) {
      return {
        text: '',
        error: `ASCII 模式不支持非 ASCII 字符（编码后出现 0x${bad.toString(16).toUpperCase()}），请改用 UTF-8`,
        byteCount: 0,
      };
    }
  }

  return { text: toHexBytes(bytes), error: '', byteCount: bytes.length };
});

/* ── 方向：HEX → ASCII ────────────────────────────── */
const hexInput = ref('48 65 6C 6C 6F');
const output = ref<HexOutput>('text');

const hexParsed = computed(() => {
  try {
    return { bytes: parseHexBytes(hexInput.value), error: '' };
  } catch (error) {
    return { bytes: [] as number[], error: (error as Error).message };
  }
});

const decoded = computed(() => decodeUtf8(hexParsed.value.bytes));

const textOutput = computed(() => {
  if (hexParsed.value.error) return '';

  if (output.value === 'ascii') {
    // 逐字节映射：可打印照抄，其余用 . 占位
    return hexParsed.value.bytes
      .map((byte) => (byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.'))
      .join('');
  }
  return decoded.value.text;
});

/** 表格模式的逐字节视图；数据量大时不渲染，避免卡顿。 */
const TABLE_LIMIT = 4096;

const tableRows = computed(() => {
  if (output.value !== 'table' || hexParsed.value.error) return [];
  return hexParsed.value.bytes.slice(0, TABLE_LIMIT).map((byte, index) => ({
    index: index.toString(10),
    hex: byte.toString(16).toUpperCase().padStart(2, '0'),
    dec: byte.toString(10),
    char: describeByte(byte),
  }));
});

const tableTruncated = computed(
  () => output.value === 'table' && hexParsed.value.bytes.length > TABLE_LIMIT,
);

/* ── hexdump 预览 ─────────────────────────────────── */
const DUMP_LIMIT = 16384;

const dumpRows = computed(() => toDumpRows(hexParsed.value.bytes.slice(0, DUMP_LIMIT)));
const dumpTruncated = computed(() => hexParsed.value.bytes.length > DUMP_LIMIT);

/* ── 统计 ─────────────────────────────────────────── */
const byteCountText = computed(() =>
  hexParsed.value.error ? '—' : `${formatByteSize(hexParsed.value.bytes.length)} · ${hexParsed.value.bytes.length} 字节`,
);

const utf8Valid = computed(() => !hexParsed.value.error && decoded.value.valid);

const printableHint = computed(() => {
  if (hexParsed.value.error || hexParsed.value.bytes.length === 0) return '';
  return isPrintableAsciiBytes(hexParsed.value.bytes) ? '全部为可打印 ASCII' : '含非可打印字节（控制字符或高位字节）';
});

function clearHexInput(): void {
  hexInput.value = '';
}

function clearTextInput(): void {
  textInput.value = '';
}

/** 点表格里的字节，追加到 HEX 输入，便于手工拼数据。 */
function appendByte(hex: string): void {
  hexInput.value = hexInput.value ? `${hexInput.value} ${hex}` : hex;
}
</script>

<template>
  <div>
    <ToolCard title="ASCII → HEX" note="文本编码为字节序列">
      <div class="field">
        <label class="field-label" for="ascii-text">文本</label>
        <DataTextarea
          id="ascii-text"
          v-model="textInput"
          mode="text"
          auto-grow
          placeholder="输入文本，支持多行"
        />
        <div class="row-tools">
          <label class="inline-field">
            <span>编码</span>
            <select v-model="encoding" class="select compact" aria-label="文本编码">
              <option value="utf8">UTF-8</option>
              <option value="ascii">ASCII（单字节）</option>
            </select>
          </label>
          <button class="btn" type="button" @click="clearTextInput">清空</button>
        </div>
        <p v-if="hexResult.error" class="error">{{ hexResult.error }}</p>
      </div>

      <div class="output-block">
        <div class="output-head">
          <span class="output-label">HEX</span>
          <span class="card-note">{{ hexResult.byteCount }} 字节</span>
          <CopyButton v-if="hexResult.text" :text="hexResult.text" />
        </div>
        <div class="hex-out" :class="{ empty: !hexResult.text }">{{ hexResult.text || '—' }}</div>
      </div>
    </ToolCard>

    <ToolCard title="HEX → ASCII" :note="byteCountText">
      <div class="field">
        <label class="field-label" for="ascii-hex">十六进制</label>
        <DataTextarea
          id="ascii-hex"
          v-model="hexInput"
          mode="hex"
          auto-grow
          :invalid="!!hexParsed.error"
          placeholder="输入或粘贴十六进制，自动按字节分组"
        />
        <div class="row-tools">
          <label class="inline-field">
            <span>输出</span>
            <select v-model="output" class="select compact" aria-label="输出形式">
              <option value="text">文本（UTF-8）</option>
              <option value="ascii">ASCII（逐字节）</option>
              <option value="table">字节表</option>
            </select>
          </label>
          <button class="btn" type="button" @click="clearHexInput">清空</button>
        </div>
        <p v-if="hexParsed.error" class="error">{{ hexParsed.error }}</p>
        <p v-else-if="printableHint" class="hint">{{ printableHint }}</p>
      </div>

      <div v-if="!hexParsed.error" class="output-block">
        <div class="output-head">
          <span class="output-label">结果</span>
          <span v-if="output === 'text'" class="card-note" :class="{ 'warn-note': !utf8Valid }">
            {{ utf8Valid ? 'UTF-8 合法' : '不是合法 UTF-8，已用替换字符显示' }}
          </span>
          <CopyButton v-if="output !== 'table' && textOutput" :text="textOutput" />
        </div>

        <div v-if="output !== 'table'" class="text-out">{{ textOutput || '—' }}</div>

        <div v-else class="byte-table-wrap">
          <table class="byte-table">
            <thead>
              <tr><th>#</th><th>HEX</th><th>DEC</th><th>字符</th><th /></tr>
            </thead>
            <tbody>
              <tr v-for="row in tableRows" :key="row.index">
                <td class="dim">{{ row.index }}</td>
                <td class="mono">{{ row.hex }}</td>
                <td class="mono">{{ row.dec }}</td>
                <td class="mono">{{ row.char }}</td>
                <td><button class="link-btn" type="button" @click="appendByte(row.hex)">追加</button></td>
              </tr>
            </tbody>
          </table>
          <p v-if="tableTruncated" class="hint">数据超过 {{ TABLE_LIMIT }} 字节，仅显示前 {{ TABLE_LIMIT }} 个。</p>
        </div>
      </div>

      <div v-if="dumpRows.length" class="output-block">
        <div class="output-head">
          <span class="output-label">字节视图</span>
          <span class="card-note">每行 16 字节</span>
        </div>
        <div class="dump">
          <div v-for="row in dumpRows" :key="row.offset" class="dump-line">
            <span class="dump-offset">{{ row.offset }}</span>
            <span class="dump-hex">{{ row.hex }}</span>
            <span class="dump-ascii">{{ row.ascii }}</span>
          </div>
        </div>
        <p v-if="dumpTruncated" class="hint">数据超过 {{ DUMP_LIMIT }} 字节，仅显示前 {{ DUMP_LIMIT }} 个。</p>
      </div>
    </ToolCard>
  </div>
</template>

<style scoped>
.row-tools {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 10px;
}

.inline-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}

.select.compact {
  width: auto;
  min-width: 120px;
  font-family: inherit;
  font-size: 12px;
  padding: 4px 6px;
}

.output-block {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border-soft);
}

.output-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 7px;
}

.output-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-strong);
}

.output-head .card-note {
  margin-left: auto;
}

.warn-note {
  color: var(--danger);
}

.hex-out {
  min-height: 132px;
  max-height: 300px;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--code-bg);
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-all;
  user-select: text;
}

.hex-out.empty {
  color: var(--faint);
}

.text-out {
  min-height: 132px;
  max-height: 300px;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--code-bg);
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
}

.byte-table-wrap {
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--code-bg);
}

.byte-table {
  width: 100%;
  border-collapse: collapse;
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 12px;
}

.byte-table th {
  position: sticky;
  top: 0;
  background: var(--panel-subtle);
  border-bottom: 1px solid var(--border-soft);
  padding: 5px 8px;
  text-align: left;
  font-weight: 600;
  color: var(--muted);
}

.byte-table td {
  padding: 3px 8px;
  border-bottom: 1px solid var(--border-soft);
}

.byte-table tr:last-child td {
  border-bottom: 0;
}

.byte-table td.dim {
  color: var(--faint);
}

.byte-table td.mono {
  white-space: pre;
}

.link-btn {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: 11.5px;
  cursor: pointer;
}

.link-btn:hover {
  text-decoration: underline;
}

.dump {
  max-height: 260px;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--code-bg);
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 11.5px;
  line-height: 1.65;
}

.dump-line {
  display: flex;
  gap: 12px;
  white-space: pre;
}

.dump-offset {
  flex: 0 0 auto;
  color: var(--faint);
}

.dump-hex {
  flex: 0 0 auto;
  color: var(--text);
}

.dump-ascii {
  flex: 0 0 auto;
  color: var(--muted);
}

@media (max-width: 720px) {
  .dump-ascii {
    display: none;
  }
}
</style>
