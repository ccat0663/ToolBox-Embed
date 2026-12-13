<script setup lang="ts">
import { computed, ref } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import DataTextarea from '../../components/DataTextarea.vue';
import ToolCard from '../../components/ToolCard.vue';
import { ECC_LEVELS, encodeQr, getByteCapacity, toSvg, toSvgPath, type EccLevel } from './qrcode';
import { describeError, saveFile } from '../../core/save-file';

/** 标准静区：码外留 4 个模块的空白，扫码器识别依赖它。 */
const MARGIN = 4;

/** 尺寸档位：单个模块的像素数，直接决定导出图片大小。 */
const SIZES = [
  { value: 4, label: '小' },
  { value: 8, label: '中' },
  { value: 12, label: '大' },
] as const;

const content = ref('');
/** 点过「生成二维码」后才显示结果，避免空输入时闪一个错误 */
const generated = ref(false);
const ecc = ref<EccLevel>('M');
const moduleSize = ref(8);

const encoded = computed(() => {
  if (!generated.value || content.value.length === 0) return { qr: null, error: '' };
  return encodeQr(content.value, { ecc: ecc.value });
});

const qr = computed(() => encoded.value.qr);
const error = computed(() => encoded.value.error);

const byteLength = computed(() => new TextEncoder().encode(content.value).length);

const totalModules = computed(() => (qr.value ? qr.value.size + MARGIN * 2 : 0));
const svgPath = computed(() => (qr.value ? toSvgPath(qr.value.modules, MARGIN) : ''));
const svgText = computed(() =>
  qr.value ? toSvg(qr.value, { moduleSize: moduleSize.value, margin: MARGIN }) : '',
);

const pixels = computed(() => totalModules.value * moduleSize.value);
const sizeNote = computed(() => `${pixels.value} × ${pixels.value} px`);

const eccNote = computed(() => {
  const level = ECC_LEVELS.find((item) => item.value === ecc.value);
  return level ? `${ecc.value} 级，可恢复${level.recover}` : ecc.value;
});

const capacityNote = computed(() => {
  if (!qr.value) return '';
  return `${qr.value.byteLength} / ${getByteCapacity(qr.value.version, qr.value.ecc)} 字节`;
});

const fileName = computed(() =>
  qr.value ? `qrcode-v${qr.value.version}-${qr.value.ecc}` : 'qrcode',
);

/**
 * 内容变化后结果自动跟随刷新：encodeQr 是纯计算，几毫秒内完成，
 * 不需要额外的「重新生成」提示。按钮主要用于首次生成与明确的操作起点。
 */
function generate(): void {
  generated.value = true;
}

function clear(): void {
  content.value = '';
  generated.value = false;
}

/* ── 导出 ─────────────────────────────────────────── */

const saving = ref(false);
const saveMessage = ref('');
const saveFailed = ref(false);

/** 保存后给出明确反馈：桌面版显示落盘路径，浏览器版提示去下载目录找。 */
function reportSaved(path: string): void {
  saveFailed.value = false;
  saveMessage.value = path ? `已保存：${path}` : '已开始下载，请在浏览器的下载目录查看。';
}

function reportError(message: string): void {
  saveFailed.value = true;
  saveMessage.value = message;
}

async function saveSvg(): Promise<void> {
  if (!qr.value || !svgText.value) return;
  saving.value = true;
  try {
    reportSaved(await saveFile(`${fileName.value}.svg`, svgText.value, 'image/svg+xml'));
  } catch (cause) {
    reportError(`保存失败：${describeError(cause)}`);
  } finally {
    saving.value = false;
  }
}

/** 用 Canvas 逐模块绘制 PNG；只在导出时执行，预览不经过位图。 */
async function savePng(): Promise<void> {
  const code = qr.value;
  if (!code) return;
  const scale = moduleSize.value;
  const side = (code.size + MARGIN * 2) * scale;

  saving.value = true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前环境不支持 Canvas');

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, side, side);
    context.fillStyle = '#000000';
    for (let y = 0; y < code.size; y++) {
      for (let x = 0; x < code.size; x++) {
        if (code.modules[y][x]) {
          context.fillRect((x + MARGIN) * scale, (y + MARGIN) * scale, scale, scale);
        }
      }
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG 编码失败');
    reportSaved(await saveFile(`${fileName.value}.png`, blob, 'image/png'));
  } catch (cause) {
    reportError(`保存失败：${describeError(cause)}`);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div @keydown.ctrl.enter.prevent="generate">
    <ToolCard title="内容" :note="content ? `${byteLength} 字节` : '空'">
      <div class="field">
        <label class="field-label" for="qr-content">文本（按 UTF-8 编码）</label>
        <DataTextarea
          id="qr-content"
          v-model="content"
          mode="text"
          auto-grow
          :invalid="!!error"
          placeholder="输入文本、链接或配网信息，支持中文与多行"
        />
        <p v-if="error" class="error">{{ error }}</p>
      </div>

      <div class="action-row">
        <button class="btn primary" type="button" @click="generate">生成二维码</button>
        <button class="btn" type="button" @click="clear">清空</button>
        <span class="hint-inline">Ctrl + Enter 也可生成</span>
      </div>

      <details class="advanced">
        <summary>高级设置</summary>
        <div class="advanced-grid">
          <div class="field">
            <label class="field-label" for="qr-ecc">纠错等级</label>
            <select id="qr-ecc" v-model="ecc" class="select">
              <option v-for="level in ECC_LEVELS" :key="level.value" :value="level.value">
                {{ level.value }}（可恢复{{ level.recover }}）
              </option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="qr-size">尺寸</label>
            <select id="qr-size" v-model.number="moduleSize" class="select">
              <option v-for="size in SIZES" :key="size.value" :value="size.value">
                {{ size.label }}（{{ size.value }} px / 模块）
              </option>
            </select>
          </div>
        </div>
        <p class="hint">纠错等级越高越抗污损，但能容纳的内容越少；日常使用 M 级即可。</p>
      </details>
    </ToolCard>

    <ToolCard title="二维码" :note="qr ? `版本 ${qr.version} · ${qr.size} × ${qr.size} 模块` : ''">
      <div v-if="qr" class="preview-wrap">
        <div class="preview-box">
          <svg
            :viewBox="`0 0 ${totalModules} ${totalModules}`"
            :width="totalModules"
            :height="totalModules"
            shape-rendering="crispEdges"
            role="img"
            aria-label="生成的二维码"
          >
            <rect :width="totalModules" :height="totalModules" fill="#ffffff" />
            <path :d="svgPath" fill="#000000" />
          </svg>
        </div>

        <div class="preview-info">
          <div class="rows">
            <div class="row">
              <span class="row-label">纠错等级</span>
              <span class="row-value">{{ eccNote }}</span>
            </div>
            <div class="row">
              <span class="row-label">导出尺寸</span>
              <span class="row-value">{{ sizeNote }}</span>
            </div>
            <div class="row">
              <span class="row-label">容量占用</span>
              <span class="row-value">{{ capacityNote }}</span>
            </div>
          </div>

          <div class="action-row">
            <button class="btn" type="button" :disabled="saving" @click="savePng">保存 PNG</button>
            <button class="btn" type="button" :disabled="saving" @click="saveSvg">保存 SVG</button>
            <span class="hint-inline">SVG 源码</span>
            <CopyButton :text="svgText" />
          </div>
          <p v-if="saveMessage" class="save-note" :class="{ failed: saveFailed }">{{ saveMessage }}</p>
        </div>
      </div>
      <p v-else class="hint">
        {{ error ? '内容无法生成二维码，请查看上方错误提示。' : generated ? '请输入内容后再生成。' : '输入内容后点击「生成二维码」。' }}
      </p>
    </ToolCard>
  </div>
</template>

<style scoped>
.action-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.hint-inline {
  font-size: 11.5px;
  color: var(--faint);
}

.save-note {
  margin: 8px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--success);
  word-break: break-all;
}

.save-note.failed {
  color: var(--danger);
}

.advanced {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border-soft);
}

.advanced summary {
  width: fit-content;
  font-size: 12px;
  color: var(--muted);
  cursor: pointer;
  user-select: none;
}

.advanced summary:hover {
  color: var(--text);
}

.advanced-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 14px;
  margin-top: 10px;
}

.preview-wrap {
  display: flex;
  gap: 20px;
  align-items: flex-start;
}

.preview-box {
  flex: 0 0 auto;
  width: 280px;
  max-width: 100%;
  padding: 10px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--code-bg);
}

.preview-box svg {
  display: block;
  width: 100%;
  height: auto;
}

.preview-info {
  flex: 1 1 auto;
  min-width: 0;
}

.preview-info .rows {
  border-top: 0;
}

@media (max-width: 900px) {
  .preview-wrap {
    flex-direction: column;
  }

  .preview-box {
    width: 240px;
  }
}
</style>
