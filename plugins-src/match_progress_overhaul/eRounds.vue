<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from "vue";
import { animate, motion, useMotionValue, type ValueAnimationTransition } from "motion-v";
import { Dynamics } from "fuse_ui/ui/dynamics.mjs";
import { cutBox, textOn } from "./ui/shapes.mjs";

const props = defineProps<{
  wins: number;
  rivalWins: number;
  /** Rounds that win the match, or null when the game does not give it. */
  target: number | null;
  /** "#RRGGBB" */
  color: string;
}>();

const W = 25;
const H = 24.2;
const CUT = 2.6;
const FRAME_W = 1;
const TILE = cutBox(W, H, CUT);
const FRAME = cutBox(W - FRAME_W, H - FRAME_W, CUT);

const solid = computed(() => props.wins > 0 && props.wins >= props.rivalWins);
const tone = computed(() => (solid.value ? textOn(props.color) : props.color));

const PIPS = { x: 4, y: 18.1, w: 17, h: 2.6, gap: 2, max: 5 };
const pips = computed(() => {
  const n = props.target ?? 0;
  if (n < 1 || n > PIPS.max) return [];
  const w = (PIPS.w - PIPS.gap * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => ({ x: PIPS.x + i * (w + PIPS.gap), w, won: i < props.wins }));
});

const DIGIT = { size: 17, baseline: 0.35 };
const digitY = computed(() => (pips.value.length ? 10.1 : H / 2) + DIGIT.baseline * DIGIT.size);

const pop = useMotionValue(1);
let popping: { stop(): void } | undefined;
watch(
  () => props.wins,
  (now, before) => {
    if (now <= before) return;
    popping?.stop();
    popping = animate(pop, [1.45, 1], Dynamics.bouncy as ValueAnimationTransition<number>);
  },
);
onBeforeUnmount(() => popping?.stop());
</script>

<template>
  <motion.div class="rounds" :style="{ scale: pop }">
    <svg class="rounds-svg" :viewBox="`0 0 ${W} ${H}`" :style="{ color: tone }">
      <path class="rounds-plate" :d="TILE" />
      <path class="rounds-tile" :d="TILE" :fill="color" :opacity="solid ? 1 : 0" />
      <path
        :d="FRAME"
        :transform="`translate(${FRAME_W / 2} ${FRAME_W / 2})`"
        fill="none"
        :stroke="color"
        :stroke-width="FRAME_W"
      />
      <text class="rounds-digit" :x="W / 2" :y="digitY" :font-size="DIGIT.size">{{ wins }}</text>
      <rect
        v-for="(pip, i) in pips"
        :key="i"
        class="rounds-pip"
        :x="pip.x"
        :y="PIPS.y"
        :width="pip.w"
        :height="PIPS.h"
        :opacity="pip.won ? 1 : 0.32"
      />
    </svg>
  </motion.div>
</template>

<style scoped>
/* Above the bars, because the flames of a bar reach over its ends. */
.rounds {
  position: relative;
  z-index: 2;
  flex: none;
  width: calc(var(--u) * 25);
  height: calc(var(--u) * 24.2);
}
.rounds-svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.rounds-plate {
  fill: var(--mph-plate);
}
.rounds-tile {
  transition: opacity 0.2s;
}
.rounds-digit {
  fill: currentcolor;
  font-family: var(--mph-display);
  font-weight: 700;
  text-anchor: middle;
}
.rounds-pip {
  fill: currentcolor;
  transition: opacity 0.2s;
}
</style>
