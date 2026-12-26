// Version order, same rule as versionTuple/cmpTuple in runtime/src/host/resolver.ts
// and registry.version_cmp in SQL.

/** Numeric parts of a version. Any part without leading digits makes the whole version [0]. */
export function versionTuple(v: string): number[] {
    const out: number[] = []
    for (const part of String(v).split('.')) {
        const n = Number.parseInt(part, 10)
        if (Number.isNaN(n)) return [0]
        out.push(n)
    }
    return out.length ? out : [0]
}

/** -1, 0 or 1. Missing parts count as 0, so `5.1` equals `5.1.0`. */
export function versionCmp(a: string, b: string): number {
    const x = versionTuple(a)
    const y = versionTuple(b)
    const len = Math.max(x.length, y.length)
    for (let i = 0; i < len; i++) {
        const xv = x[i] ?? 0
        const yv = y[i] ?? 0
        if (xv !== yv) return xv < yv ? -1 : 1
    }
    return 0
}

/**
 * Game version format, the same as `<version_name>` in game_info.xml: 3 or 4 parts, such as `1.3.0.1`.
 * Keep in step with registry.valid_game_versions in SQL, the App and the registry worker.
 */
export const GAME_VERSION_RE = /^[0-9]{1,4}(\.[0-9]{1,4}){2,3}$/

/** Manifest `version` format accepted by the registry. */
export const FILE_VERSION_RE = /^[0-9]+(\.[0-9]+)*([-+][0-9A-Za-z.-]+)?$/
