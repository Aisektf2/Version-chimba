import {
  REAL_CALDAS_BOUNDS_XZ,
  REAL_ROAD_WAYS,
} from './caldasRealMapData';
import {
  SURFACE_SIDEWALK_HEIGHT,
  getWaterStateAtXZ,
  groundHeightAtXZ,
  isPointInsideStaticColliderXZ,
  isPointOnDrivableAsphaltXZ,
} from './geo';

export type RealRoadWay = (typeof REAL_ROAD_WAYS)[number];

export interface StreetLampPlacement {
  x: number;
  y: number;
  z: number;
  /** Y rotation in radians so local +X arm points directly toward the road centerline. */
  rotY: number;
  /** World-space position directly underneath the downward luminaire lens. */
  headX: number;
  headY: number;
  headZ: number;
  /** World-space ground target point over the road carriageway where the SpotLight aims. */
  targetX: number;
  targetY: number;
  targetZ: number;
  roadClass: number;
  side: -1 | 1;
}

export interface StreetLampPlacementOptions {
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Distance from asphalt curb edge into the raised sidewalk deck (m). */
  curbOffsetFromEdgeM?: number;
  /** Horizontal reach of the overhanging luminaire arm from the pole axis (m). */
  armReachM?: number;
  /** Height of the downward luminaire lens above the sidewalk surface (m). */
  lensHeightM?: number;
  /** Extra horizontal aim distance beyond the pole toward the road centerline (m). */
  targetReachM?: number;
  /** Global minimum Euclidean spacing between any two placed streetlamps (m). */
  minSpacingAnyM?: number;
  /** Minimum spacing between lamps along the same side of a street (m). */
  minSpacingSameSideM?: number;
  /** Clearance radius around the pole base against buildings/static colliders (m). */
  poleClearanceRadiusM?: number;
  /** Clearance radius around the overhanging head against buildings/static colliders (m). */
  headClearanceRadiusM?: number;
  /** Outset pad when rejecting points on drivable asphalt (m). */
  asphaltClearancePadM?: number;
  /** Optional custom predicate overrides for pure unit testing. */
  isOnDrivableAsphalt?: (x: number, z: number, padM: number) => boolean;
  isBlockedByCollider?: (x: number, z: number, radiusM: number) => boolean;
  isInWater?: (x: number, z: number) => boolean;
  sampleGroundY?: (x: number, z: number) => number;
}

export const STREET_LAMP_ARM_REACH_M = 1.68;
export const STREET_LAMP_LENS_HEIGHT_M = 5.96;
export const STREET_LAMP_CURB_OFFSET_M = 0.48;
export const STREET_LAMP_TARGET_REACH_M = 2.45;

const DEFAULT_BOUNDS = {
  minX: REAL_CALDAS_BOUNDS_XZ.minX + 32,
  maxX: REAL_CALDAS_BOUNDS_XZ.maxX - 32,
  minZ: REAL_CALDAS_BOUNDS_XZ.minZ + 32,
  maxZ: REAL_CALDAS_BOUNDS_XZ.maxZ - 32,
};

/**
 * Returns desired longitudinal spacing (m) and whether both sides of the road
 * receive alternating lamps for a given OSM road class.
 */
export function getLampSpacingForRoadClass(
  roadClass: number,
  widthM: number
): { spacingM: number; alternateSides: boolean; skip: boolean } {
  if (roadClass >= 5) return { spacingM: 999, alternateSides: false, skip: true };
  if (roadClass === 0) return { spacingM: 25, alternateSides: true, skip: false };
  if (roadClass === 1) return { spacingM: 27, alternateSides: true, skip: false };
  if (roadClass === 2) return { spacingM: 30, alternateSides: true, skip: false };
  if (roadClass === 3) return { spacingM: 34, alternateSides: true, skip: false };
  // roadClass === 4 (service lanes): only light reasonably wide lanes with wider spacing
  if (widthM < 4.2) return { spacingM: 999, alternateSides: false, skip: true };
  return { spacingM: 42, alternateSides: false, skip: false };
}

function hashGridKey(cx: number, cz: number): number {
  return ((cx + 2048) << 12) ^ (cz + 2048);
}

/**
 * Pure, deterministic placement algorithm that populates roads across the map
 * with downward-facing streetlamps strictly on raised sidewalks, spaced logically,
 * clear of buildings/water/asphalt, and oriented directly toward the road lane.
 */
export function generateStreetLampPlacements(
  roads: readonly RealRoadWay[],
  opts: StreetLampPlacementOptions = {}
): StreetLampPlacement[] {
  const bounds = opts.bounds ?? DEFAULT_BOUNDS;
  const curbOffsetM = opts.curbOffsetFromEdgeM ?? STREET_LAMP_CURB_OFFSET_M;
  const armReachM = opts.armReachM ?? STREET_LAMP_ARM_REACH_M;
  const lensHeightM = opts.lensHeightM ?? STREET_LAMP_LENS_HEIGHT_M;
  const targetReachM = opts.targetReachM ?? STREET_LAMP_TARGET_REACH_M;
  const minSpacingAnyM = opts.minSpacingAnyM ?? 13.5;
  const minSpacingSameSideM = opts.minSpacingSameSideM ?? 18.0;
  const poleClearanceM = opts.poleClearanceRadiusM ?? 0.42;
  const headClearanceM = opts.headClearanceRadiusM ?? 0.25;
  const asphaltPadM = opts.asphaltClearancePadM ?? 0.14;

  const isOnAsphalt = opts.isOnDrivableAsphalt ?? isPointOnDrivableAsphaltXZ;
  const isBlocked =
    opts.isBlockedByCollider ?? ((x: number, z: number, r: number) => isPointInsideStaticColliderXZ(x, z, r));
  const isInWater = opts.isInWater ?? ((x: number, z: number) => getWaterStateAtXZ(x, z).inWater);
  const sampleY = opts.sampleGroundY ?? ((x: number, z: number) => groundHeightAtXZ(x, z) + SURFACE_SIDEWALK_HEIGHT);

  const cellSize = Math.max(minSpacingAnyM, minSpacingSameSideM);
  const grid = new Map<number, StreetLampPlacement[]>();
  const placed: StreetLampPlacement[] = [];

  const canPlaceAtSpacing = (x: number, z: number, fx: number, fz: number): boolean => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const minAnySq = minSpacingAnyM * minSpacingAnyM;
    const minSameSq = minSpacingSameSideM * minSpacingSameSideM;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = grid.get(hashGridKey(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const other = bucket[i];
          const ox = x - other.x;
          const oz = z - other.z;
          const dSq = ox * ox + oz * oz;
          if (dSq < minAnySq) return false;
          // If facing nearly the same direction (same curb/side), enforce wider spacing
          if (dSq < minSameSq) {
            const ofx = Math.cos(other.rotY);
            const ofz = -Math.sin(other.rotY);
            const dot = fx * ofx + fz * ofz;
            if (dot > 0.55) return false;
          }
        }
      }
    }
    return true;
  };

  const registerLamp = (lamp: StreetLampPlacement): void => {
    placed.push(lamp);
    const key = hashGridKey(Math.floor(lamp.x / cellSize), Math.floor(lamp.z / cellSize));
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(lamp);
  };

  // Prioritize major avenues first so arterial streets claim optimal evenly-spaced poles
  // before intersecting residential/service roads fill in around them.
  const orderedIndices: number[] = [];
  for (let i = 0; i < roads.length; i++) orderedIndices.push(i);
  orderedIndices.sort((a, b) => {
    const ca = roads[a][0];
    const cb = roads[b][0];
    if (ca !== cb) return ca - cb;
    return a - b;
  });

  for (let oi = 0; oi < orderedIndices.length; oi++) {
    const way = roads[orderedIndices[oi]];
    const [roadClass, widthM, , , flat] = way;
    const rule = getLampSpacingForRoadClass(roadClass, widthM);
    if (rule.skip || flat.length < 4) continue;

    const halfRoad = widthM * 0.5;
    const lateralDist = halfRoad + curbOffsetM;
    const effectiveTargetReach = Math.min(targetReachM, Math.max(armReachM + 0.3, lateralDist + 0.4));

    let segStartDist = 0;
    let nextStation = Math.min(rule.spacingM * 0.5, 10);
    let stepIndex = 0;

    for (let i = 0; i < flat.length - 2; i += 2) {
      const ax = flat[i];
      const az = flat[i + 1];
      const bx = flat[i + 2];
      const bz = flat[i + 3];
      const vx = bx - ax;
      const vz = bz - az;
      const segLen = Math.hypot(vx, vz);
      if (segLen < 0.5) continue;

      const tx = vx / segLen;
      const tz = vz / segLen;
      // Right-hand perpendicular normal in XZ plane
      const nx = tz;
      const nz = -tx;
      const segEndDist = segStartDist + segLen;

      while (nextStation <= segEndDist) {
        const localS = nextStation - segStartDist;
        const cx = ax + tx * localS;
        const cz = az + tz * localS;

        const preferredSide: -1 | 1 =
          rule.alternateSides ? (stepIndex % 2 === 0 ? 1 : -1) : 1;
        const sideOrder: ReadonlyArray<-1 | 1> = rule.alternateSides
          ? [preferredSide, (preferredSide === 1 ? -1 : 1)]
          : [1, -1];

        for (let si = 0; si < sideOrder.length; si++) {
          const side = sideOrder[si];
          const lx = cx + nx * side * lateralDist;
          const lz = cz + nz * side * lateralDist;

          if (lx < bounds.minX || lx > bounds.maxX || lz < bounds.minZ || lz > bounds.maxZ) {
            continue;
          }

          // Direction from pole base directly toward the road centerline
          const fx = -nx * side;
          const fz = -nz * side;

          if (isOnAsphalt(lx, lz, asphaltPadM)) continue;
          if (isInWater(lx, lz)) continue;
          if (isBlocked(lx, lz, poleClearanceM)) continue;

          const headX = lx + fx * armReachM;
          const headZ = lz + fz * armReachM;
          if (isBlocked(headX, headZ, headClearanceM)) continue;

          if (!canPlaceAtSpacing(lx, lz, fx, fz)) continue;

          const y = sampleY(lx, lz);
          const targetX = lx + fx * effectiveTargetReach;
          const targetZ = lz + fz * effectiveTargetReach;
          // Target height slightly below sidewalk to match the lower road asphalt plane (-0.06m)
          const targetY = y - 0.06;
          // Local +X arm rotates by rotY to (cos(rotY), 0, -sin(rotY)) === (fx, 0, fz)
          const rotY = Math.atan2(-fz, fx);

          registerLamp({
            x: lx,
            y,
            z: lz,
            rotY,
            headX,
            headY: y + lensHeightM,
            headZ,
            targetX,
            targetY,
            targetZ,
            roadClass,
            side,
          });
          break;
        }

        stepIndex++;
        nextStation += rule.spacingM;
      }

      segStartDist = segEndDist;
    }
  }

  return placed;
}

/**
 * Selects up to `maxCount` closest streetlamps to `(refX, refZ)` using luminaire head
 * coordinates, writing winning indices into `outIndices` and squared distances into
 * `outDistSq` with zero allocations. Returns the count of selected lamps.
 */
export function selectClosestStreetLampsInPlace(
  lamps: readonly StreetLampPlacement[],
  refX: number,
  refZ: number,
  maxCount: number,
  outIndices: Int32Array,
  outDistSq: Float64Array
): number {
  const kMax = Math.min(maxCount, outIndices.length, outDistSq.length);
  for (let k = 0; k < outIndices.length; k++) {
    outIndices[k] = -1;
    outDistSq[k] = Infinity;
  }
  if (kMax <= 0 || lamps.length === 0) return 0;

  let filled = 0;
  for (let i = 0; i < lamps.length; i++) {
    const lp = lamps[i];
    const dx = lp.headX - refX;
    const dz = lp.headZ - refZ;
    const d2 = dx * dx + dz * dz;
    if (d2 >= outDistSq[kMax - 1]) continue;

    for (let k = 0; k < kMax; k++) {
      if (d2 < outDistSq[k]) {
        for (let m = kMax - 1; m > k; m--) {
          outDistSq[m] = outDistSq[m - 1];
          outIndices[m] = outIndices[m - 1];
        }
        outDistSq[k] = d2;
        outIndices[k] = i;
        if (filled < kMax) filled++;
        break;
      }
    }
  }
  return filled;
}

export function buildCaldasStreetLamps(): StreetLampPlacement[] {
  return generateStreetLampPlacements(REAL_ROAD_WAYS);
}

/**
 * Smooth cubic fade factor in [0, 1] for real dynamic SpotLights so they crossfade
 * invisibly over the baked instanced ground pools instead of snapping on/off.
 * Returns 1.0 inside `fadeStartM` and 0.0 beyond `fadeEndM`.
 */
export function computeStreetSpotLightFade(
  distSq: number,
  fadeStartM = 20,
  fadeEndM = 58
): number {
  if (fadeEndM <= fadeStartM) return distSq <= fadeStartM * fadeStartM ? 1 : 0;
  const dist = Math.sqrt(Math.max(0, distSq));
  if (dist <= fadeStartM) return 1;
  if (dist >= fadeEndM) return 0;
  const t = 1 - (dist - fadeStartM) / (fadeEndM - fadeStartM);
  return t * t * (3 - 2 * t);
}
