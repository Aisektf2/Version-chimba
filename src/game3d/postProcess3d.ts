import * as THREE from 'three';
import {
  computePs1PixelBlockSize,
  getTaaJitterPixels,
  shouldUsePostProcessPipeline,
  type GraphicsSettings,
} from '../game/graphicsSettings';

export interface PostProcessAtmosphere {
  nightAmount: number;
  twilight01: number;
  rainAmount: number;
}

export interface PostProcessPipeline {
  render: (
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    settings: GraphicsSettings,
    viewportW: number,
    viewportH: number,
    baseDpr: number,
    atmosphere?: PostProcessAtmosphere
  ) => {
    renderWidth: number;
    renderHeight: number;
    outputWidth: number;
    outputHeight: number;
    drawCalls: number;
    triangles: number;
  };
  resetHistory: () => void;
  dispose: () => void;
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Real Temporal Anti-Aliasing with optional DepthTexture world-space reprojection
// and 3x3 YCoCg neighborhood variance clamping to eliminate ghosting on moving objects.
const TAA_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tCurrent;
  uniform sampler2D tHistory;
  uniform sampler2D tDepth;
  uniform vec2 uTexelSize;
  uniform mat4 uInvCurViewProj;
  uniform mat4 uPrevViewProj;
  uniform float uHasHistory;
  uniform float uHasDepth;
  uniform float uBlendFactor;

  vec3 rgbToYCoCg(vec3 c) {
    float co = c.r - c.b;
    float t  = c.b + co * 0.5;
    float cg = c.g - t;
    float y  = t + cg * 0.5;
    return vec3(y, co, cg);
  }

  vec3 yCoCgToRgb(vec3 ycc) {
    float t = ycc.x - ycc.z * 0.5;
    float g = ycc.z + t;
    float b = t - ycc.y * 0.5;
    float r = b + ycc.y;
    return max(vec3(r, g, b), vec3(0.0));
  }

  vec2 reprojectUv(vec2 uv) {
    if (uHasDepth < 0.5) return uv;
    float depth = texture2D(tDepth, uv).r;
    if (depth >= 0.9999) return uv;
    vec4 clipPos = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec4 worldPos = uInvCurViewProj * clipPos;
    worldPos /= max(worldPos.w, 1e-5);
    vec4 prevClip = uPrevViewProj * worldPos;
    if (prevClip.w <= 1e-5) return vec2(-1.0);
    vec2 prevNdc = prevClip.xy / prevClip.w;
    return prevNdc * 0.5 + 0.5;
  }

  void main() {
    vec3 curRgb = texture2D(tCurrent, vUv).rgb;
    if (uHasHistory < 0.5) {
      gl_FragColor = vec4(curRgb, 1.0);
      return;
    }

    vec2 prevUv = reprojectUv(vUv);
    if (prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0) {
      gl_FragColor = vec4(curRgb, 1.0);
      return;
    }

    // 3x3 neighborhood statistics in YCoCg space for variance clamping (removes ghosting!)
    vec3 m1 = vec3(0.0);
    vec3 m2 = vec3(0.0);
    vec3 nMin = vec3(1e5);
    vec3 nMax = vec3(-1e5);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec3 s = texture2D(tCurrent, clamp(vUv + vec2(float(x), float(y)) * uTexelSize, 0.0, 1.0)).rgb;
        vec3 sy = rgbToYCoCg(s);
        m1 += sy;
        m2 += sy * sy;
        nMin = min(nMin, sy);
        nMax = max(nMax, sy);
      }
    }
    vec3 mu = m1 / 9.0;
    vec3 sigma = sqrt(max(m2 / 9.0 - mu * mu, vec3(0.0)));
    float gamma = 1.25;
    vec3 boxMin = max(nMin, mu - sigma * gamma);
    vec3 boxMax = min(nMax, mu + sigma * gamma);

    vec3 histRgb = texture2D(tHistory, prevUv).rgb;
    vec3 histYcc = clamp(rgbToYCoCg(histRgb), boxMin, boxMax);
    vec3 clampedHist = yCoCgToRgb(histYcc);

    // Slightly lower history weight during fast camera pans / motion
    float motionPx = length((prevUv - vUv) / max(uTexelSize, vec2(1e-5)));
    float adaptiveWeight = mix(uBlendFactor, 0.30, smoothstep(0.5, 4.0, motionPx));
    vec3 outRgb = mix(clampedHist, curRgb, adaptiveWeight);
    gl_FragColor = vec4(max(outRgb, vec3(0.0)), 1.0);
  }
`;

// Lightweight bright-pass prefilter for retro bloom halos on streetlamps, headlights, sirens, and sun glints
const BLOOM_PREFILTER_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tColor;
  uniform vec2 uTexelSize;
  uniform float uThreshold;
  uniform float uSoftKnee;

  void main() {
    // 4-tap box downsample reduces shimmer on 50% internal resolution buffers
    vec3 c = texture2D(tColor, vUv + vec2(-0.5, -0.5) * uTexelSize).rgb
           + texture2D(tColor, vUv + vec2( 0.5, -0.5) * uTexelSize).rgb
           + texture2D(tColor, vUv + vec2(-0.5,  0.5) * uTexelSize).rgb
           + texture2D(tColor, vUv + vec2( 0.5,  0.5) * uTexelSize).rgb;
    c *= 0.25;
    c = max(c, vec3(0.0));
    float peak = max(c.r, max(c.g, c.b));
    float knee = max(uSoftKnee, 1e-4);
    float soft = clamp(peak - uThreshold + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee);
    float contrib = max(soft, peak - uThreshold) / max(peak, 1e-4);
    gl_FragColor = vec4(c * max(contrib, 0.0), 1.0);
  }
`;

// Separable 5-tap Gaussian blur (called H then V on half-res bloom targets)
const BLOOM_BLUR_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tInput;
  uniform vec2 uDirection;

  void main() {
    vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
    sum += texture2D(tInput, vUv + uDirection * 1.384615).rgb * 0.316216;
    sum += texture2D(tInput, vUv - uDirection * 1.384615).rgb * 0.316216;
    sum += texture2D(tInput, vUv + uDirection * 3.230769).rgb * 0.070270;
    sum += texture2D(tInput, vUv - uDirection * 3.230769).rgb * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// Combined Output Pass:
// - Smart Edge-Adaptive Spatial Upscaler (FSR 1.0 EASU-inspired 12-tap directional filter)
// - Optional FXAA luminance edge smoothing
// - Contrast Adaptive Sharpening (AMD CAS / RCAS inspired)
// - Retro Bloom Halo + ACES Filmic Tone Mapping + Linear-to-sRGB encoding
// - Time-of-day cinematic color grading + soft edge vignette + optional PS1 4x4 Bayer dithering
const OUTPUT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tColor;
  uniform sampler2D tBloom;
  uniform vec2 uInputSize;
  uniform vec2 uInputTexel;
  uniform vec2 uOutputSize;
  uniform int uUpscalerMode;   // 0 = off/bilinear, 1 = cas, 2 = fsr
  uniform int uUseFxaa;        // 0 = off, 1 = on
  uniform float uSharpness;    // 0..1
  uniform float uExposure;
  uniform float uBloomStrength;
  uniform float uNightAmount;
  uniform float uTwilight;
  uniform float uRainAmount;
  uniform float uPs1Pixelation; // 0..1
  uniform float uPs1BlockPx;    // 1..8 output pixels per virtual retro pixel

  float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  vec3 sampleFxaa(vec2 uv) {
    vec3 rgbM  = texture2D(tColor, uv).rgb;
    vec3 rgbNW = texture2D(tColor, uv + vec2(-1.0, -1.0) * uInputTexel).rgb;
    vec3 rgbNE = texture2D(tColor, uv + vec2( 1.0, -1.0) * uInputTexel).rgb;
    vec3 rgbSW = texture2D(tColor, uv + vec2(-1.0,  1.0) * uInputTexel).rgb;
    vec3 rgbSE = texture2D(tColor, uv + vec2( 1.0,  1.0) * uInputTexel).rgb;

    float lM  = luma(rgbM);
    float lNW = luma(rgbNW);
    float lNE = luma(rgbNE);
    float lSW = luma(rgbSW);
    float lSE = luma(rgbSE);
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    float lRange = lMax - lMin;
    if (lRange < max(0.0312, lMax * 0.125)) return rgbM;

    vec2 dir;
    dir.x = -((lNW + lNE) - (lSW + lSE));
    dir.y =  ((lNW + lSW) - (lNE + lSE));
    float dirReduce = max((lNW + lNE + lSW + lSE) * 0.25 * 0.125, 1.0 / 128.0);
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, vec2(-6.0), vec2(6.0)) * uInputTexel;

    vec3 rgbA = 0.5 * (
      texture2D(tColor, uv + dir * (1.0 / 3.0 - 0.5)).rgb +
      texture2D(tColor, uv + dir * (2.0 / 3.0 - 0.5)).rgb
    );
    vec3 rgbB = rgbA * 0.5 + 0.25 * (
      texture2D(tColor, uv + dir * -0.5).rgb +
      texture2D(tColor, uv + dir *  0.5).rgb
    );
    float lB = luma(rgbB);
    return (lB < lMin || lB > lMax) ? rgbA : rgbB;
  }

  // FSR 1.0 EASU-inspired directional edge-adaptive upscaler
  vec3 sampleFsrEasu(vec2 uv) {
    vec2 pos = uv * uInputSize - 0.5;
    vec2 fp = fract(pos);
    vec2 baseUv = (floor(pos) + 0.5) * uInputTexel;

    vec3 b = texture2D(tColor, baseUv + vec2( 0.0, -1.0) * uInputTexel).rgb;
    vec3 d = texture2D(tColor, baseUv + vec2(-1.0,  0.0) * uInputTexel).rgb;
    vec3 e = texture2D(tColor, baseUv).rgb;
    vec3 f = texture2D(tColor, baseUv + vec2( 1.0,  0.0) * uInputTexel).rgb;
    vec3 h = texture2D(tColor, baseUv + vec2( 0.0,  1.0) * uInputTexel).rgb;

    vec3 c = texture2D(tColor, baseUv + vec2( 1.0, -1.0) * uInputTexel).rgb;
    vec3 g = texture2D(tColor, baseUv + vec2(-1.0,  1.0) * uInputTexel).rgb;
    vec3 i = texture2D(tColor, baseUv + vec2( 1.0,  1.0) * uInputTexel).rgb;
    vec3 a = texture2D(tColor, baseUv + vec2(-1.0, -1.0) * uInputTexel).rgb;

    float lb = luma(b), ld = luma(d), le = luma(e), lf = luma(f), lh = luma(h);
    // Estimate local edge direction & strength to steer kernel cleanly along edges
    float gx = (lf - ld);
    float gy = (lh - lb);
    float lenG = max(length(vec2(gx, gy)), 1e-4);
    vec2 edgeDir = vec2(-gy, gx) / lenG;
    float edgeStrength = clamp(lenG * 4.0, 0.0, 1.0);

    // Bilinear + Catmull-like negative-lobe edge reconstruction
    vec3 bilinear = texture2D(tColor, uv).rgb;
    vec2 off = (fp - 0.5);
    float along = dot(off, edgeDir);
    vec3 edgeTap1 = texture2D(tColor, uv + edgeDir * uInputTexel * 0.65).rgb;
    vec3 edgeTap2 = texture2D(tColor, uv - edgeDir * uInputTexel * 0.65).rgb;
    vec3 dirSmooth = mix(bilinear, (bilinear * 2.0 + edgeTap1 + edgeTap2) * 0.25, edgeStrength * 0.45);

    // Clamp against local 3x3 bounds so reconstruction never rings or overshoots
    vec3 mn = min(min(min(b, d), min(e, f)), h);
    vec3 mx = max(max(max(b, d), max(e, f)), h);
    vec3 cornerMn = min(min(a, c), min(g, i));
    vec3 cornerMx = max(max(a, c), max(g, i));
    mn = mix(mn, min(mn, cornerMn), 0.35);
    mx = mix(mx, max(mx, cornerMx), 0.35);

    // Mild unsharp lobe for crisp upscaling before final RCAS
    vec3 blur = (b + d + f + h) * 0.25;
    vec3 sharp = dirSmooth + (e - blur) * (0.28 + 0.18 * edgeStrength);
    return clamp(sharp, mn, mx);
  }

  // AMD CAS / RCAS-inspired contrast-adaptive sharpening
  vec3 applyCasSharpen(vec3 center, vec2 uv, float strength) {
    if (strength <= 0.001) return center;
    vec3 n = texture2D(tColor, uv + vec2( 0.0, -1.0) * uInputTexel).rgb;
    vec3 s = texture2D(tColor, uv + vec2( 0.0,  1.0) * uInputTexel).rgb;
    vec3 w = texture2D(tColor, uv + vec2(-1.0,  0.0) * uInputTexel).rgb;
    vec3 e = texture2D(tColor, uv + vec2( 1.0,  0.0) * uInputTexel).rgb;

    vec3 mn = min(min(min(n, s), min(w, e)), center);
    vec3 mx = max(max(max(n, s), max(w, e)), center);
    // Adaptive peak limiter avoids amplifying flat-sky noise or haloing bright outlines
    vec3 amp = clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0);
    amp = sqrt(amp);
    float peak = -mix(0.0, 0.24, strength);
    vec3 weight = amp * peak;
    vec3 outRgb = (center + (n + s + w + e) * weight) / max(1.0 + 4.0 * weight, vec3(1e-4));
    return clamp(outRgb, vec3(0.0), max(mx, vec3(1.0)));
  }

  // ACESFilmicToneMapping fit (prefixed to avoid colliding with Three.js built-in chunk)
  vec3 caldasRrtAndOdtFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }

  vec3 caldasAcesToneMap(vec3 color) {
    mat3 ACESInputMat = mat3(
      0.59719, 0.07600, 0.02840,
      0.35458, 0.90834, 0.13383,
      0.04823, 0.01566, 0.83777
    );
    mat3 ACESOutputMat = mat3(
       1.60475, -0.10208, -0.00327,
      -0.53108,  1.10813, -0.07276,
      -0.07367, -0.00605,  1.07602
    );
    color *= uExposure / 0.6;
    color = ACESInputMat * color;
    color = caldasRrtAndOdtFit(color);
    color = ACESOutputMat * color;
    return clamp(color, 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    vec3 lo = c * 12.92;
    vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(vec3(0.0031308), c));
  }

  // WebGL1-compatible 4x4 Bayer ordered dithering matrix (returns -0.5..+0.5)
  float bayer4x4(vec2 cellPos) {
    vec2 p = mod(floor(cellPos), 4.0);
    float x0 = mod(p.x, 2.0);
    float y0 = mod(p.y, 2.0);
    float x1 = floor(p.x * 0.5);
    float y1 = floor(p.y * 0.5);
    float fine = abs(x0 - y0) * 8.0 + y0 * 4.0;
    float coarse = abs(x1 - y1) * 2.0 + y1 * 1.0;
    return (fine + coarse + 0.5) / 16.0 - 0.5;
  }

  // Subtle time-of-day cinematic color grading + soft edge vignette (near-zero GPU cost)
  vec3 applyCinematicGradeAndVignette(vec3 srgbColor, vec2 uv) {
    float l = luma(srgbColor);
    // Lift shadows/highlights gently based on sun/weather mood
    vec3 shadowTint = mix(vec3(0.985, 0.995, 1.020), vec3(0.92, 0.96, 1.08), uNightAmount);
    shadowTint = mix(shadowTint, vec3(0.96, 0.92, 1.02), uTwilight * 0.55);
    vec3 highlightTint = mix(vec3(1.015, 1.005, 0.985), vec3(1.06, 0.94, 0.84), uTwilight * 0.75);
    highlightTint = mix(highlightTint, vec3(0.95, 0.98, 1.03), uRainAmount * 0.45);

    vec3 graded = srgbColor * mix(shadowTint, highlightTint, smoothstep(0.18, 0.82, l));
    // Gentle S-curve contrast without crushing dark night streets
    float contrastAmt = mix(0.08, 0.04, uNightAmount);
    graded = mix(graded, graded * graded * (3.0 - 2.0 * graded), contrastAmt);

    // Subtle saturation tuning (slightly richer at sunset, cooler/muted in rain)
    float sat = 1.05 + uTwilight * 0.07 - uRainAmount * 0.10 - uNightAmount * 0.04;
    float gl = luma(graded);
    graded = mix(vec3(gl), graded, sat);

    // Soft radial vignette framing the city cleanly
    vec2 vigUv = (uv - 0.5) * vec2(1.08, 1.0);
    float vigDist = dot(vigUv, vigUv);
    float vigStrength = 0.22 + uNightAmount * 0.14 + uRainAmount * 0.08;
    float vig = 1.0 - smoothstep(0.24, 0.96, vigDist) * vigStrength;
    return clamp(graded * vig, 0.0, 1.0);
  }

  void main() {
    vec3 color;
    if (uPs1Pixelation > 0.001) {
      vec2 outputPx = vUv * uOutputSize;
      vec2 cell = floor(outputPx / uPs1BlockPx);
      vec2 snappedUv = clamp((cell * uPs1BlockPx + uPs1BlockPx * 0.5) / uOutputSize, vec2(0.0), vec2(1.0));
      color = texture2D(tColor, snappedUv).rgb;
      vec3 bloom = texture2D(tBloom, snappedUv).rgb;
      color = max(color, vec3(0.0)) + bloom * uBloomStrength;
      color = caldasAcesToneMap(color);
      color = linearToSrgb(color);
      color = applyCinematicGradeAndVignette(color, vUv);

      // Authentic PS1 ordered 4x4 Bayer dithering + RGB555-style color quantization
      float ditherAmt = smoothstep(0.0, 0.35, uPs1Pixelation);
      float levels = 31.0;
      float dither = bayer4x4(cell) * (1.0 / levels) * (0.65 + 0.55 * uPs1Pixelation);
      vec3 quantized = floor(clamp(color + dither, 0.0, 1.0) * levels + 0.5) / levels;
      color = mix(color, quantized, ditherAmt);
      gl_FragColor = vec4(color, 1.0);
      return;
    }

    if (uUpscalerMode == 2) {
      color = sampleFsrEasu(vUv);
      if (uUseFxaa == 1) {
        color = mix(color, sampleFxaa(vUv), 0.45);
      }
    } else if (uUseFxaa == 1) {
      color = sampleFxaa(vUv);
    } else {
      color = texture2D(tColor, vUv).rgb;
    }

    if (uUpscalerMode == 1 || uUpscalerMode == 2 || uSharpness > 0.01) {
      float sharpAmt = uUpscalerMode == 2 ? max(uSharpness, 0.28) : uSharpness;
      color = applyCasSharpen(color, vUv, sharpAmt);
    }

    vec3 bloom = texture2D(tBloom, vUv).rgb;
    color = max(color, vec3(0.0)) + bloom * uBloomStrength;
    color = caldasAcesToneMap(color);
    color = linearToSrgb(color);
    color = applyCinematicGradeAndVignette(color, vUv);
    gl_FragColor = vec4(color, 1.0);
  }
`;

export function createPostProcessPipeline(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean
): PostProcessPipeline {
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const supportsHalfFloat = isWebGL2 && !isSoftwareGl;
  const bloomRtType = THREE.UnsignedByteType;

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.BufferGeometry();
  // Fullscreen oversized triangle (faster & avoids diagonal seam)
  quadGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)
  );
  quadGeo.setAttribute(
    'uv',
    new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2)
  );

  const taaMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: TAA_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tCurrent: { value: null },
      tHistory: { value: null },
      tDepth: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uInvCurViewProj: { value: new THREE.Matrix4() },
      uPrevViewProj: { value: new THREE.Matrix4() },
      uHasHistory: { value: 0 },
      uHasDepth: { value: 0 },
      uBlendFactor: { value: 0.14 },
    },
  });

  const bloomPrefilterMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_PREFILTER_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tColor: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 320, 1 / 180) },
      uThreshold: { value: 0.78 },
      uSoftKnee: { value: 0.24 },
    },
  });

  const bloomBlurMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tInput: { value: null },
      uDirection: { value: new THREE.Vector2(1 / 320, 0) },
    },
  });

  const outputMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: OUTPUT_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tColor: { value: null },
      tBloom: { value: null },
      uInputSize: { value: new THREE.Vector2(1280, 720) },
      uInputTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uOutputSize: { value: new THREE.Vector2(1280, 720) },
      uUpscalerMode: { value: 0 },
      uUseFxaa: { value: 0 },
      uSharpness: { value: 0.45 },
      uExposure: { value: 1.08 },
      uBloomStrength: { value: 0.28 },
      uNightAmount: { value: 0 },
      uTwilight: { value: 0 },
      uRainAmount: { value: 0 },
      uPs1Pixelation: { value: 0 },
      uPs1BlockPx: { value: 1 },
    },
  });

  const quadMesh = new THREE.Mesh(quadGeo, outputMat);
  quadMesh.frustumCulled = false;
  quadScene.add(quadMesh);

  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let historyA: THREE.WebGLRenderTarget | null = null;
  let historyB: THREE.WebGLRenderTarget | null = null;
  let bloomA: THREE.WebGLRenderTarget | null = null;
  let bloomB: THREE.WebGLRenderTarget | null = null;
  let targetW = 0;
  let targetH = 0;
  let activeSceneRtType: THREE.TextureDataType = THREE.UnsignedByteType;
  let bloomW = 0;
  let bloomH = 0;
  let outputW = 0;
  let outputH = 0;
  let frameIndex = 0;
  let hasHistory = false;
  let historyPing = 0;

  const prevViewProj = new THREE.Matrix4();
  const curViewProj = new THREE.Matrix4();
  const invCurViewProj = new THREE.Matrix4();
  const savedProjection = new THREE.Matrix4();
  const prevCamPos = new THREE.Vector3(NaN, NaN, NaN);

  const canDepthTexture = isWebGL2 && !isSoftwareGl;

  const disposeTargets = () => {
    sceneTarget?.depthTexture?.dispose();
    sceneTarget?.dispose();
    historyA?.dispose();
    historyB?.dispose();
    bloomA?.dispose();
    bloomB?.dispose();
    sceneTarget = null;
    historyA = null;
    historyB = null;
    bloomA = null;
    bloomB = null;
    targetW = 0;
    targetH = 0;
    bloomW = 0;
    bloomH = 0;
    hasHistory = false;
  };

  const ensureTargets = (
    rw: number,
    rh: number,
    needHistory: boolean,
    sceneRtType: THREE.TextureDataType
  ) => {
    const bw = Math.max(32, Math.round(rw * 0.25));
    const bh = Math.max(32, Math.round(rh * 0.25));
    if (
      sceneTarget &&
      bloomA &&
      bloomB &&
      targetW === rw &&
      targetH === rh &&
      activeSceneRtType === sceneRtType &&
      bloomW === bw &&
      bloomH === bh &&
      (!needHistory || (historyA && historyB))
    ) {
      return;
    }
    disposeTargets();
    targetW = rw;
    targetH = rh;
    activeSceneRtType = sceneRtType;
    bloomW = bw;
    bloomH = bh;

    const opts: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: sceneRtType,
      depthBuffer: true,
      stencilBuffer: false,
    };
    sceneTarget = new THREE.WebGLRenderTarget(rw, rh, opts);
    if (canDepthTexture && needHistory) {
      const depthTex = new THREE.DepthTexture(rw, rh);
      depthTex.type = THREE.UnsignedIntType;
      depthTex.format = THREE.DepthFormat;
      sceneTarget.depthTexture = depthTex;
    }
    const bloomOpts: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: bloomRtType,
      depthBuffer: false,
      stencilBuffer: false,
    };
    bloomA = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    bloomB = new THREE.WebGLRenderTarget(bw, bh, bloomOpts);
    if (needHistory) {
      const histOpts: THREE.RenderTargetOptions = {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: sceneRtType,
        depthBuffer: false,
        stencilBuffer: false,
      };
      historyA = new THREE.WebGLRenderTarget(rw, rh, histOpts);
      historyB = new THREE.WebGLRenderTarget(rw, rh, histOpts);
    }
    hasHistory = false;
  };

  const resetHistory = () => {
    hasHistory = false;
    prevCamPos.set(NaN, NaN, NaN);
  };

  const render = (
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    settings: GraphicsSettings,
    viewportW: number,
    viewportH: number,
    baseDpr: number,
    atmosphere?: PostProcessAtmosphere
  ) => {
    const outW = Math.max(2, Math.round(viewportW * baseDpr));
    const outH = Math.max(2, Math.round(viewportH * baseDpr));
    const usePost = shouldUsePostProcessPipeline(settings);

    if (!usePost) {
      // Bypass offscreen pipeline completely when AA & upscaler are both off
      const scalePr = baseDpr * settings.resolutionScale;
      if (Math.abs(renderer.getPixelRatio() - scalePr) > 0.005 || outputW !== viewportW || outputH !== viewportH) {
        renderer.setPixelRatio(scalePr);
        renderer.setSize(viewportW, viewportH, false);
        outputW = viewportW;
        outputH = viewportH;
      }
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      const drawCalls = renderer.info.render.calls;
      const triangles = renderer.info.render.triangles;
      hasHistory = false;
      return {
        renderWidth: Math.round(viewportW * scalePr),
        renderHeight: Math.round(viewportH * scalePr),
        outputWidth: outW,
        outputHeight: outH,
        drawCalls,
        triangles,
      };
    }

    // Keep the display canvas at full crisp output resolution for smart upscaling / reconstruction!
    if (Math.abs(renderer.getPixelRatio() - baseDpr) > 0.005 || outputW !== viewportW || outputH !== viewportH) {
      renderer.setPixelRatio(baseDpr);
      renderer.setSize(viewportW, viewportH, false);
      outputW = viewportW;
      outputH = viewportH;
      hasHistory = false;
    }

    const renderW = Math.max(64, Math.round(outW * settings.resolutionScale));
    const renderH = Math.max(64, Math.round(outH * settings.resolutionScale));
    const useTaa = settings.antiAliasing === 'taa';
    const wantHalfFloat =
      supportsHalfFloat &&
      (useTaa || settings.upscaler !== 'off' || settings.ps1Pixelation <= 0);
    const sceneRtType = wantHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    ensureTargets(renderW, renderH, useTaa, sceneRtType);

    // Reset temporal history on large camera teleport/cut
    if (!Number.isNaN(prevCamPos.x) && prevCamPos.distanceToSquared(camera.position) > 12 * 12) {
      hasHistory = false;
    }

    // Unjittered view-projection matrix for accurate per-pixel reprojection
    savedProjection.copy(camera.projectionMatrix);
    curViewProj.multiplyMatrices(savedProjection, camera.matrixWorldInverse);
    invCurViewProj.copy(curViewProj).invert();

    // Apply Halton (2,3) sub-pixel jitter only while rendering the 3D scene for TAA
    if (useTaa) {
      const jitter = getTaaJitterPixels(frameIndex);
      camera.projectionMatrix.elements[8] += (jitter.x * 2) / renderW;
      camera.projectionMatrix.elements[9] += (jitter.y * 2) / renderH;
    }

    renderer.setRenderTarget(sceneTarget);
    renderer.render(scene, camera);
    const drawCalls = renderer.info.render.calls;
    const triangles = renderer.info.render.triangles;

    // Restore unjittered projection immediately so HUD/bubbles/raycasts stay rock solid
    camera.projectionMatrix.copy(savedProjection);

    let resolvedTex: THREE.Texture = sceneTarget!.texture;
    if (useTaa && historyA && historyB) {
      const readHist = historyPing === 0 ? historyA : historyB;
      const writeHist = historyPing === 0 ? historyB : historyA;
      taaMat.uniforms.tCurrent.value = sceneTarget!.texture;
      taaMat.uniforms.tHistory.value = readHist.texture;
      taaMat.uniforms.tDepth.value = sceneTarget!.depthTexture;
      taaMat.uniforms.uTexelSize.value.set(1 / renderW, 1 / renderH);
      taaMat.uniforms.uInvCurViewProj.value.copy(invCurViewProj);
      taaMat.uniforms.uPrevViewProj.value.copy(prevViewProj);
      taaMat.uniforms.uHasHistory.value = hasHistory ? 1 : 0;
      taaMat.uniforms.uHasDepth.value = sceneTarget!.depthTexture ? 1 : 0;
      // Slightly higher blend responsiveness when scaled down to prevent blur
      taaMat.uniforms.uBlendFactor.value = settings.resolutionScale < 0.9 ? 0.2 : 0.14;

      quadMesh.material = taaMat;
      renderer.setRenderTarget(writeHist);
      renderer.render(quadScene, quadCam);

      resolvedTex = writeHist.texture;
      historyPing = 1 - historyPing;
      hasHistory = true;
    } else {
      hasHistory = false;
    }

    prevViewProj.copy(curViewProj);
    prevCamPos.copy(camera.position);
    frameIndex++;

    // Lightweight half-res separable Gaussian bloom pass (adds halos around lamps, headlights, sirens & sun glints)
    const nightAmt = Math.max(0, Math.min(1, atmosphere?.nightAmount ?? 0));
    const twilightAmt = Math.max(0, Math.min(1, atmosphere?.twilight01 ?? 0));
    const rainAmt = Math.max(0, Math.min(1, atmosphere?.rainAmount ?? 0));
    const isHalfFloat = activeSceneRtType === THREE.HalfFloatType;
    const baseThreshold = isHalfFloat
      ? 0.90 - nightAmt * 0.22 - rainAmt * 0.08
      : 0.78 - nightAmt * 0.14 - rainAmt * 0.06;
    const bloomStrength =
      (isHalfFloat ? 0.24 : 0.20) + nightAmt * 0.34 + twilightAmt * 0.16 + rainAmt * 0.14;

    if (bloomA && bloomB) {
      bloomPrefilterMat.uniforms.tColor.value = resolvedTex;
      bloomPrefilterMat.uniforms.uTexelSize.value.set(1 / renderW, 1 / renderH);
      bloomPrefilterMat.uniforms.uThreshold.value = Math.max(0.45, baseThreshold);
      bloomPrefilterMat.uniforms.uSoftKnee.value = isHalfFloat ? 0.36 : 0.24;
      quadMesh.material = bloomPrefilterMat;
      renderer.setRenderTarget(bloomA);
      renderer.render(quadScene, quadCam);

      bloomBlurMat.uniforms.tInput.value = bloomA.texture;
      bloomBlurMat.uniforms.uDirection.value.set(1.2 / bloomW, 0);
      quadMesh.material = bloomBlurMat;
      renderer.setRenderTarget(bloomB);
      renderer.render(quadScene, quadCam);

      bloomBlurMat.uniforms.tInput.value = bloomB.texture;
      bloomBlurMat.uniforms.uDirection.value.set(0, 1.2 / bloomH);
      renderer.setRenderTarget(bloomA);
      renderer.render(quadScene, quadCam);
    }

    // Final smart upscaling + sharpening + FXAA + Bloom + ACES tone map + cinematic grade + vignette + PS1 output pass
    const upscalerCode =
      settings.upscaler === 'fsr' ? 2 : settings.upscaler === 'cas' ? 1 : 0;
    outputMat.uniforms.tColor.value = resolvedTex;
    outputMat.uniforms.tBloom.value = bloomA ? bloomA.texture : resolvedTex;
    outputMat.uniforms.uInputSize.value.set(renderW, renderH);
    outputMat.uniforms.uInputTexel.value.set(1 / renderW, 1 / renderH);
    outputMat.uniforms.uOutputSize.value.set(outW, outH);
    outputMat.uniforms.uUpscalerMode.value = upscalerCode;
    outputMat.uniforms.uUseFxaa.value = settings.antiAliasing === 'fxaa' ? 1 : 0;
    outputMat.uniforms.uSharpness.value = Math.max(0, Math.min(1, settings.sharpness / 100));
    outputMat.uniforms.uExposure.value = renderer.toneMappingExposure;
    outputMat.uniforms.uBloomStrength.value = bloomA ? bloomStrength : 0;
    outputMat.uniforms.uNightAmount.value = nightAmt;
    outputMat.uniforms.uTwilight.value = twilightAmt;
    outputMat.uniforms.uRainAmount.value = rainAmt;
    outputMat.uniforms.uPs1Pixelation.value = Math.max(0, Math.min(1, (settings.ps1Pixelation ?? 0) / 100));
    outputMat.uniforms.uPs1BlockPx.value = computePs1PixelBlockSize(settings.ps1Pixelation ?? 0);

    quadMesh.material = outputMat;
    renderer.setRenderTarget(null);
    renderer.render(quadScene, quadCam);

    return {
      renderWidth: renderW,
      renderHeight: renderH,
      outputWidth: outW,
      outputHeight: outH,
      drawCalls,
      triangles,
    };
  };

  return {
    render,
    resetHistory,
    dispose: () => {
      disposeTargets();
      quadGeo.dispose();
      taaMat.dispose();
      bloomPrefilterMat.dispose();
      bloomBlurMat.dispose();
      outputMat.dispose();
    },
  };
}
