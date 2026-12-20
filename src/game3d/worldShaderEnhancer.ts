import * as THREE from 'three';

export interface WorldMaterialEnhancerOptions {
  /** Strength of sky-hemisphere indirect cavity AO on vertical/recessed faces (0..0.55) */
  cavityAo?: number;
  /** How strongly vertex color darkness attenuates indirect bounce vs direct sunlight (0..0.6) */
  vertexAoIndirectBoost?: number;
  /** Adds subtle grazing sky Fresnel reflection on roads/asphalt (modulated by rain wetness) */
  asphaltWetFresnel?: boolean;
  /** Shared rain wetness uniform (0..1) */
  wetnessUniform?: { value: number };
  /** Shared night blend uniform (0..1) that relaxes indirect AO at night so dark facades remain legible */
  nightBlendUniform?: { value: number };
}

/**
 * Shared real-time outdoor GI uniforms updated once per frame with zero allocations.
 * Drives walls, architectural trim, roofs, zócalos, and parallax reflective windows in lockstep.
 */
export interface BuildingLightingUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSkyTopColor: { value: THREE.Color };
  uHorizonColor: { value: THREE.Color };
  uGroundBounceColor: { value: THREE.Color };
  uNightBlend: { value: number };
  uWetness: { value: number };
  uTwilight: { value: number };
}

export function createBuildingLightingUniforms(
  nightBlendUniform?: { value: number },
  wetnessUniform?: { value: number }
): BuildingLightingUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(0.54, 0.68, 0.49).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.94, 0.82) },
    uSkyTopColor: { value: new THREE.Color(0.22, 0.47, 0.84) },
    uHorizonColor: { value: new THREE.Color(0.76, 0.85, 0.92) },
    uGroundBounceColor: { value: new THREE.Color(0.32, 0.27, 0.21) },
    uNightBlend: nightBlendUniform ?? { value: 0 },
    uWetness: wetnessUniform ?? { value: 0 },
    uTwilight: { value: 0 },
  };
}

export interface BuildingMaterialEnhancerOptions {
  /** Strength of sky-hemisphere indirect cavity AO on vertical/recessed faces (0..0.6) */
  cavityAo?: number;
  /** How strongly baked vertex AO attenuates indirect bounce vs direct sunlight (0..0.7) */
  vertexAoIndirectBoost?: number;
  /** Warm ground-bounce radiosity strength on lower walls and downward soffits */
  groundBounceStrength?: number;
  /** Procedural world-space micro-relief bump intensity (distance-faded automatically) */
  microBumpStrength?: number;
  /** Enable per-vertex `aMatParams` style differentiation (colonial stucco / brick / modern concrete / industrial / church) */
  useStyleAttribute?: boolean;
  /** Optional subtle masonry weathering / vertical rain-streak shading */
  weathering?: boolean;
  /** Shared live GI uniforms */
  lighting: BuildingLightingUniforms;
}

/**
 * Attaches a lightweight, shared shader enhancement to MeshStandardMaterial via `onBeforeCompile`
 * (keyed with `customProgramCacheKey` so Three.js compiles each variant once and shares programs):
 * - Attenuates indirect ambient bounce (`reflectedLight.indirectDiffuse`) on vertical/downward
 *   and bump-occluded crevices while preserving crisp direct sunlight contrast.
 * - Amplifies baked vertex-color AO specifically in indirect bounce (just like real-world AO).
 * - Relaxes indirect AO smoothly at night (`uNightBlend`) so moonlit streets/buildings stay readable.
 * - Adds grazing sky Fresnel sheen on asphalt/roads without extra render passes or draw calls.
 */
export function enhanceWorldStandardMaterial(
  mat: THREE.MeshStandardMaterial,
  opts: WorldMaterialEnhancerOptions
): THREE.MeshStandardMaterial {
  const cavityAo = opts.cavityAo ?? 0.28;
  const vertexAoBoost = opts.vertexAoIndirectBoost ?? 0.35;
  const asphaltWet = opts.asphaltWetFresnel ?? false;
  const wetnessUniform = opts.wetnessUniform ?? { value: 0 };
  const nightBlendUniform = opts.nightBlendUniform ?? { value: 0 };

  const cacheKey = `caldas-world-ao-v4:${cavityAo.toFixed(2)}:${vertexAoBoost.toFixed(2)}:${asphaltWet ? 1 : 0}`;
  mat.customProgramCacheKey = () => cacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCavityAo = { value: cavityAo };
    shader.uniforms.uVertexAoBoost = { value: vertexAoBoost };
    shader.uniforms.uWetness = wetnessUniform;
    shader.uniforms.uNightBlend = nightBlendUniform;

    shader.vertexShader =
      'varying vec3 vCaldasSkyUpView;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCaldasSkyUpView = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);`
      );

    const fragUniforms =
      'varying vec3 vCaldasSkyUpView;\n' +
      'uniform float uCavityAo;\n' +
      'uniform float uVertexAoBoost;\n' +
      'uniform float uWetness;\n' +
      'uniform float uNightBlend;\n';

    const fragHook = `
      #include <lights_fragment_end>
      {
        float caldasNightRelax = clamp(uNightBlend, 0.0, 1.0);
        float caldasEffCavity = uCavityAo * (1.0 - caldasNightRelax * 0.65);
        float caldasEffVertBoost = uVertexAoBoost * (1.0 - caldasNightRelax * 0.60);
        float caldasSkyUp = dot(normal, vCaldasSkyUpView) * 0.5 + 0.5;
        float caldasSkyAo = mix(1.0 - caldasEffCavity, 1.06, smoothstep(0.18, 0.94, caldasSkyUp));
        #ifdef USE_COLOR
          float caldasVertLum = clamp(dot(vColor.rgb, vec3(0.299, 0.587, 0.114)), 0.15, 1.1);
          caldasSkyAo *= mix(1.0, clamp(caldasVertLum, 0.45, 1.05), caldasEffVertBoost);
        #endif
        reflectedLight.directDiffuse *= 1.14;
        reflectedLight.indirectDiffuse *= caldasSkyAo;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.008, 0.012, 0.022) * caldasNightRelax;
        reflectedLight.indirectSpecular *= mix(0.62, 1.0 - caldasNightRelax * 0.48, caldasSkyUp);
        ${
          asphaltWet
            ? `
          // Realistic wet asphalt darkening + crisp Fresnel sky/lamp sheen during rain
          if (uWetness > 0.01) {
            float caldasWetDark = 1.0 - clamp(uWetness, 0.0, 1.0) * 0.28;
            reflectedLight.directDiffuse *= caldasWetDark;
            reflectedLight.indirectDiffuse *= caldasWetDark;
          }
          float caldasNdotV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float caldasF1 = 1.0 - caldasNdotV;
          float caldasF2 = caldasF1 * caldasF1;
          float caldasFresnel = caldasF2 * caldasF2;
          if (caldasFresnel > 0.002) {
            float caldasDryNightFade = mix(1.0 - caldasNightRelax * 0.85, 1.0, clamp(uWetness * 1.6, 0.0, 1.0));
            vec3 caldasSkyGlint = mix(vec3(0.28, 0.38, 0.50), vec3(0.68, 0.80, 0.94), uWetness);
            reflectedLight.indirectSpecular += caldasSkyGlint * caldasFresnel * (0.04 + uWetness * 0.42) * caldasDryNightFade;
          }
        `
            : ''
        }
      }
    `;

    shader.fragmentShader =
      fragUniforms +
      shader.fragmentShader.replace('#include <lights_fragment_end>', fragHook);
  };

  return mat;
}

/**
 * Advanced real-time photorealistic building shader (`onBeforeCompile` on MeshStandardMaterial):
 * - Single-pass **multi-bounce Global Illumination**:
 *   1. Sky hemisphere indirect irradiance on upward caps, cornices, and roofs.
 *   2. Sunlit **warm ground-bounce radiosity** on soffits, overhanging eaves, and lower walls.
 *   3. Subtle **sun-wrap canyon bounce** softening shadow terminators on facing facades.
 * - **Style-aware procedural micro-relief bump mapping** (`dFdx`/`dFdy` screen-space perturbation,
 *   distance-faded automatically so zero shimmering/aliasing occurs in the distance):
 *   colonial lime stucco, running-bond Colombian clay brick, modern architectural concrete panels,
 *   industrial ribbed cladding, and church ashlar stone.
 * - **Porous rain wetness response** (darkening + lowered roughness + damp sky Fresnel sheen).
 * - Zero extra draw calls, zero extra render passes, zero extra texture samplers!
 */
export function enhanceBuildingMaterial(
  mat: THREE.MeshStandardMaterial,
  opts: BuildingMaterialEnhancerOptions
): THREE.MeshStandardMaterial {
  const cavityAo = opts.cavityAo ?? 0.40;
  const vertexAoBoost = opts.vertexAoIndirectBoost ?? 0.52;
  const groundBounce = opts.groundBounceStrength ?? 0.34;
  const microBump = opts.microBumpStrength ?? 0.16;
  const useStyleAttr = opts.useStyleAttribute ?? false;
  const weathering = opts.weathering ?? true;
  const L = opts.lighting;

  const cacheKey = `caldas-bldg-gi-v3:${cavityAo.toFixed(2)}:${vertexAoBoost.toFixed(2)}:${groundBounce.toFixed(2)}:${microBump.toFixed(2)}:${useStyleAttr ? 1 : 0}:${weathering ? 1 : 0}`;
  mat.customProgramCacheKey = () => cacheKey;

  const needsProceduralHelpers = microBump > 0.001 || weathering;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCavityAo = { value: cavityAo };
    shader.uniforms.uVertexAoBoost = { value: vertexAoBoost };
    shader.uniforms.uGroundBounce = { value: groundBounce };
    shader.uniforms.uMicroBump = { value: microBump };
    shader.uniforms.uSunDir = L.uSunDir;
    shader.uniforms.uSunColor = L.uSunColor;
    shader.uniforms.uSkyTopColor = L.uSkyTopColor;
    shader.uniforms.uHorizonColor = L.uHorizonColor;
    shader.uniforms.uGroundBounceColor = L.uGroundBounceColor;
    shader.uniforms.uNightBlend = L.uNightBlend;
    shader.uniforms.uWetness = L.uWetness;
    shader.uniforms.uTwilight = L.uTwilight;

    const vertDecl =
      (useStyleAttr ? 'attribute vec2 aMatParams;\n' : '') +
      'varying vec3 vCaldasBldgWorldPos;\n' +
      'varying vec3 vCaldasBldgWorldNormal;\n' +
      'varying vec3 vCaldasSkyUpView;\n' +
      (useStyleAttr ? 'varying vec2 vCaldasMatParams;\n' : '');

    shader.vertexShader =
      vertDecl +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 cWorldPos = modelMatrix * vec4(transformed, 1.0);
        vCaldasBldgWorldPos = cWorldPos.xyz;
        vCaldasBldgWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        vCaldasSkyUpView = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        ${useStyleAttr ? 'vCaldasMatParams = aMatParams;' : ''}`
      );

    const proceduralHelpers = needsProceduralHelpers
      ? `
      float cHash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float cValueNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = cHash21(i);
        float b = cHash21(i + vec2(1.0, 0.0));
        float c = cHash21(i + vec2(0.0, 1.0));
        float d = cHash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      // Tangent-aligned planar wall coordinates (prevents stretching on angled buildings)
      vec2 cWallPlanar(vec3 wp, vec3 wn) {
        if (abs(wn.y) > 0.85) return wp.xz;
        float nLen = max(length(wn.xz), 1e-4);
        vec2 tXZ = vec2(-wn.z, wn.x) / nLen;
        return vec2(dot(wp.xz, tXZ), wp.y);
      }`
      : '';

    const archHeightHelper =
      microBump > 0.001
        ? `
      // Quad-coherent style-branched architectural heightfield (evaluates 1 style instead of 5)
      float cArchHeight(vec3 wp, vec3 wn, float styleId) {
        vec2 planar = cWallPlanar(wp, wn);
        if (styleId > 0.5 && styleId < 1.5) {
          float brickRow = floor(planar.y * 8.5);
          vec2 brickUv = vec2(planar.x * 3.4 + mod(brickRow, 2.0) * 0.5, planar.y * 8.5);
          vec2 bf = fract(brickUv);
          float bMortarX = smoothstep(0.0, 0.11, bf.x) * (1.0 - smoothstep(0.89, 1.0, bf.x));
          float bMortarY = smoothstep(0.0, 0.17, bf.y) * (1.0 - smoothstep(0.83, 1.0, bf.y));
          return bMortarX * bMortarY * (0.86 + 0.14 * cHash21(floor(brickUv)));
        }
        if (styleId >= 1.5 && styleId < 2.5) {
          vec2 modUv = fract(planar * vec2(0.38, 0.62));
          float modSeam = smoothstep(0.0, 0.032, modUv.x) * (1.0 - smoothstep(0.968, 1.0, modUv.x))
                        * smoothstep(0.0, 0.038, modUv.y) * (1.0 - smoothstep(0.962, 1.0, modUv.y));
          float stucco = cValueNoise(planar * 1.65);
          return modSeam * (0.94 + 0.06 * stucco);
        }
        if (styleId >= 2.5 && styleId < 3.5) {
          return (0.5 + 0.35 * sin(planar.x * 11.0)) * 0.72;
        }
        if (styleId >= 3.5) {
          float ashRow = floor(planar.y * 2.4);
          vec2 ashUv = vec2(planar.x * 1.35 + mod(ashRow, 2.0) * 0.5, planar.y * 2.4);
          vec2 af = fract(ashUv);
          float ashSeam = smoothstep(0.0, 0.055, af.x) * (1.0 - smoothstep(0.945, 1.0, af.x))
                        * smoothstep(0.0, 0.065, af.y) * (1.0 - smoothstep(0.935, 1.0, af.y));
          float stucco = cValueNoise(planar * 1.65);
          return ashSeam * (0.90 + 0.10 * stucco);
        }
        float stucco = cValueNoise(planar * 1.65) * 0.72 + cValueNoise(planar * 4.2) * 0.28;
        return stucco * 0.38;
      }`
        : '';

    const fragHeader = `
      varying vec3 vCaldasBldgWorldPos;
      varying vec3 vCaldasBldgWorldNormal;
      varying vec3 vCaldasSkyUpView;
      ${useStyleAttr ? 'varying vec2 vCaldasMatParams;' : ''}
      uniform float uCavityAo;
      uniform float uVertexAoBoost;
      uniform float uGroundBounce;
      uniform float uMicroBump;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundBounceColor;
      uniform float uNightBlend;
      uniform float uWetness;
      uniform float uTwilight;
      ${proceduralHelpers}
      ${archHeightHelper}
    `;

    let frag = shader.fragmentShader;

    // 1. Style-driven albedo nuance & subtle rain-streak weathering with squared-distance early-out
    if (weathering) {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 cWn = normalize(vCaldasBldgWorldNormal);
          float wetDark = 1.0 - uWetness * mix(0.14, 0.22, max(0.0, cWn.y));
          float cDistSqC = dot(vViewPosition, vViewPosition);
          if (cDistSqC < 7225.0) {
            ${useStyleAttr ? 'float cStyleId = vCaldasMatParams.x * 4.0; float cSeed = vCaldasMatParams.y;' : 'float cStyleId = 0.0; float cSeed = 0.35;'}
            float isWall = 1.0 - abs(cWn.y);
            vec2 cPlanar = cWallPlanar(vCaldasBldgWorldPos, cWn);
            float nearFadeC = smoothstep(85.0, 26.0, sqrt(cDistSqC));

            if (isWall > 0.05 && nearFadeC > 0.01) {
              if (cStyleId > 0.5 && cStyleId < 1.5) {
                float br = floor(cPlanar.y * 8.5);
                vec2 buv = vec2(cPlanar.x * 3.4 + mod(br, 2.0) * 0.5, cPlanar.y * 8.5);
                vec2 bf = fract(buv);
                float mortar = 1.0 - (smoothstep(0.0, 0.11, bf.x) * (1.0 - smoothstep(0.89, 1.0, bf.x))
                                    * smoothstep(0.0, 0.17, bf.y) * (1.0 - smoothstep(0.83, 1.0, bf.y)));
                float brickVar = 0.90 + 0.18 * cHash21(floor(buv) + cSeed * 17.0);
                vec3 mortarCol = vec3(0.58, 0.54, 0.49);
                vec3 brickAlbedo = mix(diffuseColor.rgb * brickVar, mortarCol, mortar * 0.42);
                diffuseColor.rgb = mix(diffuseColor.rgb, brickAlbedo, isWall * 0.68 * nearFadeC);
              } else if (cStyleId >= 1.5 && cStyleId < 2.5) {
                vec2 muv = fract(cPlanar * vec2(0.38, 0.62));
                float joint = 1.0 - (smoothstep(0.0, 0.025, muv.x) * (1.0 - smoothstep(0.975, 1.0, muv.x))
                                   * smoothstep(0.0, 0.032, muv.y) * (1.0 - smoothstep(0.968, 1.0, muv.y)));
                vec3 smoothTone = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(0.97, 0.99, 1.02), 0.14);
                diffuseColor.rgb = mix(diffuseColor.rgb, smoothTone * (1.0 - joint * 0.13), isWall * 0.52 * nearFadeC);
              } else if (cStyleId >= 3.5) {
                float ar = floor(cPlanar.y * 2.4);
                vec2 auv = vec2(cPlanar.x * 1.35 + mod(ar, 2.0) * 0.5, cPlanar.y * 2.4);
                vec2 af = fract(auv);
                float seam = 1.0 - (smoothstep(0.0, 0.045, af.x) * (1.0 - smoothstep(0.955, 1.0, af.x))
                                  * smoothstep(0.0, 0.055, af.y) * (1.0 - smoothstep(0.945, 1.0, af.y)));
                diffuseColor.rgb *= (1.0 - seam * 0.08 * isWall * nearFadeC);
              }
            }

            // Subtle vertical rain-streak weathering patina
            float streak = cValueNoise(vec2(cPlanar.x * 0.95 + cSeed * 23.0, cPlanar.y * 0.14));
            float patina = mix(1.0, 0.92 + 0.10 * streak, isWall * 0.45 * nearFadeC);
            diffuseColor.rgb *= patina * wetDark;
          } else {
            diffuseColor.rgb *= wetDark;
          }
        }`
      );
    }

    // 2. Wetness roughness response + style specular difference (modern/industrial only)
    if (useStyleAttr) {
      frag = frag.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        {
          float cStyleR = vCaldasMatParams.x * 4.0;
          if (cStyleR >= 1.5 && cStyleR < 3.5) {
            float styleSmooth = cStyleR < 2.5 ? 0.72 : 0.55;
            roughnessFactor = mix(roughnessFactor, max(0.36, roughnessFactor * 0.70), styleSmooth);
          }
          if (uWetness > 0.01) {
            roughnessFactor = mix(roughnessFactor, max(0.22, roughnessFactor * 0.48), uWetness * 0.80);
          }
        }`
      );
    } else {
      frag = frag.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uWetness > 0.01) {
          roughnessFactor = mix(roughnessFactor, max(0.22, roughnessFactor * 0.48), uWetness * 0.80);
        }`
      );
    }

    // 3. Distance-faded screen-space micro-bump perturbation (squared-distance early-out skips far pixels)
    if (microBump > 0.001) {
      frag = frag.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          float cDistSqB = dot(vViewPosition, vViewPosition);
          if (cDistSqB < 3025.0) {
            float bumpFade = smoothstep(55.0, 16.0, sqrt(cDistSqB));
            vec3 cWnB = normalize(vCaldasBldgWorldNormal);
            ${useStyleAttr ? 'float cStyleB = vCaldasMatParams.x * 4.0;' : 'float cStyleB = 0.0;'}
            float hC = cArchHeight(vCaldasBldgWorldPos, cWnB, cStyleB);
            float dHx = clamp(dFdx(hC), -0.18, 0.18);
            float dHy = clamp(dFdy(hC), -0.18, 0.18);
            vec3 dPx = dFdx(vViewPosition);
            vec3 dPy = dFdy(vViewPosition);
            vec3 r1 = cross(dPy, normal);
            vec3 r2 = cross(normal, dPx);
            float det = dot(dPx, r1);
            if (abs(det) > 1e-6) {
              vec3 surfGrad = sign(det) * (dHx * r1 + dHy * r2);
              float effStr = uMicroBump * bumpFade * (1.0 + uWetness * 0.12);
              normal = normalize(abs(det) * normal - surfGrad * effStr);
            }
          }
        }`
      );
    }

    // 4. Multi-bounce real-time Global Illumination (with night early-out & algebraic Fresnel)
    frag = frag.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      {
        float cNight = clamp(uNightBlend, 0.0, 1.0);
        float cDay = 1.0 - cNight;
        vec3 cWnG = normalize(vCaldasBldgWorldNormal);
        float skyUp = dot(normal, vCaldasSkyUpView) * 0.5 + 0.5;
        float worldUp = cWnG.y * 0.5 + 0.5;

        // Cavity + vertex AO attenuates indirect bounce while preserving crisp sunlit cornices/ledges
        float effCavity = uCavityAo * (1.0 - cNight * 0.62);
        float effVertBoost = uVertexAoBoost * (1.0 - cNight * 0.56);
        float skyAo = mix(1.0 - effCavity, 1.12, smoothstep(0.14, 0.92, skyUp));
        #ifdef USE_COLOR
          float vertLum = clamp(dot(vColor.rgb, vec3(0.299, 0.587, 0.114)), 0.14, 1.18);
          skyAo *= mix(1.0, clamp(vertLum, 0.42, 1.08), effVertBoost);
        #endif

        // Multi-bounce 1: Cool sky-hemisphere indirect fill on upper ledges & shadowed walls
        float skyFaceWeight = smoothstep(0.18, 1.0, worldUp);
        vec3 skyIrradiance = mix(uHorizonColor, uSkyTopColor, smoothstep(0.35, 1.0, skyUp));
        vec3 totalBounce = diffuseColor.rgb * skyIrradiance * (0.14 * skyFaceWeight + 0.055) * (0.35 + cDay * 0.65);

        if (cDay > 0.01) {
          vec3 cSunD = normalize(uSunDir);
          // Multi-bounce 2: Warm sunlit ground-bounce radiosity on undersides/soffits/eaves & lower walls
          float downFaceWeight = clamp(1.0 - worldUp * 1.45, 0.0, 1.0);
          float wallBounceWeight = (1.0 - abs(cWnG.y)) * (0.62 + 0.38 * smoothstep(0.0, 0.8, 1.0 - clamp(vCaldasBldgWorldPos.y * 0.06, 0.0, 1.0)));
          float sunElev = clamp(cSunD.y * 1.8 + 0.25, 0.0, 1.0);
          vec3 warmGroundBounce = mix(uGroundBounceColor, uSunColor * vec3(0.72, 0.56, 0.40), 0.38);
          totalBounce += diffuseColor.rgb * warmGroundBounce
            * (downFaceWeight * 0.62 + wallBounceWeight * 0.26)
            * uGroundBounce * sunElev * cDay;

          // Multi-bounce 3: Soft wrapped canyon sunlight bounce across adjacent facades
          float cNdotL = dot(cWnG, cSunD);
          float wrapNdotL = clamp((cNdotL + 0.48) / 1.48, 0.0, 1.0);
          float bounceShadowSide = (1.0 - clamp(cNdotL, 0.0, 1.0)) * wrapNdotL;
          totalBounce += diffuseColor.rgb * uSunColor * bounceShadowSide * (0.095 + uTwilight * 0.08) * cDay;
        }

        reflectedLight.directDiffuse *= 1.16;
        reflectedLight.indirectDiffuse =
          reflectedLight.indirectDiffuse * skyAo
          + totalBounce * clamp(skyAo + 0.20, 0.45, 1.12)
          + diffuseColor.rgb * vec3(0.010, 0.014, 0.026) * cNight;

        // Crisp grazing sky Fresnel sheen on damp walls / stone / modern panels (fast algebraic f^4)
        float cNdotV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float cF1 = 1.0 - cNdotV;
        float cF2 = cF1 * cF1;
        float cFresnel = cF2 * cF2;
        float dampGlint = (0.022 + uWetness * 0.22) * (1.0 - cNight * 0.58 * (1.0 - clamp(uWetness * 1.4, 0.0, 1.0)));
        reflectedLight.indirectSpecular *= mix(0.62, 1.12 - cNight * 0.40, skyUp);
        if (cFresnel > 0.002) {
          reflectedLight.indirectSpecular += skyIrradiance * cFresnel * dampGlint * (0.55 + cDay * 0.45);
        }
      }`
    );

    shader.fragmentShader = fragHeader + frag;
  };

  return mat;
}

/**
 * Photorealistic Window Shader (`onBeforeCompile` on MeshStandardMaterial):
 * - Separates glass panes from frames/sills cleanly (frames never glow or reflect like glass!).
 * - Adds **pseudo-parallax 3D interior room mapping** (back wall, ceiling, floor, curtain/blinds)
 *   so moving past buildings reveals genuine interior depth with zero extra geometry.
 * - Adds **analytical Schlick Fresnel reflection** of the live sky dome, sun specular glint,
 *   and valley horizon.
 * - Adds **deterministic per-window warm/cool room illumination** at dusk & night.
 */
export function enhanceBuildingWindowMaterial(
  mat: THREE.MeshStandardMaterial,
  lighting: BuildingLightingUniforms
): THREE.MeshStandardMaterial {
  mat.customProgramCacheKey = () => 'caldas-window-parallax-v3';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = lighting.uSunDir;
    shader.uniforms.uSunColor = lighting.uSunColor;
    shader.uniforms.uSkyTopColor = lighting.uSkyTopColor;
    shader.uniforms.uHorizonColor = lighting.uHorizonColor;
    shader.uniforms.uNightBlend = lighting.uNightBlend;
    shader.uniforms.uTwilight = lighting.uTwilight;
    shader.uniforms.uWetness = lighting.uWetness;

    shader.vertexShader =
      'varying vec3 vWinWorldPos;\n' +
      'varying vec3 vWinWorldNorm;\n' +
      'varying vec2 vWinUv;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 wPos = modelMatrix * vec4(transformed, 1.0);
        vWinWorldPos = wPos.xyz;
        vWinWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
        vWinUv = uv;`
      );

    const fragHeader = `
      varying vec3 vWinWorldPos;
      varying vec3 vWinWorldNorm;
      varying vec2 vWinUv;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyTopColor;
      uniform vec3 uHorizonColor;
      uniform float uNightBlend;
      uniform float uTwilight;
      uniform float uWetness;

      float wHash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
    `;

    const frag = shader.fragmentShader
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Clear default global emissive so window frames/stone surrounds NEVER glow
        totalEmissiveRadiance = vec3(0.0);`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          // 2 window bays per texture repeat
          vec2 bayUv = vec2(vWinUv.x * 2.0, vWinUv.y);
          vec2 fUv = fract(bayUv);

          // Exact match to textures3d.ts windowMap glass pane bounds
          float inPaneX = smoothstep(0.145, 0.165, fUv.x) * (1.0 - smoothstep(0.835, 0.855, fUv.x));
          float inPaneY = smoothstep(0.115, 0.135, fUv.y) * (1.0 - smoothstep(0.865, 0.885, fUv.y));
          // Mullion bar mask
          float mullionV = 1.0 - smoothstep(0.015, 0.032, abs(fUv.x - 0.50));
          float mullionH1 = 1.0 - smoothstep(0.016, 0.034, abs(fUv.y - 0.72));
          float mullionH2 = 1.0 - smoothstep(0.014, 0.028, abs(fUv.y - 0.25));
          float mullionMask = clamp(mullionV + mullionH1 + mullionH2, 0.0, 1.0);
          float glassMask = clamp(inPaneX * inPaneY * (1.0 - mullionMask * 0.88), 0.0, 1.0);

          vec3 litFrame = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular * 0.15;

          // Early-skip matte frames (~35-40% of window pixels) to eliminate interior/Fresnel/specular ALU
          if (glassMask > 0.01) {
            vec2 bayCell = floor(bayUv);
            vec3 wn = normalize(vWinWorldNorm);
            vec3 V = normalize(cameraPosition - vWinWorldPos);
            float NdotV = clamp(dot(wn, V), 0.0, 1.0);

            // Deterministic per-window identity evenly distributed across every floor & facade
            vec2 winId = floor(vec2(vWinWorldPos.x * 0.62 - vWinWorldPos.z * 0.58, vWinWorldPos.y * 0.34)) + bayCell * vec2(3.1, 7.3);
            float rSeed = wHash21(winId);
            float rBlinds = wHash21(winId + 29.3);

            // Build tangent basis along the window plane for pseudo-parallax interior mapping
            vec3 tangent = normalize(cross(vec3(0.0, 1.0, 0.0), wn) + vec3(1e-4, 0.0, 0.0));
            vec2 localP = (fUv - vec2(0.5)) * 1.45;
            vec2 viewTan = vec2(dot(-V, tangent), -V.y);
            vec2 roomUv = localP + viewTan * 0.62;

            // Back wall / ceiling / floor shading inside fake 3D room
            float backWall = smoothstep(0.85, 0.32, max(abs(roomUv.x), abs(roomUv.y)));
            float blinds = 0.0;
            if (rBlinds > 0.42) {
              float blindsHeight = mix(0.28, 0.78, rBlinds);
              blinds = smoothstep(blindsHeight - 0.04, blindsHeight + 0.03, fUv.y)
                     * (0.76 + 0.24 * sin(fUv.x * 40.0)) * 0.44;
            }

            // Night / dusk emissive room glow (early-out during day or unlit windows)
            vec3 roomGlow = vec3(0.0);
            float nightOn = smoothstep(0.16, 0.82, uNightBlend + uTwilight * 0.65);
            if (nightOn > 0.01 && rSeed >= 0.50) {
              float rWarmth = wHash21(winId + 13.7);
              float ceilingLit = smoothstep(-0.18, 0.65, roomUv.y);
              vec3 roomLightCol = rWarmth > 0.86
                ? vec3(0.48, 0.70, 1.0)
                : mix(vec3(1.0, 0.72, 0.34), vec3(1.0, 0.88, 0.66), rWarmth * 0.9);
              float interiorShape = 0.40 + 0.46 * backWall + 0.24 * ceilingLit;
              roomGlow = roomLightCol * interiorShape * (1.0 - blinds * 0.58) * nightOn * 0.92;
            }

            // Fast algebraic Schlick Fresnel (f^4) & reflection of live sky dome
            float f1 = 1.0 - NdotV;
            float f2 = f1 * f1;
            float fresnel = 0.12 + 0.88 * (f2 * f2);
            vec3 R = reflect(-V, wn);
            float rY = clamp(R.y, -0.35, 1.0);
            vec3 reflSky = mix(
              vec3(0.08, 0.11, 0.13) * (0.35 + 0.65 * (1.0 - uNightBlend)),
              mix(uHorizonColor * 0.96, uSkyTopColor * 1.18, smoothstep(-0.05, 0.68, max(rY, 0.0))),
              smoothstep(-0.20, 0.12, rY)
            );
            vec3 reflCol = reflSky * (0.90 + uTwilight * 0.35);
            if (uNightBlend < 0.98) {
              float sDot = max(dot(R, normalize(uSunDir)), 0.0);
              if (sDot > 0.72) {
                float s2 = sDot * sDot;
                float s4 = s2 * s2;
                float s8 = s4 * s4;
                float s16 = s8 * s8;
                float s32 = s16 * s16;
                float s64 = s32 * s32;
                reflCol += uSunColor * s64 * (1.0 - uNightBlend) * (1.0 - uWetness * 0.60) * 1.65;
              }
            }

            vec3 darkRoom = mix(vec3(0.02, 0.04, 0.075), vec3(0.09, 0.12, 0.15), backWall * 0.40 + blinds * 0.55);
            vec3 finalGlass = mix(darkRoom + roomGlow * 0.52, reflCol, fresnel * (0.56 + (1.0 - uNightBlend) * 0.30)) + roomGlow * 0.52;

            reflectedLight.directDiffuse = mix(litFrame, vec3(0.0), glassMask);
            reflectedLight.indirectDiffuse = vec3(0.0);
            reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular * 0.22, finalGlass, glassMask);
          } else {
            reflectedLight.directDiffuse = litFrame;
            reflectedLight.indirectDiffuse = vec3(0.0);
            reflectedLight.indirectSpecular *= 0.22;
          }
        }`
      );

    shader.fragmentShader = fragHeader + frag;
  };

  return mat;
}

/**
 * Lightweight procedural facade window + zócalo + night-illumination shader for
 * LOD1 (`MeshLambertMaterial`) and LOD2 (`MeshBasicMaterial`) building chunks.
 * - ZERO extra triangles, ZERO extra draw calls, ZERO Z-fighting.
 * - Matches LOD0 window bay rhythm (1.5m bays, 3.0m floors, capped below roofline)
 *   and deterministic night glow hash so LOD transitions never pop out windows.
 * - Anti-aliased smoothly with distance to prevent harsh pixel-art shimmer at 0.5x res.
 */
export function enhanceBuildingLodMaterial<T extends THREE.MeshLambertMaterial | THREE.MeshBasicMaterial>(
  mat: T,
  lighting: BuildingLightingUniforms,
  opts: { isUnlit: boolean }
): T {
  const cacheKey = `caldas-bldg-lod-win-v2:${opts.isUnlit ? 'basic' : 'lambert'}`;
  mat.customProgramCacheKey = () => cacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHorizonColor = lighting.uHorizonColor;
    shader.uniforms.uSkyTopColor = lighting.uSkyTopColor;
    shader.uniforms.uNightBlend = lighting.uNightBlend;
    shader.uniforms.uTwilight = lighting.uTwilight;

    shader.vertexShader =
      'attribute vec3 aLodWin;\n' +
      'varying vec3 vLodWin;\n' +
      'varying vec3 vLodWorldPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLodWin = aLodWin;
        vLodWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    const fragHeader = `
      varying vec3 vLodWin;
      varying vec3 vLodWorldPos;
      uniform vec3 uHorizonColor;
      uniform vec3 uSkyTopColor;
      uniform float uNightBlend;
      uniform float uTwilight;

      float lodWinHash(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
    `;

    const isUnlitFlag = opts.isUnlit ? '1.0' : '0.0';
    const frag = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
        if (vLodWin.z > 0.0) {
          float lodV = vLodWin.y;
          float lodMaxV = vLodWin.z;
          float cNight = clamp(uNightBlend, 0.0, 1.0);
          float cDay = 1.0 - cNight;

          // Subtle grounded ground-floor zócalo band (matches LOD0 1.55m base plinth)
          float zocMask = 1.0 - smoothstep(0.42, 0.56, lodV);
          outgoingLight = mix(outgoingLight, outgoingLight * 0.68, zocMask * 0.65);

          // Crisp horizontal floor slab line for subtle architectural depth
          float floorFrac = fract(lodV);
          float slabLine = (1.0 - smoothstep(0.0, 0.07, floorFrac)) * step(0.85, lodV) * step(lodV, lodMaxV);
          outgoingLight *= (1.0 - slabLine * 0.10);

          // Compute exact LOD0-aligned window pane bounds inside each (1.5m x 3.0m) bay
          float bayFrac = fract(vLodWin.x);
          float floorIdx = floor(lodV);
          bool isGroundFloor = floorIdx < 0.5;
          float wy0 = isGroundFloor ? 0.38 : 0.04;
          float wy1 = isGroundFloor ? 0.90 : 0.52;

          // Gentle distance softening so tiny distant panes read cleanly in 0.5x pixel-retro output
          float camDist = length(cameraPosition - vLodWorldPos);
          float edgeSoft = clamp(0.05 + camDist * 0.00028, 0.05, 0.22);

          // Keep a narrow stone corner margin (horizontal pad ~ 0.15 bay) and roofline margin
          float inFloorRange = step(0.36, lodV) * step(lodV, lodMaxV);
          float paneX = smoothstep(0.16 - edgeSoft, 0.16 + edgeSoft, bayFrac)
                      * (1.0 - smoothstep(0.84 - edgeSoft, 0.84 + edgeSoft, bayFrac));
          float paneY = smoothstep(wy0 - edgeSoft, wy0 + edgeSoft, floorFrac)
                      * (1.0 - smoothstep(wy1 - edgeSoft, wy1 + edgeSoft, floorFrac));
          float glassMask = paneX * paneY * inFloorRange;

          // Subtle sunlit bottom stone sill below each window pane on mid-range LOD1
          float sillLine = paneX
            * smoothstep(wy0 - 0.09, wy0 - 0.03, floorFrac)
            * (1.0 - smoothstep(wy0 - 0.02, wy0 + 0.02, floorFrac))
            * inFloorRange
            * (1.0 - smoothstep(180.0, 420.0, camDist));
          if (sillLine > 0.01) {
            outgoingLight = mix(outgoingLight, outgoingLight * 1.18 + vec3(0.04), sillLine * 0.52 * (0.4 + cDay * 0.6));
          }

          if (glassMask > 0.01) {
            // Neutral dark charcoal-slate daytime glass (avoids cool baby-blue wash from high altitude)
            vec3 skyTint = mix(uHorizonColor * 0.45, uSkyTopColor * 0.35, 0.25);
            vec3 dayGlass = mix(vec3(0.032, 0.036, 0.044), skyTint * 0.28, 0.26);
            // Slightly deeper contrast on unlit LOD2 so windows stay crisp from 250-550m
            vec3 nightDarkGlass = vec3(0.012, 0.020, 0.038);
            vec3 glassBase = mix(dayGlass, nightDarkGlass, cNight) * mix(1.0, 0.92, ${isUnlitFlag});

            // Deterministic per-window warm/cool illumination matching LOD0 at dusk & night
            vec3 roomGlow = vec3(0.0);
            float nightOn = smoothstep(0.16, 0.82, uNightBlend + uTwilight * 0.65);
            if (nightOn > 0.01) {
              vec2 bayCell = vec2(floor(vLodWin.x), floorIdx);
              vec2 winId = floor(vec2(vLodWorldPos.x * 0.62 - vLodWorldPos.z * 0.58, vLodWorldPos.y * 0.34))
                         + bayCell * vec2(3.1, 7.3);
              float rSeed = lodWinHash(winId);
              if (rSeed >= 0.48) {
                float rWarmth = lodWinHash(winId + 13.7);
                vec3 litCol = rWarmth > 0.86
                  ? vec3(0.48, 0.72, 1.0)
                  : mix(vec3(1.0, 0.72, 0.34), vec3(1.0, 0.88, 0.66), rWarmth * 0.9);
                roomGlow = litCol * nightOn * mix(0.82, 0.74, ${isUnlitFlag});
              }
            }

            // Attenuate window contrast softly at extreme distances so pixel blocks don't strobe
            float distFade = 1.0 - smoothstep(420.0, 1080.0, camDist) * 0.38;
            outgoingLight = mix(outgoingLight, glassBase + roomGlow, glassMask * distFade * (0.86 + nightOn * 0.14));
          }
        }
      }
      #include <opaque_fragment>`
    );

    shader.fragmentShader = fragHeader + frag;
  };

  return mat;
}

