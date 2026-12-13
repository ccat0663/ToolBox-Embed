/**
 * 批量转换的纯逻辑：文件筛选、输出命名、结果统计。
 *
 * 不碰 DOM、不碰 Tauri，便于用 Vitest 直接测试。
 */

export interface ImageEntry {
  name: string;
}

export type BatchStatus = 'pending' | 'running' | 'success' | 'failed';

export interface BatchResult {
  name: string;
  status: BatchStatus;
  /** 输出文件名（成功时） */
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

/** 批量接受哪些扩展名。与 core/image.ts 和 Rust 侧 list_images 保持一致。 */
export const IMAGE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'bmp'];

/** 取扩展名（不含点，小写）；没有扩展名返回空字符串。 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '';
  return name.slice(dot + 1).toLowerCase();
}

/** 是否是要处理的图片。 */
export function isSupportedImage(name: string): boolean {
  return IMAGE_EXTENSIONS.includes(extensionOf(name));
}

/**
 * 过滤并按名称排序。
 *
 * 排序时不区分大小写，保证同一目录在不同批次的处理顺序稳定。
 */
export function listImageNames(names: readonly string[]): string[] {
  return names
    .filter(isSupportedImage)
    .slice()
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** 输出文件名：换扩展名为 bmp，保留原名其余部分。 */
export function outputNameFor(sourceName: string): string {
  const dot = sourceName.lastIndexOf('.');
  const stem = dot > 0 ? sourceName.slice(0, dot) : sourceName;
  return `${stem}.bmp`;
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

/** 为扫描结果生成初始行。 */
export function createResults(names: readonly string[]): BatchResult[] {
  return names.map((name) => ({
    name,
    status: 'pending',
    outputName: outputNameFor(name),
    outputBytes: 0,
    sourceBytes: 0,
    error: '',
  }));
}

/**
 * 更改进度：只替换目标行的字段，避免整个数组被重建。
 * 返回新数组，便于 Vue 的响应式更新。
 */
export function patchResult(
  results: readonly BatchResult[],
  index: number,
  patch: Partial<BatchResult>,
): BatchResult[] {
  return results.map((result, current) => (current === index ? { ...result, ...patch } : result));
}
