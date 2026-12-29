<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { animate } from "motion-v";
import "fuse_ui/ui/tokens.css";
import eRailCell from "./eRailCell.vue";
import { CLASS_GLYPHS } from "./ui/classGlyphs.mjs";
import { HEADROOM, TAB_W, TILE, bodyShape, vehicleClip } from "./ui/railGeometry.mjs";
import { layoutRail, railId } from "./ui/railLayout.mjs";
import { OPEN_S, REVEAL_OUT_S, REVEAL_S, revealAt, waveAt } from "./ui/railReveal.mjs";
import { SELF_TONE, SQUAD_TONE, toneVars } from "./ui/railTones.mjs";

interface Cell {
  tank: string | null;
  agent: string | null;
  /** HEAT Stats' tags, when that plugin is installed. */
  marks: Array<{ icon: string; color: string }>;
  role: string;
  dead: boolean;
  /** Seconds until the respawn of a dead player, or null when the game gives no time. */
  respawnIn: number | null;
  health: number | null;
  name: string;
  callsign: string;
  hasBomb: boolean;
  isSelf: boolean;
  /** Squad group ID within the team; 0 = solo (no squad). */
  squad: number;
  /** In the squad of the local player. */
  squadMate: boolean;
  leader: boolean;
}

const props = defineProps<{
  /** The class groups of each row, from top to bottom. */
  allies: Array<Array<{ cells: Cell[] }>>;
  enemies: Array<Array<{ cells: Cell[] }>>;
  assetRoot: string;
  showNames: boolean;
  allyColor: string;
  enemyColor: string;
  /** The board opens at the start of "live" and closes at the start of "after". */
  phase: "before" | "live" | "after";
}>();

const rail = computed(() => layoutRail(props.allies, props.enemies));

/** Seconds on the clock of ui/railReveal.mjs. At 0 the rail is empty. */
const clock = ref(0);
let clockMotion: { stop(): void } | undefined;
function runClock(target: number, speed: number): void {
  clockMotion = animate(clock.value, target, {
    duration: Math.abs(target - clock.value) / speed,
    ease: "linear",
    onUpdate: (now) => (clock.value = now),
  });
}

/**
 * The first paint of the vehicles and their shadows is slow and would take frames from the animation. So the open rail is
 * painted for a moment before the start, and it is too transparent to see. The slow frames come later than the request
 * for the paint and take a different time on each computer, so the start waits for some regular frames in a row.
 */
const WARM_UP = { minMs: 250, maxMs: 1000, regularFrameMs: 30, regularFrames: 4 };
const warmingUp = ref(false);
let warmUpFrame = 0;
function warmUp(done: () => void): void {
  const start = performance.now();
  let last = start;
  let regular = 0;
  const onFrame = (): void => {
    const now = performance.now();
    regular = now - last < WARM_UP.regularFrameMs ? regular + 1 : 0;
    last = now;
    const ready = now - start >= WARM_UP.minMs && regular >= WARM_UP.regularFrames;
    if (ready || now - start >= WARM_UP.maxMs) done();
    else warmUpFrame = requestAnimationFrame(onFrame);
  };
  warmingUp.value = true;
  warmUpFrame = requestAnimationFrame(onFrame);
}

function stopClock(): void {
  clockMotion?.stop();
  cancelAnimationFrame(warmUpFrame);
  if (warmingUp.value) clock.value = 0;
  warmingUp.value = false;
}
watch(
  () => props.phase,
  (phase) => {
    stopClock();
    if (phase === "before") {
      clock.value = 0;
    } else if (phase === "after") {
      runClock(0, REVEAL_S / REVEAL_OUT_S);
    } else if (clock.value > 0) {
      runClock(REVEAL_S, 1);
    } else {
      clock.value = OPEN_S;
      warmUp(() => {
        stopClock();
        runClock(REVEAL_S, 1);
      });
    }
  },
  { immediate: true },
);
onBeforeUnmount(stopClock);
const revealing = computed(() => clock.value < REVEAL_S);
const wave = computed(() => waveAt(clock.value, rail.value.teamW));

const tones = computed(() => ({
  ally: toneVars(props.allyColor),
  enemy: toneVars(props.enemyColor),
  squad: SQUAD_TONE,
  self: SELF_TONE,
}));

const ID = railId();
</script>

<template>
  <!-- The box holds the first row with its raised parts. The squad lines and the next row go below it, so that the first
       row keeps its size and position. -->
  <svg
    class="rail"
    :class="{ 'rail--warm-up': warmingUp }"
    :viewBox="`0 ${-HEADROOM} ${rail.width} ${TILE.h + HEADROOM}`"
    xmlns="http://www.w3.org/2000/svg"
  >
    <defs>
      <clipPath :id="`${ID}-body`"><polygon :points="bodyShape" /></clipPath>
      <clipPath :id="`${ID}-vehicle`"><polygon :points="vehicleClip(0)" /></clipPath>
      <clipPath :id="`${ID}-leader`"><polygon :points="vehicleClip(-HEADROOM)" /></clipPath>
      <clipPath v-for="(path, role) in CLASS_GLYPHS" :id="`${ID}-${role}`" :key="role">
        <path :d="path" clip-rule="evenodd" />
      </clipPath>
      <!-- Some vehicle images have a faint background. Both steps remove it, or the shadow would show it as a box. The
           steep second step makes the soft ground shadow of the image solid, so that the vehicle has a dark base. -->
      <filter :id="`${ID}-shadow`" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
        <feComponentTransfer result="art"><feFuncA type="linear" slope="1.1" intercept="-0.1" /></feComponentTransfer>
        <feComponentTransfer in="SourceAlpha"><feFuncA type="linear" slope="16" intercept="-1.6" /></feComponentTransfer>
        <feGaussianBlur stdDeviation="1.5" result="matte" />
        <feFlood flood-color="#080d0f" flood-opacity="0.85" />
        <feComposite in2="matte" operator="in" />
        <feMerge>
          <feMergeNode />
          <feMergeNode in="art" />
        </feMerge>
      </filter>
      <template v-if="revealing">
        <clipPath :id="`${ID}-wave-ally`"><rect x="0" y="0" :width="wave" :height="rail.height" /></clipPath>
        <clipPath :id="`${ID}-wave-enemy`">
          <rect :x="rail.width - wave" y="0" :width="wave" :height="rail.height" />
        </clipPath>
      </template>
    </defs>

    <!-- The squad lines are not a part of the leader look, so the wave leaves them behind it. -->
    <g
      v-for="wire in rail.wires"
      :key="wire.key"
      class="rail-wire"
      :clip-path="revealing ? `url(#${ID}-wave-${wire.side})` : undefined"
    >
      <rect :style="tones[wire.tone]" :x="wire.from" :y="wire.y + 1" :width="wire.length" height="1" />
      <rect
        v-for="node in wire.nodes"
        :key="node.key"
        :style="tones[node.tone]"
        :x="node.x"
        :y="wire.y"
        :width="TAB_W"
        height="3"
      />
    </g>

    <eRailCell
      v-for="(item, i) in rail.items"
      :key="item.key"
      :cell="item.cell"
      :side="item.side"
      :x="item.x"
      :y="item.y"
      :tone="tones[item.tone]"
      :asset-root="assetRoot"
      :show-name="showNames"
      :uid="`${ID}${i}`"
      :shared="ID"
      :reveal="revealing ? revealAt(clock, item.depth, rail.teamW) : null"
    />
  </svg>
</template>

<style scoped>
.rail {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
/* The browser does not paint an element with an opacity of 0. */
.rail--warm-up {
  opacity: 0.002;
}
.rail-wire {
  filter: drop-shadow(0 0 1px rgb(8 13 15 / 0.85));
}
.rail-wire rect {
  fill: var(--bright);
}
</style>
