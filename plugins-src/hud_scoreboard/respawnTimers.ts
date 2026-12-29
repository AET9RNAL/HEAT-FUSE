export interface RespawnState {
  name: string;
  dead: boolean;
  /** `respawnLeft` of the game's roster model. */
  left: number;
}

/** A count of respawns can fall once in a death. Only a time falls again. */
const FALLS_OF_A_TIME = 2;

/**
 * The seconds until each dead player respawns.
 *
 * The game's own UI never reads `respawnLeft`, and the name can also mean the number of respawns a player has left. A
 * value counts as a time only after it falls twice in one death, so that a cell never shows a count as a countdown.
 */
export class RespawnTimers {
  private seen = new Map<string, { left: number; falls: number }>();

  /** Takes one read of the roster. Gives whole seconds by player name, only for the players with a proven time. */
  update(players: RespawnState[]): Map<string, number> {
    const next = new Map<string, { left: number; falls: number }>();
    const seconds = new Map<string, number>();
    for (const { name, dead, left } of players) {
      if (!name || !dead || !(left > 0)) continue;
      const prev = this.seen.get(name);
      const falls = prev ? prev.falls + (left < prev.left ? 1 : 0) : 0;
      next.set(name, { left, falls });
      if (falls >= FALLS_OF_A_TIME) seconds.set(name, Math.ceil(left));
    }
    this.seen = next;
    return seconds;
  }

  reset(): void {
    this.seen.clear();
  }
}
