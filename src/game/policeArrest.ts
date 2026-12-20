import {
  CALDAS_URBAN_BOUNDS,
  latToZ,
  lngToX,
  metersXZToLatLng,
  surfaceHeightAtXZ,
} from './geo';
import { triggerRagdoll } from './ragdollPhysics';
import type { Pedestrian, PlayerState, Vehicle } from './types';
import { getExitVehicleAnchors, type PushOutPointFn } from './vehicleExit';
import { clamp } from './mathUtils';

export type PoliceArrestMode = 'foot_subdue' | 'vehicle_pullout';

export type PoliceArrestPhase =
  | 'approach_grab'
  | 'open_door'
  | 'pull_out'
  | 'subdue'
  | 'handcuff'
  | 'shove_escape';

/** Duration (s) of the rapid-mash QTE struggle window before the officer cuffs the player */
export const ARREST_QTE_DURATION_SEC = 3.6;
/** Progress added per press (Left Click / Square / X / Y) during QTE (~8-9 quick presses) */
export const ARREST_QTE_PRESS_GAIN = 0.13;
/** Mild progress decay per second when player pauses mashing */
export const ARREST_QTE_DECAY_PER_SEC = 0.08;
/** Smooth handcuffing animation duration (s) after failing the QTE */
export const ARREST_HANDCUFF_DUR_SEC = 1.05;
/** Shove-off escape animation duration (s) after succeeding the QTE (paced so the shove reads clearly) */
export const ARREST_SHOVE_DUR_SEC = 0.95;
/** Moment (s) inside shove_escape when hands/foot connect and launch the officer into ragdoll */
export const ARREST_SHOVE_CONTACT_SEC = 0.26;
/** Grace cooldown (s) before the same shoved officer can grab the player again */
export const ARREST_OFFICER_SHOVE_COOLDOWN_SEC = 6.5;
/** Global grace cooldown (s) before ANY other police officer can start a new arrest attempt */
export const ARREST_GLOBAL_COOLDOWN_SEC = 5.5;
/** Brief grace cooldown (s) when an arrest is aborted (e.g. arresting officer knocked out) */
export const ARREST_ABORT_COOLDOWN_SEC = 2.2;

export function stepPlayerArrestCooldown(player: PlayerState, dt: number): void {
  if ((player.arrestGlobalCooldown ?? 0) > 0) {
    player.arrestGlobalCooldown = Math.max(0, (player.arrestGlobalCooldown ?? 0) - dt);
  }
}

export interface PoliceArrestSequenceState {
  mode: PoliceArrestMode;
  officerId: string;
  vehicleId: string | null;
  phase: PoliceArrestPhase;
  elapsed: number;
  phaseElapsed: number;
  posePhase01: number;
  doorOpenedSoundSent: boolean;
  cuffSoundSent: boolean;
  cuffsVisible: boolean;
  completed: boolean;
  escapedByQte: boolean;
  /** QTE Struggle state (~2s window to mash Square/X/Y/Left-Click) */
  qteActive: boolean;
  qteProgress: number;
  qteTimeLeft: number;
  qteSucceeded: boolean;
  qteFailed: boolean;
  qteLastPressAt: number;
  shoveRagdollFired: boolean;
  shoveTimer: number;
  shoveDirX: number;
  shoveDirZ: number;
  startPlayerX: number;
  startPlayerZ: number;
  startPlayerHeading: number;
  officerStartX: number;
  officerStartZ: number;
}

export interface PoliceArrestCallbacks {
  onDoorOpen?: (v: Vehicle) => void;
  onSubdueStart?: () => void;
  onHandcuffStart?: () => void;
  onShoveBreakFree?: (officer: Pedestrian, mode: PoliceArrestMode) => void;
  onComplete?: () => void;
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

function defaultPushOut(x: number, z: number): { x: number; z: number; hit: boolean } {
  return { x, z, hit: false };
}

function findVehicleById(vehicles: ReadonlyArray<Vehicle>, id: string | null): Vehicle | null {
  if (!id) return null;
  for (let i = 0; i < vehicles.length; i++) {
    if (vehicles[i].id === id) return vehicles[i];
  }
  return null;
}

export function isPlayerStationaryForArrest(
  player: PlayerState,
  playerVeh: Vehicle | null | undefined
): boolean {
  if (player.hp <= 0 || player.bustedDone) return false;
  if (playerVeh) {
    if (playerVeh.exploded) return false;
    return Math.hypot(playerVeh.speed, playerVeh.lateralSpeed) < 1.35;
  }
  if (player.swimming) return false;
  if (player.ragdoll && player.ragdoll.phase !== 'none') return false;
  return Math.abs(player.speed) < 0.85;
}

/**
 * Finds the nearest standing, alive on-foot police officer close enough to grab
 * and physically arrest a stationary wanted player (either on foot or stopped inside a vehicle).
 */
export function findArrestingOfficerInReach(
  player: PlayerState,
  playerVeh: Vehicle | null | undefined,
  peds: ReadonlyArray<Pedestrian>
): Pedestrian | null {
  if (
    player.wantedLevel <= 0 ||
    player.wantedState !== 'active' ||
    (player.wantedDispatchLeft ?? 0) > 0 ||
    (player.arrestGlobalCooldown ?? 0) > 0 ||
    player.bustedDone ||
    player.hp <= 0
  ) {
    return null;
  }
  if (!isPlayerStationaryForArrest(player, playerVeh)) {
    return null;
  }

  let targetX = lngToX(player.lng);
  let targetZ = latToZ(player.lat);
  let maxGrabDist = 2.35;

  if (playerVeh) {
    const anchors = getExitVehicleAnchors(playerVeh);
    targetX = anchors.standX;
    targetZ = anchors.standZ;
    // Officer must actually reach the driver door (pathfinding gets them there smoothly!)
    maxGrabDist = playerVeh.kind === 'moto' ? 1.85 : 1.75;
  }

  let best: Pedestrian | null = null;
  let bestDist = maxGrabDist;

  for (let i = 0; i < peds.length; i++) {
    const cop = peds[i];
    if (cop.role !== 'police' || cop.state === 'ko' || (cop.hp ?? 130) <= 0) continue;
    if (cop.euphoria && cop.euphoria.phase !== 'none') continue;
    if (cop.ragdoll && cop.ragdoll.phase !== 'none') continue;
    if ((cop.policeArrestCooldown ?? 0) > 0) continue;
    if (
      cop.policeDoorPhase === 'exiting_open' ||
      cop.policeDoorPhase === 'exiting_step' ||
      cop.policeDoorPhase === 'returning_walk' ||
      cop.policeDoorPhase === 'entering_step' ||
      cop.policeDoorPhase === 'entering_close'
    ) {
      continue;
    }

    const cx = lngToX(cop.lng);
    const cz = latToZ(cop.lat);
    const dDoor = Math.hypot(cx - targetX, cz - targetZ);

    if (dDoor <= bestDist) {
      bestDist = dDoor;
      best = cop;
    }
  }

  return best;
}

export function startPoliceArrestSequence(
  player: PlayerState,
  playerVeh: Vehicle | null | undefined,
  officer: Pedestrian
): PoliceArrestSequenceState {
  const mode: PoliceArrestMode = playerVeh ? 'vehicle_pullout' : 'foot_subdue';
  const phase: PoliceArrestPhase = mode === 'vehicle_pullout' ? 'open_door' : 'approach_grab';

  officer.state = 'combat';
  officer.policeDoorPhase = 'none';
  officer.equippedWeapon = 'unarmed';
  officer.combatMoveSpeed = 0;
  officer.fireCooldown = 2.5;
  officer.arrestPathWaypoints = undefined;
  officer.dialogueText =
    mode === 'vehicle_pullout'
      ? '¡BÁJESE DEL VEHÍCULO! ¡QUEDA DETENIDO!'
      : '¡QUIETO AHÍ! ¡MANOS A LA ESPALDA!';
  officer.dialogueTimer = 4.2;

  const px0 = lngToX(player.lng);
  const pz0 = latToZ(player.lat);
  const ox0 = lngToX(officer.lng);
  const oz0 = latToZ(officer.lat);
  let startPlayerHeading = player.heading;
  if (mode === 'foot_subdue') {
    const dx0 = ox0 - px0;
    const dz0 = oz0 - pz0;
    if (Math.hypot(dx0, dz0) > 0.05) {
      startPlayerHeading = Math.atan2(dz0, dx0);
    }
    player.speed = 0;
  } else if (playerVeh) {
    playerVeh.speed = 0;
    playerVeh.lateralSpeed = 0;
    playerVeh.braking = true;
    playerVeh.handbraking = true;
  }

  return {
    mode,
    officerId: officer.id,
    vehicleId: playerVeh ? playerVeh.id : null,
    phase,
    elapsed: 0,
    phaseElapsed: 0,
    posePhase01: 0,
    doorOpenedSoundSent: false,
    cuffSoundSent: false,
    cuffsVisible: false,
    completed: false,
    escapedByQte: false,
    qteActive: true,
    qteProgress: 0,
    qteTimeLeft: ARREST_QTE_DURATION_SEC,
    qteSucceeded: false,
    qteFailed: false,
    qteLastPressAt: -1,
    shoveRagdollFired: false,
    shoveTimer: 0,
    shoveDirX: 0,
    shoveDirZ: 0,
    startPlayerX: px0,
    startPlayerZ: pz0,
    startPlayerHeading,
    officerStartX: ox0,
    officerStartZ: oz0,
  };
}

/**
 * Registers a single rapid button mash during the ~2s arrest QTE struggle
 * (Square / X / Y / Left Click). Returns true if the press counted toward breaking free.
 */
export function registerArrestQtePress(
  seq: PoliceArrestSequenceState | null
): boolean {
  if (!seq || !seq.qteActive || seq.qteSucceeded || seq.qteFailed || seq.completed) {
    return false;
  }
  seq.qteProgress = clamp(seq.qteProgress + ARREST_QTE_PRESS_GAIN, 0, 1);
  seq.qteLastPressAt = seq.elapsed;
  if (seq.qteProgress >= 1) {
    seq.qteSucceeded = true;
    seq.qteActive = false;
    seq.phase = 'shove_escape';
    seq.phaseElapsed = 0;
    seq.posePhase01 = 0;
    seq.shoveTimer = 0;
    seq.cuffsVisible = false;
  }
  return true;
}

/**
 * Advances either an on-foot physical subdue takedown OR a vehicle door-open + pullout arrest.
 * Includes the ~2s rapid-mash QTE struggle:
 * - Succeeding shoves the officer off into full 12-node Verlet ragdoll (they recover & stand back up).
 * - Failing transitions smoothly into the realistic handcuffing animation with visible cuffs.
 */
export function stepPoliceArrestSequence(
  seq: PoliceArrestSequenceState,
  player: PlayerState,
  vehicles: Vehicle[],
  peds: ReadonlyArray<Pedestrian>,
  dt: number,
  pushOutFn: PushOutPointFn = defaultPushOut,
  callbacks?: PoliceArrestCallbacks
): { done: boolean; aborted: boolean; escapedByQte: boolean } {
  const officer = peds.find((p) => p.id === seq.officerId) ?? null;
  if (
    !officer ||
    (!seq.qteSucceeded &&
      (officer.state === 'ko' ||
        (officer.hp ?? 130) <= 0 ||
        (officer.ragdoll && officer.ragdoll.phase !== 'none'))) ||
    player.hp <= 0
  ) {
    if (player.hp > 0 && !player.bustedDone) {
      player.arrestGlobalCooldown = Math.max(
        player.arrestGlobalCooldown ?? 0,
        ARREST_ABORT_COOLDOWN_SEC
      );
    }
    return { done: true, aborted: true, escapedByQte: false };
  }

  seq.elapsed += dt;

  // --- SHOVE ESCAPE PHASE (triggered when player wins the 2s QTE!) ---
  if (seq.phase === 'shove_escape') {
    seq.shoveTimer += dt;
    seq.phaseElapsed = seq.shoveTimer;
    seq.posePhase01 = clamp(seq.shoveTimer / ARREST_SHOVE_DUR_SEC, 0, 1);
    const px = lngToX(player.lng);
    const pz = latToZ(player.lat);
    const ox = lngToX(officer.lng);
    const oz = latToZ(officer.lat);

    if (seq.mode === 'vehicle_pullout') {
      const veh = findVehicleById(vehicles, seq.vehicleId);
      if (veh) {
        // Keep player seated cleanly back in the driver seat while kicking/shoving officer away
        player.vehicleId = veh.id;
        veh.occupiedBy = 'player';
        veh.doorLocked = false;
        veh.wasEverOccupied = true;
        veh.handbraking = false;
        veh.braking = false;
        player.lat = veh.lat;
        player.lng = veh.lng;
        player.heading = veh.heading;
        const anchors = getExitVehicleAnchors(veh);
        if (veh.kind !== 'moto') {
          veh.doorOpenAngle = lerp(veh.doorOpenAngle ?? 1.18, 0.92, seq.posePhase01);
        }
        seq.shoveDirX = anchors.leftX;
        seq.shoveDirZ = anchors.leftZ;
      }
    } else {
      player.speed = 0;
      const d = Math.hypot(ox - px, oz - pz);
      if (seq.shoveDirX === 0 && seq.shoveDirZ === 0) {
        if (d > 0.05) {
          seq.shoveDirX = (ox - px) / d;
          seq.shoveDirZ = (oz - pz) / d;
        } else {
          seq.shoveDirX = Math.cos(player.heading);
          seq.shoveDirZ = Math.sin(player.heading);
        }
      }
      player.heading = Math.atan2(seq.shoveDirZ, seq.shoveDirX);
    }

    // Fire ragdoll launch right as the slower shove/kick connects so the motion reads clearly!
    if (!seq.shoveRagdollFired && seq.shoveTimer >= ARREST_SHOVE_CONTACT_SEC) {
      seq.shoveRagdollFired = true;
      const dirLen = Math.hypot(seq.shoveDirX, seq.shoveDirZ) || 1;
      const dx = seq.shoveDirX / dirLen;
      const dz = seq.shoveDirZ / dirLen;
      const shoveSpd = seq.mode === 'vehicle_pullout' ? 6.6 : 6.0;
      officer.state = 'ko';
      officer.koTimer = 2.6;
      officer.policeArrestCooldown = ARREST_OFFICER_SHOVE_COOLDOWN_SEC;
      player.arrestGlobalCooldown = Math.max(
        player.arrestGlobalCooldown ?? 0,
        ARREST_GLOBAL_COOLDOWN_SEC
      );
      officer.equippedWeapon = 'unarmed';
      officer.combatMoveSpeed = 0;
      officer.dialogueText = '¡Ugh! ¡Qué haces!';
      officer.dialogueTimer = 2.6;
      const isFoot = seq.mode === 'foot_subdue';
      triggerRagdoll(
        officer,
        {
          vx: dx * shoveSpd,
          vy: isFoot ? 0.78 : 0.92,
          vz: dz * shoveSpd,
          spinRate: (seq.elapsed % 2 > 1 ? 1 : -1) * (isFoot ? 0.95 : 1.15),
          impactZone: 'chest',
          impactDirX: dx,
          impactDirY: isFoot ? 0.14 : 0.16,
          impactDirZ: dz,
          impactStrength: isFoot ? 5.6 : 5.8,
          holdDurationSec: 1.45,
          alive: (officer.hp ?? 130) > 0,
        },
        surfaceHeightAtXZ
      );
      callbacks?.onShoveBreakFree?.(officer, seq.mode);
    }

    player.bustedProgress = Math.max(0, player.bustedProgress - dt * 1.4);
    if (seq.shoveTimer >= ARREST_SHOVE_DUR_SEC) {
      seq.completed = true;
      seq.escapedByQte = true;
      player.bustedProgress = 0;
      player.arrestGlobalCooldown = Math.max(
        player.arrestGlobalCooldown ?? 0,
        ARREST_GLOBAL_COOLDOWN_SEC
      );
      return { done: true, aborted: false, escapedByQte: true };
    }
    return { done: false, aborted: false, escapedByQte: false };
  }

  // Officer holds active arrest lock while not shoved off
  officer.state = 'combat';
  officer.equippedWeapon = 'unarmed';
  officer.combatMoveSpeed = 0;
  officer.fireCooldown = 2.0;

  // Tick QTE countdown during the active struggle window
  if (seq.qteActive) {
    seq.qteTimeLeft = Math.max(0, seq.qteTimeLeft - dt);
    if (seq.qteProgress > 0) {
      seq.qteProgress = Math.max(0, seq.qteProgress - ARREST_QTE_DECAY_PER_SEC * dt);
    }
    if (seq.qteTimeLeft <= 0) {
      seq.qteActive = false;
      seq.qteFailed = true;
      seq.phase = 'handcuff';
      seq.phaseElapsed = 0;
      seq.posePhase01 = 0;
      seq.cuffsVisible = true;
      callbacks?.onHandcuffStart?.();
    }
  }

  if (seq.mode === 'foot_subdue') {
    const grabDur = 0.44;
    const px = seq.startPlayerX;
    const pz = seq.startPlayerZ;
    const pFwdX = Math.cos(seq.startPlayerHeading);
    const pFwdZ = Math.sin(seq.startPlayerHeading);
    // Face-to-face clinch distance so player & officer forearms meet cleanly without clipping
    const holdCopX = px + pFwdX * 0.92;
    const holdCopZ = pz + pFwdZ * 0.92;
    const officerFaceHeading = normAngle(seq.startPlayerHeading + Math.PI);
    player.speed = 0;

    if (seq.phase === 'handcuff') {
      seq.phaseElapsed += dt;
      const t = clamp(seq.phaseElapsed / ARREST_HANDCUFF_DUR_SEC, 0, 1);
      const e = smoothstep(t);
      const turnE = smoothstep(clamp(t / 0.36, 0, 1));
      seq.posePhase01 = t;
      seq.cuffsVisible = true;

      if (!seq.cuffSoundSent && t >= 0.34) {
        seq.cuffSoundSent = true;
        officer.dialogueText = '¡Esposado! ¡Queda bajo arresto!';
        officer.dialogueTimer = 3.2;
      }

      // Smoothly turn suspect away and step officer behind lower back to lock cuffs
      const cuffCopX = px + pFwdX * 0.62;
      const cuffCopZ = pz + pFwdZ * 0.62;
      const copX = lerp(holdCopX, cuffCopX, turnE);
      const copZ = lerp(holdCopZ, cuffCopZ, turnE);
      const copSafe = pushOutFn(copX, copZ, 0.42);
      const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
      officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
      officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
      officer.heading = officerFaceHeading;

      player.heading = lerpAngle(seq.startPlayerHeading, officerFaceHeading, turnE);
      player.bustedProgress = lerp(0.58, 1.0, e);

      if (t >= 1) {
        seq.completed = true;
        player.bustedProgress = 1;
        player.bustedDone = true;
        callbacks?.onComplete?.();
        return { done: true, aborted: false, escapedByQte: false };
      }
      return { done: false, aborted: false, escapedByQte: false };
    }

    if (seq.elapsed < grabDur) {
      const t = seq.elapsed / grabDur;
      const e = smoothstep(t);
      seq.phase = 'approach_grab';
      seq.phaseElapsed = seq.elapsed;
      seq.posePhase01 = t;

      const copX = lerp(seq.officerStartX, holdCopX, e);
      const copZ = lerp(seq.officerStartZ, holdCopZ, e);
      const copSafe = pushOutFn(copX, copZ, 0.42);
      const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
      officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
      officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
      officer.heading = Math.atan2(pz - copSafe.z, px - copSafe.x);
      player.heading = lerpAngle(player.heading, seq.startPlayerHeading, Math.min(1, dt * 16));
      player.bustedProgress = Math.max(player.bustedProgress, lerp(0.15, 0.34, e));
      return { done: false, aborted: false, escapedByQte: false };
    }

    // Active face-to-face wrestle / struggle window while QTE runs
    const tSub = clamp((seq.elapsed - grabDur) / Math.max(0.1, ARREST_QTE_DURATION_SEC - grabDur), 0, 1);
    if (seq.phase !== 'subdue') {
      callbacks?.onSubdueStart?.();
    }
    seq.phase = 'subdue';
    seq.phaseElapsed = seq.elapsed - grabDur;
    seq.posePhase01 = tSub;

    const copSafe = pushOutFn(holdCopX, holdCopZ, 0.42);
    const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
    officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = officerFaceHeading;

    player.heading = seq.startPlayerHeading;
    player.bustedProgress = lerp(0.34, 0.58, smoothstep(tSub));
    return { done: false, aborted: false, escapedByQte: false };
  }

  // --- VEHICLE PULLOUT ARREST ---
  const veh = findVehicleById(vehicles, seq.vehicleId);
  if (!veh) {
    return { done: true, aborted: true, escapedByQte: false };
  }
  veh.speed = 0;
  veh.lateralSpeed = 0;
  veh.braking = true;
  veh.handbraking = true;

  const anchors = getExitVehicleAnchors(veh);
  const openDur = 0.52;
  const pullDur = Math.max(0.5, ARREST_QTE_DURATION_SEC - openDur);
  const copCoords = getVehicleArrestOfficerCoords(veh);
  const doorCopX = copCoords.gripX;
  const doorCopZ = copCoords.gripZ;

  if (seq.phase === 'handcuff') {
    seq.phaseElapsed += dt;
    const t = clamp(seq.phaseElapsed / ARREST_HANDCUFF_DUR_SEC, 0, 1);
    const e = smoothstep(t);
    // Smoothly pull driver out of the seat onto the pavement over the first 0.28s (no pop!)
    const exitE = smoothstep(clamp(t / 0.28, 0, 1));
    seq.posePhase01 = t;
    seq.cuffsVisible = true;

    // Make sure driver is fully outside door before cuffing
    if (player.vehicleId === veh.id) {
      player.vehicleId = null;
      veh.occupiedBy = 'none';
      if (veh.kind === 'police') {
        veh.maxSpeed = 47;
        veh.accel = 16.5;
        veh.turnRate = 3.1;
      }
    }
    if (veh.kind !== 'moto') {
      veh.doorOpenAngle = 1.18;
    }

    if (!seq.cuffSoundSent && t >= 0.34) {
      seq.cuffSoundSent = true;
      officer.dialogueText = '¡Esposado! ¡Queda bajo arresto!';
      officer.dialogueTimer = 3.2;
    }

    const holdX = anchors.standX + anchors.leftX * 0.28;
    const holdZ = anchors.standZ + anchors.leftZ * 0.28;
    const rawPx = lerp(anchors.seatX, holdX, exitE);
    const rawPz = lerp(anchors.seatZ, holdZ, exitE);
    const pSafe = pushOutFn(rawPx, rawPz, 0.42);
    const pLL = metersXZToLatLng(pSafe.x, pSafe.z);
    player.lat = clamp(pLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(pLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = lerpAngle(veh.heading, anchors.outwardLeftHeading, exitE);
    player.speed = 0;

    const cuffCopX = holdX - Math.cos(anchors.outwardLeftHeading) * 0.60;
    const cuffCopZ = holdZ - Math.sin(anchors.outwardLeftHeading) * 0.60;
    const copX = lerp(doorCopX, cuffCopX, exitE);
    const copZ = lerp(doorCopZ, cuffCopZ, exitE);
    const copSafe = pushOutFn(copX, copZ, 0.42);
    const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
    officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = lerpAngle(anchors.faceDoorHeading, anchors.outwardLeftHeading, exitE);

    player.bustedProgress = lerp(0.62, 1.0, e);

    if (t >= 1) {
      seq.completed = true;
      player.bustedProgress = 1;
      player.bustedDone = true;
      callbacks?.onComplete?.();
      return { done: true, aborted: false, escapedByQte: false };
    }
    return { done: false, aborted: false, escapedByQte: false };
  }

  if (seq.elapsed < openDur) {
    const t = seq.elapsed / openDur;
    const e = smoothstep(t);
    seq.phase = 'open_door';
    seq.phaseElapsed = seq.elapsed;
    seq.posePhase01 = t;

    if (veh.kind !== 'moto') {
      veh.doorOpenAngle = lerp(veh.doorOpenAngle ?? 0, 1.18, e);
      if (!seq.doorOpenedSoundSent) {
        seq.doorOpenedSoundSent = true;
        callbacks?.onDoorOpen?.(veh);
      }
    }

    const copX = lerp(seq.officerStartX, doorCopX, e);
    const copZ = lerp(seq.officerStartZ, doorCopZ, e);
    const copSafe = pushOutFn(copX, copZ, 0.36);
    const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
    officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = anchors.faceDoorHeading;

    player.lat = veh.lat;
    player.lng = veh.lng;
    player.heading = veh.heading;
    player.bustedProgress = Math.max(player.bustedProgress, lerp(0.15, 0.34, e));
    return { done: false, aborted: false, escapedByQte: false };
  }

  // Pull-out struggle window (while QTE runs): officer stays RIGHT AT the open doorway gripping driver!
  const tPull = clamp((seq.elapsed - openDur) / pullDur, 0, 1);
  const ePull = smoothstep(tPull);
  if (seq.phase !== 'pull_out') {
    callbacks?.onSubdueStart?.();
  }
  seq.phase = 'pull_out';
  seq.phaseElapsed = seq.elapsed - openDur;
  seq.posePhase01 = tPull;

  if (player.vehicleId === veh.id) {
    player.vehicleId = null;
    veh.occupiedBy = 'none';
    if (veh.kind === 'police') {
      veh.maxSpeed = 47;
      veh.accel = 16.5;
      veh.turnRate = 3.1;
    }
  }
  if (veh.kind !== 'moto') {
    veh.doorOpenAngle = 1.18;
  }

  // Subtle coupled tug oscillation: officer leans/steps back slightly while pulling, pulled closer by QTE mash
  const tugWave = 0.5 + 0.5 * Math.sin(tPull * Math.PI * 3.5);
  const copPullOut = clamp(0.16 * tugWave - 0.10 * seq.qteProgress, -0.02, 0.18);
  const copX = lerp(doorCopX, copCoords.pullX, copPullOut / 0.18);
  const copZ = lerp(doorCopZ, copCoords.pullZ, copPullOut / 0.18);
  const copSafe = pushOutFn(copX, copZ, 0.36);
  const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
  officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
  officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
  officer.heading = anchors.faceDoorHeading;

  // Player stays visually seated inside driverSeatAnchor (zero sink!); keep world coords anchored to vehicle
  player.lat = veh.lat;
  player.lng = veh.lng;
  player.heading = veh.heading;
  player.speed = 0;
  player.bustedProgress = lerp(0.34, 0.62, ePull);
  return { done: false, aborted: false, escapedByQte: false };
}

/**
 * Computes exact door-clearance & arm's-reach officer coordinates beside the
 * open driver door for every vehicle type so hands genuinely contact the player.
 */
export function getVehicleArrestOfficerCoords(veh: Vehicle): {
  gripX: number;
  gripZ: number;
  pullX: number;
  pullZ: number;
  gripLat: number;
  pullLat: number;
} {
  const anchors = getExitVehicleAnchors(veh);
  // Matches hullWidth in buildCarTemplate (models3d.ts)
  const halfHull =
    veh.kind === 'moto'
      ? 0.42
      : veh.kind === 'chiva'
      ? 1.13
      : veh.kind === 'suv'
      ? 0.97
      : 0.89;
  const gripLat = veh.kind === 'moto' ? 0.78 : halfHull + 0.30;
  const pullLat = veh.kind === 'moto' ? 0.92 : halfHull + 0.46;
  // Slightly behind door hinge trailing edge so open door never clips the officer
  const copFwdOffset = veh.kind === 'moto' ? -0.02 : -0.06;
  const baseX = anchors.vx + anchors.fwdX * (anchors.seatLocalX + copFwdOffset);
  const baseZ = anchors.vz + anchors.fwdZ * (anchors.seatLocalX + copFwdOffset);
  return {
    gripX: baseX + anchors.leftX * gripLat,
    gripZ: baseZ + anchors.leftZ * gripLat,
    pullX: baseX + anchors.leftX * pullLat,
    pullZ: baseZ + anchors.leftZ * pullLat,
    gripLat,
    pullLat,
  };
}
