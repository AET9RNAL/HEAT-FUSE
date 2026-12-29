import { FusePlugin, type FuseContext, type InspectorSection, type OverlayHandle } from "@fuse/plugin-sdk";
import { HUD } from "../_shared/hudSelectors.js";

interface Accessors {
  read(name: string): unknown;
  readonly connected: boolean;
  injectStylesheet(css: string | null, styleId?: string): void;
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
const CONTROL_MODES = new Set(["control"]);
const NATIVE_STYLE_ID = "__fuse_mph__";
const HIDE_NATIVE_CSS =
  `${HUD.BATTLE_TIMER}, ${HUD.SCORE_BARS}, ${HUD.OBJECTIVE_PROGRESS}, [class*="SegmentedScore_scores"] { display: none !important; }`;

/** Seconds. `left` is null when the game reports an overtime without its time. */
interface Overtime {
  left: number | null;
  total: number;
}

/** Rounds won per team in the preview, in the order a match can go. */
const PREVIEW_ROUNDS: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [1, 1]];
const PREVIEW_ROUND_S = 9;

/** Every state of the match clock, `forS` seconds each, counting down from `from`. */
const PREVIEW_CLOCK: readonly { from: number; forS: number; overtime?: number }[] = [
  { from: 905, forS: 4 },
  { from: 303, forS: 9 },
  { from: 62, forS: 8 },
  { from: 392, forS: 14, overtime: 12 },
];
const PREVIEW_CLOCK_S = PREVIEW_CLOCK.reduce((sum, stage) => sum + stage.forS, 0);

function previewClock(t: number): { seconds: number; overtime: Overtime | null } {
  let at = t % PREVIEW_CLOCK_S;
  for (const stage of PREVIEW_CLOCK) {
    if (at < stage.forS) {
      const passed = Math.floor(at);
      const total = stage.overtime;
      return {
        seconds: stage.from - passed,
        overtime: total ? { left: Math.max(0, total - passed), total } : null,
      };
    }
    at -= stage.forS;
  }
  return { seconds: 0, overtime: null };
}

export class MatchProgressOverhaulPlugin extends FusePlugin {
  static override requiresCalibration = true;
  static override calibrationStages = 1;

  private ctx!: FuseContext;
  private acc: Accessors | undefined;
  private ov: OverlayHandle | undefined;
  private lastJson = "";
  private lastConnected = false;
  private nativeHidden = false;
  private hostVisible = true;
  private lastVisible: boolean | null = null;
  // Fill-rate tracking for prediction (P3): EMA of d(fill)/dt per team.
  private lastT = 0;
  // Calibration animation
  // `g` is a free-running clock for the lead-gap wave: unlike `t` it never
  // resets on phase change, so the gap keeps sweeping across up/down turnarounds.
  private calibAnim: { t: number; g: number; phase: "up" | "down" } | null = null;
  private lastAllyFill = 0;
  private lastEnemyFill = 0;
  private desiredHeld: number | null = null;
  private allyRate = 0;
  private enemyRate = 0;

  private rd(name: string): unknown {
    return this.acc ? this.acc.read(name) : undefined;
  }
  private num(name: string): number | null {
    const v = this.rd(name);
    return typeof v === "number" ? v : null;
  }

  private sections(): InspectorSection[] {
    return [
      {
        id: "mpo.display",
        label: "Display",
        description: "Where the score bars show.",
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
        id: "mpo.enhancements",
        label: "Enhancements",
        order: 10,
        controls: [
          {
            type: "switch",
            id: "enhanced",
            key: "enhanced",
            label: "Lead cues",
            tooltip: "Lead and proximity cues on the score bars.",
          },
          {
            type: "switch",
            id: "flames",
            key: "flames",
            label: "Flames VFX",
            tooltip: "Set the leading team's bar alight once the score gap becomes decisive.",
          },
        ],
      },
      {
        id: "mpo.colors",
        label: "Team Colours",
        description: "Bars, glows, flames, scores and the lead track follow these.",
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
      {
        id: "mpo.native",
        label: "Native HUD",
        order: 12,
        controls: [
          {
            type: "switch",
            id: "hide_native",
            key: "hide_native",
            label: "Hide native",
            tooltip: "Hide the game's own match timer and score bars.",
          },
        ],
      },
    ];
  }

  setup(ctx: FuseContext): void {
    this.ctx = ctx;
    this.acc = ctx.services.get<Accessors>("accessors");

    ctx.config
      .defaults({
        vue_overlay_pos: null,
        vue_width: 1100,
        vue_height: 100,
        hide_native: true,
        enhanced: true,
        flames: true,
        show_in: DEFAULT_SHOW_IN,
        ally_color: ALLY_COLOR,
        enemy_color: ENEMY_COLOR,
      })
      .load();
    // One declaration for both surfaces: the App panel and the stage inspector.
    const sections = this.sections();
    ctx.config.schema(sections);

    const w = Number(ctx.config.get("vue_width", 1100)) || 1100;
    const h = Number(ctx.config.get("vue_height", 100)) || 100;
    this.ov = ctx.overlays.declare({
      id: "matchProgress",
      kind: "vue",
      asset: "MatchProgressOverhaul.vue",
      size: { w, h },
      positionConfigKey: "vue_overlay_pos",
    });
    this.ov.inspector.sections(sections);
  }

  override enterCalibrate(_stage = 1): void {
    this.calibAnim = { t: 0, g: 0, phase: "up" };
    this.lastJson = "";
  }
  override enterLocked(): void {
    this.calibAnim = null;
    this.lastJson = "";
    this.lastVisible = null;
    this.resetRates();
  }

  /** Accessors' scene tags against the Show in pick. */
  private applyVisibility(): void {
    if (this.ctx.state === "calibrate") return;
    const raw = this.ctx.config.get<unknown>("show_in", DEFAULT_SHOW_IN);
    const showIn = new Set(Array.isArray(raw) ? raw.map(String) : DEFAULT_SHOW_IN);
    const tags = this.rd("scene_tags");
    const visible = this.hostVisible && Array.isArray(tags) && tags.some((tag) => showIn.has(String(tag)));
    if (visible === this.lastVisible) return;
    this.lastVisible = visible;
    this.ov?.setVisible(visible);
  }

  private resetRates(): void {
    this.lastT = 0;
    this.allyRate = 0;
    this.enemyRate = 0;
  }

  /** EMA of d(fill)/dt per team; guards against stale/huge gaps (reconnects). */
  private updateRates(allyFill: number, enemyFill: number): void {
    const now = Date.now() / 1000;
    const dt = this.lastT > 0 ? now - this.lastT : 0;
    if (dt > 0.02 && dt < 5) {
      const a = 0.1;
      this.allyRate = a * ((allyFill - this.lastAllyFill) / dt) + (1 - a) * this.allyRate;
      this.enemyRate = a * ((enemyFill - this.lastEnemyFill) / dt) + (1 - a) * this.enemyRate;
    } else if (dt >= 5) {
      this.allyRate = 0;
      this.enemyRate = 0;
    }
    this.lastT = now;
    this.lastAllyFill = allyFill;
    this.lastEnemyFill = enemyFill;
  }
  override setOverlayVisible(visible: boolean): void {
    this.hostVisible = visible;
    this.lastVisible = null;
    this.applyVisibility();
  }

  override tick(_dt: number): void {
    this.ctx.config.checkReload();
    if (!this.acc) return;
    this.applyVisibility();

    const connected = this.acc.connected;
    if (connected && !this.lastConnected) this.nativeHidden = false;
    this.lastConnected = connected;
    this.applyNativeHide();

    if (this.ctx.state === "calibrate") {
      this.pushCalibrationFrame(_dt);
      return;
    }
    if (this.ctx.state !== "locked" || !connected) return;
    this.pushMatch();
  }

  /** Animated calibration */
  private pushCalibrationFrame(dt: number): void {
    const a = this.calibAnim;
    if (!a) return;
    a.t += dt;
    a.g += dt;
    const UP_DUR = 15;
    const DOWN_DUR = 10;
    let frac: number;
    if (a.phase === "up") {
      frac = Math.min(a.t / UP_DUR, 1);
      if (a.t >= UP_DUR) { a.phase = "down"; a.t = 0; }
    } else {
      frac = Math.max(1 - a.t / DOWN_DUR, 0);
      if (a.t >= DOWN_DUR) { a.phase = "up"; a.t = 0; }
    }
    const { seconds, overtime } = previewClock(a.g);
    // The game starts overtime when a team is at 99% and the base is contested.
    if (overtime) frac = 0.99;

    // Sweep the lead gap across everything the overlay reacts to: under the
    // flame threshold (nothing burns), through the ramp, and past full blaze -
    // in both directions, so each side's flames are exercised. GAP_AMP must stay
    // above the overlay's FLAME_FULL_GAP or calibration never shows a full fire.
    const GAP_AMP = 0.62;
    const GAP_RATE = 0.8; // rad/s -> ~7.9s per full swing
    const gap = Math.sin(a.g * GAP_RATE) * GAP_AMP;
    // The leader sits at `frac` and the trailer is held below it, so the gap is
    // never squashed by clamping at the top of the sweep (where NEAR also fires).
    const lead0 = frac;
    const trail = Math.max(0, frac - Math.abs(gap));
    const allyFill = gap >= 0 ? lead0 : trail;
    const enemyFill = gap >= 0 ? trail : lead0;
    const [allyRounds, enemyRounds] = PREVIEW_ROUNDS[Math.floor(a.g / PREVIEW_ROUND_S) % PREVIEW_ROUNDS.length]!;

    const rawLead = allyFill - enemyFill;
    const lead = Math.sign(rawLead) * Math.pow(Math.min(1, Math.abs(rawLead)), 0.6);
    const leader = rawLead > 0.02 ? "ally" : rawLead < -0.02 ? "enemy" : "tie";
    const NEAR = 0.9;
    this.pushData({
      inMatch: true,
      isControl: true,
      enhanced: Boolean(this.ctx.config.get("enhanced", true)),
      flames: Boolean(this.ctx.config.get("flames", true)),
      flameFadeIn: Number(this.ctx.config.get("flame_fade_in", 600)),
      flameFadeOut: Number(this.ctx.config.get("flame_fade_out", 400)),
      ally: `${Math.round(allyFill * 100)}%`,
      enemy: `${Math.round(enemyFill * 100)}%`,
      allyFill,
      enemyFill,
      rounds: { ally: allyRounds, enemy: enemyRounds, target: 2 },
      lead,
      leader,
      allyNear: allyFill >= NEAR,
      enemyNear: enemyFill >= NEAR,
      allyProj: allyFill,
      enemyProj: enemyFill,
      projWinner: leader,
      allyEta: -1,
      enemyEta: -1,
      seconds,
      leads: 0,
      overtime,
    });
  }

  private applyNativeHide(): void {
    const acc = this.acc;
    if (!acc) return;
    if (!acc.connected) {
      this.nativeHidden = false;
      return;
    }
    const want = Boolean(this.ctx.config.get("hide_native", true));
    if (want === this.nativeHidden) return;
    acc.injectStylesheet(want ? HIDE_NATIVE_CSS : "", NATIVE_STYLE_ID);
    this.nativeHidden = want;
  }

  override teardown(): void {
    this.calibAnim = null;
    this.ov?.remove();
    try {
      if (this.acc?.connected) this.acc.injectStylesheet("", NATIVE_STYLE_ID);
    } catch {
      /* ignore */
    }
  }

  /** `left` stays at 0 while the base is still contested after the overtime runs out. */
  private readOvertime(): Overtime | null {
    if (this.num("overtime_active") !== 1 && this.num("obj_overtime") !== 1) return null;
    const passed = this.num("overtime_progress");
    const total = this.num("overtime_total");
    if (passed == null || !total || total <= 0) return { left: null, total: 0 };
    return { left: Math.max(0, Math.ceil(total - passed)), total };
  }

  private frac(score: number | null, desired: number | null): number {
    if (score == null || !desired || desired <= 0) return 0;
    return Math.max(0, Math.min(1, score / desired));
  }

  private pushMatch(): void {
    const battleState = this.num("battle_state");
    const ally = this.num("ally_score");
    const enemy = this.num("enemy_score");
    if (battleState !== 8 || ally == null || enemy == null) {
      this.pushData({ inMatch: false });
      // Out of the match, so the next one works out its own target.
      this.desiredHeld = null;
      return;
    }

    const mode = String(this.rd("game_mode") ?? "").toLowerCase();
    const isControl = CONTROL_MODES.has(mode) || this.num("obj_active") === 1;

    let allyText: string;
    let enemyText: string;
    let allyFill: number;
    let enemyFill: number;
    let rounds: { ally: number; enemy: number; target: number | null } | null = null;

    if (isControl) {
      const oa = this.num("obj_ally_prc") ?? Math.round(ally);
      const oe = this.num("obj_enemy_prc") ?? Math.round(enemy);
      allyText = `${oa}%`;
      enemyText = `${oe}%`;
      allyFill = oa / 100;
      enemyFill = oe / 100;
      rounds = { ally: Math.round(ally), enemy: Math.round(enemy), target: this.num("desired_score") };
    } else {
      const reported = this.num("desired_score");
      if (reported && reported > 0) this.desiredHeld = reported;
      const desired = reported && reported > 0 ? reported : this.desiredHeld;
      allyText = `${Math.round(ally)}`;
      enemyText = `${Math.round(enemy)}`;
      allyFill = this.frac(ally, desired);
      enemyFill = this.frac(enemy, desired);
    }

    const rawLead = allyFill - enemyFill; // -1..1, +ve = ally ahead
    const lead = Math.sign(rawLead) * Math.pow(Math.min(1, Math.abs(rawLead)), 0.6);
    const leader = rawLead > 0.02 ? "ally" : rawLead < -0.02 ? "enemy" : "tie";
    const NEAR = 0.9;

    // ── P3 prediction ──
    // Extrapolate each team's fill to the threshold at its current rate; the ETA
    // is only meaningful if reachable within the remaining match time. The
    // projected winner is whoever hits first, else the current leader at timeout.
    this.updateRates(allyFill, enemyFill);
    const eta = (fill: number, rate: number): number => {
      const r = Math.max(0, rate);
      if (fill >= 1 || r < 3e-3) return -1;
      return Math.round((1 - fill) / r);
    };
    const allyEta = eta(allyFill, this.allyRate);
    const enemyEta = eta(enemyFill, this.enemyRate);
    let projWinner: "ally" | "enemy" | "tie" = leader;
    if (allyEta >= 0 && (enemyEta < 0 || allyEta < enemyEta)) projWinner = "ally";
    else if (enemyEta >= 0 && (allyEta < 0 || enemyEta < allyEta)) projWinner = "enemy";

    // Pace ghost
    const PROJECT_S = 8;
    const allyProj = Math.min(1, allyFill + Math.max(0, this.allyRate) * PROJECT_S);
    const enemyProj = Math.min(1, enemyFill + Math.max(0, this.enemyRate) * PROJECT_S);

    this.pushData({
      inMatch: true,
      isControl,
      enhanced: Boolean(this.ctx.config.get("enhanced", true)),
      flames: Boolean(this.ctx.config.get("flames", true)),
      ally: allyText,
      enemy: enemyText,
      allyFill,
      enemyFill,
      rounds,
      lead,
      leader,
      allyNear: allyFill >= NEAR,
      enemyNear: enemyFill >= NEAR,
      allyProj,
      enemyProj,
      projWinner,
      allyEta,
      enemyEta,
      seconds: this.num("battle_countdown"),
      leads: this.num("team_leads") ?? 0,
      overtime: this.readOvertime(),
    });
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
