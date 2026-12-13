# 新增工具指南

本文以「增加一个 **波特率计算器** 工具」为例，完整走一遍流程。
所有路径相对于仓库根目录。

## 0. 先判断是否需要下沉到 Rust

| 情况 | 放在哪里 |
|---|---|
| 纯计算、纯转换、纯解析（进制、CRC、JSON、时间戳…） | 前端 `src/tools/<id>/` |
| 需要串口、文件、注册表、进程、系统 API | 前端调用 `src-tauri` 的 command |
| 需要处理数十 MB 的文件 | 优先 Rust（前端只负责渲染） |

**默认放前端**。纯计算放 Rust 会拖慢编译、增加跨语言调试成本。

## 1. 创建目录与文件

以工具 id `baudrate` 为例：

```
src/tools/baudrate/
├─ baudrate.ts          # 纯逻辑
├─ baudrate.test.ts     # 单元测试
└─ BaudrateTool.vue     # 界面
```

工具 id 与目录名必须一致，使用 kebab-case（如 `crc-param`）。

## 2. 写纯逻辑

`src/tools/baudrate/baudrate.ts`

```ts
/** 校验参数都合法时返回错误说明，合法返回空字符串。 */
export function validateBaudrate(args: {
  clock: number;
  baud: number;
  oversampling: 8 | 16;
}): string {
  if (!Number.isFinite(args.clock) || args.clock <= 0) return '输入时钟必须为正数';
  if (!Number.isFinite(args.baud) || args.baud <= 0) return '波特率必须为正数';
  const div = args.clock / (args.oversampling * args.baud);
  if (!Number.isFinite(div) || div < 1) return '当前时钟无法生成该波特率';
  return '';
}

export interface BaudrateResult {
  divider: number;
  mantissa: number;
  fraction: number;
  actualBaud: number;
  errorPercent: number;
}

export function computeBaudrate(clock: number, baud: number, oversampling: 8 | 16): BaudrateResult {
  const divider = clock / (oversampling * baud);
  const mantissa = Math.floor(divider);
  const fraction = Math.round((divider - mantissa) * (oversampling === 16 ? 16 : 8));
  const actualBaud = clock / (oversampling * (mantissa + fraction / (oversampling === 16 ? 16 : 8)));
  return {
    divider,
    mantissa,
    fraction,
    actualBaud,
    errorPercent: ((actualBaud - baud) / baud) * 100,
  };
}
```

约定：

- 只导出**纯函数**与**类型**，不引 Vue、不碰 DOM、不读 `Date.now()`（需要当前时间就作为参数传入）；
- 非法输入不要 `throw`，返回带 `error` 字段的对象或错误字符串，便于界面直接展示；
- 参数顺序与命名保持可读，避免位置参数过多时改用对象。

## 3. 写单元测试

`src/tools/baudrate/baudrate.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { computeBaudrate, validateBaudrate } from './baudrate';

describe('validateBaudrate', () => {
  it('正常参数返回空字符串', () => {
    expect(validateBaudrate({ clock: 72_000_000, baud: 115_200, oversampling: 16 })).toBe('');
  });

  it('非法参数给出错误', () => {
    expect(validateBaudrate({ clock: 0, baud: 115_200, oversampling: 16 })).toContain('时钟');
    expect(validateBaudrate({ clock: 1_000, baud: 115_200, oversampling: 16 })).toContain('无法生成');
  });
});

describe('computeBaudrate', () => {
  it('72MHz / 115200 的分频结果', () => {
    const r = computeBaudrate(72_000_000, 115_200, 16);
    expect(r.mantissa).toBe(39);
    expect(r.errorPercent).toBeCloseTo(0.15, 1);
  });
});
```

测试要求：

- 至少覆盖 **正常值、边界值、非法输入** 三类；
- 有标准答案的（CRC 校验值、已知帧）必须写进测试作为回归保护；
- 浮点比较用 `toBeCloseTo`，不要用 `toBe`。

运行：`npm test`

## 4. 写界面组件

`src/tools/baudrate/BaudrateTool.vue`

```vue
<script setup lang="ts">
import { computed, ref } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import ToolCard from '../../components/ToolCard.vue';
import { computeBaudrate, validateBaudrate } from './baudrate';

const clock = ref(72_000_000);
const baud = ref(115_200);
const oversampling = ref<8 | 16>(16);

const error = computed(() =>
  validateBaudrate({ clock: clock.value, baud: baud.value, oversampling: oversampling.value }),
);
const result = computed(() =>
  error.value ? null : computeBaudrate(clock.value, baud.value, oversampling.value),
);
</script>

<template>
  <div>
    <ToolCard title="参数">
      <!-- 表单：使用带变量色的类名，不要写死颜色 -->
      <div class="field">
        <label class="field-label" for="clock">输入时钟 (Hz)</label>
        <input id="clock" v-model.number="clock" class="input" type="number" />
        <p v-if="error" class="error">{{ error }}</p>
      </div>
    </ToolCard>

    <ToolCard title="结果">
      <div class="rows">
        <div class="row">
          <span class="row-label">分频值</span>
          <span class="row-value">{{ result?.divider.toFixed(3) ?? '—' }}</span>
          <CopyButton :text="result?.divider" />
        </div>
        <div class="row">
          <span class="row-label">实际波特率</span>
          <span class="row-value">{{ result ? result.actualBaud.toFixed(2) : '—' }}</span>
          <CopyButton :text="result?.actualBaud.toFixed(2)" />
        </div>
      </div>
    </ToolCard>
  </div>
</template>
```

界面约定：

- 用 `ToolCard` 包每一块内容，标题写在 `title` 属性上；
- 结果行用全局类 `rows` / `row` / `row-label` / `row-value`，复制用 `<CopyButton>`；
- 输入框用 `input` / `textarea` / `select` 类，出错时追加 `invalid`；
- 错误提示用 `class="error"`，说明文字用 `class="hint"`；
- **颜色只通过 CSS 变量**（`var(--text)` 等），禁止硬编码 `#fff`、`#333`，否则暗色模式会坏；
- 组件内样式加 `scoped`，只放该工具特有的少量布局。

## 5. 注册工具

编辑 `src/core/registry.ts`，在 `tools` 数组中追加：

```ts
{
  id: 'baudrate',
  name: '波特率计算',
  description: '根据输入时钟与目标波特率计算分频值、实际波特率与误差。',
  load: () => import('../tools/baudrate/BaudrateTool.vue'),
},
```

**只改这一处**。侧栏、标题栏、hash 路由、`Ctrl+N` 快捷键会自动包含新工具。

## 6. 验证清单

```bash
npm test                 # 新增测试必须通过
npm run typecheck        # 无类型错误
npm run build            # 前端可构建
npm run desktop:dev      # 桌面窗口里点一遍新工具
```

逐项确认：

- [ ] 侧栏出现新工具，顺序符合预期；
- [ ] 点击后标题栏、窗口标题显示正确名称；
- [ ] 亮色 / 暗色主题下文字、边框、输入框都清晰可读；
- [ ] 非法输入有明确错误提示，且不会崩溃；
- [ ] 复制按钮能复制到剪贴板；
- [ ] 切换离开再切回来，输入内容仍保留（`KeepAlive`）；
- [ ] 窗口缩窄到 720px 宽，布局不错乱。

> 快捷键：`Ctrl+1`…`Ctrl+9` 对应前九个工具，`Ctrl+0` 对应第十个；
> 再往后新增的工具没有数字快捷键，侧栏点击即可。

## 7. 更新文档

- `README.md` 功能表中增加一行；
- 如果有新的公共能力，补进 `docs/ARCHITECTURE.md`；
- 如果改变了约定本身（比如引入路由库），同步修改本文件与 `AGENT-WORKFLOW.md`。

## 附：需要 Rust 能力时

1. 在 `src-tauri/Cargo.toml` 添加依赖（如 `serialport = "4"`）；
2. 在 `src-tauri/src/lib.rs` 写 command：

```rust
#[tauri::command]
fn list_serial_ports() -> Result<Vec<String>, String> {
    // ...
    Ok(vec![])
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![list_serial_ports])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

3. 在 `src-tauri/capabilities/default.json` 授予对应权限（若为自定义 command 则无需额外权限）；
4. 前端封装到 `src/core/<capability>.ts`，在工具组件中调用：

```ts
import { invoke } from '@tauri-apps/api/core';

export async function listSerialPorts(): Promise<string[]> {
  if (!('__TAURI_INTERNALS__' in window)) {
    throw new Error('该功能需要在桌面应用中运行');
  }
  return invoke<string[]>('list_serial_ports');
}
```

5. 浏览器 `npm run dev` 下该功能应给出友好提示，而不是报未捕获异常。
