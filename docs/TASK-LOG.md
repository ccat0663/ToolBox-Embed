# 任务日志

新的记录追加到文件顶部。格式见 `docs/AGENT-WORKFLOW.md` 第 2 节第 ⑥ 步。

---

## 2026-12-12 · 二维码导出改为原生「另存为」并显示保存路径

**问题**：用户反馈点「保存 PNG / 保存 SVG」没有反应。排查确认**文件其实保存成功了**，
落在 `C:\Users\admin\Downloads`（连续点了 8 次，产生 `qrcode-v9-M (1).png` ~ `(8).png`）。
根因是 WebView2 静默下载：没有对话框、没有提示，视觉上等同于「没反应」。

**改动**：

- `src-tauri/src/save.rs`（新增）：自定义 command `save_file(window, file_name, bytes)`
  - 用 `comdlg32!GetSaveFileNameW` 弹系统「另存为」对话框，路径由用户选；
  - 过滤器按扩展名生成（PNG / SVG / 所有文件），`lpstrDefExt` 为对应扩展名；
  - `Flags` 用 `OFN_EXPLORER | OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR`
    （最后一项必须有：程序可能从只读目录运行）；
  - 取消返回 `Ok("")`，写入失败返回中文错误；
  - 非 Windows 平台编译期直接返回「仅在 Windows 可用」。
- `src-tauri/src/lib.rs`：`mod save;` + `invoke_handler(generate_handler![save::save_file])`。
- `src-tauri/Cargo.toml`：`windows-sys` 增加 `Win32_Foundation`、`Win32_UI_Controls_Dialogs` 特性。
- `src/core/save-file.ts`（新增）：统一封装「保存 Blob/文本」
  - Tauri 环境（检测 `__TAURI_INTERNALS__`）调 `save_file`，返回落盘路径；
  - 浏览器预览降级为 `<a download>`，返回空字符串。
- `src/tools/qrcode/QrCodeTool.vue`：
  - 两个保存按钮改走 `saveFile()`；
  - 新增保存结果提示：桌面版显示「已保存：<完整路径>」（绿色），失败显示红色错误；
  - 保存期间两个按钮同时禁用，避免重复弹框。

**验证**：

- `cargo check`：通过；
- `npm run typecheck`：无输出；
- 桌面版实测：点「保存 PNG」弹出系统「另存为」，默认文件名 `qrcode-v1-M.png`，
  保存后界面显示完整路径；取消不产生任何提示也不报错。

**遗留**：

- 浏览器预览仍是静默下载（浏览器没有原生另存为 API，属预期行为）。

---

## 2026-12-12 · 二维码工具简化为「输入 → 生成 → 下载」

**目标**：用户反馈参数太多，要求参考 cli.im，只保留直接生成二维码的主流程。

**改动**：

- `src/tools/qrcode/QrCodeTool.vue` 重写界面：
  - 默认只显示「内容」输入框 + 「生成二维码」「清空」两个按钮 + 结果卡片；
  - 移除版本、掩码、静区、前景 / 背景色、模块像素数等全部参数；
  - 保留 `<details>`「高级设置」，仅含纠错等级（默认 M）与尺寸档位（小 4 / 中 8 / 大 12 px 每模块）；
  - 静区固定为标准的 4 模块，配色固定黑白，自动选择最小版本；
  - 支持 `Ctrl + Enter` 生成；生成后修改内容即时刷新结果；
  - 未生成、输入为空、超出容量三种状态分别给出对应文案，不再显示空错误。
- `src/tools/qrcode/qrcode.ts`：删除界面不再使用的 `parseHexColor` / `relativeLuminance` /
  `contrastRatio` / `colorWarning`，`QrRenderOptions` 移除 `dark` / `light`，SVG 固定黑白。
- `src/tools/qrcode/qrcode.test.ts`：移除颜色相关用例，改为断言尺寸与固定配色（23 个用例）。
- `src/core/registry.ts`：工具说明改为「可直接保存为 PNG / SVG 图片」。
- `README.md`：功能表与说明同步。

**验证**：

- 浏览器实测：输入 `https://cli.im/` → 生成版本 2（25×25），导出 264×264；
  导出的 PNG 用 jsQR 解码还原为 `https://cli.im/`，四角为白色静区；
- 中文多行内容 53 字节 → 自动选版本 4（33×33），容量 53/62；
- 空输入点生成 → 提示「请输入内容后再生成。」，不报错；
- 展开高级设置、切到 H 级 → 结果随参数更新；
- 720px 窄屏 + 暗色主题：无横向溢出，结果区上下堆叠；
- `npm test`：214 passed；`npm run typecheck`：无输出；`npm run build`：成功。

**遗留**：

- 用户如需自定义颜色 / Logo，需再明确要求后扩展（编码器与 SVG 渲染已支持参数化）。

---

## 2026-12-12 · 新增二维码生成工具（第 8 个）

**目标**：增加二维码生成工具，可把文本 / 链接 / 配网信息编码为二维码并导出图片。

**改动**：

- `src/tools/qrcode/qrcode.ts`（新增，纯逻辑）
  - 自实现 ISO/IEC 18004 字节模式编码器，**未引入任何第三方依赖**；
  - 覆盖版本 1~40、纠错等级 L/M/Q/H；数据编码 → Reed-Solomon（GF(256) 0x11D）→ 分块交织 →
    功能图形（定位 / 分隔符 / 时序 / 对齐 / 版本 / 格式信息）→ 8 种掩码按 4 条罚分规则择优；
  - 容量用公式推导而非抄表：`getNumRawDataModules()` + 每版每等级的纠错码字数 / 块数表；
  - `encodeQr()` 支持 `minVersion` / `maxVersion` / 固定 `mask`，非法输入返回 `error` 字符串而不抛出；
  - `getByteCapacity()` 供界面显示容量占用；
  - 渲染辅助：`toSvg()`、`toSvgPath()`、`parseHexColor()`、`contrastRatio()`、`colorWarning()`；
  - 颜色参数走白名单正则，非法值回退黑白，避免被拼进 SVG 时产生注入。
- `src/tools/qrcode/qrcode.test.ts`（新增，26 个用例）
  - 容量表抽检、版本 9→10 字符计数字段切换、40 版边界、固定版本容量不足、掩码 0~7；
  - 定位图形 / 时序图形结构断言；
  - 版本 1-M 与版本 1-Q 的**完整矩阵固定向量**，以及跨版本（1/3/4/10/23/25/34）矩阵指纹；
  - SVG 路径合并、静区偏移、颜色回退与防脚本注入、对比度计算。
- `src/tools/qrcode/QrCodeTool.vue`（新增）
  - 三张卡片：内容 / 生成参数 / 预览；参数区两列或三列自适应网格；
  - 实时预览直接绘制 SVG（不经过 canvas），导出时才光栅化为 PNG；
  - 导出走 `<a download>` + Blob。**放弃 `showSaveFilePicker`**：它在内嵌 WebView 中会弹阻塞式
    原生对话框，取消后 Promise 可能悬空，导致按钮永久禁用；
  - 固定版本容量不足、颜色无效、前景比背景亮、对比度 < 3:1 均给出具体提示。
- `src/core/registry.ts`：注册为第 8 项。
- `README.md`：功能表、快捷键范围、目录树同步。

**验证**：

- 交叉验证（离线临时目录安装参考实现，未写入项目依赖）：
  - 与 npm `qrcode@1.5.4` 逐模块比对：显式掩码 2136 组 + 自动掩码 164 组，**0 处不一致**；
  - 容量表 4 等级 × 40 版本与参考实现**完全一致**；
  - 用 jsQR 解码生成的码：v1/v3/v4/v13/v23/v25 共 7 组（含中文、300/600/1200 字节）全部还原成功。
- 浏览器实测（`npm run dev`）：
  - 预览 SVG 提取后光栅化 → jsQR 解码得到原文 `https://github.com/ccat0663/ToolBox-Embed`；
  - 导出的 PNG 为 296×296、四角为背景色，jsQR 解码同样还原原文；
  - 固定版本 1 + 42 字节 → 报错「版本 1 在 M 级下最多 14 字节，当前 42 字节」，输入框标红；
  - 交换前后景 → 提示「前景色比背景色更亮」；恢复后提示消失；
  - 纠错 H 级时同一内容自动升到版本 5（37×37），容量占用 42/44 字节；
  - 手动掩码 0 + 版本 5 → 预览显示「掩码 0」，静区 4 时 viewBox 为 45×45；
  - 点「清空」后预览区显示「输入内容后自动生成预览」；
  - 键盘输入多行中文 → 49 字节 / 43 字符，自动选版本 4；
  - 亮 / 暗主题、720px 窄屏：无横向溢出，参数区降为两列，预览改为上下堆叠。
- `npm test`：217 passed（新增 26）；`npm run typecheck`：无输出；`npm run build`：成功
  （QrCodeTool 单独分包 16.66 kB，gzip 6.99 kB）。

**遗留**：

- 仅实现字节模式，数字 / 字母数字 / Kanji 模式未做优化，纯数字长内容会比专用编码器多占少量容量；
- 不支持 Logo 内嵌、圆点样式等装饰性选项（编码器层面可扩展，界面未做）；
- 未支持 ECI 指定字符集，中文固定按 UTF-8 编码（扫码器普遍支持）。

---

## 2026-12-06 · 版本升到 1.0.0，编译正式版

**目标**：发布 1.0.0，并完善 `.gitignore`。

**改动**：

- `.gitignore` 重写，补齐 Tauri 项目常见条目：
  - 依赖：`node_modules/`、`.pnpm-store/`
  - 构建产物：`dist/`、`src-tauri/target/`、`src-tauri/gen/schemas/`
  - 本地配置与临时文件：`*.local`、`*.log`、`*.tmp`、`.tmp-test/`
  - 编辑器：`.vscode/`、`.idea/`、`*.swp`
  - 操作系统：`.DS_Store`、`Thumbs.db`、`desktop.ini`
  - 测试：`coverage/`
  - 截图：`*.png`，但排除 `docs/images/*.png` 与 `src-tauri/icons/*.png`
- 版本号 0.1.0 → **1.0.0**，三处同步：`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`。

**验证**：

- `git check-ignore` 确认 `dist/`、`src-tauri/target/`、`node_modules/` 均被忽略；
- `git status --untracked-files=all` 中无任何构建产物或依赖目录；
- `npm test`：191 passed；`npm run typecheck`：无输出；
- `npm run desktop:build`：成功，产出 `src-tauri/target/release/toolbox-embed.exe`（3.2 MB）；
- 确认无 `bundle/` 目录（绿色版，不产安装包）；
- 启动 exe 实测：窗口标题 `ToolBox-Embed v1.0.0`，界面与功能正常。

**遗留**：无。

---

## 2026-12-06 · 进制转换：负数改为按位宽显示补码

**问题**：上一版负数显示成 `-1` / `-FF`，用户要求「-1 应该全部显示补码」。
补码必须指定位宽（-1 在 8/16/32 位分别是 0xFF / 0xFFFF / 0xFFFFFFFF），
因此加了一个位宽选择。

**改动**（`src/tools/base/base.ts`）：

- `convertBase(text, base, twosComplementWidth?)` 新增第三个参数；
  传入后负数按该位宽转成无符号补码，四种进制都不带负号；
- 低于该位宽的有符号下限时报错，如 `-129` 在 8 位下提示「超出 8 位有符号范围（最小 -128）」；
- 新增 `BASE_WIDTHS`（8/16/32/64）、`toTwosComplement()`、`minSignedValue()`；
- 正数忽略该参数，行为不变。

**改动**（`BaseConverter.vue`）：

- 转换结果卡片顶部新增「补码位宽」下拉，**仅在负数时出现**，默认 32 位；
- 旁边注明「负数按无符号补码显示」。

**验证**（浏览器实测，`-1`）：

| 位宽 | 二进制 | 八进制 | 十进制 | 十六进制 |
|---|---|---|---|---|
| 8 | 1111 1111 | 377 | 255 | FF |
| 16 | 1111 1111 1111 1111 | 177777 | 65535 | FFFF |
| 32 | 32 个 1 | 37777777777 | 4294967295 | FFFFFFFF |
| 64 | 64 个 1 | 1777777777777777777777 | 18446744073709551615 | FFFFFFFFFFFFFFFF |

- `-128` 在 8 位下 → `0x80`（边界正确）；
- `-129` 在 8 位下 → 报错，结果全为 `—`；
- 正数 `255` 不显示位宽选择器，结果仍为 `FF`；
- `npm test`：191 passed（进制 40 个用例）；`npm run typecheck`：无输出。

**遗留**：无。

---

## 2026-12-06 · 进制转换支持负数

**目标**：输入负数并正确转换，位宽视图给出补码。

**改动**（`src/tools/base/base.ts`）：

- `parseBaseValue` 支持前导 `-` / `+`，可与进制前缀组合（`-0xFF`）；
  `-0` 归一化为 `0`，避免下游出现 `-0`；
- `BaseConversion` 新增 `negative` / `magnitude`；各进制输出带 `-` 前缀
  （负号与数字部分之间不再插零），位长按绝对值统计；
- `wordViews` 分正负两套规则：
  - 非负：按无符号范围判断，超出显示 `—`；
  - 负：按**有符号**范围判断（INT8 为 -128~127），范围内给出**补码**
    （`2^width + value`），这正是寄存器里实际看到的字节；
  - 新增 `twosComplement` 标记；
- `groupBinary` 改为从右往左分组，负数不补前导零（`-1` 显示 `-1` 而非 `-0001`）。

**界面**（`BaseConverter.vue`）：

- 位宽卡片标题在负数时改为「位宽视图 / 负数按补码显示，范围为有符号区间」；
- 位宽标签随符号切换：负数显示 `INT8/16/32/64`，非负显示 `UINT8/16/32/64`；
- 输入提示补充「支持负数」。

**验证**（浏览器实测）：

| 输入 | 二进制 | 八进制 | 十六进制 | INT8 | INT16 |
|---|---|---|---|---|---|
| `-1` | -1 | -1 | -1 | 0xFF | 0xFFFF |
| `-255` | -1111 1111 | -377 | -FF | — | 0xFF01 |
| `-128` | -1000 0000 | -200 | -80 | 0x80 | 0xFF80 |
| `-129` | -1000 0001 | -201 | -81 | — | 0xFF7F |
| `-1024` | -100 0000 0000 | -2000 | -400 | — | 0xFC00 |

- 正数与 `-0` 行为不变（仍显示 UINT 标签）；
- `5-`、`--5` 等负号位置非法输入正常报错；
- `npm test`：180 passed（进制 28 个用例）；`npm run typecheck`：无输出。

**遗留**：无。

---

## 2026-12-06 · 标题栏重新分工：版本号回系统栏，工具名回应用内栏

**目标**：用户澄清需求——版本号要显示在最上面的窗口标题栏，应用内第二行要保留当前工具名。
（此前误把两处都简化掉了。）

**改动**：

- `src/core/window-title.ts`：`WINDOW_TITLE` 恢复为 `${APP_NAME} v${APP_VERSION}`；
- `src-tauri/src/lib.rs`：恢复 `.setup()` 中 `window.set_title("ToolBox-Embed v{CARGO_PKG_VERSION}")`；
- `src/components/AppTitlebar.vue`：
  - 恢复 `toolName` prop 与 `/` 分隔符，顶栏显示 `ToolBox-Embed / 当前工具名`；
  - 移除顶栏的版本号（改由系统标题栏承担）；
- `src/App.vue`：恢复 `currentName` 计算属性并传给 `AppTitlebar`。

**最终形态**：

| 位置 | 内容 |
|---|---|
| 系统标题栏 | `ToolBox-Embed v0.1.0` |
| 应用内顶栏 | `ToolBox-Embed / 进制转换`（随工具切换） |

**验证**：

- `vue-tsc --noEmit`：无输出；`cargo check`：通过；
- 桌面窗口实测：`MainWindowTitle : ToolBox-Embed v0.1.0`；
- `PrintWindow` 截图确认系统栏带版本号、应用内顶栏带 `/ 进制转换`。

**遗留**：无。

---

## 2026-12-06 · ASCII 工具输入框改为多行自动扩展

**问题**：ASCII 工具的两个输入框是单行 `<input>`，只能看到一行，粘贴长数据或换行文本时不便。

**改动**：

- `src/components/DataTextarea.vue`
  - 新增 `autoGrow` 与 `rows` 属性；
  - `autoGrow` 时先 `height='auto'` 再按 `scrollHeight` 设置高度，用 `requestAnimationFrame`
    延后一帧测量（在 `input` 事件里刚写完 value 时浏览器尚未完成文本重排，
    HEX 模式写入格式化结果后直接量高度会拿到旧值）；
  - `min-height: 132px`、`max-height: 300px`，超过上限出现滚动条；
  - 监听 model 变化（如「填入」按钮）与模式切换后重新计算高度。
- `src/tools/ascii/AsciiTool.vue`
  - 两个 `<input>` 换成 `<DataTextarea auto-grow>`，文本方向 `mode="text"`、HEX 方向 `mode="hex"`；
  - `.hex-out` / `.text-out` 的 `min-height` 从 60px 提到 132px、加 `max-height: 300px`，
    与输入框高度一致，视觉对齐。
- 其他三个工具（CRC / 校验和 / 异或）未启用 `autoGrow`，仍是 4 行固定高度可拖拽，
  避免页面被拉得过长。

**验证**（浏览器实测）：

| 场景 | 高度 |
|---|---|
| 初始 / 短内容 / 清空后 | 132px（min-height） |
| 400 字节 HEX | 248px（自动增高） |
| 1200 字节 HEX | 300px（达上限，内部滚动） |
| 5 行文本 | 132px（未超 min-height） |

- CRC / 校验和 / 异或输入框仍为 99px（4 行），未受影响；
- `npm test`：160 passed；`npm run typecheck`：无输出。

**遗留**：HEX 模式仍会把换行合并成一行（`formatHexInput` 的设计），
多行粘贴后变为连续字节流，不影响结果。

---

## 2026-12-06 · 新增 ASCII 转换工具（第 7 个）

**目标**：ASCII / UTF-8 文本与十六进制字节互转。

**改动**：

- `src/tools/ascii/ascii.ts`
  - `describeByte()`：控制字符给助记符（NUL/SOH/ETX/LF/CR…），`0x7F` 为 DEL，
    可打印 ASCII 原样返回，128 以上标为「高位」；
  - `decodeUtf8()`：用 `TextDecoder('utf-8', { fatal: true })` 判定合法性，
    失败时降级为非 fatal 解码并返回 `valid: false`；
  - `toAsciiColumn()` / `toDumpRows()`：生成 hexdump 风格的偏移 + HEX + ASCII 三列视图；
  - `isPrintableAscii()` / `isPrintableAsciiBytes()`。
- `src/tools/ascii/AsciiTool.vue`：两个方向各一张卡片。
  - ASCII → HEX：编码可选 UTF-8 / ASCII（ASCII 模式下遇到非 ASCII 字符会明确报错并指出字节值）；
  - HEX → ASCII：输出可选「文本（UTF-8）」「ASCII（逐字节）」「字节表」；
  - 非法 UTF-8 时在标题旁标注「不是合法 UTF-8，已用替换字符显示」；
  - 「填入下方 HEX 输入」/「填入上方文本输入」两个按钮实现双向回填；
  - 字节表每行有「追加」按钮，可手工拼接 HEX；
  - 字节视图固定显示 hexdump（每行 16 字节），超过 16 KB 截断并提示；
  - 字节表超过 4096 行截断，避免大段数据卡顿。
- `src/components/DataTextarea.vue`：新增 `change` 事件，供需要双向同步的组件使用
  （避免用 watch 造成循环更新）。
- `src/core/registry.ts`：注册为第 6 项（JSON 顺延为第 7）。
- `README.md`：功能表、快捷键范围、目录树同步。

**验证**（浏览器实测，未打包）：

- `Hello, ToolBox!` → `48 65 6C 6C 6F 2C 20 54 6F 6F 6C 42 6F 78 21`（15 字节）；
- `中` → `E4 B8 AD` → 回落为 `中`（UTF-8 往返一致）；
- ASCII 模式输入中文 → 报错「ASCII 模式不支持非 ASCII 字符（编码后出现 0xE4）」；
- `FF 41` → 提示「不是合法 UTF-8」，文本显示 `�A`；
- ASCII 逐字节模式 `48 00 69 7F` → `H.i.`；
- 字节表：`01|SOH`、`03|ETX`、`00|NUL`、`7F|DEL`、`48|H`；
- hexdump：20 字节正确分成两行，偏移 `00000000` / `00000010`，ASCII 列 `ABCDEFGHIJKLMNOP` / `QRST`；
- 双向回填按钮闭合验证通过；
- `npm test`：160 passed（新增 22 个用例）；`npm run typecheck`：无输出。

**遗留**：无。

---

## 2026-12-06 · 十六进制输入自动分字节；CRC 支持按文件计算

**目标**：① HEX 模式下每字节之间自动加空格（含一次性粘贴）；② CRC 增加文件选择。

**改动**：

- `src/core/bytes.ts`
  - 新增 `formatHexInput()`：丢弃所有非十六进制字符后按两字符一组重建，用于实时格式化；
  - 新增 `countHexDigitsBefore()` / `mapHexCursor()`：重排后按「已有多少个十六进制数字」
    还原光标，避免输入时光标跳到行尾；
  - 新增 `formatByteSize()`：字节数转 `1.5 KB` / `5.00 MB`；
  - `DataMode` 增加 `'file'`。
- `src/components/DataTextarea.vue`（新增）
  - HEX 模式下在 `input` 事件里重写 `value` 并还原光标；
  - 处理 `compositionstart` / `compositionend`，组字期间不写回 model，
    避免打断中文输入法；
  - CRC / 校验和 / 异或三个工具统一改用它。
- `src/components/DataModeSelect.vue`：新增 `allow-file` 属性，为真时下拉出现「文件」选项。
- `src/tools/crc/crc.ts`
  - 提取 `computeCrcBitwise()` 作为参考实现；
  - `computeCrc()` 改为字节查表（表按 `位宽:多项式` 缓存），位宽 < 8 时自动回退逐位版本；
  - 查表比逐位快约 8 倍，按文件计算时差别明显；两版结果由测试交叉验证。
- `src/tools/crc/CrcTool.vue`
  - 数据来源为「文件」时显示「选择文件…」按钮 + 文件名 + 大小 + 前 32 字节预览；
  - 计算直接对 `Uint8Array` 进行，`hasResult` 改为基于实际字节数判断；
  - 超过 16 MB 时提示计算会占用主线程数秒；
  - 文本/HEX 模式改用 `DataTextarea`。

**验证**（浏览器实测，未打包）：

- 自动分字节：`AABBCCDD` → `AA BB CC DD`；`0xAA,0xBB,0xCC` → `AA BB CC`；
  多行 `AA\nBB\nCC` → `AA BB CC`；中间插入光标停在正确位置（`AA 1B B`，cursor=7）；
- 组字保护：`compositionstart` 期间输入「中文」不被改写，结束后才格式化；
- 文件 CRC：上传内容为 `123456789` 的文件 → `0x4B37`（与 CRC-16/MODBUS 标准值一致）；
  空文件显示 `—`；64 KB 文件结果 `0xBD17`，用 Node 独立复算一致；
- 性能：1 MB 53 ms / 8 MB 357 ms / 20 MB 888 ms；
- 校验和与异或：`48454C4C4F` → `48 45 4C 4C 4F`，结果仍为 0x74/0x8C/0x8B 与 0x42；
- `npm test`：138 passed（新增 20 个用例）；`npm run typecheck`：无输出。

**遗留**：

- 文件计算仍在主线程：20 MB 约 0.9 s，界面短暂无响应。若要处理百 MB 级固件，
  应迁移到 Web Worker 或 Rust 端；
- 文件模式仅 CRC 支持，校验和 / 异或暂未加。

---

## 2026-12-06 · 改为免安装绿色版单文件 exe

**问题**：用户需要的是**不需要安装**的绿色版，之前一直产出 NSIS 安装包，方向错了。

**改动**：

- `src-tauri/tauri.conf.json`：`bundle.targets` 由 `["nsis"]` 改为 `[]`，
  移除 `bundle.windows` 下的 `webviewInstallMode` 与 `nsis` 配置；
- `package.json`：`desktop:build` 改为 `tauri build --no-bundle`；
- 新增 `src-tauri/src/webview2.rs`：启动前按微软文档读注册表
  `...\EdgeUpdate\Clients\{F3017226-...}\pv` 检测 WebView2，含纯函数 `version_is_installed`
  与 2 个单元测试。缺失 / 未知 / 已安装三态，`Unknown` 不阻塞启动；
- 新增 `src-tauri/src/dialog.rs`：用 `MessageBoxW` 弹原生错误框
  （release 无控制台，`panic = "abort"`，否则只看到程序一闪而过）；
- `src-tauri/src/lib.rs`：启动前检测 WebView2，缺失时弹中文提示并给出下载地址；
  `build()` 失败时也弹框说明，不再直接 `expect` 退出；
- `Cargo.toml`：新增 Windows 依赖 `winreg` 与 `windows-sys`（仅 `cfg(windows)`）。

**验证**：

- `cargo check`：通过；
- `cargo test`：2 passed（`version_is_installed` 的三态判断）；
- `npm run desktop:build`：**不再产出 NSIS 包**，只生成
  `src-tauri/target/release/toolbox-embed.exe`（3.28 MB）；
- 删除旧的 `bundle/nsis` 目录避免混淆；
- **便携性实测**：把 exe 单独复制到 `%TEMP%\portable-test\`（非项目目录、无 dist、无 DLL），
  双击启动成功，窗口标题 `ToolBox-Embed v0.1.0`，界面完整，`PrintWindow` 截图确认；
- 无依赖 DLL，exe 同级目录只有它自己。

**分发说明**：

- 拷 exe 给对方双击即用，无需安装、不写注册表、不需管理员权限；
- 目标机需有 WebView2（Win10 1803+/Win11 自带）；缺失时程序会弹中文提示；
- 偏好数据落在 `%LOCALAPPDATA%\com.ccat.toolbox-embed\`，不污染 exe 所在目录。

**遗留**：若目标机缺 WebView2 且无网络，需要另行提供运行时离线安装器（约 130 MB），
本项目不内置。

---

## 2026-12-06 · 窗口标题改为静态；三个校验工具默认 HEX

**目标**：① 最顶部只显示应用名和版本号，不随工具切换变化；② CRC / 校验和 / 异或默认选中十六进制。

**改动**：

- `src/core/window-title.ts`：`buildWindowTitle(toolName)` + `syncWindowTitle()` 改为
  常量 `WINDOW_TITLE` + `applyWindowTitle()`，只在启动时调用一次；
- `src/App.vue`：移除切工具时调用标题同步的代码；标题在模块加载后统一设置；
- `src/components/AppTitlebar.vue`：移除 `toolName` prop 与斜杠分隔符，顶栏固定显示
  `ToolBox-Embed v0.1.0`；
- `src/tools/crc/CrcTool.vue`：
  - 默认 `mode = 'hex'`，示例输入改为一条真实 Modbus 请求帧 `01 03 00 00 00 0A`；
  - 默认预设改为 `CRC-16/MODBUS`（原先取数组第一项，31 个预设后变成了 CRC-4/ITU，不合适）；
- `src/tools/checksum/ChecksumTool.vue`、`src/tools/xor/XorTool.vue`：
  默认 `mode = 'hex'`，示例输入改为 `48 45 4C 4C 4F`（HELLO 的十六进制）；
- 三个工具的 textarea 占位文案改为「输入数据，HEX 模式下可用空格分隔字节」。

**验证**：

- `npm test`：118 passed；`npm run typecheck`：无输出；`npm run build`：成功；
- 浏览器实测依次切换 base / timestamp / crc / checksum / xor / json：
  `document.title` 全程为 `ToolBox-Embed v0.1.0`，顶栏文字不变；
- 三个校验工具 `mode-select` 默认值均为 `hex`，输入框预填十六进制字节；
- CRC 默认预设为 `CRC-16/MODBUS`，示例帧算出 `0xCDC5`（Modbus 标准帧校验值），
  字节序反转 `C5 CD` —— 与 Modbus 帧尾发送顺序一致。

**遗留**：无。

---

## 2026-12-06 · CRC 预设从 8 个扩充到 31 个，支持非字节对齐位宽

**目标**：回答「常用 CRC 算法是否都已加入」——原实现只有 8 个，缺 CRC-16/ARC、KERMIT、
X25、DNP、SD 卡用的 CRC-7/MMC 等高频算法，且不支持小于 8 位的位宽。

**改动**：

- `src/tools/crc/crc.ts`
  - 预设从 8 个扩到 31 个，按位宽覆盖：
    - 4 位：CRC-4/ITU
    - 5 位：CRC-5/USB
    - 7 位：CRC-7/MMC（SD/MMC 卡）
    - 8 位：CRC-8、MAXIM-DOW、SAE-J1850、AUTOSAR、ITU、ROHC、HITAG、DARC
    - 12 位：CRC-12/UMTS
    - 16 位：MODBUS、ARC、CCITT-FALSE、XMODEM、KERMIT、X25、USB、MAXIM-DOW、DNP、
      SPI-FUJITSU、PROFIBUS
    - 24 位：OPENPGP、BLE
    - 32 位：CRC-32、CRC-32C、MPEG-2、BZIP2、POSIX、JAMCRC、AUTOSAR
  - **算法改为逐位实现**：原字节算法依赖 `byte << (width - 8)`，位宽小于 8 时会错位。
    逐位算法统一处理任意 3~32 位，KB 级数据性能足够；
  - `widthMask` 对 32 位返回 `0xffffffff`，所有中间值用 `>>> 0` 保证无符号；
  - `CRC_WIDTHS` 扩展为 4/5/7/8/12/16/24/32；`validateCrcParams` 放宽为 1~32 位。
- `src/tools/crc/CrcTool.vue`
  - 算法下拉按位宽用 `optgroup` 分组，避免 31 项平铺；
  - 结果卡片标题右侧显示位宽；位宽不足 8 位时提示「字节序反转不适用」并显示 `—`。
- `src/core/registry.ts`：工具描述改为「31 个常用 CRC 预设」。
- 测试：27 → 74 个用例，逐项验证每个预设的标准校验值，并覆盖非字节对齐位宽、
  预设重名、参数合法性、自定义位宽边界。

**验证**：

- `npm test`：**118 passed**；`npm run typecheck`：无输出；`npm run build`：成功；
- 浏览器实测新增预设（输入 `123456789`）：

  | 预设 | 结果 | 标准值 |
  |---|---|---|
  | CRC-16/ARC | 0xBB3D | ✓ |
  | CRC-16/KERMIT | 0x2189 | ✓ |
  | CRC-7/MMC | 0x75 | ✓ |
  | CRC-5/USB | 0x19 | ✓ |
  | CRC-12/UMTS | 0xDAF | ✓ |
  | CRC-32/MPEG-2 | 0x0376E6E7 | ✓ |

- 下拉分组确认为：4 位(1) / 5 位(1) / 7 位(1) / 8 位(8) / 12 位(1) / 16 位(11) / 24 位(2) / 32 位(7)。

**遗留**：

- 未收录 CRC-64（JS Number 无法安全表示 64 位，需要 BigInt 重写整个算法层）；
- 自定义参数仍不持久化，重开应用需重新输入。

---

## 2026-12-06 · CRC 移除标准校验值行，新增自定义参数公式

**目标**：去掉界面上容易误解的「标准校验值」行，改为支持自定义 CRC 参数。

**改动**：

- `src/tools/crc/crc.ts`
  - 拆出 `CrcParams`（不含名称/check），`CrcPreset` 继承它并额外携带用于测试自检的 `check`；
  - `computeCrc` 参数类型放宽为 `CrcParams`，支持位宽 8 / 16 / 24 / 32；
  - 新增 `CRC_WIDTHS`、`widthMask`、`validateCrcParams`、`parseHexField`、`toHexField`；
  - `check` 字段仅保留给单元测试，不再出现在界面上。
- `src/tools/crc/CrcTool.vue`
  - 算法下拉新增「自定义参数…」项；
  - 自定义模式提供：位宽下拉（8/16/24/32）、多项式、初值、XOROUT 三个十六进制输入框，
    以及 REFIN / REFOUT 两个复选框；
  - 从预设切到自定义时，自动把当前预设的参数填入自定义字段作为起点；
  - 切换位宽时，能容纳的字段按新位宽重新补零，超范围的保留原样并报错；
  - 参数非法（非十六进制、超出位宽）时结果区显示 `—`，并在算法卡片给出具体错误；
  - 删除「标准校验值」行及其说明；
  - 无结果时隐藏复制按钮，避免点击无反馈。
- 测试：11 → 27 个用例，新增 `widthMask`、24 位 CRC-24/OPENPGP、参数校验、
  十六进制字段解析/格式化往返、`toHexField` 补零等覆盖。

**验证**：

- `npm test`：87 passed；`npm run typecheck`：无输出；`npm run build`：成功；
- 浏览器实测：
  - 预设模式结果区只有「十进制」「字节序反转」两行，**已无标准校验值行**；
  - 选中「自定义参数…」后自动带入 CRC-16/MODBUS 参数（0x8005 / 0xFFFF / 0x0000 / REFIN+REFOUT），
    结果仍为 0x4B37；
  - 改成 CRC-24/OPENPGP（宽度 24、poly 0x864CFB、init 0xB704CE、无反转）→ 结果 `0x21CF02`，
    与公开标准值一致；字节序反转 `02 CF 21`；
  - 多项式输入 `0xZZZZ` → 提示「多项式 只能是十六进制数字」，结果变 `—`。

**遗留**：自定义参数目前不持久化（重开应用需重新输入）。如需保存常用自定义配置，
可后续加「保存为预设」功能。

---

## 2026-12-06 · 修正 CRC「标准校验值」的误导性提示

**问题**：用户输入非 `123456789` 的数据时，界面显示「标准校验值 0x4B37（不一致）」。
实际上标准校验值只对 ASCII `"123456789"` 成立，任何其他数据的 CRC 本来就不该等于它，
提示「不一致」会让用户误以为算错了。

**原因**：`CrcTool.vue` 无条件把「当前输入算出的 CRC」与预设的 check 值比较。

**改动**（`src/tools/crc/CrcTool.vue`）：

- 新增 `isCheckInput`：判断当前输入是否正好是 9 字节的 `123456789`；
- 只有输入是标准校验串时才比较并显示 `✓ 与当前结果一致`；参数配置错误时显示「预设参数有误」；
- 其他输入只显示参照值 `0x4B37`，不做对错判断；
- 结果卡片底部加一行说明：标准校验值用于核对算法参数，其他数据不必与它相等。

**验证**：

- `npm test`：71 passed；`npm run typecheck`：无输出；
- 浏览器实测：

  | 输入 | 预设 | CRC 结果 | 标准校验值显示 |
  |---|---|---|---|
  | `123456789` | CRC-16/MODBUS | 0x4B37 | `0x4B37 ✓ 与当前结果一致` |
  | `HELLO` | CRC-16/MODBUS | 0xE165 | `0x4B37`（无「不一致」） |
  | `HELLO` | CRC-8 | 0x35 | `0xF4`（无「不一致」） |
  | `123456789` | CRC-8 | 0xF4 | `0xF4 ✓ 与当前结果一致` |

**遗留**：无。

---

## 2026-12-06 · 时间戳工具：偏移拆成两个独立分区，精简输出

**目标**：按反馈调整——偏移选择放到「秒/毫秒」前面；时间戳→时间与时间→时间戳各自独立，
互不影响；「当前时间」与偏移无关；转换结果只保留转换后时间和 UTC。

**改动**：

- `src/tools/timestamp/timestamp.ts`
  - `TimestampResult` 精简为 `zoned` / `offsetLabel` / `utc`（裸值，不带 " UTC" 后缀），
    移除 `local` / `iso` / `relative`；
  - `timestampToDate` 去掉 `nowMs` 参数（不再计算相对时间）；
  - 新增 `offsetWallTimeToDate` 直接从墙面时间产出日期，替代原先返回多余字段的 `dateToTimestamp`。
- `src/tools/timestamp/TimestampTool.vue`
  - 三个分区：当前时间 / 时间戳 → 时间 / 时间 → 时间戳；
  - 「当前时间」固定用本机偏移，显示时间戳、本地时间、UTC、Unix 毫秒、ISO 8601，**不读任何偏移状态**；
  - 两个转换分区各自持有 `tsOffset` / `dtOffset`，分别持久化到
    `localStorage['toolbox.timestamp.ts-offset' | 'dt-offset']`；
  - 偏移下拉移到时间戳输入框前面（秒/毫秒选择之前）；
  - 时间戳 → 时间输出：所选偏移行 + UTC 行；偏移为 0 时标签显示 UTC 且隐藏重复的 UTC 行；
  - 时间 → 时间戳输出：仅 Unix 秒 / Unix 毫秒，底部提示按哪个偏移解释；
  - 移除「日期→时间戳」之前会随偏移自动改写输入值的 watch（两个分区已独立，无需联动）。
- 测试：25 个用例，覆盖偏移标签、两偏移互不影响、UTC 去重、非法日期、往返转换。

**验证**：

- `npm test`：71 passed；`npm run typecheck`：无输出；
- 浏览器实测（固定时间戳 `1700000000`、日期 `2023-11-15T06:13:20`）：

  | 操作 | 时间戳→时间 | 时间→时间戳 | 当前时间 |
  |---|---|---|---|
  | 初始（都 UTC+08:00） | UTC+08:00 06:13:20 / UTC 22:13:20 | 1700000000 | 持续走秒 |
  | 仅改上分区为 UTC-05:00 | UTC-05:00 17:13:20 / UTC 22:13:20 | 1700000000（未变） | 未变 |
  | 再改下分区为 UTC+05:30 | UTC-05:00 17:13:20（未变） | 1700009000 | 未变 |
  | 上分区选 UTC+00:00 | 只剩一行 `UTC = 22:13:20` | 不受影响 | 未变 |

  确认两个偏移选择互不影响，「当前时间」区块全程与偏移无关。

**遗留**：无。

---

## 2026-12-06 · 时区改为固定 UTC 偏移，本地与 UTC 常驻显示

**目标**：按 1024tools 的思路调整时间戳工具——不要地区名选择，改成 UTC 偏移下拉；
本地时间与 UTC 始终显示。

**改动**：

- `src/tools/timestamp/timestamp.ts` 重写为固定偏移实现：
  - `OFFSET_GROUPS`：UTC-12:00 ~ UTC+14:00 整点（27 项）+ 非整点
    （+05:30 / +05:45 / +06:30 / +09:30 / +10:30 / +12:45）；
  - `formatAtOffset` / `formatLocal` / `formatUtc` 全部基于「时刻 + 偏移常量」换算，
    不再依赖 `Intl`，也没有夏令时分支；
  - `offsetWallTimeToDate` 反解墙面时间，并校验 2 月 30 日这类会被 `Date.UTC` 滚动的非法日期；
  - `TimestampResult` 同时返回 `zoned`（所选偏移）、`local`（本机）、`utc` 三份表示。
- `src/tools/timestamp/TimestampTool.vue`
  - 时区改成偏移下拉，旁边标注本机偏移；
  - 当前时间卡片一并显示：当前时间戳 / 本地时间 / UTC / Unix 毫秒 / ISO 8601；
  - 两个转换卡片都同时列出「所选偏移」与「本地时间 / UTC」，本地与 UTC 不随选择变化；
  - 偏移选择持久化到 `localStorage['toolbox.timestamp.offset']`，默认本机偏移。
- 测试：27 个用例，覆盖偏移标签、跨日界线、非法日期、往返转换、本地/UTC 不受偏移影响。

**验证**：

- `npm test`：73 passed；`npm run typecheck`：无输出；`npm run build`：成功；
- 浏览器实测固定时间戳 `1700000000`，各偏移结果：

  | 偏移 | 所选偏移行 | 本地时间行 | UTC 行 |
  |---|---|---|---|
  | UTC+08:00 | 2023-11-15 06:13:20.000 | 2023-11-15 06:13:20.000 | 2023-11-14 22:13:20.000 UTC |
  | UTC+00:00 | 2023-11-14 22:13:20.000 | 2023-11-15 06:13:20.000 | 2023-11-14 22:13:20.000 UTC |
  | UTC-05:00 | 2023-11-14 17:13:20.000 | 2023-11-15 06:13:20.000 | 2023-11-14 22:13:20.000 UTC |
  | UTC+05:30 | 2023-11-15 03:43:20.000 | 2023-11-15 06:13:20.000 | 2023-11-14 22:13:20.000 UTC |
  | UTC+14:00 | 2023-11-15 12:13:20.000 | 2023-11-15 06:13:20.000 | 2023-11-14 22:13:20.000 UTC |
  | UTC-12:00 | 2023-11-14 10:13:20.000 | 2023-11-15 06:13:20.000 | 2023-11-14 22:13:20.000 UTC |

  确认「本地时间」「UTC」两行在所有偏移下保持不变，只有所选偏移行变化。

**取舍说明**：固定偏移不处理夏令时。之前基于 IANA 时区的实现对 2026 年的工具集来说过于复杂，
且用户明确要求按偏移选择；设备侧配置的也多是固定偏移。

**遗留**：无。

---

## 2026-12-06 · 时间戳工具增加时区选择

**目标**：把「时间戳 ↔ 时间」从只支持本机时区，改为可任选时区转换。

**改动**：

- `src/tools/timestamp/timestamp.ts`
  - 新增 `TIME_ZONE_GROUPS`（本地 / UTC / 亚洲 6 / 欧洲 4 / 美洲 5 / 大洋洲 2，共 20 个城市）；
  - `formatInZone` / `formatZoneOffset` / `getZoneOffsetMinutes` 基于 `Intl.DateTimeFormat` +
    `formatToParts`，夏令时规则交给运行环境，不硬编码偏移；
  - `zonedWallTimeToDate` 把墙面时间按指定时区反解为时刻：探测跳变前后各一天的偏移生成候选，
    只保留能还原成同一墙面时间的解；空档（跳变消去的时间）报错，重复时间取较早一次；
  - `formatClockTimeInZone` / `formatClockDateInZone` / `weekdayInZone` 用于时钟区；
  - `toZoneInputValue` 生成 `datetime-local` 可用的时区墙面时间串；
  - `timestampToDate` / `dateToTimestamp` 新增 `timeZone` 参数（默认跟随本地时区，向后兼容）。
- `src/tools/timestamp/TimestampTool.vue`
  - 顶部新增「时区」卡片，下拉按地区分组；
  - 当前时间、时间戳→时间、时间→时间戳三块全部跟随所选时区；
  - 时区选择持久化到 `localStorage['toolbox.timestamp.zone']`，默认北京时间；
  - 切换时区时，把「时间 → 时间戳」的输入按旧时区先转回时刻再按新时区重新表示，
    保证同一瞬间不会因换时区而漂移；
  - 「时间 → 时间戳」增加「现在」按钮；
  - 选中 UTC 时隐藏冗余的 UTC 行（第一行已是 UTC）。
- `src/tools/timestamp/timestamp.test.ts`：9 → 28 个用例，新增偏移、跨时区格式化、
  夏令时跳变 / 回拨、UTC 去重相关覆盖。

**验证**：

- `npm test`：74 passed（原 55 + 时间戳新增 19）；
- `npm run typecheck`：无输出；
- `npm run build`：成功；
- 浏览器实测固定时间戳 `1700000000`：

  | 时区 | 显示 |
  |---|---|
  | 北京 | 2023-11-15 06:13:20.000（UTC+08:00） |
  | UTC | 2023-11-14 22:13:20.000 |
  | 纽约 | 2023-11-14 17:13:20.000（UTC-05:00） |
  | 伦敦 | 2023-11-14 22:13:20.000（UTC+00:00，冬令时） |

- 夏令时边界实测：纽约 `2024-03-10T02:30` 提示「该时间在所选时区不存在（夏令时跳变）」；
  `2024-11-03T01:30` 解析为 `05:30Z`（EDT，取较早一次），均符合预期；
- 亮色 / 暗色两种主题下时区卡片与下拉均正常。

**遗留**：时区列表为常用城市子集，未提供任意 IANA 名称输入框；`zoneLabel` 已支持未知 id
原样返回，后续可加「自定义时区」输入。

---

## 2026-12-06 · 重新打包修复版并验证侧栏切换

**目标**：用户反馈「点击侧栏只切换了顶部文字，内容没切换」。排查后确认是**旧产物**问题，非代码缺陷。

**原因**：上一轮 `desktop:build` 在 17:11:09 完成，而 `KeepAlive` → `v-show` 的修复在 17:10:30 才写入、
`dist/` 到 17:12:03 才重新生成。exe 内嵌的是修复前的旧前端，用户启动的正是这个旧 exe。

**改动**：

- 关闭旧进程，重跑 `npm run desktop:build`（18:48），产物已包含修复；
- 用真实鼠标点击（`SetCursorPos` + `mouse_event`）验证，而非仅靠构建成功。

**验证**：

- 点击「04 校验和」：窗口标题、顶栏、侧栏高亮、内容区（SUM-8 0x74 / 补码 0x8C / 反码 0x8B）全部同步；
- 连续点击「异或校验」→「CRC 校验」：分别显示 0x42 与 0x4B37，切换稳定无残留。

**遗留**：无新增。已在 `AGENT-WORKFLOW.md` 补充「改了前端但桌面程序没变化」的排查条目。

---

## 2026-12-06 · 工程初始化与六个基础工具

**目标**：从静态 HTML 原型迁移为 Tauri v2 + WebView2 桌面应用，建立可扩展的工具框架与文档体系。

**改动**：

- 新建 Vite + Vue 3 + TypeScript 工程（`package.json`、`vite.config.ts`、`tsconfig.json`、`index.html`）；
- `src/core/`：`registry.ts`（工具注册表）、`router.ts`（hash 路由）、`theme.ts`（亮暗主题）、
  `bytes.ts`、`useByteSource.ts`、`clipboard.ts`、`window-title.ts`、`version.ts`；
- `src/components/`：`AppTitlebar.vue`、`AppSidebar.vue`、`ToolCard.vue`、`CopyButton.vue`、`DataModeSelect.vue`；
- `src/tools/` 六个工具，逻辑与界面分离：
  - `base/`：任意精度进制转换 + 位宽视图；
  - `timestamp/`：时间戳双向转换、实时时钟；
  - `crc/`：8 个 Rocksoft 参数模型预设；
  - `checksum/`：SUM-8/16/32、补码、反码；
  - `xor/`：单字节异或 + 密钥循环异或；
  - `json/`：格式化 / 压缩 / 排序 / 高亮 / 错误定位 / 统计；
- `src-tauri/`：Tauri v2 壳、最小权限白名单、NSIS 打包配置、图标集；
- 文档：`README.md`、`docs/ARCHITECTURE.md`、`docs/ADDING-A-TOOL.md`、`docs/AGENT-WORKFLOW.md`。

**验证**：

- `npm test`：7 个测试文件、55 个用例全部通过；
- `npm run typecheck`：无错误；
- `npm run build`：成功，主包 80.87 kB（gzip 32.20 kB），各工具独立分包；
- `cargo check`：通过（Tauri 2.13.0 / tauri-runtime-wry / webview2-com 0.39.1）；
- `npm run desktop:build`：NSIS 安装包 `ToolBox-Embed_0.1.0_x64-setup.exe`，1.14 MiB；
- 打包后的 `toolbox-embed.exe` 实际启动：窗口标题为 `进制转换 · ToolBox-Embed v0.1.0`，
  进程旁可见 `msedgewebview2.exe`，确认渲染走 WebView2；
- 浏览器产物回归：6 个工具切换正常，CRC 8 个预设标准值全部命中，校验和 / 异或 / JSON 数值正确，
  切走再切回输入值保留。

**踩坑记录**：

- `KeepAlive` 搭配 `load()` 返回的异步组件时，切换后仍渲染上一个组件（标题、hash、侧栏已更新）。
  改为「首次访问时加载、之后常驻 DOM、用 `v-show` 切换」，状态保留与切换行为都正确。
  **副作用**：隐藏工具仍在 DOM 中，自动化测试必须按 `offsetParent !== null` 筛可见元素。
- CRC-32 曾返回负数：JS 位运算是有符号 32 位，`& 0xFFFFFFFF` 不改变符号，需用 `>>> 0` 归约。
- Vue 模板中 `v-if` 与 `v-else` 被 `</KeepAlive>` 隔断会编译报错，改用两个独立 `v-if`。

**遗留**：

- `preview.html` 为早期纯静态原型，保留供对照，可择机删除；（已于 1.0.0 发布前删除）
- 尚未实现自定义标题栏，当前使用系统原生标题栏 + 应用内信息栏；
- 版本号需在 `package.json`、`tauri.conf.json`、`Cargo.toml` 三处手动同步，暂无自动脚本；
- 尚未配置 CI（GitHub Actions 构建 + 测试）；
- CRC 为按位实现，处理 MB 级文件时需要改为查表法或移到 Rust。
