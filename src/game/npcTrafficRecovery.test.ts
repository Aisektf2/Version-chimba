import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALDAS_ROAD_NODES,
  CALDAS_URBAN_BOUNDS,
  getRightLaneOffsetForSegment,
  getRoadNodeById,
  getRoadSegmentBetween,
  haversineMeters,
  latToZ,
  lngToX,
  metersXZToLatLng,
} from './geo';
import { createInitialPlayer, createInitialVehicles } from './worldInit';
import { stepTrafficAI, stepVehiclePhysics } from './physics';
import { applyWeaponShotImpact } from './weapons';
import {
  computeDistanceToLaneCenter,
  computeNpcDrivingInputs,
  isNpcRecoveredOnLane,
  planNpcRoadRecoveryRoute,
  shouldTriggerNpcRoadRecovery,
} from './npcTrafficRecovery';
import { normalizeAngle } from './vehicleQueries';

function findLongStraightSegment(minLen = 40) {
  for (const n of CALDAS_ROAD_NODES) {
    for (const nbId of n.neighbors) {
      const nb = getRoadNodeById(nbId);
      if (nb && haversineMeters(n, nb) >= minLen) {
        const fx = lngToX(n.lng);
        const fz = latToZ(n.lat);
        const tx = lngToX(nb.lng);
        const tz = latToZ(nb.lat);
        const len = Math.hypot(tx - fx, tz - fz);
        const ux = (tx - fx) / len;
        const uz = (tz - fz) / len;
        const seg = getRoadSegmentBetween(n.id, nb.id);
        const laneOff = getRightLaneOffsetForSegment(seg);
        return {
          fromNode: n,
          toNode: nb,
          fx,
          fz,
          tx,
          tz,
          len,
          ux,
          uz,
          rightX: -uz,
          rightZ: ux,
          laneOff,
          heading: Math.atan2(uz, ux),
        };
      }
    }
  }
  throw new Error('No straight road segment found');
}

test('npcRecovery: trigger and recovered thresholds detect pushes, skids, spins, and off-lane drift', () => {
  assert.equal(shouldTriggerNpcRoadRecovery({ lateralSpeed: 0.2, yawVel: 0.1 }, 0.8, 0.1), false);
  assert.equal(
    shouldTriggerNpcRoadRecovery({ lateralSpeed: 0.2, yawVel: 0.1, aiNeedsRecoveryAfterStun: true }, 0.2, 0.05),
    true
  );
  assert.equal(shouldTriggerNpcRoadRecovery({ lateralSpeed: 2.3, yawVel: 0 }, 0.3, 0.05), true);
  assert.equal(shouldTriggerNpcRoadRecovery({ lateralSpeed: 0, yawVel: 0.9 }, 0.3, 0.05), true);
  assert.equal(shouldTriggerNpcRoadRecovery({ lateralSpeed: 0, yawVel: 0 }, 4.2, 0.05), true);
  assert.equal(shouldTriggerNpcRoadRecovery({ lateralSpeed: 0, yawVel: 0 }, 0.5, 1.4), true);

  assert.equal(isNpcRecoveredOnLane({ lateralSpeed: 0.2, yawVel: 0.1 }, 1.2, 0.2), true);
  assert.equal(isNpcRecoveredOnLane({ lateralSpeed: 1.8, yawVel: 0.1 }, 1.0, 0.2), false);
  assert.equal(isNpcRecoveredOnLane({ lateralSpeed: 0.2, yawVel: 0.8 }, 1.0, 0.2), false);
  assert.equal(isNpcRecoveredOnLane({ lateralSpeed: 0.2, yawVel: 0.1 }, 3.1, 0.2), false);
  assert.equal(isNpcRecoveredOnLane({ lateralSpeed: 0.2, yawVel: 0.1 }, 1.0, 0.8), false);
});

test('npcRecovery: computeNpcDrivingInputs brakes, holds on stops, lifts throttle while skidding, and reverses cleanly', () => {
  const stopFast = computeNpcDrivingInputs({
    headingDiffRad: 0.1,
    speed: 8,
    lateralSpeed: 0,
    yawVel: 0,
    desiredSpeed: 0,
    isMoto: false,
    isRecovering: false,
    reversing: false,
  });
  assert.ok(stopFast.throttle < -0.5, `Expected firm service braking, got ${stopFast.throttle}`);
  assert.equal(stopFast.handbrake, false);

  const holdStopped = computeNpcDrivingInputs({
    headingDiffRad: 0,
    speed: 0.05,
    lateralSpeed: 0,
    yawVel: 0,
    desiredSpeed: 0,
    isMoto: false,
    isRecovering: false,
    reversing: false,
  });
  assert.equal(holdStopped.throttle, 0);
  assert.equal(holdStopped.handbrake, true);

  const skidding = computeNpcDrivingInputs({
    headingDiffRad: 0.4,
    speed: 6,
    lateralSpeed: 3.5,
    yawVel: 0.2,
    desiredSpeed: 9,
    isMoto: false,
    isRecovering: true,
    reversing: false,
  });
  assert.equal(skidding.throttle, 0, 'Must lift throttle while skidding sideways during crash recovery');
  assert.ok(skidding.steer > 0);

  const rev = computeNpcDrivingInputs({
    headingDiffRad: 1.9,
    speed: 0,
    lateralSpeed: 0,
    yawVel: 0,
    desiredSpeed: 8,
    isMoto: false,
    isRecovering: true,
    reversing: true,
  });
  assert.ok(rev.throttle < 0);
  assert.ok(rev.steer < 0, 'Reverse steer must invert sign to turn nose toward target');
});

test('npcRecovery: planNpcRoadRecoveryRoute returns a valid road-node route when pushed off-road', () => {
  const seg = findLongStraightSegment(45);
  const midX = seg.fx + seg.ux * (seg.len * 0.5) + seg.rightX * 18;
  const midZ = seg.fz + seg.uz * (seg.len * 0.5) + seg.rightZ * 18;
  const ll = metersXZToLatLng(midX, midZ);

  const plan = planNpcRoadRecoveryRoute(
    {
      lat: ll.lat,
      lng: ll.lng,
      heading: seg.heading,
      aiPrevNodeId: seg.fromNode.id,
      aiTargetNodeId: seg.toNode.id,
    },
    midX,
    midZ
  );

  assert.ok(plan.routeIds.length >= 1, 'Expected at least one road node in recovery route');
  assert.ok(getRoadNodeById(plan.targetNodeId), 'Target node must exist in road graph');
});

test('npcRecovery: pushed NPC preserves momentum and yaw velocity instead of snapping back on tick 1', () => {
  const seg = findLongStraightSegment(55);
  const player = createInitialPlayer();
  player.lat = 6.08;
  player.lng = -75.65;
  const vehicles = createInitialVehicles();
  const npc = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police' && v.kind !== 'moto');
  assert.ok(npc);

  const startX = seg.fx + seg.ux * 22 + seg.rightX * seg.laneOff;
  const startZ = seg.fz + seg.uz * 22 + seg.rightZ * seg.laneOff;
  const ll = metersXZToLatLng(startX, startZ);

  npc.lat = ll.lat;
  npc.lng = ll.lng;
  npc.heading = seg.heading + 0.52;
  npc.speed = 9.0;
  npc.lateralSpeed = 4.2;
  npc.yawVel = 1.65;
  npc.aiPrevNodeId = seg.fromNode.id;
  npc.aiTargetNodeId = seg.toNode.id;

  const headingBefore = npc.heading;
  const latSpeedBefore = npc.lateralSpeed;
  const yawBefore = npc.yawVel ?? 0;

  stepTrafficAI([npc], player, 1.0, 0.05, 5.0);

  assert.equal(npc.aiRecovering, true, 'Sideways push must enter pathfinding recovery');
  assert.ok(
    Math.abs(normalizeAngle(npc.heading - headingBefore)) < 0.25,
    `Heading snapped too fast on tick 1: ${normalizeAngle(npc.heading - headingBefore)}`
  );
  assert.ok(
    Math.abs(npc.lateralSpeed) > latSpeedBefore * 0.45,
    `Lateral slip collapsed unrealistically on tick 1: ${npc.lateralSpeed}`
  );
  assert.ok(
    Math.abs(npc.yawVel ?? 0) > yawBefore * 0.3,
    `Yaw velocity collapsed unrealistically on tick 1: ${npc.yawVel}`
  );
});

test('npcRecovery: gentle off-lane push without stun triggers recovery and steers back onto lane via physics', () => {
  const seg = findLongStraightSegment(65);
  const player = createInitialPlayer();
  player.lat = 6.08;
  player.lng = -75.65;
  const vehicles = createInitialVehicles();
  const npc = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police' && v.kind !== 'moto');
  assert.ok(npc);

  // Shove car 4.6m off its right lane without setting impactStunTimer
  const startX = seg.fx + seg.ux * 18 + seg.rightX * (seg.laneOff + 4.6);
  const startZ = seg.fz + seg.uz * 18 + seg.rightZ * (seg.laneOff + 4.6);
  const ll = metersXZToLatLng(startX, startZ);

  npc.lat = ll.lat;
  npc.lng = ll.lng;
  npc.heading = seg.heading + 0.35;
  npc.speed = 6.5;
  npc.lateralSpeed = 0.2;
  npc.yawVel = 0;
  npc.impactStunTimer = 0;
  npc.aiPrevNodeId = seg.fromNode.id;
  npc.aiTargetNodeId = seg.toNode.id;

  const initialLaneDist = computeDistanceToLaneCenter(
    startX,
    startZ,
    seg.fromNode.id,
    seg.toNode.id
  ).distToLane;
  assert.ok(initialLaneDist > 4.0);

  let enteredRecovery = false;
  for (let i = 0; i < 80; i++) {
    stepTrafficAI([npc], player, 1.0, 0.05, 5.0);
    if (npc.aiRecovering) enteredRecovery = true;
  }

  assert.equal(enteredRecovery, true, 'Off-lane push without stun must trigger pathfinding recovery');
  const endLaneDist = computeDistanceToLaneCenter(
    lngToX(npc.lng),
    latToZ(npc.lat),
    npc.aiPrevNodeId,
    npc.aiTargetNodeId
  ).distToLane;
  assert.ok(
    endLaneDist < initialLaneDist - 1.5,
    `Expected NPC to steer significantly closer to lane: initial=${initialLaneDist.toFixed(2)}, end=${endLaneDist.toFixed(2)}`
  );
});

test('npcRecovery: stunned NPC car marks recovery after stun and resumes via pathfinding once stun ends', () => {
  const seg = findLongStraightSegment(55);
  const player = createInitialPlayer();
  player.lat = 6.08;
  player.lng = -75.65;
  const vehicles = createInitialVehicles();
  const npc = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police' && v.kind !== 'moto');
  assert.ok(npc);

  const startX = seg.fx + seg.ux * 24 + seg.rightX * seg.laneOff;
  const startZ = seg.fz + seg.uz * 24 + seg.rightZ * seg.laneOff;
  const ll = metersXZToLatLng(startX, startZ);

  npc.lat = ll.lat;
  npc.lng = ll.lng;
  npc.heading = seg.heading + 0.15;
  npc.speed = 8.0;
  npc.lateralSpeed = 0.5;
  npc.yawVel = 0.1;
  npc.impactStunTimer = 0.12;
  npc.aiPrevNodeId = seg.fromNode.id;
  npc.aiTargetNodeId = seg.toNode.id;

  // Tick while stunned
  stepTrafficAI([npc], player, 1.0, 0.05, 5.0);
  assert.equal(npc.aiNeedsRecoveryAfterStun, true);

  // Step until stun finishes and recovery engages
  let recoveredEntered = false;
  for (let i = 0; i < 6; i++) {
    stepTrafficAI([npc], player, 1.0, 0.05, 5.0);
    if (npc.aiRecovering) recoveredEntered = true;
  }
  assert.equal(recoveredEntered, true, 'NPC exiting impact stun must transition into road recovery');
});

test('npcRecovery: displaced off-road NPC facing away triggers pathfinding and reverse turn recovery', () => {
  const seg = findLongStraightSegment(65);
  const player = createInitialPlayer();
  player.lat = 6.08;
  player.lng = -75.65;
  const vehicles = createInitialVehicles();
  const npc = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police' && v.kind !== 'moto');
  assert.ok(npc);

  // Place car far off-lane and turned almost 180 degrees opposite the route goal
  const startX = seg.fx + seg.ux * 25 + seg.rightX * 14;
  const startZ = seg.fz + seg.uz * 25 + seg.rightZ * 14;
  const ll = metersXZToLatLng(startX, startZ);

  npc.lat = ll.lat;
  npc.lng = ll.lng;
  npc.heading = normalizeAngle(Math.atan2(seg.fz - startZ, seg.fx - startX) + Math.PI);
  npc.speed = 0;
  npc.lateralSpeed = 0;
  npc.yawVel = 0;
  npc.aiPrevNodeId = seg.fromNode.id;
  npc.aiTargetNodeId = seg.toNode.id;

  let enteredRecovery = false;
  let sawReverse = false;
  for (let i = 0; i < 40; i++) {
    stepTrafficAI([npc], player, 1.0, 0.05, 5.0);
    if (npc.aiRecovering) enteredRecovery = true;
    if ((npc.aiReverseTimer ?? 0) > 0 || npc.speed < -0.5) sawReverse = true;
  }

  assert.equal(enteredRecovery, true, 'Far off-road NPC must enter pathfinding recovery');
  assert.ok(npc.aiRecoveryRouteIds && npc.aiRecoveryRouteIds.length >= 1, 'NPC must hold a planned recovery route');
  assert.ok(sawReverse || Math.abs(npc.heading - seg.heading) < 1.8, 'NPC should either reverse turn or steer toward the road');
});

test('npcRecovery: spinning an NPC 180 degrees in a normal crash preserves its original road and travel direction', () => {
  const seg = findLongStraightSegment(65);
  const player = createInitialPlayer();
  player.lat = 6.08;
  player.lng = -75.65;
  const vehicles = createInitialVehicles();
  const npc = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police' && v.kind !== 'moto');
  assert.ok(npc);

  const midX = seg.fx + seg.ux * (seg.len * 0.45) + seg.rightX * seg.laneOff;
  const midZ = seg.fz + seg.uz * (seg.len * 0.45) + seg.rightZ * seg.laneOff;
  const ll = metersXZToLatLng(midX, midZ);

  npc.lat = ll.lat;
  npc.lng = ll.lng;
  // Spun straight backwards (180 degrees opposite original direction fromNode -> toNode)
  npc.heading = normalizeAngle(seg.heading + Math.PI);
  npc.speed = 3.2;
  npc.lateralSpeed = 2.4;
  npc.yawVel = 1.1;
  npc.aiPrevNodeId = seg.fromNode.id;
  npc.aiTargetNodeId = seg.toNode.id;
  npc.aiPanicTimer = 0;

  const plan = planNpcRoadRecoveryRoute(npc, midX, midZ);
  assert.equal(plan.prevNodeId, seg.fromNode.id, 'Normal crash recovery must NOT flip prevNodeId backwards');
  assert.equal(plan.targetNodeId, seg.toNode.id, 'Normal crash recovery must keep original targetNodeId');
  assert.equal(plan.goalPrevNodeId, seg.fromNode.id);
  assert.equal(plan.goalTargetNodeId, seg.toNode.id);

  // Step through multiple ticks past replanning window and verify it never reverses its intended route
  for (let i = 0; i < 45; i++) {
    stepTrafficAI([npc], player, 1.0, 0.05, 5.0);
    if (npc.aiRecovering) {
      assert.equal(npc.aiRecoveryGoalPrevNodeId, seg.fromNode.id);
      assert.equal(npc.aiRecoveryGoalTargetNodeId, seg.toNode.id);
    }
    assert.notEqual(
      `${npc.aiPrevNodeId}->${npc.aiTargetNodeId}`,
      `${seg.toNode.id}->${seg.fromNode.id}`,
      'NPC must NEVER flip to the opposite direction on its road after a normal crash'
    );
  }
});

test('npcRecovery: far off-road displacement routes back toward original target node unless panicking', () => {
  const seg = findLongStraightSegment(65);
  const farX = seg.fx + seg.ux * (seg.len * 0.45) + seg.rightX * 22;
  const farZ = seg.fz + seg.uz * (seg.len * 0.45) + seg.rightZ * 22;
  const ll = metersXZToLatLng(farX, farZ);

  const npc = {
    lat: ll.lat,
    lng: ll.lng,
    heading: normalizeAngle(seg.heading + Math.PI),
    aiPrevNodeId: seg.fromNode.id,
    aiTargetNodeId: seg.toNode.id,
  };

  const normalPlan = planNpcRoadRecoveryRoute(npc, farX, farZ, { allowFlipDirection: false });
  assert.equal(normalPlan.goalPrevNodeId, seg.fromNode.id);
  assert.equal(normalPlan.goalTargetNodeId, seg.toNode.id);
  assert.equal(
    normalPlan.routeIds[normalPlan.routeIds.length - 1],
    seg.toNode.id,
    'Normal off-road recovery route must terminate at the original target node'
  );
});

test('npcRecovery: shooting an NPC car triggers panic so the driver may escape in the opposite direction', () => {
  const seg = findLongStraightSegment(65);
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const npc = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police' && v.kind !== 'moto');
  assert.ok(npc);

  const midX = seg.fx + seg.ux * (seg.len * 0.45) + seg.rightX * seg.laneOff;
  const midZ = seg.fz + seg.uz * (seg.len * 0.45) + seg.rightZ * seg.laneOff;
  const ll = metersXZToLatLng(midX, midZ);

  npc.lat = ll.lat;
  npc.lng = ll.lng;
  npc.heading = normalizeAngle(seg.heading + Math.PI);
  npc.speed = 6.0;
  npc.lateralSpeed = 2.6;
  npc.yawVel = 0.8;
  npc.aiPrevNodeId = seg.fromNode.id;
  npc.aiTargetNodeId = seg.toNode.id;

  applyWeaponShotImpact(
    {
      kind: 'vehicle',
      targetId: npc.id,
      x: midX,
      y: 1.0,
      z: midZ,
      distance: 10,
      nx: 0,
      ny: 0,
      nz: 1,
    },
    midX - 10,
    midZ,
    player,
    [npc],
    [],
    () => 0.5
  );

  assert.ok((npc.aiPanicTimer ?? 0) > 5, 'Shooting an NPC vehicle must trigger driver panic');

  stepTrafficAI([npc], player, 1.0, 0.05, 5.0);
  assert.equal(npc.aiRecovering, true);
  assert.equal(
    npc.aiTargetNodeId,
    seg.fromNode.id,
    'Panicked NPC spun 180 degrees under gunfire should be allowed to escape in the opposite direction'
  );
});

test('physics parity: NPC and player vehicles experience identical driving physics for the same inputs', () => {
  const seg = findLongStraightSegment(55);
  const startX = seg.fx + seg.ux * 20;
  const startZ = seg.fz + seg.uz * 20;
  const ll = metersXZToLatLng(startX, startZ);

  const baseVehicles = createInitialVehicles();
  const baseCar = baseVehicles.find((v) => v.kind === 'sedan' || v.kind === 'taxi');
  const baseMoto = baseVehicles.find((v) => v.kind === 'moto');
  assert.ok(baseCar && baseMoto);

  for (const proto of [baseCar, baseMoto]) {
    const playerV = {
      ...proto,
      lat: ll.lat,
      lng: ll.lng,
      heading: seg.heading,
      speed: 12.5,
      lateralSpeed: 1.8,
      yawVel: 0.45,
      occupiedBy: 'player' as const,
      sirenOn: false,
    };
    const npcV = {
      ...proto,
      lat: ll.lat,
      lng: ll.lng,
      heading: seg.heading,
      speed: 12.5,
      lateralSpeed: 1.8,
      yawVel: 0.45,
      occupiedBy: 'npc' as const,
      sirenOn: false,
    };

    for (let i = 0; i < 40; i++) {
      const throttle = i < 20 ? 0.9 : -0.4;
      const steer = i < 25 ? 0.78 : -0.35;
      const handbrake = i >= 18 && i < 23;
      stepVehiclePhysics(playerV, throttle, steer, handbrake, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
      stepVehiclePhysics(npcV, throttle, steer, handbrake, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    }

    assert.ok(Math.abs(playerV.speed - npcV.speed) < 1e-9, `${proto.kind} speed mismatch`);
    assert.ok(Math.abs(playerV.lateralSpeed - npcV.lateralSpeed) < 1e-9, `${proto.kind} lateralSpeed mismatch`);
    assert.ok(Math.abs(playerV.heading - npcV.heading) < 1e-9, `${proto.kind} heading mismatch`);
    assert.ok(Math.abs((playerV.yawVel ?? 0) - (npcV.yawVel ?? 0)) < 1e-9, `${proto.kind} yawVel mismatch`);
    assert.ok(Math.abs(playerV.lat - npcV.lat) < 1e-12, `${proto.kind} lat mismatch`);
    assert.ok(Math.abs(playerV.lng - npcV.lng) < 1e-12, `${proto.kind} lng mismatch`);
  }
});
