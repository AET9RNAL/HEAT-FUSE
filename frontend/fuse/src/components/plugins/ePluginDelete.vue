<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { AnimatePresence } from 'motion-v'
import eModal from '../dialogs/eModal.vue'
import eButton from '../inputs/eButton.vue'
import Icons, { type IconKind } from '../ui/Icons.vue'
import eSectionHead from './eSectionHead.vue'
import ePluginStatus from './ePluginStatus.vue'
import { usePluginsStore, type PluginRecord } from '../../stores/plugins'
import { useRegistryStore } from '../../stores/registry'
import { useI18n } from '../../composables/useI18n'

const props = defineProps<{
    /** The plugin to delete. Null closes the modal. */
    plugin: PluginRecord | null
}>()

const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const store = usePluginsStore()
const registry = useRegistryStore()

const HOLD_MS = 750

// The modal plays its exit after `plugin` goes null, so the content reads this copy.
const subject = shallowRef<PluginRecord | null>(null)
const busy = ref(false)
/** Null until a delete fails. Then the reason from the main process, which can be empty. */
const error = ref<string | null>(null)

watch(() => props.plugin, (plugin) => {
    if (!plugin) return
    subject.value = plugin
    busy.value = false
    error.value = null
}, { immediate: true })

const open = computed(() => props.plugin !== null)

interface Dependent {
    plugin: PluginRecord
    /** The plugin it requires, for a plugin that does not require the deleted one itself. */
    via: PluginRecord | null
    depth: number
    /** A later sibling follows, so the trunk goes on to the bottom edge of the row. */
    tail: boolean
    /** The depths of trunks that go through the row to a later sibling of a row above it. */
    guides: number[]
}

/**
 * Every plugin that FUSE skips at the next start, in tree order under the deleted plugin. The runtime also skips a
 * plugin whose required plugin did not load, so the walk follows each dependent to its own dependents.
 */
const dependents = computed<Dependent[]>(() => {
    const root = subject.value
    if (!root) return []
    const rows: Dependent[] = []
    const seen = new Set([root.plugin_id])
    const visit = (provider: PluginRecord, depth: number): void => {
        const next = store.plugins
            .filter(p => !seen.has(p.plugin_id) && p.dependencies?.includes(provider.plugin_id))
            .sort((a, b) => a.name.localeCompare(b.name))
        // Siblings claim their place first, so a plugin that requires the provider directly stays at this depth.
        for (const p of next) seen.add(p.plugin_id)
        for (const p of next) {
            rows.push({ plugin: p, via: depth > 0 ? provider : null, depth, tail: false, guides: [] })
            visit(p, depth + 1)
        }
    }
    visit(root, 0)
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        let k = i + 1
        while (k < rows.length && rows[k].depth > row.depth) k++
        if (k < rows.length && rows[k].depth === row.depth && rows[k].via === row.via) {
            row.tail = true
            for (let j = i + 1; j < k; j++) rows[j].guides.push(row.depth)
        }
    }
    return rows
})

function kindIcon(plugin: PluginRecord): IconKind {
    if (!plugin.overrides) return 'pluginRuntime'
    return plugin.hasRuntime === false ? 'pluginOverride' : 'pluginHybrid'
}

// An override-only plugin has no process, so its runtime tile shows only a reason FUSE did not take it.
function showRuntime(plugin: PluginRecord): boolean {
    return plugin.hasRuntime !== false || plugin.status === 'skipped' || plugin.status === 'error'
}

const statusLabel = (plugin: PluginRecord) => t(`components.plugin.status.${plugin.status}`)

const note = computed(() => {
    if (error.value !== null) {
        const failed = t('components.plugin.delete.failed')
        return { rule: error.value ? `${failed} ${error.value}` : failed, tone: 'bad' }
    }
    return { rule: t(dependents.value.length ? 'components.plugin.delete.stops' : 'components.plugin.delete.alone'), tone: 'muted' }
})

const countText = computed(() => {
    const count = dependents.value.length
    return t(count === 1 ? 'components.plugin.delete.countOne' : 'components.plugin.delete.count', { count })
})

// The hold guards only a delete that stops other plugins. A plugin alone deletes on press.
const guarded = computed(() => dependents.value.length > 0)
const holdMs = computed(() => guarded.value ? HOLD_MS : 1)
const holdLabels = computed(() => guarded.value ? [1, 2, 3].map(n => t(`components.plugin.delete.hold${n}`)) : undefined)

// A hold button ignores a plain click, so Enter or Space held on the button runs the same hold.
const holdKey = ref(false)

function close(): void {
    if (!busy.value) emit('close')
}

async function remove(): Promise<void> {
    const plugin = subject.value
    if (!plugin?.filePath || busy.value) return
    busy.value = true
    error.value = null
    const result = await window.pluginsAPI.deleteFile(plugin.filePath)
    busy.value = false
    if (!result.success) {
        error.value = result.error ?? ''
        return
    }
    store.remove(plugin.plugin_id)
    emit('close')
    await registry.refreshInstalled()
}
</script>

<template>
    <Teleport to="body">
        <AnimatePresence>
            <eModal
                v-if="open && subject"
                key="plugin-delete"
                :title="t('components.plugin.delete.title')"
                tag="DELETE"
                tone="danger"
                :width="560"
                :dismissible="!busy"
                @close="close"
            >
                <div class="pd-tree">
                    <div class="pd-root">
                        <span class="pd-kind pd-kind--root">
                            <Icons :kind="kindIcon(subject)" size="large" color="var(--text-main)" />
                        </span>
                        <span class="pd-info">
                            <span class="pd-title">
                                <span class="pd-name pd-name--root">{{ subject.name }}</span>
                                <span class="pd-by">{{ t('components.plugin.by') }}</span>
                                <span class="pd-author">{{ subject.author ?? '—' }}</span>
                            </span>
                            <span class="pd-meta">{{ subject.version }}</span>
                        </span>
                        <ePluginStatus v-if="showRuntime(subject)" :status="subject.status" :label="statusLabel(subject)" />
                    </div>

                    <template v-if="dependents.length">
                        <div class="pd-stem">
                            <eSectionHead :label="t('components.plugin.delete.dependents')" />
                        </div>
                        <ul class="pd-list">
                            <li
                                v-for="row in dependents"
                                :key="row.plugin.plugin_id"
                                class="pd-row"
                                :style="{ '--depth': row.depth }"
                            >
                                <span
                                    v-for="level in row.guides"
                                    :key="level"
                                    class="pd-guide"
                                    :style="{ '--level': level }"
                                    aria-hidden="true"
                                />
                                <span class="pd-elbow" aria-hidden="true" />
                                <span v-if="row.tail" class="pd-tail" aria-hidden="true" />
                                <span class="pd-kind">
                                    <Icons :kind="kindIcon(row.plugin)" size="normal" color="var(--text-main)" />
                                </span>
                                <span class="pd-info">
                                    <span class="pd-title">
                                        <span class="pd-name">{{ row.plugin.name }}</span>
                                        <span class="pd-by">{{ t('components.plugin.by') }}</span>
                                        <span class="pd-author">{{ row.plugin.author ?? '—' }}</span>
                                    </span>
                                    <span class="pd-meta">
                                        {{ row.plugin.version }}<template v-if="row.via"> · {{ t('components.plugin.delete.via', { name: row.via.name }) }}</template>
                                    </span>
                                </span>
                                <ePluginStatus
                                    v-if="showRuntime(row.plugin)"
                                    :status="row.plugin.status"
                                    :label="statusLabel(row.plugin)"
                                />
                            </li>
                        </ul>
                    </template>
                </div>

                <div class="pd-note" :class="`tone-${note.tone}`">
                    <span class="pd-note-mark" />
                    <span v-tip="note.tone === 'bad' ? note.rule : undefined" class="pd-note-rule">{{ note.rule }}</span>
                    <span v-if="dependents.length" class="pd-note-readout">{{ countText }}</span>
                </div>

                <template #controls>
                    <eButton
                        size="half"
                        variant="tertiary"
                        :label="t('common.cancel')"
                        :disabled="busy"
                        @click="close"
                    />
                    <div
                        class="pd-confirm"
                        @keydown.enter.prevent="holdKey = true"
                        @keydown.space.prevent="holdKey = true"
                        @keyup.enter="holdKey = false"
                        @keyup.space="holdKey = false"
                        @focusout="holdKey = false"
                    >
                        <eButton
                            size="flex"
                            tone="danger"
                            mode="hold"
                            :hold-ms="holdMs"
                            :hold-throbber="guarded"
                            :hold-labels="holdLabels"
                            :hold-active="holdKey"
                            :label="t('components.plugin.menu.delete')"
                            :system-state="busy ? 'processing' : 'idle'"
                            @click="remove"
                        />
                    </div>
                </template>
            </eModal>
        </AnimatePresence>
    </Teleport>
</template>

<style scoped>
/*
 * Tree geometry. A trunk runs down from the center of its parent's tile, and a branch of --branch px joins it to
 * the tile of the row. The root tile is larger, so the first trunk starts at --root-c and each depth adds --step.
 */
.pd-tree {
    --root: 44px;
    --root-c: calc(var(--root) / 2);
    --tile: 36px;
    --branch: 10px;
    --step: calc(var(--tile) / 2 + var(--branch));
    --row-h: 48px;
    --line: 1px solid var(--base-600);
    display: flex;
    flex-direction: column;
}

.pd-root {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    height: var(--root);
}

.pd-kind {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: var(--tile);
    height: var(--tile);
    box-sizing: border-box;
    background: var(--black-2);
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
}

.pd-kind--root {
    width: var(--root);
    height: var(--root);
}

.pd-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-0);
}

.pd-title {
    display: flex;
    align-items: baseline;
    gap: var(--space-0);
    min-width: 0;
    overflow: hidden;
}

.pd-name {
    min-width: 0;
    flex-shrink: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-primary);
    font-size: var(--main-font-size-3);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
    user-select: none;
    -webkit-user-select: none;
}

.pd-name--root {
    font-size: var(--main-font-size-2);
}

.pd-by,
.pd-author,
.pd-meta {
    white-space: nowrap;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    font-weight: var(--font-weight-3);
    user-select: none;
    -webkit-user-select: none;
}

.pd-by,
.pd-meta {
    color: var(--text-muted);
}

.pd-author {
    color: var(--text-main);
}

.pd-meta {
    overflow: hidden;
    text-overflow: ellipsis;
}

/* The label sits on the first trunk, so the trunk joins the root tile to the list. */
.pd-stem {
    position: relative;
    padding: var(--space-2) 0 var(--space-2) calc(var(--root-c) + var(--branch));
}

.pd-stem::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: var(--root-c);
    border-left: var(--line);
}

.pd-list {
    max-height: calc(4 * var(--row-h));
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
}

.pd-list::-webkit-scrollbar {
    width: 6px;
}

.pd-list::-webkit-scrollbar-track {
    background: transparent;
}

.pd-list::-webkit-scrollbar-thumb {
    background: var(--black-3);
}

.pd-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    box-sizing: border-box;
    height: var(--row-h);
    padding-right: var(--space-2);
    padding-left: calc(var(--root-c) + var(--branch) + var(--depth) * var(--step));
}

.pd-elbow,
.pd-tail,
.pd-guide {
    position: absolute;
    left: calc(var(--root-c) + var(--depth) * var(--step));
    border-left: var(--line);
    pointer-events: none;
}

/* Starts in the gap under the tile of the row above, so the trunk has no break between rows. */
.pd-elbow {
    top: calc((var(--tile) - var(--row-h)) / 2);
    width: var(--branch);
    height: calc(var(--row-h) / 2 + (var(--row-h) - var(--tile)) / 2);
    border-bottom: var(--line);
}

.pd-tail {
    top: calc(var(--row-h) / 2);
    bottom: 0;
}

.pd-guide {
    left: calc(var(--root-c) + var(--level) * var(--step));
    top: 0;
    bottom: 0;
}

.pd-note {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
    text-transform: uppercase;
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
}

.pd-note-mark {
    flex-shrink: 0;
    width: 6px;
    height: 6px;
    background: currentColor;
}

.pd-note-rule {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}

.pd-note-readout {
    color: var(--text-main);
}

.tone-muted {
    color: var(--text-muted);
}

.tone-bad {
    color: var(--error-highlight);
}

/* The delete button takes the footer width that Cancel leaves. */
.pd-confirm {
    flex: 1;
    min-width: 0;
}
</style>
