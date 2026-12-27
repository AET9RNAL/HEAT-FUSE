<script setup lang="ts">
import { computed } from 'vue'
import { motion } from 'motion-v'
import Icons, { type IconKind } from '../ui/Icons.vue'
import ePermissionKey, { type PermissionKeyState } from './ePermissionKey.vue'
import type { PluginPermission } from '../../stores/plugins'
import { useI18n } from '../../composables/useI18n'
import { useScopeText } from '../../composables/useScopeText'

const props = defineProps<{
    scope: PluginPermission
    pluginName: string
    keyState: PermissionKeyState
    /** A click opens no card: FUSE is off, FUSE fixes the scope, or another card is open. */
    locked: boolean
    /** Another row waits for its card. This row steps back so the waiting one stands out. */
    dimmed: boolean
}>()

const emit = defineEmits<{ review: [] }>()

const { t } = useI18n()
const { scopeLabel, scopeDescription } = useScopeText()

const icon = computed<IconKind>(() => (props.scope.icon as IconKind | undefined) || 'permission')

const tip = computed(() => {
    if (props.scope.level === 'core') return t('components.plugin.permissions.coreOnly')
    return props.scope.editable ? t('components.plugin.permissions.change') : undefined
})

const FAST = { duration: 0.15 }
const LIFT = { backgroundColor: 'rgba(242, 242, 242, 0.05)' }
const look = computed(() => ({
    opacity: props.dimmed ? 0.4 : 1,
    backgroundColor: 'rgba(242, 242, 242, 0)',
}))
</script>

<template>
    <!-- aria-disabled, not disabled: a disabled button gets no hover, so the tip that says why would never show. -->
    <motion.button
        v-tip="tip"
        type="button"
        class="e-permission-row"
        :class="{ locked, fixed: !scope.editable }"
        :aria-disabled="locked"
        :initial="look"
        :animate="look"
        :while-hover="locked ? undefined : LIFT"
        :transition="FAST"
        @click="emit('review')"
    >
        <span class="tile"><Icons :kind="icon" size="normal" color="var(--text-main)" /></span>
        <span class="body">
            <span class="label">{{ scopeLabel(scope) }}</span>
            <span class="hint">{{ scopeDescription(scope) }}</span>
            <span v-if="scope.reason" class="claim">
                <span class="mono">{{ t('components.plugin.permissions.says', { plugin: pluginName }) }}</span>
                <span class="why">{{ scope.reason }}</span>
            </span>
        </span>
        <span class="trail">
            <span class="mono change">{{ t('components.plugin.permissions.changeShort') }}</span>
            <ePermissionKey
                :state="keyState"
                :label="t(`components.plugin.permissions.state.${scope.state}`)"
            />
        </span>
    </motion.button>
</template>

<style scoped>
/* The FUSE text says what the scope does. The claim block says why the author wants it. */
.e-permission-row {
    flex-shrink: 0;
    display: flex;
    align-items: flex-start;
    gap: 12px;
    width: 100%;
    padding: 10px 12px 12px 8px;
    box-sizing: border-box;
    text-align: left;
    border: none;
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
}

.e-permission-row.locked {
    cursor: default;
}

.e-permission-row.fixed .body,
.e-permission-row.fixed .tile {
    opacity: 0.5;
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
    border: 1px solid var(--base-600);
}

.tile {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    box-sizing: border-box;
    background: var(--black-2);
    border: 1px solid var(--base-600);
    corner-shape: bevel;
    border-radius: 6px 0 6px 0;
}

.body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.label {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
    line-height: 1.3;
}

.hint {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    color: var(--text-muted);
    line-height: 1.35;
    overflow-wrap: anywhere;
}

.mono {
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
    text-transform: uppercase;
    white-space: nowrap;
    color: var(--text-muted);
}

.claim {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px 0 2px 8px;
    border-left: 1px solid var(--base-600);
}

.why {
    font-family: var(--font-primary);
    font-size: var(--main-font-size-4);
    color: var(--text-main);
    line-height: 1.35;
    overflow-wrap: anywhere;
}

.trail {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    padding-top: 4px;
}

.change {
    visibility: hidden;
    color: var(--text-main);
}

.e-permission-row:not(.locked):hover .change {
    visibility: visible;
}
</style>
