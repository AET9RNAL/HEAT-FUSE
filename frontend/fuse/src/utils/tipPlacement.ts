/** The least space between the tooltip and the window edge. */
const EDGE = 8;
/** The space between the tooltip and its anchor. */
const GAP = 8;

export interface TipAnchor {
  /** The horizontal center of the anchor element. */
  x: number;
  top: number;
  bottom: number;
}

export interface TipSize {
  width: number;
  height: number;
}

function spaceAround(anchor: TipAnchor, viewHeight: number): { above: number; below: number } {
  return {
    above: anchor.top - GAP - EDGE,
    below: viewHeight - anchor.bottom - GAP - EDGE,
  };
}

/** The tallest tooltip that does not cover the anchor. */
export function tipRoom(anchor: TipAnchor, viewHeight: number): number {
  const { above, below } = spaceAround(anchor, viewHeight);
  return Math.max(above, below);
}

/**
 * The top left corner of the tooltip in window coordinates. The tooltip goes below the anchor when it fits there, and
 * otherwise to the side with more space. A tooltip that fits on neither side stays in the window and covers the anchor.
 */
export function placeTip(anchor: TipAnchor, box: TipSize, view: TipSize): { left: number; top: number } {
  const { above, below } = spaceAround(anchor, view.height);
  const goesBelow = box.height <= below || below >= above;
  return {
    left: clamp(anchor.x - box.width / 2, view.width - box.width),
    top: clamp(goesBelow ? anchor.bottom + GAP : anchor.top - GAP - box.height, view.height - box.height),
  };
}

function clamp(start: number, room: number): number {
  return Math.round(Math.max(EDGE, Math.min(start, room - EDGE)));
}
