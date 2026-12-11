import { readonly, ref } from 'vue'
import { usePluginsStore } from '../stores/plugins'
import { eventBus } from '../events/eventBus'
import { useI18n } from './useI18n'

/** The preset window over the App and the preset picks. One state for the App's lifetime. */
const open = ref<{ id: string } | null>(null)
const picking = ref<{ id: string; preset: string | null } | null>(null)
const slowPick = ref(false)
const pickError = ref('')
/** Picks run one at a time: a moved link sends an unlink and a link. */
let queue: Promise<void> = Promise.resolve()

export function useGamePresets() {
    const pluginsStore = usePluginsStore()
    const { t } = useI18n()

    function openPresets(id: string) {
        pickError.value = ''
        open.value = { id }
    }

    function close() {
        open.value = null
        pickError.value = ''
    }

    /** `on` undefined: the preset replaces all picks (null: none). true or false: it joins its group or leaves it. */
    async function runPick(id: string, preset: string | null, on?: boolean) {
        picking.value = { id, preset }
        pickError.value = ''
        // The runtime waits while the consent card is up on the stage.
        const slow = setTimeout(() => { slowPick.value = true }, 700)
        let error = ''
        try {
            const result = on === undefined || preset === null
                ? await pluginsStore.selectOverride(id, preset)
                : await pluginsStore.pickOverride(id, preset, on)
            if (!result.ok) error = result.error ?? ''
        } catch (e) {
            error = e instanceof Error ? e.message : String(e)
        } finally {
            clearTimeout(slow)
            slowPick.value = false
            picking.value = null
        }
        if (!error) return
        if (open.value?.id === id) pickError.value = error
        else eventBus.emit('notification', { message: t('components.plugin.overrides.pickFailed', { reason: error }), type: 'error' })
    }

    /** Replaces all picks of the plugin with one preset, or with none for null. */
    function pick(id: string, preset: string | null): Promise<void> {
        queue = queue.then(() => runPick(id, preset))
        return queue
    }

    /** Adds a preset to the plugin's picks (it replaces the pick of its group), or takes it out. */
    function toggle(id: string, preset: string, on: boolean): Promise<void> {
        queue = queue.then(() => runPick(id, preset, on))
        return queue
    }

    return {
        open: readonly(open),
        picking: readonly(picking),
        slowPick: readonly(slowPick),
        pickError: readonly(pickError),
        openPresets,
        close,
        pick,
        toggle,
    }
}
