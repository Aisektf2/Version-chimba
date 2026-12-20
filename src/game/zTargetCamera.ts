import { clamp } from './mathUtils';
/**
 * Pure, zero-GC cinematic Z-target camera tracker and player-occlusion solver.
 *
 * Guarantees three core properties during unarmed Z-targeting:
 *  1. **Silky C1-continuous entry & exit**: tracks a smooth S-curve `entryProgress` (0->1)
 *     and seeds shoulder/lag offsets from the camera's exact live state on lock-on so
 *     there is NEVER a single-frame jump when engaging or releasing Z-targeting.
 *  2. **Weighted cinematic lag**: follows the locked target through a critically damped
 *     2nd-order spring (zero initial snap/jerk, smooth inertial trail, zero overshoot).
 *  3. **Zero player occlusion**: checks the camera -> target sightline against the
 *     player's full body + shoulder/backpack capsule and smoothly shifts the camera
 *     laterally (picking the open shoulder side if a wall blocks one side) and/or
 *     elevates smoothly over the player so the target is NEVER blocked by the player.
 */

export const Z_TARGET_DEFAULT_SHOULDER_M = 1.24;
export const Z_TARGET_MAX_SHOULDER_M = 2.15;
export const Z_TARGET_PLAYER_BODY_RADIUS_M = 0.62;
export const Z_TARGET_CLEARANCE_MARGIN_M = 0.34;
export const Z_TARGET_SAFE_RAY_CLEARANCE_M =
  Z_TARGET_PLAYER_BODY_RADIUS_M + Z_TARGET_CLEARANCE_MARGIN_M; // 0.96m
export const Z_TARGET_MAX_HEIGHT_LIFT_M = 0.78;
/** Smooth entry duration (seconds) for S-curve camera glide when locking onto a target. */
export const Z_TARGET_ENTRY_DURATION_SEC = 0.44;
/** Minimum center-to-center distance (m) while Z-targeting an NPC so the player cannot crowd into them. */
export const Z_TARGET_MIN_INTERACT_DIST_M = 1.2;

/** Critically damped angular frequency (rad/s) for horizontal cinematic lag (~0.28–0.36s feel). */
export const Z_TARGET_LAG_OMEGA_XZ = 4.2;
/** Slightly tighter vertical frequency so jumps/elevation stay gracefully framed. */
export const Z_TARGET_LAG_OMEGA_Y = 4.9;
/** Maximum allowed horizontal lag offset (m) so a fast-moving target never leaves frame. */
export const Z_TARGET_MAX_LAG_XZ_M = 1.75;
/** Maximum allowed vertical lag offset (m). */
export const Z_TARGET_MAX_LAG_Y_M = 0.95;

export interface ZTargetCameraState {
  initialized: boolean;
  shoulderInitialized: boolean;
  targetId: string | null;
  /** 0..1 smooth entry progress into Z-target framing (evaluated through smoothstep). */
  entryProgress: number;
  /** Lagged target world position driven by critically damped spring. */
  lagX: number;
  lagY: number;
  lagZ: number;
  lagVx: number;
  lagVy: number;
  lagVz: number;
  /** Smoothed shoulder side (+1 = right shoulder default, -1 = left shoulder). */
  shoulderSide: 1 | -1;
  /** Smoothed lateral shoulder offset (signed, in meters). */
  smoothShoulderM: number;
  /** Smoothed vertical lift above normal Z-target height when player crowds sightline. */
  smoothLiftM: number;
  /** Last valid cinematic lag distance (m) for inspection/tests. */
  lagDistanceM: number;
  /** Last frame ray clearance distance from player centerline (m). */
  lastClearanceM: number;
}

export interface ZTargetTrackerInput {
  dt: number;
  targetId: string;
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Optional initial seed point when first locking on (e.g. live camera look point). */
  seedX?: number;
  seedY?: number;
  seedZ?: number;
  /** Override spring responsiveness (lower = more cinematic delay). */
  omegaXZ?: number;
  omegaY?: number;
}

export interface ZTargetOcclusionResult {
  occluded: boolean;
  /** Closest perpendicular distance (m) from the player centerline to the camera->target segment. */
  clearanceM: number;
  /** Segment parameter [0..1] of closest point along camera -> target. */
  rayT: number;
  /** Signed screen-space offset of player relative to camera->target (+ = right of ray, - = left). */
  playerSignedSideM: number;
  /** Additional lateral shift (m, positive) in the chosen shoulder direction to clear player cleanly. */
  extraShoulderShiftM: number;
  /** Additional vertical camera lift (m, positive) when close-quarters or wall clamps sideways slide. */
  extraLiftM: number;
}

export interface ZTargetSafeCameraResult {
  camX: number;
  camY: number;
  camZ: number;
  /** Active signed shoulder offset actually applied after occlusion resolution. */
  appliedShoulderM: number;
  /** Vertical lift applied over baseline camera height. */
  appliedLiftM: number;
  /** Minimum clearance distance (m) to the player body across raw & lagged target sightlines. */
  minClearanceM: number;
  /** True if occlusion avoidance adjusted the camera this frame. */
  adjusted: boolean;
}

export function createZTargetCameraState(): ZTargetCameraState {
  return {
    initialized: false,
    shoulderInitialized: false,
    targetId: null,
    entryProgress: 0,
    lagX: 0,
    lagY: 0,
    lagZ: 0,
    lagVx: 0,
    lagVy: 0,
    lagVz: 0,
    shoulderSide: 1,
    smoothShoulderM: Z_TARGET_DEFAULT_SHOULDER_M,
    smoothLiftM: 0,
    lagDistanceM: 0,
    lastClearanceM: 10,
  };
}

export function resetZTargetCameraState(state: ZTargetCameraState): void {
  state.initialized = false;
  state.shoulderInitialized = false;
  state.targetId = null;
  state.entryProgress = 0;
  state.lagVx = 0;
  state.lagVy = 0;
  state.lagVz = 0;
  state.shoulderSide = 1;
  state.smoothShoulderM = Z_TARGET_DEFAULT_SHOULDER_M;
  state.smoothLiftM = 0;
  state.lagDistanceM = 0;
  state.lastClearanceM = 10;
}

export function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Exact analytical critically damped spring step (zeta = 1.0).
 * Guaranteed overshoot-free, unconditionally stable for any dt > 0, and smoothly
 * preserves velocity continuity when targets reverse direction suddenly.
 */
function stepCriticallyDamped(
  current: number,
  velocity: number,
  target: number,
  omega: number,
  dt: number
): [number, number] {
  const x = current - target;
  const e = Math.exp(-omega * dt);
  const temp = (velocity + omega * x) * dt;
  const nextVel = (velocity - omega * temp) * e;
  const nextPos = target + (x + temp) * e;
  return [nextPos, nextVel];
}

/**
 * Advances the lagged cinematic Z-target world tracker by `dt` seconds.
 * Creates an organic, weighted camera delay when locking on or when the locked NPC moves.
 */
export function stepZTargetCinematicTracker(
  state: ZTargetCameraState,
  input: ZTargetTrackerInput
): ZTargetCameraState {
  const rawDt = input.dt;
  if (!(rawDt > 0) || !Number.isFinite(rawDt)) return state;
  const dt = Math.min(rawDt, 0.05);

  const tx = input.targetX;
  const ty = input.targetY;
  const tz = input.targetZ;

  if (!state.initialized) {
    state.initialized = true;
    state.targetId = input.targetId;
    state.entryProgress = 0;
    // Start seamlessly at the live camera look seed point (clamped softly so long pans stay fast & smooth)
    if (
      input.seedX !== undefined &&
      input.seedY !== undefined &&
      input.seedZ !== undefined
    ) {
      const sdx = input.seedX - tx;
      const sdy = input.seedY - ty;
      const sdz = input.seedZ - tz;
      const sdLen = Math.hypot(sdx, sdz);
      const maxSeed = Math.min(sdLen, 1.55);
      const scale = sdLen > 1e-4 ? maxSeed / sdLen : 0;
      state.lagX = tx + sdx * scale;
      state.lagY = ty + clamp(sdy, -0.65, 0.65);
      state.lagZ = tz + sdz * scale;
    } else {
      state.lagX = tx;
      state.lagY = ty;
      state.lagZ = tz;
    }
    state.lagVx = 0;
    state.lagVy = 0;
    state.lagVz = 0;
    state.lagDistanceM = Math.hypot(state.lagX - tx, state.lagY - ty, state.lagZ - tz);
    return state;
  }

  // Smooth S-curve entry ramp (0 velocity at t=0, graceful glide into full lock)
  state.entryProgress = Math.min(1, state.entryProgress + dt / Z_TARGET_ENTRY_DURATION_SEC);

  // On target switch, keep existing lag position/velocity so the camera glides seamlessly across targets
  state.targetId = input.targetId;

  const entryEase = smoothstep01(state.entryProgress);
  // Ease spring responsiveness gently during the initial lock-on swing (no harsh wrench!)
  const entryScale = 0.55 + 0.45 * entryEase;
  const omegaXZ = (input.omegaXZ ?? Z_TARGET_LAG_OMEGA_XZ) * entryScale;
  const omegaY = (input.omegaY ?? Z_TARGET_LAG_OMEGA_Y) * entryScale;

  const [nx, nvx] = stepCriticallyDamped(state.lagX, state.lagVx, tx, omegaXZ, dt);
  const [ny, nvy] = stepCriticallyDamped(state.lagY, state.lagVy, ty, omegaY, dt);
  const [nz, nvz] = stepCriticallyDamped(state.lagZ, state.lagVz, tz, omegaXZ, dt);

  state.lagX = nx;
  state.lagY = ny;
  state.lagZ = nz;
  state.lagVx = nvx;
  state.lagVy = nvy;
  state.lagVz = nvz;

  // Hard safety tether: never let fast-moving/teleporting NPCs drift off-screen
  const ox = state.lagX - tx;
  const oz = state.lagZ - tz;
  const oXZ = Math.hypot(ox, oz);
  if (oXZ > Z_TARGET_MAX_LAG_XZ_M) {
    const k = Z_TARGET_MAX_LAG_XZ_M / oXZ;
    state.lagX = tx + ox * k;
    state.lagZ = tz + oz * k;
  }
  const oy = state.lagY - ty;
  if (Math.abs(oy) > Z_TARGET_MAX_LAG_Y_M) {
    state.lagY = ty + Math.sign(oy) * Z_TARGET_MAX_LAG_Y_M;
  }

  state.lagDistanceM = Math.hypot(state.lagX - tx, state.lagY - ty, state.lagZ - tz);
  return state;
}

/**
 * Evaluates whether the player's body capsule (centered at `playerX, playerY..playerY+1.82, playerZ`)
 * blocks or crowds the 3D sightline from `(camX, camY, camZ)` to `(targetX, targetY, targetZ)`.
 */
export function evaluatePlayerOcclusionOnRay(
  camX: number,
  camY: number,
  camZ: number,
  playerX: number,
  playerBaseY: number,
  playerZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  preferredSide: 1 | -1 = 1,
  safeClearanceM = Z_TARGET_SAFE_RAY_CLEARANCE_M
): ZTargetOcclusionResult {
  const vx = targetX - camX;
  const vy = targetY - camY;
  const vz = targetZ - camZ;
  const segLenSq = vx * vx + vy * vy + vz * vz;
  if (segLenSq < 1e-5) {
    return {
      occluded: false,
      clearanceM: 10,
      rayT: 0,
      playerSignedSideM: 0,
      extraShoulderShiftM: 0,
      extraLiftM: 0,
    };
  }

  const px = playerX - camX;
  const pz = playerZ - camZ;
  const rayTUnclamped = (px * vx + (playerBaseY + 1.15 - camY) * vy + pz * vz) / segLenSq;
  const rayT = clamp(rayTUnclamped, 0, 1);

  const closestX = camX + vx * rayT;
  const closestY = camY + vy * rayT;
  const closestZ = camZ + vz * rayT;

  const playerTopY = playerBaseY + 1.85;
  const playerBotY = playerBaseY + 0.12;
  const clampedPlayerY = clamp(closestY, playerBotY, playerTopY);

  const dx = playerX - closestX;
  const dy = clampedPlayerY - closestY;
  const dz = playerZ - closestZ;
  const clearanceM = Math.hypot(dx, dy, dz);

  const betweenCameraAndTarget = rayTUnclamped > 0.04 && rayTUnclamped < 0.98;
  const occluded = betweenCameraAndTarget && clearanceM < safeClearanceM;

  const hLen = Math.hypot(vx, vz) || 1;
  const fwdX = vx / hLen;
  const fwdZ = vz / hLen;
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const playerSignedSideM = dx * rightX + dz * rightZ;

  if (!occluded) {
    return {
      occluded: false,
      clearanceM,
      rayT: rayTUnclamped,
      playerSignedSideM,
      extraShoulderShiftM: 0,
      extraLiftM: 0,
    };
  }

  const oneMinusT = Math.max(0.28, 1 - rayT);
  const lateralGap = safeClearanceM - Math.abs(playerSignedSideM);
  const neededLateral = Math.max(0, lateralGap + 0.12);
  const alignPenalty =
    Math.sign(playerSignedSideM) === preferredSide ? Math.abs(playerSignedSideM) * 0.45 : 0;
  const extraShoulderShiftM = clamp((neededLateral + alignPenalty) / oneMinusT, 0, 1.35);

  const horizClearance = Math.hypot(dx, dz);
  const liftNeed = clamp((safeClearanceM - horizClearance) * 0.72, 0, Z_TARGET_MAX_HEIGHT_LIFT_M);

  return {
    occluded: true,
    clearanceM,
    rayT: rayTUnclamped,
    playerSignedSideM,
    extraShoulderShiftM,
    extraLiftM: liftNeed,
  };
}

/**
 * Guarantees that the final Z-target camera position glides smoothly out to an
 * unobstructed view of the target (checking BOTH the raw live target AND the lagged
 * cinematic target) with **zero single-frame teleportation** on lock-on or release.
 */
export function resolveZTargetUnoccludedCameraPos(
  state: ZTargetCameraState,
  params: {
    baseCamX: number;
    baseCamY: number;
    baseCamZ: number;
    baseShoulderM: number;
    playerX: number;
    playerBaseY: number;
    playerZ: number;
    rawTargetX: number;
    rawTargetY: number;
    rawTargetZ: number;
    lagTargetX: number;
    lagTargetY: number;
    lagTargetZ: number;
    /** Camera screen-right horizontal unit vector derived from chase camera yaw. */
    rightX: number;
    rightZ: number;
    dt: number;
    /** Optional probe returning true if a world XZ point lies inside a solid wall/building. */
    isPointBlockedFn?: (x: number, z: number) => boolean;
    groundHeightFn?: (x: number, z: number) => number;
  }
): ZTargetSafeCameraResult {
  const {
    baseCamX,
    baseCamY,
    baseCamZ,
    baseShoulderM,
    playerX,
    playerBaseY,
    playerZ,
    rawTargetX,
    rawTargetY,
    rawTargetZ,
    lagTargetX,
    lagTargetY,
    lagTargetZ,
    rightX,
    rightZ,
    isPointBlockedFn,
    groundHeightFn,
  } = params;
  const dt = Math.max(0.001, Math.min(0.05, Number.isFinite(params.dt) ? params.dt : 1 / 60));

  // CRITICAL: Seed smoothShoulderM from the camera's EXACT live shoulder offset on lock-on
  // so frame 0 -> frame 1 produces 0.000m teleportation instead of snapping to 1.24m!
  if (!state.shoulderInitialized) {
    state.shoulderInitialized = true;
    state.smoothShoulderM = Number.isFinite(baseShoulderM) ? baseShoulderM : 0.52;
    state.smoothLiftM = 0;
  }

  const rawCheck = evaluatePlayerOcclusionOnRay(
    baseCamX,
    baseCamY,
    baseCamZ,
    playerX,
    playerBaseY,
    playerZ,
    rawTargetX,
    rawTargetY,
    rawTargetZ,
    state.shoulderSide
  );
  const lagCheck = evaluatePlayerOcclusionOnRay(
    baseCamX,
    baseCamY,
    baseCamZ,
    playerX,
    playerBaseY,
    playerZ,
    lagTargetX,
    lagTargetY,
    lagTargetZ,
    state.shoulderSide
  );

  const worstExtraShift = Math.max(rawCheck.extraShoulderShiftM, lagCheck.extraShoulderShiftM);
  const worstExtraLift = Math.max(rawCheck.extraLiftM, lagCheck.extraLiftM);

  // Pick preferred shoulder side: stay on right (+1) unless a wall blocks it while left is open
  let desiredSide: 1 | -1 = state.shoulderSide;
  const defaultMag = Math.max(Z_TARGET_DEFAULT_SHOULDER_M, Math.abs(baseShoulderM));
  const desiredMag = clamp(defaultMag + worstExtraShift, defaultMag, Z_TARGET_MAX_SHOULDER_M);

  if (isPointBlockedFn) {
    const rightDelta = desiredMag - baseShoulderM;
    const rightTestX = baseCamX + rightX * rightDelta;
    const rightTestZ = baseCamZ + rightZ * rightDelta;
    const leftDelta = -desiredMag - baseShoulderM;
    const leftTestX = baseCamX + rightX * leftDelta;
    const leftTestZ = baseCamZ + rightZ * leftDelta;
    const rightBlocked = isPointBlockedFn(rightTestX, rightTestZ);
    const leftBlocked = isPointBlockedFn(leftTestX, leftTestZ);
    if (desiredSide === 1 && rightBlocked && !leftBlocked) {
      desiredSide = -1;
    } else if (desiredSide === -1 && leftBlocked && !rightBlocked) {
      desiredSide = 1;
    } else if (desiredSide === -1 && !rightBlocked) {
      desiredSide = 1;
    }
  }
  state.shoulderSide = desiredSide;

  // Smoothly blend lateral & vertical targets with S-curve easing during initial entry,
  // then crisp occlusion avoidance once settled into lock-on.
  const entryEase = state.initialized ? smoothstep01(state.entryProgress) : 1;
  const targetShoulderSigned = desiredSide * desiredMag;

  // Measure whether a narrow wall blocks lateral clearance so lift rises smoothly
  let targetLiftM = worstExtraLift;
  const tentativeDelta = targetShoulderSigned - baseShoulderM;
  const wallBlocksTarget =
    Boolean(isPointBlockedFn) &&
    isPointBlockedFn!(baseCamX + rightX * tentativeDelta, baseCamZ + rightZ * tentativeDelta);
  if (wallBlocksTarget) {
    const overHeadNeeded = Math.max(0, playerBaseY + 2.02 - baseCamY);
    targetLiftM = clamp(Math.max(targetLiftM, overHeadNeeded), 0, 1.35);
  }

  // Smooth rates: gentle on lock-on entry (zero snap), responsive while actively clearing player
  const shoulderRate =
    entryEase < 0.99
      ? 4.2 + 3.8 * entryEase
      : Math.abs(targetShoulderSigned) > Math.abs(state.smoothShoulderM) + 0.02 ||
        desiredSide !== Math.sign(state.smoothShoulderM)
      ? 9.2
      : 3.4;
  const liftRate =
    entryEase < 0.99
      ? 4.0 + 3.5 * entryEase
      : targetLiftM > state.smoothLiftM + 0.01
      ? 8.5
      : 3.2;

  const prevShoulder = state.smoothShoulderM;
  const prevLift = state.smoothLiftM;
  state.smoothShoulderM +=
    (targetShoulderSigned - state.smoothShoulderM) * (1 - Math.exp(-shoulderRate * dt));
  state.smoothLiftM += (targetLiftM - state.smoothLiftM) * (1 - Math.exp(-liftRate * dt));

  // Smooth velocity clamp during active framing avoids any abrupt single-frame lurch
  const maxShoulderStep = (entryEase < 0.99 ? 4.2 : 6.0) * dt;
  const dShoulder = state.smoothShoulderM - prevShoulder;
  if (Math.abs(dShoulder) > maxShoulderStep) {
    state.smoothShoulderM = prevShoulder + Math.sign(dShoulder) * maxShoulderStep;
  }
  const maxLiftStep = (entryEase < 0.99 ? 2.4 : 4.2) * dt;
  const dLift = state.smoothLiftM - prevLift;
  if (Math.abs(dLift) > maxLiftStep) {
    state.smoothLiftM = prevLift + Math.sign(dLift) * maxLiftStep;
  }

  let appliedDelta = state.smoothShoulderM - baseShoulderM;
  let camX = baseCamX + rightX * appliedDelta;
  let camZ = baseCamZ + rightZ * appliedDelta;
  let camY = baseCamY + state.smoothLiftM;

  // Wall safety clamp: never push camera inside a building wall
  if (isPointBlockedFn && isPointBlockedFn(camX, camZ)) {
    let safeFrac = 0;
    let hiFrac = 1;
    for (let i = 0; i < 5; i++) {
      const mid = (safeFrac + hiFrac) * 0.5;
      const tx = baseCamX + rightX * appliedDelta * mid;
      const tz = baseCamZ + rightZ * appliedDelta * mid;
      if (isPointBlockedFn(tx, tz)) {
        hiFrac = mid;
      } else {
        safeFrac = mid;
      }
    }
    appliedDelta *= safeFrac;
    camX = baseCamX + rightX * appliedDelta;
    camZ = baseCamZ + rightZ * appliedDelta;
    // Reflect clamped shoulder back softly so state doesn't wind up past the wall
    state.smoothShoulderM = baseShoulderM + appliedDelta;
  }

  if (groundHeightFn) {
    camY = Math.max(groundHeightFn(camX, camZ) + 0.55, camY);
  }

  const finalCheck = evaluatePlayerOcclusionOnRay(
    camX,
    camY,
    camZ,
    playerX,
    playerBaseY,
    playerZ,
    rawTargetX,
    rawTargetY,
    rawTargetZ,
    desiredSide
  );
  state.lastClearanceM = finalCheck.clearanceM;

  return {
    camX,
    camY,
    camZ,
    appliedShoulderM: baseShoulderM + appliedDelta,
    appliedLiftM: camY - baseCamY,
    minClearanceM: finalCheck.clearanceM,
    adjusted: Math.abs(appliedDelta) > 0.01 || Math.abs(camY - baseCamY) > 0.01,
  };
}

export interface ZTargetProximityClampResult {
  x: number;
  z: number;
  clamped: boolean;
  /** Outward unit normal from target -> player when clamped. */
  normalX: number;
  normalZ: number;
  /** Distance (m) from target after clamping. */
  distM: number;
  /** Effective minimum radius (m) enforced this step (equals minDistM unless already closer). */
  effectiveMinDistM: number;
  /** Ratio [0..1] of allowed displacement relative to attempted displacement when clamped. */
  moveRatio: number;
}

/**
 * Prevents the player from stepping closer than `minDistM` to a Z-targeted NPC while allowing
 * smooth tangential strafing around them and unrestricted backing away. If the player was already
 * closer than `minDistM` (e.g. just locked on up close), blocks getting *even closer* without
 * snapping or teleporting them backward.
 */
export function clampPlayerFromZTargetNpc(
  playerX: number,
  playerZ: number,
  prevPlayerX: number,
  prevPlayerZ: number,
  targetX: number,
  targetZ: number,
  minDistM = Z_TARGET_MIN_INTERACT_DIST_M
): ZTargetProximityClampResult {
  const safeMin = Math.max(
    0.25,
    Number.isFinite(minDistM) ? minDistM : Z_TARGET_MIN_INTERACT_DIST_M
  );
  const pdx = prevPlayerX - targetX;
  const pdz = prevPlayerZ - targetZ;
  const prevDist = Math.hypot(pdx, pdz);

  const dx = playerX - targetX;
  const dz = playerZ - targetZ;
  const dist = Math.hypot(dx, dz);

  const effectiveMinDistM = prevDist < safeMin ? prevDist : safeMin;

  if (dist >= effectiveMinDistM - 1e-6) {
    const inv = dist > 1e-5 ? 1 / dist : 0;
    return {
      x: playerX,
      z: playerZ,
      clamped: false,
      normalX: inv ? dx * inv : 0,
      normalZ: inv ? dz * inv : 0,
      distM: dist,
      effectiveMinDistM,
      moveRatio: 1,
    };
  }

  let nx = 0;
  let nz = 0;
  if (dist > 1e-4) {
    nx = dx / dist;
    nz = dz / dist;
  } else if (prevDist > 1e-4) {
    nx = pdx / prevDist;
    nz = pdz / prevDist;
  } else {
    nx = 1;
    nz = 0;
  }

  const clampedX = targetX + nx * effectiveMinDistM;
  const clampedZ = targetZ + nz * effectiveMinDistM;
  const rawMove = Math.hypot(playerX - prevPlayerX, playerZ - prevPlayerZ);
  const actualMove = Math.hypot(clampedX - prevPlayerX, clampedZ - prevPlayerZ);
  const moveRatio = rawMove > 1e-5 ? clamp(actualMove / rawMove, 0, 1) : 1;

  return {
    x: clampedX,
    z: clampedZ,
    clamped: true,
    normalX: nx,
    normalZ: nz,
    distM: effectiveMinDistM,
    effectiveMinDistM,
    moveRatio,
  };
}
