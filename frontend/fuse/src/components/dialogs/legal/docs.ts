import type { Component } from 'vue'
import type { LegalDocKind } from './versions'
import LicenseTerms from './LicenseTerms.vue'
import TermsOfService from './TermsOfService.vue'
import PrivacyPolicy from './PrivacyPolicy.vue'

export const LEGAL_DOCS: Record<LegalDocKind, { title: string; kicker: string; body: Component }> = {
    license: { title: 'Terms & Conditions', kicker: 'License + Fair Play Rules', body: LicenseTerms },
    tos:     { title: 'Terms of Service',   kicker: 'Accounts + Marketplace',    body: TermsOfService },
    privacy: { title: 'Privacy Policy',     kicker: 'How FUSE handles your data', body: PrivacyPolicy },
}
