/**
 * Arena 1: The Bench.
 *
 * Plain data, no rendering. The simulation and the renderer both read this,
 * so a wall is in the same place for the physics and for the eye.
 *
 * Axes: x runs along the bench (left to right as you face the pegboard),
 * z runs across it (negative z is the pegboard at the back, positive z is the
 * front edge). One unit is roughly a tenth of a metre of real bench.
 */

export interface Wall {
  id: string;
  /** Centre of the footprint. */
  x: number;
  z: number;
  /** Half extents of the footprint before rotation. */
  halfW: number;
  halfD: number;
  /** Rotation of the footprint in radians. Positive turns +x towards +z. */
  rot: number;
}

export interface Mark {
  id: string;
  x: number;
  z: number;
}

export interface Arena {
  /** The deck is the rectangle |x| <= halfW, |z| <= halfD. Past it is a fall. */
  halfW: number;
  halfD: number;
  walls: Wall[];
  /** The marked respawn pad. A respawned cart faces the middle of the arena. */
  pad: { x: number; z: number };
  /**
   * Chalk marks for the Phase 1 bench tour. They are a drive-test aid, not a
   * race: touch all of them, in any order, and the tour counter goes up.
   */
  marks: Mark[];
  markRadius: number;
}

export const BENCH: Arena = {
  halfW: 22,
  halfD: 13,
  walls: [
    // The pegboard runs the full length of the back edge.
    { id: "pegboard", x: 0, z: -13.4, halfW: 22.4, halfD: 0.4, rot: 0 },
    // The toolbox sits flush against the pegboard, towards the right.
    { id: "toolbox", x: 12.5, z: -10.25, halfW: 5, halfD: 2.75, rot: 0 },
    // The vise is clamped over the front edge, towards the left.
    { id: "vise", x: -14, z: 10.8, halfW: 3, halfD: 2.8, rot: 0 },
    // A stack of books, left of centre. Solid in Phase 1 (see README).
    { id: "books", x: -9, z: -5, halfW: 2.6, halfD: 1.9, rot: 0.3 },
  ],
  pad: { x: 11, z: 7 },
  marks: [
    { id: "front-right", x: 17.5, z: 9.5 },
    { id: "toolbox-lane", x: 19.5, z: -5 },
    { id: "centre", x: 0, z: 0 },
    { id: "behind-books", x: -9, z: -10.5 },
    { id: "back-left", x: -18, z: -9 },
    { id: "front-left", x: -18.5, z: 4.5 },
  ],
  markRadius: 1.7,
};

/**
 * How far along the line from (x0, z0) to (x1, z1) you get before touching a
 * wall, as a share of the line: 1 means the whole line is clear. Walls are
 * grown by `margin` first. The chase camera uses this to stay on the cart's
 * side of the pegboard and the toolbox.
 */
export function clearFraction(walls: readonly Wall[], x0: number, z0: number, x1: number, z1: number, margin = 0): number {
  let clear = 1;
  for (const wall of walls) {
    const cos = Math.cos(wall.rot);
    const sin = Math.sin(wall.rot);
    // Both ends of the line, in the wall's own frame.
    const ax = (x0 - wall.x) * cos + (z0 - wall.z) * sin;
    const az = -(x0 - wall.x) * sin + (z0 - wall.z) * cos;
    const bx = (x1 - wall.x) * cos + (z1 - wall.z) * sin;
    const bz = -(x1 - wall.x) * sin + (z1 - wall.z) * cos;
    let enter = 0;
    let leave = 1;
    let hit = true;
    for (const [from, to, half] of [
      [ax, bx, wall.halfW + margin],
      [az, bz, wall.halfD + margin],
    ]) {
      const delta = to - from;
      if (Math.abs(delta) < 1e-9) {
        if (Math.abs(from) > half) hit = false;
        continue;
      }
      const t1 = (-half - from) / delta;
      const t2 = (half - from) / delta;
      enter = Math.max(enter, Math.min(t1, t2));
      leave = Math.min(leave, Math.max(t1, t2));
    }
    if (hit && enter <= leave) clear = Math.min(clear, enter);
  }
  return clear;
}

/** Heading that points from (x, z) at the middle of the arena. */
export function headingToCentre(x: number, z: number): number {
  return Math.atan2(-x, z);
}
