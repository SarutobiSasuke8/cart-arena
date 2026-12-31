/**
 * The player's gutter cart, built from simple shapes.
 *
 * A length of gutter for a body, four bottle caps for wheels, and a Capling
 * at the back: clothespin body, cap helmet, two wire arms. The model's nose
 * points along -z, which is "forward" at heading 0.
 */
import * as THREE from "three";

export interface CartModel {
  root: THREE.Group;
  /** Tilts with the slide. Child of root. */
  body: THREE.Group;
  frontWheels: THREE.Object3D[];
  wheels: THREE.Mesh[];
}

const ENAMEL_BLUE = 0x2b72e6;
const ENAMEL_BLUE_DARK = 0x1f5fbf;
const CAP_SILVER = 0xdcdcd4;
const PEG_WOOD = 0xd9b98a;
const WIRE = 0x4a4a4a;
const TAPE_YELLOW = 0xf2c230;
const RUBBER = 0xa5482f;

export function buildCart(): CartModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const enamel = new THREE.MeshStandardMaterial({ color: ENAMEL_BLUE, roughness: 0.4, side: THREE.DoubleSide, emissive: ENAMEL_BLUE, emissiveIntensity: 0.3 });
  const enamelDark = new THREE.MeshStandardMaterial({ color: ENAMEL_BLUE_DARK, roughness: 0.45, emissive: ENAMEL_BLUE_DARK, emissiveIntensity: 0.3 });

  // Gutter trough: the lower half of a tube, lying along the cart.
  const trough = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1.7, 18, 1, true, -Math.PI / 2, Math.PI), enamel);
  trough.rotation.x = Math.PI / 2;
  trough.position.y = 0.62;
  body.add(trough);

  // End plates close the trough at the nose and the tail.
  const plateGeometry = new THREE.CircleGeometry(0.5, 18, Math.PI, Math.PI);
  const nosePlate = new THREE.Mesh(plateGeometry, enamelDark);
  nosePlate.position.set(0, 0.62, -0.85);
  nosePlate.rotation.y = Math.PI;
  body.add(nosePlate);
  const tailPlate = new THREE.Mesh(plateGeometry, enamelDark);
  tailPlate.position.set(0, 0.62, 0.85);
  body.add(tailPlate);

  // A strip of safety tape across the nose, so the front reads from behind.
  const noseTape = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.07, 0.22), new THREE.MeshStandardMaterial({ color: TAPE_YELLOW, roughness: 0.6 }));
  noseTape.position.set(0, 0.63, -0.72);
  body.add(noseTape);

  // Rubber band suspension, stretched between the axles.
  const bandMaterial = new THREE.MeshStandardMaterial({ color: RUBBER, roughness: 0.9 });
  for (const side of [-1, 1]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 1.24), bandMaterial);
    band.position.set(side * 0.53, 0.3, 0);
    body.add(band);
  }

  // The Capling.
  const wood = new THREE.MeshStandardMaterial({ color: PEG_WOOD, roughness: 0.8 });
  const peg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.7, 0.16), wood);
  peg.position.set(0, 0.92, 0.3);
  body.add(peg);
  const helmet = new THREE.Mesh(
    new THREE.CylinderGeometry(0.27, 0.3, 0.13, 16),
    new THREE.MeshStandardMaterial({ color: CAP_SILVER, roughness: 0.35, metalness: 0.15 }),
  );
  helmet.position.set(0, 1.32, 0.3);
  body.add(helmet);
  const helmetBadge = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 16), enamelDark);
  helmetBadge.position.set(0, 1.395, 0.3);
  body.add(helmetBadge);
  const wire = new THREE.MeshStandardMaterial({ color: WIRE, roughness: 0.5, metalness: 0.2 });
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.62, 6), wire);
    arm.position.set(side * 0.2, 0.95, 0.03);
    arm.rotation.x = -1.05;
    arm.rotation.z = side * 0.28;
    body.add(arm);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.6, 6), wire);
  bar.position.set(0, 0.8, -0.24);
  bar.rotation.z = Math.PI / 2;
  body.add(bar);

  // Bottle-cap wheels. Each sits in a pivot so the front pair can steer.
  const capGeometry = new THREE.CylinderGeometry(0.3, 0.3, 0.14, 16);
  const capMaterial = new THREE.MeshStandardMaterial({ color: CAP_SILVER, roughness: 0.4, metalness: 0.15 });
  const frontWheels: THREE.Object3D[] = [];
  const wheels: THREE.Mesh[] = [];
  for (const z of [-0.6, 0.6]) {
    for (const x of [-0.62, 0.62]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.3, z);
      const cap = new THREE.Mesh(capGeometry, capMaterial);
      cap.rotation.z = Math.PI / 2;
      pivot.add(cap);
      root.add(pivot);
      wheels.push(cap);
      if (z < 0) frontWheels.push(pivot);
    }
  }

  return { root, body, frontWheels, wheels };
}
