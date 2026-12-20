import type * as THREE from 'three';

/**
 * Updates position, local matrix, and world matrix for pooled/frozen lights that
 * disable `matrixAutoUpdate` (or `matrixWorldAutoUpdate`).
 *
 * In Three.js, calling `updateMatrixWorld()` alone skips `updateMatrix()` when
 * `matrixAutoUpdate === false`, leaving the light stuck at the origin (0, 0, 0).
 */
export function syncFrozenLightPosition(
  obj: THREE.Object3D,
  x: number,
  y: number,
  z: number
): void {
  obj.position.set(x, y, z);
  applyFrozenTransform(obj);
}

export function syncFrozenLightFromVector(
  obj: THREE.Object3D,
  pos: THREE.Vector3
): void {
  obj.position.copy(pos);
  applyFrozenTransform(obj);
}

function applyFrozenTransform(obj: THREE.Object3D): void {
  obj.updateMatrix();
  if (obj.matrixWorldAutoUpdate) {
    obj.updateMatrixWorld();
    return;
  }
  if (obj.parent === null) {
    obj.matrixWorld.copy(obj.matrix);
  } else {
    obj.matrixWorld.multiplyMatrices(obj.parent.matrixWorld, obj.matrix);
  }
  obj.matrixWorldNeedsUpdate = false;
}
