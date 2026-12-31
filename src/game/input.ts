/**
 * Turns keys and touches into one DriveInput for the simulation.
 *
 * Keyboard: W or Up accelerates, S, Down or Space brakes, A and D (or Left
 * and Right) steer. Touch: a thumb stick and a brake button, fed in by the
 * React controls through setStick and setBrake.
 */
import type { DriveInput } from "../sim/world";

const ACCELERATE = new Set(["KeyW", "ArrowUp"]);
const BRAKE = new Set(["KeyS", "ArrowDown", "Space"]);
const LEFT = new Set(["KeyA", "ArrowLeft"]);
const RIGHT = new Set(["KeyD", "ArrowRight"]);
const DRIVE_KEYS = new Set([...ACCELERATE, ...BRAKE, ...LEFT, ...RIGHT]);

/** Stick travel inside this radius is ignored, so a resting thumb does nothing. */
const STICK_DEADZONE = 0.14;

export interface InputCallbacks {
  /** Enter or Space: start, or drive again once the clock has run out. */
  onConfirm(): void;
  /** R: restart at any time. */
  onRestart(): void;
  /** True while the game should swallow Space as "confirm" instead of "brake". */
  confirmWithSpace(): boolean;
}

export class InputState {
  private readonly held = new Set<string>();
  private stickX = 0;
  private stickY = 0;
  private touchBrake = false;

  constructor(private readonly callbacks: InputCallbacks) {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
  }

  dispose(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
  }

  /** Thumb stick position, each axis -1 to 1. Up on the stick is negative y. */
  setStick(x: number, y: number): void {
    this.stickX = x;
    this.stickY = y;
  }

  setBrake(pressed: boolean): void {
    this.touchBrake = pressed;
  }

  /** Let go of everything, for a restart or when the page loses focus. */
  clear(): void {
    this.held.clear();
    this.stickX = 0;
    this.stickY = 0;
    this.touchBrake = false;
  }

  read(): DriveInput {
    const has = (codes: Set<string>): boolean => {
      for (const code of codes) if (this.held.has(code)) return true;
      return false;
    };
    let steer = (has(RIGHT) ? 1 : 0) - (has(LEFT) ? 1 : 0);
    let throttle = has(ACCELERATE) ? 1 : 0;
    let brake = has(BRAKE);

    // The stick: sideways steers, forwards accelerates, hard back brakes.
    const travel = Math.hypot(this.stickX, this.stickY);
    if (travel > STICK_DEADZONE) {
      const scale = 1.45;
      steer += Math.max(-1, Math.min(1, this.stickX * scale));
      throttle = Math.max(throttle, Math.max(0, Math.min(1, -this.stickY * scale)));
      if (this.stickY > 0.55) brake = true;
    }
    if (this.touchBrake) brake = true;

    return { throttle, brake, steer: Math.max(-1, Math.min(1, steer)) };
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "KeyR") {
      if (!event.repeat) this.callbacks.onRestart();
      return;
    }
    if (event.code === "Enter" || (event.code === "Space" && this.callbacks.confirmWithSpace())) {
      // A focused button already turns Enter and Space into a click.
      if (event.target instanceof HTMLButtonElement) return;
      event.preventDefault();
      if (!event.repeat) this.callbacks.onConfirm();
      return;
    }
    if (DRIVE_KEYS.has(event.code)) {
      // Arrows and Space would otherwise scroll the page.
      event.preventDefault();
      this.held.add(event.code);
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.held.clear();
  };
}
