<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import ToolCard from '../../components/ToolCard.vue';
import { formatByteSize } from '../../core/bytes';
import {
  ACCEPT_ATTRIBUTE,
  decodeImageFile,
  mimeOf,
  type RgbaImage,
} from '../../core/image';
import { describeError, saveFile } from '../../core/save-file';
import {
  cropWithFill,
  fitScale,
  fullCrop,
  grayscaleImage,
  hasPadding,
  invertImage,
  isUnchanged,
  moveCrop,
  parseHexColor,
  resizeImage,
  validateOutputSize,
  type CropRect,
  type EditImage,
  type FillMode,
  type ResizeAlgorithm,
} from './edit';
import {
  bmpOutputByteLength,
  encodeBmpPreserving,
  parseBmpLayout,
  type BmpLayout,
} from './bmp-preserve';

/* ── 源图与工作图 ─────────────────────────────────── */
type SourceFormat = 'png' | 'jpeg' | 'bmp';

/** 原始解码结果；「还原全部」会回到它。 */
const source = ref<RgbaImage | null>(null);
/**
 * 当前工作图。
 *
 * 「应用裁剪」把它换成裁剪结果，「应用缩放」把它换成缩放结果；应用之后裁剪框与
 * 缩放目标都会重置成新图尺寸，所以两边的数字始终一致，不会出现只联动一侧的情况。
 */
const base = ref<RgbaImage | null>(null);
const originalBytes = ref<Uint8Array<ArrayBuffer> | null>(null);
const bmpLayout = ref<BmpLayout | null>(null);
const sourceName = ref('');
const sourceBytes = ref(0);
const format = ref<SourceFormat | ''>('');
const reading = ref(false);
const readError = ref('');
const draggingFile = ref(false);

function formatOf(name: string): SourceFormat | '' {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (extension === 'png') return 'png';
  if (extension === 'jpg' || extension === 'jpeg') return 'jpeg';
  if (extension === 'bmp') return 'bmp';
  return '';
}

async function loadFile(file: File): Promise<void> {
  readError.value = '';
  reading.value = true;
  clearSource();

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    sourceBytes.value = file.size;
    sourceName.value = file.name;

    const detected = formatOf(file.name);
    if (!detected) throw new Error('仅支持 PNG / JPG / JPEG / BMP 图片');

    // BMP 必须先确认结构能原样保留，再解码；否则编辑完保存时会写坏文件
    if (detected === 'bmp') {
      const parsed = parseBmpLayout(bytes);
      if (parsed.error) throw new Error(parsed.error);
      bmpLayout.value = parsed.layout;
    }

    const decoded = await decodeImageFile(detected === 'bmp' ? file.name : '', file);
    const sizeError = validateOutputSize(decoded.width, decoded.height);
    if (sizeError) throw new Error(sizeError);

    format.value = detected;
    originalBytes.value = bytes;
    source.value = decoded;
    base.value = {
      width: decoded.width,
      height: decoded.height,
      data: new Uint8ClampedArray(decoded.data),
    };

    resetEdits();
    fillMode.value = fillTransparentAllowed.value ? 'transparent' : 'color';
    saveMessage.value = '';
    saveFailed.value = false;
  } catch (error) {
    clearSource();
    readError.value = describeError(error);
  } finally {
    reading.value = false;
  }
}

function clearSource(): void {
  source.value = null;
  base.value = null;
  originalBytes.value = null;
  bmpLayout.value = null;
  sourceName.value = '';
  sourceBytes.value = 0;
  format.value = '';
  resetEdits();
  saveMessage.value = '';
  saveFailed.value = false;
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) await loadFile(file);
}

function onDrop(event: DragEvent): void {
  draggingFile.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (file) void loadFile(file);
}

/* ── 参数 ─────────────────────────────────────────── */
/** 裁剪：相对当前工作图取景。 */
const crop = ref<CropRect>({ x: 0, y: 0, width: 1, height: 1 });
/** 缩放目标：作用于裁剪后的结果。 */
const scale = ref({ width: 1, height: 1 });
const fillMode = ref<FillMode>('color');
const fillHex = ref('#000000');
/** 锁定比例只约束缩放，与裁剪无关。 */
const lockAspect = ref(true);
const algorithm = ref<ResizeAlgorithm>('smooth');
const jpegQuality = ref(92);

/**
 * 输入框显示用的草稿字符串。
 *
 * 不能把 `:value` 直接绑到数字状态上：每次输入都会回写 DOM，光标与选区被重置，
 * 「全选后输入」会退化成追加。草稿只在输入时更新，失焦或程序改动时才规范化。
 */
const cropDrafts = ref({ x: '0', y: '0', width: '1', height: '1' });
const scaleDrafts = ref({ width: '1', height: '1' });

function syncCropDrafts(): void {
  cropDrafts.value = {
    x: String(crop.value.x),
    y: String(crop.value.y),
    width: String(crop.value.width),
    height: String(crop.value.height),
  };
}

function syncScaleDrafts(): void {
  scaleDrafts.value = { width: String(scale.value.width), height: String(scale.value.height) };
}

const fillColor = computed<[number, number, number]>(
  () => parseHexColor(fillHex.value) ?? [0, 0, 0],
);
const fillInvalid = computed(
  () => fillMode.value === 'color' && parseHexColor(fillHex.value) === null,
);

/** 透明填充只对 PNG 与带 alpha 掩码的 BMP 有意义。 */
const fillTransparentAllowed = computed(() => {
  if (format.value === 'png') return true;
  if (format.value === 'bmp') return bmpLayout.value?.hasAlpha === true;
  return false;
});

const cropPadding = computed(() => {
  const image = base.value;
  if (!image) return false;
  return hasPadding(crop.value, image.width, image.height);
});

/** 输入框实时生效：空串或中间态直接忽略，不覆盖用户正在编辑的内容。 */
function inputNumber(event: Event): number | null {
  const raw = (event.target as HTMLInputElement).value.trim();
  if (raw === '' || raw === '-' || raw === '.') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function onCropOffsetInput(field: 'x' | 'y', event: Event): void {
  cropDrafts.value = { ...cropDrafts.value, [field]: (event.target as HTMLInputElement).value };
  const value = inputNumber(event);
  if (value === null) return;
  crop.value = { ...crop.value, [field]: Math.round(value) };
  cropPending.value = true;
}

/**
 * 裁剪宽高：作用于当前工作图，只改裁剪参数。
 *
 * 不在这里同步缩放目标：用户要求「裁剪未应用时缩放尺寸不动，应用后才变」。
 * 预览仍按裁剪后的真实尺寸渲染（见 `effectiveSize`），所以不会出现拉伸假象。
 */
function onCropSizeInput(field: 'width' | 'height', event: Event): void {
  const raw = (event.target as HTMLInputElement).value;
  cropDrafts.value = { ...cropDrafts.value, [field]: raw };
  const value = inputNumber(event);
  if (value === null) return;

  const size = Math.max(1, Math.round(value));
  crop.value = { ...crop.value, [field]: size };
  cropPending.value = true;
}

/** 缩放宽高：作用于裁剪后的结果，锁定比例按裁剪结果宽高比。 */
function onScaleInput(field: 'width' | 'height', event: Event): void {
  scaleDrafts.value = { ...scaleDrafts.value, [field]: (event.target as HTMLInputElement).value };
  const value = inputNumber(event);
  if (value === null) return;

  const size = Math.max(1, Math.round(value));
  const ratio = crop.value.height / crop.value.width;
  if (field === 'width') {
    scale.value = {
      width: size,
      height: lockAspect.value ? Math.max(1, Math.round(size * ratio)) : scale.value.height,
    };
    if (lockAspect.value) {
      scaleDrafts.value = { ...scaleDrafts.value, height: String(scale.value.height) };
    }
  } else {
    const inverse = crop.value.width / crop.value.height;
    scale.value = {
      width: lockAspect.value ? Math.max(1, Math.round(size * inverse)) : scale.value.width,
      height: size,
    };
    if (lockAspect.value) {
      scaleDrafts.value = { ...scaleDrafts.value, width: String(scale.value.width) };
    }
  }
  scalePending.value = true;
}

function applyPercent(percent: number): void {
  scale.value = {
    width: Math.max(1, Math.round((crop.value.width * percent) / 100)),
    height: Math.max(1, Math.round((crop.value.height * percent) / 100)),
  };
  syncScaleDrafts();
  scalePending.value = true;
}

/**
 * 失焦时把草稿规范成实际生效的值。
 *
 * 顺便回收「已改未应用」标记：用户把数值改回原样时应当解除对另一侧的锁定。
 */
function normalizeInputs(): void {
  syncCropDrafts();
  syncScaleDrafts();
  if (!cropDirty.value) cropPending.value = false;
  if (!scaleDirty.value) scalePending.value = false;
}

// 重新勾选等比时，按裁剪结果的宽高比校正缩放高度
watch(lockAspect, (locked) => {
  if (!locked) return;
  scale.value = {
    ...scale.value,
    height: Math.max(1, Math.round((scale.value.width * crop.value.height) / crop.value.width)),
  };
  syncScaleDrafts();
});

/* ── 应用：裁剪 / 缩放 ────────────────────────────── */
/**
 * 「已改未应用」用独立标记，不能用「crop ≠ scale」推导。
 *
 * 推导写法在裁剪改动后会同时成立（scale 还停在旧值），导致裁剪面板把自己也锁住。
 */
const cropPending = ref(false);
const scalePending = ref(false);

/** 裁剪有改动（含初始以外的取景）。 */
const cropDirty = computed(() => {
  const image = base.value;
  if (!image) return false;
  const { x, y, width, height } = crop.value;
  return x !== 0 || y !== 0 || width !== image.width || height !== image.height;
});

/** 缩放有改动。 */
const scaleDirty = computed(
  () => scale.value.width !== crop.value.width || scale.value.height !== crop.value.height,
);

/**
 * 两个操作互斥：一边改了还没应用，就先不许动另一边。
 *
 * 原因是两边的输入含义不同（裁剪取景 vs 输出分辨率），同时处于「已改未应用」
 * 状态时无法判断预览该按谁算，容易出现「裁剪预览看起来被拉伸」的错觉。
 */
const scaleLocked = computed(() => cropPending.value);
const cropLocked = computed(() => scalePending.value);

/**
 * 实际输出尺寸。
 *
 * 裁剪改了还没应用时，缩放面板被锁、数字也保持不变（用户要求），
 * 此时输出就是裁剪后的自然尺寸——否则会把裁剪结果拉伸成旧的缩放目标。
 * 应用裁剪后 `resetCropState()` 会把两边归位，`effectiveSize` 也随之回落到 `scale`。
 */
const effectiveSize = computed(() =>
  cropPending.value
    ? { width: crop.value.width, height: crop.value.height }
    : { width: scale.value.width, height: scale.value.height },
);

/**
 * 裁剪框与缩放目标都归位到「当前工作图原样」。
 *
 * 这是关键：应用之后两边数字都等于新图尺寸，所以不存在「只联动一侧」的错觉。
 */
function resetCropState(): void {
  const image = base.value;
  if (!image) return;
  crop.value = fullCrop(image.width, image.height);
  scale.value = { width: image.width, height: image.height };
  cropPending.value = false;
  scalePending.value = false;
  syncCropDrafts();
  syncScaleDrafts();
}

/** 应用裁剪：工作图变成裁剪结果（含补边）。 */
function applyCrop(): void {
  const image = base.value;
  if (!image || !cropDirty.value) return;
  const result = cropWithFill(image, crop.value, {
    mode: fillMode.value,
    color: fillColor.value,
  });
  base.value = { width: result.width, height: result.height, data: result.data };
  resetCropState();
  saveMessage.value = '';
}

/** 应用缩放：工作图变成「裁剪后缩放到目标尺寸」的结果。 */
function applyScale(): void {
  const image = base.value;
  if (!image || (!cropDirty.value && !scaleDirty.value)) return;
  const cropped = cropWithFill(image, crop.value, {
    mode: fillMode.value,
    color: fillColor.value,
  });
  const resized = resizeImage(cropped, scale.value.width, scale.value.height, algorithm.value);
  base.value = { width: resized.width, height: resized.height, data: resized.data };
  resetCropState();
  saveMessage.value = '';
}

/**
 * 还原到上次应用的结果：丢弃当前未应用的裁剪 / 缩放改动。
 *
 * `base` 始终保存着「上次应用」的输出，未应用的改动只停留在 `crop` / `scale` 参数上，
 * 所以还原不需要额外快照——把参数归位即可，例如上次缩放后应用、这次裁剪裁错了，
 * 点还原就回到缩放后的那张图。
 */
function revertPending(): void {
  if (!base.value) return;
  resetCropState();
  saveMessage.value = '';
}

const canRevert = computed(() => cropPending.value || scalePending.value);

/**
 * 像素是否被滤镜改过。
 *
 * 反色 / 黑白不改变尺寸，`isUnchanged()` 看不出来；
 * 保存时的「没动过就直接写原字节」快速路径必须靠这个标记避免把它漏掉。
 */
const pixelsModified = ref(false);

/**
 * 滤镜：反色 / 黑白。
 *
 * 点一下就直接应用到当前图（用户要求「按了则默认应用」），不经过应用按钮。
 * 有未应用的裁剪/缩放时禁用：滤镜作用于 `base`，此时应用会把未确认的取景丢掉，
 * 容易让人误解成「刚改的裁剪被滤镜吃掉了」。
 */
const filtersLocked = computed(() => cropPending.value || scalePending.value);

function applyInvert(): void {
  const image = base.value;
  if (!image || filtersLocked.value) return;
  const result = invertImage(image);
  base.value = { width: result.width, height: result.height, data: result.data };
  pixelsModified.value = true;
  resetCropState();
  saveMessage.value = '';
}

function applyGrayscale(): void {
  const image = base.value;
  if (!image || filtersLocked.value) return;
  const result = grayscaleImage(image);
  base.value = { width: result.width, height: result.height, data: result.data };
  pixelsModified.value = true;
  resetCropState();
  saveMessage.value = '';
}

/* ── 取景辅助 ─────────────────────────────────────── */
function resetCrop(): void {
  resetCropState();
}

function centerCrop(): void {
  const image = base.value;
  if (!image) return;
  crop.value = {
    ...crop.value,
    x: Math.round((image.width - crop.value.width) / 2),
    y: Math.round((image.height - crop.value.height) / 2),
  };
  cropPending.value = true;
  syncCropDrafts();
}

function resetOffset(): void {
  crop.value = { ...crop.value, x: 0, y: 0 };
  cropPending.value = true;
  syncCropDrafts();
}

/* ── 实时画面 ─────────────────────────────────────── */
/** 画面显示上限：预览容器高度固定不变，小图允许放大到填满它，避免图很小看不清。 */
const STAGE_MAX_WIDTH = 520;
const STAGE_MAX_HEIGHT = 300;
const STAGE_MAX_UPSCALE = 4;
const stageCanvas = ref<HTMLCanvasElement | null>(null);

const previewImage = ref<EditImage | null>(null);
const previewError = ref('');

const previewScale = computed(() => {
  const image = previewImage.value;
  if (!image) return 1;
  return fitScale(
    image.width,
    image.height,
    STAGE_MAX_WIDTH,
    STAGE_MAX_HEIGHT,
    STAGE_MAX_UPSCALE,
  );
});

const previewWidth = computed(() =>
  Math.max(1, Math.round((previewImage.value?.width ?? 1) * previewScale.value)),
);
const previewHeight = computed(() =>
  Math.max(1, Math.round((previewImage.value?.height ?? 1) * previewScale.value)),
);
const zoomNote = computed(() => `${Math.round(previewScale.value * 100)}%`);

function drawCheckerboard(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  const tile = 8;
  for (let ty = 0; ty < height; ty += tile) {
    for (let tx = 0; tx < width; tx += tile) {
      const even = (Math.floor(tx / tile) + Math.floor(ty / tile)) % 2 === 0;
      context.fillStyle = even ? '#d8d8d8' : '#f4f4f4';
      context.fillRect(x + tx, y + ty, tile, tile);
    }
  }
  context.restore();
}

let previewTimer: number | undefined;

function runPreview(): void {
  if (!base.value) {
    previewImage.value = null;
    previewError.value = '';
    return;
  }
  const built = buildEdited();
  previewError.value = built.error;
  previewImage.value = built.image;
  void nextTick(drawPreview);
}

function schedulePreview(): void {
  if (previewTimer !== undefined) window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(runPreview, 60);
}

function drawPreview(): void {
  const canvas = stageCanvas.value;
  const image = previewImage.value;
  if (!canvas || !image) return;

  const width = previewWidth.value;
  const height = previewHeight.value;
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, width, height);
  drawCheckerboard(context, 0, 0, width, height);

  // 先在离屏画布上按输出分辨率落好像素，再整体缩放显示
  const scratch = document.createElement('canvas');
  scratch.width = image.width;
  scratch.height = image.height;
  scratch.getContext('2d')?.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);

  context.imageSmoothingEnabled = previewScale.value < 1;
  context.drawImage(scratch, 0, 0, width, height);
}

interface DragState {
  startX: number;
  startY: number;
  crop: CropRect;
  /** 显示 1px 对应多少工作图像素；拖动中冻结，避免比例漂移 */
  basePerPixel: number;
}

const drag = ref<DragState | null>(null);

/** 拖动画面移动裁剪位置（不改尺寸）；缩放已改未应用时不响应拖动。 */
function startMoveDrag(event: PointerEvent): void {
  if (!base.value || cropLocked.value) return;
  event.preventDefault();
  drag.value = {
    startX: event.clientX,
    startY: event.clientY,
    crop: { ...crop.value },
    basePerPixel: crop.value.width / Math.max(1, previewWidth.value),
  };
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp, { once: true });
}

function onPointerMove(event: PointerEvent): void {
  const state = drag.value;
  if (!state) return;
  // 拖动画面往右，内容跟着往右，取景窗口相应左移
  const dx = -(event.clientX - state.startX) * state.basePerPixel;
  const dy = -(event.clientY - state.startY) * state.basePerPixel;
  crop.value = moveCrop(state.crop, dx, dy);
  cropPending.value = true;
  syncCropDrafts();
}

function onPointerUp(): void {
  drag.value = null;
  window.removeEventListener('pointermove', onPointerMove);
}

watch(
  [base, crop, scale, algorithm, fillMode, fillHex],
  schedulePreview,
  { deep: true, flush: 'post' },
);

watch(
  [previewImage, previewWidth, previewHeight],
  () => {
    void nextTick(drawPreview);
  },
  { flush: 'post' },
);

/* ── 输出与保存 ───────────────────────────────────── */
const sizeError = computed(() => {
  if (!base.value) return '';
  return validateOutputSize(effectiveSize.value.width, effectiveSize.value.height);
});

const canSave = computed(
  () => Boolean(base.value) && !sizeError.value && !fillInvalid.value,
);

/** 管线：裁剪（含补边）→ 缩放到实际输出尺寸。预览与保存共用。 */
function buildEdited(): { image: EditImage | null; error: string } {
  const image = base.value;
  if (!image) return { image: null, error: '' };
  const target = effectiveSize.value;
  const sizeMessage = validateOutputSize(target.width, target.height);
  if (sizeMessage) return { image: null, error: sizeMessage };

  const cropped = cropWithFill(image, crop.value, {
    mode: fillMode.value,
    color: fillColor.value,
  });
  return {
    image: resizeImage(cropped, target.width, target.height, algorithm.value),
    error: '',
  };
}

const saving = ref(false);
const saveMessage = ref('');
const saveFailed = ref(false);

const outputName = computed(() => {
  const name = sourceName.value || 'image';
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : format.value === 'bmp' ? '.bmp' : format.value === 'png' ? '.png' : '.jpg';
  return `${stem}_edit${extension}`;
});

const formatShort = computed(() => {
  if (format.value === 'png') return 'PNG';
  if (format.value === 'jpeg') return 'JPEG';
  if (format.value === 'bmp' && bmpLayout.value) {
    const layout = bmpLayout.value;
    const compression = layout.compression === 3 ? 'BI_BITFIELDS' : 'BI_RGB';
    return `BMP · ${layout.bitsPerPixel} 位 · ${layout.headerSize} 字节头 · ${compression}`;
  }
  return '—';
});

const outputByteNote = computed(() => {
  if (format.value === 'bmp' && bmpLayout.value && !sizeError.value) {
    return formatByteSize(
      bmpOutputByteLength(bmpLayout.value, effectiveSize.value.width, effectiveSize.value.height),
    );
  }
  return '保存时确定';
});

function canvasToBlob(image: EditImage, mime: string, quality?: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('图片编码失败'));
      },
      mime,
      quality,
    );
  });
}

async function saveEdited(): Promise<void> {
  const image = base.value;
  const original = originalBytes.value;
  if (!image || !original || !format.value) return;

  saving.value = true;
  saveMessage.value = '';
  saveFailed.value = false;
  try {
    const mime = mimeOf(sourceName.value);
    let path = '';

    // 工作图仍是原图、取景与缩放都没动、也没用过滤镜：直接写原文件字节
    if (
      !pixelsModified.value &&
      source.value &&
      image.width === source.value.width &&
      image.height === source.value.height &&
      isUnchanged(
        crop.value,
        image.width,
        image.height,
        effectiveSize.value.width,
        effectiveSize.value.height,
      )
    ) {
      path = await saveFile(outputName.value, original, mime);
    } else {
      const built = buildEdited();
      if (built.error) throw new Error(built.error);
      if (!built.image) throw new Error('图片生成失败');

      if (format.value === 'bmp') {
        if (!bmpLayout.value) throw new Error('缺少 BMP 结构信息');
        const encoded = encodeBmpPreserving(
          original,
          bmpLayout.value,
          built.image.data,
          built.image.width,
          built.image.height,
        );
        if (encoded.error) throw new Error(encoded.error);
        path = await saveFile(outputName.value, encoded.bytes, 'image/bmp');
      } else {
        const blob = await canvasToBlob(
          built.image,
          mime,
          format.value === 'jpeg' ? jpegQuality.value / 100 : undefined,
        );
        path = await saveFile(outputName.value, blob, mime);
      }
    }

    saveFailed.value = false;
    saveMessage.value = path
      ? `已保存：${path}`
      : '已开始下载，请在浏览器的下载目录查看。';
  } catch (error) {
    saveFailed.value = true;
    saveMessage.value = `保存失败：${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

/* ── 还原 ─────────────────────────────────────────── */
const hasEdits = computed(() => {
  const image = base.value;
  const original = source.value;
  if (!image || !original) return false;
  return (
    pixelsModified.value ||
    image.width !== original.width ||
    image.height !== original.height ||
    cropDirty.value ||
    scaleDirty.value ||
    algorithm.value !== 'smooth' ||
    jpegQuality.value !== 92 ||
    fillMode.value !== (fillTransparentAllowed.value ? 'transparent' : 'color')
  );
});

/** 参数回默认（不动工作图）。 */
function resetEdits(): void {
  lockAspect.value = true;
  algorithm.value = 'smooth';
  jpegQuality.value = 92;
  fillHex.value = '#000000';
  resetCropState();
}

/** 还原全部：工作图恢复成源图，所有参数回默认。 */
function resetAll(): void {
  const original = source.value;
  if (!original) return;
  base.value = {
    width: original.width,
    height: original.height,
    data: new Uint8ClampedArray(original.data),
  };
  pixelsModified.value = false;
  resetEdits();
  fillMode.value = fillTransparentAllowed.value ? 'transparent' : 'color';
  saveMessage.value = '';
  saveFailed.value = false;
}

/* ── 展示辅助 ─────────────────────────────────────── */
const sourceSizeNote = computed(() => {
  const image = source.value;
  return image ? `${image.width} × ${image.height}` : '—';
});

/** 实际输出尺寸：裁剪改了未应用时显示裁剪后的自然尺寸。 */
const scaleNote = computed(() => `${effectiveSize.value.width} × ${effectiveSize.value.height}`);

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onPointerMove);
  if (previewTimer !== undefined) window.clearTimeout(previewTimer);
});
</script>

<template>
  <div>
    <ToolCard title="选择图片" :note="source ? '' : 'PNG / JPG / JPEG / BMP'">
      <div v-if="source" class="file-line">
        <span class="file-name">{{ sourceName }}</span>
        <span class="file-meta">{{ sourceSizeNote }} · {{ formatByteSize(sourceBytes) }}</span>
        <span class="file-meta">{{ formatShort }}</span>
        <button class="btn" type="button" @click="clearSource">清空</button>
      </div>

      <label
        v-else
        class="drop-zone"
        :class="{ dragging: draggingFile }"
        @dragover.prevent="draggingFile = true"
        @dragleave.prevent="draggingFile = false"
        @drop.prevent="onDrop"
      >
        <input class="file-input" type="file" :accept="ACCEPT_ATTRIBUTE" @change="onFileChange" />
        <span class="drop-title">{{ reading ? '正在读取…' : '点击选择图片，或把图片拖到这里' }}</span>
        <span class="drop-hint">
          PNG / JPG / JPEG / BMP，仅编辑不转换格式；保存时沿用源文件的格式与结构
        </span>
      </label>

      <span v-if="source && reading" class="hint-inline">解码中…</span>
      <p v-if="readError" class="error">{{ readError }}</p>
      <label
        v-if="source"
        class="replace-zone"
        :class="{ dragging: draggingFile }"
        @dragover.prevent="draggingFile = true"
        @dragleave.prevent="draggingFile = false"
        @drop.prevent="onDrop"
      >
        <input class="file-input" type="file" :accept="ACCEPT_ATTRIBUTE" @change="onFileChange" />
        {{ reading ? '正在读取…' : '点击或拖入其它图片替换' }}
      </label>
    </ToolCard>

    <ToolCard v-if="base" title="编辑">
      <div class="editor-layout">
        <!-- 左：裁剪 + 缩放的实时结果（框内不放说明文字，把空间留给画面） -->
        <div class="stage-wrap">
          <div
            class="stage"
            :style="{ width: `${previewWidth}px`, height: `${previewHeight}px` }"
          >
            <canvas ref="stageCanvas" class="stage-canvas" />
            <div
              class="move-layer"
              :class="{ dragging: Boolean(drag) }"
              @pointerdown="startMoveDrag"
            >
              <!-- 尺寸与显示比例只在悬停时出现，不占布局空间 -->
              <span class="move-hint">
                {{ scaleNote }} · 显示 {{ zoomNote }}<template v-if="cropPadding"> · 含补边</template>
                · 拖动可移动裁剪位置
              </span>
            </div>
            <p v-if="previewError" class="stage-error">{{ previewError }}</p>
          </div>
        </div>

        <!-- 右：裁剪、缩放、输出 -->
        <div class="editor-panel">
          <section class="panel-group">
            <div class="panel-head">
              <h3 class="panel-title">裁剪</h3>
              <span class="panel-actions">
                <button class="btn" type="button" :disabled="filtersLocked" @click="applyInvert">
                  反色
                </button>
                <button class="btn" type="button" :disabled="filtersLocked" @click="applyGrayscale">
                  黑白
                </button>
                <button class="btn" type="button" :disabled="cropLocked" @click="resetCrop">全图</button>
                <button class="btn" type="button" :disabled="cropLocked" @click="centerCrop">居中</button>
                <button
                  class="btn"
                  type="button"
                  :disabled="cropLocked || (!crop.x && !crop.y)"
                  @click="resetOffset"
                >
                  归零
                </button>
              </span>
            </div>
            <div class="crop-grid">
              <div class="field">
                <label class="field-label" for="crop-x">X</label>
                <!-- 文本输入：type="number" 会把单独的负号当成非法值吞掉，无法输入负坐标 -->
                <input
                  id="crop-x"
                  class="input"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="cropDrafts.x"
                  :disabled="cropLocked"
                  @input="onCropOffsetInput('x', $event)"
                  @blur="normalizeInputs"
                />
              </div>
              <div class="field">
                <label class="field-label" for="crop-y">Y</label>
                <input
                  id="crop-y"
                  class="input"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="cropDrafts.y"
                  :disabled="cropLocked"
                  @input="onCropOffsetInput('y', $event)"
                  @blur="normalizeInputs"
                />
              </div>
              <div class="field">
                <label class="field-label" for="crop-w">宽</label>
                <input
                  id="crop-w"
                  class="input"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="cropDrafts.width"
                  :disabled="cropLocked"
                  @input="onCropSizeInput('width', $event)"
                  @blur="normalizeInputs"
                />
              </div>
              <div class="field">
                <label class="field-label" for="crop-h">高</label>
                <input
                  id="crop-h"
                  class="input"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="cropDrafts.height"
                  :disabled="cropLocked"
                  @input="onCropSizeInput('height', $event)"
                  @blur="normalizeInputs"
                />
              </div>
            </div>

            <div v-if="cropPadding" class="fill-block">
              <div class="fill-row">
                <span class="fill-label">补边</span>
                <label class="checkbox-line">
                  <input
                    v-model="fillMode"
                    type="radio"
                    value="transparent"
                    :disabled="cropLocked || !fillTransparentAllowed"
                  />
                  <span :class="{ disabled: !fillTransparentAllowed }">
                    透明{{ fillTransparentAllowed ? '' : '（不支持）' }}
                  </span>
                </label>
                <label class="checkbox-line">
                  <input v-model="fillMode" type="radio" value="color" :disabled="cropLocked" />
                  <span>纯色</span>
                </label>
              </div>
              <div v-if="fillMode === 'color'" class="fill-color-row">
                <input
                  v-model="fillHex"
                  class="input color-text"
                  :class="{ invalid: fillInvalid }"
                  type="text"
                  spellcheck="false"
                  maxlength="7"
                  autocomplete="off"
                  :disabled="cropLocked"
                />
                <input
                  v-model="fillHex"
                  class="color-picker"
                  type="color"
                  aria-label="选择填充色"
                  :disabled="cropLocked"
                />
              </div>
              <p v-if="fillInvalid" class="error">请输入 #RRGGBB 形式的颜色</p>
            </div>

            <p v-if="cropLocked" class="hint lock-note">已修改缩放，先应用缩放才能继续裁剪。</p>
            <p v-else-if="filtersLocked" class="hint lock-note">先应用裁剪，才能使用反色 / 黑白。</p>

            <div class="action-row">
              <button class="btn" type="button" :disabled="!cropDirty || cropLocked" @click="applyCrop">
                应用裁剪
              </button>
            </div>
          </section>

          <section class="panel-group">
            <div class="panel-head">
              <h3 class="panel-title">缩放</h3>
            </div>
            <div class="scale-row">
              <div class="field scale-field">
                <label class="field-label" for="scale-w">宽（像素）</label>
                <input
                  id="scale-w"
                  class="input"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="scaleDrafts.width"
                  :disabled="scaleLocked"
                  @input="onScaleInput('width', $event)"
                  @blur="normalizeInputs"
                />
              </div>
              <div class="field scale-field">
                <label class="field-label" for="scale-h">高（像素）</label>
                <input
                  id="scale-h"
                  class="input"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  :value="scaleDrafts.height"
                  :disabled="scaleLocked"
                  @input="onScaleInput('height', $event)"
                  @blur="normalizeInputs"
                />
              </div>
            </div>

            <div class="scale-tools">
              <label class="checkbox-line">
                <input v-model="lockAspect" type="checkbox" :disabled="scaleLocked" />
                <span :class="{ disabled: scaleLocked }">锁定比例</span>
              </label>
              <span class="percent-group">
                <button class="btn" type="button" :disabled="scaleLocked" @click="applyPercent(25)">25%</button>
                <button class="btn" type="button" :disabled="scaleLocked" @click="applyPercent(50)">50%</button>
                <button class="btn" type="button" :disabled="scaleLocked" @click="applyPercent(100)">100%</button>
                <button class="btn" type="button" :disabled="scaleLocked" @click="applyPercent(200)">200%</button>
              </span>
            </div>

            <div class="algorithm-row">
              <label class="field-label" for="algorithm">算法</label>
              <select id="algorithm" v-model="algorithm" class="select" :disabled="scaleLocked">
                <option value="smooth">平滑（面积平均 / 双线性）</option>
                <option value="nearest">最近邻（保留像素块）</option>
              </select>
            </div>

            <p v-if="scaleLocked" class="hint lock-note">已修改裁剪，先应用裁剪才能缩放。</p>

            <div class="action-row">
              <button
                class="btn"
                type="button"
                :disabled="(!cropDirty && !scaleDirty) || scaleLocked"
                @click="applyScale"
              >
                应用缩放
              </button>
            </div>
            <p v-if="scaleLocked" class="hint lock-note">已修改裁剪，先应用裁剪才能缩放。</p>
            <p v-else-if="filtersLocked" class="hint lock-note">先应用缩放，才能使用反色 / 黑白。</p>
          </section>

          <section class="panel-group output-group">
            <div class="panel-head">
              <h3 class="panel-title">输出</h3>
              <span class="panel-actions">
                <button class="btn" type="button" :disabled="!canRevert" @click="revertPending">
                  还原
                </button>
                <button class="btn" type="button" :disabled="!hasEdits" @click="resetAll">
                  还原全部
                </button>
              </span>
            </div>
            <p class="output-line">
              {{ formatShort }} · {{ scaleNote }} · {{ outputByteNote }}
            </p>

            <div v-if="format === 'jpeg'" class="field quality-field">
              <label class="field-label" for="jpeg-quality">JPEG 质量（{{ jpegQuality }}）</label>
              <input
                id="jpeg-quality"
                v-model.number="jpegQuality"
                type="range"
                min="60"
                max="100"
                step="1"
              />
            </div>

            <div class="save-row">
              <button class="btn primary" type="button" :disabled="saving || !canSave" @click="saveEdited">
                保存
              </button>
              <span class="hint-inline">始终按源格式保存</span>
            </div>
            <p v-if="sizeError" class="error">{{ sizeError }}</p>
            <p v-if="saveMessage" class="save-note" :class="{ failed: saveFailed }">
              {{ saveMessage }}
            </p>
          </section>
        </div>
      </div>
    </ToolCard>
  </div>
</template>

<style scoped>
.hint-inline {
  font-size: 11.5px;
  color: var(--faint);
}

/* 互斥提示：用提示色而非普通说明色，提醒先应用另一边 */
.lock-note {
  margin: 5px 0 0;
  line-height: 1.4;
  color: var(--tok-num);
}

.input:disabled,
.select:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

/* ── 文件摘要行 ───────────────────────────────────── */
.file-line {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.file-name {
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 13px;
  color: var(--text);
  word-break: break-all;
}

.file-meta {
  font-size: 11.5px;
  color: var(--faint);
}

.file-line .btn {
  margin-left: auto;
}

.replace-zone {
  display: block;
  margin-top: 8px;
  padding: 5px 8px;
  border: 1px dashed var(--input-border);
  border-radius: 3px;
  font-size: 11.5px;
  color: var(--faint);
  text-align: center;
  cursor: pointer;
}

.replace-zone:hover,
.replace-zone.dragging {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}

.editor-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 328px;
  gap: 14px;
  align-items: start;
}

/* ── 左：画面 ─────────────────────────────────────── */
.stage-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 0;
  /* 容器尺寸保持不变；框内不再放文字，省下的空间全部留给画面 */
  min-height: 240px;
  padding: 10px;
  border: 1px solid var(--border-soft);
  border-radius: 3px;
  background: var(--panel-subtle);
  overflow: auto;
}

.stage {
  position: relative;
  flex: 0 0 auto;
  overflow: hidden;
  background: var(--panel);
  border: 1px solid var(--border);
}

.stage-canvas {
  display: block;
  image-rendering: pixelated;
}

.move-layer {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding-bottom: 6px;
  cursor: move;
  touch-action: none;
}

.move-layer.dragging {
  cursor: grabbing;
}

.move-hint {
  max-width: calc(100% - 16px);
  padding: 2px 7px;
  border-radius: 2px;
  background: rgba(0, 0, 0, 0.55);
  color: #ffffff;
  font-size: 10.5px;
  line-height: 1.4;
  text-align: center;
  opacity: 0;
  transition: opacity 0.12s ease-out;
  pointer-events: none;
}

.stage:hover .move-hint,
.move-layer.dragging .move-hint {
  opacity: 1;
}

/* 生成失败时压在画面上，不占布局空间 */
.stage-error {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  max-width: calc(100% - 16px);
  margin: 0;
  padding: 3px 8px;
  border-radius: 3px;
  background: var(--panel);
  color: var(--danger);
  font-size: 11.5px;
  line-height: 1.5;
  text-align: center;
}

/* ── 右：参数面板 ─────────────────────────────────── */
.editor-panel {
  min-width: 0;
}

.panel-group {
  padding-bottom: 7px;
  margin-bottom: 7px;
  border-bottom: 1px solid var(--border-soft);
}

.panel-group:last-child {
  padding-bottom: 0;
  margin-bottom: 0;
  border-bottom: 0;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.panel-head .panel-title {
  margin: 0;
}

.panel-actions {
  display: inline-flex;
  gap: 6px;
}

.panel-actions .btn {
  height: 24px;
  padding: 0 7px;
  font-size: 11.5px;
}

.panel-title {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-strong);
}

/* 四个裁剪输入挤在一行：右侧面板窄，两行两列反而更占高度 */
.crop-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0 6px;
}

.crop-grid .field-label {
  margin-bottom: 3px;
  font-size: 11px;
}

.crop-grid .input {
  padding: 5px 5px;
  font-size: 12px;
  text-align: center;
}

.scale-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 8px;
}

.panel-group .field {
  margin-bottom: 8px;
}

.scale-field .input {
  padding: 5px 6px;
  font-size: 12px;
}

.scale-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.scale-tools .checkbox-line {
  margin: 0;
  font-size: 12px;
  white-space: nowrap;
}

.percent-group {
  display: inline-flex;
  flex: 1;
  gap: 4px;
  min-width: 0;
}

.percent-group .btn {
  flex: 1;
  height: 26px;
  padding: 0 2px;
  font-size: 11px;
}

.algorithm-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.algorithm-row .field-label {
  margin: 0;
  white-space: nowrap;
}

.algorithm-row .select {
  flex: 1;
  min-width: 0;
  padding: 4px 6px;
  font-size: 12px;
}

.fill-block {
  margin-top: 9px;
  padding-top: 8px;
  border-top: 1px solid var(--border-soft);
}

.fill-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.fill-label {
  font-size: 11.5px;
  color: var(--muted);
}

.fill-row .checkbox-line {
  margin-top: 0;
  font-size: 12px;
}

.fill-color-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 7px;
}

.color-text {
  width: 90px;
  flex: 0 0 90px;
  padding: 4px 6px;
  font-size: 12px;
  text-transform: lowercase;
}

.color-picker {
  flex: 0 0 26px;
  width: 26px;
  height: 26px;
  padding: 2px;
  border: 1px solid var(--input-border);
  border-radius: 3px;
  background: var(--input-bg);
  cursor: pointer;
}

.disabled {
  color: var(--faint);
}

.panel-group .action-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 6px;
}

.quality-field {
  margin-top: 8px;
}

.quality-field input[type='range'] {
  width: 100%;
  accent-color: var(--accent);
}

.output-line {
  margin: 0 0 4px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--muted);
}

/* 保存按钮与右侧提示之间留出明确间距，避免挤在一起 */
.save-row {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
  margin-top: 10px;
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

.checkbox-line {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: var(--text);
  cursor: pointer;
}

.checkbox-line input[type='radio'],
.checkbox-line input[type='checkbox'] {
  accent-color: var(--accent);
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

@media (max-width: 980px) {
  .editor-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
