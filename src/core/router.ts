import { computed, readonly, ref } from 'vue';
import { defaultTool, findTool, tools } from './registry';

export { tools };

const currentId = ref<string>(normalizeId(window.location.hash));

function normalizeId(hash: string): string {
  const raw = hash.replace(/^#\/?/, '').trim();
  return findTool(raw)?.id ?? defaultTool.id;
}

function syncFromHash(): void {
  currentId.value = normalizeId(window.location.hash);
}

let initialized = false;

/** 在应用启动时调用一次，绑定 hash 路由监听并修正非法地址。 */
export function initToolRouter(): void {
  if (initialized) return;
  initialized = true;

  window.addEventListener('hashchange', syncFromHash);

  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  if (raw !== currentId.value) {
    window.location.replace('#/' + currentId.value);
  }
}

export function useToolRoute() {
  const current = computed(() => findTool(currentId.value) ?? defaultTool);

  function select(id: string): void {
    const tool = findTool(id);
    if (!tool || tool.id === currentId.value) return;
    window.location.hash = '#/' + tool.id;
  }

  return {
    tools,
    current,
    currentId: readonly(currentId),
    select,
  };
}
