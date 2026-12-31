/**
 * The drive simulation. Pure TypeScript: no DOM, no three.js, no timers.
 *
 * The cart is a circle on a plane. Walls are boxes. The world only ever moves
 * in fixed steps (TUNING.fixedDt), so a slow frame cannot push the cart
 * through a wall.
 *
 * Heading convention, used everywhere:
 *   forward(h) = ( sin h, -cos h )   in (x, z)
 *   right(h)   = ( cos h,  sin h )
 * so h = 0 drives towards the pegboard, and a larger h turns the nose to the
 * right as seen from a camera behind the cart.
 */
import { BENCH, headingToCentre, type Arena } from "./arena";
import { TUNING } from "./tuning";

export interface DriveInput {
  /** 0 to 1. */
  throttle: number;
  brake: boolean;
  /** -1 is full left, +1 is full right. */
  steer: number;
}

export const NO_INPUT: DriveInput = { throttle: 0, brake: false, steer: 0 };

export type MatchStatus = "ready" | "driving" | "finished";

export interface CartState {
  x: number;
  z: number;
  /** Height above the deck. 0 while driving, negative while falling. */
  y: number;
  h: number;
  vx: number;
  vz: number;
  vy: number;
  /** Smoothed steering, -1 to 1. */
  steer: number;
  /** Seconds of reduced grip left. Above 0 means the cart is sliding. */
  slideTimer: number;
  airborne: boolean;
  fallTimer: number;
}

export interface World {
  arena: Arena;
  status: MatchStatus;
  clockSeconds: number;
  elapsed: number;
  timeLeft: number;
  tick: number;
  cart: CartState;
  falls: number;
  slides: number;
  wallHits: number;
  /** One flag per arena mark. */
  visited: boolean[];
  tours: number;
  /**
   * The mark that finished the last tour. It does not count towards the next
   * tour until the cart has driven off it. -1 when there is none.
   */
  restingMark: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function approach(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(target, value + maxDelta);
  return Math.max(target, value - maxDelta);
}

function padCart(arena: Arena): CartState {
  return {
    x: arena.pad.x,
    z: arena.pad.z,
    y: 0,
    h: headingToCentre(arena.pad.x, arena.pad.z),
    vx: 0,
    vz: 0,
    vy: 0,
    steer: 0,
    slideTimer: 0,
    airborne: false,
    fallTimer: 0,
  };
}

export function createWorld(options: { arena?: Arena; clockSeconds?: number } = {}): World {
  const arena = options.arena ?? BENCH;
  const clockSeconds = options.clockSeconds ?? TUNING.clockSeconds;
  return {
    arena,
    status: "ready",
    clockSeconds,
    elapsed: 0,
    timeLeft: clockSeconds,
    tick: 0,
    cart: padCart(arena),
    falls: 0,
    slides: 0,
    wallHits: 0,
    visited: arena.marks.map(() => false),
    tours: 0,
    restingMark: -1,
  };
}

/** Put everything back to a fresh match and start the clock. */
export function startMatch(world: World): void {
  world.status = "driving";
  world.elapsed = 0;
  world.timeLeft = world.clockSeconds;
  world.cart = padCart(world.arena);
  world.falls = 0;
  world.slides = 0;
  world.wallHits = 0;
  world.visited = world.arena.marks.map(() => false);
  world.tours = 0;
  world.restingMark = -1;
}

export function isSliding(cart: CartState): boolean {
  return cart.slideTimer > 0;
}

export function forwardSpeed(cart: CartState): number {
  return cart.vx * Math.sin(cart.h) - cart.vz * Math.cos(cart.h);
}

export function speedOf(cart: CartState): number {
  return Math.hypot(cart.vx, cart.vz);
}

function steerAuthority(speed: number): number {
  const { steerFullSpeed, topSpeed, highSpeedSteer } = TUNING;
  if (speed < steerFullSpeed) return speed / steerFullSpeed;
  const t = clamp((speed - steerFullSpeed) / (topSpeed - steerFullSpeed), 0, 1);
  return 1 + (highSpeedSteer - 1) * t;
}

function respawn(world: World): void {
  world.cart = padCart(world.arena);
  world.falls += 1;
}

function stepFalling(world: World, dt: number): void {
  const cart = world.cart;
  cart.vy -= TUNING.gravity * dt;
  cart.y += cart.vy * dt;
  cart.x += cart.vx * dt;
  cart.z += cart.vz * dt;
  cart.fallTimer += dt;
  if (cart.fallTimer >= TUNING.fallTime || cart.y <= -TUNING.fallDepth) respawn(world);
}

function resolveWalls(world: World): void {
  const cart = world.cart;
  const radius = TUNING.cartRadius;
  for (const wall of world.arena.walls) {
    const cos = Math.cos(wall.rot);
    const sin = Math.sin(wall.rot);
    const dx = cart.x - wall.x;
    const dz = cart.z - wall.z;
    // Cart centre in the wall's own frame.
    const lx = dx * cos + dz * sin;
    const lz = -dx * sin + dz * cos;
    const nearX = clamp(lx, -wall.halfW, wall.halfW);
    const nearZ = clamp(lz, -wall.halfD, wall.halfD);
    let nx = lx - nearX;
    let nz = lz - nearZ;
    const distSq = nx * nx + nz * nz;
    if (distSq >= radius * radius) continue;

    let push: number;
    if (distSq > 1e-12) {
      const dist = Math.sqrt(distSq);
      nx /= dist;
      nz /= dist;
      push = radius - dist;
    } else {
      // The centre is inside the box. Leave by the nearest face.
      const gapX = wall.halfW - Math.abs(lx);
      const gapZ = wall.halfD - Math.abs(lz);
      if (gapX < gapZ) {
        nx = lx < 0 ? -1 : 1;
        nz = 0;
        push = radius + gapX;
      } else {
        nx = 0;
        nz = lz < 0 ? -1 : 1;
        push = radius + gapZ;
      }
    }

    // Back to arena axes.
    const wnx = nx * cos - nz * sin;
    const wnz = nx * sin + nz * cos;
    cart.x += wnx * push;
    cart.z += wnz * push;
    const into = cart.vx * wnx + cart.vz * wnz;
    if (into < 0) {
      if (-into > TUNING.wallHitSpeed) world.wallHits += 1;
      cart.vx -= (1 + TUNING.wallBounce) * into * wnx;
      cart.vz -= (1 + TUNING.wallBounce) * into * wnz;
    }
  }
}

function stepDriving(world: World, input: DriveInput, dt: number): void {
  const cart = world.cart;
  const throttle = clamp(input.throttle, 0, 1);
  const steerInput = clamp(input.steer, -1, 1);
  const brake = input.brake;

  cart.steer = approach(cart.steer, steerInput, TUNING.steerResponse * dt);

  // Slide: braking while turning, above a speed threshold, drops the grip for
  // a short window. Holding both keeps the window open.
  const forwardBefore = forwardSpeed(cart);
  if (brake && Math.abs(steerInput) >= TUNING.slideSteer && forwardBefore > TUNING.slideMinSpeed) {
    if (cart.slideTimer <= 0) world.slides += 1;
    cart.slideTimer = TUNING.slideWindow;
  } else {
    cart.slideTimer = Math.max(0, cart.slideTimer - dt);
  }
  const sliding = cart.slideTimer > 0;

  // Steering. It scales with speed, and flips when the cart is backing up,
  // the way a real axle does.
  const direction = forwardBefore >= 0 ? 1 : -1;
  const yaw = cart.steer * TUNING.yawRate * steerAuthority(Math.abs(forwardBefore)) * (sliding ? TUNING.slideYawBoost : 1);
  cart.h += yaw * direction * dt;

  // Split the velocity along the new heading.
  const fx = Math.sin(cart.h);
  const fz = -Math.cos(cart.h);
  const rx = Math.cos(cart.h);
  const rz = Math.sin(cart.h);
  let forward = cart.vx * fx + cart.vz * fz;
  let lateral = cart.vx * rx + cart.vz * rz;

  if (brake) {
    if (forward > 0.2) {
      forward = Math.max(0, forward - TUNING.brakeDecel * (sliding ? TUNING.slideBrakeScale : 1) * dt);
    } else {
      forward = Math.max(-TUNING.reverseSpeed, forward - TUNING.reverseAccel * dt);
    }
  } else if (throttle > 0) {
    const target = TUNING.topSpeed * throttle;
    if (forward < 0) {
      forward = Math.min(0, forward + TUNING.brakeDecel * dt);
    } else if (forward < target) {
      const ratio = forward / target;
      forward = Math.min(target, forward + TUNING.accel * throttle * (1 - ratio * ratio * 0.85) * dt);
    } else {
      forward = approach(forward, target, TUNING.coastDecel * dt);
    }
  } else {
    forward = approach(forward, 0, TUNING.coastDecel * dt);
  }

  lateral *= Math.exp(-(sliding ? TUNING.slideGrip : TUNING.grip) * dt);

  cart.vx = fx * forward + rx * lateral;
  cart.vz = fz * forward + rz * lateral;
  cart.x += cart.vx * dt;
  cart.z += cart.vz * dt;

  resolveWalls(world);

  // Past the edge of the deck there is nothing to stand on.
  if (Math.abs(cart.x) > world.arena.halfW || Math.abs(cart.z) > world.arena.halfD) {
    cart.airborne = true;
    cart.fallTimer = 0;
    cart.vy = 0;
    cart.slideTimer = 0;
  }
}

function updateMarks(world: World): void {
  const { marks, markRadius } = world.arena;
  const cart = world.cart;
  if (cart.airborne) return;
  for (let index = 0; index < marks.length; index += 1) {
    const dx = cart.x - marks[index].x;
    const dz = cart.z - marks[index].z;
    const onMark = dx * dx + dz * dz <= markRadius * markRadius;
    if (index === world.restingMark) {
      if (!onMark) world.restingMark = -1;
    } else if (onMark && !world.visited[index]) {
      world.visited[index] = true;
      if (world.visited.every(Boolean)) {
        world.tours += 1;
        world.visited = marks.map(() => false);
        world.restingMark = index;
        return;
      }
    }
  }
}

/** Advance the world by exactly one fixed step. */
export function stepWorld(world: World, input: DriveInput, dt: number = TUNING.fixedDt): void {
  world.tick += 1;
  if (world.status !== "driving") return;

  world.elapsed += dt;
  world.timeLeft = Math.max(0, world.clockSeconds - world.elapsed);

  if (world.cart.airborne) stepFalling(world, dt);
  else stepDriving(world, input, dt);
  updateMarks(world);

  if (world.timeLeft <= 0) world.status = "finished";
}

/**
 * Turns uneven frame times into whole fixed steps. Returns how far the world
 * is into the next step (0 to 1), for the renderer to blend with.
 */
export class FixedStepper {
  private accumulator = 0;
  /** Longest frame we will try to catch up on. */
  static readonly maxFrame = 0.25;

  advance(frameSeconds: number, step: () => void): number {
    const dt = TUNING.fixedDt;
    this.accumulator += clamp(frameSeconds, 0, FixedStepper.maxFrame);
    while (this.accumulator >= dt) {
      step();
      this.accumulator -= dt;
    }
    return this.accumulator / dt;
  }

  reset(): void {
    this.accumulator = 0;
  }
}
