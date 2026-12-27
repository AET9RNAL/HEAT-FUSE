<script lang="ts">
export type { LegalDocKind } from './legal/versions'
</script>

<script setup lang="ts">
import { AnimatePresence } from 'motion-v'
import eLegalModal from './eLegalModal.vue'
import eButton from '../inputs/eButton.vue'
import type { LegalDocKind } from './legal/versions'
import { useI18n } from '../../composables/useI18n'

defineProps<{ doc: LegalDocKind | null }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
</script>

<template>
    <Teleport to="body">
        <!-- The Teleport wraps AnimatePresence because the exit motion needs an element root, and a Teleport is not one. -->
        <AnimatePresence>
            <eLegalModal
                v-if="doc"
                :key="doc"
                :doc="doc"
                @close="emit('close')"
            >
                <template #controls>
                    <eButton
                        size="flex"
                        :label="t('common.close')"
                        @click="emit('close')"
                    />
                </template>
            </eLegalModal>
        </AnimatePresence>
    </Teleport>
</template>
