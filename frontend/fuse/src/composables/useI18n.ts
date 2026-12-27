import { computed, readonly, ref } from 'vue'
import type { AppLanguage } from '../stores/app'
import type { TranslationSchema } from '../locales/schema'

import en from '../locales/en.json'
import fr from '../locales/fr.json'
import de from '../locales/de.json'
import es from '../locales/es.json'
import it from '../locales/it.json'
import br from '../locales/br.json'
import pl from '../locales/pl.json'
import ru from '../locales/ru.json'
import ua from '../locales/ua.json'
import ja from '../locales/ja.json'
import zhCn from '../locales/zh-cn.json'
import zhTw from '../locales/zh-tw.json'

// A key missing from a catalog falls back to English.
const locales: Record<AppLanguage, TranslationSchema> = {
    en: en as unknown as TranslationSchema,
    fr: fr as unknown as TranslationSchema,
    de: de as unknown as TranslationSchema,
    es: es as unknown as TranslationSchema,
    it: it as unknown as TranslationSchema,
    br: br as unknown as TranslationSchema,
    pl: pl as unknown as TranslationSchema,
    ru: ru as unknown as TranslationSchema,
    ua: ua as unknown as TranslationSchema,
    ja: ja as unknown as TranslationSchema,
    'zh-cn': zhCn as unknown as TranslationSchema,
    'zh-tw': zhTw as unknown as TranslationSchema,
}

// The App codes are not all valid language tags: "ua" is unassigned, and "br" means Breton.
// tokens.css selects the Japanese and Chinese fonts by these tags.
const htmlLang: Record<AppLanguage, string> = {
    en: 'en',
    fr: 'fr',
    de: 'de',
    es: 'es',
    it: 'it',
    br: 'pt-BR',
    pl: 'pl',
    ru: 'ru',
    ua: 'uk',
    ja: 'ja',
    'zh-cn': 'zh-CN',
    'zh-tw': 'zh-TW',
}

// No store import: the overlay stage has no Pinia, and the app store loads the Supabase client.
const locale = ref<AppLanguage>('en')

/** The App syncs this from its store. The stage and the consent view get it from Electron main (followAppLanguage). */
export function setI18nLocale(language: AppLanguage): void {
    locale.value = language
    // The synced profile can hold a code that only a newer App knows. Its texts fall back to English.
    document.documentElement.lang = htmlLang[language] ?? 'en'
}

function getNestedValue(obj: Record<string, unknown>, path: string): string | undefined {
    let current: unknown = obj
    for (const key of path.split('.')) {
        if (current === null || current === undefined || typeof current !== 'object') return undefined
        current = (current as Record<string, unknown>)[key]
    }
    return typeof current === 'string' ? current : undefined
}

function interpolate(
    template: string,
    params: Record<string, string | number>,
    resolveCommon?: (key: string) => string | undefined,
): string {
    return template.replace(/\{(\w+)\}/g, (match, key) => {
        if (params[key] !== undefined) return String(params[key])
        const common = resolveCommon?.(key)
        if (common !== undefined) return common
        return match
    })
}

/** The BCP 47 tag of the current language, for Intl. */
const languageTag = computed(() => htmlLang[locale.value] ?? 'en')

/** The locale for dates and numbers. English has many regional formats, so it keeps the format of the system. */
const formatLocale = computed(() => (locale.value === 'en' ? undefined : languageTag.value))

export function useI18n() {
    /** True when the catalogs have the key. For keys that come from data, such as a permission id. */
    function has(key: string): boolean {
        return getNestedValue(locales.en as unknown as Record<string, unknown>, key) !== undefined
    }

    function resolveCommon(key: string): string | undefined {
        const current = locales[locale.value]
        const fallback = locales.en
        return getNestedValue(current as unknown as Record<string, unknown>, `common.${key}`)
            ?? getNestedValue(fallback as unknown as Record<string, unknown>, `common.${key}`)
    }

    function t(key: string, params?: Record<string, string | number>): string {
        const current = locales[locale.value]
        const fallback = locales.en

        let value = getNestedValue(current as unknown as Record<string, unknown>, key)
        if (value === undefined) {
            value = getNestedValue(fallback as unknown as Record<string, unknown>, key)
        }
        if (value === undefined) {
            console.warn(`[i18n] Missing translation key: ${key}`)
            return key
        }

        return interpolate(value, params ?? {}, resolveCommon)
    }

    return { locale: readonly(locale), languageTag, formatLocale, t, has }
}

export default useI18n
