/**
 * Smoke plan for the Phase 1 drive slice.
 *
 * Everything that moves the cart here is a REAL key, mouse or touch event
 * sent through the browser. The debug hook is read-only: it tells the test
 * where the cart is, and the test decides which keys to press, the way a
 * person watching the screen would.
 */
import { BENCH_TOUR, createSeeker } from "./seek.mjs";

const wrap = (angle) => {
  let wrapped = angle % (Math.PI * 2);
  if (wrapped > Math.PI) wrapped -= Math.PI * 2;
  if (wrapped < -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
};

export default async function plan(ctx) {
  const { check, expect, key, keyDown, keyUp, state, waitFor, delay, viewport, shot, box, text, touch, tap, click } = ctx;

  const nearPad = (s) => Math.hypot(s.x - s.arena.pad.x, s.z - s.arena.pad.z);

  /** R: fresh match, cart on the pad. */
  async function restartWithKey() {
    await key("r");
    await waitFor(async () => {
      const s = await state();
      return s.status === "driving" && s.elapsed < 0.5 && nearPad(s) < 0.5;
    }, "a fresh match after R");
  }

  // ---- real-key driver ----------------------------------------------------
  const held = { w: false, s: false, a: false, d: false };
  async function setKeys(want) {
    for (const name of Object.keys(held)) {
      if (want[name] === held[name]) continue;
      held[name] = want[name];
      if (want[name]) await keyDown(name);
      else await keyUp(name);
    }
  }
  const releaseKeys = () => setKeys({ w: false, s: false, a: false, d: false });

  /**
   * Drive through `route` with real W, A, S, D presses until `until(state)`
   * is true. Returns the last state and what was seen on the way.
   */
  async function drive(route, until, timeoutMs) {
    const seeker = createSeeker();
    const seen = { lowestY: 0, maxSpeed: 0, steps: 0, fellAt: [], cameraMinZ: Infinity };
    let wasAirborne = false;
    const deadline = Date.now() + timeoutMs;
    let leg = 0;
    let last = Date.now();
    let s = await state();
    try {
      while (Date.now() < deadline) {
        s = await state();
        seen.lowestY = Math.min(seen.lowestY, s.y);
        seen.maxSpeed = Math.max(seen.maxSpeed, s.speed);
        seen.cameraMinZ = Math.min(seen.cameraMinZ, s.camera.z);
        if (s.airborne && !wasAirborne) seen.fellAt.push(`${s.x.toFixed(1)}, ${s.z.toFixed(1)}`);
        wasAirborne = s.airborne;
        seen.steps += 1;
        if (until(s)) return { state: s, seen, done: true };
        const target = route[leg];
        if (leg < route.length - 1 && Math.hypot(target.x - s.x, target.z - s.z) < target.reach) leg += 1;
        const now = Date.now();
        const out = seeker.update(s, route[leg], Math.min(0.2, (now - last) / 1000));
        last = now;
        await setKeys({ w: out.throttle > 0, s: out.brake, a: out.steer < 0, d: out.steer > 0 });
        await delay(25);
      }
      return { state: s, seen, done: false };
    } finally {
      await releaseKeys();
    }
  }

  // ---- start ---------------------------------------------------------------
  await check("the start card is up and nothing runs before Play", async () => {
    const s = await state();
    expect(s.status === "ready", `status is ${s.status}`);
    expect((await box('[data-testid="overlay-ready"]')) !== null, "no start card");
    expect((await text('[data-testid="clock"]')) === "3:00", `clock reads ${await text('[data-testid="clock"]')}`);
    await key("w", { hold: 300 });
    const after = await state();
    expect(after.timeLeft === 180 && nearPad(after) === 0, "the cart or the clock moved before Play");
  });

  await check("Enter starts the drive and the clock counts down (real key)", async () => {
    await key("Enter");
    await waitFor(async () => (await state()).status === "driving", "status driving");
    expect((await box('[data-testid="overlay-ready"]')) === null, "start card still showing");
    const before = (await state()).timeLeft;
    await delay(1200);
    const after = (await state()).timeLeft;
    expect(after < before - 0.8 && after > before - 2, `timeLeft went ${before.toFixed(2)} -> ${after.toFixed(2)} in 1.2s`);
    const clock = await text('[data-testid="clock"]');
    expect(/^2:5\d$/.test(clock), `clock reads ${clock}`);
    await shot("desktop-driving");
    return `clock reads ${clock}`;
  });

  // ---- driving with real keys ---------------------------------------------
  await check("held W drives the cart forward (real key hold)", async () => {
    await restartWithKey();
    const before = await state();
    await key("w", { hold: 700 });
    const after = await state();
    const along = (after.x - before.x) * Math.sin(before.h) - (after.z - before.z) * Math.cos(before.h);
    expect(along > 2, `moved ${along.toFixed(2)} along its nose`);
    // The game reads its input once a frame, so give a slow machine a frame or two.
    await waitFor(async () => (await state()).input.throttle === 0, "the throttle to let go after the key came up", 2000);
    return `moved ${along.toFixed(1)} units forward`;
  });

  await check("ArrowUp does the same as W", async () => {
    await restartWithKey();
    await key("ArrowUp", { hold: 500 });
    expect(nearPad(await state()) > 1, "ArrowUp did not move the cart");
  });

  for (const [name, sign, word] of [
    ["d", 1, "right"],
    ["a", -1, "left"],
  ]) {
    await check(`${name.toUpperCase()} steers ${word} on screen, as the chase camera sees it (real keys)`, async () => {
      await restartWithKey();
      const before = await state();
      const right = await ctx.cameraRight(); // screen-right on the ground, before the turn
      await keyDown("w");
      await delay(450);
      await keyDown(name);
      await delay(650);
      await keyUp(name);
      await keyUp("w");
      const after = await state();
      const sideways = ((after.x - before.x) * right.x + (after.z - before.z) * right.z) * sign;
      const turned = wrap(after.h - before.h) * sign;
      expect(turned > 0.25, `heading turned ${turned.toFixed(2)} rad towards the ${word}`);
      expect(sideways > 0.5, `cart moved ${sideways.toFixed(2)} units to screen-${word}`);
      return `turned ${turned.toFixed(2)} rad, moved ${sideways.toFixed(1)} units to screen-${word}`;
    });
  }

  await check("S brakes harder than coasting, then backs up (real keys)", async () => {
    await restartWithKey();
    await key("w", { hold: 900 });
    const rolling = (await state()).forward;
    expect(rolling > 6, `only reached ${rolling.toFixed(1)}`);
    await key("s", { hold: 220 });
    const braked = (await state()).forward;
    expect(braked < rolling - 4, `brake took ${rolling.toFixed(1)} -> ${braked.toFixed(1)}`);
    await key("s", { hold: 1300 });
    const reversing = (await state()).forward;
    expect(reversing < -0.5, `forward speed is ${reversing.toFixed(2)} after holding S`);
    return `${rolling.toFixed(1)} -> ${braked.toFixed(1)} under brake, then ${reversing.toFixed(1)} in reverse`;
  });

  await check("braking in a turn at speed starts a slide, and the HUD says so", async () => {
    await restartWithKey();
    await keyDown("w");
    await delay(1150);
    await keyUp("w");
    await keyDown("s");
    await keyDown("a");
    await delay(200);
    const during = await state();
    const hud = await text('[data-testid="readout"]');
    await keyUp("a");
    await keyUp("s");
    expect(during.slides >= 1 && during.sliding, `slides ${during.slides}, sliding ${during.sliding}, forward ${during.forward.toFixed(1)}`);
    expect(/Slide/.test(hud), `HUD readout was "${hud}"`);
    await waitFor(async () => !(await state()).sliding, "grip to come back");
  });

  await check("the pegboard is a wall: full throttle into it and the cart stays on the bench", async () => {
    await restartWithKey();
    const hitsBefore = (await state()).wallHits;
    // Through the middle, then straight at the pegboard, well past it.
    const route = [
      { x: 0, z: 0, reach: 2 },
      { x: 0, z: -40, reach: 1 },
    ];
    const run = await drive(route, (s) => s.wallHits > hitsBefore && Math.abs(s.forward) < 1.5 && s.z < -11, 15000);
    const s = run.state;
    const face = -s.arena.halfD + s.arena.cartRadius;
    expect(run.done, `never came to rest against the pegboard (at ${s.x.toFixed(1)}, ${s.z.toFixed(2)}, hits ${s.wallHits - hitsBefore})`);
    expect(s.z >= face - 0.01 && s.z < face + 0.6, `cart centre is at z ${s.z.toFixed(3)}, the wall face is at ${face.toFixed(2)}`);
    expect(!s.airborne && s.falls === 0 && s.y === 0, "the cart left the deck");
    await shot("desktop-wall");
    return `stopped at z ${s.z.toFixed(2)} (wall face ${face.toFixed(2)}), top speed on the way ${run.seen.maxSpeed.toFixed(1)}`;
  });

  await check("the chase camera stays on the bench side of the pegboard when the cart turns its back to it", async () => {
    // The cart is nose-first against the pegboard. Drive back to the middle:
    // it has to back out and turn round with the wall right behind it.
    const run = await drive([{ x: 0, z: 2, reach: 1.5 }], (s) => Math.hypot(s.x, s.z - 2) < 1.5, 15000);
    expect(run.done, "never got back to the middle");
    expect(run.seen.cameraMinZ > -run.state.arena.halfD, `camera reached z ${run.seen.cameraMinZ.toFixed(2)}, behind the pegboard`);
    return `camera never went past z ${run.seen.cameraMinZ.toFixed(2)} (pegboard face is at -${run.state.arena.halfD})`;
  });

  await check("driving off the edge is a fall, and the cart comes back on the pad", async () => {
    await restartWithKey();
    const run = await drive([{ x: 40, z: 7, reach: 1 }], (s) => s.falls >= 1, 15000);
    expect(run.done, "never fell off the right-hand edge");
    expect(run.seen.lowestY < -0.5, `never saw the cart below the deck (lowest y ${run.seen.lowestY.toFixed(2)})`);
    const s = await state();
    expect(s.falls === 1, `falls is ${s.falls}`);
    expect(!s.airborne && s.y === 0, "still falling after the respawn");
    expect(nearPad(s) < 1, `respawned ${nearPad(s).toFixed(2)} from the pad`);
    const toCentre = wrap(Math.atan2(-s.x, s.z) - s.h);
    expect(Math.abs(toCentre) < 0.2, `respawn heading is ${toCentre.toFixed(2)} rad off the middle`);
    expect(/Falls 1/.test(await text('[data-testid="readout"]')), "HUD does not show the fall");
    return `fell to y ${run.seen.lowestY.toFixed(1)}, back on the pad`;
  });

  await check("a whole bench tour with real keys: every chalk mark, and the tour counter goes up", async () => {
    await restartWithKey();
    const started = Date.now();
    const run = await drive(BENCH_TOUR, (s) => s.tours >= 1, 120000);
    const s = run.state;
    expect(run.done, `tour not finished: marks ${s.visited.map((flag) => (flag ? "x" : ".")).join("")}, falls ${s.falls}, at ${s.x.toFixed(1)}, ${s.z.toFixed(1)}`);
    expect(s.tours === 1, `tours is ${s.tours}`);
    const hud = await text('[data-testid="readout"]');
    expect(/Tours 1/.test(hud), `HUD readout was "${hud}"`);
    expect(s.status === "driving", "the clock ran out during the tour");
    await shot("desktop-tour-done");
    const falls = s.falls === 0 ? "no falls" : `${s.falls} fall(s) at ${run.seen.fellAt.join(" and ")}`;
    return `${((Date.now() - started) / 1000).toFixed(1)}s of real key presses, ${falls}, ${Math.round(s.timeLeft)}s left on the clock`;
  });

  await check("the Restart button (real mouse click) resets the clock, the cart and the counters", async () => {
    await key("w", { hold: 400 });
    const button = await box('[data-testid="restart"]');
    expect(button !== null, "no Restart button");
    await click(button.x, button.y);
    const s = await waitFor(async () => {
      const now = await state();
      return now.elapsed < 0.6 && now.status === "driving" ? now : null;
    }, "a fresh match after the click");
    expect(s.tours === 0 && s.falls === 0 && s.visited.every((flag) => !flag), "counters were not reset");
    expect(nearPad(s) < 0.5, "cart is not on the pad");
    // Space is the brake. It must not press the button that was just clicked.
    await key("Space", { hold: 500 });
    const after = await state();
    expect(after.elapsed > 0.5, "Space restarted the match instead of braking");
    expect(after.forward < -0.5, "Space did not act as the brake");
  });

  // ---- phone: real touch ---------------------------------------------------
  await check("phone: the stick and the brake are on screen, inside the viewport", async () => {
    await viewport("phone", { reload: true });
    const stick = await box('[data-testid="stick"]');
    const brake = await box('[data-testid="brake"]');
    expect(stick !== null && brake !== null, "touch controls are missing on a touch device");
    const { width, height } = ctx.phoneSize;
    for (const [label, item] of [["stick", stick], ["brake", brake]]) {
      expect(item.left >= 0 && item.right <= width && item.top >= 0 && item.bottom <= height, `${label} leaves the viewport`);
      expect(item.width >= 80 && item.height >= 80, `${label} is too small to hit (${item.width}x${item.height})`);
      expect(item.top > height * 0.6, `${label} sits over the middle of the screen`);
    }
    expect(stick.right < brake.left, "stick and brake overlap");
    await ctx.fits("phone with touch controls");
  });

  await check("phone: a touch tap on Play starts the drive", async () => {
    const play = await box('[data-testid="play"]');
    expect(play !== null, "no Play button");
    await tap(play.x, play.y);
    await waitFor(async () => (await state()).status === "driving", "status driving after a touch tap");
    await ctx.fits("phone while driving");
  });

  await check("phone: pushing the stick up accelerates, up and right steers right (real touch)", async () => {
    const stick = await box('[data-testid="stick"]');
    const before = await state();
    await touch("touchStart", [{ x: stick.x, y: stick.y, id: 1 }]);
    for (let step = 1; step <= 6; step += 1) {
      await touch("touchMove", [{ x: stick.x, y: stick.y - step * 10, id: 1 }]);
      await delay(16);
    }
    await delay(700);
    const straight = await state();
    expect(straight.input.throttle > 0.9, `throttle is ${straight.input.throttle.toFixed(2)} with the stick up`);
    expect(Math.abs(straight.input.steer) < 0.2, `steer is ${straight.input.steer.toFixed(2)} with the stick straight up`);
    expect(straight.forward > 3, `forward speed is ${straight.forward.toFixed(1)}`);
    for (let step = 1; step <= 6; step += 1) {
      await touch("touchMove", [{ x: stick.x + step * 7, y: stick.y - 60 + step * 3, id: 1 }]);
      await delay(16);
    }
    await delay(600);
    const turning = await state();
    await shot("phone-driving");
    await touch("touchEnd");
    await delay(100);
    expect(turning.input.steer > 0.5, `steer is ${turning.input.steer.toFixed(2)} with the stick up and right`);
    expect(wrap(turning.h - straight.h) > 0.2, `heading turned ${wrap(turning.h - straight.h).toFixed(2)} rad`);
    const released = await state();
    expect(released.input.throttle === 0 && released.input.steer === 0, "the stick did not let go");
    expect(nearPad(released) > 3 && nearPad(before) < 0.5, "the cart did not leave the pad");
    return `throttle ${straight.input.throttle.toFixed(2)}, then steer ${turning.input.steer.toFixed(2)}`;
  });

  await check("phone: the brake button works with a second finger while the stick is held", async () => {
    const restart = await box('[data-testid="restart"]');
    await tap(restart.x, restart.y);
    await waitFor(async () => {
      const s = await state();
      return s.elapsed < 0.6 && nearPad(s) < 0.5;
    }, "a fresh match after a touch tap on Restart");
    const stick = await box('[data-testid="stick"]');
    const brake = await box('[data-testid="brake"]');
    const thumb = { x: stick.x, y: stick.y - 55, id: 1 };
    await touch("touchStart", [thumb]);
    await delay(900);
    const rolling = await state();
    expect(rolling.forward > 5 && !rolling.input.brake, `forward ${rolling.forward.toFixed(1)}, brake ${rolling.input.brake}`);
    await touch("touchStart", [thumb, { x: brake.x, y: brake.y, id: 2 }]);
    let braking = await state();
    try {
      braking = await waitFor(async () => {
        const s = await state();
        return s.input.brake && s.forward < rolling.forward - 3 ? s : null;
      }, "the brake to bite", 3000);
    } catch {
      braking = await state();
    }
    await touch("touchEnd");
    await delay(150);
    expect(braking.input.brake, "the brake button did not register");
    expect(braking.input.throttle > 0.9, "the stick was dropped when the second finger landed");
    expect(braking.forward < rolling.forward - 3, `brake took ${rolling.forward.toFixed(1)} -> ${braking.forward.toFixed(1)}`);
    const released = await state();
    expect(!released.input.brake && released.input.throttle === 0, "controls stuck on after the fingers lifted");
    return `${rolling.forward.toFixed(1)} -> ${braking.forward.toFixed(1)} under the brake`;
  });

  await check("phone held sideways (844x390): layout fits and the controls stay in the corners", async () => {
    const size = { width: ctx.phoneSize.height, height: ctx.phoneSize.width };
    await viewport(size);
    await delay(300);
    await ctx.fits("phone held sideways");
    const stick = await box('[data-testid="stick"]');
    const brake = await box('[data-testid="brake"]');
    const clock = await box('[data-testid="clock"]');
    for (const [label, item] of [["stick", stick], ["brake", brake], ["clock", clock]]) {
      expect(item !== null, `${label} is missing`);
      expect(item.left >= 0 && item.right <= size.width && item.top >= 0 && item.bottom <= size.height, `${label} leaves the viewport`);
    }
    expect(stick.right < size.width * 0.35 && brake.left > size.width * 0.65, "the controls crowd the middle of the screen");
    expect(clock.bottom < stick.top && clock.bottom < brake.top, "the clock overlaps the controls");
    await shot("phone-sideways");
  });

  // ---- the clock runs out --------------------------------------------------
  await check("when the clock runs out the drive stops, and Enter starts a new one", async () => {
    await viewport("desktop");
    await ctx.goto("?clock=3"); // test aid: a three-second clock
    expect((await text('[data-testid="clock"]')) === "0:03", `clock reads ${await text('[data-testid="clock"]')}`);
    await key("Enter");
    await keyDown("w");
    await waitFor(async () => (await state()).status === "finished", "status finished", 8000);
    await keyUp("w");
    expect((await box('[data-testid="overlay-finished"]')) !== null, "no time-up card");
    expect((await text('[data-testid="clock"]')) === "0:00", `clock reads ${await text('[data-testid="clock"]')}`);
    const stopped = await state();
    await key("w", { hold: 400 });
    const still = await state();
    expect(still.x === stopped.x && still.z === stopped.z, "the cart still drives after time is up");
    await shot("desktop-time-up");
    await key("Enter");
    const again = await waitFor(async () => {
      const s = await state();
      return s.status === "driving" ? s : null;
    }, "a new drive after Enter");
    expect(again.timeLeft > 2 && nearPad(again) < 0.5, "the new drive did not start fresh");
    expect((await box('[data-testid="overlay-finished"]')) === null, "time-up card still showing");
  });
}
