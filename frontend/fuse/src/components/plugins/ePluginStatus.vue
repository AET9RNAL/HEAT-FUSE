<script setup lang="ts">
import { computed } from 'vue'
import { motion } from 'motion-v'
import Icons from '../ui/Icons.vue'
import type { IconKind } from '../ui/Icons.vue'
import eStatusTile from './eStatusTile.vue'
import type { PluginStatus } from '../../stores/plugins'

const props = defineProps<{
  status: PluginStatus
  label: string
}>()

interface Look {
  stroke: string
  fill: string | null
  glyph: IconKind | null
  glyphColor: string
  dashed?: boolean
}

const LOOKS: Record<PluginStatus, Look> = {
  pending: { stroke: 'var(--base-600)', fill: 'var(--black-1)', glyph: null, glyphColor: 'var(--canary-yellow)' },
  loading: { stroke: 'var(--canary-yellow)', fill: 'var(--black-1)', glyph: 'spinner', glyphColor: 'var(--canary-yellow)' },
  active: { stroke: 'var(--light-green)', fill: 'var(--black-1)', glyph: 'bolt', glyphColor: 'var(--black-1)' },
  idle: { stroke: 'var(--light-green)', fill: 'var(--black-1)', glyph: 'boltOutline', glyphColor: 'var(--light-green)' },
  error: { stroke: 'var(--error-base)', fill: 'var(--error-base)', glyph: 'crossBold', glyphColor: 'var(--black-1)' },
  skipped: { stroke: 'var(--base-600)', fill: null, glyph: 'skip', glyphColor: 'var(--base-600)', dashed: true },
  disabled: { stroke: 'var(--black-2)', fill: null, glyph: 'boltOff', glyphColor: 'var(--base-600)' },
}

const look = computed(() => LOOKS[props.status])

const SPIN = { duration: 0.8, ease: 'linear' as const, repeat: Infinity }

/** Pending: the three cells light in turn, then wait for the next round. */
const QUEUE = [0, 1, 2]
const QUEUE_LOOP = { duration: 1.6, times: [0, 0.25, 1], ease: 'easeOut' as const, repeat: Infinity }

const SPARKS = [
  { x: 9, delay: 0 },
  { x: 5, delay: 0.55 },
  { x: 13, delay: 1.1 },
]
const SPARK = { duration: 1.6, repeat: Infinity, ease: 'easeOut' as const }

const SHAKE = { x: [0, -2, 2, -1.5, 1, 0] }
</script>

<template>
  <eStatusTile
    :label="label"
    :stroke="look.stroke"
    :fill="look.fill"
    :glyph-color="look.glyphColor"
    :dashed="look.dashed"
    :plate="status === 'active'"
    :glow="status === 'active'"
    :flash="status === 'error'"
  >
    <template v-if="status === 'pending'">
      <span v-for="i in QUEUE" :key="i" class="cell" :style="{ left: `${1 + 4 * i}px` }" />
      <motion.span
        v-for="i in QUEUE"
        :key="`lit-${i}`"
        class="cell lit"
        :style="{ left: `${1 + 4 * i}px` }"
        :initial="{ opacity: i === 0 ? 1 : 0.15 }"
        :animate="{ opacity: [1, 0.15, 0.15] }"
        :transition="{ ...QUEUE_LOOP, delay: 0.4 * i }"
      />
    </template>
    <motion.span
      v-else-if="status === 'loading'"
      class="mark"
      :animate="{ rotate: 360 }"
      :transition="SPIN"
    >
      <Icons kind="spinner" size="small" color="currentColor" />
    </motion.span>
    <motion.span
      v-else-if="status === 'error'"
      class="mark"
      :initial="{ x: 0 }"
      :animate="SHAKE"
      :transition="{ duration: 0.28, ease: 'linear' }"
    >
      <Icons kind="crossBold" size="small" color="currentColor" />
    </motion.span>
    <span v-else-if="look.glyph" class="mark">
      <Icons :kind="look.glyph" size="small" color="currentColor" />
    </span>

    <template v-if="status === 'active'" #over>
      <motion.span
        v-for="s in SPARKS"
        :key="s.x"
        class="spark"
        :style="{ left: `${s.x}px` }"
        :initial="{ y: 0, opacity: 0 }"
        :animate="{ y: -15, opacity: [0, 1, 0] }"
        :transition="{ ...SPARK, delay: s.delay }"
      />
    </template>
  </eStatusTile>
</template>

<style scoped>
.mark {
  display: block;
  width: 12px;
  height: 12px;
  line-height: 0;
}

.cell {
  position: absolute;
  top: 5px;
  width: 2px;
  height: 2px;
  background: var(--base-600);
}

.cell.lit {
  background: var(--canary-yellow);
}

.spark {
  position: absolute;
  top: 2px;
  width: 2px;
  height: 2px;
  pointer-events: none;
  background: var(--light-green);
  box-shadow: 0 0 3px var(--light-green);
}
</style>
