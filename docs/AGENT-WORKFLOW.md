# Agent 协作规范

面向后续接手本项目的 AI agent（也适用于人类协作者）。**开始任何任务前先读完本文件，再读
`docs/ARCHITECTURE.md`。**

## 1. 项目事实（不要重新讨论）

| 项 | 结论 | 备注 |
|---|---|---|
| 技术路线 | **Tauri v2 + WebView2** | 不允许换成 Electron、Wails、WebView1、纯网页 |
| 前端 | Vue 3 + TypeScript + Vite | 不用 React，不引入 vue-router / Pinia |
| 包管理 | npm | 不引入 pnpm / yarn，避免锁文件冲突 |
| 目标平台 | Windows 10 1803+ / 11 | 不做跨平台适配，不为 macOS/Linux 做妥协 |
| 数据流向 | 纯本地、零联网 | 不添加遥测、不请求外部 API、不加载远程字体/CDN |
| UI 风格 | 简洁、密集、工具向 | 不加渐变、发光、复杂动效、装饰性插画 |

已经过用户确认、**不要擅自改变**的决策：

- 侧栏可收起（`Ctrl+B`），顶部信息栏显示「应用名 / 当前工具 / 版本号」；
- 亮色 / 暗色主题可切换，且选择被持久化；
- 每个工具独立目录，逻辑与界面分离，逻辑必须有单元测试；
- 不做自定义标题栏，保留系统原生窗口边框。

若要推翻其中任何一条，必须先向用户确认，不能"顺手优化"。

### 与 RTT-view 仓库的差异（有意保留，不要统一）

同一作者下还有 `E:\ccat\my_github_repositories\RTT-view`（Tauri v2 的 J-Link RTT 上位机）。
两个仓库**前端写法与工具链不同，这是用户明确确认保留的现状**，不要为了"风格一致"去改造：

| 维度 | RTT-view | 本仓库（ToolBox-Embed） | 保留原因 |
|---|---|---|---|
| 前端 | 原生 TS + DOM | Vue 3 SFC | 本仓库是多个独立表单型工具，响应式收益大 |
| src 组织 | 扁平按关注点拆分 | `core/` `components/` `tools/<id>/` | 便于持续新增工具 |
| 测试 | `node:test` | Vitest | 已跑通 55 个用例，无迁移必要 |
| 包管理 | pnpm | npm | 现状可用 |
| 打包 | `--no-bundle` 便携 exe | **免安装单文件 exe** | 已对齐 |
| CSP | `null` | 严格 `default-src 'self'` | 本仓库无远程资源需求，严格 CSP 是净收益 |
| withGlobalTauri | `true` | 未开启，ES 模块导入 | 等价能力，无需暴露全局对象 |

**明确不要做的事**：不要为了对齐 RTT-view 而移除 Vue、换用 pnpm、改成便携 exe、或放宽 CSP。
若用户提出要做这种对齐，先确认这是新决定而不是误以为"应该统一"。

## 2. 每次任务的标准流程

```
① 读文档 → ② 定位改动点 → ③ 写代码 → ④ 跑验证 → ⑤ 更新文档 → ⑥ 记录任务日志
```

### ① 读文档（必做）

```
README.md                # 功能与命令
docs/ARCHITECTURE.md     # 分层、约定、已知限制
docs/ADDING-A-TOOL.md    # 若是新增工具，按此执行
docs/TASK-LOG.md         # 最近几次任务做了什么、留了什么坑
```

### ② 定位改动点

先看 `src/core/registry.ts` 确认现有工具清单，再看目标工具目录。
**不要凭猜测新建一套平行的抽象**；公共能力已经存在于 `src/core/`：

| 需求 | 用现成的 |
|---|---|
| 十六进制解析 / 格式化 | `core/bytes.ts` |
| 文本 / HEX 双模式输入 | `core/useByteSource.ts` |
| 复制到剪贴板 | `core/clipboard.ts` + `<CopyButton>` |
| 卡片布局 | `<ToolCard>` |
| 主题颜色 | `styles/theme.css` 的 CSS 变量（亮暗各一份） |
| 工具注册 | `core/registry.ts` |

### ③ 写代码

硬性规则：

1. **算法进 `.ts`，界面进 `.vue`**。`.vue` 里只允许出现 `ref` / `computed` / 模板绑定 / 事件处理。
2. 新增颜色必须在 `theme.css` 的亮色与暗色两个块里都定义，组件只引用 `var(--xxx)`。
3. 非法输入返回错误描述，不要 `throw` 到界面层；不要用 `alert`。
4. 不在工具之间互相 import；公共逻辑下沉到 `core/`。
5. 不新增运行时依赖，除非用户明确同意。当前运行时依赖只有 `vue` 与 `@tauri-apps/api`。
6. 注释用中文，写"为什么"而不是"是什么"；不写逐行翻译式注释。
7. 修改 `package.json` 的 `version` 时，同步 `src-tauri/tauri.conf.json` 与 `src-tauri/Cargo.toml`。

### ④ 跑验证（缺一不可）

```bash
npm test                 # 必须全绿
npm run typecheck        # 必须无输出
npm run build            # 必须成功
```

只有涉及 Rust 改动时才需要：

```bash
cd src-tauri && cargo check
```

涉及界面改动的，还必须在 `npm run desktop:dev` 打开桌面窗口实际点一遍，
或者用浏览器打开 `npm run dev` 的地址验证：

- 亮色 / 暗色都看一遍；
- 窗口缩到 720px 宽看布局；
- 控制台无报错。

**不要只跑构建就宣布完成**。构建通过不等于功能正确。

### ⑤ 更新文档

| 改动类型 | 需要更新 |
|---|---|
| 新增工具 | `README.md` 功能表、`docs/TASK-LOG.md` |
| 新增公共模块 | `docs/ARCHITECTURE.md` 的「关键模块」 |
| 改变约定 | `docs/ARCHITECTURE.md`、`docs/ADDING-A-TOOL.md`、本文件 |
| 新增 Rust command | `docs/ARCHITECTURE.md` 权限模型章节 |
| 版本号变更 | 三处同步 |

### ⑥ 记录任务日志

在 `docs/TASK-LOG.md` **顶部**追加一条（不要覆盖历史）：

```markdown
## YYYY-MM-DD · 一句话任务标题

**目标**：……
**改动**：
- `src/tools/xxx/xxx.ts`：……
**验证**：`npm test` 55 passed / `npm run typecheck` 干净 / `desktop:dev` 手工点过
**遗留**：……（没有就写「无」）
```

这份日志是下一个 agent 最重要的上下文来源。

## 3. 上下文交接模板

新开对话时，把下面这段连同具体任务一起发给 agent：

```text
项目：ToolBox-Embed（Tauri v2 + WebView2 + Vue 3 + TS 的嵌入式工具合集）
请先阅读：README.md、docs/ARCHITECTURE.md、docs/TASK-LOG.md
技术路线已定，不要更换框架或引入新的运行时依赖。

本次任务：
<在这里写具体需求>

完成标准：
- npm test / npm run typecheck / npm run build 全部通过
- 新增逻辑有对应单元测试
- 亮暗主题下界面正常
- 更新 docs/TASK-LOG.md
```

任务描述建议包含：

1. **要解决的问题**（而不是要实现哪个函数）；
2. **输入 / 输出的例子**（有标准答案的算法一定给出测试向量）；
3. **边界条件**（空输入、超长输入、非法字符、进制上下限）；
4. **不做什么**（明确排除项，避免 agent 过度设计）。

## 4. 按任务类型的最小改动范围

| 任务 | 允许改动 | 禁止改动 |
|---|---|---|
| 新增工具 | 新建 `src/tools/<id>/`、`registry.ts` 追加一项、README、TASK-LOG | 其他工具目录、`core/`（除非确实需要新公共能力） |
| 修改某工具算法 | 该工具目录下的 `.ts` 与 `.test.ts` | 界面布局、其他工具 |
| 修改视觉 | `styles/theme.css`、`styles/base.css`、组件 `<style scoped>` | 逻辑 `.ts` 文件 |
| 新增原生能力 | `src-tauri/`、`core/<capability>.ts`、capabilities 白名单 | 现有工具的纯逻辑 |
| 修复 bug | 复现路径涉及的模块 + 对应测试 | 无关重构 |

**禁止的行为**：

- 未经要求就大范围重排目录、重命名文件；
- 顺手升级依赖主版本；
- 把已有的纯函数改成 class 或引入新的状态管理库；
- 删除或跳过失败的测试来"让 CI 变绿"；
- 在 `.vue` 里直接写 `#1f2328` 这类硬编码颜色。

## 5. 常见坑

| 现象 | 原因 | 处理 |
|---|---|---|
| 暗色模式下某些文字看不清 | 组件里写了硬编码颜色 | 改成 `var(--xxx)`，并在 `theme.css` 补齐两套值 |
| JSON 工具报 `v-html` 相关警告 | 高亮输出需用 `v-html`，内容必须经 `highlightJson` 转义 | 不要直接 `v-html="JSON.stringify(...)"` |
| CRC-32 算出负数 | JS 位运算是有符号 32 位 | 用 `>>> 0` 归约，宽 32 时不能用 `& 0xFFFFFFFF` |
| 自动化测试取到别的工具的值 | 工具用 `v-show` 切换，隐藏面板仍在 DOM 中 | 先定位可见面板再查询，或用 `offsetParent !== null` 过滤 |
| 改用 `KeepAlive` 后切换不生效 | `KeepAlive` 与 `load()` 返回的异步组件组合异常 | 保持现有「加载后常驻 + `v-show`」方案，不要换回 `KeepAlive` |
| 类型检查报 `node:fs` 找不到 | `tsconfig` 缺 node 类型 | 已配置 `"types": ["vite/client", "node"]` |
| 桌面窗口标题不跟随工具 | 未授予 `core:window:allow-set-title` | 检查 `capabilities/default.json` |
| 修改 Rust 后前端无变化 | `desktop:dev` 只热更新前端 | 重启 `npm run desktop:dev` |
| 打包后白屏 | `frontendDist` 路径错误或 CSP 拦截 | 检查 `tauri.conf.json` 的 `build` 与 `security.csp` |
| **改了前端但桌面程序没变化** | `desktop:build` 在构建开始时就把 `dist/` 嵌入 exe；先改代码后打包必须重跑，且旧进程要先关掉 | 关闭 exe → `npm run desktop:build` → 重新启动 |
| `npm run build` 报 `v-else` 无相邻 `v-if` | Vue 模板中 `v-if` 与 `v-else` 被 `</KeepAlive>` 隔断 | 改用两个独立 `v-if` |

## 6. 交付标准

一个任务视为完成，需同时满足：

- [ ] 功能按需求实现，边界条件有处理；
- [ ] `npm test` 全绿，且新增逻辑有测试；
- [ ] `npm run typecheck` 无输出；
- [ ] `npm run build` 成功；
- [ ] 亮色与暗色主题下界面可用（界面类改动）；
- [ ] 相关文档已更新；
- [ ] `docs/TASK-LOG.md` 已追加记录；
- [ ] 没有引入未经批准的依赖，没有改动技术路线。

任一项不满足时，如实说明未完成项与原因，不要用"基本完成"掩盖。
