<script setup lang="ts">
import { computed, markRaw, onBeforeUnmount, onMounted, shallowReactive, shallowRef, watch } from 'vue';
import type { Component } from 'vue';
import AppSidebar from './components/AppSidebar.vue';
import AppTitlebar from './components/AppTitlebar.vue';
import { tools, useToolRoute } from './core/router';
import { useTheme } from './core/theme';
import { applyWindowTitle } from './core/window-title';

const { current, currentId, select } = useToolRoute();
const { toggle: toggleTheme } = useTheme();

/* ── 侧栏收起状态 ─────────────────────────────────── */
const SIDEBAR_KEY = 'toolbox.sidebar-collapsed';
const sidebarCollapsed = shallowRef(readSidebarState());

function readSidebarState(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

function toggleSidebar(): void {
  sidebarCollapsed.value = !sidebarCollapsed.value;
  try {
    localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed.value ? '1' : '0');
  } catch {
    /* 忽略存储失败，仅影响下次启动的记忆 */
  }
}

/* ── 工具组件懒加载 ──────────────────────────────── */
/**
 * 首次访问某工具时才加载其组件，之后常驻并用 v-show 切换。
 * 相比 KeepAlive + 异步组件，这种写法切换行为确定，且能保留各工具的输入状态。
 */
const loadedComponents = shallowReactive<Record<string, Component>>({});

watch(
  current,
  async (tool) => {
    if (!loadedComponents[tool.id]) {
      const module = await tool.load();
      loadedComponents[tool.id] = markRaw(module.default);
    }
  },
  { immediate: true },
);

// 系统标题栏固定为「应用名 + 版本号」，不随工具切换变化
void applyWindowTitle();

const currentName = computed(() => current.value.name);
const isCurrentLoaded = computed(() => Boolean(loadedComponents[currentId.value]));

/* ── 快捷键 ───────────────────────────────────────── */
function onKeydown(event: KeyboardEvent): void {
  if (!event.ctrlKey || event.altKey) return;

  if (event.shiftKey && event.key.toLowerCase() === 'l') {
    event.preventDefault();
    toggleTheme();
    return;
  }
  if (event.shiftKey) return;

  if (event.key.toLowerCase() === 'b') {
    event.preventDefault();
    toggleSidebar();
    return;
  }

  // Ctrl+1…Ctrl+9 对应前九个工具，Ctrl+0 对应第十个；第 11 个起没有数字快捷键
  const index = event.key === '0' ? 10 : Number(event.key);
  if (index >= 1 && index <= 10 && index <= tools.length) {
    event.preventDefault();
    select(tools[index - 1].id);
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="app">
    <AppTitlebar
      :tool-name="currentName"
      :sidebar-collapsed="sidebarCollapsed"
      @toggle-sidebar="toggleSidebar"
    />

    <div class="layout">
      <AppSidebar
        :tools="tools"
        :current-id="currentId"
        :collapsed="sidebarCollapsed"
        @select="select"
      />

      <main class="main">
        <div class="page">
          <p class="page-desc">{{ current.description }}</p>

          <component
            v-for="(component, id) in loadedComponents"
            :is="component"
            :key="id"
            v-show="id === currentId"
          />
          <p v-if="!isCurrentLoaded" class="loading">加载中…</p>
        </div>
      </main>
    </div>
  </div>
</template>
