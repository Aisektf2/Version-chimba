import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LANDING_ASSIST_WINDOW_SEC,
  computeHiddenLandingAssistTorqueInPlace,
  createLandingAssistTorqueScratch,
  stepLandingAssistTimer,
} from './vehicleLandingAssist';
import { stepWheelDrivenVehiclePhysics } from './vehicleImpactPhysics';
import { createInitialVehicles } from './worldInit';
import { metersXZToLatLng } from './geo';
import type { Vehicle } from './types';

function makeRollVehicle(
  overrides: Partial<Vehicle>
): Vehicle {
  const ll = metersXZToLatLng(0, 0);
  return {
    ...createInitialVehicles()[0],
    id: 'assist-test-car',
    kind: 'sedan',
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 14,
    lateralSpeed: 0,
    verticalY: 0.45,
    bodyY: 0.45,
    verticalVel: -4.2,
    bodyPitch: 0,
    bodyRoll: 0.65,
    pitchVel: 0,
    rollVel: 2.2,
    groundedWheelCount: 0,
    wasAirborne: true,
    hp: 240,
    maxHp: 240,
    occupiedBy: 'player',
    onFire: false,
    exploded: false,
    waterDamaged: false,
    ...overrides,
  } as Vehicle;
}

test('stepLandingAssistTimer arms only for eligible airborne player cars and decays on ground', () => {
  assert.equal(stepLandingAssistTimer(0, true, true, 1 / 60), LANDING_ASSIST_WINDOW_SEC);
  assert.equal(stepLandingAssistTimer(1.0, true, false, 0.25), 0.75);
  assert.equal(stepLandingAssistTimer(0.1, true, false, 0.25), 0);
  assert.equal(stepLandingAssistTimer(2.0, false, true, 1 / 60), 0);
  assert.equal(stepLandingAssistTimer(2.0, false, false, 1 / 60), 0);
});

test('hidden landing assist applies subtle wheel-down torque only during active player post-airborne spins', () => {
  const out = createLandingAssistTorqueScratch();

  // Rolled right (+0.9 rad): m01 = 0, upY = cos(0.9), m21 = sin(0.9) > 0
  // Wheel-down rotation requires negative wxSpin (tauX < 0)
  const roll = 0.9;
  computeHiddenLandingAssistTorqueInPlace(
    {
      isPlayerDriven: true,
      isMoto: false,
      assistTimerSec: LANDING_ASSIST_WINDOW_SEC,
      contactCorners: 1,
      upY: Math.cos(roll),
      m01: 0,
      m21: Math.sin(roll),
      wxSpin: -1.8,
      wzSpin: 0,
      gravity: 24.5,
      heightAboveGround: 0.2,
    },
    out
  );
  assert.ok(out.tauX < 0, `expected negative tauX to push right-rolled car toward wheels, got ${out.tauX}`);
  assert.ok(Math.abs(out.tauX) < 40, `assist nudge must stay subtle, got ${out.tauX}`);
  assert.ok(out.tipUpYBias < 0, 'active post-airborne spin should slightly shift tip threshold toward wheels');

  // Non-player vehicle gets zero assist
  computeHiddenLandingAssistTorqueInPlace(
    {
      isPlayerDriven: false,
      isMoto: false,
      assistTimerSec: LANDING_ASSIST_WINDOW_SEC,
      contactCorners: 1,
      upY: Math.cos(roll),
      m01: 0,
      m21: Math.sin(roll),
      wxSpin: -1.8,
      wzSpin: 0,
      gravity: 24.5,
      heightAboveGround: 0.2,
    },
    out
  );
  assert.equal(out.tauX, 0);
  assert.equal(out.tauZ, 0);
  assert.equal(out.tipUpYBias, 0);

  // Motorcycle gets zero assist
  computeHiddenLandingAssistTorqueInPlace(
    {
      isPlayerDriven: true,
      isMoto: true,
      assistTimerSec: LANDING_ASSIST_WINDOW_SEC,
      contactCorners: 1,
      upY: Math.cos(roll),
      m01: 0,
      m21: Math.sin(roll),
      wxSpin: -1.8,
      wzSpin: 0,
      gravity: 24.5,
      heightAboveGround: 0.2,
    },
    out
  );
  assert.equal(out.tauX, 0);

  // Settled flat on roof with minimal spin gets zero assist (no magical unflip)
  computeHiddenLandingAssistTorqueInPlace(
    {
      isPlayerDriven: true,
      isMoto: false,
      assistTimerSec: LANDING_ASSIST_WINDOW_SEC,
      contactCorners: 4,
      upY: -0.96,
      m01: 0,
      m21: 0.2,
      wxSpin: 0.05,
      wzSpin: 0.05,
      gravity: 24.5,
      heightAboveGround: 0.0,
    },
    out
  );
  assert.equal(out.tauX, 0);
  assert.equal(out.tauZ, 0);
  assert.equal(out.tipUpYBias, 0);
});

test('borderline post-airborne tumbles land on wheels significantly more often for the player than without assist', () => {
  const flat = () => 0;
  let playerUpright = 0;
  let npcUpright = 0;

  const scenarios: Array<{ roll0: number; rollVel0: number; pitch0: number; pitchVel0: number; speed: number }> = [];
  for (const roll0 of [0.95, 1.15, 1.35, 1.55, 1.75]) {
    for (const rollVel0 of [1.6, 2.8, 4.0, -2.5]) {
      scenarios.push({ roll0, rollVel0, pitch0: 0, pitchVel0: 0, speed: 12 });
    }
  }
  for (const pitch0 of [0.95, 1.2, 1.45]) {
    for (const pitchVel0 of [2.0, 3.6, -2.4]) {
      scenarios.push({ roll0: 0, rollVel0: 0, pitch0, pitchVel0, speed: 14 });
    }
  }

  for (const s of scenarios) {
    const pCar = makeRollVehicle({
      occupiedBy: 'player',
      bodyRoll: s.roll0,
      rollVel: s.rollVel0,
      bodyPitch: s.pitch0,
      pitchVel: s.pitchVel0,
      speed: s.speed,
    });
    const nCar = makeRollVehicle({
      occupiedBy: 'npc',
      bodyRoll: s.roll0,
      rollVel: s.rollVel0,
      bodyPitch: s.pitch0,
      pitchVel: s.pitchVel0,
      speed: s.speed,
    });

    for (let i = 0; i < 360; i++) {
      stepWheelDrivenVehiclePhysics(pCar, i * 0.15, 0, 1 / 60, flat);
      stepWheelDrivenVehiclePhysics(nCar, i * 0.15, 0, 1 / 60, flat);
    }

    const pUpY = Math.cos(pCar.bodyPitch ?? 0) * Math.cos(pCar.bodyRoll ?? 0);
    const nUpY = Math.cos(nCar.bodyPitch ?? 0) * Math.cos(nCar.bodyRoll ?? 0);
    if (pUpY > 0.72) playerUpright++;
    if (nUpY > 0.72) npcUpright++;
  }

  assert.ok(
    playerUpright > npcUpright,
    `expected hidden airborne assist to increase upright wheel landings (player=${playerUpright}, npc=${npcUpright} out of ${scenarios.length})`
  );
  // Must stay subtle, not force 100% of every extreme inverted flip upright.
  assert.ok(
    playerUpright < scenarios.length || npcUpright === scenarios.length,
    `assist should stay subtle rather than unconditionally righting every scenario (player=${playerUpright}/${scenarios.length})`
  );
});
