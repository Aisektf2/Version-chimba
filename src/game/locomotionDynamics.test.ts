import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCharacterRunPoseInPlace,
  createCharacterRunPoseScratch,
} from './characterRunPose';
import {
  applyDirectionalAimLegsToPose,
  applyLocomotionDynamicsToPose,
  createLocomotionDynamicsState,
  resetLocomotionDynamicsState,
  stepLocomotionDynamics,
} from './locomotionDynamics';

function stepMany(
  state: ReturnType<typeof createLocomotionDynamicsState>,
  steps: number,
  dt: number,
  build: (i: number) => {
    speed: number;
    heading: number;
    walkPhase: number;
    groundSlope?: number;
    stamina01?: number;
    airborne?: boolean;
  }
) {
  for (let i = 0; i < steps; i++) {
    stepLocomotionDynamics(state, { dt, ...build(i) });
  }
}

test('acceleration leans torso forward while braking leans torso back and head stabilizes', () => {
  const accelState = createLocomotionDynamicsState();
  stepMany(accelState, 20, 1 / 60, (i) => ({
    speed: Math.min(7.8, i * 0.42),
    heading: 0,
    walkPhase: i * 0.18,
  }));

  assert.ok(
    accelState.pitch < -0.05,
    `expected forward acceleration lean (bodyRotZ < -0.05), got ${accelState.pitch}`
  );
  assert.ok(
    accelState.headLagPitch > 0,
    `expected head stabilization counter-pitch > 0, got ${accelState.headLagPitch}`
  );

  // Now slam on the brakes from sprint speed
  const brakeState = createLocomotionDynamicsState();
  stepMany(brakeState, 24, 1 / 60, (i) => ({
    speed: 7.6,
    heading: 0,
    walkPhase: i * 0.2,
  }));
  const cruisePitch = brakeState.pitch;

  stepMany(brakeState, 16, 1 / 60, (i) => ({
    speed: Math.max(0, 7.6 - (i + 1) * 0.55),
    heading: 0,
    walkPhase: (24 + i) * 0.1,
  }));

  assert.ok(
    brakeState.pitch > cruisePitch + 0.03,
    `expected braking to recover upright relative to cruise (${cruisePitch}), got ${brakeState.pitch}`
  );
  assert.ok(
    brakeState.pitch <= 0.075,
    `expected subtle braking lean capped at <= 0.075 rad, got ${brakeState.pitch}`
  );

  // Stopping from a normal walk should stay nearly upright
  const walkStopState = createLocomotionDynamicsState();
  stepMany(walkStopState, 20, 1 / 60, (i) => ({
    speed: 4.2,
    heading: 0,
    walkPhase: i * 0.14,
  }));
  let maxWalkStopPitch = -Infinity;
  stepMany(walkStopState, 20, 1 / 60, (i) => {
    if (walkStopState.pitch > maxWalkStopPitch) maxWalkStopPitch = walkStopState.pitch;
    return {
      speed: Math.max(0, 4.2 - (i + 1) * 0.4),
      heading: 0,
      walkPhase: (20 + i) * 0.08,
    };
  });
  assert.ok(
    maxWalkStopPitch <= 0.045,
    `expected walk stop to stay nearly upright (<= 0.045 rad), got ${maxWalkStopPitch}`
  );
});

test('turning while sprinting banks torso inward and head counter-levels', () => {
  const rightState = createLocomotionDynamicsState();
  stepMany(rightState, 24, 1 / 60, (i) => ({
    speed: 7.2,
    heading: i * 0.06, // turning right => turnRate > 0
    walkPhase: i * 0.22,
  }));

  assert.ok(
    rightState.roll > 0.05,
    `expected right turn to bank right (bodyRotX > 0.05), got ${rightState.roll}`
  );
  assert.ok(
    rightState.headLagRoll < -0.02,
    `expected head to counter-level left on right turn, got ${rightState.headLagRoll}`
  );

  const leftState = createLocomotionDynamicsState();
  stepMany(leftState, 24, 1 / 60, (i) => ({
    speed: 7.2,
    heading: -i * 0.06, // turning left => turnRate < 0
    walkPhase: i * 0.22,
  }));

  assert.ok(
    leftState.roll < -0.05,
    `expected left turn to bank left (bodyRotX < -0.05), got ${leftState.roll}`
  );
  assert.ok(
    leftState.headLagRoll > 0.02,
    `expected head to counter-level right on left turn, got ${leftState.headLagRoll}`
  );
});

test('slope adaptation pitches forward uphill and back downhill', () => {
  const flat = createLocomotionDynamicsState();
  const uphill = createLocomotionDynamicsState();
  const downhill = createLocomotionDynamicsState();

  stepMany(flat, 45, 1 / 60, (i) => ({
    speed: 6.2,
    heading: 0,
    walkPhase: i * 0.2,
    groundSlope: 0,
  }));
  stepMany(uphill, 45, 1 / 60, (i) => ({
    speed: 6.2,
    heading: 0,
    walkPhase: i * 0.2,
    groundSlope: 0.25,
  }));
  stepMany(downhill, 45, 1 / 60, (i) => ({
    speed: 6.2,
    heading: 0,
    walkPhase: i * 0.2,
    groundSlope: -0.25,
  }));

  assert.ok(
    uphill.pitch < flat.pitch - 0.03,
    `expected uphill pitch (${uphill.pitch}) more forward than flat (${flat.pitch})`
  );
  assert.ok(
    downhill.pitch > flat.pitch + 0.03,
    `expected downhill pitch (${downhill.pitch}) more upright/back than flat (${flat.pitch})`
  );
});

test('foot-strike zero-crossing triggers compression and settles cleanly at idle/reset', () => {
  const state = createLocomotionDynamicsState();
  // Cross sin(walkPhase) from negative to positive at speed 7.2
  stepLocomotionDynamics(state, { dt: 1 / 60, speed: 7.2, heading: 0, walkPhase: -0.15 });
  stepLocomotionDynamics(state, { dt: 1 / 60, speed: 7.2, heading: 0, walkPhase: 0.15 });
  stepLocomotionDynamics(state, { dt: 1 / 60, speed: 7.2, heading: 0, walkPhase: 0.35 });

  assert.ok(
    state.springDrop < -0.005,
    `expected negative foot-strike springDrop after zero-crossing, got ${state.springDrop}`
  );
  assert.ok(state.strideImpact > 0.2, `expected strideImpact pulse > 0.2, got ${state.strideImpact}`);

  // Settle cleanly at idle
  stepMany(state, 90, 1 / 60, () => ({
    speed: 0,
    heading: 0,
    walkPhase: 0,
  }));
  assert.ok(Math.abs(state.springDrop) < 0.005, `expected springDrop to settle near 0, got ${state.springDrop}`);
  assert.ok(Math.abs(state.roll) < 0.005, `expected roll to settle near 0, got ${state.roll}`);

  resetLocomotionDynamicsState(state);
  assert.equal(state.initialized, false);
  assert.equal(state.pitch, 0);
  assert.equal(state.roll, 0);
  assert.equal(state.springDrop, 0);
});

test('low stamina hunches posture and softens elbows while staying finite and grounded', () => {
  const fresh = createLocomotionDynamicsState();
  const tired = createLocomotionDynamicsState();

  stepMany(fresh, 50, 1 / 60, (i) => ({
    speed: 7.0,
    heading: 0,
    walkPhase: i * 0.2,
    stamina01: 1.0,
  }));
  stepMany(tired, 50, 1 / 60, (i) => ({
    speed: 7.0,
    heading: 0,
    walkPhase: i * 0.2,
    stamina01: 0.05,
  }));

  const freshPose = createCharacterRunPoseScratch();
  const tiredPose = createCharacterRunPoseScratch();
  computeCharacterRunPoseInPlace(1.2, 1.0, 1.0, freshPose);
  computeCharacterRunPoseInPlace(1.2, 1.0, 1.0, tiredPose);
  applyLocomotionDynamicsToPose(freshPose, fresh);
  applyLocomotionDynamicsToPose(tiredPose, tired);

  assert.ok(
    tired.pitch < fresh.pitch - 0.03,
    `expected tired runner to hunch further forward (${tired.pitch} vs ${fresh.pitch})`
  );
  assert.ok(
    tiredPose.elbowLRotZ < freshPose.elbowLRotZ - 0.05,
    `expected tired runner elbow bend to soften (${tiredPose.elbowLRotZ} vs ${freshPose.elbowLRotZ})`
  );
  assert.ok(tiredPose.bodyPosY >= -0.085, `bodyPosY clamped above floor, got ${tiredPose.bodyPosY}`);

  for (const val of Object.values(tiredPose)) {
    assert.ok(Number.isFinite(val), `expected finite pose value, got ${val}`);
  }
});

test('sharp pivot leads head ahead of torso, crouches slightly, flares arms, and resets cleanly', () => {
  const state = createLocomotionDynamicsState();
  const basePose = createCharacterRunPoseScratch();
  const pivotPose = createCharacterRunPoseScratch();

  // Turn right in place (positive turnAngleDiff & heading rate)
  for (let i = 0; i < 18; i++) {
    stepLocomotionDynamics(state, {
      dt: 1 / 60,
      speed: 0.4,
      heading: i * 0.08,
      walkPhase: i * 0.1,
      turnAngleDiff: 1.8,
    });
  }

  computeCharacterRunPoseInPlace(0.4, 0.2, 0.0, basePose);
  computeCharacterRunPoseInPlace(0.4, 0.2, 0.0, pivotPose);
  applyLocomotionDynamicsToPose(pivotPose, state);

  assert.ok(state.turnLead > 0.4, `expected positive turnLead for right pivot, got ${state.turnLead}`);
  assert.ok(state.pivotCrouch > 0.3, `expected positive pivotCrouch during sharp turn, got ${state.pivotCrouch}`);
  assert.ok(
    pivotPose.headRotY < pivotPose.bodyRotY,
    `expected head to lead torso into right turn (headRotY=${pivotPose.headRotY} < bodyRotY=${pivotPose.bodyRotY})`
  );
  assert.ok(pivotPose.bodyPosY < basePose.bodyPosY - 0.01, 'expected athletic pivot dip');
  assert.ok(pivotPose.kneeLRotZ < basePose.kneeLRotZ - 0.05, 'expected knee flexion during pivot');
  assert.ok(pivotPose.armLRotX > basePose.armLRotX + 0.04, 'expected left balance arm flare');
  assert.ok(pivotPose.armRRotX < basePose.armRRotX - 0.04, 'expected right balance arm flare');

  // Settle cleanly when standing still and aligned
  for (let i = 0; i < 90; i++) {
    stepLocomotionDynamics(state, {
      dt: 1 / 60,
      speed: 0,
      heading: 18 * 0.08,
      walkPhase: 0,
      turnAngleDiff: 0,
    });
  }
  assert.ok(Math.abs(state.turnLead) < 0.01, `expected turnLead to settle near 0, got ${state.turnLead}`);
  assert.ok(Math.abs(state.pivotCrouch) < 0.01, `expected pivotCrouch to settle near 0, got ${state.pivotCrouch}`);

  resetLocomotionDynamicsState(state);
  assert.equal(state.turnLead, 0);
  assert.equal(state.turnLeadVel, 0);
  assert.equal(state.pivotCrouch, 0);
  assert.equal(state.pivotCrouchVel, 0);
});

test('applyDirectionalAimLegsToPose backpedals and strafes legs dynamically while leaving torso and head untouched', () => {
  const fwdPose = createCharacterRunPoseScratch();
  const backPose = createCharacterRunPoseScratch();
  const strafePose = createCharacterRunPoseScratch();

  computeCharacterRunPoseInPlace(Math.PI / 2, 0.85, 0.0, fwdPose);
  computeCharacterRunPoseInPlace(Math.PI / 2, 0.85, 0.0, backPose);
  computeCharacterRunPoseInPlace(Math.PI / 2, 0.85, 0.0, strafePose);

  const origBodyRotY = fwdPose.bodyRotY;
  const origHeadRotY = fwdPose.headRotY;

  // Straight forward leaves pose unchanged
  const beforeFwdLegL = fwdPose.legLRotZ;
  applyDirectionalAimLegsToPose(fwdPose, {
    movingRatio: 0.85,
    walkPhase: Math.PI / 2,
    moveLocalFwd: 1,
    moveLocalRight: 0,
  });
  assert.equal(fwdPose.legLRotZ, beforeFwdLegL);

  // Backpedal reverses thigh swing sign and bends knees athletically
  applyDirectionalAimLegsToPose(backPose, {
    movingRatio: 0.85,
    walkPhase: Math.PI / 2,
    moveLocalFwd: -1,
    moveLocalRight: 0,
  });
  assert.ok(
    backPose.legLRotZ * fwdPose.legLRotZ < 0,
    `expected reversed backpedal thigh swing (${backPose.legLRotZ} vs ${fwdPose.legLRotZ})`
  );
  assert.ok(backPose.kneeLRotZ < -0.1, 'expected athletic bent knee during backpedal');
  assert.equal(backPose.bodyRotY, origBodyRotY, 'torso yaw must remain untouched');
  assert.equal(backPose.headRotY, origHeadRotY, 'head yaw must remain untouched');

  // Lateral strafe drives opposite X-axis scissor swing with outward spread & knee flexion
  applyDirectionalAimLegsToPose(strafePose, {
    movingRatio: 0.85,
    walkPhase: Math.PI / 2,
    moveLocalFwd: 0,
    moveLocalRight: 1,
  });
  assert.ok(
    Math.abs(strafePose.legLRotX - strafePose.legRRotX) > 0.3,
    `expected clear lateral scissor separation, got L=${strafePose.legLRotX} R=${strafePose.legRRotX}`
  );
  assert.ok(strafePose.kneeLRotZ < -0.15, 'expected lifted knee bend while strafing');
  assert.equal(strafePose.bodyRotY, origBodyRotY, 'torso yaw must remain untouched');
  assert.equal(strafePose.headRotY, origHeadRotY, 'head yaw must remain untouched');
});


