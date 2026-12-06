import { describe, expect, it } from 'vitest';
import {
  decodeUtf8,
  describeByte,
  isPrintableAscii,
  isPrintableAsciiBytes,
  toAsciiColumn,
  toDumpRows,
} from './ascii';

describe('isPrintableAscii', () => {
  it('空格到 ~ 为可打印', () => {
    expect(isPrintableAscii(0x20)).toBe(true);
    expect(isPrintableAscii(0x41)).toBe(true);
    expect(isPrintableAscii(0x7e)).toBe(true);
  });

  it('控制字符与高位字节不可打印', () => {
    expect(isPrintableAscii(0x00)).toBe(false);
    expect(isPrintableAscii(0x09)).toBe(false);
    expect(isPrintableAscii(0x1f)).toBe(false);
    expect(isPrintableAscii(0x7f)).toBe(false);
    expect(isPrintableAscii(0x80)).toBe(false);
    expect(isPrintableAscii(0xff)).toBe(false);
  });
});

describe('describeByte', () => {
  it('可打印字符原样返回', () => {
    expect(describeByte(0x41)).toBe('A');
    expect(describeByte(0x20)).toBe(' ');
    expect(describeByte(0x7e)).toBe('~');
  });

  it('控制字符给助记符', () => {
    expect(describeByte(0x00)).toBe('NUL');
    expect(describeByte(0x09)).toBe('HT');
    expect(describeByte(0x0a)).toBe('LF');
    expect(describeByte(0x0d)).toBe('CR');
    expect(describeByte(0x1b)).toBe('ESC');
    expect(describeByte(0x1f)).toBe('US');
  });

  it('DEL 与高位字节', () => {
    expect(describeByte(0x7f)).toBe('DEL');
    expect(describeByte(0x80)).toBe('高位');
    expect(describeByte(0xff)).toBe('高位');
  });
});

describe('toAsciiColumn', () => {
  it('可打印原样，其余显示为点', () => {
    expect(toAsciiColumn([0x48, 0x65, 0x6c, 0x6c, 0x6f])).toBe('Hello');
    expect(toAsciiColumn([0x00, 0x41, 0x0a, 0x7f, 0x80])).toBe('.A...');
  });

  it('空数组返回空字符串', () => {
    expect(toAsciiColumn([])).toBe('');
  });
});

describe('decodeUtf8', () => {
  it('纯 ASCII 合法', () => {
    const result = decodeUtf8([0x48, 0x65, 0x6c, 0x6c, 0x6f]);
    expect(result).toEqual({ text: 'Hello', valid: true });
  });

  it('中文按 UTF-8 解码', () => {
    // "中" = E4 B8 AD
    const result = decodeUtf8([0xe4, 0xb8, 0xad]);
    expect(result.text).toBe('中');
    expect(result.valid).toBe(true);
  });

  it('意外截断的 UTF-8 序列标记为无效', () => {
    const result = decodeUtf8([0xe4, 0xb8]);
    expect(result.valid).toBe(false);
    expect(result.text).toContain('\uFFFD');
  });

  it('孤立的高位字节标记为无效', () => {
    const result = decodeUtf8([0xff, 0x41]);
    expect(result.valid).toBe(false);
    expect(result.text).toContain('A');
  });

  it('空数组合法且为空字符串', () => {
    expect(decodeUtf8([])).toEqual({ text: '', valid: true });
  });

  it('混合控制字符正常解码', () => {
    const result = decodeUtf8([0x41, 0x0d, 0x0a, 0x42]);
    expect(result).toEqual({ text: 'A\r\nB', valid: true });
  });
});

describe('isPrintableAsciiBytes', () => {
  it('全为可打印 ASCII', () => {
    expect(isPrintableAsciiBytes([0x41, 0x42])).toBe(true);
  });

  it('含控制字符或高位字节则为 false', () => {
    expect(isPrintableAsciiBytes([0x41, 0x00])).toBe(false);
    expect(isPrintableAsciiBytes([0x41, 0x80])).toBe(false);
  });

  it('空数组返回 false', () => {
    expect(isPrintableAsciiBytes([])).toBe(false);
  });
});

describe('toDumpRows', () => {
  it('按 16 字节分行', () => {
    const bytes = Array.from({ length: 20 }, (_, index) => index);
    const rows = toDumpRows(bytes);
    expect(rows).toHaveLength(2);
    expect(rows[0].offset).toBe('00000000');
    expect(rows[1].offset).toBe('00000010');
  });

  it('偏移按 8 位十六进制补齐', () => {
    const bytes = new Array(300).fill(0x41);
    const rows = toDumpRows(bytes);
    expect(rows[0].offset).toBe('00000000');
    expect(rows[1].offset).toBe('00000010');
  });

  it('hex 列固定宽度，末行不足时补空格', () => {
    const rows = toDumpRows([0x41, 0x42, 0x43]);
    expect(rows).toHaveLength(1);
    expect(rows[0].hex).toBe('41 42 43'.padEnd(47, ' '));
    expect(rows[0].hex.length).toBe(47);
  });

  it('ascii 列与字节一一对应', () => {
    const rows = toDumpRows([0x48, 0x69, 0x00]);
    expect(rows[0].ascii).toBe('Hi.');
  });

  it('空数据返回空数组', () => {
    expect(toDumpRows([])).toEqual([]);
  });

  it('自定义每行字节数', () => {
    const rows = toDumpRows([1, 2, 3, 4, 5], 2);
    expect(rows).toHaveLength(3);
    expect(rows[0].ascii).toBe('..');
    expect(rows[2].ascii).toBe('.');
  });
});
