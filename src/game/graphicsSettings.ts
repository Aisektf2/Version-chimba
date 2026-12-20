export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';
export type LodQuality = 'aggressive' | 'balanced' | 'high';
export type NpcDensity = 'low' | 'medium' | 'high' | 'ultra';
export type AntiAliasingMode = 'off' | 'fxaa' | 'taa';
export type UpscalerMode = 'off' | 'cas' | 'fsr';
export type FpsCap = 0 | 30 | 60;

export const VALID_RESOLUTION_SCALES = [0.5, 0.65, 0.75, 0.85, 1.0, 1.25, 1.5] as const;

export interface GraphicsSettings {
  preset: GraphicsPreset;
  resolutionScale: number; // 0.5 | 0.65 | 0.75 | 0.85 | 1.0 | 1.25 | 1.5
  antiAliasing: AntiAliasingMode;
  upscaler: UpscalerMode;
  sharpness: number; // 0..100
  viewDistanceM: number; // 220..1200
  lodBias: LodQuality;
  shadows: ShadowQuality;
  npcDensity: NpcDensity;
  dynamicLights: boolean;
  particles: boolean;
  anisotropy: 1 | 4 | 8 | 16;
  fpsCap: FpsCap;
  showFpsCounter: boolean;
  ps1Pixelation: number; // 0..100 (0 = off, experimental retro PS1 filter)
}

export interface EffectiveRenderBudgets {
  viewDistanceM: number;
  buildingLod0DistM: number;
  buildingLod1DistM: number;
  shadowCastChunkDistM: number;
  treeLod1DistM: number;
  treeCullDistM: number;
  lampCullDistM: number;
  vehicleCullDistM: number;
  vehicleLod1DistM: number;
  vehicleLod2DistM: number;
  pedCullDistM: number;
  pedLod1DistM: number;
  shadowMapSize: 0 | 256 | 512 | 1024;
  shadowFrustumM: number;
  fogScale: number;
  rainMaxCount: number;
  maxStreetLights: number;
  npcVehicleTarget: number;
  pedTarget: number;
  vehicleDespawnDistM: number;
  vehicleSpawnMinM: number;
  vehicleSpawnMaxM: number;
  pedDespawnDistM: number;
  pedSpawnMinM: number;
  pedSpawnMaxM: number;
}

export interface PerformanceTelemetry {
  fps: number;
  drawCalls: number;
  triangles: number;
  visibleChunks: number;
  totalChunks: number;
  activeVehicles: number;
  activePeds: number;
  renderWidth: number;
  renderHeight: number;
  outputWidth?: number;
  outputHeight?: number;
}

const STORAGE_KEY = 'caldas_graphics_settings_v7';
export const DEFAULT_PS1_PIXELATION = 10;
export const DEFAULT_RESOLUTION_SCALE = 0.5;

export type ImpactTier = 'high' | 'medium' | 'low' | 'experimental';

export interface GraphicsPresetSummary {
  id: Exclude<GraphicsPreset, 'custom'>;
  label: string;
  tagline: string;
}

export const GRAPHICS_PRESET_SUMMARIES: ReadonlyArray<GraphicsPresetSummary> = [
  { id: 'low', label: 'Rendimiento', tagline: '65% res · Sin sombras · 360m' },
  { id: 'medium', label: 'Normales', tagline: '50% res · Sombras medias · 520m · PS1 10%' },
  { id: 'high', label: 'Alto', tagline: '100% nativa · FXAA · 680m' },
  { id: 'ultra', label: 'Ultra', tagline: '100% nativa · LOD alto · 960m' },
];

export const GRAPHICS_IMPACT_NOTES: Record<
  | 'resolutionScale'
  | 'shadows'
  | 'viewDistanceM'
  | 'lodBias'
  | 'npcDensity'
  | 'dynamicLights'
  | 'fxaa'
  | 'particles'
  | 'anisotropy'
  | 'taa'
  | 'upscaler'
  | 'ps1Pixelation',
  { tier: ImpactTier; label: string }
> = {
  resolutionScale: { tier: 'high', label: 'Impacto alto' },
  shadows: { tier: 'high', label: 'Impacto alto' },
  viewDistanceM: { tier: 'high', label: 'Impacto alto' },
  lodBias: { tier: 'high', label: 'Impacto alto' },
  npcDensity: { tier: 'medium', label: 'Impacto medio' },
  dynamicLights: { tier: 'medium', label: 'Impacto medio' },
  fxaa: { tier: 'medium', label: 'Impacto bajo-medio' },
  particles: { tier: 'low', label: 'Impacto bajo' },
  anisotropy: { tier: 'low', label: 'Impacto bajo' },
  taa: { tier: 'experimental', label: 'Experimental · Coste alto' },
  upscaler: { tier: 'experimental', label: 'Experimental · Coste medio' },
  ps1Pixelation: { tier: 'experimental', label: 'Base · Retro' },
};

export function isExperimentalGraphicsEnabled(settings: GraphicsSettings): boolean {
  return settings.antiAliasing === 'taa' || settings.upscaler !== 'off' || settings.ps1Pixelation > 0;
}

/**
 * Returns the virtual square pixel block size (in output pixels) for the experimental
 * PS1 filter. Returns 1 when disabled (0%).
 */
export function computePs1PixelBlockSize(ps1Pixelation: number): number {
  const clamped = Number.isFinite(ps1Pixelation)
    ? Math.max(0, Math.min(100, ps1Pixelation))
    : 0;
  if (clamped <= 0) return 1;
  return 1 + (clamped / 100) * 7;
}

/**
 * Low-discrepancy Halton radical inverse sequence used for TAA sub-pixel camera jitter.
 */
export function halton(index: number, base: number): number {
  let result = 0;
  let f = 1 / base;
  let i = Math.max(1, Math.floor(index));
  while (i > 0) {
    result += f * (i % base);
    i = Math.floor(i / base);
    f /= base;
  }
  return result;
}

/**
 * Computes an 8-phase Halton (2, 3) sub-pixel offset in [-0.5, +0.5] pixels for TAA.
 */
export function getTaaJitterPixels(frameIndex: number): { x: number; y: number } {
  const phase = (Math.floor(frameIndex) % 8) + 1;
  return {
    x: halton(phase, 2) - 0.5,
    y: halton(phase, 3) - 0.5,
  };
}

/**
 * Determines whether the offscreen post-process pipeline (TAA / FXAA / FSR / CAS)
 * should intercept scene rendering instead of drawing directly to the canvas.
 */
export function shouldUsePostProcessPipeline(settings: GraphicsSettings): boolean {
  if (settings.antiAliasing !== 'off') return true;
  if (settings.upscaler !== 'off') return true;
  if (settings.ps1Pixelation > 0) return true;
  return false;
}

export function getPresetSettings(
  preset: Exclude<GraphicsPreset, 'custom'>
): GraphicsSettings {
  switch (preset) {
    case 'low':
      return {
        preset: 'low',
        resolutionScale: 0.65,
        antiAliasing: 'off',
        upscaler: 'off',
        sharpness: 0,
        viewDistanceM: 360,
        lodBias: 'aggressive',
        shadows: 'off',
        npcDensity: 'low',
        dynamicLights: false,
        particles: false,
        anisotropy: 1,
        fpsCap: 60,
        showFpsCounter: false,
        ps1Pixelation: 0,
      };
    case 'medium':
      return {
        preset: 'medium',
        resolutionScale: DEFAULT_RESOLUTION_SCALE,
        antiAliasing: 'off',
        upscaler: 'off',
        sharpness: 0,
        viewDistanceM: 520,
        lodBias: 'balanced',
        shadows: 'medium',
        npcDensity: 'ultra',
        dynamicLights: true,
        particles: true,
        anisotropy: 16,
        fpsCap: 0,
        showFpsCounter: false,
        ps1Pixelation: DEFAULT_PS1_PIXELATION,
      };
    case 'ultra':
      return {
        preset: 'ultra',
        resolutionScale: 1.0,
        antiAliasing: 'fxaa',
        upscaler: 'off',
        sharpness: 0,
        viewDistanceM: 960,
        lodBias: 'high',
        shadows: 'high',
        npcDensity: 'ultra',
        dynamicLights: true,
        particles: true,
        anisotropy: 16,
        fpsCap: 0,
        showFpsCounter: false,
        ps1Pixelation: 0,
      };
    case 'high':
    default:
      return {
        preset: 'high',
        resolutionScale: 1.0,
        antiAliasing: 'fxaa',
        upscaler: 'off',
        sharpness: 0,
        viewDistanceM: 680,
        lodBias: 'balanced',
        shadows: 'medium',
        npcDensity: 'high',
        dynamicLights: true,
        particles: true,
        anisotropy: 8,
        fpsCap: 0,
        showFpsCounter: false,
        ps1Pixelation: 0,
      };
  }
}

export function getDefaultGraphicsSettings(_isSoftwareGl: boolean): GraphicsSettings {
  return getPresetSettings('medium');
}

export function sanitizeGraphicsSettings(
  raw: Partial<GraphicsSettings> | null | undefined,
  fallback: GraphicsSettings
): GraphicsSettings {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const resScale =
    typeof raw.resolutionScale === 'number' && Number.isFinite(raw.resolutionScale)
      ? VALID_RESOLUTION_SCALES.reduce((best, cand) =>
          Math.abs(cand - raw.resolutionScale!) < Math.abs(best - raw.resolutionScale!) ? cand : best
        )
      : fallback.resolutionScale;
  const antiAliasing: AntiAliasingMode =
    raw.antiAliasing === 'off' || raw.antiAliasing === 'fxaa' || raw.antiAliasing === 'taa'
      ? raw.antiAliasing
      : fallback.antiAliasing;
  const upscaler: UpscalerMode =
    raw.upscaler === 'off' || raw.upscaler === 'cas' || raw.upscaler === 'fsr'
      ? raw.upscaler
      : fallback.upscaler;
  const sharpness =
    typeof raw.sharpness === 'number' && Number.isFinite(raw.sharpness)
      ? Math.round(Math.max(0, Math.min(100, raw.sharpness)) / 5) * 5
      : fallback.sharpness;
  const viewDistanceM =
    typeof raw.viewDistanceM === 'number' && Number.isFinite(raw.viewDistanceM)
      ? Math.round(Math.max(220, Math.min(1200, raw.viewDistanceM)) / 10) * 10
      : fallback.viewDistanceM;
  const lodBias: LodQuality =
    raw.lodBias === 'aggressive' || raw.lodBias === 'balanced' || raw.lodBias === 'high'
      ? raw.lodBias
      : fallback.lodBias;
  const shadows: ShadowQuality =
    raw.shadows === 'off' || raw.shadows === 'low' || raw.shadows === 'medium' || raw.shadows === 'high'
      ? raw.shadows
      : fallback.shadows;
  const npcDensity: NpcDensity =
    raw.npcDensity === 'low' ||
    raw.npcDensity === 'medium' ||
    raw.npcDensity === 'high' ||
    raw.npcDensity === 'ultra'
      ? raw.npcDensity
      : fallback.npcDensity;
  const anisotropy: 1 | 4 | 8 | 16 =
    raw.anisotropy === 1 || raw.anisotropy === 4 || raw.anisotropy === 8 || raw.anisotropy === 16
      ? raw.anisotropy
      : fallback.anisotropy;
  const fpsCap: FpsCap =
    raw.fpsCap === 0 || raw.fpsCap === 30 || raw.fpsCap === 60 ? raw.fpsCap : fallback.fpsCap;
  const preset: GraphicsPreset =
    raw.preset === 'low' ||
    raw.preset === 'medium' ||
    raw.preset === 'high' ||
    raw.preset === 'ultra' ||
    raw.preset === 'custom'
      ? raw.preset
      : 'custom';

  const ps1Pixelation =
    typeof raw.ps1Pixelation === 'number' && Number.isFinite(raw.ps1Pixelation)
      ? Math.round(Math.max(0, Math.min(100, raw.ps1Pixelation)) / 5) * 5
      : fallback.ps1Pixelation;

  return {
    preset,
    resolutionScale: resScale,
    antiAliasing,
    upscaler,
    sharpness,
    viewDistanceM,
    lodBias,
    shadows,
    npcDensity,
    dynamicLights: typeof raw.dynamicLights === 'boolean' ? raw.dynamicLights : fallback.dynamicLights,
    particles: typeof raw.particles === 'boolean' ? raw.particles : fallback.particles,
    anisotropy,
    fpsCap,
    showFpsCounter: typeof raw.showFpsCounter === 'boolean' ? raw.showFpsCounter : fallback.showFpsCounter,
    ps1Pixelation,
  };
}

export function loadGraphicsSettings(isSoftwareGl: boolean): GraphicsSettings {
  const def = getDefaultGraphicsSettings(isSoftwareGl);
  if (typeof window === 'undefined' || !window.localStorage) return def;
  try {
    const rawV3 = window.localStorage.getItem(STORAGE_KEY);
    if (rawV3) {
      return sanitizeGraphicsSettings(JSON.parse(rawV3) as Partial<GraphicsSettings>, def);
    }
    // From legacy v1-v5 configs, only carry forward harmless display preferences so
    // the new base "Normales" profile applies automatically.
    const legacyRaw =
      window.localStorage.getItem('caldas_graphics_settings_v6') ??
      window.localStorage.getItem('caldas_graphics_settings_v5') ??
      window.localStorage.getItem('caldas_graphics_settings_v4') ??
      window.localStorage.getItem('caldas_graphics_settings_v3') ??
      window.localStorage.getItem('caldas_graphics_settings_v2') ??
      window.localStorage.getItem('caldas_graphics_settings_v1');
    if (!legacyRaw) return def;
    const legacy = JSON.parse(legacyRaw) as Partial<GraphicsSettings>;
    return sanitizeGraphicsSettings(
      { fpsCap: legacy.fpsCap, showFpsCounter: legacy.showFpsCounter },
      def
    );
  } catch {
    return def;
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export function computeEffectiveBudgets(settings: GraphicsSettings): EffectiveRenderBudgets {
  const viewDistanceM = Math.max(220, Math.min(1200, settings.viewDistanceM));

  // Keep LOD0 tight so 0.5x internal resolution can spend budget on far windowed LOD1/LOD2 vistas
  const lod0Frac =
    settings.lodBias === 'aggressive' ? 0.16 : settings.lodBias === 'high' ? 0.36 : 0.20;
  const buildingLod0DistM = Math.round(viewDistanceM * lod0Frac);
  const lod1Frac =
    settings.lodBias === 'aggressive' ? 0.38 : settings.lodBias === 'high' ? 0.68 : 0.50;
  const buildingLod1DistM = Math.round(Math.max(buildingLod0DistM + 35, viewDistanceM * lod1Frac));

  const vehicleLod1DistM =
    settings.lodBias === 'aggressive' ? 40 : settings.lodBias === 'high' ? 112 : 74;
  const pedLod1DistM =
    settings.lodBias === 'aggressive' ? 24 : settings.lodBias === 'high' ? 68 : 48;
  const treeLod1DistM =
    settings.lodBias === 'aggressive' ? 40 : settings.lodBias === 'high' ? 125 : 64;

  const vehicleCullDistM = Math.round(Math.min(280, Math.max(125, viewDistanceM * 0.55)));
  const vehicleLod2DistM = Math.round(
    Math.min(
      vehicleCullDistM - 20,
      vehicleLod1DistM + (settings.lodBias === 'aggressive' ? 40 : settings.lodBias === 'high' ? 82 : 58)
    )
  );
  const pedCullDistM = Math.round(Math.min(150, Math.max(80, viewDistanceM * 0.30)));
  const treeCullDistM = Math.round(Math.min(380, viewDistanceM * 0.68));
  const lampCullDistM = Math.round(Math.min(440, viewDistanceM * 0.85));

  const shadowMapSize: 0 | 256 | 512 | 1024 =
    settings.shadows === 'off'
      ? 0
      : settings.shadows === 'low'
      ? 256
      : settings.shadows === 'high'
      ? 1024
      : 512;
  const shadowFrustumM =
    settings.shadows === 'high' ? 78 : settings.shadows === 'low' ? 48 : 60;
  const shadowCastChunkDistM = shadowFrustumM + 55;

  // Shorter draw distances thicken horizon fog so chunk culling blends cleanly; extended vistas clear up naturally
  const fogScale = Math.max(0.68, Math.min(2.0, 560 / viewDistanceM));

  const npcVehicleTarget =
    settings.npcDensity === 'low'
      ? 8
      : settings.npcDensity === 'medium'
      ? 14
      : settings.npcDensity === 'ultra'
      ? 26
      : 19;

  const pedTarget =
    settings.npcDensity === 'low'
      ? 12
      : settings.npcDensity === 'medium'
      ? 20
      : settings.npcDensity === 'ultra'
      ? 38
      : 28;

  const vehicleDespawnDistM = Math.max(vehicleCullDistM + 35, 195);
  const vehicleSpawnMinM = Math.max(72, Math.min(115, vehicleCullDistM * 0.42));
  const vehicleSpawnMaxM = Math.max(vehicleSpawnMinM + 45, vehicleDespawnDistM - 25);

  const pedDespawnDistM = Math.max(pedCullDistM + 25, 130);
  const pedSpawnMinM = Math.max(40, Math.min(68, pedCullDistM * 0.42));
  const pedSpawnMaxM = Math.max(pedSpawnMinM + 35, pedDespawnDistM - 18);

  return {
    viewDistanceM,
    buildingLod0DistM,
    buildingLod1DistM,
    shadowCastChunkDistM,
    treeLod1DistM,
    treeCullDistM,
    lampCullDistM,
    vehicleCullDistM,
    vehicleLod1DistM,
    vehicleLod2DistM,
    pedCullDistM,
    pedLod1DistM,
    shadowMapSize,
    shadowFrustumM,
    fogScale,
    rainMaxCount: settings.particles ? 900 : 0,
    maxStreetLights: settings.dynamicLights ? (settings.shadows === 'high' ? 6 : 4) : 0,
    npcVehicleTarget,
    pedTarget,
    vehicleDespawnDistM,
    vehicleSpawnMinM,
    vehicleSpawnMaxM,
    pedDespawnDistM,
    pedSpawnMinM,
    pedSpawnMaxM,
  };
}
