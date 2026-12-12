# 架构说明

## 技术栈

| 层 | 技术 | 职责 |
|---|---|---|
| 桌面壳 | Tauri v2（Rust） | 窗口、打包、原生能力、权限控制 |
| 渲染引擎 | WebView2（Windows 系统组件） | 渲染前端页面，由 Tauri v2 固定使用 |
| 前端框架 | Vue 3 `<script setup>` + TypeScript | 界面与交互 |
| 构建 | Vite | 开发服务器、产物构建、按工具拆包 |
| 测试 | Vitest | 纯逻辑单元测试（Node 环境，不需要 DOM） |

## 分层原则

```
┌─────────────────────────────────────────────┐
│ tools/**/*.vue     界面层：只做渲染与绑定      │
├─────────────────────────────────────────────┤
│ tools/**/*.ts      逻辑层：纯函数，不依赖 DOM  │  ← 必须有 *.test.ts
├─────────────────────────────────────────────┤
│ core/*             基础设施：路由/主题/字节/剪贴板 │
├─────────────────────────────────────────────┤
│ src-tauri/         Rust 壳（当前无业务逻辑）    │
└─────────────────────────────────────────────┘
```

三条硬性约束：

1. **逻辑与界面分离**。算法、解析、格式化一律放在同目录的 `.ts` 文件里，导出纯函数。
   `.vue` 文件不出现位运算、进制换算、CRC 循环之类的实现细节，只做 `computed` 调用与模板渲染。
   这样逻辑能被 Vitest 直接测试，也便于将来搬到 Rust 端。
2. **工具之间不互相 import**。公共能力下沉到 `src/core/`。若两个工具需要同一段逻辑，
   先抽到 `core/`，再由两边引用。
3. **前端优先**。只有当能力无法在 WebView2 中实现（串口、任意路径文件读写、调用系统 API）
   时才在 `src-tauri/src/lib.rs` 注册 command。纯计算不要下沉到 Rust：跨语言边界、
   增加编译时间，收益有限。

## 关键模块

### `core/registry.ts` — 工具注册表

单一数据源，侧栏、标题栏、快捷键、路由都从它派生。

```ts
export interface ToolDefinition {
  readonly id: string;          // hash 路由与目录名，kebab-case
  readonly name: string;        // 侧栏与标题栏显示名
  readonly description: string; // 页面顶部说明
  readonly load: () => Promise<{ default: Component }>; // 懒加载
}
```

`load` 返回动态 `import()`，因此每个工具单独打包，首屏只加载当前工具。

### `core/router.ts` — hash 路由

不使用 vue-router：工具集只需「当前选中哪一个」，hash 路由足够且零依赖。
地址形如 `#/crc`，刷新后仍是同一个工具；非法 id 自动回退到第一个工具。

### `core/theme.ts` — 主题

- 状态存在 `<html data-theme="light|dark">`；
- `index.html` 内有一份等价的内联脚本，在首屏渲染前设置主题，避免刷新闪白/闪黑；
- `styles/theme.css` 用 CSS 变量定义两套配色，组件样式只引用变量，不写死颜色；
- 用户选择写入 `localStorage['toolbox.theme']`，未选择时跟随系统 `prefers-color-scheme`。

> 新增颜色时，必须同时补齐 `:root[data-theme='light']` 与 `:root[data-theme='dark']` 两份，
> 否则暗色模式下会继承亮色值或直接失效。

### `core/bytes.ts` — 字节工具

十六进制解析（容错分隔符、`0x` 前缀）、格式化（`toHexByte` / `toHexBytes` / `hexPad` / `byteSwapHex`）。
CRC、校验和、异或共用这套规则，保证三个工具对同一段输入得到一致的字节序列。

注意 `hexPad` 使用 `>>> 0`，因为 JS 位运算是有符号 32 位，`& 0xFFFFFFFF` 仍可能得到负数。

### `core/useByteSource.ts` — 组合式函数

```ts
const { parsed, byteLabel } = useByteSource(input, mode);
// parsed.value = { bytes: number[], error: string }
```

三个字节类工具（CRC / 校验和 / 异或）都通过它获得字节数组与统一错误信息。

### `core/window-title.ts` — 窗口标题

### `tools/qrcode/qrcode.ts` — 二维码编码器

不依赖第三方库的自实现编码器（ISO/IEC 18004 字节模式）：

- `encodeQr(text, { ecc, minVersion, maxVersion, mask })` 返回 `{ qr, error }`，
  `qr.modules` 为行优先的 `boolean[][]`，浅色 `false` / 深色 `true`；
- 逐版本纠错块数、每块纠错码字数用常量表，可用数据模块数由公式推导（不维护 40 项字长表）；
- 掩码评分严格按标准的 4 条罚分规则实现，自动模式下 8 个候选全算后取最低分；
- 界面只开放纠错等级与尺寸，其余（版本、掩码、静区、配色）取标准默认值；
- 界面预览用 `toSvgPath()` 输出合并后的矩形路径，导出 PNG 时才用 Canvas 逐模块绘制；
- SVG 固定黑白，不接受外部传入颜色，因此不存在注入风险。

改动该模块后必须重新核对矩阵固定向量（`qrcode.test.ts` 中的完整矩阵与指纹）。

两处标题分工明确，不要混用：

| 位置 | 内容 | 实现 |
|---|---|---|
| 系统原生标题栏 | `ToolBox-Embed vX.Y.Z`（含版本号，**不随工具变化**） | Rust 端 `window.set_title()`，版本来自 `CARGO_PKG_VERSION` |
| 应用内顶栏 | `ToolBox-Embed / 当前工具名`（**不含版本号**） | `AppTitlebar.vue` 的 `toolName` prop，由 `App.vue` 传入 |

> 用户先后调整过两次：先是要求系统标题栏去掉版本号，后又要求加回来、并把工具名放回应用内顶栏。
> 当前是最终确认的形态：**版本号在系统标题栏，工具名在应用内顶栏**，两处不重复。
> 纯浏览器预览下只改 `document.title`（通过检测 `__TAURI_INTERNALS__`）。

## 分发形态：免安装绿色版

**这是用户明确要求的分发方式，不要改回 NSIS 安装包。**

- `src-tauri/tauri.conf.json` 的 `bundle.targets` 为 `[]`，`desktop:build` 只产单文件 exe；
- `package.json` 的 `desktop:build` 带 `--no-bundle`；
- 前端资源编译进二进制，exe 不依赖同级的 `dist/` 或 DLL，可拷到任意目录（含只读目录）运行；
- 因没有安装程序代为部署 WebView2，`src-tauri/src/lib.rs` 在 `tauri::Builder` 之前调用
  `webview2::detect()`，缺失时用 `dialog::show_error()` 弹中文提示；
- `Unknown`（注册表读不到）按「大概率正常」处理，不阻塞启动。

> 若将来要恢复安装包：把 `targets` 改成 `["nsis"]`、移除 `--no-bundle`、恢复
> `bundle.windows.webviewInstallMode` 配置。但先向用户确认，这是被明确否决过的方案。

## 权限模型

`src-tauri/capabilities/default.json` 采用白名单：

```json
"permissions": [
  "core:default",
  "core:window:allow-set-title",
  "core:window:allow-minimize",
  "core:window:allow-toggle-maximize",
  "core:window:allow-close"
]
```

- `core:default` 只含非敏感的基础能力（事件、窗口查询等）；
- 未显式授予的能力前端调用会直接失败；
- **不要加 `core:default` 之外的 `fs:` / `shell:` / `http:` 权限**，本项目不需要联网与文件系统访问；
- CSP 在 `tauri.conf.json` 中限制为 `default-src 'self'`，不允许加载远程脚本。

### 唯一的文件写入：`save_file` command

导出图片需要落盘，但**没有引入 `fs:` 插件权限**。做法是在 `src-tauri/src/save.rs`
注册一个自定义 command：

```rust
#[tauri::command]
pub fn save_file(window: WebviewWindow, file_name: String, bytes: Vec<u8>) -> Result<String, String>
```

- 调 `comdlg32!GetSaveFileNameW` 弹系统「另存为」对话框，**路径由用户选择**；
- 用户取消返回空字符串，写入失败返回错误文本，前端据此显示提示；
- 前端封装在 `core/save-file.ts`，非 Tauri 环境自动降级为 `<a download>`；
- 该 command 是同步函数，Tauri 在主线程执行，符合 Win32 模态对话框的线程要求；
- 注意 `GetSaveFileNameW` 的 `Flags` 带 `OFN_NOCHANGEDIR`：程序可能运行在只读目录。

> 如果将来需要「静默写入指定目录」，那才需要真正的 `fs:` 权限，届时先与用户确认。

## 版本号

唯一来源是 `package.json` 的 `version`：

- 前端：`vite.config.ts` 通过 `define` 注入 `__APP_VERSION__`，`core/version.ts` 导出；
- 桌面壳：`src-tauri/tauri.conf.json` 的 `version` 字段需手动同步；
- **发版时两处一起改**，当前尚未做自动同步脚本。

## 性能考虑

- 首屏 JS 约 80 KB（gzip 32 KB），各工具按需加载；
- CRC 采用按位算法，输入在几 KB 以内实时计算无压力；若要处理 MB 级固件文件，
  改为查表法（table-driven）或移到 Rust 端；
- 进制转换用 `BigInt`，支持任意长度，不受 64 位限制；
- 工具组件首次访问时才加载，加载后常驻 DOM，用 `v-show` 切换以保留各工具的输入状态。
  注意：`v-show` 下隐藏工具仍在 DOM 中，自动化测试或调试时按可见性筛选元素，
  不要直接 `document.querySelector`（会命中隐藏面板）。

## 已知限制

- `Ctrl+1`…`Ctrl+6` 的数字与工具顺序绑定，增删工具时快捷键范围自动跟随 `tools.length`；
- 主题选择依赖 `localStorage`，清除应用数据后会恢复跟随系统；
- 未实现自定义标题栏（当前使用系统原生标题栏 + 应用内顶部信息栏）；
- 未做国际化，界面文案为中文硬编码。
