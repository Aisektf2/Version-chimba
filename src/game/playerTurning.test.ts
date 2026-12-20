import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYER_NPC_WALK_SPEED_MPS,
  PLAYER_SPRINT_SPEED_MPS,
  stepPedHeadingTurn,
  stepPedestrians,
  stepPlayerHeadingTurn,
  stepPlayerOnFoot,
} from './physics';
import { createPaceHoldTransitionState, stepPaceHoldTransition } from './locomotionTransition';
import { CALDAS_URBAN_BOUNDS, latToZ, lngToX } from './geo';
import { createInitialPedestrians, createInitialPlayer } from './worldInit';
import type { InputSnapshot } from './types';

function makeInput(overrides: Partial<InputSnapshot> = {}): InputSnapshot {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    analogMoveX: 0,
    analogMoveY: 0,
    sprintOrBrake: false,
    sprint: false,
    fastWalk: false,
    interactJustPressed: false,
    honkJustPressed: false,
    ...overrides,
  };
}

function wrapDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

test('stepPlayerHeadingTurn prevents instant 180-degree snap and converges without overshoot', () => {
  const dt = 1 / 60;
  let heading = 0;
  let turnVel = 0;
  const desired = Math.PI;

  const first = stepPlayerHeadingTurn(heading, turnVel, desired, 2.0, dt, 'grounded');
  assert.ok(
    Math.abs(wrapDiff(first.heading, heading)) < 0.05,
    `first frame must not snap instantaneously, got delta=${wrapDiff(first.heading, heading)} rad`
  );
  assert.ok(first.turnVel > 0, `expected deterministic positive turn direction at +PI, got ${first.turnVel}`);
  assert.ok(first.forwardAlign01 < 0.05, `expected low forward alignment during 180 reversal, got ${first.forwardAlign01}`);

  heading = first.heading;
  turnVel = first.turnVel;
  let prevRemaining = Math.abs(wrapDiff(desired, heading));
  let convergedStep = -1;

  for (let i = 1; i < 120; i++) {
    const res = stepPlayerHeadingTurn(heading, turnVel, desired, 2.0, dt, 'grounded');
    const stepDelta = Math.abs(wrapDiff(res.heading, heading));
    assert.ok(stepDelta < 0.14, `frame ${i} angular step too large: ${stepDelta} rad`);

    const remaining = Math.abs(wrapDiff(desired, res.heading));
    assert.ok(
      remaining <= prevRemaining + 1e-6,
      `turn overshot target at frame ${i}: remaining=${remaining} > prev=${prevRemaining}`
    );
    heading = res.heading;
    turnVel = res.turnVel;
    prevRemaining = remaining;

    if (remaining < 1e-4 && Math.abs(turnVel) < 1e-4) {
      convergedStep = i;
      break;
    }
  }

  assert.ok(convergedStep > 20 && convergedStep < 90, `expected smooth 180 turn in ~0.35-1.5s, got step ${convergedStep}`);
  assert.equal(turnVel, 0);
});

test('stepPlayerHeadingTurn respects negative tie-breaker and speed-scaled turn rate', () => {
  const dt = 1 / 60;
  // Negative incoming velocity chooses negative turn direction consistently on 180 reversal
  const neg = stepPlayerHeadingTurn(0, -1.2, Math.PI, 2.0, dt, 'grounded');
  assert.ok(neg.turnVel < 0, `expected turn to keep negative direction, got ${neg.turnVel}`);

  // Sprinting produces a wider / slower turn than walking slowly
  let walkHeading = 0;
  let walkVel = 0;
  let sprintHeading = 0;
  let sprintVel = 0;
  for (let i = 0; i < 18; i++) {
    const w = stepPlayerHeadingTurn(walkHeading, walkVel, Math.PI / 2, 1.5, dt, 'grounded');
    walkHeading = w.heading;
    walkVel = w.turnVel;
    const s = stepPlayerHeadingTurn(sprintHeading, sprintVel, Math.PI / 2, PLAYER_SPRINT_SPEED_MPS, dt, 'grounded');
    sprintHeading = s.heading;
    sprintVel = s.turnVel;
  }
  assert.ok(
    Math.abs(walkHeading) > Math.abs(sprintHeading) + 0.1,
    `expected slower turn at sprint (${sprintHeading.toFixed(3)}) than walk (${walkHeading.toFixed(3)})`
  );
});

test('W->S and A->D reversals brake, pivot smoothly without moonwalking, and step feet during turn', () => {
  const dt = 1 / 60;

  for (const scenario of [
    { name: 'W->S', first: { up: true }, reverse: { down: true } },
    { name: 'A->D', first: { left: true }, reverse: { right: true } },
  ]) {
    const player = createInitialPlayer();
    player.heading = scenario.first.up ? 0 : -Math.PI / 2;

    // Build steady brisk/sprint speed in first direction
    for (let i = 0; i < 50; i++) {
      stepPlayerOnFoot(
        player,
        makeInput({ ...scenario.first, sprint: true, sprintOrBrake: true }),
        dt,
        CALDAS_URBAN_BOUNDS,
        0
      );
    }
    const speedBeforeReverse = player.speed;
    const headingBeforeReverse = player.heading;
    const phaseBeforeReverse = player.walkPhase;
    assert.ok(speedBeforeReverse > 3.5, `${scenario.name}: expected running speed, got ${speedBeforeReverse}`);

    let minSpeedDuringPivot = speedBeforeReverse;
    let firstFrameHeadingJump = 0;

    for (let i = 0; i < 70; i++) {
      const prevX = lngToX(player.lng);
      const prevZ = latToZ(player.lat);
      const prevHeading = player.heading;

      stepPlayerOnFoot(
        player,
        makeInput({ ...scenario.reverse, sprint: true, sprintOrBrake: true }),
        dt,
        CALDAS_URBAN_BOUNDS,
        0
      );

      if (i === 0) {
        firstFrameHeadingJump = Math.abs(wrapDiff(player.heading, prevHeading));
      }

      if (player.speed < minSpeedDuringPivot) {
        minSpeedDuringPivot = player.speed;
      }

      // Movement vector must align with player.heading (no moonwalking backward)
      const dx = lngToX(player.lng) - prevX;
      const dz = latToZ(player.lat) - prevZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.004) {
        const dot = (dx / dist) * Math.cos(player.heading) + (dz / dist) * Math.sin(player.heading);
        assert.ok(
          dot > 0.65,
          `${scenario.name} frame ${i}: movement deviated from facing direction (dot=${dot.toFixed(3)})`
        );
      }
    }

    assert.ok(
      firstFrameHeadingJump < 0.08,
      `${scenario.name}: reversal snapped on first frame (${firstFrameHeadingJump.toFixed(3)} rad)`
    );
    assert.ok(
      minSpeedDuringPivot < speedBeforeReverse * 0.68,
      `${scenario.name}: expected pivot braking (min=${minSpeedDuringPivot.toFixed(2)} vs start=${speedBeforeReverse.toFixed(2)})`
    );
    const totalTurned = Math.abs(wrapDiff(player.heading, headingBeforeReverse));
    assert.ok(
      totalTurned > 2.9,
      `${scenario.name}: expected completed ~180 turn, got ${totalTurned.toFixed(3)} rad`
    );
    assert.ok(
      player.walkPhase > phaseBeforeReverse + 1.5,
      `${scenario.name}: expected feet/walkPhase to keep stepping during pivot`
    );
    assert.ok(
      player.speed > 2.5,
      `${scenario.name}: expected re-acceleration along new direction, got ${player.speed.toFixed(2)}`
    );
  }
});

test('standing pivot advances walkPhase while player turns in place', () => {
  const dt = 1 / 60;
  const player = createInitialPlayer();
  player.heading = 0;
  player.speed = 0;
  const startPhase = player.walkPhase;

  for (let i = 0; i < 15; i++) {
    stepPlayerOnFoot(
      player,
      makeInput({ down: true }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }

  assert.ok(Math.abs(wrapDiff(player.heading, 0)) > 0.4, 'expected player to be actively turning');
  assert.ok(Math.abs(wrapDiff(player.heading, Math.PI)) > 0.4, 'expected turn to still be mid-animation');
  assert.ok(
    player.walkPhase > startPhase + 0.5,
    `expected standing pivot to advance walkPhase (${player.walkPhase} vs ${startPhase})`
  );
});

test('stepPedHeadingTurn stores bounded turnVel and turnAngleDiff on NPCs without snapping', () => {
  const dt = 1 / 60;
  const [ped] = createInitialPedestrians();
  ped.heading = 0;
  ped.turnVel = 0;
  ped.turnAngleDiff = 0;

  const first = stepPedHeadingTurn(ped, Math.PI, 1.65, dt);
  assert.ok(Math.abs(wrapDiff(ped.heading, 0)) < 0.05, `NPC snapped on first frame: ${ped.heading}`);
  assert.equal(ped.turnVel, first.turnVel);
  assert.equal(ped.turnAngleDiff, first.angleDiff);
  assert.ok(Math.abs(ped.turnAngleDiff ?? 0) > 2.9, 'expected large remaining angleDiff for head-lead animation');

  for (let i = 0; i < 65; i++) {
    stepPedHeadingTurn(ped, Math.PI, 1.65, dt);
  }
  assert.ok(Math.abs(wrapDiff(ped.heading, Math.PI)) < 0.05, `expected NPC turn to converge, got ${ped.heading}`);
  assert.ok(Math.abs(ped.turnVel ?? 0) < 0.25, `expected NPC turnVel to settle, got ${ped.turnVel}`);
});

test('stepPedestrians turns fleeing NPC smoothly away from threat without instant 180 snap', () => {
  const dt = 1 / 60;
  const player = createInitialPlayer();
  const ped = createInitialPedestrians().find((p) => p.role === 'citizen')!;
  const px = lngToX(ped.lng);
  const pz = latToZ(ped.lat);

  // Place threat just ahead of the NPC and trigger panic so NPC must execute a ~180° reversal
  ped.heading = 0;
  ped.turnVel = 0;
  ped.turnAngleDiff = 0;
  ped.state = 'flee';
  ped.panicTimer = 6.0;
  ped.panicOriginX = px + 3.0;
  ped.panicOriginZ = pz;
  const headingStart = ped.heading;

  let firstFrameJump = 0;
  let totalPhaseAdvance = 0;
  for (let i = 0; i < 40; i++) {
    const prevHeading = ped.heading;
    const prevPhase = ped.walkPhase;
    stepPedestrians([ped], player, [], dt, 10 + i * dt, undefined, () => 0.5);
    if (i === 0) {
      firstFrameJump = Math.abs(wrapDiff(ped.heading, prevHeading));
    }
    const dPhase = (ped.walkPhase - prevPhase + Math.PI * 2) % (Math.PI * 2);
    totalPhaseAdvance += dPhase;
  }

  assert.ok(
    firstFrameJump < 0.08,
    `fleeing NPC snapped on first frame (${firstFrameJump.toFixed(3)} rad)`
  );
  assert.ok(
    Math.abs(wrapDiff(ped.heading, headingStart)) > 2.2,
    `expected fleeing NPC to smoothly turn away from threat, got delta=${wrapDiff(ped.heading, headingStart).toFixed(3)} rad`
  );
  assert.ok(
    totalPhaseAdvance > 1.0,
    `expected fleeing NPC feet to keep stepping through pivot (advanced ${totalPhaseAdvance.toFixed(2)} rad)`
  );
});

test('aiming allows free backward, strafe, and diagonal movement while keeping heading locked on target', () => {
  const dt = 1 / 60;

  // 1) Backpedal (S while aiming forward along heading = 0)
  const backPlayer = createInitialPlayer();
  backPlayer.heading = 0;
  const startX = lngToX(backPlayer.lng);
  let backPhaseAdvance = 0;
  for (let i = 0; i < 45; i++) {
    const prevPhase = backPlayer.walkPhase;
    stepPlayerOnFoot(
      backPlayer,
      makeInput({ down: true, aiming: true }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
    backPhaseAdvance += Math.max(0, backPlayer.walkPhase - prevPhase);
  }
  const backDx = lngToX(backPlayer.lng) - startX;
  assert.equal(backPlayer.heading, 0, 'aiming heading must remain locked while backpedaling');
  assert.ok(backDx < -0.65, `expected clear backward displacement while aiming, got dx=${backDx.toFixed(3)}m`);
  assert.ok(backPlayer.speed > 1.2, `expected responsive backpedal speed while aiming, got ${backPlayer.speed.toFixed(2)}`);
  assert.ok((backPlayer.moveLocalFwd ?? 0) < -0.95, `expected moveLocalFwd ~ -1, got ${backPlayer.moveLocalFwd}`);
  assert.ok(Math.abs(backPlayer.moveLocalRight ?? 1) < 0.05, `expected moveLocalRight ~ 0, got ${backPlayer.moveLocalRight}`);
  assert.ok(backPhaseAdvance > 1.2, `expected legs to keep stepping while backpedaling, got ${backPhaseAdvance.toFixed(2)}`);

  // 2) Lateral strafe (D = +Z right, A = -Z left while aiming along heading = 0)
  const rightPlayer = createInitialPlayer();
  rightPlayer.heading = 0;
  const startZ = latToZ(rightPlayer.lat);
  for (let i = 0; i < 45; i++) {
    stepPlayerOnFoot(
      rightPlayer,
      makeInput({ right: true, aiming: true }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }
  const strafeDz = latToZ(rightPlayer.lat) - startZ;
  assert.equal(rightPlayer.heading, 0, 'aiming heading must remain locked while strafing');
  assert.ok(strafeDz > 0.65, `expected clear rightward strafe displacement, got dz=${strafeDz.toFixed(3)}m`);
  assert.ok((rightPlayer.moveLocalRight ?? 0) > 0.95, `expected moveLocalRight ~ +1, got ${rightPlayer.moveLocalRight}`);
  assert.ok(Math.abs(rightPlayer.moveLocalFwd ?? 1) < 0.05, `expected moveLocalFwd ~ 0, got ${rightPlayer.moveLocalFwd}`);

  // 3) Diagonal back-left (S + A)
  const diagPlayer = createInitialPlayer();
  diagPlayer.heading = 0;
  const dStartX = lngToX(diagPlayer.lng);
  const dStartZ = latToZ(diagPlayer.lat);
  for (let i = 0; i < 45; i++) {
    stepPlayerOnFoot(
      diagPlayer,
      makeInput({ down: true, left: true, aiming: true }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }
  assert.equal(diagPlayer.heading, 0, 'aiming heading must remain locked during diagonal back-left');
  assert.ok(lngToX(diagPlayer.lng) - dStartX < -0.45, 'expected backward component in S+A');
  assert.ok(latToZ(diagPlayer.lat) - dStartZ < -0.45, 'expected leftward component in S+A');
  assert.ok((diagPlayer.moveLocalFwd ?? 0) < -0.6 && (diagPlayer.moveLocalRight ?? 0) < -0.6);
});

test('aiming blocks sprint and brisk-walk backward while allowing acceleration forward and sideways', () => {
  const dt = 1 / 60;

  // 1) Straight backward while holding sprint, fastWalk, and sprintRamp01=1 stays at walk speed
  const backPlayer = createInitialPlayer();
  backPlayer.heading = 0;
  backPlayer.stamina = 60;
  for (let i = 0; i < 60; i++) {
    stepPlayerOnFoot(
      backPlayer,
      makeInput({ down: true, aiming: true, sprint: true, sprintOrBrake: true, sprintRamp01: 1, fastWalk: true }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }
  assert.ok(
    backPlayer.speed <= PLAYER_NPC_WALK_SPEED_MPS + 0.05,
    `expected backward aiming walk cap <= ${PLAYER_NPC_WALK_SPEED_MPS}, got ${backPlayer.speed.toFixed(3)}`
  );
  assert.ok(backPlayer.speed > 1.0, `expected normal backward walk speed, got ${backPlayer.speed.toFixed(3)}`);
  assert.ok(backPlayer.stamina > 60, `expected stamina to recover instead of drain while backpedaling (${backPlayer.stamina.toFixed(2)})`);

  // 2) Backward diagonal (S+A) while holding sprint also stays at walk speed
  const backDiagPlayer = createInitialPlayer();
  backDiagPlayer.heading = 0;
  backDiagPlayer.stamina = 60;
  for (let i = 0; i < 60; i++) {
    stepPlayerOnFoot(
      backDiagPlayer,
      makeInput({ down: true, left: true, aiming: true, sprint: true, sprintOrBrake: true, sprintRamp01: 1 }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }
  assert.ok(
    backDiagPlayer.speed <= PLAYER_NPC_WALK_SPEED_MPS + 0.05,
    `expected backward-diagonal aiming walk cap, got ${backDiagPlayer.speed.toFixed(3)}`
  );

  // 3) Sideways strafe (D) while aiming CAN sprint
  const sidePlayer = createInitialPlayer();
  sidePlayer.heading = 0;
  for (let i = 0; i < 90; i++) {
    stepPlayerOnFoot(
      sidePlayer,
      makeInput({ right: true, aiming: true, sprint: true, sprintOrBrake: true, sprintRamp01: 1 }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }
  assert.ok(
    sidePlayer.speed > 5.5,
    `expected sideways aiming sprint speed > 5.5 m/s, got ${sidePlayer.speed.toFixed(3)}`
  );

  // 4) Forward (W) while aiming CAN sprint
  const fwdPlayer = createInitialPlayer();
  fwdPlayer.heading = 0;
  for (let i = 0; i < 90; i++) {
    stepPlayerOnFoot(
      fwdPlayer,
      makeInput({ up: true, aiming: true, sprint: true, sprintOrBrake: true, sprintRamp01: 1 }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }
  assert.ok(
    fwdPlayer.speed > 6.5,
    `expected forward aiming sprint speed > 6.5 m/s, got ${fwdPlayer.speed.toFixed(3)}`
  );

  // 5) Sprinting forward while aiming then pulling backward smoothly slows back to walk speed
  for (let i = 0; i < 90; i++) {
    stepPlayerOnFoot(
      fwdPlayer,
      makeInput({ down: true, aiming: true, sprint: true, sprintOrBrake: true, sprintRamp01: 1 }),
      dt,
      CALDAS_URBAN_BOUNDS,
      0
    );
  }
  assert.ok(
    fwdPlayer.speed <= PLAYER_NPC_WALK_SPEED_MPS + 0.08,
    `expected smooth slowdown to walk pace when reversing backward while aiming, got ${fwdPlayer.speed.toFixed(3)}`
  );

  // 6) stepPaceHoldTransition unwinds ramp and disables sprint/fastWalk without resetting fastWalkLatched
  const pace = createPaceHoldTransitionState();
  pace.fastWalkLatched = true;
  for (let i = 0; i < 40; i++) {
    stepPaceHoldTransition(pace, {
      dt,
      paceBtnHeld: true,
      l3SprintHeld: false,
      hasMoveInput: true,
      inVehicle: false,
      suppressed: false,
      allowAccelerate: true,
    });
  }
  assert.equal(pace.sprintEngaged, true);
  assert.ok(pace.paceRamp01 > 0.5);

  for (let i = 0; i < 45; i++) {
    stepPaceHoldTransition(pace, {
      dt,
      paceBtnHeld: true,
      l3SprintHeld: false,
      hasMoveInput: true,
      inVehicle: false,
      suppressed: false,
      allowAccelerate: false,
    });
  }
  assert.equal(pace.sprintEngaged, false);
  assert.equal(pace.fastWalkActive, false);
  assert.equal(pace.fastWalkLatched, true, 'must keep fastWalkLatched when blocking backward sprint');
  assert.ok(pace.paceRamp01 < 0.05, `expected paceRamp01 to unwind, got ${pace.paceRamp01}`);
});



