//! ToolBox-Embed 应用入口。
//!
//! 工具逻辑目前全部在前端（TypeScript）实现，Rust 侧只保留桌面壳能力。
//! 后续需要串口、文件读写、大文件 CRC 等原生能力时，在此注册 command：
//!
//! ```ignore
//! tauri::Builder::default()
//!     .invoke_handler(tauri::generate_handler![my_command])
//! ```

mod dialog;
mod files;
mod save;
pub mod webview2;

use tauri::Manager;

/// 缺少 WebView2 时的说明文本。
const WEBVIEW2_HELP: &str = "\
本程序需要 Microsoft Edge WebView2 运行时才能显示界面，但当前系统未检测到它。

Windows 10（1803 及以上）和 Windows 11 通常已自带；精简版或服务器版系统可能缺失。

请安装后重试（免费）：
https://developer.microsoft.com/microsoft-edge/webview2/

安装时选择「Evergreen Standalone Installer」即可。";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 便携版没有安装程序代为部署 WebView2，必须在这里先检测。
    // 缺失时窗口根本无法创建，而 release 无控制台，进程会无声退出。
    // `Unknown` 按「大概没问题」处理，避免注册表异常挡住正常机器。
    if matches!(webview2::detect(), webview2::WebView2Status::Missing) {
        dialog::show_error("ToolBox-Embed — 缺少 WebView2 运行时", WEBVIEW2_HELP);
        return;
    }

    // 系统标题栏显示「应用名 + 版本号」；应用内顶栏显示当前工具名，两者不重复。
    // 版本号取自 Cargo 包版本，避免与构建产物脱节。
    let built = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            save::save_file,
            files::pick_folder,
            files::open_folder,
            files::list_images,
            files::list_files,
            files::read_image,
            files::read_file,
            files::save_to_dir,
            files::check_dir
        ])
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title(&format!("ToolBox-Embed v{}", env!("CARGO_PKG_VERSION")));
            }
            Ok(())
        })
        .build(tauri::generate_context!());

    let app = match built {
        Ok(app) => app,
        Err(error) => {
            // 窗口创建失败的原因不止 WebView2 缺失（上面已覆盖常见情况）。
            // release 无控制台，必须弹框告知，否则用户只看到程序一闪而过。
            dialog::show_error(
                "ToolBox-Embed — 启动失败",
                &format!("{error}\n\n若提示与 WebView2 有关，请安装运行时后重试：\n{WEBVIEW2_HELP}"),
            );
            return;
        }
    };

    app.run(|_, _| {});
}
