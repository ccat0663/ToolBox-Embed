<script setup lang="ts">
import type { ToolDefinition } from '../core/registry';

defineProps<{
  tools: readonly ToolDefinition[];
  currentId: string;
  collapsed: boolean;
}>();

const emit = defineEmits<{ (e: 'select', id: string): void }>();

function indexLabel(index: number): string {
  return String(index + 1).padStart(2, '0');
}
</script>

<template>
  <aside v-show="!collapsed" class="sidebar">
    <nav aria-label="工具列表">
      <button
        v-for="(tool, index) in tools"
        :key="tool.id"
        type="button"
        class="nav-btn"
        :class="{ active: tool.id === currentId }"
        :aria-current="tool.id === currentId ? 'true' : 'false'"
        @click="emit('select', tool.id)"
      >
        <span class="nav-idx">{{ indexLabel(index) }}</span>
        <span>{{ tool.name }}</span>
      </button>
    </nav>
  </aside>
</template>

<style scoped>
.sidebar {
  flex: 0 0 184px;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  background: var(--panel-subtle);
  border-right: 1px solid var(--border);
}

.nav-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  margin-bottom: 1px;
  padding: 7px 9px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.nav-btn:hover {
  background: var(--hover);
}

.nav-btn.active {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.nav-idx {
  flex: 0 0 16px;
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 10.5px;
  font-weight: 400;
  color: var(--faint);
}

.nav-btn.active .nav-idx {
  color: var(--accent);
}
</style>
