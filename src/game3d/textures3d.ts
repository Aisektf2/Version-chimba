import * as THREE from 'three';
import {
  compressCanvasToTexture,
  compressRgbaToTexture,
  type TextureCompressionCaps,
} from './textureCompression';

export interface WorldTextureSet {
  asphaltMap: THREE.Texture;
  asphaltPlainMap: THREE.Texture;
  asphaltBump: THREE.Texture;
  asphaltRoughness: THREE.Texture;
  cobbleMap: THREE.Texture;
  cobbleBump: THREE.Texture;
  cobbleRoughness: THREE.Texture;
  facadeMap: THREE.Texture;
  facadeBump: THREE.Texture;
  facadeRoughness: THREE.Texture;
  roofMap: THREE.Texture;
  roofBump: THREE.Texture;
  roofRoughness: THREE.Texture;
  trimMap: THREE.Texture;
  trimBump: THREE.Texture;
  trimRoughness: THREE.Texture;
  grassMap: THREE.Texture;
  grassBump: THREE.Texture;
  windowMap: THREE.Texture;
  contactShadowMap: THREE.Texture;
  setAnisotropy: (anisotropy: number) => void;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

// Deterministic fast PRNG for crisp procedural micro-grain
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fillRgbaUniform(buf: Uint8Array, r: number, g: number, b: number, a = 255): void {
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  }
}

function fillGrayUniform(buf: Uint8Array, v: number): void {
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = v;
    buf[i + 1] = v;
    buf[i + 2] = v;
    buf[i + 3] = 255;
  }
}

function drawRadialBlob(
  buf: Uint8Array,
  size: number,
  cx: number,
  cy: number,
  rad: number,
  tr: number,
  tg: number,
  tb: number,
  alphaMax: number
): void {
  const x0 = Math.max(0, Math.floor(cx - rad));
  const x1 = Math.min(size - 1, Math.ceil(cx + rad));
  const y0 = Math.max(0, Math.floor(cy - rad));
  const y1 = Math.min(size - 1, Math.ceil(cy + rad));
  const invR = 1 / Math.max(1, rad);
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const distNorm = Math.sqrt(dx * dx + dy * dy) * invR;
      if (distNorm >= 1) continue;
      const a = alphaMax * (1 - distNorm);
      const invA = 1 - a;
      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(buf[idx] * invA + tr * a);
      buf[idx + 1] = Math.round(buf[idx + 1] * invA + tg * a);
      buf[idx + 2] = Math.round(buf[idx + 2] * invA + tb * a);
    }
  }
}

function paintRectRgba(
  buf: Uint8Array,
  size: number,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
  alpha = 1
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(size, Math.ceil(x + w));
  const y1 = Math.min(size, Math.ceil(y + h));
  if (alpha >= 0.999) {
    for (let py = y0; py < y1; py++) {
      let idx = (py * size + x0) * 4;
      for (let px = x0; px < x1; px++) {
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = 255;
        idx += 4;
      }
    }
  } else {
    const invA = 1 - alpha;
    for (let py = y0; py < y1; py++) {
      let idx = (py * size + x0) * 4;
      for (let px = x0; px < x1; px++) {
        buf[idx] = Math.round(buf[idx] * invA + r * alpha);
        buf[idx + 1] = Math.round(buf[idx + 1] * invA + g * alpha);
        buf[idx + 2] = Math.round(buf[idx + 2] * invA + b * alpha);
        idx += 4;
      }
    }
  }
}

function drawCrackLine(
  buf: Uint8Array,
  size: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  alpha: number
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = Math.round(x0 + (x1 - x0) * t);
    const py = Math.round(y0 + (y1 - y0) * t);
    paintRectRgba(buf, size, px, py, 2, 2, r, g, b, alpha);
  }
}

export function createWorldTextures(
  maxAnisotropy: number,
  compressionCaps: TextureCompressionCaps = { s3tc: false, s3tcSrgb: false }
): WorldTextureSet {
  const rng = makeRng(90210);
  const S = 256;
  const K = S / 512;
  const pixelBytes = S * S * 4;

  // ---------------------------------------------------------------------------
  // 1. REALISTIC WEATHERED COLOMBIAN ASPHALT (LANED + PLAIN INTERSECTION PAD)
  //    Synthesized directly in typed arrays -> compressed into GPU DXT1 / RG8
  // ---------------------------------------------------------------------------
  const asphPlainBuf = new Uint8Array(pixelBytes);
  const asphBumpBuf = new Uint8Array(pixelBytes);
  const asphRoughBuf = new Uint8Array(pixelBytes);

  fillRgbaUniform(asphPlainBuf, 0x2d, 0x32, 0x3a);
  fillGrayUniform(asphBumpBuf, 0x7e);
  fillGrayUniform(asphRoughBuf, 0xd4);

  for (let i = 0; i < 42; i++) {
    const px = rng() * S;
    const py = rng() * S;
    const rad = (24 + rng() * 68) * K;
    const dark = rng() > 0.45;
    drawRadialBlob(asphPlainBuf, S, px, py, rad, dark ? 18 : 68, dark ? 21 : 74, dark ? 26 : 84, dark ? 0.22 : 0.16);
    const rShade = dark ? 214 : 244;
    drawRadialBlob(asphRoughBuf, S, px, py, rad, rShade, rShade, rShade, dark ? 0.42 : 0.35);
  }

  for (let i = 0; i < 4800; i++) {
    const x = Math.floor(rng() * S);
    const y = Math.floor(rng() * S);
    const sz = rng() > 0.86 ? 2 : 1;
    const v = 30 + Math.floor(rng() * 52);
    const warm = rng() > 0.78 ? 6 : 0;
    paintRectRgba(asphPlainBuf, S, x, y, sz, sz, v + warm, v + 2, v + 5, 1);

    const bv = 88 + Math.floor(rng() * 88);
    paintRectRgba(asphBumpBuf, S, x, y, sz, sz, bv, bv, bv, 1);

    if (i % 3 === 0) {
      const rv = 208 + Math.floor(rng() * 42);
      paintRectRgba(asphRoughBuf, S, x, y, sz, sz, rv, rv, rv, 1);
    }
  }

  for (let c = 0; c < 6; c++) {
    let cx = rng() * S;
    let cy = rng() * S;
    for (let s = 0; s < 7; s++) {
      const nx = cx + (rng() - 0.5) * 42 * K;
      const ny = cy + (rng() - 0.5) * 42 * K;
      drawCrackLine(asphPlainBuf, S, cx, cy, nx, ny, 14, 16, 20, 0.55);
      drawCrackLine(asphRoughBuf, S, cx, cy, nx, ny, 165, 165, 165, 0.65);
      cx = nx;
      cy = ny;
    }
  }

  const asphLanedBuf = new Uint8Array(asphPlainBuf);
  // Subtle tire polish tracks along both driving lanes
  for (let x = 0; x < S; x++) {
    const u = x / S;
    let tireAlpha = 0.02;
    let rT = 32;
    let gT = 36;
    let bT = 44;
    if (u < 0.14) {
      const t = u / 0.14;
      tireAlpha = 0.28 * (1 - t) + 0.04 * t;
      rT = 12; gT = 14; bT = 18;
    } else if (u < 0.28) {
      const t = (u - 0.14) / 0.14;
      tireAlpha = 0.04 * (1 - t) + 0.24 * t;
      rT = 10; gT = 12; bT = 16;
    } else if (u < 0.5) {
      const t = (u - 0.28) / 0.22;
      tireAlpha = 0.24 * (1 - t) + 0.02 * t;
    } else if (u < 0.72) {
      const t = (u - 0.5) / 0.22;
      tireAlpha = 0.02 * (1 - t) + 0.24 * t;
      rT = 10; gT = 12; bT = 16;
    } else if (u < 0.86) {
      const t = (u - 0.72) / 0.14;
      tireAlpha = 0.24 * (1 - t) + 0.04 * t;
      rT = 14; gT = 17; bT = 22;
    } else {
      const t = (u - 0.86) / 0.14;
      tireAlpha = 0.04 * (1 - t) + 0.28 * t;
      rT = 12; gT = 14; bT = 18;
    }
    const invA = 1 - tireAlpha;
    for (let y = 0; y < S; y++) {
      const idx = (y * S + x) * 4;
      asphLanedBuf[idx] = Math.round(asphLanedBuf[idx] * invA + rT * tireAlpha);
      asphLanedBuf[idx + 1] = Math.round(asphLanedBuf[idx + 1] * invA + gT * tireAlpha);
      asphLanedBuf[idx + 2] = Math.round(asphLanedBuf[idx + 2] * invA + bT * tireAlpha);
    }
  }

  // Edge shoulder lines & Colombian yellow dashed center lane lines
  paintRectRgba(asphLanedBuf, S, 20 * K, 0, Math.max(2, 7 * K), S, 235, 240, 245, 0.72);
  paintRectRgba(asphLanedBuf, S, 485 * K, 0, Math.max(2, 7 * K), S, 235, 240, 245, 0.72);
  paintRectRgba(asphLanedBuf, S, 251 * K, 20 * K, Math.max(3, 10 * K), 198 * K, 0xea, 0xb3, 0x08, 1);
  paintRectRgba(asphLanedBuf, S, 251 * K, 276 * K, Math.max(3, 10 * K), 198 * K, 0xea, 0xb3, 0x08, 1);

  for (let i = 0; i < 160; i++) {
    const mx = rng() > 0.35 ? (250 + rng() * 12) * K : rng() > 0.5 ? (19 + rng() * 9) * K : (484 + rng() * 9) * K;
    const my = rng() * S;
    paintRectRgba(asphLanedBuf, S, mx, my, 1.5, 1.5, 42, 47, 54, 0.42);
  }

  // ---------------------------------------------------------------------------
  // 2. REALISTIC ADOQUINES & PLAZA STONE PAVERS
  // ---------------------------------------------------------------------------
  const cobBuf = new Uint8Array(pixelBytes);
  const cobBumpBuf = new Uint8Array(pixelBytes);
  const cobRoughBuf = new Uint8Array(pixelBytes);

  fillRgbaUniform(cobBuf, 0x4e, 0x48, 0x41);
  fillGrayUniform(cobBumpBuf, 0x34);
  fillGrayUniform(cobRoughBuf, 0xf2);

  const rows = 16;
  const cols = 8;
  const cellH = S / rows;
  const cellW = S / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cellW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const px = c * cellW + offset;
      const py = r * cellH;
      const base = 152 + Math.floor((rng() - 0.5) * 34);
      const warmTint = rng() > 0.72 ? 12 : 0;
      const rCol = Math.min(220, base + warmTint);
      const gCol = Math.floor(base * 0.94);
      const bCol = Math.floor(base * 0.86);

      paintRectRgba(cobBuf, S, px + 1, py + 1, cellW - 2, cellH - 2, rCol, gCol, bCol, 1);
      paintRectRgba(cobBuf, S, px + 1, py + 1, cellW - 2, 1, 255, 250, 240, 0.16);
      paintRectRgba(cobBuf, S, px + 1, py + cellH - 2, cellW - 2, 1, 20, 18, 16, 0.22);

      const bTone = 185 + Math.floor((rng() - 0.5) * 36);
      paintRectRgba(cobBumpBuf, S, px + 1.5, py + 1.5, cellW - 3, cellH - 3, bTone, bTone, bTone, 1);

      const rTone = 216 + Math.floor((rng() - 0.5) * 32);
      paintRectRgba(cobRoughBuf, S, px + 1, py + 1, cellW - 2, cellH - 2, rTone, rTone, rTone, 1);
    }
  }
  for (let i = 0; i < 1400; i++) {
    const gx = rng() * S;
    const gy = rng() * S;
    if (rng() > 0.5) {
      paintRectRgba(cobBuf, S, gx, gy, 1, 1, 255, 255, 255, 0.08);
    } else {
      paintRectRgba(cobBuf, S, gx, gy, 1, 1, 20, 18, 14, 0.12);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. REALISTIC PAISA STUCCO / PLASTER BASE FACADE (paired with GLSL style micro-bump)
  // ---------------------------------------------------------------------------
  const facBuf = new Uint8Array(pixelBytes);
  const facBumpBuf = new Uint8Array(pixelBytes);
  const facRoughBuf = new Uint8Array(pixelBytes);

  fillRgbaUniform(facBuf, 0xd9, 0xd3, 0xc9);
  fillGrayUniform(facBumpBuf, 0x7e);
  fillGrayUniform(facRoughBuf, 0xd4);

  // Subtle architectural stucco blotches for natural lime-plaster patina
  for (let i = 0; i < 48; i++) {
    const px = rng() * S;
    const py = rng() * S;
    const rad = (22 + rng() * 64) * K;
    const warm = rng() > 0.45;
    drawRadialBlob(
      facBuf,
      S,
      px,
      py,
      rad,
      warm ? 236 : 196,
      warm ? 228 : 191,
      warm ? 216 : 184,
      0.16
    );
    const rv = warm ? 185 : 228;
    drawRadialBlob(facRoughBuf, S, px, py, rad, rv, rv, rv, 0.30);
  }

  // Soft troweled lime-plaster undulations (clean base so style-specific shader brick/panels never double-pattern)
  for (let i = 0; i < 64; i++) {
    const px = rng() * S;
    const py = rng() * S;
    const rad = (16 + rng() * 44) * K;
    const isLight = rng() > 0.48;
    drawRadialBlob(
      facBuf,
      S,
      px,
      py,
      rad,
      isLight ? 248 : 216,
      isLight ? 245 : 212,
      isLight ? 240 : 206,
      0.11
    );
    const bv = isLight ? 144 : 114;
    drawRadialBlob(facBumpBuf, S, px, py, rad * 0.8, bv, bv, bv, 0.18);
  }

  // Fine mineral grain kept tight around neutral gray (no gravelly static)
  for (let i = 0; i < 1200; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const isLight = rng() > 0.5;
    paintRectRgba(
      facBuf,
      S,
      x,
      y,
      2,
      1,
      isLight ? 250 : 196,
      isLight ? 248 : 192,
      isLight ? 244 : 186,
      0.045
    );
    const bv = isLight ? 136 + Math.floor(rng() * 14) : 112 + Math.floor(rng() * 14);
    paintRectRgba(facBumpBuf, S, x, y, 1, 1, bv, bv, bv, 0.24);
  }

  // Subtle vertical rain-drip patina along upper facade edge
  for (let sIdx = 0; sIdx < 18; sIdx++) {
    const sx = rng() * S;
    const len = (42 + rng() * 150) * K;
    const sw = (4 + rng() * 10) * K;
    for (let py = 0; py < len; py += 2) {
      const a = 0.032 * (1 - py / len);
      paintRectRgba(facBuf, S, sx, py, sw, 3, 118, 112, 104, a);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. ANTIOQUEÑO TERRACOTTA BARREL ROOF TILES (TEJA DE BARRO)
  // ---------------------------------------------------------------------------
  const roofBuf = new Uint8Array(pixelBytes);
  const roofBumpBuf = new Uint8Array(pixelBytes);
  const roofRoughBuf = new Uint8Array(pixelBytes);

  fillRgbaUniform(roofBuf, 0x9c, 0x43, 0x2b);
  fillGrayUniform(roofBumpBuf, 0x70);
  fillGrayUniform(roofRoughBuf, 0xc8);

  const tileCols = 16;
  const tileRows = 12;
  const tW = S / tileCols;
  const tH = S / tileRows;
  for (let r = 0; r < tileRows; r++) {
    const y0 = Math.floor(r * tH);
    const yBody1 = Math.min(S, Math.floor(r * tH + tH - 3));
    const yLip0 = Math.max(0, Math.floor(r * tH + tH - 4));
    const yLip1 = Math.min(S, Math.floor(r * tH + tH));
    for (let c = 0; c < tileCols; c++) {
      const x0 = Math.floor(c * tW);
      const x1 = Math.min(S, Math.floor((c + 1) * tW));
      const shade = 0.78 + rng() * 0.36;
      const weatheredMoss = rng() > 0.87;
      const rHi = weatheredMoss ? 152 : 212;
      const gHi = weatheredMoss ? 102 : 96;
      const bHi = weatheredMoss ? 66 : 62;
      const rLo0 = Math.round(122 * shade);
      const gLo0 = Math.round(48 * shade);
      const bLo0 = Math.round(30 * shade);
      const rMid = Math.round(rHi * shade);
      const gMid = Math.round(gHi * shade);
      const bMid = Math.round(bHi * shade);
      const rLo1 = Math.round(108 * shade);
      const gLo1 = Math.round(40 * shade);
      const bLo1 = Math.round(25 * shade);
      const spanX = Math.max(1, x1 - x0);
      const rVal = 160 + Math.floor(rng() * 65);

      for (let px = x0; px < x1; px++) {
        const u = (px - x0) / spanX;
        let rr: number, gg: number, bb: number, bumpV: number;
        if (u < 0.45) {
          const t = u / 0.45;
          rr = Math.round(rLo0 + (rMid - rLo0) * t);
          gg = Math.round(gLo0 + (gMid - gLo0) * t);
          bb = Math.round(bLo0 + (bMid - bLo0) * t);
        } else {
          const t = (u - 0.45) / 0.55;
          rr = Math.round(rMid + (rLo1 - rMid) * t);
          gg = Math.round(gMid + (gLo1 - gMid) * t);
          bb = Math.round(bMid + (bLo1 - bMid) * t);
        }
        bumpV = u < 0.5 ? Math.round(48 + (242 - 48) * (u * 2)) : Math.round(242 - (242 - 48) * ((u - 0.5) * 2));

        for (let py = y0; py < yBody1; py++) {
          const idx = (py * S + px) * 4;
          roofBuf[idx] = rr;
          roofBuf[idx + 1] = gg;
          roofBuf[idx + 2] = bb;
          roofBumpBuf[idx] = bumpV;
          roofBumpBuf[idx + 1] = bumpV;
          roofBumpBuf[idx + 2] = bumpV;
        }
        for (let py = y0; py < yLip1; py++) {
          const idx = (py * S + px) * 4;
          roofRoughBuf[idx] = rVal;
          roofRoughBuf[idx + 1] = rVal;
          roofRoughBuf[idx + 2] = rVal;
        }
      }
      paintRectRgba(roofBuf, S, x0, yLip0, spanX, yLip1 - yLip0, 28, 10, 6, 0.56);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. ANDEAN VALLEY TURF / GRASS TERRAIN
  // ---------------------------------------------------------------------------
  const grassBuf = new Uint8Array(pixelBytes);
  const grassBumpBuf = new Uint8Array(pixelBytes);
  fillRgbaUniform(grassBuf, 0x55, 0x7e, 0x3f);
  fillGrayUniform(grassBumpBuf, 0x80);

  for (let i = 0; i < 28; i++) {
    const px = rng() * S;
    const py = rng() * S;
    const rad = (28 + rng() * 72) * K;
    const isGreen = rng() > 0.4;
    drawRadialBlob(
      grassBuf,
      S,
      px,
      py,
      rad,
      isGreen ? 68 : 106,
      isGreen ? 110 : 94,
      isGreen ? 46 : 54,
      isGreen ? 0.28 : 0.20
    );
  }
  for (let i = 0; i < 2800; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const w = (1.5 + rng() * 3.5) * K;
    const h = (2 + rng() * 5) * K;
    const g = 112 + Math.floor(rng() * 54);
    const r = Math.floor(g * 0.67);
    const b = Math.floor(g * 0.43);
    paintRectRgba(grassBuf, S, x, y, Math.max(1, w), Math.max(1, h), r, g, b, 0.42);
    const bv = 100 + Math.floor(rng() * 72);
    paintRectRgba(grassBumpBuf, S, x, y, Math.max(1, w), Math.max(1, h), bv, bv, bv, 1);
  }

  // ---------------------------------------------------------------------------
  // 4B. CARVED LIMESTONE / PRECAST CONCRETE ARCHITECTURAL TRIM (128x128)
  // ---------------------------------------------------------------------------
  const TS = 128;
  const TK = TS / 256;
  const trimBytes = TS * TS * 4;
  const trimBuf = new Uint8Array(trimBytes);
  const trimBumpBuf = new Uint8Array(trimBytes);
  const trimRoughBuf = new Uint8Array(trimBytes);
  fillRgbaUniform(trimBuf, 0xe4, 0xde, 0xd4);
  fillGrayUniform(trimBumpBuf, 0x88);
  fillGrayUniform(trimRoughBuf, 0xc0);

  for (let i = 0; i < 18; i++) {
    const px = rng() * TS;
    const py = rng() * TS;
    const rad = (14 + rng() * 38) * TK;
    const light = rng() > 0.45;
    drawRadialBlob(
      trimBuf,
      TS,
      px,
      py,
      rad,
      light ? 245 : 196,
      light ? 240 : 190,
      light ? 232 : 182,
      0.22
    );
    const rv = light ? 155 : 215;
    drawRadialBlob(trimRoughBuf, TS, px, py, rad, rv, rv, rv, 0.35);
  }
  // Subtle horizontal molding flutes / chamfer seams
  for (let y = 0; y < TS; y += 32) {
    paintRectRgba(trimBuf, TS, 0, y, TS, 1, 248, 244, 238, 0.22);
    paintRectRgba(trimBuf, TS, 0, y + 1, TS, 1, 162, 156, 148, 0.16);
    paintRectRgba(trimBumpBuf, TS, 0, y, TS, 1, 158, 158, 158, 0.42);
    paintRectRgba(trimBumpBuf, TS, 0, y + 1, TS, 1, 108, 108, 108, 0.42);
  }
  // Fine travertine limestone mineral grain
  for (let i = 0; i < 550; i++) {
    const x = rng() * TS;
    const y = rng() * TS;
    const bright = rng() > 0.5;
    paintRectRgba(
      trimBuf,
      TS,
      x,
      y,
      2,
      1,
      bright ? 248 : 196,
      bright ? 244 : 190,
      bright ? 238 : 182,
      0.06
    );
    const bv = bright ? 138 + Math.floor(rng() * 14) : 114 + Math.floor(rng() * 14);
    paintRectRgba(trimBumpBuf, TS, x, y, 1, 1, bv, bv, bv, 0.22);
  }

  // ---------------------------------------------------------------------------
  // 5B. REALISTIC COLOMBIAN ARCHITECTURAL WINDOW BAY TEXTURE (256x128)
  //     Pane bounds strictly aligned with enhanceBuildingWindowMaterial GLSL mask
  // ---------------------------------------------------------------------------
  const [winC, winCtx] = makeCanvas(256, 128);
  winCtx.fillStyle = '#d8d2c8';
  winCtx.fillRect(0, 0, 256, 128);
  // Subtle recessed surround AO top/bottom
  winCtx.fillStyle = 'rgba(22, 20, 18, 0.30)';
  winCtx.fillRect(0, 0, 256, 7);
  winCtx.fillRect(0, 121, 256, 7);

  for (let wIdx = 0; wIdx < 2; wIdx++) {
    const bayX = wIdx * 128;
    // Pane matches fUv.x ∈ [0.155, 0.845], fUv.y ∈ [0.125, 0.875] (canvas y flipped)
    const wx = Math.round(bayX + 128 * 0.155);
    const wy = Math.round(128 * (1 - 0.875));
    const ww = Math.round(128 * (0.845 - 0.155));
    const wh = Math.round(128 * (0.875 - 0.125));

    // Outer stone casing + top lintel shadow
    winCtx.fillStyle = '#e8e2d8';
    winCtx.fillRect(wx - 7, wy - 6, ww + 14, wh + 12);
    winCtx.fillStyle = 'rgba(20, 18, 16, 0.36)';
    winCtx.fillRect(wx - 5, wy - 5, ww + 10, 6);

    // Deep timber / dark anodized aluminum inner frame
    winCtx.fillStyle = '#4f3524';
    winCtx.fillRect(wx - 4, wy - 3, ww + 8, wh + 7);
    // Projecting bright bottom sill
    winCtx.fillStyle = '#eae4da';
    winCtx.fillRect(wx - 8, wy + wh + 3, ww + 16, 7);

    // Cool architectural glass interior base
    const glassGrad = winCtx.createLinearGradient(wx, wy, wx + ww, wy + wh);
    glassGrad.addColorStop(0, '#162334');
    glassGrad.addColorStop(0.42, '#223750');
    glassGrad.addColorStop(0.60, '#132030');
    glassGrad.addColorStop(1, '#0c1522');
    winCtx.fillStyle = glassGrad;
    winCtx.fillRect(wx, wy, ww, wh);

    // Crisp recessed inner reveal shadow around perimeter of glass
    winCtx.fillStyle = 'rgba(6, 10, 16, 0.55)';
    winCtx.fillRect(wx, wy, ww, 5);
    winCtx.fillRect(wx, wy, 4, wh);
    winCtx.fillRect(wx + ww - 4, wy, 4, wh);

    // Diagonal sky reflection sheen
    winCtx.fillStyle = 'rgba(204, 232, 255, 0.16)';
    winCtx.beginPath();
    winCtx.moveTo(wx + 4, wy + 4);
    winCtx.lineTo(wx + 38, wy + 4);
    winCtx.lineTo(wx + 11, wy + 46);
    winCtx.lineTo(wx + 4, wy + 46);
    winCtx.closePath();
    winCtx.fill();

    // Mullions aligned with GLSL mask (u=0.50, v=0.72 -> y=0.28, v=0.25 -> y=0.75)
    winCtx.fillStyle = '#efe9df';
    winCtx.fillRect(bayX + 64 - 2, wy, 4, wh);
    winCtx.fillRect(wx, Math.round(128 * 0.28) - 2, ww, 4);
    winCtx.fillRect(wx, Math.round(128 * 0.75) - 2, ww, 3);
  }

  // ---------------------------------------------------------------------------
  // 6. SOFT RADIAL CONTACT SHADOW DISC (64x64, alpha kept RGBA)
  // ---------------------------------------------------------------------------
  const [shC, shCtx] = makeCanvas(64, 64);
  const shGrad = shCtx.createRadialGradient(32, 32, 3, 32, 32, 31);
  shGrad.addColorStop(0, 'rgba(6, 10, 16, 0.76)');
  shGrad.addColorStop(0.55, 'rgba(6, 10, 16, 0.36)');
  shGrad.addColorStop(1, 'rgba(6, 10, 16, 0.0)');
  shCtx.fillStyle = shGrad;
  shCtx.fillRect(0, 0, 64, 64);
  const contactShadowMap = new THREE.CanvasTexture(shC);
  contactShadowMap.colorSpace = THREE.SRGBColorSpace;
  contactShadowMap.needsUpdate = true;

  // Compress world textures (DXT1 8:1 or RG8 2:1 for linear maps)
  const asphaltMap = compressRgbaToTexture(asphLanedBuf, S, S, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const asphaltPlainMap = compressRgbaToTexture(asphPlainBuf, S, S, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 2,
    repeatY: 2,
    caps: compressionCaps,
    flipY: false,
  });
  const asphaltBump = compressRgbaToTexture(asphBumpBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const asphaltRoughness = compressRgbaToTexture(asphRoughBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const cobbleMap = compressRgbaToTexture(cobBuf, S, S, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const cobbleBump = compressRgbaToTexture(cobBumpBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const cobbleRoughness = compressRgbaToTexture(cobRoughBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const facadeMap = compressRgbaToTexture(facBuf, S, S, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 2,
    repeatY: 2,
    caps: compressionCaps,
    flipY: false,
  });
  const facadeBump = compressRgbaToTexture(facBumpBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 2,
    repeatY: 2,
    caps: compressionCaps,
    flipY: false,
  });
  const facadeRoughness = compressRgbaToTexture(facRoughBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 2,
    repeatY: 2,
    caps: compressionCaps,
    flipY: false,
  });
  const roofMap = compressRgbaToTexture(roofBuf, S, S, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 2,
    repeatY: 2,
    caps: compressionCaps,
    flipY: true,
  });
  const roofBump = compressRgbaToTexture(roofBumpBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 2,
    repeatY: 2,
    caps: compressionCaps,
    flipY: true,
  });
  const roofRoughness = compressRgbaToTexture(roofRoughBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 2,
    repeatY: 2,
    caps: compressionCaps,
    flipY: true,
  });
  const grassMap = compressRgbaToTexture(grassBuf, S, S, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 36,
    repeatY: 36,
    caps: compressionCaps,
    flipY: false,
  });
  const grassBump = compressRgbaToTexture(grassBumpBuf, S, S, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 36,
    repeatY: 36,
    caps: compressionCaps,
    flipY: false,
  });
  const windowMap = compressCanvasToTexture(winC, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: true,
  });

  const trimMap = compressRgbaToTexture(trimBuf, TS, TS, {
    isColor: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const trimBump = compressRgbaToTexture(trimBumpBuf, TS, TS, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });
  const trimRoughness = compressRgbaToTexture(trimRoughBuf, TS, TS, {
    isColor: false,
    isLinearGray: true,
    anisotropy: maxAnisotropy,
    repeatX: 1,
    repeatY: 1,
    caps: compressionCaps,
    flipY: false,
  });

  const allTextures: THREE.Texture[] = [
    asphaltMap,
    asphaltPlainMap,
    asphaltBump,
    asphaltRoughness,
    cobbleMap,
    cobbleBump,
    cobbleRoughness,
    facadeMap,
    facadeBump,
    facadeRoughness,
    roofMap,
    roofBump,
    roofRoughness,
    trimMap,
    trimBump,
    trimRoughness,
    grassMap,
    grassBump,
    windowMap,
  ];

  const setAnisotropy = (anisotropy: number) => {
    const clamped = Math.max(1, Math.min(maxAnisotropy, anisotropy));
    for (let i = 0; i < allTextures.length; i++) {
      if (allTextures[i].anisotropy !== clamped) {
        allTextures[i].anisotropy = clamped;
        allTextures[i].needsUpdate = true;
      }
    }
  };

  return {
    asphaltMap,
    asphaltPlainMap,
    asphaltBump,
    asphaltRoughness,
    cobbleMap,
    cobbleBump,
    cobbleRoughness,
    facadeMap,
    facadeBump,
    facadeRoughness,
    roofMap,
    roofBump,
    roofRoughness,
    trimMap,
    trimBump,
    trimRoughness,
    grassMap,
    grassBump,
    windowMap,
    contactShadowMap,
    setAnisotropy,
    dispose: () => {
      for (let i = 0; i < allTextures.length; i++) {
        allTextures[i].dispose();
      }
      contactShadowMap.dispose();
    },
  };
}
