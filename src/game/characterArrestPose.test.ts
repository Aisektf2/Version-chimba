import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  computeFootArrestPoseInPlace,
  computeSeatedBodyPosY,
  computeVehicleArrestPoseInPlace,
  computeVehiclePulloutSeatOffsetZ,
  createCharacterArrestPoseScratch,
  createTwoBoneArmIkScratch,
  RIG_HIP_LOCAL_Y,
  RIG_LOWER_ARM_LEN,
  RIG_SHOULDER_LOCAL_Y,
  RIG_SHOULDER_LOCAL_Z,
  RIG_UPPER_ARM_LEN,
  solveTwoBoneArmIkInPlace,
} from './characterArrestPose.ts';
import { latToZ, lngToX, metersXZToLatLng } from './geo.ts';
import {
  ARREST_QTE_DURATION_SEC,
  getVehicleArrestOfficerCoords,
  registerArrestQtePress,
  startPoliceArrestSequence,
  stepPoliceArrestSequence,
} from './policeArrest.ts';
import { resolveArrestQtePrompt } from './arrestQtePrompt.ts';
import { createInitialPedestrians, createInitialPlayer, createInitialVehicles } from './worldInit.ts';

function angleDiff(a: number, b: number): number {
  let d = ((a - b + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

test('foot arrest approach_grab & subdue match video: face-to-face forward brace, bent arms gripping, zero side wobble', () => {
  const playerPose = createCharacterArrestPoseScratch();
  const officerPose = createCharacterArrestPoseScratch();

  // Video 0:01: approach_grab
  computeFootArrestPoseInPlace('player', 'approach_grab', 0.9, playerPose, 0);
  computeFootArrestPoseInPlace('officer', 'approach_grab', 0.9, officerPose, 0);
  assert.ok(officerPose.bodyRotZ < -0.12, 'officer should lean forward lunging for shoulders');
  assert.ok(officerPose.armLRotZ > 1.0 && officerPose.armRRotZ > 1.0, 'officer reaches both arms forward');
  assert.ok(playerPose.bodyPosY < -0.05 && playerPose.bodyRotZ < -0.12, 'player drops low bracing forward');
  assert.ok(playerPose.armLRotZ > 0.7 && playerPose.elbowLRotZ > 0.8, 'player brings bent arms up in front of chest');

  // Video 0:02-0:03: subdue grapple responds to QTE progress
  const lowQte = createCharacterArrestPoseScratch();
  const highQte = createCharacterArrestPoseScratch();
  computeFootArrestPoseInPlace('player', 'subdue', 0.4, lowQte, 0.0);
  computeFootArrestPoseInPlace('player', 'subdue', 0.4, highQte, 0.85);
  assert.equal(lowQte.bodyRotX, 0, 'zero side-to-side torso wobble');
  assert.equal(lowQte.headRotX, 0, 'zero side-to-side head wobble');
  assert.ok(lowQte.bodyRotZ < -0.28, 'player leans firmly forward in wide grapple');
  assert.ok(lowQte.armLRotZ > 0.9 && lowQte.armRRotZ > 0.9, 'player arms stay forward grappling officer (never behind back)');
  assert.ok(lowQte.elbowLRotZ > 0.5 && lowQte.kneeLRotZ < -0.35, 'elbows and knees bent properly');
  assert.ok(highQte.bodyPosX > lowQte.bodyPosX, 'higher QTE mash pushes player forward against officer');
  assert.ok(highQte.armLRotZ > lowQte.armLRotZ, 'higher QTE mash extends push arms further');
});

test('foot arrest shove_escape matches video 0:03-0:05: coiled wind-up, explosive two-hand lunge, wide-arm officer recoil, upright recovery', () => {
  const windup = createCharacterArrestPoseScratch();
  const shove = createCharacterArrestPoseScratch();
  const recover = createCharacterArrestPoseScratch();
  const copRecoil = createCharacterArrestPoseScratch();

  computeFootArrestPoseInPlace('player', 'shove_escape', 0.18, windup);
  computeFootArrestPoseInPlace('player', 'shove_escape', 0.48, shove);
  computeFootArrestPoseInPlace('player', 'shove_escape', 0.98, recover);
  computeFootArrestPoseInPlace('officer', 'shove_escape', 0.65, copRecoil);

  // Beat 1: coiled wind-up
  assert.ok(windup.elbowLRotZ > 1.1 && windup.elbowRRotZ > 1.1, 'wind-up bends elbows tight to chest');
  assert.ok(windup.bodyPosX < 0, 'wind-up coils hips slightly back');

  // Beat 2: explosive two-hand forward lunge shove
  assert.ok(shove.bodyPosX > 0.12, `shove should lunge forward, got ${shove.bodyPosX}`);
  assert.ok(shove.bodyRotZ < -0.35, `shove torso must lean FORWARD (-Z), got ${shove.bodyRotZ}`);
  assert.ok(shove.armLRotZ > 1.4 && shove.armRRotZ > 1.4, 'both arms thrust forward fully');
  assert.ok(shove.elbowLRotZ < 0.2 && shove.elbowRRotZ < 0.2, 'both elbows extend straight on chest shove');
  assert.ok(shove.legLRotZ > 0.35 && shove.legRRotZ < -0.35, 'split lunge stance drives off back foot');

  // Officer blasts backward with wide-flung arms
  assert.ok(copRecoil.bodyPosX < -0.1, `officer must recoil backward, got ${copRecoil.bodyPosX}`);
  assert.ok(copRecoil.bodyRotZ > 0.45, `officer torso must snap BACKWARD (+Z), got ${copRecoil.bodyRotZ}`);
  assert.ok(copRecoil.armLRotX < -0.7 && copRecoil.armRRotX > 0.7, 'officer arms fling wide sideways on shove');

  // Beat 3: smooth upright recovery ready to move
  assert.ok(Math.abs(recover.bodyPosX) < 0.03 && Math.abs(recover.armLRotZ) < 0.15, 'player recovers cleanly to standing');
});

test('stepPoliceArrestSequence positions foot_subdue face-to-face and launches officer straight backward on QTE win', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  player.vehicleId = null;
  player.speed = 0;
  player.heading = Math.PI; // Facing AWAY from the officer initially
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const cop = peds.find((p) => p.role === 'police')!;
  cop.hp = 130;
  cop.state = 'combat';
  const copLL = metersXZToLatLng(px + 1.5, pz);
  cop.lat = copLL.lat;
  cop.lng = copLL.lng;

  const seq = startPoliceArrestSequence(player, null, cop);
  // Advance past grabDur into active subdue clinch
  for (let i = 0; i < 12; i++) {
    stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
  }
  assert.equal(seq.phase, 'subdue');

  const cx = lngToX(cop.lng);
  const cz = latToZ(cop.lat);
  const dist = Math.hypot(cx - px, cz - pz);
  assert.ok(dist > 0.80 && dist < 1.05, `clinch distance should be ~0.92m, got ${dist}`);
  assert.ok(Math.abs(angleDiff(player.heading, 0)) < 0.05, 'player should face directly toward officer');
  assert.ok(Math.abs(angleDiff(cop.heading, Math.PI)) < 0.05, 'officer should face directly toward player');

  // Win QTE (~8 rapid presses) -> shove launches officer straight away (+X)
  for (let k = 0; k < 6; k++) registerArrestQtePress(seq);
  assert.notEqual(seq.phase, 'shove_escape', '6 presses should not yet break free');
  for (let k = 0; k < 3; k++) registerArrestQtePress(seq);
  assert.equal(seq.phase, 'shove_escape');
  for (let i = 0; i < 12; i++) {
    stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
  }
  assert.ok(seq.shoveRagdollFired, 'chest shove should launch officer into ragdoll');
  assert.ok(seq.shoveDirX > 0.95, `shove should push straight away from player, got dirX=${seq.shoveDirX}`);
});

test('foot_subdue handcuff smoothly turns player away and positions officer behind back when QTE fails', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  player.vehicleId = null;
  player.speed = 0;
  player.heading = 0;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const cop = peds.find((p) => p.role === 'police')!;
  const copLL = metersXZToLatLng(px + 1.4, pz);
  cop.lat = copLL.lat;
  cop.lng = copLL.lng;

  const seq = startPoliceArrestSequence(player, null, cop);
  // Let QTE time out cleanly into handcuff
  const steps = Math.ceil((ARREST_QTE_DURATION_SEC + 0.6) / 0.05);
  for (let i = 0; i < steps; i++) {
    stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
  }
  assert.equal(seq.phase, 'handcuff');
  assert.ok(Math.abs(angleDiff(player.heading, Math.PI)) < 0.1, 'player turns away from officer for rear cuffing');
  assert.ok(Math.abs(angleDiff(cop.heading, Math.PI)) < 0.1, 'officer faces suspect back while cuffing');
  const cx = lngToX(cop.lng);
  assert.ok(cx > px + 0.5 && cx < px + 0.75, `officer should stand ~0.62m behind suspect, got dx=${cx - px}`);
});

test('vehicle_pullout arrest keeps driver at exact driving height, reaches out left door, and flings officer arms wide', () => {
  const driverOpen = createCharacterArrestPoseScratch();
  const copOpen = createCharacterArrestPoseScratch();
  computeVehicleArrestPoseInPlace('player', 'open_door', 0.9, driverOpen, 0, 'sedan');
  computeVehicleArrestPoseInPlace('officer', 'open_door', 0.9, copOpen, 0, 'sedan');

  assert.ok(copOpen.bodyRotZ < -0.18, `officer should bend forward over doorway, got ${copOpen.bodyRotZ}`);
  assert.ok(copOpen.elbowLRotZ > 0.2 && copOpen.elbowRRotZ > 0.2, 'officer elbows bend forward naturally');
  assert.ok(driverOpen.bodyRotY > 0.3, 'seated driver twists left (+Y) toward open door');
  assert.ok(driverOpen.bodyPosY < -0.55, 'driver remains seated during open_door');
  assert.ok(driverOpen.elbowLRotZ > 0.7, 'driver raises left forearm defensively');

  // pull_out keeps driver SEATED at exact driving pelvis height (never sinks to ground/floor!)
  const pullLow = createCharacterArrestPoseScratch();
  const pullHigh = createCharacterArrestPoseScratch();
  const copPull = createCharacterArrestPoseScratch();
  computeVehicleArrestPoseInPlace('player', 'pull_out', 0.5, pullLow, 0.0, 'sedan');
  computeVehicleArrestPoseInPlace('player', 'pull_out', 0.5, pullHigh, 0.9, 'sedan');
  computeVehicleArrestPoseInPlace('officer', 'pull_out', 0.5, copPull, 0.4, 'sedan');
  assert.ok(pullLow.bodyPosY < -0.50, `driver must stay seated during pull_out, got ${pullLow.bodyPosY}`);
  assert.ok(pullLow.bodyRotZ < -0.12, 'driver leans forward bracing against tug');
  assert.ok(pullHigh.armLRotZ > pullLow.armLRotZ, 'QTE progress drives stronger arm push');
  assert.ok(copPull.elbowLRotZ > 0.3 && copPull.elbowRRotZ > 0.3, 'officer elbows stay bent forward pulling');

  // shove_escape coils, blasts left arm OUT left doorway (-Z via YXZ armLRotY > 0), and returns to wheel
  const windup = createCharacterArrestPoseScratch();
  const shove = createCharacterArrestPoseScratch();
  const settle = createCharacterArrestPoseScratch();
  const copRecoil = createCharacterArrestPoseScratch();
  computeVehicleArrestPoseInPlace('player', 'shove_escape', 0.18, windup, 1, 'sedan');
  computeVehicleArrestPoseInPlace('player', 'shove_escape', 0.48, shove, 1, 'sedan');
  computeVehicleArrestPoseInPlace('player', 'shove_escape', 0.98, settle, 1, 'sedan');
  computeVehicleArrestPoseInPlace('officer', 'shove_escape', 0.65, copRecoil, 1, 'sedan');

  assert.ok(windup.elbowLRotZ > 1.1, 'driver coils left elbow tight before shove');
  assert.ok(shove.bodyRotY > 0.8, 'driver twists hard left (+Y) toward doorway on shove');
  assert.ok(shove.bodyRotX < -0.12, 'driver leans out left (-Z) toward doorway');
  assert.ok(shove.armLRotY > 0.5 && shove.armLRotZ > 1.3, 'left arm aims straight out left door (-Z)');
  assert.ok(shove.elbowLRotZ < 0.25, 'left elbow extends straight into officer chest');
  assert.ok(copRecoil.bodyRotZ > 0.45, 'officer snaps BACKWARD (+Z) on doorway shove');
  assert.ok(copRecoil.armLRotY > 0.7 && copRecoil.armRRotY < -0.7, 'officer arms fling truly wide sideways outward');
  assert.ok(Math.abs(settle.bodyRotY) < 0.05 && Math.abs(settle.armLRotZ - 1.05) < 0.1, 'driver settles upright with hands back on wheel');
});

test('seated pelvis height stays locked to exact driving height across all vehicle kinds and arrest phases', () => {
  const kinds = ['sedan', 'taxi', 'police', 'suv', 'chiva', 'moto'] as const;
  const phases = ['open_door', 'pull_out', 'shove_escape'] as const;
  const pose = createCharacterArrestPoseScratch();
  const hipVec = new THREE.Vector3(0, RIG_HIP_LOCAL_Y, 0);

  for (const kind of kinds) {
    const isMoto = kind === 'moto';
    const driveBodyY = isMoto ? -0.56 : -0.62;
    const driveRotZ = isMoto ? -0.26 : 0.06;
    const drivePelvisY = driveBodyY + RIG_HIP_LOCAL_Y * Math.cos(driveRotZ);

    for (const phase of phases) {
      for (const t of [0, 0.22, 0.48, 0.75, 1.0]) {
        computeVehicleArrestPoseInPlace('player', phase, t, pose, 0.5, kind);
        const e = new THREE.Euler(pose.bodyRotX, pose.bodyRotY, pose.bodyRotZ, 'XYZ');
        const worldHip = hipVec.clone().applyEuler(e);
        const pelvisY = pose.bodyPosY + worldHip.y;
        assert.ok(
          Math.abs(pelvisY - drivePelvisY) < 0.002,
          `Pelvis drifted on ${kind} ${phase}@${t}: got ${pelvisY.toFixed(4)}, expected ${drivePelvisY.toFixed(4)}`
        );
        // Verify helper matches directly
        assert.ok(
          Math.abs(computeSeatedBodyPosY(pose.bodyRotX, pose.bodyRotY, pose.bodyRotZ, kind) - pose.bodyPosY) < 1e-6
        );
      }
    }
  }
  assert.equal(computeVehiclePulloutSeatOffsetZ('open_door', 0.5, 0, 'sedan'), 0);
  assert.ok(computeVehiclePulloutSeatOffsetZ('pull_out', 0.5, 0, 'sedan') < -0.02);
});

test('analytical 2-bone arm IK solver places hand accurately onto reachable 3D targets', () => {
  const ik = createTwoBoneArmIkScratch();
  const shoulder = new THREE.Vector3(0, RIG_SHOULDER_LOCAL_Y, -RIG_SHOULDER_LOCAL_Z);
  const targets = [
    new THREE.Vector3(0.32, 1.06, -0.45), // forward & outward left reach
    new THREE.Vector3(0.38, 1.18, -0.29), // straight forward chest shove
    new THREE.Vector3(0.24, 1.00, -0.18), // cross-body grab
    new THREE.Vector3(0.18, 1.32, -0.52), // upward reach into taller SUV/chiva doorway
  ];

  for (const target of targets) {
    solveTwoBoneArmIkInPlace(
      shoulder.x,
      shoulder.y,
      shoulder.z,
      target.x,
      target.y,
      target.z,
      RIG_UPPER_ARM_LEN,
      RIG_LOWER_ARM_LEN,
      ik
    );
    const armQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(ik.armRotX, ik.armRotY, ik.armRotZ, 'YXZ')
    );
    const elbowLocal = new THREE.Vector3(0, -RIG_UPPER_ARM_LEN, 0).applyQuaternion(armQuat);
    const forearmQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0, ik.elbowRotY, ik.elbowRotZ, 'XYZ')
    );
    const handFromElbow = new THREE.Vector3(0, -RIG_LOWER_ARM_LEN, 0)
      .applyQuaternion(forearmQuat)
      .applyQuaternion(armQuat);
    const hand = shoulder.clone().add(elbowLocal).add(handFromElbow);
    const err = hand.distanceTo(target);
    assert.ok(
      err < 0.008,
      `IK hand error ${err.toFixed(4)}m too large for target ${target.toArray().join(',')}`
    );
  }

  // Out-of-range target stays finite & clamps cleanly without NaN
  solveTwoBoneArmIkInPlace(0, RIG_SHOULDER_LOCAL_Y, -RIG_SHOULDER_LOCAL_Z, 2.5, 2.5, -2.5, RIG_UPPER_ARM_LEN, RIG_LOWER_ARM_LEN, ik);
  assert.ok(Number.isFinite(ik.armRotY) && Number.isFinite(ik.armRotZ) && Number.isFinite(ik.elbowRotZ));
});

test('officer doorway arrest coords keep hands within contact reach across all vehicle kinds', () => {
  const vehicles = createInitialVehicles();
  const seenKinds = new Set<string>();
  for (const veh of vehicles) {
    if (seenKinds.has(veh.kind)) continue;
    seenKinds.add(veh.kind);
    const coords = getVehicleArrestOfficerCoords(veh);
    const seatLat = veh.kind === 'moto' ? 0 : veh.kind === 'chiva' ? 0.58 : veh.kind === 'suv' ? 0.38 : 0.36;
    const distFromSeatToCop = coords.gripLat - seatLat;
    assert.ok(
      distFromSeatToCop >= 0.72 && distFromSeatToCop <= 0.98,
      `Officer should stand in tight contact range on ${veh.kind}, got seat->cop=${distFromSeatToCop.toFixed(2)}m`
    );
    assert.ok(coords.pullLat > coords.gripLat && coords.pullLat - coords.gripLat <= 0.20);
  }
});

test('resolveArrestQtePrompt selects correct icon for PlayStation, Xbox, Switch, generic, mouse, and keyboard', () => {
  const ps = resolveArrestQtePrompt('gamepad', true, 'playstation', 'mouse');
  assert.equal(ps.iconId, 'ps_square');
  assert.equal(ps.device, 'playstation');
  assert.ok(ps.actionLabel.includes('□'));

  const xbox = resolveArrestQtePrompt('gamepad', true, 'xbox', 'keyboard');
  assert.equal(xbox.iconId, 'xbox_x');
  assert.equal(xbox.device, 'xbox');
  assert.ok(xbox.actionLabel.includes('X'));

  const sw = resolveArrestQtePrompt('gamepad', true, 'switch', 'mouse');
  assert.equal(sw.iconId, 'switch_y');
  assert.equal(sw.device, 'switch');
  assert.ok(sw.actionLabel.includes('Y'));

  const gen = resolveArrestQtePrompt('gamepad', true, 'generic', 'mouse');
  assert.equal(gen.iconId, 'generic_x');

  // Even when a controller is plugged in or keyboard was last pressed, KBM always shows Left Mouse Click
  const mouse = resolveArrestQtePrompt('kbm', true, 'playstation', 'mouse');
  assert.equal(mouse.iconId, 'mouse_left');
  assert.equal(mouse.device, 'mouse');
  assert.ok(mouse.actionLabel.includes('CLIC'));

  const kb = resolveArrestQtePrompt('kbm', true, 'xbox', 'keyboard');
  assert.equal(kb.iconId, 'mouse_left');
  assert.equal(kb.device, 'mouse');
  assert.ok(kb.actionLabel.includes('CLIC'));
});
