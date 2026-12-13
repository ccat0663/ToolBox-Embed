# ToolBox-Embed

嵌入式开发常用工具合集，Windows 桌面端应用。

**版本 1.0.0**

技术栈：**Tauri v2 + WebView2 + Vue 3 + TypeScript + Vite**。免安装单文件，体积小、常驻内存低，
所有计算在本地完成，不联网、不上传数据。

![亮色主题](docs/images/ui-light.png)

<details>
<summary>暗色主题</summary>

![暗色主题](docs/images/ui-dark.png)

</details>

## 功能

| # | 工具 | 说明 |
|---|---|---|
| 01 | 进制转换 | 2 / 8 / 10 / 16 进制互转，任意精度（BigInt），**支持负数**；负数可按 8/16/32/64 位显示补码 |
| 02 | 时间戳转换 | Unix 秒/毫秒双向转换；**两个分区各有独立的 UTC 偏移选择**；转换结果只显示「转换后时间 + UTC」；当前时间固定显示本机本地时间与 UTC，不随偏移变化 |
| 03 | CRC 校验 | **31 个常用预设**，覆盖 4/5/7/8/12/16/24/32 位（SD 卡 CRC-7/MMC、Modbus、ARC、KERMIT、X25、USB、DNP、BLE、CRC-32 系列等），**支持自定义参数**，**支持按文件计算** |
| 04 | 校验和 | SUM-8 / 16 / 32，补码、反码 |
| 05 | 异或校验 | 单字节异或 + 密钥循环异或 |
| 06 | ASCII 转换 | **ASCII / UTF-8 文本 ↔ 十六进制字节**双向互转，支持中文；提供逐字节表格与 hexdump 视图 |
| 07 | JSON 工具 | 格式化、压缩、Key 排序、语法高亮、错误行列定位、节点统计 |
| 08 | 二维码生成 | 输入文本 / 链接 / 配网信息直接生成二维码，默认黑白、M 级纠错，可**保存 PNG / SVG** |
| 09 | BMP 转换 | **PNG / JPG / BMP 输入**，输出嵌入式屏幕 BMP：**8 / 16 / 24 / 32 位可选**，覆盖 RGB565（两种头）、RGB555、ARGB1555、灰度 256、RGB332、RGB888、ARGB8888；可选背景色合成、**文件夹批量转换** |
| 10 | BIN 转 C 数组 | 任意文件按二进制读取，生成可编译的 C 数组源码：源码/头文件、unsigned char / uint8_t、每行字节数可选、可选长度变量；**单文件上限 20 MB**，支持**文件夹批量转换** |

界面支持 **亮色 / 暗色主题**切换（右上角按钮或 `Ctrl+Shift+L`），主题选择会被记住。

时间戳工具分为三个互不影响的分区：

| 分区 | 内容 |
|---|---|
| 当前时间 | 固定按**本机时区**显示：当前时间戳、本地时间、UTC、Unix 毫秒。**不随下方偏移选择变化** |
| 时间戳 → 时间 | 自己选择 UTC 偏移，输出「该偏移下的时间」与「UTC」两项；偏移选 UTC+00:00 时只显示一行 |
| 时间 → 时间戳 | 自己选择 UTC 偏移，把输入的日期时间按该偏移解释成 Unix 秒 / 毫秒 |

可选偏移为 UTC-12:00 ~ UTC+14:00 整点，另含 +05:30 / +05:45 / +06:30 / +09:30 / +10:30 / +12:45。
固定偏移不涉及夏令时；如需某地区夏令时后的实际时间，请选择该地区当季对应的偏移。
两个偏移选择各自记忆（`localStorage`），互不影响。

CRC / 校验和 / 异或三个工具**默认使用十六进制输入**（嵌入式场景的主要形式），
可随时切到文本模式；CRC 默认预设为 `CRC-16/MODBUS`。

十六进制模式下输入会**自动按字节分组**（每两字符插一个空格）：

- 粘贴 `AABBCC` → `AA BB CC`
- 粘贴 `0xAA,0xBB,0xCC` → `AA BB CC`
- 粘贴多行十六进制转储 → 合并为一行
- 在中间插入字符时光标位置保持不变

CRC 工具还支持**按文件计算**：数据来源选「文件」，选中任意文件后直接对原始字节计算，
显示文件名、大小与前 32 字节预览。1 MB 约 50 ms，20 MB 约 0.9 s。

二维码工具内置完整编码器（UTF-8 字节模式 + Reed-Solomon 纠错，**不依赖任何第三方库**）：

- 输入内容 → 点「生成二维码」（或 `Ctrl+Enter`）即可得到结果，内容修改后自动刷新；
- 默认 M 级纠错、自动选择能容纳内容的最小版本（1~40）、标准 4 模块静区；
- 「高级设置」里可改纠错等级（L/M/Q/H）与图片尺寸（小 / 中 / 大）；
- 导出 PNG 或 SVG（矢量，也可复制源码嵌入网页）。

BMP 转换工具面向嵌入式屏幕取模场景。**先选像素格式，位深下拉只列出该格式支持的档位**；
切换格式时若当前位深不被支持，会自动回落到该格式的默认值。

| 格式 | 可选位深 | 头 | 压缩 | 掩码 | 像素偏移 |
|---|---|---|---|---|---|
| RGB565（56 字节 V3 头） | 16 | BITMAPV3INFOHEADER（56） | BI_BITFIELDS | `F800 / 07E0 / 001F / 0` | 70 |
| RGB565（40 字节头） | 16 | BITMAPINFOHEADER（40） | BI_BITFIELDS | `F800 / 07E0 / 001F` | 66 |
| RGB555（X1R5G5B5） | 16 | BITMAPINFOHEADER（40） | BI_RGB | 不写掩码 | 54 |
| ARGB1555 | 16 | BITMAPV3INFOHEADER（56） | BI_BITFIELDS | `7C00 / 03E0 / 001F / 8000` | 70 |
| 灰度 256 | 8 | BITMAPINFOHEADER（40） | BI_RGB | 不写掩码 | 1078 |
| RGB332 | 8 | BITMAPINFOHEADER（40） | BI_RGB | 不写掩码 | 1078 |
| RGB888 | **24 / 32**（默认 24） | BITMAPINFOHEADER（40） | BI_RGB | 不写掩码 | 54 |
| ARGB8888 | 32 | BITMAPV3INFOHEADER（56） | BI_BITFIELDS | `00FF0000 / 0000FF00 / 000000FF / FF000000` | 70 |

要点：

- 输入 PNG / JPG / JPEG / **BMP**（含 1/4/8 位调色板、16/24/32 位），**不做缩放**，源图尺寸即输出尺寸；
- BMP 输入走本仓库自带的解码器而非浏览器：很多 32bpp BMP 的第 4 字节是 0，
  浏览器会当成全透明，自带解码器按「有无 alpha 掩码」判断，无掩码时 alpha 恒为 255；
- 8 位格式带 1024 字节调色板（`biClrUsed = 256`）：灰度 256 按 BT.601 亮度取整，
  RGB332 的索引即打包值（R3 G3 B2）；
- RGB888 选 24 位时按 BGR 写；选 32 位时按 BGRX 写，第 4 字节固定 0（不保留 alpha）；
- 通道量化用「缩放后四舍五入」而非位移截断：`q(c, bits) = (c × (2^bits − 1) + 127) / 255`；
- 透明像素按所选**背景色**合成：`(c×a + bg×(255−a) + 127) / 255`；ARGB 格式可保留 alpha；
- 每行按 4 字节对齐、行尾补 0，像素自下而上（正高度）；
- 文件尾固定补 2 个 0 字节，且这 2 字节计入 `biSizeImage`；
- 预览由生成后的 BMP 字节回读渲染，所见即所存；
- **文件夹批量**：选源目录与输出目录后自动扫描 `.png/.jpg/.jpeg/.bmp`，逐张转换，
  重名自动追加 ` (1)`、` (2)`，单张失败不中断，可随时取消；「清空」一键复位目录与结果列表；
  **两个目录各自记住上次选择**，下次打开对话框直接定位到该目录（「清空」只重置界面、不清记忆；
  目录已删除等失效情况才会自动清除并提示）；仅桌面版。

窗口标题栏显示 `ToolBox-Embed vX.Y.Z`（含版本号）；应用内顶栏显示当前工具名，
随侧栏切换更新。

BIN 转 C 数组工具把任意文件（字体、图片、固件片段……）转成可直接编译的 C 源码：

- **单文件**：拖入或选择任意文件，自动按文件名给出数组名（非法字符替换为 `_`），
  可手工改写；预览最多显示前 4 KB，保存时生成完整内容；
- **输出设置**：`.h`（带 include guard，定义 `BINTOC_<NAME>_H`）/ `.c`；
  `unsigned char`（不引头文件）或 `uint8_t`（自动 `#include <stdint.h>`）；
  每行 8 / 12 / 16 / 24 / 32 字节；可选 `const unsigned int <name>_len = N;`；
- **文件夹批量**：扫描目录顶层全部文件（不筛选扩展名），数组名由文件名推导并在
  同批次内去重（`a-b.bin` 与 `a_b.bin` → `a_b` / `a_b_2`），输出文件按**原文件名**
  换成 `.h` / `.c`，单文件失败不中断，可随时取消；
- 单文件上限 **20 MB**，超限时前端直接拒绝，Rust 侧 `read_file` 也会再拦一次；
- 两个目录各自记住上次选择（与 BMP 工具的目录记忆互相独立）。

## 快捷键

| 快捷键 | 功能 |
|---|---|
| `Ctrl+B` | 显示 / 隐藏侧栏 |
| `Ctrl+Shift+L` | 切换亮 / 暗主题 |
| `Ctrl+1` … `Ctrl+9` | 切换到第 N 个工具 |
| `Ctrl+0` | 切换到第 10 个工具 |

## 开发环境

| 依赖 | 版本要求 | 检查命令 |
|---|---|---|
| Node.js | ≥ 20 | `node -v` |
| Rust | ≥ 1.77.2，MSVC 工具链 | `rustc -V` |
| Visual Studio Build Tools | 含「使用 C++ 的桌面开发」 | — |
| WebView2 Runtime | Win10 1803+ / Win11 自带 | — |

## 常用命令

```bash
npm install              # 安装前端依赖

npm run dev              # 仅前端（浏览器 http://127.0.0.1:1420，无 Tauri 能力）
npm run desktop:dev      # 桌面窗口 + 热更新（推荐日常开发）
npm test                 # 运行全部单元测试
npm run typecheck        # TypeScript 类型检查
npm run build            # 类型检查 + 前端产物构建（输出 dist/）
npm run desktop:build    # 构建免安装单文件 exe
```

**产物**：`src-tauri/target/release/toolbox-embed.exe`，约 **3.2 MB**。

这是**免安装绿色版**：单个 exe，前端资源已编译进二进制，不需要 `dist/` 目录，
也不需要安装程序。**拷贝到任何目录双击即可运行**（已验证从项目外目录启动正常）。

程序不会在 exe 旁边生成文件：

- WebView2 用户数据在 `%LOCALAPPDATA%\com.ccat.toolbox-embed\EBWebView\`
- 界面偏好（主题、侧栏状态、时区偏移）在 WebView2 的 localStorage 中

因此 exe 放在只读目录（如 U 盘、`C:\Program Files`）也能运行。

## 目录结构

```
ToolBox-Embed/
├─ index.html                 # Vite 入口，含主题防闪烁内联脚本
├─ src/
│  ├─ main.ts                 # 应用挂载
│  ├─ App.vue                 # 外壳：标题栏 + 侧栏 + 内容区 + 快捷键
│  ├─ core/                   # 与具体工具无关的基础设施
│  │  ├─ registry.ts          # ★ 工具注册表（新增工具只改这里 + 新目录）
│  │  ├─ router.ts            # hash 路由（#/crc），刷新保持当前工具
│  │  ├─ theme.ts             # 亮/暗主题状态与持久化
│  │  ├─ bytes.ts             # 十六进制解析、字节格式化
│  │  ├─ useByteSource.ts     # 文本/HEX 输入的通用组合式函数
│  │  ├─ clipboard.ts         # 复制（含浏览器降级方案）
│  │  ├─ save-file.ts         # 保存文件（桌面走原生对话框，浏览器降级下载）
│  │  ├─ files.ts             # 桌面文件能力：选目录 / 列图 / 读写
│  │  ├─ image.ts             # 图片解码为未预乘 RGBA
│  │  ├─ window-title.ts      # 固定窗口标题（应用名 + 版本号）
│  │  └─ version.ts           # 版本号（来自 package.json）
│  ├─ components/             # 复用组件
│  │  ├─ AppTitlebar.vue      # 顶栏：侧栏开关、当前工具名、主题按钮
│  │  ├─ AppSidebar.vue       # 侧栏工具列表
│  │  ├─ ToolCard.vue         # 卡片容器
│  │  ├─ CopyButton.vue       # 复制按钮（带「已复制」反馈）
│  │  ├─ DataModeSelect.vue   # 文本 / 十六进制 / 文件 切换
│  │  └─ DataTextarea.vue     # 支持 HEX 自动分字节、光标保持、可选自动增高
│  ├─ styles/
│  │  ├─ theme.css            # CSS 变量：亮色 + 暗色两套
│  │  └─ base.css             # 全局布局与通用样式
│  └─ tools/                  # 每个工具一个目录
│     ├─ base/
│     │  ├─ base.ts           # 纯逻辑（可单测）
│     │  ├─ base.test.ts
│     │  └─ BaseConverter.vue
│     ├─ timestamp/  crc/  checksum/  xor/  ascii/  json/  qrcode/   # 结构相同
│     ├─ bmp/                 # BMP 转换（单张 + 批量）
│     │  ├─ bmp.ts            # 量化 / 合成 / 打包 / 写头 / 回读解码
│     │  ├─ bmp.test.ts       # 编码/解码、位深、调色板、头部字段
│     │  ├─ batch.ts          # 批量筛选、命名、统计
│     │  ├─ batch.test.ts
│     │  ├─ BmpTool.vue
│     ├─ bintoc/              # BIN → C 数组（单文件 + 批量）
│     │  ├─ bintoc.ts         # 标识符清洗、C 源码生成、20 MB 上限
│     │  ├─ bintoc.test.ts
│     │  ├─ batch.ts          # 批量数组名去重、输出命名、统计
│     │  ├─ batch.test.ts
│     │  ├─ BinToCTool.vue
├─ src-tauri/
│  ├─ tauri.conf.json         # 窗口、构建、打包配置（targets 为空 = 不产安装包）
│  ├─ capabilities/default.json # 权限白名单（最小权限）
│  ├─ Cargo.toml
│  ├─ src/lib.rs              # 应用入口（注册原生 command）
│  ├─ src/save.rs             # 「另存为」对话框（raw IPC 提交字节）
│  ├─ src/files.rs            # 选文件夹 / 列目录 / 读图 / 写输出目录
│  ├─ src/webview2.rs         # 启动前检测 WebView2 运行时
│  ├─ src/dialog.rs           # 启动失败时的原生提示框
│  └─ icons/
└─ docs/
   ├─ ARCHITECTURE.md         # 架构与分层约定
   ├─ ADDING-A-TOOL.md        # 新增工具的完整步骤
   ├─ AGENT-WORKFLOW.md       # 面向 AI agent 的任务交接与执行规范
   └─ TASK-LOG.md             # 任务日志（按时间倒序）
```

## 文档

- [架构说明](docs/ARCHITECTURE.md)
- [新增工具指南](docs/ADDING-A-TOOL.md)
- [Agent 协作规范](docs/AGENT-WORKFLOW.md) — 新开对话前必读
- [任务日志](docs/TASK-LOG.md)

## 打包与分发

**本程序是免安装绿色版**：`npm run desktop:build` 只产出一个 `toolbox-embed.exe`，
不生成安装程序（`tauri.conf.json` 中 `bundle.targets` 为 `[]`）。

分发方式：把 exe 拷给对方，双击运行。没有注册表写入、没有卸载程序、不需要管理员权限。

### 运行前提：WebView2 运行时

exe 依赖系统自带的 WebView2。Windows 10（1803 及以上）与 Windows 11 默认已安装；
精简版 / 服务器版可能缺失。

程序**在启动前会检测**：若确定缺失，弹出中文提示并给出官方下载地址，而不是静默退出
（实现见 `src-tauri/src/webview2.rs`，按微软文档读注册表 `pv` 值）。

需要给离线工控机分发时，可选做法：

| 做法 | 说明 |
|---|---|
| 随包附 WebView2 离线安装器 | 从微软官网下载 Evergreen Standalone Installer（约 130 MB），单独放一个文件 |
| 改用安装包分发 | 把 `bundle.targets` 改回 `["nsis"]`，配置 `webviewInstallMode` 为 `offlineInstaller` |

未签名的 exe 首次运行会触发 SmartScreen 提示（「更多信息」→「仍要运行」），
个人使用可忽略；对外分发建议代码签名。

### 为什么不用安装包

内网 / 工控环境常见无法联网、也不允许写注册表，绿色版拷过去就能用最省事。
这也是同作者 RTT-view 仓库采用的方式。

## 许可

MIT，见 [LICENSE](LICENSE)。
