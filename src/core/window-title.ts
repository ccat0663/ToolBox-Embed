import { APP_NAME, APP_VERSION } from './version';

/**
 * 文档标题（浏览器标签页）固定为「应用名 + 版本号」。
 *
 * 系统原生窗口标题由 Rust 端在启动时设置成同样的内容；
 * 应用内顶栏改为显示当前工具名，避免版本号在两处重复。
 */
export const WINDOW_TITLE = `${APP_NAME} v${APP_VERSION}`;

/** 设置文档标题；原生标题在 `src-tauri/src/lib.rs` 的 setup 里设置。 */
export function applyWindowTitle(): void {
  document.title = WINDOW_TITLE;
}
