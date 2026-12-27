import { setI18nLocale } from '../composables/useI18n'
import type { AppLanguage } from '../stores/app'

interface LanguageSource {
    language: () => Promise<string>
    onLanguage: (cb: (language: string) => void) => void
}

/**
 * For a window with no App store, such as the stage and the consent view. A browser page (OBS) has no source and stays
 * on English.
 */
export function followAppLanguage(source: LanguageSource | undefined): void {
    if (!source) return
    const apply = (language: string): void => setI18nLocale(language as AppLanguage)
    source.onLanguage(apply)
    source.language().then(apply).catch((e: unknown) => console.error('[i18n] no language from the App', e))
}
