import * as THREE from 'three';

export interface OutdoorEnvironmentCubemaps {
  dayTexture: THREE.Texture;
  nightTexture: THREE.Texture;
  getTextureForNightAmount: (nightAmount: number) => THREE.Texture;
  dispose: () => void;
}

function makeEnvDomeMaterial(nightBlend: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uNightBlend: { value: nightBlend },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uNightBlend;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        float az = atan(d.z, d.x);
        float ridge = 0.095
          + 0.032 * sin(az * 5.0 + 0.4)
          + 0.016 * cos(az * 11.0 - 0.5)
          + 0.009 * sin(az * 17.0 + 1.2);

        float t = clamp(uNightBlend, 0.0, 1.0);
        float duskArc = sin(t * 3.14159265);

        // Day radiance with crisp cerulean zenith, soft Andean haze & warm sunlit urban bounce
        float daySkyT = pow(clamp(y, 0.0, 1.0), 0.56);
        vec3 dayCol = mix(vec3(0.86, 0.92, 0.97), vec3(0.18, 0.45, 0.86), daySkyT);
        vec3 sunDir = normalize(vec3(0.54, 0.68, 0.49));
        float sunDot = max(dot(d, sunDir), 0.0);
        float sunAureole = pow(sunDot, 10.0) * 0.48 + pow(sunDot, 128.0) * 5.8;
        dayCol += vec3(1.0, 0.92, 0.74) * sunAureole * (1.0 - smoothstep(0.0, 0.6, t));

        // Subtle sunlit horizon scattering belt wrapping around the Aburra valley
        float dayHorGlow = exp(-abs(y - 0.04) * 14.0) * (1.0 - t * 0.85);
        dayCol += vec3(0.14, 0.13, 0.10) * dayHorGlow;

        if (y < ridge) {
          float mtnMask = 1.0 - smoothstep(ridge - 0.03, ridge, y);
          float mtnShade = clamp((y + 0.02) / max(0.05, ridge), 0.0, 1.0);
          vec3 mtnCol = mix(vec3(0.11, 0.15, 0.12), vec3(0.21, 0.30, 0.22), mtnShade);
          dayCol = mix(dayCol, mtnCol, mtnMask);
        }
        if (y < 0.02) {
          float gndMask = 1.0 - smoothstep(-0.14, 0.02, y);
          float nadirT = clamp(-y, 0.0, 1.0);
          // Warm terracotta/stone urban bounce lifts undersides of cornices, eaves, and cars realistically
          vec3 gndCol = mix(vec3(0.22, 0.195, 0.16), vec3(0.085, 0.080, 0.068), nadirT);
          dayCol = mix(dayCol, gndCol, gndMask);
        }

        // Night radiance (no harsh hardcoded overhead moon hotspot — real moon specular comes from shadowed sunLight)
        float nightSkyT = pow(clamp(y, 0.0, 1.0), 0.62);
        vec3 nightCol = mix(vec3(0.17, 0.25, 0.42), vec3(0.042, 0.082, 0.165), nightSkyT);
        vec3 moonDir = normalize(vec3(-0.46, 0.72, -0.52));
        float moonDot = max(dot(d, moonDir), 0.0);
        float moonGlow = pow(moonDot, 8.0) * 0.12;
        nightCol += vec3(0.68, 0.80, 1.0) * moonGlow * smoothstep(0.35, 1.0, t);

        if (y < ridge) {
          float mtnMask = 1.0 - smoothstep(ridge - 0.03, ridge, y);
          nightCol = mix(nightCol, vec3(0.085, 0.125, 0.195), mtnMask);
        }
        if (y < 0.02) {
          float gndMask = 1.0 - smoothstep(-0.14, 0.02, y);
          nightCol = mix(nightCol, vec3(0.095, 0.105, 0.145), gndMask);
        }

        vec3 col = mix(dayCol, nightCol, t);
        // Subtle warm sunset sky tint at intermediate twilight stages
        if (duskArc > 0.01 && y > -0.05) {
          float horBand = pow(1.0 - clamp(abs(y), 0.0, 1.0), 2.3);
          col += vec3(0.46, 0.20, 0.09) * horBand * duskArc * 0.62;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Generates pre-filtered PMREM cubemaps once at startup across 5 gradual outdoor stages
 * (day -> golden -> sunset -> dusk -> night) with zero per-frame GPU cost, preventing
 * sudden cubemap reflection jumps during sunset/sunrise.
 */
export function createOutdoorEnvironmentCubemaps(
  renderer: THREE.WebGLRenderer
): OutdoorEnvironmentCubemaps {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileCubemapShader();

  const envScene = new THREE.Scene();
  const sphereGeo = new THREE.SphereGeometry(20, 16, 10);
  const domeMat = makeEnvDomeMaterial(0);
  const dome = new THREE.Mesh(sphereGeo, domeMat);
  envScene.add(dome);

  const stageStops = [0.0, 0.5, 1.0];
  const stageRTs: THREE.WebGLRenderTarget[] = [];
  for (let i = 0; i < stageStops.length; i++) {
    const t = stageStops[i];
    domeMat.uniforms.uNightBlend.value = t;
    stageRTs.push(pmremGenerator.fromScene(envScene, 0.04 + t * 0.008));
  }

  envScene.remove(dome);
  sphereGeo.dispose();
  domeMat.dispose();
  pmremGenerator.dispose();

  return {
    dayTexture: stageRTs[0].texture,
    nightTexture: stageRTs[stageRTs.length - 1].texture,
    getTextureForNightAmount: (nightAmount: number) => {
      const clamped = nightAmount < 0 ? 0 : nightAmount > 1 ? 1 : nightAmount;
      const idx = Math.round(clamped * (stageRTs.length - 1));
      return stageRTs[idx].texture;
    },
    dispose: () => {
      for (let i = 0; i < stageRTs.length; i++) {
        stageRTs[i].dispose();
      }
    },
  };
}
