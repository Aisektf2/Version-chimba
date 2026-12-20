import test from 'node:test';
import assert from 'node:assert/strict';
import { CALDAS_URBAN_BOUNDS, metersXZToLatLng } from './geo';
import { stepVehiclePhysics } from './physics';
import { normalizeAngle } from './vehicleQueries';
import { VEHICLE_SPECS } from './worldInit';
import type { Vehicle } from './types';

function makeVehicle(kind: 'sedan' | 'moto', speed: number): Vehicle {
  const ll = metersXZToLatLng(265, 125.5);
  const spec = VEHICLE_SPECS[kind];
  return {
    id: `veh-cs-${kind}`,
    kind,
    name: spec.name,
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    yawVel: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    mass: spec.mass,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: spec.hp,
    maxHp: spec.hp,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
}

function getVelAngle(v: Vehicle): number {
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const vx = fwdX * v.speed + rightX * v.lateralSpeed;
  const vz = fwdZ * v.speed + rightZ * v.lateralSpeed;
  return Math.atan2(vz, vx);
}

test('car drift: counter-steering opposite to a right drift holds sideways drift angle while traveling straight, and resumes right when steering back in', () => {
  const car = makeVehicle('sedan', 22);
  // Initiate a right drift (+1)
  for (let i = 0; i < 28; i++) {
    stepVehiclePhysics(car, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(car.driftLockDir, 1);
  assert.ok(car.lateralSpeed < -2.0, `Expected right-drift slip, got ${car.lateralSpeed}`);

  const velAngleAtSwitch = getVelAngle(car);
  let maxVelDrift = 0;
  let minSlipAngle = Infinity;

  // Hold full opposite steer (LEFT = -1) with handbrake + throttle for 1.5s
  for (let i = 0; i < 90; i++) {
    stepVehiclePhysics(car, 1, -1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    const velDelta = Math.abs(normalizeAngle(getVelAngle(car) - velAngleAtSwitch));
    if (velDelta > maxVelDrift) maxVelDrift = velDelta;
    const slipAng = Math.atan2(-car.lateralSpeed, Math.max(1.0, car.speed));
    if (slipAng < minSlipAngle) minSlipAngle = slipAng;
  }

  // Must travel in a straight line AND keep the body turned sideways like a real drift!
  assert.ok(maxVelDrift <= 0.05, `Expected straight-line trajectory during counter-steer, maxVelDrift=${maxVelDrift.toFixed(4)} rad`);
  assert.ok(minSlipAngle >= 0.22, `Car straightened out instead of keeping sideways drift pose! minSlipAngle=${minSlipAngle.toFixed(3)} rad`);
  assert.ok(car.lateralSpeed <= -3.0, `Expected sustained sideways slip during straight drift, lat=${car.lateralSpeed.toFixed(2)}`);
  assert.ok(car.speed > 10, `Straight sideways drift should keep forward momentum, speed=${car.speed.toFixed(2)}`);

  // Steering back toward the drift start side (+1) smoothly resumes curving right
  const velAngleBeforeResume = getVelAngle(car);
  const headingBeforeResume = car.heading;
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(car, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(car.driftHoldBeta, 0, 'driftHoldBeta must clear when steering back into original drift side');
  assert.ok(
    normalizeAngle(getVelAngle(car) - velAngleBeforeResume) > 0.12,
    `Resuming right steer must curve trajectory right, delta=${normalizeAngle(getVelAngle(car) - velAngleBeforeResume).toFixed(3)}`
  );
  assert.ok(
    normalizeAngle(car.heading - headingBeforeResume) > 0.15,
    'Resuming right steer must rotate chassis right cleanly'
  );
});

test('car drift: counter-steering opposite to a left drift holds sideways pose straight, and unlocks on release', () => {
  const car = makeVehicle('sedan', 22);
  // Initiate a left drift (-1)
  for (let i = 0; i < 28; i++) {
    stepVehiclePhysics(car, 1, -1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(car.driftLockDir, -1);
  assert.ok(car.lateralSpeed > 2.0);

  const velAngleAtSwitch = getVelAngle(car);
  let maxVelDrift = 0;
  let minSlipAngle = Infinity;

  // Hold full opposite steer (RIGHT = +1) for 1.5s
  for (let i = 0; i < 90; i++) {
    stepVehiclePhysics(car, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    const velDelta = Math.abs(normalizeAngle(getVelAngle(car) - velAngleAtSwitch));
    if (velDelta > maxVelDrift) maxVelDrift = velDelta;
    const slipAng = Math.atan2(car.lateralSpeed, Math.max(1.0, car.speed));
    if (slipAng < minSlipAngle) minSlipAngle = slipAng;
  }

  assert.ok(maxVelDrift <= 0.05, `Expected straight-line trajectory during left counter-steer, maxVelDrift=${maxVelDrift.toFixed(4)}`);
  assert.ok(minSlipAngle >= 0.22, `Car straightened out instead of keeping left sideways drift pose! minSlipAngle=${minSlipAngle.toFixed(3)}`);
  assert.ok(car.lateralSpeed >= 3.0, `Expected sustained left sideways slip, lat=${car.lateralSpeed.toFixed(2)}`);

  // Release handbrake and settle -> unlocks normal driving in either direction
  for (let i = 0; i < 28; i++) {
    stepVehiclePhysics(car, 0.8, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(car.driftLockDir, 0);
  assert.equal(car.driftHoldBeta, 0);

  const hBefore = car.heading;
  for (let i = 0; i < 30; i++) {
    stepVehiclePhysics(car, 0.8, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(normalizeAngle(car.heading - hBefore) > 0.25, 'Normal right turn must work freely after drift exit');
});

test('moto drift: counter-steering opposite to a right drift holds sideways drift pose straight and resumes right', () => {
  const moto = makeVehicle('moto', 20);
  for (let i = 0; i < 28; i++) {
    stepVehiclePhysics(moto, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(moto.driftLockDir, 1);
  assert.ok(moto.lateralSpeed < -1.5);

  const velAngleAtSwitch = getVelAngle(moto);
  let maxVelDrift = 0;
  let minSlipAngle = Infinity;

  for (let i = 0; i < 90; i++) {
    stepVehiclePhysics(moto, 1, -1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    const velDelta = Math.abs(normalizeAngle(getVelAngle(moto) - velAngleAtSwitch));
    if (velDelta > maxVelDrift) maxVelDrift = velDelta;
    const slipAng = Math.atan2(-moto.lateralSpeed, Math.max(1.0, moto.speed));
    if (slipAng < minSlipAngle) minSlipAngle = slipAng;
  }

  assert.ok(maxVelDrift <= 0.05, `Expected straight-line moto drift trajectory, maxVelDrift=${maxVelDrift.toFixed(4)}`);
  assert.ok(minSlipAngle >= 0.20, `Moto straightened out instead of keeping sideways drift pose! minSlipAngle=${minSlipAngle.toFixed(3)}`);
  assert.ok(moto.lateralSpeed <= -2.0, `Expected sustained moto sideways slip, lat=${moto.lateralSpeed.toFixed(2)}`);

  const velBeforeResume = getVelAngle(moto);
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(moto, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    normalizeAngle(getVelAngle(moto) - velBeforeResume) > 0.12,
    'Moto must resume curving right smoothly when steering back into the drift'
  );
});

test('drift stops immediately on the very tick handbrake is released (cars and motos)', () => {
  for (const kind of ['sedan', 'moto'] as const) {
    const v = makeVehicle(kind, 22);
    // Build active sideways drift with counter-steer hold
    for (let i = 0; i < 24; i++) {
      stepVehiclePhysics(v, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    }
    stepVehiclePhysics(v, 1, -1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    assert.equal(v.driftSlideBlend, 1.0);
    assert.equal(v.driftLockDir, 1);
    assert.ok((v.driftHoldBeta ?? 0) > 0.2);

    // Release handbrake while still holding throttle + steer -> drift state must end IMMEDIATELY
    stepVehiclePhysics(v, 1, -1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    assert.equal(v.driftSlideBlend, 0, `${kind} driftSlideBlend must drop to 0 immediately on handbrake release`);
    assert.equal(v.driftLockDir, 0, `${kind} driftLockDir must clear immediately on handbrake release`);
    assert.equal(v.driftHoldBeta, 0, `${kind} driftHoldBeta must clear immediately on handbrake release`);
  }
});

test('car drift: joystick left overrides slight rightward car slip, turns into left angle, and then blocks turning right while drifting', () => {
  const car = makeVehicle('sedan', 22);
  // Start slightly angled/sliding right WITHOUT handbrake (normal slight right corner)
  for (let i = 0; i < 12; i++) {
    stepVehiclePhysics(car, 1, 0.8, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  car.lateralSpeed = -1.8;
  assert.equal(car.driftLockDir ?? 0, 0);

  const headingAtDriftStart = car.heading;
  // Move joystick LEFT (-1) and press handbrake/drift
  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(car, 1, -1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }

  assert.equal(car.driftLockDir, -1, 'driftLockDir must follow joystick LEFT even when car was slipping slightly right');
  assert.ok(
    normalizeAngle(car.heading - headingAtDriftStart) < -0.25,
    `Car must be permitted to turn LEFT into the drift angle, delta=${normalizeAngle(car.heading - headingAtDriftStart).toFixed(3)}`
  );
  assert.ok(car.lateralSpeed > 2.0, `Car must settle into left drift slip, lat=${car.lateralSpeed.toFixed(2)}`);

  // Once at the left drift angle, keeping handbrake held and pushing RIGHT must NOT turn right
  const velAngleAtRightAttempt = getVelAngle(car);
  let maxVelDrift = 0;
  for (let i = 0; i < 60; i++) {
    stepVehiclePhysics(car, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    const velDelta = normalizeAngle(getVelAngle(car) - velAngleAtRightAttempt);
    if (velDelta > maxVelDrift) maxVelDrift = velDelta;
  }
  assert.equal(car.driftLockDir, -1, 'driftLockDir must stay locked LEFT while handbrake remains held');
  assert.ok(maxVelDrift <= 0.05, `Car must NOT turn right while holding left drift, maxVelDrift=${maxVelDrift.toFixed(4)}`);
});

test('moto drift: joystick left overrides slight rightward bike slip, turns into left angle, and then blocks turning right while drifting', () => {
  const moto = makeVehicle('moto', 20);
  // Seed slight rightward slip & turn before engaging drift
  for (let i = 0; i < 8; i++) {
    stepVehiclePhysics(moto, 1, 0.7, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  moto.lateralSpeed = -1.6;
  assert.equal(moto.driftLockDir ?? 0, 0);

  const headingAtDriftStart = moto.heading;
  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(moto, 1, -1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }

  assert.equal(moto.driftLockDir, -1, 'moto driftLockDir must follow joystick LEFT even when slipping slightly right');
  assert.ok(
    normalizeAngle(moto.heading - headingAtDriftStart) < -0.2,
    `Moto must turn LEFT into drift angle, delta=${normalizeAngle(moto.heading - headingAtDriftStart).toFixed(3)}`
  );
  assert.ok(moto.lateralSpeed > 1.5, `Moto must settle into left drift slip, lat=${moto.lateralSpeed.toFixed(2)}`);

  const velAngleAtRightAttempt = getVelAngle(moto);
  let maxVelDrift = 0;
  for (let i = 0; i < 60; i++) {
    stepVehiclePhysics(moto, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    const velDelta = normalizeAngle(getVelAngle(moto) - velAngleAtRightAttempt);
    if (velDelta > maxVelDrift) maxVelDrift = velDelta;
  }
  assert.equal(moto.driftLockDir, -1);
  assert.ok(maxVelDrift <= 0.05, `Moto must NOT turn right while holding left drift, maxVelDrift=${maxVelDrift.toFixed(4)}`);
});

