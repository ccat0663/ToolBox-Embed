export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface JsonStats {
  /** 顶层类型中文名 */
  type: string;
  keys: number;
  depth: number;
  nodes: number;
}

export interface JsonParseSuccess {
  ok: true;
  value: JsonValue;
  pretty: string;
}

export interface JsonParseFailure {
  ok: false;
  message: string;
  line?: number;
  column?: number;
}

export type JsonParseResult = JsonParseSuccess | JsonParseFailure;

function describeType(value: JsonValue): string {
  if (Array.isArray(value)) return '数组';
  if (value === null) return 'null';
  if (typeof value === 'object') return '对象';
  if (typeof value === 'string') return '字符串';
  if (typeof value === 'number') return '数字';
  return '布尔值';
}

/** 解析失败时从引擎错误信息中提取行列号（V8 / JSC 格式均已覆盖）。 */
function locateError(message: string, source: string): { line?: number; column?: number } {
  const lineColumn = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColumn) {
    return { line: Number(lineColumn[1]), column: Number(lineColumn[2]) };
  }

  const position = message.match(/position\s+(\d+)/i);
  if (position) {
    const pos = Number(position[1]);
    const before = source.slice(0, pos);
    const line = before.split('\n').length;
    return { line, column: pos - before.lastIndexOf('\n') };
  }

  return {};
}

export function parseJson(source: string): JsonParseResult {
  try {
    const value = JSON.parse(source) as JsonValue;
    return { ok: true, value, pretty: JSON.stringify(value, null, 2) };
  } catch (error) {
    const message = (error as Error).message;
    return { ok: false, message, ...locateError(message, source) };
  }
}

/** 递归按 key 升序排序，数组元素同样处理。 */
export function sortJsonKeys(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value !== null && typeof value === 'object') {
    const sorted: { [key: string]: JsonValue } = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortJsonKeys((value as { [key: string]: JsonValue })[key]);
    }
    return sorted;
  }
  return value;
}

export function collectStats(value: JsonValue): JsonStats {
  const acc = { keys: 0, depth: 0, nodes: 0 };

  const walk = (node: JsonValue, depth: number): void => {
    acc.nodes += 1;
    acc.depth = Math.max(acc.depth, depth);

    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (node !== null && typeof node === 'object') {
      const keys = Object.keys(node);
      acc.keys += keys.length;
      for (const key of keys) walk((node as { [key: string]: JsonValue })[key], depth + 1);
    }
  };

  walk(value, 0);
  return { type: describeType(value), keys: acc.keys, depth: acc.depth, nodes: acc.nodes };
}

/** JSON 语法高亮，输出可直接用于 v-html 的 HTML 片段。 */
export function highlightJson(json: string): string {
  const escaped = json.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped.replace(
    /("(\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,
    (match) => {
      let cls = 'tok-num';
      if (/^"/.test(match)) cls = /:$/.test(match) ? 'tok-key' : 'tok-str';
      else if (/true|false/.test(match)) cls = 'tok-bool';
      else if (/null/.test(match)) cls = 'tok-null';
      return `<span class="${cls}">${match}</span>`;
    },
  );
}

/** UTF-8 字节长度，用于状态栏统计。 */
export function utf8Size(text: string): number {
  return new TextEncoder().encode(text).length;
}
