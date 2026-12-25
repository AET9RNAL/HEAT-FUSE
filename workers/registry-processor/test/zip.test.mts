// Package checks against real zips. Run: node workers/registry-processor/test/zip.test.mts
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from '../../../frontend/fuse/node_modules/fflate/esm/index.mjs'
import { inspectPackage, type RangeSource } from '../src/zip.ts'

function source(bytes: Uint8Array): RangeSource {
    return { size: bytes.length, read: async (o, n) => bytes.slice(o, o + n) }
}
const manifest = (m: object) => strToU8(JSON.stringify(m))
const good = { plugin_id: 'heat_stats', version: '5.0.0', entry: 'plugin:HeatStatsPlugin', min_host_version: '5.0.0' }

// A valid package, deflated and stored entries.
{
    const z = zipSync({ 'heat_stats/manifest.json': manifest(good), 'heat_stats/plugin.js': strToU8('export class X {}'.repeat(50)) })
    const r = await inspectPackage(source(z))
    assert.equal(r.problem, undefined)
    assert.equal(r.manifest?.plugin_id, 'heat_stats')
    const stored = zipSync({ 'p/manifest.json': [manifest(good), { level: 0 }] })
    assert.equal((await inspectPackage(source(stored))).manifest?.version, '5.0.0')
}
// `id` works as the plugin ID, as in scanPluginsDir.
{
    const z = zipSync({ 'p/manifest.json': manifest({ id: 'old_style', version: '1.0', entry: 'plugin:X' }) })
    assert.equal((await inspectPackage(source(z))).manifest?.plugin_id, 'old_style')
}
// An override plugin has no entry. A hybrid plugin keeps its entry. Both declare the game and FUSE versions.
const override = { format: 1, presets: [{ id: 'dock', name: 'Dock', kind: 'hangar', default: true, dir: 'overrides/dock' }] }
const games = ['1.2.2']
{
    const { entry: _, ...noEntry } = good
    const z = zipSync({ 'hangars/manifest.json': manifest({ ...noEntry, plugin_id: 'hangars', override, game_versions: games }) })
    assert.equal((await inspectPackage(source(z))).manifest?.plugin_id, 'hangars')
    const hybrid = zipSync({ 'p/manifest.json': manifest({ ...good, override, game_versions: games }) })
    assert.equal((await inspectPackage(source(hybrid))).problem, undefined)
    // A runtime plugin can declare game versions too.
    const runtime = zipSync({ 'p/manifest.json': manifest({ ...good, game_versions: ['1.2.2', '1.2.3'] }) })
    assert.deepEqual((await inspectPackage(source(runtime))).manifest?.game_versions, ['1.2.2', '1.2.3'])
    // HEAT 1.3 writes four-part versions such as 1.3.0.1. Five parts are refused.
    const fourPart = zipSync({ 'p/manifest.json': manifest({ ...good, game_versions: ['1.3.0', '1.3.0.1'] }) })
    assert.deepEqual((await inspectPackage(source(fourPart))).manifest?.game_versions, ['1.3.0', '1.3.0.1'])
    const fivePart = zipSync({ 'p/manifest.json': manifest({ ...good, game_versions: ['1.3.0.1.5'] }) })
    assert.notEqual((await inspectPackage(source(fivePart))).problem, undefined)
    // Groups: one default for each group.
    const grouped = {
        format: 1,
        groups: [{ id: 'a13', name: 'XM1 90' }, { id: 'a12', name: 'ALVT' }],
        presets: [
            { id: 'x', kind: 'prefab', group: 'a13', default: true },
            { id: 'y', kind: 'prefab', group: 'a12', default: true },
            { id: 'z', kind: 'prefab', default: true },
        ],
    }
    const groupedZip = zipSync({ 'p/manifest.json': manifest({ ...good, override: grouped, game_versions: games }) })
    assert.equal((await inspectPackage(source(groupedZip))).problem, undefined)
}
// Rejections.
const { entry: _entry, ...noEntry } = good
const { min_host_version: _min, ...noHost } = good
const cases: [Record<string, Uint8Array>, string][] = [
    [{ 'p/manifest.json': manifest(noEntry) }, 'entry_missing'],
    [{ 'p/manifest.json': manifest({ ...noEntry, override: [] }) }, 'entry_missing'],
    [{ 'p/manifest.json': manifest({ ...good, entry: '', override: { format: 1 } }) }, 'entry_missing'],
    [{ 'p/manifest.json': manifest({ ...noEntry, override }) }, 'game_versions_missing'],
    [{ 'p/manifest.json': manifest({ ...good, override, game_versions: [] }) }, 'game_versions_missing'],
    [{ 'p/manifest.json': manifest({ ...noHost, override, game_versions: games }) }, 'min_host_version_missing'],
    [{ 'p/manifest.json': manifest({ ...good, override: { format: 1, presets: [{ id: 'a', dir: 'o/a' }] }, game_versions: games }) }, 'preset_kind_invalid'],
    [{ 'p/manifest.json': manifest({ ...good, override: { format: 1, presets: [{ id: 'a', kind: 'map', dir: 'o/a' }] }, game_versions: games }) }, 'preset_kind_invalid'],
    [{ 'p/manifest.json': manifest({ ...good, override: { format: 1, presets: [{ id: 'a', kind: 'world', default: true }, { id: 'b', kind: 'world', default: true }] }, game_versions: games }) }, 'preset_default_ambiguous'],
    [{ 'p/manifest.json': manifest({ ...good, override: { format: 1, groups: [{ id: 'g', name: 'G' }], presets: [{ id: 'a', kind: 'prefab', group: 'g', default: true }, { id: 'b', kind: 'prefab', group: 'g', default: true }] }, game_versions: games }) }, 'preset_default_ambiguous'],
    [{ 'p/manifest.json': manifest({ ...good, override: { format: 1, groups: [{ id: 'g', name: 'G' }], presets: [{ id: 'a', kind: 'prefab', group: 'h' }] }, game_versions: games }) }, 'preset_group_unknown'],
    [{ 'p/manifest.json': manifest({ ...good, override: { format: 1, groups: [{ id: 'g' }, { id: 'g' }], presets: [] }, game_versions: games }) }, 'preset_group_unknown'],
    [{ 'p/manifest.json': manifest({ ...good, override: { format: 1, groups: [{ id: 'bad id' }], presets: [] }, game_versions: games }) }, 'preset_group_unknown'],
    [{ 'p/manifest.json': manifest({ ...good, game_versions: ['1.2'] }) }, 'game_versions_invalid'],
    [{ 'p/manifest.json': manifest({ ...good, game_versions: '1.2.2' }) }, 'game_versions_invalid'],
    [{ 'p/manifest.json': manifest(good), '../evil.js': strToU8('x') }, 'path_unsafe'],
    [{ 'p/manifest.json': manifest(good), 'C:/evil.js': strToU8('x') }, 'path_unsafe'],
    [{ 'p/manifest.json': manifest(good), 'p\\..\\..\\evil.js': strToU8('x') }, 'path_unsafe'],
    [{ 'p/manifest.json': manifest(good), 'p/.. /evil.js': strToU8('x') }, 'path_unsafe'],
    [{ 'p/manifest.json': manifest(good), 'p/.../evil.js': strToU8('x') }, 'path_unsafe'],
    [{ 'p/manifest.json': manifest(good), 'p/plugin.js:hidden': strToU8('x') }, 'path_unsafe'],
    [{ 'p/manifest.json': manifest(good), 'p/a\u0000.js': strToU8('x') }, 'path_unsafe'],
    [{ 'p/plugin.js': strToU8('x') }, 'manifest_missing'],
    [{ 'manifest.json': manifest(good) }, 'manifest_missing'],
    [{ 'a/manifest.json': manifest(good), 'b/manifest.json': manifest(good) }, 'manifest_ambiguous'],
    [{ 'p/manifest.json': strToU8('{not json') }, 'manifest_invalid'],
    [{ 'p/manifest.json': manifest({ ...good, plugin_id: '1bad' }) }, 'plugin_id_invalid'],
    [{ 'p/manifest.json': manifest({ ...good, version: 'latest' }) }, 'version_invalid'],
    [{ 'p/manifest.json': manifest({ ...good, entry: '' }) }, 'entry_missing'],
    [{ 'p/manifest.json': manifest({ ...good, min_host_version: 'v5' }) }, 'min_host_version_invalid'],
    [{ 'p/manifest.json': manifest(good), 'p/bomb.bin': new Uint8Array(8 * 1024 * 1024) }, 'zip_bomb'],
]
for (const [files, want] of cases) {
    assert.equal((await inspectPackage(source(zipSync(files)))).problem, want, want)
}
// Not a zip at all.
assert.equal((await inspectPackage(source(strToU8('hello world, not a zip file at all')))).problem, 'package_invalid')

// Directory entries and dots inside a file name are allowed.
{
    const z = zipSync({ 'p/': new Uint8Array(0), 'p/manifest.json': manifest(good), 'p/ui/a.min.js': strToU8('x'), 'p/.hidden': strToU8('x') })
    assert.equal((await inspectPackage(source(z))).problem, undefined)
}

const CENTRAL_SIG = 0x02014b50
function centralOffset(z: Uint8Array, name: string): number {
    const view = new DataView(z.buffer, z.byteOffset, z.byteLength)
    for (let i = z.length - 46; i >= 0; i--) {
        if (view.getUint32(i, true) !== CENTRAL_SIG) continue
        const len = view.getUint16(i + 28, true)
        if (new TextDecoder().decode(z.subarray(i + 46, i + 46 + len)) === name) return i
    }
    throw new Error(`no central entry ${name}`)
}

// A manifest that declares a small size but inflates past the cap.
{
    const big = strToU8('{"plugin_id":"p","version":"1.0.0","entry":"plugin:X"}' + ' '.repeat(3 * 1024 * 1024))
    const z = zipSync({ 'p/manifest.json': [big, { level: 9 }] })
    const view = new DataView(z.buffer, z.byteOffset, z.byteLength)
    view.setUint32(centralOffset(z, 'p/manifest.json') + 24, 100, true)
    assert.equal((await inspectPackage(source(z))).problem, 'manifest_too_large')
}

// A Zip64 marker with no Zip64 field leaves a size past the end of the file.
{
    const z = zipSync({ 'p/manifest.json': manifest(good) })
    const view = new DataView(z.buffer, z.byteOffset, z.byteLength)
    view.setUint32(centralOffset(z, 'p/manifest.json') + 20, 0xffffffff, true)
    assert.equal((await inspectPackage(source(z))).problem, 'package_invalid')
}

console.log('zip tests passed')
