import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NPC_BODY_TURN_START_RAD,
  NPC_BODY_TURN_STOP_RAD,
  NPC_HEAD_MAX_YAW_RAD,
  computeNpcResumeDuration,
  createNpcHeadLookState,
  resolveSocialWalkGlanceProfile,
  selectAmbientNpcLookTarget,
  stepNpcBodyTurnForLook,
  stepNpcHeadLook,
  stepNpcSocialResume,
} from './npcHeadLook';

test('stepNpcBodyTurnForLook keeps body planted inside head comfort zone and smoothly turns past limit with hysteresis', () => {
  // Target 40 deg to the right (inside ~56 deg limit): body MUST stay completely still
  const insideAngle = 0.7;
  const planted = stepNpcBodyTurnForLook(
    0,
    0,
    0,
    Math.cos(insideAngle) * 3,
    Math.sin(insideAngle) * 3,
    false,
    0.05
  );
  assert.equal(planted.isTurning, false);
  assert.equal(planted.nextHeading, 0);
  assert.equal(planted.turnVelRadSec, 0);

  // Target 85 deg to the right (past ~56 deg limit): body starts turning smoothly
  const beyondAngle = 1.48;
  let heading = 0;
  let turning = false;
  let maxStep = 0;
  for (let i = 0; i < 45; i++) {
    const res = stepNpcBodyTurnForLook(
      heading,
      0,
      0,
      Math.cos(beyondAngle) * 3,
      Math.sin(beyondAngle) * 3,
      turning,
      0.033
    );
    const step = Math.abs(res.nextHeading - heading);
    if (step > maxStep) maxStep = step;
    heading = res.nextHeading;
    turning = res.isTurning;
  }
  assert.ok(maxStep > 0 && maxStep < 0.11, 'body turn must be smooth and never snap in a single frame');
  assert.equal(turning, false, 'body should finish turning and settle cleanly');
  assert.ok(
    Math.abs(beyondAngle - heading) <= NPC_BODY_TURN_STOP_RAD + 0.02,
    'body stops turning near target alignment'
  );

  // Verify hysteresis: once turning has begun, it keeps turning inside the start deadzone until stop angle
  const midAngle = NPC_BODY_TURN_START_RAD * 0.55;
  const cont = stepNpcBodyTurnForLook(
    0,
    0,
    0,
    Math.cos(midAngle) * 3,
    Math.sin(midAngle) * 3,
    true,
    0.05
  );
  assert.equal(cont.isTurning, true);
  assert.ok(cont.nextHeading > 0);
});

test('stepNpcHeadLook tracks player with correct rig yaw/pitch signs, clamps neck angle, and adds torso twist', () => {
  const st = createNpcHeadLookState();
  // NPC facing +X (heading=0), target to its right (+Z) and above eye level
  for (let i = 0; i < 40; i++) {
    stepNpcHeadLook(st, {
      dt: 0.05,
      pedHeading: 0,
      pedX: 0,
      pedHeadY: 1.56,
      pedZ: 0,
      target: { id: '__player__', x: 2.0, y: 2.2, z: 1.6 },
      isSocialFocus: true,
    });
  }
  // Right-hand rule: root.rotation.y = -heading, so looking right (+Z) requires negative headPivot.rotation.y
  assert.ok(st.headYaw < -0.3, `expected negative headYaw to look right, got ${st.headYaw}`);
  assert.ok(st.headPitch > 0.1, `expected positive headPitch to look up, got ${st.headPitch}`);
  assert.ok(st.torsoTwist < -0.05, `expected subtle torso twist to assist right gaze, got ${st.torsoTwist}`);

  // Extreme target directly behind must clamp head yaw to anatomical neck limit
  for (let i = 0; i < 60; i++) {
    stepNpcHeadLook(st, {
      dt: 0.05,
      pedHeading: 0,
      pedX: 0,
      pedHeadY: 1.56,
      pedZ: 0,
      target: { id: '__player__', x: -2.0, y: 1.56, z: 0.4 },
      isSocialFocus: true,
    });
  }
  assert.ok(
    Math.abs(st.headYaw) <= NPC_HEAD_MAX_YAW_RAD + 0.01,
    'head yaw must never exceed anatomical neck comfort limit'
  );
});

test('selectAmbientNpcLookTarget prioritizes nearby player in front, then nearest non-KO neighbor', () => {
  const nearPlayer = selectAmbientNpcLookTarget(
    'a',
    0,
    0,
    0,
    4.0,
    1.6,
    0.5,
    true,
    [{ id: 'b', x: 2.0, y: 1.6, z: 0, isKo: false }],
    null
  );
  assert.equal(nearPlayer?.id, '__player__');

  // Player behind NPC -> falls back to nearby active neighbor in front, ignoring KO'd NPCs
  const fallback = selectAmbientNpcLookTarget(
    'a',
    0,
    0,
    0,
    -4.0,
    1.6,
    0,
    true,
    [
      { id: 'ko1', x: 1.5, y: 1.6, z: 0, isKo: true },
      { id: 'b', x: 3.0, y: 1.6, z: 0.4, isKo: false },
    ],
    null
  );
  assert.equal(fallback?.id, 'b');
});

test('walk-glance head-look glances sideways over shoulder, fades behind, and varies by personality', () => {
  const st = createNpcHeadLookState();
  // Target slightly behind right shoulder (~100 deg = 1.75 rad)
  for (let i = 0; i < 30; i++) {
    stepNpcHeadLook(st, {
      dt: 0.05,
      pedHeading: 0,
      pedX: 0,
      pedHeadY: 1.56,
      pedZ: 0,
      target: { id: '__player__', x: Math.cos(1.75) * 3, y: 1.56, z: Math.sin(1.75) * 3 },
      isSocialFocus: false,
      isWalkGlance: true,
    });
  }
  assert.ok(st.headYaw < -0.8, 'should strongly glance sideways (de reojo) over shoulder');
  assert.ok(Math.abs(st.headYaw) <= NPC_HEAD_MAX_YAW_RAD + 0.01, 'stays within neck limit');
  assert.ok(st.weight > 0.85);

  // Target far behind walking NPC (> 2.45 rad): head smoothly releases back forward
  for (let i = 0; i < 40; i++) {
    stepNpcHeadLook(st, {
      dt: 0.05,
      pedHeading: 0,
      pedX: 0,
      pedHeadY: 1.56,
      pedZ: 0,
      target: { id: '__player__', x: -3.0, y: 1.56, z: 0.2 },
      isSocialFocus: false,
      isWalkGlance: true,
    });
  }
  assert.equal(st.weight, 0, 'head should stop straining backward once far past the player');

  const hot = resolveSocialWalkGlanceProfile('hothead', 'angry', 1.0, 0, true);
  const res = resolveSocialWalkGlanceProfile('reserved', 'sad', 1.0, 0, true);
  assert.ok(hot.headRate > res.headRate, 'hothead snaps head faster than reserved NPC');
  assert.ok(hot.pitchBiasRad > res.pitchBiasRad, 'hothead lifts chin while reserved looks downcast');

  const busyPeek = resolveSocialWalkGlanceProfile('busy', 'happy', 2.2, 0, false);
  assert.equal(busyPeek.glancingNow, false, 'busy NPC periodically looks ahead to watch their path');
});

test('stepNpcSocialResume holds gaze first, pivots body smoothly without moonwalking, then ramps into walk speed', () => {
  const startHeading = Math.PI; // facing player directly backward relative to route (0)
  const targetHeading = 0;
  const targetWalkSpeed = 1.65;
  const dur = computeNpcResumeDuration(startHeading, targetHeading);
  assert.ok(dur >= 1.5 && dur <= 2.25, `expected realistic 180-deg pivot duration, got ${dur}`);

  let heading = startHeading;
  let rem = dur;
  let prevSpeed = 0;
  let sawHoldBeat = false;
  let sawTurningWithLowSpeed = false;
  let sawSpeedRamp = false;
  let maxHeadingStep = 0;
  let maxSpeedJump = 0;
  let done = false;

  for (let i = 0; i < 120; i++) {
    const res = stepNpcSocialResume({
      dt: 0.033,
      currentHeading: heading,
      targetHeading,
      remainingSec: rem,
      durationSec: dur,
      targetWalkSpeed,
    });
    const dHead = Math.abs(Math.atan2(Math.sin(res.nextHeading - heading), Math.cos(res.nextHeading - heading)));
    if (dHead > maxHeadingStep) maxHeadingStep = dHead;
    const dSpd = Math.abs(res.speed - prevSpeed);
    if (dSpd > maxSpeedJump) maxSpeedJump = dSpd;

    if (i === 0) {
      assert.equal(res.speed, 0, 'must hold still on initial departure frame');
      assert.equal(res.nextHeading, startHeading, 'must hold gaze before turning body');
      sawHoldBeat = true;
    }
    if (res.isTurning && res.speed < 0.05 && Math.abs(res.relYaw) > 1.2) {
      sawTurningWithLowSpeed = true;
    }
    if (res.speed > 0.2 && res.speed < targetWalkSpeed * 0.9) {
      sawSpeedRamp = true;
    }
    heading = res.nextHeading;
    rem = res.nextRemainingSec;
    prevSpeed = res.speed;
    done = res.done;
    if (done) break;
  }

  assert.ok(sawHoldBeat);
  assert.ok(sawTurningWithLowSpeed, 'must pivot body with dynamic legs before accelerating sideways');
  assert.ok(sawSpeedRamp, 'must ramp smoothly through intermediate speeds');
  assert.ok(maxHeadingStep < 0.12, `heading step snapped too hard: ${maxHeadingStep}`);
  assert.ok(maxSpeedJump < 0.2, `speed jumped too abruptly: ${maxSpeedJump}`);
  assert.equal(done, true, 'resume transition must finish cleanly');
  assert.ok(Math.abs(heading - targetHeading) < 0.22, 'must end aligned with walking direction');
  assert.ok(prevSpeed > targetWalkSpeed * 0.95, 'must end near full walking speed');
});

