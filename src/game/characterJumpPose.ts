import type { CharacterRunPoseOutput } from './characterRunPose';
import { clamp } from './mathUtils';

export interface CharacterJumpPoseInput {
  /** Current vertical velocity in m/s (+ ascending, - descending) */
  verticalVel: number;
  /** Current elevation above ground in meters */
  verticalY: number;
  /** Current horizontal speed in m/s */
  speed: number;
  /** Which leg leads the leap (-1 = left leg leads, +1 = right leg leads) */
  leadSide: 1 | -1;
  /** 1 right at touchdown decaying smoothly to 0 as knees finish absorbing impact */
  landRecover01: number;
  /** Normalized landing impact severity (0..1) from actual touchdown downward speed */
  landImpact: number;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Pure physics-state-driven forward jump & landing absorption pose matching the user's video:
 * - Takeoff (ascending): strong forward lean, staggered split-stride leap (lead leg drives
 *   forward with modest knee bend, trail leg extends straight back), and both arms reach
 *   energetically forward with bent elbows.
 * - Apex -> Descent: torso eases slightly upright while the trailing leg sweeps forward under
 *   the hips and bends compactly, and arms pull back slightly near the chest for balance.
 * - Landing recovery: real impact-scaled knee crouch/dip absorbing downward momentum with
 *   bent arms tucked close to the chest before smoothly recovering into standing/running.
 *
 * CharacterRig local axes: +X forward, +Y up, +Z right (-Z left).
 */
export function computeCharacterJumpPoseInPlace(
  input: CharacterJumpPoseInput,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const spdFactor = clamp(input.speed / 7.5, 0.35, 1.15);
  const landCrouch =
    input.landRecover01 > 0
      ? Math.pow(clamp(input.landRecover01, 0, 1), 0.65) * clamp(input.landImpact, 0.15, 1.0)
      : 0;

  // Map vertical velocity directly into physical flight stage:
  // u = 0 (strong ascent / launch), 0.5 (apex), 1.0 (descent)
  const u = smoothstep01((5.8 - input.verticalVel) / 11.6);

  // Two smooth bell/ramp weights across ascent (a), apex (m), and descent (d)
  const launchW = 1 - smoothstep01(u / 0.58);
  const descentW = smoothstep01((u - 0.38) / 0.58);
  const apexW = Math.max(0, 1 - launchW - descentW);

  // Split-stride leap angles for lead & trail legs
  const leadLegZ =
    (launchW * (0.56 + 0.10 * spdFactor) +
      apexW * 0.44 +
      descentW * 0.30);
  const leadKneeZ =
    -(launchW * 0.38 + apexW * 0.68 + descentW * 0.44);

  const trailLegZ =
    launchW * -(0.54 + 0.14 * spdFactor) +
    apexW * -0.18 +
    descentW * 0.14;
  const trailKneeZ =
    -(launchW * 0.18 + apexW * 0.72 + descentW * 0.38);

  // Both arms drive energetically forward at launch with bent elbows, then tuck closer on descent
  const leadArmZ =
    launchW * (0.98 + 0.18 * spdFactor) +
    apexW * 0.58 +
    descentW * 0.30;
  const trailArmZ =
    launchW * (0.82 + 0.16 * spdFactor) +
    apexW * 0.46 +
    descentW * 0.22;

  const leadElbowZ = launchW * 1.44 + apexW * 1.24 + descentW * 1.46;
  const trailElbowZ = launchW * 1.36 + apexW * 1.18 + descentW * 1.42;

  // Dynamic torso pitch driven by forward speed and vertical phase (upright head stabilizes gaze)
  const airBodyRotZ = -(launchW * (0.24 + 0.08 * spdFactor) + apexW * 0.20 + descentW * 0.13);
  const airHeadRotZ = -airBodyRotZ * 0.78;
  const airBodyPosY = 0;

  // Subtle counter-twist matching staggered lead leg (zero side-to-side wobble!)
  const airBodyRotY = input.leadSide * (launchW * 0.12 + apexW * 0.06);
  const airHeadRotY = -airBodyRotY * 0.65;

  // Assign lead/trail symmetrically (left leg leads when leadSide === -1, right when +1)
  const rightLeads = input.leadSide > 0;
  const airLegLZ = rightLeads ? trailLegZ : leadLegZ;
  const airLegRZ = rightLeads ? leadLegZ : trailLegZ;
  const airKneeLZ = rightLeads ? trailKneeZ : leadKneeZ;
  const airKneeRZ = rightLeads ? leadKneeZ : trailKneeZ;

  // Arms stay cleanly aligned forward (slight inward forearm bend toward chest, no sideways flail)
  const airArmLZ = rightLeads ? leadArmZ : trailArmZ;
  const airArmRZ = rightLeads ? trailArmZ : leadArmZ;
  const airElbowLZ = rightLeads ? leadElbowZ : trailElbowZ;
  const airElbowRZ = rightLeads ? trailElbowZ : leadElbowZ;
  const airForearmIn = launchW * 0.16 + descentW * 0.12;

  if (landCrouch <= 0.001) {
    out.bodyPosY = airBodyPosY;
    out.bodyRotX = 0;
    out.bodyRotY = airBodyRotY;
    out.bodyRotZ = airBodyRotZ;
    out.headRotX = 0;
    out.headRotY = airHeadRotY;
    out.headRotZ = airHeadRotZ;
    out.legLRotX = 0;
    out.legLRotZ = airLegLZ;
    out.legRRotX = 0;
    out.legRRotZ = airLegRZ;
    out.kneeLRotX = 0;
    out.kneeLRotZ = airKneeLZ;
    out.kneeRRotX = 0;
    out.kneeRRotZ = airKneeRZ;
    out.armLRotX = 0;
    out.armLRotZ = airArmLZ;
    out.armRRotX = 0;
    out.armRRotZ = airArmRZ;
    out.elbowLRotY = -airForearmIn;
    out.elbowLRotZ = airElbowLZ;
    out.elbowRRotY = airForearmIn;
    out.elbowRRotZ = airElbowRZ;
    return out;
  }

  // Landing absorption crouch (grounded): knees bend under body, torso dips forward & down
  out.bodyPosY = -0.15 * landCrouch;
  out.bodyRotX = 0;
  out.bodyRotY = input.leadSide * 0.04 * landCrouch;
  out.bodyRotZ = -0.18 * landCrouch;
  out.headRotX = 0;
  out.headRotY = -out.bodyRotY * 0.65;
  out.headRotZ = 0.14 * landCrouch;

  out.legLRotX = 0;
  out.legRRotX = 0;
  out.legLRotZ = (rightLeads ? 0.22 : 0.34) * landCrouch;
  out.legRRotZ = (rightLeads ? 0.34 : 0.22) * landCrouch;
  out.kneeLRotX = 0;
  out.kneeRRotX = 0;
  out.kneeLRotZ = -0.82 * landCrouch;
  out.kneeRRotZ = -0.76 * landCrouch;

  out.armLRotX = 0;
  out.armRRotX = 0;
  out.armLRotZ = 0.28 * landCrouch;
  out.armRRotZ = 0.24 * landCrouch;
  out.elbowLRotY = -0.18 * landCrouch;
  out.elbowRRotY = 0.18 * landCrouch;
  out.elbowLRotZ = 1.44 * landCrouch;
  out.elbowRRotZ = 1.40 * landCrouch;

  return out;
}
