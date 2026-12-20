import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILDING_STYLE_ID,
  computeBuildingArchSpec,
  computeLodWallWindowParams,
  edgeOutwardNormal,
  emitEdgeArchitecturalDetails,
  emitRooftopDetails,
  ensureOutwardPolygonWinding,
  expandPolygonOutward,
  pushHorizontalStripQuad,
  pushLodWallWindowQuad,
  pushLodWindowSkip,
  pushVerticalQuad,
  type ArchLayerBuffer,
} from './buildingArchitecture';

function makeBuf(): ArchLayerBuffer {
  return { pos: [], norm: [], uv: [], col: [], matParams: [] };
}

function triangleNormalY(pos: number[], triIdx: number): number {
  const o = triIdx * 9;
  const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
  const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
  const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  return uz * vx - ux * vz;
}

function triangleNormalDot(pos: number[], triIdx: number, nx: number, ny: number, nz: number): number {
  const o = triIdx * 9;
  const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
  const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
  const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const fnx = uy * vz - uz * vy;
  const fny = uz * vx - ux * vz;
  const fnz = ux * vy - uy * vx;
  return fnx * nx + fny * ny + fnz * nz;
}

test('computeBuildingArchSpec differentiates colonial, brick, modern, industrial, and church styles', () => {
  const colonial = computeBuildingArchSpec('b1', 'colonial', 10, 12, 9, 3);
  const modern = computeBuildingArchSpec('b2', 'modern', 12, 14, 15, 5);
  const industrial = computeBuildingArchSpec('b3', 'industrial', 16, 18, 8, 2);
  const church = computeBuildingArchSpec('b4', 'church', 24, 30, 19, 5);

  assert.equal(colonial.styleId, BUILDING_STYLE_ID.colonial);
  assert.equal(colonial.isPitched, true);
  assert.ok(colonial.eaveOut >= 0.35);
  assert.equal(colonial.hasBalconies, true);

  assert.equal(modern.isPitched, false);
  assert.ok(modern.parapetHeight >= 0.6);
  assert.equal(modern.hasRooftopDetails, true);

  assert.equal(industrial.hasPilasters, false);
  assert.equal(industrial.hasRooftopDetails, true);

  assert.ok(church.corniceOut > colonial.corniceOut);
  assert.ok(church.eaveOut > colonial.eaveOut);
});

test('vertical and horizontal architectural quads emit outward CCW winding matching stated normals', () => {
  const square = ensureOutwardPolygonWinding([
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]);

  for (let i = 0; i < square.length; i++) {
    const a = square[i];
    const c = square[(i + 1) % square.length];
    const { nx, nz } = edgeOutwardNormal(a[0], a[1], c[0], c[1]);

    const vBuf = makeBuf();
    pushVerticalQuad(vBuf, a[0], a[1], c[0], c[1], 0, 5, nx, nz, { r: 1, g: 1, b: 1 });
    assert.ok(triangleNormalDot(vBuf.pos, 0, nx, 0, nz) > 0, `vertical tri 0 inverted on edge ${i}`);
    assert.ok(triangleNormalDot(vBuf.pos, 1, nx, 0, nz) > 0, `vertical tri 1 inverted on edge ${i}`);

    const upBuf = makeBuf();
    pushHorizontalStripQuad(
      upBuf,
      a[0], a[1], c[0], c[1],
      a[0] + nx * 0.4, a[1] + nz * 0.4,
      c[0] + nx * 0.4, c[1] + nz * 0.4,
      5,
      true,
      { r: 1, g: 1, b: 1 }
    );
    assert.ok(triangleNormalY(upBuf.pos, 0) > 0, `up cap tri 0 inverted on edge ${i}`);
    assert.ok(triangleNormalY(upBuf.pos, 1) > 0, `up cap tri 1 inverted on edge ${i}`);

    const downBuf = makeBuf();
    pushHorizontalStripQuad(
      downBuf,
      a[0], a[1], c[0], c[1],
      a[0] + nx * 0.4, a[1] + nz * 0.4,
      c[0] + nx * 0.4, c[1] + nz * 0.4,
      4.5,
      false,
      { r: 1, g: 1, b: 1 }
    );
    assert.ok(triangleNormalY(downBuf.pos, 0) < 0, `soffit tri 0 inverted on edge ${i}`);
    assert.ok(triangleNormalY(downBuf.pos, 1) < 0, `soffit tri 1 inverted on edge ${i}`);
  }
});

test('emitEdgeArchitecturalDetails and emitRooftopDetails produce aligned buffer lengths with no NaN', () => {
  const buf = makeBuf();
  const spec = computeBuildingArchSpec('bldg-test', 'modern', 12, 12, 12, 4);
  const { nx, nz, len } = edgeOutwardNormal(0, 0, 12, 0);

  emitEdgeArchitecturalDetails(
    buf, 0, 0, 12, 0, nx, nz, len,
    -0.5, 0, 12, 1.55, 4, spec, 0,
    0.8, 0.78, 0.75, 0.3, 0.35, 0.4
  );
  emitRooftopDetails(buf, 6, 6, 12.35, 12, 12, 0, spec, 0.8, 0.78, 0.75);

  const verts = buf.pos.length / 3;
  assert.ok(verts > 100);
  assert.equal(buf.norm.length, verts * 3);
  assert.equal(buf.uv.length, verts * 2);
  assert.equal(buf.col.length, verts * 3);
  assert.equal(buf.matParams.length, verts * 2);
  for (let i = 0; i < buf.pos.length; i++) {
    assert.ok(Number.isFinite(buf.pos[i]), 'non-finite vertex position');
  }
  for (let i = 0; i < buf.norm.length; i++) {
    assert.ok(Number.isFinite(buf.norm[i]), 'non-finite vertex normal');
  }
});

test('expandPolygonOutward grows polygon footprint consistently with clamped miters', () => {
  const square = ensureOutwardPolygonWinding([
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]);
  const expanded = expandPolygonOutward(square, 0.5);
  assert.equal(expanded.length, 4);
  const minX = Math.min(...expanded.map((p) => p[0]));
  const maxX = Math.max(...expanded.map((p) => p[0]));
  const minZ = Math.min(...expanded.map((p) => p[1]));
  const maxZ = Math.max(...expanded.map((p) => p[1]));
  assert.ok(Math.abs(minX - -0.5) < 0.01);
  assert.ok(Math.abs(maxX - 10.5) < 0.01);
  assert.ok(Math.abs(minZ - -0.5) < 0.01);
  assert.ok(Math.abs(maxZ - 10.5) < 0.01);
});

test('computeLodWallWindowParams aligns bay counts with LOD0 and skips narrow walls or roofs', () => {
  const narrow = computeLodWallWindowParams(2.2, -0.5, 9, 0, 9, 3);
  assert.equal(narrow.vMax, -1);
  assert.equal(narrow.bayCount, 0);

  const shortWall = computeLodWallWindowParams(8, -0.5, 2.2, 0, 2.2, 1);
  assert.equal(shortWall.vMax, -1);

  const facade = computeLodWallWindowParams(10, -0.6, 12, 0, 12, 4);
  assert.equal(facade.bayCount, 6);
  assert.ok(facade.vBot < 0);
  assert.ok(facade.vTop === 4);
  assert.ok(facade.vMax > 3.5 && facade.vMax < 4.0);

  // LOD2 uses topY for vMax even when lod2TopY is slightly taller
  const lod2Facade = computeLodWallWindowParams(10, -0.6, 12.8, 0, 12, 4);
  assert.equal(lod2Facade.vMax, facade.vMax);
  assert.ok(lod2Facade.vTop > facade.vTop);

  const buf: number[] = [];
  pushLodWallWindowQuad(buf, facade);
  pushLodWindowSkip(buf, 3);
  assert.equal(buf.length, (6 + 3) * 3);
  // Roof skip vertices must all have vMax = -1
  assert.equal(buf[6 * 3 + 2], -1);
  assert.equal(buf[8 * 3 + 2], -1);
});

