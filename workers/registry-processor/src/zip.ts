// Reads a .fuse (zip) package through range reads, so the Worker never holds the whole file.
import { FILE_VERSION_RE } from '../../../frontend/fuse/supabase/functions/_shared/semver.ts'

export interface RangeSource {
    size: number
    read(offset: number, length: number): Promise<Uint8Array>
}

export interface ZipEntry {
    name: string
    method: number
    flags: number
    compressedSize: number
    uncompressedSize: number
    localOffset: number
}

export class ZipError extends Error {
    code: string
    constructor(code: string) {
        super(code)
        this.code = code
    }
}

// 3 or 4 parts, such as `1.3.0.1`. Keep in step with registry.valid_game_versions in SQL.
const GAME_VERSION_RE = /^[0-9]{1,4}(\.[0-9]{1,4}){2,3}$/
/** What an override preset changes. The runtime knows the same three. */
const PRESET_KINDS = ['hangar', 'world', 'prefab']
// The preset id rule of the FUSE runtime (OverrideHub PRESET_ID_RE), which group ids share.
const GROUP_ID_RE = /^[A-Za-z0-9_-]{1,48}$/

export const LIMITS = {
    maxEntries: 10_000,
    maxRatio: 50,
    maxUncompressed: 2 * 1024 ** 3,
    maxCentralDir: 16 * 1024 * 1024,
    maxManifest: 1024 * 1024,
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const Z64_LOCATOR = 0x07064b50
const Z64_EOCD = 0x06064b50

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8)
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 0x100000000

export async function readCentralDirectory(src: RangeSource): Promise<ZipEntry[]> {
    if (src.size < 22) throw new ZipError('package_invalid')
    const tailLen = Math.min(src.size, 22 + 0xffff + 20)
    const tail = await src.read(src.size - tailLen, tailLen)
    let e = -1
    for (let i = tail.length - 22; i >= 0; i--) {
        if (u32(tail, i) === EOCD) { e = i; break }
    }
    if (e < 0) throw new ZipError('package_invalid')
    let count = u16(tail, e + 10)
    let cdSize = u32(tail, e + 12)
    let cdOffset = u32(tail, e + 16)
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        const loc = e - 20
        if (loc < 0 || u32(tail, loc) !== Z64_LOCATOR) throw new ZipError('package_invalid')
        const z64Offset = u64(tail, loc + 8)
        if (z64Offset + 56 > src.size) throw new ZipError('package_invalid')
        const z = await src.read(z64Offset, 56)
        if (u32(z, 0) !== Z64_EOCD) throw new ZipError('package_invalid')
        count = u64(z, 32)
        cdSize = u64(z, 40)
        cdOffset = u64(z, 48)
    }
    if (count > LIMITS.maxEntries) throw new ZipError('too_many_entries')
    if (cdSize > LIMITS.maxCentralDir || cdOffset + cdSize > src.size) throw new ZipError('package_invalid')
    const cd = await src.read(cdOffset, cdSize)
    const dec = new TextDecoder()
    const entries: ZipEntry[] = []
    let p = 0
    for (let i = 0; i < count; i++) {
        if (p + 46 > cd.length || u32(cd, p) !== CENTRAL) throw new ZipError('package_invalid')
        const flags = u16(cd, p + 8)
        const method = u16(cd, p + 10)
        let comp = u32(cd, p + 20)
        let uncomp = u32(cd, p + 24)
        const nameLen = u16(cd, p + 28)
        const extraLen = u16(cd, p + 30)
        const commentLen = u16(cd, p + 32)
        let local = u32(cd, p + 42)
        if (p + 46 + nameLen + extraLen + commentLen > cd.length) throw new ZipError('package_invalid')
        const name = dec.decode(cd.subarray(p + 46, p + 46 + nameLen))
        if (comp === 0xffffffff || uncomp === 0xffffffff || local === 0xffffffff) {
            let x = p + 46 + nameLen
            const end = x + extraLen
            while (x + 4 <= end) {
                const id = u16(cd, x)
                const len = u16(cd, x + 2)
                if (id === 1) {
                    let q = x + 4
                    const fieldEnd = Math.min(end, q + len)
                    // A Zip64 field that is shorter than the values it must hold makes u64 read past
                    // the buffer and give NaN. NaN sizes pass every "greater than" limit below.
                    const next = (): number => {
                        if (q + 8 > fieldEnd) throw new ZipError('package_invalid')
                        const v = u64(cd, q)
                        q += 8
                        return v
                    }
                    if (uncomp === 0xffffffff) uncomp = next()
                    if (comp === 0xffffffff) comp = next()
                    if (local === 0xffffffff) local = next()
                    break
                }
                x += 4 + len
            }
        }
        if (local + 30 > src.size || comp > src.size) throw new ZipError('package_invalid')
        entries.push({ name, method, flags, compressedSize: comp, uncompressedSize: uncomp, localOffset: local })
        p += 46 + nameLen + extraLen + commentLen
    }
    return entries
}

/**
 * Windows removes trailing dots and spaces from each path part, so `.. ` and `...` can act as `..`.
 * A colon names a drive or an NTFS alternate data stream.
 */
export function unsafeEntryName(name: string): boolean {
    const n = name.replace(/\\/g, '/')
    if (n.startsWith('/') || /[\x00-\x1f:]/.test(n)) return true
    return n.split('/').some((part, i, all) => {
        const isLast = i === all.length - 1
        // A trailing slash marks a directory entry and gives one empty last part.
        if (part === '' && isLast) return false
        return part.replace(/[. ]+$/, '') === ''
    })
}

/** Path safety, encryption and the zip-bomb guard. Returns a problem code or null. */
export function checkEntries(entries: ZipEntry[], fileSize: number): string | null {
    let total = 0
    for (const e of entries) {
        if (unsafeEntryName(e.name)) return 'path_unsafe'
        if (e.flags & 1) return 'entry_encrypted'
        total += e.uncompressedSize
    }
    if (total > LIMITS.maxUncompressed || total > LIMITS.maxRatio * Math.max(fileSize, 1)) return 'zip_bomb'
    return null
}

/** The runtime loads `<dir>/manifest.json`. Exactly one must exist. */
export function findManifest(entries: ZipEntry[]): ZipEntry | string {
    const found = entries.filter(e => /^[^/]+\/manifest\.json$/.test(e.name.replace(/\\/g, '/')))
    if (found.length === 0) return 'manifest_missing'
    if (found.length > 1) return 'manifest_ambiguous'
    return found[0]
}

export async function readEntry(src: RangeSource, e: ZipEntry): Promise<Uint8Array> {
    if (e.uncompressedSize > LIMITS.maxManifest || e.compressedSize > LIMITS.maxManifest) throw new ZipError('manifest_too_large')
    const head = await src.read(e.localOffset, 30)
    if (u32(head, 0) !== LOCAL) throw new ZipError('package_invalid')
    const start = e.localOffset + 30 + u16(head, 26) + u16(head, 28)
    if (start + e.compressedSize > src.size) throw new ZipError('package_invalid')
    const data = await src.read(start, e.compressedSize)
    if (e.method === 0) return data
    if (e.method !== 8) throw new ZipError('compression_unsupported')
    return inflateCapped(data, LIMITS.maxManifest)
}

// The declared size comes from the package, so it can be false. Deflate can expand about
// 1000 times, so 1 MB of input can give 1 GB of output, far past the Worker memory limit.
// Stop at the cap while the data streams.
async function inflateCapped(data: Uint8Array, cap: number): Promise<Uint8Array> {
    // slice() gives a plain ArrayBuffer view, which the DOM Blob type needs.
    const reader = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > cap) {
            await reader.cancel()
            throw new ZipError('manifest_too_large')
        }
        chunks.push(value)
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
        out.set(c, offset)
        offset += c.byteLength
    }
    return out
}

export interface ManifestCheck {
    manifest?: Record<string, unknown>
    problem?: string
}

/** The fields the registry relies on. The SQL side checks plugin ID ownership and version uniqueness. */
export function checkManifest(raw: Uint8Array): ManifestCheck {
    let m: Record<string, unknown>
    try {
        m = JSON.parse(new TextDecoder().decode(raw))
    } catch {
        return { problem: 'manifest_invalid' }
    }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return { problem: 'manifest_invalid' }
    const pluginId = m.plugin_id ?? m.id
    if (typeof pluginId !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(pluginId)) return { problem: 'plugin_id_invalid' }
    if (typeof m.version !== 'string' || !FILE_VERSION_RE.test(m.version)) return { problem: 'version_invalid' }
    // A plugin with only an override part (game file changes) has no process, so no entry.
    const override = m.override
    const hasOverride = !!override && typeof override === 'object' && !Array.isArray(override)
    if (m.entry == null ? !hasOverride : typeof m.entry !== 'string' || !m.entry.trim()) return { problem: 'entry_missing' }
    if (m.min_host_version != null && (typeof m.min_host_version !== 'string' || !/^[0-9]+(\.[0-9]+)*$/.test(m.min_host_version))) {
        return { problem: 'min_host_version_invalid' }
    }
    // The same rule as registry.valid_game_versions: up to 64 X.Y.Z values.
    const games = m.game_versions
    if (games != null && (!Array.isArray(games) || games.length > 64 || games.some(v => typeof v !== 'string' || !GAME_VERSION_RE.test(v)))) {
        return { problem: 'game_versions_invalid' }
    }
    // Game file changes fit only the game and FUSE versions they were built for.
    if (hasOverride && m.min_host_version == null) return { problem: 'min_host_version_missing' }
    if (hasOverride && (!Array.isArray(games) || games.length === 0)) return { problem: 'game_versions_missing' }
    if (hasOverride) {
        const { presets, groups } = override as { presets?: unknown; groups?: unknown }
        const list = Array.isArray(presets) ? presets as Array<{ kind?: unknown; default?: unknown; group?: unknown }> : []
        if (list.some(p => !PRESET_KINDS.includes(p?.kind as string))) return { problem: 'preset_kind_invalid' }
        if (groups !== undefined && !Array.isArray(groups)) return { problem: 'preset_group_unknown' }
        const ids = (Array.isArray(groups) ? groups as Array<{ id?: unknown }> : []).map(g => g?.id)
        if (ids.some(g => typeof g !== 'string' || !GROUP_ID_RE.test(g)) || new Set(ids).size !== ids.length) {
            return { problem: 'preset_group_unknown' }
        }
        if (list.some(p => p?.group !== undefined && !ids.includes(p.group))) return { problem: 'preset_group_unknown' }
        const defaults = list.filter(p => p?.default === true).map(p => String(p.group ?? ''))
        if (new Set(defaults).size !== defaults.length) return { problem: 'preset_default_ambiguous' }
    }
    return { manifest: { ...m, plugin_id: pluginId } }
}

/** Every check in order. Returns the manifest or the first problem code. */
export async function inspectPackage(src: RangeSource): Promise<ManifestCheck> {
    try {
        const entries = await readCentralDirectory(src)
        const problem = checkEntries(entries, src.size)
        if (problem) return { problem }
        const entry = findManifest(entries)
        if (typeof entry === 'string') return { problem: entry }
        return checkManifest(await readEntry(src, entry))
    } catch (e) {
        if (e instanceof ZipError) return { problem: e.code }
        throw e
    }
}
