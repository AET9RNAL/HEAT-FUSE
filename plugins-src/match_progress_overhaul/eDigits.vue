<script setup lang="ts">
import { computed } from "vue";
import { motion } from "motion-v";
import { Dynamics } from "fuse_ui/ui/dynamics.mjs";

const props = defineProps<{
  text: string;
  size: number;
  /** The center of the text. */
  x: number;
  y: number;
  weight: 500 | 700;
  /** A new digit drops into its place. */
  drop: boolean;
}>();

// The tabular digits of the font share one width, but its tabular colon is as wide as a digit.
const DIGIT_W = 0.79;
const OTHER_W: Record<string, number> = { ":": 0.34, "-": 0.52 };
/** From the center of a digit to its baseline. */
const BASELINE = 0.35;

const digits = computed(() => {
  const chars = [...props.text];
  const widths = chars.map((char) => (OTHER_W[char] ?? DIGIT_W) * props.size);
  let x = props.x - widths.reduce((sum, w) => sum + w, 0) / 2;
  return chars.map((char, i) => {
    const w = widths[i] ?? 0;
    x += w;
    return { char, x: x - w / 2, key: `${chars.length - i}${char}` };
  });
});
const from = computed(() => (props.drop ? { opacity: 0, y: -0.3 * props.size } : false));
</script>

<template>
  <motion.g
    v-for="d in digits"
    :key="d.key"
    :initial="from"
    :animate="{ opacity: 1, y: 0 }"
    :transition="Dynamics.quick"
  >
    <text
      class="digit"
      :x="d.x"
      :y="y + BASELINE * size"
      :font-size="size"
      :font-weight="weight"
    >{{ d.char }}</text>
  </motion.g>
</template>

<style scoped>
.digit {
  font-family: var(--mph-display);
  font-variant-numeric: tabular-nums;
  text-anchor: middle;
}
</style>
