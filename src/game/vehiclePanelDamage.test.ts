import test from 'node:test';
import assert from 'node:assert/strict';

import { latToZ, lngToX, metersXZToLatLng } from './geo';
import { resolveCollisions } from './physics';
import type { Vehicle } from './types';
import {
  DOOR_OPEN_MAX_RAD,
  HEAVY_INSTANT_PANEL_IMPACT_MPS,
  HOOD_OPEN_MAX_RAD,
  HOOD_REST_MIN_RAD,
  MIN_ZONE_ACCUM_IMPACT_MPS,
  PANEL_ACCUM_TRIGGER,
  TRUNK_REST_MIN_RAD,
  applyBulletPanelImpulse,
  applyVehiclePanelImpact,
  classifyVehicleContactZone,
  computeForcePanelGain,
  getVehicleDoorWorldSegment,
  resetVehiclePanelDamage,
  resolveVehicleDoorCollisions,
  stepVehicleDoorPhysics,
  stepVehicleHoodTrunkPhysics,
} from './vehiclePanelDamage';
import { raycastVehicleBallistics } from './vehicleBallistics';
import { startHijackSequence, stepHijackSequence } from './hijack';
import { startVehicleExit, stepVehicleExitSequence } from './vehicleExit';
import { stepPoliceDoorAnimation } from './policeCrew';
import { createInitialPedestrians, createInitialPlayer, createInitialVehicles } from './worldInit';

function makeTestVehicle(
  baseList: Vehicle[],
  kind: Vehicle['kind'],
  id: string,
  x: number,
  z: number,
  heading = 0,
  speed = 0
): Vehicle {
  const template = baseList.find((v) => v.kind === kind)!;
  const ll = metersXZToLatLng(x, z);
  const v: Vehicle = {
    ...template,
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    rollAngle: 0,
    yawVel: 0,
    occupiedBy: 'none',
    hp: template.maxHp,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    leftSideDamage: 0,
    rightSideDamage: 0,
    hoodDamaged: false,
    trunkDamaged: false,
    leftDoorDamaged: false,
    rightDoorDamaged: false,
    hoodAngle: 0,
    hoodVel: 0,
    trunkAngle: 0,
    trunkVel: 0,
  };
  return v;
}

test('car/bus panel and HP damage only occur after accumulated damage to that specific zone', () => {
  const baseVehs = createInitialVehicles();

  // 1. Light bump below MIN_ZONE_ACCUM_IMPACT_MPS causes zero accumulation and keeps vehicle intact
  const lightCar = makeTestVehicle(baseVehs, 'sedan', 'veh-light', 0, 0);
  const lightFactor = applyVehiclePanelImpact(lightCar, 'front', 1, MIN_ZONE_ACCUM_IMPACT_MPS - 0.8);
  assert.equal(lightFactor, 0);
  assert.equal(lightCar.frontDamage, 0);
  assert.equal(Boolean(lightCar.hoodDamaged), false, 'light front bump must not pop the hood');
  assert.equal(Boolean(lightCar.trunkDamaged), false);
  assert.equal(Boolean(lightCar.leftDoorDamaged), false);
  assert.equal(Boolean(lightCar.rightDoorDamaged), false);

  // 2. Single moderate/strong crash on a pristine zone accumulates damage without immediately breaking it
  const frontCar = makeTestVehicle(baseVehs, 'sedan', 'veh-front', 0, 0);
  const firstHitFactor = applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  assert.equal(firstHitFactor, 0, 'first hit below threshold must not deal structural HP factor');
  assert.ok(frontCar.frontDamage > 0 && frontCar.frontDamage < PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(frontCar.hoodDamaged), false, 'single hit must not break pristine hood');

  // Hitting different zones once each keeps all zones intact (accumulation is per-zone)
  applyVehiclePanelImpact(frontCar, 'rear', -1, 14);
  applyVehiclePanelImpact(frontCar, 'side', -1, 14);
  applyVehiclePanelImpact(frontCar, 'side', 1, 14);
  assert.equal(Boolean(frontCar.hoodDamaged), false);
  assert.equal(Boolean(frontCar.trunkDamaged), false);
  assert.equal(Boolean(frontCar.leftDoorDamaged), false);
  assert.equal(Boolean(frontCar.rightDoorDamaged), false);

  // Repeated hits to ONLY the front zone cross PANEL_ACCUM_TRIGGER and pop ONLY hoodDamaged
  applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  assert.ok(frontCar.frontDamage >= PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(frontCar.hoodDamaged), true, 'accumulated front hits must pop hood');
  assert.ok((frontCar.hoodAngle ?? 0) > 0.1);
  assert.equal(Boolean(frontCar.trunkDamaged), false);
  assert.equal(Boolean(frontCar.leftDoorDamaged), false);
  assert.equal(Boolean(frontCar.rightDoorDamaged), false);

  // Subsequent hit on already-broken front zone deals full HP factor = 1
  const followUpFactor = applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  assert.equal(followUpFactor, 1);

  // 3. Accumulated rear hits on SUV/bus activate ONLY trunkDamaged
  const rearBus = makeTestVehicle(baseVehs, 'chiva', 'veh-rear-bus', 0, 0);
  for (let i = 0; i < 4; i++) {
    applyVehiclePanelImpact(rearBus, 'rear', -1, 14);
  }
  assert.equal(Boolean(rearBus.trunkDamaged), true);
  assert.ok((rearBus.trunkAngle ?? 0) > 0.1);
  assert.equal(Boolean(rearBus.hoodDamaged), false);
  assert.equal(Boolean(rearBus.leftDoorDamaged), false);
  assert.equal(Boolean(rearBus.rightDoorDamaged), false);

  // 4. Accumulated left-side (-Z) hits activate ONLY leftDoorDamaged
  const leftCar = makeTestVehicle(baseVehs, 'taxi', 'veh-left', 0, 0);
  for (let i = 0; i < 4; i++) {
    applyVehiclePanelImpact(leftCar, 'side', -1, 14);
  }
  assert.equal(Boolean(leftCar.leftDoorDamaged), true);
  assert.equal(Boolean(leftCar.rightDoorDamaged), false);
  assert.equal(Boolean(leftCar.hoodDamaged), false);
  assert.equal(Boolean(leftCar.trunkDamaged), false);

  // 5. Accumulated right-side (+Z) hits activate ONLY rightDoorDamaged
  const rightCar = makeTestVehicle(baseVehs, 'police', 'veh-right', 0, 0);
  for (let i = 0; i < 4; i++) {
    applyVehiclePanelImpact(rightCar, 'side', 1, 14);
  }
  assert.equal(Boolean(rightCar.rightDoorDamaged), true);
  assert.equal(Boolean(rightCar.leftDoorDamaged), false);
  assert.equal(Boolean(rightCar.hoodDamaged), false);
  assert.equal(Boolean(rightCar.trunkDamaged), false);

  // 6. Motorcycles bypass the zone-accumulation system completely
  const moto = makeTestVehicle(baseVehs, 'moto', 'veh-moto', 0, 0);
  const motoFactor = applyVehiclePanelImpact(moto, 'front', 1, 24);
  applyVehiclePanelImpact(moto, 'side', -1, 24);
  assert.equal(motoFactor, 1, 'motorcycles do not use zone-accumulation armor');
  assert.equal(moto.frontDamage, 0);
  assert.equal(Boolean(moto.hoodDamaged), false);
  assert.equal(Boolean(moto.leftDoorDamaged), false);

  // 7. Reset clears all panel states cleanly
  resetVehiclePanelDamage(frontCar);
  assert.equal(Boolean(frontCar.hoodDamaged), false);
  assert.equal(frontCar.hoodAngle, 0);
  assert.equal(frontCar.frontDamage, 0);
});

test('classifyVehicleContactZone distinguishes front, rear, left (-Z), and right (+Z) accurately', () => {
  // Heading = 0 (+X forward, +Z right, -Z left), outwardHitDir points from car center toward obstacle
  const f = classifyVehicleContactZone(1.9, 0.1, 1, 0, 0, 4.2, 1.85);
  assert.equal(f.zone, 'front');

  const r = classifyVehicleContactZone(-1.9, -0.1, -1, 0, 0, 4.2, 1.85);
  assert.equal(r.zone, 'rear');

  const l = classifyVehicleContactZone(0.1, -0.9, 0, -1, 0, 4.2, 1.85);
  assert.equal(l.zone, 'side');
  assert.equal(l.sideSign, -1);

  const rt = classifyVehicleContactZone(0.1, 0.9, 0, 1, 0, 4.2, 1.85);
  assert.equal(rt.zone, 'side');
  assert.equal(rt.sideSign, 1);
});

test('damaged hood simulates aerodynamic wind lift at high speed and settles under gravity when stopped', () => {
  const baseVehs = createInitialVehicles();
  const car = makeTestVehicle(baseVehs, 'sedan', 'veh-aero-hood', 0, 0, 0, 29);
  for (let i = 0; i < 3; i++) {
    applyVehiclePanelImpact(car, 'front', 1, 14);
  }
  assert.equal(Boolean(car.hoodDamaged), true);

  // Drive fast forward: aerodynamic resistance lifts the unlatched hood upward
  let maxAngleAtSpeed = 0;
  for (let i = 0; i < 90; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, i / 60);
    if ((car.hoodAngle ?? 0) > maxAngleAtSpeed) {
      maxAngleAtSpeed = car.hoodAngle ?? 0;
    }
  }
  assert.ok(
    maxAngleAtSpeed > 0.52 && maxAngleAtSpeed <= HOOD_OPEN_MAX_RAD + 1e-6,
    `expected fast airflow to lift hood substantially, got ${maxAngleAtSpeed.toFixed(3)}`
  );

  // Come to a stop: gravity pulls the hood back toward its slightly ajar deformed rest stop
  car.speed = 0;
  car.longAccel = 0;
  for (let i = 0; i < 160; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, 2 + i / 60);
  }
  assert.ok(
    (car.hoodAngle ?? 1) <= HOOD_REST_MIN_RAD + 0.08,
    `expected stopped hood to settle near rest angle, got ${car.hoodAngle}`
  );
});

test('damaged rear trunk does NOT open with the wind at high speed and stays settled near rest stop', () => {
  const baseVehs = createInitialVehicles();
  const car = makeTestVehicle(baseVehs, 'sedan', 'veh-trunk-phys', 0, 0, 0, 29);
  for (let i = 0; i < 3; i++) {
    applyVehiclePanelImpact(car, 'rear', 1, 14);
  }
  assert.equal(Boolean(car.trunkDamaged), true);

  // Even driving at high forward speed with acceleration, wind never lifts the rear trunk open
  car.longAccel = 8.0;
  car.trunkAngle = 0.35;
  car.trunkVel = 0;
  for (let i = 0; i < 120; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, i / 60);
  }
  assert.ok(
    (car.trunkAngle ?? 1) <= TRUNK_REST_MIN_RAD + 0.06,
    `expected rear trunk to stay settled without wind lift, got ${car.trunkAngle}`
  );

  // Also never opens from wind when reversing
  car.speed = -16;
  car.longAccel = 0;
  for (let i = 0; i < 90; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, 2 + i / 60);
  }
  assert.ok(
    (car.trunkAngle ?? 1) <= TRUNK_REST_MIN_RAD + 0.05,
    `expected reversing trunk not to blow open with wind, got ${car.trunkAngle}`
  );
});

test('vehicle-vs-vehicle collisions: first crash absorbs into zone damage without breaking HP/panels, repeated hits break struck zone, motos take immediate HP damage', () => {
  const baseVehs = createInitialVehicles();
  const player = createInitialPlayer();
  const peds = createInitialPedestrians().slice(0, 2);

  // First T-bone collision at 16 m/s: cars accumulate zone damage without immediately breaking or losing HP
  const rammer = makeTestVehicle(baseVehs, 'suv', 'veh-rammer', 20 - 2.35, -36, 0, 16);
  rammer.occupiedBy = 'player';
  const victim = makeTestVehicle(baseVehs, 'sedan', 'veh-victim', 20, -36, -Math.PI / 2, 0);

  resolveCollisions([rammer, victim], player, peds, 1 / 60);

  assert.ok(rammer.frontDamage > 0 && rammer.frontDamage < PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(rammer.hoodDamaged), false, 'first single impact should not immediately break hood');
  assert.equal(rammer.hp, rammer.maxHp, 'car HP stays intact before zone damage accumulates to threshold');
  assert.ok((victim.leftSideDamage ?? 0) > 0 && (victim.leftSideDamage ?? 0) < PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(victim.leftDoorDamaged), false, 'first single side hit should not immediately bend door');
  assert.equal(victim.hp, victim.maxHp, 'victim HP stays intact before left zone reaches threshold');

  // Repeated T-bone impacts to the SAME zones cross threshold and break ONLY rammer hood & victim left door
  for (let hit = 0; hit < 3; hit++) {
    const rLL = metersXZToLatLng(20 - 2.35, -36);
    rammer.lat = rLL.lat;
    rammer.lng = rLL.lng;
    rammer.heading = 0;
    rammer.speed = 24;
    rammer.lateralSpeed = 0;
    const vLL = metersXZToLatLng(20, -36);
    victim.lat = vLL.lat;
    victim.lng = vLL.lng;
    victim.heading = -Math.PI / 2;
    victim.speed = 0;
    victim.lateralSpeed = 0;
    resolveCollisions([rammer, victim], player, peds, 1 / 60);
  }

  assert.equal(Boolean(rammer.hoodDamaged), true, 'repeated front impacts must pop rammer hood');
  assert.equal(Boolean(rammer.trunkDamaged), false);
  assert.ok(rammer.hp < rammer.maxHp, 'rammer HP decreases once front zone threshold is exceeded');
  assert.equal(Boolean(victim.leftDoorDamaged), true, 'repeated left flank impacts must bend left door');
  assert.equal(Boolean(victim.rightDoorDamaged), false, 'untouched right door must stay pristine');
  assert.equal(Boolean(victim.hoodDamaged), false, 'victim hood must stay closed on side T-bone');
  assert.equal(Boolean(victim.trunkDamaged), false, 'victim trunk must stay closed on side T-bone');
  assert.ok(victim.hp < victim.maxHp, 'victim HP decreases once left zone threshold is exceeded');

  // Motorcycle struck by SUV bypasses zone-accumulation protection and immediately loses HP
  const suv = makeTestVehicle(baseVehs, 'suv', 'veh-suv-hit-moto', 20 - 1.75, -36, 0, 18);
  const moto = makeTestVehicle(baseVehs, 'moto', 'veh-moto-victim', 20, -36, 0, 0);
  resolveCollisions([suv, moto], player, peds, 1 / 60);
  assert.ok(moto.hp < moto.maxHp, 'motorcycles must take immediate crash HP damage without zone armor');
});

test('very strong single impact immediately breaks pristine panels without prior accumulation', () => {
  const baseVehs = createInitialVehicles();
  const player = createInitialPlayer();
  const peds = createInitialPedestrians().slice(0, 2);

  assert.ok(computeForcePanelGain(14) < PANEL_ACCUM_TRIGGER);
  assert.ok(computeForcePanelGain(HEAVY_INSTANT_PANEL_IMPACT_MPS) >= PANEL_ACCUM_TRIGGER);

  // Pristine car receiving one very strong front crash (>= 20 m/s) immediately pops hood & takes HP loss
  const heavyFront = makeTestVehicle(baseVehs, 'sedan', 'veh-heavy-front', 0, 0);
  const frontFactor = applyVehiclePanelImpact(heavyFront, 'front', 1, 23);
  assert.ok(frontFactor >= 0.45, `expected strong single hit HP factor >= 0.45, got ${frontFactor}`);
  assert.equal(Boolean(heavyFront.hoodDamaged), true, 'very strong front hit must immediately deform hood');
  assert.ok((heavyFront.hoodAngle ?? 0) >= 0.2);
  assert.equal(Boolean(heavyFront.trunkDamaged), false);

  // Pristine car receiving one very strong side crash immediately bends only the struck door
  const heavySide = makeTestVehicle(baseVehs, 'taxi', 'veh-heavy-side', 0, 0);
  const sideFactor = applyVehiclePanelImpact(heavySide, 'side', 1, 24);
  assert.ok(sideFactor >= 0.45);
  assert.equal(Boolean(heavySide.rightDoorDamaged), true);
  assert.equal(Boolean(heavySide.leftDoorDamaged), false);

  // Full-speed vehicle-vs-vehicle crash immediately deforms panels on first impact
  const fastRammer = makeTestVehicle(baseVehs, 'suv', 'veh-fast-rammer', 20 - 2.35, -36, 0, 26);
  fastRammer.occupiedBy = 'player';
  const fastVictim = makeTestVehicle(baseVehs, 'sedan', 'veh-fast-victim', 20, -36, -Math.PI / 2, 0);
  resolveCollisions([fastRammer, fastVictim], player, peds, 1 / 60);

  assert.equal(Boolean(fastRammer.hoodDamaged), true, '26 m/s crash must pop rammer hood immediately');
  assert.ok(fastRammer.hp < fastRammer.maxHp);
  assert.equal(Boolean(fastVictim.leftDoorDamaged), true, '26 m/s T-bone must bend victim left door immediately');
  assert.ok(fastVictim.hp < fastVictim.maxHp);

  // Lightweight motorcycle colliding with heavy chiva bus must NOT wreck the chiva's pristine front
  const motoFast = makeTestVehicle(baseVehs, 'moto', 'veh-moto-vs-bus', 20 - 4.1, -36, 0, 24);
  const heavyBus = makeTestVehicle(baseVehs, 'chiva', 'veh-heavy-bus', 20, -36, Math.PI, 0);
  resolveCollisions([motoFast, heavyBus], player, peds, 1 / 60);
  assert.equal(Boolean(heavyBus.hoodDamaged), false, 'motorcycle impact must not wreck heavy chiva hood');
});

test('hood aerodynamic lift is pure physics (independent of wall-clock timeSec, zero scripted sine flutter)', () => {
  const baseVehs = createInitialVehicles();
  const carA = makeTestVehicle(baseVehs, 'sedan', 'veh-hood-a', 0, 0, 0, 26);
  const carB = makeTestVehicle(baseVehs, 'sedan', 'veh-hood-b', 0, 0, 0, 26);
  carA.hoodUnlatched = true;
  carB.hoodUnlatched = true;
  carA.hoodAngle = 0.14;
  carB.hoodAngle = 0.14;

  for (let i = 0; i < 60; i++) {
    stepVehicleHoodTrunkPhysics(carA, 1 / 60, i / 60);
    stepVehicleHoodTrunkPhysics(carB, 1 / 60, 17.3 + i * 0.13);
  }
  assert.equal(carA.hoodAngle, carB.hoodAngle, 'hood lift must depend only on physics, not timeSec');
  assert.equal(carA.hoodVel, carB.hoodVel);
  assert.ok((carA.hoodAngle ?? 0) > 0.45, `expected wind lift to open unlatched hood, got ${carA.hoodAngle}`);
});

test('open doors stay open when parked and respond physically to acceleration, braking, turning, and airflow', () => {
  const baseVehs = createInitialVehicles();

  // 1. Parked car with unlatched open doors stays open (no magical auto-close)
  const parked = makeTestVehicle(baseVehs, 'sedan', 'veh-door-parked', 0, 0, 0, 0);
  parked.doorOpenAngle = 1.0;
  parked.leftDoorUnlatched = true;
  parked.rightDoorOpenAngle = 0.9;
  parked.rightDoorUnlatched = true;
  for (let i = 0; i < 180; i++) {
    stepVehicleDoorPhysics(parked, 1 / 60);
  }
  assert.ok((parked.doorOpenAngle ?? 0) > 0.95, 'parked open driver door must stay open');
  assert.ok((parked.rightDoorOpenAngle ?? 0) > 0.85, 'parked open passenger door must stay open');

  // 2. Forward acceleration & oncoming airflow swing left door shut
  const accelCar = makeTestVehicle(baseVehs, 'sedan', 'veh-door-accel', 0, 0, 0, 16);
  accelCar.longAccel = 10;
  accelCar.doorOpenAngle = 1.0;
  accelCar.leftDoorUnlatched = true;
  let closedCount = 0;
  for (let i = 0; i < 120; i++) {
    const res = stepVehicleDoorPhysics(accelCar, 1 / 60);
    if (res.leftLatchedClosed) closedCount++;
  }
  assert.ok((accelCar.doorOpenAngle ?? 1) < 0.1 || closedCount > 0, 'forward accel/air must close front-hinged door');

  // 3. Reversing throws an ajar door wide open
  const revCar = makeTestVehicle(baseVehs, 'sedan', 'veh-door-rev', 0, 0, 0, -10);
  revCar.doorOpenAngle = 0.35;
  revCar.leftDoorUnlatched = true;
  for (let i = 0; i < 60; i++) {
    stepVehicleDoorPhysics(revCar, 1 / 60);
  }
  assert.ok(
    (revCar.doorOpenAngle ?? 0) > 0.85 && (revCar.doorOpenAngle ?? 0) <= DOOR_OPEN_MAX_RAD + 1e-6,
    `reversing must push open door wider, got ${revCar.doorOpenAngle}`
  );

  // 4. Right turn flings left door outward and pushes right door inward
  const turnCar = makeTestVehicle(baseVehs, 'sedan', 'veh-door-turn', 0, 0, 0, 12);
  turnCar.yawVel = 1.2; // turning right (+Z)
  turnCar.doorOpenAngle = 0.55;
  turnCar.leftDoorUnlatched = true;
  turnCar.rightDoorOpenAngle = 0.55;
  turnCar.rightDoorUnlatched = true;
  stepVehicleDoorPhysics(turnCar, 1 / 60);
  assert.ok((turnCar.leftDoorVel ?? 0) > (turnCar.rightDoorVel ?? 0), 'right turn must fling left door outward relative to right door');
});

test('player accelerating out of hijack keeps door open until throttle is released, then closes it', () => {
  const baseVehs = createInitialVehicles();
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-fast-takeoff', 0, 0, 0, 0);
  const player = createInitialPlayer();
  const ll = metersXZToLatLng(0, -1.6);
  player.lat = ll.lat;
  player.lng = ll.lng;
  const peds = createInitialPedestrians().slice(0, 1);

  const seq = startHijackSequence(player, sedan, () => 0.5, { skipApproach: true });
  assert.ok(seq);

  // Hold throttle during entry: player takes control with door still OPEN & pending close
  let done = false;
  for (let i = 0; i < 120 && !done; i++) {
    const r = stepHijackSequence(seq!, player, sedan, peds, 1 / 60, undefined, { throttleHeld: true });
    done = r.done;
  }
  assert.equal(done, true);
  assert.equal(player.vehicleId, sedan.id);
  assert.equal(Boolean(sedan.leftDoorClosePending), true);
  assert.ok((sedan.doorOpenAngle ?? 0) >= 0.85, `expected open door on fast takeoff, got ${sedan.doorOpenAngle}`);

  // While throttle remains held at modest speed, driver does NOT pull it closed yet
  sedan.speed = 2.0;
  for (let i = 0; i < 20; i++) {
    const dRes = stepVehicleDoorPhysics(sedan, 1 / 60, { playerThrottleHeld: true });
    assert.equal(dRes.driverPullingDoor, false);
  }
  assert.ok((sedan.doorOpenAngle ?? 0) > 0.7);

  // Release throttle: seated player reaches out and pulls door cleanly shut
  let latched = false;
  for (let i = 0; i < 60 && !latched; i++) {
    const dRes = stepVehicleDoorPhysics(sedan, 1 / 60, { playerThrottleHeld: false });
    if (dRes.leftLatchedClosed) latched = true;
  }
  assert.equal(latched, true, 'releasing throttle must cause driver to close pending door');
  assert.equal(sedan.doorOpenAngle, 0);
  assert.equal(Boolean(sedan.leftDoorClosePending), false);
});

test('gunfire rattles/unlatches hood, trunk, and doors and swings open doors physically (including raycast hits)', () => {
  const baseVehs = createInitialVehicles();
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-gun-panels', 0, 0, 0, 0);

  // Shoot closed front hood twice -> pops unlatched upward
  const h1 = applyBulletPanelImpulse(sedan, 1.4, 0.7, 0, -1, -0.1, 0, 28);
  assert.equal(h1.panel, 'hood');
  assert.ok((sedan.hoodAngle ?? 0) > 0.01);
  const h2 = applyBulletPanelImpulse(sedan, 1.4, 0.7, 0, -1, -0.1, 0, 28);
  assert.equal(h2.unlatchedNow, true, 'second hood shot must pop latch open');
  assert.equal(Boolean(sedan.hoodUnlatched), true);

  // Shooting top face of an already-raised hood pushes it downward
  sedan.hoodAngle = 0.75;
  sedan.hoodVel = 0;
  applyBulletPanelImpulse(sedan, 1.4, 1.1, 0, 0, -1, 0, 32);
  assert.ok((sedan.hoodVel ?? 0) < -1.0, `downward shot on open hood should push it down, got ${sedan.hoodVel}`);

  // Shoot closed rear trunk twice -> pops unlatched
  applyBulletPanelImpulse(sedan, -1.5, 0.7, 0, 1, -0.1, 0, 28);
  const t2 = applyBulletPanelImpulse(sedan, -1.5, 0.7, 0, 1, -0.1, 0, 28);
  assert.equal(t2.panel, 'trunk');
  assert.equal(t2.unlatchedNow, true);

  // Open left door: shot from outside (+Z inward) swings it SHUT; shot from inside (-Z outward) swings it OPEN
  sedan.doorOpenAngle = 0.85;
  sedan.leftDoorUnlatched = true;
  sedan.leftDoorVel = 0;
  applyBulletPanelImpulse(sedan, 0.2, 0.6, -1.25, 0, 0, 1, 30);
  assert.ok((sedan.leftDoorVel ?? 0) < -1.5, `outside shot must swing open left door shut, got ${sedan.leftDoorVel}`);

  sedan.leftDoorVel = 0;
  applyBulletPanelImpulse(sedan, 0.2, 0.6, -1.25, 0, 0, -1, 30);
  assert.ok((sedan.leftDoorVel ?? 0) > 1.5, `inside shot must swing open left door wider, got ${sedan.leftDoorVel}`);

  // Ballistic ray aimed strictly at the protruding swung-open left door wing MUST hit 'body'
  const wingHit = raycastVehicleBallistics(0.25, 0.7, -3.5, 0, 0, 1, sedan, 10, false);
  assert.ok(wingHit && wingHit.hitKind === 'body', 'bullet ray must hit protruding swung-open left door');
  assert.ok(wingHit.localZ < -sedan.widthM * 0.5, `expected hit on protruding door wing, localZ=${wingHit.localZ}`);
});

test('interrupted police officer leaves cruiser door unlatched and open', () => {
  const baseVehs = createInitialVehicles();
  const cruiser = makeTestVehicle(baseVehs, 'police', 'veh-cop-door', 0, 0, 0, 0);
  cruiser.doorOpenAngle = 1.12;
  cruiser.leftDoorUnlatched = true;
  const player = createInitialPlayer();
  const cop = createInitialPedestrians()[0];
  cop.role = 'police';
  cop.sourceVehicleId = cruiser.id;
  cop.sourceSeatSide = 'left';
  cop.policeDoorPhase = 'exiting_step';
  cop.state = 'ko';
  cop.hp = 0;

  const res = stepPoliceDoorAnimation(cop, cruiser, player, [cruiser], 1 / 60, (x, z) => ({ x, z, hit: false }));
  assert.equal(res.handled, false);
  assert.equal(cop.policeDoorPhase, 'none');
  assert.equal(Boolean(cruiser.leftDoorUnlatched), true);
  assert.ok((cruiser.doorOpenAngle ?? 0) > 1.0, 'interrupted officer must leave door open');
});

test('force_door plays ONLY on freshly spawned parked vehicles and never again on used or NPC vehicles', () => {
  const baseVehs = createInitialVehicles();
  const parked = baseVehs.find((v) => v.kind !== 'moto' && v.occupiedBy === 'none');
  const npcCar = baseVehs.find((v) => v.kind !== 'moto' && v.occupiedBy === 'npc');
  assert.ok(parked, 'worldInit should include a parked non-moto vehicle');
  assert.ok(npcCar, 'worldInit should include an NPC-occupied non-moto vehicle');
  assert.equal(parked!.doorLocked, true);
  assert.equal(parked!.wasEverOccupied, false);
  assert.equal(npcCar!.doorLocked, false);
  assert.equal(npcCar!.wasEverOccupied, true);

  const player = createInitialPlayer();
  const peds = createInitialPedestrians().slice(0, 2);

  // 1. Fresh parked car plays force_door on first entry
  const fresh = makeTestVehicle(baseVehs, 'sedan', 'veh-force-once', 20, -36, 0, 0);
  fresh.doorLocked = true;
  fresh.wasEverOccupied = false;
  const seq1 = startHijackSequence(player, fresh, () => 0.5, { skipApproach: true });
  assert.ok(seq1);
  assert.equal(seq1!.shouldForceDoor, true);
  assert.equal(seq1!.phase, 'force_door');

  for (let i = 0; i < 120; i++) {
    const r = stepHijackSequence(seq1!, player, fresh, peds, 1 / 60);
    if (r.done) break;
  }
  assert.equal(player.vehicleId, fresh.id);
  assert.equal(fresh.doorLocked, false);
  assert.equal(fresh.wasEverOccupied, true);

  // 2. Exit the car and close the door; re-entering must NEVER play force_door again
  const exitRes = startVehicleExit(player, fresh);
  assert.equal(exitRes.mode, 'animated');
  for (let i = 0; i < 80; i++) {
    const r = stepVehicleExitSequence(exitRes.sequence!, player, fresh, 1 / 60);
    if (r.done) break;
  }
  assert.equal(fresh.doorOpenAngle, 0);
  assert.equal(fresh.doorLocked, false);
  assert.equal(fresh.wasEverOccupied, true);

  const seq2 = startHijackSequence(player, fresh, () => 0.5, { skipApproach: true });
  assert.ok(seq2);
  assert.equal(seq2!.shouldForceDoor, false, 'used player car must never replay force_door');
  assert.equal(seq2!.phase, 'open_door');

  // 3. Previously NPC-driven car (even after driver exits so occupiedBy is 'none' and door is shut) NEVER plays force_door
  const exNpc = makeTestVehicle(baseVehs, 'sedan', 'veh-ex-npc', 25, -36, 0, 0);
  exNpc.occupiedBy = 'none';
  exNpc.doorLocked = false;
  exNpc.wasEverOccupied = true;
  exNpc.doorOpenAngle = 0;
  const seq3 = startHijackSequence(player, exNpc, () => 0.5, { skipApproach: true });
  assert.ok(seq3);
  assert.equal(seq3!.shouldForceDoor, false, 'previously NPC-occupied car must never play force_door');
  assert.equal(seq3!.phase, 'open_door');
});

test('open vehicle doors collide with environment colliders, nearby vehicles, player, and NPCs', () => {
  const baseVehs = createInitialVehicles();
  const player = createInitialPlayer();
  const ped = createInitialPedestrians()[0];

  // 1. Environment wall collider clamps open door angle back so it doesn't clip through walls
  const carEnv = makeTestVehicle(baseVehs, 'sedan', 'veh-door-env', 0, 0, 0, 0);
  carEnv.doorOpenAngle = 1.15;
  carEnv.leftDoorUnlatched = true;
  carEnv.leftDoorVel = 2.0;
  // Wall located at z <= -1.35 blocks wide-open left door (-Z)
  const envRes = resolveVehicleDoorCollisions(carEnv, [carEnv], player, [], {
    skipPlayer: true,
    envCollidesFn: (_x, z, radius) => z - radius < -1.35,
  });
  assert.equal(envRes.envHit, true, 'open door must detect static environment collision');
  assert.ok((carEnv.doorOpenAngle ?? 2) < 1.0, `door should clamp back from wall, got ${carEnv.doorOpenAngle}`);
  assert.ok((carEnv.leftDoorVel ?? 0) < 0, 'door should bounce back inward off wall');

  // 2. Nearby parallel vehicle blocks door from clipping into its hull
  const carA = makeTestVehicle(baseVehs, 'sedan', 'veh-door-a', 0, 0, 0, 0);
  carA.doorOpenAngle = 1.18;
  carA.leftDoorUnlatched = true;
  carA.leftDoorVel = 1.8;
  // Parallel sedan parked closely on left (-Z) side
  const carB = makeTestVehicle(baseVehs, 'sedan', 'veh-door-b', 0, -2.25, 0, 0);
  const vehRes = resolveVehicleDoorCollisions(carA, [carA, carB], player, [], {
    skipPlayer: true,
    envCollidesFn: () => false,
  });
  assert.equal(vehRes.vehicleHit, true, 'open door must collide with adjacent vehicle hull');
  assert.ok((carA.doorOpenAngle ?? 2) < 0.8, `door should clamp before neighbor hull, got ${carA.doorOpenAngle}`);

  // 3. Player walking into the outside of an open door is pushed clear AND swings the door shut
  const carChar = makeTestVehicle(baseVehs, 'sedan', 'veh-door-char', 0, 0, 0, 0);
  carChar.doorOpenAngle = 1.0;
  carChar.leftDoorUnlatched = true;
  carChar.leftDoorVel = 0;
  const seg = getVehicleDoorWorldSegment(carChar, 'left', 1.0);
  const midX = (seg.hx + seg.tx) * 0.5;
  const midZ = (seg.hz + seg.tz) * 0.5;
  // Place player slightly outside the door panel overlapping its thickness
  const pLL = metersXZToLatLng(midX + seg.outNx * 0.22, midZ + seg.outNz * 0.22);
  player.vehicleId = null;
  player.hp = 100;
  player.lat = pLL.lat;
  player.lng = pLL.lng;
  // Place NPC slightly inside the door panel overlapping
  const nLL = metersXZToLatLng(midX - seg.outNx * 0.20, midZ - seg.outNz * 0.20);
  ped.role = 'citizen';
  ped.state = 'walk';
  ped.hp = 100;
  ped.lat = nLL.lat;
  ped.lng = nLL.lng;

  const pBeforeDist = (lngToX(player.lng) - midX) * seg.outNx + (latToZ(player.lat) - midZ) * seg.outNz;
  const nBeforeDist = (lngToX(ped.lng) - midX) * seg.outNx + (latToZ(ped.lat) - midZ) * seg.outNz;
  const charRes = resolveVehicleDoorCollisions(carChar, [carChar], player, [ped], {
    envCollidesFn: () => false,
  });
  const pAfterDist = (lngToX(player.lng) - midX) * seg.outNx + (latToZ(player.lat) - midZ) * seg.outNz;
  const nAfterDist = (lngToX(ped.lng) - midX) * seg.outNx + (latToZ(ped.lat) - midZ) * seg.outNz;

  assert.equal(charRes.characterHit, true);
  assert.ok(pAfterDist > pBeforeDist + 0.12, 'player must be pushed outward clear of steel door');
  assert.ok(nAfterDist < nBeforeDist - 0.12, 'NPC must be pushed inward clear of steel door');
  assert.ok(Math.abs(carChar.leftDoorVel ?? 0) > 0, 'character contact must impart angular velocity to door');
});

