<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, provide, toRef } from 'vue'
import { motion } from 'motion-v'
import Icons, { type IconKind } from '../ui/Icons.vue'
import eThrobber from '../ui/eThrobber.vue'
import eToggle from '../inputs/eToggle.vue'
// The stage inspector renders the same ControlInput, so both config surfaces
// get identical inputs. Toggles stay the app's Rive eToggle.
import ControlInput from '../../overlay/inspector/ControlInput.vue'
import { TIP_DIRECTIVE } from '../../overlay/inspector/tooltip'
import { evalWhen, type InspectorControl } from '../../overlay/inspector/types'
import { vTip } from '../../directives/vTip'
import ePluginStatus from './ePluginStatus.vue'
import eOverrideStatus from './eOverrideStatus.vue'
import type { PermissionKeyState } from './ePermissionKey.vue'
import ePermissionRow from './ePermissionRow.vue'
import eSectionHead from './eSectionHead.vue'
import eKeybindField from './eKeybindField.vue'
import type { PluginRecord, PluginHotkey, ConfigControl, ConfigSection, PluginConfigTab, PluginPermission } from '../../stores/plugins'
import { configBlock, usePluginsStore } from '../../stores/plugins'
import { useAppStore } from '../../stores/app'
import { useFuseConnection } from '../../composables/useFuseConnection'
import { useI18n } from '../../composables/useI18n'
import { eventBus } from '../../events/eventBus'
import { useKeybindCapture } from '../../composables/useKeybindCapture'
import { overrideView, presetLabel, presetView, type OverrideTone, type PresetView } from '../../utils/overrideState'
import { richStrong } from '../../utils/richText'
import eRichText from '../ui/eRichText.vue'
import { useGameChanges } from '../../composables/useGameChanges'
import { ALL_GROUPS, usePresetBrowser, type BrowserGroup } from '../../composables/usePresetBrowser'
import { useLazyPreviews } from '../../composables/useLazyPreviews'

const store = usePluginsStore()
const appStore = useAppStore()
const { connected } = useFuseConnection()
const { t } = useI18n()

// Shared controls show the app's tooltip, not the stage's.
provide(TIP_DIRECTIVE, vTip)

type Tab = PluginConfigTab

const props = defineProps<{ plugin: PluginRecord; initialTab?: Tab | null }>()
const emit = defineEmits<{ close: [] }>()

const hasConfig      = computed(() => configBlock(props.plugin, connected.value) === null)
const hasKeybinds    = computed(() => props.plugin.hotkeys.length > 0)
const hasOverrides   = computed(() => !!props.plugin.overrides)
const hasPermissions = computed(() => (props.plugin.permissions?.length ?? 0) > 0)

function firstTab(): Tab {
    const wanted = props.initialTab
    if (wanted === 'overrides' && hasOverrides.value) return 'overrides'
    if (wanted === 'keybinds' && hasKeybinds.value) return 'keybinds'
    if (wanted === 'permissions' && hasPermissions.value) return 'permissions'
    if (hasConfig.value) return 'config'
    if (hasOverrides.value) return 'overrides'
    return hasKeybinds.value || !hasPermissions.value ? 'keybinds' : 'permissions'
}

const activeTab = ref<Tab>(firstTab())

const pad = (n: number) => String(n).padStart(2, '0')

// Pending changes buffer
const pendingConfig  = ref<Record<string, unknown>>({})
const pendingHotkeys = ref<Record<string, string>>({})
const isDirty = computed(() =>
    Object.keys(pendingConfig.value).length > 0 ||
    Object.keys(pendingHotkeys.value).length > 0
)

function resetPending() {
    pendingConfig.value  = {}
    pendingHotkeys.value = {}
}

// FUSE or the plugin process stopped: no config change can reach the plugin now.
watch(hasConfig, (open) => {
    if (open) return
    pendingConfig.value = {}
    if (activeTab.value === 'config') emit('close')
})

watch(isDirty, (dirty) => {
    if (dirty) {
        const plugin_id = props.plugin.plugin_id
        eventBus.emit('modal:pending', {
            label:       t('controls.unsaved'),
            saveLabel:   t('registry.profile.save'),
            cancelLabel: t('controls.reset'),
            onConfirm: async () => {
                const pc = { ...pendingConfig.value }
                const ph = { ...pendingHotkeys.value }
                await Promise.all([
                    ...Object.entries(pc).map(([key, value]) => store.setPluginConfig(plugin_id, key, value)),
                    ...Object.entries(ph).map(([action, combo]) => store.rebindHotkey(plugin_id, action, combo)),
                ])
                resetPending()
                eventBus.emit('plugin-config:saved', { plugin_id })
            },
            onCancel: () => {
                resetPending()
                eventBus.emit('plugin-config:reset', { plugin_id })
            },
        })
    } else {
        eventBus.emit('modal:dismiss')
    }
})

onMounted(() => {
    document.addEventListener('keydown', onKeyDown)
})

onUnmounted(() => {
    if (isDirty.value) eventBus.emit('modal:dismiss')
    document.removeEventListener('keydown', onKeyDown)
    if (capturingAction.value) cancelCapture()
})

function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
        if (capturingAction.value) { cancelCapture(); return }
        emit('close')
    }
}

// Outside-click detection — panelEl is a native div, so .contains() works directly
const panelEl = ref<HTMLElement | null>(null)
function onBackdropClick(e: MouseEvent) {
    if (panelEl.value && !panelEl.value.contains(e.target as Node)) {
        emit('close')
    }
}

const token = (name: string, fallback: string): string =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
const COLOR = {
    clear: 'rgba(242, 242, 242, 0)',
    lift: 'rgba(242, 242, 242, 0.05)',
    noLine: 'rgba(82, 82, 82, 0)',
    main: token('--text-main', 'rgba(242, 242, 242, 1)'),
    green: token('--light-green', 'rgb(143, 255, 184)'),
}
const TONE_LINE: Record<OverrideTone, string> = {
    ok: 'rgba(132, 255, 177, 0.35)',
    wait: 'rgba(254, 255, 123, 0.35)',
    bad: 'rgba(255, 106, 98, 0.35)',
    muted: 'rgba(82, 82, 82, 1)',
}
const TONE_FILL: Record<OverrideTone, string> = {
    ok: 'rgba(132, 255, 177, 0.05)',
    wait: 'rgba(254, 255, 123, 0.05)',
    bad: 'rgba(255, 106, 98, 0.05)',
    muted: 'rgba(242, 242, 242, 0.03)',
}
const TONE_TEXT: Record<OverrideTone, string> = {
    ok: 'var(--accent-200)',
    wait: 'var(--accent-600)',
    bad: 'var(--error-highlight)',
    muted: 'var(--text-muted)',
}
const FAST = { duration: 0.15 }
const LIFT = { backgroundColor: COLOR.lift }
const STILL = { backgroundColor: COLOR.clear }
const fill = (on: boolean, color: string) => ({ backgroundColor: on ? color : COLOR.clear })

// ── Header ─────────────────────────────────────────────────────────────

const kindIcon = computed<IconKind>(() => {
    if (!props.plugin.overrides) return 'pluginRuntime'
    return props.plugin.hasRuntime === false ? 'pluginOverride' : 'pluginHybrid'
})

const metaText = computed(() => [`v${props.plugin.version}`, props.plugin.author?.toUpperCase()].filter(Boolean).join(' · '))

// An override-only plugin has no process, so its runtime tile shows only a reason FUSE did not take it.
const showRuntime = computed(() =>
    props.plugin.hasRuntime !== false || props.plugin.status === 'skipped' || props.plugin.status === 'error')
const statusLabel = computed(() => t(`components.plugin.status.${props.plugin.status}`))

// ── Permissions ────────────────────────────────────────────────────────

const LEVEL_ORDER: PluginPermission['level'][] = ['dangerous', 'normal', 'core']

const permissionList = computed(() => props.plugin.permissions ?? [])
const permissionGroups = computed(() => LEVEL_ORDER
    .map(level => ({ level, scopes: permissionList.value.filter(s => s.level === level) }))
    .filter(g => g.scopes.length > 0))
const grantedCount = computed(() => permissionList.value.filter(s => s.state === 'granted').length)
const deniedCount = computed(() => permissionList.value.filter(s => s.state === 'denied').length)

/** The scope whose consent card is open. Its row waits until the runtime reports the answer. */
const reviewing = ref<string | null>(null)

// The runtime reports every answer, also one that keeps the state, so this always ends the wait.
watch(() => props.plugin.permissions, () => { reviewing.value = null })
watch(connected, () => { reviewing.value = null })

function permissionLocked(scope: PluginPermission): boolean {
    return !connected.value || !scope.editable || reviewing.value !== null
}

async function onReview(scope: PluginPermission) {
    if (permissionLocked(scope)) return
    reviewing.value = scope.id
    if (!(await store.reviewPermission(props.plugin.plugin_id, scope.id))) reviewing.value = null
}

function keyState(scope: PluginPermission): PermissionKeyState {
    if (reviewing.value === scope.id) return 'waiting'
    if (scope.level === 'core') return 'locked'
    return scope.state
}

// ── Config values ──────────────────────────────────────────────────────

function getValue(key: string): unknown {
    return key in pendingConfig.value
        ? pendingConfig.value[key]
        : props.plugin.configValues[key]
}

function setValue(key: string, raw: unknown) {
    pendingConfig.value = { ...pendingConfig.value, [key]: raw }
}

/** A vec2 may span two keys; controls with no key hold nothing here. */
function valueOf(c: ConfigControl): unknown {
    if (c.type === 'vec2' && c.keys) return { x: getValue(c.keys[0]), y: getValue(c.keys[1]) }
    return 'key' in c && c.key ? getValue(c.key) : undefined
}

function onSet(c: ConfigControl, v: unknown) {
    if (c.type === 'vec2' && c.keys) {
        const pair = v as { x: number; y: number }
        setValue(c.keys[0], pair.x)
        setValue(c.keys[1], pair.y)
        return
    }
    if ('key' in c && c.key) setValue(c.key, v)
}

/** Same id and payload the stage sends, so one plugin handler serves both. */
function onAction(c: ConfigControl, payload?: unknown) {
    if (c.type === 'divider' || !c.id) return
    void store.configAction(props.plugin.plugin_id, c.id, payload)
}

// ── Sections ───────────────────────────────────────────────────────────

/** Predicates read values by control id, as they do on the stage. */
const valuesById = computed(() => {
    const out: Record<string, unknown> = {}
    for (const s of props.plugin.configSchema) {
        for (const c of s.controls) {
            if (c.type !== 'divider' && c.id) out[c.id] = valueOf(c)
        }
    }
    return out
})

/** Unbound value controls are stage-only previews: they have nothing to save here. */
function renderable(c: ConfigControl): boolean {
    if (c.type === 'divider' || c.type === 'note' || c.type === 'button' || c.type === 'buttonRow') return true
    if (c.type === 'vec2') return !!c.keys || !!c.key
    return !!c.key
}

const sections = computed<ConfigSection[]>(() =>
    [...props.plugin.configSchema]
        .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
        .filter(s => evalWhen(s.when, valuesById.value))
        .map(s => ({
            ...s,
            controls: s.controls.filter(c =>
                renderable(c) && (c.type === 'divider' || evalWhen(c.when, valuesById.value))),
        }))
        .filter(s => s.controls.some(c => c.type !== 'divider'))
)

/** The rows a user can act on: a divider or a note is not a setting. */
const settingsIn = (s: ConfigSection) => s.controls.filter(c => c.type !== 'divider' && c.type !== 'note').length
const settingCount = computed(() => sections.value.reduce((n, s) => n + settingsIn(s), 0))

const collapsed = ref(new Set<string>())
const seenSections = new Set<string>()

// Defaults apply once per section, so a schema refresh doesn't re-collapse what the user opened.
watch(() => props.plugin.configSchema, (list) => {
    const next = new Set(collapsed.value)
    for (const s of list) {
        if (seenSections.has(s.id)) continue
        seenSections.add(s.id)
        if (s.collapsible && s.defaultCollapsed) next.add(s.id)
    }
    collapsed.value = next
}, { immediate: true })

function toggleSection(s: ConfigSection) {
    if (!s.collapsible) return
    const next = new Set(collapsed.value)
    if (next.has(s.id)) next.delete(s.id)
    else next.add(s.id)
    collapsed.value = next
}

function isDisabled(c: ConfigControl): boolean {
    if (c.type === 'divider') return false
    // Buttons reach the running plugin; offline there is nothing to press.
    if ((c.type === 'button' || c.type === 'buttonRow') && !connected.value) return true
    return c.disabledWhen ? evalWhen(c.disabledWhen, valuesById.value) : false
}

// ── Layout ─────────────────────────────────────────────────────────────

/** Controls that take the row's full width under their label, as on the stage. */
const FULL_ROW = new Set(['radio', 'button', 'buttonRow', 'note', 'segmented', 'buttons', 'vec2'])

function isStacked(c: ConfigControl): boolean {
    if (c.type === 'divider') return false
    if (c.type === 'text' && c.multiline) return true
    return c.width === 'full' || !c.label || FULL_ROW.has(c.type)
}

// Every inline control starts at the left edge of one control column, so the column reads as a single line.
function widthClass(c: ConfigControl): string {
    if (isStacked(c)) return 'ctl-full'
    if (c.type === 'number') return 'ctl-narrow'
    if (c.type === 'slider' || c.type === 'select' || c.type === 'text' || c.type === 'keybind') return 'ctl-full'
    return ''
}

function labelOf(c: ConfigControl): string | undefined {
    return c.type === 'divider' ? undefined : c.label
}

function hintOf(c: ConfigControl): string | undefined {
    return c.type === 'divider' ? undefined : c.hint
}

function tipOf(c: ConfigControl): string | undefined {
    return c.type === 'divider' ? undefined : c.tooltip
}

function rowKey(c: ConfigControl, i: number): string {
    return c.type === 'divider' || !c.id ? `row-${i}` : c.id
}

/** Positions are app-only; everything else is an inspector control. */
function asInspector(c: ConfigControl): InspectorControl {
    return c as InspectorControl
}

// ── Keybind capture ────────────────────────────────────────────────────

/** The modifiers held so far, so the field shows the bind as it builds up. */
const captureMods = ref<string[]>([])

const { capturingAction, startCapture, cancelCapture } = useKeybindCapture((action, combo) => {
    captureMods.value = []
    pendingHotkeys.value = { ...pendingHotkeys.value, [action]: combo }
}, {
    onProgress: (_action, mods) => { captureMods.value = mods },
    onReject: () => { captureMods.value = [] },
})

watch(capturingAction, (action) => {
    if (!action) captureMods.value = []
})

function onKeybind(hotkey: PluginHotkey) {
    if (capturingAction.value === hotkey.action) {
        cancelCapture()
        return
    }
    captureMods.value = []
    startCapture(hotkey.action, { allowModifier: hotkey.hold })
}

function getCombo(action: string): string {
    if (action in pendingHotkeys.value) return pendingHotkeys.value[action]
    return props.plugin.hotkeys.find(h => h.action === action)?.combo ?? ''
}

// ── Game changes ───────────────────────────────────────────────────────
// A pick goes to the runtime at once: it asks for consent, checks the game files, and main writes them.

const overrides = computed(() => props.plugin.overrides
    ? overrideView(props.plugin.overrides, appStore.gameRunning)
    : null)
const pluginRef = toRef(props, 'plugin')
const {
    query: presetQuery,
    open: openGroup,
    grouped,
    groups,
    sections: presetSections,
    total: presetTotal,
    hitCount,
    pickedGroups,
    searching,
    split,
} = usePresetBrowser(pluginRef)
const { held } = useGameChanges()
const heldSet = computed(() => new Set(held.value?.pack?.presets ?? []))
const rowView = (id: string) => presetView(props.plugin.overrides!, props.plugin.plugin_id, id, appStore.gameRunning, heldSet.value)
const shortText = (kind: string) => t(`components.plugin.overrides.short.${kind}`)

/** The preset id in flight. Undefined while no pick runs. */
const picking = ref<string | undefined>(undefined)
/** The pick takes long: the consent card is up on the stage. */
const slowPick = ref(false)
const pickError = ref('')
const canPick = computed(() => connected.value && picking.value === undefined && overrides.value?.kind !== 'unknown')

/** Adds a preset to its group (it replaces the group's pick), or takes it out. */
async function toggle(id: string, on: boolean) {
    if (!canPick.value) return
    picking.value = id
    pickError.value = ''
    const slow = setTimeout(() => { slowPick.value = true }, 700)
    try {
        const result = await store.pickOverride(props.plugin.plugin_id, id, on)
        if (!result.ok) pickError.value = result.error ?? ''
    } catch (e) {
        pickError.value = e instanceof Error ? e.message : String(e)
    } finally {
        clearTimeout(slow)
        slowPick.value = false
        picking.value = undefined
    }
}

function onRow(id: string) {
    const v = rowView(id)
    if (v.state === 'blocked' || v.state === 'problem') return
    void toggle(id, v.state !== 'picked')
}

function onNone(g: BrowserGroup) {
    if (g.pick?.preset) void toggle(g.pick.preset, false)
}

/** The line under a preset name: its state, why FUSE refuses it, or nothing. */
function rowDesc(id: string): { text: string; tone: string } | null {
    const v = rowView(id)
    if (v.state === 'picked') return { text: shortText(v.kind), tone: v.tone }
    if (v.state === 'removing') return { text: shortText(v.kind), tone: 'wait' }
    if (v.state === 'blocked') return { text: v.reason, tone: 'muted' }
    if (v.state === 'problem') return { text: v.reason, tone: 'bad' }
    return null
}

function rowLook(v: PresetView) {
    if (v.state !== 'picked') return { borderColor: COLOR.noLine, backgroundColor: COLOR.clear }
    return { borderColor: TONE_LINE[v.tone], backgroundColor: TONE_FILL[v.tone] }
}

const noneLook = (g: BrowserGroup) => g.pick
    ? { borderColor: COLOR.noLine, backgroundColor: COLOR.clear }
    : { borderColor: TONE_LINE.ok, backgroundColor: TONE_FILL.ok }

function groupCount(g: BrowserGroup): string {
    return searching.value
        ? t('apphome.gameChanges.sectionHits', { hits: g.hits.length, count: g.presets.length })
        : pad(g.presets.length)
}

const presetScroll = ref<HTMLElement | null>(null)
const { previews, track } = useLazyPreviews(pluginRef, presetScroll)

const overrideTip = computed(() => {
    const v = overrides.value
    if (!v) return ''
    const text = t(`components.plugin.overrides.text.${v.kind}`, { preset: richStrong(presetLabel(v, props.plugin.name)) })
    return v.reason && (v.kind === 'failed' || v.kind === 'outdated') ? `${text} ${v.reason}` : text
})
const showReason = computed(() => {
    const v = overrides.value
    return !!v?.reason && (v.kind === 'failed' || v.kind === 'outdated')
})

// ── Tabs and footer ────────────────────────────────────────────────────

interface TabItem {
    id: Tab
    label: string
    count: string
    /** A denied permission waits for the user. */
    attention: boolean
    /** Why the tab cannot open now. Null when it can. */
    blocked: string | null
}

const TAB_ORDER: Tab[] = ['config', 'keybinds', 'overrides', 'permissions']

const tabAvailable = computed<Record<Tab, boolean>>(() => ({
    config: hasConfig.value,
    keybinds: hasKeybinds.value,
    overrides: hasOverrides.value,
    permissions: hasPermissions.value,
}))

// A grant of a process permission restarts the plugin. Until the new process registers, Config and Keybinds are not
// available. A tab that left the bar would move every tab after it, so a tab keeps its slot while the modal is open
// and shows as blocked while it cannot open.
const keptTabs = ref(new Set<Tab>())
watch(tabAvailable, (now) => {
    const added = TAB_ORDER.filter(id => now[id] && !keptTabs.value.has(id))
    if (added.length) keptTabs.value = new Set([...keptTabs.value, ...added])
}, { immediate: true })

function tabCount(id: Tab): string {
    switch (id) {
        case 'config': return String(settingCount.value)
        case 'keybinds': return String(props.plugin.hotkeys.length)
        case 'overrides': return grouped.value ? `${pickedGroups.value}/${groups.value.length}` : String(presetTotal.value)
        case 'permissions': return `${grantedCount.value}/${permissionList.value.length}`
    }
}

function blockReason(id: Tab): string | null {
    if (tabAvailable.value[id]) return null
    const block = id === 'config' ? configBlock(props.plugin, connected.value) : null
    return block ? t(`components.plugin.menu.settingsBlocked.${block}`) : t('components.plugin.tabBlocked')
}

const TAB_LABEL: Record<Tab, string> = {
    config: 'components.plugin.config.tab',
    keybinds: 'components.plugin.keybinds.tab',
    overrides: 'components.plugin.overrides.tab',
    permissions: 'components.plugin.permissions.tab',
}

const tabs = computed<TabItem[]>(() => TAB_ORDER
    .filter(id => keptTabs.value.has(id))
    .map(id => ({
        id,
        label: t(TAB_LABEL[id]),
        count: tabCount(id),
        attention: id === 'permissions' && deniedCount.value > 0,
        blocked: blockReason(id),
    })))

/** The open tab keeps its active look, and its body says what is missing. */
const isBlocked = (tab: TabItem) => tab.blocked !== null && activeTab.value !== tab.id

function selectTab(tab: TabItem) {
    if (!isBlocked(tab)) activeTab.value = tab.id
}

type LineTone = OverrideTone | 'main'

interface FooterLine {
    /** How a change on this tab reaches the plugin, or what blocks it now. */
    rule: string
    tone: LineTone
    readout: string
    readoutTone: LineTone
}

// The i18n layer has no plural rules, so a count of one gets its own key.
const countText = (base: string, count: number) => t(count === 1 ? `${base}.countOne` : `${base}.count`, { count })

const footer = computed<FooterLine>(() => {
    switch (activeTab.value) {
        case 'config':
            return {
                rule: t('components.plugin.config.footer'),
                tone: 'muted',
                readout: countText('components.plugin.config', settingCount.value),
                readoutTone: 'main',
            }
        case 'keybinds':
            return {
                rule: capturingAction.value ? t('components.plugin.keybinds.capturing') : t('components.plugin.keybinds.footer'),
                tone: capturingAction.value ? 'ok' : 'muted',
                readout: countText('components.plugin.keybinds', props.plugin.hotkeys.length),
                readoutTone: 'main',
            }
        case 'overrides': {
            const view = overrides.value
            const readout = view ? shortText(view.kind) : ''
            const readoutTone = view?.tone ?? 'muted'
            if (!connected.value) return { rule: t('components.plugin.overrides.startFuse'), tone: 'wait', readout, readoutTone }
            if (pickError.value) return { rule: t('components.plugin.overrides.pickFailed', { reason: pickError.value }), tone: 'bad', readout, readoutTone }
            if (slowPick.value) return { rule: t('components.plugin.overrides.waitingConsent'), tone: 'wait', readout, readoutTone }
            const rule = t(grouped.value ? 'components.plugin.overrides.footer' : 'components.plugin.overrides.footerSingle')
            return { rule, tone: 'muted', readout, readoutTone }
        }
        case 'permissions': {
            const readout = reviewing.value
                ? t('components.plugin.permissions.waitingShort')
                : deniedCount.value
                    ? t('components.plugin.permissions.denied', { count: deniedCount.value })
                    : t('components.plugin.permissions.allowed', { count: grantedCount.value, total: permissionList.value.length })
            const readoutTone: LineTone = reviewing.value ? 'wait' : deniedCount.value ? 'bad' : 'main'
            if (!connected.value) return { rule: t('components.plugin.permissions.startFuse'), tone: 'wait', readout, readoutTone }
            if (reviewing.value) return { rule: t('components.plugin.permissions.waiting'), tone: 'wait', readout, readoutTone }
            return { rule: t('components.plugin.permissions.footer'), tone: 'muted', readout, readoutTone }
        }
    }
    return { rule: '', tone: 'muted', readout: '', readoutTone: 'main' }
})
</script>

<template>
    <div class="plugin-config-backdrop" @mousedown="onBackdropClick">
        <motion.div
            class="plugin-config-motion"
            :initial="{ opacity: 0 }"
            :animate="{ opacity: 1 }"
            :exit="{ opacity: 0 }"
            :transition="{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }"
        >
            <div class="panel-blur"></div>
            <div ref="panelEl" class="plugin-config-panel">
                <motion.div
                    class="panel-scale"
                    :initial="{ scale: 0.96, y: -8 }"
                    :animate="{ scale: 1, y: 0 }"
                    :exit="{ scale: 0.96, y: -8 }"
                    :transition="{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }"
                >
                <div class="panel-inner">
                    <!-- Header -->
                    <div class="panel-header">
                        <span class="kind-tile">
                            <Icons :kind="kindIcon" size="normal" color="var(--text-main)" />
                        </span>
                        <div class="panel-title-group">
                            <span class="panel-name">{{ plugin.name }}</span>
                            <span class="panel-sub">{{ metaText }}</span>
                        </div>
                        <div class="panel-status">
                            <ePluginStatus v-if="showRuntime" :status="plugin.status" :label="statusLabel" />
                            <eOverrideStatus v-if="overrides" :kind="overrides.kind" :label="overrideTip" />
                        </div>
                        <span class="header-divider" />
                        <button v-tip="t('common.close')" class="close-btn" @click="emit('close')">
                            <Icons kind="cross" size="normal" color="var(--text-muted)" />
                        </button>
                    </div>

                    <!-- Tabs -->
                    <div class="panel-tabs">
                        <motion.button
                            v-for="(tab, i) in tabs"
                            :key="tab.id"
                            v-tip="isBlocked(tab) ? tab.blocked ?? undefined : undefined"
                            class="tab-btn"
                            :class="{ active: activeTab === tab.id, blocked: isBlocked(tab) }"
                            :aria-disabled="isBlocked(tab)"
                            :initial="fill(activeTab === tab.id, COLOR.green)"
                            :animate="fill(activeTab === tab.id, COLOR.green)"
                            :while-hover="activeTab === tab.id || isBlocked(tab) ? undefined : LIFT"
                            :transition="FAST"
                            @click="selectTab(tab)"
                        >
                            <span v-if="isBlocked(tab)" class="tab-hatch" />
                            <span class="tab-index">{{ pad(i + 1) }}</span>
                            <span class="tab-label">{{ tab.label }}</span>
                            <span class="tab-spacer" />
                            <span v-if="tab.attention" class="tab-pip" />
                            <span class="tab-count">{{ tab.count }}</span>
                        </motion.button>
                    </div>

                    <!-- Config tab -->
                    <div v-if="activeTab === 'config'" class="panel-body">
                        <template v-for="(section, si) in sections" :key="section.id">
                            <eSectionHead
                                :index="si + 1"
                                :label="section.label"
                                :count="pad(settingsIn(section))"
                                :collapsible="!!section.collapsible"
                                :collapsed="collapsed.has(section.id)"
                                :class="{ 'head-gap': si > 0 }"
                                @toggle="toggleSection(section)"
                            />

                            <template v-if="!collapsed.has(section.id)">
                                <p v-if="section.description" class="section-desc">{{ section.description }}</p>

                                <template v-for="(control, i) in section.controls" :key="rowKey(control, i)">
                                    <div v-if="control.type === 'divider'" class="config-divider"></div>
                                    <motion.div
                                        v-else
                                        class="config-row"
                                        :class="{ stacked: isStacked(control), disabled: isDisabled(control) }"
                                        :initial="STILL"
                                        :animate="STILL"
                                        :while-hover="LIFT"
                                        :transition="FAST"
                                    >
                                        <div v-if="labelOf(control) || hintOf(control)" class="config-row-label">
                                            <span v-if="labelOf(control)" v-tip="tipOf(control)" class="entry-label">{{ labelOf(control) }}</span>
                                            <span v-if="hintOf(control)" class="entry-hint">{{ hintOf(control) }}</span>
                                        </div>
                                        <div
                                            class="config-row-control"
                                            v-tip="labelOf(control) ? undefined : tipOf(control)"
                                        >
                                            <eToggle
                                                v-if="control.type === 'toggle' || control.type === 'switch'"
                                                :model-value="!!valueOf(control)"
                                                :width="40"
                                                :height="20"
                                                @update:model-value="onSet(control, $event)"
                                            />
                                            <span v-else-if="control.type === 'position'" class="position-display">
                                                {{ JSON.stringify(valueOf(control)) }}
                                            </span>
                                            <ControlInput
                                                v-else
                                                :class="widthClass(control)"
                                                :control="asInspector(control)"
                                                :value="valueOf(control)"
                                                :disabled="isDisabled(control)"
                                                @set="(v) => onSet(control, v)"
                                                @action="(p) => onAction(control, p)"
                                            />
                                        </div>
                                    </motion.div>
                                </template>
                            </template>
                        </template>
                        <div v-if="sections.length === 0" class="empty-state">
                            {{ t('components.plugin.config.empty') }}
                        </div>
                    </div>

                    <!-- Keybinds tab -->
                    <div v-else-if="activeTab === 'keybinds'" class="panel-body">
                        <eSectionHead
                            v-if="plugin.hotkeys.length"
                            :index="1"
                            :label="t('components.plugin.keybinds.tab')"
                            :count="pad(plugin.hotkeys.length)"
                        />
                        <motion.button
                            v-for="hotkey in plugin.hotkeys"
                            :key="hotkey.action"
                            type="button"
                            class="config-row keybind-row"
                            :initial="STILL"
                            :animate="STILL"
                            :while-hover="LIFT"
                            :transition="FAST"
                            @click="onKeybind(hotkey)"
                        >
                            <span class="config-row-label">
                                <span class="entry-label">{{ hotkey.label || hotkey.action }}</span>
                                <span v-if="hotkey.hold" class="entry-hint">{{ t('components.plugin.keybinds.hold') }}</span>
                            </span>
                            <span class="config-row-control">
                                <eKeybindField
                                    :combo="getCombo(hotkey.action)"
                                    :capturing="capturingAction === hotkey.action"
                                    :mods="captureMods"
                                />
                            </span>
                        </motion.button>
                        <div v-if="plugin.hotkeys.length === 0" class="empty-state">
                            {{ t('components.plugin.keybinds.empty') }}
                        </div>
                    </div>

                    <!-- Game changes tab -->
                    <div v-else-if="activeTab === 'overrides' && overrides" class="panel-body gc-body">
                        <div class="preset-search">
                            <Icons kind="search" size="small" color="var(--text-muted)" />
                            <input
                                v-model="presetQuery"
                                class="preset-search-input"
                                :placeholder="t('apphome.gameChanges.searchPlaceholder')"
                                spellcheck="false"
                            >
                            <span class="mono" :class="searching ? 'tone-main' : 'tone-muted'">
                                {{ searching ? t('apphome.gameChanges.hitsOf', { hits: hitCount, count: presetTotal }) : presetTotal }}
                            </span>
                            <button
                                v-if="searching"
                                v-tip="t('apphome.gameChanges.clearSearch')"
                                class="search-clear"
                                @click="presetQuery = ''"
                            >
                                <Icons kind="cross" size="small" color="var(--text-muted)" />
                            </button>
                        </div>

                        <p v-if="showReason" class="section-desc tone-bad"><eRichText :text="overrides.reason" /></p>

                        <div class="gc-cols">
                            <div v-if="grouped" class="gc-rail">
                                <div class="rail-caption">
                                    <span class="mono tone-muted upper">{{ t('apphome.gameChanges.groups') }}</span>
                                    <span class="mono tone-main upper">{{ t('apphome.gameChanges.pickedOf', { picked: pickedGroups, count: groups.length }) }}</span>
                                </div>
                                <motion.button
                                    class="rail-item"
                                    :class="{ selected: openGroup === ALL_GROUPS }"
                                    :initial="fill(openGroup === ALL_GROUPS, COLOR.main)"
                                    :animate="fill(openGroup === ALL_GROUPS, COLOR.main)"
                                    :while-hover="openGroup === ALL_GROUPS ? undefined : LIFT"
                                    :transition="FAST"
                                    @click="openGroup = ALL_GROUPS"
                                >
                                    <span class="mono rail-index">00</span>
                                    <span class="rail-name">{{ t('apphome.gameChanges.allGroups') }}</span>
                                    <span class="mono rail-count">{{ searching ? t('apphome.gameChanges.hitsOf', { hits: hitCount, count: presetTotal }) : presetTotal }}</span>
                                    <span class="rail-pick mono">
                                        <span class="slot" :class="pickedGroups ? 'tone-main' : 'empty'" />
                                        <span class="pick-text">{{ t('apphome.gameChanges.pickedCount', { count: pickedGroups }) }}</span>
                                    </span>
                                </motion.button>
                                <motion.button
                                    v-for="g in groups"
                                    :key="g.id || '-'"
                                    class="rail-item"
                                    :class="{ selected: openGroup === g.id, faded: searching && !g.hits.length }"
                                    :initial="fill(openGroup === g.id, COLOR.main)"
                                    :animate="fill(openGroup === g.id, COLOR.main)"
                                    :while-hover="openGroup === g.id ? undefined : LIFT"
                                    :transition="FAST"
                                    @click="openGroup = g.id"
                                >
                                    <span class="mono rail-index">{{ pad(g.index) }}</span>
                                    <span class="rail-name">{{ g.name }}</span>
                                    <span class="mono rail-count">{{ searching ? t('apphome.gameChanges.hitsOf', { hits: g.hits.length, count: g.presets.length }) : g.presets.length }}</span>
                                    <span class="rail-pick mono" :class="g.pick ? `tone-${g.pickTone}` : 'tone-muted'">
                                        <span class="slot" :class="{ empty: !g.pick }" />
                                        <span class="pick-text">{{ g.pick ? g.pickName : t('apphome.gameChanges.noPreset') }}</span>
                                    </span>
                                </motion.button>
                            </div>

                            <div ref="presetScroll" class="gc-list">
                                <p v-if="!presetSections.length" class="section-desc">{{ t('apphome.gameChanges.noMatch', { query: presetQuery }) }}</p>

                                <section v-for="g in presetSections" :key="g.id || '-'" class="gc-section">
                                    <eSectionHead
                                        :index="grouped ? g.index : 1"
                                        :label="grouped ? g.name : t('components.plugin.overrides.presets')"
                                        :count="groupCount(g)"
                                    />

                                    <motion.button
                                        v-if="!searching"
                                        class="preset-row"
                                        :disabled="!canPick || !g.pick"
                                        :initial="noneLook(g)"
                                        :animate="noneLook(g)"
                                        :while-hover="g.pick && canPick ? LIFT : undefined"
                                        :transition="FAST"
                                        @click="onNone(g)"
                                    >
                                        <span class="preset-thumb"><Icons kind="reset" size="normal" color="var(--text-muted)" /></span>
                                        <span class="preset-body">
                                            <span class="entry-label">{{ t('apphome.gameChanges.noPreset') }}</span>
                                            <span class="entry-desc">{{ t('apphome.gameChanges.originalFiles') }}</span>
                                        </span>
                                        <Icons v-if="!g.pick" kind="checkmark" size="small" :color="TONE_TEXT.ok" />
                                    </motion.button>

                                    <motion.button
                                        v-for="p in g.hits"
                                        :key="p.id"
                                        :ref="(el) => track(el, p)"
                                        class="preset-row"
                                        :class="`state-${rowView(p.id).state}`"
                                        :disabled="!canPick || rowView(p.id).state === 'blocked' || rowView(p.id).state === 'problem'"
                                        :initial="rowLook(rowView(p.id))"
                                        :animate="rowLook(rowView(p.id))"
                                        :while-hover="rowView(p.id).state === 'idle' && canPick ? LIFT : undefined"
                                        :transition="FAST"
                                        @click="onRow(p.id)"
                                    >
                                        <span class="preset-thumb">
                                            <img v-if="previews[p.id]" :src="previews[p.id]" class="preset-img" alt="" />
                                            <Icons v-else kind="missingImage" size="normal" />
                                        </span>
                                        <span class="preset-body">
                                            <span class="entry-label preset-name">
                                                <span v-for="(part, i) in split(p.name)" :key="i" :class="{ hit: part.hit }">{{ part.text }}</span>
                                            </span>
                                            <span
                                                v-if="rowDesc(p.id)"
                                                class="entry-desc"
                                                :class="`tone-${rowDesc(p.id)?.tone}`"
                                            ><eRichText :text="rowDesc(p.id)?.text ?? ''" /></span>
                                        </span>
                                        <eThrobber v-if="picking === p.id" active />
                                        <Icons
                                            v-else-if="rowView(p.id).state === 'picked'"
                                            kind="checkmark"
                                            size="small"
                                            :color="TONE_TEXT[rowView(p.id).tone]"
                                        />
                                    </motion.button>
                                </section>
                            </div>
                        </div>
                    </div>

                    <!-- Permissions tab: a row only opens the consent card, which gives the answer. -->
                    <div v-else-if="activeTab === 'permissions'" class="panel-body">
                        <template v-for="(group, gi) in permissionGroups" :key="group.level">
                            <eSectionHead
                                :index="gi + 1"
                                :label="t(`components.plugin.permissions.group.${group.level}`)"
                                :count="pad(group.scopes.length)"
                                :class="{ 'head-gap': gi > 0 }"
                            />
                            <ePermissionRow
                                v-for="scope in group.scopes"
                                :key="scope.id"
                                :scope="scope"
                                :plugin-name="plugin.name"
                                :key-state="keyState(scope)"
                                :locked="permissionLocked(scope)"
                                :dimmed="reviewing !== null && reviewing !== scope.id"
                                @review="onReview(scope)"
                            />
                        </template>
                    </div>

                    <!-- Footer: how a change on this tab reaches the plugin, or what blocks it now -->
                    <div class="panel-footer">
                        <span class="footer-mark" :class="`tone-${footer.tone}`" />
                        <span
                            v-tip="footer.tone === 'bad' ? footer.rule : undefined"
                            class="mono upper footer-rule"
                            :class="`tone-${footer.tone}`"
                        >{{ footer.rule }}</span>
                        <span v-if="footer.readout" class="mono upper" :class="`tone-${footer.readoutTone}`">{{ footer.readout }}</span>
                    </div>
                </div>

                </motion.div>
            </div>
        </motion.div>

    </div>
</template>

<style scoped>
.plugin-config-backdrop {
    position: fixed;
    top: 48px;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-5);
}

.plugin-config-motion {
    position: relative;
    width: 100%;
    max-width: 720px;
    height: 100%;
    max-height: 560px;
}

.plugin-config-panel {
    position: relative;
    z-index: 1;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: hsla(142, 10%, 4%, 0.92); /* crank up transparency cuz for some unbeknownst fucking reason blur refuses to render in prod ffs. */
    box-sizing: border-box;
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 10px 0 10px 0;
    box-shadow: 0 8px 32px rgba(0,0,0,0.5);
}

.panel-blur {
    position: absolute;
    inset: 0;
    z-index: 0;
    backdrop-filter: blur(35px);
    corner-shape: bevel;
    border-radius: 10px 0 10px 0;
    pointer-events: none;
}

.panel-scale {
    position: relative;
    z-index: 1;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
}

.panel-inner {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
}

/* Shared text */

.mono {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
}

.upper {
    text-transform: uppercase;
    white-space: nowrap;
}

.tone-ok {
    color: var(--accent-200);
}

.tone-wait {
    color: var(--accent-600);
}

.tone-bad {
    color: var(--error-highlight);
}

.tone-muted {
    color: var(--text-muted);
}

.tone-main {
    color: var(--text-main);
}

.entry-label {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
    line-height: 1.3;
    user-select: none;
    -webkit-user-select: none;
}

/* A line of prose under a label. */
.entry-hint {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    color: var(--text-muted);
    line-height: 1.35;
    overflow-wrap: anywhere;
    user-select: none;
    -webkit-user-select: none;
}

/* A state or a fact under a label, in the telemetry face. */
.entry-desc {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
    line-height: 1.35;
    overflow-wrap: anywhere;
    user-select: none;
    -webkit-user-select: none;
}

.section-desc {
    flex-shrink: 0;
    margin: 0;
    padding: 4px 12px 0;
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    color: var(--text-muted);
    line-height: 1.35;
    user-select: none;
    -webkit-user-select: none;
}

/* Header */

.panel-header {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-shrink: 0;
    padding: 12px 12px 12px 16px;
}

.kind-tile {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 36px;
    height: 36px;
    background: var(--black-2);
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    border: 1px solid var(--base-600);
}

.panel-title-group {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.panel-name {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-3);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    user-select: none;
    -webkit-user-select: none;
}

.panel-sub {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    user-select: none;
    -webkit-user-select: none;
}

.panel-status {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}

.header-divider {
    flex-shrink: 0;
    width: 1px;
    height: 20px;
    background: var(--base-600);
}

.close-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    padding: 0;
    background: none;
    border: none;
    cursor: pointer;
    opacity: 0.8;
}

.close-btn:hover {
    opacity: 1;
}

/* Tabs */

.panel-tabs {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
    padding: 0 16px 8px;
    border-bottom: 1px solid var(--base-600);
}

.tab-btn {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 136px;
    height: 28px;
    padding: 0 10px;
    box-sizing: border-box;
    overflow: hidden;
    color: var(--text-muted);
    border: none;
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
}

.tab-btn:not(.blocked, .active):hover .tab-label {
    color: var(--text-main);
}

.tab-btn.blocked {
    color: var(--base-600);
    cursor: default;
}

.tab-hatch {
    position: absolute;
    inset: 0;
    opacity: 0.35;
    background: repeating-linear-gradient(135deg, var(--base-600) 0 1px, transparent 1px 10px);
    pointer-events: none;
}

/* Positioned, so the text paints over the hatch. */
.tab-index,
.tab-label,
.tab-count,
.tab-pip {
    position: relative;
}

.tab-btn.active {
    color: var(--black-1);
    cursor: default;
}

.tab-index,
.tab-count {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    white-space: nowrap;
}

.tab-label {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    font-weight: var(--font-weight-2);
    white-space: nowrap;
}

.tab-btn.active .tab-label {
    color: var(--black-1);
}

.tab-spacer {
    flex: 1;
    min-width: 8px;
}

.tab-pip {
    flex-shrink: 0;
    width: 6px;
    height: 6px;
    background: var(--canary-yellow);
}

.tab-btn.active .tab-pip {
    background: var(--black-1);
}

/* Body */

.panel-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    scrollbar-width: thin;
    scrollbar-color: var(--black-3) transparent;
}

.head-gap {
    margin-top: 10px;
}

.empty-state {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
    text-align: center;
    padding: var(--space-4);
    user-select: none;
    -webkit-user-select: none;
}

/* Config and keybind rows: the label on the left, one 220 px control column on the right */

.config-row {
    flex-shrink: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 220px;
    align-items: center;
    column-gap: 16px;
    min-height: 36px;
    padding: 6px 8px 6px 12px;
    box-sizing: border-box;
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
}

.config-row.stacked {
    grid-template-columns: minmax(0, 1fr);
    row-gap: var(--space-2);
}

.config-row-label {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.config-row-control {
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: flex-start;
}

.config-row.disabled .config-row-label {
    opacity: 0.5;
}

.config-divider {
    flex-shrink: 0;
    height: 1px;
    margin: 4px 0;
    background: var(--base-600);
    opacity: 0.5;
}

.ctl-narrow {
    width: 96px;
}

.ctl-full {
    width: 100%;
}

.position-display {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
}

.keybind-row {
    width: 100%;
    text-align: left;
    border: none;
    cursor: pointer;
}

/* Game changes: search on top, the group rail on the left, the presets of the open group on the right */

.gc-body {
    gap: 12px;
    overflow: hidden;
}

.preset-search {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    height: 32px;
    padding: 0 10px;
    box-sizing: border-box;
    background: var(--black-2);
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 4px 0 4px 0;
}

.preset-search:focus-within {
    border-color: var(--text-muted);
}

.preset-search-input {
    flex: 1;
    min-width: 0;
    padding: 0;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-main);
    background: none;
    border: none;
    outline: none;
}

.preset-search-input::placeholder {
    color: var(--text-muted);
}

.search-clear {
    display: flex;
    padding: 2px;
    background: none;
    border: none;
    cursor: pointer;
}

.gc-cols {
    display: flex;
    gap: 16px;
    flex: 1;
    min-height: 0;
}

.gc-rail {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex-shrink: 0;
    width: 220px;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--black-3) transparent;
}

.rail-caption {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 6px;
}

.rail-item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    column-gap: 10px;
    row-gap: 4px;
    align-items: center;
    flex-shrink: 0;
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

.gc-list {
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--black-3) transparent;
}

.gc-section {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.preset-row {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    padding: var(--space-2);
    border: 1px solid;
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    text-align: left;
    cursor: pointer;
}

.preset-row:disabled {
    cursor: default;
}

.preset-thumb {
    flex-shrink: 0;
    width: 64px;
    height: 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    background: var(--black-2);
    color: var(--text-muted);
}

.preset-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    user-select: none;
    -webkit-user-select: none;
}

.preset-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.preset-name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.preset-row.state-removing .preset-name {
    color: var(--text-muted);
    text-decoration: line-through;
}

.preset-row.state-blocked .preset-name,
.preset-row.state-blocked .preset-thumb {
    opacity: 0.5;
}

.hit {
    text-decoration: underline;
    text-underline-offset: 2px;
}

/* Footer */

.panel-footer {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    height: 36px;
    padding: 0 16px;
    box-sizing: border-box;
    border-top: 1px solid var(--base-600);
    user-select: none;
    -webkit-user-select: none;
}

.footer-mark {
    flex-shrink: 0;
    width: 6px;
    height: 6px;
    background: currentColor;
}

.footer-rule {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}
</style>
