/**
 * Override parts of plugins: prebuilt game file packs (presets) and the project edits they need.
 *
 * A pack entry replaces a game file (apply.json `originals` holds the size and SHA-256 it was built against) or adds
 * a new asset (apply.json `added`: the game must not have that entry). The hub keeps each plugin's picks, at most one
 * for each manifest group, and checks each picked preset against the game files. Two picks can share a pack entry or
 * a project key only when they hold the same content: different content is a collision, and the newer pick fails.
 * The hub sends the wanted state to Electron main, the only writer of game files. Main applies the state while the
 * game is closed and answers with a status for each plugin.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../log.js";
import type {
  OverrideGroupInfo,
  OverridePresetInfo,
  OverridePresetKind,
  OverrideState,
  OverrideStatus,
  OverridesSnapshot,
} from "../sdk/overrides.js";
import type { DiscoveredPlugin } from "./types.js";

const APPLY_FORMAT = "fuse-override/1";
const PRESET_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const PRESET_KINDS: readonly OverridePresetKind[] = ["hangar", "world", "prefab"];
const ENTRY_RE = /^\.assets\/output\/[^/\\]+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

/**
 * `set` writes a whole value at a key path under "settings". `put`, `add` and `drop` name list items too, in the path
 * syntax of frontend/fuse/electron/projectOps.ts. An older FUSE refuses those three as unknown edits.
 */
export type ProjectOp =
  | { op: "set"; key: string; value: unknown }
  | { op: "put"; path: string; value: unknown }
  | { op: "add" | "drop"; path: string; value: unknown; match?: string[] }
  | { op: "dependencies"; asset: string; dependencies: string[] };

interface Preset {
  id: string;
  name: string;
  preview: string | null;
  problem: string | null;
  kind: OverridePresetKind | null;
  isDefault: boolean;
  group: string;
  /** The pack inside the plugin's package. */
  zip: string;
  entries: string[];
  /** Size and SHA-256 of the game's own stored entry that each replacing pack entry replaces. */
  originals: Record<string, { size: number; sha256: string }>;
  /** Pack entries that are new assets: the game has no file of that name, so there is no original. */
  added: string[];
  project: ProjectOp[];
  /**
   * Everything the preset changes, as key -> content signature: `entry:<name>` -> CRC-32 and size of the stored
   * entry, `set:<key>` and `dependencies:<asset>` -> the value as JSON.
   */
  keys: Map<string, string>;
}

interface OverridePlugin {
  pluginId: string;
  name: string;
  presets: Preset[];
  groups: OverrideGroupInfo[];
  /** Group -> its manifest default. */
  defaults: Map<string, string>;
}

/** A pick that holds a key in the wanted state. */
interface Holder {
  pluginId: string;
  preset: string;
  group: string;
  sig: string;
}

interface PluginStatus {
  picks: OverrideStatus[];
  active: OverrideStatus;
  blocked: Record<string, string>;
}

export interface WantedPack {
  pluginId: string;
  preset: string;
  zip: string;
  entries: string[];
}

/** What the game files must hold. Main writes it, and reverts whatever a previous state added and this one leaves out. */
export interface WantedState {
  seq: number;
  gameDir: string | null;
  packs: WantedPack[];
  project: Array<ProjectOp & { pluginId: string }>;
}

export interface OverrideHubDeps {
  send(msg: Record<string, unknown>): void;
  gameDir(): string | null;
  /** The folders that hold the game's content patches (patch.zip). */
  contentPatchDirs(): string[];
  isEnabled(pluginId: string): boolean;
  allowed(pluginId: string): boolean;
  /** Plugin -> its saved picks: a PickMap, or a string, null or a list (see `pickMap`). */
  picks(): Record<string, unknown>;
  savePicks(picks: Record<string, unknown>): void;
  onChange(pluginId: string): void;
}

/**
 * Group -> its pick, or null when the user cleared the group. A group with no key uses its manifest default, so a
 * default still applies while the plugin has picks in other groups, and a group that a plugin update adds gets its
 * default too.
 */
export type PickMap = Record<string, string | null>;

/** Stored entries of a zip: name, local header offset, stored size, CRC-32. Only stored (not compressed) entries. */
function centralDirectory(file: string): Array<{ name: string; offset: number; size: number; crc: number }> {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return [];
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdOffset + cdSize > size) return [];
    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOffset);
    const out: Array<{ name: string; offset: number; size: number; crc: number }> = [];
    let p = 0;
    while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      const csize = cd.readUInt32LE(p + 20);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const offset = cd.readUInt32LE(p + 42);
      const name = cd.toString("utf8", p + 46, p + 46 + nameLen);
      p += 46 + nameLen + extraLen + commentLen;
      if (method === 0) out.push({ name, offset, size: csize, crc });
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

function storedBytes(file: string, offset: number, size: number): Buffer {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(30);
    fs.readSync(fd, head, 0, 30, offset);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`${path.basename(file)}: bad local header`);
    const out = Buffer.alloc(size);
    fs.readSync(fd, out, 0, size, offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28));
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

/** A path inside `root`, or null when `rel` leaves it. */
function inside(root: string, rel: string): string | null {
  const base = path.resolve(root);
  const full = path.resolve(base, rel);
  return full === base || full.startsWith(base + path.sep) ? full : null;
}

const baseName = (entry: string): string => entry.slice(entry.lastIndexOf("/") + 1);

// Reasons go to the App, which renders this markup (frontend/fuse/src/utils/richText.ts): `code` for file names and
// keys, **strong** for names. A backslash keeps a mark character in a value plain.
const escapeMarks = (text: string): string => text.replace(/[\\`*]/g, "\\$&");
const code = (text: string): string => `\`${escapeMarks(text)}\``;
const strong = (text: string): string => `**${escapeMarks(text)}**`;

/** The game's own entries: base packs only. Names that start with `aa_` are FUSE's pack and packs a user adds. */
class GameIndex {
  private entries = new Map<string, { file: string; offset: number; size: number }>();
  private hashes = new Map<string, string>();

  private constructor(readonly signature: string) {}

  static signature(outDir: string): string {
    try {
      return fs
        .readdirSync(outDir)
        .filter((f) => f.endsWith(".zip") && !f.startsWith("aa_"))
        .sort()
        .map((f) => {
          const st = fs.statSync(path.join(outDir, f));
          return `${f}:${st.size}:${st.mtimeMs}`;
        })
        .join("|");
    } catch {
      return "";
    }
  }

  static async build(outDir: string, signature: string): Promise<GameIndex> {
    const index = new GameIndex(signature);
    for (const f of fs.readdirSync(outDir).filter((x) => x.endsWith(".zip") && !x.startsWith("aa_")).sort()) {
      const file = path.join(outDir, f);
      // The first pack in name order wins, the same rule as the game.
      for (const e of centralDirectory(file)) if (!index.entries.has(e.name)) index.entries.set(e.name, { file, offset: e.offset, size: e.size });
      await new Promise((resolve) => setImmediate(resolve));
    }
    return index;
  }

  /**
   * The first entry that no longer fits the game files, or null: a replaced entry whose game original differs from
   * the one the preset was built against, or an added entry that the game now has (the pack would replace it blind).
   */
  mismatch(preset: Preset): string | null {
    for (const [entry, want] of Object.entries(preset.originals)) {
      const got = this.entries.get(entry);
      if (!got) return `${code(baseName(entry))} is not in the game files`;
      if (got.size !== want.size || this.sha256(entry, got) !== want.sha256) return `${code(baseName(entry))} differs`;
    }
    for (const entry of preset.added) if (this.entries.has(entry)) return `the game now has ${code(baseName(entry))}`;
    return null;
  }

  private sha256(entry: string, got: { file: string; offset: number; size: number }): string {
    let hash = this.hashes.get(entry);
    if (!hash) {
      hash = createHash("sha256").update(storedBytes(got.file, got.offset, got.size)).digest("hex");
      this.hashes.set(entry, hash);
    }
    return hash;
  }
}

const isDict = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** JSON text with sorted keys: two presets can write one value with its members in another order. */
function canonJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonJson).join(",")}]`;
  if (isDict(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonJson(v[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "undefined";
}

/**
 * The collision key of an op. An `add` and a `drop` take the key of their list item (its `match` fields, else the
 * whole value): two plugins can add different items to one list, and an add and a drop of one item collide.
 */
function projectKey(op: ProjectOp): string {
  if (op.op === "set") return `set:${op.key}`;
  if (op.op === "put") return `put:${op.path}`;
  if (op.op === "dependencies") return `dependencies:${op.asset}`;
  const v = op.value;
  const item = op.match?.length && isDict(v) ? Object.fromEntries(op.match.map((f) => [f, v[f]])) : v;
  return `item:${op.path}|${canonJson(item)}`;
}

/** What a key holds. Two holders of one key with another signature collide. */
function projectSig(op: ProjectOp): string {
  if (op.op === "dependencies") return JSON.stringify(op.dependencies);
  return op.op === "add" || op.op === "drop" ? `${op.op}:${canonJson(op.value)}` : canonJson(op.value);
}

/** What a key names, for a message: the entry file name, the project key, or the asset path. */
function keyLabel(key: string): string {
  return code(key.startsWith("entry:") ? baseName(key) : key.slice(key.indexOf(":") + 1));
}

const STATE_RANK: Record<OverrideState, number> = { off: 0, applied: 1, pending: 2, outdated: 3, failed: 4 };

/** The pick in the worst state, the first one on a tie. "off" with no preset when there is no pick. */
function worst(picks: OverrideStatus[]): OverrideStatus {
  let out: OverrideStatus | null = null;
  for (const p of picks) if (!out || STATE_RANK[p.state] > STATE_RANK[out.state]) out = p;
  return out ? { ...out } : { preset: null, state: "off" };
}

function parseProject(raw: unknown): ProjectOp[] | string {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return "apply.json 'project' is not a list";
  const out: ProjectOp[] = [];
  for (const item of raw) {
    const o = (item ?? {}) as Record<string, unknown>;
    const match = o.match;
    const matchOk = match === undefined || (Array.isArray(match) && match.every((f) => typeof f === "string" && f !== "") && isDict(o.value));
    if (o.op === "set" && typeof o.key === "string" && o.key && o.value !== undefined) {
      out.push({ op: "set", key: o.key, value: o.value });
    } else if ((o.op === "put" || o.op === "add" || o.op === "drop") && typeof o.path === "string" && o.path && !o.path.startsWith("/") && o.value !== undefined && matchOk) {
      if (o.op === "put") out.push({ op: "put", path: o.path, value: o.value });
      else out.push({ op: o.op, path: o.path, value: o.value, ...(Array.isArray(match) && match.length ? { match: [...(match as string[])] } : {}) });
    } else if (
      o.op === "dependencies" &&
      typeof o.asset === "string" &&
      o.asset.startsWith("/") &&
      Array.isArray(o.dependencies) &&
      o.dependencies.every((d) => typeof d === "string" && d.startsWith("/"))
    ) {
      out.push({ op: "dependencies", asset: o.asset, dependencies: [...(o.dependencies as string[])] });
    } else {
      return `apply.json has an unknown project edit: ${JSON.stringify(item).slice(0, 120)}`;
    }
  }
  return out;
}

export class OverrideHub {
  private plugins = new Map<string, OverridePlugin>();
  private status = new Map<string, PluginStatus>();
  /** Plugin -> the key of its presets that main reported as applied for the current state. */
  private applied = new Map<string, string>();
  /** Plugin -> main's reason, for the current state. */
  private mainFailed = new Map<string, string>();
  /** Plugins whose changes the game files still hold, from main's last answer. */
  private mainHeld = new Set<string>();
  private seq = 0;
  private lastSent = "";
  private index: GameIndex | null = null;
  private indexDir = "";
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly deps: OverrideHubDeps) {}

  /** The override parts of the discovered plugins. */
  sync(specs: DiscoveredPlugin[]): Promise<void> {
    this.plugins.clear();
    for (const spec of specs) if (spec.manifest.override) this.plugins.set(spec.pluginId, this.parse(spec));
    for (const id of [...this.status.keys()]) if (!this.plugins.has(id)) this.status.delete(id);
    return this.recompute();
  }

  has(pluginId: string): boolean {
    return this.plugins.has(pluginId);
  }

  snapshot(pluginId: string): OverridesSnapshot {
    const plugin = this.plugins.get(pluginId);
    const presets: OverridePresetInfo[] = (plugin?.presets ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      preview: p.preview,
      problem: p.problem,
      kind: p.kind,
      isDefault: p.isDefault,
      group: p.group,
    }));
    const st = this.status.get(pluginId);
    return {
      presets,
      groups: (plugin?.groups ?? []).map((g) => ({ ...g })),
      active: { ...(st?.active ?? { preset: null, state: "off" as OverrideState }) },
      picks: (st?.picks ?? []).map((p) => ({ ...p })),
      blocked: { ...(st?.blocked ?? {}) },
    };
  }

  /** Replaces all picks of the plugin with one preset, or with none for null. Returns the summary once checked. */
  async select(pluginId: string, preset: string | null): Promise<OverrideStatus> {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error(`'${pluginId}' has no override part`);
    const chosen = preset === null ? null : plugin.presets.find((p) => p.id === preset);
    if (chosen === undefined) throw new Error(`'${pluginId}' has no preset '${preset}'`);
    const map: PickMap = Object.fromEntries(this.groupIds(plugin).map((g) => [g, null]));
    if (chosen) map[chosen.group] = chosen.id;
    const saved = this.saved();
    // The newest pick goes last: on a collision, the older pick keeps its place.
    delete saved[pluginId];
    saved[pluginId] = map;
    this.deps.savePicks(saved);
    await this.recompute();
    return this.snapshot(pluginId).active;
  }

  /**
   * Adds a preset to the plugin's picks, or takes it out. An added preset replaces the pick of its group. A preset
   * that collides with a current pick is refused, so the picks never collide when the user makes them.
   */
  async pick(pluginId: string, presetId: string, on: boolean): Promise<OverridesSnapshot> {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error(`'${pluginId}' has no override part`);
    const preset = plugin.presets.find((p) => p.id === presetId);
    if (!preset) throw new Error(`'${pluginId}' has no preset '${presetId}'`);
    // The blocked list of the last check must include every pick saved before this one.
    await this.queue.catch(() => undefined);
    const reason = on ? this.status.get(pluginId)?.blocked[presetId] : undefined;
    if (reason) throw new Error(reason);

    const saved = this.saved();
    const map = this.pickMap(plugin, saved[pluginId]);
    if (on === this.effective(plugin, map).includes(presetId)) return this.snapshot(pluginId);
    // Only this group changes: the other groups keep their picks, or their defaults while they have no key.
    map[preset.group] = on ? presetId : null;
    // An existing key keeps its place in the pick order, so the plugin's older picks keep their place too.
    saved[pluginId] = map;
    this.deps.savePicks(saved);
    await this.recompute();
    return this.snapshot(pluginId);
  }

  /** Clears every group of every plugin, defaults too, so main removes every FUSE change from the game files. */
  async removeAll(): Promise<void> {
    const picks: Record<string, PickMap> = {};
    for (const plugin of this.plugins.values()) picks[plugin.pluginId] = Object.fromEntries(this.groupIds(plugin).map((g) => [g, null]));
    this.deps.savePicks(picks);
    await this.recompute();
  }

  /**
   * Main's answer to an `overrides:apply`. An answer for an older state counts for nothing. While the game runs,
   * main answers at once from its ledger: `results` then lists only the plugins that the files already hold.
   */
  onMainStatus(msg: Record<string, unknown>): void {
    if (Number(msg.seq) !== this.seq) return;
    if (Array.isArray(msg.held)) this.mainHeld = new Set(msg.held.map(String));
    const results = (msg.results ?? {}) as Record<string, { state?: string; reason?: string }>;
    const wanted = JSON.parse(this.lastSent || "{}") as Partial<WantedState>;
    const inState = new Set((wanted.packs ?? []).map((p) => p.pluginId));
    for (const id of [...this.applied.keys()]) if (!inState.has(id)) this.applied.delete(id);
    this.mainFailed.clear();
    for (const [id, r] of Object.entries(results)) {
      const mine = (wanted.packs ?? []).filter((p) => p.pluginId === id);
      if (r.state === "applied" && mine.length) this.applied.set(id, this.appliedKey(id, mine.map((p) => p.preset)));
      else if (r.state === "failed") this.mainFailed.set(id, String(r.reason ?? "the game files could not be written"));
    }
    void this.recompute();
  }

  /** Checks every pick again and sends main the wanted state when it changed. Runs one at a time. */
  recompute(): Promise<void> {
    this.queue = this.queue.then(
      () => this.compute(),
      () => this.compute(),
    );
    return this.queue.catch((e) => logger.exception("overrides: the check failed", e));
  }

  /** One key for the plugin's presets in the state, so a changed pack on disk no longer counts as applied. */
  private appliedKey(pluginId: string, presetIds: string[]): string {
    const presets = this.plugins.get(pluginId)?.presets ?? [];
    return presetIds
      .map((presetId) => {
        const preset = presets.find((p) => p.id === presetId);
        if (!preset) return `${presetId}|missing`;
        let stamp = "";
        try {
          const st = fs.statSync(preset.zip);
          stamp = `${st.size}:${st.mtimeMs}`;
        } catch {
          /* a missing pack never matches */
        }
        return `${presetId}|${preset.zip}|${stamp}`;
      })
      .join("\n");
  }

  /** The saved picks of every plugin, as saved. Plugins that are not installed keep their value. */
  private saved(): Record<string, unknown> {
    return { ...this.deps.picks() };
  }

  /** The group ids of a plugin in manifest order, then "" when presets with no group exist. */
  private groupIds(plugin: OverridePlugin): string[] {
    const ids = plugin.groups.map((g) => g.id);
    if (plugin.presets.some((p) => p.group === "")) ids.push("");
    return ids;
  }

  /**
   * One plugin's saved picks as a PickMap. Other saved forms: a string is one pick, null clears every group, and a
   * list holds picked presets (an empty list clears every group, and a group that a longer list does not name keeps
   * its default).
   */
  private pickMap(plugin: OverridePlugin, raw: unknown): PickMap {
    const groupOf = new Map(plugin.presets.map((p) => [p.id, p.group]));
    const cleared = (): PickMap => Object.fromEntries(this.groupIds(plugin).map((g) => [g, null]));
    if (raw === null) return cleared();
    if (typeof raw === "string") {
      const g = groupOf.get(raw);
      return g === undefined ? {} : { [g]: raw };
    }
    if (Array.isArray(raw)) {
      if (!raw.length) return cleared();
      const out: PickMap = {};
      for (const id of raw) {
        const g = typeof id === "string" ? groupOf.get(id) : undefined;
        if (g !== undefined) out[g] = id as string;
      }
      return out;
    }
    const out: PickMap = {};
    if (raw && typeof raw === "object") {
      for (const [g, v] of Object.entries(raw as Record<string, unknown>)) if (v === null || typeof v === "string") out[g] = v;
    }
    return out;
  }

  /** The presets that a PickMap puts into the game, in group order: each group's pick, else its default. */
  private effective(plugin: OverridePlugin, map: PickMap): string[] {
    const out: string[] = [];
    for (const g of this.groupIds(plugin)) {
      const preset = g in map ? map[g] : (plugin.defaults.get(g) ?? null);
      if (preset) out.push(preset);
    }
    return out;
  }

  /** Every pick: plugins in saved order, then the plugins with nothing saved. */
  private picked(): Array<{ plugin: OverridePlugin; preset: string }> {
    const saved = this.saved();
    const out: Array<{ plugin: OverridePlugin; preset: string }> = [];
    const add = (plugin: OverridePlugin, raw: unknown): void => {
      for (const preset of this.effective(plugin, this.pickMap(plugin, raw))) out.push({ plugin, preset });
    };
    for (const [id, raw] of Object.entries(saved)) {
      const plugin = this.plugins.get(id);
      if (plugin) add(plugin, raw);
    }
    for (const plugin of [...this.plugins.values()].sort((a, b) => a.pluginId.localeCompare(b.pluginId))) {
      if (!(plugin.pluginId in saved)) add(plugin, undefined);
    }
    return out;
  }

  /**
   * Why `preset` cannot join the picks that hold keys now, or null. A pick of the same plugin and group does not
   * count, because a new pick replaces it.
   */
  private clash(preset: Preset, pluginId: string, holders: Map<string, Holder[]>): string | null {
    for (const [key, sig] of preset.keys) {
      // Every holder of a key has the same signature: a pick with another one never gets in.
      const other = holders.get(key)?.find((h) => h.pluginId !== pluginId || h.group !== preset.group);
      if (other && other.sig !== sig) return `collides with ${this.pickLabel(other)}: both change ${keyLabel(key)}`;
    }
    return null;
  }

  private pickLabel(h: Holder): string {
    const plugin = this.plugins.get(h.pluginId);
    const preset = plugin?.presets.find((p) => p.id === h.preset);
    return strong(`${plugin?.name ?? h.pluginId} · ${preset?.name ?? h.preset}`);
  }

  private groupLabel(plugin: OverridePlugin, group: string): string {
    return group ? (plugin.groups.find((g) => g.id === group)?.name ?? group) : plugin.name;
  }

  private async gameIndex(gameDir: string): Promise<GameIndex | null> {
    const outDir = path.join(gameDir, ".assets", "output");
    const signature = GameIndex.signature(outDir);
    if (!signature) return null;
    if (!this.index || this.indexDir !== outDir || this.index.signature !== signature) {
      this.index = await GameIndex.build(outDir, signature);
      this.indexDir = outDir;
    }
    return this.index;
  }

  /** Entry names that a content patch holds. A pack cannot replace those: patch.zip wins over aa_ packs. */
  private patchEntries(): Set<string> {
    const out = new Set<string>();
    for (const dir of this.deps.contentPatchDirs()) {
      let subs: string[] = [];
      try {
        subs = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const sub of subs) {
        const zip = path.join(dir, sub, "patch.zip");
        if (!fs.existsSync(zip)) continue;
        try {
          for (const e of centralDirectory(zip)) out.add(e.name);
        } catch (e) {
          logger.warning(`overrides: cannot read ${zip}: ${String(e)}`);
        }
      }
    }
    return out;
  }

  private async compute(): Promise<void> {
    const gameDir = this.deps.gameDir();
    const index = gameDir ? await this.gameIndex(gameDir) : null;
    const patched = this.patchEntries();
    const picks = new Map<string, OverrideStatus[]>();
    for (const id of this.plugins.keys()) picks.set(id, []);

    const holders = new Map<string, Holder[]>();
    const groupsTaken = new Set<string>();
    /** The statuses of the picks that go into the wanted state: main's answer decides their state. */
    const entered = new Map<string, OverrideStatus[]>();
    const packs: WantedPack[] = [];
    const project: Array<ProjectOp & { pluginId: string }> = [];
    for (const { plugin, preset: presetId } of this.picked()) {
      const id = plugin.pluginId;
      const status: OverrideStatus = { preset: presetId, state: "off" };
      picks.get(id)?.push(status);
      const set = (state: OverrideState, reason?: string): void => {
        status.state = state;
        if (reason) status.reason = reason;
      };
      const preset = plugin.presets.find((p) => p.id === presetId);
      if (!this.deps.isEnabled(id)) {
        set("off", "the plugin is off");
        continue;
      }
      if (!preset) {
        set("failed", `the plugin has no preset '${presetId}'`);
        continue;
      }
      // A saved group key can name a preset that a plugin update moved to another group, next to that group's own pick.
      const slot = `${id}\n${preset.group}`;
      if (groupsTaken.has(slot)) {
        set("failed", `${strong(this.groupLabel(plugin, preset.group))} has another picked preset`);
        continue;
      }
      groupsTaken.add(slot);
      if (preset.problem) {
        set("failed", preset.problem);
        continue;
      }
      if (!this.deps.allowed(id)) {
        set("failed", "the 'Game file changes' permission is off");
        continue;
      }
      if (!index) {
        set("failed", "the game folder is unknown: set it in the FUSE App");
        continue;
      }
      const inPatch = preset.entries.find((e) => patched.has(e));
      if (inPatch) {
        const what = preset.added.includes(inPatch) ? "add" : "replace";
        set("failed", `the game's content patch holds ${code(baseName(inPatch))}, so a pack cannot ${what} it`);
        continue;
      }
      const changed = index.mismatch(preset);
      if (changed) {
        set("outdated", `the game files changed (${changed}): the preset needs an update from its author`);
        continue;
      }
      const clash = this.clash(preset, id, holders);
      if (clash) {
        set("failed", clash);
        continue;
      }
      const fresh = new Set<string>();
      for (const [key, sig] of preset.keys) {
        const list = holders.get(key);
        const holder: Holder = { pluginId: id, preset: preset.id, group: preset.group, sig };
        if (list) list.push(holder);
        else {
          holders.set(key, [holder]);
          fresh.add(key);
        }
      }
      packs.push({ pluginId: id, preset: preset.id, zip: preset.zip, entries: [...preset.entries] });
      // A shared project edit goes to main once, under the first pick that holds it.
      for (const op of preset.project) if (fresh.has(projectKey(op))) project.push({ ...op, pluginId: id });
      entered.set(id, [...(entered.get(id) ?? []), status]);
    }

    // A plugin that leaves the state is no longer confirmed: back in, it waits for main again.
    for (const id of [...this.applied.keys()]) if (!entered.has(id)) this.applied.delete(id);

    const body = JSON.stringify({ gameDir, packs, project });
    if (body !== this.lastSentBody()) {
      this.seq++;
      // A new state is pending until main answers, also for the plugins it keeps.
      this.mainFailed.clear();
      this.lastSent = JSON.stringify({ seq: this.seq, gameDir, packs, project } satisfies WantedState);
      this.deps.send({ type: "overrides:apply", state: JSON.parse(this.lastSent) as WantedState });
    }

    // Main answers for each plugin, so every pick of a plugin gets the same state.
    for (const [id, list] of entered) {
      const failure = this.mainFailed.get(id);
      const done = this.applied.get(id) === this.appliedKey(id, list.map((s) => s.preset ?? ""));
      for (const s of list) {
        if (failure) {
          s.state = "failed";
          s.reason = failure;
        } else s.state = done ? "applied" : "pending";
      }
    }

    const next = new Map<string, PluginStatus>();
    for (const plugin of this.plugins.values()) {
      const id = plugin.pluginId;
      const list = picks.get(id) ?? [];
      const pickedIds = new Set(list.map((s) => s.preset));
      const blocked: Record<string, string> = {};
      for (const preset of plugin.presets) {
        if (pickedIds.has(preset.id) || preset.problem) continue;
        const why = this.clash(preset, id, holders);
        if (why) blocked[preset.id] = why;
      }
      let active = worst(list);
      // Off, but the game files still hold its changes: main takes them out when the game is closed.
      if (active.state === "off" && this.mainHeld.has(id)) active = { ...active, state: "pending", removing: true };
      next.set(id, { picks: list, active, blocked });
    }

    for (const [id, st] of next) {
      if (JSON.stringify(this.status.get(id)) === JSON.stringify(st)) continue;
      this.status.set(id, st);
      this.deps.onChange(id);
    }
  }

  private lastSentBody(): string {
    if (!this.lastSent) return "";
    const { gameDir, packs, project } = JSON.parse(this.lastSent) as WantedState;
    return JSON.stringify({ gameDir, packs, project });
  }

  private parse(spec: DiscoveredPlugin): OverridePlugin {
    const m = spec.manifest.override ?? {};
    const groups: OverrideGroupInfo[] = [];
    for (const raw of Array.isArray(m.groups) ? m.groups : []) {
      const id = String(raw?.id ?? "");
      if (!PRESET_ID_RE.test(id) || groups.some((g) => g.id === id)) {
        logger.warning(`${spec.pluginId}: override group id '${id}' is not valid or not unique - ignored`);
        continue;
      }
      groups.push({ id, name: String(raw?.name ?? id).slice(0, 64) });
    }
    const presets: Preset[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(m.presets) ? m.presets : []) {
      const id = String(raw?.id ?? "");
      if (!PRESET_ID_RE.test(id) || seen.has(id)) {
        logger.warning(`${spec.pluginId}: override preset id '${id}' is not valid or not unique - ignored`);
        continue;
      }
      seen.add(id);
      const kind = PRESET_KINDS.find((k) => k === raw?.kind) ?? null;
      if (raw?.kind !== undefined && !kind) logger.warning(`${spec.pluginId}: override preset '${id}' has an unknown kind '${String(raw.kind)}'`);
      const group = typeof raw?.group === "string" ? raw.group : "";
      // An unlisted group still excludes its presets from each other: only its display name is missing.
      if (group && !groups.some((g) => g.id === group)) {
        logger.warning(`${spec.pluginId}: override preset '${id}' names the group '${group}', which override.groups does not list`);
        groups.push({ id: group, name: group.slice(0, 64) });
      }
      // The first preset of a group marked default wins.
      const isDefault = raw?.default === true && !presets.some((p) => p.isDefault && p.group === group);
      if (raw?.default === true && !isDefault) logger.warning(`${spec.pluginId}: override preset '${id}' is a second default of its group - ignored`);
      presets.push(this.readPreset(spec, raw ?? {}, id, m.format, kind, isDefault, group));
    }
    const defaults = new Map<string, string>();
    for (const p of presets) if (p.isDefault) defaults.set(p.group, p.id);
    return { pluginId: spec.pluginId, name: spec.name, presets, groups, defaults };
  }

  private readPreset(
    spec: DiscoveredPlugin,
    raw: { name?: string; dir?: string; preview?: string },
    id: string,
    format: unknown,
    kind: OverridePresetKind | null,
    isDefault: boolean,
    group: string,
  ): Preset {
    const preset: Preset = {
      id,
      name: String(raw.name ?? id).slice(0, 64),
      preview: null,
      problem: null,
      kind,
      isDefault,
      group,
      zip: "",
      entries: [],
      originals: {},
      added: [],
      project: [],
      keys: new Map(),
    };
    const fail = (problem: string): Preset => {
      logger.warning(`${spec.pluginId}: override preset '${id}': ${problem}`);
      return { ...preset, problem };
    };
    if (format !== 1) return fail(`the override format ${String(format)} is not supported (FUSE knows format 1)`);
    const dir = inside(spec.packageRoot, String(raw.dir ?? ""));
    if (!dir || !fs.existsSync(dir)) return fail(`the preset folder '${String(raw.dir ?? "")}' is not in the package`);
    if (raw.preview) {
      const preview = inside(dir, String(raw.preview));
      if (preview && fs.existsSync(preview)) preset.preview = path.relative(spec.packageRoot, preview).split(path.sep).join("/");
    }

    let apply: Record<string, unknown>;
    try {
      apply = JSON.parse(fs.readFileSync(path.join(dir, "apply.json"), "utf8")) as Record<string, unknown>;
    } catch (e) {
      return fail(`apply.json is missing or not valid JSON (${e instanceof Error ? e.message : String(e)})`);
    }
    if (apply.format !== APPLY_FORMAT) return fail(`apply.json format '${String(apply.format)}' is not ${APPLY_FORMAT}`);
    const zip = inside(dir, String(apply.pack ?? "aa_override.zip"));
    if (!zip || !fs.existsSync(zip)) return fail("the pack named in apply.json is not in the preset folder");
    preset.zip = zip;

    const project = parseProject(apply.project);
    if (typeof project === "string") return fail(project);
    const entries = apply.entries;
    // A preset can change the project file alone, for example a key binding, and then its pack holds no entries.
    if (!Array.isArray(entries) || (!entries.length && !project.some((op) => op.op !== "dependencies")) || !entries.every((e) => typeof e === "string" && ENTRY_RE.test(e))) {
      return fail("apply.json 'entries' must list the packed entry names (.assets/output/...)");
    }
    preset.entries = [...new Set(entries as string[])];
    const added = apply.added ?? [];
    if (!Array.isArray(added) || !added.every((e) => typeof e === "string" && preset.entries.includes(e))) {
      return fail("apply.json 'added' must list entries from 'entries'");
    }
    preset.added = [...new Set(added as string[])];
    const originals = (apply.originals ?? {}) as Record<string, { size?: unknown; sha256?: unknown }>;
    for (const e of preset.entries) {
      const o = originals[e];
      if (preset.added.includes(e)) {
        if (o !== undefined) return fail(`${code("apply.json")} lists ${code(baseName(e))} as added and as replaced`);
        continue;
      }
      if (!o || typeof o.size !== "number" || typeof o.sha256 !== "string" || !SHA256_RE.test(o.sha256)) {
        return fail(`${code("apply.json")} has no original size and SHA-256 for ${code(baseName(e))}`);
      }
      preset.originals[e] = { size: o.size, sha256: o.sha256 };
    }
    let inZip: Map<string, string>;
    try {
      inZip = new Map(centralDirectory(zip).map((e) => [e.name, `${e.crc.toString(16)}:${e.size}`]));
    } catch (e) {
      return fail(`the pack cannot be read (${e instanceof Error ? e.message : String(e)})`);
    }
    if (inZip.size !== preset.entries.length || !preset.entries.every((e) => inZip.has(e))) {
      return fail("the pack entries differ from apply.json 'entries' (only stored entries count)");
    }
    preset.project = project;
    for (const e of preset.entries) preset.keys.set(`entry:${e}`, inZip.get(e) ?? "");
    for (const op of project) preset.keys.set(projectKey(op), projectSig(op));
    return preset;
  }
}
