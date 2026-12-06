<script setup lang="ts">
defineProps<{ title: string; note?: string }>();
</script>

<template>
  <section class="card">
    <div class="card-head">
      <h2 class="card-title">{{ title }}</h2>
      <span v-if="note || $slots.note" class="card-note">
        <slot name="note">{{ note }}</slot>
      </span>
    </div>
    <slot />
  </section>
</template>
