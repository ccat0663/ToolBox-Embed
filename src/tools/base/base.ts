export interface BaseParseResult {
  value?: bigint;
  empty?: boolean;
  error?: string;
}

const BASE_RE: Record<number, RegExp> = {
  2: /^[01]+$/,
  8: /^[0-7]+$/,
  10: /^[0-9]+$/,
  16: /^[0-9a-fA-F]+$/,
};

const BASE_PREFIX: Record<number, RegExp> = {
  2: /^0b/i,
  8: /^0o/i,
  10: /^0d/i,
  16: /^0x/i,
};

const BASE_LABEL: Record<number, string> = {
  2: '仅支持 0 / 1',
  8: '仅支持 0–7',
  10: '仅支持 0–9',
  16: '仅支持 0–9 与 A–F',
};

/**
 * 支持 2 / 8 / 10 / 16 进制，允许负号。
 *
 * 容错内容：空白、下划线、0b / 0o / 0d / 0x 前缀。
 * 负号可以写在进制前缀前面（`-0xFF`）。单独一个 `-` 视为空输入。
 */
export function parseBaseValue(text: string, base: number): BaseParseResult {
  if (!BASE_RE[base]) return { error: '不支持的进制' };

  let source = text.replace(/[\s_]+/g, '');
  if (!source) return { empty: true };

  let negative = false;
  if (source[0] === '-' || source[0] === '+') {
    negative = source[0] === '-';
    source = source.slice(1);
    if (!source) return { empty: true };
  }

  if (BASE_PREFIX[base].test(source)) source = source.slice(2);
  if (!source) return { empty: true };
  if (!BASE_RE[base].test(source)) return { error: BASE_LABEL[base] };

  let magnitude = 0n;
  const radix = BigInt(base);
  for (const char of source.toLowerCase()) {
    magnitude = magnitude * radix + BigInt(parseInt(char, 16));
  }

  // -0 归一化为 0，避免下游出现 "-0"
  return { value: negative && magnitude !== 0n ? -magnitude : magnitude };
}

/**
 * 二进制按 4 位分组显示，便于阅读。
 * 正数左补零对齐到 4 位的整数倍；负数不补零，避免 `-1` 显示成 `-0001`。
 * 分组一律从右往左，和手写二进制时的习惯一致。
 */
export function groupBinary(binary: string): string {
  const negative = binary.startsWith('-');
  const digits = negative ? binary.slice(1) : binary;
  const padded = negative ? digits : digits.padStart(Math.ceil(digits.length / 4) * 4, '0');

  const groups: string[] = [];
  for (let end = padded.length; end > 0; end -= 4) {
    groups.unshift(padded.slice(Math.max(0, end - 4), end));
  }
  const grouped = groups.join(' ');
  return negative ? `-${grouped}` : grouped;
}

export interface BaseConversion {
  value: bigint;
  /** 是否为负数 */
  negative: boolean;
  /** 绝对值（负数时用于位宽视图与位长统计） */
  magnitude: bigint;
  binary: string;
  binaryGrouped: string;
  octal: string;
  decimal: string;
  hex: string;
  /** 按绝对值计算的位长 */
  bitLength: number;
  byteLength: number;
}

/** 把非负大整数转成指定进制字符串；`-` 前缀用于未指定位宽时的负数表示。 */
function toBaseString(value: bigint, base: number): string {
  const negative = value < 0n;
  const text = (negative ? -value : value).toString(base).toUpperCase();
  return negative ? `-${text}` : text;
}

/** 可选位宽，用于负数按补码显示。 */
export const BASE_WIDTHS = [8, 16, 32, 64] as const;

/**
 * 把负数转成指定位宽的补码无符号值。
 * 例：-1 在 8 位下为 0xFF，32 位下为 0xFFFFFFFF。
 */
export function toTwosComplement(value: bigint, width: number): bigint {
  return (1n << BigInt(width)) + value;
}

/** 指定位宽下负数的可表示下限（如 8 位为 -128）。 */
export function minSignedValue(width: number): bigint {
  return -(1n << BigInt(width - 1));
}

/**
 * 进制转换。
 *
 * `twosComplementWidth` 指定后，负数按该位宽的补码显示（四种进制都不带负号），
 * 超出该位宽的有符号范围时报错。不指定时负数保持 `-FF` 形式。
 */
export function convertBase(
  text: string,
  base: number,
  twosComplementWidth?: number,
): { data?: BaseConversion; error?: string; empty?: boolean } {
  const parsed = parseBaseValue(text, base);
  if (parsed.error) return { error: parsed.error };
  if (parsed.value === undefined) return { empty: true };

  const value = parsed.value;
  const negative = value < 0n;
  const magnitude = negative ? -value : value;

  // 负数 + 指定位宽 → 补码表示
  if (negative && twosComplementWidth) {
    const min = minSignedValue(twosComplementWidth);
    if (value < min) {
      return {
        error: `超出 ${twosComplementWidth} 位有符号范围（最小 ${min.toString(10)}）`,
      };
    }

    const twos = toTwosComplement(value, twosComplementWidth);
    const binaryDigits = twos.toString(2);
    return {
      data: {
        value,
        negative,
        magnitude,
        binary: binaryDigits,
        binaryGrouped: groupBinary(binaryDigits),
        octal: twos.toString(8).toUpperCase(),
        decimal: twos.toString(10),
        hex: twos.toString(16).toUpperCase(),
        bitLength: binaryDigits.length,
        byteLength: Math.ceil(binaryDigits.length / 8),
      },
    };
  }

  const binaryDigits = magnitude.toString(2);
  const sign = negative ? '-' : '';

  return {
    data: {
      value,
      negative,
      magnitude,
      binary: sign + binaryDigits,
      // 传完整带符号的串：groupBinary 据此决定是否补前导零
      binaryGrouped: groupBinary(sign + binaryDigits),
      octal: toBaseString(value, 8),
      decimal: value.toString(10),
      hex: toBaseString(value, 16),
      // 位长与字节数按绝对值统计：-1 仍视为 1 位
      bitLength: binaryDigits.length,
      byteLength: Math.ceil(binaryDigits.length / 8),
    },
  };
}

export interface WordView {
  width: number;
  /** 位宽内的十六进制表示；负数给出补码 */
  text: string;
  /** 是否落在该位宽的可表示范围内 */
  inRange: boolean;
  /** 负数时对应的补码是否有意义（用于界面提示） */
  twosComplement: boolean;
}

const WORD_WIDTHS = [8, 16, 32, 64] as const;

/**
 * 生成 8 / 16 / 32 / 64 位表示。
 *
 * - 非负数：按无符号范围判断，超出显示 `—`；
 * - 负数：按有符号范围判断（如 INT8 为 -128 ~ 127），范围内给出该位宽的**补码**，
 *   这正好是嵌入式寄存器里实际看到的字节。
 */
export function wordViews(value: bigint): WordView[] {
  return WORD_WIDTHS.map((width) => {
    const bits = BigInt(width);
    const mask = (1n << bits) - 1n;

    if (value >= 0n) {
      if (value > mask) return { width, text: '—', inRange: false, twosComplement: false };
      return {
        width,
        text: '0x' + value.toString(16).toUpperCase().padStart(width / 4, '0'),
        inRange: true,
        twosComplement: false,
      };
    }

    const min = -(1n << (bits - 1n));
    if (value < min) return { width, text: '—', inRange: false, twosComplement: true };

    // 补码 = 2^位宽 + 值，再对 2^位宽 取模
    const twos = (1n << bits) + value;
    return {
      width,
      text: '0x' + twos.toString(16).toUpperCase().padStart(width / 4, '0'),
      inRange: true,
      twosComplement: true,
    };
  });
}
