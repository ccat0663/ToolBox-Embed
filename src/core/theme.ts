import { readonly, ref } from 'vue';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'toolbox.theme';

function detectInitialMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* localStorage 不可用时回退到系统偏好 */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const mode = ref<ThemeMode>(detectInitialMode());

function apply(next: ThemeMode): void {
  document.documentElement.dataset.theme = next;
}

// 模块加载时立即应用，index.html 中的内联脚本已做首屏防闪烁
apply(mode.value);

export function useTheme() {
  function set(next: ThemeMode): void {
    mode.value = next;
    apply(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* 忽略存储失败，仅影响下次启动的偏好记忆 */
    }
  }

  function toggle(): void {
    set(mode.value === 'dark' ? 'light' : 'dark');
  }

  return { mode: readonly(mode), set, toggle };
}
