/**
 * 二维码编码（纯逻辑，不依赖 DOM）。
 *
 * 只实现字节模式（UTF-8），覆盖版本 1~40 与 L/M/Q/H 四种纠错等级。
 * 嵌入式场景下内容多为链接、配网信息或短文本，字节模式足够通用；
 * 不做数字/字母数字模式优化，避免为一个工具引入过多分支。
 *
 * 算法遵循 ISO/IEC 18004：数据编码 → Reed-Solomon 纠错 → 交织 →
 * 功能图形 → 掩码择优 → 格式/版本信息。
 */

export type EccLevel = 'L' | 'M' | 'Q' | 'H';

export const ECC_LEVELS: readonly { value: EccLevel; label: string; recover: string }[] = [
  { value: 'L', label: 'L', recover: '约 7%' },
  { value: 'M', label: 'M', recover: '约 15%' },
  { value: 'Q', label: 'Q', recover: '约 25%' },
  { value: 'H', label: 'H', recover: '约 30%' },
];

/** 每个纠错等级每块包含的纠错码字数，索引 [等级][版本]，版本 0 未用。 */
const ECC_CODEWORDS_PER_BLOCK: Record<EccLevel, readonly number[]> = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};

/** 每个纠错等级的数据块数量，索引 [等级][版本]。 */
const NUM_ERROR_CORRECTION_BLOCKS: Record<EccLevel, readonly number[]> = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

const MIN_VERSION = 1;
const MAX_VERSION = 40;

export interface QrCode {
  /** 版本 1~40，尺寸 = version * 4 + 17 */
  readonly version: number;
  readonly ecc: EccLevel;
  /** 实际使用的掩码 0~7 */
  readonly mask: number;
  /** 每边的模块数 */
  readonly size: number;
  /** 行优先矩阵，true 表示深色模块 */
  readonly modules: readonly boolean[][];
  /** 内容按 UTF-8 编码后的字节数 */
  readonly byteLength: number;
}

export interface QrEncodeOptions {
  ecc?: EccLevel;
  /** 最小版本，默认 1；设为大于 maxVersion 时按固定版本处理 */
  minVersion?: number;
  /** 最大版本，默认 40 */
  maxVersion?: number;
  /** 指定掩码 0~7；默认自动择优 */
  mask?: number | 'auto';
}

export interface QrEncodeResult {
  qr: QrCode | null;
  error: string;
}

export interface QrRenderOptions {
  /** 每个模块的像素数，用于 PNG；SVG 通过 width/height 同步 */
  moduleSize?: number;
  /** 四周留白，单位为模块数，标准建议 4 */
  margin?: number;
}

/* ── 容量与版本 ─────────────────────────────────────── */

/**
 * 版本对应的可用数据模块数（不含功能图形）。
 * 用公式计算而不是维护 40 项表，减少抄表出错的可能。
 */
function getNumRawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function getNumDataCodewords(version: number, ecc: EccLevel): number {
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  return rawCodewords - ECC_CODEWORDS_PER_BLOCK[ecc][version] * NUM_ERROR_CORRECTION_BLOCKS[ecc][version];
}

function getCharCountBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

/** 某版本 + 纠错等级能容纳的最大字节数（字节模式）。 */
export function getByteCapacity(version: number, ecc: EccLevel): number {
  if (!Number.isInteger(version) || version < MIN_VERSION || version > MAX_VERSION) return 0;
  const usableBits = getNumDataCodewords(version, ecc) * 8 - 4 - getCharCountBits(version);
  return Math.max(0, Math.floor(usableBits / 8));
}

function pickVersion(byteLength: number, ecc: EccLevel, minVersion: number, maxVersion: number): number {
  for (let version = minVersion; version <= maxVersion; version++) {
    if (byteLength <= getByteCapacity(version, ecc)) return version;
  }
  return 0;
}

/* ── 数据编码 ───────────────────────────────────────── */

class BitBuffer {
  readonly bits: number[] = [];

  /** 按高位在前的顺序追加固定长度的值。 */
  append(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) {
      this.bits.push((value >>> i) & 1);
    }
  }
}

function buildCodewords(textBytes: Uint8Array, version: number, ecc: EccLevel): number[] {
  const capacityBits = getNumDataCodewords(version, ecc) * 8;
  const buffer = new BitBuffer();

  // 字节模式指示符 0100 + 字符计数（版本 1~9 为 8 位，10~40 为 16 位）
  buffer.append(0b0100, 4);
  buffer.append(textBytes.length, getCharCountBits(version));
  for (const byte of textBytes) buffer.append(byte, 8);

  // 终止符最多 4 位；随后补零到字节边界
  const terminator = Math.min(4, capacityBits - buffer.bits.length);
  buffer.append(0, terminator);
  while (buffer.bits.length % 8 !== 0) buffer.bits.push(0);

  const dataCodewords: number[] = [];
  for (let i = 0; i < buffer.bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | buffer.bits[i + j];
    dataCodewords.push(byte);
  }

  // 交替填充 0xEC / 0x11 直到占满数据码字
  const targetCodewords = capacityBits / 8;
  for (let pad = 0xec; dataCodewords.length < targetCodewords; pad ^= 0xec ^ 0x11) {
    dataCodewords.push(pad);
  }

  return interleaveWithEcc(dataCodewords, version, ecc);
}

/* ── Reed-Solomon ───────────────────────────────────── */

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

/** 生成 degree 次的生成多项式（不含最高次项 1）。 */
function reedSolomonDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function reedSolomonRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

/** 按标准把数据块与纠错块交织，确保连续损坏时纠错能力均匀分布。 */
function interleaveWithEcc(dataCodewords: readonly number[], version: number, ecc: EccLevel): number[] {
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecc][version];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecc][version];
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const shortDataLen = shortBlockLen - blockEccLen;

  const divisor = reedSolomonDivisor(blockEccLen);
  const blocks: { data: number[]; ecc: number[] }[] = [];
  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const dataLen = shortDataLen + (i >= numShortBlocks ? 1 : 0);
    const data = dataCodewords.slice(offset, offset + dataLen);
    offset += dataLen;
    blocks.push({ data, ecc: reedSolomonRemainder(data, divisor) });
  }

  const result: number[] = [];
  for (let i = 0; i <= shortDataLen; i++) {
    for (let j = 0; j < numBlocks; j++) {
      if (i < blocks[j].data.length) result.push(blocks[j].data[i]);
    }
  }
  for (let i = 0; i < blockEccLen; i++) {
    for (let j = 0; j < numBlocks; j++) {
      result.push(blocks[j].ecc[i]);
    }
  }
  return result;
}

/* ── 矩阵构造 ───────────────────────────────────────── */

interface Matrix {
  size: number;
  modules: boolean[][];
  isFunction: boolean[][];
}

function createMatrix(version: number): Matrix {
  const size = version * 4 + 17;
  return {
    size,
    modules: Array.from({ length: size }, () => new Array<boolean>(size).fill(false)),
    isFunction: Array.from({ length: size }, () => new Array<boolean>(size).fill(false)),
  };
}

function setFunction(matrix: Matrix, x: number, y: number, dark: boolean): void {
  if (x < 0 || y < 0 || x >= matrix.size || y >= matrix.size) return;
  matrix.modules[y][x] = dark;
  matrix.isFunction[y][x] = true;
}

function drawFinderPattern(matrix: Matrix, centerX: number, centerY: number): void {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      // 7×7 回字：外框与 3×3 中心为深色，中间一圈为浅色；最外圈是分隔符
      setFunction(matrix, centerX + dx, centerY + dy, dist !== 2 && dist !== 4);
    }
  }
}

function getAlignmentPositions(version: number, size: number): number[] {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((size - 13) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

function drawAlignmentPatterns(matrix: Matrix, version: number): void {
  const positions = getAlignmentPositions(version, matrix.size);
  const last = positions.length - 1;
  for (let i = 0; i < positions.length; i++) {
    for (let j = 0; j < positions.length; j++) {
      // 三个角与定位图形重叠，不画
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      const cx = positions[i];
      const cy = positions[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunction(matrix, cx + dx, cy + dy, dist !== 1);
        }
      }
    }
  }
}

function drawFormatBits(matrix: Matrix, ecc: EccLevel, mask: number): void {
  const eccBits: Record<EccLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };
  const data = (eccBits[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  // 第一份：左上角，围绕定位图形
  for (let i = 0; i <= 5; i++) setFunction(matrix, 8, i, ((bits >>> i) & 1) !== 0);
  setFunction(matrix, 8, 7, ((bits >>> 6) & 1) !== 0);
  setFunction(matrix, 8, 8, ((bits >>> 7) & 1) !== 0);
  setFunction(matrix, 7, 8, ((bits >>> 8) & 1) !== 0);
  for (let i = 9; i < 15; i++) setFunction(matrix, 14 - i, 8, ((bits >>> i) & 1) !== 0);

  // 第二份：右上角与左下角
  for (let i = 0; i < 8; i++) setFunction(matrix, matrix.size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
  for (let i = 8; i < 15; i++) setFunction(matrix, 8, matrix.size - 15 + i, ((bits >>> i) & 1) !== 0);
  // 固定深色模块
  setFunction(matrix, 8, matrix.size - 8, true);
}

function drawVersionBits(matrix: Matrix, version: number): void {
  if (version < 7) return;
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  const bits = (version << 12) | rem;

  for (let i = 0; i < 18; i++) {
    const bit = ((bits >>> i) & 1) !== 0;
    const a = matrix.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunction(matrix, a, b, bit);
    setFunction(matrix, b, a, bit);
  }
}

function drawFunctionPatterns(matrix: Matrix, version: number, ecc: EccLevel): void {
  // 先画时序图形，再由定位图形覆盖其两端，避免定位图形被破坏
  for (let i = 0; i < matrix.size; i++) {
    setFunction(matrix, 6, i, i % 2 === 0);
    setFunction(matrix, i, 6, i % 2 === 0);
  }

  drawFinderPattern(matrix, 3, 3);
  drawFinderPattern(matrix, matrix.size - 4, 3);
  drawFinderPattern(matrix, 3, matrix.size - 4);

  drawAlignmentPatterns(matrix, version);
  drawVersionBits(matrix, version);
  // 先写入一份格式信息，把对应模块标记为功能模块，避免数据写入
  drawFormatBits(matrix, ecc, 0);
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x * y) % 3) + ((x + y) % 2)) % 2 === 0;
    default: return false;
  }
}

function applyMask(matrix: Matrix, mask: number): void {
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      if (!matrix.isFunction[y][x] && maskBit(mask, x, y)) {
        matrix.modules[y][x] = !matrix.modules[y][x];
      }
    }
  }
}

function drawCodewords(matrix: Matrix, codewords: readonly number[]): void {
  let bitIndex = 0;
  for (let right = matrix.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // 跳过竖直时序列
    for (let vert = 0; vert < matrix.size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? matrix.size - 1 - vert : vert;
        if (!matrix.isFunction[y][x] && bitIndex < codewords.length * 8) {
          const byte = codewords[bitIndex >>> 3];
          matrix.modules[y][x] = ((byte >>> (7 - (bitIndex & 7))) & 1) !== 0;
          bitIndex++;
        }
      }
    }
  }
}

/* ── 掩码评分 ───────────────────────────────────────── */

const FINDER_PATTERN_A = 0x5d0; // 10111010000
const FINDER_PATTERN_B = 0x05d; // 00001011101

function getPenaltyScore(modules: readonly boolean[][]): number {
  const size = modules.length;
  let score = 0;

  // 规则 1：行/列中连续同色 ≥ 5 个
  for (let i = 0; i < size; i++) {
    for (const horizontal of [true, false]) {
      let last = false;
      let run = 0;
      let started = false;
      for (let j = 0; j < size; j++) {
        const value = horizontal ? modules[i][j] : modules[j][i];
        if (started && value === last) {
          run++;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          last = value;
          run = 1;
          started = true;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
  }

  // 规则 2：2×2 同色块
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = modules[y][x];
      if (
        modules[y][x + 1] === color &&
        modules[y + 1][x] === color &&
        modules[y + 1][x + 1] === color
      ) {
        score += 3;
      }
    }
  }

  // 规则 3：1:1:3:1:1 且一侧有 4 个浅色模块（按 11 位窗口扫描）
  for (let i = 0; i < size; i++) {
    let rowBits = 0;
    let colBits = 0;
    for (let j = 0; j < size; j++) {
      rowBits = ((rowBits << 1) & 0x7ff) | (modules[i][j] ? 1 : 0);
      colBits = ((colBits << 1) & 0x7ff) | (modules[j][i] ? 1 : 0);
      if (j >= 10) {
        if (rowBits === FINDER_PATTERN_A || rowBits === FINDER_PATTERN_B) score += 40;
        if (colBits === FINDER_PATTERN_A || colBits === FINDER_PATTERN_B) score += 40;
      }
    }
  }

  // 规则 4：深色比例偏离 50%
  let dark = 0;
  for (const row of modules) {
    for (const value of row) if (value) dark++;
  }
  const total = size * size;
  score += Math.abs(Math.ceil((dark * 100) / total / 5) - 10) * 10;

  return score;
}

function cloneMatrix(matrix: Matrix): Matrix {
  return {
    size: matrix.size,
    modules: matrix.modules.map((row) => row.slice()),
    isFunction: matrix.isFunction.map((row) => row.slice()),
  };
}

function chooseMask(base: Matrix, ecc: EccLevel): { mask: number; modules: boolean[][] } {
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules: boolean[][] = base.modules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = cloneMatrix(base);
    applyMask(candidate, mask);
    drawFormatBits(candidate, ecc, mask);
    const score = getPenaltyScore(candidate.modules);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate.modules;
    }
  }

  return { mask: bestMask, modules: bestModules };
}

/* ── 对外接口 ───────────────────────────────────────── */

function normalizeVersion(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(MAX_VERSION, Math.max(MIN_VERSION, Math.round(value)));
}

/** 把文本编码为二维码矩阵；内容为空或超出容量时返回 error。 */
export function encodeQr(text: string, options: QrEncodeOptions = {}): QrEncodeResult {
  const ecc = options.ecc ?? 'M';
  if (!['L', 'M', 'Q', 'H'].includes(ecc)) {
    return { qr: null, error: '未知的纠错等级' };
  }

  const minVersion = normalizeVersion(options.minVersion, MIN_VERSION);
  const maxVersion = Math.max(minVersion, normalizeVersion(options.maxVersion, MAX_VERSION));

  const textBytes = new TextEncoder().encode(text);
  if (textBytes.length === 0) {
    return { qr: null, error: '请输入要生成二维码的内容' };
  }

  const version = pickVersion(textBytes.length, ecc, minVersion, maxVersion);
  if (version === 0) {
    const capacity = getByteCapacity(maxVersion, ecc);
    const scope = minVersion === maxVersion ? `版本 ${minVersion}` : `版本 ${maxVersion}`;
    return {
      qr: null,
      error: `内容过长：${scope} 在 ${ecc} 级下最多 ${capacity} 字节，当前 ${textBytes.length} 字节。`,
    };
  }

  const requestedMask = options.mask ?? 'auto';
  if (requestedMask !== 'auto' && (!Number.isInteger(requestedMask) || requestedMask < 0 || requestedMask > 7)) {
    return { qr: null, error: '掩码必须是 0~7 或自动选择' };
  }

  const codewords = buildCodewords(textBytes, version, ecc);
  const matrix = createMatrix(version);
  drawFunctionPatterns(matrix, version, ecc);
  drawCodewords(matrix, codewords);

  const chosen =
    requestedMask === 'auto'
      ? chooseMask(matrix, ecc)
      : (() => {
          const candidate = cloneMatrix(matrix);
          applyMask(candidate, requestedMask);
          drawFormatBits(candidate, ecc, requestedMask);
          return { mask: requestedMask, modules: candidate.modules };
        })();

  return {
    qr: {
      version,
      ecc,
      mask: chosen.mask,
      size: matrix.size,
      modules: chosen.modules,
      byteLength: textBytes.length,
    },
    error: '',
  };
}

/* ── 渲染辅助 ───────────────────────────────────────── */

/**
 * 生成用于 SVG <path> 的数据。相同行的连续深色模块合并成一条矩形，
 * 高版本二维码也能把路径控制在可接受的长度。
 */
export function toSvgPath(modules: readonly boolean[][], margin = 0): string {
  const parts: string[] = [];
  for (let y = 0; y < modules.length; y++) {
    const row = modules[y];
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x++;
      const width = x - start;
      parts.push(`M${start + margin} ${y + margin}h${width}v1h-${width}z`);
    }
  }
  return parts.join('');
}

/** 生成独立的 SVG 文本，供预览、复制与下载共用。 */
export function toSvg(qr: QrCode, options: QrRenderOptions = {}): string {
  const moduleSize = Math.max(1, Math.round(options.moduleSize ?? 8));
  const margin = Math.max(0, Math.round(options.margin ?? 4));
  const total = qr.size + margin * 2;
  const pixels = total * moduleSize;
  const path = toSvgPath(qr.modules, margin);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${pixels}" height="${pixels}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">`,
    `<rect width="${total}" height="${total}" fill="#ffffff"/>`,
    `<path d="${path}" fill="#000000"/>`,
    '</svg>',
  ].join('');
}
