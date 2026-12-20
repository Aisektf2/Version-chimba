export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  if (a > -Math.PI && a <= Math.PI) return a;
  const twoPi = Math.PI * 2;
  let r = (((a + Math.PI) % twoPi) + twoPi) % twoPi - Math.PI;
  if (r <= -Math.PI) r += twoPi;
  return r;
}
