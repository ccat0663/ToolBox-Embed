//! WebView2 运行时检测。
//!
//! 本程序依赖 WebView2 渲染界面。Windows 10 1803+ 与 Windows 11 通常自带，
//! 但精简版 / 服务器版可能缺失，缺失时窗口根本无法创建。
//!
//! 便携版没有安装程序去自动部署 WebView2，所以必须在启动前自行检测，
//! 否则在 release（`panic = "abort"` 且无控制台）下进程会无声退出。
//!
//! 检测方法遵循微软文档：读取
//! `...\Microsoft\EdgeUpdate\Clients\{GUID}` 下的 `pv` 值。
//! 64 位系统上该运行时是 32 位的，注册表位置在 `WOW6432Node` 下；
//! 32 位系统则直接在 `SOFTWARE` 下。按用户安装的情况在 HKCU。

/// WebView2 的 EdgeUpdate 客户端 GUID（微软文档）。
const WEBVIEW2_CLIENT_GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

/// 判断注册表里的 `pv` 原始值是否代表「已安装」。
///
/// 微软的约定：值不存在、空字符串、`0.0.0.0` 都表示未安装。
/// 保持为纯函数，便于单元测试。
pub fn version_is_installed(pv: Option<&str>) -> bool {
    match pv {
        None => false,
        Some(value) => {
            let trimmed = value.trim();
            !trimmed.is_empty() && trimmed != "0.0.0.0"
        }
    }
}

/// 探测结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebView2Status {
    /// 已安装，附带版本号。
    Installed(String),
    /// 确定缺失（注册表可读，但没有可用版本）。
    Missing,
    /// 无法判断（例如拒绝访问）。调用方应继续启动，让运行时自己报错，
    /// 而不是因为注册表异常挡住一台其实正常的机器。
    Unknown,
}

/// 读取一个注册表位置下的 `pv` 值。
///
/// `Ok(None)` 表示键或值不存在（正常的「此处未安装」）；
/// `Err(())` 表示查询本身因其他原因失败。
#[cfg(target_os = "windows")]
fn read_pv(hive: *mut std::ffi::c_void, subkey: &str) -> Result<Option<String>, ()> {
    use winreg::enums::KEY_READ;
    use winreg::RegKey;

    let key = match RegKey::predef(hive).open_subkey_with_flags(subkey, KEY_READ) {
        Ok(key) => key,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    match key.get_value::<String, _>("pv") {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(()),
    }
}

/// 探测本机的 WebView2 运行时。
#[cfg(target_os = "windows")]
pub fn detect() -> WebView2Status {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

    let locations = [
        (
            HKEY_LOCAL_MACHINE,
            format!(r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}"),
        ),
        (
            HKEY_LOCAL_MACHINE,
            format!(r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}"),
        ),
        (
            HKEY_CURRENT_USER,
            format!(r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}"),
        ),
    ];

    let mut any_read_ok = false;
    for (hive, subkey) in locations {
        match read_pv(hive, &subkey) {
            Ok(Some(value)) if version_is_installed(Some(&value)) => {
                return WebView2Status::Installed(value);
            }
            Ok(_) => any_read_ok = true,
            Err(()) => {}
        }
    }

    if any_read_ok {
        WebView2Status::Missing
    } else {
        WebView2Status::Unknown
    }
}

#[cfg(not(target_os = "windows"))]
pub fn detect() -> WebView2Status {
    WebView2Status::Unknown
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_installed_accepts_real_versions() {
        assert!(version_is_installed(Some("153.0.4234.32")));
        assert!(version_is_installed(Some(" 120.0.0.1 ")));
        assert!(version_is_installed(Some("1.0.0.0")));
    }

    #[test]
    fn version_is_installed_rejects_absent_and_zero() {
        assert!(!version_is_installed(None));
        assert!(!version_is_installed(Some("")));
        assert!(!version_is_installed(Some("   ")));
        assert!(!version_is_installed(Some("0.0.0.0")));
        assert!(!version_is_installed(Some(" 0.0.0.0 ")));
    }
}
