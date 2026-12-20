export interface BuildingShadowContext {
  /** World X coordinate of the directional shadow map target (typically player/focus) */
  focusX: number;
  /** World Z coordinate of the directional shadow map target (typically player/focus) */
  focusZ: number;
  /** Unit/near-unit vector X pointing toward the directional light (sun/moon) */
  sunDirX: number;
  /** Unit/near-unit vector Z pointing toward the directional light (sun/moon) */
  sunDirZ: number;
}

/**
 * Returns true when a building chunk bounding sphere can cast a directional shadow
 * onto the ground inside the active shadow frustum — even if the building itself is
 * completely outside the camera frustum (behind or beside the camera).
 */
export function shouldBuildingChunkCastShadow(
  centerX: number,
  centerZ: number,
  radius: number,
  focusX: number,
  focusZ: number,
  sunDirX: number,
  sunDirZ: number,
  shadowFrustumM: number,
  shadowCastDistM: number,
  shadowsEnabled: boolean
): boolean {
  if (!shadowsEnabled) return false;

  const dx = centerX - focusX;
  const dz = centerZ - focusZ;

  // Always include chunks overlapping or immediately surrounding the ortho shadow box
  const nearBox = shadowFrustumM + radius + 12;
  if (Math.abs(dx) <= nearBox && Math.abs(dz) <= nearBox) {
    return true;
  }

  // Sunward corridor: catch taller buildings located outside the camera view or shadow box
  // that stand between the sun and the ground in front of the player.
  const hLen = Math.hypot(sunDirX, sunDirZ);
  if (hLen < 0.05) {
    return dx * dx + dz * dz <= nearBox * nearBox;
  }

  const hx = sunDirX / hLen;
  const hz = sunDirZ / hLen;

  // Signed distance along horizontal ray pointing TOWARD the sun (+ = sunward, - = opposite side)
  const along = dx * hx + dz * hz;
  if (along < -(shadowFrustumM + radius + 12)) return false;
  if (along > shadowCastDistM + radius) return false;

  // Perpendicular distance from the sun ray passing through the shadow focus point
  const perp = Math.abs(dx * -hz + dz * hx);
  const halfWidth = shadowFrustumM * 1.42 + radius + 12;
  return perp <= halfWidth;
}
