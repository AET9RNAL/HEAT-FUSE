<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import Icons from "./Icons.vue";
import eRichText from "./eRichText.vue";
import { tip } from "../../directives/vTip";

/** The least space between the box and the window edge. */
const EDGE = 8;

const box = ref<HTMLElement | null>(null);
/** The clamped left edge, or null while the box waits for its measurement. */
const left = ref<number | null>(null);

watch(
  () => [tip.visible, tip.text, tip.x, tip.y],
  async () => {
    left.value = null;
    if (!tip.visible || !tip.text) return;
    await nextTick();
    const width = box.value?.offsetWidth ?? 0;
    left.value = Math.max(EDGE, Math.min(tip.x - width / 2, window.innerWidth - EDGE - width));
  },
);

// Until it is measured, the box sits hidden at the left edge: near the right edge a fixed box shrinks to the space
// that is left, and the measured width would be too narrow.
const style = computed(() => ({
  left: `${left.value ?? 0}px`,
  top: `${tip.y}px`,
  transform: tip.below ? "none" : "translateY(-100%)",
  visibility: left.value === null ? ("hidden" as const) : ("visible" as const),
}));
</script>

<template>
  <Teleport to="body">
    <div v-if="tip.visible && tip.text" ref="box" class="stage-tip" :style="style">
      <Icons kind="about" size="small" color="var(--text-muted)" />
      <eRichText class="tip-text" :text="tip.text" />
    </div>
  </Teleport>
</template>

<style scoped>
.stage-tip {
  position: fixed;
  /* Above every app layer; modals reach 10000. */
  z-index: 100000;
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  max-width: 260px;
  padding: var(--space-2);
  background: hsla(142, 1%, 6%, 0.96);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  pointer-events: none;
  border: 1px solid var(--base-600);
  corner-shape: bevel;
  border-radius: 8px 0 8px 0;
}

.tip-text {
  min-width: 0;
  overflow-wrap: anywhere;
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-4);
  line-height: 1.4;
  color: var(--text-muted);
}
</style>
