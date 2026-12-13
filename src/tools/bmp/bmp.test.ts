import { describe, expect, it } from 'vitest';
import {
  compositeChannel,
  decodeBmp,
  defaultBmpOptions,
  defaultBitsFor,
  depthsFor,
  encodeBmp,
  expandChannel,
  lumaOf,
  parseHexColor,
  PIXEL_FORMATS,
  quantizeChannel,
  toHexColor,
  validateImageSize,
  type BmpOptions,
} from './bmp';

/** 构造纯色 RGBA 图像。 */
function solid(
  width: number,
  height: number,
  color: readonly [number, number, number, number],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(color, i * 4);
  return data;
}

/** 按坐标写入像素。 */
function paint(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  color: readonly [number, number, number, number],
): void {
  data.set(color, (y * width + x) * 4);
}

function options(patch: Partial<BmpOptions> = {}): BmpOptions {
  const merged = { ...defaultBmpOptions(), ...patch };
  // 未显式指定位深时跟随格式的默认档位，避免测试里到处写 bits
  if (patch.bits === undefined) merged.bits = defaultBitsFor(merged.format);
  return merged;
}

function headerOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

describe('quantizeChannel — 缩放后四舍五入', () => {
  it('边界值', () => {
    expect(quantizeChannel(0, 5)).toBe(0);
    expect(quantizeChannel(255, 5)).toBe(31);
    expect(quantizeChannel(0, 6)).toBe(0);
    expect(quantizeChannel(255, 6)).toBe(63);
  });

  it('若干典型值不同于位移截断', () => {
    // 250 >> 3 = 31，但正确结果是 30
    expect(quantizeChannel(250, 5)).toBe(30);
    expect(quantizeChannel(216, 5)).toBe(26);
    expect(quantizeChannel(200, 5)).toBe(24);
    expect(quantizeChannel(253, 6)).toBe(63);
    expect(quantizeChannel(128, 5)).toBe(16);
  });

  it('全量程符合 round(v × max / 255)', () => {
    for (let value = 0; value <= 255; value++) {
      expect(quantizeChannel(value, 5)).toBe(Math.round((value * 31) / 255));
      expect(quantizeChannel(value, 6)).toBe(Math.round((value * 63) / 255));
    }
  });
});

describe('compositeChannel — 透明合成', () => {
  it('全透明得到背景色，不透明保留原色', () => {
    expect(compositeChannel(200, 0, 17)).toBe(17);
    expect(compositeChannel(200, 255, 17)).toBe(200);
  });

  it('半透明按 (c×a + bg×(255−a) + 127) / 255 计算', () => {
    expect(compositeChannel(255, 128, 0)).toBe(128);
    expect(compositeChannel(255, 128, 255)).toBe(255);
    expect(compositeChannel(0, 128, 255)).toBe(127);
    expect(compositeChannel(10, 1, 0)).toBe(0);
  });
});

describe('encodeBmp — 文件头字段', () => {
  // 用合成图像而非外部样本：尺寸取 40×40，便于核对 stride 与总长度
  const rgba = solid(40, 40, [120, 60, 200, 255]);

  it('16bpp 的文件头完整字段', () => {
    const { bytes, info } = encodeBmp(rgba, 40, 40, options());
    const view = headerOf(bytes);

    // 70 + 80×40 + 2
    expect(bytes.length).toBe(3272);
    expect(bytes[0]).toBe(0x42);
    expect(bytes[1]).toBe(0x4d);
    expect(view.getUint32(2, true)).toBe(3272);
    expect(view.getUint32(6, true)).toBe(0);
    expect(view.getUint32(10, true)).toBe(70);
    expect(view.getUint32(14, true)).toBe(56);
    expect(view.getInt32(18, true)).toBe(40);
    expect(view.getInt32(22, true)).toBe(40); // 正高度：自下而上
    expect(view.getUint16(26, true)).toBe(1);
    expect(view.getUint16(28, true)).toBe(16);
    expect(view.getUint32(30, true)).toBe(3); // BI_BITFIELDS
    expect(view.getUint32(34, true)).toBe(3202); // stride × h + 2
    expect(view.getInt32(38, true)).toBe(2834);
    expect(view.getInt32(42, true)).toBe(2834);
    expect(view.getUint32(46, true)).toBe(0);
    expect(view.getUint32(50, true)).toBe(0);
    expect([
      view.getUint32(54, true),
      view.getUint32(58, true),
      view.getUint32(62, true),
      view.getUint32(66, true),
    ]).toEqual([0xf800, 0x07e0, 0x001f, 0]);
    expect(info).toMatchObject({
      width: 40,
      height: 40,
      bitsPerPixel: 16,
      stride: 80,
      pixelOffset: 70,
      byteLength: 3272,
    });
  });

  it('文件尾固定补 2 个 0 字节', () => {
    const { bytes } = encodeBmp(rgba, 40, 40, options());
    expect(bytes.slice(-2)).toEqual(new Uint8Array([0, 0]));
  });
});

describe('encodeBmp — 行序与行对齐', () => {
  it('自下而上写入像素', () => {
    const width = 2;
    const height = 2;
    const data = solid(width, height, [0, 0, 0, 255]);
    paint(data, width, 0, 0, [255, 0, 0, 255]); // 左上红
    paint(data, width, 1, 0, [0, 255, 0, 255]); // 右上绿
    paint(data, width, 0, 1, [0, 0, 255, 255]); // 左下蓝
    paint(data, width, 1, 1, [255, 255, 255, 255]); // 右下白

    const { bytes } = encodeBmp(data, width, height, options());
    const view = headerOf(bytes);
    expect(view.getUint16(70, true)).toBe(0x001f); // 文件第一行 = 图像底部
    expect(view.getUint16(72, true)).toBe(0xffff);
    expect(view.getUint16(74, true)).toBe(0xf800); // 文件第二行 = 图像顶部
    expect(view.getUint16(76, true)).toBe(0x07e0);
  });

  it('奇数宽度按 4 字节对齐且填充为 0', () => {
    const width = 219;
    const height = 3;
    const data = solid(width, height, [255, 255, 255, 255]);
    const { bytes, info } = encodeBmp(data, width, height, options());

    expect(info?.stride).toBe(440);
    expect(info?.pixelOffset).toBe(70);
    expect(bytes.length).toBe(70 + 440 * height + 2);
    for (let row = 0; row < height; row++) {
      const start = 70 + row * 440 + width * 2;
      for (let i = start; i < 70 + (row + 1) * 440; i++) expect(bytes[i]).toBe(0);
    }
  });
});

describe('encodeBmp — 背景合成', () => {
  it('全透明像素变成背景色，半透明按公式混合', () => {
    const width = 3;
    const data = solid(width, 1, [200, 100, 50, 0]);
    paint(data, width, 1, 0, [200, 100, 50, 255]);
    paint(data, width, 2, 0, [200, 100, 50, 128]);

    const { bytes } = encodeBmp(data, width, 1, options({ background: [16, 32, 48] }));
    const view = headerOf(bytes);
    const at = (x: number) => view.getUint16(70 + x * 2, true);

    const expectedTransparent = (quantizeChannel(16, 5) << 11) | (quantizeChannel(32, 6) << 5) | quantizeChannel(48, 5);
    const expectedOpaque = (quantizeChannel(200, 5) << 11) | (quantizeChannel(100, 6) << 5) | quantizeChannel(50, 5);
    const mixed = [
      compositeChannel(200, 128, 16),
      compositeChannel(100, 128, 32),
      compositeChannel(50, 128, 48),
    ] as const;
    const expectedMixed =
      (quantizeChannel(mixed[0], 5) << 11) |
      (quantizeChannel(mixed[1], 6) << 5) |
      quantizeChannel(mixed[2], 5);

    expect(at(0)).toBe(expectedTransparent);
    expect(at(1)).toBe(expectedOpaque);
    expect(at(2)).toBe(expectedMixed);
  });
});

describe('encodeBmp — 其他格式', () => {
  it('RGB565（40 字节头）：偏移 66、3 个 mask、无 alpha mask', () => {
    const { bytes, info } = encodeBmp(solid(4, 1, [255, 255, 255, 255]), 4, 1, options({ format: 'rgb565-40' }));
    const view = headerOf(bytes);
    expect(view.getUint32(14, true)).toBe(40);
    expect(view.getUint32(30, true)).toBe(3);
    expect(info?.pixelOffset).toBe(66);
    expect([
      view.getUint32(54, true),
      view.getUint32(58, true),
      view.getUint32(62, true),
    ]).toEqual([0xf800, 0x07e0, 0x001f]);
    expect(view.getUint16(66, true)).toBe(0xffff);
  });

  it('RGB555：BI_RGB、偏移 54、X1R5G5B5 位布局', () => {
    const { bytes, info } = encodeBmp(solid(1, 1, [255, 0, 0, 255]), 1, 1, options({ format: 'rgb555' }));
    const view = headerOf(bytes);
    expect(view.getUint32(14, true)).toBe(40);
    expect(view.getUint32(30, true)).toBe(0);
    expect(info?.pixelOffset).toBe(54);
    expect(view.getUint16(54, true)).toBe(0x7c00);
  });

  it('ARGB1555：按阈值写最高位', () => {
    const width = 2;
    const data = solid(width, 1, [255, 0, 0, 0]);
    paint(data, width, 1, 0, [255, 0, 0, 255]);
    const { bytes, info } = encodeBmp(data, width, 1, options({ format: 'argb1555', alphaThreshold: 128 }));
    const view = headerOf(bytes);
    expect(info?.pixelOffset).toBe(70);
    expect(view.getUint32(66, true)).toBe(0x8000);
    expect(view.getUint16(70, true)).toBe(0x7c00); // alpha 0
    expect(view.getUint16(72, true)).toBe(0xfc00); // alpha 1
  });

  it('ARGB8888：保留 alpha 时按 B G R A 字节顺序', () => {
    const { bytes } = encodeBmp(solid(1, 1, [10, 20, 30, 200]), 1, 1, options({ format: 'argb8888' }));
    const view = headerOf(bytes);
    expect(view.getUint32(30, true)).toBe(3);
    expect(view.getUint32(66, true)).toBe(0xff000000);
    expect([bytes[70], bytes[71], bytes[72], bytes[73]]).toEqual([30, 20, 10, 200]);
    expect(bytes[70]).toBe(30);
    expect(bytes[73]).toBe(200);
  });

  it('ARGB8888：关闭保留 alpha 时合成背景', () => {
    const { bytes } = encodeBmp(
      solid(1, 1, [10, 20, 30, 0]),
      1,
      1,
      options({ format: 'argb8888', preserveAlpha: false, background: [1, 2, 3] }),
    );
    expect([bytes[70], bytes[71], bytes[72], bytes[73]]).toEqual([3, 2, 1, 255]);
  });

  it('PIXEL_FORMATS 覆盖全部格式且不含 BGR 系列', () => {
    const values = PIXEL_FORMATS.map((item) => item.value);
    expect(values).toEqual([
      'rgb565-56',
      'rgb565-40',
      'rgb555',
      'argb1555',
      'gray8',
      'rgb332',
      'rgb888',
      'argb8888',
    ]);
    for (const value of values) {
      const { error } = encodeBmp(solid(1, 1, [1, 2, 3, 255]), 1, 1, options({ format: value }));
      expect(error).toBe('');
    }
  });
});

describe('位深与格式的匹配关系', () => {
  it('每个格式只开放自己的位深档位', () => {
    expect(depthsFor('rgb565-56')).toEqual([16]);
    expect(depthsFor('rgb565-40')).toEqual([16]);
    expect(depthsFor('rgb555')).toEqual([16]);
    expect(depthsFor('argb1555')).toEqual([16]);
    expect(depthsFor('gray8')).toEqual([8]);
    expect(depthsFor('rgb332')).toEqual([8]);
    expect(depthsFor('rgb888')).toEqual([24, 32]);
    expect(depthsFor('argb8888')).toEqual([32]);
  });

  it('默认位深是该格式的第一档', () => {
    expect(defaultBitsFor('rgb888')).toBe(24);
    expect(defaultBitsFor('rgb565-56')).toBe(16);
    expect(defaultBitsFor('gray8')).toBe(8);
  });

  it('位深与格式不匹配时返回错误', () => {
    const wrong = encodeBmp(solid(1, 1, [1, 2, 3, 255]), 1, 1, options({ format: 'rgb565-56', bits: 8 }));
    expect(wrong.error).toContain('8 位不支持该格式');
    const wrong24 = encodeBmp(solid(1, 1, [1, 2, 3, 255]), 1, 1, options({ format: 'argb8888', bits: 24 }));
    expect(wrong24.error).toContain('24 位不支持该格式');
  });
});

describe('encodeBmp — 8 位调色板格式', () => {
  it('灰度 256：带 1024 字节调色板，像素偏移 1078，按亮度取整', () => {
    const { bytes, info } = encodeBmp(solid(2, 1, [255, 0, 0, 255]), 2, 1, options({ format: 'gray8' }));
    const view = headerOf(bytes);
    expect(view.getUint32(14, true)).toBe(40);
    expect(view.getUint16(28, true)).toBe(8);
    expect(view.getUint32(30, true)).toBe(0);
    expect(view.getUint32(46, true)).toBe(256); // biClrUsed
    expect(info?.pixelOffset).toBe(1078); // 14 + 40 + 1024
    expect(info?.paletteBytes).toBe(1024);
    // 调色板第 128 项应为灰 (128,128,128)
    const entry = 54 + 128 * 4;
    expect([bytes[entry], bytes[entry + 1], bytes[entry + 2]]).toEqual([128, 128, 128]);
    // 纯红亮度 = round(0.299 × 255) = 76
    expect(bytes[1078]).toBe(76);
  });

  it('RGB332：调色板按 3/3/2 位展开，索引为打包值', () => {
    const { bytes, info } = encodeBmp(solid(1, 1, [255, 255, 255, 255]), 1, 1, options({ format: 'rgb332' }));
    expect(info?.pixelOffset).toBe(1078);
    // 最后一档索引 255 = R7 G7 B3 → 白
    const last = 54 + 255 * 4;
    expect([bytes[last], bytes[last + 1], bytes[last + 2]]).toEqual([255, 255, 255]);
    // 纯白量化后为 0b11111111
    expect(bytes[1078]).toBe(0xff);
  });

  it('纯色量化到 RGB332 的位布局', () => {
    const { bytes } = encodeBmp(solid(1, 1, [0, 0, 255, 255]), 1, 1, options({ format: 'rgb332' }));
    expect(bytes[1078]).toBe(0b00000011); // R0 G0 B3
  });
});

describe('encodeBmp — 24 / 32 位真彩', () => {
  it('24 位 RGB888：偏移 54，按 B G R 写', () => {
    const { bytes, info } = encodeBmp(solid(1, 1, [10, 20, 30, 255]), 1, 1, options({ format: 'rgb888', bits: 24 }));
    const view = headerOf(bytes);
    expect(view.getUint16(28, true)).toBe(24);
    expect(view.getUint32(30, true)).toBe(0);
    expect(info?.pixelOffset).toBe(54);
    expect([bytes[54], bytes[55], bytes[56]]).toEqual([30, 20, 10]);
  });

  it('24 位行跨度按 4 字节对齐', () => {
    const { info } = encodeBmp(solid(3, 2, [1, 2, 3, 255]), 3, 2, options({ format: 'rgb888', bits: 24 }));
    expect(info?.stride).toBe(12); // 3×3 = 9 → 12
  });

  it('32 位 RGB888（BGRX）：第 4 字节固定 0', () => {
    const { bytes, info } = encodeBmp(solid(1, 1, [10, 20, 30, 255]), 1, 1, options({ format: 'rgb888', bits: 32 }));
    expect(info?.pixelOffset).toBe(54);
    expect([bytes[54], bytes[55], bytes[56], bytes[57]]).toEqual([30, 20, 10, 0]);
  });

  it('24 / 32 位仍按背景色合成透明像素', () => {
    const { bytes } = encodeBmp(
      solid(1, 1, [255, 0, 0, 0]),
      1,
      1,
      options({ format: 'rgb888', bits: 24, background: [0, 0, 255] }),
    );
    expect([bytes[54], bytes[55], bytes[56]]).toEqual([255, 0, 0]);
  });
});

describe('decodeBmp — 1 / 4 位调色板（作为输入时的解码）', () => {
  /**
   * 手工构造 1bpp / 4bpp BMP：这两个位深只做输入解码，编码器不产出，
   * 所以必须自己拼字节，不能靠 encodeBmp 生成。
   */
  function buildPaletteBmp(opts: {
    width: number;
    height: number;
    bits: 1 | 4;
    /** 每行像素的调色板索引，按「从上到下」给出 */
    rows: number[][];
    palette: [number, number, number][];
  }): Uint8Array<ArrayBuffer> {
    const { width, height, bits, rows, palette } = opts;
    const stride = ((width * bits + 31) >> 5) << 2; // 4 字节行对齐
    const paletteBytes = palette.length * 4;
    const pixelOffset = 54 + paletteBytes;
    const size = pixelOffset + stride * height;

    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);

    bytes[0] = 0x42;
    bytes[1] = 0x4d;
    view.setUint32(2, size, true);
    view.setUint32(10, pixelOffset, true);
    view.setUint32(14, 40, true);
    view.setInt32(18, width, true);
    view.setInt32(22, height, true); // 正高度 = 自下而上
    view.setUint16(26, 1, true);
    view.setUint16(28, bits, true);
    view.setUint32(30, 0, true);
    view.setUint32(34, stride * height, true);
    view.setUint32(46, palette.length, true);

    palette.forEach(([r, g, b], index) => {
      const at = 54 + index * 4;
      bytes[at] = b;
      bytes[at + 1] = g;
      bytes[at + 2] = r;
      bytes[at + 3] = 0;
    });

    // 文件里第一行是图像底部，所以倒序写入
    for (let row = 0; row < height; row++) {
      const sourceRow = height - 1 - row;
      const base = pixelOffset + row * stride;
      if (bits === 1) {
        for (let x = 0; x < width; x++) {
          const bit = rows[sourceRow][x] & 1;
          bytes[base + (x >> 3)] |= bit << (7 - (x & 7));
        }
      } else {
        for (let x = 0; x < width; x++) {
          const nibble = rows[sourceRow][x] & 0x0f;
          if ((x & 1) === 0) {
            bytes[base + (x >> 1)] |= nibble << 4;
          } else {
            bytes[base + (x >> 1)] |= nibble;
          }
        }
      }
    }

    return bytes;
  }

  it('1 位：最高位是最左像素，两色按调色板展开', () => {
    // 图案：1 0 1 0 1 0 1 0（第一行）、0 1 0 1 0 1 0 1（第二行）
    const bytes = buildPaletteBmp({
      width: 8,
      height: 2,
      bits: 1,
      rows: [
        [1, 0, 1, 0, 1, 0, 1, 0],
        [0, 1, 0, 1, 0, 1, 0, 1],
      ],
      palette: [
        [0, 0, 0],
        [255, 255, 255],
      ],
    });
    const decoded = decodeBmp(bytes);
    expect(decoded.error).toBe('');
    expect(decoded.width).toBe(8);
    expect(decoded.height).toBe(2);
    // 第一行：白 黑 白 黑…
    expect([...decoded.rgba.slice(0, 4)]).toEqual([255, 255, 255, 255]);
    expect([...decoded.rgba.slice(4, 8)]).toEqual([0, 0, 0, 255]);
    // 第二行：黑 白 黑 白…
    expect([...decoded.rgba.slice(32, 36)]).toEqual([0, 0, 0, 255]);
    expect([...decoded.rgba.slice(36, 40)]).toEqual([255, 255, 255, 255]);
  });

  it('4 位：每字节高半字节在左，索引按调色板取色', () => {
    const bytes = buildPaletteBmp({
      width: 4,
      height: 2,
      bits: 4,
      rows: [
        [0, 1, 2, 3],
        [3, 2, 1, 0],
      ],
      palette: [
        [0, 0, 0],
        [255, 0, 0],
        [0, 255, 0],
        [0, 0, 255],
      ],
    });
    const decoded = decodeBmp(bytes);
    expect(decoded.error).toBe('');
    const at = (x: number, y: number) => [...decoded.rgba.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 3)];
    expect(at(0, 0)).toEqual([0, 0, 0]);
    expect(at(1, 0)).toEqual([255, 0, 0]);
    expect(at(2, 0)).toEqual([0, 255, 0]);
    expect(at(3, 0)).toEqual([0, 0, 255]);
    expect(at(0, 1)).toEqual([0, 0, 255]);
    expect(at(3, 1)).toEqual([0, 0, 0]);
  });

  it('1 位奇数宽度按 4 字节行对齐', () => {
    const bytes = buildPaletteBmp({
      width: 3,
      height: 1,
      bits: 1,
      rows: [[1, 0, 1]],
      palette: [
        [255, 255, 255],
        [0, 0, 0],
      ],
    });
    const decoded = decodeBmp(bytes);
    expect(decoded.error).toBe('');
    expect([...decoded.rgba]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  });

  it('调色板索引越界时按黑色处理，不越界读', () => {
    const bytes = buildPaletteBmp({
      width: 2,
      height: 1,
      bits: 4,
      rows: [[0, 9]], // 9 超出 palette 的 2 项
      palette: [
        [255, 255, 255],
        [0, 0, 0],
      ],
    });
    const decoded = decodeBmp(bytes);
    expect(decoded.error).toBe('');
    expect([...decoded.rgba.slice(4, 8)]).toEqual([0, 0, 0, 255]);
  });

  it('不支持的位深给出明确错误', () => {
    const bytes = buildPaletteBmp({
      width: 2,
      height: 1,
      bits: 1,
      rows: [[0, 0]],
      palette: [[0, 0, 0]],
    });
    // 把 bpp 改成 2（BMP 规范外）
    new DataView(bytes.buffer).setUint16(28, 2, true);
    expect(decodeBmp(bytes).error).toContain('2 位');
  });
});

describe('decodeBmp — 8 位与 24 位回读', () => {
  it('灰度 256 回读为对应灰阶', () => {
    const { bytes } = encodeBmp(solid(1, 1, [255, 0, 0, 255]), 1, 1, options({ format: 'gray8' }));
    const decoded = decodeBmp(bytes);
    expect([...decoded.rgba]).toEqual([76, 76, 76, 255]);
    expect(decoded.hasAlpha).toBe(false);
  });

  it('RGB332 回读接近原色', () => {
    const { bytes } = encodeBmp(solid(1, 1, [255, 0, 0, 255]), 1, 1, options({ format: 'rgb332' }));
    const decoded = decodeBmp(bytes);
    expect(decoded.rgba[0]).toBe(255);
    expect(decoded.rgba[1]).toBe(0);
    expect(decoded.rgba[2]).toBe(0);
    expect(decoded.rgba[3]).toBe(255);
  });

  it('24 位回读还原 RGB', () => {
    const { bytes } = encodeBmp(solid(1, 1, [10, 20, 30, 255]), 1, 1, options({ format: 'rgb888', bits: 24 }));
    expect([...decodeBmp(bytes).rgba]).toEqual([10, 20, 30, 255]);
  });

  it('32 位 BGRX 回读还原 RGB 且不误判为带 alpha', () => {
    const { bytes } = encodeBmp(solid(1, 1, [10, 20, 30, 255]), 1, 1, options({ format: 'rgb888', bits: 32 }));
    const decoded = decodeBmp(bytes);
    expect([...decoded.rgba]).toEqual([10, 20, 30, 255]);
    expect(decoded.hasAlpha).toBe(false);
  });
});

describe('decodeBmp — 预览回读', () => {
  it('RGB565 解码后分量按位复制展开', () => {
    const { bytes } = encodeBmp(solid(1, 1, [128, 64, 32, 255]), 1, 1, options());
    const decoded = decodeBmp(bytes);
    expect(decoded.error).toBe('');
    expect(decoded.width).toBe(1);
    expect(decoded.height).toBe(1);
    expect(decoded.hasAlpha).toBe(false);
    const q = [quantizeChannel(128, 5), quantizeChannel(64, 6), quantizeChannel(32, 5)];
    const expand = [(q[0] << 3) | (q[0] >> 2), (q[1] << 2) | (q[1] >> 4), (q[2] << 3) | (q[2] >> 2)];
    expect([...decoded.rgba]).toEqual([expand[0], expand[1], expand[2], 255]);
  });

  it('保留 alpha 的 ARGB8888 回读为原值', () => {
    const { bytes } = encodeBmp(solid(1, 1, [10, 20, 30, 200]), 1, 1, options({ format: 'argb8888' }));
    const decoded = decodeBmp(bytes);
    expect(decoded.hasAlpha).toBe(true);
    expect([...decoded.rgba]).toEqual([10, 20, 30, 200]);
  });

  it('自下而上的行序被正确还原', () => {
    const width = 2;
    const data = solid(width, 2, [0, 0, 0, 255]);
    paint(data, width, 0, 0, [255, 0, 0, 255]);
    paint(data, width, 1, 1, [0, 255, 0, 255]);
    const { bytes } = encodeBmp(data, width, 2, options());
    const decoded = decodeBmp(bytes);
    expect([...decoded.rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    expect([...decoded.rgba.slice(12, 16)]).toEqual([0, 255, 0, 255]);
  });

  it('拒绝非 BMP 数据', () => {
    expect(decodeBmp(new Uint8Array([1, 2, 3])).error).not.toBe('');
    const { bytes } = encodeBmp(solid(2, 2, [1, 2, 3, 255]), 2, 2, options());
    const truncated = bytes.slice(0, bytes.length - 10);
    expect(decodeBmp(truncated).error).not.toBe('');
  });
});

describe('参数校验与工具函数', () => {
  it('非法尺寸与数据长度返回错误而不抛异常', () => {
    expect(encodeBmp(new Uint8ClampedArray(0), 0, 0, options()).error).not.toBe('');
    expect(encodeBmp(new Uint8ClampedArray(4), 1, 1, options({ format: 'nope' as never })).error).not.toBe('');
    expect(encodeBmp(new Uint8ClampedArray(3), 1, 1, options()).error).toContain('长度');
    expect(validateImageSize(9000, 10)).toContain('单边');
    expect(validateImageSize(8000, 4000)).toContain('总像素');
    expect(validateImageSize(40, 40)).toBe('');
  });

  it('expandChannel 把低位分量展开到 0..255', () => {
    expect(expandChannel(0, 3)).toBe(0);
    expect(expandChannel(7, 3)).toBe(255);
    expect(expandChannel(3, 2)).toBe(255);
    expect(expandChannel(5, 6)).toBe(20); // round(5 / 63 × 255)
    expect(expandChannel(31, 5)).toBe(255);
    expect(expandChannel(255, 8)).toBe(255);
  });

  it('lumaOf 用 BT.601 加权并夹到 0..255', () => {
    expect(lumaOf(255, 255, 255)).toBe(255);
    expect(lumaOf(0, 0, 0)).toBe(0);
    expect(lumaOf(255, 0, 0)).toBe(76);
    expect(lumaOf(0, 255, 0)).toBe(150);
    expect(lumaOf(0, 0, 255)).toBe(29);
  });

  it('颜色解析只接受 RRGGBB', () => {
    expect(parseHexColor('#0a0B0c')).toEqual([10, 11, 12]);
    expect(parseHexColor('0a0B0c')).toEqual([10, 11, 12]);
    expect(parseHexColor('#fff')).toBeNull();
    expect(parseHexColor('red')).toBeNull();
    expect(toHexColor([10, 11, 12])).toBe('#0a0b0c');
  });
});
