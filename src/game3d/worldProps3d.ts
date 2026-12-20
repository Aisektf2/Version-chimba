import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { syncFrozenLightPosition } from './lightTransform';
import {
  REAL_GREEN_AREAS,
  REAL_ROAD_WAYS,
  REAL_WATERWAYS,
} from '../game/caldasRealMapData';
import {
  CALDAS_BUILDINGS,
  CALDAS_KIOSCO_XZ,
  CALDAS_ROAD_NODES,
  MEDELLIN_RIVER_SURFACE_OFFSET,
  PARQUE_PRINCIPAL_POLY,
  SURFACE_PARK_HEIGHT,
  SURFACE_SIDEWALK_HEIGHT,
  asphaltYOffsetForRoadClass,
  getRoadNodeById,
  groundHeightAtXZ,
  hasWaterwayNearTileXZ,
  isNearAnyRoadXZ,
  isPointOnDrivableAsphaltXZ,
  latLngToMetersXZ,
  latToZ,
  lngToX,
  queryStaticCollidersNear,
  riverChannelDepthAtXZ,
  terrainVisualHeightAtXZ,
} from '../game/geo';
import { CALDAS_SIGNALIZED_NODES, getSignalStateAt, type SignalColor } from '../game/trafficSignals';
import type { TrafficSignalPole } from '../game/trafficSignalPoles';
import {
  STREET_LAMP_ARM_REACH_M,
  STREET_LAMP_CURB_OFFSET_M,
  STREET_LAMP_LENS_HEIGHT_M,
  buildCaldasStreetLamps,
  computeStreetSpotLightFade,
  selectClosestStreetLampsInPlace,
} from '../game/streetLamps';
import type { EffectiveRenderBudgets } from '../game/graphicsSettings';
import {
  applyAirborneStreamingBudgetsInPlace,
  computeAirborneFactor,
  type AirborneStreamingRanges,
  type BaseStreamingRanges,
} from './airborneLod';
import {
  shouldBuildingChunkCastShadow,
  type BuildingShadowContext,
} from '../game/buildingShadowCull';
import type { CaldasPlace, LatLng } from '../game/types';
import {
  evaluateSingleRampRiseAtXZ,
  getActiveOutskirtsRamps,
  isNearAnyRampCorridorXZ,
} from '../game/ramps';
import { compressCanvasToTexture, type TextureCompressionCaps } from './textureCompression';
import { createWorldTextures } from './textures3d';
import { createDistantSkylineLayer } from './distantSkyline3d';
import {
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
  type ArchLayerBuffer,
} from './buildingArchitecture';
import {
  createBuildingLightingUniforms,
  enhanceBuildingLodMaterial,
  enhanceBuildingMaterial,
  enhanceBuildingWindowMaterial,
  enhanceWorldStandardMaterial,
} from './worldShaderEnhancer';

export interface BuildingGlobalLightingInput {
  sunDirX: number;
  sunDirY: number;
  sunDirZ: number;
  sunR: number;
  sunG: number;
  sunB: number;
  skyTopR: number;
  skyTopG: number;
  skyTopB: number;
  horizonR: number;
  horizonG: number;
  horizonB: number;
  groundBounceR: number;
  groundBounceG: number;
  groundBounceB: number;
  twilight01: number;
}

export interface WorldProps3D {
  updateDynamicMarkers: (
    timeSec: number,
    activeRoute: LatLng[],
    beaconTarget: LatLng | null,
    beaconColor: string,
    nearbyRingXZ: { x: number; z: number } | null,
    nightAmount: number,
    playerXZ?: { x: number; z: number },
    rainAmount?: number,
    maxStreetLights?: number
  ) => void;
  syncTrafficSignalPoles: (poles: ReadonlyArray<TrafficSignalPole>) => void;
  updateWorldStreaming: (
    cameraOrPos: THREE.Camera | THREE.Vector3,
    budgets: EffectiveRenderBudgets,
    shadowsEnabled: boolean,
    dynamicLodScale?: number,
    shadowCtx?: BuildingShadowContext
  ) => { visibleChunks: number; totalChunks: number };
  setTextureAnisotropy: (anisotropy: number) => void;
  setGlobalLightTint: (r: number, g: number, b: number) => void;
  setBuildingGlobalLighting: (input: BuildingGlobalLightingInput) => void;
  setLivePlaces: (places: CaldasPlace[]) => void;
  setPrewarmVisibility: (active: boolean) => void;
  getAirborneFactor: () => number;
  rebuildRamps: () => void;
  dispose: () => void;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = g.index ? g.toNonIndexed() : g;
  if (!nonIndexed.getAttribute('normal')) nonIndexed.computeVertexNormals();
  if (!nonIndexed.getAttribute('uv')) {
    const count = nonIndexed.getAttribute('position').count;
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (nonIndexed !== g) g.dispose();
  return nonIndexed;
}

function makeCaldasSignTexture(
  caps: TextureCompressionCaps,
  maxAnisotropy: number
): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8f4ec';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#059669';
  ctx.fillRect(0, 0, 512, 14);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 114, 512, 14);

  const letters = [
    { ch: 'C', col: '#047857' },
    { ch: 'A', col: '#d97706' },
    { ch: 'L', col: '#1d4ed8' },
    { ch: 'D', col: '#dc2626' },
    { ch: 'A', col: '#059669' },
    { ch: 'S', col: '#b45309' },
  ];
  ctx.font = '900 74px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  letters.forEach((l, idx) => {
    const x = 66 + idx * 76;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.fillText(l.ch, x + 3, 66);
    ctx.fillStyle = l.col;
    ctx.fillText(l.ch, x, 63);
  });

  return compressCanvasToTexture(canvas, {
    isColor: true,
    anisotropy: Math.min(4, maxAnisotropy),
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    caps,
    flipY: true,
  });
}

function pushQuad(
  pos: number[],
  norm: number[],
  uv: number[],
  col: number[],
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  yTop1: number,
  yTop2: number,
  nx: number,
  nz: number,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  r: number,
  g: number,
  b: number,
  aoBot = 1,
  aoTop = 1
): void {
  pos.push(
    x1, y1, z1,
    x2, yTop2, z2,
    x2, y2, z2,
    x1, y1, z1,
    x1, yTop1, z1,
    x2, yTop2, z2
  );
  for (let i = 0; i < 6; i++) {
    norm.push(nx, 0, nz);
  }
  col.push(
    r * aoBot, g * aoBot, b * aoBot,
    r * aoTop, g * aoTop, b * aoTop,
    r * aoBot, g * aoBot, b * aoBot,
    r * aoBot, g * aoBot, b * aoBot,
    r * aoTop, g * aoTop, b * aoTop,
    r * aoTop, g * aoTop, b * aoTop
  );
  uv.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1);
}

interface EnvLayerBuf {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
}

function makeEnvLayerBuf(): EnvLayerBuf {
  return { pos: [], norm: [], uv: [], col: [] };
}

type EnvLayerKey =
  | 'riverBank'
  | 'riverWater'
  | 'medellinWater'
  | 'sidewalk'
  | 'roadMinor'
  | 'roadMajor'
  | 'cap'
  | 'plaza'
  | 'park'
  | 'pitch';

interface EnvChunkBuffers {
  riverBank: EnvLayerBuf;
  riverWater: EnvLayerBuf;
  medellinWater: EnvLayerBuf;
  sidewalk: EnvLayerBuf;
  roadMinor: EnvLayerBuf;
  roadMajor: EnvLayerBuf;
  cap: EnvLayerBuf;
  plaza: EnvLayerBuf;
  park: EnvLayerBuf;
  pitch: EnvLayerBuf;
}

export function createCaldasWorldProps3D(
  scene: THREE.Scene,
  maxAnisotropy: number,
  compressionCaps: TextureCompressionCaps = { s3tc: false, s3tcSrgb: false }
): WorldProps3D {
  const textures = createWorldTextures(maxAnisotropy, compressionCaps);
  const disposables: Array<{ dispose: () => void }> = [];
  const worldGroup = new THREE.Group();
  worldGroup.matrixAutoUpdate = false;
  worldGroup.updateMatrix();
  scene.add(worldGroup);

  const worldNightBlendUniform = { value: 0 };

  const distantSkyline = createDistantSkylineLayer(
    worldGroup,
    CALDAS_BUILDINGS,
    maxAnisotropy,
    compressionCaps
  );

  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Pre-allocated frustum & sphere helpers for zero-GC streaming
  const _projScreenMatrix = new THREE.Matrix4();
  const _frustum = new THREE.Frustum();
  const _sphere = new THREE.Sphere();
  const _camPos = new THREE.Vector3();

  // ---------------------------------------------------------------------------
  // 1. CHUNKED VALLEY TERRAIN (140m tiles + outer skirt) + MOUNTAIN RING
  // ---------------------------------------------------------------------------
  const TERRAIN_WORLD_SPAN = 3100;
  const TERRAIN_HALF = 1550;
  const TERRAIN_INNER_LIMIT = 980;
  const TERRAIN_TILE_SIZE = 140;
  const terrainMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: textures.grassMap,
        bumpMap: textures.grassBump,
        bumpScale: 0.24,
        roughness: 0.92,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: 4,
        polygonOffsetUnits: 4,
      }),
      { cavityAo: 0.24, vertexAoIndirectBoost: 0.28, nightBlendUniform: worldNightBlendUniform }
    )
  );

  interface TerrainChunkRig {
    mesh: THREE.Mesh;
    centerX: number;
    centerY: number;
    centerZ: number;
    radius: number;
    attached: boolean;
    isSkirt: boolean;
  }
  const terrainChunks: TerrainChunkRig[] = [];

  const urbanGroundCol = new THREE.Color('#8e887e');
  const lowGrassCol = new THREE.Color('#5c8a47');
  const highGrassCol = new THREE.Color('#436936');
  const riverRockCol = new THREE.Color('#5e574f');
  const riverBedCol = new THREE.Color('#383632');
  const tmpColor = new THREE.Color();

  const buildTerrainPatch = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    segsX: number,
    segsZ: number,
    isSkirt: boolean
  ) => {
    const cols = segsX + 1;
    const rows = segsZ + 1;
    const vertCount = cols * rows;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);
    const indices = new Uint16Array(segsX * segsZ * 6);

    const stepX = (x1 - x0) / segsX;
    const stepZ = (z1 - z0) / segsZ;
    const heightFn = isSkirt ? groundHeightAtXZ : terrainVisualHeightAtXZ;

    let vi = 0;
    let uvIdx = 0;
    for (let r = 0; r < rows; r++) {
      const z = z0 + r * stepZ;
      for (let c = 0; c < cols; c++) {
        const x = x0 + c * stepX;
        const h = heightFn(x, z);

        // Finite-difference slope normal across chunk boundaries (zero seams)
        const hL = heightFn(x - 1.4, z);
        const hR = heightFn(x + 1.4, z);
        const hD = heightFn(x, z - 1.4);
        const hU = heightFn(x, z + 1.4);
        const nx = hL - hR;
        const ny = 2.8;
        const nz = hD - hU;
        const nLen = Math.hypot(nx, ny, nz) || 1;

        positions[vi] = x;
        positions[vi + 1] = h;
        positions[vi + 2] = z;

        normals[vi] = nx / nLen;
        normals[vi + 1] = ny / nLen;
        normals[vi + 2] = nz / nLen;

        const dist = Math.hypot(x, z);
        const hNorm = THREE.MathUtils.clamp(h / 20, 0, 1);
        const urbanBlend = THREE.MathUtils.clamp((dist - 310) / 240, 0, 1);
        tmpColor
          .copy(urbanGroundCol)
          .lerp(lowGrassCol, urbanBlend)
          .lerp(highGrassCol, hNorm * 0.8);
        const chanDepth = isSkirt ? 0 : riverChannelDepthAtXZ(x, z);
        if (chanDepth > 0.01) {
          const bedT = Math.min(1, chanDepth / 1.15);
          tmpColor.lerp(riverRockCol, Math.min(1, bedT * 1.45)).lerp(riverBedCol, bedT * 0.72);
        }
        const valleyAo = THREE.MathUtils.clamp(
          0.88 + hNorm * 0.12 - Math.min(0.20, chanDepth * 0.15),
          0.72,
          1.0
        );
        colors[vi] = tmpColor.r * valleyAo;
        colors[vi + 1] = tmpColor.g * valleyAo;
        colors[vi + 2] = tmpColor.b * valleyAo;

        uvs[uvIdx] = (x + TERRAIN_HALF) / TERRAIN_WORLD_SPAN;
        uvs[uvIdx + 1] = 1 - (z + TERRAIN_HALF) / TERRAIN_WORLD_SPAN;

        vi += 3;
        uvIdx += 2;
      }
    }

    let ii = 0;
    for (let r = 0; r < segsZ; r++) {
      for (let c = 0; c < segsX; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        indices[ii++] = a;
        indices[ii++] = d;
        indices[ii++] = b;
        indices[ii++] = b;
        indices[ii++] = d;
        indices[ii++] = e;
      }
    }

    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, terrainMat);
    mesh.receiveShadow = !isSkirt;
    mesh.frustumCulled = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    worldGroup.add(mesh);

    const bs = geo.boundingSphere;
    terrainChunks.push({
      mesh,
      centerX: bs ? bs.center.x : (x0 + x1) * 0.5,
      centerY: bs ? bs.center.y : 0,
      centerZ: bs ? bs.center.z : (z0 + z1) * 0.5,
      radius: bs ? bs.radius : Math.hypot(x1 - x0, z1 - z0) * 0.5,
      attached: true,
      isSkirt,
    });
  };

  for (let tx = -TERRAIN_INNER_LIMIT; tx < TERRAIN_INNER_LIMIT; tx += TERRAIN_TILE_SIZE) {
    for (let tz = -TERRAIN_INNER_LIMIT; tz < TERRAIN_INNER_LIMIT; tz += TERRAIN_TILE_SIZE) {
      const nearWaterway = hasWaterwayNearTileXZ(tx, tx + TERRAIN_TILE_SIZE, tz, tz + TERRAIN_TILE_SIZE, 22);
      const tileSegs = nearWaterway ? 48 : 10;
      buildTerrainPatch(tx, tx + TERRAIN_TILE_SIZE, tz, tz + TERRAIN_TILE_SIZE, tileSegs, tileSegs, false);
    }
  }
  // 4 outer skirt strips filling [-1550, 1550] around the inner [-980, 980] tiled valley
  buildTerrainPatch(-TERRAIN_HALF, TERRAIN_HALF, -TERRAIN_HALF, -TERRAIN_INNER_LIMIT, 28, 8, true);
  buildTerrainPatch(-TERRAIN_HALF, TERRAIN_HALF, TERRAIN_INNER_LIMIT, TERRAIN_HALF, 28, 8, true);
  buildTerrainPatch(-TERRAIN_HALF, -TERRAIN_INNER_LIMIT, -TERRAIN_INNER_LIMIT, TERRAIN_INNER_LIMIT, 8, 20, true);
  buildTerrainPatch(TERRAIN_INNER_LIMIT, TERRAIN_HALF, -TERRAIN_INNER_LIMIT, TERRAIN_INNER_LIMIT, 8, 20, true);

  // Distant Andean Cordillera mountain rings framing Caldas
  const buildMountainRing = (
    radius: number,
    crestHeight: number,
    amp1: number,
    amp2: number,
    phase: number,
    colorHex: number
  ) => {
    const segs = 96;
    const totalH = crestHeight + 48;
    const ridgeGeo = track(new THREE.CylinderGeometry(radius, radius + 280, totalH, segs, 6, true));
    const rPos = ridgeGeo.getAttribute('position') as THREE.BufferAttribute;
    const rColors = new Float32Array(rPos.count * 3);
    const lowMtn = new THREE.Color('#1e382b');
    const peakMtn = new THREE.Color(colorHex);
    const cMtn = new THREE.Color();

    for (let i = 0; i < rPos.count; i++) {
      const x = rPos.getX(i);
      const y = rPos.getY(i);
      const z = rPos.getZ(i);
      const ang = Math.atan2(z, x);
      const heightNorm = Math.max(0, Math.min(1, (y + totalH * 0.5) / totalH));
      const ridgeProfile =
        Math.sin(ang * 5 + phase) * amp1 +
        Math.cos(ang * 11 - phase * 1.3) * amp2 +
        Math.sin(ang * 19 + phase * 0.7) * (amp2 * 0.45);
      rPos.setY(i, -48 + heightNorm * (totalH + ridgeProfile));
      cMtn.copy(lowMtn).lerp(peakMtn, Math.max(0, Math.min(1, heightNorm * 1.15)));
      const ridgeAo = 0.72 + 0.30 * heightNorm;
      rColors[i * 3] = cMtn.r * ridgeAo;
      rColors[i * 3 + 1] = cMtn.g * ridgeAo;
      rColors[i * 3 + 2] = cMtn.b * ridgeAo;
    }
    ridgeGeo.setAttribute('color', new THREE.BufferAttribute(rColors, 3));
    ridgeGeo.computeVertexNormals();
    const mat = track(
      new THREE.MeshLambertMaterial({
        color: 0xffffff,
        vertexColors: true,
        side: THREE.DoubleSide,
      })
    );
    worldGroup.add(new THREE.Mesh(ridgeGeo, mat));
  };
  buildMountainRing(1040, 125, 42, 20, 0.4, 0x365b48);
  buildMountainRing(1340, 225, 65, 30, 1.9, 0x4c6e68);

  // ---------------------------------------------------------------------------
  // 2. SPATIALLY CHUNKED ROADS, SIDEWALKS, WATERWAYS, CAPS, PLAZAS & PARKS (140m)
  // ---------------------------------------------------------------------------
  const ENV_CHUNK_SIZE = 140;
  const envChunkMap = new Map<string, EnvChunkBuffers>();
  const getEnvChunkBuf = (x: number, z: number): EnvChunkBuffers => {
    const cx = Math.floor(x / ENV_CHUNK_SIZE);
    const cz = Math.floor(z / ENV_CHUNK_SIZE);
    const key = `${cx},${cz}`;
    let buf = envChunkMap.get(key);
    if (!buf) {
      buf = {
        riverBank: makeEnvLayerBuf(),
        riverWater: makeEnvLayerBuf(),
        medellinWater: makeEnvLayerBuf(),
        sidewalk: makeEnvLayerBuf(),
        roadMinor: makeEnvLayerBuf(),
        roadMajor: makeEnvLayerBuf(),
        cap: makeEnvLayerBuf(),
        plaza: makeEnvLayerBuf(),
        park: makeEnvLayerBuf(),
        pitch: makeEnvLayerBuf(),
      };
      envChunkMap.set(key, buf);
    }
    return buf;
  };

  const pushTriToEnvLayer = (
    layer: EnvLayerBuf,
    ax: number, ay: number, az: number, anx: number, any_: number, anz: number, au: number, av: number,
    bx: number, by: number, bz: number, bnx: number, bny: number, bnz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cnx: number, cny: number, cnz: number, cu: number, cv: number,
    aoA = 1, aoB = 1, aoC = 1
  ) => {
    layer.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    layer.norm.push(anx, any_, anz, bnx, bny, bnz, cnx, cny, cnz);
    layer.uv.push(au, av, bu, bv, cu, cv);
    layer.col.push(aoA, aoA, aoA, aoB, aoB, aoB, aoC, aoC, aoC);
  };

  const pushRibbonIntoEnvChunks = (
    flatXZ: number[],
    width: number,
    yOffset: number,
    uvScale: number,
    layerKey: EnvLayerKey,
    offsetCenter = 0,
    yOffsetRight: number = yOffset,
    tuckInAsphalt = false,
    subdivStepM = 16,
    aoL = 1,
    aoR = 1
  ) => {
    const nPts = Math.floor(flatXZ.length / 2);
    if (nPts < 2) return;

    const pts: Array<[number, number]> = [];
    for (let i = 0; i < nPts - 1; i++) {
      const ax = flatXZ[i * 2];
      const az = flatXZ[i * 2 + 1];
      const bx = flatXZ[(i + 1) * 2];
      const bz = flatXZ[(i + 1) * 2 + 1];
      const segLen = Math.hypot(bx - ax, bz - az);
      if (segLen < 0.2) continue;
      const steps = Math.max(1, Math.ceil(segLen / subdivStepM));
      if (pts.length === 0) pts.push([ax, az]);
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        pts.push([ax + (bx - ax) * t, az + (bz - az) * t]);
      }
    }
    if (pts.length < 2) return;

    const halfW = width * 0.5;
    const offL = offsetCenter - halfW;
    const offR = offsetCenter + halfW;
    const vxL: number[] = [];
    const vyL: number[] = [];
    const vzL: number[] = [];
    const vxR: number[] = [];
    const vyR: number[] = [];
    const vzR: number[] = [];
    const vCoordArr: number[] = [];
    const vnLx: number[] = [];
    const vnLy: number[] = [];
    const vnLz: number[] = [];
    const vnRx: number[] = [];
    const vnRy: number[] = [];
    const vnRz: number[] = [];

    let accumDist = 0;
    for (let i = 0; i < pts.length; i++) {
      const [cx, cz] = pts[i];
      if (i > 0) {
        accumDist += Math.hypot(cx - pts[i - 1][0], cz - pts[i - 1][1]);
      }

      let tx = 0;
      let tz = 0;
      if (i > 0) {
        const dx = cx - pts[i - 1][0];
        const dz = cz - pts[i - 1][1];
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      if (i < pts.length - 1) {
        const dx = pts[i + 1][0] - cx;
        const dz = pts[i + 1][1] - cz;
        const l = Math.hypot(dx, dz) || 1;
        tx += dx / l;
        tz += dz / l;
      }
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;

      const nx = -tz;
      const nz = tx;

      const lx = cx + nx * offL;
      const lz = cz + nz * offL;
      const rx = cx + nx * offR;
      const rz = cz + nz * offR;
      const effYOffL =
        tuckInAsphalt && isPointOnDrivableAsphaltXZ(lx, lz, -0.18) ? 0.05 : yOffset;
      const effYOffR =
        tuckInAsphalt && isPointOnDrivableAsphaltXZ(rx, rz, -0.18) ? 0.05 : yOffsetRight;
      const ly = groundHeightAtXZ(lx, lz) + effYOffL;
      const ry = groundHeightAtXZ(rx, rz) + effYOffR;

      vxL.push(lx);
      vyL.push(ly);
      vzL.push(lz);
      vxR.push(rx);
      vyR.push(ry);
      vzR.push(rz);
      vCoordArr.push(accumDist / uvScale);

      // Continuous slope normal per vertex so cross-chunk ribbon edges shade seamlessly
      const nLx = groundHeightAtXZ(lx - 1, lz) - groundHeightAtXZ(lx + 1, lz);
      const nLz = groundHeightAtXZ(lx, lz - 1) - groundHeightAtXZ(lx, lz + 1);
      const nLL = Math.hypot(nLx, 2, nLz) || 1;
      vnLx.push(nLx / nLL);
      vnLy.push(2 / nLL);
      vnLz.push(nLz / nLL);

      const nRx = groundHeightAtXZ(rx - 1, rz) - groundHeightAtXZ(rx + 1, rz);
      const nRz = groundHeightAtXZ(rx, rz - 1) - groundHeightAtXZ(rx, rz + 1);
      const nRL = Math.hypot(nRx, 2, nRz) || 1;
      vnRx.push(nRx / nRL);
      vnRy.push(2 / nRL);
      vnRz.push(nRz / nRL);
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
      const mz = (pts[i][1] + pts[i + 1][1]) * 0.5;
      const layer = getEnvChunkBuf(mx, mz)[layerKey];

      const v0 = vCoordArr[i];
      const v1 = vCoordArr[i + 1];

      // Quad winding matches original: (L0, R0, L1) and (R0, R1, L1)
      pushTriToEnvLayer(
        layer,
        vxL[i], vyL[i], vzL[i], vnLx[i], vnLy[i], vnLz[i], 0, v0,
        vxR[i], vyR[i], vzR[i], vnRx[i], vnRy[i], vnRz[i], 1, v0,
        vxL[i + 1], vyL[i + 1], vzL[i + 1], vnLx[i + 1], vnLy[i + 1], vnLz[i + 1], 0, v1,
        aoL, aoR, aoL
      );
      pushTriToEnvLayer(
        layer,
        vxR[i], vyR[i], vzR[i], vnRx[i], vnRy[i], vnRz[i], 1, v0,
        vxR[i + 1], vyR[i + 1], vzR[i + 1], vnRx[i + 1], vnRy[i + 1], vnRz[i + 1], 1, v1,
        vxL[i + 1], vyL[i + 1], vzL[i + 1], vnLx[i + 1], vnLy[i + 1], vnLz[i + 1], 0, v1,
        aoR, aoR, aoL
      );
    }
  };

  const pushPolygonIntoEnvChunks = (
    pts: ReadonlyArray<readonly [number, number]>,
    yOffset: number,
    uvScale: number,
    layerKey: EnvLayerKey,
    tuckInAsphalt = false
  ) => {
    if (pts.length < 3) return;
    const contour = pts.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    if (!tris.length) return;

    const vOff = (px: number, pz: number) =>
      tuckInAsphalt && isPointOnDrivableAsphaltXZ(px, pz, -0.15) ? 0.05 : yOffset;

    for (let i = 0; i < tris.length; i++) {
      const [a, b, c] = tris[i];
      const pa = pts[a];
      const pb = pts[b];
      const pc = pts[c];
      const crossY = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
      const p0 = pa;
      const p1 = crossY < 0 ? pb : pc;
      const p2 = crossY < 0 ? pc : pb;

      const cx = (p0[0] + p1[0] + p2[0]) / 3;
      const cz = (p0[1] + p1[1] + p2[1]) / 3;
      const layer = getEnvChunkBuf(cx, cz)[layerKey];

      pushTriToEnvLayer(
        layer,
        p0[0], groundHeightAtXZ(p0[0], p0[1]) + vOff(p0[0], p0[1]), p0[1], 0, 1, 0, p0[0] / uvScale, p0[1] / uvScale,
        p1[0], groundHeightAtXZ(p1[0], p1[1]) + vOff(p1[0], p1[1]), p1[1], 0, 1, 0, p1[0] / uvScale, p1[1] / uvScale,
        p2[0], groundHeightAtXZ(p2[0], p2[1]) + vOff(p2[0], p2[1]), p2[1], 0, 1, 0, p2[0] / uvScale, p2[1] / uvScale
      );
    }
  };

  // Waterways -> EnvChunks (Río Medellín & all quebradas get sculpted terrain channels + flowing translucent surface)
  for (let i = 0; i < REAL_WATERWAYS.length; i++) {
    const [w, name, flat] = REAL_WATERWAYS[i];
    if (name.toLowerCase().includes('medellín')) {
      let orderedFlat = flat;
      if (flat.length >= 4 && flat[1] < flat[flat.length - 1]) {
        orderedFlat = [];
        for (let k = flat.length - 2; k >= 0; k -= 2) {
          orderedFlat.push(flat[k], flat[k + 1]);
        }
      }
      pushRibbonIntoEnvChunks(
        orderedFlat,
        15.2,
        MEDELLIN_RIVER_SURFACE_OFFSET,
        14,
        'medellinWater',
        0,
        MEDELLIN_RIVER_SURFACE_OFFSET,
        false,
        8
      );
    } else {
      pushRibbonIntoEnvChunks(
        flat,
        Math.max(4.9, w + 0.8),
        MEDELLIN_RIVER_SURFACE_OFFSET,
        9,
        'medellinWater',
        0,
        MEDELLIN_RIVER_SURFACE_OFFSET,
        false,
        8
      );
    }
  }

  // Real 1:1 Roads & Raised Sidewalks (+0.17m vs +0.106..+0.114m asphalt) -> EnvChunks
  for (let i = 0; i < REAL_ROAD_WAYS.length; i++) {
    const [roadClass, widthM, , , flat] = REAL_ROAD_WAYS[i];
    const isPed = roadClass === 5;

    if (isPed) {
      pushRibbonIntoEnvChunks(
        flat,
        widthM + 0.8,
        SURFACE_SIDEWALK_HEIGHT,
        10,
        'sidewalk',
        0,
        SURFACE_SIDEWALK_HEIGHT,
        true,
        4.5,
        0.90,
        0.90
      );
    } else {
      const halfRoad = widthM * 0.5;
      // Right & left outer sidewalks with solid 3D curb bevels + baked curb/building-base contact AO
      // Right sidewalk flat deck: L = curb top (bright), R = building wall edge (contact AO)
      pushRibbonIntoEnvChunks(
        flat,
        2.54,
        SURFACE_SIDEWALK_HEIGHT,
        10,
        'sidewalk',
        halfRoad + 1.33,
        SURFACE_SIDEWALK_HEIGHT,
        true,
        4.5,
        1.02,
        0.78
      );
      // Right curb bevel: L = street gutter (dark AO), R = top curb lip (bright catchlight)
      pushRibbonIntoEnvChunks(
        flat,
        0.12,
        0.085,
        10,
        'sidewalk',
        halfRoad,
        SURFACE_SIDEWALK_HEIGHT,
        true,
        4.5,
        0.62,
        1.03
      );
      // Left sidewalk flat deck: L = building wall edge (contact AO), R = curb top (bright)
      pushRibbonIntoEnvChunks(
        flat,
        2.54,
        SURFACE_SIDEWALK_HEIGHT,
        10,
        'sidewalk',
        -(halfRoad + 1.33),
        SURFACE_SIDEWALK_HEIGHT,
        true,
        4.5,
        0.78,
        1.02
      );
      // Left curb bevel: L = top curb lip (bright catchlight), R = street gutter (dark AO)
      pushRibbonIntoEnvChunks(
        flat,
        0.12,
        SURFACE_SIDEWALK_HEIGHT,
        10,
        'sidewalk',
        -halfRoad,
        0.085,
        true,
        4.5,
        1.03,
        0.62
      );

      const isMajor = roadClass <= 2;
      const yOff = asphaltYOffsetForRoadClass(roadClass);
      pushRibbonIntoEnvChunks(flat, widthM, yOff, 12, isMajor ? 'roadMajor' : 'roadMinor');
    }
  }

  // Smooth circular asphalt pads at real road intersections (flush with asphalt at +0.112m top) -> EnvChunks
  const discTemplateCache = new Map<number, THREE.BufferGeometry>();
  const getCapDiscTemplate = (radius: number): THREE.BufferGeometry => {
    let g = discTemplateCache.get(radius);
    if (!g) {
      const raw = new THREE.CylinderGeometry(radius, radius + 0.2, 0.016, 12);
      g = raw.toNonIndexed();
      raw.dispose();
      discTemplateCache.set(radius, g);
    }
    return g;
  };
  for (let i = 0; i < CALDAS_ROAD_NODES.length; i++) {
    const node = CALDAS_ROAD_NODES[i];
    if (node.neighbors.length < 3) continue;
    const nx = lngToX(node.lng);
    const nz = latToZ(node.lat);
    const gy = groundHeightAtXZ(nx, nz) + 0.104;
    const radius = node.isMain ? 5.0 : 3.7;
    const tpl = getCapDiscTemplate(radius);
    const pAttr = tpl.getAttribute('position') as THREE.BufferAttribute;
    const nAttr = tpl.getAttribute('normal') as THREE.BufferAttribute;
    const uAttr = tpl.getAttribute('uv') as THREE.BufferAttribute;
    const layer = getEnvChunkBuf(nx, nz).cap;
    for (let k = 0; k < pAttr.count; k++) {
      layer.pos.push(pAttr.getX(k) + nx, pAttr.getY(k) + gy, pAttr.getZ(k) + nz);
      layer.norm.push(nAttr.getX(k), nAttr.getY(k), nAttr.getZ(k));
      layer.uv.push(uAttr.getX(k), uAttr.getY(k));
      layer.col.push(1, 1, 1);
    }
  }
  for (const g of discTemplateCache.values()) g.dispose();

  // Parks, Plazas & Sports Pitches -> EnvChunks
  for (let i = 0; i < REAL_GREEN_AREAS.length; i++) {
    const [kind, , flat] = REAL_GREEN_AREAS[i];
    const pts: Array<[number, number]> = [];
    for (let j = 0; j < flat.length; j += 2) pts.push([flat[j], flat[j + 1]]);
    const layerKey: EnvLayerKey = kind === 0 ? 'plaza' : kind === 2 ? 'pitch' : 'park';
    pushPolygonIntoEnvChunks(
      pts,
      kind === 0 ? SURFACE_SIDEWALK_HEIGHT : SURFACE_PARK_HEIGHT,
      kind === 0 ? 8 : 14,
      layerKey,
      kind === 0
    );
  }

  // Shared environment materials
  const riverBankMat = track(new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.92 }));
  const riverWaterMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x0e7490,
      emissive: 0x083344,
      emissiveIntensity: 0.2,
      roughness: 0.14,
      metalness: 0.35,
    })
  );

  // Flowing procedural water surface for Río Medellín (animates South -> North via uWaterTime)
  const medellinWaterTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0.0, '#135f73');
    grad.addColorStop(0.22, '#0e7490');
    grad.addColorStop(0.5, '#11809d');
    grad.addColorStop(0.78, '#0e7490');
    grad.addColorStop(1.0, '#135f73');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    const wRng = makeRng(4419);
    for (let i = 0; i < 160; i++) {
      const rx = wRng() * 256;
      const ry = wRng() * 256;
      const rw = 2 + wRng() * 7;
      const rh = 18 + wRng() * 44;
      const bright = wRng() > 0.42;
      ctx.fillStyle = bright ? 'rgba(165, 243, 252, 0.20)' : 'rgba(6, 55, 72, 0.24)';
      ctx.fillRect(rx, ry, rw, rh);
      if (ry + rh > 256) {
        ctx.fillRect(rx, ry - 256, rw, rh);
      }
    }
    for (let i = 0; i < 38; i++) {
      const fx = wRng() < 0.5 ? 6 + wRng() * 34 : 216 + wRng() * 34;
      const fy = wRng() * 256;
      const fh = 12 + wRng() * 26;
      ctx.fillStyle = 'rgba(224, 247, 250, 0.22)';
      ctx.fillRect(fx, fy, 3 + wRng() * 4, fh);
      if (fy + fh > 256) {
        ctx.fillRect(fx, fy - 256, 3 + wRng() * 4, fh);
      }
    }
    return compressCanvasToTexture(c, {
      isColor: true,
      anisotropy: Math.min(4, maxAnisotropy),
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      caps: compressionCaps,
      flipY: true,
    });
  })();
  track(medellinWaterTex);

  const waterTimeUniform = { value: 0 };
  const rainWetnessUniform = { value: 0 };
  const medellinWaterMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: medellinWaterTex,
      emissive: 0x062d38,
      emissiveIntensity: 0.2,
      roughness: 0.10,
      metalness: 0.34,
      envMapIntensity: 1.35,
      transparent: true,
      opacity: 0.80,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  medellinWaterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = waterTimeUniform;
    shader.fragmentShader =
      'uniform float uWaterTime;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
            vec2 flowUvA = vMapUv + vec2(sin(vMapUv.y * 2.4 + uWaterTime * 1.1) * 0.014, -uWaterTime * 0.36);
            vec2 flowUvB = vMapUv * vec2(1.45, 0.85) + vec2(0.21 + cos(vMapUv.y * 3.1 - uWaterTime * 0.8) * 0.012, -uWaterTime * 0.22);
            vec4 sampleA = texture2D( map, flowUvA );
            vec4 sampleB = texture2D( map, flowUvB );
            vec4 mixedWater = mix( sampleA, sampleB, 0.45 );
            float shimmer = smoothstep(0.42, 0.72, (sampleA.b + sampleB.g) * 0.5);
            diffuseColor.rgb *= mixedWater.rgb + vec3(0.06, 0.11, 0.12) * shimmer;
            diffuseColor.a = clamp(diffuseColor.a + shimmer * 0.12, 0.72, 0.90);
          #endif`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          {
            float waterNdotV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
            float waterFresnel = pow(1.0 - waterNdotV, 3.0);
            reflectedLight.indirectSpecular += vec3(0.32, 0.48, 0.62) * waterFresnel * 0.55;
          }`
        );
  };
  medellinWaterMat.customProgramCacheKey = () => 'medellin-flow-water-v2';
  const sidewalkMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xe6dfd3,
        vertexColors: true,
        map: textures.cobbleMap,
        bumpMap: textures.cobbleBump,
        bumpScale: 0.16,
        roughnessMap: textures.cobbleRoughness,
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.16,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      { cavityAo: 0.30, vertexAoIndirectBoost: 0.45, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const roadMinorMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: textures.asphaltMap,
        bumpMap: textures.asphaltBump,
        bumpScale: 0.22,
        roughnessMap: textures.asphaltRoughness,
        roughness: 0.94,
        metalness: 0.02,
        envMapIntensity: 0.20,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      { cavityAo: 0.20, vertexAoIndirectBoost: 0.25, asphaltWetFresnel: true, wetnessUniform: rainWetnessUniform, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const roadMajorMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        vertexColors: true,
        map: textures.asphaltMap,
        bumpMap: textures.asphaltBump,
        bumpScale: 0.24,
        roughnessMap: textures.asphaltRoughness,
        roughness: 0.93,
        metalness: 0.02,
        envMapIntensity: 0.20,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
      { cavityAo: 0.20, vertexAoIndirectBoost: 0.25, asphaltWetFresnel: true, wetnessUniform: rainWetnessUniform, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const capMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: textures.asphaltPlainMap,
        bumpMap: textures.asphaltBump,
        bumpScale: 0.2,
        roughnessMap: textures.asphaltRoughness,
        roughness: 0.94,
        metalness: 0.02,
        envMapIntensity: 0.20,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
      { cavityAo: 0.20, vertexAoIndirectBoost: 0.25, asphaltWetFresnel: true, wetnessUniform: rainWetnessUniform, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const stoneMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xf2ebe0,
        vertexColors: true,
        map: textures.cobbleMap,
        bumpMap: textures.cobbleBump,
        bumpScale: 0.2,
        roughnessMap: textures.cobbleRoughness,
        roughness: 0.93,
        envMapIntensity: 0.16,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
      { cavityAo: 0.24, vertexAoIndirectBoost: 0.3, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const gardenMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x4b8744,
        vertexColors: true,
        roughness: 0.96,
        envMapIntensity: 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      { cavityAo: 0.22, vertexAoIndirectBoost: 0.25, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const pitchMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x388856,
        vertexColors: true,
        roughness: 0.94,
        envMapIntensity: 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      { cavityAo: 0.20, vertexAoIndirectBoost: 0.25, nightBlendUniform: worldNightBlendUniform }
    )
  );

  interface EnvChunkRig {
    group: THREE.Group;
    centerX: number;
    centerY: number;
    centerZ: number;
    radius: number;
    attached: boolean;
  }
  const envChunks: EnvChunkRig[] = [];

  const envLayerDefs: Array<{
    key: EnvLayerKey;
    mat: THREE.Material;
    receiveShadow: boolean;
    renderOrder?: number;
  }> = [
    { key: 'riverBank', mat: riverBankMat, receiveShadow: true },
    { key: 'riverWater', mat: riverWaterMat, receiveShadow: false },
    { key: 'medellinWater', mat: medellinWaterMat, receiveShadow: false, renderOrder: 2 },
    { key: 'sidewalk', mat: sidewalkMat, receiveShadow: true },
    { key: 'roadMinor', mat: roadMinorMat, receiveShadow: true },
    { key: 'roadMajor', mat: roadMajorMat, receiveShadow: true },
    { key: 'cap', mat: capMat, receiveShadow: true },
    { key: 'plaza', mat: stoneMat, receiveShadow: true },
    { key: 'park', mat: gardenMat, receiveShadow: true },
    { key: 'pitch', mat: pitchMat, receiveShadow: true },
  ];

  for (const buf of envChunkMap.values()) {
    const chunkGroup = new THREE.Group();
    chunkGroup.matrixAutoUpdate = false;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let hasMesh = false;

    for (let li = 0; li < envLayerDefs.length; li++) {
      const def = envLayerDefs[li];
      const layer = buf[def.key];
      if (layer.pos.length === 0) continue;
      hasMesh = true;

      for (let i = 0; i < layer.pos.length; i += 3) {
        const px = layer.pos[i];
        const py = layer.pos[i + 1];
        const pz = layer.pos[i + 2];
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }

      const geo = track(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.Float32BufferAttribute(layer.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(layer.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(layer.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(layer.col, 3));
      geo.computeBoundingSphere();

      const mesh = new THREE.Mesh(geo, def.mat);
      mesh.receiveShadow = def.receiveShadow;
      if (def.renderOrder !== undefined) mesh.renderOrder = def.renderOrder;
      mesh.frustumCulled = false; // Chunk-level frustum test covers all layers at once
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      chunkGroup.add(mesh);
    }

    if (!hasMesh) continue;
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const rad = Math.max(20, Math.hypot(maxX - cx, maxY - cy, maxZ - cz) + 4);
    chunkGroup.updateMatrix();
    worldGroup.add(chunkGroup);

    envChunks.push({
      group: chunkGroup,
      centerX: cx,
      centerY: cy,
      centerZ: cz,
      radius: rad,
      attached: true,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. SPATIALLY CHUNKED 1:1 EXTRUDED BUILDINGS (140m grid, 3-Tier LOD + Architectural Detail)
  // ---------------------------------------------------------------------------
  const buildingLighting = createBuildingLightingUniforms(worldNightBlendUniform, rainWetnessUniform);

  const BLDG_CHUNK_SIZE = 140;
  interface BuildingChunkBuffers {
    wallPos: number[];
    wallNorm: number[];
    wallUv: number[];
    wallCol: number[];
    wallMatParams: number[];
    zocPos: number[];
    zocNorm: number[];
    zocUv: number[];
    zocCol: number[];
    zocMatParams: number[];
    trimBuf: ArchLayerBuffer;
    roofPos: number[];
    roofNorm: number[];
    roofUv: number[];
    roofCol: number[];
    winPos: number[];
    winNorm: number[];
    winUv: number[];
    winCol: number[];
    lod1Pos: number[];
    lod1Norm: number[];
    lod1Col: number[];
    lod1Win: number[];
    lod2Pos: number[];
    lod2Col: number[];
    lod2Win: number[];
  }
  const chunkBufferMap = new Map<string, BuildingChunkBuffers>();
  const getChunkBuffers = (x: number, z: number): BuildingChunkBuffers => {
    const cx = Math.floor(x / BLDG_CHUNK_SIZE);
    const cz = Math.floor(z / BLDG_CHUNK_SIZE);
    const key = `${cx},${cz}`;
    let buf = chunkBufferMap.get(key);
    if (!buf) {
      buf = {
        wallPos: [], wallNorm: [], wallUv: [], wallCol: [], wallMatParams: [],
        zocPos: [], zocNorm: [], zocUv: [], zocCol: [], zocMatParams: [],
        trimBuf: { pos: [], norm: [], uv: [], col: [], matParams: [] },
        roofPos: [], roofNorm: [], roofUv: [], roofCol: [],
        winPos: [], winNorm: [], winUv: [], winCol: [],
        lod1Pos: [], lod1Norm: [], lod1Col: [], lod1Win: [],
        lod2Pos: [], lod2Col: [], lod2Win: [],
      };
      chunkBufferMap.set(key, buf);
    }
    return buf;
  };

  const zocaloHexes = ['#047857', '#1d4ed8', '#b45309', '#be123c', '#0f766e', '#9a3412', '#334155'];
  const cWall = new THREE.Color();
  const cZoc = new THREE.Color();
  const cRoof = new THREE.Color();

  for (let i = 0; i < CALDAS_BUILDINGS.length; i++) {
    const b = CALDAS_BUILDINGS[i];
    const rawPts = b.polygon;
    if (!rawPts || rawPts.length < 3) continue;

    const cb = getChunkBuffers(b.x, b.z);
    const pts = ensureOutwardPolygonWinding(rawPts);
    const archSpec = computeBuildingArchSpec(b.id, b.style, b.width, b.depth, b.height, b.floors);

    let minGy = Infinity;
    let maxGy = -Infinity;
    for (let j = 0; j < pts.length; j++) {
      const gy = groundHeightAtXZ(pts[j][0], pts[j][1]);
      if (gy < minGy) minGy = gy;
      if (gy > maxGy) maxGy = gy;
    }
    const baseY = minGy - 0.6;
    const topY = maxGy + b.height;
    const zocTopY = maxGy + 1.55;

    cWall.set(b.wallColor);
    const wR = Math.min(1.0, cWall.r * archSpec.tintR);
    const wG = Math.min(1.0, cWall.g * archSpec.tintG);
    const wB = Math.min(1.0, cWall.b * archSpec.tintB);

    cZoc.set(b.style === 'modern' || b.style === 'hospital' ? '#475569' : zocaloHexes[i % zocaloHexes.length]);
    cRoof.set(b.roofColor);
    const n = pts.length;
    const isPitchedCheck = archSpec.isPitched && n <= 8;
    // Match LOD1/LOD2 untextured vertex colors to LOD0's textured roofMap (dark warm brown-terracotta)
    // and facadeMap luminance so aerial LOD transitions stay cohesive with zero blue/neon-orange shift.
    const lRoofR = isPitchedCheck ? cRoof.r * 0.48 : 0.095;
    const lRoofG = isPitchedCheck ? cRoof.g * 0.34 : 0.078;
    const lRoofB = isPitchedCheck ? cRoof.b * 0.28 : 0.068;
    const lWallR = wR * 0.78;
    const lWallG = wG * 0.74;
    const lWallB = wB * 0.69;
    const eavePts =
      archSpec.isPitched && n <= 8 && archSpec.eaveOut > 0.05
        ? expandPolygonOutward(pts, archSpec.eaveOut)
        : null;

    for (let j = 0; j < n; j++) {
      const a = pts[j];
      const c = pts[(j + 1) % n];
      const dx = c[0] - a[0];
      const dz = c[1] - a[1];
      const { nx, nz, len: edgeLen } = edgeOutwardNormal(a[0], a[1], c[0], c[1]);
      if (edgeLen < 0.2) continue;

      const uSpan = edgeLen / 5.2;
      const vSpan = (topY - baseY) / 5.2;

      // Two-band vertical wall GI AO: dark sidewalk crevice -> sunlit mid-wall -> dark under-cornice overhang shadow
      const wallH = topY - baseY;
      if (wallH >= 3.2) {
        const midY = Math.max(baseY + 1.4, topY - Math.min(1.35, wallH * 0.26));
        const vMid = (midY - baseY) / 5.2;
        pushQuad(
          cb.wallPos, cb.wallNorm, cb.wallUv, cb.wallCol,
          a[0], baseY, a[1],
          c[0], baseY, c[1],
          midY, midY,
          nx, nz,
          0, uSpan, 0, vMid,
          wR, wG, wB,
          0.60, 1.02
        );
        pushQuad(
          cb.wallPos, cb.wallNorm, cb.wallUv, cb.wallCol,
          a[0], midY, a[1],
          c[0], midY, c[1],
          topY, topY,
          nx, nz,
          0, uSpan, vMid, vSpan,
          wR, wG, wB,
          1.02, archSpec.isPitched ? 0.64 : 0.72
        );
        for (let q = 0; q < 12; q++) {
          cb.wallMatParams.push(archSpec.styleNorm, archSpec.seed);
        }
      } else {
        pushQuad(
          cb.wallPos, cb.wallNorm, cb.wallUv, cb.wallCol,
          a[0], baseY, a[1],
          c[0], baseY, c[1],
          topY, topY,
          nx, nz,
          0, uSpan, 0, vSpan,
          wR, wG, wB,
          0.64, 0.88
        );
        for (let q = 0; q < 6; q++) {
          cb.wallMatParams.push(archSpec.styleNorm, archSpec.seed);
        }
      }

      cb.lod1Pos.push(
        a[0], baseY, a[1],
        c[0], topY, c[1],
        c[0], baseY, c[1],
        a[0], baseY, a[1],
        a[0], topY, a[1],
        c[0], topY, c[1]
      );
      for (let q = 0; q < 6; q++) {
        cb.lod1Norm.push(nx, 0, nz);
      }
      cb.lod1Col.push(
        lWallR * 0.74, lWallG * 0.74, lWallB * 0.74,
        lWallR * 0.96, lWallG * 0.96, lWallB * 0.96,
        lWallR * 0.74, lWallG * 0.74, lWallB * 0.74,
        lWallR * 0.74, lWallG * 0.74, lWallB * 0.74,
        lWallR * 0.96, lWallG * 0.96, lWallB * 0.96,
        lWallR * 0.96, lWallG * 0.96, lWallB * 0.96
      );
      pushLodWallWindowQuad(
        cb.lod1Win,
        computeLodWallWindowParams(edgeLen, baseY, topY, maxGy, topY, b.floors)
      );

      const ox = nx * 0.05;
      const oz = nz * 0.05;
      pushQuad(
        cb.zocPos, cb.zocNorm, cb.zocUv, cb.zocCol,
        a[0] + ox, baseY, a[1] + oz,
        c[0] + ox, baseY, c[1] + oz,
        zocTopY, zocTopY,
        nx, nz,
        0, uSpan, 0, 1,
        cZoc.r, cZoc.g, cZoc.b,
        0.66, 0.98
      );
      for (let q = 0; q < 6; q++) {
        cb.zocMatParams.push(archSpec.styleNorm, archSpec.seed);
      }

      // Batched architectural cornices, belt courses, pilasters, parapets, sills, lintels & balconies
      emitEdgeArchitecturalDetails(
        cb.trimBuf,
        a[0], a[1], c[0], c[1],
        nx, nz, edgeLen,
        baseY, maxGy, topY, zocTopY,
        b.floors, archSpec, j,
        wR, wG, wB,
        cZoc.r, cZoc.g, cZoc.b
      );

      // Dark soffit underside bridging the wall line to overhanging Antioqueño eaves
      if (eavePts) {
        const ea = eavePts[j];
        const ec = eavePts[(j + 1) % n];
        pushHorizontalStripQuad(
          cb.trimBuf,
          a[0], a[1], c[0], c[1],
          ea[0], ea[1], ec[0], ec[1],
          topY - 0.02,
          false,
          {
            r: 0.44,
            g: 0.34,
            b: 0.26,
            ao0: 0.56,
            ao1: 0.38,
            u0: 0,
            u1: Math.max(0.5, edgeLen / 3.2),
            v0: 0,
            v1: 0.25,
            styleNorm: archSpec.styleNorm,
            seed: archSpec.seed,
          }
        );
      }

      if (edgeLen >= 2.8) {
        const wOx = nx * 0.075;
        const wOz = nz * 0.075;
        const padT = Math.min(0.16, 0.55 / edgeLen);
        const wx1 = a[0] + dx * padT + wOx;
        const wz1 = a[1] + dz * padT + wOz;
        const wx2 = a[0] + dx * (1 - padT) + wOx;
        const wz2 = a[1] + dz * (1 - padT) + wOz;
        const usableLen = edgeLen * (1 - padT * 2);
        const uRepeat = Math.max(1, Math.round(usableLen / 3.0));
        const totalFloors = Math.min(Math.max(1, b.floors), 6);
        for (let fl = 0; fl < totalFloors; fl++) {
          const wy0 = fl === 0 ? maxGy + 1.15 : maxGy + 3.0 + (fl - 1) * 3.0;
          const wy1 = wy0 + (fl === 0 ? 1.55 : 1.45);
          if (wy1 > topY - 0.52) break;
          pushQuad(
            cb.winPos, cb.winNorm, cb.winUv, cb.winCol,
            wx1, wy0, wz1,
            wx2, wy0, wz2,
            wy1, wy1,
            nx, nz,
            0, uRepeat, 0, 1,
            1, 1, 1
          );
        }
      }
    }

    const contour = pts.map(([px, pz]) => new THREE.Vector2(px, pz));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const isPitched = archSpec.isPitched;
    const roofPeakY = topY + (isPitched ? Math.min(2.9, Math.max(1.15, Math.min(b.width, b.depth) * 0.16)) : 0.35);

    if (isPitched && pts.length <= 8) {
      const rPts = eavePts ?? pts;
      for (let j = 0; j < n; j++) {
        const a = rPts[j];
        const c = rPts[(j + 1) % n];
        const ax = a[0], az = a[1];
        const cx = c[0], cz = c[1];
        const mx = b.x, mz = b.z;
        const ux = cx - ax, uy = 0, uz = cz - az;
        const vx = mx - ax, vy = roofPeakY - topY, vz = mz - az;
        let rnx = uy * vz - uz * vy;
        let rny = uz * vx - ux * vz;
        let rnz = ux * vy - uy * vx;
        if (rny < 0) { rnx = -rnx; rny = -rny; rnz = -rnz; }
        const rLen = Math.hypot(rnx, rny, rnz) || 1;
        rnx /= rLen; rny /= rLen; rnz /= rLen;

        const crossY = (cx - ax) * (mz - az) - (cz - az) * (mx - ax);
        const eaveAo = 0.80;
        const peakAo = 1.08;
        if (crossY < 0) {
          cb.roofPos.push(ax, topY, az, cx, topY, cz, mx, roofPeakY, mz);
          cb.roofUv.push(ax / 4, az / 4, cx / 4, cz / 4, mx / 4, mz / 4);
          cb.lod1Pos.push(ax, topY, az, cx, topY, cz, mx, roofPeakY, mz);
          cb.roofCol.push(
            cRoof.r * eaveAo, cRoof.g * eaveAo, cRoof.b * eaveAo,
            cRoof.r * eaveAo, cRoof.g * eaveAo, cRoof.b * eaveAo,
            cRoof.r * peakAo, cRoof.g * peakAo, cRoof.b * peakAo
          );
          cb.lod1Col.push(
            lRoofR * eaveAo, lRoofG * eaveAo, lRoofB * eaveAo,
            lRoofR * eaveAo, lRoofG * eaveAo, lRoofB * eaveAo,
            lRoofR * peakAo, lRoofG * peakAo, lRoofB * peakAo
          );
        } else {
          cb.roofPos.push(ax, topY, az, mx, roofPeakY, mz, cx, topY, cz);
          cb.roofUv.push(ax / 4, az / 4, mx / 4, mz / 4, cx / 4, cz / 4);
          cb.lod1Pos.push(ax, topY, az, mx, roofPeakY, mz, cx, topY, cz);
          cb.roofCol.push(
            cRoof.r * eaveAo, cRoof.g * eaveAo, cRoof.b * eaveAo,
            cRoof.r * peakAo, cRoof.g * peakAo, cRoof.b * peakAo,
            cRoof.r * eaveAo, cRoof.g * eaveAo, cRoof.b * eaveAo
          );
          cb.lod1Col.push(
            lRoofR * eaveAo, lRoofG * eaveAo, lRoofB * eaveAo,
            lRoofR * peakAo, lRoofG * peakAo, lRoofB * peakAo,
            lRoofR * eaveAo, lRoofG * eaveAo, lRoofB * eaveAo
          );
        }
        for (let k = 0; k < 3; k++) {
          cb.roofNorm.push(rnx, rny, rnz);
          cb.lod1Norm.push(rnx, rny, rnz);
        }
        pushLodWindowSkip(cb.lod1Win, 3);
      }
    } else {
      for (let t = 0; t < tris.length; t++) {
        const [ia, ib, ic] = tris[t];
        const pa = pts[ia];
        const pb = pts[ib];
        const pc = pts[ic];
        const crossY = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
        const order = crossY < 0 ? [pa, pb, pc] : [pa, pc, pb];
        for (let k = 0; k < 3; k++) {
          const [px, pz] = order[k];
          cb.roofPos.push(px, roofPeakY, pz);
          cb.roofNorm.push(0, 1, 0);
          cb.roofUv.push(px / 5, pz / 5);
          cb.roofCol.push(cRoof.r * 0.90, cRoof.g * 0.90, cRoof.b * 0.90);
          cb.lod1Pos.push(px, roofPeakY, pz);
          cb.lod1Norm.push(0, 1, 0);
          cb.lod1Col.push(lRoofR, lRoofG, lRoofB);
        }
        pushLodWindowSkip(cb.lod1Win, 3);
      }
      // Subtle rooftop bulkhead / HVAC / water tank accents on wider flat roofs
      emitRooftopDetails(
        cb.trimBuf,
        b.x,
        b.z,
        roofPeakY,
        b.width,
        b.depth,
        b.rotationY || 0,
        archSpec,
        wR,
        wG,
        wB
      );
    }

    // LOD2 Ultra-lightweight 5-face extruded silhouette box (10 triangles total per building)
    const cosR = Math.cos(b.rotationY || 0);
    const sinR = Math.sin(b.rotationY || 0);
    const hw = Math.max(1.5, b.width * 0.5);
    const hd = Math.max(1.5, b.depth * 0.5);
    const c0x = b.x - hw * cosR - hd * sinR;
    const c0z = b.z + hw * sinR - hd * cosR;
    const c1x = b.x + hw * cosR - hd * sinR;
    const c1z = b.z - hw * sinR - hd * cosR;
    const c2x = b.x + hw * cosR + hd * sinR;
    const c2z = b.z - hw * sinR + hd * cosR;
    const c3x = b.x - hw * cosR + hd * sinR;
    const c3z = b.z + hw * sinR + hd * cosR;
    const lod2TopY = topY + (isPitched ? 0.8 : 0.35);

    const wallCornersX = [c0x, c1x, c2x, c3x];
    const wallCornersZ = [c0z, c1z, c2z, c3z];
    for (let e = 0; e < 4; e++) {
      const ne = (e + 1) % 4;
      const ax = wallCornersX[e];
      const az = wallCornersZ[e];
      const cx = wallCornersX[ne];
      const cz = wallCornersZ[ne];
      const shade = e === 0 || e === 2 ? 0.78 : 0.88;
      cb.lod2Pos.push(
        ax, baseY, az,
        cx, lod2TopY, cz,
        cx, baseY, cz,
        ax, baseY, az,
        ax, lod2TopY, az,
        cx, lod2TopY, cz
      );
      for (let q = 0; q < 6; q++) {
        cb.lod2Col.push(lWallR * shade, lWallG * shade, lWallB * shade);
      }
      const eLen = Math.hypot(cx - ax, cz - az);
      pushLodWallWindowQuad(
        cb.lod2Win,
        computeLodWallWindowParams(eLen, baseY, lod2TopY, maxGy, topY, b.floors)
      );
    }
    // LOD2 flat roof cap (+Y normal)
    cb.lod2Pos.push(
      c0x, lod2TopY, c0z,
      c3x, lod2TopY, c3z,
      c2x, lod2TopY, c2z,
      c0x, lod2TopY, c0z,
      c2x, lod2TopY, c2z,
      c1x, lod2TopY, c1z
    );
    for (let q = 0; q < 6; q++) {
      cb.lod2Col.push(lRoofR * 0.94, lRoofG * 0.94, lRoofB * 0.94);
    }
    pushLodWindowSkip(cb.lod2Win, 6);
  }

  const wallMat = track(
    enhanceBuildingMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: textures.facadeMap,
        bumpMap: textures.facadeBump,
        bumpScale: 0.05,
        roughnessMap: textures.facadeRoughness,
        roughness: 0.84,
        metalness: 0.03,
      }),
      {
        cavityAo: 0.44,
        vertexAoIndirectBoost: 0.56,
        groundBounceStrength: 0.42,
        microBumpStrength: 0.055,
        useStyleAttribute: true,
        weathering: true,
        lighting: buildingLighting,
      }
    )
  );
  const trimMat = track(
    enhanceBuildingMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: textures.trimMap,
        bumpMap: textures.trimBump,
        bumpScale: 0.04,
        roughnessMap: textures.trimRoughness,
        roughness: 0.68,
        metalness: 0.04,
      }),
      {
        cavityAo: 0.44,
        vertexAoIndirectBoost: 0.56,
        groundBounceStrength: 0.46,
        microBumpStrength: 0,
        useStyleAttribute: false,
        weathering: false,
        lighting: buildingLighting,
      }
    )
  );
  const zocMat = track(
    enhanceBuildingMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        bumpMap: textures.trimBump,
        bumpScale: 0.04,
        roughnessMap: textures.trimRoughness,
        roughness: 0.74,
        metalness: 0.02,
      }),
      {
        cavityAo: 0.40,
        vertexAoIndirectBoost: 0.50,
        groundBounceStrength: 0.40,
        microBumpStrength: 0,
        useStyleAttribute: false,
        weathering: false,
        lighting: buildingLighting,
      }
    )
  );
  const roofMat = track(
    enhanceBuildingMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: textures.roofMap,
        bumpMap: textures.roofBump,
        bumpScale: 0.11,
        roughnessMap: textures.roofRoughness,
        roughness: 0.76,
        metalness: 0.05,
      }),
      {
        cavityAo: 0.30,
        vertexAoIndirectBoost: 0.42,
        groundBounceStrength: 0.22,
        microBumpStrength: 0,
        useStyleAttribute: false,
        weathering: false,
        lighting: buildingLighting,
      }
    )
  );
  const windowInstMat = track(
    enhanceBuildingWindowMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: textures.windowMap,
        roughness: 0.22,
        metalness: 0.24,
        envMapIntensity: 1.4,
      }),
      buildingLighting
    )
  );
  const buildingLod1Mat = track(
    enhanceBuildingLodMaterial(
      new THREE.MeshLambertMaterial({
        color: 0xece2d6,
        vertexColors: true,
      }),
      buildingLighting,
      { isUnlit: false }
    )
  );
  const buildingLod2Mat = track(
    enhanceBuildingLodMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xdcd3c8,
        vertexColors: true,
      }),
      buildingLighting,
      { isUnlit: true }
    )
  );
  // Prevent single-sided winding or thin overhangs/roofs from leaking sunlight into cast shadows
  wallMat.shadowSide = THREE.DoubleSide;
  roofMat.shadowSide = THREE.DoubleSide;
  zocMat.shadowSide = THREE.DoubleSide;
  buildingLod1Mat.shadowSide = THREE.DoubleSide;
  buildingLod2Mat.shadowSide = THREE.DoubleSide;

  interface BuildingChunkRig {
    key: string;
    group: THREE.Group;
    lod0Group: THREE.Group;
    trimMesh: THREE.Mesh | null;
    trimVisible: boolean;
    lod1Mesh: THREE.Mesh;
    lod2Mesh: THREE.Mesh;
    shadowMeshes: THREE.Mesh[];
    centerX: number;
    centerY: number;
    centerZ: number;
    radius: number;
    attached: boolean;
    currentLod: 0 | 1 | 2;
  }
  const buildingChunks: BuildingChunkRig[] = [];
  const activeBuildingSectorKeys = new Set<string>();

  const makeChunkMesh = (
    pos: number[],
    norm: number[] | null,
    uv: number[] | null,
    col: number[],
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    matParams?: number[],
    lodWin?: number[]
  ): THREE.Mesh => {
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (norm) geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    if (matParams && matParams.length > 0) {
      geo.setAttribute('aMatParams', new THREE.Float32BufferAttribute(matParams, 2));
    }
    if (lodWin && lodWin.length > 0) {
      geo.setAttribute('aLodWin', new THREE.Float32BufferAttribute(lodWin, 3));
    }
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  };

  for (const [chunkKey, cb] of chunkBufferMap.entries()) {
    if (cb.wallPos.length === 0) continue;
    const chunkGroup = new THREE.Group();
    chunkGroup.matrixAutoUpdate = false;
    const lod0Group = new THREE.Group();
    lod0Group.matrixAutoUpdate = false;
    const shadowMeshes: THREE.Mesh[] = [];

    const wallMesh = makeChunkMesh(
      cb.wallPos, cb.wallNorm, cb.wallUv, cb.wallCol, wallMat, true, true, cb.wallMatParams
    );
    lod0Group.add(wallMesh);
    shadowMeshes.push(wallMesh);

    let trimMesh: THREE.Mesh | null = null;
    if (cb.trimBuf.pos.length > 0) {
      trimMesh = makeChunkMesh(
        cb.trimBuf.pos, cb.trimBuf.norm, cb.trimBuf.uv, cb.trimBuf.col, trimMat, false, true
      );
      lod0Group.add(trimMesh);
    }

    if (cb.zocPos.length > 0) {
      lod0Group.add(
        makeChunkMesh(cb.zocPos, cb.zocNorm, cb.zocUv, cb.zocCol, zocMat, false, true)
      );
    }
    if (cb.roofPos.length > 0) {
      const roofMesh = makeChunkMesh(cb.roofPos, cb.roofNorm, cb.roofUv, cb.roofCol, roofMat, true, true);
      lod0Group.add(roofMesh);
      shadowMeshes.push(roofMesh);
    }
    if (cb.winPos.length > 0) {
      lod0Group.add(makeChunkMesh(cb.winPos, cb.winNorm, cb.winUv, cb.winCol, windowInstMat, false, false));
    }

    const lod1Mesh = makeChunkMesh(
      cb.lod1Pos, cb.lod1Norm, null, cb.lod1Col, buildingLod1Mat, false, false, undefined, cb.lod1Win
    );
    lod1Mesh.visible = false;

    const lod2Mesh = makeChunkMesh(
      cb.lod2Pos, null, null, cb.lod2Col, buildingLod2Mat, false, false, undefined, cb.lod2Win
    );
    lod2Mesh.visible = false;

    const bs = wallMesh.geometry.boundingSphere;
    chunkGroup.add(lod0Group, lod1Mesh, lod2Mesh);
    chunkGroup.updateMatrix();
    worldGroup.add(chunkGroup);

    buildingChunks.push({
      key: chunkKey,
      group: chunkGroup,
      lod0Group,
      trimMesh,
      trimVisible: true,
      lod1Mesh,
      lod2Mesh,
      shadowMeshes,
      centerX: bs ? bs.center.x : 0,
      centerY: bs ? bs.center.y : 0,
      centerZ: bs ? bs.center.z : 0,
      radius: bs ? bs.radius : BLDG_CHUNK_SIZE * 0.75,
      attached: true,
      currentLod: 0,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. HERO 1:1 CALDAS LANDMARKS (EXACT REAL LOCATIONS)
  // ---------------------------------------------------------------------------
  const ringMat = track(new THREE.MeshStandardMaterial({ color: 0xd6c7b2, bumpMap: textures.trimBump, bumpScale: 0.045, roughness: 0.78 }));
  const curbMat = track(new THREE.MeshStandardMaterial({ color: 0xc8b9a3, bumpMap: textures.trimBump, bumpScale: 0.045, roughness: 0.76 }));
  const whiteStuccoMat = track(
    enhanceBuildingMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xf8f4ec,
        map: textures.trimMap,
        bumpMap: textures.trimBump,
        bumpScale: 0.04,
        roughnessMap: textures.trimRoughness,
        roughness: 0.68,
      }),
      {
        cavityAo: 0.34,
        vertexAoIndirectBoost: 0.42,
        groundBounceStrength: 0.42,
        microBumpStrength: 0,
        useStyleAttribute: false,
        weathering: false,
        lighting: buildingLighting,
      }
    )
  );
  const ironMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.68 }));
  const goldMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.25, metalness: 0.8 }));
  const clayRoofMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.roofMap,
      bumpMap: textures.roofBump,
      bumpScale: 0.11,
      roughnessMap: textures.roofRoughness,
      roughness: 0.72,
    })
  );
  whiteStuccoMat.shadowSide = THREE.DoubleSide;
  clayRoofMat.shadowSide = THREE.DoubleSide;

  // 4A. Central Kiosco / Bandstand at Parque Principal
  const parkGroup = new THREE.Group();
  worldGroup.add(parkGroup);
  const kx = CALDAS_KIOSCO_XZ.x;
  const kz = CALDAS_KIOSCO_XZ.z;
  const ky = groundHeightAtXZ(kx, kz);

  const podium = new THREE.Mesh(track(new THREE.CylinderGeometry(4.8, 5.2, 0.72, 8)), ringMat);
  podium.position.set(kx, ky + 0.48, kz);
  podium.castShadow = true;
  podium.receiveShadow = true;
  parkGroup.add(podium);

  const parkWhiteStuccoGeos: THREE.BufferGeometry[] = [];
  const balustradeGeo = track(new THREE.TorusGeometry(4.4, 0.1, 6, 8));
  balustradeGeo.rotateX(Math.PI / 2);
  balustradeGeo.translate(kx, ky + 1.38, kz);
  parkWhiteStuccoGeos.push(normalizeForMerge(balustradeGeo.clone()));

  const colGeoBase = new THREE.CylinderGeometry(0.18, 0.22, 3.4, 8);
  const kioskColGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const g = colGeoBase.clone();
    g.translate(kx + Math.cos(ang) * 3.9, ky + 2.45, kz + Math.sin(ang) * 3.9);
    kioskColGeos.push(normalizeForMerge(g));
  }
  colGeoBase.dispose();
  const mergedColsGeo = track(mergeGeometries(kioskColGeos, false));
  for (const g of kioskColGeos) g.dispose();
  const kioskColsMesh = new THREE.Mesh(mergedColsGeo, whiteStuccoMat);
  kioskColsMesh.castShadow = true;
  kioskColsMesh.receiveShadow = true;
  parkGroup.add(kioskColsMesh);

  const kioskRoof = new THREE.Mesh(track(new THREE.ConeGeometry(5.5, 2.8, 8)), clayRoofMat);
  kioskRoof.position.set(kx, ky + 5.5, kz);
  kioskRoof.castShadow = true;
  const kioskFinial = new THREE.Mesh(track(new THREE.SphereGeometry(0.35, 10, 8)), goldMat);
  kioskFinial.position.set(kx, ky + 7.05, kz);
  parkGroup.add(kioskRoof, kioskFinial);

  const fxPark = 9.5;
  const fzPark = 12.5;
  const fyPark = groundHeightAtXZ(fxPark, fzPark) + 0.14;
  const fGroup = new THREE.Group();
  fGroup.position.set(fxPark, fyPark, fzPark);
  const fBasin = new THREE.Mesh(track(new THREE.CylinderGeometry(2.3, 2.6, 0.65, 16)), curbMat);
  fBasin.position.y = 0.34;
  const fWater = new THREE.Mesh(track(new THREE.CylinderGeometry(2.05, 2.05, 0.1, 16)), riverWaterMat);
  fWater.position.y = 0.66;
  fGroup.add(fBasin, fWater);
  parkGroup.add(fGroup);

  const fPedGeo = new THREE.CylinderGeometry(0.35, 0.5, 1.5, 10);
  fPedGeo.translate(fxPark, fyPark + 1.05, fzPark);
  parkWhiteStuccoGeos.push(normalizeForMerge(fPedGeo));
  const fBowlGeo = new THREE.CylinderGeometry(1.1, 0.45, 0.35, 14);
  fBowlGeo.translate(fxPark, fyPark + 1.75, fzPark);
  parkWhiteStuccoGeos.push(normalizeForMerge(fBowlGeo));
  const parkWhiteStuccoMerged = track(mergeGeometries(parkWhiteStuccoGeos, false));
  for (const g of parkWhiteStuccoGeos) g.dispose();
  parkGroup.add(new THREE.Mesh(parkWhiteStuccoMerged, whiteStuccoMat));

  const signTex = track(makeCaldasSignTexture(compressionCaps, maxAnisotropy));
  const signBoardMat = track(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 }));
  const signGroup = new THREE.Group();
  signGroup.position.set(10.5, groundHeightAtXZ(10.5, -21.5) + 0.15, -21.5);
  signGroup.rotation.y = -0.14;
  const signPlinth = new THREE.Mesh(track(new THREE.BoxGeometry(5.8, 0.55, 1.2)), curbMat);
  signPlinth.position.y = 0.28;
  const signBoard = new THREE.Mesh(track(new THREE.BoxGeometry(5.4, 1.4, 0.28)), [
    curbMat, curbMat, curbMat, curbMat, signBoardMat, signBoardMat,
  ]);
  signBoard.position.y = 1.26;
  signBoard.castShadow = true;
  signGroup.add(signPlinth, signBoard);
  parkGroup.add(signGroup);

  const benchGeo = track(new THREE.BoxGeometry(2.0, 0.52, 0.68));
  const benchMat = track(new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.8 }));
  const benchesInst = new THREE.InstancedMesh(benchGeo, benchMat, 12);
  benchesInst.castShadow = true;
  benchesInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const bx = kx + Math.cos(ang) * 9.5;
    const bz = kz + Math.sin(ang) * 9.5;
    dummy.position.set(bx, groundHeightAtXZ(bx, bz) + 0.44, bz);
    dummy.rotation.set(0, -ang + Math.PI / 2, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    benchesInst.setMatrixAt(i, dummy.matrix);
  }
  benchesInst.instanceMatrix.needsUpdate = true;
  parkGroup.add(benchesInst);

  // 4B. Catedral Nuestra Señora de las Mercedes (batched twin towers by shared material)
  const catedralBldg = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral');
  if (catedralBldg) {
    const cx = catedralBldg.x;
    const cz = catedralBldg.z;
    const cy = groundHeightAtXZ(cx, cz);
    const catGroup = new THREE.Group();
    catGroup.position.set(cx, cy, cz);

    const catTrimMat = track(
      enhanceBuildingMaterial(
        new THREE.MeshStandardMaterial({
          color: 0xd6c3a5,
          map: textures.trimMap,
          bumpMap: textures.trimBump,
          bumpScale: 0.045,
          roughnessMap: textures.trimRoughness,
          roughness: 0.62,
        }),
        {
          cavityAo: 0.36,
          vertexAoIndirectBoost: 0.42,
          groundBounceStrength: 0.44,
          microBumpStrength: 0,
          useStyleAttribute: false,
          weathering: false,
          lighting: buildingLighting,
        }
      )
    );
    const darkArchMat = track(new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.85 }));

    const catTowers: THREE.BufferGeometry[] = [];
    const catBelfries: THREE.BufferGeometry[] = [];
    const catArches: THREE.BufferGeometry[] = [];
    const catSpires: THREE.BufferGeometry[] = [];
    const catCrosses: THREE.BufferGeometry[] = [];

    for (const tz of [-9.5, 9.5]) {
      const tGeo = new THREE.BoxGeometry(6.2, 26, 6.2);
      tGeo.translate(11.5, 13.0, tz);
      catTowers.push(normalizeForMerge(tGeo));

      // Stepped classical cornices, mid-shaft belt courses & stone plinth bases on Catedral twin towers
      for (const [cyBand, bw, bh] of [
        [1.1, 6.9, 1.4],
        [8.5, 6.65, 0.55],
        [16.8, 6.75, 0.62],
        [25.6, 7.15, 0.75],
        [26.25, 6.6, 0.35],
        [31.1, 5.75, 0.55],
      ] as const) {
        const band = new THREE.BoxGeometry(bw, bh, bw);
        band.translate(11.5, cyBand, tz);
        catBelfries.push(normalizeForMerge(band));
      }

      // Corner pilasters on each bell tower
      for (const pxOff of [-3.05, 3.05]) {
        for (const pzOff of [-3.05, 3.05]) {
          const pil = new THREE.BoxGeometry(0.45, 24.4, 0.45);
          pil.translate(11.5 + pxOff, 13.4, tz + pzOff);
          catBelfries.push(normalizeForMerge(pil));
        }
      }

      const bGeo = new THREE.BoxGeometry(5.0, 5.8, 5.0);
      bGeo.translate(11.5, 28.2, tz);
      catBelfries.push(normalizeForMerge(bGeo));

      const aGeo = new THREE.BoxGeometry(5.2, 2.8, 2.0);
      aGeo.translate(11.5, 28.0, tz);
      catArches.push(normalizeForMerge(aGeo));

      const sGeo = new THREE.ConeGeometry(2.7, 5.5, 8);
      sGeo.translate(11.5, 33.8, tz);
      catSpires.push(normalizeForMerge(sGeo));

      const cvGeo = new THREE.BoxGeometry(0.3, 2.4, 0.3);
      cvGeo.translate(11.5, 37.4, tz);
      catCrosses.push(normalizeForMerge(cvGeo));

      const chGeo = new THREE.BoxGeometry(0.3, 0.3, 1.4);
      chGeo.translate(11.5, 37.9, tz);
      catCrosses.push(normalizeForMerge(chGeo));
    }

    const catTowerMesh = new THREE.Mesh(track(mergeGeometries(catTowers, false)), whiteStuccoMat);
    catTowerMesh.castShadow = true;
    catTowerMesh.receiveShadow = true;
    for (const g of catTowers) g.dispose();
    const catBelfryMesh = new THREE.Mesh(track(mergeGeometries(catBelfries, false)), catTrimMat);
    catBelfryMesh.castShadow = true;
    catBelfryMesh.receiveShadow = true;
    for (const g of catBelfries) g.dispose();
    const catArchMesh = new THREE.Mesh(track(mergeGeometries(catArches, false)), darkArchMat);
    for (const g of catArches) g.dispose();
    const catSpireMesh = new THREE.Mesh(track(mergeGeometries(catSpires, false)), clayRoofMat);
    catSpireMesh.castShadow = true;
    for (const g of catSpires) g.dispose();
    const catCrossMesh = new THREE.Mesh(track(mergeGeometries(catCrosses, false)), goldMat);
    for (const g of catCrosses) g.dispose();

    const roseWin = new THREE.Mesh(
      track(new THREE.CylinderGeometry(2.2, 2.2, 0.5, 16)),
      track(new THREE.MeshStandardMaterial({ color: 0x1e3a8a, emissive: 0x2563eb, emissiveIntensity: 0.45 }))
    );
    roseWin.rotation.z = Math.PI / 2;
    roseWin.position.set(14.6, 13.5, 0);
    catGroup.add(catTowerMesh, catBelfryMesh, catArchMesh, catSpireMesh, catCrossMesh, roseWin);
    worldGroup.add(catGroup);
  }

  // 4C. Flagpoles at Plazoleta Alcaldía
  {
    const fx = 74;
    const fz = 5;
    const fy = groundHeightAtXZ(fx, fz);
    const flagGroup = new THREE.Group();
    flagGroup.position.set(fx, fy, fz);
    const poleGeoA = new THREE.CylinderGeometry(0.07, 0.1, 8.5, 8);
    poleGeoA.translate(-2.2, 4.25, 0);
    const poleGeoB = new THREE.CylinderGeometry(0.07, 0.1, 8.5, 8);
    poleGeoB.translate(2.2, 4.25, 0);
    const mergedPolesGeo = track(mergeGeometries([normalizeForMerge(poleGeoA), normalizeForMerge(poleGeoB)], false));
    poleGeoA.dispose();
    poleGeoB.dispose();
    const polesMesh = new THREE.Mesh(mergedPolesGeo, ironMat);
    const fYellow = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.6, 0.06)), track(new THREE.MeshStandardMaterial({ color: 0xfacc15 })));
    fYellow.position.set(-1.2, 8.0, 0);
    const fBlue = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.3, 0.06)), track(new THREE.MeshStandardMaterial({ color: 0x1d4ed8 })));
    fBlue.position.set(-1.2, 7.55, 0);
    const fRed = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.3, 0.06)), track(new THREE.MeshStandardMaterial({ color: 0xdc2626 })));
    fRed.position.set(-1.2, 7.25, 0);
    const aWhite = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.58, 0.06)), whiteStuccoMat);
    aWhite.position.set(3.2, 7.9, 0);
    const aGreen = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.58, 0.06)), track(new THREE.MeshStandardMaterial({ color: 0x15803d })));
    aGreen.position.set(3.2, 7.32, 0);
    flagGroup.add(polesMesh, fYellow, fBlue, fRed, aWhite, aGreen);
    worldGroup.add(flagGroup);
  }

  // ---------------------------------------------------------------------------
  // 5. INSTANCED PAISA VEGETATION, STREETLIGHTS & TRAFFIC SIGNALS (160m cells)
  // ---------------------------------------------------------------------------
  const rng = makeRng(20261213);
  const treeSpots: Array<{ x: number; y: number; z: number; scale: number; isPalm: boolean }> = [];

  const parqueTrees: Array<[number, number, boolean]> = [
    [-16, -16, false], [16, -16, true], [-16, 16, false], [16, 16, false],
    [-20, 0, true], [20, 0, false], [-8, 18, false], [-18, -8, true],
    [18, 8, true], [-6, -18, false],
  ];
  for (const [tx, tz, isPalm] of parqueTrees) {
    treeSpots.push({ x: tx, y: groundHeightAtXZ(tx, tz), z: tz, scale: 0.9 + rng() * 0.3, isPalm });
  }

  for (let attempt = 0; attempt < 950 && treeSpots.length < 340; attempt++) {
    const tx = -620 + rng() * 1240;
    const tz = -620 + rng() * 1240;
    if (Math.abs(tx) < 35 && Math.abs(tz) < 35) continue;
    if (isNearAnyRoadXZ(tx, tz, 3.2)) continue;
    if (isNearAnyRampCorridorXZ(tx, tz, 6.0)) continue;
    const nearCols = queryStaticCollidersNear(tx, tz, 4.5);
    let blocked = false;
    for (let k = 0; k < nearCols.length; k++) {
      const col = nearCols[k];
      const rad = col.kind === 'box' ? Math.max(col.halfW, col.halfD) + 2.5 : col.radius + 2.5;
      const dx = tx - col.x;
      const dz = tz - col.z;
      if (dx * dx + dz * dz < rad * rad) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    treeSpots.push({
      x: tx,
      y: groundHeightAtXZ(tx, tz),
      z: tz,
      scale: 0.8 + rng() * 0.55,
      isPalm: rng() < 0.25,
    });
  }

  const trunkGeo = track(new THREE.CylinderGeometry(0.18, 0.32, 3.8, 7));
  {
    const tPos = trunkGeo.getAttribute('position') as THREE.BufferAttribute;
    const tCols = new Float32Array(tPos.count * 3);
    for (let i = 0; i < tPos.count; i++) {
      const ty = THREE.MathUtils.clamp((tPos.getY(i) + 1.9) / 3.8, 0, 1);
      // Dark under-canopy occlusion near top & grounded soil contact near roots
      const ao = ty < 0.22 ? 0.62 + (ty / 0.22) * 0.34 : ty > 0.7 ? 0.96 - ((ty - 0.7) / 0.3) * 0.36 : 0.96;
      tCols[i * 3] = ao;
      tCols[i * 3 + 1] = ao;
      tCols[i * 3 + 2] = ao;
    }
    trunkGeo.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
  }
  const trunkMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({ color: 0x5c3a21, vertexColors: true, roughness: 0.9 }),
      { cavityAo: 0.3, vertexAoIndirectBoost: 0.35, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const crownParts: THREE.BufferGeometry[] = [];
  const cMain = new THREE.DodecahedronGeometry(2.15, 1);
  cMain.translate(0, 0.15, 0);
  crownParts.push(normalizeForMerge(cMain));
  const cSub1 = new THREE.DodecahedronGeometry(1.55, 1);
  cSub1.translate(1.25, -0.25, 0.75);
  crownParts.push(normalizeForMerge(cSub1));
  const cSub2 = new THREE.DodecahedronGeometry(1.45, 1);
  cSub2.translate(-1.15, -0.15, -0.85);
  crownParts.push(normalizeForMerge(cSub2));
  const cTop = new THREE.DodecahedronGeometry(1.35, 1);
  cTop.translate(-0.3, 1.15, 0.4);
  crownParts.push(normalizeForMerge(cTop));
  const crownGeo = track(mergeGeometries(crownParts, false));
  crownParts.forEach((g) => g.dispose());
  const crownLoGeo = track(new THREE.IcosahedronGeometry(2.35, 0));

  const bakeCrownVertexAo = (geo: THREE.BufferGeometry) => {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const radial = Math.min(1, Math.hypot(px, py * 0.85, pz) / 2.65);
      const heightT = THREE.MathUtils.clamp((py + 2.2) / 4.7, 0, 1);
      // Inner foliage crevices & lower undersides darken naturally while upper sun-catching lobes pop
      const ao = THREE.MathUtils.clamp(0.54 + heightT * 0.36 + radial * 0.18, 0.54, 1.06);
      cols[i * 3] = ao;
      cols[i * 3 + 1] = ao;
      cols[i * 3 + 2] = ao * 0.96;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  };
  bakeCrownVertexAo(crownGeo);
  bakeCrownVertexAo(crownLoGeo);

  const crownMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.84 }),
      { cavityAo: 0.42, vertexAoIndirectBoost: 0.48, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const leafColors = [
    new THREE.Color('#2e6b46'),
    new THREE.Color('#3c7d49'),
    new THREE.Color('#355f38'),
    new THREE.Color('#4a854b'),
    new THREE.Color('#5d8d41'),
  ];

  const PROP_CELL_SIZE = 160;
  interface TreeCellRig {
    group: THREE.Group;
    trunksInst: THREE.InstancedMesh;
    crownsHiInst: THREE.InstancedMesh;
    crownsLoInst: THREE.InstancedMesh;
    centerX: number;
    centerY: number;
    centerZ: number;
    radius: number;
    attached: boolean;
    useHi: boolean;
  }
  const treeCellsMap = new Map<string, typeof treeSpots>();
  for (let i = 0; i < treeSpots.length; i++) {
    const t = treeSpots[i];
    const key = `${Math.floor(t.x / PROP_CELL_SIZE)},${Math.floor(t.z / PROP_CELL_SIZE)}`;
    let list = treeCellsMap.get(key);
    if (!list) {
      list = [];
      treeCellsMap.set(key, list);
    }
    list.push(t);
  }
  const treeCells: TreeCellRig[] = [];
  for (const list of treeCellsMap.values()) {
    const cellGroup = new THREE.Group();
    const trunksInst = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
    const crownsHiInst = new THREE.InstancedMesh(crownGeo, crownMat, list.length);
    const crownsLoInst = new THREE.InstancedMesh(crownLoGeo, crownMat, list.length);
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      sumX += t.x;
      sumY += t.y;
      sumZ += t.z;
      const hScale = t.isPalm ? t.scale * 1.35 : t.scale;
      dummy.position.set(t.x, t.y + 1.9 * hScale, t.z);
      dummy.rotation.set(0, i * 0.7, 0);
      dummy.scale.set(t.scale * (t.isPalm ? 0.78 : 1), hScale, t.scale * (t.isPalm ? 0.78 : 1));
      dummy.updateMatrix();
      trunksInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, t.y + 4.15 * hScale, t.z);
      dummy.scale.set(t.scale * (t.isPalm ? 1.1 : 1.0), t.scale * (t.isPalm ? 0.78 : 0.95), t.scale * (t.isPalm ? 1.1 : 1.0));
      dummy.updateMatrix();
      crownsHiInst.setMatrixAt(i, dummy.matrix);
      crownsLoInst.setMatrixAt(i, dummy.matrix);
      const col = leafColors[i % leafColors.length];
      crownsHiInst.setColorAt(i, col);
      crownsLoInst.setColorAt(i, col);
    }
    trunksInst.instanceMatrix.needsUpdate = true;
    crownsHiInst.instanceMatrix.needsUpdate = true;
    crownsLoInst.instanceMatrix.needsUpdate = true;
    if (crownsHiInst.instanceColor) crownsHiInst.instanceColor.needsUpdate = true;
    if (crownsLoInst.instanceColor) crownsLoInst.instanceColor.needsUpdate = true;
    trunksInst.computeBoundingSphere();
    crownsHiInst.computeBoundingSphere();
    crownsLoInst.computeBoundingSphere();
    crownsLoInst.visible = false;

    const cx = sumX / list.length;
    const cy = sumY / list.length + 2.5;
    const cz = sumZ / list.length;
    let maxR2 = 24 * 24;
    for (let i = 0; i < list.length; i++) {
      const dx = list[i].x - cx;
      const dz = list[i].z - cz;
      const d2 = dx * dx + dz * dz + 80;
      if (d2 > maxR2) maxR2 = d2;
    }

    cellGroup.add(trunksInst, crownsHiInst, crownsLoInst);
    worldGroup.add(cellGroup);
    treeCells.push({
      group: cellGroup,
      trunksInst,
      crownsHiInst,
      crownsLoInst,
      centerX: cx,
      centerY: cy,
      centerZ: cz,
      radius: Math.sqrt(maxR2),
      attached: true,
      useHi: true,
    });
  }

  // Remodeled downward-facing hooded streetlamps strictly on raised sidewalks facing the road (160m cells)
  const lampPositions = buildCaldasStreetLamps();

  const lampIronParts: THREE.BufferGeometry[] = [];
  // Octagonal anchor flange & base plinth flush with sidewalk y = 0
  const lFlange = new THREE.CylinderGeometry(0.24, 0.25, 0.08, 6);
  lFlange.translate(0, 0.04, 0);
  lampIronParts.push(normalizeForMerge(lFlange));
  const lPlinth = new THREE.CylinderGeometry(0.16, 0.22, 0.46, 6);
  lPlinth.translate(0, 0.27, 0);
  lampIronParts.push(normalizeForMerge(lPlinth));
  // Tapered steel mast
  const lMast = new THREE.CylinderGeometry(0.085, 0.125, 4.95, 6);
  lMast.translate(0, 2.94, 0);
  lampIronParts.push(normalizeForMerge(lMast));
  // Swept overhanging bracket arm extending along local +X toward the road lane
  const lArmA = new THREE.CylinderGeometry(0.06, 0.075, 0.96, 6);
  lArmA.rotateZ(-0.92);
  lArmA.translate(0.36, 5.56, 0);
  lampIronParts.push(normalizeForMerge(lArmA));
  const lArmB = new THREE.CylinderGeometry(0.052, 0.06, 1.02, 6);
  lArmB.rotateZ(-1.32);
  lArmB.translate(1.16, 5.96, 0);
  lampIronParts.push(normalizeForMerge(lArmB));
  // Diagonal under-brace gusset
  const lBrace = new THREE.CylinderGeometry(0.032, 0.038, 1.06, 5);
  lBrace.rotateZ(-0.62);
  lBrace.translate(0.34, 5.18, 0);
  lampIronParts.push(normalizeForMerge(lBrace));
  // Cobra-head downward luminaire housing + dark sky-shielding top hood
  const lHeadBody = new THREE.BoxGeometry(0.76, 0.15, 0.34);
  lHeadBody.rotateZ(-0.09);
  lHeadBody.translate(STREET_LAMP_ARM_REACH_M + 0.04, STREET_LAMP_LENS_HEIGHT_M + 0.09, 0);
  lampIronParts.push(normalizeForMerge(lHeadBody));
  const lHeadHood = new THREE.BoxGeometry(0.86, 0.08, 0.42);
  lHeadHood.rotateZ(-0.09);
  lHeadHood.translate(STREET_LAMP_ARM_REACH_M + 0.04, STREET_LAMP_LENS_HEIGHT_M + 0.17, 0);
  lampIronParts.push(normalizeForMerge(lHeadHood));
  const lampPoleGeo = track(mergeGeometries(lampIronParts, false));
  lampIronParts.forEach((g) => g.dispose());

  // Flat recessed downward-facing LED/sodium lens mounted underneath the hooded housing
  const lampBulbGeo = track(new THREE.BoxGeometry(0.58, 0.055, 0.24));
  lampBulbGeo.rotateZ(-0.09);
  lampBulbGeo.translate(STREET_LAMP_ARM_REACH_M + 0.04, STREET_LAMP_LENS_HEIGHT_M + 0.005, 0);

  const bulbMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff5d6,
      emissive: 0xffcf70,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    })
  );

  // Subtle downward volumetric glow cone with smooth Fresnel edge fade & vertical ground fade
  // (FrontSide prevents double-stacking brightness; Fresnel eliminates hard geometric triangle edges)
  const coneHeight = STREET_LAMP_LENS_HEIGHT_M - 0.1;
  const lampConeGeo = track(new THREE.CylinderGeometry(0.24, 2.75, coneHeight, 14, 1, true));
  const conePos = lampConeGeo.attributes.position as THREE.BufferAttribute;
  const coneFade = new Float32Array(conePos.count);
  for (let vi = 0; vi < conePos.count; vi++) {
    const vy = conePos.getY(vi);
    coneFade[vi] = Math.max(0, Math.min(1, (vy + coneHeight * 0.5) / coneHeight));
  }
  lampConeGeo.setAttribute('aConeT', new THREE.BufferAttribute(coneFade, 1));
  // Anchor top opening flush beneath the downward lens and tilt gently forward into the road lane
  lampConeGeo.translate(0, -coneHeight * 0.5, 0);
  lampConeGeo.rotateZ(0.11);
  lampConeGeo.translate(STREET_LAMP_ARM_REACH_M + 0.04, STREET_LAMP_LENS_HEIGHT_M - 0.02, 0);

  const lampConeOpacityUniform = { value: 0.0 };
  const lampConeFadeStartUniform = { value: 28.0 };
  const lampConeFadeEndUniform = { value: 64.0 };
  const lampFadeStartUniform = { value: 240.0 };
  const lampFadeEndUniform = { value: 420.0 };
  const lampConeMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffd27a) },
        uOpacity: lampConeOpacityUniform,
        uFadeStart: lampConeFadeStartUniform,
        uFadeEnd: lampConeFadeEndUniform,
      },
      vertexShader: /* glsl */ `
        attribute float aConeT;
        varying float vConeT;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying float vCamDist;
        void main() {
          vConeT = aConeT;
          vec4 worldPos = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            worldPos = instanceMatrix * worldPos;
          #endif
          vCamDist = length(cameraPosition - (modelMatrix * worldPos).xyz);
          vec4 mvPos = viewMatrix * (modelMatrix * worldPos);
          vViewPos = -mvPos.xyz;
          vec3 nrm = normal;
          #ifdef USE_INSTANCING
            nrm = mat3(instanceMatrix) * nrm;
          #endif
          vNormalView = normalize(normalMatrix * nrm);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        varying float vConeT;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying float vCamDist;
        void main() {
          float camFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, vCamDist);
          if (camFade < 0.005) discard;
          vec3 viewDir = normalize(vViewPos);
          float edgeFade = pow(clamp(abs(dot(normalize(vNormalView), viewDir)), 0.0, 1.0), 1.9);
          // Smooth vertical decay from bright warm halo just beneath lens to 0 at road level
          float vertFade = pow(vConeT, 1.85) * smoothstep(0.0, 0.22, vConeT);
          float topSoft = smoothstep(1.0, 0.94, vConeT);
          float alpha = edgeFade * vertFade * (0.65 + 0.35 * topSoft) * uOpacity * camFade;
          if (alpha < 0.002) discard;
          gl_FragColor = vec4(uColor * alpha, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    })
  );
  lampConeMat.visible = false;

  // Step-matched dual-height instanced ground light pools for ALL streetlamps (1 single draw call/cell):
  // - Sidewalk quad sits +1.2cm above raised sidewalk bricks (y = 0.182m, x in [-2.0, +0.40])
  // - Asphalt quad sits +1.0cm above road asphalt (y = 0.124m, x in [+0.48, +7.80]) so tires never clip!
  // Both quads share one continuous elliptical UV space centered over the lane at (2.15, 0).
  const poolCX = 2.15;
  const poolRX = 5.65;
  const poolRZ = 8.8;
  const makeSteppedPoolQuad = (xMin: number, xMax: number, yVal: number): THREE.BufferGeometry => {
    const w = xMax - xMin;
    const g = new THREE.PlaneGeometry(w, poolRZ * 2);
    g.rotateX(-Math.PI / 2);
    g.translate((xMin + xMax) * 0.5, yVal, 0);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let vi = 0; vi < pos.count; vi++) {
      const px = pos.getX(vi);
      const pz = pos.getZ(vi);
      uv.setXY(vi, 0.5 + (px - poolCX) / (poolRX * 2), 0.5 + pz / (poolRZ * 2));
    }
    uv.needsUpdate = true;
    return normalizeForMerge(g);
  };
  const poolSidewalkPart = makeSteppedPoolQuad(-2.0, STREET_LAMP_CURB_OFFSET_M - 0.08, SURFACE_SIDEWALK_HEIGHT + 0.008);
  const poolRoadPart = makeSteppedPoolQuad(STREET_LAMP_CURB_OFFSET_M + 0.02, 7.8, 0.120);
  const lampPoolGeo = track(mergeGeometries([poolSidewalkPart, poolRoadPart], false));
  poolSidewalkPart.dispose();
  poolRoadPart.dispose();

  const lampPoolOpacityUniform = { value: 0.0 };
  const lampPoolMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffc96b) },
        uCoreColor: { value: new THREE.Color(0xffe4a8) },
        uOpacity: lampPoolOpacityUniform,
        uFadeStart: lampFadeStartUniform,
        uFadeEnd: lampFadeEndUniform,
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vCamDist;
        void main() {
          vUv = uv;
          vec4 worldPos = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            worldPos = instanceMatrix * worldPos;
          #endif
          vec4 wp = modelMatrix * worldPos;
          vCamDist = length(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform vec3 uCoreColor;
        uniform float uOpacity;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        varying vec2 vUv;
        varying float vCamDist;
        void main() {
          float camFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, vCamDist);
          if (camFade < 0.005) discard;
          vec2 p = (vUv - 0.5) * 2.0;
          float r2 = dot(p, p);
          if (r2 >= 1.0) discard;
          float r = sqrt(r2);
          float core = exp(-r2 * 4.2);
          float spread = (1.0 - r);
          float glow = (core * 0.58 + spread * spread * 0.44) * smoothstep(1.0, 0.72, r);
          float alpha = glow * uOpacity * camFade;
          if (alpha < 0.002) discard;
          vec3 col = mix(uColor, uCoreColor, core * 0.5);
          gl_FragColor = vec4(col * alpha, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      // Strictly beats sidewalk (-1), roadMinor (-2), roadMajor (-3), and intersection cap (-4) at all distances
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
      side: THREE.FrontSide,
    })
  );
  lampPoolMat.visible = false;

  const _poolUp = new THREE.Vector3();
  const _poolX = new THREE.Vector3();
  const _poolZ = new THREE.Vector3();
  const _poolMat = new THREE.Matrix4();

  interface LampCellRig {
    group: THREE.Group;
    centerX: number;
    centerY: number;
    centerZ: number;
    radius: number;
    attached: boolean;
  }
  const lampCellsMap = new Map<string, typeof lampPositions>();
  for (let i = 0; i < lampPositions.length; i++) {
    const lp = lampPositions[i];
    const key = `${Math.floor(lp.x / PROP_CELL_SIZE)},${Math.floor(lp.z / PROP_CELL_SIZE)}`;
    let list = lampCellsMap.get(key);
    if (!list) {
      list = [];
      lampCellsMap.set(key, list);
    }
    list.push(lp);
  }
  const lampCells: LampCellRig[] = [];
  for (const list of lampCellsMap.values()) {
    const cellGroup = new THREE.Group();
    const lampsInst = new THREE.InstancedMesh(lampPoleGeo, ironMat, list.length);
    const bulbsInst = new THREE.InstancedMesh(lampBulbGeo, bulbMat, list.length);
    const conesInst = new THREE.InstancedMesh(lampConeGeo, lampConeMat, list.length);
    const poolsInst = new THREE.InstancedMesh(lampPoolGeo, lampPoolMat, list.length);
    poolsInst.renderOrder = 1;
    conesInst.renderOrder = 2;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    for (let i = 0; i < list.length; i++) {
      const lp = list[i];
      sumX += lp.x;
      sumY += lp.y;
      sumZ += lp.z;
      dummy.position.set(lp.x, lp.y, lp.z);
      dummy.rotation.set(0, lp.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampsInst.setMatrixAt(i, dummy.matrix);
      bulbsInst.setMatrixAt(i, dummy.matrix);
      conesInst.setMatrixAt(i, dummy.matrix);

      // Anchor stepped road+sidewalk pool at pole base terrain height, tilted along local hill slope
      const hxP = groundHeightAtXZ(lp.targetX + 2.0, lp.targetZ);
      const hxM = groundHeightAtXZ(lp.targetX - 2.0, lp.targetZ);
      const hzP = groundHeightAtXZ(lp.targetX, lp.targetZ + 2.0);
      const hzM = groundHeightAtXZ(lp.targetX, lp.targetZ - 2.0);
      _poolUp.set(hxM - hxP, 4.0, hzM - hzP).normalize();
      _poolX.set(Math.cos(lp.rotY), 0, -Math.sin(lp.rotY));
      _poolZ.crossVectors(_poolX, _poolUp).normalize();
      _poolX.crossVectors(_poolUp, _poolZ).normalize();
      const baseGroundY = groundHeightAtXZ(lp.x, lp.z);
      _poolMat.makeBasis(_poolX, _poolUp, _poolZ);
      _poolMat.setPosition(lp.x, baseGroundY, lp.z);
      poolsInst.setMatrixAt(i, _poolMat);
    }
    lampsInst.instanceMatrix.needsUpdate = true;
    bulbsInst.instanceMatrix.needsUpdate = true;
    conesInst.instanceMatrix.needsUpdate = true;
    poolsInst.instanceMatrix.needsUpdate = true;
    lampsInst.computeBoundingSphere();
    bulbsInst.computeBoundingSphere();
    conesInst.computeBoundingSphere();
    poolsInst.computeBoundingSphere();

    const cx = sumX / list.length;
    const cy = sumY / list.length + 3.1;
    const cz = sumZ / list.length;
    let maxR2 = 24 * 24;
    for (let i = 0; i < list.length; i++) {
      const dx = list[i].x - cx;
      const dz = list[i].z - cz;
      const d2 = dx * dx + dz * dz + 144;
      if (d2 > maxR2) maxR2 = d2;
    }

    cellGroup.add(lampsInst, bulbsInst, poolsInst, conesInst);
    worldGroup.add(cellGroup);
    lampCells.push({
      group: cellGroup,
      centerX: cx,
      centerY: cy,
      centerZ: cz,
      radius: Math.sqrt(maxR2),
      attached: true,
    });
  }

  // Functional Instanced Traffic Signals
  interface TrafficSignalRig {
    nodeId: string;
    x: number;
    y: number;
    z: number;
    nsPostIdx: number;
    ewPostIdx: number;
    nsLensStart: number;
    ewLensStart: number;
    lastNs: SignalColor | '';
    lastEw: SignalColor | '';
  }
  const trafficSignalRigs: TrafficSignalRig[] = [];

  const sigIronParts: THREE.BufferGeometry[] = [];
  const sPost = new THREE.CylinderGeometry(0.11, 0.15, 5.4, 8);
  sPost.translate(0, 2.7, 0);
  sigIronParts.push(normalizeForMerge(sPost));
  const sArm = new THREE.BoxGeometry(3.2, 0.14, 0.14);
  sArm.translate(-1.55, 5.25, 0);
  sigIronParts.push(normalizeForMerge(sArm));
  const sHousing = new THREE.BoxGeometry(0.46, 1.32, 0.34);
  sHousing.translate(-2.65, 4.82, 0);
  sigIronParts.push(normalizeForMerge(sHousing));
  const sigPostIronGeo = track(mergeGeometries(sigIronParts, false));
  sigIronParts.forEach((g) => g.dispose());

  const sigTrimGeo = track(new THREE.BoxGeometry(0.52, 1.38, 0.06));
  sigTrimGeo.translate(-2.65, 4.82, -0.15);
  const sigYellowFrameMat = track(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 }));
  const sigLensGeo = track(new THREE.SphereGeometry(0.135, 8, 8));
  const sigLensMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));

  const signalPostPlacements: Array<{ px: number; py: number; pz: number; rotY: number }> = [];
  for (const cfg of CALDAS_SIGNALIZED_NODES) {
    const node = getRoadNodeById(cfg.nodeId);
    if (!node) continue;
    const xz = latLngToMetersXZ(node.lat, node.lng);
    const offset = node.isMain ? 6.2 : 5.2;

    const nsPostIdx = signalPostPlacements.length;
    const nsLensStart = nsPostIdx * 6;
    const sx1 = xz.x + offset;
    const sz1 = xz.z + offset;
    signalPostPlacements.push({ px: sx1, py: groundHeightAtXZ(sx1, sz1), pz: sz1, rotY: 0 });

    const ewPostIdx = signalPostPlacements.length;
    const ewLensStart = ewPostIdx * 6;
    const sx2 = xz.x - offset;
    const sz2 = xz.z - offset;
    signalPostPlacements.push({ px: sx2, py: groundHeightAtXZ(sx2, sz2), pz: sz2, rotY: Math.PI / 2 });

    trafficSignalRigs.push({
      nodeId: cfg.nodeId,
      x: xz.x,
      y: groundHeightAtXZ(xz.x, xz.z),
      z: xz.z,
      nsPostIdx,
      ewPostIdx,
      nsLensStart,
      ewLensStart,
      lastNs: '',
      lastEw: '',
    });
  }

  const totalSignalPosts = Math.max(1, signalPostPlacements.length);
  const sigPostsIronInst = new THREE.InstancedMesh(sigPostIronGeo, ironMat, totalSignalPosts);
  const sigBackingsInst = new THREE.InstancedMesh(sigTrimGeo, sigYellowFrameMat, totalSignalPosts);
  const sigLensesInst = new THREE.InstancedMesh(sigLensGeo, sigLensMat, totalSignalPosts * 6);
  sigPostsIronInst.count = signalPostPlacements.length;
  sigBackingsInst.count = signalPostPlacements.length;
  sigLensesInst.count = signalPostPlacements.length * 6;
  // Knocked-down poles can slide outside their initial bounding sphere across intersections
  sigPostsIronInst.frustumCulled = false;
  sigBackingsInst.frustumCulled = false;
  sigLensesInst.frustumCulled = false;

  const _postMat4 = new THREE.Matrix4();
  const _lensLocalMat4 = new THREE.Matrix4();
  const _lensWorldMat4 = new THREE.Matrix4();
  const _initLensCol = new THREE.Color(0x222222);
  const _deadPoleLensCol = new THREE.Color(0x0b0f17);
  const _syncPolePos = new THREE.Vector3();
  const _syncPoleQuat = new THREE.Quaternion();
  const _syncPoleScale = new THREE.Vector3(1, 1, 1);
  const _poleBrokenFlag = new Uint8Array(totalSignalPosts);
  const _poleNeedsSettleSync = new Uint8Array(totalSignalPosts);
  const lensLocalYs = [0.38, 0.0, -0.38];

  for (let p = 0; p < signalPostPlacements.length; p++) {
    const pl = signalPostPlacements[p];
    dummy.position.set(pl.px, pl.py, pl.pz);
    dummy.rotation.set(0, pl.rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    _postMat4.copy(dummy.matrix);
    sigPostsIronInst.setMatrixAt(p, _postMat4);
    sigBackingsInst.setMatrixAt(p, _postMat4);

    let lIdx = p * 6;
    for (let li = 0; li < 3; li++) {
      const ly = 4.82 + lensLocalYs[li];
      _lensLocalMat4.makeTranslation(-2.65, ly, 0.17);
      _lensWorldMat4.multiplyMatrices(_postMat4, _lensLocalMat4);
      sigLensesInst.setMatrixAt(lIdx, _lensWorldMat4);
      sigLensesInst.setColorAt(lIdx, _initLensCol);
      lIdx++;
      _lensLocalMat4.makeTranslation(-2.65, ly, -0.17);
      _lensWorldMat4.multiplyMatrices(_postMat4, _lensLocalMat4);
      sigLensesInst.setMatrixAt(lIdx, _lensWorldMat4);
      sigLensesInst.setColorAt(lIdx, _initLensCol);
      lIdx++;
    }
  }
  sigPostsIronInst.instanceMatrix.needsUpdate = true;
  sigBackingsInst.instanceMatrix.needsUpdate = true;
  sigLensesInst.instanceMatrix.needsUpdate = true;
  if (sigLensesInst.instanceColor) sigLensesInst.instanceColor.needsUpdate = true;
  sigPostsIronInst.computeBoundingSphere();
  sigBackingsInst.computeBoundingSphere();
  sigLensesInst.computeBoundingSphere();
  worldGroup.add(sigPostsIronInst, sigBackingsInst, sigLensesInst);

  // Pool of unshadowed downward-aimed dynamic SpotLights attached to the closest streetlamps
  const pooledLights: THREE.SpotLight[] = [];
  const pooledLightTargets: THREE.Object3D[] = [];
  for (let i = 0; i < 6; i++) {
    const spot = new THREE.SpotLight(0xffd691, 0, 32, 1.02, 0.82, 1.5);
    spot.castShadow = false;
    spot.matrixAutoUpdate = false;
    const tgt = new THREE.Object3D();
    tgt.matrixAutoUpdate = false;
    spot.target = tgt;
    spot.updateMatrixWorld();
    tgt.updateMatrixWorld();
    worldGroup.add(spot, tgt);
    pooledLights.push(spot);
    pooledLightTargets.push(tgt);
  }

  // ---------------------------------------------------------------------------
  // 6. DYNAMIC GPS CHEVRONS, PULSING BEACON & PROXIMITY RING
  // ---------------------------------------------------------------------------
  const chevronMax = 140;
  const chevronGeo = track(new THREE.ConeGeometry(0.85, 1.9, 4));
  chevronGeo.rotateX(Math.PI / 2);
  chevronGeo.scale(1, 0.25, 1);
  const chevronMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    })
  );
  const routeChevrons = new THREE.InstancedMesh(chevronGeo, chevronMat, chevronMax);
  routeChevrons.count = 0;
  routeChevrons.frustumCulled = false;
  worldGroup.add(routeChevrons);

  const beaconMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const beaconBeam = new THREE.Mesh(track(new THREE.CylinderGeometry(1.15, 1.5, 42, 16, 1, true)), beaconMat);
  beaconBeam.visible = false;
  worldGroup.add(beaconBeam);

  const ringGeo = track(new THREE.RingGeometry(2.1, 2.75, 28));
  ringGeo.rotateX(-Math.PI / 2);
  const nearbyRingMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  const nearbyRing = new THREE.Mesh(ringGeo, nearbyRingMat);
  nearbyRing.visible = false;
  worldGroup.add(nearbyRing);

  const beaconRing = new THREE.Mesh(ringGeo, beaconMat);
  beaconRing.visible = false;
  worldGroup.add(beaconRing);

  // ---------------------------------------------------------------------------
  // 6B. OUTSKIRTS STUNT RAMPS (terrain-conforming decks, walls, chevrons, beacons)
  // ---------------------------------------------------------------------------
  const rampsGroup = new THREE.Group();
  rampsGroup.matrixAutoUpdate = false;
  rampsGroup.updateMatrix();
  worldGroup.add(rampsGroup);

  const rampDeckMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: textures.asphaltMap,
        bumpMap: textures.asphaltBump,
        bumpScale: 0.12,
        roughness: 0.72,
        metalness: 0.14,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      { cavityAo: 0.18, vertexAoIndirectBoost: 0.25, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const rampWallMat = track(
    enhanceWorldStandardMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.84,
        metalness: 0.08,
      }),
      { cavityAo: 0.25, vertexAoIndirectBoost: 0.28, nightBlendUniform: worldNightBlendUniform }
    )
  );
  const rampAccentMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.72,
      roughness: 0.34,
      metalness: 0.22,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
  );

  const rampDynamicGeos: THREE.BufferGeometry[] = [];
  const pushTri = (
    pos: number[],
    uv: number[],
    col: number[],
    ax: number,
    ay: number,
    az: number,
    au: number,
    av: number,
    ar: number,
    ag: number,
    ab: number,
    bx: number,
    by: number,
    bz: number,
    bu: number,
    bv: number,
    br: number,
    bg: number,
    bb: number,
    cx: number,
    cy: number,
    cz: number,
    cu: number,
    cv: number,
    cr: number,
    cg: number,
    cb: number
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uv.push(au, av, bu, bv, cu, cv);
    col.push(ar, ag, ab, br, bg, bb, cr, cg, cb);
  };

  const clearRampMeshes = () => {
    while (rampsGroup.children.length > 0) {
      rampsGroup.remove(rampsGroup.children[0]);
    }
    for (let i = 0; i < rampDynamicGeos.length; i++) {
      rampDynamicGeos[i].dispose();
    }
    rampDynamicGeos.length = 0;
  };

  const rebuildRamps = () => {
    clearRampMeshes();
    const ramps = getActiveOutskirtsRamps();
    if (ramps.length === 0) return;

    const dPos: number[] = [];
    const dUv: number[] = [];
    const dCol: number[] = [];
    const wPos: number[] = [];
    const wUv: number[] = [];
    const wCol: number[] = [];
    const aPos: number[] = [];
    const aUv: number[] = [];
    const aCol: number[] = [];

    const LONG_STEPS = 12;

    for (let ri = 0; ri < ramps.length; ri++) {
      const ramp = ramps[ri];
      const halfL = ramp.lengthM * 0.5;
      const halfW = ramp.widthM * 0.5;
      const cosH = ramp.cosH;
      const sinH = ramp.sinH;
      const rightX = -sinH;
      const rightZ = cosH;

      const worldPt = (u: number, latNorm: number) => {
        const fwd = -halfL + u * ramp.lengthM;
        const lat = latNorm * halfW;
        const wx = ramp.x + cosH * fwd + rightX * lat;
        const wz = ramp.z + sinH * fwd + rightZ * lat;
        const gY = groundHeightAtXZ(wx, wz);
        const rise = evaluateSingleRampRiseAtXZ(ramp, wx, wz);
        const topY = gY + rise;
        const botY = gY - 0.85;
        return { wx, wz, gY, topY, botY };
      };

      for (let s = 0; s < LONG_STEPS; s++) {
        const u0 = s / LONG_STEPS;
        const u1 = (s + 1) / LONG_STEPS;
        const p0L = worldPt(u0, -1);
        const p0R = worldPt(u0, 1);
        const p1R = worldPt(u1, 1);
        const p1L = worldPt(u1, -1);

        // Deck surface (dark asphalt-steel center + subtle edge contrast)
        const c0 = 0.20 + u0 * 0.08;
        const c1 = 0.20 + u1 * 0.08;
        pushTri(
          dPos, dUv, dCol,
          p0L.wx, p0L.topY, p0L.wz, 0, u0 * 3, c0, c0 * 1.04, c0 * 1.12,
          p0R.wx, p0R.topY, p0R.wz, 1, u0 * 3, c0, c0 * 1.04, c0 * 1.12,
          p1R.wx, p1R.topY, p1R.wz, 1, u1 * 3, c1, c1 * 1.04, c1 * 1.12
        );
        pushTri(
          dPos, dUv, dCol,
          p0L.wx, p0L.topY, p0L.wz, 0, u0 * 3, c0, c0 * 1.04, c0 * 1.12,
          p1R.wx, p1R.topY, p1R.wz, 1, u1 * 3, c1, c1 * 1.04, c1 * 1.12,
          p1L.wx, p1L.topY, p1L.wz, 0, u1 * 3, c1, c1 * 1.04, c1 * 1.12
        );

        // Left & Right structural support walls (-right & +right normals)
        if (s >= 1) {
          pushTri(
            wPos, wUv, wCol,
            p0L.wx, p0L.botY, p0L.wz, u0, 0, 0.34, 0.37, 0.42,
            p0L.wx, p0L.topY, p0L.wz, u0, 1, 0.56, 0.58, 0.62,
            p1L.wx, p1L.botY, p1L.wz, u1, 0, 0.34, 0.37, 0.42
          );
          pushTri(
            wPos, wUv, wCol,
            p0L.wx, p0L.topY, p0L.wz, u0, 1, 0.56, 0.58, 0.62,
            p1L.wx, p1L.topY, p1L.wz, u1, 1, 0.56, 0.58, 0.62,
            p1L.wx, p1L.botY, p1L.wz, u1, 0, 0.34, 0.37, 0.42
          );

          pushTri(
            wPos, wUv, wCol,
            p0R.wx, p0R.botY, p0R.wz, u0, 0, 0.34, 0.37, 0.42,
            p1R.wx, p1R.botY, p1R.wz, u1, 0, 0.34, 0.37, 0.42,
            p0R.wx, p0R.topY, p0R.wz, u0, 1, 0.56, 0.58, 0.62
          );
          pushTri(
            wPos, wUv, wCol,
            p0R.wx, p0R.topY, p0R.wz, u0, 1, 0.56, 0.58, 0.62,
            p1R.wx, p1R.botY, p1R.wz, u1, 0, 0.34, 0.37, 0.42,
            p1R.wx, p1R.topY, p1R.wz, u1, 1, 0.56, 0.58, 0.62
          );
        }
      }

      // Rear vertical support wall at launch lip (u = 1.0, outward +fwd normal)
      const backL = worldPt(1.0, -1);
      const backR = worldPt(1.0, 1);
      pushTri(
        wPos, wUv, wCol,
        backL.wx, backL.botY, backL.wz, 0, 0, 0.30, 0.33, 0.38,
        backL.wx, backL.topY, backL.wz, 0, 1, 0.54, 0.56, 0.60,
        backR.wx, backR.botY, backR.wz, 1, 0, 0.30, 0.33, 0.38
      );
      pushTri(
        wPos, wUv, wCol,
        backL.wx, backL.topY, backL.wz, 0, 1, 0.54, 0.56, 0.60,
        backR.wx, backR.topY, backR.wz, 1, 1, 0.54, 0.56, 0.60,
        backR.wx, backR.botY, backR.wz, 1, 0, 0.30, 0.33, 0.38
      );

      // Amber deck warning chevrons + edge strips & twin launch-lip corner beacons
      const stripeBands: Array<[number, number, number, number]> = [
        [0.14, 0.22, -0.82, 0.82],
        [0.54, 0.62, -0.82, 0.82],
        [0.86, 0.985, -0.94, 0.94],
        [0.08, 0.99, -0.99, -0.90],
        [0.08, 0.99, 0.90, 0.99],
      ];
      for (let bi = 0; bi < stripeBands.length; bi++) {
        const [su0, su1, sl0, sl1] = stripeBands[bi];
        const a0L = worldPt(su0, sl0);
        const a0R = worldPt(su0, sl1);
        const a1R = worldPt(su1, sl1);
        const a1L = worldPt(su1, sl0);
        const lift = 0.025;
        pushTri(
          aPos, aUv, aCol,
          a0L.wx, a0L.topY + lift, a0L.wz, 0, 0, 1, 0.72, 0.14,
          a0R.wx, a0R.topY + lift, a0R.wz, 1, 0, 1, 0.72, 0.14,
          a1R.wx, a1R.topY + lift, a1R.wz, 1, 1, 1, 0.72, 0.14
        );
        pushTri(
          aPos, aUv, aCol,
          a0L.wx, a0L.topY + lift, a0L.wz, 0, 0, 1, 0.72, 0.14,
          a1R.wx, a1R.topY + lift, a1R.wz, 1, 1, 1, 0.72, 0.14,
          a1L.wx, a1L.topY + lift, a1L.wz, 0, 1, 1, 0.72, 0.14
        );
      }

      // Twin high-vis beacon pylons on the lip edges (just outside drivable track)
      for (const side of [-1, 1]) {
        const postGeo = new THREE.BoxGeometry(0.28, 0.75, 0.28);
        const edge = worldPt(0.985, side * 0.96);
        postGeo.rotateY(-ramp.heading);
        postGeo.translate(edge.wx, edge.topY + 0.36, edge.wz);
        const nonIdx = normalizeForMerge(postGeo);
        const pAttr = nonIdx.getAttribute('position') as THREE.BufferAttribute;
        const uvAttr = nonIdx.getAttribute('uv') as THREE.BufferAttribute;
        for (let vi = 0; vi < pAttr.count; vi++) {
          aPos.push(pAttr.getX(vi), pAttr.getY(vi), pAttr.getZ(vi));
          aUv.push(uvAttr.getX(vi), uvAttr.getY(vi));
          aCol.push(1.0, 0.75, 0.18);
        }
        nonIdx.dispose();
      }
    }

    const buildRampMesh = (
      pos: number[],
      uv: number[],
      col: number[],
      mat: THREE.Material,
      castShadow: boolean
    ) => {
      if (pos.length === 0) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      rampDynamicGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      rampsGroup.add(mesh);
      mesh.updateMatrixWorld(true);
      mesh.matrixWorldAutoUpdate = false;
    };

    buildRampMesh(dPos, dUv, dCol, rampDeckMat, true);
    buildRampMesh(wPos, wUv, wCol, rampWallMat, true);
    buildRampMesh(aPos, aUv, aCol, rampAccentMat, false);
  };

  rebuildRamps();

  const dynamicObjects = new Set<THREE.Object3D>([
    routeChevrons,
    beaconBeam,
    beaconRing,
    nearbyRing,
    ...pooledLights,
    ...pooledLightTargets,
  ]);
  worldGroup.updateMatrixWorld(true);
  worldGroup.traverse((obj) => {
    if (obj !== worldGroup && !dynamicObjects.has(obj)) {
      obj.matrixAutoUpdate = false;
      obj.matrixWorldAutoUpdate = false;
    }
  });

  const _lensRedOn = new THREE.Color();
  const _lensYellowOn = new THREE.Color();
  const _lensGreenOn = new THREE.Color();
  const _lensRedOff = new THREE.Color(0x2e1212);
  const _lensYellowOff = new THREE.Color(0x2f230a);
  const _lensGreenOff = new THREE.Color(0x0d2917);

  const _bestLampIdx = new Int32Array(pooledLights.length);
  const _bestLampDist = new Float64Array(pooledLights.length);
  let lastLampRefX = 1e9;
  let lastLampRefZ = 1e9;
  let lastLampActive = false;
  let lastSigBoostBucket = -1;
  let lastRainBucket = -1;
  let lastNightBucket = -1;
  let lastChevronPhase = -1;
  let lastChevronRouteLen = -1;
  let lastChevronFirstLat = 0;
  let lastChevronLastLng = 0;
  let lastChevronColorStr = '';
  let lastBeaconColorStr = '';
  let lastGlobalTintR = -1;
  let lastGlobalTintG = -1;
  let lastGlobalTintB = -1;
  let lastSignalPollBucket = -1;
  let lastSignalRefX = 1e9;
  let lastSignalRefZ = 1e9;
  let lastBldgSunX = 1e9;
  let lastBldgSunY = 1e9;
  let lastBldgSunZ = 1e9;
  let lastBldgSunR = -1;
  let lastBldgSunG = -1;
  let lastBldgSunB = -1;
  let lastBldgSkyR = -1;
  let lastBldgSkyG = -1;
  let lastBldgSkyB = -1;
  let lastBldgHorR = -1;
  let lastBldgHorG = -1;
  let lastBldgHorB = -1;
  let lastBldgGndR = -1;
  let lastBldgGndG = -1;
  let lastBldgGndB = -1;
  let lastBldgTwilight = -1;

  const setPostLensColors = (startIdx: number, active: SignalColor) => {
    const rCol = active === 'red' ? _lensRedOn : _lensRedOff;
    const yCol = active === 'yellow' ? _lensYellowOn : _lensYellowOff;
    const gCol = active === 'green' ? _lensGreenOn : _lensGreenOff;
    sigLensesInst.setColorAt(startIdx, rCol);
    sigLensesInst.setColorAt(startIdx + 1, rCol);
    sigLensesInst.setColorAt(startIdx + 2, yCol);
    sigLensesInst.setColorAt(startIdx + 3, yCol);
    sigLensesInst.setColorAt(startIdx + 4, gCol);
    sigLensesInst.setColorAt(startIdx + 5, gCol);
  };

  const signalHex = (c: SignalColor) => (c === 'green' ? 0x22c55e : c === 'yellow' ? 0xf59e0b : 0xef4444);

  const updateDynamicMarkers = (
    timeSec: number,
    activeRoute: LatLng[],
    beaconTarget: LatLng | null,
    beaconColor: string,
    nearbyRingXZ: { x: number; z: number } | null,
    nightAmount: number,
    playerXZ?: { x: number; z: number },
    rainAmount = 0,
    maxStreetLights = 6
  ) => {
    waterTimeUniform.value = timeSec;
    const nightBucket = Math.round(nightAmount * 50);
    const rainBucket = Math.round(rainAmount * 50);
    const nightChanged = nightBucket !== lastNightBucket;
    const rainChanged = rainBucket !== lastRainBucket;
    if (nightChanged || rainChanged) {
      lastNightBucket = nightBucket;
      worldNightBlendUniform.value = nightAmount;
      bulbMat.emissiveIntensity = 0.35 + nightAmount * 3.65 + rainAmount * 0.7;
      const coneOpacity = Math.min(0.24, nightAmount * 0.19 + rainAmount * 0.065);
      lampConeOpacityUniform.value = coneOpacity;
      lampConeMat.visible = coneOpacity > 0.005;
      const poolOpacity = Math.min(0.42, nightAmount * 0.34 + rainAmount * 0.11);
      lampPoolOpacityUniform.value = poolOpacity;
      lampPoolMat.visible = poolOpacity > 0.005;
    }

    if (rainChanged) {
      lastRainBucket = rainBucket;
      rainWetnessUniform.value = rainAmount;
      const dynamicAsphaltRough = Math.max(0.14, 0.94 - rainAmount * 0.78);
      roadMinorMat.roughness = dynamicAsphaltRough;
      roadMajorMat.roughness = Math.max(0.14, 0.93 - rainAmount * 0.77);
      capMat.roughness = dynamicAsphaltRough;
      sidewalkMat.roughness = Math.max(0.28, 0.94 - rainAmount * 0.62);
      stoneMat.roughness = Math.max(0.28, 0.93 - rainAmount * 0.60);
    }

    if (nightChanged || rainChanged) {
      // Dry ground/roads stay matte with low unshadowed IBL (especially at night behind buildings); rain brings vivid mirror sheen back
      const dryRoadEnv = 0.20 * (1 - nightAmount * 0.55);
      const roadEnv = dryRoadEnv + rainAmount * (1.35 - dryRoadEnv);
      roadMinorMat.envMapIntensity = roadEnv;
      roadMajorMat.envMapIntensity = roadEnv;
      capMat.envMapIntensity = roadEnv;
      const dryWalkEnv = 0.16 * (1 - nightAmount * 0.55);
      const walkEnv = dryWalkEnv + rainAmount * (0.95 - dryWalkEnv);
      sidewalkMat.envMapIntensity = walkEnv;
      stoneMat.envMapIntensity = walkEnv;
    }

    const refX = playerXZ?.x ?? 0;
    const refZ = playerXZ?.z ?? 0;

    const sigBoost = 1.0 + nightAmount * 0.55;
    const sigBoostBucket = Math.round(sigBoost * 20);
    const forceLensRefresh = sigBoostBucket !== lastSigBoostBucket;
    if (forceLensRefresh) {
      lastSigBoostBucket = sigBoostBucket;
      _lensRedOn.setRGB(2.45 * sigBoost, 0.28 * sigBoost, 0.22 * sigBoost);
      _lensYellowOn.setRGB(2.45 * sigBoost, 1.55 * sigBoost, 0.14 * sigBoost);
      _lensGreenOn.setRGB(0.22 * sigBoost, 2.35 * sigBoost, 0.65 * sigBoost);
    }

    // Throttle traffic signal phase polling to ~8Hz unless lighting boost changed or player moved > 4m
    const sigPollBucket = Math.floor(timeSec * 8);
    const sigRefMovedSq = (refX - lastSignalRefX) * (refX - lastSignalRefX) + (refZ - lastSignalRefZ) * (refZ - lastSignalRefZ);
    if (forceLensRefresh || sigPollBucket !== lastSignalPollBucket || sigRefMovedSq > 16) {
      lastSignalPollBucket = sigPollBucket;
      lastSignalRefX = refX;
      lastSignalRefZ = refZ;

      let lensesDirty = false;

      for (let i = 0; i < trafficSignalRigs.length; i++) {
        const rig = trafficSignalRigs[i];
        const st = getSignalStateAt(rig.nodeId, timeSec);
        const nsBroken = _poleBrokenFlag[rig.nsPostIdx] === 1;
        const ewBroken = _poleBrokenFlag[rig.ewPostIdx] === 1;
        if (!nsBroken && (forceLensRefresh || rig.lastNs !== st.ns)) {
          rig.lastNs = st.ns;
          setPostLensColors(rig.nsLensStart, st.ns);
          lensesDirty = true;
        }
        if (!ewBroken && (forceLensRefresh || rig.lastEw !== st.ew)) {
          rig.lastEw = st.ew;
          setPostLensColors(rig.ewLensStart, st.ew);
          lensesDirty = true;
        }
      }

      if (lensesDirty && sigLensesInst.instanceColor) {
        sigLensesInst.instanceColor.needsUpdate = true;
      }
    }

    const lampStrength = Math.max(nightAmount, rainAmount * 0.45);
    const activeLightBudget = Math.max(0, Math.min(pooledLights.length, maxStreetLights));
    const lampsActive = activeLightBudget > 0 && lampStrength > 0.1 && lampPositions.length > 0;
    if (lampsActive) {
      const movedSq = (refX - lastLampRefX) * (refX - lastLampRefX) + (refZ - lastLampRefZ) * (refZ - lastLampRefZ);
      const lightCount = activeLightBudget;
      if (!lastLampActive || movedSq > 4.0) {
        lastLampRefX = refX;
        lastLampRefZ = refZ;
        selectClosestStreetLampsInPlace(
          lampPositions,
          refX,
          refZ,
          lightCount,
          _bestLampIdx,
          _bestLampDist
        );
        for (let k = 0; k < lightCount; k++) {
          const idx = _bestLampIdx[k];
          if (idx >= 0) {
            const lp = lampPositions[idx];
            const lightObj = pooledLights[k];
            const targetObj = pooledLightTargets[k];
            if (
              Math.abs(lightObj.position.x - lp.headX) > 0.01 ||
              Math.abs(lightObj.position.y - lp.headY) > 0.01 ||
              Math.abs(lightObj.position.z - lp.headZ) > 0.01
            ) {
              syncFrozenLightPosition(lightObj, lp.headX, lp.headY, lp.headZ);
            }
            if (
              Math.abs(targetObj.position.x - lp.targetX) > 0.01 ||
              Math.abs(targetObj.position.y - lp.targetY) > 0.01 ||
              Math.abs(targetObj.position.z - lp.targetZ) > 0.01
            ) {
              syncFrozenLightPosition(targetObj, lp.targetX, lp.targetY, lp.targetZ);
            }
          }
        }
      }
      // Smoothly layer dynamic SpotLights on top of the always-on instanced ground pools
      const baseSpotIntensity = lampStrength * 48.0;
      for (let k = 0; k < pooledLights.length; k++) {
        let nextInt = 0;
        if (k < lightCount) {
          const idx = _bestLampIdx[k];
          if (idx >= 0) {
            const lp = lampPositions[idx];
            const dx = lp.headX - refX;
            const dz = lp.headZ - refZ;
            nextInt = baseSpotIntensity * computeStreetSpotLightFade(dx * dx + dz * dz, 20, 58);
          }
        }
        if (Math.abs(pooledLights[k].intensity - nextInt) > 0.05) {
          pooledLights[k].intensity = nextInt;
        }
      }
      lastLampActive = true;
    } else if (lastLampActive || activeLightBudget === 0) {
      for (let k = 0; k < pooledLights.length; k++) {
        if (pooledLights[k].intensity !== 0) pooledLights[k].intensity = 0;
      }
      lastLampActive = false;
    }

    // Floating 3D road arrows are disabled: GPS routes display exclusively on the minimap and full map.
    if (routeChevrons.visible || routeChevrons.count > 0) {
      routeChevrons.count = 0;
      routeChevrons.visible = false;
      lastChevronRouteLen = -1;
    }

    if (beaconTarget) {
      const bx = lngToX(beaconTarget.lng);
      const bz = latToZ(beaconTarget.lat);
      const bgy = groundHeightAtXZ(bx, bz);
      if (lastBeaconColorStr !== beaconColor) {
        lastBeaconColorStr = beaconColor;
        beaconMat.color.set(beaconColor);
      }
      const pulse = 1 + Math.sin(timeSec * 4.5) * 0.14;
      beaconBeam.position.set(bx, bgy + 21, bz);
      beaconBeam.scale.set(pulse, 1, pulse);
      beaconBeam.visible = true;
      beaconRing.position.set(bx, bgy + 0.25, bz);
      beaconRing.scale.setScalar(1.35 * pulse);
      beaconRing.visible = true;
    } else if (beaconBeam.visible) {
      beaconBeam.visible = false;
      beaconRing.visible = false;
    }

    if (nearbyRingXZ) {
      const rgy = groundHeightAtXZ(nearbyRingXZ.x, nearbyRingXZ.z);
      const pulse = 1 + Math.sin(timeSec * 6) * 0.1;
      nearbyRing.position.set(nearbyRingXZ.x, rgy + 0.22, nearbyRingXZ.z);
      nearbyRing.scale.setScalar(pulse);
      nearbyRing.visible = true;
    } else if (nearbyRing.visible) {
      nearbyRing.visible = false;
    }
  };

  // ---------------------------------------------------------------------------
  // 7. PACKED ATLAS PLAQUES FOR 1:1 CALDAS LANDMARKS (1 texture, 1 material)
  // ---------------------------------------------------------------------------
  const livePlacesGroup = new THREE.Group();
  worldGroup.add(livePlacesGroup);
  const livePlaceDisposables: Array<{ dispose: () => void }> = [];

  const clearLivePlaces = () => {
    while (livePlacesGroup.children.length > 0) {
      livePlacesGroup.remove(livePlacesGroup.children[0]);
    }
    for (const d of livePlaceDisposables) d.dispose();
    livePlaceDisposables.length = 0;
  };

  const setLivePlaces = (places: CaldasPlace[]) => {
    clearLivePlaces();
    if (!places.length) return;

    const validPlaces: Array<{ p: CaldasPlace; px: number; pz: number }> = [];
    for (let i = 0; i < places.length && validPlaces.length < 16; i++) {
      const p = places[i];
      const px = lngToX(p.lng);
      const pz = latToZ(p.lat);
      if (Math.hypot(px, pz) < 20 || Math.abs(px) > 540 || Math.abs(pz) > 540) continue;
      validPlaces.push({ p, px, pz });
    }
    if (!validPlaces.length) return;

    // Pack all valid plaques (up to 16) into a single 1024x1024 compressed atlas (2 cols x 8 rows)
    const atlasW = 1024;
    const atlasH = 1024;
    const cellW = 512;
    const cellH = 128;
    const canvas = document.createElement('canvas');
    canvas.width = atlasW;
    canvas.height = atlasH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, atlasW, atlasH);

    for (let i = 0; i < validPlaces.length; i++) {
      const { p } = validPlaces[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const ox = col * cellW;
      const oy = row * cellH;

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(ox, oy, cellW, cellH);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(ox, oy, cellW, 10);
      ctx.fillRect(ox, oy + cellH - 10, cellW, 10);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
      ctx.lineWidth = 4;
      ctx.strokeRect(ox + 8, oy + 16, cellW - 16, cellH - 32);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const trimmed = p.name.length > 24 ? `${p.name.slice(0, 23)}…` : p.name;
      ctx.fillText(trimmed, ox + cellW * 0.5, oy + 54);

      ctx.fillStyle = '#fbbf24';
      ctx.font = '600 20px sans-serif';
      ctx.fillText((p.category || 'LUGAR DE CALDAS').toUpperCase().slice(0, 26), ox + cellW * 0.5, oy + 92);
    }

    const atlasTex = compressCanvasToTexture(canvas, {
      isColor: true,
      anisotropy: Math.min(4, maxAnisotropy),
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      caps: compressionCaps,
      flipY: true,
    });
    const atlasMat = new THREE.MeshStandardMaterial({
      map: atlasTex,
      roughness: 0.42,
      metalness: 0.15,
      emissive: 0x1e293b,
      emissiveIntensity: 0.25,
    });
    const postGeo = new THREE.CylinderGeometry(0.08, 0.11, 4.6, 8);
    livePlaceDisposables.push(atlasTex, atlasMat, postGeo);

    for (let i = 0; i < validPlaces.length; i++) {
      const { px, pz } = validPlaces[i];
      const gy = groundHeightAtXZ(px, pz);
      const col = i % 2;
      const row = Math.floor(i / 2);

      // UV sub-rect matching flipY=true orientation (row 0 sits at top v=7/8..1)
      const u0 = col * 0.5 + 0.002;
      const u1 = (col + 1) * 0.5 - 0.002;
      const vTop = 1 - row / 8 - 0.002;
      const vBot = 1 - (row + 1) / 8 + 0.002;

      const boardGeo = new THREE.BoxGeometry(4.2, 1.05, 0.18);
      const uvAttr = boardGeo.getAttribute('uv') as THREE.BufferAttribute;
      const normAttr = boardGeo.getAttribute('normal') as THREE.BufferAttribute;
      for (let vi = 0; vi < uvAttr.count; vi++) {
        const nz = normAttr.getZ(vi);
        if (Math.abs(nz) > 0.5) {
          const lu = uvAttr.getX(vi);
          const lv = uvAttr.getY(vi);
          uvAttr.setXY(vi, u0 + lu * (u1 - u0), vBot + lv * (vTop - vBot));
        }
      }
      uvAttr.needsUpdate = true;
      livePlaceDisposables.push(boardGeo);

      const plaqueGroup = new THREE.Group();
      plaqueGroup.position.set(px, gy, pz);
      plaqueGroup.rotation.y = Math.atan2(-px, -pz);

      const post = new THREE.Mesh(postGeo, ironMat);
      post.position.y = 2.3;
      const board = new THREE.Mesh(boardGeo, [ironMat, ironMat, ironMat, ironMat, atlasMat, atlasMat]);
      board.position.y = 4.6;
      plaqueGroup.add(post, board);
      plaqueGroup.updateMatrixWorld(true);
      plaqueGroup.traverse((o) => {
        o.matrixAutoUpdate = false;
        o.matrixWorldAutoUpdate = false;
      });
      livePlacesGroup.add(plaqueGroup);
    }
  };

  void PARQUE_PRINCIPAL_POLY;

  // ---------------------------------------------------------------------------
  // 8. AGGRESSIVE DYNAMIC STREAMING, FRUSTUM CULLING & 3-TIER HYSTERESIS LOD
  // ---------------------------------------------------------------------------
  const _streamStatsOut = { visibleChunks: 0, totalChunks: 0 };
  let lastStreamCamX = 1e9;
  let lastStreamCamY = 1e9;
  let lastStreamCamZ = 1e9;
  let lastStreamQx = 1e9;
  let lastStreamQy = 1e9;
  let lastStreamQz = 1e9;
  let lastStreamQw = 1e9;
  let lastStreamViewDist = -1;
  let lastStreamScale = -1;
  let lastStreamShadows = false;
  let lastStreamFocusX = 1e9;
  let lastStreamFocusZ = 1e9;
  let lastStreamSunX = 1e9;
  let lastStreamSunZ = 1e9;
  let smoothAirFactor = 0;
  let lastStreamAirFactor = -1;
  const _baseRanges: BaseStreamingRanges = {
    viewDist: 520,
    bLod0: 104,
    bLod1: 260,
    trimCullDist: 104,
    treeCull: 354,
    treeLod1: 140,
    lampCull: 440,
    envCullDist: 575,
    terrainCullDist: 685,
    lodHyst: 12,
  };
  const _effRanges: AirborneStreamingRanges = {
    ..._baseRanges,
    airFactor: 0,
    fogDensityScale: 1,
  };

  const getAirborneFactor = () => smoothAirFactor;

  const updateWorldStreaming = (
    cameraOrPos: THREE.Camera | THREE.Vector3,
    budgets: EffectiveRenderBudgets,
    shadowsEnabled: boolean,
    dynamicLodScale = 1.0,
    shadowCtx?: BuildingShadowContext
  ): { visibleChunks: number; totalChunks: number } => {
    const scale = Math.max(0.55, Math.min(1.15, dynamicLodScale));
    const focusX = shadowCtx ? shadowCtx.focusX : ('isCamera' in cameraOrPos && cameraOrPos.isCamera ? (cameraOrPos as THREE.Camera).position.x : (cameraOrPos as THREE.Vector3).x);
    const focusZ = shadowCtx ? shadowCtx.focusZ : ('isCamera' in cameraOrPos && cameraOrPos.isCamera ? (cameraOrPos as THREE.Camera).position.z : (cameraOrPos as THREE.Vector3).z);
    const sunDirX = shadowCtx ? shadowCtx.sunDirX : 0;
    const sunDirZ = shadowCtx ? shadowCtx.sunDirZ : 0;

    // Sample camera altitude above terrain so ramp jumps, flight, and aerial vantage points
    // smoothly expand streaming/LOD distances without pop-in (climb instantly, relax gently).
    const probePos =
      'isCamera' in cameraOrPos && cameraOrPos.isCamera
        ? (cameraOrPos as THREE.Camera).position
        : (cameraOrPos as THREE.Vector3);
    const groundAtCam = groundHeightAtXZ(probePos.x, probePos.z);
    const rawAirFactor = computeAirborneFactor(probePos.y - groundAtCam);
    if (rawAirFactor >= smoothAirFactor) {
      smoothAirFactor = rawAirFactor;
    } else {
      smoothAirFactor = Math.max(rawAirFactor, smoothAirFactor - 0.025);
      if (smoothAirFactor < 0.005) smoothAirFactor = 0;
    }

    let hasFrustum = false;
    if ('isCamera' in cameraOrPos && cameraOrPos.isCamera) {
      const cam = cameraOrPos as THREE.Camera;
      const dxC = cam.position.x - lastStreamCamX;
      const dyC = cam.position.y - lastStreamCamY;
      const dzC = cam.position.z - lastStreamCamZ;
      const q = cam.quaternion;
      const qDelta =
        Math.abs(q.x - lastStreamQx) +
        Math.abs(q.y - lastStreamQy) +
        Math.abs(q.z - lastStreamQz) +
        Math.abs(q.w - lastStreamQw);
      const focusDeltaSq =
        (focusX - lastStreamFocusX) * (focusX - lastStreamFocusX) +
        (focusZ - lastStreamFocusZ) * (focusZ - lastStreamFocusZ);
      const sunDelta =
        Math.abs(sunDirX - lastStreamSunX) + Math.abs(sunDirZ - lastStreamSunZ);
      if (
        dxC * dxC + dyC * dyC + dzC * dzC < 0.0484 &&
        qDelta < 0.004 &&
        focusDeltaSq < 1.0 &&
        sunDelta < 0.015 &&
        budgets.viewDistanceM === lastStreamViewDist &&
        Math.abs(scale - lastStreamScale) < 0.005 &&
        Math.abs(smoothAirFactor - lastStreamAirFactor) < 0.01 &&
        shadowsEnabled === lastStreamShadows
      ) {
        return _streamStatsOut;
      }
      lastStreamCamX = cam.position.x;
      lastStreamCamY = cam.position.y;
      lastStreamCamZ = cam.position.z;
      lastStreamQx = q.x;
      lastStreamQy = q.y;
      lastStreamQz = q.z;
      lastStreamQw = q.w;
      lastStreamViewDist = budgets.viewDistanceM;
      lastStreamScale = scale;
      lastStreamShadows = shadowsEnabled;
      lastStreamFocusX = focusX;
      lastStreamFocusZ = focusZ;
      lastStreamSunX = sunDirX;
      lastStreamSunZ = sunDirZ;
      lastStreamAirFactor = smoothAirFactor;

      _camPos.copy(cam.position);
      _projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreenMatrix);
      hasFrustum = true;
    } else {
      _camPos.copy(cameraOrPos as THREE.Vector3);
      lastStreamAirFactor = smoothAirFactor;
    }

    const camX = _camPos.x;
    const camZ = _camPos.z;

    const baseViewDist = budgets.viewDistanceM * scale;
    const baseBLod0 = budgets.buildingLod0DistM * scale;
    _baseRanges.viewDist = baseViewDist;
    _baseRanges.bLod0 = baseBLod0;
    _baseRanges.bLod1 = Math.max(baseBLod0 + 40, budgets.buildingLod1DistM * scale);
    _baseRanges.trimCullDist = Math.min(baseBLod0, Math.max(85, 138 * scale));
    _baseRanges.treeCull = budgets.treeCullDistM * scale;
    _baseRanges.treeLod1 = budgets.treeLod1DistM * scale;
    _baseRanges.lampCull = budgets.lampCullDistM * scale;
    _baseRanges.envCullDist = Math.max(baseViewDist + 55, 250);
    _baseRanges.terrainCullDist = Math.max(baseViewDist + 165, 410);
    _baseRanges.lodHyst = 12;

    // When airborne, expand ranges up to cover the whole Caldas valley smoothly with zero pop-in
    const eff = applyAirborneStreamingBudgetsInPlace(_baseRanges, smoothAirFactor, _effRanges);
    const viewDist = eff.viewDist;
    const trimCullDist = eff.trimCullDist;
    const bLod0 = eff.bLod0;
    const bLod1 = eff.bLod1;
    const treeCull = eff.treeCull;
    const treeLod1 = eff.treeLod1;
    const lampCull = eff.lampCull;
    const nextFadeStart = lampCull * 0.66;
    const nextFadeEnd = lampCull * 0.98;
    if (Math.abs(lampFadeStartUniform.value - nextFadeStart) > 1.0) {
      lampFadeStartUniform.value = nextFadeStart;
      lampFadeEndUniform.value = nextFadeEnd;
    }
    const shadowDist = budgets.shadowCastChunkDistM * scale;

    const bAttachDist = viewDist + 30;
    const bDetachDist = viewDist + 70;
    const tAttachDist = treeCull + 25;
    const tDetachDist = treeCull + 65;
    const lAttachDist = lampCull + 20;
    const lDetachDist = lampCull + 55;
    const envCullDist = eff.envCullDist;
    const envAttachDist = envCullDist + 30;
    const envDetachDist = envCullDist + 70;
    const terrainCullDist = eff.terrainCullDist;
    const terrainAttachDist = terrainCullDist + 35;
    const terrainDetachDist = terrainCullDist + 85;
    const lodHyst = eff.lodHyst;

    // A. Terrain chunks (attach/detach + frustum cull)
    for (let i = 0; i < terrainChunks.length; i++) {
      const tc = terrainChunks[i];
      if (!tc.isSkirt) {
        const dx = tc.centerX - camX;
        const dz = tc.centerZ - camZ;
        const distSq = dx * dx + dz * dz;
        const maxCullR = terrainCullDist + tc.radius;
        if (!tc.attached) {
          const maxR = terrainAttachDist + tc.radius;
          if (distSq > maxR * maxR) continue;
          worldGroup.add(tc.mesh);
          tc.attached = true;
        } else if (distSq > maxCullR * maxCullR) {
          const maxDetR = terrainDetachDist + tc.radius;
          if (distSq > maxDetR * maxDetR) {
            worldGroup.remove(tc.mesh);
            tc.attached = false;
          } else if (tc.mesh.visible) {
            tc.mesh.visible = false;
          }
          continue;
        }
      }
      let inFrustum = true;
      if (hasFrustum) {
        _sphere.center.set(tc.centerX, tc.centerY, tc.centerZ);
        _sphere.radius = tc.radius;
        inFrustum = _frustum.intersectsSphere(_sphere);
      }
      if (tc.mesh.visible !== inFrustum) tc.mesh.visible = inFrustum;
    }

    // B. Environment surface chunks (roads, sidewalks, rivers, plazas, parks)
    for (let i = 0; i < envChunks.length; i++) {
      const ec = envChunks[i];
      const dx = ec.centerX - camX;
      const dz = ec.centerZ - camZ;
      const distSq = dx * dx + dz * dz;
      const maxCullR = envCullDist + ec.radius;
      if (!ec.attached) {
        const maxR = envAttachDist + ec.radius;
        if (distSq > maxR * maxR) continue;
        worldGroup.add(ec.group);
        ec.attached = true;
      } else if (distSq > maxCullR * maxCullR) {
        const maxDetR = envDetachDist + ec.radius;
        if (distSq > maxDetR * maxDetR) {
          worldGroup.remove(ec.group);
          ec.attached = false;
        } else if (ec.group.visible) {
          ec.group.visible = false;
        }
        continue;
      }

      let vis = true;
      if (hasFrustum) {
        _sphere.center.set(ec.centerX, ec.centerY, ec.centerZ);
        _sphere.radius = ec.radius;
        vis = _frustum.intersectsSphere(_sphere);
      }
      if (ec.group.visible !== vis) ec.group.visible = vis;
    }

    // C. Building chunks (aggressive attach/detach + frustum cull + 3-tier LOD with hysteresis)
    let visibleChunks = 0;
    activeBuildingSectorKeys.clear();
    for (let i = 0; i < buildingChunks.length; i++) {
      const ch = buildingChunks[i];
      const dx = ch.centerX - camX;
      const dz = ch.centerZ - camZ;
      const distSq = dx * dx + dz * dz;
      if (!ch.attached) {
        const maxR = bAttachDist + ch.radius;
        if (distSq > maxR * maxR) continue;
      }
      const dist = Math.sqrt(distSq) - ch.radius;

      if (ch.attached && dist > bDetachDist) {
        worldGroup.remove(ch.group);
        ch.attached = false;
        continue;
      }
      if (!ch.attached && dist <= bAttachDist) {
        worldGroup.add(ch.group);
        ch.attached = true;
      }
      if (!ch.attached) continue;

      if (dist <= viewDist) {
        activeBuildingSectorKeys.add(ch.key);
      }

      let inCamFrustum = dist <= viewDist;
      if (inCamFrustum && hasFrustum) {
        _sphere.center.set(ch.centerX, ch.centerY, ch.centerZ);
        _sphere.radius = ch.radius;
        inCamFrustum = _frustum.intersectsSphere(_sphere);
      }

      const castSh = shouldBuildingChunkCastShadow(
        ch.centerX,
        ch.centerZ,
        ch.radius,
        focusX,
        focusZ,
        sunDirX,
        sunDirZ,
        budgets.shadowFrustumM,
        shadowDist,
        shadowsEnabled
      );

      // Keep off-camera sunward buildings in the scene graph for the shadow pass;
      // individual child meshes remain frustum-culled in the main camera pass.
      const keepVisible = inCamFrustum || castSh;
      if (ch.group.visible !== keepVisible) ch.group.visible = keepVisible;
      if (!keepVisible) continue;
      if (inCamFrustum) visibleChunks++;

      // Hysteresis state machine between LOD 0 <-> LOD 1 <-> LOD 2
      let nextLod = ch.currentLod;
      if (ch.currentLod === 0) {
        if (dist > bLod1 + lodHyst) nextLod = 2;
        else if (dist > bLod0 + lodHyst) nextLod = 1;
      } else if (ch.currentLod === 1) {
        if (dist <= bLod0 - lodHyst) nextLod = 0;
        else if (dist > bLod1 + lodHyst) nextLod = 2;
      } else {
        if (dist <= bLod0 - lodHyst) nextLod = 0;
        else if (dist <= bLod1 - lodHyst) nextLod = 1;
      }

      if (nextLod !== ch.currentLod) {
        ch.currentLod = nextLod;
        ch.lod0Group.visible = nextLod === 0;
        ch.lod1Mesh.visible = nextLod === 1;
        ch.lod2Mesh.visible = nextLod === 2;
      }

      // Sub-pixel architectural trim culling (also hide decorative trim when off-camera)
      if (ch.trimMesh && ch.currentLod === 0) {
        const wantTrim = inCamFrustum
          ? ch.trimVisible
            ? dist <= trimCullDist + 10
            : dist <= trimCullDist - 10
          : false;
        if (wantTrim !== ch.trimVisible) {
          ch.trimVisible = wantTrim;
          ch.trimMesh.visible = wantTrim;
        }
      }

      const lod0Cast = castSh && ch.currentLod === 0;
      for (let s = 0; s < ch.shadowMeshes.length; s++) {
        if (ch.shadowMeshes[s].castShadow !== lod0Cast) {
          ch.shadowMeshes[s].castShadow = lod0Cast;
        }
      }
      const lod1Cast = castSh && ch.currentLod === 1;
      if (ch.lod1Mesh.castShadow !== lod1Cast) {
        ch.lod1Mesh.castShadow = lod1Cast;
      }
      const lod2Cast = castSh && ch.currentLod === 2;
      if (ch.lod2Mesh.castShadow !== lod2Cast) {
        ch.lod2Mesh.castShadow = lod2Cast;
      }
    }

    // C2. Distant baked skyline facade tiles (single-draw-call horizon beyond 3D chunk culling ring)
    distantSkyline.updateSectorVisibility(
      camX,
      camZ,
      activeBuildingSectorKeys,
      Math.max(95, viewDist * 0.55),
      1550
    );

    // D. Tree cells (160m grid, attach/detach + frustum cull + LOD hysteresis)
    for (let i = 0; i < treeCells.length; i++) {
      const tc = treeCells[i];
      const dx = tc.centerX - camX;
      const dz = tc.centerZ - camZ;
      const distSq = dx * dx + dz * dz;
      if (!tc.attached) {
        const maxR = tAttachDist + tc.radius;
        if (distSq > maxR * maxR) continue;
      }
      const dist = Math.sqrt(distSq) - tc.radius;

      if (tc.attached && dist > tDetachDist) {
        worldGroup.remove(tc.group);
        tc.attached = false;
        continue;
      }
      if (!tc.attached && dist <= tAttachDist) {
        worldGroup.add(tc.group);
        tc.attached = true;
      }
      if (!tc.attached) continue;

      let vis = dist <= treeCull;
      if (vis && hasFrustum) {
        _sphere.center.set(tc.centerX, tc.centerY, tc.centerZ);
        _sphere.radius = tc.radius;
        vis = _frustum.intersectsSphere(_sphere);
      }
      const castSh = shouldBuildingChunkCastShadow(
        tc.centerX,
        tc.centerZ,
        tc.radius,
        focusX,
        focusZ,
        sunDirX,
        sunDirZ,
        budgets.shadowFrustumM,
        shadowDist,
        shadowsEnabled
      );

      const keepVis = vis || castSh;
      if (tc.group.visible !== keepVis) tc.group.visible = keepVis;
      if (!keepVis) continue;

      const nextHi = tc.useHi ? dist <= treeLod1 + 10 : dist <= treeLod1 - 10;
      if (nextHi !== tc.useHi) {
        tc.useHi = nextHi;
        tc.crownsHiInst.visible = nextHi;
        tc.crownsLoInst.visible = !nextHi;
      }

      const hiCast = castSh && tc.useHi;
      if (tc.trunksInst.castShadow !== castSh) {
        tc.trunksInst.castShadow = castSh;
      }
      if (tc.crownsHiInst.castShadow !== hiCast) {
        tc.crownsHiInst.castShadow = hiCast;
      }
      const loCast = castSh && !tc.useHi;
      if (tc.crownsLoInst.castShadow !== loCast) {
        tc.crownsLoInst.castShadow = loCast;
      }
    }

    // E. Streetlight cells (160m grid, attach/detach + frustum cull)
    for (let i = 0; i < lampCells.length; i++) {
      const lc = lampCells[i];
      const dx = lc.centerX - camX;
      const dz = lc.centerZ - camZ;
      const distSq = dx * dx + dz * dz;
      const maxCullR = lampCull + lc.radius;
      if (!lc.attached) {
        const maxR = lAttachDist + lc.radius;
        if (distSq > maxR * maxR) continue;
        worldGroup.add(lc.group);
        lc.attached = true;
      } else if (distSq > maxCullR * maxCullR) {
        const maxDetR = lDetachDist + lc.radius;
        if (distSq > maxDetR * maxDetR) {
          worldGroup.remove(lc.group);
          lc.attached = false;
        } else if (lc.group.visible) {
          lc.group.visible = false;
        }
        continue;
      }

      let vis = true;
      if (hasFrustum) {
        _sphere.center.set(lc.centerX, lc.centerY, lc.centerZ);
        _sphere.radius = lc.radius;
        vis = _frustum.intersectsSphere(_sphere);
      }
      if (lc.group.visible !== vis) lc.group.visible = vis;
    }

    _streamStatsOut.visibleChunks = visibleChunks;
    _streamStatsOut.totalChunks = buildingChunks.length;
    return _streamStatsOut;
  };

  const setTextureAnisotropy = (anisotropy: number) => {
    textures.setAnisotropy(anisotropy);
    distantSkyline.setAnisotropy(anisotropy);
  };

  const setPrewarmVisibility = (active: boolean) => {
    routeChevrons.count = 0;
    routeChevrons.visible = false;
    beaconBeam.visible = active;
    beaconRing.visible = active;
    nearbyRing.visible = active;
    distantSkyline.mesh.visible = true;

    if (buildingChunks.length > 0) {
      const ch = buildingChunks[0];
      if (active) {
        if (!ch.attached) {
          worldGroup.add(ch.group);
          ch.attached = true;
        }
        ch.group.visible = true;
        ch.lod0Group.visible = true;
        ch.lod1Mesh.visible = true;
        ch.lod2Mesh.visible = true;
      } else {
        ch.currentLod = 0;
        ch.lod0Group.visible = true;
        ch.lod1Mesh.visible = false;
        ch.lod2Mesh.visible = false;
      }
    }
    if (treeCells.length > 0) {
      const tc = treeCells[0];
      if (active) {
        if (!tc.attached) {
          worldGroup.add(tc.group);
          tc.attached = true;
        }
        tc.group.visible = true;
        tc.crownsHiInst.visible = true;
        tc.crownsLoInst.visible = true;
      } else {
        tc.useHi = true;
        tc.crownsHiInst.visible = true;
        tc.crownsLoInst.visible = false;
      }
    }
  };

  const syncTrafficSignalPoles = (poles: ReadonlyArray<TrafficSignalPole>) => {
    const count = Math.min(poles.length, signalPostPlacements.length);
    let matDirty = false;
    let colDirty = false;

    for (let p = 0; p < count; p++) {
      const pole = poles[p];
      if (pole.state === 'intact') {
        if (_poleBrokenFlag[p] === 1 || _poleNeedsSettleSync[p] === 1) {
          _poleBrokenFlag[p] = 0;
          _poleNeedsSettleSync[p] = 0;
          _syncPolePos.set(pole.x, pole.y, pole.z);
          _syncPoleQuat.set(pole.qx, pole.qy, pole.qz, pole.qw);
          _postMat4.compose(_syncPolePos, _syncPoleQuat, _syncPoleScale);
          sigPostsIronInst.setMatrixAt(p, _postMat4);
          sigBackingsInst.setMatrixAt(p, _postMat4);
          let lIdx = p * 6;
          for (let li = 0; li < 3; li++) {
            const ly = 4.82 + lensLocalYs[li];
            _lensLocalMat4.makeTranslation(-2.65, ly, 0.17);
            _lensWorldMat4.multiplyMatrices(_postMat4, _lensLocalMat4);
            sigLensesInst.setMatrixAt(lIdx++, _lensWorldMat4);
            _lensLocalMat4.makeTranslation(-2.65, ly, -0.17);
            _lensWorldMat4.multiplyMatrices(_postMat4, _lensLocalMat4);
            sigLensesInst.setMatrixAt(lIdx++, _lensWorldMat4);
          }
          const rig = trafficSignalRigs[p >> 1];
          if (rig) {
            if (p === rig.nsPostIdx) rig.lastNs = '';
            if (p === rig.ewPostIdx) rig.lastEw = '';
          }
          matDirty = true;
        }
        continue;
      }

      const isDynamic = pole.state === 'dynamic';
      if (isDynamic || _poleNeedsSettleSync[p] === 1 || _poleBrokenFlag[p] === 0) {
        _syncPolePos.set(pole.x, pole.y, pole.z);
        _syncPoleQuat.set(pole.qx, pole.qy, pole.qz, pole.qw);
        _postMat4.compose(_syncPolePos, _syncPoleQuat, _syncPoleScale);
        sigPostsIronInst.setMatrixAt(p, _postMat4);
        sigBackingsInst.setMatrixAt(p, _postMat4);

        const markDeadCol = _poleBrokenFlag[p] === 0;
        let lIdx = p * 6;
        for (let li = 0; li < 3; li++) {
          const ly = 4.82 + lensLocalYs[li];
          _lensLocalMat4.makeTranslation(-2.65, ly, 0.17);
          _lensWorldMat4.multiplyMatrices(_postMat4, _lensLocalMat4);
          sigLensesInst.setMatrixAt(lIdx, _lensWorldMat4);
          if (markDeadCol) sigLensesInst.setColorAt(lIdx, _deadPoleLensCol);
          lIdx++;
          _lensLocalMat4.makeTranslation(-2.65, ly, -0.17);
          _lensWorldMat4.multiplyMatrices(_postMat4, _lensLocalMat4);
          sigLensesInst.setMatrixAt(lIdx, _lensWorldMat4);
          if (markDeadCol) sigLensesInst.setColorAt(lIdx, _deadPoleLensCol);
          lIdx++;
        }
        if (markDeadCol) {
          _poleBrokenFlag[p] = 1;
          colDirty = true;
        }
        _poleNeedsSettleSync[p] = isDynamic ? 1 : 0;
        matDirty = true;
      }
    }

    if (matDirty) {
      sigPostsIronInst.instanceMatrix.needsUpdate = true;
      sigBackingsInst.instanceMatrix.needsUpdate = true;
      sigLensesInst.instanceMatrix.needsUpdate = true;
    }
    if (colDirty && sigLensesInst.instanceColor) {
      sigLensesInst.instanceColor.needsUpdate = true;
    }
  };

  const setGlobalLightTint = (r: number, g: number, b: number) => {
    if (
      Math.abs(r - lastGlobalTintR) < 0.0005 &&
      Math.abs(g - lastGlobalTintG) < 0.0005 &&
      Math.abs(b - lastGlobalTintB) < 0.0005
    ) {
      return;
    }
    lastGlobalTintR = r;
    lastGlobalTintG = g;
    lastGlobalTintB = b;
    buildingLod2Mat.color.setRGB(r, g, b, THREE.SRGBColorSpace);
    distantSkyline.setTintColor(r, g, b);
  };

  const setBuildingGlobalLighting = (input: BuildingGlobalLightingInput) => {
    if (
      Math.abs(input.sunDirX - lastBldgSunX) < 0.0005 &&
      Math.abs(input.sunDirY - lastBldgSunY) < 0.0005 &&
      Math.abs(input.sunDirZ - lastBldgSunZ) < 0.0005 &&
      Math.abs(input.sunR - lastBldgSunR) < 0.001 &&
      Math.abs(input.sunG - lastBldgSunG) < 0.001 &&
      Math.abs(input.sunB - lastBldgSunB) < 0.001 &&
      Math.abs(input.skyTopR - lastBldgSkyR) < 0.001 &&
      Math.abs(input.skyTopG - lastBldgSkyG) < 0.001 &&
      Math.abs(input.skyTopB - lastBldgSkyB) < 0.001 &&
      Math.abs(input.horizonR - lastBldgHorR) < 0.001 &&
      Math.abs(input.horizonG - lastBldgHorG) < 0.001 &&
      Math.abs(input.horizonB - lastBldgHorB) < 0.001 &&
      Math.abs(input.groundBounceR - lastBldgGndR) < 0.001 &&
      Math.abs(input.groundBounceG - lastBldgGndG) < 0.001 &&
      Math.abs(input.groundBounceB - lastBldgGndB) < 0.001 &&
      Math.abs(input.twilight01 - lastBldgTwilight) < 0.002
    ) {
      return;
    }
    lastBldgSunX = input.sunDirX;
    lastBldgSunY = input.sunDirY;
    lastBldgSunZ = input.sunDirZ;
    lastBldgSunR = input.sunR;
    lastBldgSunG = input.sunG;
    lastBldgSunB = input.sunB;
    lastBldgSkyR = input.skyTopR;
    lastBldgSkyG = input.skyTopG;
    lastBldgSkyB = input.skyTopB;
    lastBldgHorR = input.horizonR;
    lastBldgHorG = input.horizonG;
    lastBldgHorB = input.horizonB;
    lastBldgGndR = input.groundBounceR;
    lastBldgGndG = input.groundBounceG;
    lastBldgGndB = input.groundBounceB;
    lastBldgTwilight = input.twilight01;

    buildingLighting.uSunDir.value.set(input.sunDirX, input.sunDirY, input.sunDirZ).normalize();
    buildingLighting.uSunColor.value.setRGB(input.sunR, input.sunG, input.sunB, THREE.SRGBColorSpace);
    buildingLighting.uSkyTopColor.value.setRGB(input.skyTopR, input.skyTopG, input.skyTopB, THREE.SRGBColorSpace);
    buildingLighting.uHorizonColor.value.setRGB(input.horizonR, input.horizonG, input.horizonB, THREE.SRGBColorSpace);
    buildingLighting.uGroundBounceColor.value.setRGB(
      input.groundBounceR,
      input.groundBounceG,
      input.groundBounceB,
      THREE.SRGBColorSpace
    );
    buildingLighting.uTwilight.value = input.twilight01;
  };

  const dispose = () => {
    clearLivePlaces();
    clearRampMeshes();
    distantSkyline.dispose();
    scene.remove(worldGroup);
    textures.dispose();
    for (const d of disposables) d.dispose();
  };

  return {
    updateDynamicMarkers,
    syncTrafficSignalPoles,
    updateWorldStreaming,
    setTextureAnisotropy,
    setGlobalLightTint,
    setBuildingGlobalLighting,
    setLivePlaces,
    setPrewarmVisibility,
    getAirborneFactor,
    rebuildRamps,
    dispose,
  };
}
