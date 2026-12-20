import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPlayerFromZTargetNpc,
  createZTargetCameraState,
  evaluatePlayerOcclusionOnRay,
  resetZTargetCameraState,
  resolveZTargetUnoccludedCameraPos,
  stepZTargetCinematicTracker,
  Z_TARGET_MAX_LAG_XZ_M,
  Z_TARGET_MIN_INTERACT_DIST_M,
  Z_TARGET_SAFE_RAY_CLEARANCE_M,
} from './zTargetCamera';

test('cinematic Z-target tracker lags smoothly behind sudden target movement with zero overshoot', () => {
  const st = createZTargetCameraState();
  const dt = 1 / 60;

  // Lock onto target at (5, 1.2, 0)
  stepZTargetCinematicTracker(st, {
    dt,
    targetId: 'npc-1',
    targetX: 5,
    targetY: 1.2,
    targetZ: 0,
  });
  assert.equal(st.lagX, 5);
  assert.equal(st.lagZ, 0);

  // Target suddenly darts sideways to Z = 2.0
  let maxZ = 0;
  let lagAtFrame3 = 0;
  for (let i = 0; i < 120; i++) {
    stepZTargetCinematicTracker(st, {
      dt,
      targetId: 'npc-1',
      targetX: 5,
      targetY: 1.2,
      targetZ: 2.0,
    });
    if (i === 2) lagAtFrame3 = st.lagZ;
    if (st.lagZ > maxZ) maxZ = st.lagZ;
  }

  // After 3 frames (50ms), camera must visibly trail (cinematic delay, not snapped rigidly)
  assert.ok(lagAtFrame3 > 0.01 && lagAtFrame3 < 0.35, `expected smooth trailing lag at frame 3, got ${lagAtFrame3}`);
  // Critically damped: settles onto target with zero harsh overshoot
  assert.ok(maxZ <= 2.005, `expected critically damped no-overshoot tracking, got maxZ=${maxZ}`);
  assert.ok(Math.abs(st.lagZ - 2.0) < 0.02, `expected tracker to settle cleanly on target, got ${st.lagZ}`);

  // Fast distant jump stays clamped within max lag tether so target never leaves screen
  stepZTargetCinematicTracker(st, {
    dt,
    targetId: 'npc-2',
    targetX: 5,
    targetY: 1.2,
    targetZ: 12.0,
  });
  assert.ok(
    Math.hypot(st.lagX - 5, st.lagZ - 12.0) <= Z_TARGET_MAX_LAG_XZ_M + 1e-4,
    'expected lag offset tethered within Z_TARGET_MAX_LAG_XZ_M'
  );
});

test('evaluatePlayerOcclusionOnRay detects player directly blocking camera->target sightline', () => {
  const blocked = evaluatePlayerOcclusionOnRay(
    -3.2, 1.65, 0, // camera straight behind player
    0, 0, 0,       // player standing directly in line
    3.0, 1.15, 0,  // target straight ahead
    1
  );
  assert.equal(blocked.occluded, true);
  assert.ok(blocked.clearanceM < 0.35, `expected tight occlusion clearance, got ${blocked.clearanceM}`);
  assert.ok(blocked.extraShoulderShiftM > 0.5, `expected lateral shoulder shift recommendation, got ${blocked.extraShoulderShiftM}`);

  // When camera is shifted cleanly outside the safe clearance cone, sightline is completely clear
  const clear = evaluatePlayerOcclusionOnRay(
    -3.2, 1.72, 2.25,
    0, 0, 0,
    3.0, 1.15, 0,
    1
  );
  assert.equal(clear.occluded, false);
  assert.ok(clear.clearanceM >= Z_TARGET_SAFE_RAY_CLEARANCE_M);
});

test('resolveZTargetUnoccludedCameraPos clears player occlusion in open space, flips shoulder near wall, and lifts in narrow alleys', () => {
  const dt = 1 / 60;

  // 1) Open space starting from standard on-foot shoulder offset (0.52m)
  //    MUST glide smoothly with zero frame-1 teleportation!
  const openSt = createZTargetCameraState();
  stepZTargetCinematicTracker(openSt, {
    dt,
    targetId: 't1',
    targetX: 3.0,
    targetY: 1.15,
    targetZ: 0,
    seedX: 3.0,
    seedY: 1.32,
    seedZ: -0.8,
  });
  let res = resolveZTargetUnoccludedCameraPos(openSt, {
    baseCamX: -3.0,
    baseCamY: 1.68,
    baseCamZ: 0.52,
    baseShoulderM: 0.52,
    playerX: 0,
    playerBaseY: 0,
    playerZ: 0,
    rawTargetX: 3.0,
    rawTargetY: 1.15,
    rawTargetZ: 0,
    lagTargetX: 3.0,
    lagTargetY: 1.15,
    lagTargetZ: 0,
    rightX: 0,
    rightZ: 1,
    dt,
  });
  assert.ok(
    Math.abs(res.camZ - 0.52) < 0.12,
    `first frame must not teleport sideways from live shoulder (0.52m), got camZ=${res.camZ}`
  );
  assert.ok(
    Math.abs(res.camY - 1.68) < 0.08,
    `first frame must not teleport vertically, got camY=${res.camY}`
  );

  let prevZ = res.camZ;
  let maxFrameShift = 0;
  for (let i = 0; i < 40; i++) {
    stepZTargetCinematicTracker(openSt, {
      dt,
      targetId: 't1',
      targetX: 3.0,
      targetY: 1.15,
      targetZ: 0,
    });
    res = resolveZTargetUnoccludedCameraPos(openSt, {
      baseCamX: -3.0,
      baseCamY: 1.68,
      baseCamZ: 0.52,
      baseShoulderM: 0.52,
      playerX: 0,
      playerBaseY: 0,
      playerZ: 0,
      rawTargetX: 3.0,
      rawTargetY: 1.15,
      rawTargetZ: 0,
      lagTargetX: openSt.lagX,
      lagTargetY: openSt.lagY,
      lagTargetZ: openSt.lagZ,
      rightX: 0,
      rightZ: 1,
      dt,
    });
    const dz = Math.abs(res.camZ - prevZ);
    if (dz > maxFrameShift) maxFrameShift = dz;
    prevZ = res.camZ;
  }
  assert.ok(maxFrameShift < 0.11, `lateral camera glide must stay smooth per frame, got ${maxFrameShift}`);
  assert.ok(
    res.minClearanceM >= Z_TARGET_SAFE_RAY_CLEARANCE_M - 0.02,
    `expected clear view in open space, got ${res.minClearanceM}`
  );
  assert.equal(openSt.shoulderSide, 1);

  // 2) Wall blocks right shoulder (z > 0.6) -> flips cleanly to open left shoulder
  const wallRightSt = createZTargetCameraState();
  for (let i = 0; i < 35; i++) {
    stepZTargetCinematicTracker(wallRightSt, {
      dt,
      targetId: 't1',
      targetX: 3.0,
      targetY: 1.15,
      targetZ: 0,
    });
    res = resolveZTargetUnoccludedCameraPos(wallRightSt, {
      baseCamX: -3.0,
      baseCamY: 1.68,
      baseCamZ: 0,
      baseShoulderM: 0,
      playerX: 0,
      playerBaseY: 0,
      playerZ: 0,
      rawTargetX: 3.0,
      rawTargetY: 1.15,
      rawTargetZ: 0,
      lagTargetX: 3.0,
      lagTargetY: 1.15,
      lagTargetZ: 0,
      rightX: 0,
      rightZ: 1,
      dt,
      isPointBlockedFn: (_x, z) => z > 0.6,
    });
  }
  assert.equal(wallRightSt.shoulderSide, -1, 'expected camera to flip to left shoulder when right side is walled');
  assert.ok(res.camZ < -0.5, `expected left-shoulder camera Z < -0.5, got ${res.camZ}`);
  assert.ok(res.minClearanceM >= Z_TARGET_SAFE_RAY_CLEARANCE_M - 0.05);

  // 3) Narrow alley blocks both left & right lateral shifts -> lifts smoothly over player head
  const alleySt = createZTargetCameraState();
  let prevY = 1.68;
  let maxFrameLift = 0;
  for (let i = 0; i < 35; i++) {
    stepZTargetCinematicTracker(alleySt, {
      dt,
      targetId: 't1',
      targetX: 3.0,
      targetY: 1.15,
      targetZ: 0,
    });
    res = resolveZTargetUnoccludedCameraPos(alleySt, {
      baseCamX: -3.0,
      baseCamY: 1.68,
      baseCamZ: 0,
      baseShoulderM: 0,
      playerX: 0,
      playerBaseY: 0,
      playerZ: 0,
      rawTargetX: 3.0,
      rawTargetY: 1.15,
      rawTargetZ: 0,
      lagTargetX: 3.0,
      lagTargetY: 1.15,
      lagTargetZ: 0,
      rightX: 0,
      rightZ: 1,
      dt,
      isPointBlockedFn: (_x, z) => Math.abs(z) > 0.45,
    });
    const dy = Math.abs(res.camY - prevY);
    if (dy > maxFrameLift) maxFrameLift = dy;
    prevY = res.camY;
  }
  assert.ok(maxFrameLift < 0.08, `vertical lift in narrow alley must glide smoothly, got ${maxFrameLift}`);
  assert.ok(res.camY > 2.0, `expected camera to lift smoothly over player head in narrow alley, got ${res.camY}`);
  assert.equal(res.adjusted, true);

  resetZTargetCameraState(alleySt);
  assert.equal(alleySt.initialized, false);
  assert.equal(alleySt.shoulderInitialized, false);
  assert.equal(alleySt.entryProgress, 0);
  assert.equal(alleySt.shoulderSide, 1);
  assert.equal(alleySt.smoothLiftM, 0);
});

test('clampPlayerFromZTargetNpc blocks moving closer, preserves lateral strafing and backing away, and avoids snap-back', () => {
  const minR = Z_TARGET_MIN_INTERACT_DIST_M;

  // 1) Walking straight toward target stops at minR with near-zero moveRatio
  const forward = clampPlayerFromZTargetNpc(
    0,
    minR - 0.15,
    0,
    minR,
    0,
    0
  );
  assert.equal(forward.clamped, true);
  assert.ok(Math.abs(forward.x) < 1e-6);
  assert.ok(Math.abs(forward.z - minR) < 1e-6);
  assert.ok(Math.abs(forward.distM - minR) < 1e-6);
  assert.ok(forward.moveRatio < 0.01, `expected forward block moveRatio near 0, got ${forward.moveRatio}`);

  // 2) Diagonal forward+right strafing slides tangentially around the target at radius minR
  const strafe = clampPlayerFromZTargetNpc(
    0.25,
    minR - 0.12,
    0,
    minR,
    0,
    0
  );
  assert.equal(strafe.clamped, true);
  assert.ok(Math.abs(Math.hypot(strafe.x, strafe.z) - minR) < 1e-5);
  assert.ok(strafe.x > 0.2, `expected tangential slide along +X, got ${strafe.x}`);
  assert.ok(strafe.moveRatio > 0.5 && strafe.moveRatio < 1, `expected partial moveRatio on slide, got ${strafe.moveRatio}`);

  // 3) Backing away is completely unrestricted
  const back = clampPlayerFromZTargetNpc(
    0,
    minR + 0.3,
    0,
    minR,
    0,
    0
  );
  assert.equal(back.clamped, false);
  assert.equal(back.z, minR + 0.3);
  assert.equal(back.moveRatio, 1);

  // 4) Locking on while already inside minR blocks getting closer without snapping backward
  const closePrev = minR - 0.38;
  const closer = clampPlayerFromZTargetNpc(
    0,
    closePrev - 0.12,
    0,
    closePrev,
    0,
    0
  );
  assert.equal(closer.clamped, true);
  assert.ok(Math.abs(closer.distM - closePrev) < 1e-6);
  assert.ok(Math.abs(closer.effectiveMinDistM - closePrev) < 1e-6);

  // Stepping back from inside minR is completely free
  const exitClose = clampPlayerFromZTargetNpc(
    0,
    closePrev + 0.15,
    0,
    closePrev,
    0,
    0
  );
  assert.equal(exitClose.clamped, false);
  assert.equal(exitClose.z, closePrev + 0.15);

  // 5) Exact overlap degenerate case produces finite unit normal without NaN
  const overlap = clampPlayerFromZTargetNpc(0, 0, 0, minR, 0, 0);
  assert.equal(overlap.clamped, true);
  assert.ok(Number.isFinite(overlap.x) && Number.isFinite(overlap.z));
  assert.ok(Math.abs(Math.hypot(overlap.x, overlap.z) - minR) < 1e-6);
});
