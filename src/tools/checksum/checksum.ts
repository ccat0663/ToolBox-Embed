export interface ChecksumResult {
  sum8: number;
  complement8: number;
  onesComplement8: number;
  sum16: number;
  sum32: number;
}

/** 按字节累加，并对 8 / 16 / 32 位分别取模。 */
export function computeChecksum(bytes: readonly number[]): ChecksumResult {
  let sum8 = 0;
  let sum16 = 0;
  let sum32 = 0;

  for (const byte of bytes) {
    sum8 = (sum8 + byte) & 0xff;
    sum16 = (sum16 + byte) & 0xffff;
    sum32 = (sum32 + byte) >>> 0;
  }

  return {
    sum8,
    complement8: (-sum8) & 0xff,
    onesComplement8: ~sum8 & 0xff,
    sum16,
    sum32,
  };
}
