<script setup lang="ts">
import { computed, useId } from "vue";
import { useI18n } from "./i18n.mjs";

const props = withDefaults(defineProps<{ outcomes: string[]; longest: number | null; length?: number }>(), {
  length: 75,
});

const { t, n } = useI18n();

const GLYPH = "M42 0H23.9249L0.105143 23.9744L0 36H18.0273L41.9809 11.9776L42 0Z";
const GLYPH_W = 42;
const GLYPH_H = 36;
/** Hatch period and line width, in glyph units. The strip scales down to fit, so these scale with it. */
const HATCH_GAP = 7;
const HATCH_LINE = 2.5;

const uid = useId();  
const hatchId = `${uid}-hatch`;
// The abandoned outline clips to its own glyph, so the stroke draws inside it and never over the next glyph.
const clipId = `${uid}-clip`;

const shown = computed(() => props.outcomes.slice(-props.length));
const width = computed(() => shown.value.length * GLYPH_W);

function tone(outcome: string): string {
  if (outcome === "win") return "win";
  if (outcome === "loss") return "loss";
  if (outcome === "abandoned") return "abandoned";
  return "even";
}
</script>

<template>
  <div class="streak">
    <svg class="strip" :width="width" :height="GLYPH_H" :viewBox="`0 0 ${width} ${GLYPH_H}`" aria-hidden="true">
      <defs>
        <clipPath :id="clipId">
          <path :d="GLYPH" />
        </clipPath>
        <pattern
          :id="hatchId"
          patternUnits="userSpaceOnUse"
          :width="HATCH_GAP"
          :height="HATCH_GAP"
          patternTransform="rotate(60)"
        >
          <rect class="hatch" :width="HATCH_LINE" :height="HATCH_GAP" />
        </pattern>
      </defs>
      <path
        v-for="(outcome, i) in shown"
        :key="i"
        :class="tone(outcome)"
        :d="GLYPH"
        :transform="`translate(${i * GLYPH_W} 0)`"
        :fill="outcome === 'abandoned' ? `url(#${hatchId})` : undefined"
        :clip-path="outcome === 'abandoned' ? `url(#${clipId})` : undefined"
      />
    </svg>
    <span class="label">{{ t("overview.longestWinStreak", { count: n(longest, { maximumFractionDigits: 0 }) }) }}</span>
  </div>
</template>

<style scoped>
.streak {
  flex: none;
  max-width: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  padding: var(--space-1) var(--space-2);
}

.strip {
  display: block;
  flex: none;
  max-width: 100%;
  height: auto;
}

.win {
  fill: var(--accent-200);
}

.loss {
  fill: var(--error-base);
}

.abandoned {
  stroke: var(--error-base);
  stroke-width: 2px;
  vector-effect: non-scaling-stroke;
}

.hatch {
  fill: var(--error-base);
}

.even {
  fill: var(--base-600);
}

.label {
  font-family: var(--font-primary);
  font-size: var(--main-font-size-3);
  font-weight: var(--font-weight-3);
  line-height: normal;
  color: var(--text-muted);
  text-transform: uppercase;
  white-space: nowrap;
}
</style>
