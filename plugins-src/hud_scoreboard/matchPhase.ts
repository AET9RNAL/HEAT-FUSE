export type Phase = "before" | "live" | "after";

export interface PhaseInputs {
  /** The game is in a match, on any screen of the match. */
  inMatch: boolean;
  /** The board can show now. */
  visible: boolean;
  /** Seconds that the board stays after the match for its end animation, or 0 for none. */
  endSeconds: number;
}

/**
 * The phase of the board in one match. "live" starts when the board shows for the first time, and it lasts until the
 * match ends. A screen that hides the board for a moment, such as the map, does not change the phase.
 */
export class MatchPhase {
  now: Phase = "before";
  private left = 0;

  update(dt: number, { inMatch, visible, endSeconds }: PhaseInputs): Phase {
    if (this.now === "after") {
      this.left -= dt;
      if (this.left <= 0) this.now = "before";
    } else if (this.now === "live" && !inMatch) {
      this.left = endSeconds;
      this.now = endSeconds > 0 ? "after" : "before";
    } else if (this.now === "before" && inMatch && visible) {
      this.now = "live";
    }
    return this.now;
  }

  reset(): void {
    this.now = "before";
    this.left = 0;
  }
}
