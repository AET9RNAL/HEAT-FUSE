import fs from "node:fs";
import { FusePlugin, type FuseContext, type InspectorSection, type OverlayHandle } from "@fuse/plugin-sdk";
import { MatchPhase, type Phase } from "./matchPhase.js";
import { RespawnTimers } from "./respawnTimers.js";
import { REVEAL_OUT_S } from "./ui/railReveal.mjs";

/**
 * HEAT Stats' tags, when it is installed
 */
interface TagsService {
  tagsFor(name: string): string[] | undefined;
  colors: Record<string, string>;
  icons: Record<string, string>;
  slots: number;
}

interface Accessors {
  read(name: string): unknown;
  readonly connected: boolean;
}

const SHOW_IN_OPTIONS = [
  { value: "alive", label: "Alive", tooltip: "While you drive, aim or use an ability." },
  { value: "map", label: "Map", tooltip: "While the tactical map is open." },
  { value: "dead", label: "Death screen", tooltip: "From the fatal hit until the deploy screen." },
  { value: "deploy", label: "Deploy", tooltip: "On the deploy screen and during the spawn drop." },
];
const DEFAULT_SHOW_IN = ["alive", "dead", "deploy"];

// The game's own affiliation colours.
const ALLY_COLOR = "#7ABFDFFF";
const ENEMY_COLOR = "#FF6D46FF";
const COLOR_SWATCHES = ["#7ABFDFFF", "#FF6D46FF", "#78D098FF", "#FFD85CFF", "#0072B2FF", "#E69F00FF"];

/** A valid "#RRGGBB[AA]" as "#RRGGBB" (the overlay has no alpha), else the fallback's. */
function rgbHex(value: unknown, fallback: string): string {
  const ok = typeof value === "string" && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
  return (ok ? (value as string) : fallback).slice(0, 7);
}

/** One player's slim record as emitted by read_all.js `sb_warriors`. */
interface Warrior {
  name: string;
  team: number | null;
  role: string;
  vehicle_id: number | null;
  vehicle_disp: string | null;
  agent_icon: string | null;
  agent: string | null;
  is_dead: number;
  health_pct: number | null;
  respawning: number;
  has_bomb: number;
  place: number | null;
  is_bot: number;
  is_player: number;
  level: number | null;
  platoon_number: number;
  platoon_mate: number;
}

/** The part of a player in Accessors' `roster` read that `sb_warriors` leaves out, plus the keys to join the two. */
interface RosterPlayer {
  userName?: string | null;
  account?: { uniqueName?: string | null } | null;
  team?: number | null;
  score?: number | null;
  isDead?: boolean | null;
  respawnLeft?: number | null;
}

interface Scored {
  name: string;
  score: number;
}

interface RosterEntry extends Scored {
  team: number | null;
  dead: boolean;
  left: number;
}

interface Cell {
  tank: string | null;
  agent: string | null;
  /** Tag icons this player carries, resolved to data URIs and colours already. */
  marks: Array<{ icon: string; color: string }>;
  role: string;
  dead: boolean;
  /** Seconds until the respawn of a dead player, or null when the game gives no time. */
  respawnIn: number | null;
  health: number | null;
  name: string;
  /** Short name of the vehicle, or "" when it is not known. */
  callsign: string;
  isPlayer: boolean;
  hasBomb: boolean;
  isSelf: boolean;
  /** Squad group ID within the team; 0 = solo (no squad). */
  squad: number;
  /** In the squad of the local player. */
  squadMate: boolean;
  /** Top scorer on this cell's team. */
  leader: boolean;
}

interface ClassGroup {
  role: string;
  cells: Cell[];
}

/** Calibration-only cell: real Cell plus the state the fake battle drives. */
interface SimCell extends Cell {
  ally: boolean;
  hpTarget: number;
  respawnIn: number;
  score: number;
}

/** Vehicle id -> art slug, from the 1.3 hangar specs. The harvest from topPlayersModel adds ids the game adds later. */
const SLUG_SEED: Record<string, string> = {
  "1": "a01_chrysler_xm1_volcano",
  "2": "a13_chrysler_xm1_ares_90",
  "3": "a02_m1e1_120",
  "5": "a14_m60a1",
  "8": "g11_leopard2k_st",
  "13": "r02_t_72a",
  "24": "gb01_challenger",
  "25": "a10_m1_railgun",
  "26": "g06_leopard2fk_atgm",
  "34": "a07_hstv_l",
  "39": "a12_alvt",
  "40": "a03_m60a3",
  "41": "r01_t_62a",
  "42": "g01_leopard_1_a6_120",
  "53": "a08_m3_bradley",
  "56": "r08_object_287",
  "97": "a05_m551a1_sheridan",
  "98": "a17_m1150_abv",
  "99": "f05_amx_10_rc",
  "100": "g07_marder1a3",
  "101": "a20_m60a2",
  "103": "a09_losat",
};

/** Technical names whose art file has another name. In 1.3 the XM1 90 is `a13_xm1_90`. */
const SLUG_ART: Record<string, string> = {
  a13_xm1_90: "a13_chrysler_xm1_ares_90",
};

// Fallback resolver
const DISPLAY_SLUGS: Record<string, string> = {
  "M1E1": "a02_m1e1_120",
  "XM1V": "a01_chrysler_xm1_volcano",
  "XM1 90": "a13_chrysler_xm1_ares_90",
  "ALVT": "a12_alvt",
  "M60A1": "a14_m60a1",
  "M60A2": "a20_m60a2",
  "Leo 1A6A1": "g01_leopard_1_a6_120",
  "LEO 2KST": "g11_leopard2k_st",
  "LEO 2FK": "g06_leopard2fk_atgm",
  "AMX10 RC": "f05_amx_10_rc",
  "Obj. 287": "r08_object_287",
  "FV4030 X": "gb01_challenger",
  "HSTV-L": "a07_hstv_l",
  "M551A1": "a05_m551a1_sheridan",
  "M3E1": "a08_m3_bradley",
  "Marder 1A3": "g07_marder1a3",
  "T-72SH": "r02_t_72a",
  "M60A3E2": "a03_m60a3",
  "T-62AV": "r01_t_62a",
  "M1R": "a10_m1_railgun",
  "M1150 ABV": "a17_m1150_abv",
  "LOSAT": "a09_losat",
};

/**
 * 1.3 agent art: `frontmanIcon` lies in `/ui/assets/frontmen/pc_NNN/`, so its file name no longer names the agent.
 * The art folder and the agent id both map to the agent's file under assets/agents.
 */
const AGENT_BY_ART: Record<string, string> = {
  pc_000: "sommelier",
  pc_001: "kent",
  pc_002: "raketa",
  pc_003: "reaper",
  pc_004: "chopper",
  pc_005: "ember",
  pc_006: "hound",
  pc_007: "fuzzer",
  pc_008: "flair",
  pc_009: "twister",
  pc_010: "gambit",
  pc_011: "ray",
  pc_012: "anansi",
  pc_014: "blitz",
  pc_015: "udarnik",
};

/** Agent id from the loc key `frontmen.specs.frontmen.<id>.name` -> the agent's file under assets/agents. */
const AGENT_BY_ID: Record<string, string> = {
  "1": "ember",
  "2": "kent",
  "3": "chopper",
  "4": "anansi",
  "5": "reaper",
  "8": "raketa",
  "12": "udarnik",
  "15": "ray",
  "27": "blitz",
  "28": "hound",
  "29": "flair",
  "30": "fuzzer",
  "31": "gambit",
  "32": "sommelier",
  "33": "twister",
};

/** Callsigns are punctuated inconsistently across builds; the art is not. */
const displayKey = (name: string): string => name.toUpperCase().replace(/[\s._-]/g, "");

const DISPLAY_BY_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(DISPLAY_SLUGS).map(([name, slug]) => [displayKey(name), slug]),
);

const CALLSIGN_BY_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(DISPLAY_SLUGS).map(([name, slug]) => [slug, name.toUpperCase()]),
);

/** The callsign of an art file for the calibration. A vehicle outside the game's list gets it from its file name. */
const callsignOf = (slug: string | null): string =>
  slug ? (CALLSIGN_BY_SLUG[slug] ?? slug.replace(/^[a-z]+\d+_/, "").replaceAll("_", " ").toUpperCase()) : "";

const SIM_NAMES = [
  "VOLKOV", "HARLAN", "KESTREL", "DRAGO", "NOVAK",
  "RIVERA", "OKONKWO", "SVEN", "TAKEDA", "MERCER",
];
/** Ally / enemy role rosters for the calibration battle. */
const SIM_ROLES = ["marksman", "assault", "defender", "defender", "support"];

const LAYOUTS = [
  { value: "rail", label: "NEW", tooltip: "Slanted tiles with a large vehicle, its callsign and a wide health bar." },
  { value: "scoreboard", label: "OLD", tooltip: "Horizontal strip, like the game's own." },
  { value: "simplified", label: "Simplified", tooltip: "Class icons only, with HP as the fill." },
];
const DEFAULT_LAYOUT = "rail";

/** The stage starts the end animation later than the plugin, so the board stays a little longer than the animation. */
const END_S = REVEAL_OUT_S + 0.2;

/** The fake match of the calibration view. */
const SIM_MATCH_S = 20;
const SIM_PAUSE_S = 0.6;

/** The most cells of one team in one row. The rest of the team goes to the next row. */
const ROW_CELLS = 10;

const CLASS_ORDER = ["marksman", "assault", "defender", "support"];
const classRank = (role: string): number => {
  const i = CLASS_ORDER.indexOf(role);
  return i === -1 ? CLASS_ORDER.length : i;
};

export class HudScoreboardPlugin extends FusePlugin {
  static override requiresCalibration = true;
  static override calibrationStages = 1;

  private ctx!: FuseContext;
  private acc: Accessors | undefined;
  /** Undefined unless HEAT Stats is installed; the scoreboard never requires it. */
  private tags: TagsService | undefined;
  private ov: OverlayHandle | undefined;
  private lastJson = "";
  private slugMap: Record<string, string> = {};
  private knownTanks = new Set<string>();
  private knownAgents = new Set<string>();
  private sim: SimCell[] = [];
  private simEventIn = 0;
  private allyLeader: string | null = null;
  private enemyLeader: string | null = null;
  private readonly respawns = new RespawnTimers();
  private hostVisible = true;
  private lastVisible: boolean | null = null;
  private readonly phase = new MatchPhase();
  /** The last board of the match. The roster can be empty before the end animation is over. */
  private lastRoster: Record<string, unknown> | null = null;
  private simTime = 0;

  private rd(name: string): unknown {
    return this.acc ? this.acc.read(name) : undefined;
  }

  private readAssetBasenames(sub: string): Set<string> {
    try {
      const dir = this.ctx.assets.resolve(sub);
      const names = fs
        .readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith(".png"))
        .map((f) => f.slice(0, -4));
      return new Set(names);
    } catch {
      return new Set();
    }
  }

  private sections(): InspectorSection[] {
    return [
      {
        id: "hs.display",
        label: "Display",
        description: "Where the strip shows.",
        order: 9,
        controls: [
          {
            type: "buttons",
            id: "show_in",
            key: "show_in",
            mode: "multi",
            label: "Show in",
            options: SHOW_IN_OPTIONS,
          },
        ],
      },
      {
        id: "hs.layout",
        label: "Layout",
        order: 10,
        controls: [
          {
            type: "segmented",
            id: "layout",
            key: "layout",
            label: "Layout",
            options: LAYOUTS,
          },
          {
            type: "switch",
            id: "mirror_enemies",
            key: "mirror_enemies",
            label: "Mirror enemies",
            tooltip: "Reverse the enemy cluster so classes read outward-in, matching the game strip.",
          },
          {
            type: "switch",
            id: "show_names",
            key: "show_names",
            label: "Player names",
            tooltip: "Show player names. In the NEW layout, a name takes the place of the callsign.",
          },
        ],
      },
      {
        id: "hs.colors",
        label: "Team Colours",
        description: "Health bars, frames, flames and tabs follow these.",
        order: 11,
        controls: [
          {
            type: "color",
            id: "ally_color",
            key: "ally_color",
            label: "Allies",
            alpha: false,
            default: ALLY_COLOR,
            swatches: COLOR_SWATCHES,
            tooltip: "Double-click the swatch to reset to the game's colour.",
          },
          {
            type: "color",
            id: "enemy_color",
            key: "enemy_color",
            label: "Enemies",
            alpha: false,
            default: ENEMY_COLOR,
            swatches: COLOR_SWATCHES,
            tooltip: "Double-click the swatch to reset to the game's colour.",
          },
        ],
      },
    ];
  }

  setup(ctx: FuseContext): void {
    this.ctx = ctx;
    this.acc = ctx.services.get<Accessors>("accessors");
    this.tags = ctx.services.get<TagsService>("heat_stats.tags");

    ctx.config
      .defaults({
        vue_overlay_pos: null,
        vue_width: 1500,
        vue_height: 90,
        mirror_enemies: true,
        show_names: false,
        layout: DEFAULT_LAYOUT,
        vehicle_slugs: {},
        show_in: DEFAULT_SHOW_IN,
        ally_color: ALLY_COLOR,
        enemy_color: ENEMY_COLOR,
      })
      .load();

    // A config file can hold a layout that this version does not have. The control would then show no pick.
    if (!LAYOUTS.some((option) => option.value === ctx.config.get("layout", DEFAULT_LAYOUT))) {
      ctx.config.set("layout", DEFAULT_LAYOUT);
    }

    const saved = ctx.config.get<Record<string, string>>("vehicle_slugs", {});
    this.slugMap = { ...SLUG_SEED, ...(saved && typeof saved === "object" ? saved : {}) };

    this.knownTanks = this.readAssetBasenames("tanks");
    this.knownAgents = this.readAssetBasenames("agents");

    // One declaration for both surfaces: the App panel and the stage inspector.
    const sections = this.sections();
    ctx.config.schema(sections);

    const w = Number(ctx.config.get("vue_width", 1500)) || 1500;
    const h = Number(ctx.config.get("vue_height", 90)) || 90;
    this.ov = ctx.overlays.declare({
      id: "hudScoreboard",
      kind: "vue",
      asset: "HudScoreboard.vue",
      size: { w, h },
      positionConfigKey: "vue_overlay_pos",
    });
    this.ov.inspector.sections(sections);
  }

  override enterCalibrate(_stage = 1): void {
    // Fake battle so the strip is populated and lively while positioning.
    this.initSim();
  }
  override enterLocked(): void {
    this.sim = [];
    this.allyLeader = null;
    this.enemyLeader = null;
    this.respawns.reset();
    this.phase.reset();
    this.lastRoster = null;
    this.lastJson = "";
    this.lastVisible = null;
  }
  override setOverlayVisible(visible: boolean): void {
    this.hostVisible = visible;
    this.lastVisible = null;
    this.applyVisibility();
  }

  private sceneTags(): string[] {
    const tags = this.rd("scene_tags");
    return Array.isArray(tags) ? tags.map(String) : [];
  }

  /** Accessors' scene tags against the Show in pick. */
  private sceneShowsBoard(): boolean {
    const raw = this.ctx.config.get<unknown>("show_in", DEFAULT_SHOW_IN);
    const showIn = new Set(Array.isArray(raw) ? raw.map(String) : DEFAULT_SHOW_IN);
    return this.hostVisible && this.sceneTags().some((tag) => showIn.has(tag));
  }

  private updatePhase(dt: number): Phase {
    const animated = this.lastVisible === true && this.layout() === "rail";
    return this.phase.update(dt, {
      inMatch: this.sceneTags().includes("match"),
      visible: this.sceneShowsBoard(),
      endSeconds: animated ? END_S : 0,
    });
  }

  private applyVisibility(): void {
    if (this.ctx.state === "calibrate") return;
    const visible = this.sceneShowsBoard() || (this.hostVisible && this.phase.now === "after");
    if (visible === this.lastVisible) return;
    this.lastVisible = visible;
    this.ov?.setVisible(visible);
  }

  override tick(dt: number): void {
    this.ctx.config.checkReload();
    if (this.ctx.state === "calibrate") {
      this.pushSimFrame(dt);
      return;
    }
    if (this.ctx.state !== "locked") return;
    const phase = this.updatePhase(dt);
    this.applyVisibility();
    if (phase === "after") {
      this.pushData({ ...this.lastRoster, phase });
      return;
    }
    // Not in a battle (e.g. hangar - battle_hud not connected): hide the board so
    // the calibration placeholder doesn't linger until the first match runs.
    if (!this.acc || !this.acc.connected) {
      this.pushData({ inMatch: false, allies: [], enemies: [] });
      return;
    }
    this.harvestSlugs();
    this.pushRoster();
  }

  private harvestSlugs(): void {
    const fresh = this.rd("sb_vehicle_slugs") as Record<string, string> | undefined;
    if (!fresh || typeof fresh !== "object") return;
    let changed = false;
    for (const [id, tech] of Object.entries(fresh)) {
      const slug = tech ? (SLUG_ART[tech] ?? tech) : tech;
      if (slug && this.slugMap[id] !== slug) {
        this.slugMap[id] = slug;
        changed = true;
      }
    }
    if (changed) this.ctx.config.set("vehicle_slugs", { ...this.slugMap });
  }

  override teardown(): void {
    this.ov?.remove();
  }

  private pushRoster(): void {
    const warriors = this.rd("sb_warriors") as Warrior[] | undefined;
    if (!Array.isArray(warriors) || warriors.length === 0) {
      this.pushData({ inMatch: false, allies: [], enemies: [] });
      return;
    }

    const myTeam = this.resolveMyTeam(warriors);
    if (myTeam === null) {
      this.pushData({ inMatch: false, allies: [], enemies: [] });
      return;
    }
    const myName = String(this.rd("player_name") ?? "");

    const allies = warriors.filter((w) => w.team === myTeam);
    const enemies = warriors.filter((w) => w.team !== myTeam);

    const roster = this.rosterEntries();
    this.allyLeader = this.resolveLeader(roster.filter((p) => p.team === myTeam), this.allyLeader);
    this.enemyLeader = this.resolveLeader(roster.filter((p) => p.team !== myTeam), this.enemyLeader);
    const respawnIn = this.respawns.update(roster);
    const mySquad = (myName && allies.find((w) => w.name === myName)?.platoon_number) || 0;

    this.lastRoster = {
      inMatch: true,
      phase: this.phase.now,
      ...this.displayOptions(),
      allies: this.rosterRows(allies, myName, false, this.allyLeader, respawnIn, mySquad),
      enemies: this.rosterRows(enemies, myName, this.mirrorEnemies(), this.enemyLeader, respawnIn, 0),
    };
    this.pushData(this.lastRoster);
  }

  private layout(): string {
    return String(this.ctx.config.get("layout", DEFAULT_LAYOUT));
  }

  private displayOptions(): { layout: string; showNames: boolean } {
    return {
      layout: this.layout(),
      showNames: Boolean(this.ctx.config.get("show_names", false)),
    };
  }

  private mirrorEnemies(): boolean {
    return Boolean(this.ctx.config.get("mirror_enemies", true));
  }

  /**
   * The scores come from `roster` and not from `sb_ally_rows`, because Accessors before 5.1.2 gives 9 there for a
   * score of 9,558. The names follow the same rule as `sb_warriors`, so that a leader matches its cell.
   */
  private rosterEntries(): RosterEntry[] {
    const roster = this.rd("roster") as { players?: Array<RosterPlayer | null> } | undefined;
    if (!Array.isArray(roster?.players)) return [];
    return roster.players
      .filter((p): p is RosterPlayer => !!p)
      .map((p) => ({
        name: p.userName || p.account?.uniqueName || "",
        team: p.team ?? null,
        score: Number(p.score) || 0,
        dead: Boolean(p.isDead),
        left: Number(p.respawnLeft) || 0,
      }));
  }

  /** The top scorer of one team, or null before the first point. A tie keeps the current leader. */
  private resolveLeader(players: Scored[], current: string | null): string | null {
    const best = Math.max(0, ...players.map((p) => p.score));
    if (best === 0) return null;
    const leaders = players.filter((p) => p.score === best).map((p) => p.name);
    return current && leaders.includes(current) ? current : leaders[0]!;
  }

  private resolveMyTeam(warriors: Warrior[]): number | null {
    const mt = this.rd("sb_my_team");
    if (typeof mt === "number") return mt;
    const myName = this.rd("player_name");
    if (typeof myName === "string" && myName) {
      const me = warriors.find((w) => w.name === myName);
      if (me && me.team !== null) return me.team;
    }
    return null;
  }

  private squadOf(w: Warrior): number {
    return w.platoon_number > 0 ? w.platoon_number : 0;
  }

  /**
   * The marks HEAT Stats holds for a player*/
  private marksFor(name: string): Array<{ icon: string; color: string }> {
    const svc = this.tags;
    if (!svc || !name) return [];
    const held = svc.tagsFor(name);
    if (!held?.length) return [];
    return held
      .slice(0, svc.slots || 3)
      .map((id) => ({ icon: svc.icons[id] ?? "", color: svc.colors[id] ?? "" }))
      .filter((mark) => mark.icon);
  }

  /** The rows of one team, from top to bottom. The first classes go to the top row, also when `reverse` is on. */
  private teamRows(cells: Cell[], reverse: boolean): ClassGroup[][] {
    const sorted = [...cells].sort((a, b) => classRank(a.role) - classRank(b.role));
    const rows: ClassGroup[][] = [];
    for (let start = 0; start < sorted.length; start += ROW_CELLS) {
      const byRole = new Map<string, Cell[]>();
      for (const cell of sorted.slice(start, start + ROW_CELLS)) {
        byRole.set(cell.role, [...(byRole.get(cell.role) ?? []), cell]);
      }
      const row = [...byRole].map(([role, members]) => ({ role, cells: members }));
      rows.push(reverse ? row.reverse() : row);
    }
    return rows;
  }

  private rosterRows(
    team: Warrior[],
    myName: string,
    reverse: boolean,
    leader: string | null,
    respawnIn: Map<string, number>,
    mySquad: number,
  ): ClassGroup[][] {
    const byPlace = [...team].sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
    const cells = byPlace.map((w): Cell => {
      // First candidate that has art wins
      const harvested = w.vehicle_id != null ? this.slugMap[String(w.vehicle_id)] : undefined;
      const candidates = [
        harvested ? (SLUG_ART[harvested] ?? harvested) : undefined,
        w.vehicle_disp ? DISPLAY_BY_KEY[displayKey(w.vehicle_disp)] : undefined,
      ];
      const isSelf = !!myName && w.name === myName;
      return {
        tank: candidates.find((slug) => slug && this.knownTanks.has(slug)) ?? null,
        marks: this.marksFor(w.name),
        agent: this.agentArt(w),
        role: w.role,
        dead: w.is_dead === 1,
        respawnIn: (w.is_dead === 1 && respawnIn.get(w.name)) || null,
        health: w.health_pct,
        name: w.name,
        callsign: w.vehicle_disp?.toUpperCase() ?? "",
        isPlayer: w.is_player === 1,
        hasBomb: w.has_bomb === 1,
        isSelf,
        squad: this.squadOf(w),
        squadMate: !isSelf && mySquad > 0 && w.platoon_number === mySquad,
        leader: !!leader && w.name === leader,
      };
    });
    return this.teamRows(cells, reverse);
  }

  /** The agent's file under assets/agents: the icon's own name, else its 1.3 art folder, else the agent id. */
  private agentArt(w: Warrior): string | null {
    const folder = w.agent_icon ? /^(pc_\d{3})/.exec(w.agent_icon)?.[1] : undefined;
    const id = w.agent ? /frontmen\.(\d+)\./.exec(w.agent)?.[1] : undefined;
    const candidates = [w.agent_icon, folder ? AGENT_BY_ART[folder] : undefined, id ? AGENT_BY_ID[id] : undefined];
    return candidates.find((name): name is string => !!name && this.knownAgents.has(name)) ?? null;
  }

  private pick<T>(pool: T[], not?: T): T | undefined {
    const list = not === undefined ? pool : pool.filter((v) => v !== not);
    return list.length ? list[Math.floor(Math.random() * list.length)] : undefined;
  }

  /**
   * Marks for a calibration cell
   */
  private simMarks(index: number): Array<{ icon: string; color: string }> {
    const svc = this.tags;
    const ids = svc ? Object.keys(svc.icons ?? {}) : [];
    if (!ids.length) return [];
    const marks: Array<{ icon: string; color: string }> = [];
    for (let i = 0; i < index % 3; i++) {
      const id = ids[(index + i) % ids.length]!;
      marks.push({ icon: svc!.icons[id] ?? "", color: svc!.colors[id] ?? "" });
    }
    return marks.filter((mark) => mark.icon);
  }

  /** Seed the calibration roster: random art per cell so the strip reads as a real board. */
  private initSim(): void {
    const tanks = [...this.knownTanks];
    const agents = [...this.knownAgents];
    let n = 0;
    const mk = (role: string, ally: boolean, self: boolean, squad: number): SimCell => ({
      tank: this.pick(tanks) ?? null,
      agent: this.pick(agents) ?? null,
      marks: this.simMarks(n),
      role,
      dead: false,
      health: 100,
      name: SIM_NAMES[n % SIM_NAMES.length] ?? role,
      callsign: "",
      isPlayer: true,
      hasBomb: false,
      isSelf: self,
      squad,
      squadMate: ally && !self && squad === 1,
      leader: false,
      ally,
      hpTarget: 100,
      respawnIn: 0,
      score: 0,
    });
    this.sim = [];
    for (const role of SIM_ROLES) {
      this.sim.push(mk(role, true, n === 0, n < 2 ? 1 : 0));
      n++;
    }
    for (const role of SIM_ROLES) {
      this.sim.push(mk(role, false, false, n === 6 || n === 7 ? 2 : 0));
      n++;
    }
    this.simEventIn = 1;
    this.simTime = 0;
    this.allyLeader = null;
    this.enemyLeader = null;
  }

  /** The Rail layout repeats a short fake match, so that calibration shows its start and end animations. */
  private simPhase(dt: number): Phase {
    if (this.layout() !== "rail") {
      this.simTime = 0;
      return "live";
    }
    this.simTime += dt;
    if (this.simTime >= SIM_MATCH_S + END_S) {
      this.initSim();
      this.simTime = -SIM_PAUSE_S;
    }
    if (this.simTime < 0) return "before";
    return this.simTime < SIM_MATCH_S ? "live" : "after";
  }

  /**
   Fake sim
   */
  private pushSimFrame(dt: number): void {
    if (!this.sim.length) this.initSim();
    const phase = this.simPhase(dt);
    const tanks = [...this.knownTanks];

    for (const c of this.sim) {
      if (c.dead) {
        c.respawnIn -= dt;
        if (c.respawnIn <= 0) {
          c.dead = false;
          c.tank = this.pick(tanks, c.tank ?? undefined) ?? c.tank;
          c.health = 100;
          c.hpTarget = 100;
        }
        continue;
      }
      const hp = c.health ?? 100;
      const delta = c.hpTarget - hp;
      if (Math.abs(delta) > 0.5) c.health = hp + Math.sign(delta) * Math.min(Math.abs(delta), 70 * dt);
      else c.health = c.hpTarget;
    }

    this.simEventIn -= dt;
    if (this.simEventIn <= 0) {
      this.simEventIn = 0.5 + Math.random() * 1.1;
      const hits = 1 + (Math.random() < 0.4 ? 1 : 0);
      for (let i = 0; i < hits; i++) {
        const c = this.pick(this.sim.filter((s) => !s.dead));
        if (!c) break;
        const roll = Math.random();
        const hp = c.health ?? 100;
        if (roll < 0.3 || hp <= 22) {
          c.dead = true;
          c.health = 0;
          c.hpTarget = 0;
          c.respawnIn = 3 + Math.random() * 2.5;
          // Whoever landed the kill: credit a random teammate of the victim's foe.
          const killer = this.pick(this.sim.filter((s) => s.ally !== c.ally && !s.dead));
          if (killer) killer.score += 100 + Math.floor(Math.random() * 60);
        } else if (roll < 0.88) {
          c.hpTarget = Math.max(4, hp - (28 + Math.random() * 45));
          const dealer = this.pick(this.sim.filter((s) => s.ally !== c.ally && !s.dead));
          if (dealer) dealer.score += 15 + Math.floor(Math.random() * 40);
        } else {
          c.hpTarget = Math.min(100, hp + (12 + Math.random() * 28));
          c.score += 10 + Math.floor(Math.random() * 20);
        }
      }
    }

    const allies = this.sim.filter((c) => c.ally);
    const enemies = this.sim.filter((c) => !c.ally);
    this.allyLeader = this.resolveLeader(allies, this.allyLeader);
    this.enemyLeader = this.resolveLeader(enemies, this.enemyLeader);

    this.pushData({
      inMatch: true,
      phase,
      ...this.displayOptions(),
      allies: this.simRows(allies, false, this.allyLeader),
      enemies: this.simRows(enemies, this.mirrorEnemies(), this.enemyLeader),
    });
  }

  private simRows(team: SimCell[], reverse: boolean, leader: string | null): ClassGroup[][] {
    const cells = team.map(({ ally: _a, hpTarget: _h, score: _s, ...cell }) => ({
      ...cell,
      callsign: callsignOf(cell.tank),
      respawnIn: cell.dead ? Math.ceil(cell.respawnIn) : null,
      health: cell.health == null ? null : Math.round(cell.health),
      leader: !!leader && cell.name === leader,
    }));
    return this.teamRows(cells, reverse);
  }

  private pushData(payload: Record<string, unknown>): void {
    if (!this.ov) return;
    const board = {
      ...payload,
      allyColor: rgbHex(this.ctx.config.get("ally_color", ALLY_COLOR), ALLY_COLOR),
      enemyColor: rgbHex(this.ctx.config.get("enemy_color", ENEMY_COLOR), ENEMY_COLOR),
    };
    const json = JSON.stringify(board);
    if (json === this.lastJson) return;
    this.lastJson = json;
    this.ov.setJson("board", board);
  }
}
