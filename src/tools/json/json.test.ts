import { describe, expect, it } from 'vitest';
import { collectStats, highlightJson, parseJson, sortJsonKeys, utf8Size } from './json';

describe('parseJson', () => {
  it('解析对象并格式化', () => {
    const result = parseJson('{"a":1}');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.pretty).toBe('{\n  "a": 1\n}');
    }
  });

  it('非法 JSON 返回错误与位置', () => {
    const result = parseJson('{"a":1,}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.line).toBe(1);
    }
  });

  it('多行错误的行号正确', () => {
    const result = parseJson('{\n  "a": 1,\n}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.line).toBe(3);
    }
  });
});

describe('sortJsonKeys', () => {
  it('递归按 key 排序，数组保持顺序', () => {
    const sorted = sortJsonKeys({ b: 1, a: { d: 2, c: 3 }, list: [{ z: 1, y: 2 }] });
    expect(JSON.stringify(sorted)).toBe('{"a":{"c":3,"d":2},"b":1,"list":[{"y":2,"z":1}]}');
  });
});

describe('collectStats', () => {
  it('统计类型、键数、深度与节点数', () => {
    const stats = collectStats({ a: 1, b: { c: [1, 2] } });
    expect(stats).toEqual({ type: '对象', keys: 3, depth: 3, nodes: 6 });
  });

  it('顶层数组', () => {
    expect(collectStats([1, 2, 3]).type).toBe('数组');
  });

  it('标量', () => {
    expect(collectStats(null)).toEqual({ type: 'null', keys: 0, depth: 0, nodes: 1 });
  });
});

describe('highlightJson', () => {
  it('区分 key / 字符串 / null', () => {
    const html = highlightJson('{"a":"b","n":null}');
    expect(html).toContain('<span class="tok-key">"a":</span>');
    expect(html).toContain('<span class="tok-str">"b"</span>');
    expect(html).toContain('<span class="tok-null">null</span>');
  });

  it('转义 HTML 避免注入', () => {
    const html = highlightJson('{"a":"<script>"}');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('utf8Size', () => {
  it('按 UTF-8 计算字节数', () => {
    expect(utf8Size('abc')).toBe(3);
    expect(utf8Size('中文')).toBe(6);
  });
});
