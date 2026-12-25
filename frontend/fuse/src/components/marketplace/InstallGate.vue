<script setup lang="ts">
import { computed } from 'vue'
import { AnimatePresence } from 'motion-v'
import { useRegistryStore } from '../../stores/registry'
import { useI18n } from '../../composables/useI18n'
import { compareVersions } from '../../utils/registry-api'
import eModal from '../dialogs/eModal.vue'
import eButton from '../inputs/eButton.vue'
import eStepSegment, { type StepState } from '../ui/eStepSegment.vue'

const registry = useRegistryStore()
const { t } = useI18n()

const gate = computed(() => registry.gate)
const phase = computed(() => gate.value?.phase ?? 'ask')
const busy = computed(() => phase.value !== 'ask')

// Each row with the file of the same plugin on disk. The install replaces that file.
const rows = computed(() => (gate.value?.plan.requested ?? []).map((row) => {
    const id = row.plugin_id?.toLowerCase()
    const current = id ? registry.installed.find(f => f.plugin_id.toLowerCase() === id) ?? null : null
    return { row, current }
}))
const kind = computed<'install' | 'update'>(() =>
    rows.value.length > 0 && rows.value.every(({ row, current }) => current && compareVersions(row.version, current.version) > 0)
        ? 'update'
        : 'install')

const title = computed(() => t(busy.value ? `registry.gate.busyTitle.${kind.value}` : `registry.gate.title.${kind.value}`))
const body = computed(() => {
    if (phase.value === 'stopping') return t('registry.gate.stoppingBody')
    if (phase.value === 'installing') return t('registry.gate.installingBody')
    return t('registry.gate.body')
})

const steps = computed<{ index: string; label: string; state: StepState }[]>(() => {
    const installing = phase.value === 'installing'
    return [
        { index: '01', label: t('registry.gate.step.stop'), state: installing ? 'done' : 'active' },
        { index: '02', label: t(`registry.gate.step.${kind.value}`), state: installing ? 'active' : 'next' },
        { index: '03', label: t('registry.gate.step.launch'), state: 'next' },
    ]
})

const progressLabel = computed(() => {
    if (phase.value !== 'installing') return t('registry.gate.stopping')
    const share = Math.floor((registry.downloads?.share ?? 0) * 100)
    return t(`registry.gate.progress.${kind.value}`, { share: String(share) })
})
</script>

<template>
    <Teleport to="body">
        <AnimatePresence>
            <eModal
                v-if="gate && rows.length"
                key="install-gate"
                :title="title"
                :body="body"
                tag="INSTALL"
                :width="520"
                :dismissible="!busy"
                @close="registry.cancelGate()"
            >
                <div class="gate-plugins">
                    <div v-for="{ row, current } in rows" :key="row.file_id ?? ''" class="gate-plugin">
                        <span class="gate-name">{{ row.project_name }}</span>
                        <span class="gate-versions">
                            <template v-if="current">
                                <span>{{ current.version }}</span>
                                <span aria-hidden="true">→</span>
                            </template>
                            <span class="gate-to">{{ row.version }}</span>
                        </span>
                    </div>
                </div>

                <div class="gate-steps">
                    <eStepSegment
                        v-for="s in steps"
                        :key="s.index"
                        :index="s.index"
                        :label="s.label"
                        :state="s.state"
                    />
                </div>

                <template #controls>
                    <eButton
                        size="half"
                        variant="tertiary"
                        :label="t('registry.gate.cancel')"
                        :disabled="busy"
                        @click="registry.cancelGate()"
                    />
                    <eButton
                        size="full"
                        variant="accent"
                        :label="t(`registry.gate.action.${kind}`)"
                        :system-state="busy ? 'processing' : 'idle'"
                        :state-label="progressLabel"
                        @click="registry.stopFuseAndInstall()"
                    />
                </template>
            </eModal>
        </AnimatePresence>
    </Teleport>
</template>

<style scoped>
.gate-plugins {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
}

.gate-plugin {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
}

.gate-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-primary);
    font-size: var(--main-font-size-3);
    font-weight: var(--font-weight-2);
    color: var(--text-main);
}

.gate-versions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: var(--font-microcopy);
    font-size: var(--secondary-font-size-4);
    color: var(--text-muted);
}

.gate-to {
    color: #84ffb1;
}

.gate-steps {
    display: flex;
    gap: 5px;
}
</style>
