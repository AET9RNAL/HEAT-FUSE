import type { OverrideStatus, PluginOverrides } from '../stores/plugins'

/**
 * What the App says about a plugin's game changes. The runtime gives the state. The App adds the game process,
 * because a pick waits for the game to close.
 */
export type OverrideKind =
    | 'unknown'
    | 'none'
    | 'pluginOff'
    | 'waitGame'
    | 'applying'
    | 'applied'
    | 'inGame'
    | 'removeWait'
    | 'removing'
    | 'outdated'
    | 'failed'

/** The kinds that need a game restart before the user sees the change. */
export const RESTART_KINDS: readonly OverrideKind[] = ['waitGame', 'removeWait']

/** ok: in the game files. wait: FUSE still has work. bad: FUSE cannot apply it. muted: nothing to do. */
export type OverrideTone = 'ok' | 'wait' | 'bad' | 'muted'

export interface OverrideView {
    kind: OverrideKind
    tone: OverrideTone
    /** The pick in the worst state. */
    presetId: string | null
    presetName: string
    /** The runtime's reason, as it gives it. */
    reason: string
    pickCount: number
}

const TONE: Record<OverrideKind, OverrideTone> = {
    unknown: 'muted',
    none: 'muted',
    pluginOff: 'muted',
    waitGame: 'wait',
    applying: 'wait',
    applied: 'ok',
    inGame: 'ok',
    removeWait: 'wait',
    removing: 'wait',
    outdated: 'bad',
    failed: 'bad',
}

export const TONE_COLOR: Record<OverrideTone, string> = {
    ok: '#84ffb1',
    wait: '#feff7b',
    bad: '#c84554',
    muted: '#525252',
}

export const kindTone = (kind: OverrideKind): OverrideTone => TONE[kind]

/** The App kind of one runtime status. Null means the runtime is down. */
export function statusKind(status: OverrideStatus | null, gameRunning: boolean): OverrideKind {
    if (!status) return 'unknown'
    if (status.state === 'off') return status.preset ? 'pluginOff' : 'none'
    if (status.state === 'pending' && status.removing) return gameRunning ? 'removeWait' : 'removing'
    if (status.state === 'pending') return gameRunning ? 'waitGame' : 'applying'
    if (status.state === 'applied') return gameRunning ? 'inGame' : 'applied'
    return status.state
}

/** The plugin summary: the runtime's `active` is the pick in the worst state. */
export function overrideView(overrides: PluginOverrides, gameRunning: boolean): OverrideView {
    const active = overrides.active
    const presetId = active?.preset ?? null
    const presetName = overrides.presets.find(p => p.id === presetId)?.name ?? presetId ?? ''
    const kind = statusKind(active, gameRunning)
    return { kind, tone: TONE[kind], presetId, presetName, reason: active?.reason ?? '', pickCount: overrides.picks.length }
}

/**
 * The `{preset}` of the state texts. With more than one pick it is the plugin name, because the texts take one
 * subject ("{preset} is in the game").
 */
export function presetLabel(view: OverrideView, pluginName: string): string {
    return view.pickCount > 1 ? pluginName : view.presetName
}

/**
 * One preset card or row. picked: a status of `picks` (`kind` and `tone` say how far FUSE got). removing: no pick
 * holds it, but the game files still do. blocked: it collides with a pick. problem: the package is damaged.
 */
export type PresetCardState = 'idle' | 'picked' | 'removing' | 'blocked' | 'problem'

export interface PresetView {
    state: PresetCardState
    kind: OverrideKind
    tone: OverrideTone
    reason: string
}

/** `held`: the `plugin/preset` labels that FUSE's pack in the game files holds now. */
export function presetView(
    overrides: PluginOverrides,
    pluginId: string,
    presetId: string,
    gameRunning: boolean,
    held: ReadonlySet<string>,
): PresetView {
    const status = overrides.picks.find(p => p.preset === presetId)
    if (status) {
        const kind = statusKind(status, gameRunning)
        return { state: 'picked', kind, tone: TONE[kind], reason: status.reason ?? '' }
    }
    const problem = overrides.presets.find(p => p.id === presetId)?.problem
    if (problem) return { state: 'problem', kind: 'failed', tone: 'bad', reason: problem }
    if (overrides.active && held.has(`${pluginId}/${presetId}`)) {
        const kind: OverrideKind = gameRunning ? 'removeWait' : 'removing'
        return { state: 'removing', kind, tone: TONE[kind], reason: '' }
    }
    const blocked = overrides.blocked[presetId]
    if (blocked) return { state: 'blocked', kind: 'none', tone: 'muted', reason: blocked }
    return { state: 'idle', kind: 'none', tone: 'muted', reason: '' }
}
