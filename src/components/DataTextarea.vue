<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import type { DataMode } from '../core/bytes';
import { countHexDigitsBefore, formatHexInput, mapHexCursor } from '../core/bytes';

const props = withDefaults(
  defineProps<{
    mode: DataMode;
    placeholder?: string;
    invalid?: boolean;
    /** 随内容自动增高（用于需要查看多行内容的输入框） */
    autoGrow?: boolean;
    /** 非 autoGrow 时的固定行数 */
    rows?: number;
  }>(),
  { autoGrow: false, rows: 4 },
);

const model = defineModel<string>({ required: true });

/** 用户改动内容后触发，供需要双向同步的组件使用。 */
const emit = defineEmits<{ (e: 'change'): void }>();

const textarea = ref<HTMLTextAreaElement | null>(null);
const composing = ref(false);

/**
 * 自动增高：先把高度归零再读取 scrollHeight，否则收缩时高度不会回落。
 * `max` 由 CSS 的 max-height 控制，超过后出现滚动条。
 *
 * 用 rAF 延后一帧：在 input 事件里刚写完 value 时，浏览器可能还没完成
 * 文本重排，此时 scrollHeight 仍是旧值（HEX 模式写入格式化结果后尤其明显）。
 */
function autoResize(): void {
  const element = textarea.value;
  if (!element || !props.autoGrow) return;

  requestAnimationFrame(() => {
    const target = textarea.value;
    if (!target) return;
    target.style.height = 'auto';
    target.style.height = `${target.scrollHeight}px`;
  });
}

function applyFormatting(target: HTMLTextAreaElement): void {
  const cursor = target.selectionStart ?? target.value.length;
  const digitsBefore = countHexDigitsBefore(target.value, cursor);
  const formatted = formatHexInput(target.value);

  target.value = formatted;
  model.value = formatted;

  const position = mapHexCursor(formatted, digitsBefore);
  target.setSelectionRange(position, position);

  autoResize();
}

/**
 * 输入法组字期间不写回 model。
 * 十六进制模式会重写输入框内容以插入空格，若在组字过程中写回会打断候选串。
 */
function onInput(event: Event): void {
  const target = event.target as HTMLTextAreaElement;
  if (composing.value) return;

  if (props.mode === 'hex') {
    applyFormatting(target);
  } else {
    model.value = target.value;
    autoResize();
  }
  emit('change');
}

function onCompositionStart(): void {
  composing.value = true;
}

function onCompositionEnd(event: CompositionEvent): void {
  composing.value = false;
  const target = event.target as HTMLTextAreaElement;
  if (props.mode === 'hex') {
    applyFormatting(target);
  } else {
    model.value = target.value;
    autoResize();
  }
  emit('change');
}

// 外部改值（如「填入」按钮）或切换模式后，重新计算高度
watch(
  [model, () => props.mode, () => props.autoGrow],
  () => {
    void nextTick(autoResize);
  },
);

onMounted(() => {
  autoResize();
});
</script>

<template>
  <textarea
    ref="textarea"
    class="textarea"
    :class="{ invalid, 'auto-grow': autoGrow }"
    :value="model"
    :placeholder="placeholder"
    :rows="autoGrow ? 1 : rows"
    spellcheck="false"
    @input="onInput"
    @compositionstart="onCompositionStart"
    @compositionend="onCompositionEnd"
  />
</template>

<style scoped>
.textarea.auto-grow {
  /* 起步就比单行输入大得多，短内容也有足够的可视区域 */
  min-height: 132px;
  max-height: 300px;
  overflow-y: auto;
  resize: none;
}
</style>
