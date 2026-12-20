import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Exact anatomical pivot constants matching CharacterRig kinematic contract
 * across aiming.ts, characterArrestPose.ts, proceduralFootIK.ts, and ragdollPhysics.ts.
 * Local axes: +X forward, +Y up, +Z right (-Z left).
 */
export const CHAR_HIP_Y = 0.62;
export const CHAR_HIP_Z = 0.12;
export const CHAR_THIGH_LEN = 0.28;
export const CHAR_SHIN_LEN = 0.28;
export const CHAR_SOLE_OFFSET = 0.06;
export const CHAR_SHOULDER_Y = 1.18;
export const CHAR_SHOULDER_Z = 0.29;
export const CHAR_UPPER_ARM_LEN = 0.24;
export const CHAR_LOWER_ARM_LEN = 0.24;
export const CHAR_HEAD_PIVOT_Y = 1.24;

export interface CharacterSharedAssets {
  // Materials
  pantsMat: THREE.MeshStandardMaterial;
  policePantsMat: THREE.MeshStandardMaterial;
  shoeMat: THREE.MeshStandardMaterial;
  soleCivilianMat: THREE.MeshStandardMaterial;
  solePoliceMat: THREE.MeshStandardMaterial;
  skinMat: THREE.MeshStandardMaterial;
  faceFeatureMat: THREE.MeshStandardMaterial;
  beltMat: THREE.MeshStandardMaterial;
  metalAccentMat: THREE.MeshStandardMaterial;
  capMat: THREE.MeshStandardMaterial;
  policeNapeHairMat: THREE.MeshStandardMaterial;
  backpackMat: THREE.MeshStandardMaterial;
  backpackAccentMat: THREE.MeshStandardMaterial;
  vestMat: THREE.MeshStandardMaterial;
  vestTrimMat: THREE.MeshStandardMaterial;
  reflectiveMat: THREE.MeshStandardMaterial;
  driverMatDefault: THREE.MeshStandardMaterial;
  driverMatPolice: THREE.MeshStandardMaterial;
  hairMats: Map<string, THREE.MeshStandardMaterial>;

  // Sculpted torso / pelvis / neck (bodyPivot space)
  torsoShirtGeo: THREE.BufferGeometry;
  torsoPelvisGeo: THREE.BufferGeometry;
  torsoNeckStubGeo: THREE.BufferGeometry;
  torsoBeltGeo: THREE.BufferGeometry;
  torsoBuckleGeo: THREE.BufferGeometry;

  // Player backpack (bodyPivot space)
  backpackBodyGeo: THREE.BufferGeometry;
  backpackDetailGeo: THREE.BufferGeometry;

  // Police vest & tactical gear (bodyPivot space)
  policeVestGeo: THREE.BufferGeometry;
  policeVestTrimGeo: THREE.BufferGeometry;
  policeReflectiveGeo: THREE.BufferGeometry;
  policeBadgeGeo: THREE.BufferGeometry;
  policeEpauletGeo: THREE.BufferGeometry;

  // Head & neck (headPivot space, pivot at y = 1.24)
  headSkinGeo: THREE.BufferGeometry;
  headFaceGeo: THREE.BufferGeometry;
  headHairGeo: THREE.BufferGeometry;
  policeCapGeo: THREE.BufferGeometry;
  policeVisorGeo: THREE.BufferGeometry;
  policeCapNapeHairGeo: THREE.BufferGeometry;
  policeCapBadgeGeo: THREE.BufferGeometry;

  // Arms (armL/R pivot at (0, 1.18, ±0.29), elbowL/R pivot at (0, -0.24, 0))
  upperArmSleeveLGeo: THREE.BufferGeometry;
  upperArmSleeveRGeo: THREE.BufferGeometry;
  upperArmPoliceSleeveLGeo: THREE.BufferGeometry;
  upperArmPoliceSleeveRGeo: THREE.BufferGeometry;
  upperArmSkinLGeo: THREE.BufferGeometry;
  upperArmSkinRGeo: THREE.BufferGeometry;
  upperArmPoliceSkinLGeo: THREE.BufferGeometry;
  upperArmPoliceSkinRGeo: THREE.BufferGeometry;
  forearmHandLGeo: THREE.BufferGeometry;
  forearmHandRGeo: THREE.BufferGeometry;
  watchBandGeo: THREE.BufferGeometry;
  watchFaceGeo: THREE.BufferGeometry;

  // Legs (legL/R pivot at (0, 0.62, ±0.12), kneeL/R pivot at (0, -0.28, 0))
  thighGeo: THREE.BufferGeometry;
  shinPantsGeo: THREE.BufferGeometry;
  ankleSockGeo: THREE.BufferGeometry;
  shoeUpperGeo: THREE.BufferGeometry;
  shoeSoleGeo: THREE.BufferGeometry;

  // LOD1 continuous silhouette (zero gaps at distance)
  lod1ShirtGeo: THREE.BufferGeometry;
  lod1PantsGeo: THREE.BufferGeometry;
  lod1HeadNeckGeo: THREE.BufferGeometry;
  lod1HairGeo: THREE.BufferGeometry;
  lod1CapGeo: THREE.BufferGeometry;

  // In-vehicle NPC driver / passenger silhouette
  driverTorsoArmsGeo: THREE.BufferGeometry;
  driverSkinGeo: THREE.BufferGeometry;
  driverFaceGeo: THREE.BufferGeometry;
  driverHairGeo: THREE.BufferGeometry;
  driverVestGeo: THREE.BufferGeometry;
  driverVestTrimGeo: THREE.BufferGeometry;
  driverCapGeo: THREE.BufferGeometry;
  driverVisorGeo: THREE.BufferGeometry;
}

const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpScale = new THREE.Vector3(1, 1, 1);

function placed(
  geo: THREE.BufferGeometry,
  px: number,
  py: number,
  pz: number,
  rx = 0,
  ry = 0,
  rz = 0,
  order: THREE.EulerOrder = 'XYZ',
  sx = 1,
  sy = 1,
  sz = 1
): THREE.BufferGeometry {
  _tmpPos.set(px, py, pz);
  _tmpEuler.set(rx, ry, rz, order);
  _tmpQuat.setFromEuler(_tmpEuler);
  _tmpScale.set(sx, sy, sz);
  _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
  geo.applyMatrix4(_tmpMat4);
  return geo;
}

function mergeNormalized(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const ready: THREE.BufferGeometry[] = [];
  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    ready.push(g);
    raw.dispose();
  }
  const merged = mergeGeometries(ready, false);
  for (const g of ready) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge character geometry parts');
  }
  return merged;
}

function makeDeformedGeo(
  base: THREE.BufferGeometry,
  fn: (x: number, y: number, z: number, out: [number, number, number]) => void
): THREE.BufferGeometry {
  const pos = base.getAttribute('position') as THREE.BufferAttribute;
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), out);
    pos.setXYZ(i, out[0], out[1], out[2]);
  }
  pos.needsUpdate = true;
  base.computeVertexNormals();
  return base;
}

/**
 * Builds a rounded beveled rectangular solid centered at (0, 0, 0) in XYZ.
 */
function makeRoundedBoxGeo(
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  radius: number,
  bevelSegs = 2
): THREE.BufferGeometry {
  const r = Math.min(radius, sizeX * 0.42, sizeY * 0.42, sizeZ * 0.42);
  const w = Math.max(0.004, sizeX - r * 2);
  const h = Math.max(0.004, sizeY - r * 2);
  const d = Math.max(0.004, sizeZ - r * 2);
  const shape = new THREE.Shape();
  const hw = w * 0.5;
  const hh = h * 0.5;
  shape.moveTo(-hw, -hh - r);
  shape.lineTo(hw, -hh - r);
  shape.quadraticCurveTo(hw + r, -hh - r, hw + r, -hh);
  shape.lineTo(hw + r, hh);
  shape.quadraticCurveTo(hw + r, hh + r, hw, hh + r);
  shape.lineTo(-hw, hh + r);
  shape.quadraticCurveTo(-hw - r, hh + r, -hw - r, hh);
  shape.lineTo(-hw - r, -hh);
  shape.quadraticCurveTo(-hw - r, -hh - r, -hw, -hh - r);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d,
    bevelEnabled: true,
    bevelThickness: r,
    bevelSize: 0.0005,
    bevelSegments: bevelSegs,
    curveSegments: 4,
  });
  geo.translate(0, 0, -d * 0.5);
  return geo;
}

function buildSculptedTorsoShirtGeo(): THREE.BufferGeometry {
  // Natural athletic torso lathe profile from y = 0.71 (waist hem) to y = 1.215 (collar base)
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0.71),
    new THREE.Vector2(0.90, 0.712),
    new THREE.Vector2(0.93, 0.76),
    new THREE.Vector2(0.96, 0.88),
    new THREE.Vector2(1.04, 1.00),
    new THREE.Vector2(1.10, 1.10),
    new THREE.Vector2(1.05, 1.165),
    new THREE.Vector2(0.76, 1.205),
    new THREE.Vector2(0.40, 1.222),
    new THREE.Vector2(0.001, 1.225),
  ];
  const core = makeDeformedGeo(new THREE.LatheGeometry(pts, 18), (x, y, z, out) => {
    const tY = THREE.MathUtils.clamp((y - 0.71) / 0.515, 0, 1);
    const chestCurve = Math.sin(THREE.MathUtils.clamp((tY - 0.22) / 0.68, 0, 1) * Math.PI);
    const waistNarrow = 1 - 0.06 * (1 - tY);
    // Natural proportions: chest depth ~0.125, shoulder width ~0.22
    let nx = x * 0.118 * (1 + 0.09 * chestCurve);
    const nz = z * 0.212 * waistNarrow * (1 + 0.05 * chestCurve);
    if (x > 0) {
      nx += 0.015 * chestCurve * (x / Math.max(0.05, Math.hypot(x, z)));
    } else {
      nx += 0.004 * chestCurve;
    }
    const collarShift = tY > 0.82 ? (tY - 0.82) * 0.035 : 0;
    out[0] = nx + collarShift;
    out[1] = y;
    out[2] = nz;
  });

  // Natural downward-sloping shoulder yoke bridging torso seamlessly into deltoids (±0.248)
  const shoulderBridge = new THREE.CapsuleGeometry(0.060, 0.34, 5, 12);
  shoulderBridge.rotateX(Math.PI * 0.5);
  placed(shoulderBridge, 0, 1.148, 0, 0, 0, 0, 'XYZ', 1.15, 0.90, 1.0);

  // Smooth trapezius slope flowing from crew collar right across shoulder crest (no valley/pauldron!)
  const trapsL = new THREE.CapsuleGeometry(0.060, 0.175, 5, 10);
  placed(trapsL, -0.002, 1.178, -0.145, Math.PI * 0.39, 0, 0, 'XYZ', 1.14, 1.0, 1.0);
  const trapsR = new THREE.CapsuleGeometry(0.060, 0.175, 5, 10);
  placed(trapsR, -0.002, 1.178, 0.145, -Math.PI * 0.39, 0, 0, 'XYZ', 1.14, 1.0, 1.0);

  // Crisp crew-neck shirt collar ring tilted slightly forward
  const collar = new THREE.TorusGeometry(0.074, 0.017, 8, 16);
  collar.rotateX(Math.PI * 0.5);
  placed(collar, 0.004, 1.216, 0, 0, 0, -0.10, 'XYZ', 0.96, 1, 0.95);

  return mergeNormalized([core, shoulderBridge, trapsL, trapsR, collar]);
}

function buildSculptedPelvisGeo(): THREE.BufferGeometry {
  // Continuous hip/pelvis block bridging waist (0.72) straight down past hip sockets (0.62 -> 0.525)
  const pelvisMain = makeDeformedGeo(
    new THREE.SphereGeometry(1, 14, 10),
    (x, y, z, out) => {
      const topFlat = y > 0 ? 0.115 : 0.118;
      // Flatten top slightly where belt meets shirt; fuller glutes behind (-X)
      const glute = x < 0 && y < 0.35 && y > -0.65 ? -0.022 * Math.abs(x) : 0;
      const saddleTuck = y < -0.55 ? (1 - Math.abs(z) * 0.35) : 1;
      out[0] = x * 0.132 + glute;
      out[1] = 0.635 + y * topFlat * saddleTuck;
      out[2] = z * 0.214;
    }
  );
  // Hip bridge cylinder ensuring hip ball caps at (0, 0.62, ±0.12) stay 100% enclosed
  const hipBridge = new THREE.CapsuleGeometry(0.098, 0.22, 5, 10);
  hipBridge.rotateX(Math.PI * 0.5);
  placed(hipBridge, 0, 0.625, 0, 0, 0, 0, 'XYZ', 1.12, 0.98, 1.0);

  return mergeNormalized([pelvisMain, hipBridge]);
}

function buildBeltGeo(): THREE.BufferGeometry {
  const belt = new THREE.CylinderGeometry(0.194, 0.196, 0.052, 16, 1, false);
  return placed(belt, -0.002, 0.722, 0, 0, 0, 0, 'XYZ', 0.675, 1, 1.02);
}

function buildBeltBuckleGeo(): THREE.BufferGeometry {
  const frame = makeRoundedBoxGeo(0.028, 0.062, 0.072, 0.006, 1);
  return placed(frame, 0.132, 0.722, 0);
}

function buildSculptedBackpackGeos(): { body: THREE.BufferGeometry; detail: THREE.BufferGeometry } {
  const packMain = makeRoundedBoxGeo(0.145, 0.34, 0.255, 0.036, 2);
  placed(packMain, -0.175, 0.99, 0, 0, 0, 0.05);

  // Outer lower zippered pocket
  const frontPocket = makeRoundedBoxGeo(0.052, 0.155, 0.205, 0.018, 2);
  placed(frontPocket, -0.242, 0.92, 0, 0, 0, 0.05);

  // Side pouches
  const sideL = makeRoundedBoxGeo(0.095, 0.13, 0.04, 0.014, 1);
  placed(sideL, -0.178, 0.895, -0.136, 0, 0, 0.05);
  const sideR = makeRoundedBoxGeo(0.095, 0.13, 0.04, 0.014, 1);
  placed(sideR, -0.178, 0.895, 0.136, 0, 0, 0.05);

  // Dual curved shoulder straps wrapping over clavicles & down chest to waist sides
  const straps: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.13, 1.15, s * 0.095),
      new THREE.Vector3(-0.02, 1.225, s * 0.115),
      new THREE.Vector3(0.098, 1.19, s * 0.122),
      new THREE.Vector3(0.146, 1.03, s * 0.120),
      new THREE.Vector3(0.138, 0.87, s * 0.128),
      new THREE.Vector3(0.01, 0.785, s * 0.188),
      new THREE.Vector3(-0.132, 0.82, s * 0.132),
    ]);
    const tube = new THREE.TubeGeometry(curve, 14, 0.019, 6, false);
    straps.push(tube);
  }

  // Top carry loop handle
  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.168, 1.15, -0.048),
    new THREE.Vector3(-0.175, 1.195, -0.036),
    new THREE.Vector3(-0.175, 1.195, 0.036),
    new THREE.Vector3(-0.168, 1.15, 0.048),
  ]);
  const handle = new THREE.TubeGeometry(handleCurve, 8, 0.011, 5, false);

  const detailParts: THREE.BufferGeometry[] = [
    ...straps,
    handle,
    // Horizontal zipper welt accent on rear pocket
    placed(new THREE.BoxGeometry(0.018, 0.014, 0.19), -0.266, 0.968, 0, 0, 0, 0.05),
    // Subtle chest sternum strap connecting shoulder straps
    placed(new THREE.BoxGeometry(0.022, 0.020, 0.244), 0.148, 1.06, 0),
  ];

  return {
    body: mergeNormalized([packMain, frontPocket, sideL, sideR]),
    detail: mergeNormalized(detailParts),
  };
}

function buildPoliceVestGeos(): {
  vest: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  reflective: THREE.BufferGeometry;
  badge: THREE.BufferGeometry;
  epaulets: THREE.BufferGeometry;
} {
  // Contoured front & back hi-vis armor vest hugging the torso
  const frontPlate = makeRoundedBoxGeo(0.088, 0.36, 0.38, 0.028, 2);
  placed(frontPlate, 0.126, 0.99, 0);
  const backPlate = makeRoundedBoxGeo(0.084, 0.36, 0.38, 0.028, 2);
  placed(backPlate, -0.118, 0.99, 0);
  const sidePanels: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const sp = makeRoundedBoxGeo(0.24, 0.24, 0.052, 0.016, 1);
    placed(sp, 0.004, 0.945, s * 0.205);
    sidePanels.push(sp);
  }
  const vestStraps: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.105, 1.155, s * 0.128),
      new THREE.Vector3(0.005, 1.246, s * 0.132),
      new THREE.Vector3(0.112, 1.155, s * 0.130),
    ]);
    vestStraps.push(new THREE.TubeGeometry(curve, 8, 0.032, 6, false));
  }

  // Dark tactical trim (side buckles, collar pocket, duty belt pouches, holster)
  const trimParts: THREE.BufferGeometry[] = [
    // Chest radio & mic
    placed(makeRoundedBoxGeo(0.035, 0.085, 0.048, 0.008, 1), 0.172, 1.075, -0.105),
    placed(new THREE.CylinderGeometry(0.007, 0.007, 0.07, 6), 0.172, 1.14, -0.118),
    // Front utility pouch
    placed(makeRoundedBoxGeo(0.032, 0.075, 0.11, 0.008, 1), 0.174, 0.89, 0.075),
    // Duty belt pouches & right-hip holster
    placed(makeRoundedBoxGeo(0.055, 0.16, 0.072, 0.012, 1), 0.01, 0.66, 0.214, 0, 0, -0.08),
    placed(makeRoundedBoxGeo(0.052, 0.082, 0.09, 0.012, 1), -0.06, 0.72, -0.194),
    placed(makeRoundedBoxGeo(0.042, 0.072, 0.08, 0.01, 1), 0.07, 0.72, -0.190),
    // Side vest straps
    placed(new THREE.BoxGeometry(0.25, 0.036, 0.060), 0.004, 0.90, -0.208),
    placed(new THREE.BoxGeometry(0.25, 0.036, 0.060), 0.004, 0.90, 0.208),
  ];

  // Crisp silver reflective safety bands
  const reflectiveParts: THREE.BufferGeometry[] = [
    placed(new THREE.BoxGeometry(0.014, 0.044, 0.365), 0.172, 0.955, 0),
    placed(new THREE.BoxGeometry(0.014, 0.044, 0.365), -0.162, 0.955, 0),
    placed(new THREE.BoxGeometry(0.014, 0.032, 0.36), -0.162, 1.075, 0),
  ];

  // Metallic chest badge
  const badge = placed(new THREE.CylinderGeometry(0.028, 0.024, 0.014, 6), 0.174, 1.08, 0.095, 0, 0, Math.PI * 0.5);

  // Uniform shoulder epaulets on both sides
  const epaulets = mergeNormalized([
    placed(makeRoundedBoxGeo(0.075, 0.026, 0.13, 0.008, 1), 0.0, 1.242, -0.208, 0.24, 0, 0),
    placed(makeRoundedBoxGeo(0.075, 0.026, 0.13, 0.008, 1), 0.0, 1.242, 0.208, -0.24, 0, 0),
  ]);

  return {
    vest: mergeNormalized([frontPlate, backPlate, ...sidePanels, ...vestStraps]),
    trim: mergeNormalized(trimParts),
    reflective: mergeNormalized(reflectiveParts),
    badge,
    epaulets,
  };
}

function buildHeadSkinGeo(): THREE.BufferGeometry {
  // Natural shorter, sturdier neck column (headPivot y = 1.24 -> spans world 1.178 to 1.338, jaw at 1.285!)
  const neck = new THREE.CylinderGeometry(0.064, 0.072, 0.16, 12);
  placed(neck, -0.004, 0.018, 0, 0, 0, -0.04, 'XYZ', 1.04, 1, 0.96);

  // Larger, well-proportioned ovoid head seated cleanly down on the neck
  const skull = makeDeformedGeo(new THREE.SphereGeometry(1, 16, 12), (x, y, z, out) => {
    const jawTaper = y < 0 ? 1 - Math.abs(y) * 0.28 : 1;
    const chinForward = y < -0.25 && x > 0 ? Math.max(0, -y - 0.25) * 0.040 * x : 0;
    const cheekFull = y > -0.35 && y < 0.2 ? 1 + 0.04 * (1 - Math.abs(y + 0.07) * 3) : 1;
    const backCranium = x < 0 && y > 0 ? -0.016 * Math.sin(y * Math.PI) : 0;
    const browRidge = x > 0.5 && y > 0.12 && y < 0.34 ? 0.010 * (x - 0.5) : 0;
    out[0] = 0.009 + x * 0.146 * (y < -0.15 ? 0.90 + 0.10 * (1 + y) : 1.0) + chinForward + backCranium + browRidge;
    out[1] = 0.205 + y * 0.160;
    out[2] = z * 0.136 * jawTaper * cheekFull;
  });

  // Sculpted nose bridge & tip
  const nose = makeRoundedBoxGeo(0.046, 0.060, 0.030, 0.011, 1);
  placed(nose, 0.148, 0.188, 0, 0, 0, 0.22);

  // Paired ears flanking head sides
  const earL = new THREE.SphereGeometry(0.033, 8, 6);
  placed(earL, -0.008, 0.197, -0.134, 0, 0, -0.12, 'XYZ', 0.85, 1.15, 0.42);
  const earR = new THREE.SphereGeometry(0.033, 8, 6);
  placed(earR, -0.008, 0.197, 0.134, 0, 0, -0.12, 'XYZ', 0.85, 1.15, 0.42);

  return mergeNormalized([neck, skull, nose, earL, earR]);
}

function buildHeadFaceGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    // Crisp dark eyes seated nicely under the brow
    parts.push(placed(new THREE.SphereGeometry(0.016, 8, 6), 0.136, 0.222, s * 0.050, 0, 0, 0, 'XYZ', 0.72, 0.92, 1.0));
    // Sculpted eyebrows framing the eyes
    parts.push(placed(new THREE.BoxGeometry(0.019, 0.012, 0.046), 0.141, 0.253, s * 0.051, s * 0.08, 0, 0));
  }
  // Subtle understated mouth contour
  parts.push(placed(new THREE.BoxGeometry(0.013, 0.009, 0.052), 0.138, 0.133, 0));
  return mergeNormalized(parts);
}

function buildSculptedHairGeo(): THREE.BufferGeometry {
  // Smooth full upper crown hair cap hugging skull naturally (no protruding box bump!)
  const cap = makeDeformedGeo(
    new THREE.SphereGeometry(0.151, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    (x, y, z, out) => {
      out[0] = 0.002 + x * 1.05;
      out[1] = 0.221 + y * 1.07;
      out[2] = z * 0.96;
    }
  );
  // Smooth rear nape hair volume curving neatly toward upper neck
  const nape = makeDeformedGeo(
    new THREE.SphereGeometry(0.141, 14, 10, -Math.PI * 0.52, Math.PI * 1.04, Math.PI * 0.24, Math.PI * 0.50),
    (x, y, z, out) => {
      out[0] = -0.011 + x * 1.02;
      out[1] = 0.198 + y * 1.06;
      out[2] = z * 0.95;
    }
  );
  // Subtle wide brow fringe blended seamlessly into the crown
  const fringe = makeDeformedGeo(
    new THREE.SphereGeometry(0.112, 12, 8),
    (x, y, z, out) => {
      out[0] = 0.066 + x * 0.62;
      out[1] = 0.318 + y * 0.42;
      out[2] = z * 1.08;
    }
  );

  // Subtle sideburns / temples framing ears
  const tempL = makeRoundedBoxGeo(0.044, 0.094, 0.022, 0.01, 1);
  placed(tempL, 0.024, 0.220, -0.130, 0, 0, -0.08);
  const tempR = makeRoundedBoxGeo(0.044, 0.094, 0.022, 0.01, 1);
  placed(tempR, 0.024, 0.220, 0.130, 0, 0, -0.08);

  return mergeNormalized([cap, nape, fringe, tempL, tempR]);
}

function buildPoliceCapGeos(): {
  cap: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
  napeHair: THREE.BufferGeometry;
  badge: THREE.BufferGeometry;
} {
  const crown = makeDeformedGeo(
    new THREE.SphereGeometry(0.155, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
    (x, y, z, out) => {
      out[0] = 0.005 + x * 1.06;
      out[1] = 0.278 + y * 0.84;
      out[2] = z * 0.96;
    }
  );
  const band = new THREE.CylinderGeometry(0.152, 0.155, 0.050, 14);
  placed(band, 0.005, 0.285, 0, 0, 0, 0, 'XYZ', 1.05, 1, 0.95);
  const topButton = new THREE.SphereGeometry(0.014, 6, 6);
  placed(topButton, 0.005, 0.408, 0);

  // Curved visor bill
  const visor = makeDeformedGeo(
    makeRoundedBoxGeo(0.148, 0.022, 0.205, 0.009, 1),
    (x, y, z, out) => {
      const curve = -(z * z) * 1.25;
      const droop = -Math.max(0, x + 0.055) * 0.18;
      out[0] = 0.166 + x;
      out[1] = 0.278 + y + curve + droop;
      out[2] = z;
    }
  );

  // Short dark nape hair peeking below back of patrol cap (phi=0 is -X back of head!)
  const napeHair = makeDeformedGeo(
    new THREE.SphereGeometry(0.139, 10, 6, -Math.PI * 0.46, Math.PI * 0.92, Math.PI * 0.30, Math.PI * 0.44),
    (x, y, z, out) => {
      out[0] = -0.011 + x * 1.0;
      out[1] = 0.204 + y * 0.94;
      out[2] = z * 0.95;
    }
  );

  const badge = placed(new THREE.CylinderGeometry(0.024, 0.020, 0.013, 6), 0.164, 0.326, 0, 0, 0, Math.PI * 0.5);

  return {
    cap: mergeNormalized([crown, band, topButton]),
    visor,
    napeHair,
    badge,
  };
}

function buildUpperArmGeos(side: -1 | 1, isPolice: boolean): {
  sleeve: THREE.BufferGeometry;
  skin: THREE.BufferGeometry;
} {
  // Smooth natural deltoid tucked seamlessly into the sloping trapezius (no raised pad!)
  const shoulderCap = new THREE.SphereGeometry(0.065, 12, 10);
  placed(shoulderCap, 0, -0.038, -side * 0.044, 0, 0, 0, 'XYZ', 1.04, 0.94, 1.02);

  const sleeveBottom = isPolice ? -0.18 : -0.162;
  const sleeveLen = -0.025 - sleeveBottom;
  const sleeve = new THREE.CylinderGeometry(0.063, 0.055, sleeveLen, 12);
  // Negative rx * side gently angles -Y INWARD toward hip (straight natural hang, zero outward flare!)
  placed(sleeve, 0, (-0.025 + sleeveBottom) * 0.5, -side * 0.036, -side * 0.05, 0, 0);

  // Sleek subtle rolled sleeve cuff band hugging the arm
  const cuff = new THREE.TorusGeometry(0.055, 0.006, 6, 12);
  cuff.rotateX(Math.PI * 0.5);
  placed(cuff, 0, sleeveBottom + 0.004, -side * 0.031);

  // Exposed upper elbow bicep connecting sleeve smoothly down into the elbow joint ball at y = -0.24
  const skinTop = sleeveBottom + 0.02;
  const skinLen = skinTop - (-0.24);
  const skinCyl = new THREE.CylinderGeometry(0.051, 0.047, skinLen, 10);
  placed(skinCyl, 0, (skinTop - 0.24) * 0.5, -side * 0.026, -side * 0.04, 0, 0);

  // Rounded elbow end cap centered right at pivot y = -0.24
  const elbowCap = new THREE.SphereGeometry(0.047, 10, 8);
  placed(elbowCap, 0, -0.24, -side * 0.022);

  return {
    sleeve: mergeNormalized([shoulderCap, sleeve, cuff]),
    skin: mergeNormalized([skinCyl, elbowCap]),
  };
}

function buildForearmHandGeo(side: -1 | 1): THREE.BufferGeometry {
  // Elbow joint sphere matching upper arm cap exactly -> ZERO gap when bending!
  const elbowBall = placed(new THREE.SphereGeometry(0.047, 10, 8), 0, 0, -side * 0.022);

  // Tapered athletic forearm down to slender wrist
  const forearmPts = [
    new THREE.Vector2(0.046, 0.0),
    new THREE.Vector2(0.047, -0.045),
    new THREE.Vector2(0.041, -0.105),
    new THREE.Vector2(0.034, -0.175),
    new THREE.Vector2(0.031, -0.215),
    new THREE.Vector2(0.001, -0.218),
  ];
  const forearm = placed(new THREE.LatheGeometry(forearmPts, 10), 0, 0, -side * 0.022);

  // Sculpted hand centered around y = -0.245 (matches pistol/molotov/grenade mount offsets!)
  const palm = makeRoundedBoxGeo(0.062, 0.070, 0.036, 0.014, 1);
  placed(palm, 0.005, -0.242, -side * 0.022);
  const fingers = makeRoundedBoxGeo(0.052, 0.050, 0.031, 0.012, 1);
  placed(fingers, 0.012, -0.282, -side * 0.022, 0, 0, 0.14);
  // Angled thumb pointing slightly forward (+X) and inward (-side)
  const thumb = new THREE.CapsuleGeometry(0.012, 0.032, 4, 6);
  placed(thumb, 0.033, -0.244, -side * 0.036, side * 0.22, 0, -0.42);

  return mergeNormalized([elbowBall, forearm, palm, fingers, thumb]);
}

function buildThighGeo(): THREE.BufferGeometry {
  // Rounded hip ball centered at (0, 0, 0) seated deep inside pelvis!
  const hipBall = new THREE.SphereGeometry(0.094, 12, 10);
  placed(hipBall, 0, 0.0, 0, 0, 0, 0, 'XYZ', 1.04, 1.02, 0.96);

  // Straight athletic quad/hamstring down to knee pivot (y = -0.28)
  const pts = [
    new THREE.Vector2(0.001, 0.01),
    new THREE.Vector2(0.089, 0.0),
    new THREE.Vector2(0.086, -0.07),
    new THREE.Vector2(0.080, -0.16),
    new THREE.Vector2(0.071, -0.255),
    new THREE.Vector2(0.068, -0.28),
    new THREE.Vector2(0.001, -0.285),
  ];
  const thigh = placed(new THREE.LatheGeometry(pts, 12), 0, 0, 0, 0, 0, 0, 'XYZ', 1.05, 1, 0.96);
  const kneeCap = placed(new THREE.SphereGeometry(0.068, 10, 8), 0, -0.28, 0, 0, 0, 0, 'XYZ', 1.05, 1.0, 0.96);

  return mergeNormalized([hipBall, thigh, kneeCap]);
}

function buildShinLegGeos(): {
  pants: THREE.BufferGeometry;
  sock: THREE.BufferGeometry;
  shoeUpper: THREE.BufferGeometry;
  shoeSole: THREE.BufferGeometry;
} {
  // Knee ball centered at (0, 0, 0) matching thigh kneeCap exactly -> ZERO gap when knee bends!
  const kneeBall = placed(new THREE.SphereGeometry(0.068, 10, 8), 0, 0, 0, 0, 0, 0, 'XYZ', 1.05, 1.0, 0.96);

  // Clean straight-tracking lower leg with subtle natural calf curve behind (-X)
  const shinPts = [
    new THREE.Vector2(0.067, 0.0),
    new THREE.Vector2(0.068, -0.055),
    new THREE.Vector2(0.067, -0.105),
    new THREE.Vector2(0.061, -0.175),
    new THREE.Vector2(0.055, -0.242),
    new THREE.Vector2(0.056, -0.256),
    new THREE.Vector2(0.001, -0.258),
  ];
  const shin = makeDeformedGeo(new THREE.LatheGeometry(shinPts, 12), (x, y, z, out) => {
    const calfBulge = y < -0.03 && y > -0.19 && x < 0
      ? -0.011 * Math.sin(THREE.MathUtils.clamp((-y - 0.03) / 0.16, 0, 1) * Math.PI) * (-x / Math.max(0.02, Math.hypot(x, z)))
      : 0;
    out[0] = x * 1.04 + calfBulge;
    out[1] = y;
    out[2] = z * 0.96;
  });

  // Crisp trouser hem cuff ring
  const hemCuff = new THREE.TorusGeometry(0.057, 0.009, 6, 12);
  hemCuff.rotateX(Math.PI * 0.5);
  placed(hemCuff, 0, -0.252, 0);

  // Ankle collar / sock bridging pant hem smoothly into shoe opening
  const sock = new THREE.CylinderGeometry(0.048, 0.050, 0.068, 10);
  placed(sock, 0, -0.268, 0);

  // Sculpted athletic sneaker / boot upper (bottom meets sole at y = -0.316)
  const heel = makeRoundedBoxGeo(0.115, 0.072, 0.118, 0.024, 2);
  placed(heel, -0.022, -0.286, 0);
  const toe = makeRoundedBoxGeo(0.165, 0.054, 0.118, 0.024, 2);
  placed(toe, 0.068, -0.295, 0, 0, 0, -0.08);
  const tongue = makeRoundedBoxGeo(0.07, 0.042, 0.08, 0.012, 1);
  placed(tongue, 0.038, -0.268, 0, 0, 0, -0.45);

  // Crisp rubber sole flush bottom at EXACTLY y = -0.340 (0.62 - 0.28 - 0.34 = 0.000m!)
  const sole = makeRoundedBoxGeo(0.244, 0.028, 0.128, 0.011, 1);
  placed(sole, 0.028, -0.326, 0);

  return {
    pants: mergeNormalized([kneeBall, shin, hemCuff]),
    sock,
    shoeUpper: mergeNormalized([heel, toe, tongue]),
    shoeSole: sole,
  };
}

function buildLod1Geos(): {
  shirt: THREE.BufferGeometry;
  pants: THREE.BufferGeometry;
  headNeck: THREE.BufferGeometry;
  hair: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
} {
  // Distant LOD1 silhouette with connected torso, arms, neck, legs & head (ZERO floating gaps!)
  const torso = placed(new THREE.CylinderGeometry(0.19, 0.16, 0.56, 8), 0, 0.96, 0, 0, 0, 0, 'XYZ', 0.72, 1, 1.15);
  const shoulderCap = new THREE.CapsuleGeometry(0.075, 0.44, 4, 6);
  shoulderCap.rotateX(Math.PI * 0.5);
  placed(shoulderCap, 0, 1.16, 0);
  const armL = placed(new THREE.CylinderGeometry(0.06, 0.045, 0.46, 6), 0, 0.94, -0.27);
  const armR = placed(new THREE.CylinderGeometry(0.06, 0.045, 0.46, 6), 0, 0.94, 0.27);

  const pelvis = placed(new THREE.SphereGeometry(0.15, 8, 6), 0, 0.64, 0, 0, 0, 0, 'XYZ', 0.85, 0.75, 1.28);
  const legL = placed(new THREE.CylinderGeometry(0.078, 0.056, 0.62, 7), 0, 0.31, -0.115);
  const legR = placed(new THREE.CylinderGeometry(0.078, 0.056, 0.62, 7), 0, 0.31, 0.115);
  const shoeL = placed(new THREE.BoxGeometry(0.22, 0.08, 0.12), 0.03, 0.04, -0.115);
  const shoeR = placed(new THREE.BoxGeometry(0.22, 0.08, 0.12), 0.03, 0.04, 0.115);

  // Connected shorter neck + larger rounded head
  const neck = placed(new THREE.CylinderGeometry(0.074, 0.082, 0.14, 7), 0, 1.255, 0);
  const head = placed(new THREE.SphereGeometry(0.154, 8, 7), 0.005, 1.435, 0, 0, 0, 0, 'XYZ', 1.0, 1.08, 0.93);

  const hair = placed(
    new THREE.SphereGeometry(0.160, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58),
    -0.005,
    1.450,
    0,
    0,
    0,
    0,
    'XYZ',
    1.04,
    1.08,
    0.96
  );

  const cap = mergeNormalized([
    placed(new THREE.SphereGeometry(0.164, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.52), 0, 1.48, 0, 0, 0, 0, 'XYZ', 1.06, 0.85, 0.96),
    placed(new THREE.BoxGeometry(0.16, 0.026, 0.195), 0.162, 1.48, 0, 0, 0, -0.14),
  ]);

  return {
    shirt: mergeNormalized([torso, shoulderCap, armL, armR]),
    pants: mergeNormalized([pelvis, legL, legR, shoeL, shoeR]),
    headNeck: mergeNormalized([neck, head]),
    hair,
    cap,
  };
}

function buildDriverSilhouetteGeos(): {
  torsoArms: THREE.BufferGeometry;
  skin: THREE.BufferGeometry;
  face: THREE.BufferGeometry;
  hair: THREE.BufferGeometry;
  vest: THREE.BufferGeometry;
  vestTrim: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
} {
  // Sculpted seated torso + sloped shoulders + upper arms reaching toward steering wheel
  const torso = placed(new THREE.CylinderGeometry(0.185, 0.15, 0.48, 10), 0, 0.34, 0, 0, 0, 0, 'XYZ', 0.72, 1, 1.12);
  const shoulderBar = new THREE.CapsuleGeometry(0.075, 0.40, 4, 8);
  shoulderBar.rotateX(Math.PI * 0.5);
  placed(shoulderBar, 0, 0.525, 0);

  const armParts: THREE.BufferGeometry[] = [];
  const forearmParts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    // Upper sleeve angled forward toward steering wheel
    armParts.push(placed(new THREE.CapsuleGeometry(0.062, 0.22, 4, 8), 0.09, 0.46, s * 0.22, 0, 0, 0.95));
    // Skin forearm & hand reaching steering rim
    forearmParts.push(placed(new THREE.CapsuleGeometry(0.044, 0.20, 4, 8), 0.25, 0.44, s * 0.16, s * 0.25, 0, 1.42));
    forearmParts.push(placed(new THREE.SphereGeometry(0.046, 6, 6), 0.35, 0.45, s * 0.13));
  }

  // Connected shorter neck + larger sculpted head + ears/nose (exact head height aligned with car cabs!)
  const neck = placed(new THREE.CylinderGeometry(0.072, 0.080, 0.14, 10), 0.0, 0.585, 0, 0, 0, -0.05);
  const head = makeDeformedGeo(new THREE.SphereGeometry(1, 12, 10), (x, y, z, out) => {
    const jawTaper = y < 0 ? 1 - Math.abs(y) * 0.22 : 1;
    out[0] = 0.014 + x * 0.146;
    out[1] = 0.735 + y * 0.160;
    out[2] = z * 0.136 * jawTaper;
  });
  const nose = placed(new THREE.BoxGeometry(0.042, 0.054, 0.028), 0.152, 0.718, 0, 0, 0, 0.2);
  const earL = placed(new THREE.SphereGeometry(0.032, 6, 5), 0.0, 0.728, -0.134, 0, 0, 0, 'XYZ', 0.8, 1.1, 0.4);
  const earR = placed(new THREE.SphereGeometry(0.032, 6, 5), 0.0, 0.728, 0.134, 0, 0, 0, 'XYZ', 0.8, 1.1, 0.4);

  const faceParts: THREE.BufferGeometry[] = [
    placed(new THREE.SphereGeometry(0.016, 6, 5), 0.144, 0.752, -0.050),
    placed(new THREE.SphereGeometry(0.016, 6, 5), 0.144, 0.752, 0.050),
  ];

  const hair = mergeNormalized([
    placed(
      new THREE.SphereGeometry(0.156, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
      0.008,
      0.752,
      0,
      0,
      0,
      0,
      'XYZ',
      1.04,
      1.08,
      0.96
    ),
    makeDeformedGeo(
      new THREE.SphereGeometry(0.110, 10, 8),
      (x, y, z, out) => {
        out[0] = 0.072 + x * 0.62;
        out[1] = 0.855 + y * 0.42;
        out[2] = z * 1.08;
      }
    ),
  ]);

  const vest = mergeNormalized([
    placed(makeRoundedBoxGeo(0.075, 0.32, 0.36, 0.022, 1), 0.105, 0.37, 0),
    placed(makeRoundedBoxGeo(0.075, 0.32, 0.36, 0.022, 1), -0.095, 0.37, 0),
  ]);
  const vestTrim = placed(new THREE.BoxGeometry(0.014, 0.04, 0.35), 0.144, 0.34, 0);

  const policeCap = buildPoliceCapGeos();
  const cap = placed(policeCap.cap.clone(), 0.008, 0.538, 0);
  const visor = placed(policeCap.visor.clone(), 0.008, 0.538, 0);
  policeCap.cap.dispose();
  policeCap.visor.dispose();
  policeCap.napeHair.dispose();
  policeCap.badge.dispose();

  return {
    torsoArms: mergeNormalized([torso, shoulderBar, ...armParts]),
    skin: mergeNormalized([neck, head, nose, earL, earR, ...forearmParts]),
    face: mergeNormalized(faceParts),
    hair,
    vest,
    vestTrim,
    cap,
    visor,
  };
}

let cachedCharAssets: CharacterSharedAssets | null = null;

export function getCharacterSharedAssets(): CharacterSharedAssets {
  if (cachedCharAssets) return cachedCharAssets;

  const backpack = buildSculptedBackpackGeos();
  const policeVest = buildPoliceVestGeos();
  const policeCap = buildPoliceCapGeos();
  const armLCiv = buildUpperArmGeos(-1, false);
  const armRCiv = buildUpperArmGeos(1, false);
  const armLPol = buildUpperArmGeos(-1, true);
  const armRPol = buildUpperArmGeos(1, true);
  const shinGeos = buildShinLegGeos();
  const lod1 = buildLod1Geos();
  const driver = buildDriverSilhouetteGeos();

  const watchBandGeo = new THREE.TorusGeometry(0.036, 0.006, 6, 12);
  watchBandGeo.rotateX(Math.PI * 0.5);
  placed(watchBandGeo, 0, -0.194, 0.022);
  const watchFaceGeo = placed(new THREE.BoxGeometry(0.015, 0.022, 0.022), 0.036, -0.194, 0.022);

  cachedCharAssets = {
    pantsMat: new THREE.MeshStandardMaterial({ color: 0x263244, roughness: 0.88, metalness: 0.0 }),
    policePantsMat: new THREE.MeshStandardMaterial({ color: 0x164e32, roughness: 0.84, metalness: 0.02 }),
    shoeMat: new THREE.MeshStandardMaterial({ color: 0x141b24, roughness: 0.58, metalness: 0.06 }),
    soleCivilianMat: new THREE.MeshStandardMaterial({ color: 0xe2dfd5, roughness: 0.90, metalness: 0.0 }),
    solePoliceMat: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.88, metalness: 0.04 }),
    skinMat: new THREE.MeshStandardMaterial({ color: 0xd9a077, roughness: 0.62, metalness: 0.0 }),
    faceFeatureMat: new THREE.MeshStandardMaterial({ color: 0x1e1815, roughness: 0.55, metalness: 0.0 }),
    beltMat: new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.65, metalness: 0.08 }),
    metalAccentMat: new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.24, metalness: 0.88 }),
    capMat: new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.64, metalness: 0.04 }),
    policeNapeHairMat: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85, metalness: 0.0 }),
    backpackMat: new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.72, metalness: 0.04 }),
    backpackAccentMat: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.68, metalness: 0.08 }),
    vestMat: new THREE.MeshStandardMaterial({ color: 0xa3e635, roughness: 0.48, metalness: 0.06 }),
    vestTrimMat: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.76, metalness: 0.12 }),
    reflectiveMat: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.65 }),
    driverMatDefault: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78, metalness: 0.0 }),
    driverMatPolice: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.78, metalness: 0.0 }),
    hairMats: new Map(),

    torsoShirtGeo: buildSculptedTorsoShirtGeo(),
    torsoPelvisGeo: buildSculptedPelvisGeo(),
    torsoNeckStubGeo: placed(new THREE.CylinderGeometry(0.072, 0.076, 0.078, 10), -0.004, 1.225, 0),
    torsoBeltGeo: buildBeltGeo(),
    torsoBuckleGeo: buildBeltBuckleGeo(),

    backpackBodyGeo: backpack.body,
    backpackDetailGeo: backpack.detail,

    policeVestGeo: policeVest.vest,
    policeVestTrimGeo: policeVest.trim,
    policeReflectiveGeo: policeVest.reflective,
    policeBadgeGeo: policeVest.badge,
    policeEpauletGeo: policeVest.epaulets,

    headSkinGeo: buildHeadSkinGeo(),
    headFaceGeo: buildHeadFaceGeo(),
    headHairGeo: buildSculptedHairGeo(),
    policeCapGeo: policeCap.cap,
    policeVisorGeo: policeCap.visor,
    policeCapNapeHairGeo: policeCap.napeHair,
    policeCapBadgeGeo: policeCap.badge,

    upperArmSleeveLGeo: armLCiv.sleeve,
    upperArmSleeveRGeo: armRCiv.sleeve,
    upperArmPoliceSleeveLGeo: armLPol.sleeve,
    upperArmPoliceSleeveRGeo: armRPol.sleeve,
    upperArmSkinLGeo: armLCiv.skin,
    upperArmSkinRGeo: armRCiv.skin,
    upperArmPoliceSkinLGeo: armLPol.skin,
    upperArmPoliceSkinRGeo: armRPol.skin,
    forearmHandLGeo: buildForearmHandGeo(-1),
    forearmHandRGeo: buildForearmHandGeo(1),
    watchBandGeo,
    watchFaceGeo,

    thighGeo: buildThighGeo(),
    shinPantsGeo: shinGeos.pants,
    ankleSockGeo: shinGeos.sock,
    shoeUpperGeo: shinGeos.shoeUpper,
    shoeSoleGeo: shinGeos.shoeSole,

    lod1ShirtGeo: lod1.shirt,
    lod1PantsGeo: lod1.pants,
    lod1HeadNeckGeo: lod1.headNeck,
    lod1HairGeo: lod1.hair,
    lod1CapGeo: lod1.cap,

    driverTorsoArmsGeo: driver.torsoArms,
    driverSkinGeo: driver.skin,
    driverFaceGeo: driver.face,
    driverHairGeo: driver.hair,
    driverVestGeo: driver.vest,
    driverVestTrimGeo: driver.vestTrim,
    driverCapGeo: driver.cap,
    driverVisorGeo: driver.visor,
  };

  return cachedCharAssets;
}

export function getSharedCharacterHairMat(color: string): THREE.MeshStandardMaterial {
  const assets = getCharacterSharedAssets();
  let mat = assets.hairMats.get(color);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.0 });
    assets.hairMats.set(color, mat);
  }
  return mat;
}

function freezeObj(obj: THREE.Object3D): void {
  obj.updateMatrix();
  obj.matrixAutoUpdate = false;
}

/**
 * Builds the remodeled, articulated in-vehicle NPC driver / passenger silhouette
 * with connected neck, sloped shoulders, sculpted head, and arms reaching the wheel.
 */
export function buildRemodeledDriverSilhouette(isPolice: boolean): THREE.Group {
  const a = getCharacterSharedAssets();
  const g = new THREE.Group();

  const torsoArms = new THREE.Mesh(
    a.driverTorsoArmsGeo,
    isPolice ? a.driverMatPolice : a.driverMatDefault
  );
  freezeObj(torsoArms);

  const skin = new THREE.Mesh(a.driverSkinGeo, a.skinMat);
  freezeObj(skin);

  const face = new THREE.Mesh(a.driverFaceGeo, a.faceFeatureMat);
  freezeObj(face);

  g.add(torsoArms, skin, face);

  if (isPolice) {
    const vest = new THREE.Mesh(a.driverVestGeo, a.vestMat);
    const vestTrim = new THREE.Mesh(a.driverVestTrimGeo, a.reflectiveMat);
    const cap = new THREE.Mesh(a.driverCapGeo, a.capMat);
    const visor = new THREE.Mesh(a.driverVisorGeo, a.shoeMat);
    freezeObj(vest);
    freezeObj(vestTrim);
    freezeObj(cap);
    freezeObj(visor);
    g.add(vest, vestTrim, cap, visor);
  } else {
    const hair = new THREE.Mesh(a.driverHairGeo, a.policeNapeHairMat);
    freezeObj(hair);
    g.add(hair);
  }

  return g;
}

export interface RemodeledCharacterParts {
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  lod1Group: THREE.Group;
  shadowCasts: THREE.Object3D[];
  legL: THREE.Group;
  legR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  hairMesh: THREE.Mesh | null;
  shirtMat: THREE.MeshStandardMaterial;
}

/**
 * Builds the complete sculpted anatomical character hierarchy preserving exact
 * joint pivot coordinates and Euler orders expected by all gameplay/IK/ragdoll systems.
 */
export function buildRemodeledCharacterParts(opts: {
  root: THREE.Group;
  shirtColor: string;
  hairColor: string;
  isPlayer: boolean;
  isPolice: boolean;
  castShadow: boolean;
}): RemodeledCharacterParts {
  const a = getCharacterSharedAssets();
  const bodyPivot = new THREE.Group();
  const lod1Group = new THREE.Group();
  lod1Group.visible = false;
  opts.root.add(bodyPivot, lod1Group);

  const shadowCasts: THREE.Object3D[] = [];
  const shirtMat = new THREE.MeshStandardMaterial({
    color: opts.shirtColor,
    roughness: 0.78,
    metalness: 0.0,
  });
  const hairMat = getSharedCharacterHairMat(opts.hairColor);
  const pantsMat = opts.isPolice ? a.policePantsMat : a.pantsMat;
  const soleMat = opts.isPolice ? a.solePoliceMat : a.soleCivilianMat;

  // --- LOD1 continuous distant silhouette (no floating neck or limb gaps) ---
  const lod1Shirt = new THREE.Mesh(a.lod1ShirtGeo, shirtMat);
  freezeObj(lod1Shirt);
  const lod1Pants = new THREE.Mesh(a.lod1PantsGeo, pantsMat);
  freezeObj(lod1Pants);
  const lod1HeadNeck = new THREE.Mesh(a.lod1HeadNeckGeo, a.skinMat);
  freezeObj(lod1HeadNeck);
  const lod1Top = new THREE.Mesh(
    opts.isPolice ? a.lod1CapGeo : a.lod1HairGeo,
    opts.isPolice ? a.capMat : hairMat
  );
  freezeObj(lod1Top);
  lod1Group.add(lod1Shirt, lod1Pants, lod1HeadNeck, lod1Top);
  freezeObj(lod1Group);

  // --- Articulated Legs (hip -> thigh -> knee cap -> calf/shin -> ankle -> sculpted shoe) ---
  const makeLeg = (zOffset: number) => {
    const piv = new THREE.Group();
    piv.position.set(0, CHAR_HIP_Y, zOffset);

    const thigh = new THREE.Mesh(a.thighGeo, pantsMat);
    thigh.castShadow = opts.castShadow;
    freezeObj(thigh);
    shadowCasts.push(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -CHAR_THIGH_LEN, 0);

    const shin = new THREE.Mesh(a.shinPantsGeo, pantsMat);
    shin.castShadow = opts.castShadow;
    freezeObj(shin);
    shadowCasts.push(shin);

    const sock = new THREE.Mesh(a.ankleSockGeo, a.beltMat);
    freezeObj(sock);

    const shoeUpper = new THREE.Mesh(a.shoeUpperGeo, a.shoeMat);
    shoeUpper.castShadow = opts.castShadow;
    freezeObj(shoeUpper);
    shadowCasts.push(shoeUpper);

    const shoeSole = new THREE.Mesh(a.shoeSoleGeo, soleMat);
    freezeObj(shoeSole);

    knee.add(shin, sock, shoeUpper, shoeSole);
    piv.add(thigh, knee);
    bodyPivot.add(piv);
    return { piv, knee };
  };

  // --- Articulated Arms (shoulder cap -> sleeve -> skin elbow -> forearm -> wrist -> hand) ---
  const makeArm = (side: -1 | 1, zOffset: number) => {
    const piv = new THREE.Group();
    piv.position.set(0, CHAR_SHOULDER_Y, zOffset);
    piv.rotation.order = 'YXZ';

    const sleeveGeo = opts.isPolice
      ? side < 0
        ? a.upperArmPoliceSleeveLGeo
        : a.upperArmPoliceSleeveRGeo
      : side < 0
      ? a.upperArmSleeveLGeo
      : a.upperArmSleeveRGeo;
    const upperSkinGeo = opts.isPolice
      ? side < 0
        ? a.upperArmPoliceSkinLGeo
        : a.upperArmPoliceSkinRGeo
      : side < 0
      ? a.upperArmSkinLGeo
      : a.upperArmSkinRGeo;

    const sleeve = new THREE.Mesh(sleeveGeo, shirtMat);
    sleeve.castShadow = opts.castShadow;
    freezeObj(sleeve);
    shadowCasts.push(sleeve);

    const upperSkin = new THREE.Mesh(upperSkinGeo, a.skinMat);
    upperSkin.castShadow = opts.castShadow;
    freezeObj(upperSkin);
    shadowCasts.push(upperSkin);

    const elbow = new THREE.Group();
    elbow.position.set(0, -CHAR_UPPER_ARM_LEN, 0);

    const forearmHand = new THREE.Mesh(
      side < 0 ? a.forearmHandLGeo : a.forearmHandRGeo,
      a.skinMat
    );
    forearmHand.castShadow = opts.castShadow;
    freezeObj(forearmHand);
    shadowCasts.push(forearmHand);

    elbow.add(forearmHand);

    // Wristwatch accent on player's left wrist
    if (opts.isPlayer && side < 0) {
      const watchBand = new THREE.Mesh(a.watchBandGeo, a.vestTrimMat);
      const watchFace = new THREE.Mesh(a.watchFaceGeo, a.metalAccentMat);
      freezeObj(watchBand);
      freezeObj(watchFace);
      elbow.add(watchBand, watchFace);
    }

    piv.add(sleeve, upperSkin, elbow);
    bodyPivot.add(piv);
    return { piv, elbow };
  };

  const legLPack = makeLeg(-CHAR_HIP_Z);
  const legRPack = makeLeg(CHAR_HIP_Z);
  const armLPack = makeArm(-1, -CHAR_SHOULDER_Z);
  const armRPack = makeArm(1, CHAR_SHOULDER_Z);

  // --- Sculpted Torso, Shoulder Yoke, Pelvis, Belt & Neck Base Stub ---
  const torsoShirt = new THREE.Mesh(a.torsoShirtGeo, shirtMat);
  torsoShirt.castShadow = opts.castShadow;
  freezeObj(torsoShirt);
  shadowCasts.push(torsoShirt);

  const pelvis = new THREE.Mesh(a.torsoPelvisGeo, pantsMat);
  pelvis.castShadow = opts.castShadow;
  freezeObj(pelvis);
  shadowCasts.push(pelvis);

  const neckStub = new THREE.Mesh(a.torsoNeckStubGeo, a.skinMat);
  freezeObj(neckStub);

  const belt = new THREE.Mesh(a.torsoBeltGeo, a.beltMat);
  const buckle = new THREE.Mesh(a.torsoBuckleGeo, a.metalAccentMat);
  freezeObj(belt);
  freezeObj(buckle);

  bodyPivot.add(torsoShirt, pelvis, neckStub, belt, buckle);

  // --- Role-specific signature gear ---
  if (opts.isPlayer) {
    const bpBody = new THREE.Mesh(a.backpackBodyGeo, a.backpackMat);
    bpBody.castShadow = opts.castShadow;
    freezeObj(bpBody);
    shadowCasts.push(bpBody);
    const bpDetail = new THREE.Mesh(a.backpackDetailGeo, a.backpackAccentMat);
    freezeObj(bpDetail);
    bodyPivot.add(bpBody, bpDetail);
  } else if (opts.isPolice) {
    const vest = new THREE.Mesh(a.policeVestGeo, a.vestMat);
    vest.castShadow = opts.castShadow;
    freezeObj(vest);
    shadowCasts.push(vest);
    const vestTrim = new THREE.Mesh(a.policeVestTrimGeo, a.vestTrimMat);
    const reflective = new THREE.Mesh(a.policeReflectiveGeo, a.reflectiveMat);
    const badge = new THREE.Mesh(a.policeBadgeGeo, a.metalAccentMat);
    const epaulets = new THREE.Mesh(a.policeEpauletGeo, a.capMat);
    freezeObj(vestTrim);
    freezeObj(reflective);
    freezeObj(badge);
    freezeObj(epaulets);
    bodyPivot.add(vest, vestTrim, reflective, badge, epaulets);
  }

  // --- Articulated Neck + Sculpted Head + Face + Hair / Police Cap ---
  const headPivot = new THREE.Group();
  headPivot.position.set(0, CHAR_HEAD_PIVOT_Y, 0);
  headPivot.rotation.order = 'YXZ';
  bodyPivot.add(headPivot);

  const headSkin = new THREE.Mesh(a.headSkinGeo, a.skinMat);
  headSkin.castShadow = opts.castShadow;
  freezeObj(headSkin);
  shadowCasts.push(headSkin);

  const headFace = new THREE.Mesh(a.headFaceGeo, a.faceFeatureMat);
  freezeObj(headFace);

  headPivot.add(headSkin, headFace);

  let hairMesh: THREE.Mesh | null = null;
  if (opts.isPolice) {
    const cap = new THREE.Mesh(a.policeCapGeo, a.capMat);
    cap.castShadow = opts.castShadow;
    freezeObj(cap);
    shadowCasts.push(cap);
    const visor = new THREE.Mesh(a.policeVisorGeo, a.shoeMat);
    const napeHair = new THREE.Mesh(a.policeCapNapeHairGeo, a.policeNapeHairMat);
    const capBadge = new THREE.Mesh(a.policeCapBadgeGeo, a.metalAccentMat);
    freezeObj(visor);
    freezeObj(napeHair);
    freezeObj(capBadge);
    headPivot.add(cap, visor, napeHair, capBadge);
  } else {
    const hair = new THREE.Mesh(a.headHairGeo, hairMat);
    hair.castShadow = opts.castShadow;
    freezeObj(hair);
    shadowCasts.push(hair);
    headPivot.add(hair);
    hairMesh = hair;
  }

  return {
    bodyPivot,
    headPivot,
    lod1Group,
    shadowCasts,
    legL: legLPack.piv,
    legR: legRPack.piv,
    kneeL: legLPack.knee,
    kneeR: legRPack.knee,
    armL: armLPack.piv,
    armR: armRPack.piv,
    elbowL: armLPack.elbow,
    elbowR: armRPack.elbow,
    hairMesh,
    shirtMat,
  };
}
