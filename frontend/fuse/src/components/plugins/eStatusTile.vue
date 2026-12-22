<script setup lang="ts">
import { motion } from 'motion-v'

withDefaults(defineProps<{
  /** The state name: the tile has no text, so the tooltip and screen readers get it. */
  label: string
  stroke: string
  fill?: string | null
  glyphColor: string
  dashed?: boolean
  /** Fill and glyph invert: a plate fills the tile inside a 1.5 px gap. */
  plate?: boolean
  glow?: boolean
  /** One white flash when the tile appears, for a failure. */
  flash?: boolean
}>(), {
  fill: null,
  dashed: false,
  plate: false,
  glow: false,
  flash: false,
})

const TILE = 'M5 0H20V15L15 20H0V5Z'
// SVG strokes are centred: the outline runs 0.5 px inside the tile, so the 1 px stroke stays inside it.
const OUTLINE = 'M5.207 0.5H19.5V14.793L14.793 19.5H0.5V5.207Z'
// 2.5 px in from the tile edge: a 1.5 px gap to the outline.
const PLATE = 'M6.036 2.5H17.5V13.964L13.964 17.5H2.5V6.036Z'

const GLOW = {
  filter: [
    'drop-shadow(0px 0px 3px rgba(132, 255, 177, 0.6))',
    'drop-shadow(0px 0px 7px rgba(132, 255, 177, 0.6))',
  ],
}
const GLOW_LOOP = { duration: 0.8, ease: 'easeInOut' as const, repeat: Infinity, repeatType: 'mirror' as const }
const NO_GLOW = { filter: 'drop-shadow(0px 0px 0px rgba(132, 255, 177, 0))' }
const FLASH = { opacity: [0, 0.55, 0] }
</script>

<template>
  <span
    v-tip="label"
    class="e-status-tile"
    role="img"
    :aria-label="label"
  >
    <motion.span
      class="tile"
      :animate="glow ? GLOW : NO_GLOW"
      :transition="glow ? GLOW_LOOP : { duration: 0.2 }"
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <path v-if="fill" :d="TILE" :style="{ fill }" />
        <path
          :d="OUTLINE"
          fill="none"
          stroke-width="1"
          :stroke-dasharray="dashed ? '2 2' : undefined"
          :style="{ stroke }"
        />
        <path v-if="plate" :d="PLATE" :style="{ fill: stroke }" />
      </svg>
    </motion.span>

    <motion.span
      v-if="flash"
      class="flash"
      :initial="{ opacity: 0 }"
      :animate="FLASH"
      :transition="{ duration: 0.35, ease: 'easeOut' }"
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <path :d="TILE" fill="white" />
      </svg>
    </motion.span>

    <span class="glyph" :style="{ color: glyphColor }">
      <slot />
    </span>
    <slot name="over" />
  </span>
</template>

<style scoped>
.e-status-tile {
  position: relative;
  display: inline-block;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
}

.tile,
.flash {
  position: absolute;
  inset: 0;
  display: block;
  line-height: 0;
}

.tile svg,
.flash svg {
  display: block;
}

.glyph {
  position: absolute;
  left: 4px;
  top: 4px;
  width: 12px;
  height: 12px;
}
</style>
