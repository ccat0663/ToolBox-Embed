import { describe, expect, it } from 'vitest';
import { xorAll, xorWithKey } from './xor';

const HELLO = Array.from(new TextEncoder().encode('HELLO'));

describe('xorAll', () => {
  it('HELLO 的异或结果为 0x42', () => {
    expect(xorAll(HELLO)).toBe(0x42);
  });

  it('空数据为 0', () => {
    expect(xorAll([])).toBe(0);
  });

  it('相同字节两两抵消', () => {
    expect(xorAll([0xaa, 0xaa])).toBe(0);
  });
});

describe('xorWithKey', () => {
  it('密钥循环异或', () => {
    expect(xorWithKey(HELLO, [0xaa, 0x55])).toEqual([0xe2, 0x10, 0xe6, 0x19, 0xe5]);
  });

  it('空密钥抛错', () => {
    expect(() => xorWithKey(HELLO, [])).toThrow('密钥不能为空');
  });

  it('异或两次可还原', () => {
    const key = [0x12, 0x34, 0x56];
    expect(xorWithKey(xorWithKey(HELLO, key), key)).toEqual(HELLO);
  });
});
