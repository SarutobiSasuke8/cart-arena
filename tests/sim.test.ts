import { describe, expect, it } from "vitest";
import { BENCH, clearFraction, headingToCentre, type Wall } from "../src/sim/arena";
import { TUNING } from "../src/sim/tuning";
import { createWorld, FixedStepper, forwardSpeed, isSliding, NO_INPUT, speedOf, startMatch, stepWorld, type DriveInput, type World } from "../src/sim/world";
import { BENCH_TOUR, createSeeker } from "./seek.mjs";

const DT = TUNING.fixedDt;
const GAS: DriveInput = { throttle: 1, brake: false, steer: 0 };

function drivingWorld(clockSeconds?: number): World {
  const world = createWorld({ clockSeconds });
  startMatch(world);
  return world;
}

function run(world: World, input: DriveInput, seconds: number, each?: () => void): void {
  const steps = Math.round(seconds / DT);
  for (let step = 0; step < steps; step += 1) {
    stepWorld(world, input);
    each?.();
  }
}

/** Put the cart somewhere specific, at rest, for a set-piece. */
function place(world: World, x: number, z: number, h: number): void {
  Object.assign(world.cart, { x, z, y: 0, h, vx: 0, vz: 0, vy: 0, steer: 0, slideTimer: 0, airborne: false, fallTimer: 0 });
}

/** Distance from a point to the outside of a wall's footprint (0 if inside). */
function distanceToWall(wall: Wall, x: number, z: number): number {
  const cos = Math.cos(wall.rot);
  const sin = Math.sin(wall.rot);
  const dx = x - wall.x;
  const dz = z - wall.z;
  const lx = dx * cos + dz * sin;
  const lz = -dx * sin + dz * cos;
  const ox = Math.max(0, Math.abs(lx) - wall.halfW);
  const oz = Math.max(0, Math.abs(lz) - wall.halfD);
  return Math.hypot(ox, oz);
}

/** Why the cart's state is impossible, or null if it is fine. Plain checks, because this runs every step. */
function legalProblem(world: World): string | null {
  const cart = world.cart;
  for (const value of [cart.x, cart.y, cart.z, cart.h, cart.vx, cart.vz, cart.vy, cart.steer]) {
    if (!Number.isFinite(value)) return "a number went bad";
  }
  if (cart.airborne) return null;
  // On the deck: never below it, never past its edge, never inside a wall.
  if (cart.y !== 0) return `on the deck but y is ${cart.y}`;
  if (Math.abs(cart.x) > BENCH.halfW || Math.abs(cart.z) > BENCH.halfD) return `on the deck but at ${cart.x}, ${cart.z}`;
  for (const wall of BENCH.walls) {
    if (distanceToWall(wall, cart.x, cart.z) <= TUNING.cartRadius - 1e-6) return `inside the ${wall.id} at ${cart.x}, ${cart.z}`;
  }
  return null;
}

function expectLegal(world: World): void {
  const problem = legalProblem(world);
  if (problem !== null) expect.fail(`tick ${world.tick}: ${problem}`);
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe("the start", () => {
  it("waits on the pad, facing the middle, with a full three-minute clock", () => {
    const world = createWorld();
    expect(world.status).toBe("ready");
    expect(world.timeLeft).toBe(180);
    expect(world.cart.x).toBe(BENCH.pad.x);
    expect(world.cart.z).toBe(BENCH.pad.z);
    // Driving straight ahead from the pad passes over the centre mark.
    const ahead = { x: Math.sin(world.cart.h), z: -Math.cos(world.cart.h) };
    const toCentre = Math.hypot(BENCH.pad.x, BENCH.pad.z);
    expect(ahead.x).toBeCloseTo(-BENCH.pad.x / toCentre, 6);
    expect(ahead.z).toBeCloseTo(-BENCH.pad.z / toCentre, 6);
  });

  it("does not move or run the clock before Play", () => {
    const world = createWorld();
    run(world, GAS, 2);
    expect(world.cart.x).toBe(BENCH.pad.x);
    expect(world.timeLeft).toBe(180);
  });

  it("the pad and every chalk mark are on the deck and clear of the walls", () => {
    for (const spot of [BENCH.pad, ...BENCH.marks]) {
      expect(Math.abs(spot.x)).toBeLessThan(BENCH.halfW - TUNING.cartRadius);
      expect(Math.abs(spot.z)).toBeLessThan(BENCH.halfD - TUNING.cartRadius);
      for (const wall of BENCH.walls) expect(distanceToWall(wall, spot.x, spot.z)).toBeGreaterThan(TUNING.cartRadius);
    }
  });
});

describe("accelerate, coast and brake", () => {
  it("accelerates along its heading up to top speed and no further", () => {
    const world = drivingWorld();
    place(world, -15, 0, Math.PI / 2); // facing +x with a long clear run
    let fastest = 0;
    run(world, GAS, 2.2, () => {
      fastest = Math.max(fastest, speedOf(world.cart));
    });
    expect(world.cart.x).toBeGreaterThan(-15 + 10);
    expect(world.cart.z).toBeCloseTo(0, 6);
    expect(fastest).toBeGreaterThan(TUNING.topSpeed * 0.9);
    expect(fastest).toBeLessThanOrEqual(TUNING.topSpeed + 1e-9);
  });

  it("coasts to a stop, and the brake stops it much sooner", () => {
    const coastWorld = drivingWorld();
    place(coastWorld, -18, 0, Math.PI / 2);
    run(coastWorld, GAS, 1);
    const brakeWorld = structuredClone(coastWorld);
    const speedBefore = speedOf(coastWorld.cart);

    run(coastWorld, NO_INPUT, 0.3);
    run(brakeWorld, { throttle: 0, brake: true, steer: 0 }, 0.3);
    expect(speedOf(coastWorld.cart)).toBeLessThan(speedBefore);
    expect(forwardSpeed(brakeWorld.cart)).toBeLessThan(forwardSpeed(coastWorld.cart) - 4);

    run(coastWorld, NO_INPUT, 5);
    expect(speedOf(coastWorld.cart)).toBe(0);
  });

  it("holding the brake at a standstill reverses, slowly", () => {
    const world = drivingWorld();
    place(world, 0, 5, 0);
    run(world, { throttle: 0, brake: true, steer: 0 }, 2);
    expect(forwardSpeed(world.cart)).toBeCloseTo(-TUNING.reverseSpeed, 6);
    expect(world.cart.z).toBeGreaterThan(5); // heading 0 faces -z, so reverse is +z
  });
});

describe("steering", () => {
  it("D turns the nose to the right of the chase camera, A to the left", () => {
    for (const steer of [1, -1]) {
      const world = drivingWorld();
      place(world, 0, 8, 0); // heading 0: the camera sits at +z looking along -z, so screen-right is +x
      run(world, { throttle: 1, brake: false, steer }, 1);
      expect(Math.sign(world.cart.h)).toBe(steer);
      expect(Math.sign(world.cart.x)).toBe(steer);
      expect(world.cart.z).toBeLessThan(8); // still going forwards
    }
  });

  it("is mirrored: left and right give the same turn", () => {
    const right = drivingWorld();
    const left = drivingWorld();
    place(right, 0, 8, 0);
    place(left, 0, 8, 0);
    run(right, { throttle: 1, brake: false, steer: 1 }, 1.5);
    run(left, { throttle: 1, brake: false, steer: -1 }, 1.5);
    expect(left.cart.x).toBeCloseTo(-right.cart.x, 9);
    expect(left.cart.z).toBeCloseTo(right.cart.z, 9);
    expect(left.cart.h).toBeCloseTo(-right.cart.h, 9);
  });

  it("cannot spin on the spot like a turret", () => {
    const world = drivingWorld();
    place(world, 0, 0, 0);
    run(world, { throttle: 0, brake: false, steer: 1 }, 2);
    expect(world.cart.h).toBe(0);
  });

  it("flips when backing up, like a real axle", () => {
    const world = drivingWorld();
    place(world, 0, 0, 0);
    run(world, { throttle: 0, brake: true, steer: 1 }, 1.5);
    expect(forwardSpeed(world.cart)).toBeLessThan(0);
    expect(world.cart.h).toBeLessThan(0); // nose swings left while the tail goes right
    expect(world.cart.x).toBeGreaterThan(0);
  });
});

describe("the slide", () => {
  function corner(brakeInTurn: boolean): World {
    const world = drivingWorld();
    place(world, -18, 6, Math.PI / 2);
    run(world, GAS, 1.6);
    run(world, { throttle: brakeInTurn ? 0 : 1, brake: brakeInTurn, steer: -1 }, 0.45);
    return world;
  }

  it("braking while turning at speed breaks grip and counts as a slide", () => {
    const world = corner(true);
    expect(world.slides).toBe(1);
    expect(isSliding(world.cart)).toBe(true);
    const lateral = Math.abs(world.cart.vx * Math.cos(world.cart.h) + world.cart.vz * Math.sin(world.cart.h));
    const grippy = corner(false);
    const grippyLateral = Math.abs(grippy.cart.vx * Math.cos(grippy.cart.h) + grippy.cart.vz * Math.sin(grippy.cart.h));
    expect(grippy.slides).toBe(0);
    expect(lateral).toBeGreaterThan(grippyLateral * 2.5);
    expect(lateral).toBeGreaterThan(3);
  });

  it("brings the nose round further than a plain turn does", () => {
    const start = Math.PI / 2;
    const slid = Math.abs(corner(true).cart.h - start);
    const turned = Math.abs(corner(false).cart.h - start);
    expect(slid).toBeGreaterThan(turned * 1.2);
  });

  it("grip comes back a moment after the inputs are released", () => {
    const world = corner(true);
    run(world, NO_INPUT, TUNING.slideWindow + 0.05);
    expect(isSliding(world.cart)).toBe(false);
  });

  it("does not start below the speed threshold", () => {
    const world = drivingWorld();
    place(world, 0, 0, 0);
    run(world, GAS, 0.3);
    expect(forwardSpeed(world.cart)).toBeLessThan(TUNING.slideMinSpeed);
    run(world, { throttle: 0, brake: true, steer: 1 }, 0.1);
    expect(world.slides).toBe(0);
  });
});

describe("walls", () => {
  it("one step at top speed is far shorter than the cart, so it cannot skip a wall", () => {
    expect(TUNING.topSpeed * DT).toBeLessThan(TUNING.cartRadius / 4);
    const thinnest = Math.min(...BENCH.walls.map((wall) => Math.min(wall.halfW, wall.halfD) * 2));
    expect(TUNING.topSpeed * DT).toBeLessThan(thinnest / 4);
  });

  it("stops the cart at every wall, from every direction, at full throttle", () => {
    for (const wall of BENCH.walls) {
      for (let spoke = 0; spoke < 16; spoke += 1) {
        const angle = (spoke / 16) * Math.PI * 2;
        const startX = wall.x + Math.cos(angle) * 9;
        const startZ = wall.z + Math.sin(angle) * 9;
        if (Math.abs(startX) > BENCH.halfW - 1 || Math.abs(startZ) > BENCH.halfD - 1) continue;
        if (BENCH.walls.some((other) => distanceToWall(other, startX, startZ) < TUNING.cartRadius + 0.2)) continue;
        const world = drivingWorld();
        place(world, startX, startZ, Math.atan2(wall.x - startX, -(wall.z - startZ)));
        run(world, GAS, 3, () => expectLegal(world));
      }
    }
  });

  it("a head-on hit is counted and leaves the cart outside the wall", () => {
    const world = drivingWorld();
    place(world, 0, -4, 0); // straight at the pegboard
    run(world, GAS, 2.5);
    expect(world.wallHits).toBeGreaterThan(0);
    expect(world.cart.z).toBeGreaterThanOrEqual(-BENCH.halfD + TUNING.cartRadius - 1e-6);
    expect(world.falls).toBe(0);
  });

  it("recovers a cart that somehow starts inside a wall", () => {
    const world = drivingWorld();
    const toolbox = BENCH.walls.find((wall) => wall.id === "toolbox")!;
    place(world, toolbox.x, toolbox.z + 1, 0);
    stepWorld(world, NO_INPUT);
    expectLegal(world);
  });
});

describe("falling off", () => {
  it("drives off the edge, falls, and comes back on the pad facing the middle", () => {
    const world = drivingWorld();
    place(world, 15, 2, Math.PI / 2); // facing the right-hand edge
    let fell = false;
    let lowest = 0;
    run(world, GAS, 4, () => {
      if (world.cart.airborne) fell = true;
      lowest = Math.min(lowest, world.cart.y);
      if (!world.cart.airborne) expect(world.cart.y).toBe(0);
    });
    expect(fell).toBe(true);
    expect(lowest).toBeLessThan(-3);
    expect(world.falls).toBe(1);
    // After the respawn it kept driving, so check the respawn itself too.
    const fresh = drivingWorld();
    place(fresh, 21.9, 2, Math.PI / 2);
    fresh.cart.vx = 10;
    run(fresh, NO_INPUT, TUNING.fallTime + 0.2);
    expect(fresh.falls).toBe(1);
    expect(fresh.cart.airborne).toBe(false);
    expect(fresh.cart.x).toBe(BENCH.pad.x);
    expect(fresh.cart.z).toBe(BENCH.pad.z);
    expect(fresh.cart.y).toBe(0);
    expect(fresh.cart.h).toBe(headingToCentre(BENCH.pad.x, BENCH.pad.z));
    expect(speedOf(fresh.cart)).toBe(0);
  });

  it("ignores the pedals while falling", () => {
    const world = drivingWorld();
    place(world, 21.9, 0, Math.PI / 2);
    world.cart.vx = 8;
    run(world, NO_INPUT, 0.1);
    expect(world.cart.airborne).toBe(true);
    const heading = world.cart.h;
    const drift = world.cart.vx;
    run(world, { throttle: 1, brake: true, steer: 1 }, 0.3);
    expect(world.cart.h).toBe(heading);
    expect(world.cart.vx).toBe(drift);
  });
});

describe("the clock", () => {
  it("counts down from 180 and ends the drive at zero", () => {
    const world = drivingWorld();
    run(world, NO_INPUT, 60);
    expect(world.timeLeft).toBeCloseTo(120, 6);
    run(world, NO_INPUT, 119.5);
    expect(world.status).toBe("driving");
    run(world, NO_INPUT, 1);
    expect(world.status).toBe("finished");
    expect(world.timeLeft).toBe(0);
  });

  it("freezes the cart once time is up", () => {
    const world = drivingWorld(2);
    place(world, -15, 0, Math.PI / 2);
    run(world, GAS, 3);
    expect(world.status).toBe("finished");
    const { x, z } = world.cart;
    run(world, GAS, 2);
    expect(world.cart.x).toBe(x);
    expect(world.cart.z).toBe(z);
  });

  it("a restart puts everything back", () => {
    const world = drivingWorld(5);
    place(world, 21.9, 0, Math.PI / 2);
    world.cart.vx = 8;
    run(world, GAS, 6);
    expect(world.status).toBe("finished");
    expect(world.falls).toBeGreaterThan(0);
    startMatch(world);
    expect(world.status).toBe("driving");
    expect(world.timeLeft).toBe(5);
    expect(world.falls).toBe(0);
    expect(world.tours).toBe(0);
    expect(world.cart.x).toBe(BENCH.pad.x);
    expect(world.visited.every((flag) => !flag)).toBe(true);
  });
});

describe("the bench tour", () => {
  it("marks a chalk ring when the cart drives over it", () => {
    const world = drivingWorld();
    run(world, GAS, 2); // straight from the pad over the centre mark
    const centre = BENCH.marks.findIndex((mark) => mark.id === "centre");
    expect(world.visited[centre]).toBe(true);
    expect(world.visited.filter(Boolean).length).toBe(1);
    expect(world.tours).toBe(0);
  });

  it("a test driver can touch every mark: one tour, no falls, well inside the clock", () => {
    const world = drivingWorld();
    const seeker = createSeeker();
    let leg = 0;
    let input: DriveInput = NO_INPUT;
    const controlEvery = 4; // the driver reacts at 30 Hz, like the smoke test does
    for (let step = 0; step < 120 * 90 && world.tours === 0; step += 1) {
      if (step % controlEvery === 0) {
        const cart = world.cart;
        const target = BENCH_TOUR[leg];
        if (Math.hypot(target.x - cart.x, target.z - cart.z) < target.reach && leg < BENCH_TOUR.length - 1) leg += 1;
        const { throttle, brake, steer } = seeker.update({ x: cart.x, z: cart.z, h: cart.h, forward: forwardSpeed(cart) }, BENCH_TOUR[leg], controlEvery * DT);
        input = { throttle, brake, steer };
      }
      stepWorld(world, input);
      expectLegal(world);
    }
    expect(world.tours).toBe(1);
    expect(world.falls).toBe(0);
    expect(world.elapsed).toBeLessThan(60);
    // The flags reset for the next tour, and the mark the cart is resting on
    // does not count again until it has driven off and come back.
    expect(world.visited.every((flag) => !flag)).toBe(true);
    expect(world.restingMark).toBeGreaterThanOrEqual(0);
    const last = BENCH.marks[world.restingMark];
    place(world, last.x, last.z, 0);
    for (let step = 0; step < 60; step += 1) stepWorld(world, NO_INPUT);
    expect(world.visited.every((flag) => !flag)).toBe(true);
    place(world, last.x - 5, last.z + 2, 0);
    stepWorld(world, NO_INPUT);
    expect(world.restingMark).toBe(-1);
    place(world, last.x, last.z, 0);
    stepWorld(world, NO_INPUT);
    expect(world.visited.filter(Boolean).length).toBe(1);
  });
});

describe("three minutes of bad driving", () => {
  it("never falls through the floor, never enters a wall, never produces a bad number", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const random = seededRandom(seed);
      const world = drivingWorld();
      let input: DriveInput = NO_INPUT;
      let step = 0;
      while (world.status === "driving") {
        if (step % 36 === 0) {
          input = { throttle: random() < 0.8 ? 1 : 0, brake: random() < 0.2, steer: Math.round(random() * 2 - 1) };
        }
        stepWorld(world, input);
        expectLegal(world);
        step += 1;
      }
      expect(step).toBe(Math.round(180 / DT));
      expect(world.timeLeft).toBe(0);
    }
  });
});

describe("the fixed step", () => {
  it("turns uneven frames into whole steps and carries the remainder", () => {
    const stepper = new FixedStepper();
    let steps = 0;
    const count = (): void => {
      steps += 1;
    };
    stepper.advance(DT * 2.5, count);
    expect(steps).toBe(2);
    const blend = stepper.advance(DT * 0.75, count);
    expect(steps).toBe(3);
    expect(blend).toBeCloseTo(0.25, 6);
  });

  it("caps a long hiccup instead of trying to catch all of it up", () => {
    const stepper = new FixedStepper();
    let steps = 0;
    stepper.advance(5, () => {
      steps += 1;
    });
    expect(steps).toBe(Math.round(FixedStepper.maxFrame / DT));
  });

  it("gives the same drive whatever the frame rate", () => {
    const drive = (frameSeconds: number): World => {
      const world = drivingWorld();
      const stepper = new FixedStepper();
      const input: DriveInput = { throttle: 1, brake: false, steer: 0.4 };
      let stepsLeft = 240;
      while (stepsLeft > 0) {
        stepper.advance(frameSeconds, () => {
          if (stepsLeft > 0) stepWorld(world, input);
          stepsLeft -= 1;
        });
      }
      return world;
    };
    const smooth = drive(1 / 144);
    const choppy = drive(1 / 17);
    expect(choppy.cart.x).toBe(smooth.cart.x);
    expect(choppy.cart.z).toBe(smooth.cart.z);
    expect(choppy.cart.h).toBe(smooth.cart.h);
  });
});

describe("the camera's line of sight", () => {
  it("is fully clear across open deck", () => {
    expect(clearFraction(BENCH.walls, 0, 0, 0, 8)).toBe(1);
    expect(clearFraction(BENCH.walls, -20, 5, 20, 5)).toBe(1);
  });

  it("stops at the pegboard when the cart has its back to it", () => {
    // Cart 2 units in front of the pegboard face, camera wanted 8 units behind it.
    const clear = clearFraction(BENCH.walls, 0, -11, 0, -19);
    expect(clear).toBeCloseTo(2 / 8, 6);
    // With a margin the camera stops that much sooner.
    expect(clearFraction(BENCH.walls, 0, -11, 0, -19, 0.5)).toBeCloseTo(1.5 / 8, 6);
  });

  it("sees a rotated wall where it really is", () => {
    const books = BENCH.walls.find((wall) => wall.id === "books")!;
    const clear = clearFraction(BENCH.walls, books.x, books.z + 8, books.x, books.z - 8);
    const hitZ = books.z + 8 - clear * 16;
    expect(clear).toBeLessThan(1);
    expect(distanceToWall(books, books.x, hitZ)).toBeCloseTo(0, 6);
    expect(distanceToWall(books, books.x, hitZ + 0.05)).toBeGreaterThan(0);
  });

  it("ignores a wall that is beside the line, not across it", () => {
    const toolbox = BENCH.walls.find((wall) => wall.id === "toolbox")!;
    expect(clearFraction([toolbox], 0, -5, 20, -5)).toBe(1);
    expect(clearFraction([toolbox], 0, -8, 20, -8)).toBeLessThan(1);
  });
});
