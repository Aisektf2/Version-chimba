export interface BaseStreamingRanges {
  viewDist: number;
  bLod0: number;
  bLod1: number;
  trimCullDist: number;
  treeCull: number;
  treeLod1: number;
  lampCull: number;
  envCullDist: number;
  terrainCullDist: number;
  lodHyst: number;
}

export interface AirborneStreamingRanges extends BaseStreamingRanges {
  airFactor: number;
  fogDensityScale: number;
}

export const AIRBORNE_LOD_START_M = 9;
export const AIRBORNE_LOD_FULL_M = 72;

/**
 * Smooth cubic factor in [0, 1] representing how airborne/elevated the camera is
 * above local terrain. Returns 0 for normal ground play (<= 9m) and 1 at >= 72m.
 */
export function computeAirborneFactor(heightAboveGroundM: number): number {
  if (!Number.isFinite(heightAboveGroundM) || heightAboveGroundM <= AIRBORNE_LOD_START_M) {
    return 0;
  }
  if (heightAboveGroundM >= AIRBORNE_LOD_FULL_M) {
    return 1;
  }
  const t =
    (heightAboveGroundM - AIRBORNE_LOD_START_M) /
    (AIRBORNE_LOD_FULL_M - AIRBORNE_LOD_START_M);
  return t * t * (3 - 2 * t);
}

/**
 * Fog density multiplier for high-altitude vistas so the valley stays legible
 * without washing out into thick street-level haze when airborne.
 */
export function computeAirborneFogScale(airFactor: number): number {
  const clamped = airFactor < 0 ? 0 : airFactor > 1 ? 1 : airFactor;
  return 1 - clamped * 0.24;
}

function lerpUpTo(base: number, targetMin: number, t: number): number {
  const hi = base > targetMin ? base : targetMin;
  return base + (hi - base) * t;
}

/**
 * Zero-allocation updater that smoothly expands streaming rings, building/tree LOD
 * distances, and hysteresis margins when the camera rises above ground level so
 * aerial views render the entire valley crisply with no distracting LOD pop-in.
 */
export function applyAirborneStreamingBudgetsInPlace(
  base: BaseStreamingRanges,
  airFactor: number,
  out: AirborneStreamingRanges
): AirborneStreamingRanges {
  const t = airFactor < 0 ? 0 : airFactor > 1 ? 1 : airFactor;
  out.airFactor = t;
  out.viewDist = lerpUpTo(base.viewDist, 1280, t);
  out.bLod0 = lerpUpTo(base.bLod0, 260, t);
  out.bLod1 = lerpUpTo(base.bLod1, 960, t);
  // Keep small street-level trims reasonably bounded while avoiding abrupt popping
  out.trimCullDist = Math.min(out.bLod0, lerpUpTo(base.trimCullDist, 170, t));
  out.treeCull = lerpUpTo(base.treeCull, 820, t);
  out.treeLod1 = lerpUpTo(base.treeLod1, 320, t);
  out.lampCull = lerpUpTo(base.lampCull, 1180, t);
  out.envCullDist = lerpUpTo(base.envCullDist, 1380, t);
  out.terrainCullDist = lerpUpTo(base.terrainCullDist, 1520, t);
  // Wide hysteresis band prevents flickering/popping during flight or ramp jumps
  out.lodHyst = lerpUpTo(base.lodHyst, 56, t);
  out.fogDensityScale = computeAirborneFogScale(t);
  return out;
}
