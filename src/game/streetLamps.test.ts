import assert from 'node:assert/strict';
import test from 'node:test';
import { REAL_ROAD_WAYS } from './caldasRealMapData';
import {
  getWaterStateAtXZ,
  isPointInsideStaticColliderXZ,
  isPointOnDrivableAsphaltXZ,
} from './geo';
import {
  buildCaldasStreetLamps,
  computeStreetSpotLightFade,
  generateStreetLampPlacements,
  selectClosestStreetLampsInPlace,
  type RealRoadWay,
} from './streetLamps';

function findBestAlignedAdjacentRoad(
  x: number,
  z: number,
  fx: number,
  fz: number,
  roads: readonly RealRoadWay[]
): { edgeDist: number; dot: number } | null {
  let best: { edgeDist: number; dot: number } | null = null;
  for (let i = 0; i < roads.length; i++) {
    const [roadClass, widthM, , , flat] = roads[i];
    if (roadClass >= 5) continue;
    const halfW = widthM * 0.5;
    for (let j = 0; j < flat.length - 2; j += 2) {
      const ax = flat[j];
      const az = flat[j + 1];
      const bx = flat[j + 2];
      const bz = flat[j + 3];
      const vx = bx - ax;
      const vz = bz - az;
      const lenSq = vx * vx + vz * vz;
      let t = 0;
      if (lenSq > 1e-6) {
        t = ((x - ax) * vx + (z - az) * vz) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const cx = ax + t * vx;
      const cz = az + t * vz;
      const dx = cx - x;
      const dz = cz - z;
      const d = Math.hypot(dx, dz);
      const edgeDist = d - halfW;
      if (edgeDist < 0.1 || edgeDist > 0.85 || d < 1e-6) continue;
      const dot = (dx * fx + dz * fz) / d;
      if (!best || dot > best.dot) {
        best = { edgeDist, dot };
      }
    }
  }
  return best;
}

test('synthetic straight road places lamps alternately on sidewalks facing inward', () => {
  const roads: RealRoadWay[] = [
    [1, 10, 0, 'Avenida Test', [0, 0, 120, 0]],
  ];
  const lamps = generateStreetLampPlacements(roads, {
    bounds: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 },
    isOnDrivableAsphalt: (_x, z, pad) => Math.abs(z) <= 5 + pad,
    isBlockedByCollider: () => false,
    isInWater: () => false,
    sampleGroundY: () => 0.17,
  });

  assert.ok(lamps.length >= 4, `expected >=4 lamps, got ${lamps.length}`);
  const sides = new Set(lamps.map((l) => l.side));
  assert.ok(sides.has(1) && sides.has(-1), 'expected alternating lamps on both sides');

  for (const lamp of lamps) {
    assert.ok(Math.abs(Math.abs(lamp.z) - 5.48) < 0.01, `expected sidewalk offset ~5.48, got ${lamp.z}`);
    const fx = Math.cos(lamp.rotY);
    const fz = -Math.sin(lamp.rotY);
    // Facing straight toward z=0 means fz has opposite sign to lamp.z
    assert.ok(fz * lamp.z < -0.99, `lamp should face inward toward road centerline, got fz=${fz}, z=${lamp.z}`);
    assert.ok(Math.abs(fx) < 0.01);
    assert.ok(Math.abs(lamp.headZ) < Math.abs(lamp.z), 'luminaire head should overhang toward the road');
    assert.ok(Math.abs(lamp.targetZ) < Math.abs(lamp.headZ), 'target should aim further into the road');
    assert.ok(lamp.headY > lamp.y + 5.0);
  }
});

test('synthetic road falls back to opposite side when one curb is blocked by a building', () => {
  const roads: RealRoadWay[] = [
    [1, 8, 0, 'Calle Bloqueada', [0, 0, 100, 0]],
  ];
  const lamps = generateStreetLampPlacements(roads, {
    bounds: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 },
    isOnDrivableAsphalt: (_x, z, pad) => Math.abs(z) <= 4 + pad,
    // Block the negative-Z sidewalk completely
    isBlockedByCollider: (_x, z) => z < 0,
    isInWater: () => false,
    sampleGroundY: () => 0.17,
  });

  assert.ok(lamps.length >= 3);
  for (const lamp of lamps) {
    assert.ok(lamp.z > 4.2, `expected fallback onto clear +Z sidewalk, got z=${lamp.z}`);
  }
});

test('Caldas streetlamps cover the map cleanly on sidewalks with logical spacing and road-facing aim', () => {
  const lamps = buildCaldasStreetLamps();
  assert.ok(lamps.length >= 250, `expected wide Caldas coverage (>=250 lamps), got ${lamps.length}`);

  // Deterministic output
  const again = buildCaldasStreetLamps();
  assert.equal(again.length, lamps.length);
  assert.deepEqual(again[0], lamps[0]);

  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    assert.ok(Number.isFinite(l.x) && Number.isFinite(l.y) && Number.isFinite(l.z));
    assert.ok(Number.isFinite(l.rotY) && Number.isFinite(l.headX) && Number.isFinite(l.targetX));

    // Must not sit on drivable road asphalt
    assert.equal(
      isPointOnDrivableAsphaltXZ(l.x, l.z, 0.05),
      false,
      `lamp ${i} at (${l.x.toFixed(2)}, ${l.z.toFixed(2)}) overlaps drivable asphalt`
    );

    // Must not clip building/static colliders
    assert.equal(
      isPointInsideStaticColliderXZ(l.x, l.z, 0.3),
      false,
      `lamp ${i} at (${l.x.toFixed(2)}, ${l.z.toFixed(2)}) collides with static structure`
    );

    // Must not stand inside unbridged river/quebrada water
    assert.equal(
      getWaterStateAtXZ(l.x, l.z).inWater,
      false,
      `lamp ${i} at (${l.x.toFixed(2)}, ${l.z.toFixed(2)}) spawned in water`
    );

    // Must face perpendicular (>0.98) toward its adjacent road curb from the raised sidewalk
    const fx = Math.cos(l.rotY);
    const fz = -Math.sin(l.rotY);
    const aligned = findBestAlignedAdjacentRoad(l.x, l.z, fx, fz, REAL_ROAD_WAYS);
    assert.ok(
      aligned !== null && aligned.dot > 0.98,
      `lamp ${i} failed sidewalk road-facing check: ${JSON.stringify(aligned)}`
    );
    assert.equal(
      isPointOnDrivableAsphaltXZ(l.headX, l.headZ, 0.2),
      true,
      `lamp ${i} luminaire head (${l.headX.toFixed(2)}, ${l.headZ.toFixed(2)}) does not overhang drivable asphalt`
    );

    // Minimum spacing check against all later lamps
    for (let j = i + 1; j < lamps.length; j++) {
      const o = lamps[j];
      const dist = Math.hypot(l.x - o.x, l.z - o.z);
      assert.ok(
        dist >= 13.49,
        `lamps ${i} and ${j} too close: ${dist.toFixed(2)}m`
      );
    }
  }
});

test('selectClosestStreetLampsInPlace picks nearest luminaire heads sorted ascending', () => {
  const roads: RealRoadWay[] = [[0, 10, 0, 'Via', [0, 0, 200, 0]]];
  const lamps = generateStreetLampPlacements(roads, {
    bounds: { minX: -300, maxX: 300, minZ: -300, maxZ: 300 },
    isOnDrivableAsphalt: (_x, z, pad) => Math.abs(z) <= 5 + pad,
    isBlockedByCollider: () => false,
    isInWater: () => false,
    sampleGroundY: () => 0.17,
  });

  const outIdx = new Int32Array(4);
  const outDist = new Float64Array(4);
  const n = selectClosestStreetLampsInPlace(lamps, 90, 0, 3, outIdx, outDist);
  assert.equal(n, 3);
  assert.ok(outIdx[0] >= 0 && outIdx[1] >= 0 && outIdx[2] >= 0);
  assert.equal(outIdx[3], -1);
  assert.ok(outDist[0] <= outDist[1] && outDist[1] <= outDist[2]);
});

test('computeStreetSpotLightFade smoothly transitions from 1 near to 0 far with no snapping', () => {
  assert.equal(computeStreetSpotLightFade(0, 20, 58), 1);
  assert.equal(computeStreetSpotLightFade(20 * 20, 20, 58), 1);
  assert.equal(computeStreetSpotLightFade(58 * 58, 20, 58), 0);
  assert.equal(computeStreetSpotLightFade(120 * 120, 20, 58), 0);
  const mid = computeStreetSpotLightFade(39 * 39, 20, 58);
  assert.ok(Math.abs(mid - 0.5) < 0.01, `expected smooth midpoint ~0.5, got ${mid}`);
  const closer = computeStreetSpotLightFade(28 * 28, 20, 58);
  const farther = computeStreetSpotLightFade(50 * 50, 20, 58);
  assert.ok(closer > mid && mid > farther && farther > 0);
});
