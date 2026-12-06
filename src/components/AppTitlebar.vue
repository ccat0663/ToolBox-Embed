<script setup lang="ts">
import { useTheme } from '../core/theme';

defineProps<{ toolName: string; sidebarCollapsed: boolean }>();
const emit = defineEmits<{ (e: 'toggle-sidebar'): void }>();

const { mode, toggle } = useTheme();
</script>

<template>
  <header class="titlebar">
    <button
      class="icon-btn"
      type="button"
      :aria-label="sidebarCollapsed ? '展开侧栏' : '收起侧栏'"
      :title="(sidebarCollapsed ? '展开侧栏' : '收起侧栏') + ' (Ctrl+B)'"
      @click="emit('toggle-sidebar')"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M4 6h16M4 12h16M4 18h16" />
      </svg>
    </button>

    <span class="titlebar-tool">{{ toolName }}</span>

    <button
      class="icon-btn theme-btn"
      type="button"
      :aria-label="mode === 'dark' ? '切换到亮色主题' : '切换到暗色主题'"
      :title="mode === 'dark' ? '切换到亮色主题 (Ctrl+Shift+L)' : '切换到暗色主题 (Ctrl+Shift+L)'"
      @click="toggle"
    >
      <svg v-if="mode === 'dark'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
        <circle cx="12" cy="12" r="4.2" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
      </svg>
      <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path d="M20 14.5A8.2 8.2 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
      </svg>
    </button>
  </header>
</template>

<style scoped>
.titlebar {
  flex: 0 0 44px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 12px;
  background: var(--panel);
  border-bottom: 1px solid var(--border);
}

.titlebar-tool {
  /* 与原来品牌名的字号字重保持一致，只是内容换成了当前工具 */
  font-size: 13px;
  font-weight: 600;
  color: var(--text-strong);
}

.icon-btn {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--hover);
  border-color: var(--border);
  color: var(--text);
}

.icon-btn svg {
  width: 15px;
  height: 15px;
  display: block;
}

.theme-btn {
  margin-left: auto;
  flex: 0 0 auto;
}
</style>
