import type { GamepadProfile } from './gamepad';
import { latToZ, lngToX } from './geo';
import type { Pedestrian } from './types';

export type MeleeActionButtonKind =
  | 'key'
  | 'square'
  | 'cross'
  | 'xbox-x'
  | 'xbox-a'
  | 'switch-y'
  | 'switch-b';

export interface MeleeActionButtonDescriptor {
  kind: MeleeActionButtonKind;
  label: string;
  ariaLabel: string;
}

export interface ZTargetCombatButtonPair {
  punch: MeleeActionButtonDescriptor;
  block: MeleeActionButtonDescriptor;
}

export interface PlayerMeleeCombatState {
  comboStep: 0 | 1 | 2 | 3;
  comboResetTimer: number;
  swingTimer: number;
  swingSide: 'left' | 'right';
  swingIsFinisher: boolean;
  isGuarding: boolean;
  counterWindowTimer: number;
  guardFlashTimer: number;
  inCombat: boolean;
  combatStanceTimer: number;
}

export interface PlayerPunchResult {
  comboStep: 1 | 2 | 3;
  swingSide: 'left' | 'right';
  isFinisher: boolean;
  isCounter: boolean;
  damage: number;
  knockbackScale: number;
  cooldownSec: number;
}

export interface IncomingMeleeBlockResult {
  blocked: boolean;
  damage: number;
  counterOpened: boolean;
}

export const MELEE_BASE_DAMAGE = 26;
export const MELEE_FINISHER_BONUS_DAMAGE = 12;
export const MELEE_COUNTER_BONUS_DAMAGE = 14;
export const MELEE_COMBO_RESET_SEC = 1.15;
export const MELEE_PUNCH_SWING_DURATION_SEC = 0.28;
export const MELEE_COUNTER_WINDOW_SEC = 0.85;
export const MELEE_GUARD_DAMAGE_MULT = 0.25;
export const MELEE_GUARD_FLASH_SEC = 0.24;
export const MELEE_COMBAT_STANCE_DURATION_SEC = 8.0;

export const NPC_FIGHT_BACK_QUOTES = [
  '¿Ah sí? ¡Venga pues!',
  '¡Conmigo no se meta!',
  '¡A mí no me pega nadie!',
  '¡Tome, pa\' que aprenda!',
  '¡Se ganó una buena!',
] as const;

export function createMeleeCombatState(): PlayerMeleeCombatState {
  return {
    comboStep: 0,
    comboResetTimer: 0,
    swingTimer: 0,
    swingSide: 'right',
    swingIsFinisher: false,
    isGuarding: false,
    counterWindowTimer: 0,
    guardFlashTimer: 0,
    inCombat: false,
    combatStanceTimer: 0,
  };
}

/**
 * Enters (or refreshes) the player's melee combat stance. Called only when combat
 * actually starts — i.e. when the player punches, takes/blocks an NPC punch, or
 * locks onto an NPC already actively fighting unarmed.
 */
export function enterMeleeCombatStance(
  state: PlayerMeleeCombatState,
  durationSec = MELEE_COMBAT_STANCE_DURATION_SEC
): void {
  state.inCombat = true;
  state.combatStanceTimer = Math.max(state.combatStanceTimer, durationSec);
}

/**
 * Resolves the HUD button prompts for Punch (Golpear) and Block/Guard (Defenderse)
 * during unarmed Z-targeting.
 */
export function resolveZTargetCombatButtons(
  inputDevice: 'kbm' | 'gamepad',
  profile: GamepadProfile = 'xbox'
): ZTargetCombatButtonPair {
  if (inputDevice === 'kbm') {
    return {
      punch: { kind: 'key', label: 'Clic izq.', ariaLabel: 'Clic izquierdo' },
      block: { kind: 'key', label: 'Espacio', ariaLabel: 'Tecla Espacio' },
    };
  }
  switch (profile) {
    case 'playstation':
      return {
        punch: { kind: 'square', label: '□', ariaLabel: 'Cuadrado' },
        block: { kind: 'cross', label: '✕', ariaLabel: 'Equis' },
      };
    case 'switch':
      return {
        punch: { kind: 'switch-y', label: 'Y', ariaLabel: 'Botón Y' },
        block: { kind: 'switch-b', label: 'B', ariaLabel: 'Botón B' },
      };
    case 'xbox':
    case 'generic':
    default:
      return {
        punch: { kind: 'xbox-x', label: 'X', ariaLabel: 'Botón X' },
        block: { kind: 'xbox-a', label: 'A', ariaLabel: 'Botón A' },
      };
  }
}

export function stepMeleeCombatState(
  state: PlayerMeleeCombatState,
  dt: number,
  guardHeld: boolean,
  targetIsHostileMelee = false,
  aimHeld = true
): void {
  const safeDt = Math.max(0, dt);
  if (state.swingTimer > 0) {
    state.swingTimer = Math.max(0, state.swingTimer - safeDt);
  }
  if (state.comboResetTimer > 0) {
    state.comboResetTimer = Math.max(0, state.comboResetTimer - safeDt);
    if (state.comboResetTimer <= 0) {
      state.comboStep = 0;
    }
  }
  if (state.counterWindowTimer > 0) {
    state.counterWindowTimer = Math.max(0, state.counterWindowTimer - safeDt);
  }
  if (state.guardFlashTimer > 0) {
    state.guardFlashTimer = Math.max(0, state.guardFlashTimer - safeDt);
  }
  if (!aimHeld) {
    state.inCombat = false;
    state.combatStanceTimer = 0;
    state.isGuarding = false;
    return;
  }
  if (targetIsHostileMelee) {
    state.combatStanceTimer = Math.max(state.combatStanceTimer, 1.5);
  } else if (state.combatStanceTimer > 0) {
    state.combatStanceTimer = Math.max(0, state.combatStanceTimer - safeDt);
  }
  state.inCombat = targetIsHostileMelee || state.combatStanceTimer > 0;
  // Guard drops briefly during an active punch swing so punches always feel responsive
  state.isGuarding = guardHeld && state.swingTimer <= 0.04;
}

export function registerPlayerPunch(state: PlayerMeleeCombatState): PlayerPunchResult {
  const nextStep: 1 | 2 | 3 =
    state.comboResetTimer > 0 && state.comboStep === 1
      ? 2
      : state.comboResetTimer > 0 && state.comboStep === 2
      ? 3
      : 1;
  const isFinisher = nextStep === 3;
  const swingSide: 'left' | 'right' = nextStep === 1 ? 'left' : 'right';
  const isCounter = state.counterWindowTimer > 0;

  state.comboStep = nextStep;
  state.comboResetTimer = MELEE_COMBO_RESET_SEC;
  state.swingTimer = MELEE_PUNCH_SWING_DURATION_SEC + (isFinisher ? 0.06 : 0);
  state.swingSide = swingSide;
  state.swingIsFinisher = isFinisher;
  state.isGuarding = false;
  enterMeleeCombatStance(state);
  if (isCounter) {
    state.counterWindowTimer = 0;
  }

  const damage =
    MELEE_BASE_DAMAGE +
    (isFinisher ? MELEE_FINISHER_BONUS_DAMAGE : 0) +
    (isCounter ? MELEE_COUNTER_BONUS_DAMAGE : 0);
  const knockbackScale = 1.0 + (isFinisher ? 0.45 : 0) + (isCounter ? 0.35 : 0);
  const cooldownSec = isFinisher ? 0.48 : 0.36;

  return {
    comboStep: nextStep,
    swingSide,
    isFinisher,
    isCounter,
    damage,
    knockbackScale,
    cooldownSec,
  };
}

export function resolveIncomingNpcMeleeHit(
  state: PlayerMeleeCombatState,
  baseDamage: number
): IncomingMeleeBlockResult {
  enterMeleeCombatStance(state);
  if (!state.isGuarding) {
    return {
      blocked: false,
      damage: baseDamage,
      counterOpened: false,
    };
  }
  state.counterWindowTimer = MELEE_COUNTER_WINDOW_SEC;
  state.guardFlashTimer = MELEE_GUARD_FLASH_SEC;
  const chipDamage = Math.max(1, Math.round(baseDamage * MELEE_GUARD_DAMAGE_MULT));
  return {
    blocked: true,
    damage: chipDamage,
    counterOpened: true,
  };
}

export const POLICE_FIGHT_WITNESS_RADIUS_M = 20;

export function canPoliceWitnessFight(
  fightX: number,
  fightZ: number,
  peds: ReadonlyArray<Pedestrian>,
  opts: {
    radiusM?: number;
    isLineBlockedFn?: (ax: number, az: number, bx: number, bz: number) => boolean;
  } = {}
): boolean {
  const radiusM = opts.radiusM ?? POLICE_FIGHT_WITNESS_RADIUS_M;
  const maxSq = radiusM * radiusM;
  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.role !== 'police' || ped.state === 'ko') continue;
    const ox = lngToX(ped.lng);
    const oz = latToZ(ped.lat);
    const dx = ox - fightX;
    const dz = oz - fightZ;
    const dSq = dx * dx + dz * dz;
    if (dSq > maxSq) continue;
    if (dSq > 7 * 7 && opts.isLineBlockedFn && opts.isLineBlockedFn(fightX, fightZ, ox, oz)) {
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Pure helper deciding whether a civilian hit with a fist squares up to fight back
 * unarmed instead of fleeing. Hotheads always retaliate; regular citizens sometimes fight.
 */
export function shouldCivilianFightBackOnPunch(
  personality: 'sociable' | 'busy' | 'reserved' | 'hothead' | undefined,
  rng: () => number = Math.random
): boolean {
  if (personality === 'hothead') return true;
  if (personality === 'reserved') return rng() < 0.25;
  return rng() < 0.55;
}
