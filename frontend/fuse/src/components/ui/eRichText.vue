<script setup lang="ts">
import { computed } from 'vue'
import { parseRich } from '../../utils/richText'

const props = defineProps<{ text: string }>()

const segments = computed(() => parseRich(props.text))
</script>

<template>
  <span class="e-rich-text">
    <template v-for="(s, i) in segments" :key="i">
      <code v-if="s.kind === 'code'" class="rt-code">{{ s.text }}</code>
      <strong v-else-if="s.kind === 'strong'" class="rt-strong">{{ s.text }}</strong>
      <em v-else-if="s.kind === 'em'" class="rt-em">{{ s.text }}</em>
      <template v-else>{{ s.text }}</template>
    </template>
  </span>
</template>

<style scoped>
.rt-code {
  padding: 0 var(--space-0);
  font-family: var(--font-microcopy);
  font-size: inherit;
  color: var(--text-muted);
  background: var(--black-2);
  overflow-wrap: anywhere;
  corner-shape: bevel;
  border-radius: 2px 0 2px 0;
}

.rt-strong {
  font-weight: var(--font-weight-1);
  color: var(--text-main);
}

.rt-em {
  font-style: italic;
  color: var(--text-muted);
}
</style>
