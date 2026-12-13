/**
 * BMP 编码与回读解码（纯逻辑，不依赖 DOM）。
 *
 * 默认格式 `rgb565-56` 使用 56 字节 BITMAPV3INFOHEADER + BI_BITFIELDS，
 * 与工程内现有 BMP 资源的结构一致。
 *
 * 与直觉不同的两处是嵌入式资源的实际约定，不要“顺手优化”：
 * 1. 通道量化是「缩放到满量程后四舍五入」，不是位移截断（`c >> 3` 会错 67%）；
 * 2. 文件尾固定多 2 个 0 字节，并且这 2 字节计入 biSizeImage。
 */

/** 支持的像素格式。BGR 系列按用户要求不提供。 */
export type PixelFormat =
  | 'rgb565-56'
  | 'rgb565-40'
  | 'rgb555'
  | 'argb1555'
  | 'gray8'
  | 'rgb332'
  | 'rgb888'
  | 'argb8888';

/** BMP 允许的位深；具体格式只开放其中一部分。 */
export type BitDepth = 8 | 16 | 24 | 32;

export interface BmpOptions {
  format: PixelFormat;
  /** 位深，必须是该格式支持的档位之一 */
  bits: BitDepth;
  /** 无 alpha 格式的合成背景色，0..255 */
  background: [number, number, number];
  /** ARGB1555：alpha 不低于该值时置 alpha 位，0..255 */
  alphaThreshold: number;
  /** ARGB8888：true 原样保留 alpha，false 合成到背景色并置 alpha=255 */
  preserveAlpha: boolean;
}

export interface BmpInfo {
  width: number;
  height: number;
  bitsPerPixel: number;
  /** 每行字节数（4 字节对齐） */
  stride: number;
  /** 像素数据在文件中的起始偏移 */
  pixelOffset: number;
  /** 文件总字节数 */
  byteLength: number;
  /** 调色板字节数（8 位格式为 1024，其余为 0） */
  paletteBytes: number;
  masks: readonly [number, number, number, number];
}

export interface BmpEncodeResult {
  /** 出错时为空数组 */
  bytes: Uint8Array<ArrayBuffer>;
  info: BmpInfo | null;
  error: string;
}

export interface BmpDecodeResult {
  /** 出错时为空数组 */
  rgba: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
  /** 该 BMP 是否带 alpha 通道（用于预览时铺棋盘格） */
  hasAlpha: boolean;
  error: string;
}

/** 单边与总像素上限：超过时 WebView 分配 canvas 会很不稳定，直接拒绝。 */
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 24_000_000;

/** 参考样本写入的每米像素数：72 DPI = 2834.6，取整为 2834。 */
const PPM = 2834;

/** 文件尾补的 2 个 0 字节，且计入 biSizeImage（与参考样本一致）。 */
const TAIL_BYTES = 2;

const BI_RGB = 0;
const BI_BITFIELDS = 3;

/** 8 位格式固定写满 256 色调色板。 */
const PALETTE_ENTRIES = 256;
const PALETTE_BYTES = PALETTE_ENTRIES * 4;

interface FormatSpec {
  /** 该格式允许的位深，第一项为默认值 */
  depths: readonly BitDepth[];
  headerSize: 40 | 56;
  compression: typeof BI_RGB | typeof BI_BITFIELDS;
  masks: readonly [number, number, number, number];
  /** 保留 alpha 的格式（ARGB1555 / ARGB8888） */
  keepsAlpha: boolean;
}

/**
 * 格式与位深是两层概念：格式决定颜色布局与文件头写法，位深决定每像素占几字节。
 * RGB888 同时开放 24 位（BGR）与 32 位（BGRX）两档，其余格式只有一档。
 */
const FORMATS: Record<PixelFormat, FormatSpec> = {
  'rgb565-56': {
    depths: [16],
    headerSize: 56,
    compression: BI_BITFIELDS,
    masks: [0xf800, 0x07e0, 0x001f, 0],
    keepsAlpha: false,
  },
  'rgb565-40': {
    depths: [16],
    headerSize: 40,
    compression: BI_BITFIELDS,
    masks: [0xf800, 0x07e0, 0x001f, 0],
    keepsAlpha: false,
  },
  rgb555: {
    depths: [16],
    headerSize: 40,
    compression: BI_RGB,
    masks: [0, 0, 0, 0],
    keepsAlpha: false,
  },
  argb1555: {
    depths: [16],
    headerSize: 56,
    compression: BI_BITFIELDS,
    masks: [0x7c00, 0x03e0, 0x001f, 0x8000],
    keepsAlpha: true,
  },
  gray8: {
    depths: [8],
    headerSize: 40,
    compression: BI_RGB,
    masks: [0, 0, 0, 0],
    keepsAlpha: false,
  },
  rgb332: {
    depths: [8],
    headerSize: 40,
    compression: BI_RGB,
    masks: [0, 0, 0, 0],
    keepsAlpha: false,
  },
  rgb888: {
    depths: [24, 32],
    headerSize: 40,
    compression: BI_RGB,
    masks: [0, 0, 0, 0],
    keepsAlpha: false,
  },
  argb8888: {
    depths: [32],
    headerSize: 56,
    compression: BI_BITFIELDS,
    masks: [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000],
    keepsAlpha: true,
  },
};

/** 界面下拉用的格式清单，顺序即展示顺序。 */
export const PIXEL_FORMATS: readonly {
  value: PixelFormat;
  label: string;
  depths: readonly BitDepth[];
  note: string;
}[] = [
  {
    value: 'rgb565-56',
    label: 'RGB565（56 字节 V3 头）',
    depths: FORMATS['rgb565-56'].depths,
    note: 'BITMAPV3INFOHEADER（4 个掩码写在头内）+ BI_BITFIELDS，像素偏移 70',
  },
  {
    value: 'rgb565-40',
    label: 'RGB565（40 字节头）',
    depths: FORMATS['rgb565-40'].depths,
    note: 'BITMAPINFOHEADER + 3 个掩码跟在头后，像素偏移 66',
  },
  {
    value: 'rgb555',
    label: 'RGB555（X1R5G5B5）',
    depths: FORMATS.rgb555.depths,
    note: 'BI_RGB，最高位空 1 位，不写掩码，像素偏移 54',
  },
  {
    value: 'argb1555',
    label: 'ARGB1555',
    depths: FORMATS.argb1555.depths,
    note: '1 位 alpha 在最高位，按阈值判定，像素偏移 70',
  },
  {
    value: 'gray8',
    label: '灰度 256（8 位调色板）',
    depths: FORMATS.gray8.depths,
    note: '256 级灰阶调色板，按亮度取整，像素偏移 1078',
  },
  {
    value: 'rgb332',
    label: 'RGB332（8 位调色板）',
    depths: FORMATS.rgb332.depths,
    note: '256 色调色板，R/G 各 3 位、B 2 位，像素偏移 1078',
  },
  {
    value: 'rgb888',
    label: 'RGB888',
    depths: FORMATS.rgb888.depths,
    note: '24 位为 BGR；32 位为 BGRX（第 4 字节固定 0），像素偏移 54',
  },
  {
    value: 'argb8888',
    label: 'ARGB8888',
    depths: FORMATS.argb8888.depths,
    note: '0xAARRGGBB，文件中按 B G R A 字节顺序，像素偏移 70',
  },
];

/** 某格式的默认位深（位深下拉的第一项）；未知格式返回 16。 */
export function defaultBitsFor(format: PixelFormat): BitDepth {
  return FORMATS[format]?.depths[0] ?? 16;
}

/** 某格式支持的位深列表；未知格式返回空数组。 */
export function depthsFor(format: PixelFormat): readonly BitDepth[] {
  return FORMATS[format]?.depths ?? [];
}

/** 把 0..255 缩放到 bits 位并按四舍五入取整（参考样本的量化方式）。 */
export function quantizeChannel(value: number, bits: number): number {
  const max = (1 << bits) - 1;
  return Math.floor((value * max + 127) / 255);
}

/** 把 5/6/3/2 位分量展开回 0..255，用于生成调色板。 */
export function expandChannel(value: number, bits: number): number {
  if (bits <= 0) return 0;
  if (bits >= 8) return value & 0xff;
  const max = (1 << bits) - 1;
  return Math.round((value * 255) / max);
}

/** 透明像素按背景色合成（参考样本的混合方式）。 */
export function compositeChannel(value: number, alpha: number, background: number): number {
  return Math.floor((value * alpha + background * (255 - alpha) + 127) / 255);
}

/** 亮度（ITU-R BT.601 加权）；灰度格式用它把彩色降到 8 位灰阶。 */
export function lumaOf(r: number, g: number, b: number): number {
  return Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
}

/** 生成 8 位格式的调色板（B G R 0 顺序，256 项）。 */
function buildPalette(format: PixelFormat): Uint8Array<ArrayBuffer> {
  const palette = new Uint8Array(PALETTE_BYTES);
  for (let index = 0; index < PALETTE_ENTRIES; index++) {
    let r: number;
    let g: number;
    let b: number;
    if (format === 'gray8') {
      r = index;
      g = index;
      b = index;
    } else {
      // RGB332：高 3 位 R、随后 3 位 G、低 2 位 B
      r = expandChannel((index >> 5) & 0x07, 3);
      g = expandChannel((index >> 2) & 0x07, 3);
      b = expandChannel(index & 0x03, 2);
    }
    const offset = index * 4;
    palette[offset] = b;
    palette[offset + 1] = g;
    palette[offset + 2] = r;
    palette[offset + 3] = 0;
  }
  return palette;
}

/** 解析 #RGB / #RRGGBB / RRGGBB；失败返回 null。 */
export function parseHexColor(raw: string): [number, number, number] | null {
  const text = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(text)) return null;
  return [
    Number.parseInt(text.slice(0, 2), 16),
    Number.parseInt(text.slice(2, 4), 16),
    Number.parseInt(text.slice(4, 6), 16),
  ];
}

/** 把 [r,g,b] 转成 #rrggbb，供 <input type="color"> 使用。 */
export function toHexColor(color: readonly [number, number, number]): string {
  return `#${color.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** 尺寸合法性检查；合法返回空字符串。 */
export function validateImageSize(width: number, height: number): string {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return '图片尺寸无效';
  }
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
    return `图片单边不能超过 ${MAX_IMAGE_SIDE} 像素`;
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    return `图片总像素不能超过 ${(MAX_IMAGE_PIXELS / 1_000_000).toFixed(0)} 万`;
  }
  return '';
}

function rowStride(width: number, bitsPerPixel: number): number {
  return ((width * bitsPerPixel + 31) >> 5) << 2;
}

/** 40 字节头 + BI_BITFIELDS 时，3 个 mask 紧跟在头之后。 */
function extraMaskBytes(spec: FormatSpec): number {
  return spec.headerSize === 40 && spec.compression === BI_BITFIELDS ? 12 : 0;
}

/**
 * 把 RGBA 图像编码为 BMP。
 *
 * `rgba` 必须是**非预乘**的 RGBA，长度恰好 width × height × 4。
 * 出错时不抛异常，返回 `{ error }`，界面直接展示。
 */
export function encodeBmp(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: BmpOptions,
): BmpEncodeResult {
  const fail = (error: string): BmpEncodeResult => ({
    bytes: new Uint8Array(0),
    info: null,
    error,
  });

  const sizeError = validateImageSize(width, height);
  if (sizeError) return fail(sizeError);

  const spec = FORMATS[options.format];
  if (!spec) return fail('不支持的像素格式');
  if (!spec.depths.includes(options.bits)) {
    return fail(`${options.bits} 位不支持该格式，可选 ${spec.depths.join(' / ')} 位`);
  }
  if (rgba.length !== width * height * 4) {
    return fail('图像数据长度与尺寸不匹配');
  }
  if (!Array.isArray(options.background) || options.background.length !== 3) {
    return fail('背景色无效');
  }

  const bits = options.bits;
  const threshold = Math.min(255, Math.max(0, Math.round(options.alphaThreshold)));
  const [bgR, bgG, bgB] = options.background;
  const isPalette = options.format === 'gray8' || options.format === 'rgb332';
  const palette = isPalette ? buildPalette(options.format) : null;
  const paletteBytes = palette ? palette.length : 0;

  const stride = rowStride(width, bits);
  const pixelOffset = 14 + spec.headerSize + extraMaskBytes(spec) + paletteBytes;
  const imageSize = stride * height + TAIL_BYTES;
  const byteLength = pixelOffset + imageSize;

  const bytes = new Uint8Array(byteLength);
  const view = new DataView(bytes.buffer);

  // ── 文件头（14 字节） ──
  bytes[0] = 0x42; // B
  bytes[1] = 0x4d; // M
  view.setUint32(2, byteLength, true);
  view.setUint32(6, 0, true);
  view.setUint32(10, pixelOffset, true);

  // ── DIB 头 ──
  view.setUint32(14, spec.headerSize, true);
  view.setInt32(18, width, true);
  // 正高度 = 自下而上，与参考样本一致
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bits, true);
  view.setUint32(30, spec.compression, true);
  view.setUint32(34, imageSize, true);
  view.setInt32(38, PPM, true);
  view.setInt32(42, PPM, true);
  // 8 位调色板格式必须写明实际用到的颜色数，解析器据此决定调色板长度
  view.setUint32(46, palette ? PALETTE_ENTRIES : 0, true);
  view.setUint32(50, 0, true);

  if (spec.headerSize === 56) {
    for (let i = 0; i < 4; i++) view.setUint32(54 + i * 4, spec.masks[i], true);
  } else if (spec.compression === BI_BITFIELDS) {
    for (let i = 0; i < 3; i++) view.setUint32(54 + i * 4, spec.masks[i], true);
  }

  if (palette) bytes.set(palette, 14 + spec.headerSize + extraMaskBytes(spec));

  // ── 像素数据：自下而上，每行 4 字节对齐，行尾补 0 ──
  for (let row = 0; row < height; row++) {
    const sourceY = height - 1 - row;
    let cursor = pixelOffset + row * stride;

    for (let x = 0; x < width; x++) {
      const offset = (sourceY * width + x) * 4;
      const r = rgba[offset];
      const g = rgba[offset + 1];
      const b = rgba[offset + 2];
      const a = rgba[offset + 3];

      if (bits === 8) {
        // 8 位格式没有 alpha：先合成到背景色再降位
        const cr = compositeChannel(r, a, bgR);
        const cg = compositeChannel(g, a, bgG);
        const cb = compositeChannel(b, a, bgB);
        if (options.format === 'gray8') {
          bytes[cursor++] = lumaOf(cr, cg, cb);
        } else {
          bytes[cursor++] =
            (quantizeChannel(cr, 3) << 5) |
            (quantizeChannel(cg, 3) << 2) |
            quantizeChannel(cb, 2);
        }
        continue;
      }

      if (bits === 16) {
        let value: number;
        if (options.format === 'argb1555') {
          value =
            ((a >= threshold ? 1 : 0) << 15) |
            (quantizeChannel(r, 5) << 10) |
            (quantizeChannel(g, 5) << 5) |
            quantizeChannel(b, 5);
        } else if (options.format === 'rgb555') {
          value =
            (quantizeChannel(compositeChannel(r, a, bgR), 5) << 10) |
            (quantizeChannel(compositeChannel(g, a, bgG), 5) << 5) |
            quantizeChannel(compositeChannel(b, a, bgB), 5);
        } else {
          // RGB565 两种头写法共用同一套像素布局
          value =
            (quantizeChannel(compositeChannel(r, a, bgR), 5) << 11) |
            (quantizeChannel(compositeChannel(g, a, bgG), 6) << 5) |
            quantizeChannel(compositeChannel(b, a, bgB), 5);
        }
        view.setUint16(cursor, value, true);
        cursor += 2;
        continue;
      }

      // 24 / 32 位：文件内字节序为 B G R [A 或 X]
      let pr: number;
      let pg: number;
      let pb: number;
      let pa: number;
      if (options.format === 'argb8888' && options.preserveAlpha) {
        pr = r;
        pg = g;
        pb = b;
        pa = a;
      } else {
        pr = compositeChannel(r, a, bgR);
        pg = compositeChannel(g, a, bgG);
        pb = compositeChannel(b, a, bgB);
        // 24 位无 alpha；32 位的 RGB888 用 X 字节占位，固定写 0
        pa = bits === 32 && options.format === 'argb8888' ? 255 : 0;
      }
      bytes[cursor++] = pb;
      bytes[cursor++] = pg;
      bytes[cursor++] = pr;
      if (bits === 32) bytes[cursor++] = pa;
    }
    // cursor 之后到 rowStart + stride 的填充字节保持 0
  }

  return {
    bytes,
    info: {
      width,
      height,
      bitsPerPixel: bits,
      stride,
      pixelOffset,
      byteLength,
      paletteBytes,
      masks: spec.masks,
    },
    error: '',
  };
}

/** 从掩码取出右移位数与有效位宽（掩码必须是连续的一段）。 */
function maskInfo(mask: number): { shift: number; bits: number } {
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
  return { shift, bits };
}

/** 位复制展开：显示端把 5/6 位分量还原到 8 位时普遍这么做。 */
function replicateChannel(value: number, bits: number): number {
  if (bits <= 0) return 0;
  if (bits >= 8) return value & 0xff;
  const shift = 8 - bits;
  return ((value << shift) | (value >>> (bits - shift))) & 0xff;
}

function extractChannel(word: number, mask: number): number {
  const { shift, bits } = maskInfo(mask);
  if (bits === 0) return 0;
  return replicateChannel((word >>> shift) & ((1 << bits) - 1), bits);
}

/**
 * 把本工具生成的 BMP 解回 RGBA，用于“所见即所存”的预览。
 * 支持 8（调色板）/ 16 / 24 / 32 位、BI_RGB 与 BI_BITFIELDS、正负高度。
 */
export function decodeBmp(bytes: Uint8Array): BmpDecodeResult {
  const fail = (error: string): BmpDecodeResult => ({
    rgba: new Uint8ClampedArray(0),
    width: 0,
    height: 0,
    hasAlpha: false,
    error,
  });

  if (bytes.length < 54 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return fail('不是有效的 BMP 文件');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const headerSize = view.getUint32(14, true);
  const width = view.getInt32(18, true);
  const signedHeight = view.getInt32(22, true);
  const bitsPerPixel = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  const height = Math.abs(signedHeight);
  const bottomUp = signedHeight > 0;

  if (width <= 0 || height <= 0) return fail('BMP 尺寸无效');
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return fail('BMP 尺寸超出上限');
  if (width * height > MAX_IMAGE_PIXELS) return fail('BMP 像素数超出上限');
  if (![1, 4, 8, 16, 24, 32].includes(bitsPerPixel)) {
    return fail(`暂不支持 ${bitsPerPixel} 位 BMP`);
  }
  if (compression !== BI_RGB && compression !== BI_BITFIELDS) {
    // BI_RLE4 / BI_RLE8 在嵌入式老资源里偶有出现，等有实际样本再实现
    return fail(`暂不支持该压缩方式的 BMP（biCompression = ${compression}）`);
  }
  if (headerSize < 40 || bytes.length <= pixelOffset) return fail('BMP 头部不完整');

  let masks: [number, number, number, number];
  if (compression === BI_BITFIELDS) {
    if (headerSize >= 56) {
      masks = [
        view.getUint32(54, true),
        view.getUint32(58, true),
        view.getUint32(62, true),
        view.getUint32(66, true),
      ];
    } else {
      if (bytes.length < 66) return fail('BMP 掩码不完整');
      masks = [view.getUint32(54, true), view.getUint32(58, true), view.getUint32(62, true), 0];
    }
  } else if (bitsPerPixel === 16) {
    masks = [0x7c00, 0x03e0, 0x001f, 0];
  } else if (bitsPerPixel === 32) {
    masks = [0x00ff0000, 0x0000ff00, 0x000000ff, 0];
  } else {
    masks = [0, 0, 0, 0];
  }

  // 1 / 4 / 8 位是调色板格式：调色板紧跟在 DIB 头之后，
  // biClrUsed 为 0 时按 2^bpp 满额处理。
  let palette: Uint8Array | null = null;
  if (bitsPerPixel <= 8) {
    const capacity = 1 << bitsPerPixel;
    const used = view.getUint32(46, true) || capacity;
    const paletteStart = 14 + headerSize;
    const count = Math.min(used, capacity);
    if (paletteStart + count * 4 > bytes.length) return fail('BMP 调色板不完整');
    palette = bytes.subarray(paletteStart, paletteStart + count * 4);
  }

  const bytesPerPixel = bitsPerPixel / 8;
  const stride = rowStride(width, bitsPerPixel);
  if (pixelOffset + stride * height > bytes.length) return fail('BMP 像素数据不完整');

  /** 按调色板索引写一个像素；索引越界时按黑色处理，避免越界读。 */
  const writePalettePixel = (target: number, index: number): void => {
    const entry = index * 4;
    if (palette && entry + 2 < palette.length) {
      rgba[target] = palette[entry + 2];
      rgba[target + 1] = palette[entry + 1];
      rgba[target + 2] = palette[entry];
    }
    rgba[target + 3] = 255;
  };

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sourceRow = bottomUp ? height - 1 - y : y;
    let cursor = pixelOffset + sourceRow * stride;
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;

      if (bitsPerPixel === 1) {
        // 每字节 8 个像素，最高位是整行最左边的像素
        const byte = bytes[cursor + (x >> 3)];
        const index = (byte >> (7 - (x & 7))) & 1;
        writePalettePixel(target, index);
        continue;
      }

      if (bitsPerPixel === 4) {
        // 每字节 2 个像素，高 4 位在左
        const byte = bytes[cursor + (x >> 1)];
        const index = (x & 1) === 0 ? byte >> 4 : byte & 0x0f;
        writePalettePixel(target, index);
        continue;
      }

      if (bitsPerPixel === 8) {
        writePalettePixel(target, bytes[cursor + x]);
        continue;
      }

      if (bitsPerPixel === 24) {
        const at = cursor + x * 3;
        rgba[target] = bytes[at + 2];
        rgba[target + 1] = bytes[at + 1];
        rgba[target + 2] = bytes[at];
        rgba[target + 3] = 255;
        continue;
      }

      const at = cursor + x * bytesPerPixel;
      const word = bitsPerPixel === 16 ? view.getUint16(at, true) : view.getUint32(at, true);
      rgba[target] = extractChannel(word, masks[0]);
      rgba[target + 1] = extractChannel(word, masks[1]);
      rgba[target + 2] = extractChannel(word, masks[2]);
      rgba[target + 3] = masks[3] ? extractChannel(word, masks[3]) : 255;
    }
  }

  return {
    rgba,
    width,
    height,
    hasAlpha: masks[3] !== 0,
    error: '',
  };
}

/** 默认参数：RGB565（56 字节头）、黑底、alpha 阈值 128、ARGB8888 保留 alpha。 */
export function defaultBmpOptions(): BmpOptions {
  return {
    format: 'rgb565-56',
    bits: 16,
    background: [0, 0, 0],
    alphaThreshold: 128,
    preserveAlpha: true,
  };
}
