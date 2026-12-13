import { describe, expect, it } from 'vitest';
import {
  createResults,
  extensionOf,
  isSupportedImage,
  listImageNames,
  outputNameFor,
  patchResult,
  summarize,
  type BatchResult,
} from './batch';

describe('extensionOf', () => {
  it('取小写扩展名', () => {
    expect(extensionOf('a.PNG')).toBe('png');
    expect(extensionOf('a.b.jpeg')).toBe('jpeg');
    expect(extensionOf('noext')).toBe('');
    expect(extensionOf('.hidden')).toBe('');
  });
});

describe('isSupportedImage', () => {
  it('接受 png / jpg / jpeg / bmp', () => {
    expect(isSupportedImage('a.png')).toBe(true);
    expect(isSupportedImage('a.PNG')).toBe(true);
    expect(isSupportedImage('a.jpg')).toBe(true);
    expect(isSupportedImage('a.JPEG')).toBe(true);
    expect(isSupportedImage('a.bmp')).toBe(true);
    expect(isSupportedImage('a.BMP')).toBe(true);
    expect(isSupportedImage('a.gif')).toBe(false);
    expect(isSupportedImage('a.webp')).toBe(false);
    expect(isSupportedImage('a.txt')).toBe(false);
    expect(isSupportedImage('a')).toBe(false);
  });
});

describe('listImageNames', () => {
  it('过滤掉不支持的文件并按名称排序', () => {
    const names = ['b.JPG', 'notes.txt', 'A.png', 'c.webp', 'a.jpeg', 'z.gif'];
    expect(listImageNames(names)).toEqual(['a.jpeg', 'A.png', 'b.JPG']);
  });

  it('不修改传入数组', () => {
    const names = ['b.png', 'a.png'];
    listImageNames(names);
    expect(names).toEqual(['b.png', 'a.png']);
  });
});

describe('outputNameFor', () => {
  it('只替换扩展名', () => {
    expect(outputNameFor('photo.PNG')).toBe('photo.bmp');
    expect(outputNameFor('a.b.jpeg')).toBe('a.b.bmp');
    expect(outputNameFor('头像.jpg')).toBe('头像.bmp');
    expect(outputNameFor('有 空格 的名字.png')).toBe('有 空格 的名字.bmp');
  });
});

describe('summary 与结果行', () => {
  it('createResults 生成待处理行', () => {
    expect(createResults(['a.png'])).toEqual([
      {
        name: 'a.png',
        status: 'pending',
        outputName: 'a.bmp',
        outputBytes: 0,
        sourceBytes: 0,
        error: '',
      },
    ]);
  });

  it('patchResult 只替换目标行', () => {
    const results = createResults(['a.png', 'b.png']);
    const patched = patchResult(results, 1, { status: 'success', outputBytes: 100 });
    expect(patched[0].status).toBe('pending');
    expect(patched[1].status).toBe('success');
    expect(patched[1].outputBytes).toBe(100);
    // 原数组不被修改
    expect(results[1].status).toBe('pending');
  });

  it('summarize 统计成功、失败与总输出字节', () => {
    const results: BatchResult[] = [
      { name: 'a', status: 'success', outputName: 'a.bmp', outputBytes: 100, sourceBytes: 1, error: '' },
      { name: 'b', status: 'failed', outputName: 'b.bmp', outputBytes: 0, sourceBytes: 2, error: '坏了' },
      { name: 'c', status: 'success', outputName: 'c.bmp', outputBytes: 50, sourceBytes: 3, error: '' },
      { name: 'd', status: 'pending', outputName: 'd.bmp', outputBytes: 0, sourceBytes: 4, error: '' },
    ];
    expect(summarize(results)).toEqual({ total: 4, success: 2, failed: 1, outputBytes: 150 });
  });

  it('空列表汇总为全 0', () => {
    expect(summarize([])).toEqual({ total: 0, success: 0, failed: 0, outputBytes: 0 });
  });
});
