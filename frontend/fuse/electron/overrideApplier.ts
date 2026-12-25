/**
 * Writes the override state that the runtime wants into the game files, while the game is closed.
 *
 * Electron main is the only writer of game files. The applier composes one FUSE pack (aa_fuse.zip) from the
 * picked presets and makes their project edits: patched_project.json and the dependency DB in each content
 * patch, or coldwar.project and the game's DB pack when no content patch exists. A ledger keeps the value
 * before each edit, so a revert puts back what was there before FUSE.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  decodeDb, encodeDb, findStoredEntry, getDeps, isJson, readStoredEntry, setDeps, storedEntries, storedZip,
  writeStoredEntry,
} from './gameZip'
import { applyEdit, canonJson, holds, parsePath, revertEdit, type EditDone, type ItemEdit } from './projectOps'

const PACK_NAME = 'aa_fuse.zip'
const PROJECT_ENTRY = 'patched_project.json'
const DB_ENTRY = '.assets/output/client_dependencies_db.json'
const ROOT_PROJECT = 'coldwar.project'
const GAME_POLL_MS = 3000
const WATCH_DEBOUNCE_MS = 2000
const OWN_WRITE_QUIET_MS = 2500
// patch.zip is about 50 MB: one backup for each file.
const BACKUPS_KEPT = 1

/** `set` writes a whole value at a key path. `put`, `add` and `drop` name list items too (projectOps.ts). */
type FileOp =
  | { op: 'set'; key: string; value: unknown; pluginId: string }
  | { op: 'put'; path: string; value: unknown; pluginId: string }
  | { op: 'add' | 'drop'; path: string; value: unknown; match?: string[]; pluginId: string }

type ProjectOp =
  | FileOp
  | { op: 'dependencies'; asset: string; dependencies: string[]; pluginId: string }

export interface WantedState {
  seq: number
  gameDir: string | null
  packs: Array<{ pluginId: string; preset: string; zip: string; entries: string[] }>
  project: ProjectOp[]
}

export type ApplyResults = Record<string, { state: 'applied' | 'failed'; reason?: string }>

interface Target {
  file: string
  /** The zip entry, or null for a plain file. */
  entry: string | null
  kind: 'project' | 'db'
}

/**
 * A project file edit as the ledger keeps it. `fileSha`: the file after FUSE's last pass, so a pass sees a file that
 * a game update or a new content patch wrote. `found`: the file held the edit before FUSE wrote it, so a revert
 * leaves it there.
 */
type FileEditBase = { file: string; entry: string | null; value: unknown; pluginId: string; fileSha?: string; found?: boolean }

type FileEdit =
  | (FileEditBase & { op: 'set'; key: string; old: unknown; had?: boolean })
  | (FileEditBase & { op: 'put'; path: string; had: boolean; old?: unknown })
  | (FileEditBase & { op: 'add'; path: string; match?: string[]; replaced?: unknown })
  | (FileEditBase & { op: 'drop'; path: string; match?: string[]; removed: Array<{ index: number; item: unknown }> })

type LedgerEdit =
  | FileEdit
  | {
      op: 'dependencies'; file: string; entry: string; asset: string
      wanted: string[]; applied: string[]; old: string[] | null; pluginId: string
      /** SHA-256 of the DB entry after FUSE's last pass: the same hash skips the decode. */
      entrySha?: string
    }

interface Ledger {
  format: 1
  /** `presets` lists plugin/preset for each preset in the pack. */
  pack: { file: string; sha256: string; presets?: string[] } | null
  edits: LedgerEdit[]
}

/** What FUSE holds in the game files, for the App. */
export interface HeldChanges {
  pack: { file: string; presets: string[] } | null
  files: Array<{ file: string; entry: string | null; edits: number; plugins: string[] }>
  /** True while changes wait for the game to close. */
  waiting: boolean
  error?: string
}

interface EditResult {
  body: Buffer | null
  keep: LedgerEdit[]
  added: LedgerEdit[]
  undone: number
  /** Plugin -> the reason that one of its edits failed. The other plugins' edits still go in. */
  failures?: Map<string, string>
}

export interface ApplierDeps {
  isGameRunning(): Promise<boolean>
  /** The folder with one sub-folder for each content patch (patch.zip). */
  contentPatchRoot(): string
  /** The ledger and the backups. One folder for the PC, so dev and release builds share it. */
  stateDir(): string
  log(msg: string): void
  warn(msg: string): void
  /** The ledger or the wait for the game changed. */
  onHeldChange?(held: HeldChanges): void
}

const sha256 = (b: Buffer | string): string => crypto.createHash('sha256').update(b).digest('hex')
/** The ledger and the runtime name a pack `plugin/preset`. */
const packLabel = (p: { pluginId: string; preset: string }): string => `${p.pluginId}/${p.preset}`
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const fileId = (file: string): string => path.resolve(file).toLowerCase()
const targetId = (file: string, entry: string | null): string => `${fileId(file)}|${entry ?? ''}`
/** A `set` key is a path under "settings", for example cw::session::ClientSessionSettings/lobby/path. */
const keyPath = (key: string): string[] => ['settings', ...key.split('/')]

const isFileOp = (o: ProjectOp): o is FileOp => o.op !== 'dependencies'
const isFileEdit = (e: LedgerEdit): e is FileEdit => e.op !== 'dependencies'

/** One signature for a wanted op and for its ledger edit: the ledger edit of a wanted op has the same one. */
function opSig(o: FileOp | FileEdit): string {
  if (o.op === 'set') return `set|${o.key}|${canonJson(o.value)}`
  if (o.op === 'put') return `put|${o.path}|${canonJson(o.value)}`
  return `${o.op}|${o.path}|${JSON.stringify(o.match ?? null)}|${canonJson(o.value)}`
}

function ledgerSig(e: LedgerEdit): string {
  return e.op === 'dependencies' ? `dependencies|${e.pluginId}|${e.asset}|${JSON.stringify(e.wanted)}` : `${e.pluginId}|${opSig(e)}`
}

function wantedSig(o: ProjectOp): string {
  return o.op === 'dependencies' ? `dependencies|${o.pluginId}|${o.asset}|${JSON.stringify(o.dependencies)}` : `${o.pluginId}|${opSig(o)}`
}

const opLabel = (o: FileOp | FileEdit): string => (o.op === 'set' ? o.key : `${o.op} ${o.path}`)

function itemOf(o: FileOp | FileEdit): ItemEdit {
  if (o.op === 'set') return { kind: 'put', steps: keyPath(o.key).map((key) => ({ key })), value: o.value }
  const steps = [{ key: 'settings' }, ...parsePath(o.path)]
  if (o.op === 'put') return { kind: 'put', steps, value: o.value }
  return { kind: o.op, steps, value: o.value, ...(o.match?.length ? { match: o.match } : {}) }
}

function doneOf(e: FileEdit): EditDone {
  if (e.op === 'set') return { kind: 'put', had: e.had ?? true, old: e.old }
  if (e.op === 'put') return { kind: 'put', had: e.had, old: e.old }
  if (e.op === 'add') return { kind: 'add', replaced: e.replaced }
  return { kind: 'drop', removed: e.removed }
}

/** The ledger edit of an op. `done` null: the file already held the op, so FUSE wrote nothing. */
function fileEdit(target: Target, o: FileOp, done: EditDone | null): FileEdit {
  const base = { file: target.file, entry: target.entry, value: o.value, pluginId: o.pluginId, ...(done ? {} : { found: true }) }
  const put = done?.kind === 'put' ? done : null
  if (o.op === 'set') return { ...base, op: 'set', key: o.key, old: put ? put.old : o.value, had: put ? put.had : true }
  if (o.op === 'put') return { ...base, op: 'put', path: o.path, had: put ? put.had : true, ...(put?.had ? { old: put.old } : {}) }
  const match = o.match?.length ? { match: o.match } : {}
  if (o.op === 'add') return { ...base, op: 'add', path: o.path, ...match, ...(done?.kind === 'add' && done.replaced !== undefined ? { replaced: done.replaced } : {}) }
  return { ...base, op: 'drop', path: o.path, ...match, removed: done?.kind === 'drop' ? done.removed : [] }
}

function hasStored(file: string, entry: string): boolean {
  try {
    const fd = fs.openSync(file, 'r')
    try {
      return findStoredEntry(fd, fs.fstatSync(fd).size, entry) !== null
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return false
  }
}

function describe(e: unknown): string {
  const err = e as NodeJS.ErrnoException
  if (err?.code === 'EBUSY' || err?.code === 'EPERM' || err?.code === 'EACCES') {
    return `${path.basename(err.path ?? 'a game file')} is locked. Close the game, and FUSE applies the change`
  }
  return err instanceof Error ? err.message : String(e)
}

export class OverrideApplier {
  private wanted: WantedState | null = null
  private reply: ((msg: Record<string, unknown>) => void) | null = null
  private queue: Promise<void> = Promise.resolve()
  private queued = false
  private gamePoll: ReturnType<typeof setTimeout> | null = null
  private watchers: fs.FSWatcher[] = []
  private watchedDir: string | null = null
  private watchTimer: ReturnType<typeof setTimeout> | null = null
  private heldTimer: ReturnType<typeof setTimeout> | null = null
  private quietUntil = 0

  constructor(private readonly deps: ApplierDeps) {}

  /** A new wanted state from the runtime. `reply` reaches the runtime that sent it. */
  setWanted(state: WantedState, reply: (msg: Record<string, unknown>) => void): void {
    this.wanted = state
    this.reply = reply
    this.watch(state.gameDir)
    this.schedule()
  }

  /** Takes back every FUSE change, for "Remove all" while the runtime is down. */
  removeAll(): void {
    this.setWanted({ seq: -1, gameDir: null, packs: [], project: [] }, () => {})
  }

  /** What the ledger holds now. */
  held(): HeldChanges {
    const waiting = this.gamePoll !== null
    try {
      const ledger = this.loadLedger()
      const files = new Map<string, HeldChanges['files'][number]>()
      for (const e of ledger.edits) {
        const id = targetId(e.file, e.entry)
        const f = files.get(id) ?? { file: e.file, entry: e.entry, edits: 0, plugins: [] }
        f.edits++
        if (!f.plugins.includes(e.pluginId)) f.plugins.push(e.pluginId)
        files.set(id, f)
      }
      const pack = ledger.pack ? { file: ledger.pack.file, presets: ledger.pack.presets ?? [] } : null
      return { pack, files: [...files.values()], waiting }
    } catch (e) {
      return { pack: null, files: [], waiting, error: describe(e) }
    }
  }

  dispose(): void {
    for (const w of this.watchers) w.close()
    this.watchers = []
    if (this.gamePoll) clearTimeout(this.gamePoll)
    if (this.watchTimer) clearTimeout(this.watchTimer)
    if (this.heldTimer) clearTimeout(this.heldTimer)
    this.gamePoll = null
    this.watchTimer = null
    this.heldTimer = null
  }

  /** One event for a burst of ledger saves. */
  private heldChanged(): void {
    if (!this.deps.onHeldChange || this.heldTimer) return
    this.heldTimer = setTimeout(() => {
      this.heldTimer = null
      this.deps.onHeldChange?.(this.held())
    }, 100)
  }

  private schedule(): void {
    if (this.queued) return
    this.queued = true
    this.queue = this.queue
      .then(() => {
        this.queued = false
        return this.run()
      })
      .catch((e: unknown) => this.deps.warn(`[overrides] apply failed: ${describe(e)}`))
  }

  private async run(): Promise<void> {
    const state = this.wanted
    if (!state) return
    if (await this.deps.isGameRunning()) {
      // An answer from the ledger now: what the game files already hold, and what still waits for the game.
      if (state === this.wanted) {
        const { results, held } = this.fromLedger(state)
        this.reply?.({ type: 'overrides:status', seq: state.seq, results, held, waiting: true })
      }
      this.waitForGame()
      return
    }
    if (this.gamePoll) {
      clearTimeout(this.gamePoll)
      this.gamePoll = null
      this.heldChanged()
    }
    let results: ApplyResults
    try {
      results = await this.apply(state)
    } catch (e) {
      const reason = describe(e)
      this.deps.warn(`[overrides] ${reason}`)
      results = Object.fromEntries(state.packs.map((p) => [p.pluginId, { state: 'failed' as const, reason }]))
    }
    if (state === this.wanted) this.reply?.({ type: 'overrides:status', seq: state.seq, results, held: this.fromLedger(state).held, waiting: false })
  }

  /**
   * From the ledger, with no game file read: "applied" for each wanted plugin whose preset and edits the files
   * hold, and every plugin with changes in the files.
   */
  private fromLedger(state: WantedState): { results: ApplyResults; held: string[] } {
    let ledger: Ledger
    try {
      ledger = this.loadLedger()
    } catch {
      return { results: {}, held: [] }
    }
    const file = state.gameDir ? path.join(state.gameDir, '.assets', 'output', PACK_NAME) : null
    const inPack = ledger.pack && file && fileId(ledger.pack.file) === fileId(file) ? ledger.pack.presets ?? [] : []
    const edits = new Set(ledger.edits.map(ledgerSig))
    const results: ApplyResults = {}
    for (const id of new Set(state.packs.map((p) => p.pluginId))) {
      const wanted = state.packs.filter((p) => p.pluginId === id).map(packLabel)
      // Exact, so a preset that waits for removal keeps the plugin pending.
      const inFiles = inPack.filter((label) => label.slice(0, label.lastIndexOf('/')) === id)
      const ops = state.project.filter((o) => o.pluginId === id).map(wantedSig)
      if (same([...wanted].sort(), [...inFiles].sort()) && ops.every((k) => edits.has(k))) results[id] = { state: 'applied' }
    }
    const held = new Set([
      ...(ledger.pack?.presets ?? []).map((s) => s.slice(0, s.lastIndexOf('/'))),
      ...ledger.edits.map((e) => e.pluginId),
    ])
    return { results, held: [...held] }
  }

  /** The game locks its files while it runs: check again until it closes. */
  private waitForGame(): void {
    if (this.gamePoll) return
    this.deps.log('[overrides] the game runs: the changes wait until it closes')
    const tick = async (): Promise<void> => {
      if (await this.deps.isGameRunning()) {
        this.gamePoll = setTimeout(() => void tick(), GAME_POLL_MS)
        return
      }
      this.gamePoll = null
      this.heldChanged()
      this.schedule()
    }
    this.gamePoll = setTimeout(() => void tick(), GAME_POLL_MS)
    this.heldChanged()
  }

  async apply(state: WantedState): Promise<ApplyResults> {
    const ledger = this.loadLedger()
    const failed = new Map<string, string>()
    const fail = (ids: string[], e: unknown): void => {
      const reason = describe(e)
      this.deps.warn(`[overrides] ${ids.join(', ') || 'revert'}: ${reason}`)
      for (const id of ids) if (!failed.has(id)) failed.set(id, reason)
    }

    const parts = new Map<string, Array<{ name: string; data: Buffer }>>()
    for (const p of state.packs) {
      try {
        const stored = storedEntries(p.zip)
        parts.set(packLabel(p), p.entries.map((name) => {
          const data = stored.get(name)
          if (!data) throw new Error(`the '${p.preset}' pack has no stored ${name}`)
          return { name, data }
        }))
      } catch (e) {
        fail([p.pluginId], e)
      }
    }

    // A plugin whose edits fail leaves the state, and a second pass takes back its other edits.
    let ops = state.project.filter((o) => !failed.has(o.pluginId))
    for (let pass = 0; pass < 2; pass++) {
      const before = failed.size
      await this.applyProject(state.gameDir, ops, ledger, fail)
      ops = ops.filter((o) => !failed.has(o.pluginId))
      if (failed.size === before) break
    }

    const live = state.packs.filter((p) => !failed.has(p.pluginId))
    try {
      this.writePack(state.gameDir, live.map((p) => ({ label: packLabel(p), entries: parts.get(packLabel(p)) ?? [] })), ledger)
    } catch (e) {
      // Without their pack, the project edits of these plugins go back too.
      fail(live.map((p) => p.pluginId), e)
      await this.applyProject(state.gameDir, ops.filter((o) => !failed.has(o.pluginId)), ledger, fail)
    }

    const results: ApplyResults = {}
    for (const id of new Set([...state.packs.map((p) => p.pluginId), ...state.project.map((o) => o.pluginId)])) {
      const reason = failed.get(id)
      results[id] = reason ? { state: 'failed', reason } : { state: 'applied' }
    }
    return results
  }

  // project edits

  private async applyProject(gameDir: string | null, ops: ProjectOp[], ledger: Ledger, fail: (ids: string[], e: unknown) => void): Promise<void> {
    const targets = gameDir ? this.targets(gameDir) : { project: [], db: [] }
    const groups = new Map<string, { target: Target; ops: ProjectOp[] }>()
    for (const op of ops) {
      const reach = isFileOp(op) ? targets.project : targets.db
      if (!reach.length) {
        fail([op.pluginId], new Error(isFileOp(op) ? 'no project file found in the game' : 'no dependency DB found in the game'))
        continue
      }
      for (const t of reach) {
        const id = targetId(t.file, t.entry)
        const g = groups.get(id) ?? { target: t, ops: [] }
        g.ops.push(op)
        groups.set(id, g)
      }
    }
    // Targets that only the ledger knows still get their edits reverted.
    for (const e of ledger.edits) {
      const id = targetId(e.file, e.entry)
      if (!groups.has(id)) groups.set(id, { target: { file: e.file, entry: e.entry, kind: isFileEdit(e) ? 'project' : 'db' }, ops: [] })
    }
    for (const g of groups.values()) {
      try {
        const failures = await this.editTarget(g.target, g.ops, ledger)
        for (const [id, reason] of failures) fail([id], new Error(reason))
      } catch (e) {
        fail([...new Set(g.ops.map((o) => o.pluginId))], e)
      }
    }
  }

  /** Where the game reads its project and its dependency DB from. A content patch wins over the game folder. */
  private targets(gameDir: string): { project: Target[]; db: Target[] } {
    const project: Target[] = []
    const db: Target[] = []
    const add = (list: Target[], t: Target | null): void => {
      if (t && !list.some((x) => targetId(x.file, x.entry) === targetId(t.file, t.entry))) list.push(t)
    }
    const rootProject: Target = { file: path.join(gameDir, ROOT_PROJECT), entry: null, kind: 'project' }
    let gameDb: Target | null | undefined
    const gameDbPack = (): Target | null => {
      if (gameDb === undefined) gameDb = this.gameDbPack(gameDir)
      return gameDb
    }
    const patches = this.patchZips()
    for (const zip of patches) {
      add(project, hasStored(zip, PROJECT_ENTRY) ? { file: zip, entry: PROJECT_ENTRY, kind: 'project' } : rootProject)
      add(db, hasStored(zip, DB_ENTRY) ? { file: zip, entry: DB_ENTRY, kind: 'db' } : gameDbPack())
    }
    if (!patches.length) {
      add(project, fs.existsSync(rootProject.file) ? rootProject : null)
      add(db, gameDbPack())
    }
    return { project, db }
  }

  private patchZips(): string[] {
    const root = this.deps.contentPatchRoot()
    try {
      return fs.readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => path.join(root, d.name, 'patch.zip'))
        .filter((p) => fs.existsSync(p))
        .sort()
    } catch {
      return []
    }
  }

  /** The first game pack in name order that holds the DB. FUSE's own pack and user packs (aa_) do not count. */
  private gameDbPack(gameDir: string): Target | null {
    const out = path.join(gameDir, '.assets', 'output')
    try {
      for (const f of fs.readdirSync(out).filter((x) => x.endsWith('.zip') && !x.startsWith('aa_')).sort()) {
        const file = path.join(out, f)
        if (hasStored(file, DB_ENTRY)) return { file, entry: DB_ENTRY, kind: 'db' }
      }
    } catch { /* no game folder: no target */ }
    return null
  }

  /** Edits one target file. Returns the plugins whose own edits failed: the edits of the other plugins went in. */
  private async editTarget(target: Target, ops: ProjectOp[], ledger: Ledger): Promise<Map<string, string>> {
    const id = targetId(target.file, target.entry)
    const own = ledger.edits.filter((e) => targetId(e.file, e.entry) === id)
    const others = ledger.edits.filter((e) => targetId(e.file, e.entry) !== id)
    if (!fs.existsSync(target.file)) {
      if (own.length) {
        this.deps.log(`[overrides] ${target.file} is gone: its ${own.length} edits leave the ledger`)
        ledger.edits = others
        this.saveLedger(ledger)
      }
      if (ops.length) throw new Error(`${path.basename(target.file)} is missing`)
      return new Map()
    }
    const raw = target.entry ? readStoredEntry(target.file, target.entry) : fs.readFileSync(target.file)
    if (!raw) throw new Error(`${path.basename(target.file)} has no stored ${target.entry}`)
    const rawSha = target.kind === 'db' ? sha256(raw) : ''
    if (target.kind === 'db' && this.dbInPlace(own, ops, rawSha)) return new Map()
    const r = target.kind === 'project' ? this.editProject(target, raw, ops, own) : await this.editDb(target, raw, ops, own)
    if (r.body) {
      this.backup(target.file, ledger)
      // The ledger first: a stop before the write leaves edits that the next run finds not in place and drops.
      ledger.edits = [...others, ...own, ...r.added]
      this.saveLedger(ledger)
      this.quiet()
      if (target.entry) writeStoredEntry(target.file, target.entry, raw, r.body)
      else fs.writeFileSync(target.file, r.body)
      const back = target.entry ? readStoredEntry(target.file, target.entry) : fs.readFileSync(target.file)
      if (!back?.equals(r.body)) throw new Error(`${path.basename(target.file)} does not read back as FUSE wrote it`)
      this.deps.log(`[overrides] ${path.basename(target.file)}${target.entry ? ` ${target.entry}` : ''}: ${r.added.length} set, ${r.undone} taken back`)
    }
    const entrySha = target.kind === 'db' ? (r.body ? sha256(r.body) : rawSha) : ''
    const fileSha = target.kind === 'project' ? sha256(r.body ?? raw) : ''
    // Kept edits stay in place, so a pass with no change saves nothing.
    const kept = new Set(r.keep)
    const added = new Set(r.added)
    const next = [
      ...ledger.edits.filter((e) => !added.has(e) && (targetId(e.file, e.entry) !== id || kept.has(e))),
      ...r.added,
    ].map((e) => {
      if (targetId(e.file, e.entry) !== id) return e
      return e.op === 'dependencies' ? { ...e, entrySha } : { ...e, fileSha }
    })
    if (!same(ledger.edits, next)) {
      ledger.edits = next
      this.saveLedger(ledger)
    }
    return r.failures ?? new Map()
  }

  /** True when the DB entry is still the one FUSE left, and the state wants the same edits. */
  private dbInPlace(own: LedgerEdit[], ops: ProjectOp[], rawSha: string): boolean {
    const deps = ops.filter((o) => o.op === 'dependencies')
    if (!own.length || own.length !== deps.length) return false
    return own.every((e) => e.op === 'dependencies' && e.entrySha === rawSha
      && deps.some((o) => o.asset === e.asset && o.pluginId === e.pluginId && same(o.dependencies, e.wanted)))
  }

  /**
   * Each wanted op is a state that the file either holds or not. A ledger edit that the file still holds and the state
   * still wants stays. One that the state no longer wants goes back. One that the file no longer holds left with a
   * game update or another tool: nothing of FUSE is there to take back, and the op applies again on the new data.
   */
  private editProject(target: Target, raw: Buffer, ops: ProjectOp[], own: LedgerEdit[]): EditResult {
    const keepSize = target.entry !== null
    const text = raw.toString('latin1')
    const wanted = ops.filter(isFileOp)
    const mine = own.filter(isFileEdit)
    let next = text
    const keep: LedgerEdit[] = []
    const kept = new Set<string>()
    const failures = new Map<string, string>()
    let undone = 0
    // A file that changed after FUSE's last pass lost FUSE's edits, even where a value now equals one of them.
    const sha = sha256(raw)
    const rewritten = mine.some((e) => e.fileSha !== undefined && e.fileSha !== sha)
    if (rewritten) this.deps.log(`[overrides] ${path.basename(target.file)}${target.entry ? ` ${target.entry}` : ''} changed outside FUSE: its edits apply again`)
    for (const e of rewritten ? [] : [...mine].reverse()) {
      const item = itemOf(e)
      if (!holds(next, item)) continue
      const sig = opSig(e)
      const still = wanted.some((o) => o.pluginId === e.pluginId && opSig(o) === sig)
      if (still && !kept.has(sig)) {
        keep.unshift(e)
        kept.add(sig)
        continue
      }
      if (e.found) continue
      const back = revertEdit(next, item, doneOf(e), keepSize)
      if (back === null) continue
      next = back
      undone++
    }
    const added: LedgerEdit[] = []
    for (const o of wanted) {
      const sig = opSig(o)
      if (kept.has(sig)) continue
      try {
        const item = itemOf(o)
        if (holds(next, item)) {
          added.push(fileEdit(target, o, null))
        } else {
          const r = applyEdit(next, item, keepSize)
          next = r.text
          added.push(fileEdit(target, o, r.done))
        }
        kept.add(sig)
      } catch (e) {
        if (!failures.has(o.pluginId)) failures.set(o.pluginId, `${opLabel(o)}: ${describe(e)}`)
      }
    }
    // A later op can undo an earlier one (a drop of an item that another plugin adds): every op must hold at the end.
    for (const o of wanted) {
      if (!failures.has(o.pluginId) && kept.has(opSig(o)) && !holds(next, itemOf(o))) failures.set(o.pluginId, `${opLabel(o)} is not in the file after the edit`)
    }
    if (next === text) return { body: null, keep, added, undone, failures }
    if (keepSize && next.length !== text.length) throw new Error('the project edit changed the entry size')
    if (isJson(text) && !isJson(next)) throw new Error('the project edit broke the JSON')
    return { body: Buffer.from(next, 'latin1'), keep, added, undone, failures }
  }

  private async editDb(target: Target, raw: Buffer, ops: ProjectOp[], own: LedgerEdit[]): Promise<EditResult> {
    const { db, frame } = decodeDb(raw)
    let changed = false
    const keep: LedgerEdit[] = []
    const kept = new Set<string>()
    let undone = 0
    for (const e of [...own].reverse()) {
      if (e.op !== 'dependencies' || !same(getDeps(db, e.asset), e.applied)) continue
      const still = ops.some((o) => o.op === 'dependencies' && o.asset === e.asset && o.pluginId === e.pluginId && same(o.dependencies, e.wanted))
      if (still && !kept.has(e.asset)) {
        keep.unshift(e)
        kept.add(e.asset)
        continue
      }
      setDeps(db, e.asset, e.old)
      undone++
      if (!same(e.old, e.applied)) changed = true
    }
    const added: LedgerEdit[] = []
    for (const o of ops) {
      if (o.op !== 'dependencies' || kept.has(o.asset)) continue
      const old = getDeps(db, o.asset)
      setDeps(db, o.asset, [...new Set([...(old ?? []), ...o.dependencies])])
      const applied = getDeps(db, o.asset) ?? []
      if (!same(old, applied)) changed = true
      added.push({
        op: 'dependencies', file: target.file, entry: target.entry!, asset: o.asset,
        wanted: [...o.dependencies], applied, old, pluginId: o.pluginId,
      })
    }
    if (!changed) return { body: null, keep, added, undone }
    return { body: await encodeDb(db, frame, raw.length), keep, added, undone }
  }

  // the FUSE pack

  private writePack(
    gameDir: string | null,
    packs: Array<{ label: string; entries: Array<{ name: string; data: Buffer }> }>,
    ledger: Ledger,
  ): void {
    const file = gameDir ? path.join(gameDir, '.assets', 'output', PACK_NAME) : null
    const merged = new Map<string, { data: Buffer; label: string }>()
    for (const p of packs) {
      for (const e of p.entries) {
        const have = merged.get(e.name)
        if (!have) merged.set(e.name, { data: e.data, label: p.label })
        // Presets share an entry only with the same bytes. The runtime refuses other picks, so this guards a bug.
        else if (!have.data.equals(e.data)) throw new Error(`${have.label} and ${p.label} put different ${e.name} into the game`)
      }
    }
    const entries = [...merged].map(([name, v]) => ({ name, data: v.data }))
    const label = packs.map((p) => p.label)
    if (ledger.pack && (!file || !entries.length || fileId(ledger.pack.file) !== fileId(file))) {
      this.removePack(ledger.pack)
      ledger.pack = null
      this.saveLedger(ledger)
    }
    if (!file || !entries.length) return
    const body = storedZip(entries)
    const hash = sha256(body)
    const record = { file, sha256: hash, presets: label }
    if (fs.existsSync(file)) {
      const current = sha256(fs.readFileSync(file))
      if (current === hash) {
        if (!same(ledger.pack, record)) {
          ledger.pack = record
          this.saveLedger(ledger)
        }
        return
      }
      // FUSE replaces only the pack it wrote last: the ledger has its hash.
      if (current !== ledger.pack?.sha256) throw new Error(`${PACK_NAME} in the game folder is not the pack FUSE wrote. Move it away, and FUSE applies the change`)
    }
    ledger.pack = record
    this.saveLedger(ledger)
    const part = `${file}.part`
    this.quiet()
    try {
      fs.writeFileSync(part, body)
      fs.renameSync(part, file)
    } catch (e) {
      fs.rmSync(part, { force: true })
      throw e
    }
    this.deps.log(`[overrides] wrote ${PACK_NAME} (${entries.length} entries): ${label.join(', ')}`)
  }

  private removePack(pack: { file: string; sha256: string }): void {
    if (!fs.existsSync(pack.file)) return
    if (sha256(fs.readFileSync(pack.file)) !== pack.sha256) {
      this.deps.warn(`[overrides] ${pack.file} is not the pack FUSE wrote: FUSE keeps it`)
      return
    }
    this.quiet()
    fs.unlinkSync(pack.file)
    this.deps.log(`[overrides] removed ${pack.file}`)
  }

  // ledger and backups

  private ledgerFile(): string {
    return path.join(this.deps.stateDir(), 'ledger.json')
  }

  private loadLedger(): Ledger {
    let text: string
    try {
      text = fs.readFileSync(this.ledgerFile(), 'utf-8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { format: 1, pack: null, edits: [] }
      throw e
    }
    const j = JSON.parse(text) as Partial<Ledger>
    if (j.format !== 1 || !Array.isArray(j.edits)) throw new Error(`${this.ledgerFile()} is not a FUSE ledger`)
    return { format: 1, pack: j.pack ?? null, edits: j.edits }
  }

  private saveLedger(ledger: Ledger): void {
    const file = this.ledgerFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(`${file}.part`, JSON.stringify(ledger, null, 2))
    fs.renameSync(`${file}.part`, file)
    this.heldChanged()
  }

  /** A copy of a file before its first FUSE edit. A new content hash replaces the older copy. */
  private backup(file: string, ledger: Ledger): void {
    if (ledger.edits.some((e) => fileId(e.file) === fileId(file))) return
    const dir = path.join(this.deps.stateDir(), 'backups')
    const data = fs.readFileSync(file)
    const tag = sha256(fileId(file)).slice(0, 8)
    const full = path.join(dir, `${tag}-${sha256(data).slice(0, 16)}-${path.basename(file)}`)
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(full)) {
      fs.writeFileSync(full, data)
      this.deps.log(`[overrides] backup of ${file}: ${full}`)
    }
    const mine = fs.readdirSync(dir)
      .filter((n) => n.startsWith(`${tag}-`))
      .map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    for (const old of mine.slice(BACKUPS_KEPT)) fs.rmSync(path.join(dir, old.n), { force: true })
  }

  // watchers: a patch download or a game update undoes FUSE's changes

  private watch(gameDir: string | null): void {
    const dir = gameDir ? path.resolve(gameDir) : ''
    if (dir === this.watchedDir) return
    for (const w of this.watchers) w.close()
    this.watchers = []
    this.watchedDir = dir
    const add = (folder: string, recursive: boolean): void => {
      try {
        const w = fs.watch(folder, { recursive }, () => this.onFilesChanged())
        w.on('error', () => w.close())
        this.watchers.push(w)
      } catch { /* a missing folder gets no watcher */ }
    }
    if (dir) add(path.join(dir, '.assets', 'output'), false)
    add(this.deps.contentPatchRoot(), true)
    // A hotfix can change only the root project file. The other files of the game folder do not count.
    if (dir) {
      try {
        const w = fs.watch(dir, { recursive: false }, (_event, name) => {
          if (name && String(name).toLowerCase() === ROOT_PROJECT) this.onFilesChanged()
        })
        w.on('error', () => w.close())
        this.watchers.push(w)
      } catch { /* a missing folder gets no watcher */ }
    }
  }

  private onFilesChanged(): void {
    if (Date.now() < this.quietUntil) return
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null
      if (Date.now() < this.quietUntil) return
      // The runtime checks the presets against the new files. The applier puts back what a download took away.
      this.reply?.({ type: 'overrides:recheck' })
      this.schedule()
    }, WATCH_DEBOUNCE_MS)
  }

  private quiet(): void {
    this.quietUntil = Date.now() + OWN_WRITE_QUIET_MS
  }
}
