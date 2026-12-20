import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGpsRoute,
  GPS_REROUTE_DISTANCE_M,
  updateGpsRouteProgress,
} from './gps.ts';
import { haversineMeters, metersXZToLatLng } from './geo.ts';
import type { LatLng } from './types.ts';

function pt(x: number, z: number): LatLng {
  return metersXZToLatLng(x, z);
}

test('gps: progressively trims passed segments and never points back to start', () => {
  const start = pt(0, 0);
  const turn1 = pt(0, 60);
  const turn2 = pt(80, 60);
  const dest = pt(80, 140);
  let route: LatLng[] = [start, turn1, turn2, dest];

  // Move partway along first leg (0 -> 60)
  const p1 = pt(0, 25);
  route = updateGpsRouteProgress(route, p1, dest);
  assert.equal(route.length, 4);
  assert.ok(haversineMeters(route[0], p1) < 0.01);
  assert.ok(haversineMeters(route[1], turn1) < 0.01);

  // Move past turn1 onto second leg (toward turn2)
  const p2 = pt(20, 60);
  route = updateGpsRouteProgress(route, p2, dest);
  assert.equal(route.length, 3, 'turn1 must be trimmed once player is on leg 2');
  assert.ok(haversineMeters(route[0], p2) < 0.01);
  assert.ok(haversineMeters(route[1], turn2) < 0.01);
  assert.ok(haversineMeters(route[2], dest) < 0.01);

  // Move again along second leg — route must stay anchored at player -> turn2 -> dest, never back to turn1
  const p3 = pt(55, 60);
  route = updateGpsRouteProgress(route, p3, dest);
  assert.equal(route.length, 3);
  assert.ok(haversineMeters(route[0], p3) < 0.01);
  assert.ok(haversineMeters(route[1], turn2) < 0.01);

  // Pass turn2 onto final leg
  const p4 = pt(80, 95);
  route = updateGpsRouteProgress(route, p4, dest);
  assert.equal(route.length, 2, 'only player and destination remain on final leg');
  assert.ok(haversineMeters(route[0], p4) < 0.01);
  assert.ok(haversineMeters(route[1], dest) < 0.01);
});

test('gps: skips intermediate node when player is standing directly on it', () => {
  const start = pt(0, 0);
  const corner = pt(0, 50);
  const dest = pt(60, 50);
  const route = updateGpsRouteProgress([start, corner, dest], pt(0, 50.2), dest);
  assert.equal(route.length, 2);
  assert.ok(haversineMeters(route[1], dest) < 0.01);
});

test('gps: avoids pointing backward to start on frame 0 when route starts with a hook', () => {
  const origin = pt(0, 20);
  const behindNode = pt(0, 0);
  const aheadNode = pt(0, 80);
  const dest = pt(50, 80);
  const route = updateGpsRouteProgress([origin, behindNode, aheadNode, dest], origin, dest);
  assert.equal(route.length, 3, 'backward start node must be skipped immediately');
  assert.ok(haversineMeters(route[1], aheadNode) < 0.01);
});

test('gps: reroutes automatically when player strays off the route', () => {
  const start = pt(0, 0);
  const mid = pt(0, 100);
  const dest = pt(100, 100);
  const farAway = pt(GPS_REROUTE_DISTANCE_M + 80, -40);
  const rerouted = updateGpsRouteProgress([start, mid, dest], farAway, dest);
  assert.ok(rerouted.length >= 2);
  assert.ok(haversineMeters(rerouted[0], farAway) < 1);
  assert.ok(haversineMeters(rerouted[rerouted.length - 1], dest) < 1);
});

test('gps: buildGpsRoute returns valid route from origin to destination over Caldas graph', () => {
  const origin = pt(0, 0);
  const dest = pt(200, 200);
  const route = buildGpsRoute(origin, dest);
  assert.ok(route.length >= 2);
  assert.ok(haversineMeters(route[0], origin) < 1);
  assert.ok(haversineMeters(route[route.length - 1], dest) < 1);
});
