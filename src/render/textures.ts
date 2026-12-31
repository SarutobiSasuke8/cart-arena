/**
 * Every texture in the game is drawn here, in code, on a 2D canvas.
 * There are no image files in the repository.
 */
import * as THREE from "three";

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  return { canvas, ctx };
}

/** Small repeatable random source, so the bench looks the same on every load. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function finish(canvas: HTMLCanvasElement, repeatX: number, repeatY: number): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Plywood deck: tan sheet with long grain lines and a few knots. */
export function plywoodTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 512);
  const random = seeded(19);
  ctx.fillStyle = "#c9a36b";
  ctx.fillRect(0, 0, 512, 512);
  for (let line = 0; line < 150; line += 1) {
    const y = random() * 512;
    const wobble = 2 + random() * 5;
    ctx.strokeStyle = random() > 0.5 ? "rgba(120, 82, 40, 0.20)" : "rgba(235, 205, 150, 0.22)";
    ctx.lineWidth = 0.6 + random() * 1.8;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) ctx.lineTo(x, y + Math.sin(x / 70 + line) * wobble);
    ctx.stroke();
  }
  for (let knot = 0; knot < 5; knot += 1) {
    const x = random() * 512;
    const y = random() * 512;
    for (let ring = 5; ring > 0; ring -= 1) {
      ctx.strokeStyle = `rgba(96, 62, 28, ${0.1 + ring * 0.03})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(x, y, ring * 5, ring * 2.4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  return finish(canvas, 4, 2.4);
}

/** Pegboard: hardboard brown with a grid of holes. */
export function pegboardTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 128);
  ctx.fillStyle = "#8a6a45";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#3d2c1a";
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      ctx.beginPath();
      ctx.arc(16 + column * 32, 16 + row * 32, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return finish(canvas, 22, 3);
}

/** Safety tape: yellow and black diagonal stripes. */
export function tapeTexture(repeat: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(64, 64);
  ctx.fillStyle = "#f2c230";
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = "#1c1a17";
  for (let stripe = -64; stripe < 128; stripe += 32) {
    ctx.beginPath();
    ctx.moveTo(stripe, 64);
    ctx.lineTo(stripe + 16, 64);
    ctx.lineTo(stripe + 80, 0);
    ctx.lineTo(stripe + 64, 0);
    ctx.closePath();
    ctx.fill();
  }
  return finish(canvas, repeat, 1);
}

/** Soft round shadow that sits under the cart. */
export function blobShadowTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 128);
  const gradient = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  gradient.addColorStop(0, "rgba(0, 0, 0, 0.55)");
  gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
