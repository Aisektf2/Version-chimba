import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildRemodeledCharacterParts,
  buildRemodeledDriverSilhouette,
  getCharacterSharedAssets,
  CHAR_HEAD_PIVOT_Y,
  CHAR_HIP_Y,
  CHAR_HIP_Z,
  CHAR_LOWER_ARM_LEN,
  CHAR_SHIN_LEN,
  CHAR_SHOULDER_Y,
  CHAR_SHOULDER_Z,
  CHAR_SOLE_OFFSET,
  CHAR_THIGH_LEN,
  CHAR_UPPER_ARM_LEN,
} from './characterModel3d';
import {
  RIG_HIP_LOCAL_Y,
  RIG_LOWER_ARM_LEN,
  RIG_SHOULDER_LOCAL_Y,
  RIG_SHOULDER_LOCAL_Z,
  RIG_UPPER_ARM_LEN,
} from '../game/characterArrestPose';
import {
  FOOT_IK_HIP_HALF_Z,
  FOOT_IK_HIP_Y,
  FOOT_IK_SHIN_LEN,
  FOOT_IK_SOLE_OFFSET,
  FOOT_IK_THIGH_LEN,
} from '../game/proceduralFootIK';

function bboxOf(geo: THREE.BufferGeometry): THREE.Box3 {
  geo.computeBoundingBox();
  return geo.boundingBox!.clone();
}

test('character pivot constants match arrest IK and procedural foot IK contracts exactly', () => {
  assert.equal(CHAR_HIP_Y, RIG_HIP_LOCAL_Y);
  assert.equal(CHAR_HIP_Y, FOOT_IK_HIP_Y);
  assert.equal(CHAR_HIP_Z, FOOT_IK_HIP_HALF_Z);
  assert.equal(CHAR_THIGH_LEN, FOOT_IK_THIGH_LEN);
  assert.equal(CHAR_SHIN_LEN, FOOT_IK_SHIN_LEN);
  assert.equal(CHAR_SOLE_OFFSET, FOOT_IK_SOLE_OFFSET);
  assert.equal(CHAR_SHOULDER_Y, RIG_SHOULDER_LOCAL_Y);
  assert.equal(CHAR_SHOULDER_Z, RIG_SHOULDER_LOCAL_Z);
  assert.equal(CHAR_UPPER_ARM_LEN, RIG_UPPER_ARM_LEN);
  assert.equal(CHAR_LOWER_ARM_LEN, RIG_LOWER_ARM_LEN);
});

test('neck bridges torso collar to head skull with zero vertical gap', () => {
  const a = getCharacterSharedAssets();
  const torsoBox = bboxOf(a.torsoShirtGeo);
  const neckStubBox = bboxOf(a.torsoNeckStubGeo);
  const headSkinBox = bboxOf(a.headSkinGeo);

  // Convert headSkin local box to bodyPivot space via CHAR_HEAD_PIVOT_Y
  const headMinWorldY = headSkinBox.min.y + CHAR_HEAD_PIVOT_Y;
  const headMaxWorldY = headSkinBox.max.y + CHAR_HEAD_PIVOT_Y;

  assert.ok(
    neckStubBox.min.y < torsoBox.max.y,
    `neck stub min (${neckStubBox.min.y}) must embed inside torso (${torsoBox.max.y})`
  );
  assert.ok(
    headMinWorldY < neckStubBox.max.y,
    `head neck bottom (${headMinWorldY}) must overlap neck stub top (${neckStubBox.max.y})`
  );
  assert.ok(
    headMinWorldY < torsoBox.max.y,
    `head neck bottom (${headMinWorldY}) must reach inside torso collar (${torsoBox.max.y})`
  );
  assert.ok(
    headMaxWorldY >= 1.56 && headMaxWorldY <= 1.66,
    `head crown height (${headMaxWorldY}) must match character clearance envelope`
  );
});

test('torso shoulder yoke and pelvis overlap arm and leg sockets seamlessly', () => {
  const a = getCharacterSharedAssets();
  const torsoBox = bboxOf(a.torsoShirtGeo);
  const pelvisBox = bboxOf(a.torsoPelvisGeo);
  const sleeveLBox = bboxOf(a.upperArmSleeveLGeo);
  const sleeveRBox = bboxOf(a.upperArmSleeveRGeo);
  const thighBox = bboxOf(a.thighGeo);
  const shinBox = bboxOf(a.shinPantsGeo);
  const soleBox = bboxOf(a.shoeSoleGeo);

  // Shoulder overlap along Z
  assert.ok(
    torsoBox.max.z >= CHAR_SHOULDER_Z + sleeveRBox.min.z + 0.02,
    'torso shoulder yoke must overlap right shoulder cap'
  );
  assert.ok(
    torsoBox.min.z <= -CHAR_SHOULDER_Z + sleeveLBox.max.z - 0.02,
    'torso shoulder yoke must overlap left shoulder cap'
  );

  // Pelvis bridges torso waist down past hip sockets
  assert.ok(pelvisBox.max.y >= torsoBox.min.y, 'pelvis must overlap bottom of shirt hem');
  assert.ok(pelvisBox.min.y <= CHAR_HIP_Y - 0.06, 'pelvis must enclose hip ball socket');

  // Thigh overlaps knee cap cleanly & sole sits flush at world y = 0
  assert.ok(thighBox.max.y >= 0.05, 'thigh hip ball must rise above hip pivot');
  assert.ok(thighBox.min.y <= -CHAR_THIGH_LEN - 0.05, 'thigh must reach knee ball center');
  assert.ok(shinBox.max.y >= 0.05, 'shin knee ball must overlap thigh bottom');

  const standingSoleBottomY = CHAR_HIP_Y - CHAR_THIGH_LEN + soleBox.min.y;
  assert.ok(
    Math.abs(standingSoleBottomY) < 0.004,
    `standing shoe sole bottom (${standingSoleBottomY.toFixed(4)}) must sit flush at y=0`
  );
});

test('arm elbow caps overlap continuously, mirror symmetrically, and hands center near weapon mount', () => {
  const a = getCharacterSharedAssets();
  const upperSkinLBox = bboxOf(a.upperArmSkinLGeo);
  const upperSkinRBox = bboxOf(a.upperArmSkinRGeo);
  const upperPolSkinLBox = bboxOf(a.upperArmPoliceSkinLGeo);
  const upperPolSkinRBox = bboxOf(a.upperArmPoliceSkinRGeo);
  const forearmLBox = bboxOf(a.forearmHandLGeo);
  const forearmRBox = bboxOf(a.forearmHandRGeo);

  assert.ok(upperSkinLBox.min.y <= -CHAR_UPPER_ARM_LEN - 0.04, 'civilian left upper arm covers elbow ball');
  assert.ok(upperSkinRBox.min.y <= -CHAR_UPPER_ARM_LEN - 0.04, 'civilian right upper arm covers elbow ball');
  assert.ok(upperPolSkinLBox.min.y <= -CHAR_UPPER_ARM_LEN - 0.04, 'police left upper arm covers elbow ball');
  assert.ok(upperPolSkinRBox.min.y <= -CHAR_UPPER_ARM_LEN - 0.04, 'police right upper arm covers elbow ball');
  assert.ok(forearmLBox.max.y >= 0.04, 'left forearm covers elbow ball');
  assert.ok(forearmRBox.max.y >= 0.04, 'right forearm covers elbow ball');
  assert.ok(
    forearmRBox.min.y <= -CHAR_LOWER_ARM_LEN - 0.04,
    'right hand extends cleanly past wrist pivot for weapon grips'
  );

  // Exact mirror symmetry between left and right arms across all sub-parts
  for (const isPolice of [false, true]) {
    const root = new THREE.Group();
    const parts = buildRemodeledCharacterParts({
      root,
      shirtColor: '#10b981',
      hairColor: '#111827',
      isPlayer: false,
      isPolice,
      castShadow: false,
    });
    root.updateMatrixWorld(true);
    for (let i = 0; i < 3; i++) {
      const bL = new THREE.Box3().setFromObject(parts.armL.children[i]);
      const bR = new THREE.Box3().setFromObject(parts.armR.children[i]);
      assert.ok(
        Math.abs(bL.min.z + bR.max.z) < 0.002 && Math.abs(bL.max.z + bR.min.z) < 0.002,
        `arm child ${i} (isPolice=${isPolice}) must be mirror-symmetric: L=[${bL.min.z.toFixed(3)},${bL.max.z.toFixed(3)}] R=[${bR.min.z.toFixed(3)},${bR.max.z.toFixed(3)}]`
      );
    }
  }
});

test('remodeled player, civilian, police, and driver rigs build cleanly with exact pivots', () => {
  for (const cfg of [
    { isPlayer: true, isPolice: false, shirtColor: '#10b981', hairColor: '#111827' },
    { isPlayer: false, isPolice: false, shirtColor: '#2563eb', hairColor: '#451a03' },
    { isPlayer: false, isPolice: true, shirtColor: '#15803d', hairColor: '#111827' },
  ]) {
    const root = new THREE.Group();
    const parts = buildRemodeledCharacterParts({
      root,
      shirtColor: cfg.shirtColor,
      hairColor: cfg.hairColor,
      isPlayer: cfg.isPlayer,
      isPolice: cfg.isPolice,
      castShadow: false,
    });

    assert.equal(parts.legL.position.y, CHAR_HIP_Y);
    assert.equal(parts.legL.position.z, -CHAR_HIP_Z);
    assert.equal(parts.legR.position.y, CHAR_HIP_Y);
    assert.equal(parts.legR.position.z, CHAR_HIP_Z);
    assert.equal(parts.kneeL.position.y, -CHAR_THIGH_LEN);
    assert.equal(parts.kneeR.position.y, -CHAR_THIGH_LEN);
    assert.equal(parts.armL.position.y, CHAR_SHOULDER_Y);
    assert.equal(parts.armL.position.z, -CHAR_SHOULDER_Z);
    assert.equal(parts.armR.position.y, CHAR_SHOULDER_Y);
    assert.equal(parts.armR.position.z, CHAR_SHOULDER_Z);
    assert.equal(parts.armL.rotation.order, 'YXZ');
    assert.equal(parts.armR.rotation.order, 'YXZ');
    assert.equal(parts.elbowL.position.y, -CHAR_UPPER_ARM_LEN);
    assert.equal(parts.elbowR.position.y, -CHAR_UPPER_ARM_LEN);
    assert.equal(parts.headPivot.position.y, CHAR_HEAD_PIVOT_Y);
    assert.equal(parts.headPivot.rotation.order, 'YXZ');
    assert.equal(Boolean(parts.hairMesh), !cfg.isPolice);
    assert.ok(parts.lod1Group.children.length >= 4, 'LOD1 has continuous torso/pants/neck+head/top');
  }

  const civDriver = buildRemodeledDriverSilhouette(false);
  const copDriver = buildRemodeledDriverSilhouette(true);
  assert.ok(civDriver.children.length >= 4, 'civilian driver has torso+arms, skin+neck+head, face, hair');
  assert.ok(copDriver.children.length >= 7, 'police driver adds vest, reflective trim, cap, visor');
});

test('LOD1 distant character has zero gap between torso, neck+head, and pants', () => {
  const a = getCharacterSharedAssets();
  const shirtBox = bboxOf(a.lod1ShirtGeo);
  const pantsBox = bboxOf(a.lod1PantsGeo);
  const headNeckBox = bboxOf(a.lod1HeadNeckGeo);

  assert.ok(headNeckBox.min.y < shirtBox.max.y, 'LOD1 neck connects directly into torso');
  assert.ok(pantsBox.max.y > shirtBox.min.y, 'LOD1 pelvis connects directly into torso');
  assert.ok(Math.abs(pantsBox.min.y) < 0.005, 'LOD1 shoes sit flush at y=0');
});
