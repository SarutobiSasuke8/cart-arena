/**
 * Draws The Bench and the player's cart with three.js.
 *
 * It only reads the simulation. Sim (x, z) maps straight onto three.js
 * (x, z), with y up. A heading h becomes rotation.y = -h.
 */
import * as THREE from "three";
import { clearFraction, type Arena, type Wall } from "../sim/arena";
import { buildCart, type CartModel } from "./cartModel";
import { blobShadowTexture, pegboardTexture, plywoodTexture, tapeTexture } from "./textures";

/** What the renderer needs to know about the cart for one frame. */
export interface CartPose {
  x: number;
  y: number;
  z: number;
  h: number;
  steer: number;
  /** Sideways speed, for the body lean. */
  lateral: number;
  forward: number;
  airborne: boolean;
  fallTimer: number;
}

const CAMERA = {
  distance: 7.4,
  height: 4.1,
  lookAhead: 2.6,
  lookHeight: 0.7,
  /** How fast the camera swings in behind the cart (per second). */
  follow: 5.5,
  /** Keep the camera this far clear of a wall. */
  wallMargin: 0.45,
  /** With a wall right behind the cart, the camera closes to this share of its distance... */
  minBoom: 0.14,
  /** ...and rises by this much, to look down over the cart instead. */
  liftWhenClose: 3.2,
  /** How fast it eases back out once the wall is gone (per second). */
  boomRelease: 3,
  /** Vertical field of view on a wide screen. */
  fov: 58,
  /** On a tall screen, keep at least this much horizontal view. */
  minHorizontalFov: 50,
  maxFov: 84,
};

function wrapAngle(angle: number): number {
  let wrapped = angle % (Math.PI * 2);
  if (wrapped > Math.PI) wrapped -= Math.PI * 2;
  if (wrapped < -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

function standard(color: number, roughness = 0.7, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function box(width: number, height: number, depth: number, material: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
}

export class BenchScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(CAMERA.fov, 16 / 9, 0.1, 220);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly cart: CartModel;
  private readonly shadow: THREE.Mesh;
  private readonly markDiscs: THREE.Mesh[] = [];
  private cameraHeading = 0;
  /** 1 is the full chase distance. Less when a wall is in the way. */
  private boom = 1;
  private cameraReady = false;
  private wheelSpin = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly arena: Arena,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene.background = new THREE.Color(0x1b1612);
    this.scene.fog = new THREE.Fog(0x1b1612, 60, 150);

    this.addLights();
    this.addDeck();
    for (const wall of arena.walls) this.addWall(wall);
    this.addPad();
    this.addMarks();

    this.cart = buildCart();
    this.scene.add(this.cart.root);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 2.6),
      new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.02;
    this.scene.add(this.shadow);
  }

  private addLights(): void {
    // A warm bench lamp over a dim, closed shop.
    this.scene.add(new THREE.HemisphereLight(0xffe2b0, 0x2a2018, 1.15));
    const lamp = new THREE.DirectionalLight(0xffd28a, 2.1);
    lamp.position.set(-12, 30, 16);
    this.scene.add(lamp);
    const fill = new THREE.DirectionalLight(0x8fa6c8, 0.35);
    fill.position.set(18, 12, -20);
    this.scene.add(fill);
  }

  private addDeck(): void {
    const { halfW, halfD } = this.arena;
    const thickness = 1.4;
    const top = new THREE.MeshStandardMaterial({ map: plywoodTexture(), roughness: 0.85 });
    const side = standard(0x9a7748, 0.9);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, thickness, halfD * 2), [side, side, top, side, side, side]);
    deck.position.y = -thickness / 2;
    this.scene.add(deck);

    // Bench legs and the shop floor far below, so a fall has somewhere to go.
    const legMaterial = standard(0x5b4630, 0.9);
    for (const x of [-halfW + 2, halfW - 2]) {
      for (const z of [-halfD + 2, halfD - 2]) {
        const leg = box(2, 28, 2, legMaterial);
        leg.position.set(x, -thickness - 14, z);
        this.scene.add(leg);
      }
    }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), standard(0x2b241d, 1));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -29;
    this.scene.add(floor);

    // Safety tape along the three open edges.
    const tapeWidth = 0.7;
    const addTape = (length: number, x: number, z: number, alongX: boolean): void => {
      const material = new THREE.MeshStandardMaterial({ map: tapeTexture(length / 1.4), roughness: 0.7 });
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(length, tapeWidth), material);
      strip.rotation.x = -Math.PI / 2;
      if (!alongX) strip.rotation.z = Math.PI / 2;
      strip.position.set(x, 0.012, z);
      this.scene.add(strip);
    };
    addTape(halfW * 2, 0, halfD - tapeWidth / 2, true);
    addTape(halfD * 2, -halfW + tapeWidth / 2, 0, false);
    addTape(halfD * 2, halfW - tapeWidth / 2, 0, false);
  }

  private addWall(wall: Wall): void {
    const group = new THREE.Group();
    group.position.set(wall.x, 0, wall.z);
    group.rotation.y = -wall.rot;
    const width = wall.halfW * 2;
    const depth = wall.halfD * 2;

    if (wall.id === "pegboard") {
      const board = box(width, 7, depth, new THREE.MeshStandardMaterial({ map: pegboardTexture(), roughness: 0.9 }));
      board.position.y = 3.5;
      group.add(board);
      const rail = box(width, 0.5, depth + 0.3, standard(0x5b4630, 0.9));
      rail.position.y = 0.25;
      group.add(rail);
    } else if (wall.id === "toolbox") {
      const steel = standard(0x5d7872, 0.5, 0.15);
      const body = box(width, 2.6, depth, steel);
      body.position.y = 1.3;
      group.add(body);
      const lid = box(width + 0.3, 0.7, depth + 0.3, standard(0x73918a, 0.45, 0.15));
      lid.position.y = 2.95;
      group.add(lid);
      const handle = box(width * 0.5, 0.22, 0.4, standard(0x1c1a17, 0.6, 0.3));
      handle.position.y = 3.5;
      group.add(handle);
      for (const x of [-width * 0.3, width * 0.3]) {
        const latch = box(0.7, 0.8, 0.12, standard(0xf2c230, 0.5, 0.1));
        latch.position.set(x, 2.5, depth / 2 + 0.06);
        group.add(latch);
      }
    } else if (wall.id === "vise") {
      const iron = standard(0x566577, 0.6, 0.15);
      const base = box(width, 1.3, depth, iron);
      base.position.y = 0.65;
      group.add(base);
      const fixedJaw = box(width * 0.92, 2.4, 1.3, iron);
      fixedJaw.position.set(0, 2.5, -depth / 2 + 1.1);
      group.add(fixedJaw);
      const movingJaw = box(width * 0.92, 2.4, 1.1, iron);
      movingJaw.position.set(0, 2.5, 0.7);
      group.add(movingJaw);
      const jawSteel = standard(0xc3c9cc, 0.35, 0.2);
      for (const z of [-depth / 2 + 1.82, 0.08]) {
        const plate = box(width * 0.92, 0.7, 0.14, jawSteel);
        plate.position.set(0, 3.3, z);
        group.add(plate);
      }
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 3.4, 12), jawSteel);
      screw.rotation.x = Math.PI / 2;
      screw.position.set(0, 2.1, 1.6);
      group.add(screw);
      const tommyBar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 2.8, 8), jawSteel);
      tommyBar.rotation.z = Math.PI / 2.3;
      tommyBar.position.set(0, 2.1, 3.1);
      group.add(tommyBar);
    } else {
      // Books: three hardbacks, stacked a little crooked.
      const covers = [0x7a2f2f, 0x55633a, 0xc8b68a];
      const pages = standard(0xefe6cf, 0.95);
      covers.forEach((color, index) => {
        const book = new THREE.Group();
        const bookWidth = width - index * 0.35;
        const bookDepth = depth - index * 0.3;
        const cloth = standard(color, 0.8);
        // Two boards and a spine, with the page block showing on three sides.
        for (const y of [-0.34, 0.34]) {
          const board = box(bookWidth, 0.12, bookDepth, cloth);
          board.position.y = y;
          book.add(board);
        }
        const spine = box(0.14, 0.8, bookDepth, cloth);
        spine.position.x = -bookWidth / 2 + 0.07;
        book.add(spine);
        const block = box(bookWidth - 0.3, 0.56, bookDepth - 0.24, pages);
        block.position.x = 0.05;
        book.add(block);
        book.position.y = 0.4 + index * 0.8;
        book.rotation.y = (index - 1) * 0.07;
        group.add(book);
      });
    }
    this.scene.add(group);
  }

  private addPad(): void {
    const { pad } = this.arena;
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.35, 1.7, 40), new THREE.MeshStandardMaterial({ map: tapeTexture(6), roughness: 0.7 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pad.x, 0.014, pad.z);
    this.scene.add(ring);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.35, 40), new THREE.MeshStandardMaterial({ color: 0x8b6a3f, roughness: 0.9, transparent: true, opacity: 0.55 }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(pad.x, 0.013, pad.z);
    this.scene.add(disc);
  }

  private addMarks(): void {
    const chalk = new THREE.MeshBasicMaterial({ color: 0xf4efe2, transparent: true, opacity: 0.85 });
    for (const mark of this.arena.marks) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(this.arena.markRadius - 0.16, this.arena.markRadius, 40), chalk);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(mark.x, 0.016, mark.z);
      this.scene.add(ring);
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(this.arena.markRadius - 0.3, 40),
        new THREE.MeshBasicMaterial({ color: 0xf2c230, transparent: true, opacity: 0.6 }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(mark.x, 0.015, mark.z);
      disc.visible = false;
      this.scene.add(disc);
      this.markDiscs.push(disc);
    }
  }

  setVisited(visited: readonly boolean[]): void {
    for (let index = 0; index < this.markDiscs.length; index += 1) this.markDiscs[index].visible = Boolean(visited[index]);
  }

  /** Match the drawing buffer and the lens to the canvas's CSS size. */
  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    // A tall phone screen would crop the sides, so widen the lens instead.
    const half = THREE.MathUtils.degToRad(CAMERA.minHorizontalFov / 2);
    const needed = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) / aspect));
    this.camera.fov = Math.min(CAMERA.maxFov, Math.max(CAMERA.fov, needed));
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Snap the camera in behind the cart, for a start or a respawn. */
  snapCamera(heading: number): void {
    this.cameraHeading = heading;
    this.cameraReady = true;
    this.boom = 1;
  }

  /** Where the camera is, for the smoke test to check it never ends up behind a wall. */
  cameraPosition(): { x: number; y: number; z: number } {
    const { x, y, z } = this.camera.position;
    return { x, y, z };
  }

  /** Unit vector pointing to screen-right, on the ground plane. */
  cameraRight(): { x: number; z: number } {
    return { x: Math.cos(this.cameraHeading), z: Math.sin(this.cameraHeading) };
  }

  render(pose: CartPose, frameSeconds: number): void {
    const { cart } = this;
    cart.root.position.set(pose.x, pose.y, pose.z);
    cart.root.rotation.set(0, -pose.h, 0);
    if (pose.airborne) {
      // Tip nose-down over the edge.
      cart.root.rotateX(-Math.min(1.5, pose.fallTimer * 2.4));
    }
    // Lean out of the turn when the cart is going sideways.
    cart.body.rotation.z = THREE.MathUtils.clamp(-pose.lateral * 0.035, -0.3, 0.3);
    for (const pivot of cart.frontWheels) pivot.rotation.y = -pose.steer * 0.5;
    this.wheelSpin += (pose.forward / 0.3) * frameSeconds;
    for (const wheel of cart.wheels) wheel.rotation.x = -this.wheelSpin;

    this.shadow.visible = !pose.airborne;
    this.shadow.position.set(pose.x, 0.02, pose.z);

    // Chase camera: swing in behind the cart's heading, never ahead of it.
    if (!this.cameraReady) this.snapCamera(pose.h);
    if (!pose.airborne) {
      const blend = 1 - Math.exp(-CAMERA.follow * frameSeconds);
      this.cameraHeading += wrapAngle(pose.h - this.cameraHeading) * blend;
    }
    const fx = Math.sin(this.cameraHeading);
    const fz = -Math.cos(this.cameraHeading);
    // A wall between the camera and the cart would hide the cart, so pull the
    // camera in (at once) and let it back out (gently) when the way is clear.
    const clear = clearFraction(this.arena.walls, pose.x, pose.z, pose.x - fx * CAMERA.distance, pose.z - fz * CAMERA.distance, CAMERA.wallMargin);
    const wanted = Math.max(CAMERA.minBoom, clear);
    this.boom = wanted < this.boom ? wanted : this.boom + (wanted - this.boom) * (1 - Math.exp(-CAMERA.boomRelease * frameSeconds));
    const distance = CAMERA.distance * this.boom;
    const height = CAMERA.height + (1 - this.boom) * CAMERA.liftWhenClose;
    const groundY = Math.max(0, pose.y);
    this.camera.position.set(pose.x - fx * distance, groundY + height, pose.z - fz * distance);
    this.camera.lookAt(pose.x + fx * CAMERA.lookAhead, Math.max(-6, pose.y) + CAMERA.lookHeight, pose.z + fz * CAMERA.lookAhead);

    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        const map = (material as THREE.MeshStandardMaterial).map;
        if (map) map.dispose();
        material.dispose();
      }
    });
    this.renderer.dispose();
  }
}
