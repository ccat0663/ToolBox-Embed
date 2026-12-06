import { describe, expect, it } from 'vitest';
import { computeChecksum } from './checksum';

const HELLO = Array.from(new TextEncoder().encode('HELLO'));

describe('computeChecksum', () => {
  it('HELLO 的累加结果', () => {
    expect(computeChecksum(HELLO)).toEqual({
      sum8: 0x74,
      complement8: 0x8c,
      onesComplement8: 0x8b,
      sum16: 0x174,
      sum32: 0x174,
    });
  });

  it('空数据全为 0', () => {
    expect(computeChecksum([])).toEqual({
      sum8: 0,
      complement8: 0,
      onesComplement8: 0xff,
      sum16: 0,
      sum32: 0,
    });
  });

  it('按位宽溢出取模', () => {
    const result = computeChecksum([0xff, 0x01]);
    expect(result.sum8).toBe(0);
    expect(result.sum16).toBe(0x100);
  });
});
