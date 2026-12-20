import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCharacterJumpPoseInPlace } from './characterJumpPose';
import { createCharacterRunPoseScratch } from './characterRunPose';
import { createInitialPlayer } from './worldInit.ts';
import { stepPlayerOnFoot } from './physics.ts';
import { CALDAS_URBAN_BOUNDS, latLngToMetersXZ } from './geo.ts';
import type { InputSnapshot } from './types.ts';

function makeInput(overrides: Partial<InputSnapshot> = {}): InputSnapshot {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    sprintOrBrake: false,
    sprint: false,
    jumpJustPressed: false,
    interactJustPressed: false,
    honkJustPressed: false,
    ...overrides,
  };
}

test('forward jump takeoff shows forward torso lean, split-stride push-off, and both arms reaching forward bent', () => {
  const out = createCharacterRunPoseScratch();
  computeCharacterJumpPoseInPlace(
    {
      verticalVel: 6.2,
      verticalY: 0.25,
      speed: 7.5,
      leadSide: -1, // left leg leads
      landRecover01: 0,
      landImpact: 0,
    },
    out
  );

  // Athletic forward lean with zero side-to-side wobble
  assert.ok(out.bodyRotZ < -0.22, `takeoff should lean forward, got ${out.bodyRotZ}`);
  assert.equal(out.bodyRotX, 0);
  assert.equal(out.headRotX, 0);
  assert.ok(out.headRotZ > 0.16, 'head should stabilize upright looking forward');

  // Split-stride leap: left leg drives forward, right leg extends straight back
  assert.ok(out.legLRotZ > 0.5, `lead left leg should drive forward, got ${out.legLRotZ}`);
  assert.ok(out.legRRotZ < -0.5, `trail right leg should push straight back, got ${out.legRRotZ}`);
  assert.ok(Math.abs(out.kneeRRotZ) < Math.abs(out.kneeLRotZ), 'push-off trail knee should be more extended than lead knee');
  assert.equal(out.legLRotX, 0);
  assert.equal(out.legRRotX, 0);

  // Both arms reach energetically forward with bent elbows
  assert.ok(out.armLRotZ > 0.75, `left arm should drive forward, got ${out.armLRotZ}`);
  assert.ok(out.armRRotZ > 0.85, `right arm should drive forward, got ${out.armRRotZ}`);
  assert.ok(out.elbowLRotZ > 1.2, `left elbow should stay bent, got ${out.elbowLRotZ}`);
  assert.ok(out.elbowRRotZ > 1.2, `right elbow should stay bent, got ${out.elbowRRotZ}`);
});

test('jump pose evolves continuously with verticalVel from launch to apex to descent preparation', () => {
  const launch = createCharacterRunPoseScratch();
  const apex = createCharacterRunPoseScratch();
  const descent = createCharacterRunPoseScratch();

  computeCharacterJumpPoseInPlace(
    { verticalVel: 5.8, verticalY: 0.2, speed: 7.0, leadSide: 1, landRecover01: 0, landImpact: 0 },
    launch
  );
  computeCharacterJumpPoseInPlace(
    { verticalVel: 0.0, verticalY: 0.95, speed: 6.8, leadSide: 1, landRecover01: 0, landImpact: 0 },
    apex
  );
  computeCharacterJumpPoseInPlace(
    { verticalVel: -5.5, verticalY: 0.3, speed: 6.5, leadSide: 1, landRecover01: 0, landImpact: 0 },
    descent
  );

  // Trailing left leg sweeps forward from push-off behind hips to catch the ground on descent
  assert.ok(launch.legLRotZ < -0.45);
  assert.ok(apex.legLRotZ > launch.legLRotZ);
  assert.ok(descent.legLRotZ > apex.legLRotZ && descent.legLRotZ > 0, `trail leg should swing forward for landing, got ${descent.legLRotZ}`);

  // Torso eases upright from takeoff lean into landing prep
  assert.ok(launch.bodyRotZ < apex.bodyRotZ && apex.bodyRotZ < descent.bodyRotZ);
  // Arms tuck down closer to chest on descent
  assert.ok(descent.armLRotZ < launch.armLRotZ);
});

test('landing absorption dips hips down, bends both knees to absorb shock, and keeps arms tucked bent', () => {
  const light = createCharacterRunPoseScratch();
  const heavy = createCharacterRunPoseScratch();

  computeCharacterJumpPoseInPlace(
    { verticalVel: 0, verticalY: 0, speed: 1.5, leadSide: -1, landRecover01: 1.0, landImpact: 0.35 },
    light
  );
  computeCharacterJumpPoseInPlace(
    { verticalVel: 0, verticalY: 0, speed: 3.0, leadSide: -1, landRecover01: 1.0, landImpact: 1.0 },
    heavy
  );

  assert.ok(heavy.bodyPosY < -0.10, `heavy landing should crouch down, got ${heavy.bodyPosY}`);
  assert.ok(heavy.bodyPosY < light.bodyPosY, 'heavier landing should crouch deeper than light hop');
  assert.ok(heavy.kneeLRotZ < -0.65 && heavy.kneeRRotZ < -0.65, 'both knees must bend to absorb impact');
  assert.ok(heavy.elbowLRotZ > 1.2 && heavy.elbowRRotZ > 1.2, 'arms stay bent tucked close on landing');
  assert.equal(heavy.bodyRotX, 0);
});

test('stepPlayerOnFoot launches standing jump forward, conserves air momentum, and sets landing recovery on touchdown', () => {
  const player = createInitialPlayer();
  player.heading = 0; // +X world axis
  player.speed = 0;

  const startXZ = latLngToMetersXZ(player.lat, player.lng);

  // Jump from a complete standstill with no directional keys held
  stepPlayerOnFoot(player, makeInput({ jumpJustPressed: true }), 0.04, CALDAS_URBAN_BOUNDS, 0);

  assert.ok((player.verticalY ?? 0) > 0.1, 'standing jump should lift off ground');
  assert.ok(player.airVx !== undefined && player.airVx > 4.5, `standing jump should launch forward, got airVx=${player.airVx}`);
  assert.ok(player.speed > 4.5, 'player speed should carry forward leap velocity');

  const afterLaunchXZ = latLngToMetersXZ(player.lat, player.lng);
  const launchForwardDist = afterLaunchXZ.x - startXZ.x;
  assert.ok(launchForwardDist > 0.1, `player should travel forward immediately on launch, got ${launchForwardDist}`);

  // Release all inputs while airborne: momentum must remain ballistic
  let landed = false;
  let maxAirDist = launchForwardDist;
  for (let i = 0; i < 30; i++) {
    stepPlayerOnFoot(player, makeInput(), 0.04, CALDAS_URBAN_BOUNDS, 0);
    const curXZ = latLngToMetersXZ(player.lat, player.lng);
    maxAirDist = Math.max(maxAirDist, curXZ.x - startXZ.x);
    if ((player.verticalY ?? 0) === 0) {
      landed = true;
      break;
    }
  }

  assert.equal(landed, true, 'ballistic leap should land cleanly');
  assert.ok(maxAirDist > 2.2, `forward leap should cover meaningful distance even without holding keys, got ${maxAirDist}`);
  assert.equal(player.airVx, undefined, 'airVx should clear on landing');
  assert.equal(player.airVz, undefined, 'airVz should clear on landing');
  assert.ok((player.jumpLandTimer ?? 0) > 0.1, 'touchdown should trigger landing absorption timer');
  assert.ok((player.jumpLandImpact ?? 0) > 0.2, 'touchdown should record landing impact severity');
});
