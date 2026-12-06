import { describe, expect, it } from 'vitest';
import {
  BASE_WIDTHS,
  convertBase,
  groupBinary,
  minSignedValue,
  parseBaseValue,
  toTwosComplement,
  wordViews,
} from './base';

describe('parseBaseValue', () => {
  it('解析十进制', () => {
    expect(parseBaseValue('255', 10).value).toBe(255n);
  });

  it('忽略空白、下划线与 0x 前缀', () => {
    expect(parseBaseValue('  FF ', 16).value).toBe(255n);
    expect(parseBaseValue('0xFF', 16).value).toBe(255n);
    expect(parseBaseValue('1111_1111', 2).value).toBe(255n);
  });

  it('空输入返回 empty', () => {
    expect(parseBaseValue('   ', 10)).toEqual({ empty: true });
    expect(parseBaseValue('0x', 16)).toEqual({ empty: true });
    expect(parseBaseValue('-', 10)).toEqual({ empty: true });
  });

  it('非法字符给出错误', () => {
    expect(parseBaseValue('1G', 16).error).toContain('A–F');
    expect(parseBaseValue('9', 8).error).toContain('0–7');
  });

  describe('负数', () => {
    it('十进制负数', () => {
      expect(parseBaseValue('-5', 10).value).toBe(-5n);
      expect(parseBaseValue('-255', 10).value).toBe(-255n);
    });

    it('其他进制负数', () => {
      expect(parseBaseValue('-1', 2).value).toBe(-1n);
      expect(parseBaseValue('-FF', 16).value).toBe(-255n);
      expect(parseBaseValue('-377', 8).value).toBe(-255n);
    });

    it('负号可与进制前缀组合', () => {
      expect(parseBaseValue('-0xFF', 16).value).toBe(-255n);
      expect(parseBaseValue('-0b1010', 2).value).toBe(-10n);
    });

    it('正号可显式书写', () => {
      expect(parseBaseValue('+42', 10).value).toBe(42n);
      expect(parseBaseValue('+0xFF', 16).value).toBe(255n);
    });

    it('-0 归一化为 0', () => {
      expect(parseBaseValue('-0', 10).value).toBe(0n);
      expect(parseBaseValue('-0x0', 16).value).toBe(0n);
    });

    it('负号后跟空白或下划线仍能解析', () => {
      expect(parseBaseValue('- 5', 10).value).toBe(-5n);
      expect(parseBaseValue('-_5', 10).value).toBe(-5n);
    });

    it('负号位置不合法时报错', () => {
      expect(parseBaseValue('5-', 10).error).toBeDefined();
      expect(parseBaseValue('--5', 10).error).toBeDefined();
      expect(parseBaseValue('1-2', 10).error).toBeDefined();
    });
  });
});

describe('convertBase', () => {
  it('转换 255', () => {
    const { data } = convertBase('255', 10);
    expect(data).toBeDefined();
    expect(data!.hex).toBe('FF');
    expect(data!.octal).toBe('377');
    expect(data!.binaryGrouped).toBe('1111 1111');
    expect(data!.bitLength).toBe(8);
    expect(data!.byteLength).toBe(1);
  });

  it('支持超过 64 位的大整数', () => {
    const { data } = convertBase('18446744073709551616', 10);
    expect(data!.hex).toBe('10000000000000000');
    expect(data!.bitLength).toBe(65);
    expect(data!.byteLength).toBe(9);
  });

  describe('负数', () => {
    it('-255 各进制带负号', () => {
      const { data } = convertBase('-255', 10);
      expect(data!.negative).toBe(true);
      expect(data!.value).toBe(-255n);
      expect(data!.magnitude).toBe(255n);
      expect(data!.hex).toBe('-FF');
      expect(data!.octal).toBe('-377');
      expect(data!.decimal).toBe('-255');
      expect(data!.binary).toBe('-11111111');
      expect(data!.binaryGrouped).toBe('-1111 1111');
    });

    it('-1 的二进制不补前导零', () => {
      const { data } = convertBase('-1', 10);
      expect(data!.binaryGrouped).toBe('-1');
    });

    it('位长按绝对值计算', () => {
      const { data } = convertBase('-1', 10);
      expect(data!.bitLength).toBe(1);
      expect(data!.byteLength).toBe(1);
    });

    it('从十六进制输入负数', () => {
      const { data } = convertBase('-0xFF', 16);
      expect(data!.decimal).toBe('-255');
    });

    it('负数大整数', () => {
      const { data } = convertBase('-18446744073709551616', 10);
      expect(data!.hex).toBe('-10000000000000000');
      expect(data!.bitLength).toBe(65);
    });

    it('零不算负数', () => {
      const { data } = convertBase('-0', 10);
      expect(data!.negative).toBe(false);
      expect(data!.hex).toBe('0');
    });

    describe('指定位宽时按补码显示', () => {
      it('-1 在 8 位下全部为 FF', () => {
        const { data } = convertBase('-1', 10, 8);
        expect(data!.binary).toBe('11111111');
        expect(data!.binaryGrouped).toBe('1111 1111');
        expect(data!.octal).toBe('377');
        expect(data!.decimal).toBe('255');
        expect(data!.hex).toBe('FF');
      });

      it('-1 在 16 / 32 / 64 位下的十六进制', () => {
        expect(convertBase('-1', 10, 16).data!.hex).toBe('FFFF');
        expect(convertBase('-1', 10, 32).data!.hex).toBe('FFFFFFFF');
        expect(convertBase('-1', 10, 64).data!.hex).toBe('FFFFFFFFFFFFFFFF');
      });

      it('-255 在 16 位下', () => {
        const { data } = convertBase('-255', 10, 16);
        expect(data!.hex).toBe('FF01');
        expect(data!.binary).toBe('1111111100000001');
        expect(data!.decimal).toBe('65281');
      });

      it('-128 在 8 位边界', () => {
        const { data } = convertBase('-128', 10, 8);
        expect(data!.hex).toBe('80');
        expect(data!.binary).toBe('10000000');
      });

      it('低于有符号下限时报错', () => {
        expect(convertBase('-129', 10, 8).error).toContain('8 位有符号范围');
        expect(convertBase('-32769', 10, 16).error).toContain('16 位有符号范围');
      });

      it('正数不受位宽影响', () => {
        expect(convertBase('255', 10, 8).data!.hex).toBe('FF');
        expect(convertBase('255', 10, 32).data!.hex).toBe('FF');
      });

      it('不传位宽时保持负号形式', () => {
        expect(convertBase('-1', 10).data!.hex).toBe('-1');
      });
    });
  });
});

describe('groupBinary', () => {
  it('按 4 位分组并左补零', () => {
    expect(groupBinary('1')).toBe('0001');
    expect(groupBinary('111111111')).toBe('0001 1111 1111');
  });

  it('负数不补前导零', () => {
    expect(groupBinary('-1')).toBe('-1');
    expect(groupBinary('-11111111')).toBe('-1111 1111');
    expect(groupBinary('-111111111')).toBe('-1 1111 1111');
  });
});

describe('wordViews', () => {
  it('非负数显示补齐的十六进制', () => {
    const views = wordViews(255n);
    expect(views.map((v) => v.text)).toEqual(['0xFF', '0x00FF', '0x000000FF', '0x00000000000000FF']);
    expect(views.every((v) => v.inRange)).toBe(true);
    expect(views.every((v) => !v.twosComplement)).toBe(true);
  });

  it('非负数超出位宽标记为不可用', () => {
    const views = wordViews(256n);
    expect(views[0]).toMatchObject({ width: 8, text: '—', inRange: false });
    expect(views[1].inRange).toBe(true);
  });

  describe('负数按补码显示', () => {
    it('-1 在各位宽下都是全 F', () => {
      const views = wordViews(-1n);
      expect(views.map((v) => v.text)).toEqual([
        '0xFF',
        '0xFFFF',
        '0xFFFFFFFF',
        '0xFFFFFFFFFFFFFFFF',
      ]);
      expect(views.every((v) => v.inRange && v.twosComplement)).toBe(true);
    });

    it('-128 正好是 INT8 最小值', () => {
      const views = wordViews(-128n);
      expect(views[0].text).toBe('0x80');
      expect(views[0].inRange).toBe(true);
      expect(views[1].text).toBe('0xFF80');
    });

    it('-129 超出 INT8 范围但适配 INT16', () => {
      const views = wordViews(-129n);
      expect(views[0]).toMatchObject({ width: 8, text: '—', inRange: false });
      expect(views[1].text).toBe('0xFF7F');
      expect(views[1].inRange).toBe(true);
    });

    it('INT16 边界', () => {
      expect(wordViews(-32768n)[1]).toMatchObject({ text: '0x8000', inRange: true });
      expect(wordViews(-32769n)[1]).toMatchObject({ text: '—', inRange: false });
      expect(wordViews(-32769n)[2].inRange).toBe(true);
    });

    it('INT32 边界', () => {
      expect(wordViews(-2147483648n)[2]).toMatchObject({ text: '0x80000000', inRange: true });
      expect(wordViews(-2147483649n)[2]).toMatchObject({ text: '—', inRange: false });
    });

    it('补码结果对 32 位截断正确', () => {
      // -2 的 INT32 补码应为 0xFFFFFFFE
      expect(wordViews(-2n)[2].text).toBe('0xFFFFFFFE');
      // -255 的 INT16 补码应为 0xFF01
      expect(wordViews(-255n)[1].text).toBe('0xFF01');
    });
  });
});

describe('补码工具函数', () => {
  it('BASE_WIDTHS 覆盖 8/16/32/64', () => {
    expect([...BASE_WIDTHS]).toEqual([8, 16, 32, 64]);
  });

  it('minSignedValue 给出有符号下限', () => {
    expect(minSignedValue(8)).toBe(-128n);
    expect(minSignedValue(16)).toBe(-32768n);
    expect(minSignedValue(32)).toBe(-2147483648n);
  });

  it('toTwosComplement 与手算一致', () => {
    expect(toTwosComplement(-1n, 8)).toBe(0xffn);
    expect(toTwosComplement(-1n, 32)).toBe(0xffffffffn);
    expect(toTwosComplement(-255n, 16)).toBe(0xff01n);
    expect(toTwosComplement(-128n, 8)).toBe(0x80n);
  });

  it('补码与无符号读法互换', () => {
    for (const width of BASE_WIDTHS) {
      for (const value of [-1n, -2n, minSignedValue(width)]) {
        const twos = toTwosComplement(value, width);
        expect(twos - (1n << BigInt(width))).toBe(value);
      }
    }
  });
});
