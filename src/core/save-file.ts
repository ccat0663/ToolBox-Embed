/**
 * 保存任意二进制文件。
 *
 * 桌面版（Tauri）走 Rust 的原生「另存为」对话框，用户能看到路径并确认；
 * 浏览器预览（`npm run dev`）降级为 `<a download>`，由浏览器下载到默认目录。
 *
 * 返回实际保存路径；浏览器降级与用户取消都返回空字符串。
 */

/** 是否运行在 Tauri 桌面壳里。多个模块都要判断，集中在这里。 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * 把任意抛出值转成可读文本。
 *
 * Tauri 的 command 失败时 reject 的是 **字符串**（Rust 的 `Err(String)`）而不是
 * Error 对象，直接取 `.message` 会得到 `undefined`。这里统一兜底，
 * 界面所有错误提示都必须经过它，避免出现「保存失败：undefined」。
 */
export function describeError(value: unknown): string {
  if (typeof value === 'string') return value || '未知错误';
  if (value instanceof Error) return value.message || value.name || '未知错误';
  if (value && typeof value === 'object') {
    const message = (value as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
    try {
      const text = JSON.stringify(value);
      if (text && text !== '{}') return text;
    } catch {
      // 循环引用等无法序列化的情况，落到下面的兜底
    }
  }
  if (value === undefined || value === null) return '未知错误';
  return String(value);
}

/**
 * 通过 Tauri 的原始字节通道提交二进制。
 *
 * 不能把字节转成 `number[]` 走 JSON：4 MB 的 BMP 会膨胀成 400 万个数字，
 * 序列化与反序列化的开销足以让界面卡住一两秒。
 */
export async function saveFile(
  fileName: string,
  data: Blob | string | Uint8Array<ArrayBuffer>,
  mime: string,
): Promise<string> {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;

  if (isDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(await blob.arrayBuffer());
    return invoke<string>('save_file', bytes, {
      headers: { 'x-file-name': encodeURIComponent(fileName) },
    });
  }

  const download = blob instanceof Uint8Array ? new Blob([blob], { type: mime }) : blob;
  const url = URL.createObjectURL(download);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return '';
}
