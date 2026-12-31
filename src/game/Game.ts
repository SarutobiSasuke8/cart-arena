/**
 * Owns one running game: the world, the input, the renderer and the frame
 * loop. React creates one of these per canvas and listens for HUD changes.
 */
import { BenchScene, type CartPose } from "../render/benchScene";
import { BENCH } from "../sim/arena";
import { TUNING } from "../sim/tuning";
import { createWorld, FixedStepper, forwardSpeed, isSliding, speedOf, startMatch, stepWorld, type DriveInput, type MatchStatus, type World } from "../sim/world";
import { InputState } from "./input";

/** The slice of game state the HUD draws. Changes a few times a second, not every frame. */
export interface HudState {
  status: MatchStatus;
  /** Whole seconds left on the clock, rounded up. */
  secondsLeft: number;
  marksVisited: number;
  marksTotal: number;
  tours: number;
  falls: number;
  sliding: boolean;
}

export interface GameOptions {
  /** Clock length in seconds. Only the smoke test changes this, through ?clock=. */
  clockSeconds?: number;
}

interface Pose {
  x: number;
  y: number;
  z: number;
  h: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let delta = (b - a) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

function sameHud(a: HudState, b: HudState): boolean {
  return (
    a.status === b.status &&
    a.secondsLeft === b.secondsLeft &&
    a.marksVisited === b.marksVisited &&
    a.marksTotal === b.marksTotal &&
    a.tours === b.tours &&
    a.falls === b.falls &&
    a.sliding === b.sliding
  );
}

export class Game {
  private readonly world: World;
  private readonly scene: BenchScene;
  private readonly input: InputState;
  private readonly stepper = new FixedStepper();
  private readonly listeners = new Set<(hud: HudState) => void>();
  private readonly resizeObserver: ResizeObserver;
  private hud: HudState;
  private previous: Pose;
  private lastInput: DriveInput = { throttle: 0, brake: false, steer: 0 };
  private raf = 0;
  private lastFrameTime = 0;
  private frames = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, options: GameOptions = {}) {
    this.world = createWorld({ arena: BENCH, clockSeconds: options.clockSeconds ?? TUNING.clockSeconds });
    this.scene = new BenchScene(canvas, this.world.arena);
    this.input = new InputState({
      onConfirm: () => this.confirm(),
      onRestart: () => this.restart(),
      confirmWithSpace: () => this.world.status !== "driving",
    });
    this.previous = this.poseOf();
    this.hud = this.readHud();
    this.scene.snapCamera(this.world.cart.h);
    this.scene.resize();
    this.resizeObserver = new ResizeObserver(() => this.scene.resize());
    this.resizeObserver.observe(canvas);
    if (import.meta.env.DEV) this.installDebug();
    this.raf = requestAnimationFrame(this.onFrame);
  }

  /** Start from the menu, or drive again after the clock has run out. */
  confirm(): void {
    if (this.world.status !== "driving") this.restart();
  }

  /** Fresh match: cart on the pad, clock full, counters at zero. */
  restart(): void {
    startMatch(this.world);
    this.stepper.reset();
    this.previous = this.poseOf();
    this.scene.snapCamera(this.world.cart.h);
    this.publish();
  }

  setStick(x: number, y: number): void {
    this.input.setStick(x, y);
  }

  setBrake(pressed: boolean): void {
    this.input.setBrake(pressed);
  }

  getHud(): HudState {
    return this.hud;
  }

  subscribe(listener: (hud: HudState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.input.dispose();
    this.listeners.clear();
    this.scene.dispose();
    const host = window as unknown as { __CART_ARENA__?: { owner?: Game } };
    if (host.__CART_ARENA__?.owner === this) delete host.__CART_ARENA__;
  }

  private poseOf(): Pose {
    const { x, y, z, h } = this.world.cart;
    return { x, y, z, h };
  }

  private readHud(): HudState {
    const world = this.world;
    return {
      status: world.status,
      secondsLeft: Math.ceil(world.timeLeft - 1e-9),
      marksVisited: world.visited.filter(Boolean).length,
      marksTotal: world.visited.length,
      tours: world.tours,
      falls: world.falls,
      sliding: isSliding(world.cart),
    };
  }

  private publish(): void {
    const next = this.readHud();
    if (sameHud(next, this.hud)) return;
    this.hud = next;
    for (const listener of this.listeners) listener(next);
  }

  private readonly onFrame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.onFrame);
    const frameSeconds = this.lastFrameTime === 0 ? 0 : Math.max(0, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    const input = this.input.read();
    this.lastInput = input;
    const world = this.world;
    let teleported = false;
    const blend = this.stepper.advance(frameSeconds, () => {
      const fallsBefore = world.falls;
      this.previous = this.poseOf();
      stepWorld(world, input);
      if (world.falls !== fallsBefore) teleported = true;
    });
    if (teleported) {
      // A respawn is a jump, not a move: do not blend across it.
      this.previous = this.poseOf();
      this.scene.snapCamera(world.cart.h);
    }

    const cart = world.cart;
    const from = this.previous;
    const forward = forwardSpeed(cart);
    const lateral = cart.vx * Math.cos(cart.h) + cart.vz * Math.sin(cart.h);
    const pose: CartPose = {
      x: lerp(from.x, cart.x, blend),
      y: lerp(from.y, cart.y, blend),
      z: lerp(from.z, cart.z, blend),
      h: lerpAngle(from.h, cart.h, blend),
      steer: cart.steer,
      lateral,
      forward,
      airborne: cart.airborne,
      fallTimer: cart.fallTimer,
    };
    this.scene.setVisited(world.visited);
    this.scene.render(pose, Math.min(frameSeconds, FixedStepper.maxFrame));
    this.frames += 1;
    this.publish();
  };

  /**
   * Read-only window into the game for the smoke test (dev server only).
   * It reports state. It does not drive the cart: the test has to use real
   * key and touch events for that.
   */
  private installDebug(): void {
    const host = window as unknown as { __CART_ARENA__?: unknown };
    host.__CART_ARENA__ = {
      owner: this,
      frames: () => this.frames,
      cameraRight: () => this.scene.cameraRight(),
      state: () => {
        const world = this.world;
        const cart = world.cart;
        return {
          status: world.status,
          clockSeconds: world.clockSeconds,
          timeLeft: world.timeLeft,
          elapsed: world.elapsed,
          tick: world.tick,
          x: cart.x,
          y: cart.y,
          z: cart.z,
          h: cart.h,
          speed: speedOf(cart),
          forward: forwardSpeed(cart),
          steer: cart.steer,
          sliding: isSliding(cart),
          airborne: cart.airborne,
          falls: world.falls,
          slides: world.slides,
          wallHits: world.wallHits,
          visited: [...world.visited],
          tours: world.tours,
          input: { ...this.lastInput },
          camera: this.scene.cameraPosition(),
          arena: {
            halfW: world.arena.halfW,
            halfD: world.arena.halfD,
            pad: { ...world.arena.pad },
            marks: world.arena.marks.map((mark) => ({ ...mark })),
            cartRadius: TUNING.cartRadius,
          },
        };
      },
    };
  }
}
