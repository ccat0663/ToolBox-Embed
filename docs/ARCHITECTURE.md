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
- CSP 在 `tauri.conf.json` 中限制为 `default-src 'self'`，不允许加载远程脚本；
- **`connect-src` 必须放行 `ipc: http://ipc.localhost`**：Tauri 2 在 Windows 上用
  自定义协议传输 IPC，被拦下后会回退到 postMessage 通道并丢失原始字节请求体，
  表现为 release 版保存/批量转换全部失败（dev 模式下不受影响，容易漏测）。

### 文件读写：全部走自定义 command，不开 `fs:` 权限

图片导出与大尺寸二进制需要落盘，但**没有引入 `fs:` 插件权限**。所有文件访问都是
`src-tauri/src/` 里的自定义 command，路径由用户在原生对话框里选择，或者限定在
用户已选中的目录内：

| command | 文件 | 作用 |
|---|---|---|
| `save_file` | `save.rs` | 系统「另存为」对话框，写单个文件 |
| `pick_folder` | `files.rs` | 现代文件夹选择框（`IFileOpenDialog` + `FOS_PICKFOLDERS`），可传 `initial` 定位起始目录，取消返回空串 |
| `check_dir` | `files.rs` | 目录是否仍存在且可列出；恢复「上次选择的目录」前用来剔除失效路径 |
| `list_images` | `files.rs` | 列出目录顶层的 `.png/.jpg/.jpeg/.bmp`（不递归） |
| `read_image` | `files.rs` | 读取源图片，以二进制响应返回，上限 64 MB |
| `list_files` | `files.rs` | 列出目录顶层**全部**文件（不筛选扩展名，不递归），供任意文件批量转换 |
| `read_file` | `files.rs` | 读取任意文件，以二进制响应返回，上限 **20 MB** |
| `save_to_dir` | `files.rs` | 静默写进**用户已选的输出目录**，重名自动追加 ` (n)` |
| `open_folder` | `files.rs` | `ShellExecuteW` 打开输出目录 |

「上次选择的目录」存在 `localStorage`，源与输出**各用一个 key**，不同工具再按 `scope`
隔离（`toolbox.bmp.folder.*` / `toolbox.bintoc.folder.*`），改动或清除一边不会影响另一边；
旧版合并 key 会在首次读取 BMP 记忆时自动迁移。

文件夹选择为什么用 `IFileOpenDialog` 而不是 `SHBrowseForFolderW`：

- `SHBrowseForFolderW` 的 `pidlRoot` 是**浏览根**，一旦指定就会把命名空间钉死在该目录，
  用户无法返回上级、也看不到盘符；
- 不用 `pidlRoot` 只靠 `BFFM_SETSELECTIONW` 虽可自由浏览，但老对话框本身没有面包屑/前进后退；
- `IFileOpenDialog` + `FOS_PICKFOLDERS` 用 `SetFolder` 只设置初始导航位置，
  完整导航能力（面包屑、前进/后退、地址栏、左侧快速访问）都保留。
- COM 接口定义在 `windows` crate（`windows-sys` 只有函数没有接口），
  因此 `Cargo.toml` 里两者并存：`windows` 用于对话框，`windows-sys` 用于 `ShellExecuteW` 等。

安全约束（改动时不要放松）：

- `validate_file_name()` 拒绝 `/ \ :` 与 `< > " | ? *`，只允许目录的直接子文件；
  只有整个名字为 `.` / `..` 才判为上跳（`a..b.bin` 这类合法文件名放行）；
- `validate_dir()` 要求目录真实存在；
- 单文件上限：图片 64 MB，BIN → C 数组 20 MB；
- 写入目标必须来自用户选中的目录，前端拿不到任意路径写入能力。

### 二进制走 raw IPC，不要用 JSON 数字数组

Tauri 2 支持把 `Uint8Array` 作为整个请求体发送（`application/octet-stream`），
Rust 侧用 `tauri::ipc::Request` + `InvokeBody::Raw` 读取：

```ts
await invoke<string>('save_file', bytes, {
  headers: { 'x-file-name': encodeURIComponent(fileName) },
});
```

```rust
#[tauri::command]
pub fn save_file(window: WebviewWindow, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err(..) };
    // 文件名从 x-file-name 头取，percent 解码
}
```

- 一张 1920×1080 的 16bpp BMP 约 4 MB；转成 `number[]` 走 JSON 会变成 400 万个数字，
  序列化开销足以让界面卡顿，因此**已全部改为 raw IPC**；
- 请求头只能放 ASCII，文件名用 `encodeURIComponent` 编码，Rust 手写 `percent_decode` 还原；
- 该 command 是同步函数，Tauri 在主线程执行，符合 Win32 模态对话框的线程要求；
- `GetSaveFileNameW` 的 `Flags` 带 `OFN_NOCHANGEDIR`：程序可能运行在只读目录。

> `core/save-file.ts` 在非 Tauri 环境仍降级为 `<a download>`；`core/files.ts` 的批量能力
> 在浏览器下直接禁用并提示「需要桌面应用」。

### `tools/bmp/bmp.ts` — BMP 编码器

八种格式共用一条编码流水线。格式决定颜色布局与头写法，位深决定每像素字节数；
`FORMATS` 表里每个格式用 `depths` 声明自己允许的档位（第一项为默认值），
界面据此过滤位深下拉，`encodeBmp()` 也会拒绝不匹配的组合：

| 格式 | 位深 | 头 | 压缩 | 掩码 | 偏移 |
|---|---|---|---|---|---|
| `rgb565-56`（默认） | 16 | V3（56） | BI_BITFIELDS | `F800 / 07E0 / 001F / 0` | 70 |
| `rgb565-40` | 16 | INFO（40） | BI_BITFIELDS | `F800 / 07E0 / 001F` | 66 |
| `rgb555` | 16 | INFO（40） | BI_RGB | 不写 | 54 |
| `argb1555` | 16 | V3（56） | BI_BITFIELDS | `7C00 / 03E0 / 001F / 8000` | 70 |
| `gray8` | 8 | INFO（40） | BI_RGB | 不写 | 1078 |
| `rgb332` | 8 | INFO（40） | BI_RGB | 不写 | 1078 |
| `rgb888` | 24 / 32 | INFO（40） | BI_RGB | 不写 | 54 |
| `argb8888` | 32 | V3（56） | BI_BITFIELDS | `00FF0000 / 0000FF00 / 000000FF / FF000000` | 70 |

两种 8 位格式写 256 项调色板（1024 字节）并置 `biClrUsed = 256`；
`rgb888` 的 32 位档是 BGRX（第 4 字节固定 0），不保留 alpha，因此 `decodeBmp()` 不会把它判成带 alpha。

三条容易做错的规则（都有对应单测锁定，不要“优化”）：

1. 通道量化是 `(c × (2^bits − 1) + 127) / 255` 整除，不是位移截断；
2. 文件尾固定 2 个 0 字节，且计入 `biSizeImage`；正高度（自下而上）、72 DPI 写作 2834；
3. 透明合成 `(c×a + bg×(255−a) + 127) / 255`，必须在量化**之前**做。

`decodeBmp()` 是同模块的回读实现，预览渲染的是**编码后的字节**，做到所见即所存。

它同时承担 **BMP 作为输入格式**的解码职责（支持 1/4/8 位调色板、16/24/32 位、40/56 字节头）。
BMP 输入**不能**交给 `createImageBitmap`：很多工具导出的 32bpp BMP 第 4 字节是 `0`，
浏览器会判为全透明；本解码器按「有无 alpha 掩码」处理，无掩码时 alpha 恒为 255。
`core/image.ts` 的 `decodeImageFile()` 按扩展名分流，BMP 走这里，其余交给浏览器。

### `tools/image-edit/edit.ts` — 裁剪与缩放

图片编辑工具的核心管线，纯函数、不依赖 DOM：

- 顺序固定为「先裁剪（含补边）再缩放」：`cropWithFill()` 逐输出像素映射回源坐标，
  框外区域按 `transparent`（全 0）或 `color` 填充，负坐标与右下越界天然走填充分支；
- 缩放两种算法：缩小用面积平均（box），放大用双线性，都是「按目标像素覆盖范围」求权重，
  一维权重表缓存后再二维组合；**先乘 alpha 加权、最后除回 alpha**，避免透明边缘被 RGB=0 拉黑；
- 最近邻按目标像素中心取整，适合像素图与图标；
- 图形尺寸上限与 BMP 工具一致（单边 8192、总像素 2400 万），但常量在本目录内各自维护，
  不跨工具 import；
- **裁剪与缩放是两个带「应用」的操作，并且互斥**（用户最终确认）：
  - `base` 是当前图，加载时等于源图；「应用裁剪」后变成裁剪结果，「应用缩放」后变成缩放结果；
  - `crop` 只在当前图上取景；`scale` 是缩放目标，作用于裁剪后的结果；
  - **「已改未应用」用独立标记 `cropPending` / `scalePending`**，不能用 `crop ≠ scale` 推导：
    推导写法在裁剪改动后也会成立（scale 还停旧值），会把裁剪面板自己锁住；
  - 裁剪宽高变化时**不**同步 `scale`（用户要求未应用时缩放数字不动）。
    预览改用 `effectiveSize`：`cropPending` 时取裁剪尺寸，否则取 `scale`，
    这样既不改缩放数字、又不会把裁剪结果拉伸成旧尺寸；
  - **两个操作互斥**：`cropPending` 时禁用整个缩放面板，`scalePending` 时禁用整个裁剪面板
    （含拖动画布、补边设置）；
  - **「还原」= 丢弃未应用改动**：`base` 本身就是「上次应用」的结果，
    未应用的改动只停留在参数上，所以还原只需 `resetCropState()` 把参数归位，无需额外快照。
    两个面板的还原语义完全相同，因此界面上只在「输出」组标题行放**一个**「还原」按钮
    （与「还原全部」并排），裁剪 / 缩放面板内不再各放一个；
  - **应用后必须调用 `resetCropState()`**：把 `crop` 与 `scale` 同时归位到新图尺寸，
    两边数字始终一致；
  - 预览与保存都是 `cropWithFill(base) → resizeImage(effectiveSize)`，所见即所存。
  **不要去掉两个应用按钮，也不要放开互斥限制**：纯实时模式下裁剪→缩放能单向联动，
  但缩放→裁剪无法反向联动，除非把两者合并成同一组数字（那样裁剪就等价于缩放，已被否决）。
- **滤镜（反色 / 黑白）是「点即应用」的**：`applyInvert()` / `applyGrayscale()` 直接改 `base`，
  不走应用按钮，按钮放在裁剪标题行（「全图」左侧）。注意两点：
  - 反色对全透明像素跳过 RGB 取反（否则白色会渗进后续缩放边缘），alpha 原样保留；
  - 黑白用 BT.601 权重（0.299/0.587/0.114），与 BMP 工具的灰度格式一致；
  - 滤镜不改尺寸，`isUnchanged()` 看不出来，所以用 `pixelsModified` 标记，
    避免保存时的「没动过就写原字节」快速路径把滤镜结果漏掉；
  - 有未应用的裁剪 / 缩放时禁用滤镜：滤镜作用于 `base`，否则会把未确认的取景丢掉。
- 本工具所有数字输入框都带 `autocomplete="off"`：WebView2/Chromium 会在文本框上弹历史输入下拉
  （带 × 的那种），编辑图片时频繁改尺寸会被它挡住。不要为了「方便」去掉这个属性。
- 界面是「左画面 + 右参数」两栏：**画布渲染当前图经裁剪 + 缩放后的结果**，参数一变就重算并重绘；
- 界面上不重复显示尺寸摘要：编辑卡片标题不带 note，缩放面板不显示「裁剪后 xx×xx」；
- 画布显示比例：小图最多放大 4 倍（`fitScale` 的 `maxUpscale` 传 4，上限 520×300），
  大图缩小适配，保证小图看得清、大图不撑破容器；预览容器高度固定，不随图大小变化；
- **预览框内不放说明文字**：尺寸与显示比例放在悬停提示 `move-hint` 里（`opacity` 切换，不占布局），
  这样画面能用满整个容器；生成失败的错误也绝对定位压在画面上；
- 同一份输出像素既要按实际尺寸显示又要适配容器，做法是先在离屏 canvas 上 `putImageData`
  按输出分辨率落像素，再整体 `drawImage` 缩放，避免直接缩放 ImageData；
- 拖动画面改的是取景窗口位置：鼠标往右拖表示画面内容跟着往右，窗口相应左移，所以位移要取反；
  拖动前把「显示 1px 对应多少当前图像素」算好并冻结，避免比例漂移。

界面输入统一用「草稿字符串 + 实时应用」：`<input type="text" inputmode="numeric">` 保存草稿，
输入合法数字就立即写入状态并重绘画布，但不回写 DOM，避免光标与选区被重置
（否则「全选后输入」会退化成追加）。不能用 `type="number"`：单独的负号会被浏览器吞掉，
无法输入负坐标。

### `tools/image-edit/bmp-preserve.ts` — 保持 BMP 原结构的重编码

保存 BMP 不是重新编码，而是「复制原前缀 + 只改 4 个字段」：

- `parseBmpLayout()` 读出 DIB 头长度、位深、压缩方式、掩码、调色板、`biHeight` 正负、
  `bfOffBits`、尾部附加字节数、`biSizeImage` 与原像素长度的差值、32 位 BI_RGB 的 X 字节写法；
  RLE 压缩、不连续掩码、40 字节头 + BI_BITFIELDS 却把掩码省掉（偏移 < 66）都会明确报错；
- `encodeBmpPreserving()` 先 `bytes.set(original.subarray(0, pixelOffset))`，然后只写
  `bfSize(2)`、`biWidth(18)`、`biHeight(22)`、`biSizeImage(34)`；头内空隙、保留字段、
  调色板、尾部字节全部原样保留；
- 像素按原 bpp 与原行序写：1/4/8 位查原调色板（最近邻匹配，15 位颜色缓存）、
  16 位按掩码或 X1R5G5B5、24 位 BGR、32 位按掩码或 BGRX（X 沿用原文件 0/255 约定）；
- 单测锁定「除这 4 个字段外前缀逐字节等于原文件」，覆盖 40 / 56 / 108 字节头、
  负高度、调色板、尾部字节、`biSizeImage = 0` 等形态。



任意文件按原始字节生成可编译的 C 源码，逻辑与界面分离：

- `generateCArrayBytes()` 是唯一的生产路径：先算好总长度再一次性填充 `Uint8Array`。
  20 MB 输入会得到约 120 MB 文本，先拼字符串再编码会占用数倍内存；
  `formatCArrayText()` 只用于单测与小段预览，`estimateCArrayBytes()` 供界面显示体积；
- 标识符推导（`identifierFromFileName`）要产出**文件作用域安全**的名字：
  非法字符换 `_`；纯非 ASCII 名退回 `data`；数字或下划线开头加 `data_` 前缀，
  避免 `__` / `_[A-Z]` 这类 C 实现保留标识符；同批次用 `uniqueIdentifier()` 追加 `_2`；
- 批量输出文件按**原文件名**换扩展名（保留中文），数组名只影响源码内容；
- `.h` 输出带 include guard `BINTOC_<NAME>_H`；`uint8_t` 时自动 `#include <stdint.h>`；
- 单文件上限 20 MB：前端 `validateFileSize()` 与 Rust `read_file` 各拦一次。

### 已知的壳行为：对话框会在程序目录留下空 `log` 文件夹

调用 `GetSaveFileNameW` / `IFileOpenDialog` 后，**exe 所在目录**会多出一个空的 `log` 文件夹。

调查结论（最小裸 Rust 程序复现，无任何日志依赖）：

- Hello-world、MessageBox 都不产生；只有 shell 公共对话框产生；
- 与工作目录、对话框初始目录无关，位置固定在 exe 目录；
- 确定与取消都会留下，内容恒为空，可正常删除；
- 把它预先建成同名文件，跑完对话框后会被替换成目录；
- ProcMon 全量抓取未捕获创建动作，发生在用户态不可见层。

**这是 Windows shell 公共对话框的固有行为，程序无法阻止**。曾尝试在对话框关闭后
自动删除该空目录，为避免误删风险已移除——**不做任何清理**，交由用户自行处理。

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

- `Ctrl+1`…`Ctrl+9` 对应前九个工具，`Ctrl+0` 对应第十个（图片编辑）；工具再多也不会继续扩展快捷键；
- 主题选择依赖 `localStorage`，清除应用数据后会恢复跟随系统；
- 未实现自定义标题栏（当前使用系统原生标题栏 + 应用内顶部信息栏）；
- 未做国际化，界面文案为中文硬编码；
- BMP 转换**不做缩放**，源图尺寸即输出尺寸；各种格式按 BMP 规范实现，
  靠单测的头部字段断言与回读解码验证；
- 图片编辑**不做格式转换**：PNG / JPG / JPEG 经 Canvas 重新编码（不是字节级保留，
  PNG 全透明像素的 RGB 可能被清零、JPEG 会重新有损压缩）；BMP 走同格式重编码，
  只保证头部结构与像素布局不变；需要格式互转请用「BMP 转换」工具。
