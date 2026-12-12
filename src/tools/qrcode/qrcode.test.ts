import { describe, expect, it } from 'vitest';
import {
  encodeQr,
  getByteCapacity,
  toSvg,
  toSvgPath,
  type EccLevel,
  type QrCode,
} from './qrcode';

/**
 * 矩阵指纹。与参考实现（npm `qrcode` 1.5.4）逐模块比对通过后固化为回归保护，
 * 覆盖版本表、Reed-Solomon、交织、功能图形与掩码选择。
 */
function digest(qr: QrCode): string {
  let hash = 0x811c9dc5;
  for (const row of qr.modules) {
    for (const bit of row) {
      hash ^= bit ? 1 : 0;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return hash.toString(16).padStart(8, '0');
}

function rowsToText(qr: QrCode): string {
  return qr.modules.map((row) => row.map((bit) => (bit ? '1' : '0')).join('')).join('\n');
}

function encodeOk(text: string, options?: Parameters<typeof encodeQr>[1]): QrCode {
  const { qr, error } = encodeQr(text, options);
  expect(error).toBe('');
  expect(qr).not.toBeNull();
  return qr as QrCode;
}

describe('getByteCapacity', () => {
  it('与标准容量一致', () => {
    expect(getByteCapacity(1, 'L')).toBe(17);
    expect(getByteCapacity(1, 'M')).toBe(14);
    expect(getByteCapacity(1, 'Q')).toBe(11);
    expect(getByteCapacity(1, 'H')).toBe(7);
    expect(getByteCapacity(10, 'M')).toBe(213);
    expect(getByteCapacity(40, 'L')).toBe(2953);
    expect(getByteCapacity(40, 'M')).toBe(2331);
    expect(getByteCapacity(40, 'Q')).toBe(1663);
    expect(getByteCapacity(40, 'H')).toBe(1273);
  });

  it('版本越高容量越大', () => {
    for (const ecc of ['L', 'M', 'Q', 'H'] as EccLevel[]) {
      for (let version = 2; version <= 40; version++) {
        expect(getByteCapacity(version, ecc)).toBeGreaterThan(getByteCapacity(version - 1, ecc));
      }
    }
  });

  it('非法版本返回 0', () => {
    expect(getByteCapacity(0, 'M')).toBe(0);
    expect(getByteCapacity(41, 'M')).toBe(0);
    expect(getByteCapacity(1.5, 'M')).toBe(0);
  });
});

describe('encodeQr', () => {
  it('空内容报错', () => {
    expect(encodeQr('').error).toContain('内容');
    expect(encodeQr('').qr).toBeNull();
  });

  it('按 UTF-8 字节数选择版本', () => {
    // 17 字节正好填满 1-L
    expect(encodeOk('a'.repeat(17), { ecc: 'L' }).version).toBe(1);
    expect(encodeOk('a'.repeat(18), { ecc: 'L' }).version).toBe(2);
    // 中文每字 3 字节，'中' × 5 = 15 字节，放不进 1-M（14）
    expect(encodeOk('中'.repeat(5), { ecc: 'M' }).version).toBe(2);
  });

  it('版本 9 → 10 的字符计数位宽切换正确', () => {
    expect(encodeOk('a'.repeat(230), { ecc: 'L' }).version).toBe(9);
    expect(encodeOk('a'.repeat(231), { ecc: 'L' }).version).toBe(10);
    expect(encodeOk('a'.repeat(271), { ecc: 'L' }).version).toBe(10);
    expect(encodeOk('a'.repeat(272), { ecc: 'L' }).version).toBe(11);
  });

  it('超出 40 版容量时给出具体错误', () => {
    const result = encodeQr('a'.repeat(2954), { ecc: 'L' });
    expect(result.qr).toBeNull();
    expect(result.error).toContain('2953');
    expect(result.error).toContain('内容过长');
  });

  it('minVersion 与 maxVersion 可固定版本', () => {
    const fixed = encodeOk('HELLO', { ecc: 'M', minVersion: 5, maxVersion: 5 });
    expect(fixed.version).toBe(5);
    expect(fixed.size).toBe(37);

    // min=3 时不会回落到版本 1
    expect(encodeOk('A', { ecc: 'M', minVersion: 3 }).version).toBe(3);

    const tooSmall = encodeQr('a'.repeat(30), { ecc: 'H', minVersion: 1, maxVersion: 1 });
    expect(tooSmall.qr).toBeNull();
    expect(tooSmall.error).toContain('版本 1');
  });

  it('版本固定但容量不足时报错', () => {
    const result = encodeQr('a'.repeat(20), { ecc: 'H', minVersion: 2, maxVersion: 2 });
    expect(result.qr).toBeNull();
    expect(result.error).toContain('版本 2');
    expect(result.error).toContain('14');
  });

  it('指定掩码时使用该掩码', () => {
    for (let mask = 0; mask < 8; mask++) {
      const qr = encodeOk('HELLO', { ecc: 'M', mask });
      expect(qr.mask).toBe(mask);
    }
  });

  it('非法掩码与未知纠错等级报错', () => {
    expect(encodeQr('A', { mask: 8 }).error).toContain('掩码');
    expect(encodeQr('A', { mask: -1 }).error).toContain('掩码');
    expect(encodeQr('A', { ecc: 'X' as EccLevel }).error).toContain('纠错等级');
  });

  it('矩阵尺寸符合 4 × version + 17', () => {
    for (const version of [1, 2, 7, 14, 27, 40]) {
      const qr = encodeOk('A', { ecc: 'L', minVersion: version, maxVersion: version });
      expect(qr.size).toBe(version * 4 + 17);
      expect(qr.modules).toHaveLength(qr.size);
      for (const row of qr.modules) expect(row).toHaveLength(qr.size);
    }
  });

  it('三个角有定位图形与分隔符', () => {
    const qr = encodeOk('定位图形', { ecc: 'M' });
    const { modules, size } = qr;
    const corners = [
      [0, 0],
      [size - 7, 0],
      [0, size - 7],
    ];
    for (const [ox, oy] of corners) {
      // 7×7 外框为深色，中心 3×3 为深色，之间一圈为浅色
      expect(modules[oy][ox]).toBe(true);
      expect(modules[oy + 6][ox + 6]).toBe(true);
      expect(modules[oy + 1][ox + 1]).toBe(false);
      expect(modules[oy + 3][ox + 3]).toBe(true);
      // 分隔符
      if (oy === 0) expect(modules[oy + 7][ox]).toBe(false);
      if (ox === 0) expect(modules[oy][ox + 7]).toBe(false);
    }
  });

  it('时序图形黑白交替', () => {
    const qr = encodeOk('TIMING', { ecc: 'L' });
    for (let i = 8; i < qr.size - 8; i++) {
      expect(qr.modules[6][i]).toBe(i % 2 === 0);
      expect(qr.modules[i][6]).toBe(i % 2 === 0);
    }
  });

  /* ── 固定向量（来自参考实现逐模块比对） ─────────────── */

  it('版本 1-M / 掩码 3 的完整矩阵', () => {
    const qr = encodeOk('HELLO', { ecc: 'M', mask: 3 });
    expect(qr.version).toBe(1);
    expect(rowsToText(qr)).toBe(
      [
        '111111101001001111111',
        '100000101111001000001',
        '101110100010101011101',
        '101110101010101011101',
        '101110100001001011101',
        '100000100001101000001',
        '111111101010101111111',
        '000000001001100000000',
        '101101110101101001011',
        '011011010111111001100',
        '100010100101000000011',
        '101100010001001111010',
        '010111111000100100101',
        '000000001111001000101',
        '111111101001100100000',
        '100000101010000111110',
        '101110100000111111011',
        '101110101011001011110',
        '101110101100101100100',
        '100000100010010110001',
        '111111101010010100000',
      ].join('\n'),
    );
  });

  it('版本 1-Q / 中文（自动掩码）的完整矩阵', () => {
    const qr = encodeOk('中文', { ecc: 'Q' });
    expect(qr.version).toBe(1);
    expect(qr.mask).toBe(6);
    expect(qr.byteLength).toBe(6);
    expect(rowsToText(qr)).toBe(
      [
        '111111100000001111111',
        '100000101000001000001',
        '101110100001001011101',
        '101110101110001011101',
        '101110101110101011101',
        '100000100010001000001',
        '111111101010101111111',
        '000000001100000000000',
        '010111101000111011010',
        '111010001010101010010',
        '010110110011011011100',
        '101111010011000001000',
        '000101100010101001001',
        '000000001011100001010',
        '111111100010111111101',
        '100000101000110101000',
        '101110101101001001011',
        '101110101011100010100',
        '101110100010001101011',
        '100000101010011010011',
        '111111100101000011100',
      ].join('\n'),
    );
  });

  it('跨版本 / 纠错等级的矩阵指纹', () => {
    const cases: { text: string; ecc: EccLevel; version: number; mask: number; digest: string }[] = [
      { text: 'A', ecc: 'L', version: 1, mask: 0, digest: '57d4e8f1' },
      { text: 'https://github.com/ccat0663/ToolBox-Embed', ecc: 'L', version: 3, mask: 2, digest: '7cbd7b4c' },
      { text: 'ToolBox-Embed 嵌入式工具箱', ecc: 'H', version: 4, mask: 5, digest: '3769295b' },
      { text: 'x'.repeat(200), ecc: 'M', version: 10, mask: 2, digest: '2fb50803' },
      { text: 'y'.repeat(600), ecc: 'Q', version: 23, mask: 4, digest: '451c71f3' },
      { text: 'z'.repeat(1200), ecc: 'L', version: 25, mask: 1, digest: '9597fd16' },
      { text: '测试'.repeat(150), ecc: 'H', version: 34, mask: 1, digest: '5f03e880' },
    ];
    for (const item of cases) {
      const qr = encodeOk(item.text, { ecc: item.ecc });
      expect({ version: qr.version, mask: qr.mask }).toEqual({ version: item.version, mask: item.mask });
      expect(digest(qr)).toBe(item.digest);
    }
  });

  it('相同输入结果稳定（掩码选择确定）', () => {
    const a = encodeOk('deterministic', { ecc: 'Q' });
    const b = encodeOk('deterministic', { ecc: 'Q' });
    expect(rowsToText(a)).toBe(rowsToText(b));
  });
});

describe('toSvgPath', () => {
  it('把同一行连续深色模块合并为一条矩形', () => {
    const modules = [
      [true, true, false, true],
      [false, false, false, false],
    ];
    expect(toSvgPath(modules)).toBe('M0 0h2v1h-2zM3 0h1v1h-1z');
  });

  it('应用静区偏移', () => {
    expect(toSvgPath([[true]], 4)).toBe('M4 4h1v1h-1z');
  });
});

describe('toSvg', () => {
  const qr = encodeOk('SVG', { ecc: 'M' });

  it('尺寸包含静区', () => {
    const svg = toSvg(qr, { moduleSize: 8, margin: 4 });
    const expected = (qr.size + 8) * 8;
    expect(svg).toContain(`width="${expected}" height="${expected}"`);
    expect(svg).toContain(`viewBox="0 0 ${qr.size + 8} ${qr.size + 8}"`);
    expect(svg).toContain('<rect');
    expect(svg).toContain('<path');
  });

  it('自定义尺寸生效，静区按模块数扩展', () => {
    const svg = toSvg(qr, { moduleSize: 12, margin: 2 });
    const expected = (qr.size + 4) * 12;
    expect(svg).toContain(`width="${expected}" height="${expected}"`);
    expect(svg).toContain(`viewBox="0 0 ${qr.size + 4} ${qr.size + 4}"`);
  });

  it('输出为自包含 SVG，黑白配色，不含脚本', () => {
    const svg = toSvg(qr);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#000000"');
    expect(svg).not.toContain('<script');
  });
});

