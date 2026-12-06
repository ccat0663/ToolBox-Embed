import { describe, expect, it } from 'vitest';
import {
  byteSwapHex,
  countHexDigitsBefore,
  formatByteSize,
  formatHexInput,
  hexPad,
  mapHexCursor,
  parseHexBytes,
  toHexByte,
  toHexBytes,
  utf8ToBytes,
} from './bytes';

describe('parseHexBytes', () => {
  it('解析各种分隔符', () => {
    expect(parseHexBytes('AA 55')).toEqual([0xaa, 0x55]);
    expect(parseHexBytes('AA,55;01')).toEqual([0xaa, 0x55, 0x01]);
    expect(parseHexBytes('0xAA 0x55')).toEqual([0xaa, 0x55]);
    expect(parseHexBytes('AA-55')).toEqual([0xaa, 0x55]);
  });

  it('空输入返回空数组', () => {
    expect(parseHexBytes('   ')).toEqual([]);
  });

  it('非法字符与奇数长度抛错', () => {
    expect(() => parseHexBytes('AA ZZ')).toThrow('非法十六进制字符');
    expect(() => parseHexBytes('AAB')).toThrow('奇数');
  });
});

describe('格式化', () => {
  it('toHexByte / toHexBytes', () => {
    expect(toHexByte(0x0a)).toBe('0A');
    expect(toHexBytes([0xaa, 0x55])).toBe('AA 55');
  });

  it('hexPad 按位宽补齐', () => {
    expect(hexPad(0xff, 8)).toBe('FF');
    expect(hexPad(0xff, 16)).toBe('00FF');
    expect(hexPad(0xcbf43926, 32)).toBe('CBF43926');
  });

  it('byteSwapHex 反转字节序', () => {
    expect(byteSwapHex('4B37')).toBe('37 4B');
    expect(byteSwapHex('CBF43926')).toBe('26 39 F4 CB');
  });
});

describe('utf8ToBytes', () => {
  it('中文按 UTF-8 编码', () => {
    expect(utf8ToBytes('中')).toEqual([0xe4, 0xb8, 0xad]);
  });
});

describe('formatHexInput', () => {
  it('每两个字符插入一个空格', () => {
    expect(formatHexInput('AABBCC')).toBe('AA BB CC');
    expect(formatHexInput('aabbcc')).toBe('aa bb cc');
  });

  it('已有分隔符会先丢弃再重新分组', () => {
    expect(formatHexInput('AA 55')).toBe('AA 55');
    expect(formatHexInput('AA  55')).toBe('AA 55');
    expect(formatHexInput('AA,55;01')).toBe('AA 55 01');
    expect(formatHexInput('AA-55')).toBe('AA 55');
    expect(formatHexInput('0xAA 0x55')).toBe('AA 55');
    expect(formatHexInput('0xAA,0xBB,0xCC')).toBe('AA BB CC');
  });

  it('处理换行与多行十六进制转储', () => {
    expect(formatHexInput('AA BB\nCC DD')).toBe('AA BB CC DD');
    expect(formatHexInput('AA\nBB\nCC')).toBe('AA BB CC');
  });

  it('奇数个字符时末尾单个字符保留', () => {
    expect(formatHexInput('AABBC')).toBe('AA BB C');
    expect(formatHexInput('A')).toBe('A');
    expect(formatHexInput('AA B')).toBe('AA B');
  });

  it('空输入与非十六进制内容', () => {
    expect(formatHexInput('')).toBe('');
    expect(formatHexInput('   ')).toBe('');
    expect(formatHexInput('xyz')).toBe('');
    expect(formatHexInput('AA xyz BB')).toBe('AA BB');
  });

  it('规整后仍能被 parseHexBytes 正确解析', () => {
    const source = '0x01,0x03,0x00,0x00,0x00,0x0A';
    expect(parseHexBytes(formatHexInput(source))).toEqual([0x01, 0x03, 0x00, 0x00, 0x00, 0x0a]);
  });
});

describe('光标位置映射', () => {
  it('countHexDigitsBefore 只数十六进制数字', () => {
    expect(countHexDigitsBefore('AA BB CC', 0)).toBe(0);
    expect(countHexDigitsBefore('AA BB CC', 2)).toBe(2);
    expect(countHexDigitsBefore('AA BB CC', 3)).toBe(2);
    expect(countHexDigitsBefore('AA BB CC', 5)).toBe(4);
    expect(countHexDigitsBefore('AA BB CC', 8)).toBe(6);
    expect(countHexDigitsBefore('0x AA', 4)).toBe(2);
  });

  it('mapHexCursor 把数字序号映射回下标', () => {
    expect(mapHexCursor('AA BB CC', 0)).toBe(0);
    expect(mapHexCursor('AA BB CC', 2)).toBe(2);
    expect(mapHexCursor('AA BB CC', 4)).toBe(5);
    expect(mapHexCursor('AA BB CC', 6)).toBe(8);
    expect(mapHexCursor('AA BB CC', 99)).toBe(8);
  });

  it('往返保持在同一位置（逐位输入场景）', () => {
    // 输入 "AAB" 时格式化结果是 "AA B"，光标应落在 B 之后
    const typed = 'AAB';
    const digits = countHexDigitsBefore(typed, typed.length);
    const formatted = formatHexInput(typed);
    expect(formatted).toBe('AA B');
    expect(mapHexCursor(formatted, digits)).toBe(4);
  });

  it('在字符串中间插入时映射到对应位置', () => {
    // 在 "AA BB" 的第 2 个字符后插入，即第一个字节之后
    const typed = 'AA1 BB';
    const digits = countHexDigitsBefore(typed, 3);
    expect(digits).toBe(3);
    const formatted = formatHexInput(typed);
    expect(formatted).toBe('AA 1B B');
    expect(mapHexCursor(formatted, digits)).toBe(4);
  });
});

describe('formatByteSize', () => {
  it('按量级选择单位', () => {
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(-1)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(1024)).toBe('1.0 KB');
    expect(formatByteSize(1536)).toBe('1.5 KB');
    expect(formatByteSize(1024 * 1024)).toBe('1.00 MB');
    expect(formatByteSize(5 * 1024 * 1024)).toBe('5.00 MB');
    expect(formatByteSize(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
  });

  it('非有限值按 0 处理', () => {
    expect(formatByteSize(NaN)).toBe('0 B');
    expect(formatByteSize(Infinity)).toBe('0 B');
  });
});
