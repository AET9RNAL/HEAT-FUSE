<script setup lang="ts">
/**
 * Read-only roster of everything loaded on this stage
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import StagePanel from "./StagePanel.vue";
import Icons from "../../components/ui/Icons.vue";
import { motion } from "motion-v";
import { Dynamics } from "../../composables/useMotion";
import { vTip } from "../inspector/tooltip";
import { overlays, stageRoster } from "../overlayClient";
import { pluginListOpen, pluginListPos, selectOverlay, selectedId } from "../stageState";
import { areaAt, areaOf, displays, keepInside, mainScreen, panelMaxHeight } from "../screens";
import { hiddenOverlays } from "../hiddenOverlays";
import { useI18n } from "../../composables/useI18n";

const { t, has } = useI18n();

const PANEL_W = 300;

const root = ref<HTMLElement | null>(null);
const query = ref("");
const expanded = ref(new Set<string>());

const rows = computed(() => {
  const q = query.value.trim().toLowerCase();
  const list = q
    ? stageRoster.value.filter((p) => p.name.toLowerCase().includes(q) || p.plugin_id.includes(q))
    : stageRoster.value;
  // Loaded plugins first, then alphabetical - the roster includes disabled ones.
  return [...list].sort((a, b) => {
    const rank = (s: string): number => (s === "active" ? 0 : s === "error" ? 1 : 2);
    return rank(a.status) - rank(b.status) || a.name.localeCompare(b.name);
  });
});

function toggle(id: string): void {
  if (expanded.value.has(id)) expanded.value.delete(id);
  else expanded.value.add(id);
  expanded.value = new Set(expanded.value);
}

type RosterPlugin = (typeof stageRoster.value)[number];

function stageLabel(p: RosterPlugin): string {
  if (!p.requires_calibration) return "—";
  if (p.current_stage) return `${p.current_stage}/${p.calibration_stages}`;
  const count = p.calibration_stages;
  return t(count > 1 ? "stageui.plugins.stages" : "stageui.plugins.stagesOne", { count });
}

/** The state comes from the runtime, which can be newer than the App and send one with no text here. */
function stateLabel(p: RosterPlugin): string {
  const state = p.in_setup ? "setup" : p.state;
  const key = `stageui.plugins.state.${state}`;
  return has(key) ? t(key) : state;
}

function overlayLabel(overlayId: string): string {
  return overlayId.split(":")[1] ?? overlayId;
}

function overlayKnown(overlayId: string): boolean {
  return overlays.has(overlayId);
}

const offStage = computed(() => new Map(hiddenOverlays.value.map((h) => [h.overlayId, h.display])));

function offStageTip(overlayId: string): string {
  const d = offStage.value.get(overlayId);
  return d ? t("stageui.plugins.offStageTip", { n: d.index }) : t("stageui.plugins.offStageAnyTip");
}

const MARGIN = 24;

/** Top-left of the primary display. */
function defaultPos(): { x: number; y: number } {
  const a = mainScreen();
  return { x: a.x + MARGIN, y: a.y + MARGIN };
}

const panelStyle = computed(() => {
  const p = pluginListPos.value ?? defaultPos();
  return { left: `${p.x}px`, top: `${p.y}px`, maxHeight: `${panelMaxHeight(p.x, p.y, PANEL_W, MARGIN)}px` };
});

let isDragging = false;
let startPtr = { x: 0, y: 0 };
let startPos = { x: 0, y: 0 };

/** Keeps the panel inside one display: the one under the pointer while dragging, else the one that holds most of it. */
function clampToScreen(x: number, y: number, pointer?: { x: number; y: number }): { x: number; y: number } {
  const box = { x, y, w: PANEL_W, h: root.value?.offsetHeight ?? 0 };
  return keepInside(box, pointer ? areaAt(pointer.x, pointer.y) : areaOf(box));
}

// A saved position can land off-screen if the displays changed since.
function onResize(): void {
  const p = pluginListPos.value;
  if (p) pluginListPos.value = clampToScreen(p.x, p.y);
}

watch(displays, onResize);
onMounted(() => window.addEventListener("resize", onResize));
onBeforeUnmount(() => window.removeEventListener("resize", onResize));

function onHeaderDown(e: PointerEvent): void {
  if ((e.target as HTMLElement).closest("button")) return;
  const box = root.value?.getBoundingClientRect();
  if (!box) return;
  isDragging = true;
  startPtr = { x: e.clientX, y: e.clientY };
  startPos = { x: box.left, y: box.top };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  e.preventDefault();
}

function onHeaderMove(e: PointerEvent): void {
  if (!isDragging) return;
  pluginListPos.value = clampToScreen(
    startPos.x + (e.clientX - startPtr.x),
    startPos.y + (e.clientY - startPtr.y),
    { x: e.clientX, y: e.clientY },
  );
}

function onHeaderUp(): void {
  isDragging = false;
}
</script>

<template>
  <aside v-if="pluginListOpen" ref="root" v-ftue="'stage-plugins'" class="plugin-list stage-ui" :style="panelStyle">
    <StagePanel class="pl-panel" :cut="8" blur>
      <header
        class="pl-header"
        @pointerdown="onHeaderDown"
        @pointermove="onHeaderMove"
        @pointerup="onHeaderUp"
      >
        <span class="pl-title">{{ t("appnav.plugins") }}</span>
        <span class="pl-count">{{ rows.length }}</span>
        <button type="button" class="pl-close" :title="t('common.close')" @click="pluginListOpen = false">
          <Icons kind="cross" size="small" color="var(--ico)" />
        </button>
      </header>

      <input v-model="query" class="pl-search" type="text" :placeholder="t('stageui.plugins.filter')" />

      <div class="pl-body">
        <div v-for="p in rows" :key="p.plugin_id" class="pl-group">
          <button type="button" class="pl-row" @click="toggle(p.plugin_id)">
            <motion.span
              class="row-caret"
              :class="{ empty: !p.overlay_ids.length }"
              :initial="false"
              :animate="{ rotate: expanded.has(p.plugin_id) ? 0 : -90 }"
              :transition="Dynamics.snappy"
            >
              <Icons kind="chevron-down" size="small" color="var(--text-muted)" />
            </motion.span>
            <span class="dot" :class="p.status"></span>
            <span class="row-name">{{ p.name }}</span>
            <span class="row-ver">{{ p.version }}</span>
            <span
              v-tip="t(p.requires_calibration ? 'stageui.plugins.stageTip' : 'stageui.plugins.noStageTip')"
              class="row-stage"
            >{{ stageLabel(p) }}</span>
            <span class="row-state" :class="p.state">{{ stateLabel(p) }}</span>
          </button>

          <div v-if="expanded.has(p.plugin_id)" class="pl-children">
            <button
              v-for="oid in p.overlay_ids"
              :key="oid"
              type="button"
              class="pl-child"
              :class="{ active: selectedId === oid, missing: !overlayKnown(oid) }"
              :disabled="!overlayKnown(oid)"
              @click="selectOverlay(oid)"
            >
              <Icons kind="overlay" size="small" color="var(--ico)" />
              <span class="child-name">{{ overlayLabel(oid) }}</span>
              <span v-if="offStage.has(oid)" v-tip="offStageTip(oid)" class="child-off">{{ t("stageui.plugins.offStage") }}</span>
            </button>
            <p v-if="!p.overlay_ids.length" class="pl-empty">{{ t("stageui.plugins.noOverlays") }}</p>
          </div>
        </div>
        <p v-if="!rows.length" class="pl-empty">{{ t("stageui.plugins.empty") }}</p>
      </div>
    </StagePanel>
  </aside>
</template>

<style scoped>
.plugin-list {
  user-select: none;
  -webkit-user-select: none;
  position: fixed;
  width: 300px;
  display: flex;
  z-index: 15;
  color: var(--text-main);
  font-family: var(--font-primary);
}

.pl-panel {
  width: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.pl-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3);
  border-bottom: 1px solid var(--black-3);
  cursor: move;
  touch-action: none;
  user-select: none;
}

.pl-title {
  flex: 1;
  font-size: var(--main-font-size-3);
  font-weight: var(--font-weight-2);
}

.pl-count {
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-4);
  color: var(--text-muted);
}

.pl-close {
  --ico: var(--text-muted);
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  corner-shape: bevel;
  border-radius: 6px 0 6px 0;
}

.pl-close:hover {
  --ico: var(--text-main);
  background: rgba(255, 255, 255, 0.06);
}

.pl-search {
  flex: none;
  height: 26px;
  margin: var(--space-2) var(--space-3);
  padding: 0 var(--space-2);
  border: none;
  outline: none;
  background: var(--black-2-a);
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-4);
  color: var(--text-main);
  corner-shape: bevel;
  border-radius: 8px 0 8px 0;
}

.pl-search::placeholder { color: var(--base-600); }

.pl-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 var(--space-2) var(--space-2);
  scrollbar-width: thin;
  scrollbar-color: var(--black-3) transparent;
}

.pl-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  height: 28px;
  padding: 0 var(--space-1);
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.pl-row:hover { background: rgba(255, 255, 255, 0.04); }

.row-caret {
  flex: none;
  display: flex;
  line-height: 0;
}

.row-caret.empty { opacity: 0.25; }

.dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--base-600);
}

.dot.active { background: var(--accent-200); }
.dot.error { background: var(--error-highlight); }
.dot.loading, .dot.pending { background: var(--warning-color); }

.row-name {
  flex: 1;
  min-width: 0;
  font-size: var(--main-font-size-4);
  color: var(--text-main);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-ver,
.row-stage {
  flex: none;
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-5);
  color: var(--base-600);
}

.row-state {
  flex: none;
  padding: 1px var(--space-1);
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-5);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  background: var(--black-2-a);
}

.row-state.calibrate { color: var(--accent-200); }
.row-state.interactive { color: var(--accent-150); }
.row-state.error { color: var(--error-highlight); }

.pl-children {
  display: flex;
  flex-direction: column;
  padding-left: var(--space-4);
}

.pl-child {
  --ico: var(--text-muted);
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 24px;
  padding: 0 var(--space-1);
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  text-align: left;
  corner-shape: bevel;
  border-radius: 6px 0 6px 0;
}

.pl-child:hover:not(:disabled) {
  --ico: var(--text-main);
  background: rgba(255, 255, 255, 0.04);
  color: var(--text-main);
}

.pl-child.active { --ico: var(--accent-200); color: var(--accent-200); }
.pl-child.missing { opacity: 0.4; cursor: not-allowed; }

.child-name {
  flex: 1;
  min-width: 0;
  font-size: var(--main-font-size-4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.child-kind {
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-5);
  color: var(--base-600);
}

.child-off {
  flex: none;
  padding: 0 var(--space-1);
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-5);
  color: var(--accent-200);
  border: 1px dashed var(--accent-200);
  corner-shape: bevel;
  border-radius: 4px 0 4px 0;
}

.pl-empty {
  margin: 0;
  padding: var(--space-2);
  font-family: var(--font-microcopy);
  font-size: var(--main-font-size-4);
  color: var(--base-600);
}
</style>
