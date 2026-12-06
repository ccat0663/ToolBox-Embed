/** CRC 参数（Rocksoft 模型），不含名称。 */
export interface CrcParams {
  /** 位宽，支持 3 ~ 32 位 */
  readonly width: number;
  readonly poly: number;
  readonly init: number;
  readonly refin: boolean;
  readonly refout: boolean;
  readonly xorout: number;
}

export interface CrcPreset extends CrcParams {
  readonly name: string;
  /** ASCII "123456789" 的标准校验值，仅用于单元测试自检，界面不展示 */
  readonly check: number;
}

/**
 * 内置预设，按位宽分组。覆盖嵌入式 / 通信 / 存储领域最常见的参数模型。
 *
 * 参数与标准校验值均取自 CRC 目录（Rocksoft 模型），由 crc.test.ts 逐项验证。
 * 新增预设只需在此追加，界面下拉与测试自动覆盖。
 */
export const CRC_PRESETS: readonly CrcPreset[] = [
  // ── 4 / 5 / 7 位：SD 卡、USB token、电信 ──────────────
  { name: 'CRC-4/ITU', width: 4, poly: 0x3, init: 0x0, refin: true, refout: true, xorout: 0x0, check: 0x7 },
  { name: 'CRC-5/USB', width: 5, poly: 0x05, init: 0x1f, refin: true, refout: true, xorout: 0x1f, check: 0x19 },
  { name: 'CRC-7/MMC', width: 7, poly: 0x09, init: 0x00, refin: false, refout: false, xorout: 0x00, check: 0x75 },

  // ── 8 位 ────────────────────────────────────────────
  { name: 'CRC-8', width: 8, poly: 0x07, init: 0x00, refin: false, refout: false, xorout: 0x00, check: 0xf4 },
  { name: 'CRC-8/MAXIM-DOW', width: 8, poly: 0x31, init: 0x00, refin: true, refout: true, xorout: 0x00, check: 0xa1 },
  { name: 'CRC-8/SAE-J1850', width: 8, poly: 0x1d, init: 0xff, refin: false, refout: false, xorout: 0xff, check: 0x4b },
  { name: 'CRC-8/AUTOSAR', width: 8, poly: 0x2f, init: 0xff, refin: false, refout: false, xorout: 0xff, check: 0xdf },
  { name: 'CRC-8/ITU', width: 8, poly: 0x07, init: 0x00, refin: false, refout: false, xorout: 0x55, check: 0xa1 },
  { name: 'CRC-8/ROHC', width: 8, poly: 0x07, init: 0xff, refin: true, refout: true, xorout: 0x00, check: 0xd0 },
  { name: 'CRC-8/HITAG', width: 8, poly: 0x1d, init: 0xff, refin: false, refout: false, xorout: 0x00, check: 0xb4 },
  { name: 'CRC-8/DARC', width: 8, poly: 0x39, init: 0x00, refin: true, refout: true, xorout: 0x00, check: 0x15 },

  // ── 12 位 ───────────────────────────────────────────
  { name: 'CRC-12/UMTS', width: 12, poly: 0x80f, init: 0x000, refin: false, refout: true, xorout: 0x000, check: 0xdaf },

  // ── 16 位 ───────────────────────────────────────────
  { name: 'CRC-16/MODBUS', width: 16, poly: 0x8005, init: 0xffff, refin: true, refout: true, xorout: 0x0000, check: 0x4b37 },
  { name: 'CRC-16/ARC', width: 16, poly: 0x8005, init: 0x0000, refin: true, refout: true, xorout: 0x0000, check: 0xbb3d },
  { name: 'CRC-16/CCITT-FALSE', width: 16, poly: 0x1021, init: 0xffff, refin: false, refout: false, xorout: 0x0000, check: 0x29b1 },
  { name: 'CRC-16/XMODEM', width: 16, poly: 0x1021, init: 0x0000, refin: false, refout: false, xorout: 0x0000, check: 0x31c3 },
  { name: 'CRC-16/KERMIT', width: 16, poly: 0x1021, init: 0x0000, refin: true, refout: true, xorout: 0x0000, check: 0x2189 },
  { name: 'CRC-16/X25', width: 16, poly: 0x1021, init: 0xffff, refin: true, refout: true, xorout: 0xffff, check: 0x906e },
  { name: 'CRC-16/USB', width: 16, poly: 0x8005, init: 0xffff, refin: true, refout: true, xorout: 0xffff, check: 0xb4c8 },
  { name: 'CRC-16/MAXIM-DOW', width: 16, poly: 0x8005, init: 0x0000, refin: true, refout: true, xorout: 0xffff, check: 0x44c2 },
  { name: 'CRC-16/DNP', width: 16, poly: 0x3d65, init: 0x0000, refin: true, refout: true, xorout: 0xffff, check: 0xea82 },
  { name: 'CRC-16/SPI-FUJITSU', width: 16, poly: 0x1021, init: 0x1d0f, refin: false, refout: false, xorout: 0x0000, check: 0xe5cc },
  { name: 'CRC-16/PROFIBUS', width: 16, poly: 0x1dcf, init: 0xffff, refin: false, refout: false, xorout: 0xffff, check: 0xa819 },

  // ── 24 位 ───────────────────────────────────────────
  { name: 'CRC-24/OPENPGP', width: 24, poly: 0x864cfb, init: 0xb704ce, refin: false, refout: false, xorout: 0x000000, check: 0x21cf02 },
  { name: 'CRC-24/BLE', width: 24, poly: 0x00065b, init: 0x555555, refin: true, refout: true, xorout: 0x000000, check: 0xc25a56 },

  // ── 32 位 ───────────────────────────────────────────
  { name: 'CRC-32', width: 32, poly: 0x04c11db7, init: 0xffffffff, refin: true, refout: true, xorout: 0xffffffff, check: 0xcbf43926 },
  { name: 'CRC-32C', width: 32, poly: 0x1edc6f41, init: 0xffffffff, refin: true, refout: true, xorout: 0xffffffff, check: 0xe3069283 },
  { name: 'CRC-32/MPEG-2', width: 32, poly: 0x04c11db7, init: 0xffffffff, refin: false, refout: false, xorout: 0x00000000, check: 0x0376e6e7 },
  { name: 'CRC-32/BZIP2', width: 32, poly: 0x04c11db7, init: 0xffffffff, refin: false, refout: false, xorout: 0xffffffff, check: 0xfc891918 },
  { name: 'CRC-32/POSIX', width: 32, poly: 0x04c11db7, init: 0x00000000, refin: false, refout: false, xorout: 0xffffffff, check: 0x765e7680 },
  { name: 'CRC-32/JAMCRC', width: 32, poly: 0x04c11db7, init: 0xffffffff, refin: true, refout: true, xorout: 0x00000000, check: 0x340bc6d9 },
  { name: 'CRC-32/AUTOSAR', width: 32, poly: 0xf4acfb13, init: 0xffffffff, refin: true, refout: true, xorout: 0xffffffff, check: 0x1697d06a },
];

/** 自定义参数可选位宽。奇数位宽（4/5/7）用于 SD 卡、USB 等场景。 */
export const CRC_WIDTHS = [4, 5, 7, 8, 12, 16, 24, 32] as const;

/** 位反转，用于 refin / refout。 */
export function reflectBits(value: number, bits: number): number {
  let result = 0;
  let v = value >>> 0;
  for (let i = 0; i < bits; i++) {
    result = (result << 1) | (v & 1);
    v >>>= 1;
  }
  return result >>> 0;
}

/** 指定位宽的掩码（无符号）。 */
export function widthMask(width: number): number {
  return width >= 32 ? 0xffffffff : (1 << width) - 1;
}

/**
 * 逐位 CRC 计算，参数语义遵循 Rocksoft 模型，支持 1 ~ 32 位。
 *
 * 作为参考实现保留：位宽小于 8 时无法用字节查表，且大文件场景下
 * 用它与 {@link computeCrc} 的查表结果做交叉校验。
 */
export function computeCrcBitwise(bytes: ArrayLike<number>, params: CrcParams): number {
  const { width } = params;
  const mask = widthMask(width);
  const topBit = 1 << (width - 1);

  let crc = (params.init & mask) >>> 0;

  for (let index = 0; index < bytes.length; index++) {
    let byte = bytes[index] & 0xff;
    if (params.refin) byte = reflectBits(byte, 8);
    for (let bit = 7; bit >= 0; bit--) {
      const inputBit = (byte >>> bit) & 1;
      const top = (crc & topBit) !== 0 ? 1 : 0;
      crc = ((crc << 1) & mask) >>> 0;
      if (top !== inputBit) crc = (crc ^ params.poly) >>> 0;
    }
  }

  if (params.refout) crc = reflectBits(crc, width);
  return ((crc ^ params.xorout) & mask) >>> 0;
}

/** 查表缓存，键为 `位宽:多项式`。表只依赖这两个参数，可安全复用。 */
const TABLE_CACHE = new Map<string, Uint32Array>();

function crcTable(width: number, poly: number): Uint32Array {
  const key = `${width}:${poly}`;
  const cached = TABLE_CACHE.get(key);
  if (cached) return cached;

  const mask = widthMask(width);
  const topBit = 1 << (width - 1);
  const table = new Uint32Array(256);

  for (let index = 0; index < 256; index++) {
    let crc = ((index << (width - 8)) & mask) >>> 0;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & topBit ? ((crc << 1) ^ poly) & mask : (crc << 1) & mask) >>> 0;
    }
    table[index] = crc;
  }

  TABLE_CACHE.set(key, table);
  return table;
}

/**
 * CRC 计算入口：位宽 >= 8 时走字节查表，位宽 < 8 时回退到逐位算法。
 *
 * 查表版本比逐位快约 8 倍，按文件计算 CRC 时差别明显；
 * 两版结果由单元测试保证完全一致。
 */
export function computeCrc(bytes: ArrayLike<number>, params: CrcParams): number {
  if (params.width < 8) return computeCrcBitwise(bytes, params);

  const { width } = params;
  const mask = widthMask(width);
  const table = crcTable(width, params.poly);
  const shift = width - 8;

  let crc = (params.init & mask) >>> 0;
  for (let index = 0; index < bytes.length; index++) {
    let byte = bytes[index] & 0xff;
    if (params.refin) byte = reflectBits(byte, 8);
    const lookup = ((crc >>> shift) ^ byte) & 0xff;
    crc = (((crc << 8) ^ table[lookup]) & mask) >>> 0;
  }

  if (params.refout) crc = reflectBits(crc, width);
  return ((crc ^ params.xorout) & mask) >>> 0;
}

/** 用标准校验串自检预设参数是否配置正确（测试用）。 */
export function verifyPreset(preset: CrcPreset): boolean {
  const bytes = Array.from(new TextEncoder().encode('123456789'));
  return computeCrc(bytes, preset) === preset.check;
}

/** 参数合法性检查，返回空字符串表示合法。 */
export function validateCrcParams(params: CrcParams): string {
  if (!Number.isInteger(params.width) || params.width < 1 || params.width > 32) {
    return '宽度必须是 1 ~ 32 位之间的整数';
  }
  const max = widthMask(params.width);
  if (!Number.isInteger(params.poly) || params.poly < 0 || params.poly > max) {
    return `多项式必须是 0 ~ 0x${max.toString(16).toUpperCase()} 之间的整数`;
  }
  if (!Number.isInteger(params.init) || params.init < 0 || params.init > max) {
    return `初值必须是 0 ~ 0x${max.toString(16).toUpperCase()} 之间的整数`;
  }
  if (!Number.isInteger(params.xorout) || params.xorout < 0 || params.xorout > max) {
    return `XOROUT 必须是 0 ~ 0x${max.toString(16).toUpperCase()} 之间的整数`;
  }
  return '';
}

/** 单个十六进制字段的解析结果。 */
export interface HexFieldResult {
  value?: number;
  error?: string;
}

/**
 * 解析用户输入的十六进制参数，按位宽校验取值范围。
 * 允许 0x 前缀、空格与下划线；空输入视为 0。
 */
export function parseHexField(text: string, width: number, fieldName: string): HexFieldResult {
  const cleaned = text.trim().replace(/^0x/i, '').replace(/[\s_]/g, '');
  if (!cleaned) return { value: 0 };
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) {
    return { error: `${fieldName} 只能是十六进制数字` };
  }

  const value = parseInt(cleaned, 16);
  if (!Number.isSafeInteger(value)) return { error: `${fieldName} 数值过大` };

  const max = widthMask(width);
  if (value > max) {
    return { error: `${fieldName} 超出 ${width} 位范围（最大 0x${max.toString(16).toUpperCase()}）` };
  }
  return { value };
}

/** 把数值格式化为带 0x 前缀、按位宽补齐的十六进制字符串。 */
export function toHexField(value: number, width: number): string {
  return '0x' + (value >>> 0).toString(16).toUpperCase().padStart(Math.max(1, Math.ceil(width / 4)), '0');
}
