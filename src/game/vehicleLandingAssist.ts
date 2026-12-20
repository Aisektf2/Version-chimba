export const LANDING_ASSIST_WINDOW_SEC = 2.2;

export interface LandingAssistTorqueInput {
  isPlayerDriven: boolean;
  isMoto: boolean;
  assistTimerSec: number;
  contactCorners: number;
  upY: number;
  m01: number;
  m21: number;
  wxSpin: number;
  wzSpin: number;
  gravity: number;
  heightAboveGround: number;
}

export interface LandingAssistTorqueOutput {
  tauX: number;
  tauZ: number;
  tipUpYBias: number;
}

export function createLandingAssistTorqueScratch(): LandingAssistTorqueOutput {
  return {
    tauX: 0,
    tauZ: 0,
    tipUpYBias: 0,
  };
}

/**
 * Updates the hidden post-airborne landing assist window (seconds remaining).
 * Arms only while a healthy player-driven 4-wheel vehicle is airborne and decays on ground.
 */
export function stepLandingAssistTimer(
  currentTimerSec: number,
  isEligiblePlayerCar: boolean,
  isAirborne: boolean,
  dt: number
): number {
  if (!isEligiblePlayerCar) {
    return 0;
  }
  if (isAirborne) {
    return LANDING_ASSIST_WINDOW_SEC;
  }
  if (currentTimerSec <= 0) {
    return 0;
  }
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const next = currentTimerSec - safeDt;
  return next > 0 ? next : 0;
}

/**
 * Zero-GC subtle hidden torque nudge that biases post-airborne player car tumbles
 * slightly back toward landing on their wheels without feeling magnetic or guaranteed.
 *
 * Orientation convention matches vehicleImpactPhysics.ts SO(3) matrix M = R_x(roll) * R_z(pitch):
 * - up vector = (m01, m11=upY, m21)
 * - toWheelsAxis = up x +Y = (-m21, 0, m01)
 * - d(upY)/dt = wzSpin * m01 - wxSpin * m21
 */
export function computeHiddenLandingAssistTorqueInPlace(
  input: LandingAssistTorqueInput,
  out: LandingAssistTorqueOutput
): LandingAssistTorqueOutput {
  out.tauX = 0;
  out.tauZ = 0;
  out.tipUpYBias = 0;

  if (!input.isPlayerDriven || input.isMoto) {
    return out;
  }
  if (input.assistTimerSec <= 0) {
    return out;
  }
  if (input.upY >= 0.90) {
    return out;
  }
  if (input.contactCorners <= 0 && input.heightAboveGround > 2.2) {
    return out;
  }

  const horizSpin = Math.hypot(input.wxSpin, input.wzSpin);
  const activelySpinning = horizSpin >= 0.45;
  const rockingOnSide =
    input.contactCorners > 0 && input.upY > -0.78 && input.upY < 0.72 && input.assistTimerSec > 0.2;

  // Never magically flip a car that has settled flat on its roof with minimal spin.
  if (!activelySpinning && !rockingOnSide) {
    return out;
  }

  const timerFade = Math.min(1, Math.max(0, input.assistTimerSec / LANDING_ASSIST_WINDOW_SEC));
  const spinEnvelope = Math.min(1, Math.max(0, (horizSpin - 0.35) / 2.2));
  const groundBoost = input.contactCorners > 0 ? 1.0 : 0.55;
  const dUpY = input.wzSpin * input.m01 - input.wxSpin * input.m21;
  const dirFactor = dUpY > 0.1 ? 1.0 : dUpY < -0.1 ? 0.28 : 0.65;

  const horizLen = Math.hypot(input.m21, input.m01);
  if (horizLen <= 0.06) {
    // Near exact inverted apex: nudge slightly along existing spin direction instead of stalling.
    if (horizSpin > 0.5) {
      const spinTorque =
        input.gravity * 0.8 * timerFade * groundBoost * spinEnvelope;
      out.tauX = (input.wxSpin / horizSpin) * spinTorque;
      out.tauZ = (input.wzSpin / horizSpin) * spinTorque;
    }
    return out;
  }

  const ax = -input.m21 / horizLen;
  const az = input.m01 / horizLen;
  const tiltFactor = Math.sqrt(Math.max(0.20, 1 - input.upY * input.upY));
  const torqueMag =
    input.gravity *
    1.15 *
    timerFade *
    groundBoost *
    (0.35 + 0.65 * spinEnvelope) *
    tiltFactor *
    dirFactor;

  out.tauX = ax * torqueMag;
  out.tauZ = az * torqueMag;

  if (input.contactCorners > 0 && activelySpinning && input.upY > -0.78 && dUpY >= -0.8) {
    out.tipUpYBias = -0.09 * timerFade;
  }

  return out;
}

export interface PartialContactWeightTransferInput {
  impactVy: number;
  meanGroundedX: number;
  meanGroundedZ: number;
  halfWheelbase: number;
  halfTrack: number;
  relPitch: number;
  relRoll: number;
  frontGrounded: number;
  rearGrounded: number;
  leftGrounded: number;
  rightGrounded: number;
  skipPitchTransfer?: boolean;
  skipRollTransfer?: boolean;
}

export interface PartialContactWeightTransferOutput {
  deltaPitchVel: number;
  deltaRollVel: number;
  vertVelScale: number;
}

export function createPartialContactWeightTransferScratch(): PartialContactWeightTransferOutput {
  return {
    deltaPitchVel: 0,
    deltaRollVel: 0,
    vertVelScale: 1,
  };
}

/**
 * Zero-GC rigid-body impulse transfer when a falling 4-wheel vehicle touches down on only
 * a subset of its tires (rear 2, front 2, left 2, right 2, or 1 corner wheel).
 * Converts downward center-of-mass momentum into rotation around the grounded tire patch,
 * pulling the unsupported end down onto all 4 wheels proportional to landing angle.
 *
 * Angle sign convention matches vehicleImpactPhysics.ts:
 * - cornerY  = bodyY + wxRel * sin(bodyPitch) - wzRel * sin(bodyRoll)
 * - cornerVy = vertVel + wxRel * pitchVel - wzRel * rollVel
 *   - Rear wheels grounded (meanGroundedX < 0, relPitch > 0) -> deltaPitchVel < 0 (drops nose)
 *   - Front wheels grounded (meanGroundedX > 0, relPitch < 0) -> deltaPitchVel > 0 (drops tail)
 *   - Right wheels grounded (meanGroundedZ > 0, relRoll > 0) -> deltaRollVel < 0 (drops left side)
 *   - Left wheels grounded (meanGroundedZ < 0, relRoll < 0) -> deltaRollVel > 0 (drops right side)
 */
export function computePartialContactWeightTransferInPlace(
  input: PartialContactWeightTransferInput,
  out: PartialContactWeightTransferOutput
): PartialContactWeightTransferOutput {
  out.deltaPitchVel = 0;
  out.deltaRollVel = 0;
  out.vertVelScale = 1;

  if (input.impactVy <= 0.6) {
    return out;
  }

  const totalGrounded = input.frontGrounded + input.rearGrounded;
  if (totalGrounded <= 0 || totalGrounded >= 4) {
    return out;
  }

  const pitchImbalanced =
    !input.skipPitchTransfer &&
    ((input.frontGrounded === 0 && input.rearGrounded > 0 && input.relPitch > 0.03) ||
      (input.rearGrounded === 0 && input.frontGrounded > 0 && input.relPitch < -0.03));
  const rollImbalanced =
    !input.skipRollTransfer &&
    ((input.leftGrounded === 0 && input.rightGrounded > 0 && input.relRoll > 0.03) ||
      (input.rightGrounded === 0 && input.leftGrounded > 0 && input.relRoll < -0.03));

  let energyTransferred = 0;

  if (pitchImbalanced && Math.abs(input.meanGroundedX) > 0.1) {
    const effVy = Math.min(input.impactVy, 11.0);
    const angleGain = Math.min(1.0, Math.max(0.45, 0.45 + Math.abs(Math.sin(input.relPitch)) * 0.95));
    const denom = Math.max(0.4, input.halfWheelbase * input.halfWheelbase * 1.1 + input.meanGroundedX * input.meanGroundedX);
    const rawDelta = ((effVy * input.meanGroundedX) / denom) * angleGain;
    out.deltaPitchVel = Math.max(-2.8, Math.min(2.8, rawDelta));
    energyTransferred += Math.min(0.32, Math.abs(out.deltaPitchVel) * 0.11);
  }

  if (rollImbalanced && Math.abs(input.meanGroundedZ) > 0.1) {
    const effVy = Math.min(input.impactVy, 11.0);
    const angleGain = Math.min(1.0, Math.max(0.45, 0.45 + Math.abs(Math.sin(input.relRoll)) * 0.95));
    const denom = Math.max(0.3, input.halfTrack * input.halfTrack * 1.1 + input.meanGroundedZ * input.meanGroundedZ);
    const rawDelta = -((effVy * input.meanGroundedZ) / denom) * angleGain;
    out.deltaRollVel = Math.max(-2.8, Math.min(2.8, rawDelta));
    energyTransferred += Math.min(0.30, Math.abs(out.deltaRollVel) * 0.10);
  }

  if (energyTransferred > 0) {
    out.vertVelScale = Math.max(0.52, 1 - energyTransferred);
  }

  return out;
}

