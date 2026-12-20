import type { BuildingStyle } from '../game/types';

/**
 * Packed style indices passed to the building shader via the `aMatParams` vertex attribute
 * (`x = styleId / 4.0`, `y = bldgSeed`), keeping all 1,782 buildings inside one batched draw call.
 */
export const BUILDING_STYLE_ID: Record<BuildingStyle, number> = {
  colonial: 0,
  brick: 1,
  modern: 2,
  industrial: 3,
  church: 4,
  hospital: 2,
  kiosk: 0,
};

export interface BuildingArchSpec {
  styleId: number;
  styleNorm: number;
  seed: number;
  isPitched: boolean;
  isHighDetail: boolean;
  corniceOut: number;
  corniceHeight: number;
  eaveOut: number;
  parapetHeight: number;
  parapetThick: number;
  beltOut: number;
  hasPilasters: boolean;
  hasBalconies: boolean;
  hasRooftopDetails: boolean;
  tintR: number;
  tintG: number;
  tintB: number;
}

export interface ArchLayerBuffer {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
  matParams: number[];
}

export interface FaceQuadOptions {
  /** Base linear RGB color */
  r: number;
  g: number;
  b: number;
  /** Ambient occlusion at bottom edge / outer edge */
  ao0?: number;
  /** Ambient occlusion at top edge / inner edge */
  ao1?: number;
  u0?: number;
  u1?: number;
  v0?: number;
  v1?: number;
  styleNorm?: number;
  seed?: number;
}

/** Deterministic fast string hash in [0, 1). */
export function hashBuildingId(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h & 0xffffff) / 0x1000000;
}

/** Deterministic edge hash in [0, 1). */
export function hashBuildingEdge(seed: number, edgeIndex: number, salt = 0): number {
  const x = Math.sin(seed * 127.1 + edgeIndex * 311.7 + salt * 74.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Derives style-accurate architectural proportions with zero allocations. */
export function computeBuildingArchSpec(
  id: string,
  style: BuildingStyle,
  width: number,
  depth: number,
  height: number,
  floors: number
): BuildingArchSpec {
  const seed = hashBuildingId(id);
  const styleId = BUILDING_STYLE_ID[style] ?? 0;
  const styleNorm = styleId / 4;
  const isPitched = style === 'brick' || style === 'colonial' || style === 'church' || style === 'kiosk';
  const minSpan = Math.min(width, depth);
  const isHighDetail = height >= 4.2 && minSpan >= 3.2;

  let corniceOut = 0.24;
  let corniceHeight = 0.34;
  let eaveOut = 0;
  let parapetHeight = 0;
  let parapetThick = 0.28;
  let beltOut = 0.085;

  if (style === 'colonial' || style === 'kiosk') {
    corniceOut = 0.26;
    corniceHeight = 0.30;
    eaveOut = Math.min(0.54, 0.38 + seed * 0.14);
    beltOut = 0.10;
  } else if (style === 'brick') {
    corniceOut = 0.22;
    corniceHeight = 0.28;
    eaveOut = Math.min(0.46, 0.30 + seed * 0.14);
    beltOut = 0.085;
  } else if (style === 'church') {
    corniceOut = 0.44;
    corniceHeight = 0.56;
    eaveOut = 0.58;
    beltOut = 0.16;
  } else if (style === 'modern' || style === 'hospital') {
    corniceOut = 0.30;
    corniceHeight = 0.38;
    parapetHeight = Math.min(0.92, 0.55 + (floors >= 4 ? 0.28 : 0.08));
    parapetThick = 0.30;
    beltOut = 0.095;
  } else {
    // industrial
    corniceOut = 0.20;
    corniceHeight = 0.26;
    parapetHeight = 0.48;
    parapetThick = 0.26;
    beltOut = 0.06;
  }

  // Subtle realistic facade weathering tint (+/- 5.5% warm/cool shift)
  const warmShift = (seed - 0.5) * 0.10;
  const lumShift = 0.94 + hashBuildingEdge(seed, 3, 19) * 0.11;
  const tintR = Math.max(0.84, Math.min(1.08, lumShift + warmShift * 0.7));
  const tintG = Math.max(0.84, Math.min(1.07, lumShift + warmShift * 0.2));
  const tintB = Math.max(0.82, Math.min(1.06, lumShift - warmShift * 0.65));

  return {
    styleId,
    styleNorm,
    seed,
    isPitched,
    isHighDetail,
    corniceOut,
    corniceHeight,
    eaveOut,
    parapetHeight,
    parapetThick,
    beltOut,
    hasPilasters: height >= 5.2 && minSpan >= 4.0 && style !== 'industrial',
    hasBalconies:
      (style === 'colonial' || style === 'brick') && floors >= 2 && height >= 6.0,
    hasRooftopDetails:
      !isPitched && minSpan >= 7.5 && Math.max(width, depth) >= 9.0 && height >= 5.0,
    tintR,
    tintG,
    tintB,
  };
}

/** Ensures 2D polygon points in (x, z) have consistent positive signed area for outward normals. */
export function ensureOutwardPolygonWinding(
  rawPts: ReadonlyArray<readonly [number, number]>
): Array<readonly [number, number]> {
  let area2 = 0;
  for (let i = 0; i < rawPts.length; i++) {
    const a = rawPts[i];
    const c = rawPts[(i + 1) % rawPts.length];
    area2 += a[0] * c[1] - c[0] * a[1];
  }
  return area2 < 0 ? [...rawPts].reverse() : [...rawPts];
}

/**
 * Computes the unit outward edge normal `(nx, nz)` for a polygon edge `(a -> c)`
 * produced by `ensureOutwardPolygonWinding`.
 */
export function edgeOutwardNormal(
  ax: number,
  az: number,
  cx: number,
  cz: number
): { nx: number; nz: number; len: number } {
  const dx = cx - ax;
  const dz = cz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return { nx: 0, nz: 0, len: 0 };
  return { nx: dz / len, nz: -dx / len, len };
}

function pushMatParam(buf: ArchLayerBuffer, styleNorm: number, seed: number, count: number): void {
  for (let i = 0; i < count; i++) {
    buf.matParams.push(styleNorm, seed);
  }
}

/** Pushes a vertical outward-facing quad along edge `(a -> c)` with proper CCW winding. */
export function pushVerticalQuad(
  buf: ArchLayerBuffer,
  ax: number,
  az: number,
  cx: number,
  cz: number,
  yBot: number,
  yTop: number,
  nx: number,
  nz: number,
  opts: FaceQuadOptions
): void {
  const {
    r,
    g,
    b,
    ao0 = 1,
    ao1 = 1,
    u0 = 0,
    u1 = 1,
    v0 = 0,
    v1 = 1,
    styleNorm = 0,
    seed = 0,
  } = opts;
  buf.pos.push(
    ax, yBot, az,
    cx, yTop, cz,
    cx, yBot, cz,
    ax, yBot, az,
    ax, yTop, az,
    cx, yTop, cz
  );
  for (let i = 0; i < 6; i++) buf.norm.push(nx, 0, nz);
  buf.uv.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1);
  buf.col.push(
    r * ao0, g * ao0, b * ao0,
    r * ao1, g * ao1, b * ao1,
    r * ao0, g * ao0, b * ao0,
    r * ao0, g * ao0, b * ao0,
    r * ao1, g * ao1, b * ao1,
    r * ao1, g * ao1, b * ao1
  );
  pushMatParam(buf, styleNorm, seed, 6);
}

/**
 * Pushes a horizontal cap quad spanning between inner edge `(axIn, azIn) -> (cxIn, czIn)`
 * and outer edge `(axOut, azOut) -> (cxOut, czOut)` at elevation `y`.
 * `facingUp = true` emits `+Y` CCW winding; `facingUp = false` emits `-Y` soffit CCW winding.
 */
export function pushHorizontalStripQuad(
  buf: ArchLayerBuffer,
  axIn: number,
  azIn: number,
  cxIn: number,
  czIn: number,
  axOut: number,
  azOut: number,
  cxOut: number,
  czOut: number,
  y: number,
  facingUp: boolean,
  opts: FaceQuadOptions
): void {
  const {
    r,
    g,
    b,
    ao0 = 1,
    ao1 = 1,
    u0 = 0,
    u1 = 1,
    v0 = 0,
    v1 = 1,
    styleNorm = 0,
    seed = 0,
  } = opts;
  const ny = facingUp ? 1 : -1;

  // Verify signed winding from actual edge vectors so caps & soffits never invert
  if (facingUp) {
    // Upward (+Y) CCW winding: (aIn, cIn, cOut) and (aIn, cOut, aOut)
    buf.pos.push(
      axIn, y, azIn,
      cxIn, y, czIn,
      cxOut, y, czOut,
      axIn, y, azIn,
      cxOut, y, czOut,
      axOut, y, azOut
    );
    buf.uv.push(u0, v1, u1, v1, u1, v0, u0, v1, u1, v0, u0, v0);
    buf.col.push(
      r * ao1, g * ao1, b * ao1,
      r * ao1, g * ao1, b * ao1,
      r * ao0, g * ao0, b * ao0,
      r * ao1, g * ao1, b * ao1,
      r * ao0, g * ao0, b * ao0,
      r * ao0, g * ao0, b * ao0
    );
  } else {
    // Downward (-Y) soffit CCW winding: (aIn, cOut, cIn) and (aIn, aOut, cOut)
    buf.pos.push(
      axIn, y, azIn,
      cxOut, y, czOut,
      cxIn, y, czIn,
      axIn, y, azIn,
      axOut, y, azOut,
      cxOut, y, czOut
    );
    buf.uv.push(u0, v1, u1, v0, u1, v1, u0, v1, u0, v0, u1, v0);
    buf.col.push(
      r * ao1, g * ao1, b * ao1,
      r * ao0, g * ao0, b * ao0,
      r * ao1, g * ao1, b * ao1,
      r * ao1, g * ao1, b * ao1,
      r * ao0, g * ao0, b * ao0,
      r * ao0, g * ao0, b * ao0
    );
  }
  for (let i = 0; i < 6; i++) buf.norm.push(0, ny, 0);
  pushMatParam(buf, styleNorm, seed, 6);
}

/** Pushes a projecting horizontal ledge (front fascia + top cap + dark underside soffit). */
export function pushLedgeBand(
  buf: ArchLayerBuffer,
  ax: number,
  az: number,
  cx: number,
  cz: number,
  nx: number,
  nz: number,
  yBot: number,
  yTop: number,
  innerOffset: number,
  outerOffset: number,
  edgeLen: number,
  r: number,
  g: number,
  b: number,
  styleNorm: number,
  seed: number,
  soffitAo = 0.48,
  topAo = 1.08
): void {
  const axIn = ax + nx * innerOffset;
  const azIn = az + nz * innerOffset;
  const cxIn = cx + nx * innerOffset;
  const czIn = cz + nz * innerOffset;
  const axOut = ax + nx * outerOffset;
  const azOut = az + nz * outerOffset;
  const cxOut = cx + nx * outerOffset;
  const czOut = cz + nz * outerOffset;
  const uSpan = Math.max(0.25, edgeLen / 3.4);

  // Outer vertical fascia catches directional sun cleanly
  pushVerticalQuad(buf, axOut, azOut, cxOut, czOut, yBot, yTop, nx, nz, {
    r,
    g,
    b,
    ao0: 0.78,
    ao1: 1.06,
    u0: 0,
    u1: uSpan,
    v0: 0,
    v1: 0.45,
    styleNorm,
    seed,
  });
  // Upward lip catching sky hemisphere irradiance
  pushHorizontalStripQuad(buf, axIn, azIn, cxIn, czIn, axOut, azOut, cxOut, czOut, yTop, true, {
    r,
    g,
    b,
    ao0: topAo,
    ao1: 0.88,
    u0: 0,
    u1: uSpan,
    v0: 0,
    v1: 0.25,
    styleNorm,
    seed,
  });
  // Downward soffit picking up deep shadow + subtle warm ground bounce
  pushHorizontalStripQuad(buf, axIn, azIn, cxIn, czIn, axOut, azOut, cxOut, czOut, yBot, false, {
    r,
    g,
    b,
    ao0: soffitAo + 0.12,
    ao1: soffitAo * 0.82,
    u0: 0,
    u1: uSpan,
    v0: 0,
    v1: 0.25,
    styleNorm,
    seed,
  });
}

/** Pushes an axis-aligned-in-edge-frame projecting architectural box (pilaster, sill, AC unit, water tank plinth). */
export function pushEdgeBox(
  buf: ArchLayerBuffer,
  centerX: number,
  centerZ: number,
  dirX: number,
  dirZ: number,
  nx: number,
  nz: number,
  halfWidth: number,
  backOffset: number,
  frontOffset: number,
  yBot: number,
  yTop: number,
  r: number,
  g: number,
  b: number,
  styleNorm: number,
  seed: number,
  aoBot = 0.76,
  aoTop = 1.05,
  includeBottom = true
): void {
  const lx = centerX - dirX * halfWidth;
  const lz = centerZ - dirZ * halfWidth;
  const rx = centerX + dirX * halfWidth;
  const rz = centerZ + dirZ * halfWidth;

  const p0x = lx + nx * frontOffset;
  const p0z = lz + nz * frontOffset;
  const p1x = rx + nx * frontOffset;
  const p1z = rz + nz * frontOffset;
  const p2x = rx + nx * backOffset;
  const p2z = rz + nz * backOffset;
  const p3x = lx + nx * backOffset;
  const p3z = lz + nz * backOffset;

  const vSpan = Math.max(0.25, (yTop - yBot) / 3.0);
  const uSpan = Math.max(0.25, (halfWidth * 2) / 3.0);
  const dSpan = Math.max(0.18, Math.abs(frontOffset - backOffset) / 2.0);

  // Front face
  pushVerticalQuad(buf, p0x, p0z, p1x, p1z, yBot, yTop, nx, nz, {
    r, g, b, ao0: aoBot, ao1: aoTop, u0: 0, u1: uSpan, v0: 0, v1: vSpan, styleNorm, seed,
  });
  // Right cheek
  pushVerticalQuad(buf, p1x, p1z, p2x, p2z, yBot, yTop, dirX, dirZ, {
    r, g, b, ao0: aoBot * 0.88, ao1: aoTop * 0.90, u0: 0, u1: dSpan, v0: 0, v1: vSpan, styleNorm, seed,
  });
  // Left cheek
  pushVerticalQuad(buf, p3x, p3z, p0x, p0z, yBot, yTop, -dirX, -dirZ, {
    r, g, b, ao0: aoBot * 0.88, ao1: aoTop * 0.90, u0: 0, u1: dSpan, v0: 0, v1: vSpan, styleNorm, seed,
  });
  // Top cap (+Y)
  pushHorizontalStripQuad(buf, p3x, p3z, p2x, p2z, p0x, p0z, p1x, p1z, yTop, true, {
    r, g, b, ao0: aoTop * 1.04, ao1: aoTop * 0.92, u0: 0, u1: uSpan, v0: 0, v1: dSpan, styleNorm, seed,
  });
  // Underside soffit (-Y)
  if (includeBottom) {
    pushHorizontalStripQuad(buf, p3x, p3z, p2x, p2z, p0x, p0z, p1x, p1z, yBot, false, {
      r, g, b, ao0: aoBot * 0.68, ao1: aoBot * 0.56, u0: 0, u1: uSpan, v0: 0, v1: dSpan, styleNorm, seed,
    });
  }
  // Optional back face when freestanding on roof (backOffset < 0 & includeBottom)
  if (backOffset < -0.01) {
    pushVerticalQuad(buf, p2x, p2z, p3x, p3z, yBot, yTop, -nx, -nz, {
      r, g, b, ao0: aoBot * 0.82, ao1: aoTop * 0.85, u0: 0, u1: uSpan, v0: 0, v1: vSpan, styleNorm, seed,
    });
  }
}

/**
 * Generates full architectural moldings for one building polygon edge directly into
 * the chunk's `trimBuf` (and returns parapet/eave offsets for cohesive roof caps).
 * Zero extra draw calls per building!
 */
export function emitEdgeArchitecturalDetails(
  trimBuf: ArchLayerBuffer,
  ax: number,
  az: number,
  cx: number,
  cz: number,
  nx: number,
  nz: number,
  edgeLen: number,
  baseY: number,
  maxGy: number,
  topY: number,
  zocTopY: number,
  floors: number,
  spec: BuildingArchSpec,
  edgeIndex: number,
  wallR: number,
  wallG: number,
  wallB: number,
  zocR: number,
  zocG: number,
  zocB: number
): void {
  const dx = cx - ax;
  const dz = cz - az;
  const dirX = dx / edgeLen;
  const dirZ = dz / edgeLen;
  const h = topY - maxGy;

  // Harmonized architectural stone/plaster trim color (slightly lighter & warmer than raw concrete)
  const trimR =
    spec.styleId === 1
      ? Math.min(0.95, wallR * 0.35 + 0.62) // Warm limestone trim on brick buildings
      : spec.styleId === 2
      ? Math.min(0.92, wallR * 0.45 + 0.46) // Crisp architectural concrete trim on modern
      : spec.styleId === 3
      ? Math.min(0.86, wallR * 0.55 + 0.34) // Industrial precast steel-grey coping
      : Math.min(0.96, wallR * 0.45 + 0.52); // Warm colonial stucco/ivory molding
  const trimG =
    spec.styleId === 1
      ? Math.min(0.92, wallG * 0.35 + 0.57)
      : spec.styleId === 2
      ? Math.min(0.92, wallG * 0.45 + 0.47)
      : spec.styleId === 3
      ? Math.min(0.88, wallG * 0.55 + 0.35)
      : Math.min(0.94, wallG * 0.45 + 0.50);
  const trimB =
    spec.styleId === 1
      ? Math.min(0.86, wallB * 0.35 + 0.49)
      : spec.styleId === 2
      ? Math.min(0.93, wallB * 0.45 + 0.49)
      : spec.styleId === 3
      ? Math.min(0.90, wallB * 0.55 + 0.37)
      : Math.min(0.88, wallB * 0.45 + 0.44);

  const darkTrimR = zocR * 0.45 + 0.16;
  const darkTrimG = zocG * 0.45 + 0.16;
  const darkTrimB = zocB * 0.45 + 0.17;

  // 1. Zócalo stone plinth cap molding (separates ground base from upper facade)
  if (edgeLen >= 2.2 && zocTopY < topY - 0.8) {
    pushLedgeBand(
      trimBuf,
      ax,
      az,
      cx,
      cz,
      nx,
      nz,
      zocTopY - 0.10,
      zocTopY + 0.08,
      0.0,
      0.13,
      edgeLen,
      trimR * 0.92,
      trimG * 0.91,
      trimB * 0.89,
      spec.styleNorm,
      spec.seed,
      0.42,
      1.06
    );
  }

  // 2. Floor belt / string courses (`moldura de entrepiso`) every floor on multi-story facades
  const cappedFloors = Math.min(Math.max(1, floors), 6);
  if (cappedFloors >= 2 && edgeLen >= 2.6) {
    for (let fl = 1; fl < cappedFloors; fl++) {
      const beltY = maxGy + 2.85 + (fl - 1) * 3.0;
      if (beltY > topY - 0.95) break;
      pushLedgeBand(
        trimBuf,
        ax,
        az,
        cx,
        cz,
        nx,
        nz,
        beltY - 0.10,
        beltY + 0.09,
        0.0,
        spec.beltOut + 0.04,
        edgeLen,
        trimR,
        trimG,
        trimB,
        spec.styleNorm,
        spec.seed,
        0.46,
        1.08
      );
    }
  }

  // 3. Top Cornice / Crown Molding (`cornisa superior`) — classic stepped silhouette + dark soffit
  if (h >= 2.6 && edgeLen >= 1.6) {
    const cH = spec.corniceHeight;
    const cOut = spec.corniceOut;
    // Lower frieze / dentil shadow strip
    pushLedgeBand(
      trimBuf,
      ax,
      az,
      cx,
      cz,
      nx,
      nz,
      topY - cH - 0.14,
      topY - cH * 0.42,
      0.0,
      cOut * 0.48,
      edgeLen,
      trimR * 0.88,
      trimG * 0.87,
      trimB * 0.85,
      spec.styleNorm,
      spec.seed,
      0.40,
      0.98
    );
    // Main projecting cornice crown lip
    pushLedgeBand(
      trimBuf,
      ax,
      az,
      cx,
      cz,
      nx,
      nz,
      topY - cH * 0.42,
      topY + 0.06,
      0.0,
      cOut + (spec.isPitched ? 0.08 : 0.02),
      edgeLen,
      trimR * 1.04,
      trimG * 1.03,
      trimB * 1.01,
      spec.styleNorm,
      spec.seed,
      0.38,
      1.12
    );

    // Flat roof parapet (`antepecho`) with stone coping cap
    if (!spec.isPitched && spec.parapetHeight > 0.1 && edgeLen >= 2.4) {
      const pTop = topY + spec.parapetHeight;
      const pThick = spec.parapetThick;
      // Outer parapet wall face
      pushVerticalQuad(trimBuf, ax, az, cx, cz, topY + 0.06, pTop, nx, nz, {
        r: wallR * 0.94,
        g: wallG * 0.94,
        b: wallB * 0.94,
        ao0: 0.92,
        ao1: 1.02,
        u0: 0,
        u1: edgeLen / 4.2,
        v0: 0,
        v1: 0.35,
        styleNorm: spec.styleNorm,
        seed: spec.seed,
      });
      // Inner parapet wall face (slightly inset, darkened by roof-bounce AO)
      const axIn = ax - nx * pThick;
      const azIn = az - nz * pThick;
      const cxIn = cx - nx * pThick;
      const czIn = cz - nz * pThick;
      pushVerticalQuad(trimBuf, cxIn, czIn, axIn, azIn, topY + 0.06, pTop, -nx, -nz, {
        r: wallR * 0.78,
        g: wallG * 0.78,
        b: wallB * 0.78,
        ao0: 0.65,
        ao1: 0.94,
        u0: 0,
        u1: edgeLen / 4.2,
        v0: 0,
        v1: 0.35,
        styleNorm: spec.styleNorm,
        seed: spec.seed,
      });
      // Top stone coping cap overlapping both edges slightly
      pushLedgeBand(
        trimBuf,
        ax,
        az,
        cx,
        cz,
        nx,
        nz,
        pTop,
        pTop + 0.12,
        -pThick - 0.04,
        0.06,
        edgeLen,
        trimR * 1.02,
        trimG * 1.01,
        trimB * 0.99,
        spec.styleNorm,
        spec.seed,
        0.52,
        1.14
      );
    }
  }

  // 4. Corner Pilasters (`pilastras de esquina`) catching grazing rim light
  if (spec.hasPilasters && edgeLen >= 3.8) {
    const pilW = spec.styleId === 4 ? 0.34 : 0.21;
    const pilDepth = spec.styleId === 4 ? 0.16 : 0.095;
    const pilTop = topY - spec.corniceHeight - 0.12;
    const pilBot = Math.max(baseY + 0.15, maxGy - 0.15);
    if (pilTop > pilBot + 1.5) {
      pushEdgeBox(
        trimBuf,
        ax + dirX * pilW,
        az + dirZ * pilW,
        dirX,
        dirZ,
        nx,
        nz,
        pilW,
        0.0,
        pilDepth,
        pilBot,
        pilTop,
        trimR * 0.97,
        trimG * 0.96,
        trimB * 0.94,
        spec.styleNorm,
        spec.seed,
        0.72,
        1.04,
        false
      );
      pushEdgeBox(
        trimBuf,
        cx - dirX * pilW,
        cz - dirZ * pilW,
        dirX,
        dirZ,
        nx,
        nz,
        pilW,
        0.0,
        pilDepth,
        pilBot,
        pilTop,
        trimR * 0.97,
        trimG * 0.96,
        trimB * 0.94,
        spec.styleNorm,
        spec.seed,
        0.72,
        1.04,
        false
      );
    }
  }

  // 5. Window Sills & Lintels (exact match with window strip coords in worldProps3d)
  if (edgeLen >= 2.8) {
    const padT = Math.min(0.16, 0.55 / edgeLen);
    const usableLen = edgeLen * (1 - padT * 2);
    const sillAx = ax + dx * padT;
    const sillAz = az + dz * padT;
    const sillCx = ax + dx * (1 - padT);
    const sillCz = az + dz * (1 - padT);

    for (let fl = 0; fl < cappedFloors; fl++) {
      const wy0 = fl === 0 ? maxGy + 1.15 : maxGy + 3.0 + (fl - 1) * 3.0;
      const wy1 = wy0 + (fl === 0 ? 1.55 : 1.45);
      if (wy1 > topY - 0.52) break;

      // Projecting bottom sill catching warm sunlight
      pushLedgeBand(
        trimBuf,
        sillAx,
        sillAz,
        sillCx,
        sillCz,
        nx,
        nz,
        wy0 - 0.08,
        wy0 + 0.03,
        0.02,
        0.18,
        usableLen,
        trimR,
        trimG,
        trimB,
        spec.styleNorm,
        spec.seed,
        0.44,
        1.10
      );
      // Crisp top lintel overhang casting subtle shade onto upper pane
      if (spec.isHighDetail) {
        pushLedgeBand(
          trimBuf,
          sillAx,
          sillAz,
          sillCx,
          sillCz,
          nx,
          nz,
          wy1 - 0.01,
          wy1 + 0.11,
          0.02,
          0.16,
          usableLen,
          trimR * 0.94,
          trimG * 0.93,
          trimB * 0.91,
          spec.styleNorm,
          spec.seed,
          0.36,
          1.04
        );
      }

      // 6. Antioqueño Balconies on select 2nd/3rd floor colonial & brick facades
      if (
        spec.hasBalconies &&
        fl >= 1 &&
        fl <= 2 &&
        edgeLen >= 5.6 &&
        hashBuildingEdge(spec.seed, edgeIndex, fl * 7) > 0.54
      ) {
        const midX = (ax + cx) * 0.5;
        const midZ = (az + cz) * 0.5;
        const balHalfW = Math.min(1.85, usableLen * 0.24);
        const balDepth = 0.72;
        const slabR = darkTrimR * 0.72 + 0.16;
        const slabG = darkTrimG * 0.68 + 0.14;
        const slabB = darkTrimB * 0.62 + 0.12;
        const ironR = 0.13;
        const ironG = 0.15;
        const ironB = 0.18;

        // Concrete/wood balcony floor slab
        pushEdgeBox(
          trimBuf,
          midX,
          midZ,
          dirX,
          dirZ,
          nx,
          nz,
          balHalfW,
          0.0,
          balDepth,
          wy0 - 0.16,
          wy0 - 0.02,
          slabR,
          slabG,
          slabB,
          spec.styleNorm,
          spec.seed,
          0.48,
          1.00,
          true
        );
        // Two supporting timber/stone corbel brackets underneath slab
        for (const side of [-1, 1]) {
          pushEdgeBox(
            trimBuf,
            midX + dirX * side * (balHalfW - 0.28),
            midZ + dirZ * side * (balHalfW - 0.28),
            dirX,
            dirZ,
            nx,
            nz,
            0.09,
            0.0,
            balDepth * 0.78,
            wy0 - 0.36,
            wy0 - 0.16,
            slabR * 0.82,
            slabG * 0.80,
            slabB * 0.78,
            spec.styleNorm,
            spec.seed,
            0.40,
            0.78,
            true
          );
        }
        // Front iron railing top bar
        pushEdgeBox(
          trimBuf,
          midX,
          midZ,
          dirX,
          dirZ,
          nx,
          nz,
          balHalfW,
          balDepth - 0.07,
          balDepth,
          wy0 + 0.78,
          wy0 + 0.86,
          ironR,
          ironG,
          ironB,
          0.75,
          spec.seed,
          0.78,
          1.02,
          true
        );
        // Front iron railing lower bar
        pushEdgeBox(
          trimBuf,
          midX,
          midZ,
          dirX,
          dirZ,
          nx,
          nz,
          balHalfW,
          balDepth - 0.06,
          balDepth - 0.01,
          wy0 + 0.08,
          wy0 + 0.14,
          ironR,
          ironG,
          ironB,
          0.75,
          spec.seed,
          0.72,
          0.95,
          true
        );
        // Left & right side return rails anchored back into facade
        for (const side of [-1, 1]) {
          pushEdgeBox(
            trimBuf,
            midX + dirX * side * (balHalfW - 0.04),
            midZ + dirZ * side * (balHalfW - 0.04),
            dirX,
            dirZ,
            nx,
            nz,
            0.04,
            0.0,
            balDepth,
            wy0 + 0.78,
            wy0 + 0.86,
            ironR,
            ironG,
            ironB,
            0.75,
            spec.seed,
            0.78,
            1.02,
            true
          );
        }
        // Vertical iron corner posts & central balusters
        const postCount = balHalfW > 1.2 ? 5 : 3;
        for (let pIdx = 0; pIdx < postCount; pIdx++) {
          const t = -1 + (2 * pIdx) / (postCount - 1);
          const px = midX + dirX * t * (balHalfW - 0.04);
          const pz = midZ + dirZ * t * (balHalfW - 0.04);
          pushEdgeBox(
            trimBuf,
            px,
            pz,
            dirX,
            dirZ,
            nx,
            nz,
            0.038,
            balDepth - 0.07,
            balDepth - 0.01,
            wy0 - 0.02,
            wy0 + 0.78,
            ironR,
            ironG,
            ironB,
            0.75,
            spec.seed,
            0.72,
            0.96,
            false
          );
        }
      }
    }
  }
}

/**
 * Adds low-profile rooftop silhouette accents (stairwell bulkhead / HVAC unit / water tank base)
 * on larger flat-roof buildings, keeping all geometry inside `trimBuf`.
 */
export function emitRooftopDetails(
  trimBuf: ArchLayerBuffer,
  cx: number,
  cz: number,
  roofY: number,
  width: number,
  depth: number,
  rotationY: number,
  spec: BuildingArchSpec,
  wallR: number,
  wallG: number,
  wallB: number
): void {
  if (!spec.hasRooftopDetails) return;
  const cosR = Math.cos(rotationY || 0);
  const sinR = Math.sin(rotationY || 0);
  // Local basis aligned with building footprint
  const ux = cosR;
  const uz = -sinR;
  const vx = sinR;
  const vz = cosR;

  const offU = (hashBuildingEdge(spec.seed, 11, 1) - 0.5) * Math.min(width * 0.30, 3.2);
  const offV = (hashBuildingEdge(spec.seed, 13, 2) - 0.5) * Math.min(depth * 0.30, 3.2);
  const bx = cx + ux * offU + vx * offV;
  const bz = cz + uz * offU + vz * offV;

  // Penthouse / stairwell bulkhead
  const bHalfW = Math.min(2.1, Math.max(1.1, width * 0.14));
  const bHalfD = Math.min(1.8, Math.max(1.0, depth * 0.13));
  const bH = spec.styleId === 2 ? 1.85 : 1.35;
  pushEdgeBox(
    trimBuf,
    bx,
    bz,
    ux,
    uz,
    vx,
    vz,
    bHalfW,
    -bHalfD,
    bHalfD,
    roofY - 0.05,
    roofY + bH,
    wallR * 0.86,
    wallG * 0.86,
    wallB * 0.88,
    spec.styleNorm,
    spec.seed,
    0.72,
    1.04,
    false
  );
  // Coping lip on bulkhead
  pushEdgeBox(
    trimBuf,
    bx,
    bz,
    ux,
    uz,
    vx,
    vz,
    bHalfW + 0.08,
    -(bHalfD + 0.08),
    bHalfD + 0.08,
    roofY + bH,
    roofY + bH + 0.14,
    0.70,
    0.70,
    0.72,
    spec.styleNorm,
    spec.seed,
    0.76,
    1.08,
    true
  );

  // Secondary HVAC / rooftop water tank unit on wider roofs
  if (width >= 10 && depth >= 10) {
    const ax2 = cx - ux * (offU * 0.7 + 1.4) - vx * (offV * 0.6 + 1.2);
    const az2 = cz - uz * (offU * 0.7 + 1.4) - vz * (offV * 0.6 + 1.2);
    const isTank = hashBuildingEdge(spec.seed, 17, 5) > 0.45;
    pushEdgeBox(
      trimBuf,
      ax2,
      az2,
      ux,
      uz,
      vx,
      vz,
      isTank ? 0.65 : 1.05,
      isTank ? -0.65 : -0.75,
      isTank ? 0.65 : 0.75,
      roofY - 0.05,
      roofY + (isTank ? 1.25 : 0.82),
      isTank ? 0.18 : 0.56,
      isTank ? 0.24 : 0.58,
      isTank ? 0.31 : 0.60,
      0.75,
      spec.seed,
      0.76,
      1.04,
      false
    );
  }
}

/**
 * Generates an expanded polygon ring offset outward by `outDist` along vertex miter normals
 * (clamped safely so acute corners never spike), used for overhanging Antioqueño eaves (`aleros`).
 */
export function expandPolygonOutward(
  pts: ReadonlyArray<readonly [number, number]>,
  outDist: number,
  maxMiter = 1.65
): Array<[number, number]> {
  const n = pts.length;
  const out: Array<[number, number]> = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const nPrev = edgeOutwardNormal(prev[0], prev[1], curr[0], curr[1]);
    const nNext = edgeOutwardNormal(curr[0], curr[1], next[0], next[1]);
    let mx = nPrev.nx + nNext.nx;
    let mz = nPrev.nz + nNext.nz;
    const mLen = Math.hypot(mx, mz);
    if (mLen < 1e-4) {
      out[i] = [curr[0] + nNext.nx * outDist, curr[1] + nNext.nz * outDist];
      continue;
    }
    mx /= mLen;
    mz /= mLen;
    const dot = Math.max(0.35, mx * nNext.nx + mz * nNext.nz);
    const miterScale = Math.min(maxMiter, 1 / dot);
    out[i] = [
      curr[0] + mx * outDist * miterScale,
      curr[1] + mz * outDist * miterScale,
    ];
  }
  return out;
}

export interface LodWallWindowParams {
  /** Number of horizontal window bays (integer so panes never clip at corners; 0 when skipped). */
  bayCount: number;
  /** Bottom floor-space V coordinate relative to maxGy (in 3.0m floor units). */
  vBot: number;
  /** Top floor-space V coordinate relative to maxGy (in 3.0m floor units). */
  vTop: number;
  /** Highest allowed window V coordinate so panes never touch the cornice/roof (-1 skips wall). */
  vMax: number;
}

/**
 * Computes exact LOD1/LOD2 procedural window coordinates aligned with LOD0 `winMesh` rhythm
 * (1.5m per bay after 0.55m corner padding, 3.0m per floor, capped at 6 floors and 0.52m below topY).
 */
export function computeLodWallWindowParams(
  edgeLen: number,
  baseY: number,
  yTop: number,
  maxGy: number,
  topY: number,
  floors: number
): LodWallWindowParams {
  if (edgeLen < 2.8 || topY - maxGy < 2.6) {
    return { bayCount: 0, vBot: 0, vTop: 0, vMax: -1 };
  }
  const padT = Math.min(0.16, 0.55 / edgeLen);
  const usableLen = edgeLen * (1 - padT * 2);
  // Match LOD0: Math.max(1, Math.round(usableLen / 3.0)) repeats * 2 bays per repeat
  const bayCount = Math.max(1, Math.round(usableLen / 3.0)) * 2;
  const totalFloors = Math.min(Math.max(1, floors), 6);
  const vBot = (baseY - maxGy) / 3.0;
  const vTop = (yTop - maxGy) / 3.0;
  const roofClearV = (topY - 0.52 - maxGy) / 3.0;
  const floorCapV = totalFloors - 0.05;
  const vMax = Math.min(roofClearV, floorCapV);
  if (vMax <= 0.42) {
    return { bayCount: 0, vBot: 0, vTop: 0, vMax: -1 };
  }
  return { bayCount, vBot, vTop, vMax };
}

/** Pushes `aLodWin` attributes for a 6-vertex vertical LOD wall quad (matching `pushVerticalQuad` order). */
export function pushLodWallWindowQuad(
  target: number[],
  params: LodWallWindowParams
): void {
  if (params.vMax <= 0) {
    for (let i = 0; i < 6; i++) {
      target.push(0, 0, -1);
    }
    return;
  }
  const { bayCount, vBot, vTop, vMax } = params;
  // Vertex order: (a, bot), (c, top), (c, bot), (a, bot), (a, top), (c, top)
  target.push(
    0, vBot, vMax,
    bayCount, vTop, vMax,
    bayCount, vBot, vMax,
    0, vBot, vMax,
    0, vTop, vMax,
    bayCount, vTop, vMax
  );
}

/** Pushes disabled `aLodWin` attributes for roof/non-facade vertices. */
export function pushLodWindowSkip(target: number[], vertexCount: number): void {
  for (let i = 0; i < vertexCount; i++) {
    target.push(0, 0, -1);
  }
}

