// SPDX-License-Identifier: MIT
// The fuse-plugin CLI bundles this file, so it carries the SDK license, not the GPL of the runtime.
/**
 * Checks a manifest against the documented fields (README "Manifest", `schema/manifest.schema.json`).
 * The result is warnings only: a plugin with a mistake loads as before, so this check cannot stop a
 * plugin that works today.
 */

const isString = (v: unknown): boolean => typeof v === "string";
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isStringList = (v: unknown): boolean => Array.isArray(v) && v.every(isString);
const isStringMap = (v: unknown): boolean => isObject(v) && Object.values(v).every(isString);

const STRING = { type: "a string", ok: isString };
const STRING_LIST = { type: "a list of strings", ok: isStringList };
const OBJECT = { type: "an object", ok: isObject };

/** Keep in step with `Manifest` in `types.ts` and with `schema/manifest.schema.json`. */
const FIELDS: Record<string, { type: string; ok: (v: unknown) => boolean }> = {
  $schema: STRING,
  plugin_id: STRING,
  // The App falls back to `id` when `plugin_id` is missing.
  id: STRING,
  name: STRING,
  version: STRING,
  author: STRING,
  description: STRING,
  homepage: STRING,
  license: STRING,
  entry: STRING,
  runtime: STRING,
  sdkVersion: STRING,
  min_host_version: STRING,
  core: { type: "true or false", ok: (v) => typeof v === "boolean" },
  tags: STRING_LIST,
  game_versions: STRING_LIST,
  frames: STRING_LIST,
  optional_dependencies: STRING_LIST,
  dependencies: { type: "a list of plugin ids, or plugin id -> version range", ok: (v) => isStringList(v) || isStringMap(v) },
  hotkeys: { type: "action name -> key combo", ok: isStringMap },
  permissions: {
    type: 'scope -> { "reason": "..." }',
    ok: (v) => isObject(v) && Object.values(v).every((s) => isObject(s) && (s.reason === undefined || isString(s.reason))),
  },
  default_config: OBJECT,
  provides: OBJECT,
  override: OBJECT,
  lifecycle: STRING,
  apps: { type: "a list of app objects", ok: (v) => Array.isArray(v) && v.every(isObject) },
  // The App reads a legacy config layout from the manifest.
  config_schema: { type: "a list", ok: Array.isArray },
};

/** Edit distance, to name the field that a misspelt key was likely meant to be. */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length]!;
}

function nearestField(key: string): string | null {
  let best: string | null = null;
  // Two edits turn most short words into a known field, so a short key must be closer.
  let bestDistance = key.length <= 4 ? 2 : 3;
  for (const field of Object.keys(FIELDS)) {
    const d = distance(key.toLowerCase(), field.toLowerCase());
    if (d < bestDistance) {
      best = field;
      bestDistance = d;
    }
  }
  return best;
}

export function manifestWarnings(manifest: Record<string, unknown>): string[] {
  const warnings: string[] = [];
  for (const [key, value] of Object.entries(manifest)) {
    const field = FIELDS[key];
    if (field) {
      if (value !== undefined && value !== null && !field.ok(value)) warnings.push(`manifest '${key}' must be ${field.type}`);
      continue;
    }
    // A key far from every known field can be the author's own metadata, so only a likely misspelling warns.
    const near = nearestField(key);
    if (near) warnings.push(`manifest has unknown field '${key}'. Did you mean '${near}'? The runtime ignores '${key}'.`);
  }
  if (manifest.version === undefined) warnings.push(`manifest has no 'version'. Dependency ranges read it as 0.0.`);
  return warnings;
}
