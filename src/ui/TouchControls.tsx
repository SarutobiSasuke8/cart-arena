import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

interface TouchControlsProps {
  /** Stick position, each axis -1 to 1. Up is negative y. */
  onStick(x: number, y: number): void;
  onBrake(pressed: boolean): void;
}

/** The knob reaches full travel at this share of the base radius. */
const TRAVEL = 0.62;

function capture(event: ReactPointerEvent<HTMLElement>): void {
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // Some browsers refuse capture for a pointer that has already ended.
  }
}

/** A thumb stick on the left and a brake on the right, for phones. */
export function TouchControls({ onStick, onBrake }: TouchControlsProps) {
  const baseRef = useRef<HTMLDivElement>(null);
  const stickPointer = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [braking, setBraking] = useState(false);

  const moveStick = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const base = baseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    const reach = (rect.width / 2) * TRAVEL;
    let x = (event.clientX - (rect.left + rect.width / 2)) / reach;
    let y = (event.clientY - (rect.top + rect.height / 2)) / reach;
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    setKnob({ x, y });
    onStick(x, y);
  };

  const releaseStick = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerId !== stickPointer.current) return;
    stickPointer.current = null;
    setKnob({ x: 0, y: 0 });
    onStick(0, 0);
  };

  const setBrake = (pressed: boolean): void => {
    setBraking(pressed);
    onBrake(pressed);
  };

  return (
    <div className="touch">
      <div
        className="stick"
        data-testid="stick"
        ref={baseRef}
        onPointerDown={(event) => {
          if (stickPointer.current !== null) return;
          stickPointer.current = event.pointerId;
          capture(event);
          moveStick(event);
        }}
        onPointerMove={(event) => {
          if (event.pointerId === stickPointer.current) moveStick(event);
        }}
        onPointerUp={releaseStick}
        onPointerCancel={releaseStick}
        onContextMenu={(event) => event.preventDefault()}
      >
        <div className="stick-knob" style={{ left: `${50 + knob.x * TRAVEL * 50}%`, top: `${50 + knob.y * TRAVEL * 50}%` }} />
      </div>
      <button
        type="button"
        className={braking ? "brake brake-down" : "brake"}
        data-testid="brake"
        tabIndex={-1}
        onPointerDown={(event) => {
          capture(event);
          setBrake(true);
        }}
        onPointerUp={() => setBrake(false)}
        onPointerCancel={() => setBrake(false)}
        onContextMenu={(event) => event.preventDefault()}
      >
        Brake
      </button>
    </div>
  );
}
