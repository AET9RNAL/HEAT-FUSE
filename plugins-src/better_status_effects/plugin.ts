import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FusePlugin, type FuseContext, type InspectorSection } from "@fuse/plugin-sdk";

const DEFAULT_CDP_PORT = 17503;
const PAGE = "markers/index.html";
const CHECK_SECONDS = 1;

const DEFAULT_POSITION = "below";
const SECTIONS: InspectorSection[] = [
  {
    id: "bse.layout",
    label: "Layout",
    order: 10,
    controls: [
      {
        type: "segmented",
        id: "position",
        key: "position",
        label: "Position",
        tooltip: "Where the effects show, relative to the health bar of the vehicle.",
        options: [
          { value: "below", label: "Below", tooltip: "Under the health bar." },
          { value: "above", label: "Above", tooltip: "Between the health bar and the vehicle name. Shows a maximum of four effects." },
          { value: "right", label: "Right", tooltip: "To the right of the health bar." },
        ],
      },
    ],
  },
];

interface GameConfigService {
  readonly port?: number;
}

const isPort = (n: number): boolean => Number.isInteger(n) && n >= 1024 && n <= 65535;

function cdpPort(ctx: FuseContext): number {
  const served = Number(ctx.services.get<GameConfigService>("game_config")?.port);
  if (isPort(served)) return served;
  const env = Number(process.env.FUSE_CDP_PORT);
  return isPort(env) ? env : DEFAULT_CDP_PORT;
}

/** One CDP WebSocket to the markers page, which the game opens for each battle. */
class MarkersPage {
  private ws: WebSocket | null = null;
  private msgId = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; timer: NodeJS.Timeout }>();

  /** The port is read per call: the App can change it while FUSE runs. */
  constructor(private port: () => number) {}

  async connect(): Promise<boolean> {
    if (this.ws) return true;
    const url = await this.discover();
    return url ? this.open(url) : false;
  }

  private async discover(): Promise<string | null> {
    try {
      const resp = await fetch(`http://localhost:${this.port()}/json`, { signal: AbortSignal.timeout(2000) });
      const targets = (await resp.json()) as Array<Record<string, unknown>>;
      if (!Array.isArray(targets)) return null;
      const page = targets.find((t) => t.type === "page" && String(t.url ?? "").includes(PAGE));
      return (page?.webSocketDebuggerUrl as string | undefined) ?? null;
    } catch {
      return null; // the game is closed
    }
  }

  private open(url: string): Promise<boolean> {
    return new Promise((resolve) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        resolve(false);
        return;
      }
      const timer = setTimeout(() => {
        ws.close();
        resolve(false);
      }, 5000);
      ws.onopen = () => {
        clearTimeout(timer);
        this.ws = ws;
        resolve(true);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      ws.onclose = () => {
        if (this.ws === ws) this.drop();
      };
      ws.onmessage = (ev) => this.onMessage(String(ev.data));
    });
  }

  private drop(): void {
    this.ws = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    this.pending.clear();
  }

  private onMessage(text: string): void {
    let msg: { id?: number; result?: { result?: { value?: unknown } } };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    const p = typeof msg.id === "number" ? this.pending.get(msg.id) : undefined;
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.id!);
    p.resolve(msg.result?.result?.value ?? null);
  }

  /** The value of the expression, or null when the page is gone, the script fails, or no answer comes. */
  evaluate(expression: string, timeoutMs = 3000): Promise<unknown> {
    const ws = this.ws;
    if (!ws) return Promise.resolve(null);
    const id = ++this.msgId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    });
  }
}

export class BetterStatusEffectsPlugin extends FusePlugin {
  static override requiresCalibration = false;

  private ctx!: FuseContext;
  private page!: MarkersPage;
  private script = "";
  private css = "";
  private sig = "";
  private sinceCheck = 0;
  private busy = false;
  private lastProblem = "";

  setup(ctx: FuseContext): void {
    this.ctx = ctx;
    this.page = new MarkersPage(() => cdpPort(ctx));
    const read = (name: string): string => fs.readFileSync(path.join(ctx.packageRoot, "js", name), "utf-8");
    this.script = read("status_strip.js");
    this.css = read("status_strip.css");
    // The signature covers both files, so a plugin update replaces a strip that is already in the page.
    this.sig = createHash("sha256").update(this.script).update(this.css).digest("hex").slice(0, 16);

    ctx.config.defaults({ position: DEFAULT_POSITION }).load();
    ctx.config.schema(SECTIONS);
    ctx.config.watch("position", () => (this.sinceCheck = CHECK_SECONDS));
  }

  private position(): string {
    return String(this.ctx.config.get("position", DEFAULT_POSITION));
  }

  override tick(dt: number): void {
    this.sinceCheck += dt;
    if (this.sinceCheck < CHECK_SECONDS || this.busy) return;
    this.sinceCheck = 0;
    this.busy = true;
    this.apply()
      .catch((e) => this.report(String(e)))
      .finally(() => (this.busy = false));
  }

  private async apply(): Promise<void> {
    if (!(await this.page.connect())) return;
    const position = this.position();
    const keep = `window.__fuseBse.keep(${JSON.stringify(this.sig)}, ${JSON.stringify(position)})`;
    if ((await this.page.evaluate(`!!window.__fuseBse && ${keep}`)) === true) return;
    const cfg = JSON.stringify({ css: this.css, sig: this.sig, position });
    const result = String(await this.page.evaluate(`window.__fuseBseCfg = ${cfg};\n${this.script}`));
    if (result.startsWith("installed")) {
      this.lastProblem = "";
      this.ctx.logger.info(`Status strip ${result}`);
    } else this.report(`install returned '${result}'`);
  }

  private report(problem: string): void {
    if (problem === this.lastProblem) return;
    this.lastProblem = problem;
    this.ctx.logger.warning(`Status strip: ${problem}`);
  }

  /** The game drops a message that a socket close follows at once, so the socket stays open until the process ends. */
  override teardown(): void {
    void this.page.evaluate("window.__fuseBse && window.__fuseBse.dispose()");
  }
}
