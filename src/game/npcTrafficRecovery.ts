import {
  CALDAS_ROAD_NODES,
  findNearestDrivableSegmentXZ,
  findPursuitRoadNodeChain,
  getRightLaneOffsetForSegment,
  getRoadNodeById,
  getRoadSegmentBetween,
  isLineBlockedByBuildingXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
} from './geo';
import { normalizeAngle } from './vehicleQueries';
import type { Vehicle } from './types';

export interface NpcRecoveryPlan {
  routeIds: string[];
  prevNodeId: string;
  targetNodeId: string;
  goalPrevNodeId: string;
  goalTargetNodeId: string;
}

export interface NpcDrivingInputs {
  throttle: number;
  steer: number;
  handbrake: boolean;
}

export interface NpcRecoveryOptions {
  /**
   * Only allow flipping to the opposite lane / travel direction when the driver
   * is actively fleeing an attack (e.g. gunshots, shattered window, fire).
   * For normal crashes or shoves, NPCs always return to their original road and direction.
   */
  allowFlipDirection?: boolean;
}

export const NPC_RECOVERY_DIST_M = 3.8;
export const NPC_RECOVERY_HEADING_RAD = 1.18;
export const NPC_RECOVERY_LAT_SPEED_MPS = 1.8;
export const NPC_RECOVERY_YAW_VEL_RPS = 0.55;

export const NPC_RECOVERED_DIST_M = 2.4;
export const NPC_RECOVERED_HEADING_RAD = 0.54;
export const NPC_RECOVERED_LAT_SPEED_MPS = 1.15;
export const NPC_RECOVERED_YAW_VEL_RPS = 0.42;

/**
 * Determines whether an NPC driver was pushed, bumped, spun, or pushed off-lane
 * enough to require real pathfinding recovery back onto the road network.
 */
export function shouldTriggerNpcRoadRecovery(
  v: Pick<Vehicle, 'lateralSpeed' | 'yawVel' | 'aiNeedsRecoveryAfterStun'>,
  distToLaneM: number,
  headingDiffRad: number
): boolean {
  if (v.aiNeedsRecoveryAfterStun) return true;
  if (Math.abs(v.lateralSpeed) > NPC_RECOVERY_LAT_SPEED_MPS) return true;
  if (Math.abs(v.yawVel ?? 0) > NPC_RECOVERY_YAW_VEL_RPS) return true;
  if (distToLaneM > NPC_RECOVERY_DIST_M) return true;
  if (Math.abs(headingDiffRad) > NPC_RECOVERY_HEADING_RAD) return true;
  return false;
}

/**
 * Returns true once a recovering NPC has physically driven and settled back onto
 * its road lane using normal vehicle dynamics.
 */
export function isNpcRecoveredOnLane(
  v: Pick<Vehicle, 'lateralSpeed' | 'yawVel'>,
  distToLaneM: number,
  headingDiffRad: number
): boolean {
  return (
    distToLaneM <= NPC_RECOVERED_DIST_M &&
    Math.abs(headingDiffRad) <= NPC_RECOVERED_HEADING_RAD &&
    Math.abs(v.lateralSpeed) < NPC_RECOVERED_LAT_SPEED_MPS &&
    Math.abs(v.yawVel ?? 0) < NPC_RECOVERED_YAW_VEL_RPS
  );
}

function buildAStarRecoveryChain(
  v: Pick<Vehicle, 'lat' | 'lng' | 'heading'>,
  vx: number,
  vz: number,
  targetNodeId: string
): string[] {
  const targetNode = getRoadNodeById(targetNodeId);
  if (!targetNode) return [targetNodeId];
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  const destLL = metersXZToLatLng(lngToX(targetNode.lng), latToZ(targetNode.lat));
  const chain = findPursuitRoadNodeChain(v, destLL);
  const routeIds = chain.map((n) => n.id);
  if (routeIds.length === 0) {
    routeIds.push(targetNode.id);
  } else if (routeIds[routeIds.length - 1] !== targetNode.id) {
    routeIds.push(targetNode.id);
  }
  // Skip the very first node if it sits right behind the vehicle and a second node is ahead
  if (routeIds.length > 1) {
    const n0 = getRoadNodeById(routeIds[0]);
    const n1 = getRoadNodeById(routeIds[1]);
    if (n0 && n1) {
      const d0 = Math.hypot(lngToX(n0.lng) - vx, latToZ(n0.lat) - vz);
      const dot0 = (lngToX(n0.lng) - vx) * fwdX + (latToZ(n0.lat) - vz) * fwdZ;
      const dot1 = (lngToX(n1.lng) - vx) * fwdX + (latToZ(n1.lat) - vz) * fwdZ;
      if (d0 < 8.5 || (dot0 < -2.0 && dot1 > 1.0)) {
        routeIds.shift();
      }
    }
  }
  return routeIds;
}

/**
 * Builds a real road-network recovery route from an arbitrary displaced world
 * position. By default, NPCs ALWAYS return to the original road segment and
 * travel direction they were following — even if spun 180 degrees in a crash.
 * Only when `allowFlipDirection` is true (under gunfire/attack panic) may they
 * pick whichever lane direction lets them escape fastest.
 */
export function planNpcRoadRecoveryRoute(
  v: Pick<
    Vehicle,
    | 'lat'
    | 'lng'
    | 'heading'
    | 'aiPrevNodeId'
    | 'aiTargetNodeId'
    | 'aiRecoveryGoalPrevNodeId'
    | 'aiRecoveryGoalTargetNodeId'
  >,
  vx: number,
  vz: number,
  opts?: NpcRecoveryOptions
): NpcRecoveryPlan {
  const allowFlip = Boolean(opts?.allowFlipDirection);
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);

  // 1. Default crash/bump recovery: preserve original road & travel direction!
  if (!allowFlip) {
    const origPrevId = v.aiRecoveryGoalPrevNodeId ?? v.aiPrevNodeId;
    const origTargetId = v.aiRecoveryGoalTargetNodeId ?? v.aiTargetNodeId;
    const origPrev = origPrevId ? getRoadNodeById(origPrevId) : undefined;
    const origTarget = origTargetId ? getRoadNodeById(origTargetId) : undefined;
    const origSeg =
      origPrev && origTarget && origPrev.id !== origTarget.id
        ? getRoadSegmentBetween(origPrev.id, origTarget.id)
        : undefined;

    if (origPrev && origTarget && origSeg) {
      const pax = lngToX(origPrev.lng);
      const paz = latToZ(origPrev.lat);
      const pbx = lngToX(origTarget.lng);
      const pbz = latToZ(origTarget.lat);
      const dx = pbx - pax;
      const dz = pbz - paz;
      const segLen = Math.hypot(dx, dz) || 1;
      const uX = dx / segLen;
      const uZ = dz / segLen;
      const proj = Math.max(0, Math.min(segLen, (vx - pax) * uX + (vz - paz) * uZ));
      const projX = pax + uX * proj;
      const projZ = paz + uZ * proj;
      const distToOrigCenter = Math.hypot(vx - projX, vz - projZ);

      const laneOff = getRightLaneOffsetForSegment(origSeg);
      const rejoinX = projX - uZ * laneOff;
      const rejoinZ = projZ + uX * laneOff;
      const blockedToLane = isLineBlockedByBuildingXZ(vx, vz, rejoinX, rejoinZ);

      if (distToOrigCenter <= 6.5 && !blockedToLane) {
        return {
          routeIds: [origTarget.id],
          prevNodeId: origPrev.id,
          targetNodeId: origTarget.id,
          goalPrevNodeId: origPrev.id,
          goalTargetNodeId: origTarget.id,
        };
      }

      // Displaced onto another street or behind a building: A* back to original target node
      const routeIds = buildAStarRecoveryChain(v, vx, vz, origTarget.id);
      const firstTarget = routeIds[0];
      return {
        routeIds,
        prevNodeId: firstTarget === origTarget.id ? origPrev.id : v.aiPrevNodeId,
        targetNodeId: firstTarget,
        goalPrevNodeId: origPrev.id,
        goalTargetNodeId: origTarget.id,
      };
    }
  }

  // 2. Escape / panic mode (under gunfire, window shot out, fire) or missing original segment:
  //    pick nearest drivable road aligned with the driver's current escape heading.
  const nearestSegHit = findNearestDrivableSegmentXZ(vx, vz);
  if (nearestSegHit) {
    const seg = nearestSegHit.seg;
    const nodeA = getRoadNodeById(seg.aId);
    const nodeB = getRoadNodeById(seg.bId);
    if (nodeA && nodeB) {
      const segAlign = nearestSegHit.dirX * fwdX + nearestSegHit.dirZ * fwdZ;
      const forwardIsB = segAlign >= 0;
      const prevNode = forwardIsB ? nodeA : nodeB;
      const targetNode = forwardIsB ? nodeB : nodeA;

      const laneOff = getRightLaneOffsetForSegment(seg);
      const uX = forwardIsB ? nearestSegHit.dirX : -nearestSegHit.dirX;
      const uZ = forwardIsB ? nearestSegHit.dirZ : -nearestSegHit.dirZ;
      const rejoinX = nearestSegHit.projX - uZ * laneOff;
      const rejoinZ = nearestSegHit.projZ + uX * laneOff;

      const blockedToLane = isLineBlockedByBuildingXZ(vx, vz, rejoinX, rejoinZ);
      const farOffRoad = nearestSegHit.dist > 5.0 || blockedToLane;

      if (farOffRoad) {
        const routeIds = buildAStarRecoveryChain(v, vx, vz, targetNode.id);
        const firstTarget = routeIds[0];
        return {
          routeIds,
          prevNodeId: firstTarget === targetNode.id ? prevNode.id : v.aiPrevNodeId,
          targetNodeId: firstTarget,
          goalPrevNodeId: prevNode.id,
          goalTargetNodeId: targetNode.id,
        };
      }

      return {
        routeIds: [targetNode.id],
        prevNodeId: prevNode.id,
        targetNodeId: targetNode.id,
        goalPrevNodeId: prevNode.id,
        goalTargetNodeId: targetNode.id,
      };
    }
  }

  // Fallback: route to the nearest connected road node
  const fallbackNode = getRoadNodeById(v.aiTargetNodeId) ?? CALDAS_ROAD_NODES[0];
  const prevFallback = v.aiPrevNodeId || fallbackNode.id;
  return {
    routeIds: [fallbackNode.id],
    prevNodeId: prevFallback,
    targetNodeId: fallbackNode.id,
    goalPrevNodeId: prevFallback,
    goalTargetNodeId: fallbackNode.id,
  };
}

/**
 * Computes distance from a vehicle at (vx, vz) to the right-hand lane centerline
 * of the active road segment (prevNode -> targetNode).
 */
export function computeDistanceToLaneCenter(
  vx: number,
  vz: number,
  prevNodeId: string,
  targetNodeId: string
): { distToLane: number; dirX: number; dirZ: number } {
  const targetNode = getRoadNodeById(targetNodeId) ?? CALDAS_ROAD_NODES[0];
  const tx = lngToX(targetNode.lng);
  const tz = latToZ(targetNode.lat);
  const prevNode = prevNodeId ? getRoadNodeById(prevNodeId) : undefined;
  const seg = prevNode ? getRoadSegmentBetween(prevNode.id, targetNode.id) : undefined;
  const laneOff = getRightLaneOffsetForSegment(seg);

  let segAx = vx;
  let segAz = vz;
  let segDx = tx - vx;
  let segDz = tz - vz;
  if (prevNode && prevNode.id !== targetNode.id) {
    const pax = lngToX(prevNode.lng);
    const paz = latToZ(prevNode.lat);
    const pdx = tx - pax;
    const pdz = tz - paz;
    if (pdx * pdx + pdz * pdz > 1) {
      segAx = pax;
      segAz = paz;
      segDx = pdx;
      segDz = pdz;
    }
  }
  const segLen = Math.hypot(segDx, segDz) || 1;
  const uX = segDx / segLen;
  const uZ = segDz / segLen;
  const laneX = -uZ * laneOff;
  const laneZ = uX * laneOff;

  const proj = Math.max(0, Math.min(segLen, (vx - segAx) * uX + (vz - segAz) * uZ));
  const closestX = segAx + uX * proj + laneX;
  const closestZ = segAz + uZ * proj + laneZ;
  return {
    distToLane: Math.hypot(vx - closestX, vz - closestZ),
    dirX: uX,
    dirZ: uZ,
  };
}

/**
 * Converts a target steering heading and target speed into pure player-identical
 * `{ throttle, steer, handbrake }` controls for `stepVehiclePhysics`.
 */
export function computeNpcDrivingInputs(params: {
  headingDiffRad: number;
  speed: number;
  lateralSpeed: number;
  yawVel: number;
  desiredSpeed: number;
  isMoto: boolean;
  isRecovering: boolean;
  reversing: boolean;
}): NpcDrivingInputs {
  const {
    headingDiffRad,
    speed,
    lateralSpeed,
    yawVel,
    desiredSpeed,
    isMoto,
    isRecovering,
    reversing,
  } = params;

  if (reversing) {
    const revSteer = Math.abs(headingDiffRad) > 0.08 ? -Math.sign(headingDiffRad) : 1;
    return {
      throttle: -0.78,
      steer: revSteer,
      handbrake: false,
    };
  }

  // Smooth PD steering so vehicles track lanes steadily through real tire/yaw physics
  const steerGain = isMoto ? 2.15 : 2.35;
  const yawDamp = isMoto ? 0.16 : 0.24;
  const rawSteer = headingDiffRad * steerGain - yawVel * yawDamp;
  const steer = Math.max(-1, Math.min(1, rawSteer));

  const absDiff = Math.abs(headingDiffRad);
  const absSpeed = Math.abs(speed);
  const isSkidding = Math.abs(lateralSpeed) > 2.1 || Math.abs(yawVel) > 0.7;

  // Hard stop (red light, yielding to player, or obstacle immediately ahead)
  if (desiredSpeed <= 0.05) {
    if (speed > 0.35) {
      return {
        throttle: -Math.min(1, 0.55 + speed * 0.12),
        steer: absSpeed > 1.2 ? steer * 0.5 : 0,
        handbrake: speed < 1.35,
      };
    }
    if (speed < -0.35) {
      return {
        throttle: Math.min(1, 0.55 + Math.abs(speed) * 0.12),
        steer: 0,
        handbrake: Math.abs(speed) < 1.35,
      };
    }
    return {
      throttle: 0,
      steer: 0,
      handbrake: true,
    };
  }

  // Slowing down toward a lower speed target (approaching curve, car ahead, red light)
  if (speed > desiredSpeed + 0.55) {
    const overspeed = speed - desiredSpeed;
    return {
      throttle: -Math.min(0.95, 0.22 + overspeed * 0.14),
      steer,
      handbrake: false,
    };
  }

  // While still carrying sideways slip or rotation from a crash, lift throttle briefly
  // and let tires regain grip naturally before re-accelerating onto the path!
  if (isRecovering && isSkidding) {
    return {
      throttle: 0,
      steer,
      handbrake: false,
    };
  }

  // Smooth proportional throttle control up to desiredSpeed
  const speedDeficit = desiredSpeed - speed;
  let throttle = Math.max(0, Math.min(1, 0.26 + speedDeficit * 0.18));

  // Cornering / recovery modulation so NPCs don't mash full gas sideways
  if (absDiff > 1.15) {
    throttle = Math.min(throttle, 0.42);
  } else if (absDiff > 0.65) {
    throttle = Math.min(throttle, 0.62);
  } else if (absDiff > 0.35) {
    throttle = Math.min(throttle, 0.82);
  }

  if (isRecovering && absDiff > 0.45) {
    throttle = Math.min(throttle, 0.55);
  }

  // Avoid overshooting desiredSpeed while cruising
  if (speed >= desiredSpeed - 0.15) {
    throttle = Math.min(throttle, 0.2);
  }

  return {
    throttle,
    steer,
    handbrake: false,
  };
}
