<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icons, { type IconKind } from "../../components/ui/Icons.vue";
import { vTip } from "../inspector/tooltip";
import { calibStage, formatCombo, hostHotkeys, hostState, primaryDisplay, stageMetrics } from "../overlayClient";
import { formatBytes } from "../formatBytes";
import { useI18n } from "../../composables/useI18n";

const { t } = useI18n();

const MARGIN = 16;

//Stage state
const STATE_ICON: Record<string, IconKind> = {
  locked: "lock",
  calibrate: "calibration",
  interactive: "interactive",
};

const stateIcon = computed(() => STATE_ICON[hostState.value] ?? "lock");

const stateLabel = computed(() => {
  if (hostState.value === "calibrate") return t("stageui.state.calibrate", { n: calibStage.value });
  return t(hostState.value === "interactive" ? "stageui.state.interactive" : "stageui.state.locked");
});

const stateTip = computed(() => {
  const lock = formatCombo(hostHotkeys.lock);
  const interactive = formatCombo(hostHotkeys.interactive);
  if (hostState.value === "calibrate") {
    return t("stageui.perf.calibrateTip", { n: calibStage.value, combo: lock });
  }
  if (hostState.value === "interactive") {
    return t("stageui.perf.interactiveTip", { combo: interactive });
  }
  return t("stageui.perf.lockedTip", { lock, interactive });
});

const fps = ref<number | null>(null);
let frames = 0;
let windowStart = 0;
let raf = 0;

function countFrame(now: number): void {
  if (!windowStart) windowStart = now;
  frames++;
  if (now - windowStart >= 1000) {
    fps.value = Math.round((frames * 1000) / (now - windowStart));
    frames = 0;
    windowStart = now;
  }
  raf = requestAnimationFrame(countFrame);
}

onMounted(() => {
  raf = requestAnimationFrame(countFrame);
});

onBeforeUnmount(() => cancelAnimationFrame(raf));

function formatPercent(value: number | null | undefined): string {
  if (value == null) return "—";
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}%`;
}

const renderer = computed(() => stageMetrics.value?.renderer ?? null);
const gpuProcess = computed(() => stageMetrics.value?.gpuProcess ?? null);

const cpuTotal = computed(() => {
  const parts = [renderer.value?.cpu, gpuProcess.value?.cpu].filter((v): v is number => typeof v === "number");
  return parts.length ? parts.reduce((sum, v) => sum + v, 0) : null;
});

const ramText = computed(() =>
  renderer.value || gpuProcess.value ? formatBytes((renderer.value?.ram ?? 0) + (gpuProcess.value?.ram ?? 0)) : "—",
);

const cpuTip = computed(() =>
  t("stageui.perf.cpuTip", {
    renderer: formatPercent(renderer.value?.cpu),
    gpu: formatPercent(gpuProcess.value?.cpu),
  }),
);

const ramTip = computed(() =>
  t("stageui.perf.ramTip", {
    renderer: renderer.value ? formatBytes(renderer.value.ram) : "—",
    gpu: gpuProcess.value ? formatBytes(gpuProcess.value.ram) : "—",
  }),
);

const gpuTip = computed(() =>
  gpuProcess.value?.gpu == null
    ? t("stageui.perf.gpuUnavailable")
    : t("stageui.perf.gpuTip", { engine: gpuProcess.value.engine ?? "3D" }),
);

const style = computed(() => {
  const d = primaryDisplay.value;
  return d
    ? { left: `${d.x + MARGIN}px`, top: `${d.y + d.h - MARGIN}px` }
    : { left: `${MARGIN}px`, top: `calc(100% - ${MARGIN}px)` };
});
</script>

<template>
  <div class="perf-host stage-ui" :style="style">
    <div class="info-tab">
      <span class="seg seg--name">
        <Icons kind="app-icon" size="small" color="var(--ico)" />
        <span class="name">{{ t("stageui.perf.name") }}</span>
      </span>
      <span v-tip="cpuTip" class="seg seg--metric">
        <Icons kind="cpu" size="small" color="var(--ico)" />
        <span class="seg-text">{{ formatPercent(cpuTotal) }}</span>
      </span>
      <span v-tip="ramTip" class="seg seg--metric">
        <Icons kind="memory" size="small" color="var(--ico)" />
        <span class="seg-text">{{ ramText }}</span>
      </span>
      <span v-tip="gpuTip" class="seg seg--metric">
        <Icons kind="monitor" size="small" color="var(--ico)" />
        <span class="seg-text">{{ formatPercent(gpuProcess?.gpu) }}</span>
      </span>
      <span v-tip="t('stageui.perf.fpsTip')" class="seg seg--metric">
        <span class="seg-text">{{ fps ?? "—" }} FPS</span>
      </span>
      <span v-tip="stateTip" class="seg seg--state" :class="`is-${hostState}`">
        <Icons :kind="stateIcon" size="small" color="var(--state-ico)" />
        <span class="seg-text">{{ stateLabel }}</span>
      </span>
    </div>
  </div>
</template>

<style scoped>
.perf-host {
  position: absolute;
  z-index: 25;
  transform: translateY(-100%);
  user-select: none;
}
.info-tab {
  --ico: var(--text-muted);
  height: 20px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: stretch;
  overflow: hidden;
  white-space: nowrap;
  background: var(--black-1-a);
  backdrop-filter: blur(10px);
  border: 1px solid var(--base-600);
  corner-shape: bevel;
  border-radius: 6px 0 6px 0;
}

.seg {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 var(--space-2);
  min-width: 0;
}

.seg + .seg {
  border-left: 1px solid var(--base-600);
}

.name {
  font-family: var(--font-primary);
  font-size: var(--main-font-size-4);
  font-weight: var(--font-weight-2);
  line-height: 1;
  color: var(--text-muted);
}

/* Same tints the overlay info bar uses for these states. */
.seg--state {
  --state-ico: var(--text-muted);
  flex: none;
}

.seg--state .seg-text {
  color: inherit;
}

.seg--state.is-locked {
  color: var(--text-muted);
}

.seg--state.is-calibrate {
  --state-ico: var(--canary-yellow);
  background: rgba(255, 248, 122, 0.08);
  color: var(--canary-yellow);
}

.seg--state.is-interactive {
  --state-ico: var(--accent-200);
  background: rgba(132, 255, 177, 0.08);
  color: var(--accent-200);
}

.seg-text {
  font-family: var(--font-microcopy);
  font-size: var(--secondary-font-size-4);
  font-weight: var(--font-weight-3);
  line-height: 1;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
</style>
