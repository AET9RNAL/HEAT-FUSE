// URL slug rules. The SQL CHECK `registry.valid_slug` enforces the same rules on the server.

export const SLUG_MIN = 3
export const SLUG_MAX = 64
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
    'new', 'edit', 'settings', 'admin', 'api', 'cdn', 'files', 'file', 'project', 'projects',
    'user', 'users', 'search', 'discover', 'moderation', 'login', 'fuse', 'heat', 'maven',
])

export type SlugFormat = 'ok' | 'format' | 'reserved'

/** Default slug from a project name: `[IU] Additions` -> `iu-additions`. */
export function slugify(name: string): string {
    return name
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, SLUG_MAX)
        .replace(/-+$/, '')
}

/** Format and reserved-word check only. Availability needs the server (`registry.slug_available`). */
export function slugFormat(slug: string): SlugFormat {
    if (slug.length < SLUG_MIN || slug.length > SLUG_MAX || !SLUG_RE.test(slug)) return 'format'
    if (RESERVED_SLUGS.has(slug)) return 'reserved'
    return 'ok'
}
