<script setup lang="ts">
import { computed, watch } from "vue";
import "fuse_ui/ui/tokens.css";
import eCell from "./eCell.vue";
import eCellSimplified from "./eCellSimplified.vue";
import eRail from "./eRail.vue";
import { loadDisplayFont } from "./ui/displayFont.mjs";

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
  /** Short name of the vehicle, or "" when it is not known. */
  callsign: string;
  isPlayer: boolean;
  hasBomb: boolean;
  isSelf: boolean;
  squad: number;
  /** In the squad of the local player. */
  squadMate: boolean;
  leader: boolean;
}
interface ClassGroup {
  role: string;
  cells: Cell[];
}
interface Board {
  inMatch: boolean;
  /** The Rail layout has an animation at the start and at the end of a match. */
  phase?: "before" | "live" | "after";
  showNames?: boolean;
  layout?: "scoreboard" | "rail" | "simplified";
  /** The class groups of each row, from top to bottom. */
  allies: ClassGroup[][];
  enemies: ClassGroup[][];
  /** User-picked team colours, "#RRGGBB". */
  allyColor?: string;
  enemyColor?: string;
}

// `assetBase` is injected by the overlay host (VueOverlay) - absolute URL of this
// plugin's served root, e.g. "http://127.0.0.1:PORT/overlay-asset/hud_scoreboard".
const props = defineProps<{ data: Partial<{ board: Board }>; assetBase?: string }>();

const assetRoot = computed(() => `${props.assetBase ?? ""}/assets`);
watch(assetRoot, (root) => loadDisplayFont(root), { immediate: true });

const board = computed<Board>(() => props.data?.board ?? { inMatch: false, allies: [], enemies: [] });
const inMatch = computed(() => !!board.value.inMatch);
const showNames = computed(() => !!board.value.showNames);
const layout = computed(() => {
  const picked = board.value.layout;
  return picked === "scoreboard" || picked === "simplified" ? picked : "rail";
});
const allyColor = computed(() => board.value.allyColor || "");
const enemyColor = computed(() => board.value.enemyColor || "");
// Everything below reads these two tokens, so overriding them here recolours the whole board.
const teamVars = computed(() => ({
  ...(allyColor.value ? { "--woth-ally": allyColor.value } : {}),
  ...(enemyColor.value ? { "--woth-enemy": enemyColor.value } : {}),
}));
const cellRows = (team: ClassGroup[][]): Cell[][] => team.map((row) => row.flatMap((g) => g.cells));
const allyCells = computed(() => cellRows(board.value.allies));
const enemyCells = computed(() => cellRows(board.value.enemies));
// The longest row sets the cell width for both sides.
const stripVars = computed(() => ({
  "--cells": Math.max(1, ...[...allyCells.value, ...enemyCells.value].map((row) => row.length)),
  "--groups": Math.max(1, ...[...board.value.allies, ...board.value.enemies].map((row) => row.length)),
}));

const CLASS_ROLES = new Set(["assault", "defender", "marksman", "support"]);
function classIcon(role: string): { "--icon": string } | undefined {
  return CLASS_ROLES.has(role) ? { "--icon": `url("${assetRoot.value}/icons/class/${role}.svg")` } : undefined;
}
</script>

<template>
  <div v-if="inMatch" class="hsb" :class="`hsb--${layout}`" :style="[teamVars, stripVars]">
    <template v-if="layout === 'simplified'">
      <div class="hsb-side hsb-ally">
        <div v-for="(row, ri) in allyCells" :key="ri" class="hsb-row" :style="{ zIndex: -ri }">
          <div v-for="(c, i) in row" :key="'a' + i" class="hsb-icon">
            <eCellSimplified :cell="c" :asset-base="assetBase ?? ''" side="ally" :team-color="allyColor" />
          </div>
        </div>
      </div>
      <div class="hsb-centre" />
      <div class="hsb-side hsb-enemy">
        <div v-for="(row, ri) in enemyCells" :key="ri" class="hsb-row" :style="{ zIndex: -ri }">
          <div v-for="(c, i) in row" :key="'e' + i" class="hsb-icon">
            <eCellSimplified :cell="c" :asset-base="assetBase ?? ''" side="enemy" :team-color="enemyColor" />
          </div>
        </div>
      </div>
    </template>

    <eRail
      v-else-if="layout === 'rail'"
      :allies="board.allies"
      :enemies="board.enemies"
      :asset-root="assetRoot"
      :show-names="showNames"
      :ally-color="allyColor || '#7ABFDF'"
      :enemy-color="enemyColor || '#FF6D46'"
      :phase="board.phase ?? 'live'"
    />

    <template v-else>
      <div class="hsb-side hsb-ally">
        <div v-for="(row, ri) in board.allies" :key="ri" class="hsb-row" :style="{ zIndex: -ri }">
          <div v-for="(g, gi) in row" :key="'a' + gi" class="hsb-group">
            <div v-for="(c, ci) in g.cells" :key="'a' + gi + '-' + ci" class="hsb-slot">
              <eCell :cell="c" :asset-base="assetBase ?? ''" side="ally" :team-color="allyColor" />
              <div v-if="showNames" class="hsb-name">{{ c.name }}</div>
            </div>
            <span v-if="classIcon(g.role)" class="hsb-class" :style="classIcon(g.role)" />
          </div>
        </div>
      </div>

      <div class="hsb-centre" />

      <div class="hsb-side hsb-enemy">
        <div v-for="(row, ri) in board.enemies" :key="ri" class="hsb-row" :style="{ zIndex: -ri }">
          <div v-for="(g, gi) in row" :key="'e' + gi" class="hsb-group">
            <span v-if="classIcon(g.role)" class="hsb-class" :style="classIcon(g.role)" />
            <div v-for="(c, ci) in g.cells" :key="'e' + gi + '-' + ci" class="hsb-slot">
              <eCell :cell="c" :asset-base="assetBase ?? ''" side="enemy" :team-color="enemyColor" />
              <div v-if="showNames" class="hsb-name">{{ c.name }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.hsb {
  width: 100%;
  height: 100%;
  display: flex;
  font-family: var(--font-primary);
  color: var(--text-main);
  container-type: size;
  user-select: none;
  --font-display: NormalidadExtended, var(--font-primary);
}

/* Strip layout */
.hsb--scoreboard {
  /* Cells track overlay height but stop growing past the cap, so a tall
     overlay adds breathing room instead of scaling the tiles up forever. */
  --cell-h: clamp(20px, 100cqh, 72px);
  --class-w: clamp(10px, var(--cell-h) * 0.25, 18px);
  --gap: clamp(2px, 0.5cqw, 6px);
  --group-gap: clamp(4px, 1cqw, 13px);
  --centre-w: clamp(32px, 8cqw, 120px);
  /* All cells on both sides have one width, so that equal health gives bars of equal length. The cells share what the
     class icons and the gaps leave of one side. */
  --side-w: calc((100cqw - var(--centre-w)) / 2);
  --fixed-w: calc(
    var(--groups) * var(--class-w) + var(--cells) * var(--gap) + (var(--groups) - 1) * var(--group-gap)
  );
  --cell-w: clamp(14px, (var(--side-w) - var(--fixed-w)) / var(--cells), var(--cell-h) * 2.1);
  align-items: center;
}
/* One row high. The next row goes below the overlay, so that the first row keeps its size and position. */
.hsb-side {
  flex: 1 1 0;
  min-width: 0;
  height: var(--cell-h);
  display: flex;
  flex-direction: column;
  gap: var(--gap);
  isolation: isolate;
}
.hsb-ally {
  align-items: flex-start;
}
.hsb-enemy {
  align-items: flex-end;
}
/* An upper row is in front of the next one, so that the flame of a leader does not cover the health bars above it. */
.hsb-row {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--group-gap);
}
.hsb-centre {
  flex: 0 0 var(--centre-w);
}

.hsb-group {
  display: flex;
  align-items: center;
  gap: var(--gap);
  flex: none;
}

.hsb-class {
  flex: none;
  align-self: flex-start;
  width: var(--class-w);
  height: var(--class-w);
  filter: drop-shadow(0 1px 1px var(--black-1));
}
/* A mask also cuts the filter of its own element, so the shadow is on the parent. The colour is solid, because the
   shadow would show through a transparent icon. */
.hsb-class::before {
  content: "";
  display: block;
  width: 100%;
  height: 100%;
  background: color-mix(in srgb, var(--woth-ally) 65%, var(--black-1));
  mask: var(--icon) center / contain no-repeat;
}
.hsb-enemy .hsb-class::before {
  background: color-mix(in srgb, var(--woth-enemy) 65%, var(--black-1));
}

.hsb-slot {
  position: relative;
  height: var(--cell-h);
  flex: none;
  width: var(--cell-w);
}

.hsb-name {
  position: absolute;
  left: 0;
  right: 0;
  /* Sits above the health bar: the clamp must match the height of .ecell-hp in eCell.vue. */
  bottom: calc(clamp(4px, var(--cell-h) * 0.11, 8px) + 3px);
  z-index: 5;
  text-align: center;
  font-family: var(--font-microcopy);
  font-size: clamp(6px, calc(var(--cell-h) * 0.2), 11px);
  color: var(--text-main);
  text-shadow: 0 1px 2px var(--black-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 3px;
  pointer-events: none;
}

/* Simplified layout: class icons only, HP encoded by their fill level. */
.hsb--simplified {
  --icon-h: clamp(14px, 80cqh, 40px);
  align-items: center;
  justify-content: center;
  gap: 0;
}
/* Sides hug their icons instead of stretching, so the centre split is the
   clamped gap below rather than whatever width the overlay happens to be. */
.hsb--simplified .hsb-side {
  flex: 0 0 auto;
  height: var(--icon-h);
  /* The squad mark of an icon is in this gap. */
  gap: calc(var(--space-2) * 2);
}
.hsb--simplified .hsb-row {
  gap: clamp(3px, 1cqw, 10px);
}
/* A shorter row stays next to the centre. */
.hsb--simplified .hsb-ally {
  align-items: flex-end;
}
.hsb--simplified .hsb-enemy {
  align-items: flex-start;
}
.hsb--simplified .hsb-centre {
  flex: 0 0 clamp(16px, 4cqw, 64px);
}
.hsb-icon {
  flex: none;
  height: var(--icon-h);
  aspect-ratio: 1;
}
</style>
