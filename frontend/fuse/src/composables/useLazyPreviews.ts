import { onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { OverridePreset, PluginRecord } from '../stores/plugins'

/**
 * Preset previews that load when their element scrolls near `root`: one package read for each image, so a plugin with
 * many presets does not read every image when the list opens.
 */
export function useLazyPreviews(plugin: Ref<PluginRecord | null>, root: Ref<HTMLElement | null>) {
    const previews = ref<Record<string, string>>({})
    const waiting = new Map<Element, OverridePreset>()
    let observer: IntersectionObserver | null = null

    async function load(p: OverridePreset) {
        const file = plugin.value?.filePath
        if (!file || !p.preview || previews.value[p.id]) return
        const url = await window.pluginsAPI.readPreview(file, p.preview)
        if (url) previews.value = { ...previews.value, [p.id]: url }
    }

    function start(el: HTMLElement | null) {
        observer?.disconnect()
        observer = null
        for (const k of [...waiting.keys()]) if (!k.isConnected) waiting.delete(k)
        if (!el) return
        observer = new IntersectionObserver((entries) => {
            for (const e of entries) {
                if (!e.isIntersecting) continue
                const p = waiting.get(e.target)
                observer?.unobserve(e.target)
                waiting.delete(e.target)
                if (p) void load(p)
            }
        }, { root: el, rootMargin: '240px 0px' })
        for (const k of waiting.keys()) observer.observe(k)
    }

    /** For a template ref callback: an element, or a component instance with `$el`. */
    function track(target: unknown, p: OverridePreset) {
        const el = target && typeof target === 'object' && '$el' in target ? (target as { $el: unknown }).$el : target
        if (!(el instanceof Element) || !p.preview || previews.value[p.id] || waiting.has(el)) return
        waiting.set(el, p)
        observer?.observe(el)
    }

    watch(root, start, { flush: 'post', immediate: true })
    watch(() => plugin.value?.filePath, () => {
        previews.value = {}
        waiting.clear()
    })
    onBeforeUnmount(() => observer?.disconnect())

    return { previews, track }
}
