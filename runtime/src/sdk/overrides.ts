// SPDX-License-Identifier: MIT
/**
 * The override part of a plugin: prebuilt game file packs (presets) that FUSE puts into the game.
 * Needs `game_overrides`.
 */
export type OverrideState = "off" | "pending" | "applied" | "outdated" | "failed";

/** What a preset changes: a hangar scene, a world, or a prefab. */
export type OverridePresetKind = "hangar" | "world" | "prefab";

/** A manifest group: its presets exclude each other, so FUSE applies at most one of them. */
export interface OverrideGroupInfo {
  id: string;
  name: string;
}

export interface OverridePresetInfo {
  id: string;
  name: string;
  /** The preview image, as a path inside the package, or null. */
  preview: string | null;
  /** Why FUSE cannot apply this preset, for example a damaged package. Null when it can. */
  problem: string | null;
  /** Null when the manifest gives no known kind. */
  kind: OverridePresetKind | null;
  /** The manifest default of its group: FUSE uses it until the user picks a preset. */
  isDefault: boolean;
  /** The group id, or "" for a preset with no group. All presets with no group form one group. */
  group: string;
}

export interface OverrideStatus {
  preset: string | null;
  state: OverrideState;
  reason?: string;
  /** pending only: FUSE takes this plugin's changes out of the game files when the game is closed. */
  removing?: boolean;
}

export interface OverridesSnapshot {
  presets: OverridePresetInfo[];
  /** The manifest groups, in manifest order. */
  groups: OverrideGroupInfo[];
  /** The summary of `picks`: the pick in the worst state, or "off" with no preset. */
  active: OverrideStatus;
  /** One status for each picked preset, in pick order. */
  picks: OverrideStatus[];
  /** Preset -> why FUSE refuses to pick it: it changes a file that a current pick changes in another way. */
  blocked: Record<string, string>;
}

export interface PluginOverrides {
  /** The presets of this plugin's manifest. */
  presets(): OverridePresetInfo[];
  /** The groups of this plugin's manifest. */
  groups(): OverrideGroupInfo[];
  /** The summary of the picks: the pick in the worst state. */
  active(): OverrideStatus;
  /** Each picked preset and how far FUSE got with it. */
  picks(): OverrideStatus[];
  /** Replaces all picks with this one preset, or with none for null. FUSE writes it into the game when the game is closed. */
  select(preset: string | null): Promise<OverrideStatus>;
  /**
   * Adds a preset to the picks, or takes it out. An added preset replaces the pick of its group. FUSE refuses a
   * preset that `blocked` lists.
   */
  pick(preset: string, on: boolean): Promise<OverrideStatus[]>;
  /** Called when the presets or the status change. Returns a function that removes the listener. */
  onChange(cb: () => void): () => void;
}
