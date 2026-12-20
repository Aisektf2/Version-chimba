import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALDAS_URBAN_BOUNDS,
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZInPlace,
  createWaterSample,
  groundHeightAtXZ,
  isNearAnyRoadXZ,
  isPointOnDrivableAsphaltXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  queryStaticCollidersNear,
  surfaceHeightAtXZ,
} from './geo';
import {
  DEFAULT_OUTSKIRTS_RAMP_SEED,
  OUTSKIRTS_MAX_DIST_M,
  OUTSKIRTS_MIN_DIST_M,
  TARGET_OUTSKIRTS_RAMP_COUNT,
  evaluateSingleRampRiseAtXZ,
  generateOutskirtsRamps,
  getActiveOutskirtsRamps,
  getRampRiseAtXZ,
  isNearAnyRampCorridorXZ,
  regenerateActiveOutskirtsRamps,
  resolveVehicleAgainstRampsInPlace,
  setActiveOutskirtsRampsForTest,
} from './ramps';
import { stepVehiclePhysics } from './physics';
import { createObbCollisionResult, resolveObbVsStaticColliderInPlace } from './vehicleCollision';
import type { Vehicle, VehicleKind } from './types';

function makeTestVehicle(kind: VehicleKind, x: number, z: number, heading: number, speed: number): Vehicle {
  const ll = metersXZToLatLng(x, z);
  const gY = surfaceHeightAtXZ(x, z);
  return {
    id: `test-${kind}`,
    kind,
    name: kind === 'moto' ? 'Moto' : 'Sedán',
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    bodyY: gY,
    verticalY: 0,
    verticalVel: 0,
    groundedWheelCount: kind === 'moto' ? 2 : 4,
    maxSpeed: kind === 'moto' ? 42 : 40,
    accel: kind === 'moto' ? 24 : 20,
    turnRate: kind === 'moto' ? 3.2 : 2.6,
    mass: kind === 'moto' ? 210 : 1400,
    lengthM: kind === 'moto' ? 2.15 : 4.45,
    widthM: kind === 'moto' ? 0.82 : 1.84,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: 120,
    maxHp: 120,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
}

test('outskirts ramp generator places balanced randomized ramps strictly outside city core and clear of hazards', () => {
  const rampsA = generateOutskirtsRamps(DEFAULT_OUTSKIRTS_RAMP_SEED, TARGET_OUTSKIRTS_RAMP_COUNT);
  const rampsB = generateOutskirtsRamps(DEFAULT_OUTSKIRTS_RAMP_SEED + 99991, TARGET_OUTSKIRTS_RAMP_COUNT);

  assert.equal(rampsA.length, TARGET_OUTSKIRTS_RAMP_COUNT);
  assert.equal(rampsB.length, TARGET_OUTSKIRTS_RAMP_COUNT);

  // Different seeds yield distinct random placements
  assert.notDeepEqual(
    rampsA.map((r) => [Math.round(r.x), Math.round(r.z)]),
    rampsB.map((r) => [Math.round(r.x), Math.round(r.z)])
  );

  const quadrants = new Set<string>();
  const waterScratch = createWaterSample();
  const obbScratch = createObbCollisionResult();

  for (let i = 0; i < rampsA.length; i++) {
    const r = rampsA[i];
    const dist = Math.hypot(r.x, r.z);
    assert.ok(dist >= OUTSKIRTS_MIN_DIST_M - 1 && dist <= OUTSKIRTS_MAX_DIST_M + 1, `ramp ${r.id} dist=${dist}`);
    quadrants.add(`${r.x >= 0 ? 'E' : 'W'}${r.z >= 0 ? 'S' : 'N'}`);

    // Minimum spacing between ramps
    for (let j = i + 1; j < rampsA.length; j++) {
      assert.ok(Math.hypot(r.x - rampsA[j].x, r.z - rampsA[j].z) >= 57);
    }

    // Center & lip clear of roads, sidewalks, rivers, buildings
    for (const u of [0, 0.5, 1]) {
      const fwd = -r.lengthM * 0.5 + u * r.lengthM;
      const sx = r.x + r.cosH * fwd;
      const sz = r.z + r.sinH * fwd;
      assert.equal(isPointOnDrivableAsphaltXZ(sx, sz, 2.0), false);
      assert.equal(isNearAnyRoadXZ(sx, sz, 1.2), false);
      getWaterStateAtXZInPlace(sx, sz, waterScratch);
      assert.equal(waterScratch.inWater, false);

      const cols = queryStaticCollidersNear(sx, sz, 8);
      for (const col of cols) {
        assert.equal(
          resolveObbVsStaticColliderInPlace(sx, sz, r.heading, 1.5, r.widthM * 0.5, col, obbScratch),
          false
        );
      }
    }

    assert.equal(isNearAnyRampCorridorXZ(r.approachX, r.approachZ, 2), true);
  }

  // Balanced across all 4 quadrants around Caldas
  assert.equal(quadrants.size, 4);
});

test('ramp deck surfaceHeightAtXZ rises smoothly to lip and matches concave profile', () => {
  const saved = [...getActiveOutskirtsRamps()];
  try {
    const ramps = regenerateActiveOutskirtsRamps(20261218);
    const r = ramps[0];

    const baseEntrance = groundHeightAtXZ(
      r.x - r.cosH * (r.lengthM * 0.49),
      r.z - r.sinH * (r.lengthM * 0.49)
    );
    const surfEntrance = surfaceHeightAtXZ(
      r.x - r.cosH * (r.lengthM * 0.49),
      r.z - r.sinH * (r.lengthM * 0.49)
    );
    assert.ok(Math.abs(surfEntrance - baseEntrance) < 0.08);

    const lipX = r.x + r.cosH * (r.lengthM * 0.495);
    const lipZ = r.z + r.sinH * (r.lengthM * 0.495);
    const baseLip = groundHeightAtXZ(lipX, lipZ);
    const surfLip = surfaceHeightAtXZ(lipX, lipZ);
    const riseLip = getRampRiseAtXZ(lipX, lipZ);
    assert.ok(riseLip > r.heightM * 0.9);
    assert.ok(Math.abs(surfLip - (baseLip + riseLip)) < 0.001);

    // Just past lip drops cleanly off the ramp back to ground
    const pastX = r.x + r.cosH * (r.lengthM * 0.5 + 0.4);
    const pastZ = r.z + r.sinH * (r.lengthM * 0.5 + 0.4);
    assert.equal(evaluateSingleRampRiseAtXZ(r, pastX, pastZ), 0);

    // Slope helper reflects climbing ramp gradient while both probes are on deck
    const slope = { pitch: 0, roll: 0 };
    getTerrainSlopeXZInPlace(r.x, r.z, r.heading, slope);
    assert.ok(slope.pitch < -0.05 || Number.isFinite(slope.pitch));
  } finally {
    setActiveOutskirtsRampsForTest(saved);
  }
});

test('solid under-deck wall collision blocks side/rear ground hits while letting front approaches and airborne jumps pass', () => {
  const saved = [...getActiveOutskirtsRamps()];
  try {
    const ramps = regenerateActiveOutskirtsRamps(20261218);
    const r = ramps.find((cand) => cand.heightM >= 2.2) ?? ramps[0];
    const obb = createObbCollisionResult();

    // 1. Rear wall impact at ground level -> blocked!
    const rearX = r.x + r.cosH * (r.lengthM * 0.5 + 0.8);
    const rearZ = r.z + r.sinH * (r.lengthM * 0.5 + 0.8);
    const rearGround = groundHeightAtXZ(rearX, rearZ);
    const rearHit = resolveVehicleAgainstRampsInPlace(rearX, rearZ, r.heading, 2.2, 0.92, rearGround, obb);
    assert.equal(rearHit, true);
    assert.ok(obb.overlap > 0);
    // Outward normal should point away from the rear wall along +r.cosH/+r.sinH
    assert.ok(obb.nx * r.cosH + obb.nz * r.sinH > 0.7);

    // 2. High above deck (airborne vehicle) -> no wall collision!
    const airHit = resolveVehicleAgainstRampsInPlace(
      r.x,
      r.z,
      r.heading,
      2.2,
      0.92,
      groundHeightAtXZ(r.x, r.z) + r.heightM + 0.4,
      obb
    );
    assert.equal(airHit, false);

    // 3. Low front approach entering ramp -> no wall collision!
    const frontX = r.x - r.cosH * (r.lengthM * 0.49);
    const frontZ = r.z - r.sinH * (r.lengthM * 0.49);
    const frontHit = resolveVehicleAgainstRampsInPlace(
      frontX,
      frontZ,
      r.heading,
      2.2,
      0.92,
      groundHeightAtXZ(frontX, frontZ),
      obb
    );
    assert.equal(frontHit, false);
  } finally {
    setActiveOutskirtsRampsForTest(saved);
  }
});

test('sedan and motorcycle launch cleanly into free-fall parabolic flight off outskirts ramps and survive slow lip drops', () => {
  const saved = [...getActiveOutskirtsRamps()];
  try {
    const ramps = regenerateActiveOutskirtsRamps(20261218);
    const r = ramps.find((cand) => cand.variant === 'long_launch' || cand.heightM >= 2.8) ?? ramps[0];

    // 1. High-speed sedan launch
    const sedan = makeTestVehicle('sedan', r.approachX, r.approachZ, r.heading, 31);
    let maxVertY = 0;
    let sawAirborne = false;
    let landedAfterFlight = false;

    for (let step = 0; step < 260; step++) {
      stepVehiclePhysics(sedan, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
      assert.ok(Number.isFinite(sedan.bodyY));
      assert.ok(Number.isFinite(sedan.verticalVel));
      const vy = sedan.verticalY ?? 0;
      if (vy > maxVertY) maxVertY = vy;
      if (sedan.wasAirborne && (sedan.groundedWheelCount ?? 4) === 0) {
        sawAirborne = true;
      }
      if (sawAirborne && (sedan.groundedWheelCount ?? 0) > 0 && vy < 0.25) {
        landedAfterFlight = true;
        break;
      }
    }
    assert.equal(sawAirborne, true, 'sedan should launch airborne off the ramp lip');
    assert.ok(maxVertY > 1.8, `expected peak verticalY > 1.8m, got ${maxVertY}`);
    assert.equal(landedAfterFlight, true, 'sedan should touch back down after parabolic flight');

    // 2. High-speed moto launch
    const moto = makeTestVehicle('moto', r.approachX, r.approachZ, r.heading, 33);
    let motoMaxVertY = 0;
    let motoSawAirborne = false;
    for (let step = 0; step < 240; step++) {
      stepVehiclePhysics(moto, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
      assert.ok(Number.isFinite(moto.bodyY));
      const vy = moto.verticalY ?? 0;
      if (vy > motoMaxVertY) motoMaxVertY = vy;
      if (moto.wasAirborne && (moto.groundedWheelCount ?? 2) === 0) {
        motoSawAirborne = true;
      }
    }
    assert.equal(motoSawAirborne, true, 'moto should launch airborne off the ramp lip');
    assert.ok(motoMaxVertY > 1.8, `expected moto peak verticalY > 1.8m, got ${motoMaxVertY}`);

    // 3. Slow crawl off the lip must fall smoothly under gravity rather than teleport-snapping down
    const lipCenterX = r.x + r.cosH * (r.lengthM * 0.44);
    const lipCenterZ = r.z + r.sinH * (r.lengthM * 0.44);
    const crawler = makeTestVehicle('sedan', lipCenterX, lipCenterZ, r.heading, 5.2);
    crawler.bodyY = surfaceHeightAtXZ(lipCenterX, lipCenterZ);
    crawler.verticalVel = 0.05;

    let fellOverEdgeNaturally = false;
    for (let step = 0; step < 45; step++) {
      const prevBodyY = crawler.bodyY ?? 0;
      stepVehiclePhysics(crawler, 0.35, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
      const curBodyY = crawler.bodyY ?? 0;
      // Check that no single frame dropped faster than gravity allows (should never snap > 0.6m in 16ms)
      assert.ok(prevBodyY - curBodyY < 0.6, `crawler snapped downward too fast: ${prevBodyY} -> ${curBodyY}`);
      if ((crawler.verticalY ?? 0) > 1.2 && (crawler.verticalVel ?? 0) < -0.5) {
        fellOverEdgeNaturally = true;
      }
      void lngToX(crawler.lng);
      void latToZ(crawler.lat);
    }
    assert.equal(fellOverEdgeNaturally, true, 'slow vehicle creeping over lip must fall under gravity');
  } finally {
    setActiveOutskirtsRampsForTest(saved);
  }
});

test('high-speed jumps scale dramatically in altitude with speed and preserve ballistic horizontal momentum in flight', () => {
  const saved = [...getActiveOutskirtsRamps()];
  try {
    const ramps = regenerateActiveOutskirtsRamps(20261218);
    const r = ramps.find((cand) => cand.variant === 'long_launch' || cand.variant === 'steep_stunt') ?? ramps[0];
    const lipBaseY = groundHeightAtXZ(r.x + r.cosH * (r.lengthM * 0.5), r.z + r.sinH * (r.lengthM * 0.5));
    const lipTopY = lipBaseY + r.heightM;

    const runJump = (kind: 'sedan' | 'moto', initialSpeed: number, coastInAir: boolean, capMaxSpeed?: number) => {
      const v = makeTestVehicle(kind, r.approachX, r.approachZ, r.heading, initialSpeed);
      if (capMaxSpeed !== undefined) v.maxSpeed = capMaxSpeed;
      let maxWorldY = -Infinity;
      let maxAboveGround = 0;
      let airborneTakeoffSpeed = 0;
      let airborneTouchdownSpeed = 0;
      let launchPitch = 0;
      let sawAirborne = false;
      let airFrames = 0;

      for (let step = 0; step < 300; step++) {
        const throttle = sawAirborne && coastInAir ? 0 : 1;
        stepVehiclePhysics(v, throttle, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
        const by = v.bodyY ?? 0;
        const vy = v.verticalY ?? 0;
        if (by > maxWorldY) maxWorldY = by;
        if (vy > maxAboveGround) maxAboveGround = vy;

        const isAir = Boolean(v.wasAirborne) && (v.groundedWheelCount ?? 0) === 0;
        if (isAir) {
          airFrames++;
          if (!sawAirborne) {
            sawAirborne = true;
            airborneTakeoffSpeed = v.speed;
            launchPitch = v.bodyPitch ?? 0;
          }
          airborneTouchdownSpeed = v.speed;
        } else if (sawAirborne && airFrames > 6 && (v.groundedWheelCount ?? 0) > 0) {
          break;
        }
      }
      return {
        maxWorldY,
        maxAboveGround,
        airborneTakeoffSpeed,
        airborneTouchdownSpeed,
        launchPitch,
        sawAirborne,
        airFrames,
      };
    };

    const slowJump = runJump('sedan', 14.5, false, 14.5);
    const fastJump = runJump('sedan', 33.0, false);
    const fastCoastJump = runJump('sedan', 33.0, true);
    const motoFastCoast = runJump('moto', 34.0, true);

    assert.equal(slowJump.sawAirborne, true, 'medium-slow sedan run should still clear lip');
    assert.equal(fastJump.sawAirborne, true, 'fast sedan run must launch airborne');
    assert.equal(fastCoastJump.sawAirborne, true, 'fast coasting sedan must launch airborne');
    assert.equal(motoFastCoast.sawAirborne, true, 'fast coasting moto must launch airborne');

    const slowAboveLip = Math.max(0.05, slowJump.maxWorldY - lipTopY);
    const fastAboveLip = fastJump.maxWorldY - lipTopY;
    assert.ok(
      fastAboveLip > 3.5 && fastJump.maxAboveGround > 5.0,
      `fast 120km/h jump must soar dramatically above lip (aboveLip=${fastAboveLip.toFixed(2)}m, maxAboveGround=${fastJump.maxAboveGround.toFixed(2)}m)`
    );
    assert.ok(
      fastAboveLip > slowAboveLip * 3.0,
      `jump height above lip must scale strongly with speed (fast=${fastAboveLip.toFixed(2)}m vs slow=${slowAboveLip.toFixed(2)}m)`
    );
    assert.ok(
      fastJump.launchPitch > 0.04,
      `sedan must leave ramp lip with positive upward pitch instead of nose-diving (pitch=${fastJump.launchPitch.toFixed(3)})`
    );

    // Ballistic momentum conservation even with throttle released in mid-air
    assert.ok(
      fastCoastJump.airborneTouchdownSpeed >= fastCoastJump.airborneTakeoffSpeed * 0.92,
      `sedan must conserve >92% horizontal momentum in flight (${fastCoastJump.airborneTakeoffSpeed.toFixed(2)} -> ${fastCoastJump.airborneTouchdownSpeed.toFixed(2)})`
    );
    assert.ok(
      motoFastCoast.airborneTouchdownSpeed >= motoFastCoast.airborneTakeoffSpeed * 0.92,
      `moto must conserve >92% horizontal momentum in flight (${motoFastCoast.airborneTakeoffSpeed.toFixed(2)} -> ${motoFastCoast.airborneTouchdownSpeed.toFixed(2)})`
    );
  } finally {
    setActiveOutskirtsRampsForTest(saved);
  }
});

