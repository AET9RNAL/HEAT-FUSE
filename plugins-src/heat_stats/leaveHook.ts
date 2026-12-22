/**
 * Tells the recorder when the player leaves or quits a battle from the game's battle menu.
 * Only this action marks a battle as abandoned. A battle page that closes for any other reason, such as a crash
 * or a lost connection, can still resume after a rejoin, so the recorder parks that battle.
 */
import fs from "node:fs";
import path from "node:path";
import type { FuseContext } from "@fuse/plugin-sdk";
import type { LeaveEvent, LeaveKind } from "./session.js";
import { PageCdp, cdpPort, hash } from "./tags.js";

const BINDING = "__fuseHsLeave";
const KINDS: ReadonlySet<string> = new Set<LeaveKind>(["leave", "quit_battle", "quit_game"]);

function parseLeave(raw: unknown): LeaveEvent | null {
  const ev = (raw ?? {}) as Record<string, unknown>;
  if (typeof ev.kind !== "string" || !KINDS.has(ev.kind)) return null;
  return {
    kind: ev.kind as LeaveKind,
    penalty: typeof ev.penalty === "boolean" ? ev.penalty : null,
    at: typeof ev.at === "number" && Number.isFinite(ev.at) ? ev.at : Date.now(),
  };
}

export class LeaveHook {
  private page: PageCdp;
  private script = "";
  private sig = "";
  private sinceCheck = 0;
  private busy = false;
  /** The page socket the binding was added on. */
  private boundOn = -1;
  /** The binding and the queue both carry each event. */
  private lastKey = "";

  constructor(
    private ctx: FuseContext,
    private onLeave: (ev: LeaveEvent) => void,
  ) {
    this.page = new PageCdp(() => cdpPort(ctx), "battle_app/index.html", (method, params) => {
      if (method === "Runtime.bindingCalled" && params.name === BINDING) this.receive(params.payload);
    });
  }

  setup(): void {
    this.script = fs.readFileSync(path.join(this.ctx.packageRoot, "js", "leave_hook.js"), "utf-8");
    this.sig = hash(this.script);
  }

  /** Called from the plugin's tick. The battle page exists only in a battle. */
  async pump(dt: number): Promise<void> {
    this.sinceCheck += dt;
    if (this.sinceCheck < 1 || this.busy || !this.script) return;
    this.sinceCheck = 0;
    this.busy = true;
    try {
      if (!(await this.page.ensure())) return;
      if (this.boundOn !== this.page.connection) {
        // A binding belongs to one socket, and each battle opens a new page.
        if (!(await this.page.call("Runtime.addBinding", { name: BINDING }))) return;
        this.boundOn = this.page.connection;
      }
      const alive = await this.page.evaluate(
        `window.__fuseLeave && window.__fuseLeave.sig === ${JSON.stringify(this.sig)} ? 'ok' : 'missing'`,
      );
      if (alive !== "ok") await this.install();
      else await this.drain();
    } catch (e) {
      this.ctx.logger.warning(`heat_stats: leave hook: ${String(e)}`);
    } finally {
      this.busy = false;
    }
  }

  private async install(): Promise<void> {
    const cfg = JSON.stringify({ sig: this.sig, binding: BINDING });
    const res = String((await this.page.evaluate(`window.__fuseLeaveCfg = ${cfg};\n${this.script}`)) ?? "null");
    if (res.startsWith("installed")) this.ctx.logger.info(`heat_stats: leave hook ${res}`);
    // The battle page loads its React tree after the socket opens, so "no controller" repeats until it is ready.
    else if (res !== "no controller" && res !== "null") this.ctx.logger.warning(`heat_stats: leave hook install returned '${res}'`);
  }

  private async drain(): Promise<void> {
    const raw = await this.page.evaluate("JSON.stringify(window.__fuseLeave.take())");
    let events: unknown[] = [];
    try {
      events = JSON.parse(String(raw ?? "[]")) as unknown[];
    } catch {
      return;
    }
    if (!Array.isArray(events)) return;
    for (const ev of events) this.deliver(parseLeave(ev));
  }

  private receive(payload: unknown): void {
    try {
      this.deliver(parseLeave(JSON.parse(String(payload))));
    } catch {
      this.ctx.logger.warning(`heat_stats: leave hook sent an unreadable event`);
    }
  }

  private deliver(ev: LeaveEvent | null): void {
    if (!ev) return;
    const key = `${ev.kind}:${ev.at}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.ctx.logger.info(`heat_stats: battle menu ${ev.kind} (penalty ${String(ev.penalty)})`);
    this.onLeave(ev);
  }

  teardown(): void {
    void this.page.evaluate("window.__fuseLeave ? (window.__fuseLeave.dispose(), 'removed') : 'absent'");
    this.page.close();
    this.boundOn = -1;
  }
}
