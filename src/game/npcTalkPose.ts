import type { NpcSocialMood } from './zTargetDialogue';

export interface NpcTalkPose {
  bodyRotX: number;
  bodyRotY: number;
  bodyRotZ: number;
  headRotX: number;
  headRotY: number;
  headRotZ: number;
  armLRotX: number;
  armLRotY: number;
  armLRotZ: number;
  armRRotX: number;
  armRRotY: number;
  armRRotZ: number;
  elbowLRotZ: number;
  elbowRRotZ: number;
}

export function createNpcTalkPose(): NpcTalkPose {
  return {
    bodyRotX: 0,
    bodyRotY: 0,
    bodyRotZ: 0,
    headRotX: 0,
    headRotY: 0,
    headRotZ: 0,
    armLRotX: 0,
    armLRotY: 0,
    armLRotZ: 0,
    armRRotX: 0,
    armRRotY: 0,
    armRRotZ: 0,
    elbowLRotZ: 0,
    elbowRRotZ: 0,
  };
}

/**
 * Computes expressive talking/listening arm, torso, and head angles for the NPC rig.
 * Rig local space: +X forward, +Y up, +Z right (-Z left).
 * Positive arm.rotation.z swings arm forward; positive elbow.rotation.z bends forearm up/forward.
 * Negative body/head rotation.z leans forward/downward; rotation.y twists/shakes left-right.
 */
export function computeNpcTalkPoseInPlace(
  mood: NpcSocialMood | 'none' | undefined,
  timeSec: number,
  isSpeaking: boolean,
  phaseSeed: number,
  out: NpcTalkPose
): NpcTalkPose {
  const m = mood && mood !== 'none' ? mood : 'happy';
  const t = timeSec + phaseSeed;
  const breathe = Math.sin(t * 2.1) * 0.02;

  out.bodyRotX = 0;
  out.bodyRotY = 0;
  out.bodyRotZ = 0;
  out.headRotX = 0;
  out.headRotY = 0;
  out.headRotZ = 0;
  out.armLRotX = 0;
  out.armLRotY = 0;
  out.armLRotZ = 0;
  out.armRRotX = 0;
  out.armRRotY = 0;
  out.armRRotZ = 0;
  out.elbowLRotZ = 0;
  out.elbowRRotZ = 0;

  if (!isSpeaking) {
    // Natural listening / reaction beat before the reply bubble appears
    if (m === 'sad') {
      out.bodyRotZ = -0.1 + breathe * 0.5;
      out.headRotZ = -0.26 + Math.sin(t * 1.6) * 0.03;
      out.headRotY = Math.sin(t * 1.2) * 0.05;
      out.armLRotX = 0.03;
      out.armRRotX = -0.03;
      out.armLRotZ = 0.08;
      out.armRRotZ = 0.08;
      out.elbowLRotZ = 0.2;
      out.elbowRRotZ = 0.2;
    } else if (m === 'angry') {
      out.bodyRotZ = -0.06 + breathe * 0.4;
      out.headRotZ = 0.03;
      out.headRotY = Math.sin(t * 2.8) * 0.06;
      out.armLRotX = 0.14;
      out.armRRotX = -0.14;
      out.armLRotZ = 0.26;
      out.armRRotZ = 0.26;
      out.elbowLRotZ = 0.46;
      out.elbowRRotZ = 0.46;
    } else if (m === 'hostile') {
      out.bodyRotZ = -0.08 + breathe * 0.5;
      out.headRotZ = 0.04;
      out.armLRotX = 0.24;
      out.armRRotX = -0.24;
      out.armLRotZ = 0.42;
      out.armRRotZ = 0.48;
      out.elbowLRotZ = 0.62;
      out.elbowRRotZ = 0.68;
    } else {
      // Friendly attentive listening
      out.bodyRotZ = -0.01 + breathe * 0.4;
      out.headRotZ = -0.04 + Math.sin(t * 2.6) * 0.03;
      out.headRotX = Math.sin(t * 1.4) * 0.03;
      out.armLRotX = 0.06;
      out.armRRotX = -0.06;
      out.armLRotZ = 0.14;
      out.armRRotZ = 0.14;
      out.elbowLRotZ = 0.26;
      out.elbowRRotZ = 0.26;
    }
    return out;
  }

  // Expressive talking gestures while replying
  if (m === 'happy') {
    const waveA = Math.sin(t * 4.4);
    const waveB = Math.sin(t * 4.4 + 1.45);
    const beat = Math.sin(t * 2.2);
    out.bodyRotY = Math.sin(t * 2.4) * 0.07;
    out.bodyRotZ = -0.02 + breathe * 0.5;
    out.headRotZ = -0.02 + Math.sin(t * 4.8) * 0.055;
    out.headRotY = Math.sin(t * 2.1) * 0.07;
    out.armLRotX = 0.16 + 0.07 * Math.max(0, waveA);
    out.armRRotX = -0.16 - 0.07 * Math.max(0, waveB);
    out.armLRotZ = 0.5 + 0.2 * waveA;
    out.armRRotZ = 0.52 + 0.2 * waveB;
    out.elbowLRotZ = 0.72 + 0.22 * waveB;
    out.elbowRRotZ = 0.72 + 0.22 * waveA;
    out.headRotX = beat * 0.04;
    return out;
  }

  if (m === 'angry') {
    const chop = Math.sin(t * 7.6);
    const opp = Math.sin(t * 7.6 + Math.PI * 0.85);
    out.bodyRotY = Math.sin(t * 4.2) * 0.11;
    out.bodyRotZ = -0.09 + Math.abs(chop) * 0.02;
    out.headRotY = Math.sin(t * 6.8) * 0.16;
    out.headRotZ = 0.03 + Math.sin(t * 5.2) * 0.04;
    out.armLRotX = 0.22 + 0.09 * Math.abs(chop);
    out.armRRotX = -0.22 - 0.09 * Math.abs(opp);
    out.armLRotZ = 0.76 + 0.28 * chop;
    out.armRRotZ = 0.84 + 0.28 * opp;
    out.elbowLRotZ = 0.58 + 0.24 * Math.abs(opp);
    out.elbowRRotZ = 0.56 + 0.24 * Math.abs(chop);
    return out;
  }

  if (m === 'sad') {
    const sigh = Math.sin(t * 2.7);
    const plea = Math.sin(t * 3.1 + 0.8);
    out.bodyRotY = Math.sin(t * 1.4) * 0.04;
    out.bodyRotZ = -0.13 + sigh * 0.025;
    out.headRotZ = -0.28 + sigh * 0.04;
    out.headRotY = Math.sin(t * 2.4) * 0.12;
    out.armLRotX = 0.08 + 0.05 * Math.max(0, plea);
    out.armRRotX = -0.08 - 0.05 * Math.max(0, sigh);
    out.armLRotZ = 0.28 + 0.12 * plea;
    out.armRRotZ = 0.26 + 0.12 * sigh;
    out.elbowLRotZ = 0.56 + 0.14 * sigh;
    out.elbowRRotZ = 0.54 + 0.14 * plea;
    return out;
  }

  // Hostile pre-fight taunt / furious shouting gesture
  const surge = Math.sin(t * 8.6);
  out.bodyRotY = Math.sin(t * 5.0) * 0.14;
  out.bodyRotZ = -0.11 + Math.abs(surge) * 0.025;
  out.headRotY = Math.sin(t * 7.2) * 0.12;
  out.headRotZ = 0.05;
  out.armLRotX = 0.34 + 0.12 * Math.max(0, surge);
  out.armRRotX = -0.34 - 0.12 * Math.max(0, -surge);
  out.armLRotZ = 0.92 + 0.26 * surge;
  out.armRRotZ = 0.96 - 0.24 * surge;
  out.elbowLRotZ = 0.48 + 0.22 * Math.abs(surge);
  out.elbowRRotZ = 0.46 + 0.22 * Math.abs(surge);
  return out;
}
