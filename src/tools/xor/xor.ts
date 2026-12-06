/** 所有字节逐位异或，结果为一个字节。 */
export function xorAll(bytes: readonly number[]): number {
  let value = 0;
  for (const byte of bytes) value ^= byte;
  return value & 0xff;
}

/** 密钥循环异或：数据第 i 字节与 key[i % key.length] 异或。 */
export function xorWithKey(bytes: readonly number[], key: readonly number[]): number[] {
  if (key.length === 0) throw new Error('密钥不能为空');
  return bytes.map((byte, index) => byte ^ key[index % key.length]);
}
