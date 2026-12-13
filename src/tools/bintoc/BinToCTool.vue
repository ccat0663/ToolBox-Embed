<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import ToolCard from '../../components/ToolCard.vue';
import { formatByteSize } from '../../core/bytes';
import { describeError, isDesktop, saveFile } from '../../core/save-file';
import { checkDir, listFiles, openFolder, pickFolder, readFile, saveToDir } from '../../core/files';
import { loadFolderMemory, saveFolderMemory } from '../../core/folder-memory';
import {
  estimateCArrayBytes,
  formatCArrayPreview,
  generateCArrayBytes,
  identifierFromFileName,
  MAX_FILE_BYTES,
  validateFileSize,
  validateIdentifier,
  type CArrayOptions,
  type CDataType,
  type OutputExtension,
} from './bintoc';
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
const dataType = ref<CDataType>('unsigned-char');
const bytesPerLine = ref(16);
const includeLength = ref(true);
const extension = ref<OutputExtension>('h');

const options = computed<CArrayOptions>(() => ({
  dataType: dataType.value,
  bytesPerLine: bytesPerLine.value,
  includeLength: includeLength.value,
  header: extension.value === 'h',
}));

/* ── 单文件：读取 ─────────────────────────────────── */
const fileBytes = ref<Uint8Array<ArrayBuffer> | null>(null);
const sourceName = ref('');
const sourceSize = ref(0);
const arrayName = ref('');
const reading = ref(false);
const readError = ref('');
const dragging = ref(false);

async function loadFile(file: File): Promise<void> {
  readError.value = '';
  reading.value = false;
  fileBytes.value = null;
  sourceName.value = file.name;
  sourceSize.value = file.size;
  // 新文件总是先按文件名给出建议名，用户可以再改
  arrayName.value = identifierFromFileName(file.name);

  const sizeError = validateFileSize(file.size);
  if (sizeError) {
    readError.value = sizeError;
    return;
  }

  reading.value = true;
  try {
    const buffer = await file.arrayBuffer();
    fileBytes.value = new Uint8Array(buffer);
  } catch (error) {
    readError.value = `读取文件失败：${describeError(error)}`;
  } finally {
    reading.value = false;
  }
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // 允许再次选择同一个文件
  input.value = '';
  if (file) await loadFile(file);
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (file) void loadFile(file);
}

function clearFile(): void {
  fileBytes.value = null;
  sourceName.value = '';
  sourceSize.value = 0;
  arrayName.value = '';
  readError.value = '';
  saveMessage.value = '';
  saveFailed.value = false;
}

/* ── 单文件：命名与预览 ───────────────────────────── */
/** 预览最多展示前 4 KB 数据，避免 20 MB 文件把界面卡住。 */
const PREVIEW_BYTES = 4096;

const nameError = computed(() =>
  fileBytes.value ? validateIdentifier(arrayName.value) : '',
);

const previewText = computed(() => {
  const bytes = fileBytes.value;
  if (!bytes || nameError.value) return '';
  return formatCArrayPreview(
    arrayName.value,
    bytes.subarray(0, PREVIEW_BYTES),
    bytes.length,
    options.value,
    sourceName.value,
  );
});

const previewTruncated = computed(
  () => (fileBytes.value?.length ?? 0) > PREVIEW_BYTES,
);

const outputSize = computed(() => {
  const bytes = fileBytes.value;
  if (!bytes) return 0;
  return estimateCArrayBytes(arrayName.value, bytes.length, options.value, sourceName.value);
});

const previewNote = computed(() => {
  const bytes = fileBytes.value;
  if (!bytes) return '';
  const shown = Math.min(bytes.length, PREVIEW_BYTES);
  return previewTruncated.value ? `预览前 ${formatByteSize(shown)}` : '完整内容';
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

async function saveCArray(): Promise<void> {
  const bytes = fileBytes.value;
  if (!bytes || nameError.value) return;

  saving.value = true;
  saveMessage.value = '';
  try {
    // 大文件的生成是同步的，先让「生成中…」状态渲染出来
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const output = generateCArrayBytes(
      arrayName.value,
      bytes,
      options.value,
      sourceName.value,
    );
    const path = await saveFile(`${arrayName.value}.${extension.value}`, output, 'text/plain');
    reportSaved(path);
  } catch (error) {
    reportSaveError(`保存失败：${describeError(error)}`);
  } finally {
    saving.value = false;
  }
}

// 参数或数组名变化后，上一次的保存提示已经过时
watch([arrayName, dataType, bytesPerLine, includeLength, extension], () => {
  saveMessage.value = '';
  saveFailed.value = false;
});

/* ── 批量：目录与文件列表 ─────────────────────────── */
// 两个目录取上次记住的值，仅是界面偏好（localStorage），不落配置文件
const remembered = loadFolderMemory('bintoc');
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

/** 保存或批量运行期间锁住输出设置，避免生成参数与预览/落盘结果不一致。 */
const settingsLocked = computed(() => saving.value || running.value);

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
    saveFolderMemory({ source: sourceDir.value, output: outputDir.value }, 'bintoc');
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
    const memory = loadFolderMemory('bintoc');
    const initial = current || (target === 'source' ? memory.source : memory.output);
    const dir = await pickFolder(
      target === 'source' ? '选择源文件夹' : '选择输出文件夹',
      initial,
    );
    if (!dir) return;
    if (target === 'source') {
      sourceDir.value = dir;
      saveFolderMemory({ source: dir }, 'bintoc');
      await scanSource();
    } else {
      outputDir.value = dir;
      saveFolderMemory({ output: dir }, 'bintoc');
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
    fileNames.value = await listFiles(sourceDir.value);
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
  // 目录可能在界面上停留期间被删掉/拔盘，开跑前再确认一次，避免每个都失败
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

  // 本轮统一用开始时的参数，运行中界面上的设置也会被锁住
  const currentOptions = { ...options.value };
  const outputExtension = currentOptions.header ? 'h' : 'c';

  for (let index = 0; index < fileNames.value.length; index++) {
    if (cancelRequested.value) break;

    const name = fileNames.value[index];
    results.value = patchResult(results.value, index, { status: 'running' });

    try {
      const bytes = await readFile(sourceDir.value, name);
      if (bytes.length === 0) throw new Error('文件为空');
      if (bytes.length > MAX_FILE_BYTES) throw new Error('文件超过 20 MB，无法转换');

      const arrayNameForFile = results.value[index].arrayName;
      const output = generateCArrayBytes(arrayNameForFile, bytes, currentOptions, name);
      const savedPath = await saveToDir(
        outputDir.value,
        outputNameFor(name, outputExtension),
        output,
      );
      results.value = patchResult(results.value, index, {
        status: 'success',
        outputName: baseName(savedPath),
        outputBytes: output.length,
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
        单文件转换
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

    <ToolCard title="输出设置" note="生成可直接编译的 C 数组源码">
      <div class="settings-grid">
        <div class="field">
          <label class="field-label" for="bintoc-type">元素类型</label>
          <select id="bintoc-type" v-model="dataType" class="select" :disabled="settingsLocked">
            <option value="unsigned-char">unsigned char（无需头文件）</option>
            <option value="uint8_t">uint8_t（自动包含 stdint.h）</option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="bintoc-line">每行字节数</label>
          <select
            id="bintoc-line"
            v-model.number="bytesPerLine"
            class="select"
            :disabled="settingsLocked"
          >
            <option :value="8">8</option>
            <option :value="12">12</option>
            <option :value="16">16</option>
            <option :value="24">24</option>
            <option :value="32">32</option>
          </select>
        </div>

        <div class="field">
          <label class="field-label" for="bintoc-ext">输出扩展名</label>
          <select id="bintoc-ext" v-model="extension" class="select" :disabled="settingsLocked">
            <option value="h">.h（头文件，带 include guard）</option>
            <option value="c">.c（源文件）</option>
          </select>
        </div>

        <div class="field checkbox-field">
          <label class="checkbox-line">
            <input v-model="includeLength" type="checkbox" :disabled="settingsLocked" />
            <span>附带数组长度变量</span>
          </label>
          <p class="hint">
            生成 <span class="mono">{{ arrayName || 'name' }}_len</span>，类型为 unsigned int。
          </p>
        </div>
      </div>
      <p class="hint">
        文件按原始字节读取，每个字节输出为 0xXX，每行按所选字节数分组并带行尾逗号；
        生成的是定义而非声明，.h 请只在一个编译单元中包含。
      </p>
    </ToolCard>

    <!-- 单文件转换 -->
    <template v-if="mode === 'single'">
      <ToolCard title="选择文件" :note="sourceName || '任意文件 · 上限 20 MB'">
        <label
          class="drop-zone"
          :class="{ dragging }"
          @dragover.prevent="dragging = true"
          @dragleave.prevent="dragging = false"
          @drop.prevent="onDrop"
        >
          <input class="file-input" type="file" @change="onFileChange" />
          <span class="drop-title">
            {{ reading ? '正在读取…' : '点击选择文件，或把文件拖到这里' }}
          </span>
          <span class="drop-hint">任意格式按二进制读取，单个文件不超过 20 MB</span>
        </label>

        <div v-if="sourceName" class="rows summary-rows">
          <div class="row">
            <span class="row-label">文件</span>
            <span class="row-value wrap">{{ sourceName }}</span>
          </div>
          <div class="row">
            <span class="row-label">大小</span>
            <span class="row-value">{{ formatByteSize(sourceSize) }}</span>
          </div>
        </div>

        <div v-if="fileBytes" class="field name-field">
          <label class="field-label" for="bintoc-name">C 数组名</label>
          <input
            id="bintoc-name"
            v-model="arrayName"
            class="input"
            :class="{ invalid: !!nameError }"
            type="text"
            spellcheck="false"
            autocomplete="off"
          />
          <p v-if="nameError" class="error">{{ nameError }}</p>
          <p v-else class="hint">
            输出文件默认名为 <span class="mono">{{ arrayName }}.{{ extension }}</span>，保存时可再改。
          </p>
        </div>

        <div class="action-row">
          <button v-if="sourceName" class="btn" type="button" @click="clearFile">清空</button>
          <span v-if="reading" class="hint-inline">读取中…</span>
        </div>
        <p v-if="readError" class="error">{{ readError }}</p>
      </ToolCard>

      <ToolCard title="输出与预览" :note="previewNote">
        <template v-if="fileBytes && !nameError">
          <!-- 统计与保存放在预览上方：长源码块内部滚动，保存按钮不必先滚到底 -->
          <div class="rows">
            <div class="row">
              <span class="row-label">数组元素</span>
              <span class="row-value">{{ sourceSize }} 字节</span>
            </div>
            <div class="row">
              <span class="row-label">每行字节数</span>
              <span class="row-value">{{ bytesPerLine }}</span>
            </div>
            <div class="row">
              <span class="row-label">预计输出大小</span>
              <span class="row-value">{{ formatByteSize(outputSize) }}</span>
            </div>
          </div>

          <div class="action-row">
            <button class="btn primary" type="button" :disabled="saving" @click="saveCArray">
              {{ saving ? '生成中…' : '保存 C 文件' }}
            </button>
            <span v-if="previewTruncated" class="hint-inline">
              预览仅显示前 4 KB，保存时生成完整内容
            </span>
          </div>
          <p v-if="saveMessage" class="save-note" :class="{ failed: saveFailed }">
            {{ saveMessage }}
          </p>

          <pre class="code-preview">{{ previewText }}</pre>
        </template>
        <p v-else-if="nameError" class="error">数组名无效，请先修正。</p>
        <p v-else class="hint">选择文件后，这里会显示生成的 C 数组源码。</p>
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
            <button
              class="btn"
              type="button"
              :disabled="scanning || running"
              @click="chooseFolder('source')"
            >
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
            <button class="btn" type="button" :disabled="!outputDir" @click="revealOutput">
              打开
            </button>
          </div>
        </div>

        <p v-if="batchError" class="error">{{ batchError }}</p>
        <p v-if="openFailed" class="error">{{ openFailed }}</p>
        <p v-if="staleNote" class="stale-note">{{ staleNote }}</p>
        <div class="folder-footer">
          <p class="hint">
            数组名由文件名推导（非法字符替换为 _，重名追加 _2）；输出文件按原文件名换成
            .{{ extension }}；单文件上限 20 MB，失败不中断。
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

      <ToolCard title="文件列表" :note="`${fileNames.length} 个文件`">
        <div v-if="results.length" class="batch-table-wrap">
          <table class="batch-table">
            <thead>
              <tr>
                <th>文件</th>
                <th>数组名</th>
                <th>源大小</th>
                <th>输出</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in results" :key="item.name">
                <td class="name-cell">{{ item.name }}</td>
                <td class="name-cell">{{ item.arrayName }}</td>
                <td class="num-cell">
                  {{ item.sourceBytes ? formatByteSize(item.sourceBytes) : '—' }}
                </td>
                <td class="num-cell">
                  {{ item.status === 'success' ? formatByteSize(item.outputBytes) : '—' }}
                </td>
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
          {{ sourceDir ? '该文件夹下没有文件。' : '选择源文件夹后会自动扫描文件。' }}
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
        <p v-if="!outputDir && results.length" class="hint">
          请先选择输出文件夹再开始转换。
        </p>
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

.mono {
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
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

.name-field {
  margin-top: 12px;
}

.action-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.code-preview {
  /* 统计与保存按钮在预览上方，源码块自身滚动，不把按钮顶出视野 */
  margin: 12px 0 0;
  max-height: 340px;
  overflow: auto;
  padding: 9px 11px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--code-bg);
  color: var(--text);
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 12px;
  line-height: 1.65;
  white-space: pre;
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
</style>
