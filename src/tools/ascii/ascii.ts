/** 常见控制字符的可读名称，索引即字节值。 */
const CONTROL_NAMES = [
  'NUL', 'SOH', 'STX', 'ETX', 'EOT', 'ENQ', 'ACK', 'BEL',
  'BS', 'HT', 'LF', 'VT', 'FF', 'CR', 'SO', 'SI',
  'DLE', 'DC1', 'DC2', 'DC3', 'DC4', 'NAK', 'SYN', 'ETB',
  'CAN', 'EM', 'SUB', 'ESC', 'FS', 'GS', 'RS', 'US',
] as const;

/** 可打印 ASCII 区间：0x20（空格）到 0x7E（~）。 */
export function isPrintableAscii(byte: number): boolean {
  return byte >= 0x20 && byte <= 0x7e;
}

/**
 * 单字节的可读描述。
 *
 * 可打印 ASCII 原样给出字符；其余按类别标注：
 * 控制字符用助记符（NUL、LF…），0x7F 为 DEL，128 以上标为「高位」。
 * 高位字节不再重复十六进制值——表格里已有 HEX 列。
 */
export function describeByte(byte: number): string {
  if (isPrintableAscii(byte)) return String.fromCharCode(byte);
  if (byte === 0x7f) return 'DEL';
  if (byte < 0x20) return CONTROL_NAMES[byte] ?? 'CTL';
  return '高位';
}

/** hexdump 的 ASCII 列：可打印字符原样，其余统一显示为 `.`。 */
export function toAsciiColumn(bytes: readonly number[]): string {
  return bytes.map((byte) => (isPrintableAscii(byte) ? String.fromCharCode(byte) : '.')).join('');
}

/**
 * 字节数组按 UTF-8 解码。
 *
 * `valid` 为 false 表示存在无法构成合法 UTF-8 的字节序列，
 * 此时 `text` 是带替换字符（U+FFFD）的尽力解码结果。
 */
export function decodeUtf8(bytes: readonly number[]): { text: string; valid: boolean } {
  const array = Uint8Array.from(bytes);
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(array);
    return { text, valid: true };
  } catch {
    return { text: new TextDecoder('utf-8', { fatal: false }).decode(array), valid: false };
  }
}

/** 字节是否全部落在可打印 ASCII 范围。 */
export function isPrintableAsciiBytes(bytes: readonly number[]): boolean {
  return bytes.length > 0 && bytes.every(isPrintableAscii);
}

export interface DumpRow {
  /** 该行首字节在整段数据中的偏移，8 位大写十六进制 */
  offset: string;
  /** 本行字节的十六进制，按每字节三字符对齐 */
  hex: string;
  /** 本行对应的 ASCII 列 */
  ascii: string;
}

/**
 * 生成 hexdump 风格的分行视图，默认每行 16 字节。
 * 调用方负责限制显示的数据量，本函数不截断。
 */
export function toDumpRows(bytes: readonly number[], bytesPerRow = 16): DumpRow[] {
  const rows: DumpRow[] = [];
  for (let start = 0; start < bytes.length; start += bytesPerRow) {
    const slice = bytes.slice(start, start + bytesPerRow);
    rows.push({
      offset: start.toString(16).toUpperCase().padStart(8, '0'),
      hex: slice
        .map((byte) => byte.toString(16).toUpperCase().padStart(2, '0'))
        .join(' ')
        // 末行不足时补空格，保证 ASCII 列左对齐
        .padEnd(bytesPerRow * 3 - 1, ' '),
      ascii: toAsciiColumn(slice),
    });
  }
  return rows;
}
