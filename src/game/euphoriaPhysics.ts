import { latToZ, lngToX, surfaceHeightAtXZ, xToLng, zToLat } from './geo';
import {
  isPedestrianEntity,
  resolvePedWalkSpeed,
  type EuphoriaBodyState,
  type GunshotHitZone,
  type Pedestrian,
  type PlayerState,
  type UrbanBounds,
} from './types';
import { clamp } from './mathUtils';

/**
 * Classifies a bullet impact on a standing humanoid (relY measured from ground feet)
 * into an anatomical hit zone driving procedural Euphoria clutching, twisting, and buckling.
 */
export function classifyGunshotHitZone(
  relY: number,
  hitOffsetRightM: number,
  isHeadshot = false
): GunshotHitZone {
  if (isHeadshot || relY >= 1.28) return 'head';
  if (relY >= 0.96) {
    if (hitOffsetRightM <= -0.15) return 'shoulder_l';
    if (hitOffsetRightM >= 0.15) return 'shoulder_r';
    return 'chest';
  }
  if (relY >= 0.72) return 'abdomen';
  if (relY >= 0.56) return 'pelvis';
  return hitOffsetRightM < 0 ? 'leg_l' : 'leg_r';
}

function capturePedWalkSpeed(entity: PlayerState | Pedestrian): void {
  if (
    isPedestrianEntity(entity) &&
    entity.walkSpeed === undefined &&
    entity.state !== 'ko' &&
    Number.isFinite(entity.speed) &&
    entity.speed > 0.1 &&
    entity.speed <= 3.5
  ) {
    entity.walkSpeed = entity.speed;
  }
}

export const EUPHORIA_GRAVITY = 25.0;
const GETUP_DURATION_SEC = 0.68;

function stepSpring(
  val: number,
  vel: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): [number, number] {
  const acc = (target - val) * stiffness - vel * damping;
  const nextVel = vel + acc * dt;
  const nextVal = val + nextVel * dt;
  return [nextVal, nextVel];
}

export function createEuphoriaState(): EuphoriaBodyState {
  return {
    phase: 'none',
    phaseTime: 0,
    holdTimer: 0,
    vx: 0,
    vz: 0,
    vertY: 0,
    vertVel: 0,
    torsoPitch: 0,
    torsoRoll: 0,
    torsoTwist: 0,
    torsoPitchVel: 0,
    torsoRollVel: 0,
    torsoTwistVel: 0,
    headPitch: 0,
    headRoll: 0,
    headYaw: 0,
    headPitchVel: 0,
    headRollVel: 0,
    headYawVel: 0,
    armLPitch: 0,
    armLRoll: 0,
    armRPitch: 0,
    armRRoll: 0,
    legLPitch: 0,
    legLRoll: 0,
    legRPitch: 0,
    legRRoll: 0,
    armLYaw: 0,
    armRYaw: 0,
    elbowLBend: 0,
    elbowRBend: 0,
    kneeLBend: 0,
    kneeRBend: 0,
    crouchDip: 0,
    armLPitchVel: 0,
    armRPitchVel: 0,
    legLPitchVel: 0,
    legRPitchVel: 0,
    stumblePhase: 0,
    stumbleInstability: 0,
    braceAmount: 0,
    getupProgress: 0,
    impactSide: 1,
    fallForwardSign: 1,
    hitZone: 'general',
    woundClutch: 0,
    consecutiveHits: 0,
    lastHitTime: 0,
    reactionVariant: 0,
    reactionSeed: 0.5,
  };
}

export function resetEuphoriaState(e: EuphoriaBodyState): void {
  e.phase = 'none';
  e.phaseTime = 0;
  e.holdTimer = 0;
  e.vx = 0;
  e.vz = 0;
  e.vertY = 0;
  e.vertVel = 0;
  e.torsoPitch = 0;
  e.torsoRoll = 0;
  e.torsoTwist = 0;
  e.torsoPitchVel = 0;
  e.torsoRollVel = 0;
  e.torsoTwistVel = 0;
  e.headPitch = 0;
  e.headRoll = 0;
  e.headYaw = 0;
  e.headPitchVel = 0;
  e.headRollVel = 0;
  e.headYawVel = 0;
  e.armLPitch = 0;
  e.armLRoll = 0;
  e.armRPitch = 0;
  e.armRRoll = 0;
  e.legLPitch = 0;
  e.legLRoll = 0;
  e.legRPitch = 0;
  e.legRRoll = 0;
  e.armLYaw = 0;
  e.armRYaw = 0;
  e.elbowLBend = 0;
  e.elbowRBend = 0;
  e.kneeLBend = 0;
  e.kneeRBend = 0;
  e.crouchDip = 0;
  e.armLPitchVel = 0;
  e.armRPitchVel = 0;
  e.legLPitchVel = 0;
  e.legRPitchVel = 0;
  e.stumblePhase = 0;
  e.stumbleInstability = 0;
  e.braceAmount = 0;
  e.getupProgress = 0;
  e.hitZone = 'general';
  e.woundClutch = 0;
  e.consecutiveHits = 0;
  e.lastHitTime = 0;
  e.reactionVariant = 0;
  e.reactionSeed = 0.5;
}

export function ensureEuphoriaState(entity: PlayerState | Pedestrian): EuphoriaBodyState {
  if (!entity.euphoria) {
    entity.euphoria = createEuphoriaState();
  }
  return entity.euphoria;
}

/**
 * Triggers a Euphoria-style active-balance stumble when struck with moderate force
 * (e.g. slow bumper tap or glancing shove). The character staggers, leans, windmills arms,
 * and takes hurried recovery steps — either regaining balance or collapsing into a tumble
 * if instability exceeds threshold or struck again mid-stumble!
 */
export function triggerEuphoriaStumble(
  entity: PlayerState | Pedestrian,
  impulseVx: number,
  impulseVz: number,
  severity01: number
): EuphoriaBodyState {
  capturePedWalkSpeed(entity);
  const e = ensureEuphoriaState(entity);
  const sev = clamp(severity01, 0.15, 1.35);

  const fwdX = Math.cos(entity.heading);
  const fwdZ = Math.sin(entity.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const localFwd = impulseVx * fwdX + impulseVz * fwdZ;
  const localRight = impulseVx * rightX + impulseVz * rightZ;
  const side: -1 | 1 = localRight >= 0 ? 1 : -1;
  const fwdSign: -1 | 1 = localFwd >= 0 ? 1 : -1;

  // Getting bumped while already stumbling tips the character cleanly into a full tumble
  if (e.phase === 'stumble' && (e.stumbleInstability + sev * 0.7 > 0.92)) {
    return triggerEuphoriaLaunch(
      entity,
      e.vx * 0.6 + impulseVx * 1.15,
      e.vz * 0.6 + impulseVz * 1.15,
      0.14,
      1.8 + sev * 1.5,
      side * (3.6 + sev * 2.8),
      1.6
    );
  }

  e.phase = 'stumble';
  e.phaseTime = 0;
  e.holdTimer = 0.52 + sev * 0.45;
  e.vx = impulseVx;
  e.vz = impulseVz;
  e.vertY = Math.max(e.vertY, 0);
  e.vertVel = Math.max(e.vertVel, 0);
  e.impactSide = side;
  e.fallForwardSign = fwdSign;
  e.stumbleInstability = clamp(sev * 0.85, 0.2, 1.2);
  e.stumblePhase = 0;
  e.braceAmount = 0.35 * sev;
  e.getupProgress = 0;

  // Immediate upper-body whip & neck lag opposite to impact impulse (authentic momentum transfer!)
  e.torsoPitchVel += -fwdSign * (3.2 + sev * 4.4);
  e.torsoRollVel += side * (2.6 + sev * 3.8);
  e.torsoTwistVel += -side * (2.2 + sev * 3.2);
  e.headPitchVel += fwdSign * (6.2 + sev * 5.0);
  e.headRollVel += -side * (5.0 + sev * 4.2);

  // Arms instinctively throw outward to counterbalance
  e.armLPitchVel += -fwdSign * 5.5 + 2.4;
  e.armRPitchVel += -fwdSign * 5.5 - 2.4;
  e.legLPitchVel += fwdSign * 4.0;
  e.legRPitchVel -= fwdSign * 3.5;

  return e;
}

/**
 * Triggers a Euphoria-style physical gunshot hit reaction:
 * - Bullet impulse pushes the torso along the shot direction and twists the struck shoulder away.
 * - Head and neck whip opposite the torso snap via spring-damper lag.
 * - Rapid-fire follow-up shots stack fresh jolts onto the active stagger.
 * - Keeps living NPCs on their feet taking frantic catch-steps and windmilling arms
 *   (instability capped below the collapse threshold so only fatal shots / wall slams knock them down).
 */
export function triggerEuphoriaGunshotStagger(
  entity: PlayerState | Pedestrian,
  bulletDirX: number,
  bulletDirZ: number,
  hitOffsetRightM: number,
  isHeadshot: boolean,
  severity01 = 0.8,
  hitZone?: GunshotHitZone,
  rng: () => number = Math.random
): EuphoriaBodyState {
  capturePedWalkSpeed(entity);
  const e = ensureEuphoriaState(entity);

  const bLen = Math.hypot(bulletDirX, bulletDirZ) || 1;
  const bux = bulletDirX / bLen;
  const buz = bulletDirZ / bLen;
  const sev = clamp(severity01, 0.35, 1.25);
  const seed = clamp(rng(), 0, 0.9999);
  const variant = Math.floor(seed * 4);

  const zone: GunshotHitZone =
    hitZone ??
    (isHeadshot
      ? 'head'
      : hitOffsetRightM <= -0.17
      ? 'shoulder_l'
      : hitOffsetRightM >= 0.17
      ? 'shoulder_r'
      : 'chest');

  const fwdX = Math.cos(entity.heading);
  const fwdZ = Math.sin(entity.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const localFwd = bux * fwdX + buz * fwdZ;
  const localRight = bux * rightX + buz * rightZ;
  const fwdSign: -1 | 1 = localFwd >= 0 ? 1 : -1;

  // Determine lateral spin torque from both bullet angle and which shoulder/side was struck
  const offSign = Math.abs(hitOffsetRightM) > 0.04 ? (hitOffsetRightM >= 0 ? 1 : -1) : 0;
  const zoneSideBias =
    zone === 'shoulder_l' || zone === 'leg_l'
      ? -0.45
      : zone === 'shoulder_r' || zone === 'leg_r'
      ? 0.45
      : 0;
  const torqueBasis = clamp(hitOffsetRightM * 2.1 + localRight * 0.45 + zoneSideBias, -1.2, 1.2);
  const side: -1 | 1 =
    zone === 'shoulder_l' || zone === 'leg_l'
      ? -1
      : zone === 'shoulder_r' || zone === 'leg_r'
      ? 1
      : Math.abs(torqueBasis) > 0.1
      ? torqueBasis >= 0
        ? 1
        : -1
      : offSign !== 0
      ? (offSign as -1 | 1)
      : localRight >= 0
      ? 1
      : -1;

  const wasStumbling = e.phase === 'stumble';
  const isLegHit = zone === 'leg_l' || zone === 'leg_r';
  const isGutHit = zone === 'abdomen' || zone === 'pelvis';
  const pushSpd = (isHeadshot ? 3.2 : isLegHit ? 1.7 : isGutHit ? 1.95 : 2.45) * (0.8 + sev * 0.3);
  const addVx = bux * pushSpd;
  const addVz = buz * pushSpd;

  if (wasStumbling) {
    // Rapid-fire follow-up bullet stacks fresh momentum & jolts while staying standing
    e.vx = clamp(e.vx * 0.46 + addVx * 0.88, -5.0, 5.0);
    e.vz = clamp(e.vz * 0.46 + addVz * 0.88, -5.0, 5.0);
    e.holdTimer = clamp(e.holdTimer + 0.48, 0.78, 1.45);
    e.stumbleInstability = clamp(e.stumbleInstability + 0.2 * sev, 0.56, 0.90);
    e.phaseTime = Math.min(e.phaseTime, 0.22);
    e.consecutiveHits = (e.consecutiveHits ?? 1) + 1;
  } else {
    e.phase = 'stumble';
    e.phaseTime = 0;
    e.holdTimer = clamp(
      (isHeadshot ? 0.96 : isGutHit ? 1.05 : isLegHit ? 0.98 : 0.82) + sev * 0.22,
      0.75,
      1.35
    );
    e.vx = addVx;
    e.vz = addVz;
    e.vertY = Math.max(e.vertY, 0);
    e.vertVel = Math.max(e.vertVel, 0);
    e.stumblePhase = isLegHit ? 0.8 : seed * Math.PI * 0.8;
    e.stumbleInstability = clamp(
      (isHeadshot ? 0.82 : isLegHit ? 0.8 : isGutHit ? 0.76 : 0.68) * (0.82 + sev * 0.18),
      0.52,
      0.90
    );
    e.braceAmount = 0.42 * sev;
    e.getupProgress = 0;
    e.consecutiveHits = 1;
  }

  e.impactSide = side;
  e.fallForwardSign = fwdSign;
  e.hitZone = zone;
  e.woundClutch = clamp((e.woundClutch ?? 0) * 0.35 + (isGutHit ? 1.15 : zone === 'chest' ? 0.95 : isLegHit ? 0.65 : 0.8) * sev, 0.35, 1.25);
  e.lastHitTime = 0;
  e.reactionSeed = seed;
  e.reactionVariant = variant;

  // Crisp, grounded ballistic recoil (bounded so torso NEVER whips 60-90° sideways!)
  // Note: torsoPitch positive = lean BACK (-X), negative = hunch FORWARD (+X).
  const snapMult = isHeadshot ? 1.18 : zone === 'shoulder_l' || zone === 'shoulder_r' ? 1.08 : 1.0;
  const pitchSnapSign = -fwdSign;
  e.torsoPitchVel = clamp(
    e.torsoPitchVel + pitchSnapSign * (isGutHit ? 1.9 : isLegHit ? 2.0 : 3.2 + sev * 1.9) * snapMult,
    -6.8,
    6.8
  );
  e.torsoRollVel = clamp(
    e.torsoRollVel + side * (isLegHit ? 2.4 : 1.4 + sev * 1.1) * snapMult,
    -4.0,
    4.0
  );
  e.torsoTwistVel = clamp(
    e.torsoTwistVel - torqueBasis * (zone === 'shoulder_l' || zone === 'shoulder_r' ? 3.8 : 2.5 + sev * 1.3) * snapMult,
    -5.0,
    5.0
  );

  // Authentic head/neck whiplash lagging OPPOSITE torso snap
  e.headPitchVel = clamp(e.headPitchVel - pitchSnapSign * (isHeadshot ? 12.0 : 6.8) * (0.8 + sev * 0.25), -15, 15);
  e.headRollVel = clamp(e.headRollVel - side * (isHeadshot ? 7.5 : 4.2) * (0.8 + sev * 0.25), -10, 10);
  e.headYawVel = clamp(e.headYawVel + torqueBasis * (isHeadshot ? 9.0 : 5.2), -12, 12);

  // Dynamic, low-to-mid arm impulse variation (NO forced overhead arm flings!)
  const vBias = (seed - 0.5) * 2.2;
  if (isGutHit) {
    e.armLPitchVel = clamp(e.armLPitchVel + 2.8 + vBias * 0.6, -6, 6);
    e.armRPitchVel = clamp(e.armRPitchVel + 2.4 - vBias * 0.6, -6, 6);
  } else if (variant === 0) {
    // Heavy drop: arms barely jerk, staying low and weighty
    e.armLPitchVel = clamp(e.armLPitchVel + 0.9 + vBias, -4.5, 4.5);
    e.armRPitchVel = clamp(e.armRPitchVel + 0.7 - vBias, -4.5, 4.5);
  } else if (variant === 1) {
    // Struck-side arm snaps inward toward wound, free arm stays heavy
    if (side < 0) {
      e.armLPitchVel = clamp(e.armLPitchVel + 3.4, -6, 6);
      e.armRPitchVel = clamp(e.armRPitchVel - 0.8 + vBias * 0.5, -4.5, 4.5);
    } else {
      e.armRPitchVel = clamp(e.armRPitchVel + 3.4, -6, 6);
      e.armLPitchVel = clamp(e.armLPitchVel - 0.8 + vBias * 0.5, -4.5, 4.5);
    }
  } else if (variant === 2) {
    // Tight mid-height brace
    e.armLPitchVel = clamp(e.armLPitchVel + 2.2, -5.5, 5.5);
    e.armRPitchVel = clamp(e.armRPitchVel + 1.9, -5.5, 5.5);
  } else {
    // Mild asymmetric counterbalance swing
    if (side < 0) {
      e.armLPitchVel = clamp(e.armLPitchVel + 2.6, -5.5, 5.5);
      e.armRPitchVel = clamp(e.armRPitchVel + 1.4, -5.5, 5.5);
    } else {
      e.armRPitchVel = clamp(e.armRPitchVel + 2.6, -5.5, 5.5);
      e.armLPitchVel = clamp(e.armLPitchVel + 1.4, -5.5, 5.5);
    }
  }

  // Asymmetric buckling catch-step kick in legs (struck leg buckles sharply!)
  if (zone === 'leg_l') {
    e.legLPitchVel = clamp(e.legLPitchVel - 5.5, -10, 10);
    e.legRPitchVel = clamp(e.legRPitchVel + 3.6, -10, 10);
  } else if (zone === 'leg_r') {
    e.legRPitchVel = clamp(e.legRPitchVel - 5.5, -10, 10);
    e.legLPitchVel = clamp(e.legLPitchVel + 3.6, -10, 10);
  } else {
    e.legLPitchVel = clamp(e.legLPitchVel + fwdSign * (3.6 + sev * 1.6), -9, 9);
    e.legRPitchVel = clamp(e.legRPitchVel - fwdSign * (3.2 + sev * 1.4), -9, 9);
  }

  return e;
}

/**
 * Triggers full Euphoria airborne & tumbling active-ragdoll physics (for motorcycle ejections,
 * high-speed vehicle impacts, or collapsed stumbles). Features spring-damper limb inertia,
 * reflexive ground bracing, neck whiplash, ground bounce splay, and natural smooth get-up.
 */
export function triggerEuphoriaLaunch(
  entity: PlayerState | Pedestrian,
  vx: number,
  vz: number,
  startVertY: number,
  startVertVel: number,
  spinRate: number,
  holdDurationSec: number
): EuphoriaBodyState {
  capturePedWalkSpeed(entity);
  const e = ensureEuphoriaState(entity);

  const fwdX = Math.cos(entity.heading);
  const fwdZ = Math.sin(entity.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const localFwd = vx * fwdX + vz * fwdZ;
  const localRight = vx * rightX + vz * rightZ;

  const side: -1 | 1 = Math.abs(localRight) > 0.25 ? (localRight >= 0 ? 1 : -1) : spinRate >= 0 ? 1 : -1;
  const fwdSign: -1 | 1 = localFwd >= -0.4 ? 1 : -1;
  const spd = Math.hypot(vx, vz);

  e.phase = startVertY > 0.05 || startVertVel > 0.6 ? 'airborne' : 'tumble';
  e.phaseTime = 0;
  e.holdTimer = Math.max(0.45, holdDurationSec);
  e.vx = vx;
  e.vz = vz;
  e.vertY = Math.max(0, startVertY);
  e.vertVel = startVertVel;
  e.impactSide = side;
  e.fallForwardSign = fwdSign;
  e.braceAmount = 0.85;
  e.getupProgress = 0;
  e.stumbleInstability = 1.0;

  // Initial angular momentum proportional to impact speed & spin
  e.torsoPitch = clamp(e.torsoPitch, -0.8, 0.8) + -fwdSign * 0.22;
  e.torsoRoll = clamp(e.torsoRoll, -0.8, 0.8) + side * 0.25;
  e.torsoPitchVel = -fwdSign * clamp(3.2 + spd * 0.34, 2.5, 9.0);
  e.torsoRollVel = side * clamp(Math.abs(spinRate) * 0.72 + spd * 0.22, 2.4, 9.5);
  e.torsoTwistVel = clamp(spinRate * 0.65, -8.5, 8.5);

  // Realistic head whiplash lag behind torso rotation
  e.headPitchVel = fwdSign * clamp(5.5 + spd * 0.45, 4.0, 12.0);
  e.headRollVel = -side * clamp(4.8 + spd * 0.38, 3.5, 11.0);
  e.headYawVel = -e.torsoTwistVel * 0.75;

  // Asynchronous limb kick so body never looks symmetrical or wooden
  e.armLPitchVel = -4.5 - spd * 0.35;
  e.armRPitchVel = 3.8 + spd * 0.28;
  e.legLPitchVel = 4.2 + spd * 0.3;
  e.legRPitchVel = -3.6 - spd * 0.25;

  entity.verticalY = e.vertY;
  entity.verticalVel = e.vertVel;
  entity.knockVx = e.vx;
  entity.knockVz = e.vz;
  entity.knockPitch = e.torsoPitch;
  entity.knockRoll = e.torsoRoll;
  entity.knockSpin = spinRate;

  return e;
}

/**
 * Advances Euphoria procedural balance, airborne bracing, tumble, bounce, slide, and smooth get-up.
 * Returns `true` while Euphoria owns the character's movement & pose, `false` once back to normal locomotion.
 */
export function stepEuphoriaBody(
  entity: PlayerState | Pedestrian,
  dt: number,
  bounds: UrbanBounds,
  pushPointOutOfWorld: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean },
  allowGetup: boolean
): boolean {
  const e = entity.euphoria;
  if (!e || e.phase === 'none') return false;

  const stepDt = Math.min(0.05, Math.max(0.0001, dt));
  e.phaseTime += stepDt;

  const curX = lngToX(entity.lng);
  const curZ = latToZ(entity.lat);
  const prevSurfY = surfaceHeightAtXZ(curX, curZ);

  // =========================================================================
  // PHASE 1: ACTIVE-BALANCE STUMBLE (Euphoria stepping & arm windmilling)
  // =========================================================================
  if (e.phase === 'stumble') {
    const rawX = curX + e.vx * stepDt;
    const rawZ = curZ + e.vz * stepDt;
    const safe = pushPointOutOfWorld(rawX, rawZ, 0.54);
    if (safe.hit) {
      // Hitting a wall while stumbling knocks the character cleanly into a fall!
      const wallSpd = Math.hypot(e.vx, e.vz);
      e.vx *= -0.35;
      e.vz *= -0.35;
      if (wallSpd > 2.2) {
        triggerEuphoriaLaunch(entity, e.vx, e.vz, 0.08, 1.4, e.impactSide * 4.2, 1.4);
        return true;
      }
    }

    const nLat = zToLat(safe.z);
    const nLng = xToLng(safe.x);
    entity.lat = clamp(nLat, bounds.south, bounds.north);
    entity.lng = clamp(nLng, bounds.west, bounds.east);

    // Friction & recovery braking from frantic footsteps
    const stumbleDrag = 2.85;
    e.vx *= Math.exp(-stumbleDrag * stepDt);
    e.vz *= Math.exp(-stumbleDrag * stepDt);
    const curSpd = Math.hypot(e.vx, e.vz);
    entity.speed = curSpd;

    e.lastHitTime = (e.lastHitTime ?? 0) + stepDt;
    const hitT = e.lastHitTime;
    const clutch = clamp(e.woundClutch ?? 0, 0, 1.35);
    const zone = e.hitZone ?? 'general';
    const instab = e.stumbleInstability;

    // Rapid unbalanced footstep cycle — slightly slower/limping when struck in a leg!
    const isLegHit = zone === 'leg_l' || zone === 'leg_r';
    const isGutHit = zone === 'abdomen' || zone === 'pelvis';
    const isShoulderHit = zone === 'shoulder_l' || zone === 'shoulder_r';
    e.stumblePhase += stepDt * ((isLegHit ? 8.2 : isGutHit ? 9.4 : 11.2) + curSpd * 1.55);
    const s = Math.sin(e.stumblePhase);
    const c = Math.cos(e.stumblePhase);

    // Multi-phase hunch/recoil curve with subtle, grounded body limits (NO 90-degree flips!)
    const clutchBlend = clamp((hitT - 0.04) / 0.16, 0, 1) * clamp(clutch, 0, 1);
    const variant = (e.reactionVariant ?? 0) % 4;
    const seed = e.reactionSeed ?? 0.5;
    const asym = (seed - 0.5) * 0.24;

    let targetPitch = -e.fallForwardSign * clamp(0.12 + curSpd * 0.05, 0.06, 0.28) * instab;
    let targetRoll = e.impactSide * clamp(0.06 + curSpd * 0.025, 0.03, 0.14) * instab + s * 0.045 * instab;
    let targetTwist = c * 0.1 * instab;
    let targetCrouch = (0.04 + Math.abs(s) * 0.04) * instab;

    // Right-hand-rule arm angles in Three.js (`armL` at -Z, `armR` at +Z, order='YXZ'):
    // Default arms stay LOW/MID (never raised straight up overhead!) and vary cleanly per shot.
    let armTargetL = 0.22 * instab + s * 0.22 * instab;
    let armTargetR = 0.22 * instab - s * 0.22 * instab;
    let armRollTargetL = (0.16 + 0.12 * Math.abs(c)) * instab;
    let armRollTargetR = -(0.16 + 0.12 * Math.abs(c)) * instab;
    let armYawTargetL = 0;
    let armYawTargetR = 0;
    let elbowTargetL = (0.48 + Math.max(0, s) * 0.28) * instab;
    let elbowTargetR = (0.48 + Math.max(0, -s) * 0.28) * instab;

    let legTargetL = s * (0.42 + 0.16 * instab);
    let legTargetR = -s * (0.42 + 0.16 * instab);
    let legRollTargetL = 0.12 * instab; // modest defensive stance
    let legRollTargetR = -0.12 * instab;
    let kneeTargetL = -(0.22 + Math.max(0, -s) * 0.36) * instab;
    let kneeTargetR = -(0.22 + Math.max(0, s) * 0.36) * instab;
    let headPitchTarget = -e.torsoPitch * 0.45;
    let headYawTarget = -e.torsoTwist * 0.45;

    if (zone === 'abdomen' || zone === 'pelvis') {
      // Hunch over stomach, drop hips low, clutch belly with bent arms (subtle torso roll/twist)
      targetPitch = -0.44 * clutchBlend - 0.12 * instab + s * 0.04 * instab;
      targetRoll = e.impactSide * 0.05 * instab + s * 0.035 * instab;
      targetTwist = -e.impactSide * 0.11 * clutchBlend + c * 0.06 * instab;
      targetCrouch = 0.22 * clutchBlend + Math.abs(s) * 0.04 * instab;

      // Slight variation: sometimes both hands clutch tight, sometimes asymmetric one lower/closer
      const oneLow = variant === 1 || variant === 3;
      armTargetL = (0.24 + (oneLow && e.impactSide > 0 ? -0.06 : 0.06) + 0.08 * s) * clutchBlend + 0.28 * (1 - clutchBlend) * instab;
      armTargetR = (0.20 + (oneLow && e.impactSide < 0 ? -0.06 : 0.06) - 0.08 * s) * clutchBlend + 0.28 * (1 - clutchBlend) * instab;
      armRollTargetL = -0.30 * clutchBlend + 0.14 * (1 - clutchBlend) * instab;
      armRollTargetR = 0.30 * clutchBlend - 0.14 * (1 - clutchBlend) * instab;
      armYawTargetL = -0.56 * clutchBlend;
      armYawTargetR = 0.56 * clutchBlend;
      elbowTargetL = (oneLow && e.impactSide > 0 ? 1.05 : 1.38) * clutchBlend + 0.4 * (1 - clutchBlend) * instab;
      elbowTargetR = (oneLow && e.impactSide < 0 ? 1.05 : 1.32) * clutchBlend + 0.4 * (1 - clutchBlend) * instab;

      legTargetL = 0.34 * clutchBlend + s * 0.28 * instab;
      legTargetR = 0.28 * clutchBlend - s * 0.28 * instab;
      legRollTargetL = 0.16 * instab;
      legRollTargetR = -0.16 * instab;
      kneeTargetL = -(0.68 * clutchBlend + Math.max(0, -s) * 0.28 * instab);
      kneeTargetR = -(0.62 * clutchBlend + Math.max(0, s) * 0.28 * instab);
      headPitchTarget = -0.22 * clutchBlend + 0.12 * (1 - clutchBlend);
    } else if (zone === 'chest') {
      // Crisp chest recoil -> varied low/mid arm response (NEVER arms flung straight overhead!)
      const snapBack = clamp(1 - hitT / 0.24, 0, 1);
      targetPitch = (snapBack * 0.24 - clutchBlend * 0.18) * Math.max(instab, 0.45);
      targetRoll = e.impactSide * (0.09 * instab + 0.05 * clutchBlend) + s * 0.04 * instab;
      targetTwist = -e.impactSide * (0.18 * Math.max(clutchBlend, snapBack)) + c * 0.07 * instab;
      targetCrouch = 0.11 * clutchBlend + Math.abs(s) * 0.04 * instab;

      if (variant === 0) {
        // Heavy slumped arms close to sides
        armTargetL = (0.12 + asym + s * 0.14) * instab;
        armTargetR = (0.10 - asym - s * 0.14) * instab;
        armRollTargetL = 0.14 * instab;
        armRollTargetR = -0.14 * instab;
        elbowTargetL = 0.55 * instab;
        elbowTargetR = 0.62 * instab;
      } else if (variant === 1) {
        // One hand reaches low across chest, other arm hangs loose near hip
        if (e.impactSide < 0) {
          armTargetL = 0.42 * clutchBlend;
          armRollTargetL = -0.28 * clutchBlend;
          armYawTargetL = -0.52 * clutchBlend;
          elbowTargetL = 1.38 * clutchBlend + 0.35 * (1 - clutchBlend);
          armTargetR = -0.06 + s * 0.18 * instab;
          armRollTargetR = -0.18 * instab;
          elbowTargetR = 0.42 * instab;
        } else {
          armTargetR = 0.42 * clutchBlend;
          armRollTargetR = 0.28 * clutchBlend;
          armYawTargetR = 0.52 * clutchBlend;
          elbowTargetR = 1.38 * clutchBlend + 0.35 * (1 - clutchBlend);
          armTargetL = -0.06 - s * 0.18 * instab;
          armRollTargetL = 0.18 * instab;
          elbowTargetL = 0.42 * instab;
        }
      } else if (variant === 2) {
        // Compact defensive mid-guard at rib height
        armTargetL = (0.34 + s * 0.12) * instab;
        armTargetR = (0.30 - s * 0.12) * instab;
        armRollTargetL = -0.18 * clutchBlend;
        armRollTargetR = 0.18 * clutchBlend;
        armYawTargetL = -0.35 * clutchBlend;
        armYawTargetR = 0.35 * clutchBlend;
        elbowTargetL = 1.15 * instab;
        elbowTargetR = 1.08 * instab;
      } else {
        // Slight low asymmetric counterbalance push
        const pushL = e.impactSide > 0;
        armTargetL = (pushL ? 0.38 : 0.16) + s * 0.18 * instab;
        armTargetR = (pushL ? 0.16 : 0.38) - s * 0.18 * instab;
        armRollTargetL = (pushL ? 0.36 : -0.16) * instab;
        armRollTargetR = (pushL ? 0.16 : -0.36) * instab;
        elbowTargetL = (pushL ? 0.52 : 1.02) * instab;
        elbowTargetR = (pushL ? 1.02 : 0.52) * instab;
      }
      legTargetL = 0.16 * clutchBlend + s * 0.36 * instab;
      legTargetR = 0.14 * clutchBlend - s * 0.36 * instab;
      legRollTargetL = 0.14 * instab;
      legRollTargetR = -0.14 * instab;
      kneeTargetL = -(0.34 * clutchBlend + Math.max(0, -s) * 0.32 * instab);
      kneeTargetR = -(0.30 * clutchBlend + Math.max(0, s) * 0.32 * instab);
      headPitchTarget = snapBack * 0.24 - clutchBlend * 0.14;
    } else if (isShoulderHit) {
      // Subtle grounded twist away from struck shoulder (NO 90-degree whole-body spin!)
      targetPitch = -0.10 * clutchBlend - e.fallForwardSign * 0.12 * instab;
      targetRoll = e.impactSide * 0.11 * instab + s * 0.04 * instab;
      targetTwist = -e.impactSide * (0.22 * clutchBlend + 0.06 * instab);
      targetCrouch = 0.09 * clutchBlend + Math.abs(s) * 0.03 * instab;

      const reachWound = variant !== 0;
      if (zone === 'shoulder_l') {
        armTargetL = reachWound ? 0.48 * clutchBlend : 0.14 * instab;
        armRollTargetL = reachWound ? -0.28 * clutchBlend : 0.18 * instab;
        armYawTargetL = reachWound ? -0.55 * clutchBlend : 0;
        elbowTargetL = reachWound ? 1.42 * clutchBlend + 0.3 * (1 - clutchBlend) : 0.52 * instab;
        // Free arm stays LOW/MID (never thrown high up!)
        armTargetR = (variant === 3 ? 0.32 : 0.08 + asym) * instab - s * 0.2 * instab;
        armRollTargetR = -(variant === 3 ? 0.34 : 0.16) * instab;
        elbowTargetR = (0.38 + Math.max(0, -s) * 0.22) * instab;
      } else {
        armTargetR = reachWound ? 0.48 * clutchBlend : 0.14 * instab;
        armRollTargetR = reachWound ? 0.28 * clutchBlend : -0.18 * instab;
        armYawTargetR = reachWound ? 0.55 * clutchBlend : 0;
        elbowTargetR = reachWound ? 1.42 * clutchBlend + 0.3 * (1 - clutchBlend) : 0.52 * instab;
        // Free arm stays LOW/MID (never thrown high up!)
        armTargetL = (variant === 3 ? 0.32 : 0.08 - asym) * instab + s * 0.2 * instab;
        armRollTargetL = (variant === 3 ? 0.34 : 0.16) * instab;
        elbowTargetL = (0.38 + Math.max(0, s) * 0.22) * instab;
      }
      legRollTargetL = 0.14 * instab;
      legRollTargetR = -0.14 * instab;
      headYawTarget = e.impactSide * 0.24 * clutchBlend;
    } else if (isLegHit) {
      // Sharp knee buckle on the struck leg, pelvis drops toward wounded side; arms stay low!
      const isLeft = zone === 'leg_l';
      targetPitch = -0.22 * clutchBlend + s * 0.05 * instab;
      targetRoll = (isLeft ? -0.13 : 0.13) * instab + s * 0.04 * instab;
      targetTwist = (isLeft ? 0.14 : -0.14) * clutchBlend;
      targetCrouch = 0.28 * Math.max(clutchBlend, 0.55) * Math.min(1, instab * 1.45);

      if (isLeft) {
        legTargetL = 0.56 * clutchBlend + Math.max(0, s) * 0.18;
        kneeTargetL = -(1.14 * clutchBlend + 0.24 * instab);
        legTargetR = -0.12 + Math.min(0, -s) * 0.24;
        kneeTargetR = -(0.28 + Math.max(0, s) * 0.24);
      } else {
        legTargetR = 0.56 * clutchBlend + Math.max(0, -s) * 0.18;
        kneeTargetR = -(1.14 * clutchBlend + 0.24 * instab);
        legTargetL = -0.12 + Math.min(0, s) * 0.24;
        kneeTargetL = -(0.28 + Math.max(0, -s) * 0.24);
      }
      legRollTargetL = 0.16 * instab;
      legRollTargetR = -0.16 * instab;
      // Arms stay low for balance near hips/thighs
      armTargetL = (variant === 3 ? 0.34 : 0.14 + asym) * instab + s * 0.18 * instab;
      armTargetR = (variant === 3 ? 0.28 : 0.14 - asym) * instab - s * 0.18 * instab;
      armRollTargetL = (variant === 3 ? 0.42 : 0.22) * instab;
      armRollTargetR = -(variant === 3 ? 0.42 : 0.22) * instab;
      elbowTargetL = 0.58 * instab;
      elbowTargetR = 0.58 * instab;
    } else if (zone === 'head') {
      // Stunned reeling stagger — varied low/mid flinch instead of always raising both arms straight up
      targetPitch = 0.20 * instab - 0.08 * s * instab;
      targetRoll = e.impactSide * 0.12 * instab + s * 0.06 * instab;
      targetTwist = -e.impactSide * 0.16 * instab;
      if (variant === 0) {
        armTargetL = 0.18 * instab;
        armTargetR = 0.16 * instab;
        elbowTargetL = 0.55 * instab;
        elbowTargetR = 0.62 * instab;
      } else if (variant === 1) {
        armTargetL = 0.72 * instab;
        armTargetR = 0.18 * instab;
        armYawTargetL = -0.28 * clutchBlend;
        elbowTargetL = 1.25 * instab;
        elbowTargetR = 0.52 * instab;
      } else {
        armTargetL = 0.58 * instab + s * 0.18 * instab;
        armTargetR = 0.52 * instab - s * 0.18 * instab;
        armYawTargetL = -0.26 * clutchBlend;
        armYawTargetR = 0.26 * clutchBlend;
        elbowTargetL = 1.05 * instab;
        elbowTargetR = 1.05 * instab;
      }
      armRollTargetL = 0.24 * instab;
      armRollTargetR = -0.24 * instab;
      legRollTargetL = 0.16 * instab;
      legRollTargetR = -0.16 * instab;
      kneeTargetL = -(0.34 + Math.max(0, -s) * 0.34) * instab;
      kneeTargetR = -(0.34 + Math.max(0, s) * 0.34) * instab;
      headPitchTarget = 0.26 * instab;
    }

    // Clamp final targets so stance never twists/tilts awkwardly
    targetPitch = clamp(targetPitch, -0.48, 0.3);
    targetRoll = clamp(targetRoll, -0.16, 0.16);
    targetTwist = clamp(targetTwist, -0.26, 0.26);

    const pitchStiff = isGutHit ? 62 : 52;
    [e.torsoPitch, e.torsoPitchVel] = stepSpring(e.torsoPitch, e.torsoPitchVel, targetPitch, pitchStiff, 9.6, stepDt);
    [e.torsoRoll, e.torsoRollVel] = stepSpring(e.torsoRoll, e.torsoRollVel, targetRoll, 54, 10.2, stepDt);
    [e.torsoTwist, e.torsoTwistVel] = stepSpring(e.torsoTwist, e.torsoTwistVel, targetTwist, 50, 9.8, stepDt);
    e.torsoPitch = clamp(e.torsoPitch, -0.52, 0.36);
    e.torsoRoll = clamp(e.torsoRoll, -0.20, 0.20);
    e.torsoTwist = clamp(e.torsoTwist, -0.30, 0.30);

    // Head stabilizes slightly toward horizon while lagging behind torso jolts
    [e.headPitch, e.headPitchVel] = stepSpring(e.headPitch, e.headPitchVel, headPitchTarget, 58, 9.0, stepDt);
    [e.headRoll, e.headRollVel] = stepSpring(e.headRoll, e.headRollVel, -e.torsoRoll * 0.38, 54, 8.6, stepDt);
    [e.headYaw, e.headYawVel] = stepSpring(e.headYaw, e.headYawVel, headYawTarget, 48, 8.4, stepDt);

    // Arms & forearms smooth spring-damping
    [e.armLPitch, e.armLPitchVel] = stepSpring(e.armLPitch, e.armLPitchVel, armTargetL, 54, 7.4, stepDt);
    [e.armRPitch, e.armRPitchVel] = stepSpring(e.armRPitch, e.armRPitchVel, armTargetR, 54, 7.4, stepDt);
    const armBlend = Math.min(1, stepDt * 12);
    e.armLRoll += (armRollTargetL - e.armLRoll) * armBlend;
    e.armRRoll += (armRollTargetR - e.armRRoll) * armBlend;
    e.armLYaw = (e.armLYaw ?? 0) + (armYawTargetL - (e.armLYaw ?? 0)) * armBlend;
    e.armRYaw = (e.armRYaw ?? 0) + (armYawTargetR - (e.armRYaw ?? 0)) * armBlend;
    e.elbowLBend = (e.elbowLBend ?? 0) + (elbowTargetL - (e.elbowLBend ?? 0)) * armBlend;
    e.elbowRBend = (e.elbowRBend ?? 0) + (elbowTargetR - (e.elbowRBend ?? 0)) * armBlend;

    // Legs, knees & pelvis drop
    [e.legLPitch, e.legLPitchVel] = stepSpring(e.legLPitch, e.legLPitchVel, legTargetL, 64, 8.5, stepDt);
    [e.legRPitch, e.legRPitchVel] = stepSpring(e.legRPitch, e.legRPitchVel, legTargetR, 64, 8.5, stepDt);
    e.legLRoll += (legRollTargetL - e.legLRoll) * Math.min(1, stepDt * 10);
    e.legRRoll += (legRollTargetR - e.legRRoll) * Math.min(1, stepDt * 10);
    e.kneeLBend = (e.kneeLBend ?? 0) + (kneeTargetL - (e.kneeLBend ?? 0)) * Math.min(1, stepDt * 12);
    e.kneeRBend = (e.kneeRBend ?? 0) + (kneeTargetR - (e.kneeRBend ?? 0)) * Math.min(1, stepDt * 12);
    e.crouchDip = (e.crouchDip ?? 0) + (targetCrouch - (e.crouchDip ?? 0)) * Math.min(1, stepDt * 10);

    // If instability was too high, fail balance midway and collapse organically into a tumble!
    if (e.stumbleInstability > 0.96 && e.phaseTime > 0.24) {
      e.phase = 'tumble';
      e.phaseTime = 0;
      e.holdTimer = Math.max(1.2, e.holdTimer + 0.85);
      e.torsoPitchVel += -e.fallForwardSign * 4.5;
      e.torsoRollVel += e.impactSide * 3.8;
      e.vertVel = 0.85;
      e.vertY = 0.04;
      return true;
    }

    e.holdTimer = Math.max(0, e.holdTimer - stepDt);
    e.stumbleInstability = Math.max(0, e.stumbleInstability - stepDt * 1.02);
    e.woundClutch = Math.max(0, (e.woundClutch ?? 0) - stepDt * 0.62);

    if (e.holdTimer <= 0 && curSpd < 0.85) {
      resetEuphoriaState(e);
      entity.speed = isPedestrianEntity(entity) ? resolvePedWalkSpeed(entity) : 0;
      entity.verticalY = 0;
      entity.verticalVel = 0;
      return false;
    }
    return true;
  }

  // =========================================================================
  // PHASE 2 & 3: AIRBORNE / TUMBLE / SETTLED (Articulated Active Ragdoll)
  // =========================================================================
  if (e.phase === 'airborne' || e.phase === 'tumble' || e.phase === 'settled') {
    const rawX = curX + e.vx * stepDt;
    const rawZ = curZ + e.vz * stepDt;
    const safe = pushPointOutOfWorld(rawX, rawZ, 0.54);
    if (safe.hit) {
      const impactSpd = Math.hypot(e.vx, e.vz);
      e.vx *= -0.32;
      e.vz *= -0.32;
      if (impactSpd > 1.8) {
        // Wall slam imparts sudden angular spin + limb recoil + head snap
        e.torsoTwistVel += e.impactSide * Math.min(7.0, impactSpd * 0.75);
        e.torsoPitchVel += -e.fallForwardSign * Math.min(5.0, impactSpd * 0.5);
        e.headPitchVel -= e.fallForwardSign * Math.min(9.0, impactSpd * 0.9);
        e.armLPitchVel += (Math.random() - 0.5) * 8;
        e.armRPitchVel += (Math.random() - 0.5) * 8;
      }
    }

    const nextSurfY = surfaceHeightAtXZ(safe.x, safe.z);
    const nLat = zToLat(safe.z);
    const nLng = xToLng(safe.x);
    entity.lat = clamp(nLat, bounds.south, bounds.north);
    entity.lng = clamp(nLng, bounds.west, bounds.east);

    const isAirborne = e.vertY > 0.02 || e.vertVel > 0;
    if (isAirborne) {
      e.phase = 'airborne';
      e.vertY += prevSurfY - nextSurfY;
      e.vertVel -= EUPHORIA_GRAVITY * stepDt;
      e.vertY += e.vertVel * stepDt;

      // Air drag on linear & rotational velocity
      e.vx *= Math.exp(-0.34 * stepDt);
      e.vz *= Math.exp(-0.34 * stepDt);
      e.torsoPitchVel *= Math.exp(-0.65 * stepDt);
      e.torsoRollVel *= Math.exp(-0.65 * stepDt);
      e.torsoTwistVel *= Math.exp(-0.85 * stepDt);

      e.torsoPitch = clamp(e.torsoPitch + e.torsoPitchVel * stepDt, -Math.PI * 0.56, Math.PI * 0.56);
      e.torsoRoll += e.torsoRollVel * stepDt;
      e.torsoTwist += e.torsoTwistVel * stepDt;

      // Euphoria airborne reflex: when descending, arms reach toward ground to brace;
      // when spinning fast, arms curl protectively near head while legs bicycle asynchronously!
      const descending = e.vertVel < -0.5;
      const spinMag = Math.abs(e.torsoRollVel) + Math.abs(e.torsoPitchVel);
      e.braceAmount = clamp(descending ? 0.92 : 0.58, 0, 1);

      const braceArmTarget = spinMag > 7.5 ? 2.15 : descending ? 1.48 : 1.05;
      const flailWave = Math.sin(e.phaseTime * 11.5);
      const legBicycle = Math.sin(e.phaseTime * 9.2);

      [e.armLPitch, e.armLPitchVel] = stepSpring(
        e.armLPitch,
        e.armLPitchVel,
        braceArmTarget + flailWave * 0.42,
        42,
        6.2,
        stepDt
      );
      [e.armRPitch, e.armRPitchVel] = stepSpring(
        e.armRPitch,
        e.armRPitchVel,
        braceArmTarget - flailWave * 0.42,
        42,
        6.2,
        stepDt
      );
      const armSpread = spinMag > 7.5 ? 0.35 : 0.72;
      e.armLRoll += (-armSpread - e.armLRoll) * Math.min(1, stepDt * 9);
      e.armRRoll += (armSpread - e.armRRoll) * Math.min(1, stepDt * 9);

      [e.legLPitch, e.legLPitchVel] = stepSpring(
        e.legLPitch,
        e.legLPitchVel,
        0.24 + legBicycle * 0.52,
        36,
        5.8,
        stepDt
      );
      [e.legRPitch, e.legRPitchVel] = stepSpring(
        e.legRPitch,
        e.legRPitchVel,
        -0.18 - legBicycle * 0.52,
        36,
        5.8,
        stepDt
      );
      e.legLRoll += (-0.18 - e.legLRoll) * Math.min(1, stepDt * 8);
      e.legRRoll += (0.18 - e.legRRoll) * Math.min(1, stepDt * 8);

      // Head tucks protectively on high-spin fall, lags behind torso acceleration
      const headTuck = spinMag > 6.0 ? 0.42 : -0.25;
      [e.headPitch, e.headPitchVel] = stepSpring(e.headPitch, e.headPitchVel, headTuck, 48, 6.8, stepDt);
      [e.headRoll, e.headRollVel] = stepSpring(e.headRoll, e.headRollVel, clamp(-e.torsoRollVel * 0.08, -0.55, 0.55), 44, 6.4, stepDt);
      [e.headYaw, e.headYawVel] = stepSpring(e.headYaw, e.headYawVel, clamp(-e.torsoTwistVel * 0.08, -0.65, 0.65), 40, 6.2, stepDt);

      // Ground impact & heavy thud (minimal rubbery bounce)
      if (e.vertY <= 0) {
        const landVy = -e.vertVel;
        e.vertY = 0;
        if (landVy > 4.6) {
          e.vertVel = landVy * 0.14;
        } else {
          e.vertVel = 0;
          e.phase = 'tumble';
        }
        // Impact shock transfers vertical landing speed into limb splay, head bounce, and roll friction
        const impactShock = clamp(landVy * 0.65, 0.8, 6.5);
        e.headPitchVel += (e.fallForwardSign > 0 ? -1 : 1) * impactShock * 1.45;
        e.headRollVel += e.impactSide * impactShock * 1.1;
        e.armLPitchVel += -impactShock * 1.25;
        e.armRPitchVel += impactShock * 1.15;
        e.legLPitchVel += impactShock * 0.95;
        e.legRPitchVel -= impactShock * 0.85;
        e.vx *= 0.68;
        e.vz *= 0.68;
        e.torsoRollVel *= 0.58;
      }
    } else {
      // Grounded tumbling / sliding / settling on asphalt
      if (e.phase === 'airborne') {
        e.phase = 'tumble';
      }
      e.vertY = 0;
      e.vertVel = 0;
      const linSpd = Math.hypot(e.vx, e.vz);
      const slideDrag = linSpd > 2.0 ? 5.6 : 7.8;
      e.vx *= Math.exp(-slideDrag * stepDt);
      e.vz *= Math.exp(-slideDrag * stepDt);
      if (linSpd < 0.14) {
        e.vx = 0;
        e.vz = 0;
      }

      // Lay torso flat onto asphalt (~ +/- PI/2 pitch) while preserving residual roll & twist from tumble
      const restPitch = -e.fallForwardSign * (Math.PI * 0.5);
      [e.torsoPitch, e.torsoPitchVel] = stepSpring(e.torsoPitch, e.torsoPitchVel, restPitch, 54, 9.8, stepDt);

      // Horizontal slide velocity induces authentic rolling along the ground before friction halts it
      if (linSpd > 0.6) {
        e.torsoRollVel += e.impactSide * linSpd * 0.38 * stepDt * 6;
      }
      e.torsoRollVel *= Math.exp(-5.4 * stepDt);
      e.torsoRoll += e.torsoRollVel * stepDt;
      // Settle roll cleanly toward nearest flat orientation (0 or +/- PI) once sliding slows
      if (linSpd < 1.2) {
        const nearestFlatRoll = Math.round(e.torsoRoll / Math.PI) * Math.PI;
        [e.torsoRoll, e.torsoRollVel] = stepSpring(e.torsoRoll, e.torsoRollVel, nearestFlatRoll, 26, 7.6, stepDt);
      }

      e.torsoTwistVel *= Math.exp(-6.2 * stepDt);
      e.torsoTwist = clamp(e.torsoTwist + e.torsoTwistVel * stepDt, -0.75, 0.75);

      // Relaxed, naturally splayed resting ragdoll limbs (asymmetric, NOT stiff straight plank!)
      const splayScale = clamp(0.55 + linSpd * 0.12, 0.55, 1.0);
      const restArmLPitch = (0.38 + 0.25 * e.impactSide) * splayScale;
      const restArmRPitch = (0.52 - 0.28 * e.impactSide) * splayScale;
      const restLegLPitch = 0.14 * e.impactSide;
      const restLegRPitch = -0.18 * e.impactSide;

      [e.armLPitch, e.armLPitchVel] = stepSpring(e.armLPitch, e.armLPitchVel, restArmLPitch, 30, 7.8, stepDt);
      [e.armRPitch, e.armRPitchVel] = stepSpring(e.armRPitch, e.armRPitchVel, restArmRPitch, 30, 7.8, stepDt);
      e.armLRoll += (-0.52 * splayScale - e.armLRoll) * Math.min(1, stepDt * 7.5);
      e.armRRoll += (0.62 * splayScale - e.armRRoll) * Math.min(1, stepDt * 7.5);

      [e.legLPitch, e.legLPitchVel] = stepSpring(e.legLPitch, e.legLPitchVel, restLegLPitch, 28, 7.4, stepDt);
      [e.legRPitch, e.legRPitchVel] = stepSpring(e.legRPitch, e.legRPitchVel, restLegRPitch, 28, 7.4, stepDt);
      e.legLRoll += (-0.22 - e.legLRoll) * Math.min(1, stepDt * 7.0);
      e.legRRoll += (0.16 - e.legRRoll) * Math.min(1, stepDt * 7.0);

      // Head settles slightly turned to side on asphalt
      [e.headPitch, e.headPitchVel] = stepSpring(e.headPitch, e.headPitchVel, 0.16 * e.fallForwardSign, 36, 8.6, stepDt);
      [e.headRoll, e.headRollVel] = stepSpring(e.headRoll, e.headRollVel, e.impactSide * 0.28, 34, 8.2, stepDt);
      [e.headYaw, e.headYawVel] = stepSpring(e.headYaw, e.headYawVel, e.impactSide * 0.34, 30, 7.8, stepDt);

      if (linSpd < 0.25 && Math.abs(e.torsoRollVel) < 0.35) {
        e.phase = 'settled';
      }

      e.holdTimer = Math.max(0, e.holdTimer - stepDt);
      if (allowGetup && e.phase === 'settled' && e.holdTimer <= 0) {
        e.phase = 'getup';
        e.phaseTime = 0;
        e.getupProgress = 0;
      }
    }

    // Mirror essential fields for legacy consumers (e.g. shadow scaling, tests, audio)
    entity.verticalY = e.vertY;
    entity.verticalVel = e.vertVel;
    entity.knockVx = e.vx;
    entity.knockVz = e.vz;
    entity.knockPitch = Math.abs(e.torsoPitch);
    entity.knockRoll = e.torsoRoll;
    entity.speed = Math.hypot(e.vx, e.vz);
    return true;
  }

  // =========================================================================
  // PHASE 4: SMOOTH NATURAL GET-UP (Lying -> Hand Brace -> Crouch -> Standing)
  // =========================================================================
  if (e.phase === 'getup') {
    e.vx = 0;
    e.vz = 0;
    e.vertY = 0;
    e.vertVel = 0;
    e.getupProgress = Math.min(1, e.phaseTime / GETUP_DURATION_SEC);
    const t = e.getupProgress;
    // Smoothstep S-curve
    const smooth = t * t * (3 - 2 * t);

    // Stage A (0..0.45): roll upright & push chest off ground with hands; Stage B (0.45..1.0): stand up cleanly
    const bracePeak = Math.sin(Math.min(1, t / 0.7) * Math.PI);
    const targetPitch = -e.fallForwardSign * (Math.PI * 0.5) * (1 - smooth) - bracePeak * 0.28;
    const targetRoll = 0;
    const targetTwist = bracePeak * e.impactSide * 0.22;

    e.torsoPitch += (targetPitch - e.torsoPitch) * Math.min(1, stepDt * 14);
    e.torsoRoll += (targetRoll - e.torsoRoll) * Math.min(1, stepDt * 12);
    e.torsoTwist += (targetTwist - e.torsoTwist) * Math.min(1, stepDt * 12);

    // Arms push down against the asphalt then relax at sides
    const armPush = bracePeak * 1.05;
    e.armLPitch += (armPush - e.armLPitch) * Math.min(1, stepDt * 14);
    e.armRPitch += (armPush * 0.85 - e.armRPitch) * Math.min(1, stepDt * 14);
    e.armLRoll += (-bracePeak * 0.28 - e.armLRoll) * Math.min(1, stepDt * 14);
    e.armRRoll += (bracePeak * 0.28 - e.armRRoll) * Math.min(1, stepDt * 14);

    // Asymmetric knee-plant leg bend during crouch lift
    e.legLPitch += (bracePeak * 0.62 - e.legLPitch) * Math.min(1, stepDt * 14);
    e.legRPitch += (-bracePeak * 0.44 - e.legRPitch) * Math.min(1, stepDt * 14);
    e.legLRoll *= Math.exp(-10 * stepDt);
    e.legRRoll *= Math.exp(-10 * stepDt);

    // Head lifts first to look forward
    e.headPitch += (bracePeak * 0.22 - e.headPitch) * Math.min(1, stepDt * 15);
    e.headRoll *= Math.exp(-12 * stepDt);
    e.headYaw *= Math.exp(-12 * stepDt);

    entity.verticalY = 0;
    entity.verticalVel = 0;
    entity.speed = 0;

    if (e.getupProgress >= 1) {
      resetEuphoriaState(e);
      entity.speed = isPedestrianEntity(entity) ? resolvePedWalkSpeed(entity) : 0;
      entity.knockVx = 0;
      entity.knockVz = 0;
      entity.knockPitch = 0;
      entity.knockRoll = 0;
      entity.knockSpin = 0;
      return false;
    }
    return true;
  }

  return false;
}

// Helper for exact 3D Euler('XYZ') rotation of a vector (x, y, z) without Three.js dependency
function rotXYZ(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  out: [number, number, number]
): void {
  // X
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  const x1 = x;
  // Y
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x2 = x1 * cy + z1 * sy;
  const z2 = -x1 * sy + z1 * cy;
  const y2 = y1;
  // Z
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  out[0] = x2 * cz - y2 * sz;
  out[1] = x2 * sz + y2 * cz;
  out[2] = z2;
}

// Helper for exact 3D Euler('YXZ') rotation of a vector (x, y, z) matching CharacterRig arms/head
function rotYXZ(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  out: [number, number, number]
): void {
  // Z first
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const x1 = x * cz - y * sz;
  const y1 = x * sz + y * cz;
  const z1 = z;
  // X second
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;
  const x2 = x1;
  // Y last
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  out[0] = x2 * cy + z2 * sy;
  out[1] = y2;
  out[2] = -x2 * sy + z2 * cy;
}

const _epTmpA: [number, number, number] = [0, 0, 0];
const _epTmpB: [number, number, number] = [0, 0, 0];

/**
 * Samples the exact 12-node world positions (matching ragdoll node indices) from an active
 * `EuphoriaBodyState`, enabling 100% zero-snap handoff from procedural stumble into Verlet ragdoll!
 */
export function sampleEuphoriaWorldNodes(
  entity: PlayerState | Pedestrian,
  outPos: Float32Array,
  surfaceHeightFn: (x: number, z: number) => number = surfaceHeightAtXZ
): boolean {
  const e = entity.euphoria;
  if (!e || e.phase === 'none') return false;

  const cx = lngToX(entity.lng);
  const cz = latToZ(entity.lat);
  const surfY = surfaceHeightFn(cx, cz);
  const baseY = surfY + Math.max(0, e.vertY);
  const isStumble = e.phase === 'stumble';
  const effLegLPitch = isStumble ? clamp(e.legLPitch - e.torsoPitch * 0.92, -1.05, 1.25) : e.legLPitch;
  const effLegRPitch = isStumble ? clamp(e.legRPitch - e.torsoPitch * 0.92, -1.05, 1.25) : e.legRPitch;
  const effLegLRoll = isStumble ? clamp(e.legLRoll - e.torsoRoll * 0.92, -0.62, 0.62) : e.legLRoll;
  const effLegRRoll = isStumble ? clamp(e.legRRoll - e.torsoRoll * 0.92, -0.62, 0.62) : e.legRRoll;
  const effLegYaw = isStumble ? -e.torsoTwist * 0.95 : 0;

  let pivotYOffset = isStumble ? -(e.crouchDip ?? 0) : 0;
  if (isStumble) {
    // Ground lowest shoe flush with surface plane matching applyCharacterEuphoriaPose
    const footWorldY = (zOff: number, legRoll: number, legPitch: number, kneeBend: number): number => {
      rotXYZ(0, -0.28, 0, legRoll, effLegYaw, legPitch, _epTmpB);
      const kx = _epTmpB[0];
      const ky = _epTmpB[1];
      const kz = _epTmpB[2];
      rotXYZ(0, -0.28, 0, 0, 0, kneeBend, _epTmpA);
      rotXYZ(_epTmpA[0], _epTmpA[1], _epTmpA[2], legRoll, effLegYaw, legPitch, _epTmpB);
      rotXYZ(kx + _epTmpB[0], 0.62 + ky + _epTmpB[1], zOff + kz + _epTmpB[2], e.torsoRoll, e.torsoTwist, e.torsoPitch, _epTmpA);
      return _epTmpA[1];
    };
    const minFootY = Math.min(
      footWorldY(-0.12, effLegLRoll, effLegLPitch, e.kneeLBend ?? 0),
      footWorldY(0.12, effLegRRoll, effLegRPitch, e.kneeRBend ?? 0)
    );
    pivotYOffset = 0.04 - minFootY;
  }

  const swayZ = isStumble ? e.impactSide * 0.015 * e.stumbleInstability : 0;

  const fwdX = Math.cos(entity.heading);
  const fwdZ = Math.sin(entity.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const writeNode = (idx: number, lx: number, ly: number, lz: number) => {
    // Apply bodyPivot rotation (roll=X, twist=Y, pitch=Z) around pivot origin (0, pivotYOffset, swayZ)
    rotXYZ(lx, ly, lz, e.torsoRoll, e.torsoTwist, e.torsoPitch, _epTmpA);
    const px = _epTmpA[0];
    const py = _epTmpA[1] + pivotYOffset;
    const pz = _epTmpA[2] + swayZ;
    const wx = cx + fwdX * px + rightX * pz;
    const wz = cz + fwdZ * px + rightZ * pz;
    const wy = Math.max(surfaceHeightFn(wx, wz) + 0.075, baseY + py);
    outPos[idx * 3] = wx;
    outPos[idx * 3 + 1] = wy;
    outPos[idx * 3 + 2] = wz;
  };

  // 0: pelvis, 1: shoulderL, 2: shoulderR
  writeNode(0, 0, 0.66, 0);
  writeNode(1, 0, 1.18, -0.29);
  writeNode(2, 0, 1.18, 0.29);

  // 3: head (neck pivot at (0, 1.24, 0), offset (0, 0.21, 0))
  rotYXZ(0, 0.21, 0, e.headRoll, e.headYaw, e.headPitch, _epTmpB);
  writeNode(3, _epTmpB[0], 1.24 + _epTmpB[1], _epTmpB[2]);

  // 4, 5: left arm (elbowL, handL)
  rotYXZ(0, -0.24, 0, e.armLRoll, e.armLYaw ?? 0, e.armLPitch, _epTmpB);
  writeNode(4, _epTmpB[0], 1.18 + _epTmpB[1], -0.29 + _epTmpB[2]);
  const elLX = _epTmpB[0];
  const elLY = _epTmpB[1];
  const elLZ = _epTmpB[2];
  rotXYZ(0, -0.24, 0, 0, 0, e.elbowLBend ?? 0, _epTmpA);
  rotYXZ(_epTmpA[0], _epTmpA[1], _epTmpA[2], e.armLRoll, e.armLYaw ?? 0, e.armLPitch, _epTmpB);
  writeNode(5, elLX + _epTmpB[0], 1.18 + elLY + _epTmpB[1], -0.29 + elLZ + _epTmpB[2]);

  // 6, 7: right arm (elbowR, handR)
  rotYXZ(0, -0.24, 0, e.armRRoll, e.armRYaw ?? 0, e.armRPitch, _epTmpB);
  writeNode(6, _epTmpB[0], 1.18 + _epTmpB[1], 0.29 + _epTmpB[2]);
  const elRX = _epTmpB[0];
  const elRY = _epTmpB[1];
  const elRZ = _epTmpB[2];
  rotXYZ(0, -0.24, 0, 0, 0, e.elbowRBend ?? 0, _epTmpA);
  rotYXZ(_epTmpA[0], _epTmpA[1], _epTmpA[2], e.armRRoll, e.armRYaw ?? 0, e.armRPitch, _epTmpB);
  writeNode(7, elRX + _epTmpB[0], 1.18 + elRY + _epTmpB[1], 0.29 + elRZ + _epTmpB[2]);

  // 8, 9: left leg (kneeL, footL)
  rotXYZ(0, -0.28, 0, effLegLRoll, effLegYaw, effLegLPitch, _epTmpB);
  writeNode(8, _epTmpB[0], 0.62 + _epTmpB[1], -0.12 + _epTmpB[2]);
  const knLX = _epTmpB[0];
  const knLY = _epTmpB[1];
  const knLZ = _epTmpB[2];
  rotXYZ(0, -0.265, 0, 0, 0, e.kneeLBend ?? 0, _epTmpA);
  rotXYZ(_epTmpA[0], _epTmpA[1], _epTmpA[2], effLegLRoll, effLegYaw, effLegLPitch, _epTmpB);
  writeNode(9, knLX + _epTmpB[0], 0.62 + knLY + _epTmpB[1], -0.12 + knLZ + _epTmpB[2]);

  // 10, 11: right leg (kneeR, footR)
  rotXYZ(0, -0.28, 0, effLegRRoll, effLegYaw, effLegRPitch, _epTmpB);
  writeNode(10, _epTmpB[0], 0.62 + _epTmpB[1], 0.12 + _epTmpB[2]);
  const knRX = _epTmpB[0];
  const knRY = _epTmpB[1];
  const knRZ = _epTmpB[2];
  rotXYZ(0, -0.265, 0, 0, 0, e.kneeRBend ?? 0, _epTmpA);
  rotXYZ(_epTmpA[0], _epTmpA[1], _epTmpA[2], effLegRRoll, effLegYaw, effLegRPitch, _epTmpB);
  writeNode(11, knRX + _epTmpB[0], 0.62 + knRY + _epTmpB[1], 0.12 + knRZ + _epTmpB[2]);

  return true;
}
