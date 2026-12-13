/**
 * 把图片文件解码成非预乘的 RGBA 像素。
 *
 * 只负责「解码」这一层：透明合成、量化、打包都在 bmp.ts 的纯函数里做，
 * 这样同一份算法既能被单测覆盖，也保证预览与导出的结果完全一致。
 *
 * 用 canvas 的 `getImageData` 取原始像素而不是让 canvas 参与合成，
 * 是因为 WebView2 的 canvas 内部使用预乘 alpha，合成后再取回会有 ±1 的误差。
 */

import { decodeBmp } from '../tools/bmp/bmp';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** 支持解码的扩展名，与批量扫描白名单一致。 */
export const SUPPORTED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'bmp'] as const;

/** 文件选择框的 accept 属性，与上面的白名单保持一致。 */
export const ACCEPT_ATTRIBUTE = '.png,.jpg,.jpeg,.bmp,image/png,image/jpeg,image/bmp';

export function isSupportedImageName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return false;
  const extension = name.slice(dot + 1).toLowerCase();
  return (SUPPORTED_EXTENSIONS as readonly string[]).includes(extension);
}

/** 从文件名推断 MIME；用于构造 Blob 与判断解码路径。 */
export function mimeOf(name: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  switch (extension) {
    case 'png':
      return 'image/png';
    case 'bmp':
      return 'image/bmp';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    default:
      return 'application/octet-stream';
  }
}

function createCanvas(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('当前环境不支持 Canvas');
  return context;
}

/**
 * 解码 BMP 字节，走本仓库自己的解码器。
 *
 * **不能用 `createImageBitmap` 解 BMP**：很多工具导出的 32bpp BMP 第 4 字节是
 * `0` 而不是 `255`，浏览器会把它当成全透明。`decodeBmp()` 按「有没有 alpha 掩码」
 * 判断，无掩码强制 alpha = 255，语义可控。
 */
export function decodeBmpSource(bytes: Uint8Array): RgbaImage {
  const decoded = decodeBmp(bytes);
  if (decoded.error) {
    throw new Error(`无法解析该 BMP：${decoded.error}`);
  }
  return { width: decoded.width, height: decoded.height, data: decoded.rgba };
}

/**
 * 解码图片 Blob，返回非预乘 RGBA。
 *
 * `imageOrientation: 'from-image'` 让手机竖拍的 JPEG 按 EXIF 方向摆正，
 * 避免导出的 BMP 上下颠倒或横躺。
 */
export async function decodeImageSource(blob: Blob): Promise<RgbaImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('无法解析该图片，请确认文件未损坏且格式为 PNG / JPG / BMP');
  }

  try {
    const width = bitmap.width;
    const height = bitmap.height;
    if (width <= 0 || height <= 0) throw new Error('图片尺寸无效');

    const context = createCanvas(width, height);
    // 先清空成完全透明，避免 canvas 默认的黑色底影响边缘像素。
    context.clearRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0);

    const imageData = context.getImageData(0, 0, width, height);
    return { width, height, data: imageData.data };
  } finally {
    bitmap.close();
  }
}

/**
 * 按文件类型选择解码路径：BMP 走自己的解码器，其余交给浏览器。
 * `name` 用于判断扩展名，`blob` 是文件的原始字节。
 */
export async function decodeImageFile(name: string, blob: Blob): Promise<RgbaImage> {
  if (name.toLowerCase().endsWith('.bmp')) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return decodeBmpSource(bytes);
  }
  return decodeImageSource(blob);
}
