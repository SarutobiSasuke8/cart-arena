# Cart Arena

Solo cart-battle arena in the browser. Original IP. The match shape is the public one everyone already knows (drive, grab a pickup, knock people out, three minutes), built as its own world, not a reskin.

The game is **Gutter Prix**. This repository holds its design documents and, so far, the Phase 1 drive slice.

## Status

| | |
|---|---|
| IP | Locked. **Gutter Prix**, the Bench League. |
| Built | **Phase 1 drive slice only.** One cart on The Bench: accelerate, brake, slide, walls, a fall-off respawn, a three-minute clock, keyboard and touch controls. |
| Not built | Tins, weapons, bots, knockouts, scoring, the results board and sound. Those are Phases 2 to 4 of the build plan. |
| Steering feel | **Not judged by a human yet.** The handling numbers are a first guess. The automated checks prove that the controls work and that the steering is the right way round. They cannot say whether the cart is good to drive. |
| Online | Out of scope until a solo match is fun. |
| Accounts | None. A best score will stay on the device once there is a score to keep. |

This is a drive slice, not a game yet. There is nothing to win.

## Read these

- [IP themes](docs/ip-themes.md): five original worlds. v1 is Gutter Prix.
- [Build plan](docs/build-plan.md): phases 0 to 5, and the line we will not cross on other games' IP.
- [Match rules](docs/match-rules.md): the numbers. Fiction can change. The clock and the knockout rule should not.

## v1 in one paragraph

You and seven bots on one arena for three minutes. One weapon at a time. Knockouts score. Falling off with no one to blame does not. When the clock ends, a board ranks the carts and your best knockout count is kept on this device.

## Run it

You need Node.js 22.12 or newer.

```
npm install
npm run dev
```

Open the address Vite prints (usually `http://localhost:5173`).

To try it on a phone on the same network, run `npm run dev -- --host` and open the Network address it prints.

## Controls

| | Keyboard | Phone |
|---|---|---|
| Accelerate | `W` or `Up` | Push the stick up |
| Steer | `A` `D` or `Left` `Right` | Push the stick sideways |
| Brake, then reverse | `S`, `Down` or `Space` | Brake button, or pull the stick back |
| Slide | Brake while turning at speed | The same |
| Start | `Enter`, `Space` or the Play button | Play button |
| Restart | `R` or the Restart button | Restart button |

## What Phase 1 asked for and what is here

From [the build plan](docs/build-plan.md), Phase 1, "The cart moves on the arena and stays on it":

| Build plan | In this slice |
|---|---|
| Chase camera. A turns left, D turns right, while moving forward. | A camera that follows behind the cart's heading. It moves in and looks down when a wall would otherwise sit between it and the cart. |
| Accelerate, brake, and a slide that is strong enough to matter. | All three. Braking while turning above a set speed drops the grip for a short window, as the match rules describe. Whether it is strong enough is for a person to say. |
| Walls and a fall-off respawn. | The pegboard, the toolbox, the vise and a stack of books are solid. Leave the deck and you fall, then come back on the marked pad facing the middle. |
| A clock on screen, even if nothing else scores yet. | 180 seconds, counting down. At zero the drive stops. |
| Keyboard on desktop. A thumb stick and a brake on a phone. | Both. |
| Tech: React, three.js, a fixed simulation step, simple physics we own. | React for the page and the HUD, three.js for the bench, a 120 steps-per-second simulation in plain TypeScript with no physics library. |

Deliberately left for later phases: tins, weapons, bots, bumping, knockouts and credit, spawn protection, scoring, the results board, the saved best score, skid marks, hit pause, camera shake and sound.

## Checks

```
npm run typecheck    TypeScript, strict
npm test             unit tests for the simulation (Vitest)
npm run build        typecheck, then a production build into dist/
npm run smoke        real-input browser test against the dev server
npm run smoke:dist   build, then a shorter real-input test against dist/
npm run verify       typecheck, unit tests, smoke, then smoke:dist
```

### The smoke test

`npm run smoke` starts the dev server on its own port, opens headless Chrome or Edge, and drives the cart with **real** key, mouse and touch events sent through the browser. The game exposes a read-only debug hook on the dev server so the test can see where the cart is. The hook cannot move the cart.

It checks that the page boots and draws, that the frame loop runs, that nothing overflows at 1280x720, 390x844 or 844x390, that there are no console errors or failed requests, and that the page survives a reload. Then it drives:

- `W` moves the cart forward. `D` turns it towards screen-right and `A` towards screen-left, measured against the chase camera.
- `S` brakes harder than coasting, then reverses. Braking in a turn starts a slide.
- Full throttle into the pegboard leaves the cart on the bench, and the camera stays on the cart's side of the wall.
- Driving off the edge is a fall, and the cart comes back on the pad.
- A complete bench tour: the test steers over all six chalk marks with real key presses and the tour counter goes up.
- On a phone-sized touch screen: the stick accelerates and steers, and the brake works with a second finger.
- A short clock runs out, the drive stops, and a new one starts.

`npm run smoke:evidence` also saves screenshots to `tests/evidence/` (not committed). Set `CHROME_PATH` if the browser is not found. Set `SMOKE_SOFTWARE_GL=1` to force Chrome's software renderer.

Adding `?clock=20` to the address shortens the clock to 20 seconds. That is a test aid, not a game setting.

A pass means the input path and the rules work. It is agent-run input and it does not replace a person driving it.

## What needs a person

- **Steering feel on a real phone.** The thumb stick has only been driven by synthetic touches. Nobody has held it.
- Steering feel on a keyboard: turn rate, grip, and whether the slide is strong enough to matter.
- Top speed and acceleration against the size of the bench.
- Whether the chase camera is comfortable, most of all when it closes in near a wall.
- Whether the stick and the brake sit where your thumbs want them, and whether they cover too much of the bench.
- Frame rate on a mid-range phone.

The handling numbers are all in `src/sim/tuning.ts`.

## Decisions in this slice that are yours to overrule

- **The bench tour.** Six chalk marks on the deck, touched in any order, add one to a tour counter. The build plan says "closed arena, not laps", and this is not a race: it is a drive-test aid that shows you have been round the whole bench, and it lets the smoke test prove the same. To remove it, empty `marks` in `src/sim/arena.ts`.
- **The pegboard** along the back edge is a wall. The IP notes list the vise and the toolbox as walls and do not say what is behind the bench.
- **The books are solid.** The IP notes call them a ramp. A ramp needs height in the physics, and the build plan asks for a cart on a plane, so for now they are an obstacle.
- **No solvent puddle, fan lane or lazy susan yet.** They are arena features with their own rules, and Phase 1 does not ask for them.
- **Holding the brake at a standstill reverses.** The match rules do not say how the player backs away from a wall.
- **On a phone the stick also accelerates.** The build plan gives the phone a stick and a brake and no accelerator.
- **The clock only runs while the page is in front.** A hidden tab pauses the drive.

## Where things are

```
src/sim/        the simulation: arena data, handling numbers, the fixed-step world. No DOM, no three.js.
src/render/     three.js scene, cart model and code-drawn textures
src/game/       the frame loop and the keyboard and touch input
src/ui/         the touch controls
src/App.tsx     the page: canvas, HUD, start and time-up cards
tests/          unit tests, the smoke plan and the test driver they share
scripts/        the smoke test harness
docs/           the design documents
```

## Third-party material

There are no third-party art, audio, font or model files in this repository. Every shape is built from three.js primitives and every texture is drawn in code (`src/render/textures.ts`).

Code dependencies, all installed from npm: React and React DOM (MIT), three.js (MIT), Vite and its React plugin (MIT), Vitest (MIT), TypeScript (Apache-2.0) and the React and three.js type definitions (MIT).
