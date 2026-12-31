/**
 * Handling numbers for the cart. Speeds are units per second, angles are
 * radians, times are seconds. These are a first guess: nobody has judged the
 * feel by hand yet, so expect them to move after a playtest.
 */
export const TUNING = {
  /** Fixed simulation step. Small enough that the cart cannot skip a wall. */
  fixedDt: 1 / 120,

  topSpeed: 16,
  accel: 14,
  /** Deceleration with no pedal held. */
  coastDecel: 5,
  brakeDecel: 30,
  /** Holding the brake at a standstill backs the cart up. */
  reverseSpeed: 6,
  reverseAccel: 12,

  /** Yaw rate at full steer once the cart is moving properly. */
  yawRate: 2.6,
  /** Below this speed the steering fades out, so the cart is not a turret. */
  steerFullSpeed: 3.5,
  /** Share of the yaw rate left at top speed. */
  highSpeedSteer: 0.7,
  /** How fast the wheels follow the stick or the keys (per second). */
  steerResponse: 7,

  /** How fast sideways speed is scrubbed off (per second). */
  grip: 10,
  /** The same, while sliding. Lower means a longer slide. */
  slideGrip: 1.8,
  /** Braking while turning above this forward speed starts a slide. */
  slideMinSpeed: 7,
  /** How much steer counts as "turning" for a slide. */
  slideSteer: 0.35,
  /** Grip stays low for this long after the last slide input. */
  slideWindow: 0.5,
  /** The nose comes round faster in a slide. */
  slideYawBoost: 1.5,
  /** The brake bites less in a slide, so the slide carries speed. */
  slideBrakeScale: 0.45,

  /** Collision radius of the cart. */
  cartRadius: 0.85,
  /** How much of the speed into a wall comes back out. */
  wallBounce: 0.3,
  /** A wall contact harder than this counts as a hit (for the readout). */
  wallHitSpeed: 2,

  gravity: 30,
  /** A falling cart respawns after this long, or this far down. */
  fallTime: 1.3,
  fallDepth: 14,

  /** Match clock, from docs/match-rules.md. */
  clockSeconds: 180,
} as const;

export type Tuning = typeof TUNING;
