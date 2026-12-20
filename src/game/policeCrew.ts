import {
  CALDAS_URBAN_BOUNDS,
  latToZ,
  lngToX,
  metersXZToLatLng,
} from './geo';
import type { Pedestrian, PlayerState, Vehicle } from './types';
import { planPathToVehicleDoor } from './vehicleApproach';
import { clamp } from './mathUtils';

/** Probability (0..1) that a police patrol car has only 1 officer instead of 2 */
export const POLICE_SINGLE_OFFICER_CHANCE = 0.2;

/** Distance (m) at which disembarked police officers give up on foot and run back to their car */
export const POLICE_REENTER_PLAYER_DIST_M = 20.5;
export const POLICE_REENTER_DRIVING_DIST_M = 14.5;

export const POLICE_EXIT_OPEN_DUR_SEC = 0.24;
export const POLICE_EXIT_STEP_DUR_SEC = 0.40;
export const POLICE_ENTER_STEP_DUR_SEC = 0.40;
export const POLICE_ENTER_CLOSE_DUR_SEC = 0.24;

export interface PoliceSeatAnchors {
  vx: number;
  vz: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  seatX: number;
  seatZ: number;
  standX: number;
  standZ: number;
  coverX: number;
  coverZ: number;
  outwardHeading: number;
  faceDoorHeading: number;
  doorOpenAngle: number;
}

function normAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  const twoPi = Math.PI * 2;
  let a = ((angle + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (a <= -Math.PI) a += twoPi;
  return a;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function lerpAngle(a: number, b: number, t: number): number {
  return normAngle(a + normAngle(b - a) * clamp(t, 0, 1));
}

function smoothstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Rolls the front-seat crew count for a police cruiser:
 * always 2 officers, with a small chance (~20%) of only 1 officer driving solo.
 */
export function rollPoliceCrewCount(rng: () => number = Math.random): 1 | 2 {
  return rng() < POLICE_SINGLE_OFFICER_CHANCE ? 1 : 2;
}

/**
 * Ensures a police vehicle has consistent crew metadata initialized.
 */
export function ensurePoliceCrewInitialized(
  v: Vehicle,
  rng: () => number = Math.random
): void {
  if (v.kind !== 'police') return;
  if (v.policeCrewCount !== 1 && v.policeCrewCount !== 2) {
    v.policeCrewCount = rollPoliceCrewCount(rng);
  }
  if (v.policeDriverPresent === undefined) {
    v.policeDriverPresent = v.occupiedBy === 'npc' && !v.aiPoliceDisembarked && !v.driverDead;
  }
  if (v.policePassengerPresent === undefined) {
    v.policePassengerPresent =
      v.policeCrewCount === 2 && v.occupiedBy === 'npc' && !v.aiPoliceDisembarked;
  }
}

/**
 * Computes world-XZ seat, outside-door stand, and tactical open-door cover positions
 * for either the driver ('left', -Z) or front passenger ('right', +Z) seat.
 */
export function getPoliceSeatAndDoorAnchors(
  v: Vehicle,
  side: 'left' | 'right'
): PoliceSeatAnchors {
  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  // Vehicle local -Z is left (driver); +Z is right (passenger)
  const leftX = Math.sin(v.heading);
  const leftZ = -Math.cos(v.heading);
  const sideX = side === 'left' ? leftX : -leftX;
  const sideZ = side === 'left' ? leftZ : -leftZ;

  const seatLocalX = 0.08;
  const standLocalX = -0.08;
  const seatLat = 0.36;
  const standLat = v.widthM * 0.5 + 0.72;
  // Cover point tucks just behind the swung-open front door panel (shielded by steel door)
  const coverLocalX = -0.34;
  const coverLat = v.widthM * 0.5 + 0.88;

  const doorOpenAngle =
    side === 'left' ? (v.doorOpenAngle ?? 0) : (v.rightDoorOpenAngle ?? 0);

  return {
    vx,
    vz,
    fwdX,
    fwdZ,
    sideX,
    sideZ,
    seatX: vx + fwdX * seatLocalX + sideX * seatLat,
    seatZ: vz + fwdZ * seatLocalX + sideZ * seatLat,
    standX: vx + fwdX * standLocalX + sideX * standLat,
    standZ: vz + fwdZ * standLocalX + sideZ * standLat,
    coverX: vx + fwdX * coverLocalX + sideX * coverLat,
    coverZ: vz + fwdZ * coverLocalX + sideZ * coverLat,
    outwardHeading: Math.atan2(sideZ, sideX),
    faceDoorHeading: Math.atan2(-sideZ, -sideX),
    doorOpenAngle,
  };
}

export function setPoliceDoorAngle(
  v: Vehicle,
  side: 'left' | 'right',
  angle: number
): void {
  const clamped = clamp(angle, 0, 1.24);
  if (side === 'left') {
    v.doorOpenAngle = clamped;
    v.leftDoorUnlatched = clamped > 0.02;
    v.leftDoorVel = 0;
  } else {
    v.rightDoorOpenAngle = clamped;
    v.rightDoorUnlatched = clamped > 0.02;
    v.rightDoorVel = 0;
  }
}

export function getPoliceDoorAngle(v: Vehicle, side: 'left' | 'right'): number {
  return side === 'left' ? (v.doorOpenAngle ?? 0) : (v.rightDoorOpenAngle ?? 0);
}

/**
 * Returns true if the patrol car still has live crew officers outside or mid-animation
 * so a 2-officer cruiser waits for its partner before pulling away.
 */
export function hasAliveCrewOutside(
  v: Vehicle,
  peds: ReadonlyArray<Pedestrian>
): boolean {
  for (let i = 0; i < peds.length; i++) {
    const p = peds[i];
    if (
      p.role === 'police' &&
      p.sourceVehicleId === v.id &&
      p.state !== 'ko' &&
      (p.hp ?? 130) > 0
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether all living officers of this patrol car are back in their seats
 * and their doors are shut so the vehicle can start driving again.
 */
export function tryCompletePoliceCrewReentry(
  v: Vehicle,
  peds: ReadonlyArray<Pedestrian>,
  wantedActive: boolean
): boolean {
  if (v.kind !== 'police' || v.occupiedBy === 'player' || v.hp <= 0) return false;
  if (!v.aiPoliceDisembarked && !v.policeWaitingForCrew) return false;

  // Wait if any living officer from this cruiser is still outside or finishing door close
  if (hasAliveCrewOutside(v, peds)) {
    v.policeWaitingForCrew = true;
    v.occupiedBy = 'none';
    v.speed = 0;
    v.handbraking = true;
    return false;
  }

  const driverIn = Boolean(v.policeDriverPresent);
  const passengerIn = Boolean(v.policePassengerPresent);
  if (!driverIn && !passengerIn) {
    // Both officers killed/incapacitated; cruiser stays empty
    v.policeWaitingForCrew = false;
    return false;
  }

  // If only passenger survived and re-entered, shift them over to driver seat to pursue
  if (!driverIn && passengerIn) {
    v.policeDriverPresent = true;
    v.policePassengerPresent = false;
    v.policeCrewCount = 1;
  }

  // Close only doors whose seated officer is back inside; if a partner fell outside, their door can stay ajar!
  if (v.policeDriverPresent) {
    v.doorOpenAngle = 0;
    v.leftDoorUnlatched = false;
    v.leftDoorVel = 0;
  }
  if (v.policePassengerPresent) {
    v.rightDoorOpenAngle = 0;
    v.rightDoorUnlatched = false;
    v.rightDoorVel = 0;
  }
  v.policeWaitingForCrew = false;
  v.aiPoliceDisembarked = false;
  v.occupiedBy = 'npc';
  v.doorLocked = false;
  v.wasEverOccupied = true;
  v.handbraking = false;
  v.braking = false;
  v.sirenOn = wantedActive;
  v.aiPoliceBoostTimer = wantedActive ? 6.5 : 0;
  v.aiPursuitRouteTimer = 0;
  return true;
}

/**
 * Returns true if a disembarked officer should abort foot chase and run back to their
 * patrol car because the wanted player moved too far away (or sped off in a vehicle).
 */
export function shouldOfficerReturnToVehicle(
  officer: Pedestrian,
  patrol: Vehicle,
  player: PlayerState,
  playerVeh: Vehicle | null | undefined,
  activeArrestOfficerId?: string | null
): boolean {
  if (patrol.kind !== 'police' || patrol.hp <= 0 || patrol.exploded || patrol.onFire) {
    return false;
  }
  if (patrol.occupiedBy === 'player' || patrol.waterDamaged) return false;
  if (officer.state === 'ko' || (officer.hp ?? 130) <= 0) return false;
  if (officer.ragdoll && officer.ragdoll.phase !== 'none') return false;
  if (officer.euphoria && officer.euphoria.phase !== 'none') return false;
  if (activeArrestOfficerId && officer.id === activeArrestOfficerId) return false;

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const vx = lngToX(patrol.lng);
  const vz = latToZ(patrol.lat);
  const distPlayerToCar = Math.hypot(px - vx, pz - vz);
  const ox = lngToX(officer.lng);
  const oz = latToZ(officer.lat);
  const distPlayerToCop = Math.hypot(px - ox, pz - oz);

  if (player.wantedLevel <= 0) {
    return true;
  }

  const playerDrivingFast =
    Boolean(playerVeh) &&
    Math.hypot(playerVeh!.speed, playerVeh!.lateralSpeed) > 5.5;

  if (playerDrivingFast && Math.min(distPlayerToCar, distPlayerToCop) > POLICE_REENTER_DRIVING_DIST_M) {
    return true;
  }
  return distPlayerToCop > POLICE_REENTER_PLAYER_DIST_M && distPlayerToCar > 16.0;
}

export interface StepPoliceDoorResult {
  handled: boolean;
  reenteredVehicle: boolean;
  doorOpenedEvent?: boolean;
  doorClosedEvent?: boolean;
}

/**
 * Advances an officer's police-car exit animation (`exiting_open` -> `exiting_step` -> `cover`),
 * return-to-car pathfinding (`returning_walk`), or re-entry animation (`entering_step` -> `entering_close`).
 * Leaves doors OPEN on exit so officers can use them as tactical cover!
 */
export function stepPoliceDoorAnimation(
  officer: Pedestrian,
  patrol: Vehicle | null,
  player: PlayerState,
  vehicles: Vehicle[],
  dt: number,
  pushOutFn: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean }
): StepPoliceDoorResult {
  const phase = officer.policeDoorPhase ?? 'none';
  if (phase === 'none' || !patrol || patrol.hp <= 0 || patrol.exploded) {
    if (phase !== 'none') officer.policeDoorPhase = 'none';
    return { handled: false, reenteredVehicle: false };
  }
  if (officer.state === 'ko' || (officer.hp ?? 130) <= 0) {
    const side: 'left' | 'right' = officer.sourceSeatSide ?? 'left';
    if (getPoliceDoorAngle(patrol, side) > 0.02) {
      if (side === 'left') patrol.leftDoorUnlatched = true;
      else patrol.rightDoorUnlatched = true;
    }
    officer.policeDoorPhase = 'none';
    return { handled: false, reenteredVehicle: false };
  }
  if (officer.ragdoll && officer.ragdoll.phase !== 'none') {
    const side: 'left' | 'right' = officer.sourceSeatSide ?? 'left';
    if (getPoliceDoorAngle(patrol, side) > 0.02) {
      if (side === 'left') patrol.leftDoorUnlatched = true;
      else patrol.rightDoorUnlatched = true;
    }
    officer.policeDoorPhase = 'none';
    return { handled: false, reenteredVehicle: false };
  }

  const side: 'left' | 'right' = officer.sourceSeatSide ?? 'left';
  const anchors = getPoliceSeatAndDoorAnchors(patrol, side);
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const ox = lngToX(officer.lng);
  const oz = latToZ(officer.lat);
  const elapsed = (officer.policeDoorElapsed ?? 0) + dt;
  officer.policeDoorElapsed = elapsed;

  if (phase === 'exiting_open') {
    patrol.speed = 0;
    patrol.handbraking = true;
    const t = clamp(elapsed / POLICE_EXIT_OPEN_DUR_SEC, 0, 1);
    const e = smoothstep(t);
    setPoliceDoorAngle(patrol, side, lerp(getPoliceDoorAngle(patrol, side), 1.16, e));
    const ll = metersXZToLatLng(anchors.seatX, anchors.seatZ);
    officer.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = patrol.heading;
    officer.combatMoveSpeed = 0;

    if (t >= 1) {
      officer.policeDoorPhase = 'exiting_step';
      officer.policeDoorElapsed = 0;
      if (side === 'left') patrol.policeDriverPresent = false;
      else patrol.policePassengerPresent = false;
    }
    return { handled: true, reenteredVehicle: false };
  }

  if (phase === 'exiting_step') {
    patrol.speed = 0;
    patrol.handbraking = true;
    setPoliceDoorAngle(patrol, side, 1.16);
    const t = clamp(elapsed / POLICE_EXIT_STEP_DUR_SEC, 0, 1);
    const e = smoothstep(t);
    const curX = lerp(anchors.seatX, anchors.coverX, e);
    const curZ = lerp(anchors.seatZ, anchors.coverZ, e);
    const safe = pushOutFn(curX, curZ, 0.36);
    const ll = metersXZToLatLng(safe.x, safe.z);
    officer.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    const facePlayer = Math.atan2(pz - safe.z, px - safe.x);
    officer.heading = lerpAngle(anchors.outwardHeading, facePlayer, e);
    officer.walkPhase = (officer.walkPhase + dt * 6.5) % (Math.PI * 2);
    officer.combatMoveSpeed = 1.6;

    if (t >= 1) {
      // Leave the door OPEN for tactical cover!
      officer.policeDoorPhase = 'cover';
      officer.policeDoorElapsed = 0;
      officer.combatMoveSpeed = 0;
    }
    return { handled: true, reenteredVehicle: false };
  }

  if (phase === 'cover') {
    // Door stays unlatched behind the officer so bullets, explosions, or bumps can physically swing it!
    if (side === 'left') patrol.leftDoorUnlatched = true;
    else patrol.rightDoorUnlatched = true;
    return { handled: false, reenteredVehicle: false };
  }

  if (phase === 'returning_walk') {
    patrol.speed = 0;
    patrol.handbraking = true;
    patrol.policeWaitingForCrew = true;

    const goalX = anchors.standX;
    const goalZ = anchors.standZ;
    const distGoal = Math.hypot(goalX - ox, goalZ - oz);

    if (distGoal <= 0.72) {
      officer.policeDoorPhase = 'entering_step';
      officer.policeDoorElapsed = 0;
      officer.combatMoveSpeed = 0;
      officer.arrestPathWaypoints = undefined;
      let doorOpenedEvent = false;
      if (getPoliceDoorAngle(patrol, side) < 0.8) {
        doorOpenedEvent = true;
      }
      setPoliceDoorAngle(patrol, side, Math.max(getPoliceDoorAngle(patrol, side), 1.16));
      return { handled: true, reenteredVehicle: false, doorOpenedEvent };
    }

    // Replan path around parked cars/obstacles using the same A* system as vehicle boarding
    const pTimer = (officer.arrestPathTimer ?? 0) - dt;
    if (!officer.arrestPathWaypoints || officer.arrestPathWaypoints.length === 0 || pTimer <= 0) {
      // Compute path to door anchor via planPathToVehicleDoor (offset slightly for passenger side)
      const plan = planPathToVehicleDoor(ox, oz, patrol, vehicles);
      const pts = plan.waypoints.slice();
      if (side === 'right' && pts.length > 0) {
        pts[pts.length - 1] = { x: goalX, z: goalZ };
      }
      officer.arrestPathWaypoints = pts;
      officer.arrestPathIndex = 0;
      officer.arrestPathTimer = 0.75;
    } else {
      officer.arrestPathTimer = pTimer;
    }

    const wps = officer.arrestPathWaypoints ?? [{ x: goalX, z: goalZ }];
    let wpIdx = officer.arrestPathIndex ?? 0;
    while (wpIdx < wps.length - 1 && Math.hypot(wps[wpIdx].x - ox, wps[wpIdx].z - oz) < 0.65) {
      wpIdx++;
    }
    officer.arrestPathIndex = wpIdx;
    const target = wps[wpIdx] ?? { x: goalX, z: goalZ };
    const dx = target.x - ox;
    const dz = target.z - oz;
    const d = Math.hypot(dx, dz) || 1;
    const runSpeed = distGoal > 4.0 ? 5.2 : 3.6;
    const step = Math.min(d, runSpeed * dt);
    const nx = ox + (dx / d) * step;
    const nz = oz + (dz / d) * step;
    const safe = pushOutFn(nx, nz, 0.36);
    const ll = metersXZToLatLng(safe.x, safe.z);
    officer.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = lerpAngle(officer.heading, Math.atan2(dz, dx), Math.min(1, dt * 12));
    officer.walkPhase = (officer.walkPhase + dt * (runSpeed * 2.8)) % (Math.PI * 2);
    officer.combatMoveSpeed = runSpeed;
    return { handled: true, reenteredVehicle: false };
  }

  if (phase === 'entering_step') {
    patrol.speed = 0;
    patrol.handbraking = true;
    patrol.policeWaitingForCrew = true;
    setPoliceDoorAngle(patrol, side, Math.max(getPoliceDoorAngle(patrol, side), 1.16));

    const t = clamp(elapsed / POLICE_ENTER_STEP_DUR_SEC, 0, 1);
    const e = smoothstep(t);
    const curX = lerp(anchors.standX, anchors.seatX, e);
    const curZ = lerp(anchors.standZ, anchors.seatZ, e);
    const ll = metersXZToLatLng(curX, curZ);
    officer.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = lerpAngle(anchors.faceDoorHeading, patrol.heading, e);
    officer.combatMoveSpeed = 0;

    if (t >= 1) {
      officer.policeDoorPhase = 'entering_close';
      officer.policeDoorElapsed = 0;
      if (side === 'left') patrol.policeDriverPresent = true;
      else patrol.policePassengerPresent = true;
    }
    return { handled: true, reenteredVehicle: false };
  }

  // entering_close: seated officer pulls their door cleanly shut before car departs
  patrol.speed = 0;
  patrol.handbraking = true;
  patrol.policeWaitingForCrew = true;
  const t = clamp(elapsed / POLICE_ENTER_CLOSE_DUR_SEC, 0, 1);
  const e = smoothstep(t);
  setPoliceDoorAngle(patrol, side, lerp(1.16, 0, e));
  const ll = metersXZToLatLng(anchors.seatX, anchors.seatZ);
  officer.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
  officer.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
  officer.heading = patrol.heading;
  officer.combatMoveSpeed = 0;

  if (t >= 1) {
    setPoliceDoorAngle(patrol, side, 0);
    if (side === 'left') patrol.policeDriverPresent = true;
    else patrol.policePassengerPresent = true;
    officer.policeDoorPhase = 'none';
    officer.policeDoorElapsed = 0;
    return { handled: true, reenteredVehicle: true, doorClosedEvent: true };
  }
  return { handled: true, reenteredVehicle: false };
}
