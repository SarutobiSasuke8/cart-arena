/**
 * Real-input browser smoke test.
 *
 * Starts the Vite dev server on its own port, drives headless Chrome or Edge
 * over the DevTools protocol, and drives the cart with REAL key, mouse and
 * touch events. The game's debug hook (window.__CART_ARENA__, dev server
 * only) is used to read state, never to move the cart.
 *
 *   npm run smoke            run every check against the dev server
 *   npm run smoke:evidence   also save screenshots to tests/evidence/
 *   npm run smoke:dist       build, then check that the built files in dist/
 *                            boot and take a real key press (a shorter run:
 *                            the debug hook is not in a production build)
 *
 * Generic checks: boots to a visible canvas, the frame loop advances, the
 * layout fits at desktop size and at 390x844, the page survives a reload,
 * and there are no console errors or failed requests. The game-specific
 * part is tests/smoke.plan.mjs.
 *
 * A pass means the input path and the rules work. It says nothing about how
 * the steering feels. That needs a person.
 */
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** Ask the operating system for a port nobody is using. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const appPort = await freePort();
const appUrl = `http://127.0.0.1:${appPort}`;
const captureEvidence = process.argv.includes("--evidence");
const distMode = process.argv.includes("--dist");
const evidenceDir = path.join(projectRoot, "tests", "evidence");
const desktopSize = { width: 1280, height: 720 };

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
}

async function firstExisting(paths) {
  for (const candidate of paths.filter(Boolean)) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  return null;
}

const NAMED_KEYS = {
  Space: { key: " ", code: "Space", vk: 32 },
  Enter: { key: "Enter", code: "Enter", vk: 13 },
  Escape: { key: "Escape", code: "Escape", vk: 27 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
};

function keyInfo(name) {
  if (NAMED_KEYS[name]) return NAMED_KEYS[name];
  if (/^[a-z]$/i.test(name)) {
    const upper = name.toUpperCase();
    return { key: name.toLowerCase(), code: `Key${upper}`, vk: upper.charCodeAt(0) };
  }
  throw new Error(`smoke: unknown key "${name}". Add it to NAMED_KEYS in scripts/browser-smoke.mjs`);
}

class CdpClient {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.pending = new Map();
    this.nextId = 0;
    this.problems = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === "Runtime.exceptionThrown") {
        const detail = message.params.exceptionDetails;
        this.problems.push(`exception: ${detail?.exception?.description ?? detail?.text ?? "unknown"}`);
        return;
      }
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
        this.problems.push(`console.error: ${message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ")}`);
        return;
      }
      if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
        this.problems.push(`browser error: ${message.params.entry.text}`);
        return;
      }
      if (message.method === "Network.responseReceived") {
        const { response } = message.params;
        if (response.status >= 400) this.problems.push(`HTTP ${response.status}: ${response.url}`);
        // Vite's dev server answers a missing file with 200 and the HTML page, so a
        // missing image, sound or JSON file shows up as HTML under a non-HTML URL.
        const pathname = new URL(response.url).pathname;
        if (response.mimeType === "text/html" && /\.(png|jpe?g|webp|gif|svg|ogg|mp3|wav|m4a|json|glb|gltf|ttf|woff2?)$/i.test(pathname)) {
          this.problems.push(`missing asset (dev server returned HTML): ${response.url}`);
        }
        return;
      }
      if (message.method === "Network.loadingFailed" && !message.params.canceled) {
        this.problems.push(`request failed: ${message.params.errorText}`);
        return;
      }
      const handler = this.pending.get(message.id);
      if (!handler) return;
      this.pending.delete(message.id);
      if (message.error) handler.reject(new Error(message.error.message));
      else handler.resolve(message.result);
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    }
    return response.result.value;
  }

  close() {
    this.socket.close();
  }
}

const results = [];

async function check(name, fn) {
  try {
    const note = await fn();
    results.push({ name, ok: true });
    console.log(`  ok    ${name}${typeof note === "string" ? `\n        ${note}` : ""}`);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(`  FAIL  ${name}\n        ${error.message}`);
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

const profileDir = await mkdtemp(path.join(tmpdir(), "cart-arena-smoke-"));
const viteBin = path.join(projectRoot, "node_modules", "vite", "bin", "vite.js");
// The dev server is this script's own child process, on its own port. It is
// stopped by handle in cleanup(), never by process name.
const serverArgs = [viteBin, ...(distMode ? ["preview"] : []), "--host", "127.0.0.1", "--port", String(appPort), "--strictPort"];
if (distMode) {
  try {
    await access(path.join(projectRoot, "dist", "index.html"));
  } catch {
    console.log("  FAIL  dist/index.html is missing. Run npm run build first (npm run smoke:dist does both).");
    process.exit(1);
  }
}
const server = spawn(process.execPath, serverArgs, {
  cwd: projectRoot,
  stdio: "ignore",
  windowsHide: true,
});
let serverExit = null;
server.on("exit", (code) => {
  serverExit = code ?? "killed";
});
let browser = null;
let client = null;

async function cleanup() {
  try {
    client?.close();
  } catch {}
  browser?.kill();
  server.kill();
  await delay(300);
  await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

try {
  if (captureEvidence) await mkdir(evidenceDir, { recursive: true });
  await waitFor(async () => {
    if (serverExit !== null) throw new Error(`the server stopped early (exit ${serverExit})`);
    return (await fetch(appUrl)).ok;
  }, distMode ? "Vite preview server" : "Vite dev server");
  const chromePath = await firstExisting([
    process.env.CHROME_PATH,
    process.platform === "win32" ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : null,
    process.platform === "win32" ? "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe" : null,
    process.platform === "win32" ? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" : null,
    process.platform === "win32" ? "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe" : null,
    process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : null,
    process.platform === "linux" ? "/usr/bin/google-chrome" : null,
    process.platform === "linux" ? "/usr/bin/google-chrome-stable" : null,
    process.platform === "linux" ? "/usr/bin/chromium" : null,
    process.platform === "linux" ? "/usr/bin/chromium-browser" : null,
  ]);
  if (!chromePath) throw new Error("Chrome or Edge was not found. Set CHROME_PATH to run the smoke test.");

  browser = spawn(
    chromePath,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      // The arena is WebGL. Use the GPU when there is one, and allow Chrome's
      // software renderer when there is not (a CI box, a remote desktop).
      // SMOKE_SOFTWARE_GL=1 forces the software renderer.
      ...(process.env.SMOKE_SOFTWARE_GL === "1" ? ["--use-angle=swiftshader"] : []),
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--no-sandbox",
      "--mute-audio",
      `--window-size=${desktopSize.width},${desktopSize.height}`,
      appUrl,
    ],
    { stdio: "ignore", windowsHide: true },
  );

  const portText = await waitFor(async () => {
    try {
      return await readFile(path.join(profileDir, "DevToolsActivePort"), "utf8");
    } catch {
      return null;
    }
  }, "DevTools port");
  const debugPort = portText.split(/\r?\n/)[0];
  const target = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    return list.find((entry) => entry.type === "page" && entry.url.startsWith(appUrl));
  }, "game page target");

  client = new CdpClient(target.webSocketDebuggerUrl);
  await client.connect();
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Network.enable");
  await client.send("Log.enable");
  await client.send("Page.bringToFront");

  const ev = (expression) => client.evaluate(expression);
  const HOOK = "window.__CART_ARENA__";
  // A production build has no debug hook, so there the HUD clock is the sign of life.
  const bootExpression = distMode
    ? `Boolean(document.querySelector('canvas')) && Boolean(document.querySelector('[data-testid="clock"]'))`
    : `Boolean(${HOOK}) && Boolean(document.querySelector('canvas'))`;

  // ---- the game's plan module (loaded first: it can set phone size and ignores)
  const planPath = path.join(projectRoot, "tests", "smoke.plan.mjs");
  let planModule = null;
  let planError = null;
  try {
    planModule = await import(pathToFileURL(planPath).href);
  } catch (error) {
    planError = error;
  }
  const phoneSize = planModule?.phone ?? { width: 390, height: 844 };
  const ignore = planModule?.ignore ?? [];

  const keyBase = (name) => {
    const info = keyInfo(name);
    return { key: info.key, code: info.code, windowsVirtualKeyCode: info.vk, nativeVirtualKeyCode: info.vk };
  };

  const layoutExpression = `(() => {
    const doc = document.documentElement;
    const r = document.querySelector('canvas').getBoundingClientRect();
    return { overflow: doc.scrollWidth > doc.clientWidth, tall: doc.scrollHeight > doc.clientHeight, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: doc.clientWidth, height: doc.clientHeight };
  })()`;

  // ---- helpers handed to the game's plan --------------------------------
  const ctx = {
    delay,
    expect,
    check,
    eval: ev,
    waitFor,
    phoneSize,
    desktopSize,
    /** Read-only snapshot of the game. */
    state: () => ev(`${HOOK}.state()`),
    frames: () => ev(`${HOOK}.frames()`),
    cameraRight: () => ev(`${HOOK}.cameraRight()`),
    /** Real key down, left held until keyUp. */
    async keyDown(name) {
      await client.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...keyBase(name) });
    },
    async keyUp(name) {
      await client.send("Input.dispatchKeyEvent", { type: "keyUp", ...keyBase(name) });
    },
    /** Press and release a real key; `hold` keeps it down for that many ms. */
    async key(name, { hold = 60 } = {}) {
      await ctx.keyDown(name);
      await delay(hold);
      await ctx.keyUp(name);
      await delay(40);
    },
    /** Real mouse click at client coordinates. */
    async click(x, y) {
      await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      await delay(80);
    },
    /**
     * Raw touch event. `type` is touchStart, touchMove or touchEnd; `points`
     * is every finger that is down, each { x, y, id }. touchEnd lifts them all.
     */
    async touch(type, points = []) {
      await client.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((point) => ({ x: point.x, y: point.y, id: point.id ?? 0 })) });
    },
    /** Real touch tap at client coordinates. */
    async tap(x, y) {
      await ctx.touch("touchStart", [{ x, y }]);
      await delay(50);
      await ctx.touch("touchEnd");
      await delay(80);
    },
    /** Centre and size of an element, in client coordinates, or null if it is not on the page. */
    box: (selector) =>
      ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      })()`),
    text: (selector) => ev(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`),
    layout: () => ev(layoutExpression),
    /** Load the page with a query string, for example ctx.goto("?clock=3"). */
    async goto(search) {
      await client.send("Page.navigate", { url: `${appUrl}/${search}` });
      await delay(300);
      await waitFor(() => ev(bootExpression), "game boot after navigation");
      await delay(400);
    },
    /**
     * Switch to a phone-sized, touch-enabled viewport, or back to desktop.
     * Pass { reload: true } so the page boots inside the new viewport, the way
     * a real phone would load it.
     */
    async viewport(kind, { reload = false } = {}) {
      if (kind !== "desktop") {
        // "phone", or an explicit { width, height } for a phone held sideways.
        const size = kind === "phone" ? phoneSize : kind;
        await client.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: true, screenWidth: size.width, screenHeight: size.height });
        await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      } else {
        await client.send("Emulation.clearDeviceMetricsOverride");
        await client.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      }
      await delay(500);
      if (reload) {
        await client.send("Page.reload");
        await delay(300);
        await waitFor(() => ev(bootExpression), "game boot after viewport reload");
        await delay(500);
      }
    },
    async shot(name) {
      if (!captureEvidence) return;
      const image = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(path.join(evidenceDir, `${name}.png`), Buffer.from(image.data, "base64"));
    },
    async reload() {
      await client.send("Page.reload");
      await delay(300);
      await waitFor(() => ev(bootExpression), "game boot after reload");
      await delay(400);
    },
  };

  // ---- generic checks ----------------------------------------------------
  console.log(`Smoke test (${distMode ? "production build in dist/" : "dev server"}): ${path.basename(projectRoot)} at ${appUrl}`);

  await check("boots to a visible canvas", async () => {
    await waitFor(() => ev(bootExpression), distMode ? "game boot (canvas and HUD clock)" : "game boot (window.__CART_ARENA__ is set on the dev server by src/game/Game.ts)");
    await delay(600);
    const rect = await ev("(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { w: r.width, h: r.height }; })()");
    expect(rect.w > 50 && rect.h > 50, `canvas is ${rect.w}x${rect.h}`);
    const canvases = await ev("document.querySelectorAll('canvas').length");
    expect(canvases === 1, `expected one canvas, found ${canvases}`);
    await ctx.shot("desktop-boot");
  });

  await check("the canvas is drawing the arena, not a blank frame", async () => {
    // Read the WebGL canvas back through a 2D canvas and count distinct colours.
    const colours = await ev(`new Promise((resolve) => requestAnimationFrame(() => {
      const source = document.querySelector('canvas');
      const copy = document.createElement('canvas');
      copy.width = 64; copy.height = 36;
      const g = copy.getContext('2d');
      g.drawImage(source, 0, 0, 64, 36);
      const data = g.getImageData(0, 0, 64, 36).data;
      const seen = new Set();
      for (let i = 0; i < data.length; i += 4) seen.add((data[i] >> 3) + ',' + (data[i + 1] >> 3) + ',' + (data[i + 2] >> 3));
      resolve(seen.size);
    }))`);
    expect(colours > 12, `only ${colours} distinct colours in the frame`);
    return `${colours} distinct colours sampled`;
  });

  if (!distMode) {
    await check("frame loop advances", async () => {
      const before = await ctx.frames();
      await delay(700);
      const after = await ctx.frames();
      expect(after > before + 5, `frames went ${before} -> ${after} in 700ms; the game loop is stalled or throttled`);
      return `${after - before} frames in 700ms`;
    });
  }

  const overflowCheck = (label) => async () => {
    const layout = await ctx.layout();
    expect(!layout.overflow, `horizontal page overflow at ${label}`);
    expect(!layout.tall, `vertical page overflow at ${label}`);
    expect(layout.left >= -1 && layout.right <= layout.width + 1, `canvas leaves the viewport horizontally at ${label} (${Math.round(layout.left)}..${Math.round(layout.right)} of ${layout.width})`);
    expect(layout.top >= -1 && layout.bottom <= layout.height + 1, `canvas leaves the viewport vertically at ${label} (${Math.round(layout.top)}..${Math.round(layout.bottom)} of ${layout.height})`);
    expect(layout.right - layout.left >= layout.width - 2, `canvas does not fill the width at ${label}`);
  };
  ctx.fits = (label) => overflowCheck(label)();

  await check(`layout fits at desktop size (${desktopSize.width}x${desktopSize.height})`, overflowCheck("desktop"));
  await ctx.viewport("phone");
  await check(`layout fits at phone size (${phoneSize.width}x${phoneSize.height})`, async () => {
    const size = await ev("({ w: window.innerWidth, h: window.innerHeight })");
    expect(size.w === phoneSize.width && size.h === phoneSize.height, `viewport is ${size.w}x${size.h}`);
    await overflowCheck(`phone ${phoneSize.width}x${phoneSize.height}`)();
  });
  await ctx.shot("phone-boot");
  await ctx.viewport("desktop");

  // ---- the game's own real-input round ----------------------------------
  if (distMode) {
    // No debug hook in a production build, so read the page like a person would.
    const clock = () => ctx.text('[data-testid="clock"]');
    await check("production build: the debug hook is not shipped", async () => {
      expect((await ev(`typeof ${HOOK}`)) === "undefined", "window.__CART_ARENA__ exists in the production build");
    });
    await check("production build: Enter starts the drive and the clock counts down (real key)", async () => {
      expect((await clock()) === "3:00", `clock reads ${await clock()} before Play`);
      expect((await ctx.box('[data-testid="overlay-ready"]')) !== null, "no start card");
      await ctx.key("Enter");
      await waitFor(async () => (await ctx.box('[data-testid="overlay-ready"]')) === null, "the start card to go away");
      await waitFor(async () => /^2:5\d$/.test(await clock()), "the clock to count down", 5000);
      return `clock reads ${await clock()}`;
    });
    await check("production build: holding W changes the picture (real key)", async () => {
      const sample = `new Promise((resolve) => requestAnimationFrame(() => {
        const copy = document.createElement('canvas');
        copy.width = 64; copy.height = 36;
        const g = copy.getContext('2d');
        g.drawImage(document.querySelector('canvas'), 0, 0, 64, 36);
        resolve(Array.from(g.getImageData(0, 0, 64, 36).data));
      }))`;
      const before = await ev(sample);
      await ctx.key("w", { hold: 900 });
      const after = await ev(sample);
      let changed = 0;
      for (let i = 0; i < before.length; i += 4) {
        if (Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]) > 24) changed += 1;
      }
      const share = changed / (before.length / 4);
      expect(share > 0.05, `only ${(share * 100).toFixed(1)}% of the frame changed while driving`);
      return `${(share * 100).toFixed(0)}% of the frame changed`;
    });
  } else if (planError) {
    await check("smoke plan loads (tests/smoke.plan.mjs)", async () => {
      throw new Error(`could not load the plan: ${planError.message}`);
    });
  } else if (typeof planModule.default === "function") {
    await planModule.default(ctx);
  } else {
    await check("smoke plan loads (tests/smoke.plan.mjs)", async () => {
      throw new Error("tests/smoke.plan.mjs has no default export function");
    });
  }

  await check("survives a reload", async () => {
    await ctx.reload();
    if (distMode) {
      expect((await ctx.box('[data-testid="overlay-ready"]')) !== null, "did not come back to the start card");
      return;
    }
    const before = await ctx.frames();
    await delay(400);
    const after = await ctx.frames();
    expect(after > before, "no frames after reload");
    expect((await ctx.state()).status === "ready", "did not come back to the start card");
  });

  await check("no console errors or failed requests", async () => {
    const problems = client.problems.filter((text) => !ignore.some((pattern) => pattern.test(text)));
    expect(problems.length === 0, `${problems.length} problem(s): ${[...new Set(problems)].slice(0, 6).join(" | ")}`);
  });
} catch (error) {
  results.push({ name: "smoke harness", ok: false, error: error.message });
  console.log(`  FAIL  smoke harness\n        ${error.message}`);
} finally {
  await cleanup();
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length === 0) console.log("This is agent-run input. It does not judge how the steering feels.");
process.exit(failed.length === 0 ? 0 : 1);
