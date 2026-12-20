import type { PoliceArrestPhase } from './policeArrest';
import type { CharacterRunPoseOutput } from './characterRunPose';
import type { VehicleKind } from './types';
import { clamp } from './mathUtils';

export interface CharacterArrestPoseOutput extends CharacterRunPoseOutput {
  /** Forward (+X) / backward (-X) lunge or recoil hip offset in meters */
  bodyPosX: number;
  /** Shoulder yaw (local Y axis, order 'YXZ') so arms reach cleanly outward left/right */
  armLRotY: number;
  armRRotY: number;
}

export interface TwoBoneArmIkOutput {
  armRotX: number;
  armRotY: number;
  armRotZ: number;
  elbowRotY: number;
  elbowRotZ: number;
}

/** Hip pivot height inside bodyPivot (matches CharacterRig makeLeg position.y) */
export const RIG_HIP_LOCAL_Y = 0.62;
/** Shoulder pivot height inside bodyPivot (matches CharacterRig makeArm position.y) */
export const RIG_SHOULDER_LOCAL_Y = 1.18;
/** Shoulder lateral offset inside bodyPivot (L = -0.29, R = +0.29) */
export const RIG_SHOULDER_LOCAL_Z = 0.29;
/** Upper arm length from shoulder pivot to elbow pivot (m) */
export const RIG_UPPER_ARM_LEN = 0.24;
/** Forearm length from elbow pivot to hand center (m) */
export const RIG_LOWER_ARM_LEN = 0.24;

export function createCharacterArrestPoseScratch(): CharacterArrestPoseOutput {
  return {
    bodyPosX: 0,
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
    armLRotY: 0,
    armLRotZ: 0,
    armRRotX: 0,
    armRRotY: 0,
    armRRotZ: 0,
    elbowLRotY: 0,
    elbowLRotZ: 0,
    elbowRRotY: 0,
    elbowRRotZ: 0,
  };
}

export function createTwoBoneArmIkScratch(): TwoBoneArmIkOutput {
  return {
    armRotX: 0,
    armRotY: 0,
    armRotZ: 0,
    elbowRotY: 0,
    elbowRotZ: 0,
  };
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Exact bodyPivot.position.y compensation so the seated player's pelvis/hips
 * remain locked at the EXACT same height as normal driving, regardless of
 * torso pitch/roll/yaw during vehicle_pullout arrest animations.
 */
export function computeSeatedBodyPosY(
  bodyRotX: number,
  bodyRotY: number,
  bodyRotZ: number,
  vehicleKind?: VehicleKind
): number {
  const isMoto = vehicleKind === 'moto';
  const baseBodyPosY = isMoto ? -0.56 : -0.62;
  const baseRotZ = isMoto ? -0.26 : 0.06;
  const drivePelvisY = baseBodyPosY + RIG_HIP_LOCAL_Y * Math.cos(baseRotZ);
  // Three.js default Euler 'XYZ' (R = Rx * Ry * Rz) applied to (0, RIG_HIP_LOCAL_Y, 0)
  const hipY =
    RIG_HIP_LOCAL_Y *
    (Math.cos(bodyRotX) * Math.cos(bodyRotZ) -
      Math.sin(bodyRotX) * Math.sin(bodyRotY) * Math.sin(bodyRotZ));
  return drivePelvisY - hipY;
}

/**
 * Returns the subtle lateral slide (local -Z toward the left driver doorway)
 * applied to playerRig.root inside driverSeatAnchor during vehicle pullout QTE.
 * Vertical Y offset is strictly zero so the player NEVER sinks into the seat.
 */
export function computeVehiclePulloutSeatOffsetZ(
  phase: PoliceArrestPhase,
  phase01: number,
  qteProgress = 0,
  vehicleKind?: VehicleKind
): number {
  const t = clamp(phase01, 0, 1);
  const qte = clamp(qteProgress, 0, 1);
  const maxSlide = vehicleKind === 'moto' ? 0.08 : vehicleKind === 'chiva' ? 0.14 : 0.16;

  if (phase === 'open_door') {
    return 0;
  }
  if (phase === 'pull_out') {
    const tug = 0.5 + 0.5 * Math.sin(t * Math.PI * 3.5);
    const pullAmt = clamp(0.32 + 0.48 * tug - 0.36 * qte, 0.08, 1);
    return -maxSlide * pullAmt;
  }
  if (phase === 'shove_escape') {
    let leanOut = 0;
    if (t < 0.22) {
      leanOut = (1 - t / 0.22) * 0.25;
    } else if (t < 0.50) {
      const u = (t - 0.22) / 0.28;
      leanOut = 0.25 + 0.75 * Math.sin(u * Math.PI * 0.5);
    } else {
      const u = (t - 0.50) / 0.50;
      leanOut = 1 - smoothstep01(u);
    }
    return -maxSlide * 0.85 * leanOut;
  }
  return 0;
}

/**
 * Pure zero-GC analytical 2-bone arm IK solver in `bodyPivot` local coordinates.
 * Matches CharacterRig's arm Euler order `'YXZ'` with rest direction `(0, -1, 0)`
 * and positive `elbow.rotation.z` bending the forearm toward `+X` (natural hinge).
 */
export function solveTwoBoneArmIkInPlace(
  shoulderX: number,
  shoulderY: number,
  shoulderZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  upperLen: number,
  lowerLen: number,
  out: TwoBoneArmIkOutput
): TwoBoneArmIkOutput {
  const dx = targetX - shoulderX;
  const dy = targetY - shoulderY;
  const dz = targetZ - shoulderZ;
  const rawDist = Math.hypot(dx, dy, dz);

  if (!Number.isFinite(rawDist) || rawDist < 1e-4) {
    out.armRotX = 0;
    out.armRotY = 0;
    out.armRotZ = 1.1;
    out.elbowRotY = 0;
    out.elbowRotZ = 1.1;
    return out;
  }

  const maxReach = Math.max(0.15, upperLen + lowerLen - 0.002);
  const minReach = Math.max(0.06, Math.abs(upperLen - lowerLen) + 0.04);
  const dist = clamp(rawDist, minReach, maxReach);

  const ux = dx / rawDist;
  const uy = dy / rawDist;
  const uz = dz / rawDist;

  // Law of cosines inside the arm plane
  const cosElbowInterior = clamp(
    (upperLen * upperLen + lowerLen * lowerLen - dist * dist) / (2 * upperLen * lowerLen),
    -1,
    1
  );
  const elbowBend = Math.PI - Math.acos(cosElbowInterior); // >= 0 bends forearm forward/up

  const cosShoulderOffset = clamp(
    (upperLen * upperLen + dist * dist - lowerLen * lowerLen) / (2 * upperLen * dist),
    -1,
    1
  );
  const shoulderOffset = Math.acos(cosShoulderOffset);

  const horiz = Math.hypot(ux, uz);
  // Pitch measured from straight down (0,-1,0) toward +X (0..PI)
  const pitchFromDown = Math.atan2(horiz, -uy);
  // Yaw in bodyPivot YXZ: Ry(yaw) rotates +X toward (cos(yaw), 0, -sin(yaw))
  const armYaw = horiz > 1e-4 ? Math.atan2(-uz, ux) : 0;

  out.armRotX = 0;
  out.armRotY = armYaw;
  // Tilting upper arm back by -shoulderOffset drops elbow naturally BELOW shoulder->hand line
  out.armRotZ = pitchFromDown - shoulderOffset;
  out.elbowRotY = 0;
  out.elbowRotZ = elbowBend;
  return out;
}

function zeroOut(out: CharacterArrestPoseOutput): void {
  out.bodyPosX = 0;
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
  out.armLRotY = 0;
  out.armLRotZ = 0;
  out.armRRotX = 0;
  out.armRRotY = 0;
  out.armRRotZ = 0;
  out.elbowLRotY = 0;
  out.elbowLRotZ = 0;
  out.elbowRRotY = 0;
  out.elbowRRotZ = 0;
}

/**
 * Pure zero-GC face-to-face on-foot arrest choreography matching the user's reference video:
 * - `approach_grab` (0:00-0:02): Officer lunges forward reaching for shoulders; player braces
 *   in a low split stance with both bent arms raised up in front of the chest.
 * - `subdue` (0:02-0:03): Face-to-face clinch struggle. Player leans forward in a wide, low
 *   braced stance gripping/pushing against the officer's forearms (pulses stronger as QTE fills);
 *   officer leans slightly in holding the player's shoulders. Zero side-to-side torso wobble.
 * - `shove_escape` (0:03-0:05, QTE win):
 *     Beat 1 (0..0.24): Coil/wind-up drawing bent elbows tight to chest.
 *     Beat 2 (0.24..0.52, contact ~0.27): Explosive forward lunge with BOTH arms thrusting
 *       straight forward into the officer's chest; officer snaps backward leaning far back
 *       with BOTH arms flung wide sideways in recoil.
 *     Beat 3 (0.52..1.0): Player smoothly drops arms back to sides into an upright ready stance.
 * - `handcuff` (QTE loss): Smooth kneel/lean forward with wrists cuffed behind lower back.
 *
 * CharacterRig local axes: +X forward, +Y up, +Z right (-Z left).
 * - bodyPivot.rotation.z < 0 leans FORWARD (+X); > 0 leans BACKWARD (-X).
 * - legL/R.rotation.z > 0 swings FORWARD (+X); kneeL/R.rotation.z < 0 bends knee BACK.
 * - armL/R.rotation.z > 0 swings FORWARD (+X); elbowL/R.rotation.z > 0 bends forearm UP/FORWARD.
 * - armL.rotation.x < 0 flares LEFT arm outward (-Z); armR.rotation.x > 0 flares RIGHT arm outward (+Z).
 */
export function computeFootArrestPoseInPlace(
  role: 'player' | 'officer',
  phase: PoliceArrestPhase,
  phase01: number,
  out: CharacterArrestPoseOutput,
  qteProgress = 0
): CharacterArrestPoseOutput {
  const t = clamp(phase01, 0, 1);
  const ease = smoothstep01(t);
  const qte = clamp(qteProgress, 0, 1);
  zeroOut(out);

  if (role === 'officer') {
    if (phase === 'approach_grab') {
      // Officer steps forward lunging toward player's shoulders with both arms reaching out
      const step = Math.sin(t * Math.PI);
      out.bodyPosX = 0.08 * ease;
      out.bodyPosY = -0.05 * ease - 0.03 * step;
      out.bodyRotZ = -0.20 * ease; // leans FORWARD
      out.headRotZ = 0.14 * ease;
      out.legLRotZ = 0.34 * ease;
      out.legRRotZ = -0.28 * ease;
      out.kneeLRotZ = -0.28 * ease;
      out.kneeRRotZ = -0.14 * ease;
      out.armLRotX = -0.08 * ease;
      out.armRRotX = 0.08 * ease;
      out.armLRotZ = 1.24 * ease;
      out.armRRotZ = 1.20 * ease;
      out.elbowLRotY = -0.14 * ease;
      out.elbowRRotY = 0.14 * ease;
      out.elbowLRotZ = 0.36 * ease;
      out.elbowRRotZ = 0.38 * ease;
      return out;
    }

    if (phase === 'subdue') {
      // Face-to-face clinch holding player's shoulders/forearms; rocks back slightly as QTE rises
      const wrestle = Math.sin(t * Math.PI * 5.0);
      const pushBack = qte * 0.55 + Math.max(0, wrestle) * 0.14;
      out.bodyPosX = -0.04 * pushBack;
      out.bodyPosY = -0.08 - 0.03 * Math.abs(wrestle);
      out.bodyRotY = 0.05 * wrestle;
      out.bodyRotZ = -0.20 + 0.14 * pushBack; // pushed slightly more upright as player overpowers
      out.headRotZ = -out.bodyRotZ * 0.72;
      out.legLRotZ = 0.32 + 0.08 * pushBack;
      out.legRRotZ = -0.34 - 0.06 * pushBack;
      out.kneeLRotZ = -0.34;
      out.kneeRRotZ = -0.24;
      out.armLRotX = -0.12;
      out.armRRotX = 0.12;
      out.armLRotZ = 1.24 - 0.08 * pushBack + 0.06 * wrestle;
      out.armRRotZ = 1.20 - 0.08 * pushBack - 0.06 * wrestle;
      out.elbowLRotY = -0.16;
      out.elbowRRotY = 0.16;
      out.elbowLRotZ = 0.42 + 0.18 * pushBack;
      out.elbowRRotZ = 0.44 + 0.18 * pushBack;
      return out;
    }

    if (phase === 'shove_escape') {
      // Matches video 0:04-0:05: braces during wind-up, then blasts BACKWARD with arms flung WIDE
      const brace = t < 0.25 ? Math.sin((t / 0.25) * Math.PI) : 0;
      const contact = t < 0.24 ? 0 : clamp((t - 0.24) / 0.42, 0, 1);
      const recoil = contact * (2 - contact);

      out.bodyPosX = 0.04 * brace - 0.16 * recoil;
      out.bodyPosY = -0.06 * brace - 0.04 * recoil;
      out.bodyRotY = -0.22 * recoil;
      out.bodyRotZ = -0.12 * brace + 0.58 * recoil; // snaps BACKWARD (+Z)
      out.headRotY = 0.14 * recoil;
      out.headRotZ = 0.10 * brace - 0.36 * recoil; // head snaps back
      out.legLRotZ = 0.28 * brace + 0.46 * recoil; // feet stumble back/wide catching balance
      out.legRRotZ = -0.26 * brace - 0.36 * recoil;
      out.kneeLRotZ = -0.28 * brace - 0.48 * recoil;
      out.kneeRRotZ = -0.18 * brace - 0.32 * recoil;
      // Both arms flung wide outward sideways in startled recoil
      out.armLRotX = -0.10 * brace - 1.08 * recoil;
      out.armRRotX = 0.10 * brace + 1.08 * recoil;
      out.armLRotZ = 1.05 * brace + 0.72 * recoil;
      out.armRRotZ = 1.02 * brace + 0.68 * recoil;
      out.elbowLRotZ = 0.48 * brace + 0.28 * recoil;
      out.elbowRRotZ = 0.48 * brace + 0.28 * recoil;
      return out;
    }

    // 'handcuff': leans forward over kneeling suspect's lower back to cinch cuffs
    const cinch = Math.sin(t * Math.PI * 3.0) * 0.12;
    const lockDip = t > 0.32 && t < 0.72 ? Math.sin(((t - 0.32) / 0.4) * Math.PI) : 0;
    out.bodyPosY = -0.20 - 0.05 * lockDip;
    out.bodyRotY = 0.06 * cinch;
    out.bodyRotZ = -0.34 - 0.06 * lockDip; // leans FORWARD over suspect
    out.headRotZ = 0.26;
    out.legLRotZ = 0.44;
    out.legRRotZ = -0.40;
    out.kneeLRotZ = -0.54;
    out.kneeRRotZ = -0.42;
    out.armLRotX = -0.14;
    out.armRRotX = 0.14;
    out.armLRotZ = 1.12 + cinch;
    out.armRRotZ = 1.12 - cinch;
    out.elbowLRotY = -0.18;
    out.elbowRRotY = 0.18;
    out.elbowLRotZ = 0.44 + 0.24 * lockDip;
    out.elbowRRotZ = 0.44 + 0.24 * lockDip;
    return out;
  }

  // --- PLAYER POSES (on-foot face-to-face) ---
  if (phase === 'approach_grab') {
    // Video 0:01: snaps into low wide defensive brace, bent arms rising in front of chest
    out.bodyPosX = -0.04 * ease;
    out.bodyPosY = -0.10 * ease;
    out.bodyRotZ = -0.22 * ease; // leans forward bracing
    out.headRotZ = 0.18 * ease;
    out.legLRotZ = 0.28 * ease;
    out.legRRotZ = -0.24 * ease;
    out.kneeLRotZ = -0.34 * ease;
    out.kneeRRotZ = -0.26 * ease;
    out.armLRotX = -0.08 * ease;
    out.armRRotX = 0.08 * ease;
    out.armLRotZ = 0.92 * ease;
    out.armRRotZ = 0.96 * ease;
    out.elbowLRotY = -0.20 * ease;
    out.elbowRRotY = 0.20 * ease;
    out.elbowLRotZ = 1.18 * ease;
    out.elbowRRotZ = 1.16 * ease;
    return out;
  }

  if (phase === 'subdue') {
    // Video 0:02-0:03: iconic low wide forward-braced grapple holding/pushing officer's forearms!
    const pulse = Math.sin(t * Math.PI * 5.2);
    const surge = qte * 0.65 + Math.max(0, pulse) * 0.16;
    out.bodyPosX = 0.04 * surge - 0.03;
    out.bodyPosY = -0.16 + 0.03 * surge;
    out.bodyRotY = 0.05 * pulse;
    out.bodyRotZ = -0.34 - 0.08 * surge; // strong athletic forward lean
    out.headRotZ = 0.26 + 0.06 * surge; // gaze locked up on officer
    out.legLRotZ = 0.36 + 0.06 * surge;
    out.legRRotZ = -0.34 - 0.06 * surge;
    out.kneeLRotZ = -0.58 + 0.10 * surge;
    out.kneeRRotZ = -0.44 + 0.08 * surge;
    out.armLRotX = -0.10;
    out.armRRotX = 0.10;
    out.armLRotZ = 1.08 + 0.20 * surge + 0.05 * pulse;
    out.armRRotZ = 1.10 + 0.20 * surge - 0.05 * pulse;
    out.elbowLRotY = -0.18;
    out.elbowRRotY = 0.18;
    out.elbowLRotZ = 0.94 - 0.28 * surge;
    out.elbowRRotZ = 0.92 - 0.28 * surge;
    return out;
  }

  if (phase === 'shove_escape') {
    // Video 0:03-0:05: 3-beat explosive two-handed shove lunge -> clean upright recovery!
    let windup = 0;
    let push = 0;
    if (t < 0.22) {
      windup = Math.sin((t / 0.22) * Math.PI * 0.5);
    } else if (t < 0.50) {
      const u = (t - 0.22) / 0.28;
      windup = 1 - u;
      push = Math.sin(u * Math.PI * 0.5);
    } else {
      const u = (t - 0.50) / 0.50;
      push = 1 - smoothstep01(u);
    }

    // Beat 1: coiled back low; Beat 2: explosive lunge forward; Beat 3: smooth stand back upright
    out.bodyPosX = -0.06 * windup + 0.17 * push;
    out.bodyPosY = -0.15 * windup - 0.09 * push;
    out.bodyRotY = 0.04 * push;
    out.bodyRotZ = -0.26 * windup - 0.44 * push; // decisive FORWARD lean into the shove
    out.headRotZ = 0.20 * windup + 0.30 * push; // eyes stay locked ahead on officer
    // Staggered athletic lunge: left foot drives forward, right foot extends back pushing ground
    out.legLRotZ = 0.24 * windup + 0.52 * push;
    out.legRRotZ = -0.22 * windup - 0.50 * push;
    out.kneeLRotZ = -0.46 * windup - 0.44 * push;
    out.kneeRRotZ = -0.34 * windup - 0.10 * push;
    // Arms coil bent tight to chest on windup, then BOTH blast straight forward on shove!
    out.armLRotX = -0.06 * windup - 0.04 * push;
    out.armRRotX = 0.06 * windup + 0.04 * push;
    out.armLRotZ = 0.62 * windup + 1.62 * push;
    out.armRRotZ = 0.64 * windup + 1.62 * push;
    out.elbowLRotY = -0.16 * windup;
    out.elbowRRotY = 0.16 * windup;
    out.elbowLRotZ = 1.48 * windup + 0.08 * push;
    out.elbowRRotZ = 1.46 * windup + 0.08 * push;
    return out;
  }

  // 'handcuff': smooth kneeling surrender leaning slightly forward, wrists cuffed behind back
  const kneel = 0.55 + 0.45 * ease;
  const pullBack = clamp(t * 2.2, 0, 1);
  out.bodyPosY = -0.36 * kneel;
  out.bodyRotZ = -0.24 * kneel; // slumps FORWARD submissively
  out.headRotZ = 0.18 * kneel;
  out.legLRotZ = 0.62 * kneel;
  out.legRRotZ = 0.54 * kneel;
  out.kneeLRotZ = -1.46 * kneel;
  out.kneeRRotZ = -1.42 * kneel;
  out.armLRotX = -0.24 * pullBack;
  out.armRRotX = 0.24 * pullBack;
  out.armLRotZ = -0.78 * pullBack;
  out.armRRotZ = -0.78 * pullBack;
  out.elbowLRotY = 0.20 * pullBack;
  out.elbowRRotY = -0.20 * pullBack;
  out.elbowLRotZ = 0.84 * pullBack;
  out.elbowRRotZ = 0.84 * pullBack;
  return out;
}

/**
 * Pure zero-GC vehicle pullout arrest choreography matching the user's reference video:
 * - `open_door` (0:00-0:01): Driver starts seated with hands on the steering wheel and twists
 *   left toward the opened door defensively as the officer bends forward reaching inside.
 * - `pull_out` (0:01-0:02): Struggle across the driver sill — officer plants wide and tugs
 *   forward/down; driver steps left foot low toward the sill while bracing bent arms against
 *   the grip (surges harder as QTE progress climbs).
 * - `shove_escape` (0:02-0:03, QTE win):
 *     Beat 1 (0..0.22): Driver coils low inside seat drawing left elbow tight to chest.
 *     Beat 2 (0.22..0.52, contact ~0.26): Driver snaps left out the doorway driving left arm/elbow
 *       straight into the officer's chest while right arm braces the wheel and right leg stays seated;
 *       officer snaps straight backward with BOTH arms flung wide sideways.
 *     Beat 3 (0.52..1.0): Driver pulls cleanly upright back into seat, hands returning to wheel.
 * - `handcuff` (QTE loss): Reuses the fixed forward-leaning rear handcuff surrender pose.
 *
 * CharacterRig local axes (seated in driverSeatAnchor): +X windshield, +Y up, +Z right, -Z left door.
 */
export function computeVehicleArrestPoseInPlace(
  role: 'player' | 'officer',
  phase: PoliceArrestPhase,
  phase01: number,
  out: CharacterArrestPoseOutput,
  qteProgress = 0,
  vehicleKind?: VehicleKind
): CharacterArrestPoseOutput {
  const t = clamp(phase01, 0, 1);
  const ease = smoothstep01(t);
  const qte = clamp(qteProgress, 0, 1);
  zeroOut(out);

  if (phase === 'handcuff' || phase === 'approach_grab' || phase === 'subdue') {
    return computeFootArrestPoseInPlace(role, phase, t, out, qte);
  }

  if (role === 'officer') {
    if (phase === 'open_door') {
      // Officer steps tight against the open doorway and bends forward reaching toward driver
      out.bodyPosX = 0.08 * ease;
      out.bodyPosY = -0.10 * ease;
      out.bodyRotY = -0.06 * ease;
      out.bodyRotZ = -0.32 * ease; // leans FORWARD right into open doorway
      out.headRotY = 0.04 * ease;
      out.headRotZ = 0.22 * ease;
      out.legLRotZ = 0.30 * ease;
      out.legRRotZ = -0.24 * ease;
      out.kneeLRotZ = -0.30 * ease;
      out.kneeRRotZ = -0.16 * ease;
      out.armLRotX = 0;
      out.armRRotX = 0;
      out.armLRotY = -0.12 * ease;
      out.armRRotY = 0.12 * ease;
      out.armLRotZ = 1.24 * ease;
      out.armRRotZ = 1.28 * ease;
      out.elbowLRotY = 0;
      out.elbowRRotY = 0;
      out.elbowLRotZ = 0.42 * ease;
      out.elbowRRotZ = 0.44 * ease;
      return out;
    }

    if (phase === 'pull_out') {
      // Officer plants wide right beside doorway and tugs firmly backward while driver resists
      const tug = Math.sin(t * Math.PI * 3.5);
      const pull = 0.5 + 0.5 * tug;
      const resist = qte * 0.55;
      out.bodyPosX = 0.06 - 0.10 * pull + 0.03 * resist;
      out.bodyPosY = -0.12 - 0.05 * pull;
      out.bodyRotY = -0.06 + 0.05 * tug;
      // Leans forward reaching in; rocks more upright/backward when pulling hard
      out.bodyRotZ = -0.34 + 0.22 * pull + 0.08 * resist;
      out.headRotY = 0.06;
      out.headRotZ = 0.20 - 0.10 * pull;
      out.legLRotZ = 0.40;
      out.legRRotZ = -0.38;
      out.kneeLRotZ = -0.38;
      out.kneeRRotZ = -0.26;
      out.armLRotX = 0;
      out.armRRotX = 0;
      out.armLRotY = -0.10;
      out.armRRotY = 0.10;
      out.armLRotZ = 1.28 - 0.10 * pull + 0.05 * tug;
      out.armRRotZ = 1.24 - 0.10 * pull - 0.05 * tug;
      out.elbowLRotY = 0;
      out.elbowRRotY = 0;
      out.elbowLRotZ = 0.42 + 0.28 * pull + 0.12 * resist;
      out.elbowRRotZ = 0.44 + 0.26 * pull + 0.12 * resist;
      return out;
    }

    // 'shove_escape': braces closely during wind-up, then snaps BACKWARD with arms flung WIDE outward
    const brace = t < 0.24 ? Math.sin((t / 0.24) * Math.PI) : 0;
    const contact = t < 0.23 ? 0 : clamp((t - 0.23) / 0.40, 0, 1);
    const recoil = contact * (2 - contact);
    out.bodyPosX = 0.06 * brace - 0.18 * recoil;
    out.bodyPosY = -0.08 * brace - 0.04 * recoil;
    out.bodyRotY = -0.16 * recoil;
    out.bodyRotZ = -0.18 * brace + 0.60 * recoil; // snaps BACKWARD (+Z)
    out.headRotY = 0.12 * recoil;
    out.headRotZ = 0.12 * brace - 0.36 * recoil;
    out.legLRotZ = 0.28 * brace + 0.46 * recoil;
    out.legRRotZ = -0.26 * brace - 0.36 * recoil;
    out.kneeLRotZ = -0.28 * brace - 0.48 * recoil;
    out.kneeRRotZ = -0.18 * brace - 0.32 * recoil;
    // Correct outward YXZ yaw so arms truly fling wide sideways (left arm -Z, right arm +Z)
    out.armLRotX = 0;
    out.armRRotX = 0;
    out.armLRotY = 0.96 * recoil;
    out.armRRotY = -0.96 * recoil;
    out.armLRotZ = 1.12 * brace + 1.05 * recoil;
    out.armRRotZ = 1.10 * brace + 1.02 * recoil;
    out.elbowLRotZ = 0.46 * brace + 0.22 * recoil;
    out.elbowRRotZ = 0.46 * brace + 0.22 * recoil;
    return out;
  }

  // --- SEATED PLAYER POSES (parented inside driverSeatAnchor at exact driving height!) ---
  const isMoto = vehicleKind === 'moto';
  const baseLegZ = isMoto ? 0.68 : 1.24;
  const baseKneeZ = isMoto ? -0.78 : -1.24;

  if (phase === 'open_door') {
    // Seated at exact driving height, twists left toward the opened doorway
    out.bodyRotX = 0.04 * ease;
    out.bodyRotY = 0.52 * ease; // twists torso LEFT (-Z) toward officer
    out.bodyRotZ = -0.06 * ease + (isMoto ? -0.18 * (1 - ease) : 0.06 * (1 - ease));
    out.bodyPosY = computeSeatedBodyPosY(out.bodyRotX, out.bodyRotY, out.bodyRotZ, vehicleKind);
    out.headRotY = 0.44 * ease;
    out.headRotZ = 0.05 * ease;
    out.legLRotZ = baseLegZ;
    out.legRRotZ = baseLegZ;
    out.kneeLRotZ = baseKneeZ;
    out.kneeRRotZ = baseKneeZ;
    out.armLRotX = 0;
    out.armRRotX = 0;
    out.armLRotY = 0.34 * ease; // swings left arm out toward door/officer (-Z)
    out.armRRotY = -0.08 * ease;
    out.armLRotZ = 1.08 - 0.04 * ease;
    out.armRRotZ = 1.08 - 0.10 * ease;
    out.elbowLRotY = 0;
    out.elbowRRotY = 0;
    out.elbowLRotZ = 0.32 + 0.56 * ease;
    out.elbowRRotZ = 0.30 + 0.14 * ease;
    return out;
  }

  if (phase === 'pull_out') {
    // Remains SEATED at EXACT driving height (ZERO sinking into seat!).
    // Torso rocks sideways toward the open door as the officer tugs, pulling back on QTE mash.
    const fight = Math.sin(t * Math.PI * 5.0);
    const tugWave = 0.5 + 0.5 * Math.sin(t * Math.PI * 3.5);
    const resist = qte * 0.65 + Math.max(0, fight) * 0.12;
    out.bodyPosX = 0.02 * resist;
    // Slight lean LEFT (-Z) toward officer during tug, straightening up as QTE climbs
    out.bodyRotX = -0.14 * tugWave + 0.06 * resist;
    out.bodyRotY = 0.68 + 0.12 * resist + 0.08 * fight; // twisted facing officer in doorway
    out.bodyRotZ = -0.16 - 0.10 * resist;
    out.bodyPosY = computeSeatedBodyPosY(out.bodyRotX, out.bodyRotY, out.bodyRotZ, vehicleKind);
    out.headRotY = 0.34 - 0.06 * fight;
    out.headRotZ = 0.14 + 0.06 * resist;
    // Stay cleanly seated with left knee angled slightly outward toward doorway sill
    out.legLRotX = 0.14;
    out.legRRotX = 0;
    out.legLRotZ = baseLegZ - 0.10 * tugWave;
    out.legRRotZ = baseLegZ;
    out.kneeLRotZ = baseKneeZ + 0.12 * tugWave;
    out.kneeRRotZ = baseKneeZ;
    // Left arm braces/pushes outward straight toward officer (-Z); right hand holds wheel/frame
    out.armLRotX = 0;
    out.armRRotX = 0;
    out.armLRotY = 0.48 + 0.16 * resist;
    out.armRRotY = -0.14;
    out.armLRotZ = 1.06 + 0.22 * resist + 0.06 * fight;
    out.armRRotZ = 0.96 + 0.12 * resist;
    out.elbowLRotY = 0;
    out.elbowRRotY = 0;
    out.elbowLRotZ = 0.88 - 0.32 * resist;
    out.elbowRRotZ = 0.56 - 0.16 * resist;
    return out;
  }

  // 'shove_escape' (seated inside driverSeatAnchor at EXACT driving height!):
  // Beat 1 (0..0.22): coil low drawing both elbows tight inside seat.
  // Beat 2 (0.22..0.52, contact ~0.27): twist hard left (+Y) and thrust LEFT arm straight OUT doorway (-Z).
  // Beat 3 (0.52..1.0): smoothly settle back upright with both hands on steering wheel.
  let windup = 0;
  let push = 0;
  if (t < 0.22) {
    windup = Math.sin((t / 0.22) * Math.PI * 0.5);
  } else if (t < 0.52) {
    const u = (t - 0.22) / 0.30;
    windup = Math.max(0, 1 - u * 2.0);
    push = Math.sin(u * Math.PI * 0.5);
  } else {
    const u = (t - 0.52) / 0.48;
    push = 1 - smoothstep01(u);
  }

  const idleBlend = 1 - Math.min(1, windup + push);
  out.bodyPosX = -0.03 * windup + 0.04 * push;
  out.bodyRotX = -0.06 * windup - 0.18 * push; // leans LEFT toward open driver doorway
  out.bodyRotY = 0.44 * windup + 1.12 * push; // twists firmly LEFT facing officer outside door
  out.bodyRotZ = -0.14 * windup - 0.22 * push + (isMoto ? -0.26 : 0.06) * idleBlend;
  // Exact hip-height compensation keeps pelvis locked to driving height (ZERO sink!)
  out.bodyPosY = computeSeatedBodyPosY(out.bodyRotX, out.bodyRotY, out.bodyRotZ, vehicleKind);

  out.headRotY = 0.24 * windup + 0.42 * push;
  out.headRotZ = 0.10 * windup + 0.16 * push;
  out.legLRotX = 0.08 * windup + 0.18 * push;
  out.legRRotX = 0;
  out.legLRotZ = baseLegZ - 0.08 * push;
  out.legRRotZ = baseLegZ;
  out.kneeLRotZ = baseKneeZ + 0.14 * push;
  out.kneeRRotZ = baseKneeZ;
  // Left arm coils bent tight then blasts straight out the open left door (-Z via armLRotY > 0)!
  out.armLRotX = 0;
  out.armRRotX = 0;
  out.armLRotY = 0.24 * windup + 0.68 * push;
  out.armRRotY = -0.12 * push;
  out.armLRotZ = 0.72 * windup + 1.56 * push + 1.05 * idleBlend;
  out.armRRotZ = 0.94 * windup + 1.24 * push + 1.05 * idleBlend;
  out.elbowLRotY = 0;
  out.elbowRRotY = 0;
  out.elbowLRotZ = 1.48 * windup + 0.08 * push + 0.24 * idleBlend;
  out.elbowRRotZ = 1.12 * windup + 0.24 * push + 0.24 * idleBlend;
  return out;
}
