import { clamp, clamp01, lerp } from './mathUtils';
export const FOOT_IK_HIP_Y = 0.62;
export const FOOT_IK_HIP_HALF_Z = 0.12;
export const FOOT_IK_THIGH_LEN = 0.28;
export const FOOT_IK_SHIN_LEN = 0.28;
export const FOOT_IK_SOLE_OFFSET = 0.06;
export const FOOT_IK_MIN_REACH = 0.18;
/** Very close to full leg length (0.56) so standing knees stay relaxed/straight (~3-4 deg) instead of hunched forward */
export const FOOT_IK_MAX_REACH = 0.5598;

export interface FootWorldState {
  x: number;
  y: number;
  z: number;
  stepping: boolean;
  stepProgress: number; // 0..1
  stepDuration: number;
  stepHeight: number;
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export interface LegIKSolution {
  hipRotX: number;
  hipRotZ: number;
  kneeRotZ: number;
  reachDist: number;
}

export interface ProceduralFootIKState {
  initialized: boolean;
  lastCharX: number;
  lastCharY: number;
  lastCharZ: number;
  velX: number;
  velZ: number;
  left: FootWorldState;
  right: FootWorldState;
  /** Output joint angles ready for rig.legL/R and rig.kneeL/R */
  legL: LegIKSolution;
  legR: LegIKSolution;
  /** Dynamic pelvis vertical drop/adjustment (negative lowers body so both feet stay grounded on slopes/curbs/strides) */
  pelvisOffsetY: number;
  /** Subtle hip roll toward lower ground foot (ready for rig.bodyPivot.rotation.x) */
  pelvisTiltX: number;
  /** Side that stepped most recently so alternating gait stays balanced */
  lastSteppedSide: 'left' | 'right';
  /** Continuous gait phase (rad) for grounded zero-moonwalk jog/run strides */
  gaitPhase: number;
  /** Smooth 0..1 blend from pure world-locked foot IK (idle/stroll) into terrain-clamped stride cycle (walk/run) */
  strideBlend01: number;
  /** Smoothed foot positions actually fed into IK so idle<->walk<->run blends stay seamless */
  outLX: number;
  outLY: number;
  outLZ: number;
  outRX: number;
  outRY: number;
  outRZ: number;
}

function makeFoot(): FootWorldState {
  return {
    x: 0,
    y: 0,
    z: 0,
    stepping: false,
    stepProgress: 0,
    stepDuration: 0.34,
    stepHeight: 0.06,
    startX: 0,
    startY: 0,
    startZ: 0,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
  };
}

export function createProceduralFootIKState(): ProceduralFootIKState {
  return {
    initialized: false,
    lastCharX: 0,
    lastCharY: 0,
    lastCharZ: 0,
    velX: 0,
    velZ: 0,
    left: makeFoot(),
    right: makeFoot(),
    legL: { hipRotX: 0, hipRotZ: 0, kneeRotZ: 0, reachDist: FOOT_IK_THIGH_LEN + FOOT_IK_SHIN_LEN },
    legR: { hipRotX: 0, hipRotZ: 0, kneeRotZ: 0, reachDist: FOOT_IK_THIGH_LEN + FOOT_IK_SHIN_LEN },
    pelvisOffsetY: 0,
    pelvisTiltX: 0,
    lastSteppedSide: 'right',
    gaitPhase: 0,
    strideBlend01: 0,
    outLX: 0,
    outLY: 0,
    outLZ: 0,
    outRX: 0,
    outRY: 0,
    outRZ: 0,
  };
}

export function resetProceduralFootIKState(state: ProceduralFootIKState): void {
  state.initialized = false;
  state.velX = 0;
  state.velZ = 0;
  state.pelvisOffsetY = 0;
  state.pelvisTiltX = 0;
  state.strideBlend01 = 0;
  state.left.stepping = false;
  state.left.stepProgress = 0;
  state.right.stepping = false;
  state.right.stepProgress = 0;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/**
 * Exact analytical 2-bone leg IK in the character rig's local frame:
 *   +X forward, +Y up, +Z right (-Z left).
 * Positive hipRotZ swings thigh forward (+X); negative kneeRotZ bends shin backward (-X).
 * Positive hipRotX flares foot toward -Z (left); negative toward +Z (right).
 */
export function solveLegIK2BoneInPlace(
  dxForward: number,
  dyUp: number,
  dzLateralFromHip: number,
  out: LegIKSolution
): LegIKSolution {
  const L1 = FOOT_IK_THIGH_LEN;
  const L2 = FOOT_IK_SHIN_LEN;

  const sagDist = Math.hypot(dxForward, dyUp);
  const fullDist = Math.hypot(sagDist, dzLateralFromHip);
  const d = clamp(fullDist, FOOT_IK_MIN_REACH, FOOT_IK_MAX_REACH);
  out.reachDist = fullDist;

  // Law of cosines for knee bend angle (0 = straight, PI/2 = 90 deg bent)
  const cosKneeBend = clamp((d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
  const kneeBend = Math.acos(cosKneeBend);

  const downDist = Math.max(0.05, -dyUp);
  const alpha = Math.atan2(dxForward, downDist);
  const beta = Math.atan2(L2 * Math.sin(kneeBend), L1 + L2 * Math.cos(kneeBend));

  out.hipRotZ = clamp(alpha + beta, -1.25, 1.32);
  out.kneeRotZ = clamp(-kneeBend, -2.0, -0.01);
  // Right-hand rule around +X: negative angle shifts downward foot toward +Z (right)
  out.hipRotX = clamp(-Math.atan2(dzLateralFromHip, downDist), -0.3, 0.3);

  return out;
}

function seedFootUnderHip(
  foot: FootWorldState,
  charX: number,
  charZ: number,
  rightX: number,
  rightZ: number,
  sideSign: -1 | 1,
  groundHeightFn: (x: number, z: number) => number
): void {
  const fx = charX + rightX * FOOT_IK_HIP_HALF_Z * sideSign;
  const fz = charZ + rightZ * FOOT_IK_HIP_HALF_Z * sideSign;
  const fy = groundHeightFn(fx, fz);
  foot.x = fx;
  foot.y = fy;
  foot.z = fz;
  foot.startX = fx;
  foot.startY = fy;
  foot.startZ = fz;
  foot.targetX = fx;
  foot.targetY = fy;
  foot.targetZ = fz;
  foot.stepping = false;
  foot.stepProgress = 0;
}

function beginFootStep(
  foot: FootWorldState,
  targetX: number,
  targetY: number,
  targetZ: number,
  duration: number,
  baseHeight: number
): void {
  const climb = Math.max(0, targetY - foot.y);
  foot.stepping = true;
  foot.stepProgress = 0;
  foot.stepDuration = Math.max(0.24, duration);
  foot.stepHeight = baseHeight + climb * 0.65;
  foot.startX = foot.x;
  foot.startY = foot.y;
  foot.startZ = foot.z;
  foot.targetX = targetX;
  foot.targetY = targetY;
  foot.targetZ = targetZ;
}

function advanceFootStep(
  foot: FootWorldState,
  dt: number,
  groundHeightFn: (x: number, z: number) => number,
  predTargetX: number,
  predTargetZ: number,
  allowRetarget: boolean
): void {
  if (!foot.stepping) {
    // Pure world-space planted foot lock: ZERO sliding on the ground
    foot.y = groundHeightFn(foot.x, foot.z);
    return;
  }

  foot.stepProgress += dt / foot.stepDuration;
  if (foot.stepProgress >= 1) {
    foot.stepping = false;
    foot.stepProgress = 0;
    foot.x = foot.targetX;
    foot.z = foot.targetZ;
    foot.y = groundHeightFn(foot.x, foot.z);
    return;
  }

  if (allowRetarget) {
    const trackAlpha = 1 - Math.exp(-10 * dt);
    foot.targetX += (predTargetX - foot.targetX) * trackAlpha;
    foot.targetZ += (predTargetZ - foot.targetZ) * trackAlpha;
    foot.targetY = groundHeightFn(foot.targetX, foot.targetZ);
  }

  const t = foot.stepProgress;
  const ease = smoothstep01(t);
  foot.x = lerp(foot.startX, foot.targetX, ease);
  foot.z = lerp(foot.startZ, foot.targetZ, ease);
  const baseLineY = lerp(foot.startY, foot.targetY, ease);
  const arc = Math.sin(t * Math.PI);
  const groundHere = groundHeightFn(foot.x, foot.z);
  foot.y = Math.max(groundHere, baseLineY + arc * foot.stepHeight);
}

export interface StepProceduralFootIKParams {
  dt: number;
  charX: number;
  charY: number;
  charZ: number;
  heading: number;
  groundHeightFn: (x: number, z: number) => number;
  /** Optional body lean/bounce Y already applied by torso animation */
  baseBodyPosY?: number;
  /** Optional bodyPivot Euler XYZ rotations (rad) so hips compensate torso lean/twist/tilt */
  bodyRotX?: number;
  bodyRotY?: number;
  bodyRotZ?: number;
  /** Optional known horizontal speed override (uses measured displacement if omitted) */
  speedHint?: number;
  /** Optional character walkPhase (rad) so terrain-clamped strides stay 100% synced with arm swing & torso twist */
  walkPhase?: number;
}

/**
 * Environment-aware bipedal foot IK without moonwalking or floating:
 * - Standing idle & slow strolls (<= ~1.4 m/s) & turning in place: 100% pure world-space foot locking
 *   with straight relaxed knees (~4 deg bend instead of forward squat) and exact curb/slope adaptation.
 * - Brisk walk / jog / sprint: smoothly blends into a terrain-clamped athletic stride ellipse where
 *   every stance foot plants flush on real ground height and sweeps boldly BACKWARD (+front -> 0 -> -rear)
 *   to propel the body forward at a calm, realistic pace (~2.4 -> 3.5 steps/s).
 */
export function stepProceduralFootIK(
  state: ProceduralFootIKState,
  params: StepProceduralFootIKParams
): ProceduralFootIKState {
  const safeDt = clamp(params.dt, 0.001, 0.08);
  const cosH = Math.cos(params.heading);
  const sinH = Math.sin(params.heading);
  const rightX = -sinH;
  const rightZ = cosH;

  const dispX = params.charX - state.lastCharX;
  const dispZ = params.charZ - state.lastCharZ;
  const disp = Math.hypot(dispX, dispZ);

  if (!state.initialized || disp > 2.2) {
    state.initialized = true;
    state.lastCharX = params.charX;
    state.lastCharY = params.charY;
    state.lastCharZ = params.charZ;
    state.velX = 0;
    state.velZ = 0;
    state.pelvisOffsetY = 0;
    state.pelvisTiltX = 0;
    state.strideBlend01 = 0;
    seedFootUnderHip(state.left, params.charX, params.charZ, rightX, rightZ, -1, params.groundHeightFn);
    seedFootUnderHip(state.right, params.charX, params.charZ, rightX, rightZ, 1, params.groundHeightFn);
    state.outLX = state.left.x;
    state.outLY = state.left.y;
    state.outLZ = state.left.z;
    state.outRX = state.right.x;
    state.outRY = state.right.y;
    state.outRZ = state.right.z;
  } else {
    const instVx = dispX / safeDt;
    const instVz = dispZ / safeDt;
    const velAlpha = 1 - Math.exp(-18 * safeDt);
    state.velX += (instVx - state.velX) * velAlpha;
    state.velZ += (instVz - state.velZ) * velAlpha;
    state.lastCharX = params.charX;
    state.lastCharY = params.charY;
    state.lastCharZ = params.charZ;
  }

  const measSpeed = Math.hypot(state.velX, state.velZ);
  const speed = params.speedHint !== undefined ? Math.max(measSpeed, params.speedHint * 0.65) : measSpeed;
  const isMoving = measSpeed >= 0.16;

  const moveDirX = isMoving ? state.velX / measSpeed : cosH;
  const moveDirZ = isMoving ? state.velZ / measSpeed : sinH;
  const moveRightX = -moveDirZ;
  const moveRightZ = moveDirX;

  const speed01 = clamp01(speed / 6.5);
  const strideRamp01 = clamp01(measSpeed / 0.85);

  // Idle/turn-in-place -> calm walkPhase-synced walk (0.14..0.60 m/s) -> unchanged athletic run (3.1..4.8 m/s)
  const targetStrideBlend = smoothstep01((measSpeed - 0.14) / 0.46);
  state.strideBlend01 += (targetStrideBlend - state.strideBlend01) * (1 - Math.exp(-10 * safeDt));
  const sb = state.strideBlend01;
  const runBlend = smoothstep01((measSpeed - 3.1) / 1.7);

  // Compute exact leaning hip socket offsets in world space (Euler XYZ matches models3d.ts bodyPivot)
  const rawBx = params.bodyRotX ?? 0;
  const rawBy = params.bodyRotY ?? 0;
  const rawBz = params.bodyRotZ ?? 0;
  const hipLeanFwd = -FOOT_IK_HIP_Y * Math.sin(rawBz);
  const hipLeanLat = FOOT_IK_HIP_Y * Math.sin(rawBx);
  const hipCenterX = params.charX + cosH * hipLeanFwd + rightX * hipLeanLat;
  const hipCenterZ = params.charZ + sinH * hipLeanFwd + rightZ * hipLeanLat;
  const hipYawSin = Math.sin(rawBy);
  const hipYawCos = Math.cos(rawBy);

  const hipLocalLX = -FOOT_IK_HIP_HALF_Z * hipYawSin;
  const hipLocalLZ = -FOOT_IK_HIP_HALF_Z * hipYawCos;
  const hipLocalRX = FOOT_IK_HIP_HALF_Z * hipYawSin;
  const hipLocalRZ = FOOT_IK_HIP_HALF_Z * hipYawCos;
  const hipBaseLX = hipCenterX + cosH * hipLocalLX + rightX * hipLocalLZ;
  const hipBaseLZ = hipCenterZ + sinH * hipLocalLX + rightZ * hipLocalLZ;
  const hipBaseRX = hipCenterX + cosH * hipLocalRX + rightX * hipLocalRZ;
  const hipBaseRZ = hipCenterZ + sinH * hipLocalRX + rightZ * hipLocalRZ;

  // --- Branch A: Pure zero-slip world-space foot-locking (idle, stopping & NPC social turn-in-place) ---
  const lockDur = 0.28;
  const lockLift = 0.045;

  if (sb < 0.99) {
    advanceFootStep(state.left, safeDt, params.groundHeightFn, hipBaseLX, hipBaseLZ, true);
    advanceFootStep(state.right, safeDt, params.groundHeightFn, hipBaseRX, hipBaseRZ, true);

    const driftL = Math.hypot(state.left.x - hipBaseLX, state.left.z - hipBaseLZ);
    const driftR = Math.hypot(state.right.x - hipBaseRX, state.right.z - hipBaseRZ);

    if (driftL > 0.95 && !state.left.stepping) {
      seedFootUnderHip(state.left, hipCenterX, hipCenterZ, rightX, rightZ, -1, params.groundHeightFn);
    }
    if (driftR > 0.95 && !state.right.stepping) {
      seedFootUnderHip(state.right, hipCenterX, hipCenterZ, rightX, rightZ, 1, params.groundHeightFn);
    }

    const settleThreshold = 0.09;
    const leftNeeds = !state.left.stepping && !state.right.stepping && driftL > settleThreshold;
    const rightNeeds = !state.right.stepping && !state.left.stepping && driftR > settleThreshold;

    if (leftNeeds && rightNeeds) {
      const pickLeft =
        Math.abs(driftL - driftR) < 0.025 ? state.lastSteppedSide === 'right' : driftL > driftR;
      if (pickLeft) {
        beginFootStep(state.left, hipBaseLX, params.groundHeightFn(hipBaseLX, hipBaseLZ), hipBaseLZ, lockDur, lockLift);
        state.lastSteppedSide = 'left';
      } else {
        beginFootStep(state.right, hipBaseRX, params.groundHeightFn(hipBaseRX, hipBaseRZ), hipBaseRZ, lockDur, lockLift);
        state.lastSteppedSide = 'right';
      }
    } else if (leftNeeds) {
      beginFootStep(state.left, hipBaseLX, params.groundHeightFn(hipBaseLX, hipBaseLZ), hipBaseLZ, lockDur, lockLift);
      state.lastSteppedSide = 'left';
    } else if (rightNeeds) {
      beginFootStep(state.right, hipBaseRX, params.groundHeightFn(hipBaseRX, hipBaseRZ), hipBaseRZ, lockDur, lockLift);
      state.lastSteppedSide = 'right';
    }
  } else {
    // Keep world-lock feet parked neatly below the hips while moving so stopping settles cleanly
    seedFootUnderHip(state.left, hipCenterX, hipCenterZ, rightX, rightZ, -1, params.groundHeightFn);
    seedFootUnderHip(state.right, hipCenterX, hipCenterZ, rightX, rightZ, 1, params.groundHeightFn);
  }

  // --- Branch B: Calm arm-synced walking -> unchanged zero-moonwalk athletic running ---
  // Always locks 1:1 to walkPhase when provided so legs move at the exact same calm rhythm as the arms!
  const walk01 = clamp01(measSpeed / 3.0);
  const gaitRadPerSec = lerp(lerp(4.0, 6.2, walk01), 11.2, runBlend);
  if (sb > 0.01) {
    state.gaitPhase =
      params.walkPhase !== undefined
        ? params.walkPhase
        : (state.gaitPhase + gaitRadPerSec * safeDt) % (Math.PI * 200);
  }

  // Calm relaxed walk stride & low clearance blended smoothly into unchanged running stride/lift
  const walkStrideHalf = lerp(0.16, 0.215, walk01) * strideRamp01;
  const runStrideHalf = lerp(0.185, 0.275, speed01) * strideRamp01;
  const strideHalfLen = lerp(walkStrideHalf, runStrideHalf, runBlend);

  const walkLiftH = lerp(0.044, 0.062, walk01) * strideRamp01;
  const runLiftH = lerp(0.058, 0.135, speed01) * strideRamp01;
  const liftHeight = lerp(walkLiftH, runLiftH, runBlend);
  const liftCurvePow = lerp(0.95, 0.85, runBlend);

  // Left foot phase = gaitPhase; Right foot phase = gaitPhase + PI (opposite arm & leg match characterRunPose)
  // Stance (cos <= 0): foot sweeps 100% BACKWARD (+front -> 0 -> -rear) flush on real terrain (zero moonwalk!)
  // Swing  (cos > 0):  foot lifts gently forward (-rear -> 0 -> +front) at the exact calm rhythm of the arms!
  const pL = state.gaitPhase;
  const pR = state.gaitPhase + Math.PI;
  const sL = Math.sin(pL);
  const cL = Math.cos(pL);
  const sR = Math.sin(pR);
  const cR = Math.cos(pR);

  const runRelXL = sL * strideHalfLen;
  const runRelXR = sR * strideHalfLen;
  const runLiftL = cL > 0 ? Math.pow(cL, liftCurvePow) * liftHeight : 0;
  const runLiftR = cR > 0 ? Math.pow(cR, liftCurvePow) * liftHeight : 0;

  const runLX = hipBaseLX + moveDirX * runRelXL;
  const runLZ = hipBaseLZ + moveDirZ * runRelXL;
  const runLY = params.groundHeightFn(runLX, runLZ) + runLiftL;

  const runRX = hipBaseRX + moveDirX * runRelXR;
  const runRZ = hipBaseRZ + moveDirZ * runRelXR;
  const runRY = params.groundHeightFn(runRX, runRZ) + runLiftR;

  // Seamless blend between pure world-locked standing/turning feet and arm-synced walking/running stride
  const flx = lerp(state.left.x, runLX, sb);
  const flz = lerp(state.left.z, runLZ, sb);
  const fly = lerp(state.left.y, runLY, sb);
  const frx = lerp(state.right.x, runRX, sb);
  const frz = lerp(state.right.z, runRZ, sb);
  const fry = lerp(state.right.y, runRY, sb);

  state.outLX = flx;
  state.outLY = fly;
  state.outLZ = flz;
  state.outRX = frx;
  state.outRY = fry;
  state.outRZ = frz;

  const leftGrounded = sb > 0.5 ? cL <= 0 : !state.left.stepping;
  const rightGrounded = sb > 0.5 ? cR <= 0 : !state.right.stepping;

  // Exact geometric pelvis drop: ZERO crouch when standing still (~3-4 deg relaxed knees),
  // drops just enough so EVERY grounded stance foot sits flush on the exact terrain!
  const hipBaseYOffset = params.baseBodyPosY ?? 0;
  const safeLegLen = 0.559;
  const clampedHorizL = Math.min(0.42, Math.hypot(flx - hipBaseLX, flz - hipBaseLZ));
  const clampedHorizR = Math.min(0.42, Math.hypot(frx - hipBaseRX, frz - hipBaseRZ));
  const needVertL = Math.sqrt(Math.max(0.12, safeLegLen * safeLegLen - clampedHorizL * clampedHorizL));
  const needVertR = Math.sqrt(Math.max(0.12, safeLegLen * safeLegLen - clampedHorizR * clampedHorizR));
  const maxHipYL = fly + FOOT_IK_SOLE_OFFSET + needVertL;
  const maxHipYR = fry + FOOT_IK_SOLE_OFFSET + needVertR;
  const nomHipY = params.charY + hipBaseYOffset + FOOT_IK_HIP_Y;
  const dropL = leftGrounded ? maxHipYL - nomHipY : 0;
  const dropR = rightGrounded ? maxHipYR - nomHipY : 0;
  const lowerGroundDrop = clamp(Math.min(fly, fry) - params.charY, -0.14, 0.03);
  const targetPelvisOffsetY = clamp(Math.min(lowerGroundDrop, Math.min(dropL, dropR)), -0.15, 0.03);
  const targetPelvisTiltX = clamp((fly - fry) * 0.42, -0.13, 0.13);

  const pelvisRate = targetPelvisOffsetY < state.pelvisOffsetY ? 28 : 14;
  state.pelvisOffsetY += (targetPelvisOffsetY - state.pelvisOffsetY) * (1 - Math.exp(-pelvisRate * safeDt));
  state.pelvisTiltX += (targetPelvisTiltX - state.pelvisTiltX) * (1 - Math.exp(-15 * safeDt));

  const baseBodyY = hipBaseYOffset + state.pelvisOffsetY;
  const effBx = rawBx + state.pelvisTiltX;
  const effBy = rawBy;
  const effBz = rawBz;
  const cX = Math.cos(effBx);
  const sX = Math.sin(effBx);
  const cY = Math.cos(effBy);
  const sY = Math.sin(effBy);
  const cZ = Math.cos(effBz);
  const sZ = Math.sin(effBz);

  // Transform hip sockets (0, FOOT_IK_HIP_Y, ±FOOT_IK_HIP_HALF_Z) by bodyPivot Euler 'XYZ' (Rx * Ry * Rz)
  const h1x = -FOOT_IK_HIP_Y * sZ;
  const h1y = FOOT_IK_HIP_Y * cZ;

  // Left hip (-FOOT_IK_HIP_HALF_Z)
  const hl2x = h1x * cY - FOOT_IK_HIP_HALF_Z * sY;
  const hl2z = -h1x * sY - FOOT_IK_HIP_HALF_Z * cY;
  const hipLX = hl2x;
  const hipLY = params.charY + baseBodyY + (h1y * cX - hl2z * sX);
  const hipLZ = h1y * sX + hl2z * cX;

  // Right hip (+FOOT_IK_HIP_HALF_Z)
  const hr2x = h1x * cY + FOOT_IK_HIP_HALF_Z * sY;
  const hr2z = -h1x * sY + FOOT_IK_HIP_HALF_Z * cY;
  const hipRX = hr2x;
  const hipRY = params.charY + baseBodyY + (h1y * cX - hr2z * sX);
  const hipRZ = h1y * sX + hr2z * cX;

  // Convert both final foot positions into each exact hip socket's root-aligned frame (+X fwd, +Y up, +Z right)
  const dlxW = flx - params.charX;
  const dlzW = flz - params.charZ;
  const lx = dlxW * cosH + dlzW * sinH - hipLX;
  const lz = -dlxW * sinH + dlzW * cosH - hipLZ;
  const ly = fly + FOOT_IK_SOLE_OFFSET - hipLY;

  const drxW = frx - params.charX;
  const drzW = frz - params.charZ;
  const rx = drxW * cosH + drzW * sinH - hipRX;
  const rz = -drxW * sinH + drzW * cosH - hipRZ;
  const ry = fry + FOOT_IK_SOLE_OFFSET - hipRY;

  solveLegIK2BoneInPlace(lx, ly, lz, state.legL);
  solveLegIK2BoneInPlace(rx, ry, rz, state.legR);

  return state;
}
