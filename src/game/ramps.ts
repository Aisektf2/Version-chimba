import {
  CALDAS_ROAD_SEGMENTS,
  CALDAS_URBAN_BOUNDS,
  createWaterSample,
  getSectorName,
  getWaterStateAtXZInPlace,
  groundHeightAtXZ,
  isNearAnyRoadXZ,
  isPointOnDrivableAsphaltXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  queryStaticCollidersNear,
} from './geo';
import type { StaticCollider } from './types';
import {
  createObbCollisionResult,
  resolveObbVsObbInPlace,
  type ObbCollisionResult,
} from './vehicleCollision';
import { registerRampRiseQuery } from './rampHeight';
import { clamp01 } from './mathUtils';

export type StuntRampVariant = 'kicker' | 'long_launch' | 'steep_stunt' | 'hill_jump';

export interface StuntRamp {
  id: string;
  name: string;
  sector: string;
  variant: StuntRampVariant;
  /** Center X in local world meters (East) */
  x: number;
  /** Center Z in local world meters (South) */
  z: number;
  /** Driving heading in radians (0 = +X East, PI/2 = +Z South), pointing from low entrance toward launch lip */
  heading: number;
  cosH: number;
  sinH: number;
  /** Total length along heading (m) */
  lengthM: number;
  /** Total drivable width perpendicular to heading (m) */
  widthM: number;
  /** Launch lip height above terrain at the lip (m) */
  heightM: number;
  /** Concave profile exponent (>1 gives zero-slope smooth entrance & upward launch kick) */
  curvePower: number;
  /** Bounding circle radius in XZ for O(1) spatial reject */
  boundRadius: number;
  /** Suggested approach coordinate ~22m behind ramp entrance */
  approachX: number;
  approachZ: number;
  approachLat: number;
  approachLng: number;
  lat: number;
  lng: number;
}

export const DEFAULT_OUTSKIRTS_RAMP_SEED = 20261218;
export const OUTSKIRTS_MIN_DIST_M = 285;
export const OUTSKIRTS_MAX_DIST_M = 605;
export const TARGET_OUTSKIRTS_RAMP_COUNT = 16;

let _waterProbe: ReturnType<typeof createWaterSample> | null = null;
function getWaterProbe(): ReturnType<typeof createWaterSample> {
  if (_waterProbe === null) {
    _waterProbe = createWaterSample();
  }
  return _waterProbe;
}

// Keep known test & teleport coordinates completely clear of generated ramps
const PROTECTED_SPOTS_XZ: ReadonlyArray<{ x: number; z: number; minDistM: number }> = [
  { x: 2.5, z: -24.5, minDistM: 25 }, // Parque Principal spawn
  { x: -58.0, z: 6.0, minDistM: 22 }, // Catedral
  { x: 168.0, z: 52.0, minDistM: 22 }, // Rio Medellin teleport
  { x: 342.0, z: 280.0, minDistM: 26 }, // Estadio
  { x: -305.0, z: -500.0, minDistM: 26 }, // La Inmaculada
  { x: -305.0, z: 33.0, minDistM: 24 }, // La Loceria
  { x: -460.0, z: 0.0, minDistM: 32 }, // Cristo Rey hillside test reference
];

function makeSeededRng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

function isPointInsideColliderApprox(x: number, z: number, padM: number, col: StaticCollider): boolean {
  if (col.kind === 'circle') {
    const r = col.radius + padM;
    const dx = x - col.x;
    const dz = z - col.z;
    return dx * dx + dz * dz < r * r;
  }
  if (col.kind === 'box') {
    return (
      Math.abs(x - col.x) < col.halfW + padM &&
      Math.abs(z - col.z) < col.halfD + padM
    );
  }
  const r = col.radius + padM;
  const dx = x - col.x;
  const dz = z - col.z;
  if (dx * dx + dz * dz >= r * r) return false;
  const pts = col.pts;
  const n = pts.length;
  let inside = false;
  let minD2 = Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = pts[j][0];
    const az = pts[j][1];
    const bx = pts[i][0];
    const bz = pts[i][1];
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) {
      inside = !inside;
    }
    const ex = bx - ax;
    const ez = bz - az;
    const lenSq = ex * ex + ez * ez;
    let t = lenSq > 1e-6 ? ((x - ax) * ex + (z - az) * ez) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const px = ax + t * ex;
    const pz = az + t * ez;
    const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d2 < minD2) minD2 = d2;
  }
  return inside || minD2 < padM * padM;
}

function isSpotBlockedByColliderOrWater(x: number, z: number, padM: number): boolean {
  const waterProbe = getWaterProbe();
  getWaterStateAtXZInPlace(x, z, waterProbe);
  if (waterProbe.inChannel || waterProbe.inWater) return true;
  const cols = queryStaticCollidersNear(x, z, padM + 4);
  for (let i = 0; i < cols.length; i++) {
    if (isPointInsideColliderApprox(x, z, padM, cols[i])) return true;
  }
  return false;
}

function isInsideSafeBounds(x: number, z: number, marginM = 24): boolean {
  const minX = lngToX(CALDAS_URBAN_BOUNDS.west) + marginM;
  const maxX = lngToX(CALDAS_URBAN_BOUNDS.east) - marginM;
  const minZ = latToZ(CALDAS_URBAN_BOUNDS.north) + marginM;
  const maxZ = latToZ(CALDAS_URBAN_BOUNDS.south) - marginM;
  return x >= minX && x <= maxX && z >= minZ && z <= maxZ;
}

function isRampFootprintValid(
  cx: number,
  cz: number,
  heading: number,
  lengthM: number,
  widthM: number,
  placed: ReadonlyArray<StuntRamp>
): boolean {
  const distCenter = Math.hypot(cx, cz);
  if (distCenter < OUTSKIRTS_MIN_DIST_M || distCenter > OUTSKIRTS_MAX_DIST_M) return false;
  if (!isInsideSafeBounds(cx, cz, 24)) return false;

  for (let i = 0; i < PROTECTED_SPOTS_XZ.length; i++) {
    const sp = PROTECTED_SPOTS_XZ[i];
    if (Math.hypot(cx - sp.x, cz - sp.z) < sp.minDistM) return false;
  }

  for (let i = 0; i < placed.length; i++) {
    const other = placed[i];
    if (Math.hypot(cx - other.x, cz - other.z) < 58) return false;
  }

  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const rightX = -sinH;
  const rightZ = cosH;
  const halfL = lengthM * 0.5;
  const halfW = widthM * 0.5;

  // 1) Check ramp body itself: completely off asphalt/sidewalk, buildings, and waterways
  for (let iu = -1; iu <= 1; iu++) {
    const uOff = iu * halfL;
    for (let iw = -1; iw <= 1; iw++) {
      const wOff = iw * halfW;
      const px = cx + cosH * uOff + rightX * wOff;
      const pz = cz + sinH * uOff + rightZ * wOff;
      if (!isInsideSafeBounds(px, pz, 14)) return false;
      if (isPointOnDrivableAsphaltXZ(px, pz, 2.2)) return false;
      if (isNearAnyRoadXZ(px, pz, 1.4)) return false;
      if (isSpotBlockedByColliderOrWater(px, pz, 2.6)) return false;
    }
  }

  // 2) Require clear run-up approach behind entrance (-halfL - 4 .. -halfL - 22)
  for (let d = 4; d <= 22; d += 6) {
    for (let iw = -1; iw <= 1; iw++) {
      const wOff = iw * (halfW * 0.85);
      const ax = cx - cosH * (halfL + d) + rightX * wOff;
      const az = cz - sinH * (halfL + d) + rightZ * wOff;
      if (!isInsideSafeBounds(ax, az, 12)) return false;
      if (isSpotBlockedByColliderOrWater(ax, az, 2.2)) return false;
    }
  }

  // 3) Require clear airborne landing corridor past lip (+halfL + 6 .. +halfL + 38)
  for (let d = 6; d <= 38; d += 8) {
    for (let iw = -1; iw <= 1; iw++) {
      const wOff = iw * (halfW * 0.85);
      const lx = cx + cosH * (halfL + d) + rightX * wOff;
      const lz = cz + sinH * (halfL + d) + rightZ * wOff;
      if (!isInsideSafeBounds(lx, lz, 10)) return false;
      if (isSpotBlockedByColliderOrWater(lx, lz, 2.8)) return false;
    }
  }

  // 4) Avoid wildly steep sideways cross-slopes under the ramp deck
  const yLeft = groundHeightAtXZ(cx - rightX * halfW, cz - rightZ * halfW);
  const yRight = groundHeightAtXZ(cx + rightX * halfW, cz + rightZ * halfW);
  if (Math.abs(yLeft - yRight) > 0.75) return false;

  return true;
}

const VARIANT_CONFIGS: ReadonlyArray<{
  variant: StuntRampVariant;
  label: string;
  lenRange: [number, number];
  widRange: [number, number];
  hRange: [number, number];
  powRange: [number, number];
}> = [
  {
    variant: 'kicker',
    label: 'Rampa Kicker',
    lenRange: [11.5, 14.0],
    widRange: [5.4, 6.6],
    hRange: [2.9, 3.8],
    powRange: [1.34, 1.48],
  },
  {
    variant: 'long_launch',
    label: 'Rampa Salto Largo',
    lenRange: [15.5, 19.0],
    widRange: [6.0, 7.4],
    hRange: [3.8, 4.9],
    powRange: [1.28, 1.40],
  },
  {
    variant: 'steep_stunt',
    label: 'Rampa Acrobática',
    lenRange: [10.8, 13.0],
    widRange: [5.0, 6.2],
    hRange: [3.8, 4.8],
    powRange: [1.40, 1.54],
  },
  {
    variant: 'hill_jump',
    label: 'Salto de Ladera',
    lenRange: [13.5, 16.5],
    widRange: [5.6, 6.8],
    hRange: [2.6, 3.5],
    powRange: [1.28, 1.40],
  },
];

function lerpRange(range: readonly [number, number], t: number): number {
  return range[0] + (range[1] - range[0]) * t;
}

function getQuadrantIndex(x: number, z: number): 0 | 1 | 2 | 3 {
  if (x >= 0 && z < 0) return 0; // NE: Variante Sur Norte / Andalucía
  if (x >= 0 && z >= 0) return 1; // SE: Estadio / Variante Sur / Felipe Echavarría
  if (x < 0 && z >= 0) return 2; // SW: Cristo Rey Sur / El Triángulo
  return 3; // NW: La Inmaculada / La Locería
}

/**
 * Generates randomized stunt/physics-test ramps distributed across the outskirts of Caldas
 * (North, South, East, West), clear of buildings, rivers, and road asphalt while staying close
 * enough to outskirts roads for fast high-speed approaches.
 */
export function generateOutskirtsRamps(
  seed: number = DEFAULT_OUTSKIRTS_RAMP_SEED,
  targetCount: number = TARGET_OUTSKIRTS_RAMP_COUNT
): StuntRamp[] {
  const rng = makeSeededRng(seed);

  // Collect outskirts road segments as organic anchors so ramps sit near real outskirts driving lines
  const roadAnchors: Array<{ x: number; z: number; heading: number }> = [];
  for (let i = 0; i < CALDAS_ROAD_SEGMENTS.length; i++) {
    const seg = CALDAS_ROAD_SEGMENTS[i];
    if (seg.roadClass > 4) continue;
    const mx = (seg.ax + seg.bx) * 0.5;
    const mz = (seg.az + seg.bz) * 0.5;
    const d = Math.hypot(mx, mz);
    if (d < OUTSKIRTS_MIN_DIST_M - 25 || d > OUTSKIRTS_MAX_DIST_M + 10) continue;
    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    if (len < 12) continue;
    roadAnchors.push({ x: mx, z: mz, heading: Math.atan2(dz, dx) });
  }

  const ramps: StuntRamp[] = [];
  const quadrantCounts = [0, 0, 0, 0];
  const minPerQuadrant = Math.max(1, Math.floor(targetCount / 4));

  const tryPlaceCandidate = (
    cx: number,
    cz: number,
    heading: number,
    preferredVariantIdx?: number
  ): boolean => {
    const vIdx = preferredVariantIdx ?? Math.floor(rng() * VARIANT_CONFIGS.length);
    const cfg = VARIANT_CONFIGS[vIdx % VARIANT_CONFIGS.length];
    const lengthM = Number(lerpRange(cfg.lenRange, rng()).toFixed(2));
    const widthM = Number(lerpRange(cfg.widRange, rng()).toFixed(2));
    const heightM = Number(lerpRange(cfg.hRange, rng()).toFixed(2));
    const curvePower = Number(lerpRange(cfg.powRange, rng()).toFixed(2));

    if (!isRampFootprintValid(cx, cz, heading, lengthM, widthM, ramps)) {
      return false;
    }

    const q = getQuadrantIndex(cx, cz);
    const halfL = lengthM * 0.5;
    const cosH = Math.cos(heading);
    const sinH = Math.sin(heading);
    const ll = metersXZToLatLng(cx, cz);
    const approachDist = halfL + 20;
    const approachX = cx - cosH * approachDist;
    const approachZ = cz - sinH * approachDist;
    const approachLL = metersXZToLatLng(approachX, approachZ);
    const sector = getSectorName(ll.lat, ll.lng);
    const idxNum = ramps.length + 1;

    ramps.push({
      id: `ramp-outskirts-${idxNum}`,
      name: `${cfg.label} #${idxNum} · ${sector}`,
      sector,
      variant: cfg.variant,
      x: Number(cx.toFixed(2)),
      z: Number(cz.toFixed(2)),
      heading,
      cosH,
      sinH,
      lengthM,
      widthM,
      heightM,
      curvePower,
      boundRadius: Math.hypot(halfL, widthM * 0.5) + 0.5,
      approachX,
      approachZ,
      approachLat: approachLL.lat,
      approachLng: approachLL.lng,
      lat: ll.lat,
      lng: ll.lng,
    });
    quadrantCounts[q]++;
    return true;
  };

  // Phase 1: Ensure every outskirts quadrant (NE, SE, SW, NW) gets balanced coverage near outskirts roads
  for (let pass = 0; pass < 2 && ramps.length < targetCount; pass++) {
    for (let q = 0; q < 4 && ramps.length < targetCount; q++) {
      if (pass === 0 && quadrantCounts[q] >= minPerQuadrant) continue;
      for (let attempt = 0; attempt < 220 && ramps.length < targetCount; attempt++) {
        if (pass === 0 && quadrantCounts[q] >= minPerQuadrant) break;

        let cx: number;
        let cz: number;
        let heading: number;

        if (roadAnchors.length > 0 && attempt % 3 !== 2) {
          const anchor = roadAnchors[Math.floor(rng() * roadAnchors.length)];
          const side = rng() < 0.5 ? 1 : -1;
          const lateralOff = 10.5 + rng() * 22.0;
          const perpX = -Math.sin(anchor.heading) * side;
          const perpZ = Math.cos(anchor.heading) * side;
          cx = anchor.x + perpX * lateralOff;
          cz = anchor.z + perpZ * lateralOff;
          const reverseRoad = rng() < 0.5 ? Math.PI : 0;
          const yawJitter = (rng() - 0.5) * 0.55;
          heading = normalizeAngle(anchor.heading + reverseRoad + yawJitter);
        } else {
          const qBaseAng =
            q === 0 ? -Math.PI * 0.25 : q === 1 ? Math.PI * 0.25 : q === 2 ? Math.PI * 0.75 : -Math.PI * 0.75;
          const ang = qBaseAng + (rng() - 0.5) * (Math.PI * 0.48);
          const rad = OUTSKIRTS_MIN_DIST_M + 20 + rng() * (OUTSKIRTS_MAX_DIST_M - OUTSKIRTS_MIN_DIST_M - 35);
          cx = Math.cos(ang) * rad;
          cz = Math.sin(ang) * rad;
          heading = normalizeAngle(rng() * Math.PI * 2 - Math.PI);
        }

        if (getQuadrantIndex(cx, cz) !== q) continue;
        tryPlaceCandidate(cx, cz, heading, ramps.length);
      }
    }
  }

  // Phase 2: Fill remaining slots randomly across all outskirts rings
  for (let attempt = 0; attempt < 1000 && ramps.length < targetCount; attempt++) {
    let cx: number;
    let cz: number;
    let heading: number;
    if (roadAnchors.length > 0 && attempt % 2 === 0) {
      const anchor = roadAnchors[Math.floor(rng() * roadAnchors.length)];
      const side = rng() < 0.5 ? 1 : -1;
      const lateralOff = 10.5 + rng() * 24.0;
      cx = anchor.x + -Math.sin(anchor.heading) * side * lateralOff;
      cz = anchor.z + Math.cos(anchor.heading) * side * lateralOff;
      heading = normalizeAngle(anchor.heading + (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.7);
    } else {
      const ang = rng() * Math.PI * 2;
      const rad = OUTSKIRTS_MIN_DIST_M + 15 + rng() * (OUTSKIRTS_MAX_DIST_M - OUTSKIRTS_MIN_DIST_M - 30);
      cx = Math.cos(ang) * rad;
      cz = Math.sin(ang) * rad;
      heading = normalizeAngle(rng() * Math.PI * 2 - Math.PI);
    }
    tryPlaceCandidate(cx, cz, heading, ramps.length);
  }

  return ramps;
}

let activeOutskirtsRamps: StuntRamp[] | null = null;
let activeOutskirtsSeed: number = DEFAULT_OUTSKIRTS_RAMP_SEED;

function pickInitialSeed(): number {
  if (typeof window !== 'undefined') {
    return ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || DEFAULT_OUTSKIRTS_RAMP_SEED;
  }
  return DEFAULT_OUTSKIRTS_RAMP_SEED;
}

export function getActiveOutskirtsRamps(): ReadonlyArray<StuntRamp> {
  if (activeOutskirtsRamps === null) {
    activeOutskirtsSeed = pickInitialSeed();
    activeOutskirtsRamps = generateOutskirtsRamps(activeOutskirtsSeed, TARGET_OUTSKIRTS_RAMP_COUNT);
  }
  return activeOutskirtsRamps;
}

export function getActiveOutskirtsRampSeed(): number {
  getActiveOutskirtsRamps();
  return activeOutskirtsSeed;
}

export function regenerateActiveOutskirtsRamps(seed?: number): ReadonlyArray<StuntRamp> {
  activeOutskirtsSeed =
    seed !== undefined
      ? seed >>> 0
      : ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || DEFAULT_OUTSKIRTS_RAMP_SEED;
  activeOutskirtsRamps = generateOutskirtsRamps(activeOutskirtsSeed, TARGET_OUTSKIRTS_RAMP_COUNT);
  return activeOutskirtsRamps;
}

export function setActiveOutskirtsRampsForTest(ramps: StuntRamp[] | null): void {
  activeOutskirtsRamps = ramps;
}

/**
 * Evaluates the local vertical rise (m) of a specific ramp above underlying terrain at world (x, z),
 * or 0 if (x, z) lies outside that ramp's drivable deck footprint.
 */
export function evaluateSingleRampRiseAtXZ(ramp: StuntRamp, x: number, z: number): number {
  const dx = x - ramp.x;
  const dz = z - ramp.z;
  if (dx * dx + dz * dz > ramp.boundRadius * ramp.boundRadius) return 0;

  const localFwd = dx * ramp.cosH + dz * ramp.sinH;
  const halfL = ramp.lengthM * 0.5;
  if (localFwd < -halfL || localFwd > halfL) return 0;

  const localRight = -dx * ramp.sinH + dz * ramp.cosH;
  const halfW = ramp.widthM * 0.5;
  if (localRight < -halfW || localRight > halfW) return 0;

  const u = clamp01((localFwd + halfL) / ramp.lengthM);
  return ramp.heightM * Math.pow(u, ramp.curvePower);
}

/**
 * Zero-allocation hot query returning the stunt ramp elevation rise (m) above groundHeightAtXZ(x, z),
 * or 0 when (x, z) is not on any ramp deck.
 */
export function getRampRiseAtXZ(x: number, z: number): number {
  // Fast spatial reject for central Caldas where no outskirts ramps are ever placed
  if (x * x + z * z < (OUTSKIRTS_MIN_DIST_M - 30) * (OUTSKIRTS_MIN_DIST_M - 30)) {
    return 0;
  }
  const ramps = getActiveOutskirtsRamps();
  let bestRise = 0;
  for (let i = 0; i < ramps.length; i++) {
    const r = evaluateSingleRampRiseAtXZ(ramps[i], x, z);
    if (r > bestRise) bestRise = r;
  }
  return bestRise;
}

registerRampRiseQuery(getRampRiseAtXZ);

/**
 * Evaluates total surface Y of any stunt ramp at (x, z), or null if not on a ramp.
 */
export function getRampSurfaceHeightAtXZ(x: number, z: number): number | null {
  const rise = getRampRiseAtXZ(x, z);
  if (rise <= 0) return null;
  return groundHeightAtXZ(x, z) + rise;
}

/**
 * Returns true if world (x, z) falls inside a ramp footprint or its immediate approach/landing lane,
 * used so procedural trees never spawn blocking a ramp jump.
 */
export function isNearAnyRampCorridorXZ(x: number, z: number, padM = 5.0): boolean {
  if (x * x + z * z < (OUTSKIRTS_MIN_DIST_M - 45) * (OUTSKIRTS_MIN_DIST_M - 45)) {
    return false;
  }
  const ramps = getActiveOutskirtsRamps();
  for (let i = 0; i < ramps.length; i++) {
    const r = ramps[i];
    const dx = x - r.x;
    const dz = z - r.z;
    const maxR = r.lengthM * 0.5 + 24 + padM;
    if (dx * dx + dz * dz > maxR * maxR) continue;
    const localFwd = dx * r.cosH + dz * r.sinH;
    const localRight = -dx * r.sinH + dz * r.cosH;
    if (
      localFwd >= -r.lengthM * 0.5 - 24 - padM &&
      localFwd <= r.lengthM * 0.5 + 24 + padM &&
      Math.abs(localRight) <= r.widthM * 0.5 + padM
    ) {
      return true;
    }
  }
  return false;
}

const _rampObbRes: ObbCollisionResult = createObbCollisionResult();

/**
 * Resolves solid under-deck side & rear wall collisions for vehicles hitting the raised structure
 * of a ramp from behind or sideways at ground level, while allowing vehicles driving up the front
 * slope or flying above the deck (`vehBodyY >= deckY - 0.58`) to pass cleanly without obstruction.
 */
export function resolveVehicleAgainstRampsInPlace(
  vehX: number,
  vehZ: number,
  vehHeading: number,
  vehHalfL: number,
  vehHalfW: number,
  vehBodyY: number,
  out: ObbCollisionResult
): boolean {
  out.hit = false;
  if (vehX * vehX + vehZ * vehZ < (OUTSKIRTS_MIN_DIST_M - 35) * (OUTSKIRTS_MIN_DIST_M - 35)) {
    return false;
  }

  const ramps = getActiveOutskirtsRamps();
  const vehBoundR = Math.hypot(vehHalfL, vehHalfW);

  for (let i = 0; i < ramps.length; i++) {
    const r = ramps[i];
    const dx = vehX - r.x;
    const dz = vehZ - r.z;
    const maxR = r.boundRadius + vehBoundR + 0.5;
    if (dx * dx + dz * dz > maxR * maxR) continue;

    // Height of ramp deck at vehicle's longitudinal projection along the ramp
    const localFwd = dx * r.cosH + dz * r.sinH;
    const halfL = r.lengthM * 0.5;
    const halfW = r.widthM * 0.5;
    const uClamped = clamp01((localFwd + halfL) / r.lengthM);
    const deckYAtVeh = groundHeightAtXZ(vehX, vehZ) + r.heightM * Math.pow(uClamped, r.curvePower);

    // On top of or flying over the deck (or entering low front approach): no solid wall hit
    if (vehBodyY >= deckYAtVeh - 0.58) continue;

    // Solid raised under-deck hull spans u in [0.22, 1.0] so low front entrance (<0.45m) stays open
    const solidCenterOffset = r.lengthM * 0.11;
    const solidHalfL = r.lengthM * 0.39;
    const solidCx = r.x + r.cosH * solidCenterOffset;
    const solidCz = r.z + r.sinH * solidCenterOffset;

    // Note: resolveObbVsObbInPlace orients normal from A toward B, so pass ramp as A and vehicle as B
    if (
      resolveObbVsObbInPlace(
        solidCx,
        solidCz,
        r.heading,
        solidHalfL,
        halfW,
        vehX,
        vehZ,
        vehHeading,
        vehHalfL,
        vehHalfW,
        _rampObbRes
      )
    ) {
      out.hit = true;
      out.nx = _rampObbRes.nx;
      out.nz = _rampObbRes.nz;
      out.overlap = _rampObbRes.overlap;
      out.contactX = _rampObbRes.contactX;
      out.contactZ = _rampObbRes.contactZ;
      return true;
    }
  }
  return false;
}

