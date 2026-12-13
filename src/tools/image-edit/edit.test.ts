import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../../core/image';
import {
  cropWithFill,
  grayscaleImage,
  invertImage,
  fitScale,
  fullCrop,
  hasPadding,
  isUnchanged,
  moveCrop,
  paddingInsets,
  resizeCrop,
  resizeImage,
  validateOutputSize,
} from './edit';

function image(width: number, height: number, color: readonly [number, number, number, number] = [0, 0, 0, 0]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(color, i * 4);
  return { width, height, data };
}

function pixel(img: RgbaImage | { width: number; data: Uint8ClampedArray }, x: number, y: number): number[] {
  const offset = (y * img.width + x) * 4;
  return Array.from(img.data.subarray(offset, offset + 4));
}

describe('cropWithFill — 全图与框内复制', () => {
  it('原样裁剪时逐像素一致', () => {
    const source = image(2, 2);
    source.data.set([10, 20, 30, 255], 0);
    source.data.set([40, 50, 60, 128], 12);

    const result = cropWithFill(source, fullCrop(2, 2), { mode: 'color', color: [1, 2, 3] });
    expect(result.width).toBe(2);
    expect(result.height).toBe(2);
    expect(Array.from(result.data)).toEqual(Array.from(source.data));
  });

  it('从中间截取只保留框内像素', () => {
    const source = image(3, 3);
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        source.data.set([x * 10, y * 10, 7, 255], (y * 3 + x) * 4);
      }
    }

    const result = cropWithFill(source, { x: 1, y: 1, width: 2, height: 2 }, { mode: 'color', color: [9, 9, 9] });
    expect(pixel(result, 0, 0)).toEqual([10, 10, 7, 255]);
    expect(pixel(result, 1, 0)).toEqual([20, 10, 7, 255]);
    expect(pixel(result, 0, 1)).toEqual([10, 20, 7, 255]);
    expect(pixel(result, 1, 1)).toEqual([20, 20, 7, 255]);
  });
});

describe('cropWithFill — 越界补边', () => {
  it('负坐标补透明像素，原图落在右下', () => {
    const source = image(2, 2, [200, 100, 50, 255]);
    const result = cropWithFill(source, { x: -1, y: -1, width: 3, height: 3 }, {
      mode: 'transparent',
      color: [0, 0, 0],
    });

    expect(result.width).toBe(3);
    expect(result.height).toBe(3);
    expect(pixel(result, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(result, 0, 1)).toEqual([0, 0, 0, 0]);
    expect(pixel(result, 1, 1)).toEqual([200, 100, 50, 255]);
    expect(pixel(result, 2, 2)).toEqual([200, 100, 50, 255]);
  });

  it('右/下越界补纯色', () => {
    const source = image(2, 2, [10, 20, 30, 255]);
    const result = cropWithFill(source, { x: 0, y: 0, width: 3, height: 3 }, {
      mode: 'color',
      color: [1, 2, 3],
    });

    expect(pixel(result, 1, 1)).toEqual([10, 20, 30, 255]);
    expect(pixel(result, 2, 0)).toEqual([1, 2, 3, 255]);
    expect(pixel(result, 0, 2)).toEqual([1, 2, 3, 255]);
    expect(pixel(result, 2, 2)).toEqual([1, 2, 3, 255]);
  });

  it('裁剪框完全在源图外时全部为填充', () => {
    const source = image(2, 2, [10, 20, 30, 255]);
    const result = cropWithFill(source, { x: 5, y: 5, width: 2, height: 2 }, {
      mode: 'color',
      color: [4, 5, 6],
    });

    expect(Array.from(result.data)).toEqual(Array.from({ length: 4 }).flatMap(() => [4, 5, 6, 255]));
  });
});

describe('resizeImage — 最近邻', () => {
  it('2×2 缩到 1×1 取原图 (1,1) 的像素', () => {
    const source = image(2, 2);
    source.data.set([0, 0, 0, 255], 0);
    source.data.set([255, 0, 0, 255], 4);
    source.data.set([0, 255, 0, 255], 8);
    source.data.set([0, 0, 255, 255], 12);

    // 目标像素中心 (0.5, 0.5) → 源 (1, 1)
    const result = resizeImage(source, 1, 1, 'nearest');
    expect(pixel(result, 0, 0)).toEqual([0, 0, 255, 255]);
  });

  it('放大时复制最近的源像素', () => {
    const source = image(2, 1);
    source.data.set([11, 22, 33, 255], 0);
    source.data.set([44, 55, 66, 255], 4);

    const result = resizeImage(source, 4, 1, 'nearest');
    expect(pixel(result, 0, 0)).toEqual([11, 22, 33, 255]);
    expect(pixel(result, 1, 0)).toEqual([11, 22, 33, 255]);
    expect(pixel(result, 2, 0)).toEqual([44, 55, 66, 255]);
    expect(pixel(result, 3, 0)).toEqual([44, 55, 66, 255]);
  });
});

describe('resizeImage — 平滑', () => {
  it('同尺寸直接复制，不做重采样', () => {
    const source = image(2, 2);
    source.data.set([1, 2, 3, 4], 0);
    const result = resizeImage(source, 2, 2, 'smooth');
    expect(Array.from(result.data)).toEqual(Array.from(source.data));
  });

  it('纯色缩放后仍是同一颜色', () => {
    const source = image(4, 4, [120, 60, 200, 255]);
    const result = resizeImage(source, 2, 2, 'smooth');
    expect(pixel(result, 0, 0)).toEqual([120, 60, 200, 255]);
    expect(pixel(result, 1, 1)).toEqual([120, 60, 200, 255]);
  });

  it('缩小时按面积平均', () => {
    const source = image(2, 2);
    source.data.set([0, 0, 0, 255], 0);
    source.data.set([100, 100, 100, 255], 4);
    source.data.set([200, 200, 200, 255], 8);
    source.data.set([60, 60, 60, 255], 12);

    const result = resizeImage(source, 1, 1, 'smooth');
    expect(pixel(result, 0, 0)).toEqual([90, 90, 90, 255]);
  });

  it('透明像素不把边缘拉黑（预乘后反预乘）', () => {
    const source = image(2, 2);
    source.data.set([255, 255, 255, 255], 0);
    source.data.set([255, 255, 255, 255], 4);
    source.data.set([255, 255, 255, 255], 8);
    source.data.set([0, 0, 0, 0], 12);

    const result = resizeImage(source, 1, 1, 'smooth');
    const [r, g, b, a] = pixel(result, 0, 0);
    expect(r).toBe(255);
    expect(g).toBe(255);
    expect(b).toBe(255);
    expect(a).toBe(191);
  });

  it('双线性放大：中间目标像素取两像素中点', () => {
    const source = image(2, 1);
    source.data.set([0, 0, 0, 255], 0);
    source.data.set([200, 200, 200, 255], 4);

    // 目标 3 列的中心映射到源坐标 -0.17 / 0.5 / 1.17，边缘钳制
    const result = resizeImage(source, 3, 1, 'smooth');
    expect(pixel(result, 0, 0)[0]).toBe(0);
    expect(pixel(result, 1, 0)[0]).toBe(100);
    expect(pixel(result, 2, 0)[0]).toBe(200);
  });
});

describe('裁剪框交互', () => {
  const start = { x: 10, y: 20, width: 100, height: 80 };

  it('拖右边手柄改变宽度，左边不动', () => {
    expect(resizeCrop(start, 'e', 30, 0)).toEqual({ x: 10, y: 20, width: 130, height: 80 });
  });

  it('拖左边手柄同时移动 x 与宽度，右边固定', () => {
    expect(resizeCrop(start, 'w', 30, 0)).toEqual({ x: 40, y: 20, width: 70, height: 80 });
  });

  it('拖左上角同时改 x / y / 宽 / 高', () => {
    expect(resizeCrop(start, 'nw', -10, -5)).toEqual({ x: 0, y: 15, width: 110, height: 85 });
  });

  it('宽度不会小于 1 像素', () => {
    const result = resizeCrop(start, 'e', -500, 0);
    expect(result.width).toBe(1);
    expect(result.x).toBe(10);
  });

  it('整体拖动保持尺寸', () => {
    expect(moveCrop(start, -5, 7)).toEqual({ x: 5, y: 27, width: 100, height: 80 });
  });
});

describe('尺寸与状态辅助', () => {
  it('validateOutputSize 拒绝非正数与超限', () => {
    expect(validateOutputSize(10, 10)).toBe('');
    expect(validateOutputSize(0, 10)).toContain('无效');
    expect(validateOutputSize(1.5, 10)).toContain('无效');
    expect(validateOutputSize(9000, 10)).toContain('单边');
  });

  it('paddingInsets / hasPadding 只统计越界边', () => {
    expect(paddingInsets({ x: -3, y: 2, width: 10, height: 10 }, 5, 5)).toEqual({
      left: 3,
      top: 0,
      right: 2,
      bottom: 7,
    });
    expect(hasPadding({ x: 0, y: 0, width: 5, height: 5 }, 5, 5)).toBe(false);
  });

  it('isUnchanged 判断是否动过图', () => {
    expect(isUnchanged(fullCrop(5, 5), 5, 5, 5, 5)).toBe(true);
    expect(isUnchanged(fullCrop(5, 5), 5, 5, 4, 5)).toBe(false);
    expect(isUnchanged({ x: 0, y: 0, width: 4, height: 5 }, 5, 5, 4, 5)).toBe(false);
  });

  it('fitScale 同时受宽高与放大倍数限制', () => {
    expect(fitScale(100, 50, 400, 400)).toBe(4);
    expect(fitScale(1000, 500, 400, 400)).toBe(0.4);
    expect(fitScale(0, 10, 100, 100)).toBe(1);
  });
});

describe('invertImage — 反色', () => {
  it('RGB 取反，alpha 保留', () => {
    const source = image(2, 1);
    source.data.set([10, 20, 30, 255], 0);
    source.data.set([0, 255, 128, 64], 4);

    const result = invertImage(source);
    expect(pixel(result, 0, 0)).toEqual([245, 235, 225, 255]);
    expect(pixel(result, 1, 0)).toEqual([255, 0, 127, 64]);
  });

  it('全透明像素不参与反色，避免白色渗出边缘', () => {
    const source = image(1, 1, [0, 0, 0, 0]);
    const result = invertImage(source);
    expect(pixel(result, 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it('纯黑与纯白互换', () => {
    const source = image(2, 1);
    source.data.set([0, 0, 0, 255], 0);
    source.data.set([255, 255, 255, 255], 4);

    const result = invertImage(source);
    expect(pixel(result, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(pixel(result, 1, 0)).toEqual([0, 0, 0, 255]);
  });

  it('反色两次回到原图', () => {
    const source = image(2, 2);
    for (let i = 0; i < 4; i++) source.data.set([i * 30, 255 - i * 30, i * 15, 200], i * 4);

    const twice = invertImage(invertImage(source));
    expect(Array.from(twice.data)).toEqual(Array.from(source.data));
  });
});

describe('grayscaleImage — 黑白', () => {
  it('按 BT.601 亮度取灰阶，alpha 保留', () => {
    const source = image(2, 1);
    source.data.set([255, 0, 0, 255], 0);
    // 255 × 0.299 = 76.245 → 76
    source.data.set([0, 0, 255, 128], 4);
    // 255 × 0.114 = 29.07 → 29

    const result = grayscaleImage(source);
    expect(pixel(result, 0, 0)).toEqual([76, 76, 76, 255]);
    expect(pixel(result, 1, 0)).toEqual([29, 29, 29, 128]);
  });

  it('三通道相等时灰阶不变', () => {
    const source = image(1, 1, [128, 128, 128, 255]);
    expect(pixel(grayscaleImage(source), 0, 0)).toEqual([128, 128, 128, 255]);
  });

  it('纯黑与纯白保持', () => {
    const source = image(2, 1);
    source.data.set([0, 0, 0, 255], 0);
    source.data.set([255, 255, 255, 255], 4);

    const result = grayscaleImage(source);
    expect(pixel(result, 0, 0)).toEqual([0, 0, 0, 255]);
    expect(pixel(result, 1, 0)).toEqual([255, 255, 255, 255]);
  });

  it('绿比蓝亮（权重不同）', () => {
    const source = image(2, 1);
    source.data.set([0, 255, 0, 255], 0);
    source.data.set([0, 0, 255, 255], 4);

    const result = grayscaleImage(source);
    expect(pixel(result, 0, 0)[0]).toBe(150); // 255 × 0.587 = 149.7 → 150
    expect(pixel(result, 1, 0)[0]).toBe(29);
  });
});
