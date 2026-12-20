import { clamp01 } from './mathUtils';
/**
 * Pure, zero-GC state machine for the hold-to-run transition:
 *   idle/walk -> anticipation (button held < PACE_HOLD_TO_RUN_SEC)
 *             -> brisk/jog drive ramp (smooth continuous acceleration)
 *             -> full sprint
 *             -> rundown (button released while still moving)
 *
 * Keeps short taps working identically as a brisk-walk toggle (`fastWalkLatched`),
 * while eliminating the dead-zone pause and abrupt snap into full running.
 */

/** Duration the pace button must be held to commit to full sprint (vs short-tap toggle). */
export const PACE_HOLD_TO_RUN_SEC = 0.22;
/** Brief dead-zone before subtle push-off anticipation begins so accidental micro-taps stay calm. */
export const PACE_ANTICIPATION_DELAY_SEC = 0.045;
/** Idle duration before latched brisk walk relaxes back to calm NPC stroll. */
export const PACE_IDLE_RESET_SEC = 0.35;
/** Time from confirmed sprint commit (or ramp start) to full athletic run drive. */
export const PACE_DRIVE_RAMP_SEC = 0.56;
/** Smooth rundown relaxation time when releasing sprint while continuing to walk. */
export const PACE_RUNDOWN_DECAY_SEC = 0.44;

export interface PaceHoldTransitionState {
  fastWalkLatched: boolean;
  paceHoldTimer: number;
  paceHoldEngaged: boolean;
  prevPaceBtnHeld: boolean;
  paceIdleResetTimer: number;
  /**
   * 0..1 continuous target-speed & posture ramp connecting walk -> brisk -> jog -> sprint.
   * Rises softly during the hold anticipation window so weight shifts immediately,
   * accelerates smoothly into sprint after hold commit, and decays softly on release.
   */
  paceRamp01: number;
  /**
   * 0..1 push-off anticipation envelope (peaks as the character gathers weight into the
   * first accelerating stride, then relaxes smoothly as steady cruise speed takes over).
   */
  anticipation01: number;
  /**
   * 0..1 forward athletic drive envelope during walk-to-run acceleration (enhances
   * forward lean, knee drive, and elbow tuck without snapping).
   */
  drive01: number;
  /** Smoothed sprint engage boolean exposed to callers. */
  sprintEngaged: boolean;
  /** Current brisk-walk toggle state excluding active sprint. */
  fastWalkActive: boolean;
  /** Previous frame ramp value for rate-of-change drive cue. */
  prevRamp01: number;
}

export interface PaceHoldTransitionInput {
  dt: number;
  paceBtnHeld: boolean;
  l3SprintHeld: boolean;
  hasMoveInput: boolean;
  inVehicle: boolean;
  suppressed: boolean;
  /** Optional current player speed (m/s) used to avoid popping drive on sudden speed stops. */
  currentSpeed?: number;
  /** When false (e.g., backpedaling while aiming), suppresses sprint/fast-walk ramp cleanly. */
  allowAccelerate?: boolean;
}

export function createPaceHoldTransitionState(): PaceHoldTransitionState {
  return {
    fastWalkLatched: false,
    paceHoldTimer: 0,
    paceHoldEngaged: false,
    prevPaceBtnHeld: false,
    paceIdleResetTimer: 0,
    paceRamp01: 0,
    anticipation01: 0,
    drive01: 0,
    sprintEngaged: false,
    fastWalkActive: false,
    prevRamp01: 0,
  };
}

export function resetPaceHoldTransitionState(state: PaceHoldTransitionState): void {
  state.fastWalkLatched = false;
  state.paceHoldTimer = 0;
  state.paceHoldEngaged = false;
  state.prevPaceBtnHeld = false;
  state.paceIdleResetTimer = 0;
  state.paceRamp01 = 0;
  state.anticipation01 = 0;
  state.drive01 = 0;
  state.sprintEngaged = false;
  state.fastWalkActive = false;
  state.prevRamp01 = 0;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/**
 * Advances the pace hold-to-run transition state machine by `dt` seconds.
 * All outputs are smooth, C1-continuous, finite, and zero-allocation.
 */
export function stepPaceHoldTransition(
  state: PaceHoldTransitionState,
  input: PaceHoldTransitionInput
): PaceHoldTransitionState {
  const rawDt = input.dt;
  if (!(rawDt > 0) || !Number.isFinite(rawDt)) {
    return state;
  }
  const dt = Math.min(rawDt, 0.1);

  if (input.inVehicle || input.suppressed) {
    resetPaceHoldTransitionState(state);
    return state;
  }

  if (!input.hasMoveInput) {
    state.paceIdleResetTimer += dt;
    if (state.paceIdleResetTimer > PACE_IDLE_RESET_SEC) {
      state.fastWalkLatched = false;
    }
  } else {
    state.paceIdleResetTimer = 0;
  }

  const paceBtnHeld = Boolean(input.paceBtnHeld);
  if (paceBtnHeld && !state.prevPaceBtnHeld) {
    state.paceHoldTimer = 0;
    state.paceHoldEngaged = false;
  } else if (paceBtnHeld) {
    state.paceHoldTimer += dt;
    if (state.paceHoldTimer >= PACE_HOLD_TO_RUN_SEC) {
      state.paceHoldEngaged = true;
    }
  } else if (!paceBtnHeld && state.prevPaceBtnHeld) {
    if (!state.paceHoldEngaged) {
      state.fastWalkLatched = !state.fastWalkLatched;
    }
    state.paceHoldTimer = 0;
    state.paceHoldEngaged = false;
  }
  state.prevPaceBtnHeld = paceBtnHeld;

  const allowAccelerate = input.allowAccelerate !== false;
  const sprintWantedNow =
    allowAccelerate && Boolean((paceBtnHeld && state.paceHoldEngaged) || input.l3SprintHeld);
  state.sprintEngaged = sprintWantedNow;
  state.fastWalkActive = allowAccelerate && Boolean(state.fastWalkLatched && !sprintWantedNow);

  state.prevRamp01 = state.paceRamp01;

  // Anticipation progress during the short press-and-hold window (0.045s .. 0.22s).
  // Gives instant, organic weight-shift feedback while keeping short taps crisp.
  const holdAnticipationRaw =
    allowAccelerate && paceBtnHeld && input.hasMoveInput && !state.paceHoldEngaged
      ? clamp01((state.paceHoldTimer - PACE_ANTICIPATION_DELAY_SEC) / (PACE_HOLD_TO_RUN_SEC - PACE_ANTICIPATION_DELAY_SEC))
      : 0;
  const holdAnticipation = smoothstep01(holdAnticipationRaw);

  // Target ramp:
  //  - Idle (no movement) or acceleration blocked: gracefully decay to 0
  //  - Holding button before commit: softly creep up to 0.26 (push-off / brisk preparation)
  //  - Sprint committed (or L3): climb smoothly to 1.0 over PACE_DRIVE_RAMP_SEC
  //  - Released while moving: unwind smoothly back to 0 (natural run -> jog -> walk rundown)
  let rampTarget = 0;
  if (!input.hasMoveInput || !allowAccelerate) {
    rampTarget = 0;
  } else if (sprintWantedNow) {
    rampTarget = 1;
  } else if (holdAnticipation > 0) {
    rampTarget = 0.26 * holdAnticipation;
  }

  if (rampTarget > state.paceRamp01) {
    // Rising ramp: gentle ease-in during anticipation, confident athletic drive up to sprint
    const riseRate = sprintWantedNow
      ? 1.0 / PACE_DRIVE_RAMP_SEC
      : 2.2;
    const step = sprintWantedNow
      ? riseRate * (0.72 + 0.56 * smoothstep01(state.paceRamp01 / 0.45)) * dt
      : riseRate * dt;
    state.paceRamp01 = Math.min(rampTarget, state.paceRamp01 + step);
  } else if (rampTarget < state.paceRamp01) {
    // Falling ramp: brisk when stopping completely, smooth natural rundown when dropping to walk
    const decayRate = input.hasMoveInput
      ? 1.0 / PACE_RUNDOWN_DECAY_SEC
      : 1.0 / 0.22;
    state.paceRamp01 = Math.max(rampTarget, state.paceRamp01 - decayRate * dt);
  }

  // Smooth anticipation envelope: rises immediately during hold window, blends seamlessly
  // through the first strides of acceleration, then fades softly as cruise sprint settles.
  const accelSpeedWindow = sprintWantedNow && input.hasMoveInput
    ? Math.sin(clamp01(state.paceRamp01) * Math.PI)
    : 0;
  const targetAnticipation = input.hasMoveInput
    ? Math.max(holdAnticipation * 0.85, accelSpeedWindow * 0.48 * (1 - clamp01(state.paceRamp01 * 0.65)))
    : 0;
  const antAlpha = 1 - Math.exp(-(targetAnticipation > state.anticipation01 ? 14.0 : 8.5) * dt);
  state.anticipation01 += (targetAnticipation - state.anticipation01) * antAlpha;
  if (state.anticipation01 < 1e-4) state.anticipation01 = 0;

  // Drive envelope: captures positive rate of ramp acceleration plus mid-transition momentum
  // so torso lean, knee lift, and elbow pump organically push through the jog->run crossover.
  const rampVel = Math.max(0, (state.paceRamp01 - state.prevRamp01) / dt);
  const bellCurve = Math.sin(clamp01(state.paceRamp01) * Math.PI);
  const targetDrive = input.hasMoveInput
    ? clamp01(Math.max(rampVel * 0.36, holdAnticipation * 0.32) + (sprintWantedNow ? bellCurve * 0.42 : 0))
    : 0;
  const drvAlpha = 1 - Math.exp(-(targetDrive > state.drive01 ? 9.5 : 6.2) * dt);
  state.drive01 += (targetDrive - state.drive01) * drvAlpha;
  if (state.drive01 < 1e-4) state.drive01 = 0;

  // Keep speed hint harmlessly validated for future extensions
  if (input.currentSpeed !== undefined && input.currentSpeed < 0.05 && !input.hasMoveInput) {
    state.paceRamp01 = Math.min(state.paceRamp01, 0.1);
  }

  return state;
}

/**
 * Computes the continuous on-foot target speed blending seamlessly from the current
 * walk base speed (calm NPC walk or latched brisk walk) up to full sprint speed
 * according to the smooth transition ramp `paceRamp01`.
 */
export function computeTransitionTargetSpeed(
  baseWalkSpeed: number,
  sprintSpeed: number,
  paceRamp01: number
): number {
  const r = smoothstep01(paceRamp01);
  if (r <= 0) return baseWalkSpeed;
  if (r >= 1) return sprintSpeed;
  return baseWalkSpeed + (sprintSpeed - baseWalkSpeed) * r;
}
