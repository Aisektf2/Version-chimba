import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeZTargetLookPoint,
  createAutoAimState,
  selectAutoAimTarget,
  stepAutoAim,
} from './autoAim';
import { CALDAS_URBAN_BOUNDS, metersXZToLatLng } from './geo';
import { setPedReactionDialogue } from './pedDialogue';
import { resolveCollisions } from './physics';
import { RN_PELVIS, stepRagdoll } from './ragdollPhysics';
import { applyUnarmedMeleeAttack } from './weapons';
import { createInitialPlayer } from './worldInit';
import type { Pedestrian, Vehicle } from './types';

function makePedAtXZ(
  id: string,
  x: number,
  z: number,
  overrides: Partial<Pedestrian> = {}
): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    role: 'police',
    state: 'combat',
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 0,
    shirtColor: '#3b82f6',
    hairColor: '#111827',
    koTimer: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    hp: 100,
    maxHp: 100,
    walkPhase: 0,
    dialogueText: null,
    dialogueTimer: 0,
    ...overrides,
  };
}

const flatGround = () => 0;
const noWalls = () => false;

test('selectAutoAimTarget prioritizes combat > police > civilian, locks onto citizens if alone, skips KO/occluded', () => {
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };

  // KO enemy right on crosshair must always be ignored
  const koEnemy = makePedAtXZ('ko', 7, 0, { role: 'police', state: 'ko', hp: 0 });
  // Civilian right on crosshair vs active combat enemy nearby -> enemy wins!
  const citizen = makePedAtXZ('cit', 8, 0, { role: 'citizen', state: 'walk' });
  const farCentered = makePedAtXZ('far', 35, 0);
  const closeSlightlyOff = makePedAtXZ('close', 10, 2.0);
  const sideEnemy = makePedAtXZ('side', 12, 6.2);

  const picked = selectAutoAimTarget(
    2,
    1.32,
    0,
    cam,
    [citizen, koEnemy, farCentered, closeSlightlyOff, sideEnemy],
    { isLineBlockedFn: noWalls, groundHeightFn: flatGround }
  );
  assert.equal(picked?.ped.id, 'close');

  // When only a walking citizen NPC is present, auto-aim locks onto them cleanly
  const pickedCit = selectAutoAimTarget(2, 1.32, 0, cam, [koEnemy, citizen], {
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.equal(pickedCit?.ped.id, 'cit');

  // Same distance: enemy closer to crosshair wins
  const sameDistCenter = makePedAtXZ('center', 20, 0.2);
  const sameDistOff = makePedAtXZ('off', 19.5, 4.5);
  const pickedAlign = selectAutoAimTarget(2, 1.32, 0, cam, [sameDistOff, sameDistCenter], {
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.equal(pickedAlign?.ped.id, 'center');

  // Occluded enemy is skipped in favor of visible enemy
  const blockedPick = selectAutoAimTarget(2, 1.32, 0, cam, [sameDistCenter, sameDistOff], {
    isLineBlockedFn: (_ax, _az, bx) => bx > 19.8,
    groundHeightFn: flatGround,
  });
  assert.equal(blockedPick?.ped.id, 'off');
});

test('stepAutoAim locks on, follows moving NPC dead-center, disables on right stick until re-aiming', () => {
  const state = createAutoAimState();
  const enemy = makePedAtXZ('e1', 15, 3.0, { role: 'police', state: 'combat' });
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };

  const baseInput = {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 2,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0.05,
    cam,
    peds: [enemy],
    dt: 1 / 60,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  };

  // Frame 1: locks onto target and begins smoothly gliding orbit & blend (no 1-frame snap)
  const r1 = stepAutoAim(state, baseInput);
  assert.equal(r1.applied, true);
  assert.equal(r1.targetId, 'e1');
  assert.ok(r1.blend > 0 && r1.blend < 0.5, `expected smooth initial blend in (0, 0.5), got ${r1.blend}`);
  const desiredYaw1 = Math.atan2(3.0, 13.0);
  assert.ok(
    r1.nextUserOrbitOffset > 0 && r1.nextUserOrbitOffset < desiredYaw1 * 0.6,
    `expected smooth partial step toward target yaw (${desiredYaw1}), got ${r1.nextUserOrbitOffset}`
  );

  // Subsequent frames smoothly converge onto the target (slower, softer glide)
  let curOrbit = r1.nextUserOrbitOffset;
  let curPitch = r1.nextCameraPitch;
  let lastBlend = r1.blend;
  for (let i = 0; i < 120; i++) {
    const step = stepAutoAim(state, {
      ...baseInput,
      userOrbitOffset: curOrbit,
      cameraPitch: curPitch,
    });
    assert.ok(step.blend >= lastBlend, 'blend must increase monotonically while locked');
    lastBlend = step.blend;
    curOrbit = step.nextUserOrbitOffset;
    curPitch = step.nextCameraPitch;
  }
  assert.ok(lastBlend > 0.95, `expected blend to converge near 1, got ${lastBlend}`);
  assert.ok(
    Math.abs(curOrbit - desiredYaw1) < 0.015,
    `expected orbit to settle onto enemy yaw (${desiredYaw1}), got ${curOrbit}`
  );

  // NPC runs laterally -> lock smoothly follows updated world coords
  const movedLL = metersXZToLatLng(15, 8.5);
  enemy.lat = movedLL.lat;
  enemy.lng = movedLL.lng;
  const rTrack = stepAutoAim(state, { ...baseInput, userOrbitOffset: curOrbit, cameraPitch: curPitch });
  assert.equal(rTrack.applied, true);
  assert.equal(rTrack.targetId, 'e1');
  assert.ok(Math.abs(rTrack.targetZ - 8.5) < 0.05, `expected tracked targetZ=8.5, got ${rTrack.targetZ}`);
  assert.ok(rTrack.nextUserOrbitOffset > curOrbit, 'orbit must follow moving NPC');

  // Player pushes right stick while still aiming -> immediately disables
  const rBreak = stepAutoAim(state, {
    ...baseInput,
    userOrbitOffset: rTrack.nextUserOrbitOffset,
    rightStickX: 0.45,
    rightStickY: 0,
  });
  assert.equal(rBreak.applied, false);
  assert.equal(rBreak.targetId, null);
  assert.equal(state.disabledUntilReAim, true);

  // Right stick returns to center while STILL holding aim -> must stay disabled!
  const rStillOff = stepAutoAim(state, {
    ...baseInput,
    userOrbitOffset: rTrack.nextUserOrbitOffset,
    rightStickX: 0,
    rightStickY: 0,
  });
  assert.equal(rStillOff.applied, false);
  assert.equal(rStillOff.targetId, null);

  // Release aim -> resets lockout
  const rRelease = stepAutoAim(state, {
    ...baseInput,
    isAiming: false,
  });
  assert.equal(rRelease.applied, false);
  assert.equal(state.disabledUntilReAim, false);

  // Re-aim -> locks onto enemy again!
  const rReAim = stepAutoAim(state, baseInput);
  assert.equal(rReAim.applied, true);
  assert.equal(rReAim.targetId, 'e1');

  // Manual break (mouse move on PC) also disables until re-aim
  const rManualBreak = stepAutoAim(state, { ...baseInput, manualBreak: true });
  assert.equal(rManualBreak.applied, false);
  assert.equal(state.disabledUntilReAim, true);
});

test('auto-aim deactivates after killing locked NPC and does not snap to another NPC until re-aiming', () => {
  const state = createAutoAimState();
  const first = makePedAtXZ('e1', 12, 0.2, { role: 'police', state: 'combat' });
  const second = makePedAtXZ('e2', 13, 0.6, { role: 'police', state: 'combat' });
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };

  const baseInput = {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 2,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0,
    cam,
    peds: [first, second],
    dt: 1 / 60,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  };

  // Initial lock onto first enemy
  const r1 = stepAutoAim(state, baseInput);
  assert.equal(r1.applied, true);
  assert.equal(r1.targetId, 'e1');

  // First enemy is killed (hp=0 / state='ko') -> must NOT snap to e2!
  first.hp = 0;
  first.state = 'ko';
  const rAfterKill = stepAutoAim(state, baseInput);
  assert.equal(rAfterKill.applied, false);
  assert.equal(rAfterKill.targetId, null);
  assert.equal(state.disabledUntilReAim, true);

  // Subsequent frames while still holding aim remain unlocked
  const rStillUnlocked = stepAutoAim(state, baseInput);
  assert.equal(rStillUnlocked.applied, false);
  assert.equal(rStillUnlocked.targetId, null);

  // Release aim and re-aim -> now locks onto surviving enemy e2
  stepAutoAim(state, { ...baseInput, isAiming: false });
  const rReAim = stepAutoAim(state, baseInput);
  assert.equal(rReAim.applied, true);
  assert.equal(rReAim.targetId, 'e2');
});

test('auto-aim rejects overly distant targets (>38m), locks solidly onto body within range', () => {
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };
  const tooFar50 = makePedAtXZ('far50', 50, 0.5, { role: 'police', state: 'combat' });
  const tooFar90 = makePedAtXZ('far90', 90, 2.0, { role: 'police', state: 'combat' });
  const inRange = makePedAtXZ('ok34', 34, 1.5, { role: 'police', state: 'combat' });

  // Distant NPCs must NOT trigger auto-aim
  assert.equal(
    selectAutoAimTarget(2, 1.32, 0, cam, [tooFar50, tooFar90], {
      isLineBlockedFn: noWalls,
      groundHeightFn: flatGround,
    }),
    null
  );

  // Within range (34m) locks cleanly onto body below headshot line
  const picked = selectAutoAimTarget(2, 1.32, 0, cam, [tooFar90, inRange], {
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.ok(picked, 'auto-aim should acquire unobstructed enemy at 34m');
  assert.equal(picked.ped.id, 'ok34');

  const pgy = flatGround() + 0.14;
  assert.ok(
    picked.targetY < pgy + 1.32 - 0.25,
    `auto-aim must lock solidly onto body below headshot line (targetY=${picked.targetY.toFixed(2)}, headLine=${(pgy + 1.32).toFixed(2)})`
  );

  const state = createAutoAimState();
  const expectedYaw = Math.atan2(1.5, 34 - 2);
  let orbit = 0;
  let pitch = 0;
  let res = stepAutoAim(state, {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 2,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: orbit,
    cameraPitch: pitch,
    cam,
    peds: [inRange],
    dt: 1 / 60,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.equal(res.applied, true);
  assert.ok(
    res.nextUserOrbitOffset > 0 && res.nextUserOrbitOffset < expectedYaw,
    `expected smooth initial glide toward body yaw (${res.nextUserOrbitOffset} vs ${expectedYaw})`
  );
  for (let i = 0; i < 140; i++) {
    orbit = res.nextUserOrbitOffset;
    pitch = res.nextCameraPitch;
    res = stepAutoAim(state, {
      isAiming: true,
      eligibleDevice: true,
      rightStickX: 0,
      rightStickY: 0,
      shooterX: 2,
      shooterY: 1.32,
      shooterZ: 0,
      chaseCamYaw: 0,
      userOrbitOffset: orbit,
      cameraPitch: pitch,
      cam,
      peds: [inRange],
      dt: 1 / 60,
      isLineBlockedFn: noWalls,
      groundHeightFn: flatGround,
    });
  }
  assert.ok(
    Math.abs(res.nextUserOrbitOffset - expectedYaw) < 1e-3,
    `expected smooth lock to settle dead-center on body yaw (${res.nextUserOrbitOffset} vs ${expectedYaw})`
  );
});

test('setPedReactionDialogue keeps the same reaction message on screen during repeated attacks on the same NPC', () => {
  const npcA = makePedAtXZ('npcA', 10, 0, {
    role: 'citizen',
    state: 'walk',
    calmQuote: 'Hola vecino',
    dialogueText: 'Hola vecino',
    dialogueKind: 'calm',
    dialogueTimer: 3.0,
  });
  const npcB = makePedAtXZ('npcB', 12, 2, {
    role: 'police',
    state: 'walk',
    dialogueText: null,
    dialogueTimer: 0,
  });

  // First attack upgrades calm quote to danger reaction
  setPedReactionDialogue(npcA, '¡AUXILIO! ¡ME DISPARARON!', 'danger', 6, 1.5);
  assert.equal(npcA.dialogueText, '¡AUXILIO! ¡ME DISPARARON!');

  // Repeated attacks on npcA MUST preserve the original message and only refresh timer
  npcA.dialogueTimer = 2.0;
  setPedReactionDialogue(npcA, '¡OTRO MENSAJE DIFERENTE!', 'danger', 8, 1.5);
  assert.equal(npcA.dialogueText, '¡AUXILIO! ¡ME DISPARARON!');
  assert.equal(npcA.dialogueTimer, 8);

  // Other NPCs still display their own independent reaction
  setPedReactionDialogue(npcB, '¡BAJE EL ARMA!', 'police', 6, 1.5);
  assert.equal(npcB.dialogueText, '¡BAJE EL ARMA!');
});

test('high-speed car impacts keep ragdoll height and vertical velocity moderated (no sky-launch)', () => {
  const cases: Array<{ kind: Vehicle['kind']; spd: number; lengthM: number; widthM: number; maxPeakY: number }> = [
    { kind: 'sedan', spd: 38, lengthM: 4.4, widthM: 1.85, maxPeakY: 2.6 },
    { kind: 'sedan', spd: 45, lengthM: 4.4, widthM: 1.85, maxPeakY: 2.6 },
    { kind: 'suv', spd: 42, lengthM: 4.8, widthM: 2.05, maxPeakY: 2.9 },
  ];
  const noWallPush = (x: number, z: number) => ({ x, z, hit: false });
  const dt = 1 / 60;

  for (const c of cases) {
    let carX = 0;
    const ll0 = metersXZToLatLng(0, 0);
    const pll = metersXZToLatLng(c.lengthM * 0.5 + 1.6, 0);
    const veh: Vehicle = {
      id: 'c1',
      name: 'TestCar',
      kind: c.kind,
      color: '#fff',
      accentColor: '#111827',
      lat: ll0.lat,
      lng: ll0.lng,
      heading: 0,
      speed: c.spd,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      maxSpeed: 50,
      accel: 12,
      turnRate: 2.5,
      mass: c.kind === 'suv' ? 1950 : 1250,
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
      lengthM: c.lengthM,
      widthM: c.widthM,
      hp: 100,
      maxHp: 100,
      handbraking: false,
    };
    const player = createInitialPlayer();
    player.lat = ll0.lat;
    player.lng = ll0.lng;
    player.heading = 0;
    player.speed = c.spd;
    player.vehicleId = 'c1';
    const ped = makePedAtXZ('p1', c.lengthM * 0.5 + 1.6, 0, { role: 'citizen', state: 'walk' });

    let peakY = 0;
    let peakVy = 0;
    for (let f = 0; f < 150; f++) {
      carX += veh.speed * dt;
      const nll = metersXZToLatLng(carX, 0);
      veh.lat = nll.lat;
      veh.lng = nll.lng;
      resolveCollisions([veh], player, [ped], dt);
      stepRagdoll(ped, dt, CALDAS_URBAN_BOUNDS, noWallPush, false, undefined, [veh]);
      if (ped.ragdoll) {
        const py = ped.ragdoll.pos[RN_PELVIS * 3 + 1] - ped.ragdoll.pelvisGroundY;
        const pvy = (ped.ragdoll.pos[RN_PELVIS * 3 + 1] - ped.ragdoll.prev[RN_PELVIS * 3 + 1]) / dt;
        if (py > peakY) peakY = py;
        if (pvy > peakVy) peakVy = pvy;
      }
    }

    assert.ok(
      peakY <= c.maxPeakY,
      `${c.kind} @ ${c.spd} m/s launched ped too high: peakY=${peakY.toFixed(2)}m`
    );
    assert.ok(
      peakVy <= 6.2,
      `${c.kind} @ ${c.spd} m/s produced excessive vertical spike: peakVy=${peakVy.toFixed(2)} m/s`
    );
  }
});

test('computeZTargetLookPoint frames locked NPC strictly to the right of the player across headings', () => {
  const headings = [0, Math.PI * 0.35, -Math.PI * 0.72, Math.PI];
  for (const h of headings) {
    const fwdX = Math.cos(h);
    const fwdZ = Math.sin(h);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const px = 0;
    const pz = 0;
    const nx = fwdX * 3.0;
    const nz = fwdZ * 3.0;

    // Right-shoulder Z-target camera placement matching camera.ts
    const camX = px - fwdX * 3.25 + rightX * 1.18;
    const camZ = pz - fwdZ * 3.25 + rightZ * 1.18;

    const look = computeZTargetLookPoint(px, 1.32, pz, nx, 1.12, nz, 0.35);
    const viewX = look.lookX - camX;
    const viewZ = look.lookZ - camZ;
    const vLen = Math.hypot(viewX, viewZ);
    const vfX = viewX / vLen;
    const vfZ = viewZ / vLen;
    const vrX = -vfZ;
    const vrZ = vfX;

    const pRelX = px - camX;
    const pRelZ = pz - camZ;
    const nRelX = nx - camX;
    const nRelZ = nz - camZ;

    const pScreenX = (pRelX * vrX + pRelZ * vrZ) / (pRelX * vfX + pRelZ * vfZ);
    const nScreenX = (nRelX * vrX + nRelZ * vrZ) / (nRelX * vfX + nRelZ * vfZ);

    assert.ok(pScreenX < -0.05, `expected player left of center at h=${h}, got ${pScreenX}`);
    assert.ok(nScreenX > 0.01, `expected NPC right of center at h=${h}, got ${nScreenX}`);
    assert.ok(
      nScreenX > pScreenX + 0.1,
      `expected NPC strictly right of player at h=${h}: npc=${nScreenX}, player=${pScreenX}`
    );
  }
});

test('stepAutoAim honors close-quarters minRangeM for unarmed Z-targeting melee', () => {
  const state = createAutoAimState();
  const nearNpc = makePedAtXZ('near', 0.85, 0, { role: 'citizen', state: 'walk' });
  const cam = { camX: -3.2, camY: 1.7, camZ: 1.1, fwdX: 1, fwdY: 0, fwdZ: -0.25 };

  const out = stepAutoAim(state, {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 0,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0,
    cam,
    peds: [nearNpc],
    dt: 1 / 60,
    minRangeM: 0.55,
    maxRangeM: 12.0,
    maxConeRad: 0.95,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });

  assert.equal(out.applied, true);
  assert.equal(out.targetId, 'near');
});

test('applyUnarmedMeleeAttack prioritizes Z-targeted preferredTargetId over closer bystander', () => {
  const player = createInitialPlayer();
  const origin = metersXZToLatLng(0, 0);
  player.lat = origin.lat;
  player.lng = origin.lng;
  player.heading = 0;

  const closerBystander = makePedAtXZ('bystander', 1.2, 0.1, { role: 'citizen', state: 'walk' });
  const lockedTarget = makePedAtXZ('locked', 2.2, 0.2, { role: 'citizen', state: 'walk' });

  const res = applyUnarmedMeleeAttack(
    player,
    [closerBystander, lockedTarget],
    () => 0.5,
    'locked'
  );
  assert.equal(res.hitPed?.id, 'locked');
});

test('Z-targeting smoothRate glides much more gently than gun auto-aim', () => {
  const npc = makePedAtXZ('npc', 5, 3.0, { role: 'citizen', state: 'walk' });
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };

  const gunState = createAutoAimState();
  const zState = createAutoAimState();

  const base = {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 0,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0,
    cam,
    peds: [npc],
    dt: 1 / 60,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  };

  let gOrbit = 0;
  let zOrbit = 0;
  for (let i = 0; i < 6; i++) {
    const g = stepAutoAim(gunState, { ...base, userOrbitOffset: gOrbit, smoothRate: 5.0, blendRate: 4.5 });
    const z = stepAutoAim(zState, { ...base, userOrbitOffset: zOrbit, smoothRate: 2.6, blendRate: 2.2 });
    gOrbit = g.nextUserOrbitOffset;
    zOrbit = z.nextUserOrbitOffset;
  }

  assert.ok(gOrbit > 0.05, `expected gun auto-aim to glide noticeably within 6 frames, got ${gOrbit}`);
  assert.ok(zOrbit > 0.01, `expected Z-targeting to start moving smoothly within 6 frames, got ${zOrbit}`);
  assert.ok(
    zOrbit < gOrbit * 0.55,
    `expected Z-targeting to move much more gently than gun auto-aim (z=${zOrbit} vs gun=${gOrbit})`
  );
});

test('gun auto-aim with easeIn=false decelerates monotonically without dizzying speed ramps', () => {
  const npc = makePedAtXZ('npc', 12, 4.5, { role: 'police', state: 'combat' });
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };
  const state = createAutoAimState();

  let orbit = 0;
  let pitch = 0;
  const stepDeltas: number[] = [];
  for (let i = 0; i < 12; i++) {
    const out = stepAutoAim(state, {
      isAiming: true,
      eligibleDevice: true,
      rightStickX: 0,
      rightStickY: 0,
      shooterX: 0,
      shooterY: 1.32,
      shooterZ: 0,
      chaseCamYaw: 0,
      userOrbitOffset: orbit,
      cameraPitch: pitch,
      cam,
      peds: [npc],
      dt: 1 / 60,
      smoothRate: 8.2,
      blendRate: 8.2,
      easeIn: false,
      isLineBlockedFn: noWalls,
      groundHeightFn: flatGround,
    });
    stepDeltas.push(out.nextUserOrbitOffset - orbit);
    orbit = out.nextUserOrbitOffset;
    pitch = out.nextCameraPitch;
  }

  for (let i = 1; i < stepDeltas.length; i++) {
    assert.ok(
      stepDeltas[i] <= stepDeltas[i - 1] + 1e-9,
      `expected monotonically decreasing angular step at frame ${i}: ${stepDeltas[i]} > ${stepDeltas[i - 1]}`
    );
  }
});

test('stepAutoAim deactivates lock-on when target moves too far away instead of snapping to another NPC', () => {
  const state = createAutoAimState();
  const target = makePedAtXZ('runner', 6, 0, { role: 'citizen', state: 'flee' });
  const bystander = makePedAtXZ('bystander', 4, 0.2, { role: 'citizen', state: 'walk' });
  const cam = { camX: -2.8, camY: 1.7, camZ: 0.4, fwdX: 1, fwdY: 0, fwdZ: 0 };

  // Frame 1: lock onto 'runner' (sole NPC present)
  const first = stepAutoAim(state, {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 0,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0,
    cam,
    peds: [target],
    dt: 1 / 60,
    minRangeM: 0.55,
    maxRangeM: 12.0,
    maxConeRad: 0.95,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.equal(first.applied, true);
  assert.equal(first.targetId, 'runner');

  // Move 'runner' past maxRangeM * 1.15 (13.8m) while a closer bystander enters frame
  const farLL = metersXZToLatLng(16, 0);
  target.lat = farLL.lat;
  target.lng = farLL.lng;

  const released = stepAutoAim(state, {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 0,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: first.nextUserOrbitOffset,
    cameraPitch: first.nextCameraPitch,
    cam,
    peds: [target, bystander],
    dt: 1 / 60,
    minRangeM: 0.55,
    maxRangeM: 12.0,
    maxConeRad: 0.95,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });

  assert.equal(released.applied, false);
  assert.equal(released.targetId, null);
  assert.equal(state.active, false);
  assert.equal(state.targetId, null);
  assert.equal(state.disabledUntilReAim, true);
});




