import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FOOT_IK_SHIN_LEN,
  FOOT_IK_THIGH_LEN,
  createProceduralFootIKState,
  solveLegIK2BoneInPlace,
  stepProceduralFootIK,
} from './proceduralFootIK';

test('solveLegIK2BoneInPlace hits exact forward-kinematics foot coordinates with valid knee bend', () => {
  const sol = { hipRotX: 0, hipRotZ: 0, kneeRotZ: 0, reachDist: 0 };
  const cases = [
    { dx: 0, dy: -0.44, dz: 0 },
    { dx: 0.24, dy: -0.44, dz: 0 },
    { dx: -0.20, dy: -0.45, dz: 0 },
    { dx: 0.12, dy: -0.36, dz: 0 },
  ];
  for (const c of cases) {
    solveLegIK2BoneInPlace(c.dx, c.dy, c.dz, sol);
    const fkX =
      FOOT_IK_THIGH_LEN * Math.sin(sol.hipRotZ) +
      FOOT_IK_SHIN_LEN * Math.sin(sol.hipRotZ + sol.kneeRotZ);
    const fkY =
      -FOOT_IK_THIGH_LEN * Math.cos(sol.hipRotZ) -
      FOOT_IK_SHIN_LEN * Math.cos(sol.hipRotZ + sol.kneeRotZ);
    assert.ok(Math.abs(fkX - c.dx) < 0.01, `FK X mismatch: got ${fkX}, expected ${c.dx}`);
    assert.ok(Math.abs(fkY - c.dy) < 0.01, `FK Y mismatch: got ${fkY}, expected ${c.dy}`);
    assert.ok(sol.kneeRotZ < 0, 'human knee must bend backward (negative rotation.z)');
  }
});

test('standing idle keeps legs straight and relaxed, and turning in place steps on real world ground', () => {
  const st = createProceduralFootIKState();
  for (let i = 0; i < 10; i++) {
    stepProceduralFootIK(st, {
      dt: 1 / 60,
      charX: 0,
      charY: 0,
      charZ: 0,
      heading: 0,
      groundHeightFn: () => 0,
      speedHint: 0,
    });
  }
  assert.ok(st.pelvisOffsetY > -0.01, `idle pelvis dropped too much: ${st.pelvisOffsetY}`);
  assert.ok(Math.abs(st.legL.kneeRotZ) < 0.12, `idle knee bent too far forward: ${st.legL.kneeRotZ}`);
  assert.ok(Math.abs(st.legL.hipRotZ) < 0.08, `idle hip poked too far forward: ${st.legL.hipRotZ}`);

  // Turn NPC body 180 deg in place: planted feet must physically lift & step to new orientation
  let heading = 0;
  let sawStep = false;
  for (let i = 0; i < 90; i++) {
    heading += Math.PI / 90;
    stepProceduralFootIK(st, {
      dt: 1 / 60,
      charX: 0,
      charY: 0,
      charZ: 0,
      heading,
      groundHeightFn: () => 0,
      speedHint: 0,
    });
    if (st.left.stepping || st.right.stepping) sawStep = true;
  }
  assert.ok(sawStep, 'turning in place should trigger real physical foot steps');
});

test('walking and running stay 1:1 synced with arm swing (walkPhase) with calm cadence and zero moonwalk', () => {
  for (const cfg of [
    { label: 'npc_stroll', speed: 1.5, rate: 1.5 * 3.1, maxCadence: 2.4 },
    { label: 'player_walk', speed: 2.4, rate: 2.9 + 2.4 * 1.18, maxCadence: 2.6 },
    { label: 'player_sprint', speed: 6.2, rate: Math.min(11.6, 2.9 + 6.2 * 1.18), maxCadence: 4.1 },
  ]) {
    const st = createProceduralFootIKState();
    let charX = 0;
    let walkPhase = 0;
    let prevRelL = 0;
    let stanceSamples = 0;
    let stanceBackCount = 0;
    let syncOk = 0;
    let syncTotal = 0;
    let touchDowns = 0;
    let wasLGround = true;

    const dt = 1 / 60;
    for (let i = 0; i < 240; i++) {
      charX += cfg.speed * dt;
      walkPhase += dt * cfg.rate;
      stepProceduralFootIK(st, {
        dt,
        charX,
        charY: 0,
        charZ: 0,
        heading: 0,
        groundHeightFn: () => 0,
        speedHint: cfg.speed,
        bodyRotZ: cfg.speed > 3.2 ? -0.14 : -0.02,
        walkPhase,
      });

      const relL = st.outLX - charX;
      const onGround = st.outLY <= 0.004;
      if (i > 60) {
        if (onGround && wasLGround) {
          stanceSamples++;
          if (relL < prevRelL) stanceBackCount++;
        }
        if (onGround && !wasLGround) touchDowns++;
        const s = Math.sin(walkPhase);
        if (Math.abs(s) > 0.28) {
          syncTotal++;
          if ((s > 0 && relL > 0) || (s < 0 && relL < 0)) syncOk++;
        }
      }
      prevRelL = relL;
      wasLGround = onGround;
    }

    const backRatio = stanceBackCount / Math.max(1, stanceSamples);
    const syncRatio = syncOk / Math.max(1, syncTotal);
    const stepsPerSec = (touchDowns * 2) / 3;

    assert.ok(
      backRatio > 0.94,
      `${cfg.label}: grounded stance foot must push backward (got ${(backRatio * 100).toFixed(1)}%)`
    );
    assert.ok(
      syncRatio > 0.94,
      `${cfg.label}: legs must stay synced 1:1 with arms/walkPhase (got ${(syncRatio * 100).toFixed(1)}%)`
    );
    assert.ok(
      stepsPerSec >= 1.1 && stepsPerSec <= cfg.maxCadence,
      `${cfg.label}: cadence must feel calm & natural (got ${stepsPerSec.toFixed(1)} steps/s, max ${cfg.maxCadence})`
    );

    // Stopping settles both feet smoothly right under the hips
    for (let i = 0; i < 70; i++) {
      stepProceduralFootIK(st, {
        dt,
        charX,
        charY: 0,
        charZ: 0,
        heading: 0,
        groundHeightFn: () => 0,
        speedHint: 0,
      });
    }
    assert.ok(
      Math.abs(st.outLX - charX) < 0.11 && Math.abs(st.outRX - charX) < 0.11,
      `${cfg.label}: stopped feet must settle cleanly under hips`
    );
  }
});

test('stepProceduralFootIK adapts foot heights and drops pelvis on curbs/slopes so lower leg never floats', () => {
  const st = createProceduralFootIKState();
  const curbGround = (_x: number, z: number) => (z >= 0 ? 0.14 : 0.0);

  for (let i = 0; i < 25; i++) {
    stepProceduralFootIK(st, {
      dt: 0.03,
      charX: 0,
      charY: 0.14,
      charZ: 0,
      heading: 0,
      groundHeightFn: curbGround,
    });
  }

  assert.ok(st.outRY > st.outLY + 0.1, 'right foot should stand on raised curb while left foot stays on street');
  assert.ok(st.pelvisOffsetY < -0.05, 'pelvis should drop smoothly so lower foot remains grounded');
  assert.ok(st.legR.kneeRotZ < st.legL.kneeRotZ, 'upper-curb leg should bend more than lower-street leg');
});
