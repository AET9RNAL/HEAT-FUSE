<script setup lang="ts">
import { computed } from 'vue'
import { motion } from 'motion-v'
import Icons from '../ui/Icons.vue'

const props = withDefaults(defineProps<{
    /** 1-based. Leave it out where a number next to the label reads as a count. */
    index?: number
    label: string
    count?: string | number | null
    collapsible?: boolean
    collapsed?: boolean
}>(), {
    count: null,
    collapsible: false,
    collapsed: false,
})

const emit = defineEmits<{ toggle: [] }>()

const indexText = computed(() => props.index === undefined ? '' : String(props.index).padStart(2, '0'))
</script>

<template>
    <component
        :is="collapsible ? 'button' : 'div'"
        class="e-section-head"
        :class="{ collapsible, collapsed }"
        :type="collapsible ? 'button' : undefined"
        :aria-expanded="collapsible ? !collapsed : undefined"
        @click="collapsible && emit('toggle')"
    >
        <span v-if="indexText" class="index">{{ indexText }}</span>
        <span class="label">{{ label }}</span>
        <span class="rule" />
        <!-- <span v-if="count !== null" class="count">{{ count }}</span> -->
        <motion.span
            v-if="collapsible"
            class="chevron"
            :initial="{ rotate: collapsed ? -90 : 0 }"
            :animate="{ rotate: collapsed ? -90 : 0 }"
            :transition="{ duration: 0.15 }"
        >
            <Icons kind="chevron-down" size="small" color="var(--text-muted)" />
        </motion.span>
    </component>
</template>

<style scoped>
.e-section-head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    width: 100%;
    min-height: 24px;
    padding: 0;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
    text-align: left;
    color: var(--text-muted);
    background: none;
    border: none;
    user-select: none;
    -webkit-user-select: none;
}

.e-section-head.collapsible {
    cursor: pointer;
}

.label {
    overflow: hidden;
    font-weight: var(--font-weight-2);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--text-muted);
}

.e-section-head.collapsed .label {
    color: var(--text-muted);
}

.e-section-head.collapsible:hover .label {
    color: var(--text-main);
}

.rule {
    flex: 1;
    min-width: 16px;
    height: 1px;
    background: var(--base-600);
}

.count {
    white-space: nowrap;
}

.chevron {
    display: flex;
    line-height: 0;
}
</style>
