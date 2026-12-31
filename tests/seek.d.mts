export interface SeekTarget {
  x: number;
  z: number;
  reach: number;
}

export interface SeekState {
  x: number;
  z: number;
  h: number;
  forward: number;
}

export interface SeekOutput {
  throttle: number;
  brake: boolean;
  steer: number;
  distance: number;
  error: number;
}

export const BENCH_TOUR: SeekTarget[];

export function createSeeker(): {
  update(state: SeekState, target: { x: number; z: number }, dt: number): SeekOutput;
};
