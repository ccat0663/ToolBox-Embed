/**
 * 保存任意二进制文件。
 *
 * 桌面版（Tauri）走 Rust 的原生「另存为」对话框，用户能看到路径并确认；
 * 浏览器预览（`npm run dev`）降级为 `<a download>`，由浏览器下载到默认目录。
 *
 * 返回实际保存路径；浏览器降级与用户取消都返回空字符串。
 */
export async function saveFile(
  fileName: string,
  data: Blob | string,
  mime: string,
): Promise<string> {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;

  if ('__TAURI_INTERNALS__' in window) {
    // 动态导入：浏览器预览下不加载桌面 API
    const { invoke } = await import('@tauri-apps/api/core');
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
    return invoke<string>('save_file', { fileName, bytes });
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return '';
}
