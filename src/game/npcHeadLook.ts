import { clamp } from './mathUtils';
export const NPC_HEAD_MAX_YAW_RAD = 1.08; // ~62 deg max neck rotation each side
export const NPC_HEAD_MAX_PITCH_UP_RAD = 0.42; // ~24 deg looking up
export const NPC_HEAD_MAX_PITCH_DOWN_RAD = 0.48; // ~27 deg looking down
export const NPC_BODY_TURN_START_RAD = 0.98; // ~56 deg: body stays planted inside this cone
export const NPC_BODY_TURN_STOP_RAD = 0.2; // ~11.5 deg hysteresis stop angle
export const NPC_BODY_MAX_TURN_RATE = 2.65; // rad/s smooth turn-in-place speed
export const NPC_HEAD_TORSO_FOLLOW_START_RAD = 0.42; // gentle upper-body twist begins past ~24 deg
export const NPC_HEAD_TORSO_MAX_TWIST_RAD = 0.26; // ~15 deg max organic torso counter-twist

export interface NpcHeadLookState {
  /** Head yaw rotation ready for Three.js rig.headPivot.rotation.y (negative of world relYaw) */
  headYaw: number;
  /** Head pitch rotation ready for Three.js rig.headPivot.rotation.z (positive looks up) */
  headPitch: number;
  /** Subtle upper-torso twist ready for Three.js rig.bodyPivot.rotation.y */
  torsoTwist: number;
  /** Current 0..1 blend weight for smooth acquire/release */
  weight: number;
  /** Current target identifier for gentle persistence */
  targetId: string | null;
  /** Smooth angular turn-in-place step phase for subtle foot shift */
  turnStepPhase: number;
  /** Smooth 0..1 intensity of turn-in-place stepping animation */
  turnStepWeight: number;
}

export interface NpcLookTargetCandidate {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface NpcBodyTurnResult {
  nextHeading: number;
  isTurning: boolean;
  turnVelRadSec: number;
  relYaw: number;
}

export function createNpcHeadLookState(): NpcHeadLookState {
  return {
    headYaw: 0,
    headPitch: 0,
    torsoTwist: 0,
    weight: 0,
    targetId: null,
    turnStepPhase: 0,
    turnStepWeight: 0,
  };
}

export function resetNpcHeadLookState(state: NpcHeadLookState): void {
  state.headYaw = 0;
  state.headPitch = 0;
  state.torsoTwist = 0;
  state.weight = 0;
  state.targetId = null;
  state.turnStepPhase = 0;
  state.turnStepWeight = 0;
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Hysteretic smooth body turn-in-place:
 * - Inside +/- NPC_BODY_TURN_START_RAD (~56 deg), the NPC keeps its body completely planted
 *   and follows the target with the head alone.
 * - Once the target moves beyond the neck comfort angle, the body smoothly turns with eased
 *   angular velocity until within NPC_BODY_TURN_STOP_RAD (~11.5 deg).
 */
export function stepNpcBodyTurnForLook(
  currentHeading: number,
  pedX: number,
  pedZ: number,
  targetX: number,
  targetZ: number,
  wasTurning: boolean,
  dt: number
): NpcBodyTurnResult {
  const safeDt = clamp(dt, 0, 0.1);
  const dx = targetX - pedX;
  const dz = targetZ - pedZ;
  if (dx * dx + dz * dz < 0.04) {
    return { nextHeading: currentHeading, isTurning: false, turnVelRadSec: 0, relYaw: 0 };
  }
  const desiredHeading = Math.atan2(dz, dx);
  const relYaw = normalizeAngle(desiredHeading - currentHeading);
  const absYaw = Math.abs(relYaw);

  const isTurning = wasTurning
    ? absYaw > NPC_BODY_TURN_STOP_RAD
    : absYaw > NPC_BODY_TURN_START_RAD;

  if (!isTurning || safeDt <= 0) {
    return { nextHeading: currentHeading, isTurning: false, turnVelRadSec: 0, relYaw };
  }

  // Smooth eased turn velocity: fast enough to feel attentive, soft near alignment
  const speedEase = clamp((absYaw - NPC_BODY_TURN_STOP_RAD * 0.5) / 0.85, 0.28, 1.0);
  const desiredVel = Math.sign(relYaw) * Math.min(NPC_BODY_MAX_TURN_RATE * speedEase, absYaw * 4.2);
  const maxStep = Math.min(absYaw, Math.abs(desiredVel) * safeDt);
  const step = Math.sign(relYaw) * maxStep;
  const nextHeading = normalizeAngle(currentHeading + step);
  const actualVel = safeDt > 1e-4 ? step / safeDt : 0;

  return {
    nextHeading,
    isTurning: Math.abs(normalizeAngle(desiredHeading - nextHeading)) > NPC_BODY_TURN_STOP_RAD,
    turnVelRadSec: actualVel,
    relYaw: normalizeAngle(desiredHeading - nextHeading),
  };
}

export const NPC_RESUME_TURN_MIN_SEC = 1.25;
export const NPC_RESUME_HOLD_FRAC = 0.17;
export const NPC_RESUME_WALK_START_FRAC = 0.42;
export const NPC_RESUME_TURN_RATE_RAD = 2.65;
export const NPC_RESUME_LOOKBACK_SEC = 1.45;

function smoothstep01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Computes a natural turn-and-depart duration scaled to the heading angle the NPC must pivot.
 * Always leaves a short eye-contact hold beat, enough time for dynamic foot pivots, and a smooth
 * acceleration tail into walking speed.
 */
export function computeNpcResumeDuration(currentHeading: number, targetHeading: number): number {
  const absTurn = Math.abs(normalizeAngle(targetHeading - currentHeading));
  return clamp(0.32 + absTurn / 2.2 + 0.48, NPC_RESUME_TURN_MIN_SEC, 2.25);
}

export interface StepNpcSocialResumeParams {
  dt: number;
  currentHeading: number;
  targetHeading: number;
  remainingSec: number;
  durationSec: number;
  targetWalkSpeed: number;
}

export interface StepNpcSocialResumeResult {
  nextHeading: number;
  nextRemainingSec: number;
  speed: number;
  isTurning: boolean;
  turnVelRadSec: number;
  relYaw: number;
  /** 0 = holding still looking at player, 1 = fully up to walking pace */
  walkBlend01: number;
  done: boolean;
}

/**
 * Pure smooth transition from stopped conversation back into walking:
 *  1) Brief eye-contact hold beat (body planted, speed = 0).
 *  2) Smooth body pivot toward target walking heading (drives world-locked dynamic foot IK stepping).
 *  3) Smooth ramp-up into walking speed once body is facing roughly toward the path (no sideways moonwalk).
 */
export function stepNpcSocialResume(params: StepNpcSocialResumeParams): StepNpcSocialResumeResult {
  const safeDt = clamp(params.dt, 0, 0.1);
  const safeDur = Math.max(0.4, params.durationSec);
  const nextRemainingSec = Math.max(0, params.remainingSec - safeDt);
  const elapsed = clamp(safeDur - nextRemainingSec, 0, safeDur);
  const u = elapsed / safeDur;

  const relBefore = normalizeAngle(params.targetHeading - params.currentHeading);
  const absBefore = Math.abs(relBefore);

  let nextHeading = params.currentHeading;
  let actualVel = 0;
  let isTurning = false;

  if (u >= NPC_RESUME_HOLD_FRAC && absBefore > 0.015 && safeDt > 0) {
    // Ease in softly out of the hold beat, then ease cleanly into final heading
    const turnIn = smoothstep01((u - NPC_RESUME_HOLD_FRAC) / 0.16);
    const angleEase = clamp(absBefore / 0.65, 0.25, 1.0);
    const maxRate = NPC_RESUME_TURN_RATE_RAD * Math.max(0.25, turnIn) * angleEase;
    const step = Math.sign(relBefore) * Math.min(absBefore, maxRate * safeDt);
    nextHeading = normalizeAngle(params.currentHeading + step);
    actualVel = step / safeDt;
    isTurning = Math.abs(normalizeAngle(params.targetHeading - nextHeading)) > 0.08;
  }

  const nextRelYaw = normalizeAngle(params.targetHeading - nextHeading);
  const absAfter = Math.abs(nextRelYaw);

  const walkRamp = smoothstep01((u - NPC_RESUME_WALK_START_FRAC) / (1 - NPC_RESUME_WALK_START_FRAC));
  // Wait until body has mostly rotated toward path before accelerating (prevents sideways sliding)
  const turnReady = clamp(1 - (absAfter - 0.38) / 1.15, 0, 1);
  const walkBlend01 = clamp(walkRamp * turnReady, 0, 1);
  const speed = Math.max(0, params.targetWalkSpeed) * walkBlend01;

  // Finish only when timer expires AND body alignment is clean (or safety expired well past)
  const done = nextRemainingSec <= 0 && absAfter < 0.22;

  return {
    nextHeading,
    nextRemainingSec: done ? 0 : nextRemainingSec,
    speed,
    isTurning,
    turnVelRadSec: actualVel,
    relYaw: nextRelYaw,
    walkBlend01,
    done,
  };
}

export interface StepNpcHeadLookParams {
  dt: number;
  pedHeading: number;
  pedX: number;
  pedHeadY: number;
  pedZ: number;
  target: NpcLookTargetCandidate | null;
  /** True while actively paused in social dialogue with the player */
  isSocialFocus: boolean;
  /** True when the NPC keeps walking and only glances sideways (de reojo) at the player */
  isWalkGlance?: boolean;
  /** Optional subtle head pitch bias in radians (e.g. downcast for reserved/sad, chin up for hothead) */
  pitchBiasRad?: number;
  /** Optional head turn smoothing rate override (higher for snappy hothead glare) */
  headRateOverride?: number;
  /** Optional torso counter-twist scale (e.g. 0.95 for expressive walk-glance) */
  torsoTwistScale?: number;
  /** Signed body turn-in-place angular velocity (rad/s) for subtle foot-step sync */
  bodyTurnVel?: number;
}

export interface SocialWalkGlanceProfile {
  /** Whether the NPC should glance at the player right now (false during brief forward safety peek) */
  glancingNow: boolean;
  /** Head smoothing speed (rad/s scale) */
  headRate: number;
  /** Subtle head pitch bias in radians */
  pitchBiasRad: number;
  /** How much upper torso follows the side-eye turn (0..1) */
  torsoTwistScale: number;
}

/**
 * Pure personality-driven walk-and-glance cadence:
 *  - 'busy' & 'reserved' periodically glance forward so they watch where they walk.
 *  - 'hothead' holds a sharp, fast side-eye glare with a subtle chin lift.
 *  - 'sociable' holds a warm, steady glancing look while strolling.
 */
export function resolveSocialWalkGlanceProfile(
  personality: 'sociable' | 'busy' | 'reserved' | 'hothead',
  mood: 'happy' | 'angry' | 'sad' | 'hostile' | 'none' | undefined,
  timeSec: number,
  seed: number,
  isSpeaking: boolean
): SocialWalkGlanceProfile {
  const phase = ((timeSec + seed * 1.73) % 2.4 + 2.4) % 2.4;
  switch (personality) {
    case 'busy': {
      // Looks toward player while speaking, otherwise takes quick side-glances with forward checks
      const glancingNow = isSpeaking ? phase < 1.85 : phase < 1.3;
      return {
        glancingNow,
        headRate: 7.4,
        pitchBiasRad: mood === 'sad' ? -0.06 : 0.0,
        torsoTwistScale: 0.72,
      };
    }
    case 'reserved': {
      const glancingNow = isSpeaking ? phase < 1.65 : phase < 1.05;
      return {
        glancingNow,
        headRate: 4.8,
        pitchBiasRad: mood === 'sad' ? -0.14 : -0.08,
        torsoTwistScale: 0.45,
      };
    }
    case 'hothead': {
      const glancingNow = phase < 2.15;
      return {
        glancingNow,
        headRate: 9.2,
        pitchBiasRad: mood === 'angry' || mood === 'hostile' ? 0.07 : 0.02,
        torsoTwistScale: 0.92,
      };
    }
    case 'sociable':
    default: {
      const glancingNow = isSpeaking ? true : phase < 2.1;
      return {
        glancingNow,
        headRate: 6.4,
        pitchBiasRad: mood === 'happy' ? 0.04 : mood === 'sad' ? -0.09 : 0.0,
        torsoTwistScale: 0.85,
      };
    }
  }
}

/**
 * Updates smoothed head yaw, head pitch, gentle torso twist, and turn-in-place foot-step phase.
 * Converts world angles into the character rig's local rotation axes:
 *   headYaw   -> rig.headPivot.rotation.y  (-relYaw because root.rotation.y = -heading)
 *   headPitch -> rig.headPivot.rotation.z  (+elevAngle because +Z tilts +X upward)
 *   torsoTwist-> rig.bodyPivot.rotation.y
 */
export function stepNpcHeadLook(
  state: NpcHeadLookState,
  params: StepNpcHeadLookParams
): NpcHeadLookState {
  const safeDt = clamp(params.dt, 0, 0.1);
  let targetYaw = 0;
  let targetPitch = 0;
  let targetTorso = 0;
  let targetWeight = 0;

  if (params.target) {
    const dx = params.target.x - params.pedX;
    const dz = params.target.z - params.pedZ;
    const horizDist = Math.hypot(dx, dz);

    if (horizDist > 0.25) {
      const worldYaw = Math.atan2(dz, dx);
      const relYaw = normalizeAngle(worldYaw - params.pedHeading);
      const absYaw = Math.abs(relYaw);

      // During social focus keep tracking across the full range (clamped to neck limit).
      // During walk-and-glance (de reojo), allow sideways tracking past the shoulder up to ~112°
      // and smoothly release once the player falls well behind the walking NPC.
      const isWalkGlance = Boolean(params.isWalkGlance);
      const maxAcquire = isWalkGlance
        ? 2.45
        : params.isSocialFocus
        ? Math.PI
        : 1.52;
      if (absYaw <= maxAcquire) {
        const clampedRelYaw = clamp(relYaw, -NPC_HEAD_MAX_YAW_RAD, NPC_HEAD_MAX_YAW_RAD);
        const dy = params.target.y - params.pedHeadY;
        const elev = Math.atan2(dy, Math.max(0.45, horizDist)) + (params.pitchBiasRad ?? 0);
        const clampedPitch = clamp(elev, -NPC_HEAD_MAX_PITCH_DOWN_RAD, NPC_HEAD_MAX_PITCH_UP_RAD);

        // Soft fade-out when target nears the edge of peripheral vision (or behind shoulder while walking)
        let fade = 1.0;
        if (isWalkGlance && absYaw > 1.85) {
          fade = clamp(1 - (absYaw - 1.85) / 0.6, 0, 1);
        } else if (!params.isSocialFocus && !isWalkGlance && absYaw > 1.05) {
          fade = clamp(1 - (absYaw - 1.05) / 0.47, 0, 1);
        }

        // Convert world relYaw (+right) to rig headPivot.rotation.y (-right)
        targetYaw = -clampedRelYaw * fade;
        targetPitch = clampedPitch * fade;

        // Subtle organic torso counter-twist when looking far left/right
        const twistScale = params.torsoTwistScale ?? 1.0;
        if (absYaw > NPC_HEAD_TORSO_FOLLOW_START_RAD) {
          const twistNorm = clamp(
            (absYaw - NPC_HEAD_TORSO_FOLLOW_START_RAD) / (NPC_HEAD_MAX_YAW_RAD - NPC_HEAD_TORSO_FOLLOW_START_RAD),
            0,
            1
          );
          targetTorso = -Math.sign(relYaw) * twistNorm * NPC_HEAD_TORSO_MAX_TWIST_RAD * twistScale * fade;
        }
        targetWeight = fade;
        state.targetId = params.target.id;
      } else {
        state.targetId = null;
      }
    }
  } else {
    state.targetId = null;
  }

  const headRate =
    params.headRateOverride ?? (params.isSocialFocus || params.isWalkGlance ? 7.8 : 4.8);
  const torsoRate = params.isSocialFocus || params.isWalkGlance ? 5.2 : 3.2;
  const kHead = 1 - Math.exp(-headRate * safeDt);
  const kTorso = 1 - Math.exp(-torsoRate * safeDt);
  const kWeight = 1 - Math.exp(-(targetWeight > state.weight ? 6.5 : 4.2) * safeDt);

  state.headYaw += (targetYaw - state.headYaw) * kHead;
  state.headPitch += (targetPitch - state.headPitch) * kHead;
  state.torsoTwist += (targetTorso - state.torsoTwist) * kTorso;
  state.weight += (targetWeight - state.weight) * kWeight;

  // Turn-in-place subtle foot-shift step animation
  const turnMag = Math.abs(params.bodyTurnVel ?? 0);
  const desiredStepW = turnMag > 0.25 ? clamp((turnMag - 0.25) / 1.4, 0, 1) : 0;
  state.turnStepWeight += (desiredStepW - state.turnStepWeight) * (1 - Math.exp(-10 * safeDt));
  if (state.turnStepWeight > 0.02) {
    state.turnStepPhase = (state.turnStepPhase + safeDt * (5.2 + turnMag * 1.4)) % (Math.PI * 2);
  } else {
    state.turnStepWeight = 0;
  }

  if (Math.abs(state.headYaw) < 0.001) state.headYaw = 0;
  if (Math.abs(state.headPitch) < 0.001) state.headPitch = 0;
  if (Math.abs(state.torsoTwist) < 0.001) state.torsoTwist = 0;
  if (state.weight < 0.002 && targetWeight === 0) state.weight = 0;

  return state;
}

export interface AmbientNpcCandidate {
  id: string;
  x: number;
  y: number;
  z: number;
  isKo: boolean;
}

/**
 * Picks the best head-look target for an ambient walking/standing NPC:
 * 1. Prioritizes the player if nearby in front hemisphere.
 * 2. Otherwise glances toward the nearest active pedestrian within conversational range.
 */
export function selectAmbientNpcLookTarget(
  selfId: string,
  pedHeading: number,
  pedX: number,
  pedZ: number,
  playerX: number,
  playerEyeY: number,
  playerZ: number,
  playerAllowed: boolean,
  others: ReadonlyArray<AmbientNpcCandidate>,
  currentTargetId: string | null
): NpcLookTargetCandidate | null {
  const playerRange = currentTargetId === '__player__' ? 8.8 : 7.5;
  if (playerAllowed) {
    const pdx = playerX - pedX;
    const pdz = playerZ - pedZ;
    const pDist = Math.hypot(pdx, pdz);
    if (pDist > 0.45 && pDist <= playerRange) {
      const rel = Math.abs(normalizeAngle(Math.atan2(pdz, pdx) - pedHeading));
      if (rel <= (currentTargetId === '__player__' ? 1.48 : 1.3)) {
        return { id: '__player__', x: playerX, y: playerEyeY, z: playerZ };
      }
    }
  }

  let best: NpcLookTargetCandidate | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < others.length; i++) {
    const o = others[i];
    if (o.isKo || o.id === selfId) continue;
    const dx = o.x - pedX;
    const dz = o.z - pedZ;
    const d2 = dx * dx + dz * dz;
    const maxR = o.id === currentTargetId ? 6.2 : 5.2;
    if (d2 < 0.35 * 0.35 || d2 > maxR * maxR) continue;
    const d = Math.sqrt(d2);
    const rel = Math.abs(normalizeAngle(Math.atan2(dz, dx) - pedHeading));
    if (rel > 1.18) continue;
    const stickBonus = o.id === currentTargetId ? -0.9 : 0;
    const score = d + rel * 1.4 + stickBonus;
    if (score < bestScore) {
      bestScore = score;
      best = { id: o.id, x: o.x, y: o.y, z: o.z };
    }
  }
  return best;
}
