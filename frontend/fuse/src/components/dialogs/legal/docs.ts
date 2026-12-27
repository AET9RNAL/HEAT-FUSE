import type { Component } from 'vue'
import type { LegalDocKind } from './versions'
import LicenseTerms from './LicenseTerms.vue'
import TermsOfService from './TermsOfService.vue'
import PrivacyPolicy from './PrivacyPolicy.vue'

/** The titles follow the App language. The bodies stay in English, because the user accepts that text. */
export const LEGAL_DOCS: Record<LegalDocKind, { titleKey: string; kickerKey: string; body: Component }> = {
    license: { titleKey: 'appabout.linkTerms',     kickerKey: 'applegal.licenseKicker', body: LicenseTerms },
    tos:     { titleKey: 'appauth.termsOfService', kickerKey: 'applegal.tosKicker',     body: TermsOfService },
    privacy: { titleKey: 'appauth.privacyPolicy',  kickerKey: 'applegal.privacyKicker', body: PrivacyPolicy },
}
