<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { animate, motion } from "motion-v";
import { Dynamics } from "fuse_ui/ui/dynamics.mjs";
import { useGlide, useHealthMotion } from "./ui/healthMotion.mjs";
import { BLINK, STEADY, isLow } from "./ui/lowHealth.mjs";
import { fitDisplayText, fontReady } from "./ui/displayFont.mjs";
import { CLASS_GLYPHS } from "./ui/classGlyphs.mjs";
import { WAVE_W } from "./ui/railReveal.mjs";
import {
  HEADROOM,
  POSTER,
  POSTER_ICON_SHIFT,
  SLANT,
  TAB_W,
  TILE,
  barEdge,
  barHatch,
  barNotch,
  barPart,
  barShape,
  bodyFrame,
  bodyShape,
  bombChip,
  bombMark,
  fieldEdge,
  fieldShape,
  flashBand,
  frontEdge,
  lightBand,
  posterClip,
  posterFrame,
  posterShape,
  rankChevrons,
  scaleFromBottom,
  scaleFromRear,
  scanlines,
  swapGlyph,
  tabFrame,
  tabShape,
} from "./ui/railGeometry.mjs";

/** The fields are in `revealAt` of ui/railReveal.mjs. */
export interface Reveal {
  tab: number;
  body: number;
  bar: number;
  bodyLight: number;
  barLight: number;
  slide: number;
  wave: number;
}

export interface RailCell {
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
  leader: boolean;
}

const props = defineProps<{
  cell: RailCell;
  side: "ally" | "enemy";
  /** Position on the rail, in design units. */
  x: number;
  y: number;
  /** The CSS variables of the affiliation colours. */
  tone: Record<string, string>;
  assetRoot: string;
  showName: boolean;
  /** Prefix of this cell's ids. */
  uid: string;
  /** Prefix of the shapes that all cells share. */
  shared: string;
  /** The state of the start or end animation, or null when it does not run. */
  reveal: Reveal | null;
}>();

const enemy = computed(() => props.side === "enemy");
/** The tile is drawn for an ally. Text uses the same transform a second time to stay readable. */
const mirror = computed(() => (enemy.value ? `matrix(-1 0 0 1 ${TILE.w} 0)` : undefined));

const level = computed(() => (props.cell.dead ? 0 : Math.min(100, Math.max(0, props.cell.health ?? 100))));
const low = computed(() => isLow(level.value));
const { lossEnd, biteEnd, sweep } = useHealthMotion(level);
const shown = useGlide(level, () => ({ duration: 0.2, ease: "easeOut" }));
const sweepPart = computed(() => {
  if (!sweep.value) return null;
  const from = Math.max(0, sweep.value.start);
  const to = Math.min(shown.value, sweep.value.start + sweep.value.size);
  return to > from ? barPart(from, to) : null;
});
const notches = computed(() => (props.cell.dead ? [] : [25, 50, 75].filter((mark) => mark < shown.value)));

const secondsLeft = computed(() => (props.cell.dead ? props.cell.respawnIn : null));
// The game gives only the time that is left. The first value of a death is the full length of the wait.
const wait = ref(0);
watch(
  () => [props.cell.dead, secondsLeft.value] as const,
  ([dead, left]) => (wait.value = dead ? Math.max(wait.value, left ?? 0) : 0),
  { immediate: true },
);
/** Where the bar stands at the end of the running second. */
const refillTarget = computed(() =>
  secondsLeft.value && wait.value ? (100 * (wait.value - secondsLeft.value + 1)) / wait.value : 0,
);
const refill = useGlide(refillTarget, () => (refillTarget.value > 0 ? { duration: 1, ease: "linear" } : null));

const barLevel = computed(() => (out.value ? refill.value : shown.value));

const LABEL = { size: 7.5, width: 82, edge: 103 };
const label = computed(() => {
  // The font can arrive after the first text, and then the text has another width.
  void fontReady.value;
  const { name, callsign } = props.cell;
  return fitDisplayText(props.showName ? name : callsign || name, LABEL.size, LABEL.width);
});
const labelPos = computed(() =>
  enemy.value ? { x: TILE.w - LABEL.edge, "text-anchor": "start" } : { x: LABEL.edge, "text-anchor": "end" },
);

const brokenImgs = reactive(new Set<string>());
const tankUrl = computed(() => (props.cell.tank ? `${props.assetRoot}/tanks/${props.cell.tank}.png` : ""));
const agentUrl = computed(() => (props.cell.agent ? `${props.assetRoot}/agents/${props.cell.agent}.png` : ""));
const showTank = computed(() => !!tankUrl.value && !brokenImgs.has(tankUrl.value));
const showAgent = computed(() => !showTank.value && !!agentUrl.value && !brokenImgs.has(agentUrl.value));

const glyph = computed(() => CLASS_GLYPHS[props.cell.role]);

const leads = useGlide(
  computed(() => (props.cell.leader ? 1 : 0)),
  () => Dynamics.circOut,
);
/** A dead leader keeps only the raised tab, because the solid tile means a player in the battle. */
const livingLeader = computed(() => props.cell.leader && !props.cell.dead);
const posterOpen = useGlide(
  computed(() => (livingLeader.value ? 1 : 0)),
  () => ({ duration: 0.2, ease: "easeOut" }),
);

/** In a reveal, every tile has the look of the leader until the wave gets to it. */
const covered = computed(() => !!props.reveal && props.reveal.wave <= 0);
const out = computed(() => props.cell.dead && !covered.value);
/** The part of the leader look that the wave leaves on this tile. The tile sinks while the wave crosses the rear third. */
const cover = computed(() => (props.reveal ? 1 - Math.min(1, Math.max(0, props.reveal.wave / (2 * TAB_W))) : 0));
const tabTop = computed(() => -HEADROOM * Math.max(leads.value, cover.value));
/** The visible range of the solid body and the frame. */
const poster = computed(() => {
  if (props.reveal && !livingLeader.value) return { from: props.reveal.wave - WAVE_W / 2, to: POSTER.end };
  return { from: POSTER.start, to: POSTER.start + (POSTER.end - POSTER.start) * posterOpen.value };
});
const hasPoster = computed(() => poster.value.to > poster.value.from);
const fullPoster = computed(() => poster.value.from <= POSTER.start && poster.value.to >= POSTER.end);

const raised = computed(() => Math.max(posterOpen.value, cover.value));
const iconShift = computed(() => POSTER_ICON_SHIFT * raised.value);
/** Keeps the chips of the top corners in the corners of the taller tile. */
const raise = computed(() => ({ x: ((SLANT * HEADROOM) / TILE.h) * raised.value, y: -HEADROOM * raised.value }));
const artClip = computed(() => {
  if (out.value) return "body";
  return hasPoster.value ? "leader" : "vehicle";
});

const place = computed(() => {
  const slide = props.reveal ? `translate(${props.reveal.slide} 0)` : "";
  return `${mirror.value ?? ""} ${slide}`.trim() || undefined;
});
/** The light in front of the edges that open, and the wave. */
const lights = computed(() => {
  if (!props.reveal) return [];
  const { body, bar, bodyLight, barLight, wave } = props.reveal;
  return [
    lightBand("body", frontEdge(body), frontEdge(bodyLight), -HEADROOM),
    lightBand("bar", frontEdge(bar), frontEdge(barLight), 0),
    lightBand("tab", wave - WAVE_W, wave, tabTop.value),
    lightBand("body", wave - WAVE_W, wave, -HEADROOM),
    lightBand("bar", wave - WAVE_W, wave, 0),
  ].filter(Boolean);
});

const FLASH = { duration: 0.5, ease: "easeInOut" } as const;
const SWAP_MS = 1500;
const swapped = ref(false);
/** Progress of the light behind the new vehicle, or null when no light moves. */
const flash = ref<number | null>(null);
let flashMotion: { stop(): void } | undefined;
let swapTimer: ReturnType<typeof setTimeout> | undefined;

function stopSwap(): void {
  flashMotion?.stop();
  clearTimeout(swapTimer);
  flash.value = null;
  swapped.value = false;
}
function showSwap(): void {
  stopSwap();
  swapped.value = true;
  swapTimer = setTimeout(stopSwap, SWAP_MS);
  flashMotion = animate(0, 1, {
    ...FLASH,
    onUpdate: (progress) => (flash.value = progress),
    onComplete: () => (flash.value = null),
  });
}

// A dead player can pick the next vehicle before the respawn, so only the vehicle of a living player counts. The art
// can become known later than the callsign, so the art is only the second choice.
const vehicle = computed(() => (props.cell.dead ? "" : props.cell.callsign || props.cell.tank || ""));
let lastVehicle = vehicle.value;
watch(vehicle, (now) => {
  if (!now) return stopSwap();
  // Before the match, a new vehicle is only a pick.
  if (lastVehicle && lastVehicle !== now && !props.reveal) showSwap();
  lastVehicle = now;
});
onBeforeUnmount(stopSwap);

const MARK = { size: 12, y: 1.5, first: 26, pitch: 13.5 };
const marks = computed(() =>
  props.cell.marks.map((mark, i) => {
    const x = MARK.first + i * MARK.pitch;
    return { ...mark, x: enemy.value ? TILE.w - x - MARK.size : x };
  }),
);
</script>

<template>
  <motion.g :initial="false" :animate="{ x, y }" :transition="Dynamics.smooth">
    <g class="rail-cell" :class="[side, { out, low, self: cell.isSelf }]" :style="tone">
      <defs>
        <clipPath :id="`${uid}-bar`"><polygon :points="barPart(0, barLevel)" /></clipPath>
        <clipPath v-if="hasPoster" :id="`${uid}-poster`">
          <polygon :points="posterClip(poster.from, poster.to)" />
        </clipPath>
        <mask v-for="(mark, i) in marks" :id="`${uid}-mark${i}`" :key="i" class="rail-mark-mask">
          <image :href="mark.icon" :x="mark.x + 1" :y="MARK.y + 1" :width="MARK.size - 2" :height="MARK.size - 2" />
        </mask>
      </defs>

      <g class="rail-tile" :transform="place">
        <g class="rail-bar-part" :transform="reveal ? scaleFromRear(reveal.bar) : undefined">
          <polygon class="plate rail-bar" :points="barShape" />
          <polygon v-if="lossEnd > level" class="rail-loss" :points="barPart(level, lossEnd)" />
          <polygon v-if="biteEnd > level" class="white" :points="barPart(level, biteEnd)" />
          <polygon v-if="out" class="neutral rail-refill" :points="barPart(0, barLevel)" />
          <motion.g v-else class="rail-blink" v-bind="low ? BLINK : STEADY">
            <template v-if="low">
              <path class="bright rail-hatch" :d="barHatch" :clip-path="`url(#${uid}-bar)`" />
              <polygon class="bright" :points="barEdge(barLevel)" />
            </template>
            <polygon v-else class="bright rail-fill" :points="barPart(0, barLevel)" />
          </motion.g>
          <polygon v-if="sweepPart" class="white" :points="sweepPart" />
          <polygon v-for="mark in notches" :key="mark" class="ink rail-notch" :points="barNotch(mark)" />
          <text class="light rail-label" :transform="mirror" y="42.1" v-bind="labelPos">{{ label }}</text>
          <!-- The dark text is only for a solid fill. On the hatch it would mix with the stripes. -->
          <g v-if="barLevel > 0 && !low" :clip-path="`url(#${uid}-bar)`">
            <text class="ink rail-label" :transform="mirror" y="42.1" v-bind="labelPos">{{ label }}</text>
          </g>
        </g>

        <g class="rail-body-part" :transform="reveal ? scaleFromRear(reveal.body) : undefined">
          <!-- The gap above the bar is larger on the poster, so the normal body must not show below it. -->
          <template v-if="!fullPoster">
            <polygon class="plate rail-body" :points="bodyShape" />
            <template v-if="!out">
              <polygon class="deep" :points="fieldShape(shown)" />
              <polygon v-if="shown < 100" class="bright" :points="fieldEdge(shown)" />
            </template>
            <polygon v-if="cell.isSelf" class="rail-frame" :points="bodyFrame" />
          </template>
          <polygon
            v-if="hasPoster"
            class="bright rail-poster"
            :points="posterShape"
            :clip-path="`url(#${uid}-poster)`"
          />
          <polygon v-if="flash != null" class="white rail-flash" :points="flashBand(flash, tabTop)" />

          <motion.g
            class="rail-art"
            :clip-path="`url(#${shared}-${artClip})`"
            :initial="false"
            :animate="{ opacity: out ? 0.16 : 1 }"
            :transition="Dynamics.quick"
          >
            <g :filter="`url(#${shared}-shadow)`">
              <image
                v-if="showTank"
                class="rail-tank"
                :href="tankUrl"
                transform="scale(-1 1)"
                x="-118"
                y="-18"
                width="112"
                height="56"
                @error="brokenImgs.add(tankUrl)"
              />
              <image
                v-else-if="showAgent"
                :href="agentUrl"
                x="44"
                y="0"
                width="40"
                height="40"
                preserveAspectRatio="xMidYMin slice"
                @error="brokenImgs.add(agentUrl)"
              />
            </g>
          </motion.g>

          <template v-if="out">
            <path class="rail-scan" :d="scanlines" />
            <text
              v-if="cell.respawnIn != null"
              class="light rail-respawn"
              :transform="mirror"
              :x="enemy ? TILE.w - 66 : 66"
              y="22.4"
              text-anchor="middle"
            >
              {{ cell.respawnIn }}
            </text>
          </template>
        </g>

        <g class="rail-tab-part" :transform="reveal ? scaleFromBottom(reveal.tab) : undefined">
          <polygon :class="out ? 'plate' : 'bright rail-tab'" :points="tabShape(tabTop)" />
          <polygon v-if="out" class="rail-frame" :points="tabFrame(tabTop)" />
          <path
            v-if="tabTop < 0"
            class="rail-chevrons"
            :class="out ? 'bright' : 'ink'"
            :d="rankChevrons"
            :opacity="-tabTop / HEADROOM"
            :transform="`translate(${iconShift} 0)`"
          />
          <g v-if="swapped || glyph" class="rail-icon" :transform="`translate(${11 + iconShift} 23)`">
            <path v-if="swapped" class="ink rail-swap" :d="swapGlyph" />
            <path
              v-else-if="out"
              class="rail-glyph-line"
              fill-rule="evenodd"
              :d="glyph"
              :clip-path="`url(#${shared}-${cell.role})`"
            />
            <path v-else class="ink" fill-rule="evenodd" :d="glyph" />
          </g>
        </g>

        <!-- The line of the frame is wider than a tab that only starts to open. -->
        <polygon
          v-if="hasPoster && (!reveal || reveal.tab > 0.1)"
          class="rail-frame rail-frame--light"
          :points="posterFrame(reveal?.tab ?? 1, reveal?.body ?? 1)"
          :clip-path="`url(#${uid}-poster)`"
        />
        <polygon v-for="(points, i) in lights" :key="i" class="white rail-light" :points="points" />

        <g
          v-if="cell.hasBomb"
          class="rail-bomb"
          :transform="`translate(${raise.x} ${raise.y})`"
          :opacity="reveal?.bar"
        >
          <polygon class="light" :points="bombChip" />
          <path class="ink" :d="bombMark" />
        </g>
      </g>

      <g
        v-for="(mark, i) in marks"
        :key="i"
        class="rail-mark"
        :transform="`translate(${enemy ? -raise.x : raise.x} ${raise.y})`"
        :opacity="reveal?.bar"
      >
        <rect class="ink" :x="mark.x" :y="MARK.y" :width="MARK.size" :height="MARK.size" :stroke="mark.color" />
        <rect
          :x="mark.x"
          :y="MARK.y"
          :width="MARK.size"
          :height="MARK.size"
          :fill="mark.color"
          :mask="`url(#${uid}-mark${i})`"
        />
      </g>
    </g>
  </motion.g>
</template>

<style scoped>
.bright {
  fill: var(--bright);
}
.deep {
  fill: var(--deep);
}
.plate {
  fill: rgb(18 25 29 / 0.86);
}
.ink {
  fill: #12191d;
}
.light {
  fill: #f8f7f6;
}
.neutral {
  fill: #a9acac;
}
.white {
  fill: #fff;
}
.rail-loss {
  fill: color-mix(in srgb, var(--bright) 50%, transparent);
}
.rail-notch {
  opacity: 0.7;
}
.rail-frame {
  fill: none;
  stroke: var(--bright);
  stroke-width: 1.25px;
  stroke-miterlimit: 10;
}
.rail-frame--light {
  stroke: #f8f7f6;
}
.rail-label,
.rail-respawn {
  font-family: var(--font-display);
  font-weight: 700;
}
.rail-label {
  font-size: 7.5px;
}
.rail-respawn {
  font-size: 20px;
  filter: drop-shadow(0 0 2px rgb(8 13 15 / 0.9));
}
/* A slanted grid of thin lines turns grey between two pixels, so the lines snap to the pixels. */
.rail-scan {
  fill: rgb(248 247 246 / 0.16);
  shape-rendering: crispEdges;
}
.rail-flash {
  opacity: 0.85;
}
/* The clip cuts the outer half of the line, so the visible width is half of this value. */
.rail-glyph-line {
  fill: none;
  stroke: var(--bright);
  stroke-width: 2.5px;
}
.rail-mark-mask {
  mask-type: alpha;
}
.rail-mark rect[stroke] {
  stroke-width: 1px;
}
.out .rail-mark {
  opacity: 0.7;
}
</style>
