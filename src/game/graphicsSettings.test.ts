import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeEffectiveBudgets,
  computePs1PixelBlockSize,
  DEFAULT_PS1_PIXELATION,
  DEFAULT_RESOLUTION_SCALE,
  getDefaultGraphicsSettings,
  getPresetSettings,
  getTaaJitterPixels,
  halton,
  isExperimentalGraphicsEnabled,
  sanitizeGraphicsSettings,
  shouldUsePostProcessPipeline,
  VALID_RESOLUTION_SCALES,
} from './graphicsSettings';
import {
  getDefaultDisplaySettings,
  resolveOutputViewport,
  sanitizeDisplaySettings,
} from './settings';

test('Halton TAA jitter produces 8 distinct bounded sub-pixel offsets within [-0.5, 0.5]', () => {
  assert.ok(halton(1, 2) > 0 && halton(1, 2) < 1);
  const seen = new Set<string>();
  for (let f = 0; f < 8; f++) {
    const j = getTaaJitterPixels(f);
    assert.ok(j.x >= -0.5 && j.x <= 0.5, `jitter x out of bounds: ${j.x}`);
    assert.ok(j.y >= -0.5 && j.y <= 0.5, `jitter y out of bounds: ${j.y}`);
    seen.add(`${j.x.toFixed(4)},${j.y.toFixed(4)}`);
  }
  assert.equal(seen.size, 8);
  assert.deepEqual(getTaaJitterPixels(0), getTaaJitterPixels(8));
});

test('Post-process pipeline activates for TAA, FXAA, FSR, or CAS and bypasses when all off', () => {
  const base = getPresetSettings('high');
  assert.equal(shouldUsePostProcessPipeline(base), true);
  assert.equal(shouldUsePostProcessPipeline(getPresetSettings('low')), false);
  assert.equal(shouldUsePostProcessPipeline(getPresetSettings('medium')), true);
  assert.equal(
    shouldUsePostProcessPipeline({ ...base, antiAliasing: 'off', upscaler: 'off' }),
    false
  );
  assert.equal(
    shouldUsePostProcessPipeline({ ...base, antiAliasing: 'taa', upscaler: 'off' }),
    true
  );
  assert.equal(
    shouldUsePostProcessPipeline({ ...base, antiAliasing: 'off', upscaler: 'fsr' }),
    true
  );
});

test('Graphics presets scale coherently by real impact with experimental TAA and upscalers OFF by default', () => {
  const low = getPresetSettings('low');
  const med = getPresetSettings('medium');
  const high = getPresetSettings('high');
  const ultra = getPresetSettings('ultra');
  const defHw = getDefaultGraphicsSettings(false);
  const defSw = getDefaultGraphicsSettings(true);

  for (const cfg of [low, med, high, ultra, defHw, defSw]) {
    assert.notEqual(cfg.antiAliasing, 'taa', `preset ${cfg.preset} must not enable experimental TAA`);
    assert.equal(cfg.upscaler, 'off', `preset ${cfg.preset} must not enable experimental upscaler`);
  }

  for (const cfg of [low, high, ultra]) {
    assert.equal(cfg.ps1Pixelation, 0, `preset ${cfg.preset} must not force experimental PS1 filter`);
    assert.equal(isExperimentalGraphicsEnabled(cfg), false);
  }

  // Base "Normales" (medium) defaults matching the user's exact configuration
  for (const def of [med, defHw, defSw]) {
    assert.equal(def.preset, 'medium');
    assert.equal(def.resolutionScale, DEFAULT_RESOLUTION_SCALE);
    assert.equal(def.resolutionScale, 0.5);
    assert.equal(def.shadows, 'medium');
    assert.equal(def.lodBias, 'balanced');
    assert.equal(def.viewDistanceM, 520);
    assert.equal(def.npcDensity, 'ultra');
    assert.equal(def.anisotropy, 16);
    assert.equal(def.dynamicLights, true);
    assert.equal(def.particles, true);
    assert.equal(def.antiAliasing, 'off');
    assert.equal(def.upscaler, 'off');
    assert.equal(def.sharpness, 0);
    assert.equal(def.ps1Pixelation, DEFAULT_PS1_PIXELATION);
    assert.equal(def.ps1Pixelation, 10);
    assert.equal(shouldUsePostProcessPipeline(def), true);
    assert.equal(isExperimentalGraphicsEnabled(def), true);
  }

  assert.equal(isExperimentalGraphicsEnabled({ ...high, antiAliasing: 'taa' }), true);
  assert.equal(isExperimentalGraphicsEnabled({ ...high, upscaler: 'fsr' }), true);
  assert.equal(isExperimentalGraphicsEnabled({ ...high, upscaler: 'cas' }), true);
  assert.equal(isExperimentalGraphicsEnabled({ ...low, ps1Pixelation: 50 }), true);
  assert.equal(shouldUsePostProcessPipeline({ ...low, ps1Pixelation: 50 }), true);

  assert.ok(low.resolutionScale < 0.8);
  assert.ok(med.resolutionScale <= high.resolutionScale);
  assert.equal(high.resolutionScale, 1.0);
  assert.equal(ultra.resolutionScale, 1.0);
  assert.equal(low.antiAliasing, 'off');
  assert.equal(med.antiAliasing, 'off');
  assert.equal(high.antiAliasing, 'fxaa');
  assert.equal(ultra.antiAliasing, 'fxaa');

  assert.equal(computeEffectiveBudgets(low).rainMaxCount, 0);
  assert.equal(computeEffectiveBudgets(low).shadowMapSize, 0);
  assert.equal(computeEffectiveBudgets(low).maxStreetLights, 0);

  assert.ok(low.viewDistanceM < med.viewDistanceM);
  assert.ok(med.viewDistanceM < high.viewDistanceM);
  assert.ok(high.viewDistanceM < ultra.viewDistanceM);

  assert.equal(ultra.anisotropy, 16);
  assert.equal(computeEffectiveBudgets(ultra).shadowMapSize, 1024);
  assert.ok(computeEffectiveBudgets(ultra).rainMaxCount > 0);
  assert.ok(computeEffectiveBudgets(ultra).pedTarget > computeEffectiveBudgets(low).pedTarget);
  assert.ok(computeEffectiveBudgets(ultra).npcVehicleTarget > computeEffectiveBudgets(low).npcVehicleTarget);
});

test('sanitizeGraphicsSettings clamps invalid values and snaps to valid resolution scales', () => {
  const fallback = getDefaultGraphicsSettings(false);
  const out = sanitizeGraphicsSettings(
    {
      resolutionScale: 0.67,
      antiAliasing: 'taa',
      upscaler: 'fsr',
      sharpness: 93,
      anisotropy: 16,
      viewDistanceM: 9999,
      shadows: 'high',
    },
    fallback
  );
  assert.ok(VALID_RESOLUTION_SCALES.includes(out.resolutionScale as (typeof VALID_RESOLUTION_SCALES)[number]));
  assert.equal(out.resolutionScale, 0.65);
  assert.equal(out.antiAliasing, 'taa');
  assert.equal(out.upscaler, 'fsr');
  assert.equal(out.sharpness, 95);
  assert.equal(out.anisotropy, 16);
  assert.equal(out.viewDistanceM, 1200);
  assert.equal(out.shadows, 'high');
});

test('fullscreenResolution presets sanitize cleanly and override output dimensions without HiDPI inflation', () => {
  const def = getDefaultDisplaySettings();
  assert.equal(def.fullscreenResolution, 'native');

  const invalid = sanitizeDisplaySettings({ fullscreenResolution: '8k' as 'native' });
  assert.equal(invalid.fullscreenResolution, 'native');

  const fhd = sanitizeDisplaySettings({ fullscreenResolution: '1920x1080' });
  assert.equal(fhd.fullscreenResolution, '1920x1080');

  assert.deepEqual(resolveOutputViewport('native', 1440, 900, 1.5), {
    width: 1440,
    height: 900,
    dpr: 1.5,
    isFixed: false,
  });
  assert.deepEqual(resolveOutputViewport('1280x720', 2560, 1440, 1.5), {
    width: 1280,
    height: 720,
    dpr: 1,
    isFixed: true,
  });
  assert.deepEqual(resolveOutputViewport('1920x1080', 1440, 900, 1.5), {
    width: 1920,
    height: 1080,
    dpr: 1,
    isFixed: true,
  });
});

test('ps1Pixelation sanitizes to [0, 100] step 5 and scales virtual block size cleanly', () => {
  const fallback = getDefaultGraphicsSettings(false);
  assert.equal(sanitizeGraphicsSettings({ ps1Pixelation: -10 }, fallback).ps1Pixelation, 0);
  assert.equal(sanitizeGraphicsSettings({ ps1Pixelation: 142 }, fallback).ps1Pixelation, 100);
  assert.equal(sanitizeGraphicsSettings({ ps1Pixelation: 53 }, fallback).ps1Pixelation, 55);
  assert.equal(sanitizeGraphicsSettings({ ps1Pixelation: NaN }, fallback).ps1Pixelation, DEFAULT_PS1_PIXELATION);

  assert.equal(computePs1PixelBlockSize(0), 1);
  assert.ok(computePs1PixelBlockSize(25) > 1);
  assert.ok(computePs1PixelBlockSize(50) > computePs1PixelBlockSize(25));
  assert.equal(computePs1PixelBlockSize(100), 8);
});
