<script setup lang="ts">
import { computed } from 'vue'
import { motion } from 'motion-v'
import Icons from '../ui/Icons.vue'
import type { IconKind } from '../ui/Icons.vue'
import eStatusTile from './eStatusTile.vue'
import type { PluginPermission } from '../../stores/plugins'

/** `locked`: a core scope, which no card can change. `waiting`: the consent card for it is open. */
export type PermissionKeyState = PluginPermission['state'] | 'locked' | 'waiting'

const props = defineProps<{
  state: PermissionKeyState
  label: string
}>()

interface Look {
  stroke: string
  fill: string | null
  glyph: IconKind | null
  glyphColor: string
  dashed?: boolean
}

// Each state differs in fill, outline and glyph, so the keys stay apart in grayscale too.
const LOOKS: Record<PermissionKeyState, Look> = {
  granted: { stroke: 'var(--light-green)', fill: 'var(--light-green)', glyph: 'checkmark', glyphColor: 'var(--black-1)' },
  denied: { stroke: 'var(--error-highlight)', fill: 'var(--black-1)', glyph: 'crossBold', glyphColor: 'var(--error-highlight)' },
  prompt: { stroke: 'var(--canary-yellow)', fill: 'var(--black-1)', glyph: null, glyphColor: 'var(--canary-yellow)' },
  undeclared: { stroke: 'var(--base-600)', fill: null, glyph: 'warning', glyphColor: 'var(--base-600)', dashed: true },
  locked: { stroke: 'var(--black-2)', fill: 'var(--black-2)', glyph: 'lock', glyphColor: 'var(--text-muted)' },
  waiting: { stroke: 'var(--canary-yellow)', fill: 'var(--black-1)', glyph: 'spinner', glyphColor: 'var(--canary-yellow)' },
}

const look = computed(() => LOOKS[props.state])

const SPIN = { duration: 0.8, ease: 'linear' as const, repeat: Infinity }
</script>

<template>
  <eStatusTile
    :label="label"
    :stroke="look.stroke"
    :fill="look.fill"
    :glyph-color="look.glyphColor"
    :dashed="look.dashed"
  >
    <motion.span
      v-if="state === 'waiting'"
      class="mark"
      :animate="{ rotate: 360 }"
      :transition="SPIN"
    >
      <Icons kind="spinner" size="small" color="currentColor" />
    </motion.span>
    <span v-else-if="state === 'prompt'" class="block" />
    <span v-else-if="look.glyph" class="mark">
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

/* No answer yet: one upright block, the "waits for you" mark. */
.block {
  position: absolute;
  left: 3px;
  top: 3px;
  width: 6px;
  height: 6px;
  background: currentColor;
}
</style>
