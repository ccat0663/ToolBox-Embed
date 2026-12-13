/**
 * 图片编辑的纯逻辑：裁剪补边、缩放、尺寸校验。
 *
 * 与 BMP 工具一致，纯函数不碰 DOM，界面只负责把结果画到 canvas。
 * 裁剪与缩放共用一份 RGBA 数据（非预乘），预览和保存走同一条管线。
 */

import type { RgbaImage } from '../../core/image';

/** 与 BMP 工具一致的上限；不跨工具 import，所以这里各自维护一份。 */
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 24_000_000;

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type FillMode = 'transparent' | 'color';

export interface FillOptions {
  mode: FillMode;
  /** 纯色填充时使用的 RGB，0..255 */
  color: readonly [number, number, number];
}

export type ResizeAlgorithm = 'smooth' | 'nearest';

/** 裁剪/缩放结果；data 明确为非共享缓冲，便于直接构造 ImageData。 */
export interface EditImage {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** 输出尺寸合法性检查；合法返回空字符串。 */
export function validateOutputSize(width: number, height: number): string {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return '输出尺寸无效';
  }
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
    return `单边不能超过 ${MAX_IMAGE_SIDE} 像素`;
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    return `总像素不能超过 ${(MAX_IMAGE_PIXELS / 1_000_000).toFixed(0)} 万`;
  }
  return '';
}

/** 整图裁剪框。 */
export function fullCrop(width: number, height: number): CropRect {
  return { x: 0, y: 0, width, height };
}

/**
 * 按裁剪框取出像素，框外区域按填充方式生成。
 *
 * 语义是「逐输出像素取源坐标」：输出 (px, py) 对应源 (x + px, y + py)，
 * 因此负坐标与超出右下角都会自然落到填充分支。
 */
export function cropWithFill(source: RgbaImage, crop: CropRect, fill: FillOptions): EditImage {
  const width = crop.width;
  const height = crop.height;
  const output = new Uint8ClampedArray(width * height * 4);

  if (fill.mode === 'color') {
    const [r, g, b] = fill.color;
    for (let offset = 0; offset < output.length; offset += 4) {
      output[offset] = r;
      output[offset + 1] = g;
      output[offset + 2] = b;
      output[offset + 3] = 255;
    }
  }

  const left = Math.max(0, crop.x);
  const top = Math.max(0, crop.y);
  const right = Math.min(source.width, crop.x + crop.width);
  const bottom = Math.min(source.height, crop.y + crop.height);
  if (right <= left || bottom <= top) return { width, height, data: output };

  const rowBytes = (right - left) * 4;
  for (let y = top; y < bottom; y++) {
    const sourceOffset = (y * source.width + left) * 4;
    const targetOffset = ((y - crop.y) * width + (left - crop.x)) * 4;
    output.set(source.data.subarray(sourceOffset, sourceOffset + rowBytes), targetOffset);
  }

  return { width, height, data: output };
}

interface Tap {
  index: number;
  weight: number;
}

/**
 * 一维重采样权重。
 *
 * 缩小用面积平均（box），放大用双线性；两者都在源坐标里按「目标像素覆盖范围」
 * 计算，因此先裁后缩与先缩后裁的结果一致，不会在边缘漏像素。
 */
function buildTaps(sourceSize: number, targetSize: number): Tap[][] {
  const taps: Tap[][] = new Array(targetSize);
  const scale = sourceSize / targetSize;

  if (targetSize <= sourceSize) {
    for (let i = 0; i < targetSize; i++) {
      const start = i * scale;
      const end = (i + 1) * scale;
      const list: Tap[] = [];
      let total = 0;
      for (let j = Math.floor(start); j < Math.ceil(end); j++) {
        const weight = Math.min(end, j + 1) - Math.max(start, j);
        if (weight <= 0) continue;
        list.push({ index: Math.min(sourceSize - 1, j), weight });
        total += weight;
      }
      for (const tap of list) tap.weight /= total;
      taps[i] = list;
    }
    return taps;
  }

  for (let i = 0; i < targetSize; i++) {
    const position = (i + 0.5) * scale - 0.5;
    const base = Math.floor(position);
    const fraction = position - base;
    const first = Math.min(sourceSize - 1, Math.max(0, base));
    const second = Math.min(sourceSize - 1, Math.max(0, base + 1));
    taps[i] =
      fraction === 0 || first === second
        ? [{ index: first, weight: 1 }]
        : [
            { index: first, weight: 1 - fraction },
            { index: second, weight: fraction },
          ];
  }
  return taps;
}

/** 最近邻取整：目标像素中心映射回源坐标。 */
function resizeNearest(source: RgbaImage, width: number, height: number): EditImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sourceY = Math.min(source.height - 1, Math.floor(((y + 0.5) * source.height) / height));
    for (let x = 0; x < width; x++) {
      const sourceX = Math.min(source.width - 1, Math.floor(((x + 0.5) * source.width) / width));
      const from = (sourceY * source.width + sourceX) * 4;
      data.set(source.data.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/**
 * 平滑缩放：按 alpha 加权后再反预乘。
 *
 * 直接对 RGBA 四通道各自插值会让透明像素的 RGB（通常是 0）渗进边缘，
 * 形成黑边；先乘 alpha 求和、最后除回去可以避免这个问题。
 */
function resizeSmooth(source: RgbaImage, width: number, height: number): EditImage {
  const xTaps = buildTaps(source.width, width);
  const yTaps = buildTaps(source.height, height);
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      let total = 0;

      for (const yTap of yTaps[y]) {
        const rowOffset = yTap.index * source.width * 4;
        for (const xTap of xTaps[x]) {
          const weight = xTap.weight * yTap.weight;
          const offset = rowOffset + xTap.index * 4;
          const a = source.data[offset + 3];
          red += source.data[offset] * a * weight;
          green += source.data[offset + 1] * a * weight;
          blue += source.data[offset + 2] * a * weight;
          alpha += a * weight;
          total += weight;
        }
      }

      const target = (y * width + x) * 4;
      if (total <= 0) continue;
      const a = alpha / total;
      if (a <= 0.5) continue;
      // red / alpha 已经把权重与 alpha 都除掉了，结果直接就是 0..255 的分量
      data[target] = red / alpha;
      data[target + 1] = green / alpha;
      data[target + 2] = blue / alpha;
      data[target + 3] = a;
    }
  }
  return { width, height, data };
}

/** 缩放图像；尺寸与源图完全一致时直接复制，避免不必要的重采样误差。 */
export function resizeImage(
  source: RgbaImage,
  width: number,
  height: number,
  algorithm: ResizeAlgorithm,
): EditImage {
  if (width === source.width && height === source.height) {
    return { width, height, data: new Uint8ClampedArray(source.data) };
  }
  return algorithm === 'nearest'
    ? resizeNearest(source, width, height)
    : resizeSmooth(source, width, height);
}

/** 裁剪框超出源图的部分（像素）；未越界的一边为 0。 */
export function paddingInsets(
  crop: CropRect,
  sourceWidth: number,
  sourceHeight: number,
): { left: number; top: number; right: number; bottom: number } {
  return {
    left: Math.max(0, -crop.x),
    top: Math.max(0, -crop.y),
    right: Math.max(0, crop.x + crop.width - sourceWidth),
    bottom: Math.max(0, crop.y + crop.height - sourceHeight),
  };
}

export function hasPadding(crop: CropRect, sourceWidth: number, sourceHeight: number): boolean {
  const insets = paddingInsets(crop, sourceWidth, sourceHeight);
  return insets.left + insets.top + insets.right + insets.bottom > 0;
}

/** 是否完全没有编辑：保存时可直接输出原文件字节。 */
export function isUnchanged(
  crop: CropRect,
  sourceWidth: number,
  sourceHeight: number,
  outputWidth: number,
  outputHeight: number,
): boolean {
  return (
    crop.x === 0 &&
    crop.y === 0 &&
    crop.width === sourceWidth &&
    crop.height === sourceHeight &&
    outputWidth === sourceWidth &&
    outputHeight === sourceHeight
  );
}

export type CropHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * 拖动裁剪框的手柄；dx / dy 是相对拖动起点的累计位移（单位：源像素）。
 * 对边固定，宽度/高度不足 1 时钳到 1 像素。
 */
export function resizeCrop(
  start: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
): CropRect {
  let { x, y, width, height } = start;
  const right = start.x + start.width;
  const bottom = start.y + start.height;

  if (handle.includes('e')) {
    width = Math.max(1, Math.round(right + dx - x));
  }
  if (handle.includes('w')) {
    x = Math.min(right - 1, Math.round(start.x + dx));
    width = right - x;
  }
  if (handle.includes('s')) {
    height = Math.max(1, Math.round(bottom + dy - y));
  }
  if (handle.includes('n')) {
    y = Math.min(bottom - 1, Math.round(start.y + dy));
    height = bottom - y;
  }

  return { x, y, width, height };
}

/** 整体拖动裁剪框，尺寸不变。 */
export function moveCrop(start: CropRect, dx: number, dy: number): CropRect {
  return {
    x: Math.round(start.x + dx),
    y: Math.round(start.y + dy),
    width: start.width,
    height: start.height,
  };
}

/**
 * 预览舞台的缩放比：工作区（源图与裁剪框的并集）放进上限尺寸内。
 * 小图最多放大 4 倍，避免一个 1×1 的裁剪框被撑满整块预览。
 */
export function fitScale(
  contentWidth: number,
  contentHeight: number,
  maxWidth: number,
  maxHeight: number,
  maxUpscale = 4,
): number {
  if (contentWidth <= 0 || contentHeight <= 0) return 1;
  return Math.min(maxWidth / contentWidth, maxHeight / contentHeight, maxUpscale);
}

/** 解析 #RRGGBB；与 BMP 工具的输入规则保持一致，但不跨工具 import。 */
export function parseHexColor(raw: string): [number, number, number] | null {
  const text = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(text)) return null;
  return [
    Number.parseInt(text.slice(0, 2), 16),
    Number.parseInt(text.slice(2, 4), 16),
    Number.parseInt(text.slice(4, 6), 16),
  ];
}

/**
 * 反色：RGB 取反，alpha 原样保留。
 *
 * 透明像素的 RGB 通常无意义（可能是 0），取反后会变成白色渗进缩放边缘，
 * 所以 alpha 为 0 的像素保持 0 不变，避免出现白边。
 */
export function invertImage(source: RgbaImage): EditImage {
  const data = new Uint8ClampedArray(source.data.length);
  for (let offset = 0; offset < source.data.length; offset += 4) {
    const alpha = source.data[offset + 3];
    data[offset + 3] = alpha;
    // 全透明像素不参与反色，防止后续缩放把白色渗进边缘
    if (alpha === 0) continue;
    data[offset] = 255 - source.data[offset];
    data[offset + 1] = 255 - source.data[offset + 1];
    data[offset + 2] = 255 - source.data[offset + 2];
  }
  return { width: source.width, height: source.height, data };
}

/**
 * 黑白（灰度）：按 BT.601 亮度转成等值 RGB，alpha 原样保留。
 *
 * 用 BT.601 的 0.299/0.587/0.114 权重而不是简单平均，
 * 与 BMP 工具的灰度 256 格式保持一致，避免同一张图两边算出不同灰阶。
 */
export function grayscaleImage(source: RgbaImage): EditImage {
  const data = new Uint8ClampedArray(source.data.length);
  for (let offset = 0; offset < source.data.length; offset += 4) {
    const luma = Math.round(
      source.data[offset] * 0.299 +
        source.data[offset + 1] * 0.587 +
        source.data[offset + 2] * 0.114,
    );
    data[offset] = luma;
    data[offset + 1] = luma;
    data[offset + 2] = luma;
    data[offset + 3] = source.data[offset + 3];
  }
  return { width: source.width, height: source.height, data };
}
