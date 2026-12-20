import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  syncFrozenLightFromVector,
  syncFrozenLightPosition,
} from './lightTransform';

test('syncFrozenLightPosition updates matrixWorld even when matrixAutoUpdate is false', () => {
  const light = new THREE.SpotLight(0xfff4d6, 1, 24, 0.4, 0.68, 1.0);
  light.matrixAutoUpdate = false;
  light.updateMatrixWorld();

  syncFrozenLightPosition(light, 12.5, 3.25, -44.0);
  assert.deepEqual(light.matrix.elements.slice(12, 15), [12.5, 3.25, -44.0]);
  assert.deepEqual(light.matrixWorld.elements.slice(12, 15), [12.5, 3.25, -44.0]);

  syncFrozenLightFromVector(light, new THREE.Vector3(-8.0, 1.5, 19.25));
  assert.deepEqual(light.matrix.elements.slice(12, 15), [-8.0, 1.5, 19.25]);
  assert.deepEqual(light.matrixWorld.elements.slice(12, 15), [-8.0, 1.5, 19.25]);
});

test('syncFrozenLightPosition updates matrixWorld even when both matrixAutoUpdate and matrixWorldAutoUpdate are false', () => {
  const group = new THREE.Group();
  group.position.set(10, 2, -5);
  group.updateMatrixWorld(true);

  const pt = new THREE.PointLight(0xffcb6b, 5, 22, 1.85);
  pt.matrixAutoUpdate = false;
  pt.matrixWorldAutoUpdate = false;
  group.add(pt);

  syncFrozenLightPosition(pt, 3, 4, 5);
  assert.deepEqual(pt.matrix.elements.slice(12, 15), [3, 4, 5]);
  assert.deepEqual(pt.matrixWorld.elements.slice(12, 15), [13, 6, 0]);
});

test('SpotLight and target with matrixAutoUpdate=false point strictly away from vehicle origin after sync', () => {
  const light = new THREE.SpotLight(0xff0000, 3, 6.2, 0.72, 0.82, 2.0);
  const target = new THREE.Object3D();
  light.target = target;
  light.matrixAutoUpdate = false;
  target.matrixAutoUpdate = false;

  syncFrozenLightPosition(light, 100, 1.1, 200);
  syncFrozenLightPosition(target, 96.4, 0.3, 200);

  const lightWorld = new THREE.Vector3().setFromMatrixPosition(light.matrixWorld);
  const targetWorld = new THREE.Vector3().setFromMatrixPosition(target.matrixWorld);
  assert.ok(lightWorld.distanceTo(targetWorld) > 3.5);
  assert.equal(lightWorld.x, 100);
  assert.equal(targetWorld.x, 96.4);
});
