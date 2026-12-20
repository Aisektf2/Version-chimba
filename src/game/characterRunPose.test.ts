import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCharacterRunCyclePoseInPlace,
  computeCharacterRunPoseInPlace,
  computeCharacterWalkPoseInPlace,
  computeLocomotionGaitInPlace,
  createCharacterRunPoseScratch,
  createLocomotionGaitScratch,
} from './characterRunPose';

test('run pose produces upright bouncy posture, high rear butt-kick curl, tight arm pump, and minimal lateral foot flare', () => {
  const out = createCharacterRunPoseScratch();

  computeCharacterRunCyclePoseInPlace(Math.PI / 2, 1.0, out);

  // Legs oppose properly and track straight forward/back without kicking way out to the sides
  assert.ok(out.legLRotZ > 0.45, `left thigh should drive forward, got ${out.legLRotZ}`);
  assert.ok(out.legRRotZ < -0.35, `right thigh should swing back, got ${out.legRRotZ}`);
  assert.equal(out.legLRotX, 0, 'left thigh must track straight without lateral splay');
  assert.equal(out.legRRotX, 0, 'right thigh must track straight without lateral splay');

  // High rear heel curl (butt-kick signature) with very subtle alignment flare (not wide sideways!)
  assert.ok(out.kneeRRotZ < -1.5, `rear knee must curl sharply for butt-kick, got ${out.kneeRRotZ}`);
  assert.ok(Math.abs(out.kneeRRotZ) > Math.abs(out.kneeLRotZ) * 2.0, 'rear knee curl must be much deeper than front knee bend');
  assert.ok(Math.abs(out.kneeRRotX) <= 0.06, `raised foot flare must stay minimal, got ${out.kneeRRotX}`);

  // Arms oppose legs with tight elbow pump up near chest on forward swing & outward flare on backswing
  assert.ok(out.armRRotZ > 0.5, `right arm should swing forward, got ${out.armRRotZ}`);
  assert.ok(out.armLRotZ < -0.6, `left arm should swing back, got ${out.armLRotZ}`);
  assert.ok(out.elbowRRotZ > 1.5, `forward elbow must bend tightly (~90-110 deg), got ${out.elbowRRotZ}`);
  assert.ok(out.elbowLRotZ > 0.9, `back elbow must stay bent (not straight pole), got ${out.elbowLRotZ}`);
  assert.ok(out.armLRotX > 0.15, `backswing left elbow should flare outward (+X), got ${out.armLRotX}`);
  assert.ok(out.elbowRRotY > 0.15, `forward right forearm should angle inward toward chest (+Y), got ${out.elbowRRotY}`);

  // Upright torso with springy bounce, counter-twist, and zero side-to-side wobble
  assert.ok(out.bodyPosY > 0.10, `expected lively vertical bounce, got ${out.bodyPosY}`);
  assert.ok(Math.abs(out.bodyRotZ) < 0.16, `torso must stay nearly upright, got ${out.bodyRotZ}`);
  assert.equal(out.bodyRotX, 0, 'run torso must not wobble side-to-side');
  assert.equal(out.headRotX, 0, 'run head must not wobble side-to-side');
  assert.ok(out.bodyRotY > 0.15, `right shoulder should twist forward with right arm, got ${out.bodyRotY}`);
  assert.ok(out.headRotY * out.bodyRotY < 0, 'head should counter-stabilize torso twist');
});

test('separate walk pose stays calm, straight-tracking, and relaxed with zero sideways foot flare', () => {
  const walk = createCharacterRunPoseScratch();
  const run = createCharacterRunPoseScratch();

  computeCharacterWalkPoseInPlace(Math.PI / 2, 1.0, walk);
  computeCharacterRunCyclePoseInPlace(Math.PI / 2, 1.0, run);

  assert.equal(walk.legLRotX, 0);
  assert.equal(walk.legRRotX, 0);
  assert.equal(walk.kneeLRotX, 0);
  assert.equal(walk.kneeRRotX, 0);
  assert.equal(walk.armLRotX, 0);
  assert.equal(walk.armRRotX, 0);
  assert.equal(walk.bodyRotX, 0, 'walk torso must not wobble side-to-side');
  assert.equal(walk.headRotX, 0, 'walk head must not wobble side-to-side');
  assert.ok(Math.abs(walk.kneeRRotZ) < 0.5, `walk knee bend should stay relaxed, got ${walk.kneeRRotZ}`);
  assert.ok(walk.elbowRRotZ < 0.45, `walk elbows should stay relaxed, got ${walk.elbowRRotZ}`);
  assert.ok(Math.abs(run.kneeRRotZ) > Math.abs(walk.kneeRRotZ) * 3.0, 'run rear heel curl must dramatically exceed walk');
  assert.ok(run.elbowRRotZ > walk.elbowRRotZ * 4.0, 'run elbow pump must be much tighter than walk');
  assert.ok(run.bodyPosY > walk.bodyPosY * 2.5, 'run vertical bounce must exceed walk bob');
});

test('computeCharacterRunPoseInPlace smoothly blends walk and run and zeroes cleanly when idle', () => {
  const w = createCharacterRunPoseScratch();
  const mid = createCharacterRunPoseScratch();
  const r = createCharacterRunPoseScratch();

  computeCharacterRunPoseInPlace(Math.PI / 2, 1.0, 0.0, w);
  computeCharacterRunPoseInPlace(Math.PI / 2, 1.0, 0.5, mid);
  computeCharacterRunPoseInPlace(Math.PI / 2, 1.0, 1.0, r);

  // Smooth halfway interpolation (smoothstep(0.5) === 0.5)
  assert.ok(Math.abs(mid.kneeRRotZ - (w.kneeRRotZ + r.kneeRRotZ) * 0.5) < 1e-6);
  assert.ok(Math.abs(mid.elbowRRotZ - (w.elbowRRotZ + r.elbowRRotZ) * 0.5) < 1e-6);
  assert.ok(Math.abs(mid.bodyPosY - (w.bodyPosY + r.bodyPosY) * 0.5) < 1e-6);

  // Opposite phase symmetry
  const a = createCharacterRunPoseScratch();
  const b = createCharacterRunPoseScratch();
  computeCharacterRunPoseInPlace(Math.PI / 2, 1.0, 1.0, a);
  computeCharacterRunPoseInPlace((3 * Math.PI) / 2, 1.0, 1.0, b);
  assert.ok(Math.abs(a.legLRotZ - b.legRRotZ) < 1e-6);
  assert.ok(Math.abs(a.kneeRRotZ - b.kneeLRotZ) < 1e-6);
  assert.ok(Math.abs(a.kneeRRotX + b.kneeLRotX) < 1e-6);
  assert.ok(Math.abs(a.armLRotZ - b.armRRotZ) < 1e-6);
  assert.ok(Math.abs(a.elbowRRotZ - b.elbowLRotZ) < 1e-6);

  // Idle returns exact +0 across all fields
  computeCharacterRunPoseInPlace(1.23, 0, 1.0, a);
  assert.equal(a.bodyPosY, 0);
  assert.equal(a.legLRotZ, 0);
  assert.equal(a.kneeRRotZ, 0);
  assert.equal(a.armLRotZ, 0);
  assert.equal(a.elbowRRotZ, 0);
});

test('computeLocomotionGaitInPlace scales smoothly with analog joystick speed from idle to walk to run', () => {
  const g = createLocomotionGaitScratch();

  computeLocomotionGaitInPlace(0, g);
  assert.equal(g.movingRatio, 0);
  assert.equal(g.runBlend, 0);

  // Gentle joystick push (~25% -> ~1.1 m/s): pure slow walk
  computeLocomotionGaitInPlace(1.1, g);
  assert.ok(g.movingRatio > 0.2 && g.movingRatio < 0.35);
  assert.equal(g.runBlend, 0);

  // Mid joystick push (~60% -> ~2.7 m/s): pure relaxed walk, stronger stride
  computeLocomotionGaitInPlace(2.7, g);
  assert.ok(g.movingRatio > 0.6 && g.movingRatio < 0.75);
  assert.equal(g.runBlend, 0);

  // Full stick without sprint (~4.5 m/s): full stride smoothly blending slightly toward jog
  computeLocomotionGaitInPlace(4.5, g);
  assert.equal(g.movingRatio, 1);
  assert.ok(g.runBlend > 0.15 && g.runBlend < 0.45, `expected smooth walk->jog blend at 4.5 m/s, got ${g.runBlend}`);

  // Accelerating into sprint (~5.4 m/s): mid blend
  computeLocomotionGaitInPlace(5.4, g);
  assert.ok(g.runBlend > 0.5 && g.runBlend < 0.85);

  // Full sprint (~7.8 m/s): 100% running cycle
  computeLocomotionGaitInPlace(7.8, g);
  assert.equal(g.movingRatio, 1);
  assert.equal(g.runBlend, 1);
});
