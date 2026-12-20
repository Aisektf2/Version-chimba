import assert from 'node:assert/strict';
import test from 'node:test';
import {
  stepEuphoriaBody,
  triggerEuphoriaGunshotStagger,
} from './euphoriaPhysics';
import { CALDAS_URBAN_BOUNDS, lngToX, metersXZToLatLng } from './geo';
import type { Pedestrian } from './types';
import { applyWeaponShotImpact } from './weapons';
import { createInitialPlayer } from './worldInit';

function makeNpc(id: string, x: number, z: number, overrides: Partial<Pedestrian> = {}): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    role: 'citizen',
    state: 'walk',
    lat: ll.lat,
    lng: ll.lng,
    heading: Math.PI, // facing -X (toward shooter at x=0)
    speed: 1.4,
    shirtColor: '#e11d48',
    hairColor: '#111827',
    koTimer: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    hp: 160,
    maxHp: 160,
    walkPhase: 0,
    dialogueText: null,
    dialogueTimer: 0,
    ...overrides,
  };
}

const noWalls = (x: number, z: number) => ({ x, z, hit: false });

test('gunshot stagger applies opposite shoulder twist torque depending on hit side', () => {
  const leftHit = makeNpc('left', 10, 0);
  const rightHit = makeNpc('right', 10, 0);

  // Facing -X -> NPC's local right is -Z, local left is +Z
  const eLeft = triggerEuphoriaGunshotStagger(leftHit, 1, 0, -0.35, false, 0.9);
  const eRight = triggerEuphoriaGunshotStagger(rightHit, 1, 0, 0.35, false, 0.9);

  assert.equal(eLeft.phase, 'stumble');
  assert.equal(eRight.phase, 'stumble');
  assert.ok(
    Math.sign(eLeft.torsoTwistVel) !== Math.sign(eRight.torsoTwistVel),
    `expected opposite twist torque (left=${eLeft.torsoTwistVel}, right=${eRight.torsoTwistVel})`
  );
  // Head whips opposite torso snap on bullet impact
  assert.ok(
    Math.sign(eLeft.headPitchVel) !== Math.sign(eLeft.torsoPitchVel),
    `expected head whip opposite torso snap (head=${eLeft.headPitchVel}, torso=${eLeft.torsoPitchVel})`
  );
});

test('non-lethal rapid-fire shots keep NPC upright staggering, displace along bullet, then recover', () => {
  const npc = makeNpc('stagger', 10, 0, { hp: 200, maxHp: 200 });
  const startX = lngToX(npc.lng);

  // First non-lethal shot from -X toward +X
  triggerEuphoriaGunshotStagger(npc, 1, 0, 0.2, false, 0.95);
  assert.equal(npc.euphoria?.phase, 'stumble');

  // Step 0.18s then fire two more rapid follow-up shots
  for (let i = 0; i < 11; i++) {
    stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  triggerEuphoriaGunshotStagger(npc, 1, 0, -0.22, false, 0.95);
  for (let i = 0; i < 10; i++) {
    stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  triggerEuphoriaGunshotStagger(npc, 1, 0, 0.1, false, 0.95);

  // Still standing & staggering — NOT collapsed into tumble/airborne!
  assert.equal(npc.euphoria?.phase, 'stumble');
  assert.ok(
    (npc.euphoria?.stumbleInstability ?? 0) <= 0.91,
    `non-lethal stagger instability must stay below collapse threshold (got ${npc.euphoria?.stumbleInstability})`
  );
  const midX = lngToX(npc.lng);
  assert.ok(midX > startX + 0.35, `expected NPC pushed backward along +X bullet path (${startX} -> ${midX})`);

  // Step until full balance recovery
  let stillStumbling = true;
  for (let i = 0; i < 150 && stillStumbling; i++) {
    stillStumbling = stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  assert.equal(stillStumbling, false, 'NPC should recover balance smoothly after stagger ends');
  assert.equal(npc.euphoria?.phase, 'none');
  assert.ok(Math.abs(npc.speed - 1.4) < 0.05, `expected walkSpeed restored to ~1.4, got ${npc.speed}`);
});

test('applyWeaponShotImpact triggers Euphoria stumble on non-lethal hit and ragdoll on fatal hit', () => {
  const player = createInitialPlayer();
  const originLL = metersXZToLatLng(0, 0);
  player.lat = originLL.lat;
  player.lng = originLL.lng;

  const cop = makeNpc('cop-euph', 10, 0, { role: 'police', state: 'walk', hp: 140, maxHp: 140 });
  const hitLL = metersXZToLatLng(9.7, 0.25);
  const shotHit = {
    kind: 'ped' as const,
    distance: 9.7,
    x: 9.7,
    y: 1.1,
    z: 0.25,
    nx: -1,
    ny: 0,
    nz: 0,
    targetId: cop.id,
    isHeadshot: false,
  };
  assert.ok(Number.isFinite(hitLL.lat));

  // Shot 1 (non-lethal: 140 -> 92 HP) -> Euphoria standing stumble!
  const res1 = applyWeaponShotImpact(shotHit, 0, 0, player, [], [cop], () => 0.5, { isAimed: true });
  assert.equal(res1.pedKilled, false);
  assert.equal(cop.state, 'combat');
  assert.equal(cop.euphoria?.phase, 'stumble');
  assert.ok(!cop.ragdoll || cop.ragdoll.phase === 'none', 'non-lethal hit must stay in upright Euphoria stumble');

  // Lethal shot (headshot: 92 -> 0 HP) -> transitions to full 12-node 3D ragdoll!
  const res2 = applyWeaponShotImpact(
    { ...shotHit, isHeadshot: true },
    0,
    0,
    player,
    [],
    [cop],
    () => 0.5,
    { isAimed: true }
  );
  assert.equal(res2.pedKilled, true);
  assert.equal(cop.state, 'ko');
  assert.equal(cop.ragdoll?.phase, 'ragdoll');
});

test('classifyGunshotHitZone distinguishes head, shoulders, chest, abdomen, pelvis, and legs', async () => {
  const { classifyGunshotHitZone } = await import('./euphoriaPhysics');
  assert.equal(classifyGunshotHitZone(1.42, 0.0), 'head');
  assert.equal(classifyGunshotHitZone(1.12, -0.24), 'shoulder_l');
  assert.equal(classifyGunshotHitZone(1.12, 0.24), 'shoulder_r');
  assert.equal(classifyGunshotHitZone(1.10, 0.02), 'chest');
  assert.equal(classifyGunshotHitZone(0.84, 0.0), 'abdomen');
  assert.equal(classifyGunshotHitZone(0.62, 0.05), 'pelvis');
  assert.equal(classifyGunshotHitZone(0.32, -0.12), 'leg_l');
  assert.equal(classifyGunshotHitZone(0.32, 0.12), 'leg_r');
});

test('abdomen gunshot drives forward gut-crunch, crouch drop, and inward wound-clutching arms', () => {
  const npc = makeNpc('gut', 10, 0, { hp: 200, maxHp: 200 });
  triggerEuphoriaGunshotStagger(npc, 1, 0, 0.0, false, 0.95, 'abdomen');
  for (let i = 0; i < 20; i++) {
    stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  const e = npc.euphoria!;
  assert.equal(e.hitZone, 'abdomen');
  assert.ok(e.torsoPitch < -0.1, `expected forward gut hunch (torsoPitch < -0.1), got ${e.torsoPitch}`);
  assert.ok((e.crouchDip ?? 0) > 0.08, `expected crouch drop > 0.08m, got ${e.crouchDip}`);
  assert.ok((e.elbowLBend ?? 0) > 0.85, `expected left elbow bent inward clutching gut, got ${e.elbowLBend}`);
  assert.ok((e.elbowRBend ?? 0) > 0.85, `expected right elbow bent inward clutching gut, got ${e.elbowRBend}`);
  // Three.js right-hand rule: left arm inward = negative X roll, right arm inward = positive X roll
  assert.ok(e.armLRoll < 0, `expected left arm tucked inward (armLRoll < 0), got ${e.armLRoll}`);
  assert.ok(e.armRRoll > 0, `expected right arm tucked inward (armRRoll > 0), got ${e.armRRoll}`);
});

test('leg gunshot buckles struck knee sharply more than opposite leg', () => {
  const npc = makeNpc('leg', 10, 0, { hp: 200, maxHp: 200 });
  triggerEuphoriaGunshotStagger(npc, 1, 0, -0.14, false, 0.95, 'leg_l');
  for (let i = 0; i < 18; i++) {
    stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  const e = npc.euphoria!;
  assert.equal(e.hitZone, 'leg_l');
  assert.ok(
    (e.kneeLBend ?? 0) < (e.kneeRBend ?? 0) - 0.15,
    `expected struck left knee bent deeper than right (L=${e.kneeLBend}, R=${e.kneeRBend})`
  );
  assert.ok((e.crouchDip ?? 0) > 0.1, `expected pelvis drop on leg buckle, got ${e.crouchDip}`);
});

test('fatal hit during stagger blends seamlessly from Euphoria pose into active-muscle Verlet ragdoll', async () => {
  const { sampleEuphoriaWorldNodes } = await import('./euphoriaPhysics');
  const { stepRagdoll, RN_PELVIS } = await import('./ragdollPhysics');
  const player = createInitialPlayer();
  const originLL = metersXZToLatLng(0, 0);
  player.lat = originLL.lat;
  player.lng = originLL.lng;
  const npc = makeNpc('blend', 10, 0, { hp: 90, maxHp: 140 });

  // Non-lethal abdomen hit puts NPC into bent hunched clutching stagger
  applyWeaponShotImpact(
    { kind: 'ped', distance: 10, x: 10, y: 0.98, z: 0, nx: -1, ny: 0, nz: 0, targetId: npc.id, isHeadshot: false, hitZone: 'abdomen' },
    0, 0, player, [], [npc], () => 0.5, { isAimed: true }
  );
  for (let i = 0; i < 18; i++) {
    stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  const preNodes = new Float32Array(36);
  assert.equal(sampleEuphoriaWorldNodes(npc, preNodes), true);

  // Fatal chest shot transitions seamlessly into active-muscle Verlet ragdoll (varied mode, NO forced overhead flail!)
  const resFatal = applyWeaponShotImpact(
    { kind: 'ped', distance: 10, x: 10, y: 1.24, z: 0, nx: -1, ny: 0, nz: 0, targetId: npc.id, isHeadshot: false, hitZone: 'chest' },
    0, 0, player, [], [npc], () => 0.5, { isAimed: true }
  );
  assert.equal(resFatal.pedKilled, true);
  const r = npc.ragdoll!;
  assert.equal(r.phase, 'ragdoll');
  assert.notEqual(r.muscleMode, 'flail_back');
  assert.ok((r.muscleStrength ?? 0) > 0.35, `expected active muscle blending at collapse start, got ${r.muscleStrength}`);

  // Zero-snap handoff: initial ragdoll pelvis matches pre-transition Euphoria pelvis!
  const pelvisDrift = Math.hypot(
    r.pos[RN_PELVIS * 3] - preNodes[RN_PELVIS * 3],
    r.pos[RN_PELVIS * 3 + 1] - preNodes[RN_PELVIS * 3 + 1],
    r.pos[RN_PELVIS * 3 + 2] - preNodes[RN_PELVIS * 3 + 2]
  );
  assert.ok(pelvisDrift < 0.05, `expected zero-snap pelvis handoff (<0.05m), got ${pelvisDrift}`);

  // Step active ragdoll -> muscle strength decays smoothly & coordinates remain finite
  const startMuscle = r.muscleStrength!;
  for (let i = 0; i < 45; i++) {
    stepRagdoll(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, false);
  }
  assert.ok((r.muscleStrength ?? 0) < startMuscle * 0.5, 'expected muscle tone to decay smoothly into limp ragdoll');
  for (let i = 0; i < r.pos.length; i++) {
    assert.ok(Number.isFinite(r.pos[i]), `ragdoll node coord ${i} became non-finite`);
  }

  // Follow-up shot on fallen KO ragdoll wakes it and kicks it physically
  const pxBefore = r.pos[RN_PELVIS * 3];
  const follow = applyWeaponShotImpact(
    { kind: 'ped', distance: 10, x: r.pos[RN_PELVIS * 3], y: r.pos[RN_PELVIS * 3 + 1], z: r.pos[RN_PELVIS * 3 + 2], nx: -1, ny: 0, nz: 0, targetId: npc.id, isHeadshot: false, hitZone: 'pelvis' },
    0, 0, player, [], [npc], () => 0.5, { isAimed: true }
  );
  assert.equal(follow.hitPed?.id, npc.id);
  for (let i = 0; i < 12; i++) {
    stepRagdoll(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, false);
  }
  assert.ok(r.pos[RN_PELVIS * 3] > pxBefore + 0.05, 'expected bullet kick on fallen ragdoll to displace pelvis');
});

test('gunshot stagger keeps torso roll and twist tightly bounded (no 90-degree whole-body swing)', () => {
  const zones = ['chest', 'shoulder_l', 'shoulder_r', 'abdomen', 'leg_l', 'head'] as const;
  for (const zone of zones) {
    const npc = makeNpc(`bound-${zone}`, 10, 0, { hp: 200, maxHp: 200 });
    triggerEuphoriaGunshotStagger(npc, 1, 0, zone.endsWith('_l') ? -0.25 : 0.25, zone === 'head', 1.0, zone, () => 0.65);
    for (let i = 0; i < 45; i++) {
      stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
      const e = npc.euphoria!;
      assert.ok(Math.abs(e.torsoRoll) <= 0.22, `${zone}: torsoRoll exceeded bound (${e.torsoRoll})`);
      assert.ok(Math.abs(e.torsoTwist) <= 0.32, `${zone}: torsoTwist exceeded bound (${e.torsoTwist})`);
    }
  }
});

test('gunshot reactions vary arm posture and fatal ragdoll muscle modes instead of always raising arms', () => {
  const seeds = [0.05, 0.35, 0.62, 0.9];
  const armPitches: number[] = [];
  for (const s of seeds) {
    const npc = makeNpc(`var-${s}`, 10, 0, { hp: 200, maxHp: 200 });
    triggerEuphoriaGunshotStagger(npc, 1, 0, 0.05, false, 0.9, 'chest', () => s);
    for (let i = 0; i < 18; i++) {
      stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
    }
    const e = npc.euphoria!;
    assert.ok(e.armLPitch < 0.85 && e.armRPitch < 0.85, `arms should not fling high overhead (L=${e.armLPitch}, R=${e.armRPitch})`);
    armPitches.push(e.armLPitch + e.armRPitch);
  }
  const spread = Math.max(...armPitches) - Math.min(...armPitches);
  assert.ok(spread > 0.15, `expected noticeable arm variation across seeds, got spread=${spread}`);

  const player = createInitialPlayer();
  const originLL = metersXZToLatLng(0, 0);
  player.lat = originLL.lat;
  player.lng = originLL.lng;
  const modes = new Set<string>();
  for (const s of [0.1, 0.5, 0.75, 0.92]) {
    const npc = makeNpc(`fatal-${s}`, 10, 0, { hp: 20, maxHp: 100 });
    applyWeaponShotImpact(
      { kind: 'ped', distance: 10, x: 10, y: 1.24, z: 0, nx: -1, ny: 0, nz: 0, targetId: npc.id, isHeadshot: false, hitZone: 'chest' },
      0, 0, player, [], [npc], () => s, { isAimed: true }
    );
    modes.add(npc.ragdoll?.muscleMode ?? 'none');
  }
  assert.ok(modes.size >= 3, `expected at least 3 distinct fatal ragdoll muscle modes, got ${[...modes].join(', ')}`);
  assert.equal(modes.has('flail_back'), false, 'fatal chest shots should not force flail_back overhead pose');
});
