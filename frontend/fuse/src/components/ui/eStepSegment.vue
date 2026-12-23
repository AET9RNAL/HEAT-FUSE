<script lang="ts">
export type StepState = 'next' | 'active' | 'done'
</script>

<script setup lang="ts">
import Icons from './Icons.vue'

defineProps<{
  index: string
  label: string
  state: StepState
}>()
</script>

<template>
  <div class="e-step" :class="`e-step--${state}`">
    <Icons v-if="state === 'done'" kind="checkmark" size="small" color="#84ffb1" />
    <span v-else class="step-index">{{ index }}</span>
    <span class="step-label">{{ label }}</span>
  </div>
</template>

<style scoped>
.e-step {
  position: relative;
  box-sizing: border-box;
  flex: 1 1 0;
  min-width: 0;
  height: 24px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 10px;
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  line-height: 16px;
  text-transform: uppercase;
  white-space: nowrap;
  color: var(--text-muted);
  background: var(--black-1);
  border: 1px solid var(--base-600);
  corner-shape: bevel;
  border-radius: 6px 0 6px 0;
  user-select: none;
  -webkit-user-select: none;
}

.e-step > * {
  position: relative;
  z-index: 1;
  flex-shrink: 0;
}

.step-label {
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* A later step stays readable, because the row must show the launch step before the user acts. */
.e-step--next {
  opacity: 0.8;
}

.e-step--active {
  color: var(--black-1);
  border-color: #84ffb1;
  filter: drop-shadow(0 0 4px rgba(132, 255, 177, 0.35));
}

/* The plate sits 1.5 px inside the stroke, the same gap as the active status tile. */
.e-step--active::before {
  content: '';
  position: absolute;
  inset: 1.5px;
  background: #84ffb1;
  corner-shape: bevel;
  border-radius: 4.5px 0 4.5px 0;
}

.e-step--done {
  border-color: #84ffb1;
}

.e-step--done .step-label {
  color: var(--text-main);
}
</style>
