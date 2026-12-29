<script setup lang="ts">
import { computed } from "vue";
import { motion } from "motion-v";
import "fuse_ui/ui/tokens.css";
import { useHealthMotion } from "./ui/healthMotion.mjs";
import { BLINK, STEADY, isLow } from "./ui/lowHealth.mjs";

const props = defineProps<{ health: number; side: "ally" | "enemy"; dead?: boolean }>();

const level = computed(() => (props.dead ? 0 : Math.min(100, Math.max(0, props.health))));
const low = computed(() => isLow(level.value));
const { lossEnd, biteEnd, sweep } = useHealthMotion(level);
const sweepStyle = computed(() =>
  sweep.value ? { width: `${sweep.value.size}cqw`, transform: `translateX(${sweep.value.start}cqw)` } : undefined,
);
</script>

<template>
  <div class="ehp" :class="[side, { empty: level === 0, low }]">
    <span v-if="lossEnd > level" class="ehp-loss" :style="{ left: level + '%', width: lossEnd - level + '%' }" />
    <span v-if="biteEnd > level" class="ehp-bite" :style="{ left: level + '%', width: biteEnd - level + '%' }" />
    <motion.div class="ehp-blink" v-bind="low ? BLINK : STEADY">
      <span class="ehp-fill" :style="{ width: level + '%' }">
        <span v-if="sweep" class="ehp-sweep" :style="sweepStyle" />
      </span>
    </motion.div>
  </div>
</template>

<style scoped>
.ehp {
  position: relative;
  width: 100%;
  height: 100%;
  container-type: size;
  background: var(--black-1-a);
  /* A border under 1px rounds up to a full pixel, so the hairline is a faint 1px line instead. */
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--hp) 25%, transparent);
  --hp: var(--woth-ally);
}
.ehp.enemy {
  --hp: var(--woth-enemy);
}
.ehp-loss,
.ehp-bite,
.ehp-fill,
.ehp-sweep {
  position: absolute;
  top: 0;
  bottom: 0;
}
.ehp-fill,
.ehp-sweep {
  left: 0;
}
.ehp-blink {
  position: absolute;
  inset: 0;
}
.ehp-loss {
  background: color-mix(in srgb, var(--hp) 50%, transparent);
}
.ehp-bite {
  background: #fff;
}
/* The glow radii follow the bar height, so that the white does not cover the team colour on a short bar. */
.ehp-fill {
  min-width: 3px;
  overflow: hidden;
  background: color-mix(in srgb, var(--hp) 50%, transparent);
  box-shadow: inset 0 0 18.75cqh #fff;
  transition: width 0.2s;
}
.ehp-fill::before {
  content: "";
  position: absolute;
  inset: 1px;
  background: var(--hp);
  box-shadow: inset 0 0 25cqh #fff;
}
/* No glow on the hatch, because the white would fill the gaps between the stripes. */
.ehp.low .ehp-fill {
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--hp);
}
.ehp.low .ehp-fill::before {
  background: repeating-linear-gradient(135deg, var(--hp) 0 2px, transparent 2px 4px);
  box-shadow: none;
}
.ehp-sweep {
  background: #fff;
  box-shadow: 0 0 50cqh #fff;
}
.ehp.empty .ehp-fill {
  min-width: 0;
  box-shadow: none;
}
.ehp.empty .ehp-fill::before {
  display: none;
}
</style>
