<script setup lang="ts">
import { computed } from 'vue'
import { motion } from 'motion-v'
import Icons from '../ui/Icons.vue'
import type { IconKind } from '../ui/Icons.vue'
import eStatusTile from './eStatusTile.vue'
import type { OverrideKind } from '../../utils/overrideState'

const props = defineProps<{
  kind: OverrideKind
  label: string
}>()

type Motion = 'blink' | 'spin' | 'shake' | null

interface Look {
  stroke: string
  fill: string | null
  glyph: IconKind
  glyphColor: string
  motion: Motion
}

const WAIT = { stroke: 'var(--canary-yellow)', fill: 'var(--black-1)', glyphColor: 'var(--canary-yellow)' }
const DONE: Look = { stroke: 'var(--light-green)', fill: 'var(--black-1)', glyph: 'pluginOverride', glyphColor: 'var(--light-green)', motion: null }

// The glyph is the override plugin icon: the frame is the game files, the small tile is the preset. Kinds that ask
// the same of the user share a look, and the tooltip names which one it is.
const LOOKS: Record<OverrideKind, Look> = {
  none: { stroke: 'var(--base-600)', fill: 'var(--black-1)', glyph: 'overrideNone', glyphColor: 'var(--base-600)', motion: null },
  unknown: { stroke: 'var(--black-2)', fill: null, glyph: 'pluginOverride', glyphColor: 'var(--base-600)', motion: null },
  pluginOff: { stroke: 'var(--black-2)', fill: null, glyph: 'overrideOff', glyphColor: 'var(--base-600)', motion: null },
  waitGame: { ...WAIT, glyph: 'restart', motion: 'blink' },
  removeWait: { ...WAIT, glyph: 'restart', motion: 'blink' },
  applying: { ...WAIT, glyph: 'spinner', motion: 'spin' },
  removing: { ...WAIT, glyph: 'spinner', motion: 'spin' },
  applied: DONE,
  inGame: DONE,
  outdated: { stroke: 'var(--error-base)', fill: 'var(--black-1)', glyph: 'warning', glyphColor: 'var(--error-base)', motion: null },
  failed: { stroke: 'var(--error-base)', fill: 'var(--error-base)', glyph: 'crossBold', glyphColor: 'var(--black-1)', motion: 'shake' },
}

const look = computed(() => LOOKS[props.kind])

const ANIMATE: Record<Exclude<Motion, null>, Record<string, number | number[]>> = {
  blink: { opacity: [1, 0.25] },
  spin: { rotate: 360 },
  shake: { x: [0, -2, 2, -1.5, 1, 0] },
}
const TRANSITION = {
  blink: { duration: 0.8, ease: 'easeInOut' as const, repeat: Infinity, repeatType: 'mirror' as const },
  spin: { duration: 0.8, ease: 'linear' as const, repeat: Infinity },
  shake: { duration: 0.28, ease: 'linear' as const },
}
</script>

<template>
  <eStatusTile
    :label="label"
    :stroke="look.stroke"
    :fill="look.fill"
    :glyph-color="look.glyphColor"
    :flash="kind === 'failed'"
  >
    <motion.span
      v-if="look.motion"
      :key="kind"
      class="mark"
      :animate="ANIMATE[look.motion]"
      :transition="TRANSITION[look.motion]"
    >
      <Icons :kind="look.glyph" size="small" color="currentColor" />
    </motion.span>
    <span v-else class="mark">
      <Icons :kind="look.glyph" size="small" color="currentColor" />
    </span>
  </eStatusTile>
</template>

<style scoped>
.mark {
  display: block;
  width: 12px;
  height: 12px;
  line-height: 0;
}
</style>
