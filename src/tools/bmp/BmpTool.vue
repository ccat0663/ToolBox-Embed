<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import ToolCard from '../../components/ToolCard.vue';
import { formatByteSize } from '../../core/bytes';
import { describeError, isDesktop, saveFile } from '../../core/save-file';
import {
  ACCEPT_ATTRIBUTE,
  decodeImageFile,
  mimeOf,
  type RgbaImage,
} from '../../core/image';
import { checkDir, listImages, openFolder, pickFolder, readImage, saveToDir } from '../../core/files';
import { loadFolderMemory, saveFolderMemory } from '../../core/folder-memory';
import {
  decodeBmp,
  defaultBitsFor,
  defaultBmpOptions,
  depthsFor,
  encodeBmp,
  parseHexColor,
  PIXEL_FORMATS,
  validateImageSize,
  type BitDepth,
  type BmpInfo,
  type PixelFormat,
} from './bmp';
import {
  createResults,
  outputNameFor,
  patchResult,
  summarize,
  type BatchResult,
} from './batch';

/* ── 模式 ─────────────────────────────────────────── */
type Mode = 'single' | 'batch';
const mode = ref<Mode>('single');
// 批量只走桌面端：浏览器没有文件夹选择与静默写入能力
const desktop = isDesktop();

/* ── 输出设置（两种模式共用） ──────────────────────── */
const format = ref<PixelFormat>('rgb565-56');
const bits = ref<BitDepth>(defaultBitsFor('rgb565-56'));
const backgroundHex = ref('#000000');
const alphaThreshold = ref(128);
const preserveAlpha = ref(true);

const backgroundColor = computed(() => parseHexColor(backgroundHex.value));
const backgroundInvalid = computed(() => backgroundColor.value === null);

const formatNote = computed(
  () => PIXEL_FORMATS.find((item) => item.value === format.value)?.note ?? '',
);

/** 位深下拉只列出当前格式支持的档位。 */
const availableDepths = computed(() => depthsFor(format.value));

/** 切换格式：当前位深不被新格式支持时回落到该格式的默认位深。 */
watch(format, (next) => {
  const allowed = depthsFor(next);
  if (!allowed.includes(bits.value)) bits.value = defaultBitsFor(next);
});

/** 背景色只对「会把透明像素合成掉」的格式有意义。 */
const usesBackground = computed(
  () => format.value !== 'argb1555' && !(format.value === 'argb8888' && preserveAlpha.value),
);

/** 位深下拉里给 RGB888 的两档补充区别说明，其余档位不需要。 */
function depthChoiceHint(depth: BitDepth): string {
  if (format.value !== 'rgb888') return '';
  return depth === 24 ? '（BGR）' : '（BGRX，第 4 字节为 0）';
}

function currentOptions() {
  return {
    ...defaultBmpOptions(),
    format: format.value,
    bits: bits.value,
    background: backgroundColor.value ?? [0, 0, 0],
    alphaThreshold: alphaThreshold.value,
    preserveAlpha: preserveAlpha.value,
  };
}

/* ── 单文件：读取图片 ─────────────────────────────── */
const image = ref<RgbaImage | null>(null);
const sourceName = ref('');
const sourceBytes = ref(0);
const reading = ref(false);
const readError = ref('');
const dragging = ref(false);

async function loadImageFile(file: File): Promise<void> {
  readError.value = '';
  reading.value = true;
  preview.value = null;
  previewError.value = '';
  sourceName.value = file.name;
  sourceBytes.value = file.size;
  try {
    const decoded = await decodeImageFile(file.name, file);
    const sizeError = validateImageSize(decoded.width, decoded.height);
    if (sizeError) {
      image.value = null;
      readError.value = sizeError;
      return;
    }
    image.value = decoded;
  } catch (error) {
    image.value = null;
    readError.value = describeError(error);
  } finally {
    reading.value = false;
  }
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // 允许再次选择同一个文件
  input.value = '';
  if (file) await loadImageFile(file);
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (file) void loadImageFile(file);
}

function clearImage(): void {
  image.value = null;
  sourceName.value = '';
  sourceBytes.value = 0;
  readError.value = '';
  preview.value = null;
}

/* ── 单文件：编码与预览 ───────────────────────────── */
interface Preview {
  bytes: Uint8Array;
  info: BmpInfo;
  ms: number;
}

const preview = ref<Preview | null>(null);
const previewError = ref('');
const previewCanvas = ref<HTMLCanvasElement | null>(null);

/** 画布最大边长：够看清细节，又不会让每次重绘都卡住。 */
const PREVIEW_LIMIT = 384;

let previewTimer: number | undefined;

/** 预览用同一套编码结果回读，做到「所见即所存」。 */
function runPreview(): void {
  const source = image.value;
  if (!source) {
    preview.value = null;
    previewError.value = '';
    return;
  }

  const started = performance.now();
  const result = encodeBmp(source.data, source.width, source.height, currentOptions());
  if (result.error || !result.info) {
    preview.value = null;
    previewError.value = result.error || '编码失败';
    return;
  }

  previewError.value = '';
  preview.value = {
    bytes: result.bytes,
    info: result.info,
    ms: Math.max(0, Math.round(performance.now() - started)),
  };
  // 预览卡片是 v-if 渲染的，首次生成时 canvas 还不存在，等 DOM 更新后再画
  void nextTick(() => drawPreview(result.bytes));
}

function schedulePreview(): void {
  if (previewTimer !== undefined) window.clearTimeout(previewTimer);
  // 改参数时快速重绘会卡住大图，留一点空闲再算
  previewTimer = window.setTimeout(runPreview, 120);
}

function drawPreview(bytes: Uint8Array): void {
  const canvas = previewCanvas.value;
  if (!canvas) return;

  const decoded = decodeBmp(bytes);
  if (decoded.error) return;

  const { width, height, rgba, hasAlpha } = decoded;
  const maxSide = Math.max(width, height);
  // 小图放大显示便于观察像素块，大图缩小显示
  const scale =
    maxSide <= PREVIEW_LIMIT
      ? Math.max(1, Math.floor(PREVIEW_LIMIT / maxSide))
      : PREVIEW_LIMIT / maxSide;
  const displayWidth = Math.max(1, Math.round(width * scale));
  const displayHeight = Math.max(1, Math.round(height * scale));

  canvas.width = displayWidth;
  canvas.height = displayHeight;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.imageSmoothingEnabled = scale < 1;

  // 带 alpha 的格式铺棋盘格，透明区域一眼可见
  if (hasAlpha) {
    const tile = 8;
    for (let y = 0; y < displayHeight; y += tile) {
      for (let x = 0; x < displayWidth; x += tile) {
        const even = (Math.floor(x / tile) + Math.floor(y / tile)) % 2 === 0;
        context.fillStyle = even ? '#d8d8d8' : '#f4f4f4';
        context.fillRect(x, y, tile, tile);
      }
    }
  }

  const imageData = new ImageData(rgba, width, height);
  if (displayWidth === width && displayHeight === height) {
    context.putImageData(imageData, 0, 0);
  } else {
    const scratch = document.createElement('canvas');
    scratch.width = width;
    scratch.height = height;
    scratch.getContext('2d')?.putImageData(imageData, 0, 0);
    context.drawImage(scratch, 0, 0, displayWidth, displayHeight);
  }
}

watch(
  [image, format, bits, backgroundHex, alphaThreshold, preserveAlpha],
  () => {
    schedulePreview();
  },
  { flush: 'post' },
);

onBeforeUnmount(() => {
  if (previewTimer !== undefined) window.clearTimeout(previewTimer);
});

/* ── 单文件：保存 ─────────────────────────────────── */
const saving = ref(false);
const saveMessage = ref('');
const saveFailed = ref(false);

function reportSaved(path: string): void {
  saveFailed.value = false;
  saveMessage.value = path ? `已保存：${path}` : '已开始下载，请在浏览器的下载目录查看。';
}

function reportSaveError(message: string): void {
  saveFailed.value = true;
  saveMessage.value = message;
}

/** 保存时重新编码，保证与当前参数完全一致（预览可能还在防抖等待中）。 */
async function saveBmp(): Promise<void> {
  const source = image.value;
  if (!source) return;

  saving.value = true;
  try {
    const result = encodeBmp(source.data, source.width, source.height, currentOptions());
    if (result.error) throw new Error(result.error);

    const dot = sourceName.value.lastIndexOf('.');
    const stem = dot > 0 ? sourceName.value.slice(0, dot) : sourceName.value || 'image';
    const path = await saveFile(`${stem}.bmp`, result.bytes, 'image/bmp');
    reportSaved(path);
  } catch (error) {
    reportSaveError(`保存失败：${describeError(error)}`);
  } finally {
    saving.value = false;
  }
}

/* ── 批量：目录与文件列表 ─────────────────────────── */
// 两个目录取上次记住的值，仅是界面偏好（localStorage），不落配置文件
const remembered = loadFolderMemory();
const sourceDir = ref(remembered.source);
const outputDir = ref(remembered.output);
const fileNames = ref<string[]>([]);
const results = ref<BatchResult[]>([]);
const scanning = ref(false);
const batchError = ref('');
const running = ref(false);
const cancelRequested = ref(false);
const openFailed = ref('');
const batchMessage = ref('');
const batchFailed = ref(false);

const progress = computed(() => {
  const list = results.value;
  if (list.length === 0) return { done: 0, total: 0, percent: 0 };
  const done = list.filter(
    (item) => item.status === 'success' || item.status === 'failed',
  ).length;
  return { done, total: list.length, percent: Math.round((done / list.length) * 100) };
});

const summary = computed(() => summarize(results.value));

/**
 * 校验并应用记住的目录。
 *
 * 上次选过的目录可能已被删除、改名，或所在的移动盘已拔出；这种路径要直接从
 * 记忆里抹掉，否则界面会显示一个点进去就报错的目录。
 */
const staleNote = ref('');

async function restoreRememberedFolders(): Promise<void> {
  if (!desktop) return;
  const stale: string[] = [];

  if (sourceDir.value) {
    if (await checkDir(sourceDir.value)) {
      await scanSource();
    } else {
      stale.push('源文件夹');
      sourceDir.value = '';
    }
  }
  if (outputDir.value && !(await checkDir(outputDir.value))) {
    stale.push('输出文件夹');
    outputDir.value = '';
  }

  if (stale.length > 0) {
    saveFolderMemory({ source: sourceDir.value, output: outputDir.value });
    staleNote.value = `上次选择的${stale.join('、')}已不存在，已清空，请重新选择。`;
  }
}

// 工具首次加载时校验记忆路径（组件加载后立即执行，不必等切到批量模式）
void restoreRememberedFolders();

async function chooseFolder(target: 'source' | 'output'): Promise<void> {
  batchError.value = '';
  openFailed.value = '';
  staleNote.value = '';
  try {
    // 打开位置优先用界面上当前的值（可能是刚清空的空串），为空再回落到该边
    // 自己的记忆。两个边各用各的记忆，绝不会串到另一边去。
    const current = target === 'source' ? sourceDir.value : outputDir.value;
    const remembered = loadFolderMemory();
    const initial = current || (target === 'source' ? remembered.source : remembered.output);
    const dir = await pickFolder(
      target === 'source' ? '选择源文件夹' : '选择输出文件夹',
      initial,
    );
    if (!dir) return;
    if (target === 'source') {
      sourceDir.value = dir;
      saveFolderMemory({ source: dir });
      await scanSource();
    } else {
      outputDir.value = dir;
      saveFolderMemory({ output: dir });
    }
  } catch (error) {
    batchError.value = describeError(error);
  }
}

async function scanSource(): Promise<void> {
  if (!sourceDir.value) return;
  scanning.value = true;
  batchError.value = '';
  try {
    fileNames.value = await listImages(sourceDir.value);
    results.value = createResults(fileNames.value);
    batchMessage.value = '';
  } catch (error) {
    fileNames.value = [];
    results.value = [];
    batchError.value = describeError(error);
  } finally {
    scanning.value = false;
  }
}

/**
 * 清空批量模式的当前状态：两个目录、文件列表、逐行结果与各类提示。
 *
 * 只清界面，**不动记忆**：下次点「选择…」仍然定位到上次选过的目录。
 * 需要连记忆一起清掉的情况只有「记忆里的目录已失效」，那由
 * `restoreRememberedFolders()` 处理。
 */
function clearBatch(): void {
  if (running.value) return;
  sourceDir.value = '';
  outputDir.value = '';
  fileNames.value = [];
  results.value = [];
  batchError.value = '';
  openFailed.value = '';
  batchMessage.value = '';
  batchFailed.value = false;
  cancelRequested.value = false;
  staleNote.value = '';
}

// 切到批量模式时，若记住的源目录还在但还没扫描过，补扫一次
watch(mode, (next) => {
  if (next === 'batch' && sourceDir.value && fileNames.value.length === 0 && !scanning.value) {
    void scanSource();
  }
});

function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  return cut >= 0 ? path.slice(cut + 1) : path;
}

async function startBatch(): Promise<void> {
  if (!desktop || running.value || results.value.length === 0 || !outputDir.value) return;

  batchError.value = '';
  // 目录可能在界面上停留期间被删掉/拔盘，开跑前再确认一次，避免每张都失败
  if (!(await checkDir(sourceDir.value))) {
    batchError.value = '源文件夹已不存在，请重新选择。';
    return;
  }
  if (!(await checkDir(outputDir.value))) {
    batchError.value = '输出文件夹已不存在，请重新选择。';
    return;
  }

  running.value = true;
  cancelRequested.value = false;
  batchMessage.value = '';
  batchFailed.value = false;
  openFailed.value = '';
  results.value = createResults(fileNames.value);

  const options = currentOptions();

  for (let index = 0; index < fileNames.value.length; index++) {
    if (cancelRequested.value) break;

    const name = fileNames.value[index];
    results.value = patchResult(results.value, index, { status: 'running' });

    try {
      const bytes = await readImage(sourceDir.value, name);
      if (bytes.length === 0) throw new Error('文件为空');

      const decoded = await decodeImageFile(name, new Blob([bytes], { type: mimeOf(name) }));
      const sizeError = validateImageSize(decoded.width, decoded.height);
      if (sizeError) throw new Error(sizeError);

      const encoded = encodeBmp(decoded.data, decoded.width, decoded.height, options);
      if (encoded.error) throw new Error(encoded.error);

      const savedPath = await saveToDir(outputDir.value, outputNameFor(name), encoded.bytes);
      results.value = patchResult(results.value, index, {
        status: 'success',
        outputName: baseName(savedPath),
        outputBytes: encoded.bytes.length,
        sourceBytes: bytes.length,
        error: '',
      });
    } catch (error) {
      results.value = patchResult(results.value, index, {
        status: 'failed',
        error: describeError(error),
      });
    }

    // 让出主线程，进度条与列表能及时刷新
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  running.value = false;
  if (cancelRequested.value) {
    batchMessage.value = `已取消：完成 ${progress.value.done} / ${progress.value.total}，其余文件未处理。`;
  } else {
    batchMessage.value = `转换完成：成功 ${summary.value.success}，失败 ${summary.value.failed}。`;
    batchFailed.value = summary.value.failed > 0;
  }
}

function cancelBatch(): void {
  cancelRequested.value = true;
}

async function revealOutput(): Promise<void> {
  openFailed.value = '';
  try {
    await openFolder(outputDir.value);
  } catch (error) {
    openFailed.value = describeError(error);
  }
}

/* ── 展示辅助 ─────────────────────────────────────── */
const sizeNote = computed(() => {
  const source = image.value;
  return source ? `${source.width} × ${source.height}` : '—';
});

const previewSizeNote = computed(() => {
  const info = preview.value?.info;
  return info ? `${info.width} × ${info.height} · ${formatByteSize(info.byteLength)}` : '—';
});

const maskNote = computed(() => {
  const masks = preview.value?.info.masks;
  if (!masks) return '—';
  // BI_RGB 的 16 位格式不写掩码，显示一串 0 会让人以为坏了
  if (masks.every((mask) => mask === 0)) return 'BI_RGB（不写掩码）';
  return masks
    .map((mask) => mask.toString(16).padStart(8, '0').toUpperCase())
    .join(' / ');
});

const strideNote = computed(() => {
  const info = preview.value?.info;
  if (!info) return '—';
  const palette = info.paletteBytes ? ` · 调色板 ${info.paletteBytes} 字节` : '';
  return `${info.stride} 字节/行 · 像素偏移 ${info.pixelOffset}${palette}`;
});
</script>

<template>
  <div>
    <div class="mode-switch">
      <button
        type="button"
        class="mode-btn"
        :class="{ active: mode === 'single' }"
        @click="mode = 'single'"
      >
        单张转换
      </button>
      <button
        type="button"
        class="mode-btn"
        :class="{ active: mode === 'batch' }"
        :disabled="!desktop"
        :title="desktop ? '' : '批量转换需要在桌面应用中运行'"
        @click="mode = 'batch'"
      >
        文件夹批量
      </button>
      <span v-if="!desktop" class="hint-inline">批量转换需桌面版</span>
    </div>

    <ToolCard title="输出设置" :note="formatNote">
      <div class="settings-grid">
        <div class="field">
          <label class="field-label" for="bmp-format">像素格式</label>
          <select id="bmp-format" v-model="format" class="select">
            <option v-for="item in PIXEL_FORMATS" :key="item.value" :value="item.value">
              {{ item.label }}
            </option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="bmp-bits">位深</label>
          <select id="bmp-bits" v-model.number="bits" class="select">
            <option v-for="depth in availableDepths" :key="depth" :value="depth">
              {{ depth }} 位{{ depthChoiceHint(depth) }}
            </option>
          </select>
        </div>

        <div v-if="usesBackground" class="field">
          <label class="field-label" for="bmp-bg">背景色（透明像素合成到此色）</label>
          <div class="color-row">
            <input
              id="bmp-bg"
              v-model="backgroundHex"
              class="input color-text"
              :class="{ invalid: backgroundInvalid }"
              type="text"
              spellcheck="false"
              maxlength="7"
            />
            <input v-model="backgroundHex" class="color-picker" type="color" aria-label="选择背景色" />
          </div>
          <p v-if="backgroundInvalid" class="error">请输入 #RRGGBB 形式的颜色</p>
        </div>

        <div v-if="format === 'argb1555'" class="field">
          <label class="field-label" for="bmp-alpha">Alpha 阈值（≥ 该值视为不透明）</label>
          <input
            id="bmp-alpha"
            v-model.number="alphaThreshold"
            class="input"
            type="number"
            min="0"
            max="255"
          />
        </div>

        <div v-if="format === 'argb8888'" class="field checkbox-field">
          <label class="checkbox-line">
            <input v-model="preserveAlpha" type="checkbox" />
            <span>保留 Alpha 通道</span>
          </label>
          <p class="hint">关闭后把透明像素合成到背景色，alpha 一律写 255。</p>
        </div>
      </div>
      <p class="hint">
        格式决定颜色布局与头写法，位深决定每像素字节数。RGB888 可选 24 位（BGR）或
        32 位（BGRX，第 4 字节固定 0）；8 位格式带 256 色调色板，像素偏移 1078。
      </p>
    </ToolCard>

    <!-- 单张转换 -->
    <template v-if="mode === 'single'">
      <ToolCard title="选择图片" :note="sourceName || 'PNG / JPG / JPEG / BMP'">
        <label
          class="drop-zone"
          :class="{ dragging }"
          @dragover.prevent="dragging = true"
          @dragleave.prevent="dragging = false"
          @drop.prevent="onDrop"
        >
          <input
            class="file-input"
            type="file"
            :accept="ACCEPT_ATTRIBUTE"
            @change="onFileChange"
          />
          <span class="drop-title">{{ reading ? '正在读取…' : '点击选择图片，或把图片拖到这里' }}</span>
          <span class="drop-hint">PNG / JPG / JPEG / BMP，不做缩放，源图尺寸即输出尺寸</span>
        </label>

        <div v-if="image" class="rows summary-rows">
          <div class="row">
            <span class="row-label">文件</span>
            <span class="row-value wrap">{{ sourceName }}</span>
          </div>
          <div class="row">
            <span class="row-label">尺寸 / 大小</span>
            <span class="row-value">{{ sizeNote }} · {{ formatByteSize(sourceBytes) }}</span>
          </div>
        </div>

        <div class="action-row">
          <button v-if="image" class="btn" type="button" @click="clearImage">清空</button>
          <span v-if="reading" class="hint-inline">解码中…</span>
        </div>
        <p v-if="readError" class="error">{{ readError }}</p>
      </ToolCard>

      <ToolCard title="预览" :note="previewSizeNote">
        <div v-if="image && preview" class="preview-wrap">
          <div class="preview-box">
            <canvas ref="previewCanvas" class="preview-canvas" />
          </div>
          <div class="preview-info">
            <div class="rows">
              <div class="row">
                <span class="row-label">文件大小</span>
                <span class="row-value">{{ formatByteSize(preview.bytes.length) }}</span>
              </div>
              <div class="row">
                <span class="row-label">位深 / 掩码</span>
                <span class="row-value wrap">{{ preview.info.bitsPerPixel }} 位 · {{ maskNote }}</span>
              </div>
              <div class="row">
                <span class="row-label">行跨度</span>
                <span class="row-value wrap">{{ strideNote }}</span>
              </div>
              <div class="row">
                <span class="row-label">编码耗时</span>
                <span class="row-value">{{ preview.ms }} ms</span>
              </div>
            </div>

            <div class="action-row">
              <button class="btn primary" type="button" :disabled="saving" @click="saveBmp">
                保存 BMP
              </button>
              <span class="hint-inline">预览由生成的文件回读而来</span>
            </div>
            <p v-if="saveMessage" class="save-note" :class="{ failed: saveFailed }">
              {{ saveMessage }}
            </p>
          </div>
        </div>
        <p v-else-if="previewError" class="error">{{ previewError }}</p>
        <p v-else class="hint">
          {{ image ? '正在生成预览…' : '选择一张图片后，这里会显示最终 BMP 的样子。' }}
        </p>
      </ToolCard>
    </template>

    <!-- 文件夹批量 -->
    <template v-else>
      <ToolCard title="文件夹" note="只处理顶层文件，不递归">
        <!-- 两行共用一个网格：输入框、两个按钮各占一列，行与行之间自然对齐 -->
        <div class="folder-grid">
          <div class="field">
            <label class="field-label">源文件夹</label>
            <input class="input" type="text" :value="sourceDir" readonly placeholder="尚未选择" />
            <button class="btn" type="button" :disabled="scanning || running" @click="chooseFolder('source')">
              选择…
            </button>
            <button
              class="btn"
              type="button"
              :disabled="scanning || running || !sourceDir"
              @click="scanSource"
            >
              重新扫描
            </button>
          </div>

          <div class="field">
            <label class="field-label">输出文件夹</label>
            <input class="input" type="text" :value="outputDir" readonly placeholder="尚未选择" />
            <button class="btn" type="button" :disabled="running" @click="chooseFolder('output')">
              选择…
            </button>
            <button
              class="btn"
              type="button"
              :disabled="!outputDir"
              @click="revealOutput"
            >
              打开
            </button>
          </div>
        </div>

        <p v-if="batchError" class="error">{{ batchError }}</p>
        <p v-if="openFailed" class="error">{{ openFailed }}</p>
        <p v-if="staleNote" class="stale-note">{{ staleNote }}</p>
        <div class="folder-footer">
          <p class="hint">
            重名文件自动追加 (1)、(2)…；单张失败不影响后续文件；源图不缩放。
          </p>
          <button
            class="btn"
            type="button"
            :disabled="running || scanning || (!sourceDir && !outputDir && results.length === 0)"
            @click="clearBatch"
          >
            清空
          </button>
        </div>
      </ToolCard>

      <ToolCard title="文件列表" :note="`${fileNames.length} 个图片`">
        <div v-if="results.length" class="batch-table-wrap">
          <table class="batch-table">
            <thead>
              <tr>
                <th>文件</th>
                <th>源大小</th>
                <th>输出</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in results" :key="item.name">
                <td class="name-cell">{{ item.name }}</td>
                <td class="num-cell">{{ item.sourceBytes ? formatByteSize(item.sourceBytes) : '—' }}</td>
                <td class="num-cell">{{ item.status === 'success' ? formatByteSize(item.outputBytes) : '—' }}</td>
                <td class="status-cell" :class="item.status">
                  <template v-if="item.status === 'pending'">待处理</template>
                  <template v-else-if="item.status === 'running'">转换中…</template>
                  <template v-else-if="item.status === 'success'">
                    成功<span class="output-name"> → {{ item.outputName }}</span>
                  </template>
                  <template v-else>{{ item.error || '失败' }}</template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="hint">
          {{ sourceDir ? '该文件夹下没有 PNG / JPG / JPEG / BMP 图片。' : '选择源文件夹后会自动扫描图片。' }}
        </p>

        <div v-if="results.length" class="action-row">
          <button
            class="btn primary"
            type="button"
            :disabled="running || !outputDir"
            @click="startBatch"
          >
            开始转换
          </button>
          <button class="btn" type="button" :disabled="!running" @click="cancelBatch">取消</button>
          <span class="progress-text">{{ progress.done }} / {{ progress.total }}</span>
          <div class="progress-bar">
            <div class="progress-fill" :style="{ width: `${progress.percent}%` }" />
          </div>
        </div>
        <p v-if="!outputDir && results.length" class="hint">请先选择输出文件夹再开始转换。</p>
        <p v-if="batchMessage" class="save-note" :class="{ failed: batchFailed }">
          {{ batchMessage }}
        </p>
      </ToolCard>
    </template>
  </div>
</template>

<style scoped>
.mode-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
}

.mode-btn {
  height: 28px;
  padding: 0 13px;
  border: 1px solid var(--input-border);
  border-radius: 3px;
  background: var(--panel);
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
}

.mode-btn:hover:not(:disabled) {
  background: var(--hover);
}

.mode-btn.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.mode-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.hint-inline {
  font-size: 11.5px;
  color: var(--faint);
}

.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 0 16px;
}

/* 源/输出两行共用一份列宽：输入框拉伸，两个按钮各占一列且右边缘对齐 */
.folder-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  column-gap: 8px;
  row-gap: 5px;
  align-items: center;
}

.folder-grid .field {
  display: contents;
}

.folder-grid .field-label {
  grid-column: 1 / -1;
  margin: 0;
}

.folder-grid .field + .field .field-label {
  margin-top: 7px;
}

/* 说明文字与「清空」同排：文字占满剩余宽度，按钮靠右且与文字垂直居中 */
.folder-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 9px;
}

.folder-footer .hint {
  flex: 1;
  min-width: 0;
  margin: 0;
}

/* 记忆的目录已失效：用提示色而非纯说明色，提醒用户去重新选 */
.stale-note {
  margin: 8px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--tok-num);
}

.color-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.color-text {
  flex: 1;
  min-width: 0;
  text-transform: lowercase;
}

.color-picker {
  flex: 0 0 34px;
  width: 34px;
  height: 30px;
  padding: 2px;
  border: 1px solid var(--input-border);
  border-radius: 3px;
  background: var(--input-bg);
  cursor: pointer;
}

.checkbox-field .hint {
  margin-top: 4px;
}

.checkbox-line {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: var(--text);
  cursor: pointer;
}

.drop-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 26px 16px;
  border: 1px dashed var(--input-border);
  border-radius: 4px;
  background: var(--panel-subtle);
  cursor: pointer;
  text-align: center;
}

.drop-zone:hover,
.drop-zone.dragging {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.file-input {
  display: none;
}

.drop-title {
  font-size: 13px;
  color: var(--text);
}

.drop-hint {
  font-size: 11.5px;
  color: var(--faint);
}

.summary-rows {
  margin-top: 10px;
  border-top: 1px solid var(--border-soft);
}

.action-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.preview-wrap {
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.preview-box {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--panel-subtle);
}

.preview-canvas {
  max-width: 100%;
  height: auto;
  image-rendering: pixelated;
}

.preview-info {
  min-width: 0;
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

.batch-table-wrap {
  max-height: 340px;
  overflow: auto;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
}

.batch-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.batch-table th,
.batch-table td {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border-soft);
  text-align: left;
  vertical-align: top;
}

.batch-table th {
  position: sticky;
  top: 0;
  background: var(--panel-subtle);
  color: var(--muted);
  font-weight: 500;
  white-space: nowrap;
}

.batch-table tr:last-child td {
  border-bottom: 0;
}

.name-cell {
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  word-break: break-all;
}

.num-cell {
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  color: var(--muted);
  white-space: nowrap;
}

.status-cell {
  color: var(--muted);
}

.status-cell.success {
  color: var(--success);
}

.status-cell.failed {
  color: var(--danger);
}

.output-name {
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 11.5px;
  color: var(--faint);
}

.progress-text {
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}

.progress-bar {
  flex: 1;
  min-width: 80px;
  height: 6px;
  border-radius: 3px;
  background: var(--border-soft);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.15s ease-out;
}

@media (max-width: 820px) {
  .preview-wrap {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
