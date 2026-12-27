<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import Icons from "./Icons.vue";
import eRichText from "./eRichText.vue";
import { isVideo, tip } from "../../directives/vTip";
import { placeTip, tipRoom } from "../../utils/tipPlacement";

const DEFAULT_MEDIA_WIDTH = 240;
/** Media does not shrink the box below this height. Next to a tall anchor, the box covers the anchor instead. */
const MIN_MEDIA_BOX_HEIGHT = 240;

const box = ref<HTMLElement | null>(null);
/** The top left corner, or null while the box waits for its measurement. */
const position = ref<{ left: number; top: number } | null>(null);
const mediaFailed = ref(false);

const media = computed(() => (mediaFailed.value ? null : tip.media));
const mediaWidth = computed(() => media.value?.width ?? DEFAULT_MEDIA_WIDTH);
const shown = computed(() => tip.visible && (!!tip.text || !!media.value));

function place(): void {
  if (!box.value) return;
  position.value = placeTip(
    tip.anchor,
    { width: box.value.offsetWidth, height: box.value.offsetHeight },
    { width: window.innerWidth, height: window.innerHeight },
  );
}

async function dropMedia(): Promise<void> {
  mediaFailed.value = true;
  await nextTick();
  place();
}

watch(
  () => [tip.visible, tip.text, tip.media, tip.anchor],
  async () => {
    position.value = null;
    mediaFailed.value = false;
    await nextTick();
    place();
  },
);

const boxStyle = computed(() => ({
  left: `${position.value?.left ?? 0}px`,
  top: `${position.value?.top ?? 0}px`,
  visibility: position.value ? ("visible" as const) : ("hidden" as const),
  "--tip-media-width": media.value ? `${mediaWidth.value}px` : "0px",
  "--tip-room": `${Math.max(MIN_MEDIA_BOX_HEIGHT, tipRoom(tip.anchor, window.innerHeight))}px`,
}));

const mediaStyle = computed(() => ({
  width: `${mediaWidth.value}px`,
  height: media.value?.height ? `${media.value.height}px` : "auto",
}));
</script>

<template>
  <Teleport to="body">
    <div v-if="shown" ref="box" class="stage-tip" :class="{ 'has-media': media }" :style="boxStyle">
      <!-- A file with no fixed height changes the box size when it loads, so the box needs a new position. -->
      <video
        v-if="media && isVideo(media)"
        class="tip-media"
        :src="media.src"
        :style="mediaStyle"
        muted
        autoplay
        loop
        playsinline
        disablepictureinpicture
        @loadedmetadata="place"
        @error="dropMedia"
      />
      <img v-else-if="media" class="tip-media" :src="media.src" :style="mediaStyle" alt="" @load="place" @error="dropMedia" />
      <div v-if="tip.text" class="tip-row">
        <Icons kind="about" size="small" color="var(--text-muted)" />
        <eRichText class="tip-text" :text="tip.text" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.stage-tip {
  position: fixed;
  /* Above every app layer; modals reach 10000. */
  z-index: 100000;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  /* Not the automatic width: near the right edge, that one shrinks the box to the space that is left. */
  width: max-content;
  max-width: min(100vw - 40px, max(260px, var(--tip-media-width)));
  padding: var(--space-2);
  background: hsla(142, 1%, 6%, 0.96);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  pointer-events: none;
  border: 1px solid var(--base-600);
  corner-shape: bevel;
  border-radius: 8px 0 8px 0;
}

/* The media gives up height so that the whole text fits and the box does not cover its anchor. */
.stage-tip.has-media {
  max-height: calc(var(--tip-room) - 2 * var(--space-2) - 2px);
}

.tip-media {
  display: block;
  flex: 0 1 auto;
  align-self: center;
  max-width: 100%;
  min-height: 0;
  object-fit: contain;
}

.tip-row {
  display: flex;
  flex: none;
  align-items: flex-start;
  gap: var(--space-2);
}

/* pre-line: a line break in the text starts a new line, so that a tooltip can list steps. */
.tip-text {
  min-width: 0;
  overflow-wrap: anywhere;
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-4);
  line-height: 1.4;
  color: var(--text-muted);
  white-space: pre-line;
}
</style>
