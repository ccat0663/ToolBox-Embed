import { describe, expect, it } from 'vitest';
import { createResults, outputNameFor, patchResult, summarize, type BatchResult } from './batch';

describe('createResults', () => {
  it('由文件名推导数组名并保持输入顺序', () => {
    const results = createResults(['b.bin', 'a b.bin', '中文.bin']);
    expect(results.map((item) => item.arrayName)).toEqual(['b', 'a_b', 'data']);
    expect(results[0]).toMatchObject({
      name: 'b.bin',
      status: 'pending',
      outputName: '',
      sourceBytes: 0,
    });
  });

  it('同批次数组名冲突时追加编号', () => {
    const results = createResults(['a-b.bin', 'a_b.bin', 'a b.bin']);
    expect(results.map((item) => item.arrayName)).toEqual(['a_b', 'a_b_2', 'a_b_3']);
  });

  it('中文文件名推导为带前缀的合法标识符', () => {
    const results = createResults(['固件 v1.2.bin', '中文.bin']);
    expect(results.map((item) => item.arrayName)).toEqual(['data_v1_2', 'data']);
  });
});

describe('outputNameFor', () => {
  it('保留原文件名，只换扩展名', () => {
    expect(outputNameFor('logo.bin', 'h')).toBe('logo.h');
    expect(outputNameFor('a.b.jpeg', 'c')).toBe('a.b.c');
    expect(outputNameFor('固件 v1.2.bin', 'h')).toBe('固件 v1.2.h');
    expect(outputNameFor('noext', 'c')).toBe('noext.c');
  });
});

describe('patchResult', () => {
  it('只替换目标行且不修改原数组', () => {
    const results = createResults(['a.bin', 'b.bin']);
    const patched = patchResult(results, 1, { status: 'success', outputBytes: 100 });
    expect(patched[0].status).toBe('pending');
    expect(patched[1].status).toBe('success');
    expect(patched[1].outputBytes).toBe(100);
    expect(results[1].status).toBe('pending');
  });
});

describe('summarize', () => {
  it('统计成功、失败与输出总字节', () => {
    const results: BatchResult[] = [
      { name: 'a', arrayName: 'a', status: 'success', outputName: 'a.h', outputBytes: 100, sourceBytes: 1, error: '' },
      { name: 'b', arrayName: 'b', status: 'failed', outputName: '', outputBytes: 0, sourceBytes: 2, error: '坏了' },
      { name: 'c', arrayName: 'c', status: 'success', outputName: 'c.h', outputBytes: 50, sourceBytes: 3, error: '' },
      { name: 'd', arrayName: 'd', status: 'pending', outputName: '', outputBytes: 0, sourceBytes: 4, error: '' },
    ];
    expect(summarize(results)).toEqual({ total: 4, success: 2, failed: 1, outputBytes: 150 });
  });

  it('空列表汇总为全 0', () => {
    expect(summarize([])).toEqual({ total: 0, success: 0, failed: 0, outputBytes: 0 });
  });
});
