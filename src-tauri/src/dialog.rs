//! 启动失败时的原生提示框。
//!
//! 便携版 exe 使用 `windows_subsystem = "windows"`（无控制台），release 又设置了
//! `panic = "abort"`：在 webview 建立之前出问题，stderr 是看不见的，`expect()`
//! 只会让进程无声消失。原生消息框是唯一能告诉用户发生了什么的手段。

/// 弹出模态错误框并等待用户关闭。
#[cfg(target_os = "windows")]
pub fn show_error(title: &str, message: &str) {
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND,
    };

    fn wide(text: &str) -> Vec<u16> {
        std::ffi::OsStr::new(text).encode_wide().chain(once(0)).collect()
    }

    let text = wide(message);
    let caption = wide(title);
    unsafe {
        MessageBoxW(
            0 as HWND,
            text.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
        );
    }
}

/// 非 Windows 下退回 stderr，保证模块可跨平台编译。
#[cfg(not(target_os = "windows"))]
pub fn show_error(title: &str, message: &str) {
    eprintln!("{title}: {message}");
}
