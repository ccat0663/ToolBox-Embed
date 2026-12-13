import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearFolderMemory,
  loadFolderMemory,
  saveFolderMemory,
} from './folder-memory';

const KEY_SOURCE = 'toolbox.bmp.folder.source';
const KEY_OUTPUT = 'toolbox.bmp.folder.output';

/** 最小 localStorage 替身：Node 环境没有 DOM。 */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

beforeEach(() => {
  (globalThis as { localStorage?: Storage }).localStorage = new MemoryStorage();
});

describe('loadFolderMemory', () => {
  it('没有记录时返回空值', () => {
    expect(loadFolderMemory()).toEqual({ source: '', output: '' });
  });

  it('两个目录各自独立存储', () => {
    localStorage.setItem(KEY_SOURCE, 'D:/src');
    localStorage.setItem(KEY_OUTPUT, 'D:/out');
    expect(loadFolderMemory()).toEqual({ source: 'D:/src', output: 'D:/out' });
    // 确认不是把两个值拼在同一条 JSON 里
    expect(localStorage.getItem(KEY_SOURCE)).toBe('D:/src');
    expect(localStorage.getItem(KEY_OUTPUT)).toBe('D:/out');
  });
});

describe('saveFolderMemory — 输入输出互不影响', () => {
  it('只改源目录时保留输出目录', () => {
    saveFolderMemory({ source: 'D:/src1', output: 'D:/out1' });
    saveFolderMemory({ source: 'D:/src2' });
    expect(loadFolderMemory()).toEqual({ source: 'D:/src2', output: 'D:/out1' });
  });

  it('只改输出目录时保留源目录', () => {
    saveFolderMemory({ source: 'D:/src1', output: 'D:/out1' });
    saveFolderMemory({ output: 'D:/out2' });
    expect(loadFolderMemory()).toEqual({ source: 'D:/src1', output: 'D:/out2' });
  });

  it('存空字符串等于清除该边，另一边不受影响', () => {
    saveFolderMemory({ source: 'D:/src', output: 'D:/out' });
    saveFolderMemory({ source: '' });
    expect(loadFolderMemory()).toEqual({ source: '', output: 'D:/out' });
    expect(localStorage.getItem(KEY_SOURCE)).toBeNull();
    expect(localStorage.getItem(KEY_OUTPUT)).toBe('D:/out');
  });

  it('支持中文与反斜杠路径', () => {
    const source = 'C:\\Users\\admin\\图片\\素材';
    const output = 'D:\\项目\\输出';
    saveFolderMemory({ source, output });
    expect(loadFolderMemory()).toEqual({ source, output });
  });
});

describe('clearFolderMemory — 可按边清除', () => {
  it('只清源目录', () => {
    saveFolderMemory({ source: 'D:/src', output: 'D:/out' });
    clearFolderMemory('source');
    expect(loadFolderMemory()).toEqual({ source: '', output: 'D:/out' });
  });

  it('只清输出目录', () => {
    saveFolderMemory({ source: 'D:/src', output: 'D:/out' });
    clearFolderMemory('output');
    expect(loadFolderMemory()).toEqual({ source: 'D:/src', output: '' });
  });

  it('不传参数时两边都清', () => {
    saveFolderMemory({ source: 'D:/src', output: 'D:/out' });
    clearFolderMemory();
    expect(loadFolderMemory()).toEqual({ source: '', output: '' });
  });
});

describe('按工具隔离', () => {
  it('BMP 与 BIN 转 C 数组各用一套 key，互不覆盖', () => {
    saveFolderMemory({ source: 'D:/bmp-src', output: 'D:/bmp-out' });
    saveFolderMemory({ source: 'D:/bin-src', output: 'D:/bin-out' }, 'bintoc');

    expect(loadFolderMemory()).toEqual({ source: 'D:/bmp-src', output: 'D:/bmp-out' });
    expect(loadFolderMemory('bintoc')).toEqual({ source: 'D:/bin-src', output: 'D:/bin-out' });
    expect(localStorage.getItem('toolbox.bintoc.folder.source')).toBe('D:/bin-src');
  });

  it('清除一边的记忆不影响另一边', () => {
    saveFolderMemory({ source: 'D:/bmp-src', output: 'D:/bmp-out' });
    saveFolderMemory({ source: 'D:/bin-src', output: 'D:/bin-out' }, 'bintoc');
    clearFolderMemory(undefined, 'bintoc');
    expect(loadFolderMemory()).toEqual({ source: 'D:/bmp-src', output: 'D:/bmp-out' });
    expect(loadFolderMemory('bintoc')).toEqual({ source: '', output: '' });
  });
});

describe('旧版合并存储的迁移', () => {
  it('把旧 JSON 拆成两个 key 并删除旧记录', () => {
    localStorage.setItem(
      'toolbox.bmp.folders',
      JSON.stringify({ source: 'D:/old-src', output: 'D:/old-out' }),
    );
    expect(loadFolderMemory()).toEqual({ source: 'D:/old-src', output: 'D:/old-out' });
    expect(localStorage.getItem(KEY_SOURCE)).toBe('D:/old-src');
    expect(localStorage.getItem(KEY_OUTPUT)).toBe('D:/old-out');
    expect(localStorage.getItem('toolbox.bmp.folders')).toBeNull();
  });

  it('新 key 已有值时不被旧记录覆盖', () => {
    localStorage.setItem(KEY_SOURCE, 'D:/new-src');
    localStorage.setItem(
      'toolbox.bmp.folders',
      JSON.stringify({ source: 'D:/old-src', output: 'D:/old-out' }),
    );
    expect(loadFolderMemory()).toEqual({ source: 'D:/new-src', output: 'D:/old-out' });
  });

  it('旧记录损坏时直接丢弃，不抛异常', () => {
    localStorage.setItem('toolbox.bmp.folders', '{not json');
    expect(loadFolderMemory()).toEqual({ source: '', output: '' });
    expect(localStorage.getItem('toolbox.bmp.folders')).toBeNull();
  });
});
