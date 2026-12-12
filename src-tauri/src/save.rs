//! 原生「另存为」对话框。
//!
//! 这里刻意不引入任何文件系统插件或权限：路径由用户在系统对话框里选，
//! 前端只能提交「这一次」的字节与默认文件名，拿到最终路径字符串。
//! 因此 capabilities 里仍不需要 `fs:` 权限。

use tauri::WebviewWindow;

#[cfg(windows)]
#[tauri::command]
pub fn save_file(window: WebviewWindow, file_name: String, bytes: Vec<u8>) -> Result<String, String> {
    windows_impl::save(&window, &file_name, &bytes)
}

#[cfg(not(windows))]
#[tauri::command]
pub fn save_file(_window: WebviewWindow, _file_name: String, _bytes: Vec<u8>) -> Result<String, String> {
    Err("该功能仅在 Windows 桌面版可用".to_string())
}

#[cfg(windows)]
mod windows_impl {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use tauri::WebviewWindow;
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetSaveFileNameW, OPENFILENAMEW, OFN_EXPLORER, OFN_NOCHANGEDIR, OFN_OVERWRITEPROMPT,
        OFN_PATHMUSTEXIST,
    };

    const MAX_PATH_CHARS: usize = 32768;

    /// 转成以 NUL 结尾的 UTF-16。
    fn wide(text: &str) -> Vec<u16> {
        OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect()
    }

    /// comdlg32 的过滤器串：`显示名\0通配符\0...\0\0`。
    fn build_filter(extension: &str) -> Vec<u16> {
        let (label, pattern) = match extension {
            "png" => ("PNG 图片", "*.png"),
            "svg" => ("SVG 矢量图", "*.svg"),
            _ => ("文件", "*.*"),
        };
        let raw = format!("{label} ({pattern})\0{pattern}\0所有文件 (*.*)\0*.*\0");
        wide(&raw)
    }

    pub fn save(
        window: &WebviewWindow,
        file_name: &str,
        bytes: &[u8],
    ) -> Result<String, String> {
        let extension = Path::new(file_name)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();

        let mut file_buffer = vec![0u16; MAX_PATH_CHARS];
        let name: Vec<u16> = OsStr::new(file_name).encode_wide().collect();
        if name.len() >= MAX_PATH_CHARS {
            return Err("文件名过长".to_string());
        }
        file_buffer[..name.len()].copy_from_slice(&name);

        let filter = build_filter(&extension);
        let default_ext = wide(&extension);
        let title = wide("保存二维码");

        let mut dialog: OPENFILENAMEW = unsafe { std::mem::zeroed() };
        dialog.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        dialog.hwndOwner = window
            .hwnd()
            .map(|handle| handle.0)
            .unwrap_or(std::ptr::null_mut());
        dialog.lpstrFilter = filter.as_ptr();
        dialog.lpstrFile = file_buffer.as_mut_ptr();
        dialog.nMaxFile = MAX_PATH_CHARS as u32;
        dialog.lpstrTitle = title.as_ptr();
        dialog.lpstrDefExt = default_ext.as_ptr();
        // 不改工作目录：程序的当前目录可能只读（U 盘 / Program Files）。
        dialog.Flags = OFN_EXPLORER | OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

        let confirmed = unsafe { GetSaveFileNameW(&mut dialog) };
        if confirmed == 0 {
            // 取消与「对话框创建失败」无法区分，统一视为取消：前端不提示错误。
            return Ok(String::new());
        }

        let length = file_buffer.iter().position(|&ch| ch == 0).unwrap_or(0);
        let path = String::from_utf16_lossy(&file_buffer[..length]);
        std::fs::write(&path, bytes).map_err(|error| format!("写入失败：{error}"))?;
        Ok(path)
    }
}
