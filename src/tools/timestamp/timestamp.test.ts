import { describe, expect, it } from 'vitest';
import {
  OFFSET_GROUPS,
  formatAtOffset,
  formatClockDateAt,
  formatClockTimeAt,
  formatLocal,
  formatOffset,
  formatUtc,
  localOffsetMinutes,
  localOffsetOption,
  offsetWallTimeToDate,
  timestampToDate,
  toOffsetInputValue,
} from './timestamp';

// 固定时间点：2023-11-14T22:13:20.000Z
const FIXED = new Date(1_700_000_000_000);
const BEIJING = 480;
const NEW_YORK = -300;
const UTC = 0;

describe('formatOffset', () => {
  it('正值、负值、零与非整点', () => {
    expect(formatOffset(480)).toBe('UTC+08:00');
    expect(formatOffset(-300)).toBe('UTC-05:00');
    expect(formatOffset(0)).toBe('UTC+00:00');
    expect(formatOffset(330)).toBe('UTC+05:30');
    expect(formatOffset(345)).toBe('UTC+05:45');
    expect(formatOffset(-210)).toBe('UTC-03:30');
  });
});

describe('偏移选项', () => {
  it('覆盖 UTC-12:00 到 UTC+14:00 的整点', () => {
    const whole = OFFSET_GROUPS[0].options;
    expect(whole).toHaveLength(27);
    expect(whole[0].minutes).toBe(-12 * 60);
    expect(whole[whole.length - 1].minutes).toBe(14 * 60);
    expect(whole.map((o) => o.label)).toContain('UTC+08:00');
  });

  it('提供半小时与 45 分钟偏移', () => {
    const labels = OFFSET_GROUPS[1].options.map((o) => o.label);
    expect(labels).toContain('UTC+05:30');
    expect(labels).toContain('UTC+05:45');
    expect(labels).toContain('UTC+06:30');
    expect(labels).toContain('UTC+09:30');
    expect(labels).toContain('UTC+10:30');
    expect(labels).toContain('UTC+12:45');
  });

  it('label 与 minutes 一致', () => {
    for (const group of OFFSET_GROUPS) {
      for (const option of group.options) {
        expect(option.label).toBe(formatOffset(option.minutes));
      }
    }
  });
});

describe('localOffsetOption', () => {
  it('与本机偏移一致', () => {
    const option = localOffsetOption(FIXED);
    expect(option.minutes).toBe(localOffsetMinutes(FIXED));
    expect(option.label).toBe(formatOffset(localOffsetMinutes(FIXED)));
  });
});

describe('formatAtOffset', () => {
  it('同一时刻在不同偏移下的表示', () => {
    expect(formatAtOffset(FIXED, UTC)).toBe('2023-11-14 22:13:20.000');
    expect(formatAtOffset(FIXED, BEIJING)).toBe('2023-11-15 06:13:20.000');
    expect(formatAtOffset(FIXED, NEW_YORK)).toBe('2023-11-14 17:13:20.000');
    expect(formatAtOffset(FIXED, 330)).toBe('2023-11-15 03:43:20.000');
  });

  it('不带毫秒', () => {
    expect(formatAtOffset(FIXED, BEIJING, false)).toBe('2023-11-15 06:13:20');
  });

  it('跨日界线', () => {
    expect(formatAtOffset(FIXED, 14 * 60, false)).toBe('2023-11-15 12:13:20');
    expect(formatAtOffset(FIXED, -12 * 60, false)).toBe('2023-11-14 10:13:20');
  });
});

describe('formatLocal 与 formatUtc', () => {
  it('本地时间等于本机偏移下的表示', () => {
    expect(formatLocal(FIXED)).toBe(formatAtOffset(FIXED, localOffsetMinutes(FIXED)));
  });

  it('UTC 返回裸值，不带后缀', () => {
    expect(formatUtc(FIXED)).toBe('2023-11-14 22:13:20.000');
    expect(formatUtc(FIXED)).toBe(formatAtOffset(FIXED, UTC));
  });
});

describe('formatClockTimeAt / formatClockDateAt', () => {
  it('偏移下的时分秒', () => {
    expect(formatClockTimeAt(FIXED, BEIJING)).toBe('06:13:20');
    expect(formatClockTimeAt(FIXED, UTC)).toBe('22:13:20');
  });

  it('跨日时日期与星期同步变化', () => {
    // 2023-11-14 是星期二
    expect(formatClockDateAt(FIXED, BEIJING)).toBe('2023-11-15 星期三');
    expect(formatClockDateAt(FIXED, UTC)).toBe('2023-11-14 星期二');
  });
});

describe('timestampToDate', () => {
  it('给出所选偏移的时间与 UTC', () => {
    const result = timestampToDate('1700000000', 's', BEIJING);
    expect(result.error).toBeUndefined();
    expect(result.zoned).toBe('2023-11-15 06:13:20.000');
    expect(result.offsetLabel).toBe('UTC+08:00');
    expect(result.utc).toBe('2023-11-14 22:13:20.000');
  });

  it('切换偏移只改变 zoned，UTC 不变', () => {
    const a = timestampToDate('1700000000', 's', BEIJING);
    const b = timestampToDate('1700000000', 's', NEW_YORK);
    const c = timestampToDate('1700000000', 's', UTC);
    expect(a.utc).toBe(b.utc);
    expect(b.utc).toBe(c.utc);
    expect(a.zoned).toBe('2023-11-15 06:13:20.000');
    expect(b.zoned).toBe('2023-11-14 17:13:20.000');
    expect(c.zoned).toBe('2023-11-14 22:13:20.000');
    expect(b.offsetLabel).toBe('UTC-05:00');
  });

  it('毫秒单位', () => {
    expect(timestampToDate('1700000000000', 'ms', UTC).zoned).toBe('2023-11-14 22:13:20.000');
  });

  it('空输入', () => {
    expect(timestampToDate('  ', 's', BEIJING)).toEqual({ empty: true });
  });

  it('非数字与越界', () => {
    expect(timestampToDate('abc', 's', BEIJING).error).toContain('整数');
    expect(timestampToDate('99999999999999999999', 's', BEIJING).error).toContain('安全整数');
    expect(timestampToDate('9007199254740991', 's', BEIJING).error).toContain('无效');
  });
});

describe('offsetWallTimeToDate', () => {
  it('按指定偏移解释墙面时间', () => {
    expect(offsetWallTimeToDate('2023-11-15T06:13:20', BEIJING).date?.getTime()).toBe(
      FIXED.getTime(),
    );
  });

  it('同一墙面时间在不同偏移下对应不同时刻', () => {
    const beijing = offsetWallTimeToDate('2024-06-01T12:00:00', BEIJING).date!.getTime();
    const newYork = offsetWallTimeToDate('2024-06-01T12:00:00', NEW_YORK).date!.getTime();
    expect(beijing).toBe(Date.parse('2024-06-01T04:00:00Z'));
    expect(newYork).toBe(Date.parse('2024-06-01T17:00:00Z'));
    expect(newYork - beijing).toBe(13 * 3600 * 1000);
  });

  it('UTC 偏移下等于同值 ISO', () => {
    expect(offsetWallTimeToDate('2024-01-01T00:00:00', UTC).date?.toISOString()).toBe(
      '2024-01-01T00:00:00.000Z',
    );
  });

  it('空值与格式错误', () => {
    expect(offsetWallTimeToDate('', BEIJING)).toEqual({ empty: true });
    expect(offsetWallTimeToDate('2024/06/01 12:00', BEIJING).error).toContain('无效');
    expect(offsetWallTimeToDate('2024-13-01T00:00', BEIJING).error).toContain('无效');
    expect(offsetWallTimeToDate('2024-06-01T25:00', BEIJING).error).toContain('无效');
  });

  it('拒绝滚动到下一个月的非法日期', () => {
    expect(offsetWallTimeToDate('2024-02-30T00:00', BEIJING).error).toContain('无效');
    expect(offsetWallTimeToDate('2024-04-31T00:00', BEIJING).error).toContain('无效');
  });

  it('不传秒时按 0 秒处理', () => {
    expect(offsetWallTimeToDate('2024-06-01T12:00', UTC).date?.toISOString()).toBe(
      '2024-06-01T12:00:00.000Z',
    );
  });
});

describe('toOffsetInputValue', () => {
  it('输出 datetime-local 可用格式', () => {
    expect(toOffsetInputValue(FIXED, BEIJING)).toBe('2023-11-15T06:13:20');
    expect(toOffsetInputValue(FIXED, UTC)).toBe('2023-11-14T22:13:20');
  });

  it('往返转换保持一致', () => {
    const value = toOffsetInputValue(FIXED, NEW_YORK);
    expect(offsetWallTimeToDate(value, NEW_YORK).date?.getTime()).toBe(FIXED.getTime());
  });
});
