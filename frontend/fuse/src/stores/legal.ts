import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { supabase } from '../composables/supabase-client'
import { useI18n } from '../composables/useI18n'
import { eventBus } from '../events/eventBus'
import { logger } from '../utils/logger'
import { useAppStore } from './app'
import { useAuthStore } from './auth'
import { LEGAL_VERSIONS, type LegalDocKind } from '../components/dialogs/legal/versions'

export const useLegalStore = defineStore('legal', () => {
    const appStore = useAppStore()
    const authStore = useAuthStore()
    const { t } = useI18n()

    // `doc@version` entries on record for the signed-in account. null until they load: without the records
    // FUSE cannot tell a missing acceptance from a failed read, so no gate shows, and the next sign-in tries again.
    const recorded = ref<Set<string> | null>(null)
    const saving = ref(false)

    const entry = (doc: string, version: string) => `${doc}@${version}`
    const missing = (doc: LegalDocKind) => recorded.value !== null && !recorded.value.has(entry(doc, LEGAL_VERSIONS[doc]))

    const tosPending = computed(() => authStore.isSignedIn() && missing('tos'))
    // The notice waits for the ToS gate, so that only one legal window shows at a time.
    const privacyPending = computed(() => authStore.isSignedIn() && !tosPending.value && missing('privacy'))

    async function record(doc: LegalDocKind): Promise<boolean> {
        const { error } = await supabase.rpc('record_legal_acceptance', {
            p_doc: doc,
            p_version: LEGAL_VERSIONS[doc],
            p_app_version: appStore.appVersion || null,
        })
        if (error) {
            logger.error('Failed to record legal acceptance:', { doc, error })
            return false
        }
        recorded.value?.add(entry(doc, LEGAL_VERSIONS[doc]))
        return true
    }

    async function load(): Promise<void> {
        const { data, error } = await supabase.from('legal_acceptances').select('doc, version')
        if (error) {
            logger.warn('Failed to load legal records:', { error })
            return
        }
        recorded.value = new Set((data ?? []).map(r => entry(r.doc, r.version)))
        // The Terms & Conditions gate shows before sign-in, so the account gets that acceptance here.
        if (appStore.licenseAccepted && missing('license')) await record('license')
    }

    function acceptLicense(): void {
        appStore.licenseAcceptedVersion = LEGAL_VERSIONS.license
    }

    function rejectLicense(): void {
        appStore.licenseAcceptedVersion = ''
        window.close()
    }

    async function acceptTos(): Promise<void> {
        if (saving.value) return
        saving.value = true
        try {
            if (!(await record('tos'))) {
                eventBus.emit('notification', { message: t('appauth.legalSaveFailed'), type: 'error' })
            }
        } finally {
            saving.value = false
        }
    }

    async function rejectTos(): Promise<void> {
        const result = await authStore.logOut()
        if (result.success) eventBus.emit('notification', { message: t('appauth.legalDeclined'), type: 'warning' })
    }

    // The notice closes even when the record fails, because an offline user cannot clear it. Without the record,
    // the notice shows again at the next sign-in.
    function closePrivacy(): void {
        recorded.value?.add(entry('privacy', LEGAL_VERSIONS.privacy))
        void record('privacy')
    }

    eventBus.on('auth:success', () => { void load() })
    eventBus.on('auth:logout', () => { recorded.value = null })

    return {
        saving,
        tosPending,
        privacyPending,
        acceptLicense,
        rejectLicense,
        acceptTos,
        rejectTos,
        closePrivacy,
    }
})
