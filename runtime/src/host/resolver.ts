// SPDX-License-Identifier: MIT
// The fuse-plugin CLI bundles this file, so it carries the SDK license, not the GPL of the runtime.
/**
 * Dependency-aware load-order resolver
 *
 * Supports:
 * - Required dependencies: `"dependencies": ["name"]` or `{"name": ">=1.0"}`
 * - Optional dependencies: `"optional_dependencies": ["name"]` (soft edges)
 * - Cycle detection - plugins forming cycles are dropped with an error log
 *
 * Core plugins (`core: true`) always load before user plugins; within each
 * group plugins are topologically sorted by dependencies.
 */
import { logger } from "../log.js";
import type { DiscoveredPlugin, Manifest } from "./types.js";

function versionTuple(v: string): number[] {
  const parts = String(v).split(".");
  const out: number[] = [];
  for (const p of parts) {
    const n = Number.parseInt(p, 10);
    if (Number.isNaN(n)) return [0];
    out.push(n);
  }
  return out.length ? out : [0];
}

/** Compare two version tuples lexicographically. Returns -1/0/1. */
function cmpTuple(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  return 0;
}

/** Return true if `actual` satisfies the constraint `spec` (>=,<=,==,>,<,*). */
export function versionSatisfies(actual: string, spec: string): boolean {
  if (!spec || spec === "*") return true;
  for (const op of [">=", "<=", "==", ">", "<"]) {
    if (spec.startsWith(op)) {
      const want = versionTuple(spec.slice(op.length).trim());
      const have = versionTuple(actual);
      const c = cmpTuple(have, want);
      switch (op) {
        case ">=":
          return c >= 0;
        case "<=":
          return c <= 0;
        case "==":
          return c === 0;
        case ">":
          return c > 0;
        case "<":
          return c < 0;
      }
    }
  }
  return actual === spec;
}

/** Return [required (name=>spec), optional (names)] from a manifest. */
function parseDeps(manifest: Manifest): [Record<string, string>, string[]] {
  const raw = manifest.dependencies ?? [];
  const required: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const name of raw) required[name] = "*";
  } else {
    for (const [k, v] of Object.entries(raw)) required[String(k)] = String(v);
  }
  const optional = [...(manifest.optional_dependencies ?? [])];
  return [required, optional];
}

/** Every plugin that the manifest names as a required or an optional dependency. */
export function dependencyIds(manifest: Manifest): string[] {
  const [required, optional] = parseDeps(manifest);
  return [...Object.keys(required), ...optional];
}

/** Called once per dropped plugin with a user-facing reason. */
export type SkipHandler = (spec: DiscoveredPlugin, reason: string) => void;

export function resolveLoadOrder(specs: DiscoveredPlugin[], onSkip?: SkipHandler): DiscoveredPlugin[] {
  const allById = new Map<string, DiscoveredPlugin>();
  for (const s of specs) allById.set(s.pluginId, s);

  const core = specs.filter((s) => s.isCore);
  const user = specs.filter((s) => !s.isCore);

  const coreOrdered = topoSort(core, allById, onSkip);
  // A user plugin can require a core plugin. A core plugin that the sort dropped is not there for it.
  const forUser = new Map(allById);
  for (const s of core) if (!coreOrdered.includes(s)) forUser.delete(s.pluginId);
  const ordered = [...coreOrdered, ...topoSort(user, forUser, onSkip)];
  logger.debug(`Plugin load order: [${ordered.map((s) => s.pluginId).join(", ")}]`);
  return ordered;
}

function topoSort(
  specs: DiscoveredPlugin[],
  allById: Map<string, DiscoveredPlugin>,
  onSkip?: SkipHandler,
): DiscoveredPlugin[] {
  // Phase 1 - filter plugins with unsatisfied required deps.
  const valid = new Map<string, DiscoveredPlugin>();
  for (const spec of specs) {
    const [required] = parseDeps(spec.manifest);
    let ok = true;
    for (const [depId, verSpec] of Object.entries(required)) {
      const dep = allById.get(depId);
      if (!dep) {
        logger.error(`Plugin '${spec.name}' skipped - missing required dependency: '${depId}'`);
        onSkip?.(spec, `Missing required plugin '${depId}'.`);
        ok = false;
        break;
      }
      if (!versionSatisfies(dep.version, verSpec)) {
        logger.error(
          `Plugin '${spec.name}' skipped - '${depId}' v${dep.version} does not satisfy '${verSpec}'`,
        );
        onSkip?.(spec, `Needs '${depId}' ${verSpec}, found v${dep.version}.`);
        ok = false;
        break;
      }
    }
    if (ok) valid.set(spec.pluginId, spec);
  }

  // A provider that failed the check above does not load, so its consumers cannot start either.
  // Each pass can drop a consumer that the next pass needs, so the check repeats until no plugin drops.
  const group = new Set(specs.map((s) => s.pluginId));
  let dropped = true;
  while (dropped) {
    dropped = false;
    for (const spec of valid.values()) {
      const [required] = parseDeps(spec.manifest);
      const gone = Object.keys(required).find((depId) => group.has(depId) && !valid.has(depId));
      if (!gone) continue;
      logger.error(`Plugin '${spec.name}' skipped - required dependency '${gone}' did not load`);
      onSkip?.(spec, `Needs '${gone}', which did not load.`);
      valid.delete(spec.pluginId);
      dropped = true;
    }
  }

  const ordered: DiscoveredPlugin[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (pluginId: string): boolean => {
    if (visited.has(pluginId)) return true;
    if (visiting.has(pluginId)) {
      logger.error(`Dependency cycle detected involving plugin '${pluginId}'`);
      return false;
    }
    visiting.add(pluginId);
    const spec = valid.get(pluginId)!;
    const [required, optional] = parseDeps(spec.manifest);

    // Hard edges: required deps first.
    for (const depId of Object.keys(required)) {
      if (!valid.has(depId)) continue;
      if (!visit(depId)) return false;
    }
    // Soft edges: optional deps first if available; failure non-fatal.
    for (const depId of optional) {
      if (valid.has(depId) && !visited.has(depId)) visit(depId);
    }

    visiting.delete(pluginId);
    visited.add(pluginId);
    ordered.push(spec);
    return true;
  };

  const cycleMembers = new Set<string>();
  for (const pluginId of valid.keys()) {
    if (!visited.has(pluginId)) {
      if (!visit(pluginId)) cycleMembers.add(pluginId);
    }
  }

  if (cycleMembers.size) {
    logger.error(`Dropping plugins involved in dependency cycles: ${[...cycleMembers].join(", ")}`);
    for (const id of cycleMembers) {
      const spec = valid.get(id);
      if (spec) onSkip?.(spec, "Its dependencies form a cycle.");
    }
    return ordered.filter((s) => !cycleMembers.has(s.pluginId));
  }
  return ordered;
}
