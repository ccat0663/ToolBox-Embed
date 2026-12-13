/**
 * 批量转换用到的桌面文件能力。
 *
 * 只通过自定义 command 访问文件系统，capabilities 不开放 `fs:` 权限：
 * - 目录由用户在原生对话框里选择；
 * - 读源文件、写输出文件都限定在用户选中的目录内，文件名禁止包含路径分隔符；
 * - 写入只发生在用户事先选定的输出目录，不提供任意路径写入能力。
 */

import { isDesktop } from './save-file';

function requireDesktop(): void {
  if (!isDesktop()) {
    throw new Error('该功能需要在桌面应用中运行');
  }
}

/** 弹系统文件夹选择框；`initial` 为对话框打开时定位到的目录。取消返回空字符串。 */
export async function pickFolder(title: string, initial = ''): Promise<string> {
  requireDesktop();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('pick_folder', { title, initial: initial || null });
}

/** 目录是否仍然存在且可列出；用于恢复上次选择前剔除失效路径。 */
export async function checkDir(dir: string): Promise<boolean> {
  if (!dir || !isDesktop()) return false;
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<boolean>('check_dir', { dir });
  } catch {
    return false;
  }
}

/** 列出目录顶层可直接转换的图片文件名。 */
export async function listImages(dir: string): Promise<string[]> {
  requireDesktop();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string[]>('list_images', { dir });
}

/** 列出目录顶层的全部文件名（不递归），供按任意文件批量转换的工具使用。 */
export async function listFiles(dir: string): Promise<string[]> {
  requireDesktop();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string[]>('list_files', { dir });
}

/** 读取源图片的原始字节。 */
export async function readImage(dir: string, name: string): Promise<Uint8Array<ArrayBuffer>> {
  requireDesktop();
  const { invoke } = await import('@tauri-apps/api/core');
  const buffer = await invoke<ArrayBuffer>('read_image', { dir, name });
  return new Uint8Array(buffer);
}

/** 读取任意文件的原始字节；Rust 侧限制 20 MB。 */
export async function readFile(dir: string, name: string): Promise<Uint8Array<ArrayBuffer>> {
  requireDesktop();
  const { invoke } = await import('@tauri-apps/api/core');
  const buffer = await invoke<ArrayBuffer>('read_file', { dir, name });
  return new Uint8Array(buffer);
}

/** 把结果写进输出目录，返回实际落盘路径（重名时已追加编号）。 */
export async function saveToDir(
  dir: string,
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  requireDesktop();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('save_to_dir', bytes, {
    headers: {
      'x-dir': encodeURIComponent(dir),
      'x-file-name': encodeURIComponent(name),
    },
  });
}

/** 在资源管理器里打开输出目录。 */
export async function openFolder(dir: string): Promise<void> {
  requireDesktop();
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_folder', { dir });
}
