export type TimestampUnit = 's' | 'ms';

/**
 * 时区用固定的 UTC 偏移表示（分钟，东为正）。
 *
 * 采用固定偏移而不是 IANA 地区名的原因：
 * - 工具面向嵌入式/上位机场景，设备里配的通常就是固定偏移，而不是时区数据库；
 * - 固定偏移没有夏令时概念，换算就是加减一个常量，结果可以精确预期；
 * - 界面上只看「UTC+08:00」这类偏移，比地区名更直观。
 */
export interface OffsetOption {
  readonly minutes: number;
  /** 显示用标签，如 UTC+08:00 */
  readonly label: string;
}

export interface OffsetGroup {
  readonly label: string;
  readonly options: readonly OffsetOption[];
}

export interface TimestampResult {
  date?: Date;
  /** 所选偏移下的墙面时间，如 2023-11-15 06:13:20.000 */
  zoned?: string;
  /** 所选偏移的标签，如 UTC+08:00 */
  offsetLabel?: string;
  /** UTC 墙面时间，不带后缀 */
  utc?: string;
  error?: string;
  empty?: boolean;
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

/** 把分钟偏移格式化为 UTC±HH:MM。 */
export function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * 可选偏移：UTC-12:00 到 UTC+14:00 的整点，
 * 另补上现实中使用半小时/45 分钟的几个偏移。
 */
const EXTRA_OFFSETS = [330, 345, 390, 570, 630, 765];

function buildOffsetGroups(): OffsetGroup[] {
  const wholeHours: OffsetOption[] = [];
  for (let hour = -12; hour <= 14; hour++) {
    const minutes = hour * 60;
    wholeHours.push({ minutes, label: formatOffset(minutes) });
  }

  const extra: OffsetOption[] = EXTRA_OFFSETS.map((minutes) => ({
    minutes,
    label: formatOffset(minutes),
  }));

  return [
    { label: '整点偏移', options: wholeHours },
    { label: '非整点偏移', options: extra },
  ];
}

export const OFFSET_GROUPS: readonly OffsetGroup[] = buildOffsetGroups();

/** 本地时区在指定时刻的偏移（分钟，东为正）。 */
export function localOffsetMinutes(date: Date = new Date()): number {
  return -date.getTimezoneOffset();
}

/** 本地时区对应的偏移选项；本机偏移不是整点/半点时构造一个临时选项。 */
export function localOffsetOption(date: Date = new Date()): OffsetOption {
  const minutes = localOffsetMinutes(date);
  for (const group of OFFSET_GROUPS) {
    const found = group.options.find((option) => option.minutes === minutes);
    if (found) return found;
  }
  return { minutes, label: formatOffset(minutes) };
}

interface WallTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

/** 取出「时刻 + 偏移」对应的墙面时间（用 UTC getter，避免再叠加本地时区）。 */
function wallTimeAt(date: Date, offsetMinutes: number): WallTimeParts {
  const shifted = new Date(date.getTime() + offsetMinutes * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    millisecond: shifted.getUTCMilliseconds(),
  };
}

function formatParts(parts: WallTimeParts, withMs: boolean): string {
  const base =
    `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ` +
    `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
  return withMs ? `${base}.${pad(parts.millisecond, 3)}` : base;
}

/** 指定偏移下的墙面时间，如 2023-11-15 06:13:20.000。 */
export function formatAtOffset(date: Date, offsetMinutes: number, withMs = true): string {
  return formatParts(wallTimeAt(date, offsetMinutes), withMs);
}

/** 本地时区的墙面时间。 */
export function formatLocal(date: Date, withMs = true): string {
  return formatAtOffset(date, localOffsetMinutes(date), withMs);
}

/** UTC 墙面时间（不带 " UTC" 后缀，界面标签已经写明）。 */
export function formatUtc(date: Date, withMs = true): string {
  return formatParts(
    {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
      millisecond: date.getUTCMilliseconds(),
    },
    withMs,
  );
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

/** 指定偏移下的「日期 + 星期」，如 2026-12-06 星期日。 */
export function formatClockDateAt(date: Date, offsetMinutes: number): string {
  const parts = wallTimeAt(date, offsetMinutes);
  const weekdayIndex = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${WEEKDAYS[weekdayIndex]}`;
}

/** 指定偏移下的时分秒，用于时钟显示。 */
export function formatClockTimeAt(date: Date, offsetMinutes: number): string {
  const parts = wallTimeAt(date, offsetMinutes);
  return `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
}

/** 时间戳转时间。结果为所选偏移下的墙面时间与 UTC 时间。 */
export function timestampToDate(
  raw: string,
  unit: TimestampUnit,
  offsetMinutes: number,
): TimestampResult {
  const trimmed = raw.trim().replace(/[\s,_]/g, '');
  if (!trimmed) return { empty: true };
  if (!/^-?\d+$/.test(trimmed)) return { error: '请输入整数时间戳' };

  const num = Number(trimmed);
  if (!Number.isSafeInteger(num)) return { error: '时间戳超出安全整数范围' };

  const ms = unit === 's' ? num * 1000 : num;
  if (!Number.isFinite(ms) || Math.abs(ms) > 8_640_000_000_000_000) {
    return { error: '无效时间戳' };
  }

  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return { error: '无效时间戳' };

  return {
    date,
    zoned: formatAtOffset(date, offsetMinutes),
    offsetLabel: formatOffset(offsetMinutes),
    utc: formatUtc(date),
  };
}

const WALL_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/;

/**
 * 把 `YYYY-MM-DDTHH:mm[:ss]` 形式的墙面时间按指定偏移解释为具体时刻。
 * 固定偏移就是常量加减，不涉及夏令时，换算结果唯一。
 */
export function offsetWallTimeToDate(
  raw: string,
  offsetMinutes: number,
): { date?: Date; error?: string; empty?: boolean } {
  if (!raw) return { empty: true };

  const match = WALL_TIME_RE.exec(raw);
  if (!match) return { error: '无效日期时间' };

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '0');

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return { error: '无效日期时间' };
  }

  const wallUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  // 拒绝 2 月 30 日这类会被 Date.UTC 滚到下个月的日期
  const verify = new Date(wallUtc);
  if (
    verify.getUTCFullYear() !== year ||
    verify.getUTCMonth() !== month - 1 ||
    verify.getUTCDate() !== day
  ) {
    return { error: '无效日期时间' };
  }

  return { date: new Date(wallUtc - offsetMinutes * 60_000) };
}

/** 生成 <input type="datetime-local"> 需要的字符串，按指定偏移的墙面时间。 */
export function toOffsetInputValue(date: Date, offsetMinutes: number): string {
  return formatAtOffset(date, offsetMinutes, false).replace(' ', 'T');
}
