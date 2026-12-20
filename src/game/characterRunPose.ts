import { clamp01 } from './mathUtils';
export interface CharacterRunPoseOutput {
  bodyPosY: number;
  bodyRotX: number;
  bodyRotY: number;
  bodyRotZ: number;
  headRotX: number;
  headRotY: number;
  headRotZ: number;
  legLRotX: number;
  legLRotZ: number;
  legRRotX: number;
  legRRotZ: number;
  kneeLRotX: number;
  kneeLRotZ: number;
  kneeRRotX: number;
  kneeRRotZ: number;
  armLRotX: number;
  armLRotZ: number;
  armRRotX: number;
  armRRotZ: number;
  elbowLRotY: number;
  elbowLRotZ: number;
  elbowRRotY: number;
  elbowRRotZ: number;
}

export interface LocomotionGaitOutput {
  movingRatio: number;
  runBlend: number;
}

export function createCharacterRunPoseScratch(): CharacterRunPoseOutput {
  return {
    bodyPosY: 0,
    bodyRotX: 0,
    bodyRotY: 0,
    bodyRotZ: 0,
    headRotX: 0,
    headRotY: 0,
    headRotZ: 0,
    legLRotX: 0,
    legLRotZ: 0,
    legRRotX: 0,
    legRRotZ: 0,
    kneeLRotX: 0,
    kneeLRotZ: 0,
    kneeRRotX: 0,
    kneeRRotZ: 0,
    armLRotX: 0,
    armLRotZ: 0,
    armRRotX: 0,
    armRRotZ: 0,
    elbowLRotY: 0,
    elbowLRotZ: 0,
    elbowRRotY: 0,
    elbowRRotZ: 0,
  };
}

export function createLocomotionGaitScratch(): LocomotionGaitOutput {
  return {
    movingRatio: 0,
    runBlend: 0,
  };
}

const _walkScratch = createCharacterRunPoseScratch();
const _runScratch = createCharacterRunPoseScratch();

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function zeroPose(out: CharacterRunPoseOutput): CharacterRunPoseOutput {
  out.bodyPosY = 0;
  out.bodyRotX = 0;
  out.bodyRotY = 0;
  out.bodyRotZ = 0;
  out.headRotX = 0;
  out.headRotY = 0;
  out.headRotZ = 0;
  out.legLRotX = 0;
  out.legLRotZ = 0;
  out.legRRotX = 0;
  out.legRRotZ = 0;
  out.kneeLRotX = 0;
  out.kneeLRotZ = 0;
  out.kneeRRotX = 0;
  out.kneeRRotZ = 0;
  out.armLRotX = 0;
  out.armLRotZ = 0;
  out.armRRotX = 0;
  out.armRRotZ = 0;
  out.elbowLRotY = 0;
  out.elbowLRotZ = 0;
  out.elbowRRotY = 0;
  out.elbowRRotZ = 0;
  return out;
}

function lerpPose(
  a: CharacterRunPoseOutput,
  b: CharacterRunPoseOutput,
  t: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const k = 1 - t;
  out.bodyPosY = a.bodyPosY * k + b.bodyPosY * t;
  out.bodyRotX = a.bodyRotX * k + b.bodyRotX * t;
  out.bodyRotY = a.bodyRotY * k + b.bodyRotY * t;
  out.bodyRotZ = a.bodyRotZ * k + b.bodyRotZ * t;
  out.headRotX = a.headRotX * k + b.headRotX * t;
  out.headRotY = a.headRotY * k + b.headRotY * t;
  out.headRotZ = a.headRotZ * k + b.headRotZ * t;
  out.legLRotX = a.legLRotX * k + b.legLRotX * t;
  out.legLRotZ = a.legLRotZ * k + b.legLRotZ * t;
  out.legRRotX = a.legRRotX * k + b.legRRotX * t;
  out.legRRotZ = a.legRRotZ * k + b.legRRotZ * t;
  out.kneeLRotX = a.kneeLRotX * k + b.kneeLRotX * t;
  out.kneeLRotZ = a.kneeLRotZ * k + b.kneeLRotZ * t;
  out.kneeRRotX = a.kneeRRotX * k + b.kneeRRotX * t;
  out.kneeRRotZ = a.kneeRRotZ * k + b.kneeRRotZ * t;
  out.armLRotX = a.armLRotX * k + b.armLRotX * t;
  out.armLRotZ = a.armLRotZ * k + b.armLRotZ * t;
  out.armRRotX = a.armRRotX * k + b.armRRotX * t;
  out.armRRotZ = a.armRRotZ * k + b.armRRotZ * t;
  out.elbowLRotY = a.elbowLRotY * k + b.elbowLRotY * t;
  out.elbowLRotZ = a.elbowLRotZ * k + b.elbowLRotZ * t;
  out.elbowRRotY = a.elbowRRotY * k + b.elbowRRotY * t;
  out.elbowRRotZ = a.elbowRRotZ * k + b.elbowRRotZ * t;
  return out;
}

/**
 * Maps current character ground speed (driven smoothly by joystick analog magnitude + sprint state)
 * into continuous movingRatio and walk-to-run blend factor without any abrupt threshold pops.
 */
export function computeLocomotionGaitInPlace(
  speed: number,
  out: LocomotionGaitOutput
): LocomotionGaitOutput {
  const s = speed > 0 ? speed : 0;
  out.movingRatio = clamp01(s / 4.0);
  // 0..3.3 m/s (gentle to brisk walk): pure walk animation (runBlend = 0)
  // 3.3..6.7 m/s (full stick / accelerating to sprint): smoothstep transition into full run
  out.runBlend = smoothstep01((s - 3.3) / 3.4);
  return out;
}

/**
 * Separate, relaxed walking animation with natural heel-to-toe knee bending,
 * subtle lagged arm swing, calm torso counter-twist, and full natural stride
 * even at slow NPC-matched stroll speeds.
 */
export function computeCharacterWalkPoseInPlace(
  walkPhase: number,
  movingRatio: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  // Concave stride envelope keeps slow walks (e.g. 1.65 m/s -> move ~0.41) looking full and grounded
  // instead of taking tiny stiff baby steps, while reaching 1.0 smoothly at brisk/full pace.
  const stride = Math.pow(move, 0.52);

  const s = Math.sin(walkPhase);
  const c = Math.cos(walkPhase);
  // Arms naturally trail the leg drive slightly for a fluid, unhurried pendulum feel
  const sArm = Math.sin(walkPhase - 0.24);

  const fwdLegL = Math.max(0, s);
  const backLegL = Math.max(0, -s);
  const fwdLegR = Math.max(0, -s);
  const backLegR = Math.max(0, s);

  // Smooth straight-ahead natural stride (zero sideways leg/foot flare)
  out.legLRotZ = (fwdLegL * 0.48 - backLegL * 0.40) * stride;
  out.legRRotZ = (fwdLegR * 0.48 - backLegR * 0.40) * stride;
  out.legLRotX = 0;
  out.legRRotX = 0;

  // Natural heel-to-toe knee curve: clears ground on swing-through, nearly straight at heel strike,
  // with a gentle cushioned push-off bend behind the body (stays relaxed & well under run curl).
  const stanceSoftL = Math.max(0, s) * Math.max(0, c) * 0.08;
  const stanceSoftR = Math.max(0, -s) * Math.max(0, -c) * 0.08;
  out.kneeLRotZ = -(Math.max(0, -c) * 0.46 + backLegL * 0.16 + stanceSoftL) * stride;
  out.kneeRRotZ = -(Math.max(0, c) * 0.46 + backLegR * 0.16 + stanceSoftR) * stride;
  out.kneeLRotX = 0;
  out.kneeRRotX = 0;

  // Relaxed pendulum arm swing opposing legs with gentle elbow softness
  out.armLRotZ = -sArm * 0.36 * stride;
  out.armRRotZ = sArm * 0.36 * stride;
  out.armLRotX = 0;
  out.armRRotX = 0;
  out.elbowLRotZ = (0.12 + 0.18 * Math.max(0, -sArm)) * stride;
  out.elbowRRotZ = (0.12 + 0.18 * Math.max(0, sArm)) * stride;
  out.elbowLRotY = 0;
  out.elbowRRotY = 0;

  // Smooth double-frequency weight transfer bob & calm upper-body counter-twist (zero side wobble)
  out.bodyPosY = Math.abs(s) * 0.028 * stride;
  out.bodyRotZ = -0.015 * stride;
  out.bodyRotY = s * 0.072 * stride;
  out.bodyRotX = 0;

  out.headRotZ = 0.014 * stride;
  out.headRotY = -out.bodyRotY * 0.78;
  out.headRotX = 0;

  return out;
}

/**
 * Distinct running animation matching the user's reference videos:
 * - Upright, bouncy torso with lively shoulder counter-twist and subtle side rock.
 * - Compact forward thigh drive paired with a high rear heel curl (butt-kick)
 *   tracking cleanly behind the body (minimal outward foot flare).
 * - Tightly bent arms pumping high toward the upper chest on the forward swing
 *   and flaring the elbows slightly outward on the backswing.
 *
 * CharacterRig local axes: +X forward, +Y up, +Z right (-Z left).
 */
export function computeCharacterRunCyclePoseInPlace(
  walkPhase: number,
  movingRatio: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  const s = Math.sin(walkPhase);
  const c = Math.cos(walkPhase);

  const fwdLegL = Math.max(0, s);
  const backLegL = Math.max(0, -s);
  const fwdLegR = Math.max(0, -s);
  const backLegR = Math.max(0, s);

  // Recovery pulse peaks while the leg is pulling up behind the hip (finite C1 slope at onset)
  const kickCurlL = Math.min(1.08, backLegL * (1.28 - 0.43 * backLegL) + Math.max(0, -c) * 0.25);
  const kickCurlR = Math.min(1.08, backLegR * (1.28 - 0.43 * backLegR) + Math.max(0, c) * 0.25);

  // Compact forward thigh stride + modest rear extension tracking straight forward/back
  out.legLRotZ = (fwdLegL * 0.58 - backLegL * 0.48) * move;
  out.legRRotZ = (fwdLegR * 0.58 - backLegR * 0.48) * move;
  out.legLRotX = 0;
  out.legRRotX = 0;

  // High butt-kick knee curl behind, compact bend in front
  out.kneeLRotZ = -(kickCurlL * 1.92 + fwdLegL * 0.62) * move;
  out.kneeRRotZ = -(kickCurlR * 1.92 + fwdLegR * 0.62) * move;

  // Very slight natural alignment (feet stay straight behind instead of flaring out to the sides)
  const footFlare = 0.045 * move;
  out.kneeLRotX = kickCurlL * footFlare;
  out.kneeRRotX = -kickCurlR * footFlare;

  // Arm swing opposes legs
  const fwdArmL = Math.max(0, -s);
  const backArmL = Math.max(0, s);
  const fwdArmR = Math.max(0, s);
  const backArmR = Math.max(0, -s);

  out.armLRotZ = (fwdArmL * 0.72 - backArmL * 0.90) * move;
  out.armRRotZ = (fwdArmR * 0.72 - backArmR * 0.90) * move;

  // Backswing flares elbow outward; forward swing tucks hand playfully toward chest
  out.armLRotX = (0.28 * backArmL - 0.14 * fwdArmL) * move;
  out.armRRotX = -(0.28 * backArmR - 0.14 * fwdArmR) * move;

  // Tightly bent elbows (~95–112 deg) pumping up near chest on forward swing
  const elbowBase = 1.12 * move;
  const elbowPumpAmp = 0.74 * move;
  out.elbowLRotZ = elbowBase + fwdArmL * elbowPumpAmp;
  out.elbowRRotZ = elbowBase + fwdArmR * elbowPumpAmp;

  // Forearms angle gently inward toward upper chest centerline on forward pump
  const forearmInward = 0.28 * move;
  out.elbowLRotY = -fwdArmL * forearmInward;
  out.elbowRRotY = fwdArmR * forearmInward;

  // Upright torso with springy vertical bounce, counter-twist, and subtle side rock
  const bounceCurve = Math.pow(Math.abs(s), 0.78);
  out.bodyPosY = bounceCurve * 0.125 * move;

  const doubleFreq = Math.cos(walkPhase * 2);
  out.bodyRotZ = -(0.085 + 0.02 * doubleFreq) * move;
  out.bodyRotY = s * 0.26 * move;
  out.bodyRotX = 0;

  // Stabilize head upright looking straight ahead with gentle buoyant bob
  out.headRotZ = (0.075 + 0.015 * doubleFreq) * move;
  out.headRotY = -out.bodyRotY * 0.65;
  out.headRotX = 0;

  return out;
}

export interface CharacterLocomotionHint {
  /** 0..1 push-off anticipation while holding the run button before full sprint commit. */
  anticipation01: number;
  /** 0..1 athletic forward drive during the walk->jog->run acceleration phase. */
  drive01: number;
}

const _jogScratch = createCharacterRunPoseScratch();

/**
 * Zero-GC blended locomotion pose that smoothly interpolates between the separate walk cycle
 * and the reference-video running cycle based on runBlend (0 = pure walk, 1 = full run).
 */
export function computeCharacterRunPoseInPlace(
  walkPhase: number,
  movingRatio: number,
  runBlend: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  const blend = smoothstep01(runBlend);
  if (blend === 0) {
    return computeCharacterWalkPoseInPlace(walkPhase, move, out);
  }
  if (blend === 1) {
    return computeCharacterRunCyclePoseInPlace(walkPhase, move, out);
  }

  computeCharacterWalkPoseInPlace(walkPhase, move, _walkScratch);
  computeCharacterRunCyclePoseInPlace(walkPhase, move, _runScratch);
  return lerpPose(_walkScratch, _runScratch, blend, out);
}

/**
 * Intermediate natural jog / acceleration-transition pose bridging relaxed walking
 * and the high-curl butt-kick sprint cycle:
 *  - Converging arm phase lag (0.11 rad vs 0.24 walk / 0.0 run) so arm swing never stalls flat.
 *  - Bent athletic elbows (~50-72 deg) that naturally tuck BEFORE the high rear heel curl.
 *  - Smooth knee lift and springy midfoot bounce without abrupt butt-kick pop.
 *  - Subtle progressive forward lean during acceleration drive.
 */
export function computeCharacterJogPoseInPlace(
  walkPhase: number,
  movingRatio: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  const stride = Math.pow(move, 0.72);
  const s = Math.sin(walkPhase);
  const c = Math.cos(walkPhase);
  const sArm = Math.sin(walkPhase - 0.11);

  const fwdLegL = Math.max(0, s);
  const backLegL = Math.max(0, -s);
  const fwdLegR = Math.max(0, -s);
  const backLegR = Math.max(0, s);

  // Smoothly energized straight-ahead thigh drive
  out.legLRotZ = (fwdLegL * 0.54 - backLegL * 0.45) * stride;
  out.legRRotZ = (fwdLegR * 0.54 - backLegR * 0.45) * stride;
  out.legLRotX = 0;
  out.legRRotX = 0;

  // Natural jog knee lift & rising heel recovery (sits right between walk -0.46 and sprint -1.92)
  const recoveryL = backLegL * (1.18 - 0.18 * backLegL) * 0.62 + Math.max(0, -c) * 0.34;
  const recoveryR = backLegR * (1.18 - 0.18 * backLegR) * 0.62 + Math.max(0, c) * 0.34;
  out.kneeLRotZ = -(recoveryL * 0.96 + fwdLegL * 0.30) * stride;
  out.kneeRRotZ = -(recoveryR * 0.96 + fwdLegR * 0.30) * stride;
  const subtleAlign = 0.018 * stride;
  out.kneeLRotX = recoveryL * subtleAlign;
  out.kneeRRotX = -recoveryR * subtleAlign;

  // Active pumping arms leading the high heel-curl transition
  const fwdArmL = Math.max(0, -sArm);
  const backArmL = Math.max(0, sArm);
  const fwdArmR = Math.max(0, sArm);
  const backArmR = Math.max(0, -sArm);

  out.armLRotZ = (fwdArmL * 0.56 - backArmL * 0.62) * stride;
  out.armRRotZ = (fwdArmR * 0.56 - backArmR * 0.62) * stride;
  out.armLRotX = (0.14 * backArmL - 0.06 * fwdArmL) * stride;
  out.armRRotX = -(0.14 * backArmR - 0.06 * fwdArmR) * stride;

  // Elbows tuck comfortably into ~55–78° athletic pump
  out.elbowLRotZ = (0.72 + fwdArmL * 0.46) * stride;
  out.elbowRRotZ = (0.72 + fwdArmR * 0.46) * stride;
  out.elbowLRotY = -fwdArmL * 0.14 * stride;
  out.elbowRRotY = fwdArmR * 0.14 * stride;

  // Springy midfoot bounce bridging walk bob (0.028) and sprint bounce (0.125)
  out.bodyPosY = Math.pow(Math.abs(s), 0.88) * 0.072 * stride;
  const doubleFreq = Math.cos(walkPhase * 2);
  out.bodyRotZ = -(0.062 + 0.012 * doubleFreq) * stride;
  out.bodyRotY = s * 0.165 * stride;
  out.bodyRotX = 0;

  out.headRotZ = (0.056 + 0.009 * doubleFreq) * stride;
  out.headRotY = -out.bodyRotY * 0.72;
  out.headRotX = 0;

  return out;
}

/**
 * Full player locomotion pose with realistic 3-stage walk -> jog -> run morphing,
 * push-off anticipation while holding the run button, and forward acceleration drive.
 * Falls back cleanly to `computeCharacterRunPoseInPlace` when no hint is active.
 */
export function computeCharacterLocomotionPoseInPlace(
  walkPhase: number,
  movingRatio: number,
  runBlend: number,
  hint: CharacterLocomotionHint | undefined,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  const anticipation = hint ? clamp01(hint.anticipation01) : 0;
  const drive = hint ? clamp01(hint.drive01) : 0;

  // Without active transition cues (e.g. steady NPCs), keep direct fast path
  const rawBlend = clamp01(runBlend);
  if (anticipation <= 1e-4 && drive <= 1e-4 && (rawBlend === 0 || rawBlend === 1)) {
    return computeCharacterRunPoseInPlace(walkPhase, move, rawBlend, out);
  }

  // Softly pull gait slightly forward toward jog during initial button-hold anticipation
  // so the character visibly prepares to accelerate the moment the player holds the button.
  const effectiveBlend = clamp01(rawBlend + anticipation * 0.14 * (1 - rawBlend));

  // 2-segment C1-smooth blend: walk (0) -> jog (0.44) -> full run (1.0)
  const jogPeak = 0.44;
  if (effectiveBlend <= jogPeak) {
    const t = smoothstep01(effectiveBlend / jogPeak);
    computeCharacterWalkPoseInPlace(walkPhase, move, _walkScratch);
    computeCharacterJogPoseInPlace(walkPhase, move, _jogScratch);
    lerpPose(_walkScratch, _jogScratch, t, out);
  } else {
    const t = smoothstep01((effectiveBlend - jogPeak) / (1 - jogPeak));
    computeCharacterJogPoseInPlace(walkPhase, move, _jogScratch);
    computeCharacterRunCyclePoseInPlace(walkPhase, move, _runScratch);
    lerpPose(_jogScratch, _runScratch, t, out);
  }

  // Biomechanical anticipation + drive layering:
  // - Subtle weight gather dip on initial hold push-off
  // - Forward athletic lean that peaks during acceleration and eases at cruise
  // - Gentle arm tuck & knee drive so the body visibly pushes off into the run
  if (anticipation > 1e-4 || drive > 1e-4) {
    const s = Math.sin(walkPhase);
    const fwdLegL = Math.max(0, s);
    const fwdLegR = Math.max(0, -s);
    const fwdArmL = Math.max(0, -s);
    const fwdArmR = Math.max(0, s);

    // Push-off torso lean (bodyRotZ < 0 tilts forward along +X) + counter-stabilized head
    const leanAdd = -(anticipation * 0.048 + drive * 0.068) * move;
    out.bodyRotZ += leanAdd;
    out.headRotZ -= leanAdd * 0.78;

    // Slight crouch/gather of hips when first pushing off, transitioning to athletic drive
    const gatherDip = anticipation * 0.016 * (1 - effectiveBlend) * move;
    out.bodyPosY -= gatherDip;

    // Elbows bend and drive forward slightly ahead of the leg kick
    const elbowLead = (anticipation * 0.22 + drive * 0.24) * (1 - effectiveBlend * 0.65) * move;
    out.elbowLRotZ += elbowLead * (0.7 + 0.3 * fwdArmL);
    out.elbowRRotZ += elbowLead * (0.7 + 0.3 * fwdArmR);

    // Subtle extra swing amplitude during the push-off strides
    const driveLegPush = drive * 0.08 * (1 - effectiveBlend * 0.55) * move;
    out.legLRotZ += fwdLegL * driveLegPush;
    out.legRRotZ += fwdLegR * driveLegPush;
    out.kneeLRotZ -= fwdLegL * driveLegPush * 1.1;
    out.kneeRRotZ -= fwdLegR * driveLegPush * 1.1;
  }

  return out;
}
