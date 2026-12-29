<script setup lang="ts">
import { computed, ref, watch, onMounted, type ComputedRef } from "vue";
import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  useMotionTemplate,
  useVelocity,
  animate,
} from "motion-v";
import "fuse_ui/ui/tokens.css";
import FlameWrap from "canvas_ui/ui/FlameWrap.vue";
import eClock from "./eClock.vue";
import eFuse from "./eFuse.vue";
import eRounds from "./eRounds.vue";
import { formatTime } from "./ui/clock.mjs";
import { loadDisplayFont } from "./ui/displayFont.mjs";
import { textOn } from "./ui/shapes.mjs";

/** Seconds. `left` is null when the game reports an overtime without its time. */
interface Overtime {
  left: number | null;
  total: number;
}
/** Rounds won per team, only in a mode that has rounds. */
interface Rounds {
  ally: number;
  enemy: number;
  target: number | null;
}
interface Board {
  inMatch: boolean;
  isControl?: boolean;
  enhanced?: boolean;
  flames?: boolean;
  ally?: string;
  enemy?: string;
  allyFill?: number;
  enemyFill?: number;
  rounds?: Rounds | null;
  lead?: number;
  leader?: "ally" | "enemy" | "tie";
  allyNear?: boolean;
  enemyNear?: boolean;
  allyProj?: number;
  enemyProj?: number;
  projWinner?: "ally" | "enemy" | "tie";
  allyEta?: number;
  enemyEta?: number;
  /** Match time left, null when the game does not give it. */
  seconds?: number | null;
  leads?: number;
  overtime?: Overtime | null;
  /** User-picked team colours, "#RRGGBB". */
  allyColor?: string;
  enemyColor?: string;
}

// The overlay host sets `assetBase` to the URL of this plugin on the plugin server.
const props = defineProps<{ data: Partial<{ board: Board }>; assetBase?: string }>();

const board = computed<Board>(() => props.data?.board ?? { inMatch: false });
const inMatch = computed(() => !!board.value.inMatch);

loadDisplayFont(`${props.assetBase ?? ""}/assets`);

const allyColor = computed(() => board.value.allyColor || "#7abfdf");
const enemyColor = computed(() => board.value.enemyColor || "#ff6d46");
// The bars, glows, scores and lead track all read these tokens.
const teamVars = computed(() => ({
  "--woth-ally": allyColor.value,
  "--woth-enemy": enemyColor.value,
  "--on-ally": textOn(allyColor.value),
  "--on-enemy": textOn(enemyColor.value),
}));

/** "#RRGGBB" to the 0..1 channels the flame shader takes. */
function rgb01(hex: string, fallback: [number, number, number]): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return fallback;
  return [Number.parseInt(m[1] ?? "0", 16) / 255, Number.parseInt(m[2] ?? "0", 16) / 255, Number.parseInt(m[3] ?? "0", 16) / 255];
}

const ALLY_PATH =
  "M270.875 4.04199V15.0977L266.937 19.0352L218.634 19.0439L205.984 11.373L205.955 11.3555H205.92L21.4902 11.3447L0.499023 0.133789L266.958 0.125L270.875 4.04199Z";
const ENEMY_PATH =
  "M270.5 0.133789L249.509 11.3447L65.0801 11.3555H65.0449L65.0156 11.373L52.3652 19.0439L4.0625 19.0352L0.125 15.0977V4.04199L4.04102 0.125L270.5 0.133789Z";
const ALLY_INNER =
  "M198.49 7.48L13.97 7.47L0 0.01L258.19 0L261.01 2.82V12.32L258.17 15.16L211.17 15.17L198.49 7.48Z";
const ENEMY_INNER =
  "M2.84 15.16L0 12.32V2.82L2.82 0L261.01 0.01L247.04 7.47L62.52 7.48L49.84 15.17L2.84 15.16Z";

const clamp01 = (n: number | undefined): number => Math.max(0, Math.min(1, n ?? 0));


function makeBar(side: "ally" | "enemy") {
  const target = useMotionValue(0);
  const fill = useSpring(target, { stiffness: 140, damping: 24, mass: 0.6 });

  const hiddenPct = useTransform(fill, (v: number) => (1 - clamp01(v)) * 100);
  const clip =
    side === "ally"
      ? useMotionTemplate`inset(0 ${hiddenPct}% 0 0)`
      : useMotionTemplate`inset(0 0 0 ${hiddenPct}%)`;

  const bright = useTransform(useVelocity(fill), (v: number) => 1 + Math.min(Math.abs(v) * 0.45, 0.45));
  const filter = useMotionTemplate`brightness(${bright})`;

  const outStart = side === "ally" ? -30 : 130;
  const outEnd = side === "ally" ? 130 : -30;
  const sweepPos = useMotionValue(outStart);
  const sweepOpacity = useMotionValue(0);
  const sweepLeft = useMotionTemplate`${sweepPos}%`;
  function sweep(): void {
    sweepPos.set(outStart);
    sweepOpacity.set(0.55);
    animate(sweepPos, outEnd, { duration: 0.65, ease: "easeOut" });
    animate(sweepOpacity, 0, { duration: 0.65, ease: "easeIn" });
  }

  // Pace ghost: projected fill a few seconds out, revealed the same way as fill.
  const projTarget = useMotionValue(0);
  const projSpring = useSpring(projTarget, { stiffness: 90, damping: 20, mass: 0.6 });
  const projHidden = useTransform(projSpring, (v: number) => (1 - clamp01(v)) * 100);
  const projClip =
    side === "ally"
      ? useMotionTemplate`inset(0 ${projHidden}% 0 0)`
      : useMotionTemplate`inset(0 0 0 ${projHidden}%)`;

  return { target, clip, filter, sweepLeft, sweepOpacity, sweep, projTarget, projClip };
}

const ally = makeBar("ally");
const enemy = makeBar("enemy");

// ── P1 decision cues ──
const enhanced = computed(() => board.value.enhanced !== false);
const leader = computed(() => board.value.leader ?? "tie");
const leadTarget = useMotionValue(0);
const leadSpring = useSpring(leadTarget, { stiffness: 120, damping: 22, mass: 0.6 });
watch(() => board.value.lead, (v) => leadTarget.set(typeof v === "number" ? v : 0));
const leadLeft = useTransform(leadSpring, (v: number) => `${v > 0 ? 50 - v * 50 : 50}%`);
const leadWidth = useTransform(leadSpring, (v: number) => `${Math.abs(v) * 50}%`);

function drive(bar: ReturnType<typeof makeBar>, next: number | undefined): void {
  const v = clamp01(next);
  if (v > bar.target.get() + 0.001) bar.sweep();
  bar.target.set(v);
}
watch(() => board.value.allyFill, (v) => drive(ally, v));
watch(() => board.value.enemyFill, (v) => drive(enemy, v));
watch(() => board.value.allyProj, (v) => ally.projTarget.set(clamp01(v)));
watch(() => board.value.enemyProj, (v) => enemy.projTarget.set(clamp01(v)));
onMounted(() => {
  ally.target.set(clamp01(board.value.allyFill));
  enemy.target.set(clamp01(board.value.enemyFill));
  ally.projTarget.set(clamp01(board.value.allyProj));
  enemy.projTarget.set(clamp01(board.value.enemyProj));
  leadTarget.set(typeof board.value.lead === "number" ? board.value.lead : 0);
});

const seconds = computed(() => board.value.seconds ?? null);
const overtime = computed(() => board.value.overtime ?? null);

/** Below the clock: the time to win of the projected winner, or the match time while the clock shows an overtime. */
const underClock = computed(() => {
  if (overtime.value) return { time: seconds.value, tone: "match" };
  if (!enhanced.value) return { time: null, tone: "match" };
  const winner = board.value.projWinner ?? "tie";
  const eta = { ally: board.value.allyEta, enemy: board.value.enemyEta, tie: null }[winner];
  return { time: eta ?? null, tone: winner };
});
const underClockParts = computed(() => {
  const { time } = underClock.value;
  return time != null && time >= 0 ? formatTime(time).split(":") : null;
});

const BAR_W = 271;
const ROUNDS_W = 25;
const GAP = 2.4;
const FUSE_CLEARANCE = 1.6;
const fuse = computed(() => {
  const o = overtime.value;
  if (!o || o.left == null || o.total <= 0) return null;
  const toClock = BAR_W + GAP + (board.value.rounds ? ROUNDS_W + GAP : 0);
  return { left: o.left, total: o.total, reach: toClock - FUSE_CLEARANCE };
});

// FlameWrap on the leading team's bar
// Flames mark a decisive lead, not merely being ahead: nothing burns until the
// gap clears FLAME_MIN_GAP, then it ramps to full blaze at FLAME_FULL_GAP.
const FLAME_MIN_GAP = 0.3;
const FLAME_FULL_GAP = 0.5;
const FLAME_MIN = 0.5;
const FLAME_MAX = 2;

const flameGap = computed(() => {
  const b = board.value;
  return Math.abs((b.allyFill ?? 0) - (b.enemyFill ?? 0));
});
const flamesEnabled = computed(() => board.value.flames !== false);
const flameWorthy = computed(() => flamesEnabled.value && flameGap.value >= FLAME_MIN_GAP);

const allyLeading = computed(() => enhanced.value && flameWorthy.value && leader.value === "ally");
const enemyLeading = computed(() => enhanced.value && flameWorthy.value && leader.value === "enemy");

const flameIntensity = computed(() => {
  const span = Math.max(FLAME_FULL_GAP - FLAME_MIN_GAP, 1e-6);
  const t = Math.min(Math.max((flameGap.value - FLAME_MIN_GAP) / span, 0), 1);
  return FLAME_MIN + (FLAME_MAX - FLAME_MIN) * t;
});
const allyFlameColor = computed(() => rgb01(allyColor.value, [0.48, 0.74, 0.86]));
const enemyFlameColor = computed(() => rgb01(enemyColor.value, [1.0, 0.43, 0.28]));

// In/Outs
const FLAME_IN_MS = 100;
const FLAME_OUT_MS = 200;
const FLAME_IN_EASE = [0.16, 1, 0.3, 1] as const; // easeOutExpo - explosive attack
const FLAME_OUT_EASE = [0.33, 1, 0.68, 1] as const; // easeOutCubic - smooth settle

function useFlameFade(leading: ComputedRef<boolean>) {
  const fade = useMotionValue(0);
  watch(
    leading,
    (on) => {
      animate(fade, on ? 1 : 0, {
        duration: (on ? FLAME_IN_MS : FLAME_OUT_MS) / 1000,
        ease: on ? [...FLAME_IN_EASE] : [...FLAME_OUT_EASE],
      });
    },
    { immediate: true },
  );
  const intensity = useTransform(
    [fade, useMotionValue(0)] as const,
    ([f]: number[]) => f,
  );
  const active = useTransform(fade, (f) => f > 0.001);
  return { fade, intensity, active };
}

const allyFlame = useFlameFade(allyLeading);
const enemyFlame = useFlameFade(enemyLeading);
// Convert fade MotionValues to plain refs for prop/conditional use.
const allyFlameOn = ref(false);
const enemyFlameOn = ref(false);
const allyFlameLevel = ref(0);
const enemyFlameLevel = ref(0);
allyFlame.fade.on("change", (v) => { allyFlameLevel.value = v; allyFlameOn.value = v > 0.001; });
enemyFlame.fade.on("change", (v) => { enemyFlameLevel.value = v; enemyFlameOn.value = v > 0.001; });
const allyFlameIntensity = computed(() => flameIntensity.value * allyFlameLevel.value);
const enemyFlameIntensity = computed(() => flameIntensity.value * enemyFlameLevel.value);

// Flame shape driven by intensity

const FLAME_SHAPE_MIN = { height: 50, sparks: 0.5, sparkDensity: 0.4 };
const FLAME_SHAPE_MAX = { height: 170, sparks: 1.8, sparkDensity: 1 };

const FLAME_SPREAD = 3;
const FLAME_TURBULENCE = 0.5;
// Per-property response so ignition/collapse lloks like combustion instead of
// a uniform scale, sparks arrive last on the way in and are the first thing to die on the way out.
const FLAME_SHAPE_CURVE = { height: 0.55, sparks: 1.7, sparkDensity: 1.3 };

type FlameShape = typeof FLAME_SHAPE_MAX;
const FLAME_SHAPE_KEYS = Object.keys(FLAME_SHAPE_MAX) as (keyof FlameShape)[];

/** Map the lit intensity back onto 0..1 so it can drive the shape lerp. */
function flameShapeFor(intensity: number): FlameShape {
  const t = Math.min(Math.max((intensity - FLAME_MIN) / (FLAME_MAX - FLAME_MIN), 0), 1);
  const out = {} as FlameShape;
  for (const k of FLAME_SHAPE_KEYS) {
    const min = FLAME_SHAPE_MIN[k];
    out[k] = min + (FLAME_SHAPE_MAX[k] - min) * Math.pow(t, FLAME_SHAPE_CURVE[k]);
  }
  return out;
}

const allyFlameShape = computed(() => flameShapeFor(allyFlameIntensity.value));
const enemyFlameShape = computed(() => flameShapeFor(enemyFlameIntensity.value));
</script>

<template>
  <div v-if="inMatch" class="mph" :style="teamVars">
    <svg width="0" height="0" class="mph-defs" aria-hidden="true">
      <defs>
        <filter
          id="mphInnerGlow"
          x="0"
          y="0"
          width="261.01"
          height="15.17"
          filterUnits="userSpaceOnUse"
          color-interpolation-filters="sRGB"
        >
          <feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha" />
          <feOffset />
          <feGaussianBlur stdDeviation="1" />
          <feComposite in2="hardAlpha" operator="arithmetic" k2="-1" k3="1" />
          <feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0" />
          <feBlend mode="normal" in2="SourceGraphic" />
        </filter>
        <clipPath id="mphBarClipAlly" clipPathUnits="objectBoundingBox">
          <!-- Asset 12.svg bar polygon + extended rect above the bar so flame
               licks aren't clipped at the top. Coords normalized (x/261.01,
               y/66.22); out-of-range values extend past the bounding box. -->
          <path d="M -12 -12 L 13 -12 L 1 0.0424 L 1 0.9570 L 0.9891 0.9998 L 0.8091 1.0 L 0.7605 0.8839 L 0.0535 0.8837 L 0 0 L -12 -12 Z" />
        </clipPath>
        <clipPath id="mphBarClipEnemy" clipPathUnits="objectBoundingBox">
          <!-- Horizontal mirror of mphBarClipAlly (x → 1 - x). -->
          <path d="M 13 -12 L -12 -12 L 0 0.0424 L 0 0.9570 L 0.0109 0.9998 L 0.1909 1.0 L 0.2395 0.8839 L 0.9465 0.8837 L 1 0 L 13 -12 Z" />
        </clipPath>
      </defs>
    </svg>

    <div class="mph-row">
      <eFuse v-if="fuse" side="ally" v-bind="fuse" />
      <div
        class="mph-bar mph-bar--ally"
        :class="{ trailing: enhanced && leader === 'enemy', near: enhanced && board.allyNear && !overtime, 'mph-bar--flamed': allyFlameOn }"
      >
        <svg class="mph-svg" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <path class="mph-plate" :d="ALLY_PATH" :stroke="allyColor" />
        </svg>
        <FlameWrap
          v-if="allyFlameOn"
          :color="allyFlameColor"
          :intensity="allyFlameIntensity"
          trace-only
          v-bind="allyFlameShape"
          :spread="FLAME_SPREAD"
          :turbulence="FLAME_TURBULENCE"
          :reserve-height="FLAME_SHAPE_MAX.height"
          :radius="0"
          :speed="1.2"
          :scale="0.6"
          :spark-size="0.4"
          :rim="1.2"
          :melt="4"
          :distortion="3"
          :smoke="0"
          :ember="0.8"
          :scorch="0.2"
          class="mph-flame"
        >
          <svg class="mph-svg" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
            <path :d="ALLY_PATH" fill="var(--woth-ally)" />
          </svg>
        </FlameWrap>
        <motion.div v-if="enhanced" class="mph-ghost" :style="{ clipPath: ally.projClip }">
          <svg class="mph-svg" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
            <path :d="ALLY_PATH" fill="var(--woth-ally)" />
          </svg>
        </motion.div>
        <span class="mph-score mph-score--ally">{{ board.ally }}</span>
        <motion.div class="mph-fill" :style="{ clipPath: ally.clip, filter: ally.filter }">
          <svg class="mph-svg mph-fill-art" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
            <path :d="ALLY_PATH" fill="var(--woth-ally)" />
            <path :d="ALLY_INNER" transform="translate(8.5 2)" :fill="allyColor" filter="url(#mphInnerGlow)" />
          </svg>
          <motion.div class="mph-sweep" :style="{ left: ally.sweepLeft, opacity: ally.sweepOpacity }" />
          <span class="mph-score mph-score--ally mph-score--on-fill">{{ board.ally }}</span>
        </motion.div>
      </div>

      <eRounds
        v-if="board.rounds"
        class="mph-rounds"
        :wins="board.rounds.ally"
        :rival-wins="board.rounds.enemy"
        :target="board.rounds.target"
        :color="allyColor"
      />
      <eClock :seconds="seconds" :overtime="overtime" />
      <eRounds
        v-if="board.rounds"
        class="mph-rounds"
        :wins="board.rounds.enemy"
        :rival-wins="board.rounds.ally"
        :target="board.rounds.target"
        :color="enemyColor"
      />

      <div
        class="mph-bar mph-bar--enemy"
        :class="{ trailing: enhanced && leader === 'ally', near: enhanced && board.enemyNear && !overtime, 'mph-bar--flamed': enemyFlameOn }"
      >
        <svg class="mph-svg" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <path class="mph-plate" :d="ENEMY_PATH" :stroke="enemyColor" />
        </svg>
        <FlameWrap
          v-if="enemyFlameOn"
          :color="enemyFlameColor"
          :intensity="enemyFlameIntensity"
          trace-only
          v-bind="enemyFlameShape"
          :spread="FLAME_SPREAD"
          :turbulence="FLAME_TURBULENCE"
          :reserve-height="FLAME_SHAPE_MAX.height"
          :radius="2"
          :speed="1.2"
          :scale="0.6"
          :spark-size="0.4"
          :rim="1.2"
          :melt="4"
          :distortion="3"
          :smoke="0"
          :ember="0.8"
          :scorch="0.2"
          class="mph-flame"
        >
          <svg class="mph-svg" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
            <path :d="ENEMY_PATH" fill="var(--woth-enemy)" />
          </svg>
        </FlameWrap>
        <motion.div v-if="enhanced" class="mph-ghost" :style="{ clipPath: enemy.projClip }">
          <svg class="mph-svg" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
            <path :d="ENEMY_PATH" fill="var(--woth-enemy)" />
          </svg>
        </motion.div>
        <span class="mph-score mph-score--enemy">{{ board.enemy }}</span>
        <motion.div class="mph-fill" :style="{ clipPath: enemy.clip, filter: enemy.filter }">
          <svg class="mph-svg mph-fill-art" viewBox="0 0 271 20" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
            <path :d="ENEMY_PATH" fill="var(--woth-enemy)" />
            <path :d="ENEMY_INNER" transform="translate(1.5 2)" :fill="enemyColor" filter="url(#mphInnerGlow)" />
          </svg>
          <motion.div class="mph-sweep" :style="{ left: enemy.sweepLeft, opacity: enemy.sweepOpacity }" />
          <span class="mph-score mph-score--enemy mph-score--on-fill">{{ board.enemy }}</span>
        </motion.div>
      </div>
      <eFuse v-if="fuse" side="enemy" v-bind="fuse" />
    </div>

    <div v-if="underClockParts" class="mph-under-clock" :class="underClock.tone">
      {{ underClockParts[0] }}<span class="mph-colon">:</span>{{ underClockParts[1] }}
    </div>
    <div v-if="enhanced" class="mph-lead-track">
      <motion.div class="mph-lead-fill" :class="`lead-${leader}`" :style="{ left: leadLeft, width: leadWidth }" />
      <span class="mph-lead-center" />
    </div>
  </div>
</template>

<style scoped>
.mph {
  --near-glow: 15px;
  --mph-ink: #12191d;
  --mph-plate: rgb(18 25 29 / 0.86);
  --mph-light: #f8f7f6;
  --mph-time: #ffd85c;
  --mph-display: MatchProgressDisplay, Normalidad, system-ui, sans-serif;

  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  font-family: var(--font-primary);
  color: var(--text-main);
  container-type: size;
  user-select: none;
  overflow: visible;
}
.mph-defs {
  position: absolute;
  width: 0;
  height: 0;
}

/* One unit of the drawing. The widest row is 680 units wide. A container cannot use its own query units, so the unit
   starts on the children. */
.mph > * {
  --u: min(100cqw / 680, 100cqh / 60.6);
  --middle-to-top: calc(var(--u) * -30.3);
}

.mph-row {
  position: absolute;
  top: calc(50% + var(--middle-to-top));
  right: 0;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(var(--u) * 2.4);
  height: calc(var(--u) * 32);
}

.mph-bar {
  position: relative;
  z-index: 1;
  flex: none;
  width: calc(var(--u) * 271);
  height: calc(var(--u) * 20);
}
/* The lower edges of the plates and the bars are on one line. */
.mph-rounds {
  margin-bottom: calc(var(--u) * 5);
}
/* FlameWrap: sibling before fill, wraps the bar shape so flames trace it. */
.mph-flame {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 0;
}
/* Ally: clip to the Asset 12 bar shape; the path extends above the bar so
   top flames aren't cut, but bottom/side glow follows the parallelogram. */
.mph-bar--ally .mph-flame {
  clip-path: url(#mphBarClipAlly);
}
.mph-bar--enemy .mph-flame {
  clip-path: url(#mphBarClipEnemy);
}
.mph-bar--ally {
  --glow: var(--woth-ally);
}
.mph-bar--enemy {
  --glow: var(--woth-enemy);
}
.mph-plate {
  fill: var(--mph-plate);
  stroke-width: 0.5px;
}
/* Leader emphasis: dim the trailing side so ordinal is pre-attentive. The score keeps its full contrast. */
.mph-fill-art {
  transition: opacity 0.2s;
}
.mph-bar.trailing .mph-fill-art {
  opacity: 0.5;
}
.mph-bar.trailing .mph-ghost {
  opacity: 0.13;
}
/* Proximity*/
.mph-bar.near {
  animation: mph-pulse 0.85s ease-in-out infinite;
}
/* Attention grabber, I estimate this will suffice to be noticeble enough vua peripheral vision */
@keyframes mph-pulse {
  0%,
  100% {
    filter: drop-shadow(0 0 calc(var(--near-glow) * 0.25) var(--glow));
  }
  50% {
    filter: drop-shadow(0 0 var(--near-glow) var(--glow))
      drop-shadow(0 0 calc(var(--near-glow) * 2) var(--glow)) brightness(1.15);
  }
}
.mph-svg {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}
.mph-fill {
  position: absolute;
  inset: 0;
  overflow: hidden;
  will-change: clip-path, filter;
}
/* Pace ghost: */
.mph-ghost {
  position: absolute;
  inset: 0;
  overflow: hidden;
  opacity: 0.26;
  pointer-events: none;
}

.mph-sweep {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 26%;
  transform: translateX(-50%);
  background: linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.6) 50%, transparent 100%);
  mix-blend-mode: screen;
  pointer-events: none;
}

/* The digits of the font sit above the middle of their line. */
.mph-score {
  position: absolute;
  top: calc(50% + var(--u) * 0.65);
  transform: translateY(-50%);
  font-family: var(--mph-display);
  font-size: calc(var(--u) * 11);
  font-weight: 700;
  line-height: 1;
  color: var(--mph-light);
  white-space: nowrap;
}
.mph-score--ally {
  right: calc(var(--u) * 7.5);
}
.mph-score--enemy {
  left: calc(var(--u) * 7.5);
}
/* The fill cuts this copy of the score, so the color changes where the fill ends. */
.mph-score--ally.mph-score--on-fill {
  color: var(--on-ally);
}
.mph-score--enemy.mph-score--on-fill {
  color: var(--on-enemy);
}
.mph-bar.trailing .mph-score--on-fill {
  color: var(--mph-light);
}

/* Clear of the tallest clock tile at the peak of a beat, and at the same place in every state. */
.mph-under-clock {
  position: absolute;
  z-index: 4;
  top: calc(50% + var(--middle-to-top) + var(--u) * 36.2);
  right: 0;
  left: 0;
  text-align: center;
  font-family: var(--mph-display);
  font-size: calc(var(--u) * 6);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 1;
  color: var(--mph-light);
  text-shadow: 0 0 1px var(--mph-ink), 0 0 2px var(--mph-ink), 0 0 5px var(--mph-ink);
}
.mph-under-clock.ally {
  color: var(--woth-ally);
}
.mph-under-clock.enemy {
  color: var(--woth-enemy);
}
/* The tabular colon of the font is as wide as a digit. */
.mph-colon {
  font-variant-numeric: normal;
}
.mph-lead-track {
  position: absolute;
  top: calc(50% + var(--middle-to-top) + var(--u) * 44.6);
  left: calc(50% - var(--u) * 206.5);
  width: calc(var(--u) * 413);
  height: calc(var(--u) * 3.6);
  background: var(--mph-plate);
}
.mph-lead-fill {
  position: absolute;
  top: 0;
  bottom: 0;
}
.mph-lead-fill.lead-ally {
  background: var(--woth-ally);
  box-shadow: inset 0 0 2px 0 rgba(255, 255, 255, 0.5);
}
.mph-lead-fill.lead-enemy {
  background: var(--woth-enemy);
  box-shadow: inset 0 0 2px 0 rgba(255, 255, 255, 0.5);
}
.mph-lead-fill.lead-tie {
  display: none;
}
.mph-lead-center {
  position: absolute;
  left: 50%;
  top: -1px;
  bottom: -1px;
  width: calc(var(--u) * 0.8);
  transform: translateX(-50%);
  background: var(--mph-light);
}
</style>
