<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from "vue";
import { animate, motion, useMotionValue, useTransform, type ValueAnimationTransition } from "motion-v";
import { Dynamics } from "fuse_ui/ui/dynamics.mjs";
import eDigits from "./eDigits.vue";
import { BEAT_S, TILES, beatAt, beatOf, clockStage, formatTime } from "./ui/clock.mjs";
import { cutBox } from "./ui/shapes.mjs";

const props = defineProps<{
  seconds: number | null;
  overtime: { left: number | null; total: number } | null;
}>();

const stage = computed(() => clockStage(props.seconds, props.overtime));
const isOvertime = computed(() => !!props.overtime);
const left = computed(() => (props.overtime ? props.overtime.left : props.seconds));
const digits = computed(() => {
  if (!props.overtime) return formatTime(props.seconds);
  return props.overtime.left == null ? "" : String(props.overtime.left);
});

const size = reactive({ ...TILES[stage.value] });
let resizing: { stop(): void } | undefined;
watch(stage, (now, before) => {
  resizing?.stop();
  const from = { ...size };
  const to = TILES[now];
  const motionOf = to.w > TILES[before].w ? Dynamics.bouncy : Dynamics.smooth;
  resizing = animate(0, 1, {
    ...(motionOf as ValueAnimationTransition<number>),
    onUpdate: (t) => {
      for (const key of ["w", "h", "cut", "font"] as const) size[key] = from[key] + (to[key] - from[key]) * t;
    },
  });
});

const box = computed(() => ({ width: `calc(var(--u) * ${size.w})`, height: `calc(var(--u) * ${size.h})` }));
const viewBox = computed(() => `0 0 ${size.w} ${size.h}`);
const outline = computed(() => cutBox(size.w, size.h, size.cut));

const FRAME_W = 1.2;
const frame = computed(() => cutBox(size.w - FRAME_W, size.h - FRAME_W, size.cut));

const LABEL_SIZE = 5.8;
const labelY = computed(() => (digits.value ? 5.15 : size.h / 2) + 0.35 * LABEL_SIZE);
const digitsY = computed(() => (isOvertime.value ? 19.75 : size.h / 2));

// The beat starts with a new second of the game and not from a timer, so it stops when the clock of the game stops.
const sinceBeat = useMotionValue(BEAT_S);
let beating: { stop(): void } | undefined;
const look = useTransform(sinceBeat, (t: number) => beatAt(t, beatOf(stage.value, left.value)));
const pulse = useTransform(look, (now) => now.tile);
const rings = [0, 1].map((i) => ({
  scale: useTransform(look, (now) => now.rings[i]?.scale ?? 1),
  opacity: useTransform(look, (now) => now.rings[i]?.opacity ?? 0),
}));
watch([left, stage], () => {
  beating?.stop();
  if (!beatOf(stage.value, left.value).beats) return sinceBeat.set(BEAT_S);
  beating = animate(sinceBeat, [0, BEAT_S], { duration: BEAT_S, ease: "linear" });
});

const BLINK = { duration: 0.8, ease: "easeInOut", repeat: Infinity } as const;

onBeforeUnmount(() => {
  resizing?.stop();
  beating?.stop();
});
</script>

<template>
  <div class="clock" :class="stage" :style="box">
    <svg class="clock-rings" :viewBox="viewBox">
      <motion.g v-for="(ring, i) in rings" :key="i" :style="{ scale: ring.scale, opacity: ring.opacity }">
        <path class="clock-ring clock-ring--edge" :d="outline" />
        <path class="clock-ring" :d="outline" />
      </motion.g>
    </svg>
    <motion.div class="clock-face" :style="{ scale: pulse }">
      <svg class="clock-svg" :viewBox="viewBox">
        <path class="clock-tile" :d="outline" />
        <motion.g
          class="clock-ink"
          :animate="{ opacity: stage === 'hold' ? [1, 0.25, 1] : 1 }"
          :transition="stage === 'hold' ? BLINK : Dynamics.quick"
        >
          <path
            v-if="stage === 'hold'"
            class="clock-frame"
            :d="frame"
            :transform="`translate(${FRAME_W / 2} ${FRAME_W / 2})`"
            :stroke-width="FRAME_W"
          />
          <text v-if="isOvertime" class="clock-label" :x="size.w / 2" :y="labelY" :font-size="LABEL_SIZE">OVERTIME</text>
          <eDigits
            :text="digits"
            :size="size.font"
            :x="size.w / 2"
            :y="digitsY"
            :weight="stage === 'normal' ? 500 : 700"
            :drop="stage !== 'normal'"
          />
        </motion.g>
      </svg>
    </motion.div>
  </div>
</template>

<style scoped>
.clock {
  --tile: var(--mph-light);
  --ink: var(--mph-ink);
  --ring: var(--mph-light);
  --edge: 2.4px;

  position: relative;
  flex: none;
}
.clock.normal {
  --tile: var(--mph-plate);
  --ink: var(--mph-light);
  --edge: 0;
}
.clock.critical,
.clock.overtime {
  --tile: var(--mph-time);
  --ring: var(--mph-time);
}
.clock.hold {
  --tile: var(--mph-ink);
  --ink: var(--mph-time);
}
.clock-svg,
.clock-rings {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
/* The rings open behind the bars and the round plates, so they never cross a score. */
.clock-rings {
  position: absolute;
  inset: 0;
  z-index: 0;
}
.clock-face {
  position: absolute;
  inset: 0;
  z-index: 3;
}
/* The fill covers the inner half of the edge. */
.clock-tile {
  fill: var(--tile);
  stroke: var(--mph-ink);
  stroke-width: var(--edge);
  paint-order: stroke;
  transition: fill 0.15s;
}
.clock-ink {
  fill: var(--ink);
}
.clock-frame {
  fill: none;
  stroke: var(--ink);
}
.clock-label {
  font-family: var(--mph-display);
  font-weight: 700;
  text-anchor: middle;
}
.clock-ring {
  fill: none;
  stroke: var(--ring);
  stroke-width: calc(var(--u) * 1.5);
  vector-effect: non-scaling-stroke;
}
.clock-ring--edge {
  stroke: var(--mph-ink);
  stroke-width: calc(var(--u) * 2.7);
  stroke-opacity: 0.6;
}
</style>
