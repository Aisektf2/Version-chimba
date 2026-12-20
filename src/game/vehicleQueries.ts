import { queryStaticCollidersNear } from './geo';
import type { PlayerState, StaticCollider } from './types';

export const _colRes = { dx: 0, dz: 0, hit: false };
export const _pushPtRes = { x: 0, z: 0, hit: false };

export { normalizeAngle } from './mathUtils';

export function resolveCircleAgainstColliderInPlace(
  x: number,
  z: number,
  radius: number,
  col: StaticCollider
): boolean {
  if (col.kind === 'circle') {
    const vx = x - col.x;
    const vz = z - col.z;
    const minDist = col.radius + radius;
    const distSq = vx * vx + vz * vz;
    if (distSq < minDist * minDist) {
      if (distSq < 1e-8) {
        _colRes.dx = minDist;
        _colRes.dz = 0;
        _colRes.hit = true;
        return true;
      }
      const dist = Math.sqrt(distSq);
      const push = minDist - dist;
      _colRes.dx = (vx / dist) * push;
      _colRes.dz = (vz / dist) * push;
      _colRes.hit = true;
      return true;
    }
    return false;
  }

  if (col.kind === 'poly') {
    // Fast bounding circle reject
    const bdx = x - col.x;
    const bdz = z - col.z;
    const maxR = col.radius + radius;
    if (bdx * bdx + bdz * bdz >= maxR * maxR) return false;

    const pts = col.pts;
    const n = pts.length;
    let minDistSq = Infinity;
    let bestCx = x;
    let bestCz = z;
    let inside = false;

    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = pts[j][0];
      const az = pts[j][1];
      const bx = pts[i][0];
      const bz = pts[i][1];

      // Ray-cast point-in-polygon parity test
      if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) {
        inside = !inside;
      }

      // Closest point on edge a -> b
      const ex = bx - ax;
      const ez = bz - az;
      const lenSq = ex * ex + ez * ez;
      let t = 0;
      if (lenSq > 1e-6) {
        t = ((x - ax) * ex + (z - az) * ez) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const cx = ax + t * ex;
      const cz = az + t * ez;
      const dx = x - cx;
      const dz = z - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) {
        minDistSq = dSq;
        bestCx = cx;
        bestCz = cz;
      }
    }

    if (!inside && minDistSq >= radius * radius) {
      return false;
    }

    const dist = Math.sqrt(minDistSq);
    if (inside) {
      // Push outward past nearest edge
      if (dist > 1e-5) {
        const push = dist + radius;
        _colRes.dx = ((bestCx - x) / dist) * push;
        _colRes.dz = ((bestCz - z) / dist) * push;
      } else {
        const ox = x - col.x;
        const oz = z - col.z;
        const oLen = Math.hypot(ox, oz) || 1;
        _colRes.dx = (ox / oLen) * radius;
        _colRes.dz = (oz / oLen) * radius;
      }
      _colRes.hit = true;
      return true;
    }

    if (dist > 1e-5) {
      const push = radius - dist;
      _colRes.dx = ((x - bestCx) / dist) * push;
      _colRes.dz = ((z - bestCz) / dist) * push;
    } else {
      const ox = x - col.x;
      const oz = z - col.z;
      const oLen = Math.hypot(ox, oz) || 1;
      _colRes.dx = (ox / oLen) * radius;
      _colRes.dz = (oz / oLen) * radius;
    }
    _colRes.hit = true;
    return true;
  }

  // Exact circle-vs-AABB resolution (smooth corner sliding, zero snagging!)
  const minX = col.x - col.halfW;
  const maxX = col.x + col.halfW;
  const minZ = col.z - col.halfD;
  const maxZ = col.z + col.halfD;
  const closestX = x < minX ? minX : x > maxX ? maxX : x;
  const closestZ = z < minZ ? minZ : z > maxZ ? maxZ : z;
  const vx = x - closestX;
  const vz = z - closestZ;
  const distSq = vx * vx + vz * vz;

  if (distSq >= radius * radius) {
    return false;
  }

  if (distSq > 0.00001) {
    const dist = Math.sqrt(distSq);
    const push = radius - dist;
    _colRes.dx = (vx / dist) * push;
    _colRes.dz = (vz / dist) * push;
    _colRes.hit = true;
    return true;
  }

  // Center is inside box: push out along shallowest axis
  const penLeft = x - minX + radius;
  const penRight = maxX - x + radius;
  const penTop = z - minZ + radius;
  const penBottom = maxZ - z + radius;
  const minPen = Math.min(penLeft, penRight, penTop, penBottom);
  if (minPen === penLeft) {
    _colRes.dx = -penLeft;
    _colRes.dz = 0;
  } else if (minPen === penRight) {
    _colRes.dx = penRight;
    _colRes.dz = 0;
  } else if (minPen === penTop) {
    _colRes.dx = 0;
    _colRes.dz = -penTop;
  } else {
    _colRes.dx = 0;
    _colRes.dz = penBottom;
  }
  _colRes.hit = true;
  return true;
}

export function pushPointOutOfWorldInPlace(x: number, z: number, radius: number): void {
  let outX = x;
  let outZ = z;
  let hit = false;

  const nearby = queryStaticCollidersNear(outX, outZ, radius + 2.5);
  const len = nearby.length;
  if (len > 0) {
    for (let pass = 0; pass < 2; pass++) {
      let any = false;
      for (let i = 0; i < len; i++) {
        if (resolveCircleAgainstColliderInPlace(outX, outZ, radius, nearby[i])) {
          outX += _colRes.dx;
          outZ += _colRes.dz;
          hit = true;
          any = true;
        }
      }
      if (!any) break;
    }
  }

  _pushPtRes.x = outX;
  _pushPtRes.z = outZ;
  _pushPtRes.hit = hit;
}

export function pushPointOutOfWorld(
  x: number,
  z: number,
  radius: number
): { x: number; z: number; hit: boolean } {
  pushPointOutOfWorldInPlace(x, z, radius);
  return { x: _pushPtRes.x, z: _pushPtRes.z, hit: _pushPtRes.hit };
}

export function getCrimeRadiusForLevel(wantedLevel: number): number {
  return 75 + Math.max(1, Math.min(6, wantedLevel)) * 10;
}

export function triggerCrimeAlert(
  player: PlayerState,
  incidentLat: number,
  incidentLng: number,
  starsBump = 1,
  minStars = 1
): void {
  const prevState = player.wantedState;
  player.wantedLevel = Math.min(6, Math.max(minStars, player.wantedLevel + starsBump));
  player.wantedState = 'active';
  player.wantedTimer = 18 + player.wantedLevel * 2;
  player.wantedEscaping = false;
  player.wantedEvadeProgress = 0;
  player.wantedCooldownLeft = 0;
  player.wantedSightLostTimer = 0;
  if (prevState === 'none') {
    // Show crime alert first; responding patrols arrive ~2.8s later with an initial catch-up speed boost
    player.wantedDispatchLeft = 2.8;
    player.policeCatchupLeft = 8.5;
  } else if (prevState === 'passive') {
    player.wantedDispatchLeft = 0;
    player.policeCatchupLeft = Math.max(player.policeCatchupLeft ?? 0, 6.5);
  }
  player.crimeLat = incidentLat;
  player.crimeLng = incidentLng;
  player.crimeRadiusM = getCrimeRadiusForLevel(player.wantedLevel);
}
