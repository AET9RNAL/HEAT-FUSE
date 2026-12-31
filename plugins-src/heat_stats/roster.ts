/** Both teams of a battle, from the postmatch panel or from the live scoreboard. */

import type { Num } from "./session.js";

type Row = Record<string, unknown>;

export interface RosterRow {
  /**
   * The account id. `playerId` is only the battle slot (it reads 6 for any player in that slot),
   * so anything that follows a player across battles, tags included, joins on this.
   */
  pid: string | null;
  /** The game gives bots a platform of their own. This flag says not to trust it. */
  bot: 0 | 1;
  name: string | null;
  role: string | null;
  tank: string | null;
  agent: string | null;
  /**
   * The game's numeric Platform enum (0=Steam, 1=SteamDeck, 2=Wgc, 3=Xbox, 4=Psn, 5=Unknown).
   * Stored as the number and resolved for display, so a new enum value needs no migration.
   */
  platform: Num;
  /** Rank, and the tactical model's `level`. That is not the vehicle level: it reads 1 for a level-50 tank. */
  place: Num;
  level: Num;
  score: Num;
  damage: Num;
  kills: Num;
  deaths: Num;
  assists: Num;
  confirms: Num;
  denies: Num;
}

export interface Roster {
  ally: RosterRow[];
  enemy: RosterRow[];
}

export interface LiveRoster {
  teams: Roster;
  /** The player's own rank, counted from 0. */
  place: Num;
}

const numOrNull = (v: unknown): Num => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Ids are text, because past 2^53 the accessors send decimal strings, not truncated numbers. */
export const idOrNull = (v: unknown): string | null =>
  typeof v === "number" && Number.isFinite(v) ? String(v) : strOrNull(v);

export function rosterRow(p: Row): RosterRow {
  return {
    pid: idOrNull(p.profileId),
    bot: p.isBot ? 1 : 0,
    name: strOrNull(p.name),
    role: strOrNull(p.role),
    tank: strOrNull(p.vehicleName ?? p.tank),
    agent: strOrNull(p.agentName ?? p.agent),
    platform: numOrNull(p.platform),
    place: numOrNull(p.place),
    level: numOrNull(p.level),
    score: numOrNull(p.rolePoints ?? p.score),
    damage: numOrNull(p.damage),
    kills: numOrNull(p.kills),
    deaths: numOrNull(p.deaths),
    assists: numOrNull(p.assists),
    confirms: numOrNull(p.killConfirmed ?? p.confirms),
    denies: numOrNull(p.killDenied ?? p.denies),
  };
}

/** The accessors' `roster` read, or null when it does not hold both the players and the player's team. */
export function liveRoster(read: unknown): LiveRoster | null {
  const model = read as { players?: unknown; me?: Row | null } | null | undefined;
  const players = Array.isArray(model?.players)
    ? model.players.filter((p): p is Row => !!p && typeof p === "object")
    : [];
  const me = model?.me;
  const myTeam = me?.team;
  if (!players.length || myTeam == null) return null;

  const row = (p: Row): RosterRow => {
    const account = (p.account ?? {}) as Row;
    return rosterRow({
      ...p,
      name: p.userName || account.uniqueName || account.displayName,
      // The game reports 0 for every account until the postmatch. As an id, 0 joins all players into one.
      profileId: p.profileId || account.profileId || null,
      platform: account.platform,
    });
  };
  const place = numOrNull(me?.place);
  return {
    teams: {
      ally: players.filter((p) => p.team === myTeam).map(row),
      enemy: players.filter((p) => p.team !== myTeam).map(row),
    },
    place: place !== null && place >= 0 ? place : null,
  };
}

/** The team columns of a session. Base captures are not here, because only the postmatch reports them. */
export function teamTotals(teams: Roster): Record<string, number> {
  const out: Record<string, number> = {};
  for (const side of ["ally", "enemy"] as const) {
    for (const key of ["kills", "deaths", "assists", "damage", "confirms", "denies"] as const) {
      out[`${side}_${key}`] = teams[side].reduce((acc, p) => acc + (p[key] ?? 0), 0);
    }
  }
  return out;
}
