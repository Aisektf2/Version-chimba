import {
  CALDAS_URBAN_BOUNDS,
  isPointInsideStaticColliderXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
} from './geo';
import type { Pedestrian, PlayerState, Vehicle } from './types';
import { clamp } from './mathUtils';

export type PanelImpactZone = 'front' | 'rear' | 'side';

/**
 * Minimum impact intensity (m/s, ~21.6 km/h) before a collision contributes accumulated damage
 * to a car/bus body zone. Minor scrapes and parking bumps leave the vehicle intact.
 */
export const MIN_ZONE_ACCUM_IMPACT_MPS = 6.0;

/**
 * Moderate-strong impact reference (m/s) where zone damage begins accumulating significantly.
 */
export const STRONG_PANEL_IMPACT_MPS = 9.5;

/**
 * High-force single impact threshold (m/s, ~72 km/h): a hit at or above this force
 * immediately deforms/opens a pristine body panel in a single crash without prior accumulation.
 */
export const HEAVY_INSTANT_PANEL_IMPACT_MPS = 20.0;

/** Cumulative localized damage required in a specific zone before that panel breaks and HP drops */
export const PANEL_ACCUM_TRIGGER = 0.78;

/** Maximum per-hit zone damage (1.0 lets very strong impacts immediately wreck a pristine zone) */
export const MAX_SINGLE_HIT_PANEL_GAIN = 1.0;

export const HOOD_REST_MIN_RAD = 0.09;
export const HOOD_UNLATCHED_MIN_RAD = 0.045;
export const HOOD_OPEN_MAX_RAD = 1.06;
export const TRUNK_REST_MIN_RAD = 0.10;
export const TRUNK_UNLATCHED_MIN_RAD = 0.045;
export const TRUNK_OPEN_MAX_RAD = 1.00;
export const DOOR_OPEN_MAX_RAD = 1.24;
export const DOOR_LATCH_CLOSE_RAD = 0.032;

/** Cumulative gunfire latch wear needed before a latched hood, trunk, or door pops unlatched */
export const PANEL_BULLET_LATCH_THRESHOLD = 0.85;

/** Delay (s) after releasing the throttle before a seated player reaches out to pull an open door shut */
export const DRIVER_DOOR_PULL_DELAY_SEC = 0.14;

/**
 * Maps collision impact speed (m/s) to panel zone damage `[0..1]`.
 * Moderate impacts accumulate gradually across multiple hits; very strong impacts
 * (`>= HEAVY_INSTANT_PANEL_IMPACT_MPS`) cross `PANEL_ACCUM_TRIGGER` immediately.
 */
export function computeForcePanelGain(impactSpeedMps: number): number {
  if (!Number.isFinite(impactSpeedMps) || impactSpeedMps < MIN_ZONE_ACCUM_IMPACT_MPS) {
    return 0;
  }
  const span = Math.max(1, HEAVY_INSTANT_PANEL_IMPACT_MPS - MIN_ZONE_ACCUM_IMPACT_MPS);
  const norm = (impactSpeedMps - MIN_ZONE_ACCUM_IMPACT_MPS) / span;
  return clamp(
    PANEL_ACCUM_TRIGGER * Math.pow(Math.max(0, norm), 1.45),
    0,
    MAX_SINGLE_HIT_PANEL_GAIN
  );
}

/**
 * Classifies an impact against a vehicle hull into ONLY the struck zone (`front` | `rear` | `side`)
 * and side (`-1` = left/driver side, `+1` = right/passenger side) using lever arm and outward
 * impact direction (pointing from vehicle center toward the struck obstacle).
 */
export function classifyVehicleContactZone(
  leverX: number,
  leverZ: number,
  outwardHitDirX: number,
  outwardHitDirZ: number,
  heading: number,
  lengthM: number,
  widthM: number
): { zone: PanelImpactZone; sideSign: -1 | 1 } {
  const fwdX = Math.cos(heading);
  const fwdZ = Math.sin(heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const halfL = Math.max(0.5, lengthM * 0.5);
  const halfW = Math.max(0.3, widthM * 0.5);

  const uF = clamp((leverX * fwdX + leverZ * fwdZ) / halfL, -1, 1);
  const uR = clamp((leverX * rightX + leverZ * rightZ) / halfW, -1, 1);

  const nF = clamp(outwardHitDirX * fwdX + outwardHitDirZ * fwdZ, -1, 1);
  const nR = clamp(outwardHitDirX * rightX + outwardHitDirZ * rightZ, -1, 1);

  const combinedF = nF * 0.62 + uF * 0.38;
  const combinedR = nR * 0.62 + uR * 0.38;

  const sideSign: -1 | 1 = combinedR < 0 ? -1 : 1;

  if (Math.abs(combinedF) >= Math.abs(combinedR) * 0.92 && Math.abs(uF) > 0.25) {
    return {
      zone: combinedF >= 0 ? 'front' : 'rear',
      sideSign,
    };
  }

  return {
    zone: 'side',
    sideSign,
  };
}

/**
 * Applies directional force-weighted zone damage to ONLY the impacted zone/side on non-moto vehicles
 * (cars, taxis, SUVs, police cars, buses/chivas).
 * - Motorcycles (`kind === 'moto'`) bypass this zone-accumulation system entirely.
 * - Moderate impacts accumulate toward `PANEL_ACCUM_TRIGGER`, while a single very strong impact
 *   (`>= HEAVY_INSTANT_PANEL_IMPACT_MPS`) immediately breaks/deforms the struck panel.
 * - Returns a structural HP damage multiplier `[0..1]`.
 */
export function applyVehiclePanelImpact(
  v: Vehicle,
  zone: PanelImpactZone,
  sideSign: -1 | 1,
  impactSpeedMps: number,
  damageDelta = 0
): number {
  // Zone-accumulation armor system applies ONLY to enclosed/multi-wheel vehicles, never motorcycles
  if (v.kind === 'moto') {
    return 1;
  }

  if (impactSpeedMps < MIN_ZONE_ACCUM_IMPACT_MPS) {
    return 0;
  }

  const speedGain = computeForcePanelGain(impactSpeedMps);
  const rawGain =
    damageDelta > 0
      ? Math.max(speedGain, clamp(damageDelta, 0, MAX_SINGLE_HIT_PANEL_GAIN))
      : speedGain;
  if (rawGain <= 0) {
    return 0;
  }

  const instantBreak = rawGain >= PANEL_ACCUM_TRIGGER;

  if (zone === 'front') {
    const prevDmg = clamp(v.frontDamage ?? 0, 0, 1);
    const nextDmg = clamp(prevDmg + rawGain, 0, 1);
    v.frontDamage = nextDmg;

    const wasDamaged = Boolean(v.hoodDamaged);
    if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
      return 0;
    }

    v.hoodDamaged = true;
    v.hoodUnlatched = true;
    const popAngle = wasDamaged ? 0.12 : instantBreak ? 0.24 : 0.18;
    v.hoodAngle = Math.max(v.hoodAngle ?? 0, popAngle);
    const kick = 2.0 + Math.min(4.2, Math.max(0, impactSpeedMps - 6) * 0.24);
    v.hoodVel = Math.max(v.hoodVel ?? 0, wasDamaged ? kick * 0.6 : kick);

    if (wasDamaged) return 1;
    return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
  }

  if (zone === 'rear') {
    const prevDmg = clamp(v.rearDamage ?? 0, 0, 1);
    const nextDmg = clamp(prevDmg + rawGain, 0, 1);
    v.rearDamage = nextDmg;

    const wasDamaged = Boolean(v.trunkDamaged);
    if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
      return 0;
    }

    v.trunkDamaged = true;
    v.trunkUnlatched = true;
    const popAngle = wasDamaged ? 0.12 : instantBreak ? 0.24 : 0.18;
    v.trunkAngle = Math.max(v.trunkAngle ?? 0, popAngle);
    const kick = 1.6 + Math.min(2.8, Math.max(0, impactSpeedMps - 6) * 0.18);
    v.trunkVel = Math.max(v.trunkVel ?? 0, wasDamaged ? kick * 0.6 : kick);

    if (wasDamaged) return 1;
    return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
  }

  // Side impact: strictly isolate left (-Z driver door) vs right (+Z passenger door)
  if (sideSign < 0) {
    const prevDmg = clamp(v.leftSideDamage ?? 0, 0, 1);
    const nextDmg = clamp(prevDmg + rawGain, 0, 1);
    v.leftSideDamage = nextDmg;
    v.sideDamage = Math.max(nextDmg, clamp(v.rightSideDamage ?? 0, 0, 1));

    const wasDamaged = Boolean(v.leftDoorDamaged);
    if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
      return 0;
    }
    v.leftDoorDamaged = true;
    if (instantBreak || nextDmg > 0.92) {
      v.leftDoorUnlatched = true;
      v.doorOpenAngle = Math.max(v.doorOpenAngle ?? 0, 0.12);
      v.leftDoorVel = Math.max(v.leftDoorVel ?? 0, 1.4 + Math.min(2.6, impactSpeedMps * 0.1));
    }
    if (wasDamaged) return 1;
    return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
  }

  const prevDmg = clamp(v.rightSideDamage ?? 0, 0, 1);
  const nextDmg = clamp(prevDmg + rawGain, 0, 1);
  v.rightSideDamage = nextDmg;
  v.sideDamage = Math.max(clamp(v.leftSideDamage ?? 0, 0, 1), nextDmg);

  const wasDamaged = Boolean(v.rightDoorDamaged);
  if (!wasDamaged && nextDmg < PANEL_ACCUM_TRIGGER) {
    return 0;
  }
  v.rightDoorDamaged = true;
  if (instantBreak || nextDmg > 0.92) {
    v.rightDoorUnlatched = true;
    v.rightDoorOpenAngle = Math.max(v.rightDoorOpenAngle ?? 0, 0.12);
    v.rightDoorVel = Math.max(v.rightDoorVel ?? 0, 1.4 + Math.min(2.6, impactSpeedMps * 0.1));
  }
  if (wasDamaged) return 1;
  return clamp((nextDmg - PANEL_ACCUM_TRIGGER) / rawGain, instantBreak ? 0.45 : 0.18, 1);
}

export type BulletPanelTarget = 'none' | 'hood' | 'trunk' | 'left_door' | 'right_door';

export interface BulletPanelImpulseResult {
  panel: BulletPanelTarget;
  unlatchedNow: boolean;
  angularImpulse: number;
}

/**
 * Applies physical momentum and latch wear from a gunshot hitting a vehicle's hood, trunk,
 * or front side doors (both closed and swung-open panels).
 * Bullet directions are projected onto each panel's actual rotated surface normal so shots
 * push open doors shut from the outside, blast them wide open from the inside, slam open
 * hoods/trunks down from above, or pop latches open cleanly after wear threshold.
 */
export function applyBulletPanelImpulse(
  v: Vehicle,
  localX: number,
  localY: number,
  localZ: number,
  worldDirX: number,
  worldDirY: number,
  worldDirZ: number,
  shotDamage = 26
): BulletPanelImpulseResult {
  if (v.kind === 'moto') {
    return { panel: 'none', unlatchedNow: false, angularImpulse: 0 };
  }

  const cosH = Math.cos(v.heading);
  const sinH = Math.sin(v.heading);
  const dLen = Math.hypot(worldDirX, worldDirY, worldDirZ) || 1;
  const wDx = worldDirX / dLen;
  const wDy = worldDirY / dLen;
  const wDz = worldDirZ / dLen;

  const lDx = wDx * cosH + wDz * sinH;
  const lDz = -wDx * sinH + wDz * cosH;
  const lDy = wDy;

  const wearGain = clamp(shotDamage / 52, 0.24, 1.05);
  const halfL = Math.max(1.2, v.lengthM * 0.5);
  const halfW = Math.max(0.6, v.widthM * 0.5);

  // Detect swung-open side doors sticking past the hull width first
  const openLeftOut = (v.doorOpenAngle ?? 0) > 0.16 && localZ < -halfW + 0.04;
  const openRightOut = (v.rightDoorOpenAngle ?? 0) > 0.16 && localZ > halfW - 0.04;

  // 1. Left (-Z) driver door (open wing hit or mid-left hull hit)
  const hitLeftDoor =
    openLeftOut ||
    (localZ < -halfW * 0.35 && Math.abs(localX) <= halfL * 0.58 && localY >= 0.2);

  if (hitLeftDoor && !openRightOut) {
    v.leftSideDamage = clamp((v.leftSideDamage ?? 0) + wearGain * 0.16, 0, 1);
    v.sideDamage = Math.max(v.leftSideDamage, v.rightSideDamage ?? 0);
    v.leftDoorLatchWear = clamp((v.leftDoorLatchWear ?? 0) + wearGain, 0, 2);

    const isOpen = (v.doorOpenAngle ?? 0) > 0.02 || Boolean(v.leftDoorUnlatched);
    let unlatchedNow = false;

    if (!isOpen && v.leftDoorLatchWear >= PANEL_BULLET_LATCH_THRESHOLD) {
      v.leftDoorUnlatched = true;
      v.doorOpenAngle = Math.max(v.doorOpenAngle ?? 0, 0.20);
      const popVel = 2.4 + wearGain * 2.1;
      v.leftDoorVel = Math.max(v.leftDoorVel ?? 0, popVel);
      unlatchedNow = true;
      return { panel: 'left_door', unlatchedNow, angularImpulse: popVel };
    }

    if (!isOpen) {
      // Closed latched door shudders on the striker pin when struck
      v.doorOpenAngle = Math.max(v.doorOpenAngle ?? 0, 0.025 + wearGain * 0.025);
      const rattleVel = 0.85 + wearGain * 0.8;
      v.leftDoorVel = Math.max(v.leftDoorVel ?? 0, rattleVel);
      return { panel: 'left_door', unlatchedNow: false, angularImpulse: rattleVel };
    }

    // Swung-open door: project bullet onto rotated outward normal (+sin a, -cos a)
    const a = v.doorOpenAngle ?? 0;
    const outNx = Math.sin(a);
    const outNz = -Math.cos(a);
    const dotOut = lDx * outNx + lDz * outNz;
    // Lever arm along the door length (hits near the handle swing much harder than near the hinge)
    const doorFrontX = v.kind === 'chiva' ? 2.86 : v.kind === 'suv' ? 0.80 : 0.74;
    const leverFactor = clamp(Math.hypot(localX - doorFrontX, localZ + halfW) / 0.95, 0.45, 1.45);
    const imp = clamp(dotOut, -1, 1) * (3.9 + wearGain * 2.8) * leverFactor;
    // If hit very close to straight-on vertically/tangentially, add slight kinetic shudder
    const finalImp = Math.abs(imp) < 0.35 ? (dotOut >= 0 ? 0.45 : -0.45) : imp;
    v.leftDoorUnlatched = true;
    v.leftDoorVel = clamp((v.leftDoorVel ?? 0) + finalImp, -9.5, 9.5);
    return { panel: 'left_door', unlatchedNow: false, angularImpulse: finalImp };
  }

  // 2. Right (+Z) passenger door (open wing hit or mid-right hull hit)
  const hitRightDoor =
    openRightOut ||
    (localZ > halfW * 0.35 && Math.abs(localX) <= halfL * 0.58 && localY >= 0.2);

  if (hitRightDoor) {
    v.rightSideDamage = clamp((v.rightSideDamage ?? 0) + wearGain * 0.16, 0, 1);
    v.sideDamage = Math.max(v.leftSideDamage ?? 0, v.rightSideDamage);
    v.rightDoorLatchWear = clamp((v.rightDoorLatchWear ?? 0) + wearGain, 0, 2);

    const isOpen = (v.rightDoorOpenAngle ?? 0) > 0.02 || Boolean(v.rightDoorUnlatched);
    let unlatchedNow = false;

    if (!isOpen && v.rightDoorLatchWear >= PANEL_BULLET_LATCH_THRESHOLD) {
      v.rightDoorUnlatched = true;
      v.rightDoorOpenAngle = Math.max(v.rightDoorOpenAngle ?? 0, 0.20);
      const popVel = 2.4 + wearGain * 2.1;
      v.rightDoorVel = Math.max(v.rightDoorVel ?? 0, popVel);
      unlatchedNow = true;
      return { panel: 'right_door', unlatchedNow, angularImpulse: popVel };
    }

    if (!isOpen) {
      v.rightDoorOpenAngle = Math.max(v.rightDoorOpenAngle ?? 0, 0.025 + wearGain * 0.025);
      const rattleVel = 0.85 + wearGain * 0.8;
      v.rightDoorVel = Math.max(v.rightDoorVel ?? 0, rattleVel);
      return { panel: 'right_door', unlatchedNow: false, angularImpulse: rattleVel };
    }

    // Swung-open right door outward normal is (+sin a, +cos a)
    const a = v.rightDoorOpenAngle ?? 0;
    const outNx = Math.sin(a);
    const outNz = Math.cos(a);
    const dotOut = lDx * outNx + lDz * outNz;
    const doorFrontX = v.kind === 'chiva' ? 2.86 : v.kind === 'suv' ? 0.80 : 0.74;
    const leverFactor = clamp(Math.hypot(localX - doorFrontX, localZ - halfW) / 0.95, 0.45, 1.45);
    const imp = clamp(dotOut, -1, 1) * (3.9 + wearGain * 2.8) * leverFactor;
    const finalImp = Math.abs(imp) < 0.35 ? (dotOut >= 0 ? 0.45 : -0.45) : imp;
    v.rightDoorUnlatched = true;
    v.rightDoorVel = clamp((v.rightDoorVel ?? 0) + finalImp, -9.5, 9.5);
    return { panel: 'right_door', unlatchedNow: false, angularImpulse: finalImp };
  }

  // 3. Front Hood zone
  if (localX > halfL * 0.30 && localY >= 0.36) {
    v.frontDamage = clamp((v.frontDamage ?? 0) + wearGain * 0.16, 0, 1);
    v.hoodLatchWear = clamp((v.hoodLatchWear ?? 0) + wearGain, 0, 2);

    const isFree = Boolean(v.hoodDamaged) || Boolean(v.hoodUnlatched);
    if (!isFree && v.hoodLatchWear >= PANEL_BULLET_LATCH_THRESHOLD) {
      v.hoodUnlatched = true;
      v.hoodAngle = Math.max(v.hoodAngle ?? 0, 0.16);
      const popVel = 3.1 + wearGain * 2.4;
      v.hoodVel = Math.max(v.hoodVel ?? 0, popVel);
      return { panel: 'hood', unlatchedNow: true, angularImpulse: popVel };
    }

    if (!isFree) {
      // Latched hood rattles visibly on the catch when hit
      v.hoodAngle = Math.max(v.hoodAngle ?? 0, 0.025 + wearGain * 0.022);
      const rattleVel = 1.0 + wearGain * 0.9;
      v.hoodVel = Math.max(v.hoodVel ?? 0, rattleVel);
      return { panel: 'hood', unlatchedNow: false, angularImpulse: rattleVel };
    }

    const a = v.hoodAngle ?? HOOD_UNLATCHED_MIN_RAD;
    // Hood pivots at windshield base (+Z rotation lifts front nose up -> upward normal = (+sin a, +cos a))
    const upNx = Math.sin(a);
    const upNy = Math.cos(a);
    const dotUp = lDx * upNx + lDy * upNy;
    const leverFactor = clamp((localX - halfL * 0.25) / (halfL * 0.65), 0.5, 1.4);
    // Hitting top downward (dotUp < -0.15) pushes hood shut; hitting front edge/underneath kicks it upward!
    const dirSign = dotUp < -0.18 ? -1 : 1;
    const mag = dirSign < 0 ? Math.abs(dotUp) : Math.max(0.52, Math.abs(dotUp));
    const imp = dirSign * mag * (3.2 + wearGain * 2.5) * leverFactor;
    v.hoodVel = clamp((v.hoodVel ?? 0) + imp, -9.0, 9.0);
    return { panel: 'hood', unlatchedNow: false, angularImpulse: imp };
  }

  // 4. Rear Trunk zone
  if (localX < -halfL * 0.30 && localY >= 0.36) {
    v.rearDamage = clamp((v.rearDamage ?? 0) + wearGain * 0.16, 0, 1);
    v.trunkLatchWear = clamp((v.trunkLatchWear ?? 0) + wearGain, 0, 2);

    const isFree = Boolean(v.trunkDamaged) || Boolean(v.trunkUnlatched);
    if (!isFree && v.trunkLatchWear >= PANEL_BULLET_LATCH_THRESHOLD) {
      v.trunkUnlatched = true;
      v.trunkAngle = Math.max(v.trunkAngle ?? 0, 0.16);
      const popVel = 2.8 + wearGain * 2.1;
      v.trunkVel = Math.max(v.trunkVel ?? 0, popVel);
      return { panel: 'trunk', unlatchedNow: true, angularImpulse: popVel };
    }

    if (!isFree) {
      v.trunkAngle = Math.max(v.trunkAngle ?? 0, 0.025 + wearGain * 0.022);
      const rattleVel = 0.95 + wearGain * 0.85;
      v.trunkVel = Math.max(v.trunkVel ?? 0, rattleVel);
      return { panel: 'trunk', unlatchedNow: false, angularImpulse: rattleVel };
    }

    const a = v.trunkAngle ?? TRUNK_UNLATCHED_MIN_RAD;
    // Trunk pivots at rear window base (-Z rotation lifts rear lip up -> upward normal = (-sin a, +cos a))
    const upNx = -Math.sin(a);
    const upNy = Math.cos(a);
    const dotUp = lDx * upNx + lDy * upNy;
    const leverFactor = clamp((-localX - halfL * 0.25) / (halfL * 0.65), 0.5, 1.4);
    const dirSign = dotUp < -0.18 ? -1 : 1;
    const mag = dirSign < 0 ? Math.abs(dotUp) : Math.max(0.50, Math.abs(dotUp));
    const imp = dirSign * mag * (2.9 + wearGain * 2.3) * leverFactor;
    v.trunkVel = clamp((v.trunkVel ?? 0) + imp, -8.5, 8.5);
    return { panel: 'trunk', unlatchedNow: false, angularImpulse: imp };
  }

  return { panel: 'none', unlatchedNow: false, angularImpulse: 0 };
}

/**
 * Resets all directional panel damage & hinge motion (used on vehicle spawn/recycle/respawn).
 */
export function resetVehiclePanelDamage(v: Vehicle): void {
  v.frontDamage = 0;
  v.rearDamage = 0;
  v.sideDamage = 0;
  v.leftSideDamage = 0;
  v.rightSideDamage = 0;
  v.hoodDamaged = false;
  v.trunkDamaged = false;
  v.hoodUnlatched = false;
  v.trunkUnlatched = false;
  v.hoodLatchWear = 0;
  v.trunkLatchWear = 0;
  v.leftDoorDamaged = false;
  v.rightDoorDamaged = false;
  v.leftDoorLatchWear = 0;
  v.rightDoorLatchWear = 0;
  v.leftDoorUnlatched = false;
  v.rightDoorUnlatched = false;
  v.leftDoorClosePending = false;
  v.driverDoorPullTimer = 0;
  v.doorOpenAngle = 0;
  v.rightDoorOpenAngle = 0;
  v.leftDoorVel = 0;
  v.rightDoorVel = 0;
  v.hoodAngle = 0;
  v.hoodVel = 0;
  v.trunkAngle = 0;
  v.trunkVel = 0;
}

/**
 * Steps pure rigid-body hinge simulation for front hoods and rear trunks (ZERO scripted sine flutter):
 * - Front hood (damaged or unlatched): oncoming relative air creates quadratic stagnation pressure lift
 *   under the open front lip (`aeroLift`), balanced against gravity, aerodynamic drag damping,
 *   and chassis inertia (`longAccel`, `suspVel`, `pitchVel`, `yawVel`).
 * - Rear trunk (damaged or unlatched): sheltered behind the cabin so forward airflow exerts mild
 *   downforce; responds to gravity, bumps, acceleration jolts, and gunfire impulses.
 * - Latched panels hit by bullets settle cleanly back down to `0` after rattling.
 */
export function stepVehicleHoodTrunkPhysics(v: Vehicle, dt: number, _timeSec = 0): void {
  if (v.kind === 'moto' || dt <= 0) return;

  const stepDt = Math.min(0.05, dt);
  const fwdSpeed = v.speed;
  const longAccel = clamp(v.longAccel ?? 0, -22, 22);
  const suspJolt = clamp(v.suspVel ?? 0, -4, 4);
  const pitchVel = clamp(v.pitchVel ?? 0, -4, 4);
  const yawSpeed = Math.abs(v.yawVel ?? 0) * Math.abs(fwdSpeed);

  const hoodFree = Boolean(v.hoodDamaged) || Boolean(v.hoodUnlatched);
  if (hoodFree) {
    const restMin = v.hoodDamaged ? HOOD_REST_MIN_RAD : HOOD_UNLATCHED_MIN_RAD;
    let angle = clamp(v.hoodAngle ?? restMin, restMin, HOOD_OPEN_MAX_RAD);
    let vel = v.hoodVel ?? 0;

    // Pure aerodynamic pressure lift on the underside of the front-ajar hood (no scripted oscillation):
    // Incoming stagnation pressure scales with v^2 * projected angle-of-attack opening factor
    const forwardAir = fwdSpeed > 0.5 ? fwdSpeed : 0;
    const attackFactor = clamp(0.76 + Math.sin(angle) * 0.62, 0.76, 1.32);
    const aeroLift = 0.029 * forwardAir * forwardAir * Math.cos(angle * 0.74) * attackFactor;
    // Reversing pushes relative air onto the top face of an already-raised hood
    const reverseAirPush = fwdSpeed < -1.0 ? -0.014 * fwdSpeed * fwdSpeed * Math.sin(angle) : 0;
    // Gravity torque pulling the hood CoM downward toward its rest stop
    const gravityTorque = -4.5 * Math.cos(angle);
    // Rigid-body chassis inertia coupling: braking pitches down, launch/bumps/yaw jolts jostle it
    const inertiaTorque =
      -longAccel * 0.16 * Math.cos(angle) +
      suspJolt * 0.62 +
      pitchVel * 0.42 +
      (angle > restMin + 0.04 ? Math.min(2.2, yawSpeed * 0.04) * Math.sin(angle) : 0);
    // Physical hinge damping + aerodynamic drag opposing angular speed
    const dampingTorque = -(3.15 + Math.abs(fwdSpeed) * 0.068) * vel;

    const totalAccel = aeroLift + reverseAirPush + gravityTorque + inertiaTorque + dampingTorque;
    vel += totalAccel * stepDt;
    angle += vel * stepDt;

    if (angle <= restMin) {
      angle = restMin;
      if (vel < 0) vel = -vel * 0.28;
      if (Math.abs(vel) < 0.05) vel = 0;
    } else if (angle >= HOOD_OPEN_MAX_RAD) {
      angle = HOOD_OPEN_MAX_RAD;
      if (vel > 0) vel = -vel * 0.22;
    }

    v.hoodAngle = angle;
    v.hoodVel = vel;
  } else if ((v.hoodAngle ?? 0) > 0.0005 || Math.abs(v.hoodVel ?? 0) > 0.0005) {
    // Latched hood spring-back rattle after bullet strike
    let angle = v.hoodAngle ?? 0;
    let vel = v.hoodVel ?? 0;
    const springAccel = -angle * 165 - vel * 18;
    vel += springAccel * stepDt;
    angle += vel * stepDt;
    if (angle <= 0.001 && Math.abs(vel) < 0.08) {
      angle = 0;
      vel = 0;
    } else if (angle < 0) {
      angle = 0;
      vel = Math.max(0, -vel * 0.25);
    }
    v.hoodAngle = Math.min(0.12, angle);
    v.hoodVel = vel;
  }

  const trunkFree = Boolean(v.trunkDamaged) || Boolean(v.trunkUnlatched);
  if (trunkFree) {
    const restMin = v.trunkDamaged ? TRUNK_REST_MIN_RAD : TRUNK_UNLATCHED_MIN_RAD;
    let angle = clamp(v.trunkAngle ?? restMin, restMin, TRUNK_OPEN_MAX_RAD);
    let vel = v.trunkVel ?? 0;

    // Rear trunk is sheltered behind the cabin: forward wind presses over it (never lifts it open)
    const forwardAirDownforce = fwdSpeed > 1.5 ? -0.0055 * fwdSpeed * fwdSpeed * Math.sin(angle) : 0;
    const gravityTorque = -4.6 * Math.cos(angle);
    const inertiaTorque = clamp(longAccel, -12, 12) * 0.08 + suspJolt * 0.42 - pitchVel * 0.30;
    const dampingTorque = -(3.65 + Math.abs(fwdSpeed) * 0.045) * vel;

    const totalAccel = forwardAirDownforce + gravityTorque + inertiaTorque + dampingTorque;
    vel += totalAccel * stepDt;
    angle += vel * stepDt;

    if (angle <= restMin) {
      angle = restMin;
      if (vel < 0) vel = -vel * 0.24;
      if (Math.abs(vel) < 0.05) vel = 0;
    } else if (angle >= TRUNK_OPEN_MAX_RAD) {
      angle = TRUNK_OPEN_MAX_RAD;
      if (vel > 0) vel = -vel * 0.20;
    }

    v.trunkAngle = angle;
    v.trunkVel = vel;
  } else if ((v.trunkAngle ?? 0) > 0.0005 || Math.abs(v.trunkVel ?? 0) > 0.0005) {
    let angle = v.trunkAngle ?? 0;
    let vel = v.trunkVel ?? 0;
    const springAccel = -angle * 165 - vel * 18;
    vel += springAccel * stepDt;
    angle += vel * stepDt;
    if (angle <= 0.001 && Math.abs(vel) < 0.08) {
      angle = 0;
      vel = 0;
    } else if (angle < 0) {
      angle = 0;
      vel = Math.max(0, -vel * 0.25);
    }
    v.trunkAngle = Math.min(0.12, angle);
    v.trunkVel = vel;
  }
}

export interface StepVehicleDoorsOptions {
  /** True when the seated player is actively holding forward/reverse throttle */
  playerThrottleHeld?: boolean;
  /** True to skip physics for left door while an animation sequence explicitly controls it */
  lockLeftDoor?: boolean;
  /** True to skip physics for right door while an animation sequence explicitly controls it */
  lockRightDoor?: boolean;
}

export interface StepVehicleDoorsResult {
  leftLatchedClosed: boolean;
  rightLatchedClosed: boolean;
  driverPullingDoor: boolean;
}

/**
 * Steps rigid-body hinge physics for front side doors (`left` = driver `-Z`, `right` = passenger `+Z`).
 * - Open doors stay open naturally on stationary cars via check-strap detent friction (never auto-close).
 * - Driving acceleration swings open front-hinged doors backward/shut; braking flings them forward/open.
 * - Cornering (`yawVel * speed`) pushes the outside door open and the inside door shut.
 * - Forward airflow pushes open doors shut; reversing catches inside the door and pushes it wide open.
 * - If the player boarded and accelerated immediately (`leftDoorClosePending`), releasing the throttle
 *   makes the seated character pull the door cleanly shut; hitting throttle again cancels the pull.
 */
export function stepVehicleDoorPhysics(
  v: Vehicle,
  dt: number,
  opts?: StepVehicleDoorsOptions
): StepVehicleDoorsResult {
  const res: StepVehicleDoorsResult = {
    leftLatchedClosed: false,
    rightLatchedClosed: false,
    driverPullingDoor: false,
  };
  if (v.kind === 'moto' || dt <= 0) return res;

  const stepDt = Math.min(0.05, dt);
  const fwdSpeed = v.speed;
  const longAccel = clamp(v.longAccel ?? 0, -24, 24);
  const latAccel = clamp((v.yawVel ?? 0) * fwdSpeed, -20, 20);
  const suspJolt = clamp(v.suspVel ?? 0, -4, 4);
  const rollVel = clamp(v.rollVel ?? 0, -4, 4);

  const playerThrottleHeld = Boolean(opts?.playerThrottleHeld);
  const sides: Array<'left' | 'right'> = ['left', 'right'];

  for (let si = 0; si < sides.length; si++) {
    const side = sides[si];
    if (side === 'left' && opts?.lockLeftDoor) continue;
    if (side === 'right' && opts?.lockRightDoor) continue;

    let angle = side === 'left' ? (v.doorOpenAngle ?? 0) : (v.rightDoorOpenAngle ?? 0);
    let vel = side === 'left' ? (v.leftDoorVel ?? 0) : (v.rightDoorVel ?? 0);
    let unlatched = side === 'left' ? Boolean(v.leftDoorUnlatched) : Boolean(v.rightDoorUnlatched);
    const bent = side === 'left' ? Boolean(v.leftDoorDamaged) : Boolean(v.rightDoorDamaged);

    // Zero work when door is cleanly shut & latched
    if (angle <= 0.0005 && Math.abs(vel) <= 0.0005 && !unlatched) {
      if (side === 'left') {
        v.doorOpenAngle = 0;
        v.leftDoorVel = 0;
        v.leftDoorClosePending = false;
        v.driverDoorPullTimer = 0;
      } else {
        v.rightDoorOpenAngle = 0;
        v.rightDoorVel = 0;
      }
      continue;
    }

    // Latched door bullet rattle spring-back (closes tightly instead of staying open)
    if (!unlatched && angle > 0 && angle < 0.14 && !(side === 'left' && v.leftDoorClosePending)) {
      const springAccel = -angle * 155 - vel * 18;
      vel += springAccel * stepDt;
      angle += vel * stepDt;
      if (angle <= 0.002 && Math.abs(vel) < 0.09) {
        angle = 0;
        vel = 0;
      } else if (angle < 0) {
        angle = 0;
        vel = Math.max(0, -vel * 0.22);
      }
      if (side === 'left') {
        v.doorOpenAngle = angle;
        v.leftDoorVel = vel;
      } else {
        v.rightDoorOpenAngle = angle;
        v.rightDoorVel = vel;
      }
      continue;
    }

    // Mark open door unlatched if it was opened by another system (e.g. bailout/interrupted NPC)
    if (angle > 0.02 && !unlatched) {
      unlatched = true;
    }

    // Check if seated player should pull the left door shut upon releasing the throttle
    let driverPullAccel = 0;
    if (side === 'left' && v.occupiedBy === 'player' && v.leftDoorClosePending) {
      if (playerThrottleHeld) {
        // Player kept/resumed accelerating: abort reach-to-close so door swings freely with car physics
        v.driverDoorPullTimer = DRIVER_DOOR_PULL_DELAY_SEC;
      } else {
        const pullDelay = (v.driverDoorPullTimer ?? DRIVER_DOOR_PULL_DELAY_SEC) - stepDt;
        v.driverDoorPullTimer = Math.max(0, pullDelay);
        if (pullDelay <= 0) {
          res.driverPullingDoor = true;
          const desiredCloseVel = -5.6;
          driverPullAccel = (desiredCloseVel - vel) * 14.0;
        }
      }
    }

    const sideSign = side === 'left' ? 1 : -1;
    // Inertial torque from vehicle linear acceleration (front-hinged CoM sits behind hinge)
    const sinArm = Math.sin(Math.max(0.14, angle));
    const longInertia = -longAccel * 0.25 * sinArm;
    // Inertial torque from cornering: turning right (latAccel > 0) flings left door open, shuts right door
    const turnInertia = latAccel * sideSign * 0.24 * Math.cos(angle * 0.72);
    // Relative airflow: forward speed slams front-hinged doors shut; reverse catches inside & opens wide
    const forwardAir = fwdSpeed > 0.5 ? fwdSpeed : 0;
    const reverseAir = fwdSpeed < -0.5 ? -fwdSpeed : 0;
    const aeroClose = -0.022 * forwardAir * forwardAir * Math.sin(angle);
    const aeroReverseOpen =
      0.042 * reverseAir * reverseAir * Math.cos(angle * 0.55) * Math.max(0.32, Math.sin(angle + 0.18));
    // Suspension bumps & body roll jostle loose doors
    const chassisJolt = suspJolt * 0.36 + rollVel * (-sideSign) * 0.35;
    // Check-strap friction & viscous damping so stationary open doors stay open realistically
    const dryFriction = Math.abs(vel) > 0.01 ? -0.35 * Math.sign(vel) : 0;
    const viscousDamp = -(2.05 + Math.abs(fwdSpeed) * 0.045) * vel;

    const totalAccel =
      longInertia +
      turnInertia +
      aeroClose +
      aeroReverseOpen +
      chassisJolt +
      dryFriction +
      viscousDamp +
      driverPullAccel;

    vel += totalAccel * stepDt;
    // Prevent dry friction from jittering near zero when forces are tiny
    if (
      !res.driverPullingDoor &&
      Math.abs(vel) < 0.035 &&
      Math.abs(longInertia + turnInertia + aeroClose + aeroReverseOpen + chassisJolt) < 0.42
    ) {
      vel = 0;
    }

    angle += vel * stepDt;

    if (angle <= DOOR_LATCH_CLOSE_RAD && vel < 0) {
      const slamThreshold = bent ? -2.35 : -1.05;
      if (vel <= slamThreshold || (res.driverPullingDoor && angle <= DOOR_LATCH_CLOSE_RAD)) {
        angle = 0;
        vel = 0;
        unlatched = false;
        if (side === 'left') {
          v.leftDoorClosePending = false;
          v.driverDoorPullTimer = 0;
          res.leftLatchedClosed = true;
        } else {
          res.rightLatchedClosed = true;
        }
      } else if (angle <= 0) {
        angle = 0.018;
        vel = -vel * 0.28;
      }
    } else if (angle <= 0) {
      angle = 0;
      if (vel < 0) vel = -vel * 0.26;
    } else if (angle >= DOOR_OPEN_MAX_RAD) {
      angle = DOOR_OPEN_MAX_RAD;
      if (vel > 0) vel = -vel * 0.28;
    }

    if (side === 'left') {
      v.doorOpenAngle = angle;
      v.leftDoorVel = vel;
      v.leftDoorUnlatched = unlatched;
    } else {
      v.rightDoorOpenAngle = angle;
      v.rightDoorVel = vel;
      v.rightDoorUnlatched = unlatched;
    }
  }

  return res;
}

export interface DoorWorldSegment {
  hx: number;
  hz: number;
  tx: number;
  tz: number;
  dirX: number;
  dirZ: number;
  outNx: number;
  outNz: number;
  doorLen: number;
  doorThick: number;
}

/**
 * Computes the world-XZ hinge-to-tip line segment and outward normal for a car/SUV/bus/police
 * front door matching the exact pivot geometry in `models3d.ts`.
 */
export function getVehicleDoorWorldSegment(
  v: Vehicle,
  side: 'left' | 'right',
  angle: number
): DoorWorldSegment {
  const doorFrontX = v.kind === 'chiva' ? 2.86 : v.kind === 'suv' ? 0.80 : 0.74;
  const doorRearX = v.kind === 'chiva' ? 1.56 : v.kind === 'suv' ? -0.26 : -0.24;
  const doorLen = doorFrontX - doorRearX;
  const doorThick = 0.11;
  const halfW = v.widthM * 0.5;
  const sideSign = side === 'left' ? -1 : 1;
  const hingeLocalZ = sideSign * (halfW - doorThick * 0.5);

  const cosH = Math.cos(v.heading);
  const sinH = Math.sin(v.heading);
  const fwdX = cosH;
  const fwdZ = sinH;
  const rightX = -sinH;
  const rightZ = cosH;

  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const hx = vx + fwdX * doorFrontX + rightX * hingeLocalZ;
  const hz = vz + fwdZ * doorFrontX + rightZ * hingeLocalZ;

  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  // Local panel points rearward (-cosA) and outward (sideSign * sinA)
  const dirX = fwdX * -cosA + rightX * (sideSign * sinA);
  const dirZ = fwdZ * -cosA + rightZ * (sideSign * sinA);
  // Local outward normal points (+sinA, sideSign * cosA)
  const outNx = fwdX * sinA + rightX * (sideSign * cosA);
  const outNz = fwdZ * sinA + rightZ * (sideSign * cosA);

  return {
    hx,
    hz,
    tx: hx + dirX * doorLen,
    tz: hz + dirZ * doorLen,
    dirX,
    dirZ,
    outNx,
    outNz,
    doorLen,
    doorThick,
  };
}

export interface ResolveDoorCollisionsOptions {
  lockLeftDoor?: boolean;
  lockRightDoor?: boolean;
  skipPlayer?: boolean;
  pushOutFn?: (
    x: number,
    z: number,
    radius: number
  ) => { x: number; z: number; hit: boolean };
  /** Optional override for environment static collider test (defaults to isPointInsideStaticColliderXZ) */
  envCollidesFn?: (x: number, z: number, radius: number, minHeightM: number) => boolean;
}

export interface ResolveDoorCollisionsResult {
  envHit: boolean;
  vehicleHit: boolean;
  characterHit: boolean;
  maxImpactVel: number;
}

function pointHitsOtherVehicle(
  sx: number,
  sz: number,
  ox: number,
  oz: number,
  oCos: number,
  oSin: number,
  oHalfL: number,
  oHalfW: number,
  pad: number
): boolean {
  const dx = sx - ox;
  const dz = sz - oz;
  const lx = dx * oCos + dz * oSin;
  const lz = -dx * oSin + dz * oCos;
  return Math.abs(lx) < oHalfL + pad && Math.abs(lz) < oHalfW + pad;
}

/**
 * Resolves solid collisions for swung-open front vehicle doors against:
 * 1) Environment static colliders (buildings, walls, poles, trees)
 * 2) Other nearby vehicles (clamps angle back so doors don't clip through hulls)
 * 3) Player and NPC pedestrians (two-way separation + angular impulse swinging the door)
 */
export function resolveVehicleDoorCollisions(
  v: Vehicle,
  vehicles: Vehicle[],
  player: PlayerState,
  peds: Pedestrian[],
  opts?: ResolveDoorCollisionsOptions
): ResolveDoorCollisionsResult {
  const result: ResolveDoorCollisionsResult = {
    envHit: false,
    vehicleHit: false,
    characterHit: false,
    maxImpactVel: 0,
  };
  if (v.kind === 'moto' || v.hp <= 0) return result;

  const envCollides = opts?.envCollidesFn ?? isPointInsideStaticColliderXZ;
  const pushOutFn = opts?.pushOutFn;
  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const sides: Array<'left' | 'right'> = ['left', 'right'];

  // Gather nearby candidate vehicles once per vehicle
  const nearVehicles: Array<{
    x: number;
    z: number;
    cosH: number;
    sinH: number;
    halfL: number;
    halfW: number;
  }> = [];

  for (let i = 0; i < vehicles.length; i++) {
    const o = vehicles[i];
    if (o.id === v.id || o.hp <= 0) continue;
    const ox = lngToX(o.lng);
    const oz = latToZ(o.lat);
    const maxReach = (v.lengthM + o.lengthM) * 0.55 + 1.9;
    const dx = ox - vx;
    const dz = oz - vz;
    if (dx * dx + dz * dz > maxReach * maxReach) continue;
    nearVehicles.push({
      x: ox,
      z: oz,
      cosH: Math.cos(o.heading),
      sinH: Math.sin(o.heading),
      halfL: Math.max(0.5, o.lengthM * 0.5),
      halfW: Math.max(0.28, o.widthM * 0.5),
    });
  }

  for (let si = 0; si < sides.length; si++) {
    const side = sides[si];
    if (side === 'left' && opts?.lockLeftDoor) continue;
    if (side === 'right' && opts?.lockRightDoor) continue;

    let angle = side === 'left' ? (v.doorOpenAngle ?? 0) : (v.rightDoorOpenAngle ?? 0);
    let vel = side === 'left' ? (v.leftDoorVel ?? 0) : (v.rightDoorVel ?? 0);
    let unlatched = side === 'left' ? Boolean(v.leftDoorUnlatched) : Boolean(v.rightDoorUnlatched);
    if (angle <= 0.05) continue;

    const sampleUs = [0.38, 0.69, 1.0];
    const bladeRadius = 0.11;

    const testObstacleHit = (testAngle: number): { env: boolean; veh: boolean } => {
      const seg = getVehicleDoorWorldSegment(v, side, testAngle);
      let env = false;
      let veh = false;
      for (let ui = 0; ui < sampleUs.length; ui++) {
        const u = sampleUs[ui];
        const sx = seg.hx + seg.dirX * (seg.doorLen * u);
        const sz = seg.hz + seg.dirZ * (seg.doorLen * u);
        if (!env && envCollides(sx, sz, bladeRadius, 0.35)) {
          env = true;
        }
        if (!veh && nearVehicles.length > 0) {
          for (let ni = 0; ni < nearVehicles.length; ni++) {
            const ov = nearVehicles[ni];
            if (pointHitsOtherVehicle(sx, sz, ov.x, ov.z, ov.cosH, ov.sinH, ov.halfL, ov.halfW, 0.09)) {
              veh = true;
              break;
            }
          }
        }
        if (env || veh) break;
      }
      return { env, veh };
    };

    const initialHit = testObstacleHit(angle);
    if (initialHit.env || initialHit.veh) {
      let lo = 0;
      let hi = angle;
      let best = 0;
      const zeroHit = testObstacleHit(0.03);
      if (!zeroHit.env && !zeroHit.veh) {
        best = 0.03;
        for (let iter = 0; iter < 6; iter++) {
          const mid = (lo + hi) * 0.5;
          const midHit = testObstacleHit(mid);
          if (midHit.env || midHit.veh) {
            hi = mid;
          } else {
            best = mid;
            lo = mid;
          }
        }
      } else {
        best = Math.min(angle, 0.05);
      }

      const prevVel = vel;
      const vehSpeed = Math.abs(v.speed);
      angle = best;
      if (vel > 0) {
        vel = -Math.max(0.18, vel * 0.25);
      } else if (vehSpeed > 0.6) {
        vel = clamp(vel - Math.min(4.2, vehSpeed * 0.34), -8.5, 8.5);
      } else {
        vel *= 0.45;
      }
      unlatched = true;
      const impactMag = Math.max(Math.abs(prevVel), vehSpeed * 0.35);
      if (impactMag > result.maxImpactVel) result.maxImpactVel = impactMag;
      if (initialHit.env && !zeroHit.env) result.envHit = true;
      if (initialHit.veh && !zeroHit.veh) result.vehicleHit = true;
    }

    // Resolve two-way collisions with player and NPC pedestrians against the clamped door blade
    if (angle > 0.08) {
      const seg = getVehicleDoorWorldSegment(v, side, angle);
      const vehSpeed = Math.abs(v.speed);

      const collideCharacter = (
        cx: number,
        cz: number,
        charRadius: number,
        applyPosition: (nx: number, nz: number) => void
      ): boolean => {
        const abx = seg.tx - seg.hx;
        const aby = seg.tz - seg.hz;
        const abLenSq = abx * abx + aby * aby || 1;
        const u = clamp(((cx - seg.hx) * abx + (cz - seg.hz) * aby) / abLenSq, 0, 1);
        const qx = seg.hx + abx * u;
        const qz = seg.hz + aby * u;
        const dx = cx - qx;
        const dz = cz - qz;
        const dist = Math.hypot(dx, dz);
        const minDist = charRadius + 0.085;
        if (dist >= minDist) return false;

        let nx: number;
        let nz: number;
        if (dist > 0.001) {
          nx = dx / dist;
          nz = dz / dist;
        } else {
          nx = seg.outNx;
          nz = seg.outNz;
        }
        const pen = minDist - dist;
        const extraMovingPush = vehSpeed > 3.5 ? Math.min(0.42, vehSpeed * 0.036) : 0;
        let outX = cx + nx * (pen + 0.02 + extraMovingPush);
        let outZ = cz + nz * (pen + 0.02 + extraMovingPush);
        if (pushOutFn) {
          const safe = pushOutFn(outX, outZ, charRadius);
          outX = safe.x;
          outZ = safe.z;
        }
        applyPosition(outX, outZ);

        // Two-way impulse: force from character into door is (-nx, -nz)
        const dotOut = -nx * seg.outNx - nz * seg.outNz;
        const lever = clamp(u, 0.35, 1.25);
        const sign = dotOut >= 0 ? 1 : -1;
        const mag = Math.max(0.55, Math.abs(dotOut) * (1.85 + pen * 4.5 + vehSpeed * 0.22)) * lever;
        vel = clamp(vel + sign * mag, -8.5, 8.5);
        unlatched = true;
        if (mag > result.maxImpactVel) result.maxImpactVel = mag;
        return true;
      };

      // Player collision (skip if seated inside this car or actively animating hijack/exit/arrest)
      if (!opts?.skipPlayer && player.vehicleId !== v.id && player.hp > 0) {
        const px = lngToX(player.lng);
        const pz = latToZ(player.lat);
        const hit = collideCharacter(px, pz, 0.34, (outX, outZ) => {
          const ll = metersXZToLatLng(outX, outZ);
          player.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
          player.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
        });
        if (hit) result.characterHit = true;
      }

      // NPC pedestrians & police officers collision
      for (let pi = 0; pi < peds.length; pi++) {
        const p = peds[pi];
        if (p.state === 'ko' && (!p.ragdoll || p.ragdoll.phase === 'none')) continue;
        // Skip officer while actively animating through this exact door
        if (
          p.role === 'police' &&
          p.sourceVehicleId === v.id &&
          (p.sourceSeatSide ?? 'left') === side &&
          (p.policeDoorPhase === 'exiting_open' ||
            p.policeDoorPhase === 'exiting_step' ||
            p.policeDoorPhase === 'entering_step' ||
            p.policeDoorPhase === 'entering_close')
        ) {
          continue;
        }
        const px = lngToX(p.lng);
        const pz = latToZ(p.lat);
        // Fast pre-reject
        const ddx = px - vx;
        const ddz = pz - vz;
        if (ddx * ddx + ddz * ddz > 18) continue;
        const hit = collideCharacter(px, pz, 0.32, (outX, outZ) => {
          const ll = metersXZToLatLng(outX, outZ);
          p.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
          p.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
        });
        if (hit) result.characterHit = true;
      }
    }

    if (side === 'left') {
      v.doorOpenAngle = angle;
      v.leftDoorVel = vel;
      v.leftDoorUnlatched = unlatched;
    } else {
      v.rightDoorOpenAngle = angle;
      v.rightDoorVel = vel;
      v.rightDoorUnlatched = unlatched;
    }
  }

  return result;
}
