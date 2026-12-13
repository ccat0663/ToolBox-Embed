/**
 * 记住上次选择的文件夹。
 *
 * 源目录与输出目录**各用一个 key 独立存储**，互不影响：
 * - 只改源目录时不会重写输出目录的记录；
 * - 任何一边失效需要清除时，也不会波及另一边。
 *
 * 用 `localStorage`，与主题、侧栏状态一样属于界面偏好，不额外落配置文件；
 * 清除应用数据后会退回「未选择」。
 */

const KEY_SOURCE = 'toolbox.bmp.folder.source';
const KEY_OUTPUT = 'toolbox.bmp.folder.output';

/** 早期版本把两个目录放在同一条 JSON 里，读取时做一次迁移。 */
const LEGACY_KEY = 'toolbox.bmp.folders';

export interface FolderMemory {
  source: string;
  output: string;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // 隐私模式等场景访问 localStorage 会抛异常，按无记忆处理
    return null;
  }
}

function read(store: Storage, key: string): string {
  try {
    return store.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function write(store: Storage, key: string, value: string): void {
  try {
    if (value) {
      store.setItem(key, value);
    } else {
      store.removeItem(key);
    }
  } catch {
    // 配额满或被禁用时静默忽略：记不住路径不影响功能
  }
}

/** 把旧版合并存储迁移到两个新 key；迁移后删除旧记录。 */
function migrateLegacy(store: Storage): void {
  const legacy = read(store, LEGACY_KEY);
  if (!legacy) return;
  try {
    const parsed = JSON.parse(legacy) as Partial<FolderMemory>;
    if (typeof parsed.source === 'string' && parsed.source && !read(store, KEY_SOURCE)) {
      write(store, KEY_SOURCE, parsed.source);
    }
    if (typeof parsed.output === 'string' && parsed.output && !read(store, KEY_OUTPUT)) {
      write(store, KEY_OUTPUT, parsed.output);
    }
    store.removeItem(LEGACY_KEY);
  } catch {
    // 旧记录损坏：直接丢弃，不影响新键
    try {
      store.removeItem(LEGACY_KEY);
    } catch {
      // 同上
    }
  }
}

/** 读取记忆；没有记录或数据损坏时返回空值。 */
export function loadFolderMemory(): FolderMemory {
  const store = storage();
  if (!store) return { source: '', output: '' };
  migrateLegacy(store);
  return {
    source: read(store, KEY_SOURCE),
    output: read(store, KEY_OUTPUT),
  };
}

/** 写入记忆；只写传入的字段，另一边的记录原样保留。 */
export function saveFolderMemory(patch: Partial<FolderMemory>): void {
  const store = storage();
  if (!store) return;
  if (patch.source !== undefined) write(store, KEY_SOURCE, patch.source);
  if (patch.output !== undefined) write(store, KEY_OUTPUT, patch.output);
}

/** 清空某一边的记忆；不传参数时两边都清。 */
export function clearFolderMemory(which?: 'source' | 'output'): void {
  const store = storage();
  if (!store) return;
  if (which !== 'output') write(store, KEY_SOURCE, '');
  if (which !== 'source') write(store, KEY_OUTPUT, '');
}
