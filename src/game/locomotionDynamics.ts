import type { CharacterRunPoseOutput } from './characterRunPose';
import { clamp } from './mathUtils';

/**
 * Pure, zero-GC procedural locomotion physics state layered on top of the
 * base walk/run animation cycle (`characterRunPose.ts`).
 *
 * CharacterRig local axes:
 *   +X = forward, +Y = up, +Z = right (-Z = left)
 *   bodyRotZ < 0 => lean forward (+X)
 *   bodyRotZ > 0 => lean back (-X)
 *   bodyRotX > 0 => bank right (+Z)
 *   bodyRotX < 0 => bank left (-Z)
 */
export interface LocomotionDynamicsState {
  initialized: boolean;
  prevSpeed: number;
  prevHeading: number;
  prevSinPhase: number;
  timeSec: number;

  // Filtered kinematics
  smoothAccel: number;
  smoothTurnRate: number;
  smoothSlope: number;
  smoothFatigue: number;

  // Spring-damper body lean & bank
  pitch: number;
  pitchVel: number;
  roll: number;
  rollVel: number;

  // Secondary vertical foot-strike compression
  springDrop: number;
  springDropVel: number;

  // Secondary head stabilization lag
  headLagPitch: number;
  headLagPitchVel: number;
  headLagRoll: number;
  headLagRollVel: number;

  // Turn anticipation / pivot body mechanics (head & torso lead into turn ahead of hips)
  turnLead: number;
  turnLeadVel: number;
  pivotCrouch: number;
  pivotCrouchVel: number;

  // Stride / motion envelope
  speedRatio: number;
  moveBlend: number;
  breathWave: number;
  microAsym: number;
  strideImpact: number;
  impactSide: number;
}

export interface LocomotionDynamicsInput {
  dt: number;
  speed: number;
  heading: number;
  walkPhase: number;
  /** Terrain slope along forward heading (rise / run, positive = uphill). */
  groundSlope?: number;
  /** Normalized stamina in [0, 1]. Below 0.45 introduces subtle fatigue heave & posture droop. */
  stamina01?: number;
  /** True when the character is airborne or swimming and ground foot-strikes should pause. */
  airborne?: boolean;
  /** Optional unique phase offset so nearby NPCs don't breathe/drift identically. */
  seedOffset?: number;
  /** Optional 0..1 push-off anticipation while holding the run button before full sprint. */
  anticipation01?: number;
  /** Optional 0..1 acceleration drive cue during walk->jog->run transition. */
  drive01?: number;
  /** Optional signed remaining angle (rad) to desired movement heading for turn anticipation. */
  turnAngleDiff?: number;
}

export function createLocomotionDynamicsState(): LocomotionDynamicsState {
  return {
    initialized: false,
    prevSpeed: 0,
    prevHeading: 0,
    prevSinPhase: 0,
    timeSec: 0,

    smoothAccel: 0,
    smoothTurnRate: 0,
    smoothSlope: 0,
    smoothFatigue: 0,

    pitch: 0,
    pitchVel: 0,
    roll: 0,
    rollVel: 0,

    springDrop: 0,
    springDropVel: 0,

    headLagPitch: 0,
    headLagPitchVel: 0,
    headLagRoll: 0,
    headLagRollVel: 0,

    turnLead: 0,
    turnLeadVel: 0,
    pivotCrouch: 0,
    pivotCrouchVel: 0,

    speedRatio: 0,
    moveBlend: 0,
    breathWave: 0,
    microAsym: 0,
    strideImpact: 0,
    impactSide: 1,
  };
}

export function resetLocomotionDynamicsState(state: LocomotionDynamicsState): void {
  state.initialized = false;
  state.prevSpeed = 0;
  state.prevHeading = 0;
  state.prevSinPhase = 0;

  state.smoothAccel = 0;
  state.smoothTurnRate = 0;
  state.smoothSlope = 0;
  state.smoothFatigue = 0;

  state.pitch = 0;
  state.pitchVel = 0;
  state.roll = 0;
  state.rollVel = 0;

  state.springDrop = 0;
  state.springDropVel = 0;

  state.headLagPitch = 0;
  state.headLagPitchVel = 0;
  state.headLagRoll = 0;
  state.headLagRollVel = 0;

  state.turnLead = 0;
  state.turnLeadVel = 0;
  state.pivotCrouch = 0;
  state.pivotCrouchVel = 0;

  state.speedRatio = 0;
  state.moveBlend = 0;
  state.breathWave = 0;
  state.microAsym = 0;
  state.strideImpact = 0;
  state.impactSide = 1;
}

function wrapAngleRad(a: number): number {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function stepSpring(
  value: number,
  vel: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): [number, number] {
  const force = (target - value) * stiffness - vel * damping;
  const nextVel = vel + force * dt;
  const nextVal = value + nextVel * dt;
  return [nextVal, nextVel];
}

/**
 * Advances the spring-damper running physics state for one simulation step.
 * Scales seamlessly with slow-mo because callers pass `frameSimDt`.
 */
export function stepLocomotionDynamics(
  state: LocomotionDynamicsState,
  input: LocomotionDynamicsInput
): LocomotionDynamicsState {
  const rawDt = input.dt;
  if (!(rawDt > 0) || !Number.isFinite(rawDt)) {
    return state;
  }

  // Sub-step large dt values to keep stiff springs rock-solid and oscillation-free
  const dt = Math.min(rawDt, 0.05);
  const safeSpeed = Number.isFinite(input.speed) && input.speed > 0 ? input.speed : 0;
  const safeHeading = Number.isFinite(input.heading) ? input.heading : 0;
  const safeSlope = Number.isFinite(input.groundSlope) ? clamp(input.groundSlope!, -0.45, 0.45) : 0;
  const safeStamina =
    input.stamina01 !== undefined && Number.isFinite(input.stamina01)
      ? clamp(input.stamina01, 0, 1)
      : 1;
  const airborne = Boolean(input.airborne);
  const seed = input.seedOffset ?? 0;

  if (!state.initialized) {
    state.initialized = true;
    state.prevSpeed = safeSpeed;
    state.prevHeading = safeHeading;
    state.prevSinPhase = Math.sin(input.walkPhase);
  }

  state.timeSec += dt;

  // Instantaneous longitudinal acceleration (m/s^2) and heading turn rate (rad/s)
  const rawAccel = clamp((safeSpeed - state.prevSpeed) / dt, -26, 26);
  const dHeading = wrapAngleRad(safeHeading - state.prevHeading);
  const rawTurnRate = clamp(dHeading / dt, -12, 12);

  state.prevSpeed = safeSpeed;
  state.prevHeading = safeHeading;

  // Smooth inputs so discrete frame steps or brief taps still feel weighted
  const accelAlpha = 1 - Math.exp(-10.5 * dt);
  const turnAlpha = 1 - Math.exp(-9.5 * dt);
  const slopeAlpha = 1 - Math.exp(-7.0 * dt);
  const fatigueAlpha = 1 - Math.exp(-3.2 * dt);

  state.smoothAccel += (rawAccel - state.smoothAccel) * accelAlpha;
  state.smoothTurnRate += (rawTurnRate - state.smoothTurnRate) * turnAlpha;
  state.smoothSlope += (safeSlope - state.smoothSlope) * slopeAlpha;

  const targetFatigue = clamp((0.45 - safeStamina) / 0.45, 0, 1);
  state.smoothFatigue += (targetFatigue - state.smoothFatigue) * fatigueAlpha;

  const speedRatio = clamp(safeSpeed / 7.8, 0, 1.15);
  const moveBlend = clamp(safeSpeed / 1.4, 0, 1);
  state.speedRatio = speedRatio;
  state.moveBlend = moveBlend;

  // Organic low-frequency breathing & slight stride asymmetry (prevents robotic looping)
  const t = state.timeSec + seed;
  const breathRate = 1.9 + speedRatio * 2.1 + state.smoothFatigue * 1.4;
  state.breathWave = Math.sin(t * breathRate) * (0.35 + 0.65 * moveBlend);
  state.microAsym = Math.sin(t * 0.73 + seed * 1.7) * 0.6 + Math.cos(t * 1.31) * 0.4;

  // Trigger physical foot-strike compression on each sin(walkPhase) zero-crossing
  const curSin = Math.sin(input.walkPhase);
  if (!airborne && safeSpeed > 0.75) {
    const crossed =
      (state.prevSinPhase < 0 && curSin >= 0) || (state.prevSinPhase > 0 && curSin <= 0);
    if (crossed) {
      const speedNorm = clamp(safeSpeed / 7.4, 0, 1);
      // Softly cushion calm strolling footsteps while preserving crisp heavy sprint strikes
      const impactScale = clamp(speedNorm * (0.42 + 0.58 * speedNorm), 0.1, 1.18);
      const downhillBoost = safeSlope < 0 ? 1 + Math.min(0.35, -safeSlope * 0.9) : 1;
      const impulse = impactScale * downhillBoost;
      state.springDropVel -= 0.72 * impulse;
      // Subtle forward nod kick from ground braking force (small so head horizon lag stays dominant)
      state.headLagPitchVel -= 0.22 * impulse;
      state.strideImpact = clamp(state.strideImpact + 0.85 * impulse, 0, 1.2);
      state.impactSide = curSin >= 0 ? 1 : -1;
    }
  }
  state.prevSinPhase = curSin;
  state.strideImpact *= Math.exp(-9.5 * dt);

  const safeAnticipation = Number.isFinite(input.anticipation01) ? clamp(input.anticipation01!, 0, 1) : 0;
  const safeDrive = Number.isFinite(input.drive01) ? clamp(input.drive01!, 0, 1) : 0;

  // Target torso pitch (bodyRotZ): negative leans forward (+X), positive leans back (-X)
  //  - Acceleration leans torso forward smoothly
  //  - Push-off anticipation & transition drive pre-lean body naturally into the first run strides
  //  - Braking is much subtler and speed-scaled so stopping never whips shoulders backward
  //  - Uphill leans forward into the slope; downhill leans slightly back for balance
  //  - High-speed lean + low-stamina fatigue hunch
  const accelLean =
    state.smoothAccel >= 0
      ? -Math.min(0.18, state.smoothAccel * 0.015)
      : Math.min(0.055, -state.smoothAccel * 0.0042) * Math.min(1, speedRatio * 1.35);
  const transitionLean = -(safeAnticipation * 0.032 + safeDrive * 0.044) * moveBlend;
  const speedCruiseLean = -0.055 * speedRatio * speedRatio;
  const slopeLean = -clamp(state.smoothSlope * 0.34, -0.14, 0.14) * moveBlend;
  const fatigueHunch = -0.095 * state.smoothFatigue * moveBlend;
  const breathPitch = -state.breathWave * (0.010 + 0.022 * state.smoothFatigue) * moveBlend;

  const targetPitch = airborne
    ? accelLean * 0.35
    : clamp(accelLean + transitionLean + speedCruiseLean + slopeLean + fatigueHunch + breathPitch, -0.32, 0.065);

  // Target centrifugal banking roll (bodyRotX): gentler at strolling speeds, full lean while running
  const bankStrength = clamp(Math.pow(speedRatio, 1.25) * 1.08, 0, 1.0);
  const turnBank = clamp(state.smoothTurnRate * 0.044 * bankStrength, -0.21, 0.21);
  const microRoll = state.microAsym * 0.012 * speedRatio;
  const targetRoll = airborne ? turnBank * 0.45 : clamp(turnBank + microRoll, -0.23, 0.23);

  // Integrate torso pitch & roll springs (pitch slightly overdamped so stops settle cleanly without whip)
  const [nextPitch, nextPitchVel] = stepSpring(state.pitch, state.pitchVel, targetPitch, 58, 13.0, dt);
  state.pitch = clamp(nextPitch, -0.35, 0.075);
  state.pitchVel = clamp(nextPitchVel, -5, 5);

  const [nextRoll, nextRollVel] = stepSpring(state.roll, state.rollVel, targetRoll, 52, 10.2, dt);
  state.roll = clamp(nextRoll, -0.26, 0.26);
  state.rollVel = clamp(nextRollVel, -5, 5);

  // Integrate vertical foot-strike absorption spring (0 = neutral, <0 = compressed down)
  const [nextDrop, nextDropVel] = stepSpring(state.springDrop, state.springDropVel, 0, 96, 13.5, dt);
  state.springDrop = clamp(nextDrop, -0.085, 0.04);
  state.springDropVel = clamp(nextDropVel, -2.5, 2.5);

  // Secondary head stabilization springs: counter-pitch & counter-roll to keep horizon level
  const targetHeadPitch = -state.pitch * 0.72 + state.breathWave * 0.012 * state.smoothFatigue;
  const targetHeadRoll = -state.roll * 0.76;

  const [nhp, nhpv] = stepSpring(state.headLagPitch, state.headLagPitchVel, targetHeadPitch, 84, 11.6, dt);
  state.headLagPitch = clamp(nhp, -0.24, 0.24);
  state.headLagPitchVel = clamp(nhpv, -5, 5);

  const [nhr, nhrv] = stepSpring(state.headLagRoll, state.headLagRollVel, targetHeadRoll, 74, 11.0, dt);
  state.headLagRoll = clamp(nhr, -0.20, 0.20);
  state.headLagRollVel = clamp(nhrv, -4.5, 4.5);

  // Smooth turn anticipation & pivot mechanics (head & torso lead into turn ahead of hips)
  const turnRateNorm = clamp(state.smoothTurnRate / 5.0, -1, 1);
  const diffNorm =
    input.turnAngleDiff !== undefined && Number.isFinite(input.turnAngleDiff)
      ? clamp(input.turnAngleDiff / 1.4, -1, 1)
      : 0;
  const targetTurnLead = airborne ? 0 : clamp(turnRateNorm * 0.72 + diffNorm * 0.45, -1, 1);
  const targetPivotCrouch = airborne
    ? 0
    : clamp(
        (Math.abs(state.smoothTurnRate) - 1.2) / 4.2 + Math.max(0, Math.abs(diffNorm) - 0.35) * 0.72,
        0,
        1
      );

  const [ntl, ntlv] = stepSpring(state.turnLead, state.turnLeadVel, targetTurnLead, 62, 12.2, dt);
  state.turnLead = clamp(ntl, -1.1, 1.1);
  state.turnLeadVel = clamp(ntlv, -6, 6);

  const [npc, npcv] = stepSpring(state.pivotCrouch, state.pivotCrouchVel, targetPivotCrouch, 72, 13.0, dt);
  state.pivotCrouch = clamp(npc, 0, 1);
  state.pivotCrouchVel = clamp(npcv, -5, 5);

  return state;
}

/**
 * Layers procedural physics offsets onto an already computed base `CharacterRunPoseOutput`.
 * Preserves the exact athletic character feel of `characterRunPose.ts` while adding
 * physical weight, momentum, banking, slope adaptation, and head stabilization.
 */
export function applyLocomotionDynamicsToPose(
  pose: CharacterRunPoseOutput,
  state: LocomotionDynamicsState | undefined
): CharacterRunPoseOutput {
  if (!state || !state.initialized) return pose;

  const activeMove = clamp(
    state.moveBlend +
      Math.abs(state.pitch) * 3 +
      Math.abs(state.roll) * 3 +
      Math.abs(state.turnLead) +
      state.pivotCrouch,
    0,
    1
  );
  if (activeMove < 1e-4 && Math.abs(state.springDrop) < 1e-4) return pose;

  const fatigue = state.smoothFatigue;
  const impact = clamp(state.strideImpact, 0, 1);
  const speedR = clamp(state.speedRatio, 0, 1);
  const pivot = clamp(state.pivotCrouch, 0, 1);
  const turnLead = clamp(state.turnLead, -1.1, 1.1);

  // 1. Torso weight compression + athletic pivot dip (clamped so feet never sink underground)
  const fatigueDip = -0.016 * fatigue * state.moveBlend;
  const pivotDip = -0.036 * pivot;
  pose.bodyPosY = Math.max(-0.085, pose.bodyPosY + state.springDrop + fatigueDip + pivotDip);

  // 2. Torso pitch (accel/brake/slope/fatigue) & centrifugal turn bank (also active on slow pivots)
  pose.bodyRotZ += state.pitch;
  pose.bodyRotX += state.roll + turnLead * 0.055 * pivot;

  // Head & torso lead smoothly into the turn (rig.rotation.y = -heading, so -Y turns right/+Z)
  pose.bodyRotY += state.microAsym * 0.022 * speedR - turnLead * 0.24;

  // 3. Stabilized head horizon lag + turn look-ahead + subtle fatigue bob
  pose.headRotZ += state.headLagPitch;
  pose.headRotX += state.headLagRoll;
  pose.headRotY -= state.microAsym * 0.015 * speedR + turnLead * 0.36;

  // 4. Subtle limb adaptation:
  //    - Uphill / acceleration drives knees higher; braking braces thighs slightly
  //    - Foot-strike impact deepens stance knee absorption briefly
  //    - Sharp pivots flex knees slightly and widen arms slightly for balance
  //    - Fatigue drops arms slightly and softens elbow pump
  const driveFactor = clamp(-state.smoothAccel * 0.012 + state.smoothSlope * 0.25, -0.14, 0.14) * state.moveBlend;
  pose.legLRotZ += driveFactor * 0.45 + pivot * 0.08;
  pose.legRRotZ += driveFactor * 0.45 + pivot * 0.08;

  const kneeAbsorb = impact * 0.11 * state.moveBlend;
  const pivotKneeFlex = pivot * 0.20;
  if (state.impactSide > 0) {
    pose.kneeLRotZ -= kneeAbsorb + pivotKneeFlex;
    pose.kneeRRotZ -= kneeAbsorb * 0.28 + pivotKneeFlex;
  } else {
    pose.kneeRRotZ -= kneeAbsorb + pivotKneeFlex;
    pose.kneeLRotZ -= kneeAbsorb * 0.28 + pivotKneeFlex;
  }

  // Centrifugal slight leg tilt matching body bank so feet stay grounded through corners
  const legCounterRoll = -state.roll * 0.25 * state.moveBlend;
  pose.legLRotX += legCounterRoll;
  pose.legRRotX += legCounterRoll;

  // Balance arm flare on sharp pivots
  pose.armLRotX += pivot * 0.14;
  pose.armRRotX -= pivot * 0.14;

  // Fatigue softens elbow bend and introduces heavier arm breathing sway
  const elbowSoft = -0.16 * fatigue * state.moveBlend;
  const armSway = state.breathWave * 0.045 * (0.4 + 0.6 * fatigue) * state.moveBlend;
  pose.elbowLRotZ = Math.max(0.05, pose.elbowLRotZ + elbowSoft);
  pose.elbowRRotZ = Math.max(0.05, pose.elbowRRotZ + elbowSoft);
  pose.armLRotZ += armSway;
  pose.armRRotZ -= armSway * 0.85;

  return pose;
}

export interface AimStrafeLegInput {
  movingRatio: number;
  walkPhase: number;
  /** Forward travel component relative to torso facing (-1 backward .. +1 forward) */
  moveLocalFwd: number;
  /** Rightward travel component relative to torso facing (-1 left .. +1 right) */
  moveLocalRight: number;
}

/**
 * Dynamically adapts lower-body leg & knee kinematics for 360-degree aiming / Z-target movement:
 * - Moving forward (fwd ≈ +1, right ≈ 0): keeps the natural forward stride untouched.
 * - Moving backward (fwd < 0): reverses thigh swing & knee flexion into an athletic backpedal.
 * - Strafing sideways (right ≠ 0): drives lateral X-axis leg scissor, outward athletic stance,
 *   and alternating knee lift without disturbing the aimed torso or head pose.
 */
export function applyDirectionalAimLegsToPose(
  pose: CharacterRunPoseOutput,
  input: AimStrafeLegInput
): CharacterRunPoseOutput {
  const w = clamp(input.movingRatio, 0, 1);
  if (w < 0.02) return pose;

  const rawFwd = Number.isFinite(input.moveLocalFwd) ? clamp(input.moveLocalFwd, -1, 1) : 1;
  const rawRight = Number.isFinite(input.moveLocalRight) ? clamp(input.moveLocalRight, -1, 1) : 0;
  const len = Math.hypot(rawFwd, rawRight);
  if (len < 0.05) return pose;

  const nf = rawFwd / len;
  const nr = rawRight / len;
  const sideW = Math.abs(nr);
  const backW = Math.max(0, -nf);

  // When moving straight forward, leave base gait untouched
  if (sideW < 0.02 && backW < 0.02) return pose;

  const baseLegL = pose.legLRotZ;
  const baseLegR = pose.legRRotZ;
  const baseKneeL = pose.kneeLRotZ;
  const baseKneeR = pose.kneeRRotZ;

  // Blend forward/backward stride smoothly:
  // forward (+1) -> normal stride, lateral (0) -> reduced sagittal swing, backward (-1) -> reversed backpedal stride
  const sagittalFactor = nf >= 0 ? Math.max(0.18, nf) : nf * 0.92;
  pose.legLRotZ = baseLegL * sagittalFactor;
  pose.legRRotZ = baseLegR * sagittalFactor;

  if (backW > 0.01) {
    // Swap left/right knee flexion magnitudes for authentic backward push-off + athletic bent knee stance
    const swappedL = baseKneeR;
    const swappedR = baseKneeL;
    pose.kneeLRotZ = baseKneeL * (1 - backW) + swappedL * backW - 0.14 * backW * w;
    pose.kneeRRotZ = baseKneeR * (1 - backW) + swappedR * backW - 0.14 * backW * w;
    pose.bodyPosY = Math.max(-0.085, pose.bodyPosY - 0.024 * backW * w);
  }

  if (sideW > 0.01) {
    // Lateral scissor stride around X axis (+X tilts lower leg LEFT/-Z; -X tilts lower leg RIGHT/+Z)
    const dirSign = nr >= 0 ? 1 : -1;
    const strafeSwing = Math.sin(input.walkPhase) * 0.34 * dirSign * sideW * w;
    const spread = 0.08 * sideW * w;
    pose.legLRotX += spread + strafeSwing;
    pose.legRRotX += -spread - strafeSwing;

    // Bend the leading/lifted knee naturally on each lateral crossover step
    const liftL = Math.max(0, strafeSwing);
    const liftR = Math.max(0, -strafeSwing);
    pose.kneeLRotZ -= (0.14 + liftL * 0.52) * sideW * w;
    pose.kneeRRotZ -= (0.14 + liftR * 0.52) * sideW * w;
    pose.bodyPosY = Math.max(-0.085, pose.bodyPosY - 0.022 * sideW * w);
  }

  return pose;
}

