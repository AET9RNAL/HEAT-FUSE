export type LegalDocKind = 'license' | 'tos' | 'privacy'

/**
 * The effective date of each legal text, as YYYY-MM-DD. The date is also the version that users accept, so a new
 * date shows the Terms & Conditions gate, the Terms of Service gate or the Privacy Policy notice again. Change a date
 * only for a material change. test/legalVersions.test.ts fails when a text changes, so that each change gets this
 * decision. README.md shows the Terms & Conditions date too.
 */
export const LEGAL_VERSIONS: Record<LegalDocKind, string> = {
    license: '2026-12-26',
    tos: '2026-12-26',
    privacy: '2026-12-26',
}

// UTC, because the version has no time of day. A local time zone west of UTC shows midnight UTC as the day before.
const EFFECTIVE_DATE = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
})

export function formatEffectiveDate(version: string): string {
    return EFFECTIVE_DATE.format(new Date(`${version}T00:00:00Z`))
}
