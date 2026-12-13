//! 原生「另存为」对话框。
//!
//! 这里刻意不引入任何文件系统插件或权限：路径由用户在系统对话框里选，
//! 前端只能提交「这一次」的字节与默认文件名，拿到最终路径字符串。
//! 因此 capabilities 里仍不需要 `fs:` 权限。
//!
//! 请求体走 Tauri 的原始字节通道（`Uint8Array` → `InvokeBody::Raw`），
//! 而不是 JSON 数字数组：一张 4 MB 的 BMP 若走 JSON 会膨胀成 400 万个数字。

use tauri::http::HeaderMap;
use tauri::ipc::{InvokeBody, Request};
use tauri::WebviewWindow;

#[cfg(windows)]
#[tauri::command]
pub fn save_file(window: WebviewWindow, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("请求体格式错误：期望原始字节".to_string());
    };
    let file_name = header_text(request.headers(), "x-file-name")?;
    if file_name.is_empty() {
        return Err("缺少文件名".to_string());
    }
    windows_impl::save(&window, &file_name, bytes)
}

#[cfg(not(windows))]
#[tauri::command]
pub fn save_file(_window: WebviewWindow, _request: Request<'_>) -> Result<String, String> {
    Err("该功能仅在 Windows 桌面版可用".to_string())
}

/// 读取请求头并做 percent 解码。
///
/// 前端用 `encodeURIComponent` 编码，因此中文文件名也能完整往返。
pub fn header_text(headers: &HeaderMap, name: &str) -> Result<String, String> {
    let value = headers
        .get(name)
        .ok_or_else(|| format!("缺少请求头 {name}"))?
        .to_str()
        .map_err(|_| format!("请求头 {name} 不是合法的 ASCII"))?;
    percent_decode(value)
}

/// 解码 `%XX` 序列；非法输入返回错误而不是 panic。
pub fn percent_decode(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            if index + 2 >= bytes.len() {
                return Err("percent 编码不完整".to_string());
            }
            let high = hex_value(bytes[index + 1])?;
            let low = hex_value(bytes[index + 2])?;
            out.push((high << 4) | low);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "percent 编码不是合法的 UTF-8".to_string())
}

fn hex_value(byte: u8) -> Result<u8, String> {
    match byte {
        b'0'..=b'9' => Ok(byte - b'0'),
        b'a'..=b'f' => Ok(byte - b'a' + 10),
        b'A'..=b'F' => Ok(byte - b'A' + 10),
        _ => Err("percent 编码包含非法字符".to_string()),
    }
}

/// 把扩展名映射成「另存为」对话框的过滤器。
fn filter_for(extension: &str) -> (&'static str, &'static str) {
    match extension {
        "png" => ("PNG 图片", "*.png"),
        "bmp" => ("BMP 图片", "*.bmp"),
        "svg" => ("SVG 矢量图", "*.svg"),
        "jpg" | "jpeg" => ("JPEG 图片", "*.jpg;*.jpeg"),
        "h" => ("C 头文件", "*.h"),
        "c" => ("C 源文件", "*.c"),
        _ => ("文件", "*.*"),
    }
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

    use super::filter_for;

    const MAX_PATH_CHARS: usize = 32768;

    /// 转成以 NUL 结尾的 UTF-16。
    fn wide(text: &str) -> Vec<u16> {
        OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect()
    }

    /// comdlg32 的过滤器串：`显示名\0通配符\0...\0\0`。
    fn build_filter(extension: &str) -> Vec<u16> {
        let (label, pattern) = filter_for(extension);
        let raw = format!("{label} ({pattern})\0{pattern}\0所有文件 (*.*)\0*.*\0");
        wide(&raw)
    }

    pub fn save(window: &WebviewWindow, file_name: &str, bytes: &[u8]) -> Result<String, String> {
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
        let title = wide("保存文件");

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

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn decodes_ascii_and_chinese() {
        assert_eq!(percent_decode("a.png").unwrap(), "a.png");
        assert_eq!(percent_decode("a%20b.png").unwrap(), "a b.png");
        // "头像.bmp" 的 UTF-8 percent 编码
        assert_eq!(percent_decode("%E5%A4%B4%E5%83%8F.bmp").unwrap(), "头像.bmp");
    }

    #[test]
    fn rejects_malformed_input() {
        assert!(percent_decode("%").is_err());
        assert!(percent_decode("%2").is_err());
        assert!(percent_decode("%GG").is_err());
    }
}
