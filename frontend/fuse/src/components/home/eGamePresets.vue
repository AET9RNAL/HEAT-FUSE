<script setup lang="ts">
import { computed, onMounted, ref, toRef } from 'vue'
import { motion } from 'motion-v'
import eButton from '../inputs/eButton.vue'
import Icons from '../ui/Icons.vue'
import eRichText from '../ui/eRichText.vue'
import CompatTag from '../marketplace/CompatTag.vue'
import { useAppStore } from '../../stores/app'
import type { OverridePreset, OverridePresetKind, PluginRecord } from '../../stores/plugins'
import { useFuseConnection } from '../../composables/useFuseConnection'
import { useGameChanges } from '../../composables/useGameChanges'
import { ALL_GROUPS, usePresetBrowser, type BrowserGroup } from '../../composables/usePresetBrowser'
import { useLazyPreviews } from '../../composables/useLazyPreviews'
import { useI18n } from '../../composables/useI18n'
import { overrideView, presetLabel, presetView, type PresetView } from '../../utils/overrideState'
import { Dynamics } from '../../composables/useMotion'
import { KIND_ICON, gameCompat, pluginKinds } from './gameChanges'


const props = defineProps<{
    plugin: PluginRecord
    picking: string | null | undefined
    slowPick: boolean
    pickError: string
}>()

const emit = defineEmits<{
    back: []
    /** Adds a preset to its group, or takes it out. */
    toggle: [preset: string, on: boolean]
}>()

const { t } = useI18n()
const appStore = useAppStore()
const { connected } = useFuseConnection()
const { held } = useGameChanges()

const browser = usePresetBrowser(toRef(props, 'plugin'))
const { query, open, grouped, groups, sections, total, hitCount, pickedGroups, searching, split } = browser

const view = computed(() => overrideView(props.plugin.overrides!, appStore.gameRunning))
const presets = computed(() => props.plugin.overrides?.presets ?? [])
const kinds = computed(() => pluginKinds(props.plugin))
const filter = ref<OverridePresetKind | null>(null)
const heldSet = computed(() => new Set(held.value?.pack?.presets ?? []))

const canPick = computed(() => connected.value && props.picking === undefined && view.value.kind !== 'unknown')
const pad = (n: number) => String(n).padStart(2, '0')

/** The cards of a section: the hits, then the kind filter. */
const cardsOf = (g: BrowserGroup) => g.hits.filter(p => !filter.value || p.kind === filter.value)
const cardView = (p: OverridePreset): PresetView =>
    presetView(props.plugin.overrides!, props.plugin.plugin_id, p.id, appStore.gameRunning, heldSet.value)

/** A card under the pointer in a group with another pick: it shows what it replaces. */
const hovered = ref<string | null>(null)
function swapsFor(p: OverridePreset, g: BrowserGroup, v: PresetView): boolean {
    return hovered.value === p.id && v.state === 'idle' && !!g.pick && g.pick.preset !== p.id && canPick.value
}

function onCard(p: OverridePreset, v: PresetView) {
    if (!canPick.value || v.state === 'blocked' || v.state === 'problem') return
    emit('toggle', p.id, v.state !== 'picked')
}

function onNone(g: BrowserGroup) {
    if (!canPick.value || !g.pick?.preset) return
    emit('toggle', g.pick.preset, false)
}

const stateText = computed(() => t(`components.plugin.overrides.text.${view.value.kind}`, { preset: presetLabel(view.value, props.plugin.name) }))
const showReason = computed(() => !!view.value.reason && (view.value.kind === 'failed' || view.value.kind === 'outdated'))
const tagText = computed(() => t(`components.plugin.overrides.short.${view.value.kind}`))
const shortText = (kind: string) => t(`components.plugin.overrides.short.${kind}`)

function badgeOf(p: OverridePreset, g: BrowserGroup, v: PresetView): string {
    if (v.state === 'picked') return shortText(v.kind)
    if (v.state === 'removing') return t('apphome.gameChanges.removingBadge')
    if (v.state === 'blocked') return t('apphome.gameChanges.blockedBadge')
    if (swapsFor(p, g, v)) return t('apphome.gameChanges.swapBadge')
    return ''
}

function reasonOf(p: OverridePreset, g: BrowserGroup, v: PresetView): string {
    if (v.state === 'blocked') return v.reason
    if (swapsFor(p, g, v)) return t('apphome.gameChanges.replaces', { preset: g.pickName })
    return ''
}

function countText(g: BrowserGroup): string {
    return searching.value ? t('apphome.gameChanges.hitsOf', { hits: g.hits.length, count: g.presets.length }) : String(g.presets.length)
}

const scrollEl = ref<HTMLElement | null>(null)
const { previews, track } = useLazyPreviews(toRef(props, 'plugin'), scrollEl)

const searchEl = ref<HTMLInputElement | null>(null)
onMounted(() => searchEl.value?.focus())

/** Escape in a filled search field clears the query. The window closes on the next Escape. */
function onSearchKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !query.value) return
    e.stopPropagation()
    query.value = ''
}

// motion-v writes the colors it animates inline, and an inline color beats a state class. So motion owns every color
// that a state changes (the rail background, the card border), and the state picks the target from the CSS tokens.
const token = (name: string, fallback: string): string =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
const COLOR = {
    line: 'rgba(82, 82, 82, 1)',
    hover: 'rgba(179, 179, 179, 1)',
    clear: 'rgba(242, 242, 242, 0)',
    lift: 'rgba(242, 242, 242, 0.05)',
    main: token('--text-main', 'rgba(242, 242, 242, 1)'),
    ok: token('--accent-200', 'rgb(143, 255, 184)'),
    wait: token('--accent-600', 'rgb(255, 248, 122)'),
    bad: token('--error-highlight', 'rgba(255, 106, 98, 1)'),
}
const HOVER = { borderColor: COLOR.hover }
const RAIL_HOVER = { backgroundColor: COLOR.lift }
const FAST = { duration: 0.15 }
const railFill = (selected: boolean) => ({ backgroundColor: selected ? COLOR.main : COLOR.clear })

function cardBorder(v: PresetView): string {
    if (v.state === 'removing') return COLOR.wait
    if (v.state !== 'picked') return COLOR.line
    return v.tone === 'wait' ? COLOR.wait : v.tone === 'bad' ? COLOR.bad : v.tone === 'ok' ? COLOR.ok : COLOR.line
}

const WIPE = { duration: 0.6, times: [0, 0.4, 0.5, 1], ease: Dynamics.snappy.ease }
const REVEAL = { duration: 0, delay: WIPE.duration * WIPE.times[1] }
const WIPE_X = ['-101%', '0%', '0%', '101%']
const pickedName = computed(() => view.value.presetId ? presetLabel(view.value, props.plugin.name) : t('apphome.gameChanges.noPreset'))
</script>

<template>
    <div class="presets">
        <div class="header">
            <eButton
                v-tip="t('apphome.gameChanges.back')"
                size="slim"
                variant="primary"
                icon="arrow-left"
                @click="emit('back')"
            />
            <span class="mono muted">{{ t('apphome.gameChanges.title') }} /</span>
            <Icons
                v-for="k in kinds"
                :key="k"
                :kind="KIND_ICON[k]"
                size="small"
                color="var(--text-muted)"
            />
            <span class="title">{{ plugin.name }}</span>
            <span class="mono muted">v{{ plugin.version }}</span>
            <span class="grow" />
            <CompatTag
                :game="plugin.gameVersions ?? []"
                :fuse="plugin.minHostVersion ?? null"
                :game-state="gameCompat(plugin)"
            />
            <span class="mono tag" :class="`tone-${view.tone}`">{{ tagText }}</span>
        </div>

        <div class="body">
            <aside class="side">
                <template v-if="grouped">
                    <div class="kicker-row">
                        <span class="kicker">{{ t('apphome.gameChanges.groups') }}</span>
                        <span class="mono tag">{{ t('apphome.gameChanges.pickedOf', { picked: pickedGroups, count: groups.length }) }}</span>
                    </div>
                    <p class="mono muted">{{ t('apphome.gameChanges.groupRule') }}</p>
                    <div class="rail">
                        <motion.button
                            class="rail-item"
                            :class="{ selected: open === ALL_GROUPS }"
                            :initial="railFill(open === ALL_GROUPS)"
                            :animate="railFill(open === ALL_GROUPS)"
                            :while-hover="open === ALL_GROUPS ? undefined : RAIL_HOVER"
                            :transition="FAST"
                            @click="open = ALL_GROUPS"
                        >
                            <span class="mono rail-index">00</span>
                            <span class="rail-name">{{ t('apphome.gameChanges.allGroups') }}</span>
                            <span class="mono rail-count">{{ searching ? t('apphome.gameChanges.hitsOf', { hits: hitCount, count: total }) : total }}</span>
                            <span class="rail-pick mono">
                                <span class="slot" :class="pickedGroups ? 'tone-main' : 'empty'" />
                                <span class="pick-text">{{ t('apphome.gameChanges.pickedCount', { count: pickedGroups }) }}</span>
                            </span>
                        </motion.button>
                        <motion.button
                            v-for="g in groups"
                            :key="g.id || '-'"
                            class="rail-item"
                            :class="{ selected: open === g.id, faded: searching && !g.hits.length }"
                            :initial="railFill(open === g.id)"
                            :animate="railFill(open === g.id)"
                            :while-hover="open === g.id ? undefined : RAIL_HOVER"
                            :transition="FAST"
                            @click="open = g.id"
                        >
                            <span class="mono rail-index">{{ pad(g.index) }}</span>
                            <span class="rail-name">{{ g.name }}</span>
                            <span class="mono rail-count">{{ countText(g) }}</span>
                            <span class="rail-pick mono" :class="g.pick ? `tone-${g.pickTone}` : 'muted'">
                                <span class="slot" :class="{ empty: !g.pick }" />
                                <span class="pick-text">{{ g.pick ? g.pickName : t('apphome.gameChanges.noPreset') }}</span>
                            </span>
                        </motion.button>
                    </div>
                    <p v-if="showReason" class="mono bad"><eRichText :text="view.reason" /></p>
                </template>
                <template v-else>
                    <span class="kicker">{{ t('apphome.gameChanges.picked') }}</span>
                    <span class="wipe-box">
                        <motion.span
                            :key="`picked:${pickedName}`"
                            class="picked"
                            :initial="{ opacity: 0 }"
                            :animate="{ opacity: 1 }"
                            :transition="REVEAL"
                        >{{ pickedName }}</motion.span>
                        <motion.span
                            :key="`wipe:${pickedName}`"
                            class="wipe"
                            :initial="{ x: '-101%' }"
                            :animate="{ x: WIPE_X }"
                            :transition="WIPE"
                        />
                    </span>
                    <p class="mono muted">{{ stateText }}</p>
                    <p v-if="showReason" class="mono bad"><eRichText :text="view.reason" /></p>
                </template>
                <p v-if="!connected" class="mono wait">{{ t('components.plugin.overrides.startFuse') }}</p>
                <p v-else-if="slowPick" class="mono wait">{{ t('components.plugin.overrides.waitingConsent') }}</p>
                <p v-if="pickError" class="mono bad">{{ t('components.plugin.overrides.pickFailed', { reason: pickError }) }}</p>

                <span class="kicker gap">{{ t('apphome.gameChanges.plugin') }}</span>
                <p class="desc">{{ plugin.description }}</p>
                <span v-if="plugin.author" class="mono muted">{{ t('apphome.gameChanges.byAuthor', { author: plugin.author }) }}</span>

                <template v-if="kinds.length && !grouped">
                    <span class="kicker gap">{{ t('apphome.gameChanges.kinds') }}</span>
                    <span v-for="k in kinds" :key="k" class="kind-row">
                        <Icons :kind="KIND_ICON[k]" size="small" color="var(--text-main)" />
                        <span class="mono">{{ t(`apphome.gameChanges.kind.${k}`) }}</span>
                        <span class="mono muted">{{ presets.filter(p => p.kind === k).length }}</span>
                    </span>
                </template>
            </aside>

            <div class="list">
                <div class="search">
                    <Icons kind="search" size="small" color="var(--text-muted)" />
                    <input
                        ref="searchEl"
                        v-model="query"
                        class="mono search-input"
                        :placeholder="t('apphome.gameChanges.searchPlaceholder')"
                        spellcheck="false"
                        @keydown="onSearchKey"
                    >
                    <span class="mono" :class="searching ? 'main' : 'muted'">
                        {{ searching ? t('apphome.gameChanges.hitsOf', { hits: hitCount, count: total }) : total }}
                    </span>
                    <button
                        v-if="searching"
                        v-tip="t('apphome.gameChanges.clearSearch')"
                        class="clear"
                        @click="query = ''"
                    >
                        <Icons kind="cross" size="small" color="var(--text-muted)" />
                    </button>
                </div>
                <div v-if="kinds.length > 1" class="filters">
                    <button class="chip" :class="{ on: filter === null }" @click="filter = null">{{ t('apphome.gameChanges.all') }}</button>
                    <button
                        v-for="k in kinds"
                        :key="k"
                        class="chip"
                        :class="{ on: filter === k }"
                        @click="filter = k"
                    >
                        <Icons :kind="KIND_ICON[k]" size="small" :color="filter === k ? 'var(--black-1)' : 'var(--text-muted)'" />
                        {{ t(`apphome.gameChanges.kind.${k}`) }}
                    </button>
                </div>

                <div ref="scrollEl" class="scroll">
                    <p v-if="!sections.length" class="mono muted empty">{{ t('apphome.gameChanges.noMatch', { query }) }}</p>
                    <section v-for="g in sections" :key="g.id || '-'" class="section">
                        <div v-if="grouped" class="group-head">
                            <span class="mono muted">{{ pad(g.index) }}</span>
                            <span class="group-name">{{ g.name }}</span>
                            <span class="mono muted upper">
                                {{ searching ? t('apphome.gameChanges.sectionHits', { hits: g.hits.length, count: g.presets.length }) : t('apphome.gameChanges.presetCount', { count: g.presets.length }) }}
                            </span>
                            <span class="rule" />
                            <template v-if="g.pick">
                                <span class="mono head-pick" :class="`tone-${g.pickTone}`">
                                    <span class="slot" />
                                    {{ g.pickName }}
                                </span>
                                <span class="mono tag" :class="`tone-${g.pickTone}`">{{ shortText(g.pickKind) }}</span>
                            </template>
                            <span v-else class="mono muted upper">{{ t('apphome.gameChanges.noPreset') }}</span>
                        </div>
                        <div class="grid">
                            <motion.button
                                v-if="!searching"
                                class="card"
                                :class="{ picked: !g.pick }"
                                :disabled="!canPick || !g.pick"
                                :initial="{ borderColor: g.pick ? COLOR.line : COLOR.ok }"
                                :animate="{ borderColor: g.pick ? COLOR.line : COLOR.ok }"
                                :while-hover="g.pick ? HOVER : undefined"
                                :transition="FAST"
                                @click="onNone(g)"
                            >
                                <span class="thumb">
                                    <span class="hatch" />
                                    <Icons kind="reset" size="large" color="var(--text-muted)" class="thumb-icon" />
                                    <span class="mono muted index">00</span>
                                </span>
                                <span class="name">{{ t('apphome.gameChanges.noPreset') }}</span>
                                <span class="meta">
                                    <span class="mono muted">{{ t('apphome.gameChanges.originalFiles') }}</span>
                                </span>
                            </motion.button>
                            <template v-for="p in cardsOf(g)" :key="p.id">
                                <motion.button
                                    :ref="(el) => track(el, p)"
                                    class="card"
                                    :class="[
                                        `state-${cardView(p).state}`,
                                        { busy: picking === p.id, swap: swapsFor(p, g, cardView(p)) },
                                        cardView(p).state === 'picked' || cardView(p).state === 'removing' ? `tone-${cardView(p).tone}` : '',
                                    ]"
                                    :disabled="!canPick || cardView(p).state === 'blocked' || cardView(p).state === 'problem'"
                                    :initial="{ borderColor: cardBorder(cardView(p)) }"
                                    :animate="{ borderColor: cardBorder(cardView(p)) }"
                                    :while-hover="cardView(p).state === 'picked' ? undefined : HOVER"
                                    :transition="FAST"
                                    @pointerenter="hovered = p.id"
                                    @pointerleave="hovered = hovered === p.id ? null : hovered"
                                    @click="onCard(p, cardView(p))"
                                >
                                    <span class="thumb">
                                        <img v-if="previews[p.id]" :src="previews[p.id]" class="img" alt="" />
                                        <template v-else>
                                            <span class="hatch" />
                                            <Icons
                                                v-if="p.kind && !reasonOf(p, g, cardView(p))"
                                                :kind="KIND_ICON[p.kind]"
                                                size="large"
                                                color="var(--text-muted)"
                                                class="thumb-icon"
                                            />
                                        </template>
                                        <span v-if="badgeOf(p, g, cardView(p))" class="mono badge">{{ badgeOf(p, g, cardView(p)) }}</span>
                                        <span class="mono muted index">{{ pad(g.presets.indexOf(p) + 1) }}</span>
                                        <span v-if="reasonOf(p, g, cardView(p))" v-tip="reasonOf(p, g, cardView(p))" class="mono reason">
                                            <eRichText :text="reasonOf(p, g, cardView(p))" />
                                        </span>
                                    </span>
                                    <span class="name">
                                        <span v-for="(part, i) in split(p.name)" :key="i" :class="{ hit: part.hit }">{{ part.text }}</span>
                                    </span>
                                    <span class="meta">
                                        <Icons v-if="p.kind" :kind="KIND_ICON[p.kind]" size="small" color="var(--text-muted)" />
                                        <span v-if="p.kind" class="mono muted">{{ t(`apphome.gameChanges.kind.${p.kind}`) }}</span>
                                        <span class="grow" />
                                        <span v-if="p.isDefault" class="mono ok">{{ t('apphome.gameChanges.default') }}</span>
                                    </span>
                                    <span v-if="p.problem" class="mono bad problem"><eRichText :text="p.problem" /></span>
                                </motion.button>
                            </template>
                        </div>
                    </section>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.presets {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    background: hsla(142, 10%, 4%, 0.92);
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 10px 0 10px 0;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
    user-select: none;
    -webkit-user-select: none;
}

.header {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
    padding: 12px 16px;
    border-bottom: 1px solid var(--base-600);
}

.title {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-3);
    font-weight: var(--font-weight-2);
    line-height: 20px;
    color: var(--text-main);
    white-space: nowrap;
}

.grow {
    flex: 1;
}

.wipe-box {
    position: relative;
    display: inline-flex;
    align-self: flex-start;
    overflow: hidden;
}

.wipe {
    position: absolute;
    inset: 0;
    z-index: 1;
    background: var(--base-50);
    pointer-events: none;
}

.mono {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
}

.muted {
    color: var(--text-muted);
}

.main {
    color: var(--text-main);
}

.upper {
    text-transform: uppercase;
    white-space: nowrap;
}

.ok,
.tone-ok {
    color: var(--accent-200);
}

.wait,
.tone-wait {
    color: var(--accent-600);
}

.bad,
.tone-bad {
    color: var(--error-highlight);
}

.tone-muted {
    color: var(--text-muted);
}

.tone-main {
    color: var(--text-main);
}

.tag {
    text-transform: uppercase;
    white-space: nowrap;
}

.body {
    display: flex;
    flex: 1;
    min-height: 0;
}

.side {
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
    width: 248px;
    padding: 16px;
    overflow-y: auto;
}

.side p {
    margin: 0;
}

.kicker {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
    text-transform: uppercase;
}

.kicker.gap {
    margin-top: 14px;
}

.kicker-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    color: var(--text-main);
}

.picked {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-3);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
}

.desc {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    line-height: 1.35;
    color: var(--text-muted);
}

.kind-row {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-main);
}

.rail {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
}

.rail-item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    column-gap: 10px;
    row-gap: 4px;
    align-items: center;
    padding: 8px 10px;
    text-align: left;
    color: var(--text-main);
    border: none;
    corner-shape: bevel;
    border-radius: 4px 0 4px 0;
    cursor: pointer;
}

.rail-item.selected {
    color: var(--black-1);
    cursor: default;
}

.rail-item.faded {
    opacity: 0.45;
}

.rail-index,
.rail-count {
    color: var(--text-muted);
}

.rail-item.selected .rail-index,
.rail-item.selected .rail-count,
.rail-item.selected .rail-pick {
    color: var(--black-1);
}

.rail-name {
    overflow: hidden;
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    font-weight: var(--font-weight-2);
    white-space: nowrap;
    text-overflow: ellipsis;
}

.rail-pick {
    display: flex;
    align-items: center;
    gap: 6px;
    grid-column: 2 / 4;
    min-width: 0;
}

.pick-text {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.slot {
    flex-shrink: 0;
    width: 7px;
    height: 7px;
    background: currentColor;
    transform: rotate(45deg);
}

.slot.empty {
    background: none;
    border: 1px solid currentColor;
    box-sizing: border-box;
}

.list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex: 1;
    min-width: 0;
    padding: 16px 16px 16px 0;
}

.search {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    height: 32px;
    padding: 0 10px;
    box-sizing: border-box;
    background: var(--black-2);
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 4px 0 4px 0;
}

.search:focus-within {
    border-color: var(--text-muted);
}

.search-input {
    flex: 1;
    min-width: 0;
    padding: 0;
    color: var(--text-main);
    background: none;
    border: none;
    outline: none;
}

.search-input::placeholder {
    color: var(--text-muted);
}

.clear {
    display: flex;
    padding: 2px;
    background: none;
    border: none;
    cursor: pointer;
}

.filters {
    display: flex;
    gap: var(--space-2);
}

.chip {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 10px;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
    background: none;
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 5px 0 5px 0;
    cursor: pointer;
}

.chip.on {
    color: var(--black-1);
    background: var(--text-main);
    border-color: var(--text-main);
}

.scroll {
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-right: 4px;
}

/* The App scrollbar, the same as AppTab. */
.scroll::-webkit-scrollbar,
.side::-webkit-scrollbar {
    width: 6px;
}

.scroll::-webkit-scrollbar-track,
.side::-webkit-scrollbar-track {
    background: transparent;
}

.scroll::-webkit-scrollbar-thumb,
.side::-webkit-scrollbar-thumb {
    background-color: hsla(0, 0%, 100%, 0.15);
    border-radius: 4px;
    border-left: 4px solid transparent;
    background-clip: padding-box;
}

.scroll::-webkit-scrollbar-thumb:hover,
.side::-webkit-scrollbar-thumb:hover {
    background-color: rgba(255, 255, 255, 0.25);
}

.empty {
    margin: 0;
}

.section {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.group-head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 0;
}

.group-name {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-3);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
    white-space: nowrap;
}

.rule {
    flex: 1;
    min-width: 16px;
    height: 1px;
    background: var(--base-600);
}

.head-pick {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 12px;
}

.card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 6px 6px 10px;
    text-align: left;
    color: inherit;
    background: var(--black-1-a);
    border: 1px solid rgba(82, 82, 82, 1);
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    cursor: pointer;
}

.card:disabled {
    cursor: default;
}

.card:disabled:not(.picked):not(.state-picked):not(.state-blocked) {
    opacity: 0.55;
}

.card.busy {
    border-style: dashed;
}

.thumb {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    background: var(--black-2);
}

.hatch {
    position: absolute;
    inset: 0;
    opacity: 0.35;
    background: repeating-linear-gradient(135deg, var(--base-600) 0 1px, transparent 1px 10px);
}

.thumb-icon {
    position: relative;
    z-index: 1;
}

.img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.index {
    position: absolute;
    top: 6px;
    right: 8px;
}

.badge {
    position: absolute;
    top: 0;
    left: 0;
    padding: 2px 6px;
    color: var(--black-1);
    background: var(--accent-200);
    text-transform: uppercase;
}

.tone-wait .badge,
.state-removing .badge {
    background: var(--accent-600);
}

.tone-bad .badge {
    background: var(--error-highlight);
}

.state-blocked .badge {
    background: var(--text-muted);
}

.swap .badge {
    background: var(--text-main);
}

.reason {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: -webkit-box;
    overflow: hidden;
    padding: 5px 8px;
    color: var(--text-main);
    background: rgba(11, 11, 11, 0.9);
    line-clamp: 2;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
}

.state-blocked .hatch,
.state-blocked .index,
.state-blocked .name,
.state-blocked .meta {
    opacity: 0.45;
}

.name {
    overflow: hidden;
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
    white-space: nowrap;
    text-overflow: ellipsis;
}

.state-removing .name {
    color: var(--text-muted);
    text-decoration: line-through;
}

.hit {
    text-decoration: underline;
    text-underline-offset: 2px;
}

.meta {
    display: flex;
    align-items: center;
    gap: 6px;
}

.problem {
    overflow-wrap: anywhere;
}
</style>
