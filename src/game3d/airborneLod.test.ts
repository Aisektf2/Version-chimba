import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AIRBORNE_LOD_FULL_M,
  AIRBORNE_LOD_START_M,
  applyAirborneStreamingBudgetsInPlace,
  computeAirborneFactor,
  computeAirborneFogScale,
  type AirborneStreamingRanges,
  type BaseStreamingRanges,
} from './airborneLod';

const BASE_MEDIUM: BaseStreamingRanges = {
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

function makeOut(): AirborneStreamingRanges {
  return {
    ...BASE_MEDIUM,
    airFactor: 0,
    fogDensityScale: 1,
  };
}

test('computeAirborneFactor stays 0 on ground play and transitions smoothly to 1 high in the air', () => {
  assert.equal(computeAirborneFactor(0), 0);
  assert.equal(computeAirborneFactor(5.5), 0);
  assert.equal(computeAirborneFactor(AIRBORNE_LOD_START_M), 0);
  assert.equal(computeAirborneFactor(AIRBORNE_LOD_FULL_M), 1);
  assert.equal(computeAirborneFactor(180), 1);
  assert.equal(computeAirborneFactor(Number.NaN), 0);

  const mid = computeAirborneFactor((AIRBORNE_LOD_START_M + AIRBORNE_LOD_FULL_M) * 0.5);
  assert.ok(Math.abs(mid - 0.5) < 0.01, `expected smooth midpoint ~0.5, got ${mid}`);
});

test('applyAirborneStreamingBudgetsInPlace preserves ground budgets at airFactor=0 and expands all ranges smoothly when airborne', () => {
  const out = makeOut();
  applyAirborneStreamingBudgetsInPlace(BASE_MEDIUM, 0, out);
  assert.equal(out.viewDist, BASE_MEDIUM.viewDist);
  assert.equal(out.bLod0, BASE_MEDIUM.bLod0);
  assert.equal(out.bLod1, BASE_MEDIUM.bLod1);
  assert.equal(out.lodHyst, BASE_MEDIUM.lodHyst);
  assert.equal(out.fogDensityScale, 1);

  applyAirborneStreamingBudgetsInPlace(BASE_MEDIUM, 1, out);
  assert.ok(out.viewDist >= 1280, `expected full-map viewDist >= 1280, got ${out.viewDist}`);
  assert.ok(out.bLod0 >= 260, `expected expanded LOD0 >= 260, got ${out.bLod0}`);
  assert.ok(out.bLod1 >= 960, `expected expanded LOD1 >= 960, got ${out.bLod1}`);
  assert.ok(out.lampCull >= 1180, `expected full-map lampCull >= 1180, got ${out.lampCull}`);
  assert.ok(out.envCullDist >= 1380);
  assert.ok(out.terrainCullDist >= 1520);
  assert.ok(out.treeCull >= 820);
  assert.ok(out.lodHyst >= 56, `expected wide anti-pop hysteresis >= 56, got ${out.lodHyst}`);
  assert.ok(out.fogDensityScale < 0.8 && out.fogDensityScale >= 0.7);
});

test('applyAirborneStreamingBudgetsInPlace never shrinks ultra presets that already exceed airborne floors', () => {
  const ultra: BaseStreamingRanges = {
    viewDist: 1400,
    bLod0: 420,
    bLod1: 1100,
    trimCullDist: 200,
    treeCull: 900,
    treeLod1: 400,
    lampCull: 1200,
    envCullDist: 1455,
    terrainCullDist: 1565,
    lodHyst: 12,
  };
  const out = makeOut();
  applyAirborneStreamingBudgetsInPlace(ultra, 1, out);
  assert.equal(out.viewDist, 1400);
  assert.equal(out.bLod0, 420);
  assert.equal(out.bLod1, 1100);
  assert.equal(out.treeCull, 900);
  assert.equal(out.lampCull, 1200);
  assert.ok(computeAirborneFogScale(0.5) < 1 && computeAirborneFogScale(0.5) > computeAirborneFogScale(1));
});
