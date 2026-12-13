use tauri::ipc::{InvokeBody, Request, Response};
use tauri::WebviewWindow;

/// 追加到 `save_file` 文件名前的自动编号上限。
/// 同一目录连续导出 `a.bmp` 时会得到 `a (1).bmp`、`a (2).bmp`……
const MAX_NAME_ATTEMPTS: u32 = 1000;

/// 批量处理的单文件上限：超过 64 MB 的图片在 WebView 里解码也不现实。
const MAX_IMAGE_BYTES: u64 = 64 * 1024 * 1024;

/// BIN → C 数组的单文件上限：与前端 `MAX_FILE_BYTES` 保持一致。
/// 20 MB 二进制生成的 C 源码约 120 MB，再大既难编译也没必要。
const MAX_BIN_BYTES: u64 = 20 * 1024 * 1024;

const IMAGE_EXTENSIONS: [&str; 4] = ["png", "jpg", "jpeg", "bmp"];

/// 检查目录是否仍然存在且可访问。
///
/// 前端在恢复「上次选择的目录」时先调用它：目录可能已被删除、改名或所在的
/// 盘符已拔出，这种情况下要把路径从记忆里清掉，而不是留着让后续命令报错。
#[tauri::command]
pub fn check_dir(dir: String) -> bool {
    if dir.trim().is_empty() {
        return false;
    }
    let path = std::path::Path::new(&dir);
    // 目录存在、确实是目录，并且能列出来（排除权限被撤销的情况）
    path.is_dir() && std::fs::read_dir(path).is_ok()
}

/// 列出目录下可直接处理的图片文件名（不含路径，不递归）。
#[tauri::command]
pub fn list_images(dir: String) -> Result<Vec<String>, String> {
    let path = validate_dir(&dir)?;
    let entries = std::fs::read_dir(&path).map_err(|error| format!("读取目录失败：{error}"))?;

    let mut names = Vec::new();
    for entry in entries.flatten() {
        let file_type = entry.file_type().map_err(|error| format!("读取目录失败：{error}"))?;
        if !file_type.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let extension = std::path::Path::new(&name)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if IMAGE_EXTENSIONS.contains(&extension.as_str()) {
            names.push(name);
        }
    }
    names.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    Ok(names)
}

/// 读取源图片的原始字节，以二进制响应返回（前端拿到 ArrayBuffer）。
#[tauri::command]
pub fn read_image(dir: String, name: String) -> Result<Response, String> {
    let path = validate_dir(&dir)?;
    validate_file_name(&name)?;
    let full = path.join(&name);

    let metadata = std::fs::metadata(&full).map_err(|error| format!("读取失败：{error}"))?;
    if !metadata.is_file() {
        return Err("目标不是文件".to_string());
    }
    if metadata.len() > MAX_IMAGE_BYTES {
        return Err("文件超过 64 MB，已跳过".to_string());
    }

    let bytes = std::fs::read(&full).map_err(|error| format!("读取失败：{error}"))?;
    Ok(Response::new(bytes))
}

/// 列出目录顶层的全部文件名（不含路径，不递归）。
///
/// 与 `list_images` 的区别是不筛选扩展名，供「任意文件」批量转换使用。
#[tauri::command]
pub fn list_files(dir: String) -> Result<Vec<String>, String> {
    let path = validate_dir(&dir)?;
    let entries = std::fs::read_dir(&path).map_err(|error| format!("读取目录失败：{error}"))?;

    let mut names = Vec::new();
    for entry in entries.flatten() {
        let file_type = entry.file_type().map_err(|error| format!("读取目录失败：{error}"))?;
        if file_type.is_file() {
            names.push(entry.file_name().to_string_lossy().to_string());
        }
    }
    names.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    Ok(names)
}

/// 读取任意文件的原始字节；超过 20 MB 直接拒绝。
#[tauri::command]
pub fn read_file(dir: String, name: String) -> Result<Response, String> {
    let path = validate_dir(&dir)?;
    validate_file_name(&name)?;
    let full = path.join(&name);

    let metadata = std::fs::metadata(&full).map_err(|error| format!("读取失败：{error}"))?;
    if !metadata.is_file() {
        return Err("目标不是文件".to_string());
    }
    if metadata.len() > MAX_BIN_BYTES {
        return Err("文件超过 20 MB，已跳过".to_string());
    }

    let bytes = std::fs::read(&full).map_err(|error| format!("读取失败：{error}"))?;
    Ok(Response::new(bytes))
}

/// 把结果直接写进用户事先选好的输出目录；重名自动追加 ` (n)`。
#[tauri::command]
pub fn save_to_dir(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("请求体格式错误：期望原始字节".to_string());
    };
    let dir = crate::save::header_text(request.headers(), "x-dir")?;
    let name = crate::save::header_text(request.headers(), "x-file-name")?;
    let target_dir = validate_dir(&dir)?;
    validate_file_name(&name)?;

    let target = unique_path(&target_dir, &name);
    std::fs::write(&target, bytes).map_err(|error| format!("写入失败：{error}"))?;
    Ok(target.to_string_lossy().to_string())
}

#[cfg(windows)]
#[tauri::command]
pub fn pick_folder(
    window: WebviewWindow,
    title: String,
    initial: Option<String>,
) -> Result<String, String> {
    windows_impl::pick_folder(&window, &title, initial.as_deref())
}

#[cfg(not(windows))]
#[tauri::command]
pub fn pick_folder(
    _window: WebviewWindow,
    _title: String,
    _initial: Option<String>,
) -> Result<String, String> {
    Err("该功能仅在 Windows 桌面版可用".to_string())
}

#[cfg(windows)]
#[tauri::command]
pub fn open_folder(window: WebviewWindow, dir: String) -> Result<(), String> {
    windows_impl::open_folder(&window, &dir)
}

#[cfg(not(windows))]
#[tauri::command]
pub fn open_folder(_window: WebviewWindow, _dir: String) -> Result<(), String> {
    Err("该功能仅在 Windows 桌面版可用".to_string())
}

/// 只允许直接子文件：拒绝分隔符、盘符与上跳，防止借文件名逃出输出目录。
pub fn validate_file_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("文件名为空".to_string());
    }
    if name.len() > 255 {
        return Err("文件名过长".to_string());
    }
    if name.contains('/') || name.contains('\\') || name.contains(':') {
        return Err("文件名不能包含路径分隔符".to_string());
    }
    // 只有整个名字是 `.` / `..` 才是上跳；`a..b.bin` 这样的合法文件名要放行。
    // 分隔符已被拒绝，名字永远只是目标目录的一个子项，内部出现 `..` 不会逃出目录。
    if name == "." || name == ".." {
        return Err("文件名不能为上跳路径".to_string());
    }
    // Windows 文件名非法字符（不含已单独处理的 \ / :）
    if name.chars().any(|ch| "<>\"|?*".contains(ch)) {
        return Err("文件名包含非法字符".to_string());
    }
    Ok(())
}

/// 校验目录：必须存在且确实是目录。
pub fn validate_dir(dir: &str) -> Result<std::path::PathBuf, String> {
    let path = std::path::Path::new(dir);
    if dir.trim().is_empty() {
        return Err("目录为空".to_string());
    }
    if !path.is_dir() {
        return Err(format!("目录不存在：{dir}"));
    }
    Ok(path.to_path_buf())
}

/// 在目标目录里挑一个不冲突的文件名：`a.bmp`、`a (1).bmp`、`a (2).bmp`……
pub fn unique_path(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }

    let path = std::path::Path::new(name);
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(name);
    let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("");

    for index in 1..=MAX_NAME_ATTEMPTS {
        let candidate_name = if extension.is_empty() {
            format!("{stem} ({index})")
        } else {
            format!("{stem} ({index}).{extension}")
        };
        let candidate = dir.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }

    // 极端情况下直接用原名覆盖：调用方已通过「另存为」之外的方式确认过覆盖行为，
    // 这里只在编号用尽时兜底，避免无限循环。
    dir.join(name)
}

#[cfg(windows)]
mod windows_impl {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use tauri::WebviewWindow;
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName,
        FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    /// 转成以 NUL 结尾的 UTF-16（供 windows-sys 的 ShellExecuteW 用）。
    fn wide(text: &str) -> Vec<u16> {
        OsStr::new(text).encode_wide().chain(std::iter::once(0)).collect()
    }

    /// 把 Tauri 窗口句柄转成 `windows` crate 的 HWND（IFileDialog::Show 用）。
    fn owner(window: &WebviewWindow) -> Option<HWND> {
        window.hwnd().ok().map(|handle| HWND(handle.0 as *mut core::ffi::c_void))
    }

    /// windows-sys 版本的窗口句柄（ShellExecuteW 用）。
    fn sys_owner(window: &WebviewWindow) -> *mut core::ffi::c_void {
        window
            .hwnd()
            .map(|handle| handle.0 as *mut core::ffi::c_void)
            .unwrap_or(std::ptr::null_mut())
    }

    /// 弹出现代文件夹选择框（带面包屑、前进/后退、可输入路径）。
    ///
    /// 用 `IFileOpenDialog` + `FOS_PICKFOLDERS` 而不是老的 `SHBrowseForFolderW`：
    /// 后者即使加了 `BIF_NEWDIALOGSTYLE`，一旦用 `pidlRoot` 指定起始目录就会把
    /// 命名空间钉死，用户无法返回上级；不指定又会丢掉「记住上次目录」的能力。
    /// `IFileDialog::SetFolder` 只设置「当前导航位置」，完整导航能力保留。
    pub fn pick_folder(
        window: &WebviewWindow,
        title: &str,
        initial: Option<&str>,
    ) -> Result<String, String> {
        // COM 初始化：已在同一线程初始化过会返回 S_FALSE / RPC_E_CHANGED_MODE，
        // 这两种情况都可以继续用（只需在成功初始化时负责反初始化）。
        let mut should_uninit = false;
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        if hr.is_ok() {
            should_uninit = true;
        } else if hr.0 != windows::Win32::Foundation::RPC_E_CHANGED_MODE.0 {
            return Err(format!("初始化 COM 失败：{hr:?}"));
        }

        let result = (|| -> Result<String, String> {
            let dialog: IFileOpenDialog = unsafe {
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            }
            .map_err(|error| format!("创建文件夹对话框失败：{error}"))?;

            let base: IFileDialog = windows::core::Interface::cast(&dialog)
                .map_err(|error| format!("获取文件对话框接口失败：{error}"))?;

            let options = unsafe {
                base.GetOptions().map_err(|error| format!("读取对话框选项失败：{error}"))?
            };
            unsafe {
                base.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)
            }
            .map_err(|error| format!("设置对话框选项失败：{error}"))?;

            let title_hstring = HSTRING::from(title);
            unsafe { base.SetTitle(PCWSTR(title_hstring.as_ptr())) }
                .map_err(|error| format!("设置对话框标题失败：{error}"))?;

            // 起始目录：只有路径确实存在时才设置，否则对话框落到默认位置。
            if let Some(path) = initial.filter(|p| !p.is_empty() && Path::new(p).is_dir()) {
                let path_hstring = HSTRING::from(path);
                match unsafe {
                    SHCreateItemFromParsingName::<_, _, IShellItem>(
                        PCWSTR(path_hstring.as_ptr()),
                        None,
                    )
                } {
                    Ok(item) => {
                        // SetFolder 只导航到该目录，不限制可浏览范围
                        let _ = unsafe { base.SetFolder(&item) };
                    }
                    Err(_) => {
                        // 解析失败（权限、路径过长等）时忽略，不影响正常选择
                    }
                }
            }

            match unsafe { base.Show(owner(window)) } {
                Ok(()) => {}
                Err(error) => {
                    // 用户取消 / 关闭：HRESULT 为 0x800704C7 (ERROR_CANCELLED)
                    if error.code().0 as u32 == 0x8007_04C7 {
                        return Ok(String::new());
                    }
                    return Err(format!("打开文件夹对话框失败：{error}"));
                }
            }

            let item: IShellItem = unsafe {
                base.GetResult().map_err(|error| format!("读取所选目录失败：{error}"))?
            };
            let raw = unsafe {
                item.GetDisplayName(SIGDN_FILESYSPATH)
                    .map_err(|error| format!("读取目录路径失败：{error}"))?
            };
            let path = unsafe { raw.to_string() }.map_err(|error| format!("路径编码无效：{error}"))?;
            Ok(path)
        })();

        if should_uninit {
            unsafe { CoUninitialize() };
        }
        result
    }

    pub fn open_folder(window: &WebviewWindow, dir: &str) -> Result<(), String> {
        let path = Path::new(dir);
        if !path.is_dir() {
            return Err(format!("目录不存在：{dir}"));
        }

        let operation = wide("open");
        let target = wide(dir);
        // 返回值大于 32 才算成功，这是 ShellExecute 的历史约定。
        let result = unsafe {
            ShellExecuteW(
                sys_owner(window),
                operation.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if result as isize <= 32 {
            return Err("无法打开文件夹".to_string());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{check_dir, list_files, read_file, unique_path, validate_dir, validate_file_name};

    /// 每个测试用独立目录，避免并行执行时互相干扰。
    fn temp_dir(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "toolbox-embed-{label}-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_names_that_escape_directory() {
        assert!(validate_file_name("a.bmp").is_ok());
        assert!(validate_file_name("头像 (1).bmp").is_ok());
        assert!(validate_file_name("../a.bmp").is_err());
        assert!(validate_file_name("a/b.bmp").is_err());
        assert!(validate_file_name("a\\b.bmp").is_err());
        assert!(validate_file_name("C:a.bmp").is_err());
        assert!(validate_file_name("a?b.bmp").is_err());
        assert!(validate_file_name("").is_err());
        // 只有整体为 `..` 才是上跳；内部连续点号是合法文件名
        assert!(validate_file_name("..").is_err());
        assert!(validate_file_name("a..b.bin").is_ok());
    }

    #[test]
    fn rejects_missing_directory() {
        assert!(validate_dir("").is_err());
        assert!(validate_dir("Z:\\definitely\\missing\\dir").is_err());
    }

    /// check_dir 是恢复记忆路径时的守门人：目录被删、被换成文件、
    /// 或路径为空都必须判为无效，否则界面会显示一个点进去就报错的目录。
    #[test]
    fn check_dir_rejects_missing_and_non_directory() {
        let base = std::env::temp_dir().join(format!("toolbox-embed-check-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();

        assert!(check_dir(base.to_string_lossy().to_string()));

        // 不存在的路径
        let missing = base.join("gone");
        assert!(!check_dir(missing.to_string_lossy().to_string()));

        // 存在但是文件而不是目录
        let file = base.join("a.bmp");
        std::fs::write(&file, b"x").unwrap();
        assert!(!check_dir(file.to_string_lossy().to_string()));

        // 空值与空白
        assert!(!check_dir(String::new()));
        assert!(!check_dir("   ".to_string()));

        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn unique_path_appends_counter() {
        let dir = std::env::temp_dir().join(format!("toolbox-embed-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let first = unique_path(&dir, "a.bmp");
        assert_eq!(first, dir.join("a.bmp"));
        std::fs::write(&first, b"x").unwrap();

        let second = unique_path(&dir, "a.bmp");
        assert_eq!(second, dir.join("a (1).bmp"));
        std::fs::write(&second, b"x").unwrap();

        let third = unique_path(&dir, "a.bmp");
        assert_eq!(third, dir.join("a (2).bmp"));

        std::fs::remove_dir_all(&dir).ok();
    }

    /// BIN → C 数组的批量扫描不筛选扩展名：任意文件都要列出来，目录要排除。
    #[test]
    fn list_files_returns_all_top_level_files() {
        let dir = temp_dir("list-files");
        std::fs::write(dir.join("b.bin"), b"bb").unwrap();
        std::fs::write(dir.join("A.txt"), b"a").unwrap();
        std::fs::create_dir(dir.join("sub")).unwrap();
        // 名字像文件的目录也不能混进列表
        std::fs::create_dir(dir.join("fake.bin")).unwrap();

        let names = list_files(dir.to_string_lossy().to_string()).unwrap();
        assert_eq!(names, vec!["A.txt".to_string(), "b.bin".to_string()]);

        std::fs::remove_dir_all(&dir).ok();
    }

    /// 20 MB 是产品的硬上限：正好 20 MB 可读，超 1 字节就拒绝，
    /// 且拒绝必须发生在 `std::fs::read` 之前，避免为超限文件分配整块内存。
    #[test]
    fn read_file_rejects_files_over_20_mb() {
        let dir = temp_dir("read-file-limit");
        let oversized = dir.join("big.bin");
        let file = std::fs::File::create(&oversized).unwrap();
        file.set_len(super::MAX_BIN_BYTES + 1).unwrap();
        drop(file);

        let error = read_file(
            dir.to_string_lossy().to_string(),
            "big.bin".to_string(),
        )
        .err()
        .expect("超过 20 MB 的文件必须被拒绝");
        assert!(error.contains("20 MB"), "实际错误：{error}");

        let small = dir.join("small.bin");
        std::fs::write(&small, b"\x00\x01").unwrap();
        assert!(read_file(
            dir.to_string_lossy().to_string(),
            "small.bin".to_string()
        )
        .is_ok());

        std::fs::remove_dir_all(&dir).ok();
    }
}
