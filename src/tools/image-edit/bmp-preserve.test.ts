import { describe, expect, it } from 'vitest';
import {
  bmpOutputByteLength,
  describeBmpLayout,
  encodeBmpPreserving,
  parseBmpLayout,
} from './bmp-preserve';

const BI_RGB = 0;
const BI_BITFIELDS = 3;

interface FixtureOptions {
  width: number;
  height: number;
  bitsPerPixel: 1 | 4 | 8 | 16 | 24 | 32;
  headerSize?: number;
  compression?: 0 | 3;
  masks?: readonly [number, number, number, number];
  topDown?: boolean;
  palette?: readonly (readonly [number, number, number])[];
  tailBytes?: number;
  imageSizeMode?: 'zero' | 'pixels' | 'tail';
  xByte?: number;
}

function rowStride(width: number, bitsPerPixel: number): number {
  return ((width * bitsPerPixel + 31) >> 5) << 2;
}

/** 构造一个结构完整、像素全 0 的 BMP；测试再按需改写像素区。 */
function buildBmp(options: FixtureOptions): Uint8Array<ArrayBuffer> {
  const {
    width,
    height,
    bitsPerPixel,
    headerSize = bitsPerPixel >= 16 ? 40 : 40,
    compression = BI_RGB,
    masks = [0, 0, 0, 0],
    topDown = false,
    palette = [],
    tailBytes = 0,
    imageSizeMode = 'pixels',
    xByte = 0,
  } = options;

  const extraMasks = compression === BI_BITFIELDS && headerSize === 40 ? 12 : 0;
  const paletteBytes = palette.length * 4;
  const pixelOffset = 14 + headerSize + extraMasks + paletteBytes;
  const stride = rowStride(width, bitsPerPixel);
  const pixelBytes = stride * height;
  const sizeImage =
    imageSizeMode === 'zero' ? 0 : imageSizeMode === 'tail' ? pixelBytes + tailBytes : pixelBytes;
  const fileSize = pixelOffset + pixelBytes + tailBytes;

  const bytes = new Uint8Array(fileSize);
  const view = new DataView(bytes.buffer);

  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  view.setUint32(2, fileSize, true);
  view.setUint32(10, pixelOffset, true);

  view.setUint32(14, headerSize, true);
  view.setInt32(18, width, true);
  view.setInt32(22, topDown ? -height : height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bitsPerPixel, true);
  view.setUint32(30, compression, true);
  view.setUint32(34, sizeImage, true);
  view.setInt32(38, 2834, true);
  view.setInt32(42, 2834, true);
  view.setUint32(46, palette.length, true);

  if (compression === BI_BITFIELDS) {
    view.setUint32(54, masks[0], true);
    view.setUint32(58, masks[1], true);
    view.setUint32(62, masks[2], true);
    if (headerSize >= 56) view.setUint32(66, masks[3], true);
  }

  for (let i = 0; i < palette.length; i++) {
    const offset = 14 + headerSize + extraMasks + i * 4;
    bytes[offset] = palette[i][2];
    bytes[offset + 1] = palette[i][1];
    bytes[offset + 2] = palette[i][0];
  }

  // 32 位 BI_RGB 的 X 字节：按参数预填，测试用于检查约定是否被保留
  if (bitsPerPixel === 32 && compression === BI_RGB) {
    for (let i = 0; i < pixelBytes; i += 4) bytes[pixelOffset + i + 3] = xByte;
  }

  return bytes;
}

/** 手工从 BMP 解出 RGBA（24 位、自下而上），仅用于无损往返测试。 */
function decode24(bytes: Uint8Array): Uint8ClampedArray {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = view.getUint32(10, true);
  const width = view.getInt32(18, true);
  const height = view.getInt32(22, true);
  const stride = rowStride(width, 24);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = offset + (height - 1 - y) * stride + x * 3;
      const target = (y * width + x) * 4;
      rgba[target] = bytes[at + 2];
      rgba[target + 1] = bytes[at + 1];
      rgba[target + 2] = bytes[at];
      rgba[target + 3] = 255;
    }
  }
  return rgba;
}

function pixelAt(data: Uint8ClampedArray, width: number, x: number, y: number): number[] {
  const offset = (y * width + x) * 4;
  return Array.from(data.subarray(offset, offset + 4));
}

describe('parseBmpLayout', () => {
  it('解出 16 位 V3 头的结构信息', () => {
    const bytes = buildBmp({
      width: 2,
      height: 3,
      bitsPerPixel: 16,
      headerSize: 56,
      compression: BI_BITFIELDS,
      masks: [0xf800, 0x07e0, 0x001f, 0],
      tailBytes: 2,
      imageSizeMode: 'tail',
    });

    const { layout, error } = parseBmpLayout(bytes);
    expect(error).toBe('');
    expect(layout).not.toBeNull();
    expect(layout!.width).toBe(2);
    expect(layout!.height).toBe(3);
    expect(layout!.topDown).toBe(false);
    expect(layout!.bitsPerPixel).toBe(16);
    expect(layout!.pixelOffset).toBe(70);
    expect(layout!.tailBytes).toBe(2);
    expect(layout!.imageSizeDelta).toBe(2);
    expect(layout!.hasAlpha).toBe(false);
    expect(layout!.palette).toEqual([]);
  });

  it('识别负高度与 alpha 掩码', () => {
    const bytes = buildBmp({
      width: 1,
      height: 1,
      bitsPerPixel: 32,
      headerSize: 56,
      compression: BI_BITFIELDS,
      masks: [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000],
      topDown: true,
    });

    const { layout } = parseBmpLayout(bytes);
    expect(layout!.topDown).toBe(true);
    expect(layout!.hasAlpha).toBe(true);
    expect(layout!.masks).toEqual([0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000]);
  });

  it('拒绝 RLE 压缩', () => {
    const bytes = buildBmp({ width: 2, height: 2, bitsPerPixel: 8 });
    new DataView(bytes.buffer).setUint32(30, 1, true);
    expect(parseBmpLayout(bytes).error).toContain('压缩');
  });

  it('拒绝不连续掩码', () => {
    const bytes = buildBmp({
      width: 2,
      height: 2,
      bitsPerPixel: 16,
      headerSize: 56,
      compression: BI_BITFIELDS,
      masks: [0xf800, 0x07e0, 0x001f, 0xf001],
    });
    expect(parseBmpLayout(bytes).error).toContain('掩码');
  });

  it('拒绝截断的像素数据', () => {
    const bytes = buildBmp({ width: 4, height: 4, bitsPerPixel: 24 });
    expect(parseBmpLayout(bytes.subarray(0, bytes.length - 4)).error).toContain('不完整');
  });

  it('调色板格式读出各表项颜色', () => {
    const bytes = buildBmp({
      width: 2,
      height: 2,
      bitsPerPixel: 8,
      palette: [
        [255, 0, 0],
        [0, 255, 0],
        [0, 0, 255],
      ],
    });

    const { layout } = parseBmpLayout(bytes);
    expect(layout!.palette).toEqual([
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ]);
    expect(layout!.paletteBytes).toBe(12);
    expect(layout!.pixelOffset).toBe(14 + 40 + 12);
  });

  it('40 字节头 + BI_BITFIELDS 时把 12 字节掩码算进最小像素偏移', () => {
    const bytes = buildBmp({
      width: 2,
      height: 2,
      bitsPerPixel: 16,
      headerSize: 40,
      compression: BI_BITFIELDS,
      masks: [0xf800, 0x07e0, 0x001f, 0],
    });
    // buildBmp 正确写入 66 偏移；篡改成 54 应被拒绝
    const broken = new Uint8Array(bytes);
    new DataView(broken.buffer).setUint32(10, 54, true);
    expect(parseBmpLayout(broken).error).toContain('像素偏移');
    expect(parseBmpLayout(bytes).layout!.pixelOffset).toBe(66);
  });

  it('108 字节 V4 头的掩码与前缀都能保留', () => {
    const original = buildBmp({
      width: 3,
      height: 2,
      bitsPerPixel: 32,
      headerSize: 108,
      compression: BI_BITFIELDS,
      masks: [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000],
    });
    const { layout } = parseBmpLayout(original);
    expect(layout!.headerSize).toBe(108);
    expect(layout!.pixelOffset).toBe(122);

    const rgba = new Uint8ClampedArray(3 * 2 * 4).fill(90);
    const result = encodeBmpPreserving(original, layout!, rgba, 3, 2);
    const edited = new Set([2, 3, 4, 5, 18, 19, 20, 21, 22, 23, 24, 25, 34, 35, 36, 37]);
    for (let i = 0; i < 122; i++) {
      if (edited.has(i)) continue;
      expect(result.bytes[i]).toBe(original[i]);
    }
  });
});

describe('encodeBmpPreserving — 结构保持', () => {
  it('24 位无损往返：同尺寸重写与原文件逐字节一致', () => {
    const original = buildBmp({ width: 3, height: 2, bitsPerPixel: 24, tailBytes: 2, imageSizeMode: 'tail' });
    const view = new DataView(original.buffer);
    const pixelOffset = view.getUint32(10, true);
    // 只写真实像素字节，行尾填充保持 0（重编码时填充固定写 0）
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 3; x++) {
        const at = pixelOffset + y * rowStride(3, 24) + x * 3;
        original[at] = y * 30 + x * 3 + 1;
        original[at + 1] = y * 30 + x * 3 + 2;
        original[at + 2] = y * 30 + x * 3 + 3;
      }
    }

    const { layout } = parseBmpLayout(original);
    const rgba = decode24(original);
    const result = encodeBmpPreserving(original, layout!, rgba, 3, 2);

    expect(result.error).toBe('');
    expect(Array.from(result.bytes)).toEqual(Array.from(original));
  });

  it('只改 4 个尺寸/长度字段，前缀其余字节保持不变', () => {
    const original = buildBmp({
      width: 2,
      height: 2,
      bitsPerPixel: 16,
      headerSize: 56,
      compression: BI_BITFIELDS,
      masks: [0xf800, 0x07e0, 0x001f, 0],
      tailBytes: 2,
      imageSizeMode: 'tail',
    });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray(4 * 2 * 4).fill(255);
    const result = encodeBmpPreserving(original, layout!, rgba, 4, 2);
    expect(result.error).toBe('');

    const offset = layout!.pixelOffset;
    const edited = new Set([2, 3, 4, 5, 18, 19, 20, 21, 22, 23, 24, 25, 34, 35, 36, 37]);
    for (let i = 0; i < offset; i++) {
      if (edited.has(i)) continue;
      expect(result.bytes[i]).toBe(original[i]);
    }

    const view = new DataView(result.bytes.buffer);
    expect(view.getInt32(18, true)).toBe(4);
    expect(view.getInt32(22, true)).toBe(2);
    expect(view.getUint32(2, true)).toBe(result.bytes.length);
    expect(view.getUint32(34, true)).toBe(rowStride(4, 16) * 2 + 2);
  });

  it('负高度文件重写后仍为负高度', () => {
    const original = buildBmp({ width: 2, height: 2, bitsPerPixel: 24, topDown: true });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray(2 * 2 * 4).fill(200);
    const result = encodeBmpPreserving(original, layout!, rgba, 2, 2);
    expect(new DataView(result.bytes.buffer).getInt32(22, true)).toBe(-2);
  });

  it('biSizeImage 为 0 的文件保持写 0', () => {
    const original = buildBmp({ width: 2, height: 2, bitsPerPixel: 24, imageSizeMode: 'zero' });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray(2 * 2 * 4).fill(100);
    const result = encodeBmpPreserving(original, layout!, rgba, 2, 2);
    expect(new DataView(result.bytes.buffer).getUint32(34, true)).toBe(0);
  });

  it('尾部附加字节数保持不变', () => {
    const original = buildBmp({ width: 2, height: 2, bitsPerPixel: 24, tailBytes: 6 });
    const { layout } = parseBmpLayout(original);
    expect(layout!.tailBytes).toBe(6);
    const rgba = new Uint8ClampedArray(2 * 2 * 4).fill(1);
    const result = encodeBmpPreserving(original, layout!, rgba, 2, 2);
    expect(result.bytes.length).toBe(layout!.pixelOffset + rowStride(2, 24) * 2 + 6);
    expect(Array.from(result.bytes.subarray(result.bytes.length - 6))).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe('encodeBmpPreserving — 像素布局', () => {
  it('16 位 RGB565 打包与行序', () => {
    const original = buildBmp({
      width: 2,
      height: 2,
      bitsPerPixel: 16,
      headerSize: 56,
      compression: BI_BITFIELDS,
      masks: [0xf800, 0x07e0, 0x001f, 0],
    });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      255, 255, 255, 255,
    ]);
    const result = encodeBmpPreserving(original, layout!, rgba, 2, 2);
    const view = new DataView(result.bytes.buffer);
    const offset = layout!.pixelOffset;
    // 自下而上：第一行存源图第 2 行（蓝、白）
    expect(view.getUint16(offset, true)).toBe(0x001f);
    expect(view.getUint16(offset + 2, true)).toBe(0xffff);
    expect(view.getUint16(offset + 4, true)).toBe(0xf800);
    expect(view.getUint16(offset + 6, true)).toBe(0x07e0);
  });

  it('16 位 BI_RGB 按 X1R5G5B5 打包', () => {
    const original = buildBmp({ width: 1, height: 1, bitsPerPixel: 16, compression: BI_RGB });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray([255, 0, 0, 255]);
    const result = encodeBmpPreserving(original, layout!, rgba, 1, 1);
    expect(new DataView(result.bytes.buffer).getUint16(layout!.pixelOffset, true)).toBe(0x7c00);
  });

  it('24 位按 BGR 写入', () => {
    const original = buildBmp({ width: 1, height: 1, bitsPerPixel: 24 });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray([1, 2, 3, 255]);
    const result = encodeBmpPreserving(original, layout!, rgba, 1, 1);
    const at = layout!.pixelOffset;
    expect([result.bytes[at], result.bytes[at + 1], result.bytes[at + 2]]).toEqual([3, 2, 1]);
  });

  it('32 位 BI_RGB 沿用原文件的 X 字节约定', () => {
    const zero = buildBmp({ width: 2, height: 2, bitsPerPixel: 32, xByte: 0 });
    const zeroLayout = parseBmpLayout(zero).layout!;
    expect(zeroLayout.xByte).toBe(0);
    const zeroResult = encodeBmpPreserving(
      zero,
      zeroLayout,
      new Uint8ClampedArray(2 * 2 * 4).fill(128),
      2,
      2,
    );
    expect(zeroResult.bytes[zeroLayout.pixelOffset + 3]).toBe(0);

    const opaque = buildBmp({ width: 2, height: 2, bitsPerPixel: 32, xByte: 255 });
    const opaqueLayout = parseBmpLayout(opaque).layout!;
    expect(opaqueLayout.xByte).toBe(255);
    const opaqueResult = encodeBmpPreserving(
      opaque,
      opaqueLayout,
      new Uint8ClampedArray(2 * 2 * 4).fill(128),
      2,
      2,
    );
    expect(opaqueResult.bytes[opaqueLayout.pixelOffset + 3]).toBe(255);
  });

  it('32 位 BI_BITFIELDS 按掩码写 alpha', () => {
    const original = buildBmp({
      width: 1,
      height: 1,
      bitsPerPixel: 32,
      headerSize: 56,
      compression: BI_BITFIELDS,
      masks: [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000],
    });
    const { layout } = parseBmpLayout(original);
    const result = encodeBmpPreserving(
      original,
      layout!,
      new Uint8ClampedArray([255, 0, 0, 128]),
      1,
      1,
    );
    const value = new DataView(result.bytes.buffer).getUint32(layout!.pixelOffset, true);
    expect(value).toBe(0x80ff0000);
  });

  it('8 位调色板就近取索引', () => {
    const original = buildBmp({
      width: 2,
      height: 1,
      bitsPerPixel: 8,
      palette: [
        [0, 0, 0],
        [255, 0, 0],
        [0, 255, 0],
      ],
    });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray([250, 5, 5, 255, 0, 240, 0, 255]);
    const result = encodeBmpPreserving(original, layout!, rgba, 2, 1);
    const at = layout!.pixelOffset;
    expect([result.bytes[at], result.bytes[at + 1]]).toEqual([1, 2]);
  });

  it('4 位与 1 位调色板按位打包', () => {
    const palette4: [number, number, number][] = [];
    for (let i = 0; i < 16; i++) palette4.push([i * 17, i * 17, i * 17]);
    const four = buildBmp({
      width: 3,
      height: 1,
      bitsPerPixel: 4,
      palette: palette4,
    });
    const fourLayout = parseBmpLayout(four).layout!;
    const fourRgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 85, 85, 85, 255]);
    const fourResult = encodeBmpPreserving(four, fourLayout, fourRgba, 3, 1);
    const at = fourLayout.pixelOffset;
    expect(fourResult.bytes[at]).toBe(0x0f);
    expect(fourResult.bytes[at + 1]).toBe(0x50);

    const one = buildBmp({
      width: 2,
      height: 1,
      bitsPerPixel: 1,
      palette: [
        [0, 0, 0],
        [255, 255, 255],
      ],
    });
    const oneLayout = parseBmpLayout(one).layout!;
    const oneRgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]);
    const oneResult = encodeBmpPreserving(one, oneLayout, oneRgba, 2, 1);
    expect(oneResult.bytes[oneLayout.pixelOffset]).toBe(0x80);
  });

  it('图像数据长度不匹配时返回错误', () => {
    const original = buildBmp({ width: 2, height: 2, bitsPerPixel: 24 });
    const { layout } = parseBmpLayout(original);
    const result = encodeBmpPreserving(original, layout!, new Uint8ClampedArray(4), 2, 2);
    expect(result.error).toContain('长度');
  });
});

describe('辅助函数', () => {
  it('bmpOutputByteLength 与实际输出一致', () => {
    const original = buildBmp({ width: 4, height: 4, bitsPerPixel: 24, tailBytes: 2 });
    const { layout } = parseBmpLayout(original);
    const rgba = new Uint8ClampedArray(4 * 4 * 4).fill(0);
    const result = encodeBmpPreserving(original, layout!, rgba, 4, 4);
    expect(result.bytes.length).toBe(bmpOutputByteLength(layout!, 4, 4));
  });

  it('describeBmpLayout 汇总关键信息', () => {
    const bytes = buildBmp({
      width: 1,
      height: 1,
      bitsPerPixel: 32,
      headerSize: 56,
      compression: BI_BITFIELDS,
      masks: [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000],
      topDown: true,
    });
    const text = describeBmpLayout(parseBmpLayout(bytes).layout!);
    expect(text).toContain('56 字节头');
    expect(text).toContain('32 位');
    expect(text).toContain('自上而下');
    expect(text).toContain('Alpha');
  });
});

describe('像素辅助', () => {
  it('pixelAt 读取首像素', () => {
    const data = new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(pixelAt(data, 1, 0, 0)).toEqual([1, 2, 3, 4]);
  });
});
