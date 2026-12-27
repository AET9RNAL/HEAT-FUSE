import type { AppLanguage } from '../stores/app'

// The App codes differ from the system codes: "ua" is Ukrainian (uk), and "br" is Portuguese (pt).
// A system "br" is Breton, so it must not match.
const CATALOGS = new Map<string, AppLanguage>([
    ['en', 'en'],
    ['fr', 'fr'],
    ['de', 'de'],
    ['es', 'es'],
    ['it', 'it'],
    ['pt', 'br'],
    ['pl', 'pl'],
    ['ru', 'ru'],
    ['uk', 'ua'],
    ['ja', 'ja'],
])

const TRADITIONAL_CHINESE_REGIONS = ['tw', 'hk', 'mo']

/** The script decides when the tag has one: zh-Hans-HK is Simplified, although Hong Kong writes Traditional. */
function chineseCatalog(subtags: string[]): AppLanguage {
    if (subtags.includes('hant')) return 'zh-tw'
    if (subtags.includes('hans')) return 'zh-cn'
    return subtags.some(tag => TRADITIONAL_CHINESE_REGIONS.includes(tag)) ? 'zh-tw' : 'zh-cn'
}

/**
 * The App language for the user's system languages, which come in order of preference. The first one that has a
 * catalog wins, and a list with no match gives English.
 */
export function matchAppLanguage(systemLanguages: readonly string[]): AppLanguage {
    for (const tag of systemLanguages) {
        const [code, ...subtags] = tag.toLowerCase().split(/[-_]/)
        if (code === 'zh') return chineseCatalog(subtags)
        const catalog = CATALOGS.get(code!)
        if (catalog) return catalog
    }
    return 'en'
}
