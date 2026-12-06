/** 数据输入模式：文本按 UTF-8 编码，十六进制按字节解析，文件按原始字节读取。 */
export type DataMode = 'text' | 'hex' | 'file';

export function utf8ToBytes(text: string): number[] {
  return Array.from(new TextEncoder().encode(text));
}

function isHexDigit(char: string | undefined): boolean {
  return char !== undefined && /[0-9a-fA-F]/.test(char);
}

/**
 * 把任意十六进制文本规整为「两字符一组、单空格分隔」的形式。
 *
 * 输入里允许混有 0x 前缀、空格、换行、逗号等分隔符，统一丢弃后重新分组，
 * 因此粘贴一整段 `AABBCC`、`0xAA,0xBB,0xCC` 或每行一个字节的十六进制转储
 * 都能得到同样的结果。奇数个字符时末尾单个字符原样保留。
 */
export function formatHexInput(raw: string): string {
  const digits = raw.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
  const groups: string[] = [];
  for (let i = 0; i < digits.length; i += 2) {
    groups.push(digits.slice(i, i + 2));
  }
  return groups.join(' ');
}

/** 统计 `text` 中前 `end` 个字符里有多少个十六进制数字，用于重排后还原光标。 */
export function countHexDigitsBefore(text: string, end: number): number {
  let count = 0;
  const limit = Math.min(Math.max(end, 0), text.length);
  for (let i = 0; i < limit; i++) {
    if (isHexDigit(text[i])) count++;
  }
  return count;
}

/**
 * 把「第 N 个十六进制数字之后」的位置映射回格式化字符串中的下标。
 * 配合 {@link countHexDigitsBefore} 使用，保证输入过程中光标不跳到行尾。
 */
export function mapHexCursor(formatted: string, digitIndex: number): number {
  if (digitIndex <= 0) return 0;

  let count = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (isHexDigit(formatted[i])) {
      count++;
      if (count === digitIndex) return i + 1;
    }
  }
  return formatted.length;
}

/** 字节数转可读大小，例如 1536 -> "1.5 KB"。 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/**
 * 解析十六进制字符串为字节数组。
 * 忽略空格、换行、逗号、分号、冒号、下划线、连字符与 0x 前缀。
 */
export function parseHexBytes(text: string): number[] {
  const stripped = text.replace(/0x/gi, '').replace(/[\s,;:_-]+/g, '');
  if (!stripped) return [];

  const bad = stripped.match(/[^0-9a-fA-F]/);
  if (bad) throw new Error(`非法十六进制字符 "${bad[0]}"`);
  if (stripped.length % 2 !== 0) throw new Error('十六进制字符数为奇数，无法按字节解析');

  const bytes: number[] = [];
  for (let i = 0; i < stripped.length; i += 2) {
    bytes.push(parseInt(stripped.slice(i, i + 2), 16));
  }
  return bytes;
}

/** 单字节转两位大写十六进制，例如 0x0A -> "0A"。 */
export function toHexByte(value: number): string {
  return value.toString(16).toUpperCase().padStart(2, '0');
}

/** 字节数组转空格分隔的十六进制字符串。 */
export function toHexBytes(bytes: number[]): string {
  return bytes.map(toHexByte).join(' ');
}

/** 数值按指定位宽（8 / 16 / 32）格式化为大写十六进制，不带 0x 前缀。 */
export function hexPad(value: number, bits: number): string {
  return (value >>> 0).toString(16).toUpperCase().padStart(bits / 4, '0');
}

/** 字节序反转，例如 "4B37" -> "37 4B"。 */
export function byteSwapHex(hex: string): string {
  const pairs = hex.match(/.{2}/g) ?? [];
  return pairs.reverse().join(' ');
}
