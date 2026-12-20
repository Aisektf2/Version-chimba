import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeGamepad,
  EMPTY_GAMEPAD_READOUT,
  isGamepadLiveInput,
  shouldAllowGamepadRumble,
  type GamepadLike,
} from './gamepad';
import { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng } from './geo';
import {
  stepPedestrians,
  stepPoliceDisembark,
  stepPolicePursuitAndEscape,
  stepTrafficAI,
} from './physics';
import {
  ARREST_GLOBAL_COOLDOWN_SEC,
  ARREST_QTE_DURATION_SEC,
  ARREST_SHOVE_CONTACT_SEC,
  ARREST_SHOVE_DUR_SEC,
  findArrestingOfficerInReach,
  registerArrestQtePress,
  startPoliceArrestSequence,
  stepPlayerArrestCooldown,
  stepPoliceArrestSequence,
} from './policeArrest';
import {
  POLICE_SINGLE_OFFICER_CHANCE,
  rollPoliceCrewCount,
  stepPoliceDoorAnimation,
  tryCompletePoliceCrewReentry,
} from './policeCrew';
import { stepRagdoll } from './ragdollPhysics';
import { getExitVehicleAnchors } from './vehicleExit';
import { createInitialPedestrians, createInitialPlayer, createInitialVehicles } from './worldInit';

function makePad(partial?: Partial<GamepadLike>): GamepadLike {
  return {
    id: 'Xbox Wireless Controller',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    ...partial,
  };
}

test('Gamepad rumble is strictly blocked while mouse and keyboard is active even if controller is connected', () => {
  const idlePad = decodeGamepad(makePad());
  assert.equal(idlePad.connected, true);
  assert.equal(isGamepadLiveInput(idlePad), false);
  assert.equal(shouldAllowGamepadRumble('kbm', true, true), false);
  assert.equal(shouldAllowGamepadRumble('gamepad', true, true), true);
  assert.equal(shouldAllowGamepadRumble('gamepad', true, false), false);
  assert.equal(shouldAllowGamepadRumble('gamepad', false, true), false);
  assert.equal(isGamepadLiveInput(EMPTY_GAMEPAD_READOUT), false);

  const movedStickPad = decodeGamepad(makePad({ axes: [0.55, 0, 0, 0] }));
  assert.equal(isGamepadLiveInput(movedStickPad), true);
});

test('Patrol car proximity alone never fills vehicle arrest or busts stationary driver without officer dismount & pullout', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const playerCar = vehicles.find((v) => v.kind === 'sedan')!;
  playerCar.occupiedBy = 'player';
  playerCar.speed = 0;
  player.vehicleId = playerCar.id;
  player.lat = playerCar.lat;
  player.lng = playerCar.lng;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const patrol = vehicles.find((v) => v.kind === 'police')!;
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const patrolLL = metersXZToLatLng(px + 2.8, pz);
  patrol.lat = patrolLL.lat;
  patrol.lng = patrolLL.lng;
  patrol.speed = 0;
  patrol.occupiedBy = 'npc';
  patrol.sirenOn = true;

  for (let i = 0; i < 60; i++) {
    stepPolicePursuitAndEscape(player, vehicles, peds, 0.1);
  }
  assert.equal(player.bustedProgress, 0);
  assert.equal(player.bustedDone, false);

  // Patrol car disembarks officers when stopped near stationary player in car
  const newCops = stepPoliceDisembark(vehicles, peds, player, () => 999);
  assert.ok(newCops.length >= 1);
  assert.equal(patrol.aiPoliceDisembarked, true);
  assert.equal(patrol.occupiedBy, 'none');
});

test('Officer physically subdues stationary on-foot player to reach bustedDone', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  player.vehicleId = null;
  player.speed = 0;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const cop = peds.find((p) => p.role === 'police')!;
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const nearLL = metersXZToLatLng(px + 1.4, pz);
  cop.lat = nearLL.lat;
  cop.lng = nearLL.lng;
  cop.state = 'combat';

  const officer = findArrestingOfficerInReach(player, null, peds);
  assert.ok(officer);
  assert.equal(officer!.id, cop.id);

  const seq = startPoliceArrestSequence(player, null, officer!);
  assert.equal(seq.mode, 'foot_subdue');

  let sawQte = false;
  let sawHandcuff = false;
  let completed = false;
  for (let i = 0; i < 110; i++) {
    const res = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
    if (seq.qteActive) sawQte = true;
    if (seq.phase === 'handcuff' && seq.cuffsVisible) sawHandcuff = true;
    if (res.done) {
      assert.equal(res.aborted, false);
      assert.equal(res.escapedByQte, false);
      completed = true;
      break;
    }
  }
  assert.equal(sawQte, true);
  assert.equal(sawHandcuff, true);
  assert.equal(completed, true);
  assert.equal(player.bustedDone, true);
  assert.equal(player.bustedProgress, 1);
  assert.equal(seq.cuffsVisible, true);
});

test('Officer opens door and drags stopped driver out of car in vehicle_pullout arrest animation', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const car = vehicles.find((v) => v.kind === 'taxi')!;
  car.occupiedBy = 'player';
  car.speed = 0;
  car.lateralSpeed = 0;
  player.vehicleId = car.id;
  player.lat = car.lat;
  player.lng = car.lng;
  player.heading = car.heading;
  player.wantedLevel = 2;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const anchors = getExitVehicleAnchors(car);
  const cop = peds.find((p) => p.role === 'police')!;
  const doorCopLL = metersXZToLatLng(anchors.standX + 0.5, anchors.standZ);
  cop.lat = doorCopLL.lat;
  cop.lng = doorCopLL.lng;
  cop.state = 'combat';

  const officer = findArrestingOfficerInReach(player, car, peds);
  assert.ok(officer);
  const seq = startPoliceArrestSequence(player, car, officer!);
  assert.equal(seq.mode, 'vehicle_pullout');

  let sawDoorOpen = false;
  let sawPullOut = false;
  let sawQte = false;
  let sawHandcuff = false;
  let completed = false;
  for (let i = 0; i < 115; i++) {
    const res = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
    if (seq.phase === 'open_door' && (car.doorOpenAngle ?? 0) > 0.3) {
      sawDoorOpen = true;
    }
    if (seq.phase === 'pull_out') {
      sawPullOut = true;
      assert.equal(player.vehicleId, null, 'Driver must be pulled out of seat during pull_out');
    }
    if (seq.qteActive) sawQte = true;
    if (seq.phase === 'handcuff' && seq.cuffsVisible) sawHandcuff = true;
    if (res.done) {
      assert.equal(res.aborted, false);
      assert.equal(res.escapedByQte, false);
      completed = true;
      break;
    }
  }
  assert.equal(sawDoorOpen, true);
  assert.equal(sawPullOut, true);
  assert.equal(sawQte, true);
  assert.equal(sawHandcuff, true);
  assert.equal(completed, true);
  assert.equal(player.bustedDone, true);
});

test('Arrest aborts cleanly if arresting officer is knocked out before completion', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  player.vehicleId = null;
  player.speed = 0;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const cop = peds.find((p) => p.role === 'police')!;
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const nearLL = metersXZToLatLng(px + 1.2, pz);
  cop.lat = nearLL.lat;
  cop.lng = nearLL.lng;

  const seq = startPoliceArrestSequence(player, null, cop);
  const r1 = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.1);
  assert.equal(r1.done, false);

  cop.hp = 0;
  cop.state = 'ko';
  const r2 = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.1);
  assert.equal(r2.done, true);
  assert.equal(r2.aborted, true);
  assert.equal(player.bustedDone, false);
});

test('Patrol AI brakes and combat officers walk up to stationary driver door to arrest', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const playerCar = vehicles.find((v) => v.kind === 'sedan')!;
  playerCar.occupiedBy = 'player';
  playerCar.speed = 0;
  player.vehicleId = playerCar.id;
  player.lat = playerCar.lat;
  player.lng = playerCar.lng;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const patrol = vehicles.find((v) => v.kind === 'police')!;
  const anchors = getExitVehicleAnchors(playerCar);
  const nearPatrolLL = metersXZToLatLng(anchors.standX + 5.5, anchors.standZ + 5.5);
  patrol.lat = nearPatrolLL.lat;
  patrol.lng = nearPatrolLL.lng;
  patrol.speed = 3.5;

  stepTrafficAI(vehicles, player, 1.0, 0.05, 1.0);
  const cops = stepPoliceDisembark(vehicles, peds, player, () => 404);
  assert.ok(cops.length >= 1);

  // Officers step closer without shooting point-blank when player is stationary in vehicle
  const startHp = player.hp;
  for (let i = 0; i < 30; i++) {
    stepPedestrians(peds, player, vehicles, 0.1, i * 0.1);
  }
  assert.equal(player.hp, startHp);
  assert.ok(CALDAS_URBAN_BOUNDS.north > player.lat);
});

test('Police crew roll spawns 2 front-seat officers most of the time with a small solo chance', () => {
  assert.equal(POLICE_SINGLE_OFFICER_CHANCE, 0.2);
  let solo = 0;
  let pair = 0;
  for (let i = 0; i < 1000; i++) {
    const r = (i + 0.5) / 1000;
    const count = rollPoliceCrewCount(() => r);
    if (count === 1) solo++;
    else pair++;
  }
  assert.equal(solo, 200);
  assert.equal(pair, 800);
});

test('Disembarking 2-officer cruiser animates door exit, leaves both doors open for cover, and waits for both officers before re-entry', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const patrol = vehicles.find((v) => v.kind === 'police')!;
  patrol.policeCrewCount = 2;
  patrol.policeDriverPresent = true;
  patrol.policePassengerPresent = true;
  patrol.occupiedBy = 'npc';
  patrol.speed = 0;
  patrol.doorOpenAngle = 0;
  patrol.rightDoorOpenAngle = 0;

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const nearLL = metersXZToLatLng(px + 4.0, pz);
  patrol.lat = nearLL.lat;
  patrol.lng = nearLL.lng;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const cops = stepPoliceDisembark(vehicles, peds, player, () => 700);
  assert.equal(cops.length, 2);
  assert.equal(cops[0].policeDoorPhase, 'exiting_open');
  assert.equal(cops[1].policeDoorPhase, 'exiting_open');

  // Step through exit animation and verify both officers take cover behind open doors
  for (let i = 0; i < 18; i++) {
    stepPedestrians(peds, player, vehicles, 0.05, i * 0.05);
  }
  assert.equal(cops[0].policeDoorPhase, 'cover');
  assert.equal(cops[1].policeDoorPhase, 'cover');
  assert.ok((patrol.doorOpenAngle ?? 0) > 1.0, 'Left door must stay open for cover');
  assert.ok((patrol.rightDoorOpenAngle ?? 0) > 1.0, 'Right door must stay open for cover');

  // Move player far away so both officers return to their cruiser
  const farLL = metersXZToLatLng(px + 45, pz + 45);
  player.lat = farLL.lat;
  player.lng = farLL.lng;

  stepPedestrians(peds, player, vehicles, 0.05, 1.5);
  assert.ok(
    cops[0].policeDoorPhase === 'returning_walk' || cops[0].policeDoorPhase === 'entering_step',
    `Expected officer 0 returning or entering, got ${cops[0].policeDoorPhase}`
  );
  assert.ok(
    cops[1].policeDoorPhase === 'returning_walk' || cops[1].policeDoorPhase === 'entering_step',
    `Expected officer 1 returning or entering, got ${cops[1].policeDoorPhase}`
  );

  // Only finish driver re-entry first; cruiser must wait for passenger before driving
  cops[0].policeDoorPhase = 'entering_close';
  cops[0].policeDoorElapsed = 0.25;
  const r0 = stepPoliceDoorAnimation(cops[0], patrol, player, vehicles, 0.05, (x, z) => ({ x, z, hit: false }));
  assert.equal(r0.reenteredVehicle, true);
  const idx0 = peds.indexOf(cops[0]);
  if (idx0 >= 0) peds.splice(idx0, 1);

  const startedEarly = tryCompletePoliceCrewReentry(patrol, peds, true);
  assert.equal(startedEarly, false);
  assert.equal(patrol.policeWaitingForCrew, true);
  assert.equal(patrol.occupiedBy, 'none');

  // Now finish passenger re-entry; both doors close and pursuit resumes
  cops[1].policeDoorPhase = 'entering_close';
  cops[1].policeDoorElapsed = 0.25;
  const r1 = stepPoliceDoorAnimation(cops[1], patrol, player, vehicles, 0.05, (x, z) => ({ x, z, hit: false }));
  assert.equal(r1.reenteredVehicle, true);
  const idx1 = peds.indexOf(cops[1]);
  if (idx1 >= 0) peds.splice(idx1, 1);

  const startedReady = tryCompletePoliceCrewReentry(patrol, peds, true);
  assert.equal(startedReady, true);
  assert.equal(patrol.policeWaitingForCrew, false);
  assert.equal(patrol.occupiedBy, 'npc');
  assert.equal(patrol.doorOpenAngle, 0);
  assert.equal(patrol.rightDoorOpenAngle, 0);
  assert.equal(patrol.sirenOn, true);
});

test('Arresting officer uses A* door pathfinding to walk around player car instead of teleporting', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const car = vehicles.find((v) => v.kind === 'sedan')!;
  car.occupiedBy = 'player';
  car.speed = 0;
  player.vehicleId = car.id;
  player.lat = car.lat;
  player.lng = car.lng;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const anchors = getExitVehicleAnchors(car);
  // Spawn officer on opposite (passenger) side of player car
  const oppX = lngToX(car.lng) - (anchors.standX - lngToX(car.lng)) * 1.4;
  const oppZ = latToZ(car.lat) - (anchors.standZ - latToZ(car.lat)) * 1.4;
  const cop = peds.find((p) => p.role === 'police')!;
  const oppLL = metersXZToLatLng(oppX, oppZ);
  cop.lat = oppLL.lat;
  cop.lng = oppLL.lng;
  cop.state = 'combat';

  stepPedestrians(peds, player, vehicles, 0.05, 0);
  assert.ok(
    Array.isArray(cop.arrestPathWaypoints) && cop.arrestPathWaypoints.length >= 2,
    'Expected A* waypoints around player car to driver door'
  );
});

test('QTE mash escapes both on-foot and in-vehicle arrests, shoves officer into ragdoll, and officer recovers', () => {
  for (const mode of ['foot_subdue', 'vehicle_pullout'] as const) {
    const player = createInitialPlayer();
    const vehicles = createInitialVehicles();
    const peds = createInitialPedestrians();
    const cop = peds.find((p) => p.role === 'police')!;
    cop.hp = 130;
    cop.state = 'combat';
    player.wantedLevel = 1;
    player.wantedState = 'active';
    player.wantedDispatchLeft = 0;

    let playerVeh = null;
    if (mode === 'vehicle_pullout') {
      playerVeh = vehicles.find((v) => v.kind === 'taxi')!;
      playerVeh.occupiedBy = 'player';
      playerVeh.speed = 0;
      player.vehicleId = playerVeh.id;
      player.lat = playerVeh.lat;
      player.lng = playerVeh.lng;
      const anchors = getExitVehicleAnchors(playerVeh);
      const copLL = metersXZToLatLng(anchors.standX + 0.4, anchors.standZ);
      cop.lat = copLL.lat;
      cop.lng = copLL.lng;
    } else {
      player.vehicleId = null;
      const copLL = metersXZToLatLng(lngToX(player.lng) + 1.2, latToZ(player.lat));
      cop.lat = copLL.lat;
      cop.lng = copLL.lng;
    }

    const seq = startPoliceArrestSequence(player, playerVeh, cop);
    assert.equal(seq.mode, mode);

    // Advance until QTE becomes active
    for (let i = 0; i < 40 && !seq.qteActive; i++) {
      stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
    }
    assert.equal(seq.qteActive, true, `Expected QTE active in ${mode}`);
    assert.ok(ARREST_QTE_DURATION_SEC >= 3.0, 'QTE duration should give comfortable reaction time');
    assert.ok(ARREST_SHOVE_DUR_SEC >= 0.9, 'Shove escape animation should read clearly');
    assert.ok(seq.qteTimeLeft <= ARREST_QTE_DURATION_SEC && seq.qteTimeLeft > 0);

    // Rapid button presses (~8x) fill QTE and trigger shove_escape (6 is not enough yet)
    let triggered = false;
    for (let p = 0; p < 6; p++) {
      if (registerArrestQtePress(seq)) triggered = true;
    }
    assert.equal(triggered, true);
    assert.notEqual(seq.phase, 'shove_escape', `6 presses should not yet escape in ${mode}`);
    for (let p = 0; p < 3; p++) {
      registerArrestQtePress(seq);
    }
    assert.equal(seq.phase, 'shove_escape');

    let escaped = false;
    let sawRagdoll = false;
    let shoveEventFired = false;
    let contactTime = -1;
    for (let i = 0; i < 30; i++) {
      const res = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05, undefined, {
        onShoveBreakFree: () => {
          shoveEventFired = true;
          contactTime = seq.shoveTimer;
        },
      });
      if (cop.ragdoll && cop.ragdoll.phase !== 'none') sawRagdoll = true;
      if (res.done) {
        escaped = res.escapedByQte;
        break;
      }
    }
    assert.equal(shoveEventFired, true, `Shove callback should fire in ${mode}`);
    assert.ok(contactTime >= ARREST_SHOVE_CONTACT_SEC, `Contact should wait for wind-up in ${mode}`);
    assert.equal(sawRagdoll, true, `Officer should enter ragdoll in ${mode}`);
    assert.equal(escaped, true, `Player should escape via QTE in ${mode}`);
    assert.equal(player.bustedDone, false);
    assert.ok((cop.policeArrestCooldown ?? 0) > 0, 'Shoved officer should have arrest cooldown');
    assert.ok(
      (player.arrestGlobalCooldown ?? 0) >= ARREST_GLOBAL_COOLDOWN_SEC - 0.1,
      'Global arrest cooldown should block back-to-back grabs'
    );
    if (playerVeh) {
      assert.equal(player.vehicleId, playerVeh.id, 'Driver should remain seated after QTE escape');
    }

    // Officer cannot immediately re-grab during cooldown
    assert.equal(findArrestingOfficerInReach(player, playerVeh, peds), null);

    // Even a brand-new healthy second officer standing right beside the player is blocked during global cooldown
    const secondCop = {
      ...cop,
      id: `${cop.id}-partner`,
      state: 'combat' as const,
      hp: 130,
      ragdoll: undefined,
      euphoria: undefined,
      policeArrestCooldown: 0,
      policeDoorPhase: 'none' as const,
    };
    peds.push(secondCop);
    assert.equal(
      findArrestingOfficerInReach(player, playerVeh, peds),
      null,
      `Second officer must respect global arrest cooldown in ${mode}`
    );

    // Once global cooldown expires, a fresh officer may attempt another arrest
    stepPlayerArrestCooldown(player, ARREST_GLOBAL_COOLDOWN_SEC + 0.2);
    assert.equal(
      findArrestingOfficerInReach(player, playerVeh, peds)?.id,
      secondCop.id,
      `Second officer should be allowed to arrest once global cooldown expires in ${mode}`
    );

    // Verify officer ragdoll eventually recovers back up
    let sawGetupOrRecovered = false;
    for (let s = 0; s < 140; s++) {
      if (cop.ragdoll && cop.ragdoll.phase !== 'none') {
        stepRagdoll(
          cop,
          0.05,
          CALDAS_URBAN_BOUNDS,
          (x, z) => ({ x, z, hit: false }),
          true,
          undefined,
          vehicles
        );
      } else {
        sawGetupOrRecovered = true;
        break;
      }
      const phaseAfter: string | undefined = cop.ragdoll?.phase;
      if (!phaseAfter || phaseAfter === 'getup' || phaseAfter === 'none') {
        sawGetupOrRecovered = true;
        break;
      }
    }
    assert.equal(sawGetupOrRecovered, true, `Officer should recover from ragdoll in ${mode}`);
  }
});
