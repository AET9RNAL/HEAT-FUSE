<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import { animate, motion, useMotionValue, useTransform } from "motion-v";
import { Dynamics } from "fuse_ui/ui/dynamics.mjs";
import { burningPoint, fusePath } from "./ui/fuse.mjs";

const props = defineProps<{
  side: "ally" | "enemy";
  /** Seconds. */
  left: number;
  total: number;
  /** Distance from the outer end of the bar to the clock. */
  reach: number;
}>();

const path = computed(() => fusePath(props.reach));

const lit = useMotionValue(0);
const dash = useTransform(lit, (part: number) => `${part} 1`);
const fireX = useTransform(lit, (part: number) => burningPoint(props.reach, part)[0]);
const fireY = useTransform(lit, (part: number) => burningPoint(props.reach, part)[1]);

let burning: { stop(): void } | undefined;
/** The game gives whole seconds, so the fire moves to the place of the next second while this one passes. */
function burn(duration: number): void {
  burning = animate(lit, Math.max(0, props.left - 1) / props.total, { duration, ease: "linear" });
}
onMounted(() => {
  const { duration, ease } = Dynamics.circOut;
  burning = animate(lit, props.left / props.total, { duration, ease, onComplete: () => burn(1 - duration) });
});
watch(
  () => props.left,
  () => {
    burning?.stop();
    burn(1);
  },
);
onBeforeUnmount(() => burning?.stop());

const FLICKER = { duration: 0.32, ease: "easeInOut", repeat: Infinity } as const;
const SPARKS = [
  { size: 1.9, x: -13, y: -4.5, duration: 0.55, delay: 0, light: false },
  { size: 1.5, x: -17, y: 3, duration: 0.7, delay: 0.18, light: true },
  { size: 1.2, x: -21, y: -1, duration: 0.62, delay: 0.34, light: false },
  { size: 1.2, x: -9, y: 6, duration: 0.48, delay: 0.27, light: false },
];
const square = (size: number): string => `M${-size / 2} ${-size / 2}h${size}v${size}h${-size}Z`;
</script>

<template>
  <svg
    class="fuse"
    :class="side"
    :viewBox="`0 0 ${reach} 32`"
    :style="{ '--fuse-w': `calc(var(--u) * ${reach})` }"
  >
    <path class="fuse-track" :d="path" />
    <motion.g :style="{ strokeDasharray: dash }">
      <path class="fuse-line" :d="path" pathLength="1" />
    </motion.g>
    <motion.g v-if="left > 0" :style="{ x: fireX, y: fireY }">
      <motion.path
        v-for="(spark, i) in SPARKS"
        :key="i"
        class="fuse-spark"
        :class="{ light: spark.light }"
        :d="square(spark.size)"
        :animate="{ x: [0, spark.x], y: [0, spark.y], opacity: [1, 0] }"
        :transition="{ duration: spark.duration, delay: spark.delay, ease: 'easeOut', repeat: Infinity }"
      />
      <motion.path
        class="fuse-fire"
        d="M-1.8 -3.8h3.6v7.6h-3.6Z"
        :animate="{ scaleY: [1, 0.72, 1.12, 0.86, 1] }"
        :transition="FLICKER"
      />
    </motion.g>
  </svg>
</template>

<style scoped>
/* The negative margin lets the bar use the same place, so the fuse moves with the bar and does not change the row. */
.fuse {
  --back: calc(var(--fuse-w) * -1 - var(--u) * 2.4);

  position: relative;
  z-index: 2;
  flex: none;
  align-self: flex-start;
  width: var(--fuse-w);
  height: calc(var(--u) * 32);
  margin-top: calc(var(--u) * 6);
  overflow: visible;
  pointer-events: none;
}
.fuse.ally {
  margin-right: var(--back);
}
.fuse.enemy {
  margin-left: var(--back);
  transform: scaleX(-1);
}
.fuse-track,
.fuse-line {
  fill: none;
  stroke-width: 3.2px;
}
.fuse-track {
  stroke: var(--mph-plate);
}
.fuse-line {
  stroke: var(--mph-time);
}
.fuse-fire {
  fill: var(--mph-light);
  filter: drop-shadow(0 0 3.5px var(--mph-time));
}
.fuse-spark {
  fill: var(--mph-time);
}
.fuse-spark.light {
  fill: var(--mph-light);
}
</style>
