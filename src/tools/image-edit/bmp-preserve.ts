/**
 * 保持 BMP 原始结构的重编码。
 *
 * 与「BMP 转换」工具的目标不同：这里不做格式转换，只把编辑后的 RGBA 按
 * **原文件自己的头、掩码、调色板与像素布局**写回去。实现方式是原样复制
 * `0 ~ biOffBits` 的前缀，只改 4 个与尺寸/长度有关的字段，因此 40 / 52 / 56 /
 * 108 / 124 字节头、保留字段、头内空隙、调色板都不会被改写。
 *
 * 支持 1 / 4 / 8 / 16 / 24 / 32 位、BI_RGB 与 BI_BITFIELDS、正负 biHeight。
 * 压缩（RLE 等）与不连续掩码在解析阶段直接拒绝，避免写出一份坏文件。
 */

export interface BmpLayout {
  width: number;
  height: number;
  /** biHeight < 0：像素自上而下存储 */
  topDown: boolean;
  bitsPerPixel: 1 | 4 | 8 | 16 | 24 | 32;
  compression: 0 | 3;
  headerSize: number;
  /** 像素数据起始偏移（bfOffBits），前缀长度即此值 */
  pixelOffset: number;
  paletteBytes: number;
  masks: readonly [number, number, number, number];
  /** 是否带 alpha 掩码（决定能否做透明填充） */
  hasAlpha: boolean;
  /**
   * 32 位 BI_RGB 的 X 字节约定：原文件多数像素为 0 就写 0，否则写 255。
   * 保留这个约定才能让编辑前后的像素字节含义一致。
   */
  xByte: number;
  /** 原文件像素数据之后多出的字节数，重写时保持同样的尾部 */
  tailBytes: number;
  fileSize: number;
  /**
   * biSizeImage 与原像素数据长度的差值：
   * 0 = 只含像素（或原本就与像素等长），tailBytes = 含尾部，其余值原样保留差值。
   * biSizeImage 为 0 时单独用 `imageSizeZero` 表示，不参与加法。
   */
  imageSizeDelta: number;
  imageSizeZero: boolean;
  palette: readonly (readonly [number, number, number])[];
}

export interface BmpLayoutResult {
  layout: BmpLayout | null;
  error: string;
}

const BI_RGB = 0;
const BI_BITFIELDS = 3;

function fail(error: string): BmpLayoutResult {
  return { layout: null, error };
}

function rowStride(width: number, bitsPerPixel: number): number {
  return ((width * bitsPerPixel + 31) >> 5) << 2;
}

function maskInfo(mask: number): { shift: number; bits: number } | null {
  let value = mask >>> 0;
  let shift = 0;
  while (value !== 0 && (value & 1) === 0) {
    value >>>= 1;
    shift++;
  }
  let bits = 0;
  while ((value & 1) === 1) {
    bits++;
    value >>>= 1;
  }
  // 掩码必须是一段连续位；中间再出现 1 说明布局无法用简单位移量化
  return value === 0 ? { shift, bits } : null;
}

function validMasks(masks: readonly number[], bitsPerPixel: number): boolean {
  // 16 位 BMP 的掩码必须落在低 16 位；32 位允许满 32 位，不能走 1<<32（会回绕成 1）
  const limit = bitsPerPixel < 32 ? (1 << bitsPerPixel) - 1 : 0xffffffff;
  for (let i = 0; i < 4; i++) {
    const mask = masks[i] >>> 0;
    if (mask === 0) {
      if (i < 3) return false;
      continue;
    }
    if (maskInfo(mask) === null) return false;
    if ((mask & ~limit) !== 0) return false;
  }
  return true;
}

/** 解析 BMP 的结构信息；只读取头部，不复制像素。 */
export function parseBmpLayout(bytes: Uint8Array): BmpLayoutResult {
  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return fail('不是有效的 BMP 文件');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fileSize = view.getUint32(2, true);
  const pixelOffset = view.getUint32(10, true);
  const headerSize = view.getUint32(14, true);
  const width = view.getInt32(18, true);
  const signedHeight = view.getInt32(22, true);
  const bitsPerPixel = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  const sizeImage = view.getUint32(34, true);

  if (width <= 0 || signedHeight === 0) return fail('BMP 尺寸无效');
  if (![1, 4, 8, 16, 24, 32].includes(bitsPerPixel)) {
    return fail(`暂不支持 ${bitsPerPixel} 位 BMP`);
  }
  if (compression !== BI_RGB && compression !== BI_BITFIELDS) {
    return fail('仅支持无压缩 BMP（BI_RGB / BI_BITFIELDS），RLE 等压缩格式无法原样保留');
  }
  if (headerSize < 40 || 14 + headerSize > bytes.length) {
    return fail('BMP 头部不完整');
  }

  let masks: [number, number, number, number];
  if (compression === BI_BITFIELDS) {
    if (headerSize >= 52) {
      if (bytes.length < 66) return fail('BMP 掩码不完整');
      masks = [
        view.getUint32(54, true),
        view.getUint32(58, true),
        view.getUint32(62, true),
        headerSize >= 56 && bytes.length >= 70 ? view.getUint32(66, true) : 0,
      ];
    } else {
      // 40 字节头 + BI_BITFIELDS：3 个掩码紧跟在 DIB 头之后
      if (bytes.length < 66) return fail('BMP 掩码不完整');
      masks = [view.getUint32(54, true), view.getUint32(58, true), view.getUint32(62, true), 0];
    }
    if (!validMasks(masks, bitsPerPixel)) return fail('BMP 掩码不是连续位，暂不支持');
  } else if (bitsPerPixel === 16) {
    // BI_RGB 的 16 位按 X1R5G5B5 处理，与仓库内解码规则一致
    masks = [0x7c00, 0x03e0, 0x001f, 0];
  } else if (bitsPerPixel === 32) {
    masks = [0x00ff0000, 0x0000ff00, 0x000000ff, 0];
  } else {
    masks = [0, 0, 0, 0];
  }

  let paletteBytes = 0;
  const palette: [number, number, number][] = [];
  if (bitsPerPixel <= 8) {
    const capacity = 1 << bitsPerPixel;
    const used = view.getUint32(46, true) || capacity;
    const count = Math.min(used, capacity);
    const extraMaskBytes = compression === BI_BITFIELDS && headerSize < 52 ? 12 : 0;
    const paletteStart = 14 + headerSize + extraMaskBytes;
    if (paletteStart + count * 4 > bytes.length) return fail('BMP 调色板不完整');
    paletteBytes = count * 4;
    for (let i = 0; i < count; i++) {
      const offset = paletteStart + i * 4;
      palette.push([bytes[offset + 2], bytes[offset + 1], bytes[offset]]);
    }
  }

  const height = Math.abs(signedHeight);
  const stride = rowStride(width, bitsPerPixel);
  // 40 字节头配 BI_BITFIELDS 时，3 个掩码占 12 字节，必须算进最小像素偏移
  const extraMaskBytes = compression === BI_BITFIELDS && headerSize < 52 ? 12 : 0;
  if (pixelOffset < 14 + headerSize + extraMaskBytes + paletteBytes) {
    return fail('BMP 像素偏移无效');
  }
  if (pixelOffset + stride * height > bytes.length) return fail('BMP 像素数据不完整');

  const tailBytes = bytes.length - (pixelOffset + stride * height);
  const pixelBytes = stride * height;

  // 32 位 BI_RGB 的第 4 字节是 X。抽样看看原文件习惯写 0 还是 255，
  // 重写时沿用同一约定，避免编辑过的区域与未编辑区域出现两种写法。
  let xByte = 0;
  if (bitsPerPixel === 32 && compression === BI_RGB) {
    let sum = 0;
    let count = 0;
    outer: for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        sum += bytes[pixelOffset + y * stride + x * 4 + 3];
        count++;
        if (count >= 4096) break outer;
      }
    }
    if (count > 0 && sum / count > 127) xByte = 255;
  }

  return {
    layout: {
      width,
      height,
      topDown: signedHeight < 0,
      bitsPerPixel: bitsPerPixel as BmpLayout['bitsPerPixel'],
      compression: compression as 0 | 3,
      headerSize,
      pixelOffset,
      paletteBytes,
      masks,
      hasAlpha: compression === BI_BITFIELDS && masks[3] !== 0,
      xByte,
      tailBytes,
      fileSize,
      // 常见写法就是「像素长度」或「像素 + 尾部」；异常值也保留差值，不擅自归零
      imageSizeDelta: sizeImage === 0 ? 0 : sizeImage - pixelBytes,
      imageSizeZero: sizeImage === 0,
      palette,
    },
    error: '',
  };
}

/** 按掩码把 8 位分量量化并移到目标位置。 */
function packChannel(value: number, mask: number): number {
  const info = maskInfo(mask);
  if (!info || info.bits === 0) return 0;
  const max = (1 << info.bits) - 1;
  // 与 BMP 工具相同的「缩放到满量程后四舍五入」，不是位移截断
  const quantized = Math.floor((value * max + 127) / 255);
  return (quantized << info.shift) >>> 0;
}

/** 调色板就近匹配；用 15 位颜色缓存把查找次数压到可接受范围。 */
function createPaletteMatcher(palette: readonly (readonly [number, number, number])[]) {
  const cache = new Int16Array(32768).fill(-1);
  return (r: number, g: number, b: number): number => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const cached = cache[key];
    if (cached >= 0) return cached;

    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let i = 0; i < palette.length; i++) {
      const [pr, pg, pb] = palette[i];
      const dr = pr - r;
      const dg = pg - g;
      const db = pb - b;
      const distance = dr * dr + dg * dg + db * db;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    cache[key] = best;
    return best;
  };
}

/** 编辑后的 BMP 文件长度（含原文件同样的尾部字节）。 */
export function bmpOutputByteLength(layout: BmpLayout, width: number, height: number): number {
  return layout.pixelOffset + rowStride(width, layout.bitsPerPixel) * height + layout.tailBytes;
}

export interface BmpEncodeResult {
  bytes: Uint8Array<ArrayBuffer>;
  error: string;
}

/**
 * 把 RGBA 按原 BMP 布局写回。
 *
 * `original` 必须是解析出 `layout` 的那份原始字节；前缀逐字节复制后只改：
 * bfSize(2)、biWidth(18)、biHeight(22)、biSizeImage(34)。
 */
export function encodeBmpPreserving(
  original: Uint8Array,
  layout: BmpLayout,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): BmpEncodeResult {
  const fail = (error: string): BmpEncodeResult => ({
    bytes: new Uint8Array(0),
    error,
  });

  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return fail('输出尺寸无效');
  }
  if (rgba.length !== width * height * 4) return fail('图像数据长度与尺寸不匹配');
  if (layout.pixelOffset > original.length) return fail('原 BMP 头部不完整');

  const stride = rowStride(width, layout.bitsPerPixel);
  const imageBytes = stride * height + layout.tailBytes;
  const total = layout.pixelOffset + imageBytes;
  const bytes = new Uint8Array(total);

  // 文件头、DIB 头、掩码、调色板、头部空隙全部原样保留
  bytes.set(original.subarray(0, layout.pixelOffset));
  const view = new DataView(bytes.buffer);

  view.setUint32(2, total, true);
  view.setInt32(18, width, true);
  // 保持原来的行序：正高度自下而上、负高度自上而下
  view.setInt32(22, layout.topDown ? -height : height, true);
  const imageSize = layout.imageSizeZero
    ? 0
    : Math.max(0, stride * height + layout.imageSizeDelta);
  view.setUint32(34, imageSize, true);

  const paletteMatcher =
    layout.bitsPerPixel <= 8 ? createPaletteMatcher(layout.palette) : null;
  const alphaMask = layout.hasAlpha ? layout.masks[3] : 0;

  for (let row = 0; row < height; row++) {
    const sourceY = layout.topDown ? row : height - 1 - row;
    const rowStart = layout.pixelOffset + row * stride;
    let cursor = rowStart;

    for (let x = 0; x < width; x++) {
      const offset = (sourceY * width + x) * 4;
      const r = rgba[offset];
      const g = rgba[offset + 1];
      const b = rgba[offset + 2];
      const a = rgba[offset + 3];

      if (paletteMatcher) {
        const index = paletteMatcher(r, g, b);
        if (layout.bitsPerPixel === 1) {
          bytes[rowStart + (x >> 3)] |= (index & 1) << (7 - (x & 7));
        } else if (layout.bitsPerPixel === 4) {
          bytes[rowStart + (x >> 1)] |= (x & 1) === 0 ? (index & 0x0f) << 4 : index & 0x0f;
        } else {
          bytes[rowStart + x] = index;
        }
        continue;
      }

      if (layout.bitsPerPixel === 16) {
        let value: number;
        if (layout.compression === BI_BITFIELDS) {
          value =
            packChannel(r, layout.masks[0]) |
            packChannel(g, layout.masks[1]) |
            packChannel(b, layout.masks[2]);
          if (alphaMask) value |= packChannel(a, alphaMask);
        } else {
          value = (packChannel(r, 0x7c00) | packChannel(g, 0x03e0) | packChannel(b, 0x001f)) >>> 0;
        }
        view.setUint16(cursor, value >>> 0, true);
        cursor += 2;
        continue;
      }

      if (layout.bitsPerPixel === 24) {
        bytes[cursor++] = b;
        bytes[cursor++] = g;
        bytes[cursor++] = r;
        continue;
      }

      // 32 位：BI_BITFIELDS 按掩码写；BI_RGB 是 BGRX，X 沿用原文件约定
      if (layout.compression === BI_BITFIELDS) {
        let value =
          packChannel(r, layout.masks[0]) |
          packChannel(g, layout.masks[1]) |
          packChannel(b, layout.masks[2]);
        if (alphaMask) value |= packChannel(a, alphaMask);
        view.setUint32(cursor, value >>> 0, true);
      } else {
        bytes[cursor] = b;
        bytes[cursor + 1] = g;
        bytes[cursor + 2] = r;
        bytes[cursor + 3] = layout.xByte;
      }
      cursor += 4;
    }
  }

  return { bytes, error: '' };
}

/** 给界面显示的一句话结构摘要。 */
export function describeBmpLayout(layout: BmpLayout): string {
  const compression = layout.compression === BI_BITFIELDS ? 'BI_BITFIELDS' : 'BI_RGB';
  const order = layout.topDown ? '自上而下' : '自下而上';
  const alpha = layout.hasAlpha ? ' · 含 Alpha 掩码' : '';
  const palette = layout.palette.length > 0 ? ` · ${layout.palette.length} 色调色板` : '';
  return `${layout.headerSize} 字节头 · ${layout.bitsPerPixel} 位 · ${compression} · ${order}${alpha}${palette}`;
}
