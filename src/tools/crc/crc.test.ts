import { describe, expect, it } from 'vitest';
import {
  CRC_PRESETS,
  CRC_WIDTHS,
  computeCrc,
  computeCrcBitwise,
  parseHexField,
  reflectBits,
  toHexField,
  validateCrcParams,
  verifyPreset,
  widthMask,
  type CrcParams,
} from './crc';

const CHECK_BYTES = Array.from(new TextEncoder().encode('123456789'));

describe('reflectBits', () => {
  it('8 位反转', () => {
    expect(reflectBits(0b0000_0001, 8)).toBe(0b1000_0000);
    expect(reflectBits(0b1010_1010, 8)).toBe(0b0101_0101);
  });

  it('16 位反转', () => {
    expect(reflectBits(0x8005, 16)).toBe(0xa001);
  });

  it('非字节对齐位宽', () => {
    expect(reflectBits(0b101, 7)).toBe(0b1010000);
    expect(reflectBits(0b1001, 4)).toBe(0b1001);
  });
});

describe('widthMask', () => {
  it('按位宽给出无符号最大值', () => {
    expect(widthMask(4)).toBe(0xf);
    expect(widthMask(7)).toBe(0x7f);
    expect(widthMask(8)).toBe(0xff);
    expect(widthMask(12)).toBe(0xfff);
    expect(widthMask(16)).toBe(0xffff);
    expect(widthMask(24)).toBe(0xffffff);
    expect(widthMask(32)).toBe(0xffffffff);
  });
});

describe('内置预设', () => {
  it.each(CRC_PRESETS.map((preset) => [preset.name, preset] as const))(
    '%s 符合标准校验值',
    (_name, preset) => {
      expect(computeCrc(CHECK_BYTES, preset)).toBe(preset.check);
      expect(verifyPreset(preset)).toBe(true);
    },
  );

  it('预设没有重名', () => {
    const names = CRC_PRESETS.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('预设参数本身合法', () => {
    for (const preset of CRC_PRESETS) {
      expect(validateCrcParams(preset)).toBe('');
    }
  });

  it('覆盖常见位宽', () => {
    const widths = new Set(CRC_PRESETS.map((p) => p.width));
    for (const width of [4, 5, 7, 8, 12, 16, 24, 32]) {
      expect(widths.has(width)).toBe(true);
    }
  });

  it('CRC-32 结果始终是非负安全整数', () => {
    const crc32 = CRC_PRESETS.find((p) => p.name === 'CRC-32')!;
    for (const data of [[0x00], [0xff, 0xff, 0xff, 0xff], [0x80], []]) {
      const value = computeCrc(data, crc32);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(Number.isSafeInteger(value)).toBe(true);
    }
  });

  it('MODBUS 已知帧', () => {
    const modbus = CRC_PRESETS.find((p) => p.name === 'CRC-16/MODBUS')!;
    expect(computeCrc([0x01, 0x03, 0x00, 0x00, 0x00, 0x0a], modbus)).toBe(0xcdc5);
  });

  it('SD 卡 CRC-7/MMC 保留低位结果', () => {
    const mmc = CRC_PRESETS.find((p) => p.name === 'CRC-7/MMC')!;
    // 0x40 命令起始位 + 0x00 的常见示例，结果必须在 7 位范围内
    const value = computeCrc([0x40, 0x00, 0x00, 0x00, 0x00], mmc);
    expect(value).toBeLessThanOrEqual(0x7f);
    expect(Number.isInteger(value)).toBe(true);
  });

  it('空数据返回初值经 XOROUT 与反转后的结果', () => {
    const crc32 = CRC_PRESETS.find((p) => p.name === 'CRC-32')!;
    expect(computeCrc([], crc32)).toBe(0x00000000);

    const params: CrcParams = { width: 16, poly: 0x1021, init: 0x1234, refin: false, refout: false, xorout: 0x0000 };
    expect(computeCrc([], params)).toBe(0x1234);
  });
});

describe('自定义参数计算', () => {
  it('与内置预设等价的参数得到相同结果', () => {
    for (const preset of CRC_PRESETS) {
      const custom: CrcParams = { ...preset };
      expect(computeCrc(CHECK_BYTES, custom)).toBe(preset.check);
    }
  });

  it('开启 REFIN 与关闭 REFIN 结果不同', () => {
    const base: CrcParams = { width: 16, poly: 0x8005, init: 0xffff, refin: false, refout: false, xorout: 0 };
    expect(computeCrc(CHECK_BYTES, base)).not.toBe(
      computeCrc(CHECK_BYTES, { ...base, refin: true, refout: true }),
    );
  });

  it('非字节对齐位宽可用（CRC-5/USB 参数）', () => {
    const params: CrcParams = {
      width: 5,
      poly: 0x05,
      init: 0x1f,
      refin: true,
      refout: true,
      xorout: 0x1f,
    };
    expect(computeCrc(CHECK_BYTES, params)).toBe(0x19);
  });
});

describe('validateCrcParams', () => {
  const valid: CrcParams = { width: 16, poly: 0x8005, init: 0xffff, refin: true, refout: true, xorout: 0 };

  it('合法参数返回空字符串', () => {
    expect(validateCrcParams(valid)).toBe('');
  });

  it('拒绝越界位宽', () => {
    expect(validateCrcParams({ ...valid, width: 0 })).toContain('宽度');
    expect(validateCrcParams({ ...valid, width: 33 })).toContain('宽度');
    expect(validateCrcParams({ ...valid, width: 12.5 })).toContain('宽度');
  });

  it('拒绝越界或非整数参数', () => {
    expect(validateCrcParams({ ...valid, poly: 0x10000 })).toContain('多项式');
    expect(validateCrcParams({ ...valid, poly: -1 })).toContain('多项式');
    expect(validateCrcParams({ ...valid, init: 1.5 })).toContain('初值');
    expect(validateCrcParams({ ...valid, xorout: 0x1ffff })).toContain('XOROUT');
  });

  it('8 位时上限为 0xFF', () => {
    const crc8: CrcParams = { width: 8, poly: 0x07, init: 0xff, refin: false, refout: false, xorout: 0xff };
    expect(validateCrcParams(crc8)).toBe('');
    expect(validateCrcParams({ ...crc8, poly: 0x100 })).toContain('多项式');
  });

  it('自定义位宽接受任意 1~32 的值', () => {
    const w10: CrcParams = { width: 10, poly: 0x3ff, init: 0x3ff, refin: false, refout: false, xorout: 0x3ff };
    expect(validateCrcParams(w10)).toBe('');
    expect(validateCrcParams({ ...w10, poly: 0x400 })).toContain('多项式');
    expect(validateCrcParams({ ...w10, init: 0x400 })).toContain('初值');
    expect(validateCrcParams({ ...w10, xorout: 0x400 })).toContain('XOROUT');
  });
});

describe('parseHexField', () => {
  it('接受 0x 前缀、空格与下划线', () => {
    expect(parseHexField('0x8005', 16, '多项式').value).toBe(0x8005);
    expect(parseHexField('8005', 16, '多项式').value).toBe(0x8005);
    expect(parseHexField('0x80 05', 16, '多项式').value).toBe(0x8005);
    expect(parseHexField('0x1E_DC_6F_41', 32, '多项式').value).toBe(0x1edc6f41);
  });

  it('大小写均可', () => {
    expect(parseHexField('0xff', 8, '初值').value).toBe(0xff);
    expect(parseHexField('0xFF', 8, '初值').value).toBe(0xff);
  });

  it('空输入视为 0', () => {
    expect(parseHexField('', 16, '初值').value).toBe(0);
    expect(parseHexField('   ', 16, '初值').value).toBe(0);
  });

  it('非法字符与超范围给出错误', () => {
    expect(parseHexField('0xGG', 16, '多项式').error).toContain('多项式');
    expect(parseHexField('0x10000', 16, '多项式').error).toContain('16 位范围');
    expect(parseHexField('0xFFFF', 8, '初值').error).toContain('8 位范围');
    expect(parseHexField('0x10', 4, '多项式').error).toContain('4 位范围');
  });
});

describe('toHexField', () => {
  it('按位宽补零并带 0x 前缀', () => {
    expect(toHexField(0x07, 8)).toBe('0x07');
    expect(toHexField(0x8005, 16)).toBe('0x8005');
    expect(toHexField(0x4c11db7, 32)).toBe('0x04C11DB7');
    expect(toHexField(0x864cfb, 24)).toBe('0x864CFB');
    expect(toHexField(0, 16)).toBe('0x0000');
  });

  it('非字节对齐位宽按最小十六进制位数补齐', () => {
    expect(toHexField(0x09, 7)).toBe('0x09');
    expect(toHexField(0x1f, 5)).toBe('0x1F');
    expect(toHexField(0x3, 4)).toBe('0x3');
  });

  it('与 parseHexField 往返一致', () => {
    for (const width of CRC_WIDTHS) {
      const max = widthMask(width);
      for (const value of [0, 1, max, Math.floor(max / 3)]) {
        expect(parseHexField(toHexField(value, width), width, '').value).toBe(value);
      }
    }
  });
});

describe('查表与逐位一致性', () => {
  const samples = {
    empty: [] as number[],
    single: [0x00],
    checkString: CHECK_BYTES,
    modbusFrame: [0x01, 0x03, 0x00, 0x00, 0x00, 0x0a],
    allBytes: Array.from({ length: 256 }, (_, index) => index),
    long: Array.from({ length: 5000 }, (_, index) => (index * 37 + 11) & 0xff),
  };

  it.each(Object.entries(samples))('所有预设对 %s 的两种实现结果一致', (_name, bytes) => {
    for (const preset of CRC_PRESETS) {
      expect(computeCrc(bytes, preset)).toBe(computeCrcBitwise(bytes, preset));
    }
  });

  it('接受 Uint8Array（按文件读取的返回类型）', () => {
    const bytes = new Uint8Array([0x01, 0x03, 0x00, 0x00, 0x00, 0x0a]);
    const preset = CRC_PRESETS.find((p) => p.name === 'CRC-16/MODBUS')!;
    expect(computeCrc(bytes, preset)).toBe(computeCrcBitwise(bytes, preset));
    expect(computeCrc(bytes, preset)).toBe(0xcdc5);
  });

  it('大文件量级数据两种实现一致（性能回归保护）', () => {
    const bytes = new Uint8Array(200_000);
    for (let index = 0; index < bytes.length; index++) bytes[index] = (index * 31 + 7) & 0xff;
    for (const preset of CRC_PRESETS.filter((p) => p.width >= 8)) {
      expect(computeCrc(bytes, preset)).toBe(computeCrcBitwise(bytes, preset));
    }
  });
});
