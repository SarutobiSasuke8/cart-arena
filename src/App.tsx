import { useEffect, useRef, useState } from "react";
import { Game, type HudState } from "./game/Game";
import { TouchControls } from "./ui/TouchControls";

function formatClock(seconds: number): string {
  const whole = Math.max(0, seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * ?clock=20 shortens the clock so the smoke test can reach "time" without
 * waiting three minutes. It is a test aid, not a game setting.
 */
function clockFromUrl(): number | undefined {
  const raw = new URLSearchParams(window.location.search).get("clock");
  if (raw === null) return undefined;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 1 && seconds <= 3600 ? seconds : undefined;
}

function startsWithTouch(): boolean {
  return navigator.maxTouchPoints > 0 || window.matchMedia("(pointer: coarse)").matches;
}

export function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [touch, setTouch] = useState(startsWithTouch);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const canvas = document.createElement("canvas");
    canvas.className = "arena-canvas";
    canvas.setAttribute("aria-label", "The Bench, seen from behind your cart");
    host.appendChild(canvas);

    let game: Game;
    try {
      game = new Game(canvas, { clockSeconds: clockFromUrl() });
    } catch (error) {
      canvas.remove();
      setFailure(error instanceof Error ? error.message : String(error));
      return;
    }
    gameRef.current = game;
    setFailure(null);
    setHud(game.getHud());
    const unsubscribe = game.subscribe(setHud);
    return () => {
      unsubscribe();
      game.dispose();
      gameRef.current = null;
      canvas.remove();
    };
  }, []);

  // A laptop with a touch screen only shows the stick once it is touched.
  useEffect(() => {
    if (touch) return;
    const show = (): void => setTouch(true);
    window.addEventListener("touchstart", show, { once: true, passive: true });
    return () => window.removeEventListener("touchstart", show);
  }, [touch]);

  const driving = hud?.status === "driving";

  return (
    <div className="app">
      <div className="arena" ref={hostRef} />

      {hud && (
        <div className="hud">
          <div className="hud-brand">
            <span className="hud-title">Gutter Prix</span>
            <span className="hud-tag">Phase 1 drive slice</span>
          </div>
          <div className="hud-clock" data-testid="clock" aria-label="Time left">
            {formatClock(hud.secondsLeft)}
          </div>
          <button
            type="button"
            className="hud-restart"
            data-testid="restart"
            tabIndex={-1}
            onClick={(event) => {
              // Drop focus, or the next Space (the brake) would press this button again.
              event.currentTarget.blur();
              gameRef.current?.restart();
            }}
          >
            Restart
          </button>
          <div className="hud-readout" data-testid="readout">
            <span>
              Marks {hud.marksVisited}/{hud.marksTotal}
            </span>
            <span>Tours {hud.tours}</span>
            <span>Falls {hud.falls}</span>
            {hud.sliding && <span className="hud-slide">Slide</span>}
          </div>
        </div>
      )}

      {driving && !touch && (
        <p className="keys">
          <b>W</b> accelerate <b>S</b> brake and reverse <b>A</b> <b>D</b> steer <b>R</b> restart. Brake while turning to slide.
        </p>
      )}

      {touch && hud && (
        <TouchControls onStick={(x, y) => gameRef.current?.setStick(x, y)} onBrake={(pressed) => gameRef.current?.setBrake(pressed)} />
      )}

      {hud?.status === "ready" && (
        <div className="overlay" data-testid="overlay-ready">
          <div className="card">
            <div className="card-tape" />
            <h1>Gutter Prix</h1>
            <p className="card-sub">The Bench League. After lights-out, the workbench is a stadium.</p>
            <p>
              This is the Phase 1 drive slice: one cart, one bench, a three-minute clock. No tins, no weapons and no other carts yet. Drive over
              all six chalk marks to finish a bench tour. Go over the edge and you are put back on the pad.
            </p>
            <ul className="card-controls">
              {touch ? (
                <>
                  <li>
                    <b>Stick</b> push up to accelerate, sideways to steer
                  </li>
                  <li>
                    <b>Brake</b> slows, then reverses. Brake in a turn to slide
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <b>W</b> or <b>Up</b> accelerate
                  </li>
                  <li>
                    <b>S</b>, <b>Down</b> or <b>Space</b> brake, then reverse
                  </li>
                  <li>
                    <b>A</b> <b>D</b> or <b>Left</b> <b>Right</b> steer
                  </li>
                  <li>Brake while turning at speed to slide</li>
                </>
              )}
            </ul>
            <button type="button" className="card-play" data-testid="play" onClick={() => gameRef.current?.confirm()}>
              Play
            </button>
          </div>
        </div>
      )}

      {hud?.status === "finished" && (
        <div className="overlay" data-testid="overlay-finished">
          <div className="card">
            <div className="card-tape" />
            <h1>Time. Lights on.</h1>
            <p className="card-sub">Nothing scores in this slice. Here is what the bench saw.</p>
            <ul className="card-stats">
              <li>
                <b>{hud.tours}</b> bench {hud.tours === 1 ? "tour" : "tours"}
              </li>
              <li>
                <b>
                  {hud.marksVisited}/{hud.marksTotal}
                </b>{" "}
                marks on the next one
              </li>
              <li>
                <b>{hud.falls}</b> {hud.falls === 1 ? "fall" : "falls"} off the bench
              </li>
            </ul>
            <button type="button" className="card-play" data-testid="play" onClick={() => gameRef.current?.confirm()}>
              Drive again
            </button>
          </div>
        </div>
      )}

      {failure && (
        <div className="overlay" data-testid="overlay-failure">
          <div className="card">
            <div className="card-tape" />
            <h1>The bench did not load</h1>
            <p>This browser could not start WebGL, which the arena needs. Try a current version of Chrome, Edge, Firefox or Safari.</p>
            <p className="card-detail">{failure}</p>
          </div>
        </div>
      )}
    </div>
  );
}
