<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import CopyButton from '../../components/CopyButton.vue';
import ToolCard from '../../components/ToolCard.vue';
import {
  OFFSET_GROUPS,
  formatClockDateAt,
  formatClockTimeAt,
  formatLocal,
  formatOffset,
  formatUtc,
  localOffsetMinutes,
  localOffsetOption,
  offsetWallTimeToDate,
  timestampToDate,
  toOffsetInputValue,
  type TimestampUnit,
} from './timestamp';

const TS_OFFSET_KEY = 'toolbox.timestamp.ts-offset';
const DT_OFFSET_KEY = 'toolbox.timestamp.dt-offset';

/** 读取上次选择的偏移；越界或非法值回退到本机偏移。 */
function readInitialOffset(key: string): number {
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) {
      const parsed = Number(saved);
      if (Number.isFinite(parsed) && parsed >= -12 * 60 && parsed <= 14 * 60) return parsed;
    }
  } catch {
    /* localStorage 不可用时直接用本机偏移 */
  }
  return localOffsetOption().minutes;
}

const now = ref(new Date());

/* ── 当前时间：固定用本机时区，不随时区选择变化 ──────── */
const localOffset = computed(() => localOffsetMinutes(now.value));
const localZoneText = computed(() => `本地时区 ${formatOffset(localOffset.value)}`);

const clockTime = computed(() => formatClockTimeAt(now.value, localOffset.value));
const clockDate = computed(() => formatClockDateAt(now.value, localOffset.value));

const nowSeconds = computed(() => String(Math.floor(now.value.getTime() / 1000)));
const nowMillis = computed(() => String(now.value.getTime()));
const nowLocal = computed(() => formatLocal(now.value));
const nowUtc = computed(() => formatUtc(now.value));

/* ── 时间戳 → 时间：独立偏移 ──────────────────────────── */
const unit = ref<TimestampUnit>('s');
const tsOffset = ref<number>(readInitialOffset(TS_OFFSET_KEY));
const tsInput = ref(String(Math.floor(Date.now() / 1000)));

const tsResult = computed(() => timestampToDate(tsInput.value, unit.value, tsOffset.value));
const tsOffsetLabel = computed(() =>
  tsOffset.value === 0 ? 'UTC' : formatOffset(tsOffset.value),
);

/* ── 时间 → 时间戳：独立偏移 ──────────────────────────── */
const dtOffset = ref<number>(readInitialOffset(DT_OFFSET_KEY));
const dtInput = ref(toOffsetInputValue(new Date(), dtOffset.value));

const dtResult = computed(() => offsetWallTimeToDate(dtInput.value, dtOffset.value));
const dtOffsetLabel = computed(() =>
  dtOffset.value === 0 ? 'UTC' : formatOffset(dtOffset.value),
);

let timer: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  timer = setInterval(() => {
    now.value = new Date();
  }, 1000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

watch(tsOffset, (value) => {
  try {
    localStorage.setItem(TS_OFFSET_KEY, String(value));
  } catch {
    /* 忽略存储失败 */
  }
});

watch(dtOffset, (value) => {
  try {
    localStorage.setItem(DT_OFFSET_KEY, String(value));
  } catch {
    /* 忽略存储失败 */
  }
});

function setNow(): void {
  const current = Date.now();
  tsInput.value = unit.value === 's' ? String(Math.floor(current / 1000)) : String(current);
}

function onUnitChange(): void {
  const numeric = Number(tsInput.value.trim());
  if (Number.isSafeInteger(numeric) && tsInput.value.trim() !== '') {
    tsInput.value =
      unit.value === 's' ? String(Math.floor(numeric / 1000)) : String(numeric * 1000);
  }
}

function resetDateToNow(): void {
  dtInput.value = toOffsetInputValue(new Date(), dtOffset.value);
}
</script>

<template>
  <div>
    <ToolCard title="当前时间" :note="localZoneText">
      <div class="clock-line">
        <span class="clock-time">{{ clockTime }}</span>
        <span class="clock-date">{{ clockDate }}</span>
      </div>
      <div class="rows">
        <div class="row">
          <span class="row-label">当前时间戳</span>
          <span class="row-value">{{ nowSeconds }}</span>
          <CopyButton :text="nowSeconds" />
        </div>
        <div class="row">
          <span class="row-label">本地时间</span>
          <span class="row-value wrap">{{ nowLocal }}</span>
          <CopyButton :text="nowLocal" />
        </div>
        <div class="row">
          <span class="row-label">UTC</span>
          <span class="row-value wrap">{{ nowUtc }}</span>
          <CopyButton :text="nowUtc" />
        </div>
        <div class="row">
          <span class="row-label">Unix 毫秒</span>
          <span class="row-value">{{ nowMillis }}</span>
          <CopyButton :text="nowMillis" />
        </div>
      </div>
    </ToolCard>

    <ToolCard title="时间戳 → 时间">
      <div class="field">
        <label class="field-label" for="ts-input">时间戳</label>
        <div class="input-row">
          <select v-model.number="tsOffset" class="select offset-select" aria-label="时区偏移">
            <optgroup v-for="group in OFFSET_GROUPS" :key="group.label" :label="group.label">
              <option v-for="item in group.options" :key="item.minutes" :value="item.minutes">
                {{ item.label }}
              </option>
            </optgroup>
          </select>
          <select v-model="unit" class="select unit-select" aria-label="时间戳单位" @change="onUnitChange">
            <option value="s">秒</option>
            <option value="ms">毫秒</option>
          </select>
          <input
            id="ts-input"
            v-model="tsInput"
            class="input"
            :class="{ invalid: tsResult.error }"
            inputmode="numeric"
            spellcheck="false"
            autocomplete="off"
          />
          <button class="btn" type="button" @click="setNow">现在</button>
        </div>
        <p v-if="tsResult.error" class="error">{{ tsResult.error }}</p>
      </div>

      <div class="rows">
        <div class="row">
          <span class="row-label">{{ tsOffsetLabel }}</span>
          <span class="row-value wrap">{{ tsResult.zoned ?? '—' }}</span>
          <CopyButton :text="tsResult.zoned" />
        </div>
        <div v-if="tsOffset !== 0" class="row">
          <span class="row-label">UTC</span>
          <span class="row-value wrap">{{ tsResult.utc ?? '—' }}</span>
          <CopyButton :text="tsResult.utc" />
        </div>
      </div>
    </ToolCard>

    <ToolCard title="时间 → 时间戳">
      <div class="field">
        <label class="field-label" for="dt-input">日期时间</label>
        <div class="input-row">
          <select v-model.number="dtOffset" class="select offset-select" aria-label="时区偏移">
            <optgroup v-for="group in OFFSET_GROUPS" :key="group.label" :label="group.label">
              <option v-for="item in group.options" :key="item.minutes" :value="item.minutes">
                {{ item.label }}
              </option>
            </optgroup>
          </select>
          <input id="dt-input" v-model="dtInput" class="input" type="datetime-local" step="1" />
          <button class="btn" type="button" @click="resetDateToNow">现在</button>
        </div>
        <p v-if="dtResult.error" class="error">{{ dtResult.error }}</p>
      </div>

      <div class="rows">
        <div class="row">
          <span class="row-label">Unix 秒</span>
          <span class="row-value">{{ dtResult.date ? Math.floor(dtResult.date.getTime() / 1000) : '—' }}</span>
          <CopyButton :text="dtResult.date ? Math.floor(dtResult.date.getTime() / 1000) : undefined" />
        </div>
        <div class="row">
          <span class="row-label">Unix 毫秒</span>
          <span class="row-value">{{ dtResult.date?.getTime() ?? '—' }}</span>
          <CopyButton :text="dtResult.date?.getTime()" />
        </div>
      </div>
      <p class="hint">按 {{ dtOffsetLabel }} 解释上面的日期时间。</p>
    </ToolCard>
  </div>
</template>

<style scoped>
.clock-line {
  display: flex;
  align-items: baseline;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.clock-time {
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
  font-size: 24px;
  line-height: 1.1;
}

.clock-date {
  font-size: 12.5px;
  color: var(--muted);
}

.offset-select {
  flex: 0 0 132px;
  font-family: Consolas, 'Cascadia Mono', 'Courier New', monospace;
}

.unit-select {
  flex: 0 0 84px;
}
</style>
