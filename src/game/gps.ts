import { findShortestRoadPath, latToZ, lngToX } from './geo';
import { clamp01 } from './mathUtils';
import type { LatLng } from './types';

export const GPS_ARRIVAL_RADIUS_M = 18;
export const GPS_REROUTE_DISTANCE_M = 38;
const MIN_SEGMENT_LEN_M = 1.5;

function distMetersXZ(a: LatLng, b: LatLng): number {
  return Math.hypot(lngToX(b.lng) - lngToX(a.lng), latToZ(b.lat) - latToZ(a.lat));
}

function projectPointToSegmentXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { distM: number; t: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-6) {
    return { distM: Math.hypot(px - ax, pz - az), t: 0 };
  }
  const t = clamp01(((px - ax) * abx + (pz - az) * abz) / lenSq);
  const projX = ax + abx * t;
  const projZ = az + abz * t;
  return { distM: Math.hypot(px - projX, pz - projZ), t };
}

function dedupeRoute(points: LatLng[], minGapM = MIN_SEGMENT_LEN_M): LatLng[] {
  if (points.length <= 2) return points.map((p) => ({ lat: p.lat, lng: p.lng }));
  const out: LatLng[] = [{ lat: points[0].lat, lng: points[0].lng }];
  for (let i = 1; i < points.length - 1; i++) {
    if (distMetersXZ(out[out.length - 1], points[i]) >= minGapM) {
      out.push({ lat: points[i].lat, lng: points[i].lng });
    }
  }
  const last = points[points.length - 1];
  if (distMetersXZ(out[out.length - 1], last) >= 0.25 || out.length === 1) {
    out.push({ lat: last.lat, lng: last.lng });
  }
  return out;
}

/**
 * Removes any backward start/end hook created when A* snaps origin/dest to the
 * nearest road intersection behind the player or past the destination.
 */
function trimStartAndEndHooks(points: LatLng[]): LatLng[] {
  let out = dedupeRoute(points);

  // Trim backward start hook: if origin already lies forward along [p1, p2], skip p1.
  if (out.length >= 3) {
    const ox = lngToX(out[0].lng);
    const oz = latToZ(out[0].lat);
    const ax = lngToX(out[1].lng);
    const az = latToZ(out[1].lat);
    const bx = lngToX(out[2].lng);
    const bz = latToZ(out[2].lat);
    const proj = projectPointToSegmentXZ(ox, oz, ax, az, bx, bz);
    const v1x = ax - ox;
    const v1z = az - oz;
    const v2x = bx - ox;
    const v2z = bz - oz;
    const l1 = Math.hypot(v1x, v1z);
    const l2 = Math.hypot(v2x, v2z);
    const backtracks = l1 > 1 && l2 > 1 && (v1x * v2x + v1z * v2z) / (l1 * l2) < -0.2;
    if ((proj.t > 0.05 && proj.distM <= 14) || backtracks) {
      out = [out[0], ...out.slice(2)];
    }
  }

  // Trim overshoot end hook: if dest already lies along [p_{n-3}, p_{n-2}], skip p_{n-2}.
  if (out.length >= 3) {
    const lastIdx = out.length - 1;
    const dx = lngToX(out[lastIdx].lng);
    const dz = latToZ(out[lastIdx].lat);
    const ax = lngToX(out[lastIdx - 2].lng);
    const az = latToZ(out[lastIdx - 2].lat);
    const bx = lngToX(out[lastIdx - 1].lng);
    const bz = latToZ(out[lastIdx - 1].lat);
    const proj = projectPointToSegmentXZ(dx, dz, ax, az, bx, bz);
    const v1x = bx - dx;
    const v1z = bz - dz;
    const v2x = ax - dx;
    const v2z = az - dz;
    const l1 = Math.hypot(v1x, v1z);
    const l2 = Math.hypot(v2x, v2z);
    const overshoots = l1 > 1 && l2 > 1 && (v1x * v2x + v1z * v2z) / (l1 * l2) < -0.2;
    if ((proj.t < 0.95 && proj.distM <= 14) || overshoots) {
      out = [...out.slice(0, lastIdx - 1), out[lastIdx]];
    }
  }

  return out;
}

/**
 * Builds a clean road GPS polyline from origin to dest without start/end hooks.
 */
export function buildGpsRoute(origin: LatLng, dest: LatLng): LatLng[] {
  const raw = findShortestRoadPath(origin, dest);
  return trimStartAndEndHooks(raw);
}

/**
 * Advances a GPS route as the player moves by projecting onto every road segment
 * (instead of vertices starting at pos, which permanently stuck at index 0).
 * Automatically trims passed nodes and reroutes if the player leaves the path.
 */
export function updateGpsRouteProgress(
  routePath: LatLng[],
  pos: LatLng,
  dest: LatLng,
  rerouteThresholdM = GPS_REROUTE_DISTANCE_M
): LatLng[] {
  if (routePath.length < 2) {
    return buildGpsRoute(pos, dest);
  }

  const px = lngToX(pos.lng);
  const pz = latToZ(pos.lat);

  let bestSegIdx = 0;
  let bestDistM = Infinity;

  for (let i = 0; i < routePath.length - 1; i++) {
    const a = routePath[i];
    const b = routePath[i + 1];
    const { distM } = projectPointToSegmentXZ(
      px,
      pz,
      lngToX(a.lng),
      latToZ(a.lat),
      lngToX(b.lng),
      latToZ(b.lat)
    );
    // Prefer the later segment on ties at a corner/node so progress advances monotonically.
    if (distM < bestDistM - 0.1 || (i > bestSegIdx && distM <= bestDistM + 0.5 && distM <= 4.0)) {
      bestDistM = distM;
      bestSegIdx = i;
    }
  }

  if (bestDistM > rerouteThresholdM) {
    return buildGpsRoute(pos, dest);
  }

  const tailStart = bestSegIdx + 1;
  const remaining: LatLng[] = [{ lat: pos.lat, lng: pos.lng }];
  for (let i = tailStart; i < routePath.length; i++) {
    const pt = routePath[i];
    // Skip any immediately ahead node we are practically standing on (unless it's the final dest).
    if (i < routePath.length - 1 && distMetersXZ(pos, pt) < MIN_SEGMENT_LEN_M) {
      continue;
    }
    remaining.push({ lat: pt.lat, lng: pt.lng });
  }

  if (remaining.length < 2) {
    remaining.push({ lat: dest.lat, lng: dest.lng });
  }
  return remaining;
}
