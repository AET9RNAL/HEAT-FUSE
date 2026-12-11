import { computed, ref, watch, type Ref } from 'vue'
import type { OverridePreset, OverrideStatus, PluginRecord } from '../stores/plugins'
import { useAppStore } from '../stores/app'
import { useI18n } from './useI18n'
import { kindTone, statusKind, type OverrideKind, type OverrideTone } from '../utils/overrideState'

/** The rail item and the section of one group. `id` "" is the group of the presets with no group. */
export interface BrowserGroup {
    id: string
    name: string
    /** 1-based, in manifest order. */
    index: number
    presets: OverridePreset[]
    /** The presets that match the query: all of them with no query. */
    hits: OverridePreset[]
    pick: OverrideStatus | null
    pickName: string
    pickKind: OverrideKind
    pickTone: OverrideTone
}

/** All groups in the rail. */
export const ALL_GROUPS = '*'

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Text split into the parts that match the query words and the parts that do not. */
export interface MatchPart {
    text: string
    hit: boolean
}

/**
 * The preset browser of one override plugin: its groups with their picks, the search, and the open group. The Home
 * preset window and the plugin settings tab both use it.
 */
export function usePresetBrowser(plugin: Ref<PluginRecord | null>) {
    const appStore = useAppStore()
    const { t } = useI18n()
    const query = ref('')
    const open = ref<string>(ALL_GROUPS)

    const overrides = computed(() => plugin.value?.overrides ?? null)
    const grouped = computed(() => (overrides.value?.groups.length ?? 0) > 0)
    const words = computed(() => fold(query.value).split(/\s+/).filter(Boolean))

    function matches(p: OverridePreset, groupName: string): boolean {
        if (!words.value.length) return true
        const hay = fold(`${p.name} ${groupName}`)
        return words.value.every(w => hay.includes(w))
    }

    const groups = computed<BrowserGroup[]>(() => {
        const o = overrides.value
        if (!o) return []
        const defs = [...o.groups]
        // Presets with no group form one more group. A plugin with no groups has only that one.
        if (o.presets.some(p => !p.group || !o.groups.some(g => g.id === p.group))) {
            defs.push({ id: '', name: grouped.value ? t('apphome.gameChanges.otherGroup') : plugin.value?.name ?? '' })
        }
        return defs.map((g, i) => {
            const presets = o.presets.filter(p => (g.id ? p.group === g.id : !o.groups.some(x => x.id === p.group)))
            const ids = new Set(presets.map(p => p.id))
            const pick = o.picks.find(s => s.preset !== null && ids.has(s.preset)) ?? null
            const pickKind = pick ? statusKind(pick, appStore.gameRunning) : 'none'
            return {
                id: g.id,
                name: g.name,
                index: i + 1,
                presets,
                hits: presets.filter(p => matches(p, g.name)),
                pick,
                pickName: pick ? presets.find(p => p.id === pick.preset)?.name ?? pick.preset ?? '' : '',
                pickKind,
                pickTone: kindTone(pickKind),
            }
        })
    })

    /** The groups the main area shows: the open one, or every group with a hit. */
    const sections = computed(() => {
        const list = open.value === ALL_GROUPS ? groups.value : groups.value.filter(g => g.id === open.value)
        return words.value.length ? list.filter(g => g.hits.length > 0) : list
    })

    const total = computed(() => overrides.value?.presets.length ?? 0)
    const hitCount = computed(() => groups.value.reduce((n, g) => n + g.hits.length, 0))
    const pickedGroups = computed(() => groups.value.filter(g => g.pick).length)
    const searching = computed(() => words.value.length > 0)

    /** The group of a preset. */
    function groupOf(presetId: string): BrowserGroup | null {
        return groups.value.find(g => g.presets.some(p => p.id === presetId)) ?? null
    }

    function split(text: string): MatchPart[] {
        if (!words.value.length) return [{ text, hit: false }]
        // Fold each character on its own, so a match in the folded text maps back to the original characters.
        const folded: string[] = []
        const from: number[] = []
        for (let i = 0; i < text.length; i++) {
            for (const c of fold(text[i])) {
                folded.push(c)
                from.push(i)
            }
        }
        const flat = folded.join('')
        const hit = new Array<boolean>(text.length).fill(false)
        for (const w of words.value) {
            for (let at = flat.indexOf(w); at >= 0; at = flat.indexOf(w, at + 1)) {
                for (let k = at; k < at + w.length; k++) hit[from[k]] = true
            }
        }
        const parts: MatchPart[] = []
        for (let i = 0; i < text.length; i++) {
            const last = parts[parts.length - 1]
            if (last && last.hit === hit[i]) last.text += text[i]
            else parts.push({ text: text[i], hit: hit[i] })
        }
        return parts
    }

    // A group that leaves the manifest closes.
    watch(groups, (list) => {
        if (open.value !== ALL_GROUPS && !list.some(g => g.id === open.value)) open.value = ALL_GROUPS
    })

    return {
        query,
        open,
        grouped,
        groups,
        sections,
        total,
        hitCount,
        pickedGroups,
        searching,
        groupOf,
        split,
    }
}
