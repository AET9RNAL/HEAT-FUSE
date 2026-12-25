<script setup lang="ts">
import { computed } from 'vue'
import { motion } from 'motion-v'
import eKey from '../ui/eKey.vue'
import { useI18n } from '../../composables/useI18n'

const props = defineProps<{
    /** `mod+mod+key`, or "" when the action has no bind. */
    combo: string
    capturing: boolean
    /** The modifiers held so far in the capture. */
    mods: string[]
}>()

const { t } = useI18n()

const MODIFIERS = new Set(['ctrl', 'alt', 'shift', 'meta'])

function keyLabel(part: string): string {
    if (!MODIFIERS.has(part) && part.length <= 3) return part.toUpperCase()
    return part.charAt(0).toUpperCase() + part.slice(1)
}

// The last part is the bound key, also when it is a bare modifier of a hold bind. The parts before it are modifiers.
const keys = computed(() => {
    const parts = props.combo ? props.combo.split('+') : []
    return parts.map((p, i) => ({
        label: keyLabel(p),
        variant: i === parts.length - 1 ? 'standalone' as const : 'functional' as const,
    }))
})

const heldKeys = computed(() => props.mods.map(keyLabel))

// motion-v writes the color it animates inline, so the border color comes from the tokens and not from a state class.
const token = (name: string, fallback: string): string =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
const LINE = 'rgba(82, 82, 82, 1)'
const LIVE = token('--accent-200', 'rgb(143, 255, 184)')
const FAST = { duration: 0.15 }
</script>

<template>
    <motion.span
        class="e-keybind-field"
        :class="{ capturing }"
        :initial="{ borderColor: capturing ? LIVE : LINE }"
        :animate="{ borderColor: capturing ? LIVE : LINE }"
        :transition="FAST"
    >
        <template v-if="capturing && !heldKeys.length">
            <span class="prompt">{{ t('components.plugin.keybinds.press') }}</span>
            <eKey label="Esc" size="mini" />
        </template>
        <template v-else-if="capturing">
            <eKey
                v-for="(k, i) in heldKeys"
                :key="`${k}${i}`"
                :label="k"
                size="mini"
            />
            <eKey size="mini" />
        </template>
        <template v-else-if="keys.length">
            <eKey
                v-for="(k, i) in keys"
                :key="`${k.label}${i}`"
                :label="k.label"
                :variant="k.variant"
                size="mini"
            />
        </template>
        <span v-else class="unset">{{ t('components.plugin.keybinds.notSet') }}</span>
    </motion.span>
</template>

<style scoped>
.e-keybind-field {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    height: 26px;
    padding: 0 4px;
    box-sizing: border-box;
    background: var(--black-2);
    border: 1px solid;
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
}

.prompt,
.unset {
    flex: 1;
    min-width: 0;
    padding-left: 6px;
    overflow: hidden;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
    text-transform: uppercase;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.prompt {
    color: var(--accent-200);
}

.unset {
    color: var(--text-muted);
}
</style>
