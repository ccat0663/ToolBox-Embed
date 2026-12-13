/**
 * BIN → C 数组批量转换的纯逻辑：结果行、数组名去重与统计。
 *
 * 不碰 DOM、不碰 Tauri，便于用 Vitest 直接测试。
 */

import { identifierFromFileName, uniqueIdentifier } from './bintoc';

export type BatchStatus = 'pending' | 'running' | 'success' | 'failed';

export interface BatchResult {
  /** 源文件名 */
  name: string;
  /** 由文件名推导的数组名（同批次内已去重） */
  arrayName: string;
  status: BatchStatus;
  /** 实际落盘的文件名（成功时） */
  outputName: string;
  /** 输出字节数（成功时） */
  outputBytes: number;
  /** 源文件字节数 */
  sourceBytes: number;
  /** 失败原因 */
  error: string;
}

export interface BatchSummary {
  total: number;
  success: number;
  failed: number;
  /** 输出总字节数 */
  outputBytes: number;
}

/**
 * 为扫描结果生成初始行。
 *
 * 数组名按文件顺序推导并去重：`a-b.bin` 与 `a_b.bin` 都会得到 `a_b`，
 * 后者自动变成 `a_b_2`，避免两个头文件里的数组同名。
 */
export function createResults(names: readonly string[]): BatchResult[] {
  const used = new Set<string>();
  return names.map((name) => {
    const arrayName = uniqueIdentifier(identifierFromFileName(name), used);
    used.add(arrayName);
    return {
      name,
      arrayName,
      status: 'pending',
      outputName: '',
      outputBytes: 0,
      sourceBytes: 0,
      error: '',
    };
  });
}

/**
 * 批量模式的结果文件名：**保留源文件名**（含中文），只把扩展名换成输出类型。
 *
 * 数组名会做标识符清洗，中文名会退化成 `data`；但输出文件名没必要跟着退化，
 * 按「文件命名」保留原名更利于在输出目录里对上号。重名由保存端自动追加编号。
 */
export function outputNameFor(sourceName: string, extension: 'h' | 'c'): string {
  const dot = sourceName.lastIndexOf('.');
  const stem = dot > 0 ? sourceName.slice(0, dot) : sourceName;
  return `${stem}.${extension}`;
}

/** 更改进度：只替换目标行的字段，返回新数组供 Vue 触发更新。 */
export function patchResult(
  results: readonly BatchResult[],
  index: number,
  patch: Partial<BatchResult>,
): BatchResult[] {
  return results.map((result, current) => (current === index ? { ...result, ...patch } : result));
}

/** 汇总成功/失败数量与输出总字节数。 */
export function summarize(results: readonly BatchResult[]): BatchSummary {
  let success = 0;
  let failed = 0;
  let outputBytes = 0;
  for (const result of results) {
    if (result.status === 'success') {
      success++;
      outputBytes += result.outputBytes;
    } else if (result.status === 'failed') {
      failed++;
    }
  }
  return { total: results.length, success, failed, outputBytes };
}
