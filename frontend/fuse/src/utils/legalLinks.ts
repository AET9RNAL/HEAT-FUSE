export type LegalLink = 'tos' | 'privacy'

export interface LegalPart {
    text: string
    link?: LegalLink
}

/**
 * The catalogs mark the links as <tos>…</tos> and <privacy>…</privacy> inside the whole sentence, because some
 * languages inflect the document names or put words after them.
 */
export function splitLegalLinks(sentence: string): LegalPart[] {
    return [...sentence.matchAll(/<(tos|privacy)>(.*?)<\/\1>|[^<]+/g)].map(([text, link, label]) =>
        link ? { text: label, link: link as LegalLink } : { text },
    )
}
