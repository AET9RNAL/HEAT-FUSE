<script setup lang="ts">
import { computed } from 'vue'
import eModal from './eModal.vue'
import { LEGAL_DOCS } from './legal/docs'
import { LEGAL_VERSIONS, formatEffectiveDate, type LegalDocKind } from './legal/versions'
import { useI18n } from '../../composables/useI18n'

const { t, formatLocale } = useI18n()

const props = withDefaults(defineProps<{
    doc: LegalDocKind
    dismissible?: boolean
}>(), {
    dismissible: true,
})

const emit = defineEmits<{ close: [] }>()

const entry = computed(() => LEGAL_DOCS[props.doc])
const effective = computed(() =>
    t('applegal.effective', { date: formatEffectiveDate(LEGAL_VERSIONS[props.doc], formatLocale.value) }),
)
</script>

<template>
    <eModal
        :title="t(entry.titleKey)"
        :meta="effective"
        tag="LEGAL"
        :width="600"
        :dismissible="dismissible"
        @close="emit('close')"
    >
        <div class="legal-scroll">
            <p class="legal-kicker">{{ t(entry.kickerKey) }}</p>
            <component :is="entry.body" />
        </div>
        <template v-if="$slots.controls" #controls>
            <slot name="controls" />
        </template>
    </eModal>
</template>

<style scoped>
/* A fixed height, so all documents open in one frame size. 220px keeps the head and controls on screen. */
.legal-scroll {
    height: min(480px, calc(100vh - 220px));
    overflow-y: auto;
    padding-right: var(--space-3);
}

.legal-kicker {
    margin: 0 0 var(--space-2) 0;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    line-height: 16px;
    color: var(--text-muted);
    text-transform: uppercase;
    user-select: none;
    -webkit-user-select: none;
}

/* The App scrollbar, the same as AppTab. */
.legal-scroll::-webkit-scrollbar {
    width: 6px;
}

.legal-scroll::-webkit-scrollbar-track {
    background: transparent;
}

.legal-scroll::-webkit-scrollbar-thumb {
    background-color: hsla(0, 0%, 100%, 0.15);
    border-radius: 4px;
    border-left: 4px solid transparent;
    background-clip: padding-box;
}

.legal-scroll::-webkit-scrollbar-thumb:hover {
    background-color: rgba(255, 255, 255, 0.25);
}
</style>
