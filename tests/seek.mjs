/**
 * A small "drive to that point" controller, shared by the unit tests and the
 * browser smoke test.
 *
 * It only decides which pedals and which way to steer. The unit tests feed
 * that straight into the simulation. The smoke test turns it into real key
 * presses, so the browser's whole input path is exercised.
 *
 * It is a test driver, not a bot: it knows nothing about walls except how to
 * back away from one.
 */

/** A route that touches every chalk mark on The Bench without crossing a wall. */
export const BENCH_TOUR = [
  { x: 0, z: 0, reach: 1.1 }, // centre
  { x: -3, z: -9.8, reach: 2.2 }, // line up for the gap behind the books
  { x: -9, z: -10.5, reach: 1.1 }, // behind-books
  { x: -18, z: -9, reach: 1.1 }, // back-left
  { x: -18.5, z: 4.5, reach: 1.1 }, // front-left
  { x: 17.5, z: 9.5, reach: 1.1 }, // front-right
  { x: 19.5, z: -5, reach: 1.1 }, // toolbox-lane
];

function wrap(angle) {
  let wrapped = angle % (Math.PI * 2);
  if (wrapped > Math.PI) wrapped -= Math.PI * 2;
  if (wrapped < -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

/**
 * @returns a controller. Call update(state, target, dt) about 20 to 60 times
 * a second, where state has x, z, h and forward (signed speed).
 */
export function createSeeker() {
  let stuckFor = 0;
  let reverseFor = 0;
  let reverseSteer = 0;

  return {
    update(state, target, dt) {
      const dx = target.x - state.x;
      const dz = target.z - state.z;
      const distance = Math.hypot(dx, dz);
      // forward(h) = (sin h, -cos h), so the heading towards (dx, dz) is:
      const error = wrap(Math.atan2(dx, -dz) - state.h);
      const off = Math.abs(error);

      if (reverseFor > 0) {
        reverseFor -= dt;
        return { throttle: 0, brake: true, steer: reverseSteer, distance, error };
      }

      // Pressed against something and going nowhere: back out, then try again.
      stuckFor = Math.abs(state.forward) < 0.6 ? stuckFor + dt : 0;
      if (stuckFor > 0.7) {
        stuckFor = 0;
        reverseFor = 0.8;
        reverseSteer = error > 0 ? -1 : 1;
        return { throttle: 0, brake: true, steer: reverseSteer, distance, error };
      }

      // Slow for sharp turns, and slow on the way in: several targets sit
      // close to an open edge, and a slow machine reacts late.
      let limit = off > 1.2 ? 4.5 : off > 0.5 ? 8 : 15;
      if (distance < 10) limit = Math.min(limit, 4 + distance * 0.35);
      const steer = error > 0.07 ? 1 : error < -0.07 ? -1 : 0;
      return {
        throttle: state.forward < limit ? 1 : 0,
        // Brake in a straight line only. Braking in a turn is a slide.
        brake: steer === 0 && state.forward > limit + 3,
        steer,
        distance,
        error,
      };
    },
  };
}
