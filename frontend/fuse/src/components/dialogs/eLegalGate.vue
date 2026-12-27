<script setup lang="ts">
import eButton, { type SystemState } from '../inputs/eButton.vue'
import eLegalModal from './eLegalModal.vue'

withDefaults(defineProps<{
    doc: 'license' | 'tos'
    state?: SystemState
}>(), {
    state: 'idle',
})

const emit = defineEmits<{ accept: []; reject: [] }>()
</script>

<template>
    <eLegalModal :doc="doc" :dismissible="false">
        <template #controls>
            <eButton
                size="half"
                variant="tertiary"
                label="Reject"
                :disabled="state === 'processing'"
                @click="emit('reject')"
            />
            <div class="accept">
                <eButton
                    size="flex"
                    variant="accent"
                    label="Accept"
                    :system-state="state"
                    @click="emit('accept')"
                />
            </div>
        </template>
    </eLegalModal>
</template>

<style scoped>
/* Accept takes the footer width that Reject leaves. */
.accept {
    flex: 1;
    min-width: 0;
}
</style>
