import { SLANT, TAB_W, TILE } from "./railGeometry.mjs";

const CELL_GAP = 3;
const CLASS_GAP = 10;
const CENTRE = 120;
const WIRE = { top: TILE.h + 4, pitch: 5 };
/** Below a row and its squad wires. A vehicle of the next row is up to 18 units above its tile. */
const ROW_GAP = 20;

/** @typedef {"ally" | "enemy"} Side */
/** @typedef {Side | "squad" | "self"} Tone */
/**
 * @template T
 * @typedef {{ key: string, side: Side, tone: Tone, cell: T, x: number, y: number, depth: number }} RailItem `depth` is
 * the distance from the outer end of the rail.
 */
/** @typedef {{ key: string, tone: Tone, x: number }} WireNode */
/**
 * @typedef {{ key: string, side: Side, tone: Tone, y: number, from: number, length: number, nodes: WireNode[] }} Wire
 */

let rails = 0;
/** The ids in an SVG are global in the page, so each rail needs its own prefix. */
export const railId = () => `hsb-rail${++rails}-`;

/** @returns {Tone} */
function toneOf(cell, side) {
  if (cell.isSelf) return "self";
  return cell.squadMate ? "squad" : side;
}

/** The rows of one team. Each row starts at X 0. */
function placeTeam(rows, side) {
  const copies = new Map();
  return rows.map((groups) => {
    const items = [];
    let x = 0;
    for (const group of groups) {
      group.cells.forEach((cell, i) => {
        // The slanted ends of two tiles nest, so the pitch is smaller than the tile.
        if (items.length) x += TILE.w - SLANT + (i === 0 ? CLASS_GAP : CELL_GAP);
        const copy = copies.get(cell.name) ?? 0;
        copies.set(cell.name, copy + 1);
        items.push({ key: `${side}:${cell.name}:${copy}`, side, tone: toneOf(cell, side), cell, x });
      });
    }
    return { items, width: items.length ? x + TILE.w : 0 };
  });
}

/** The number of players in each squad of a team. */
function squadSizes(rows) {
  const sizes = new Map();
  for (const { cell } of rows.flatMap((row) => row.items)) sizes.set(cell.squad, (sizes.get(cell.squad) ?? 0) + 1);
  return sizes;
}

/**
 * One line for each squad with two or more players, with a node under the tab of each member. A squad can have members in
 * two rows. Each of the rows then has a line, also for one member.
 *
 * @returns {Wire[]}
 */
function squadWires(items, side, row, y, sizes) {
  const squads = new Map();
  for (const item of items) {
    const { squad } = item.cell;
    if (squad > 0 && sizes.get(squad) > 1) squads.set(squad, [...(squads.get(squad) ?? []), item]);
  }
  return [...squads.entries()].map(([squad, members], line) => {
    const nodes = members.map(({ key, tone, x }) => ({ key, tone, x: side === "enemy" ? x + TILE.w - TAB_W : x }));
    const from = Math.min(...nodes.map((node) => node.x));
    return {
      key: `${side}:${row}:${squad}`,
      side,
      tone: members.some((item) => item.tone !== side) ? "squad" : side,
      y: y + WIRE.top + line * WIRE.pitch,
      from,
      length: Math.max(...nodes.map((node) => node.x)) + TAB_W - from,
      nodes,
    };
  });
}

/**
 * Puts both teams on one rail. A shorter row stays next to the centre.
 *
 * @template {{ name: string, squad: number, isSelf: boolean, squadMate: boolean }} T
 * @param {Array<Array<{ cells: T[] }>>} allies The rows of the team, from top to bottom.
 * @param {Array<Array<{ cells: T[] }>>} enemies
 */
export function layoutRail(allies, enemies) {
  const teams = [placeTeam(allies, "ally"), placeTeam(enemies, "enemy")];
  const [allySizes, enemySizes] = teams.map(squadSizes);
  const teamW = Math.max(TILE.w, ...teams.flat().map((row) => row.width));
  const width = 2 * teamW + CENTRE;
  const items = [];
  const wires = [];
  let y = 0;
  for (let row = 0; row < Math.max(1, ...teams.map((rows) => rows.length)); row++) {
    const [ally, enemy] = teams.map((rows) => rows[row] ?? { items: [], width: 0 });
    for (const item of ally.items) {
      item.x += teamW - ally.width;
      item.y = y;
      item.depth = item.x;
    }
    for (const item of enemy.items) {
      item.x += teamW + CENTRE;
      item.y = y;
      item.depth = width - item.x - TILE.w;
    }
    const allyWires = squadWires(ally.items, "ally", row, y, allySizes);
    const enemyWires = squadWires(enemy.items, "enemy", row, y, enemySizes);
    items.push(...ally.items, ...enemy.items);
    wires.push(...allyWires, ...enemyWires);
    y += TILE.h + ROW_GAP + WIRE.pitch * Math.max(allyWires.length, enemyWires.length);
  }
  return { width, height: y, teamW, items: /** @type {RailItem<T>[]} */ (items), wires: /** @type {Wire[]} */ (wires) };
}
