import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { createPostEffectsPipeline } from './postEffects.js';

export const QUALITY_PRESETS = Object.freeze({
  auto: { label: 'AUTO', maxDpr: 1.0, shadowSize: 768, cascades: 0, shadows: true, envIntensity: 0.96, fogDensity: 0.00080, cameraFar: 740, shadowInterval: 4 },
  low: { label: 'LOW', maxDpr: 0.75, shadowSize: 512, cascades: 0, shadows: false, envIntensity: 0.68, fogDensity: 0.00105, cameraFar: 540, shadowInterval: 0 },
  medium: { label: 'MEDIUM', maxDpr: 0.88, shadowSize: 768, cascades: 0, shadows: true, envIntensity: 0.94, fogDensity: 0.00084, cameraFar: 740, shadowInterval: 5 },
  high: { label: 'HIGH', maxDpr: 1.35, shadowSize: 1536, cascades: 2, shadows: true, envIntensity: 1.18, fogDensity: 0.00062, cameraFar: 1150, shadowInterval: 2 },
  ultra: { label: 'ULTRA', maxDpr: 1.5, shadowSize: 2048, cascades: 3, shadows: true, envIntensity: 1.24, fogDensity: 0.00056, cameraFar: 1350, shadowInterval: 1 },
});

export const SHARED_GFX_UNIFORMS = Object.freeze({
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.55, 0.56, 0.45).normalize() },
  uSunColor: { value: new THREE.Color(0xfff1da) },
  uFlakeStrength: { value: 0.7 },
  uPomDepth: { value: 0.0 },
  uPomSteps: { value: 0.0 },
  uLeafTranslucency: { value: 0.55 },
  uRippleIntensity: { value: 0.7 },
  uSmokeDetail: { value: 0.85 },
});

export function resolveFeatureFlags(quality = 'auto', gpuClass = 'integrated_entry', adaptiveTier = 0) {
  if (quality === 'low') {
    return {
      flakeStrength: 0.0,
      pomDepth: 0.0,
      pomSteps: 0,
      leafTranslucency: 0.0,
      csmCascades: 0,
      dynamicReflections: false,
      reflectionSize: 128,
      waterRipples: 0.25,
      volumetricSmoke: 0.45,
      heatHaze: 0.0,
      godRays: 0.0,
      motionBlur: 0.0,
    };
  }
  if (quality === 'medium') {
    return {
      flakeStrength: 0.65,
      pomDepth: 0.0,
      pomSteps: 0,
      leafTranslucency: 0.55,
      csmCascades: 0,
      dynamicReflections: false,
      reflectionSize: 128,
      waterRipples: 0.70,
      volumetricSmoke: 0.80,
      heatHaze: 0.0,
      godRays: 0.0,
      motionBlur: 0.0,
    };
  }
  if (quality === 'high') {
    const isDedicated = gpuClass === 'dedicated';
    return {
      flakeStrength: 1.0,
      pomDepth: 0.026,
      pomSteps: 10,
      leafTranslucency: 0.95,
      // Dedicated GPUs run 2-cascade CSM; integrated GPUs use a crisp single shadow map to avoid 2x depth passes
      csmCascades: isDedicated ? 2 : 0,
      dynamicReflections: true,
      reflectionSize: 128,
      waterRipples: 1.0,
      volumetricSmoke: 1.0,
      heatHaze: 0.85,
      godRays: 0.85,
      motionBlur: 0.45,
    };
  }
  if (quality === 'ultra') {
    return {
      flakeStrength: 1.2,
      pomDepth: 0.032,
      pomSteps: 14,
      leafTranslucency: 1.15,
      csmCascades: 3,
      dynamicReflections: true,
      reflectionSize: 256,
      waterRipples: 1.15,
      volumetricSmoke: 1.2,
      heatHaze: 1.0,
      godRays: 1.0,
      motionBlur: 1.0,
    };
  }
  if (gpuClass === 'integrated_entry') {
    return {
      flakeStrength: adaptiveTier >= 2 ? 0.0 : 0.65,
      pomDepth: 0.0,
      pomSteps: 0,
      leafTranslucency: adaptiveTier >= 2 ? 0.0 : 0.55,
      csmCascades: 0,
      dynamicReflections: false,
      reflectionSize: 128,
      waterRipples: 0.75,
      volumetricSmoke: 0.85,
      heatHaze: 0.0,
      godRays: 0.0,
      motionBlur: 0.0,
    };
  }
  if (gpuClass === 'integrated_capable') {
    return {
      flakeStrength: 0.85,
      pomDepth: adaptiveTier === 0 ? 0.022 : 0.0,
      pomSteps: adaptiveTier === 0 ? 8 : 0,
      leafTranslucency: 0.78,
      csmCascades: 0,
      dynamicReflections: false,
      reflectionSize: 128,
      waterRipples: 0.90,
      volumetricSmoke: 0.95,
      heatHaze: adaptiveTier === 0 ? 0.65 : 0.0,
      godRays: 0.0,
      motionBlur: 0.0,
    };
  }
  return {
    flakeStrength: 1.0,
    pomDepth: adaptiveTier <= 1 ? 0.026 : 0.0,
    pomSteps: adaptiveTier <= 1 ? 10 : 0,
    leafTranslucency: 0.95,
    csmCascades: adaptiveTier === 0 ? 2 : 0,
    dynamicReflections: adaptiveTier === 0,
    reflectionSize: 128,
    waterRipples: 1.0,
    volumetricSmoke: 1.0,
    heatHaze: adaptiveTier === 0 ? 0.85 : 0.0,
    godRays: adaptiveTier === 0 ? 0.80 : 0.0,
    motionBlur: adaptiveTier === 0 ? 0.55 : 0.0,
  };
}

export const LIGHTING_THEMES = Object.freeze({
  daylight: {
    label: 'DAYLIGHT',
    topColor: 0x164b8d,
    horizonColor: 0xc8dff0,
    groundColor: 0x465a38,
    sunColor: 0xfff3db,
    fogColor: 0xc2d8e8,
    sunDir: [0.42, 0.72, 0.36],
    sunIntensity: 2.92,
    hemiSky: 0xd0e9ff,
    hemiGround: 0x4b5c37,
    hemiIntensity: 0.76,
    exposure: 1.02,
  },
  sunset: {
    label: 'SUNSET',
    topColor: 0x2b244d,
    horizonColor: 0xf48c5b,
    groundColor: 0x2e231c,
    sunColor: 0xffa65c,
    fogColor: 0xe69c78,
    sunDir: [-0.72, 0.24, -0.45],
    sunIntensity: 3.1,
    hemiSky: 0xffcca3,
    hemiGround: 0x2e2420,
    hemiIntensity: 0.56,
    exposure: 1.08,
  },
});

function createFallbackSkyDome() {
  const uniforms = {
    uTopColor: { value: new THREE.Color(0x1b4d89) },
    uHorizonColor: { value: new THREE.Color(0xb4d2e8) },
    uGroundColor: { value: new THREE.Color(0x3a4932) },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uSunDir: { value: new THREE.Vector3(0.45, 0.56, 0.38).normalize() },
    uTime: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = normalize(wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 dir = normalize(vDir);
        float h = dir.y;
        vec3 sky = mix(uHorizonColor, uTopColor, pow(max(h, 0.0), 0.55));
        sky = mix(sky, uSunColor, exp(-abs(h) * 7.0) * 0.22);
        sky = mix(sky, uGroundColor, smoothstep(0.0, -0.18, h));
        float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
        sky += uSunColor * (pow(sunAmt, 12.0) * 0.28 + pow(sunAmt, 84.0) * 0.55);
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return { mesh: new THREE.Mesh(new THREE.SphereGeometry(620, 32, 20), material), uniforms, material };
}

/**
 * Core WebGL2 rendering engine with equirectangular .hdr sky IBL reflections,
 * ACES Filmic tone mapping, player-centered PCFSoftShadowMap, and runtime quality presets.
 */
let _cachedGpuClass = null;
function classifyGpuHardware() {
  if (_cachedGpuClass) return _cachedGpuClass;
  if (typeof document === 'undefined') return 'integrated_entry';
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) {
      _cachedGpuClass = 'integrated_entry';
      return _cachedGpuClass;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const ren = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
    if (/Intel.*Iris.*(Xe|Plus)|AMD\s*Radeon(\(TM\))?\s*(Graphics|Vega\s*[6-9]|6[68]0M|7[468]0M)/i.test(ren)) {
      _cachedGpuClass = 'integrated_capable';
    } else if (/Intel.*(UHD|HD\s*Graphics)|SwiftShader|llvmpipe|Software|Microsoft Basic Render/i.test(ren)) {
      _cachedGpuClass = 'integrated_entry';
    } else {
      _cachedGpuClass = 'dedicated';
    }
    return _cachedGpuClass;
  } catch {
    _cachedGpuClass = 'integrated_entry';
    return _cachedGpuClass;
  }
}

export function createRenderEngine(canvas, initialQuality = 'auto') {
  let currentQuality = QUALITY_PRESETS[initialQuality] ? initialQuality : 'auto';
  let preset = QUALITY_PRESETS[currentQuality];
  const gpuClass = classifyGpuHardware();
  const lowBandwidthGpu = gpuClass !== 'dedicated';
  const aaParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('aa') : null;
  const useAntialias =
    aaParam === '0' ? false : aaParam === '1' ? true : currentQuality === 'high' ? true : currentQuality !== 'low' && !lowBandwidthGpu;
  let contextLost = false;
  let hdrTextureRef = null;
  let adaptiveTier = 0;
  let adaptiveSmoothedMs = 16.7;
  let adaptiveLastStepMs = 0;

  let gl2 = null;
  try {
    gl2 = canvas.getContext('webgl2', { antialias: useAntialias, powerPreference: 'high-performance' });
  } catch {
    gl2 = null;
  }
  if (!gl2) return null;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl2,
    antialias: useAntialias,
    powerPreference: 'high-performance',
  });
  const resolveTargetDpr = () => {
    const rawDpr = window.devicePixelRatio || 1;
    if (currentQuality === 'auto') {
      // Integrated GPUs keep static scaled DPR so DXGI/WebGL never reallocates SwapChain mid-race
      const cap =
        gpuClass === 'integrated_entry' ? 0.78 : gpuClass === 'integrated_capable' ? 0.88 : preset.maxDpr;
      return Math.min(rawDpr, cap);
    }
    return Math.min(rawDpr, preset.maxDpr);
  };
  const resolveShadowsEnabled = () => {
    if (!preset.shadows) return false;
    // Entry-level integrated GPUs (Intel UHD/HD) skip real-time shadow-map passes in AUTO to prevent 90-140ms Present stalls; baked car contact shadows stay active.
    if (currentQuality === 'auto' && gpuClass === 'integrated_entry') return false;
    return true;
  };
  renderer.setPixelRatio(resolveTargetDpr());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = resolveShadowsEnabled();
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = resolveShadowsEnabled();

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xb6cde0, preset.fogDensity);

  // Fallback sky & environment until real Poly Haven HDRI loads cleanly
  const sky = createFallbackSkyDome();
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const envSky = createFallbackSkyDome();
  envScene.add(envSky.mesh);
  let activeEnvRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = activeEnvRT.texture;
  scene.environmentIntensity = preset.envIntensity;
  envSky.mesh.geometry.dispose();
  envSky.material.dispose();
  scene.add(sky.mesh);

  const hemiLight = new THREE.HemisphereLight(0xc2e2ff, 0x3b482e, 0.72);
  hemiLight.position.set(0, 140, 0);
  scene.add(hemiLight);

  // Illuminated afternoon sun casting crisp stadium & car shadows without darkening pit grid
  let currentLighting = 'daylight';
  let hasHdrBg = false;
  const postEffects = createPostEffectsPipeline(renderer);
  let activeFeatureFlags = resolveFeatureFlags(currentQuality, gpuClass, adaptiveTier);

  let csm = null;
  let csmCascadesActive = 0;
  let reflectRoot = null;
  let reflectMats = [];
  let reflectionDirty = true;
  let cubeRT = null;
  let cubeCamera = null;
  let cubeSizeActive = 0;
  let cubeFaceIdx = 0;
  let lastCubeX = Infinity;
  let lastCubeZ = Infinity;
  const lastCubeQuat = new THREE.Quaternion();
  let lastShadowUpdateX = Infinity;
  let lastShadowUpdateZ = Infinity;
  const _reflOffset = new THREE.Vector3();

  let lastShadowX = 0;
  let lastShadowZ = 108;
  let shadowFrame = 0;
  let renderFrame = 0;
  let shadowDirty = true;
  let pendingShadowX = 0;
  let pendingShadowZ = 108;
  const sunDir = new THREE.Vector3(...LIGHTING_THEMES.daylight.sunDir).normalize();
  const sunLight = new THREE.DirectionalLight(LIGHTING_THEMES.daylight.sunColor, LIGHTING_THEMES.daylight.sunIntensity);
  sunLight.castShadow = resolveShadowsEnabled();
  sunLight.shadow.mapSize.set(preset.shadowSize, preset.shadowSize);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 200;
  const span = 34;
  sunLight.shadow.camera.left = -span;
  sunLight.shadow.camera.right = span;
  sunLight.shadow.camera.top = span;
  sunLight.shadow.camera.bottom = -span;
  sunLight.shadow.bias = -0.00022;
  sunLight.shadow.normalBias = 0.036;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.15,
    preset.cameraFar
  );

  const applySunTarget = (x, z) => {
    const effShadowSize =
      currentQuality === 'high' && lowBandwidthGpu ? 1024 : preset.shadowSize || 768;
    const texelWorldSize = (span * 2) / Math.max(512, effShadowSize);
    const sx = Math.round(x / texelWorldSize) * texelWorldSize;
    const sz = Math.round(z / texelWorldSize) * texelWorldSize;
    if (Math.abs(sunLight.target.position.x - sx) > 1e-4 || Math.abs(sunLight.target.position.z - sz) > 1e-4) {
      sunLight.target.position.set(sx, 0, sz);
      sunLight.position.set(sx + sunDir.x * 130, sunDir.y * 130, sz + sunDir.z * 130);
      sunLight.target.updateMatrixWorld();
      return true;
    }
    return false;
  };

  const updateSunTarget = (x, z) => {
    const jumpSq = (x - lastShadowX) ** 2 + (z - lastShadowZ) ** 2;
    lastShadowX = x;
    lastShadowZ = z;
    pendingShadowX = x;
    pendingShadowZ = z;
    // Only force an immediate out-of-cadence shadow redraw on large jumps (track switch / reset);
    // normal movement snaps cleanly inside render() on the configured shadowInterval.
    if (jumpSq > 100) {
      if (applySunTarget(x, z)) shadowDirty = true;
    }
  };
  applySunTarget(0, 108);

  const setLightingMode = (mode = 'daylight') => {
    const theme = LIGHTING_THEMES[mode] || LIGHTING_THEMES.daylight;
    currentLighting = LIGHTING_THEMES[mode] ? mode : 'daylight';
    sunDir.set(...theme.sunDir).normalize();
    SHARED_GFX_UNIFORMS.uSunDir.value.copy(sunDir);
    SHARED_GFX_UNIFORMS.uSunColor.value.setHex(theme.sunColor);
    sunLight.color.setHex(theme.sunColor);
    sunLight.intensity = theme.sunIntensity;
    if (csm) {
      csm.lightDirection.copy(sunDir).negate();
      csm.lightIntensity = theme.sunIntensity;
      for (const l of csm.lights) {
        l.color.setHex(theme.sunColor);
        l.intensity = theme.sunIntensity;
      }
    }
    hemiLight.color.setHex(theme.hemiSky);
    hemiLight.groundColor.setHex(theme.hemiGround);
    hemiLight.intensity = theme.hemiIntensity;
    scene.fog.color.setHex(theme.fogColor);
    renderer.toneMappingExposure = theme.exposure;

    sky.uniforms.uTopColor.value.setHex(theme.topColor);
    sky.uniforms.uHorizonColor.value.setHex(theme.horizonColor);
    sky.uniforms.uGroundColor.value.setHex(theme.groundColor);
    sky.uniforms.uSunColor.value.setHex(theme.sunColor);
    sky.uniforms.uSunDir.value.copy(sunDir);

    // Use sculpted horizon/sunset gradient dome when Sunset mode is active; HDR sky when Daylight
    sky.mesh.visible = currentLighting === 'sunset' || !hasHdrBg;
    scene.environmentIntensity = preset.envIntensity * (currentLighting === 'sunset' ? 0.68 : 1.0);
    updateSunTarget(lastShadowX, lastShadowZ);
    shadowDirty = true;
    return currentLighting;
  };

  const loadEnvironmentHDRI = async (url = './environments/qwantani_afternoon_puresky_1k.hdr') => {
    try {
      const hdrLoader = new RGBELoader();
      const hdrTexture = await hdrLoader.loadAsync(url);
      hdrTexture.mapping = THREE.EquirectangularReflectionMapping;

      const hdrRT = pmrem.fromEquirectangular(hdrTexture);
      if (activeEnvRT) activeEnvRT.dispose();
      activeEnvRT = hdrRT;
      if (hdrTextureRef && hdrTextureRef !== hdrTexture) hdrTextureRef.dispose();
      hdrTextureRef = hdrTexture;

      scene.environment = hdrRT.texture;
      scene.background = hdrTexture;
      hasHdrBg = true;
      scene.environmentIntensity = preset.envIntensity * (currentLighting === 'sunset' ? 0.68 : 1.0);

      // Keep gradient sky visible during Sunset mode; use HDR background in Daylight mode
      sky.mesh.visible = currentLighting === 'sunset';
      return true;
    } catch (err) {
      console.warn('HDRI load fallback to procedural sky:', err);
      return false;
    }
  };

  const applyEffectiveQuality = () => {
    const targetDpr = resolveTargetDpr();
    const w = canvas.clientWidth || window.innerWidth;
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    if (
      Math.abs(renderer.getPixelRatio() - targetDpr) > 0.01 ||
      canvas.width !== Math.round(w * targetDpr) ||
      canvas.height !== Math.round(h * targetDpr)
    ) {
      renderer.setPixelRatio(targetDpr);
      renderer.setSize(w, h, false);
    }
    const shadowsEnabled = resolveShadowsEnabled();
    const effFar =
      currentQuality === 'auto'
        ? adaptiveTier >= 3
          ? 560
          : adaptiveTier === 2
            ? 640
            : adaptiveTier === 1
              ? 700
              : preset.cameraFar
        : preset.cameraFar;
    const effShadowSize =
      currentQuality === 'high' && lowBandwidthGpu ? 1024 : preset.shadowSize || 768;
    scene.environmentIntensity = preset.envIntensity * (currentLighting === 'sunset' ? 0.68 : 1.0);
    scene.fog.density = preset.fogDensity;
    if (camera.far !== effFar) {
      camera.far = effFar;
      camera.updateProjectionMatrix();
    }
    // Keep shadowMap.enabled and sunLight.castShadow constant in 'auto' mode to avoid runtime shader recompiles
    if (sunLight.castShadow !== shadowsEnabled) sunLight.castShadow = shadowsEnabled;
    if (renderer.shadowMap.enabled !== shadowsEnabled) renderer.shadowMap.enabled = shadowsEnabled;

    const effSpan = currentQuality === 'high' ? 46 : 34;
    if (sunLight.shadow.camera.right !== effSpan) {
      sunLight.shadow.camera.left = -effSpan;
      sunLight.shadow.camera.right = effSpan;
      sunLight.shadow.camera.top = effSpan;
      sunLight.shadow.camera.bottom = -effSpan;
      sunLight.shadow.camera.updateProjectionMatrix();
    }
    if (sunLight.shadow.mapSize.width !== effShadowSize) {
      sunLight.shadow.mapSize.set(effShadowSize, effShadowSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
    activeFeatureFlags = resolveFeatureFlags(currentQuality, gpuClass, adaptiveTier);
    SHARED_GFX_UNIFORMS.uFlakeStrength.value = activeFeatureFlags.flakeStrength;
    SHARED_GFX_UNIFORMS.uPomDepth.value = activeFeatureFlags.pomDepth;
    SHARED_GFX_UNIFORMS.uPomSteps.value = activeFeatureFlags.pomSteps;
    SHARED_GFX_UNIFORMS.uLeafTranslucency.value = activeFeatureFlags.leafTranslucency;
    SHARED_GFX_UNIFORMS.uRippleIntensity.value = activeFeatureFlags.waterRipples;
    SHARED_GFX_UNIFORMS.uSmokeDetail.value = activeFeatureFlags.volumetricSmoke;

    // Cascaded Shadow Maps (#6): active on HIGH (2 cascades), ULTRA (3 cascades), or dedicated AUTO
    const wantCascades = shadowsEnabled ? activeFeatureFlags.csmCascades : 0;
    if (wantCascades <= 0) {
      if (csm) {
        for (const l of csm.lights) l.visible = false;
      }
      csmCascadesActive = 0;
      sunLight.visible = true;
    } else {
      if (!csm || csm.cascades !== wantCascades) {
        if (csm) {
          for (const l of csm.lights) {
            l.shadow?.map?.dispose();
            scene.remove(l.target);
            scene.remove(l);
          }
          csm.dispose();
          csm = null;
        }
        const theme = LIGHTING_THEMES[currentLighting] || LIGHTING_THEMES.daylight;
        csm = new CSM({
          camera,
          parent: scene,
          cascades: wantCascades,
          maxFar: currentQuality === 'high' ? 180 : 280,
          mode: 'practical',
          shadowMapSize: Math.min(2048, effShadowSize),
          lightDirection: sunDir.clone().negate(),
          lightIntensity: theme.sunIntensity,
          lightNear: 2,
          lightFar: 360,
          lightMargin: 96,
          shadowBias: -0.00045,
        });
        csm.fade = true;
        for (const l of csm.lights) {
          l.color.setHex(theme.sunColor);
          l.shadow.normalBias = 0.02;
        }
      }
      for (const l of csm.lights) l.visible = true;
      csmCascadesActive = wantCascades;
      sunLight.visible = false;
      syncCsmToScene();
    }

    // Dynamic CubeCamera Reflections (#3): active on HIGH / ULTRA / dedicated AUTO
    if (activeFeatureFlags.dynamicReflections) {
      const sz = activeFeatureFlags.reflectionSize || 128;
      if (!cubeRT || cubeSizeActive !== sz) {
        cubeRT?.dispose();
        cubeRT = new THREE.WebGLCubeRenderTarget(sz, {
          generateMipmaps: true,
          minFilter: THREE.LinearMipmapLinearFilter,
          type: THREE.HalfFloatType,
        });
        cubeCamera = new THREE.CubeCamera(0.45, lowBandwidthGpu ? 260 : 420, cubeRT);
        cubeSizeActive = sz;
      }
    }
    const targetEnv = activeFeatureFlags.dynamicReflections && cubeRT ? cubeRT.texture : null;
    for (const mat of reflectMats) {
      if (mat && mat.envMap !== targetEnv) {
        mat.envMap = targetEnv;
        mat.needsUpdate = true;
      }
    }
    reflectionDirty = true;
    shadowDirty = shadowsEnabled;
  };

  function attachCsmMaterialSafe(mat) {
    if (!csm || !mat || !mat.isMaterial || mat.isShaderMaterial) return;
    if (mat.userData?._csmAttachedFor === csm) return;
    const prevCompile = mat.onBeforeCompile;
    const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
    csm.setupMaterial(mat);
    const csmCompile = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, r) => {
      if (prevCompile && prevCompile !== csmCompile) prevCompile(shader, r);
      csmCompile(shader, r);
    };
    mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|csm${csm.cascades}`;
    mat.userData = mat.userData || {};
    mat.userData._csmAttachedFor = csm;
    mat.needsUpdate = true;
  }

  function syncCsmToScene() {
    if (!csm) return;
    scene.traverse((obj) => {
      if (!obj.isMesh || !obj.receiveShadow) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) attachCsmMaterialSafe(m);
    });
  }

  const setQuality = (level) => {
    if (!QUALITY_PRESETS[level]) return;
    currentQuality = level;
    preset = QUALITY_PRESETS[level];
    adaptiveTier = 0;
    adaptiveSmoothedMs = 16.7;
    adaptiveLastStepMs = typeof performance !== 'undefined' ? performance.now() : 0;
    applyEffectiveQuality();
  };

  let onAdaptiveChangeCb = null;
  const setOnAdaptiveChange = (cb) => {
    onAdaptiveChangeCb = typeof cb === 'function' ? cb : null;
  };

  const adaptQuality = (frameMs, isInteractive = true) => {
    if (currentQuality !== 'auto' || !isInteractive || contextLost) return false;
    if (!Number.isFinite(frameMs) || frameMs <= 0) return false;
    const sampleMs = Math.min(120, frameMs);
    adaptiveSmoothedMs = adaptiveSmoothedMs * 0.88 + sampleMs * 0.12;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (adaptiveLastStepMs === 0) {
      adaptiveLastStepMs = now + 2000;
      return false;
    }
    if (adaptiveSmoothedMs > 21.0 && adaptiveTier < 3 && now - adaptiveLastStepMs >= 1800) {
      adaptiveTier += 1;
      adaptiveLastStepMs = now;
      applyEffectiveQuality();
      onAdaptiveChangeCb?.(adaptiveTier);
      return true;
    }
    if (adaptiveSmoothedMs < 14.5 && adaptiveTier > 0 && now - adaptiveLastStepMs >= 4500) {
      adaptiveTier -= 1;
      adaptiveLastStepMs = now;
      applyEffectiveQuality();
      onAdaptiveChangeCb?.(adaptiveTier);
      return true;
    }
    return false;
  };

  const handleResize = () => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    const targetDpr = resolveTargetDpr();
    if (
      Math.abs(camera.aspect - w / h) > 0.001 ||
      canvas.width !== Math.round(w * targetDpr) ||
      Math.abs(renderer.getPixelRatio() - targetDpr) > 0.01
    ) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(targetDpr);
      renderer.setSize(w, h, false);
    }
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
  ro?.observe(canvas);

  const onContextLost = (e) => {
    e.preventDefault();
    contextLost = true;
  };
  const onContextRestored = () => {
    contextLost = false;
    shadowDirty = resolveShadowsEnabled();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const compileScene = async (targetScene = scene, targetCamera = camera) => {
    if (contextLost) return false;
    try {
      if (typeof renderer.compileAsync === 'function') {
        await renderer.compileAsync(targetScene, targetCamera);
      } else {
        renderer.compile(targetScene, targetCamera);
      }
      return true;
    } catch {
      return false;
    }
  };

  return {
    renderer,
    scene,
    camera,
    sunLight,
    loadEnvironmentHDRI,
    setLightingMode,
    getLightingMode() {
      return currentLighting;
    },
    setQuality,
    getQuality() {
      return currentQuality;
    },
    adaptQuality,
    setOnAdaptiveChange,
    compileScene,
    updateSky(time) {
      sky.uniforms.uTime.value = time;
      SHARED_GFX_UNIFORMS.uTime.value = time;
    },
    getFeatureFlags() {
      return activeFeatureFlags;
    },
    registerDynamicCarRoots(roots) {
      postEffects.registerDynamicCarRoots(roots);
    },
    setDynamicReflectionTarget(carRoot, mats = []) {
      reflectRoot = carRoot || null;
      reflectMats = Array.isArray(mats) ? mats.filter(Boolean) : [];
      reflectionDirty = true;
      const targetEnv = activeFeatureFlags.dynamicReflections && cubeRT ? cubeRT.texture : null;
      for (const mat of reflectMats) {
        if (mat && mat.envMap !== targetEnv) {
          mat.envMap = targetEnv;
          mat.needsUpdate = true;
        }
      }
    },
    syncCsmMaterials() {
      syncCsmToScene();
    },
    updateShadowFocus(x, z) {
      updateSunTarget(x, z);
    },
    render(periodicShadow = true, frameHints = null) {
      if (contextLost) return;
      shadowFrame += 1;
      renderFrame += 1;
    const baseInterval = preset.shadowInterval;
      const interval =
        currentQuality === 'auto' && baseInterval > 0
          ? baseInterval + adaptiveTier * 2
          : currentQuality === 'high' && lowBandwidthGpu
            ? 3
            : baseInterval;
      const shadowsOn = resolveShadowsEnabled();
      const shadowMovedSq =
        (pendingShadowX - lastShadowUpdateX) ** 2 + (pendingShadowZ - lastShadowUpdateZ) ** 2;
      if (shadowsOn && csmCascadesActive > 0 && csm) {
        if (shadowDirty || shadowMovedSq >= 2.25 || (periodicShadow && interval > 0 && shadowFrame % interval === 0)) {
          csm.update();
          renderer.shadowMap.needsUpdate = true;
          lastShadowUpdateX = pendingShadowX;
          lastShadowUpdateZ = pendingShadowZ;
          shadowDirty = false;
        }
      } else if (
        shadowsOn &&
        (shadowDirty ||
          (periodicShadow && interval > 0 && shadowFrame % interval === 0 && (currentQuality !== 'high' || shadowMovedSq >= 0.36)))
      ) {
        applySunTarget(pendingShadowX, pendingShadowZ);
        renderer.shadowMap.needsUpdate = true;
        lastShadowUpdateX = pendingShadowX;
        lastShadowUpdateZ = pendingShadowZ;
        shadowDirty = false;
      }

      if (activeFeatureFlags.dynamicReflections && cubeCamera && reflectRoot) {
        const reflMovedSq =
          (reflectRoot.position.x - lastCubeX) ** 2 + (reflectRoot.position.z - lastCubeZ) ** 2;
        const reflRotDot = reflectRoot.quaternion ? Math.abs(reflectRoot.quaternion.dot(lastCubeQuat)) : 1;
        const faceInterval = lowBandwidthGpu ? 4 : 2;
        const shouldInit = reflectionDirty;
        const shouldRefreshFace =
          !shouldInit &&
          renderFrame % faceInterval === 0 &&
          (reflMovedSq >= 36.0 || reflRotDot < 0.992 || cubeFaceIdx !== 0);

        if (shouldInit) {
          const prevShadowNeeds = renderer.shadowMap.needsUpdate;
          const prevTarget = renderer.getRenderTarget();
          const wasVisible = reflectRoot.visible;
          try {
            reflectRoot.visible = false;
            renderer.shadowMap.needsUpdate = false;
            _reflOffset.set(0, 0.72, 0).add(reflectRoot.position);
            cubeCamera.position.copy(_reflOffset);
            cubeCamera.update(renderer, scene);
            lastCubeX = reflectRoot.position.x;
            lastCubeZ = reflectRoot.position.z;
            if (reflectRoot.quaternion) lastCubeQuat.copy(reflectRoot.quaternion);
            cubeFaceIdx = 0;
            reflectionDirty = false;
          } finally {
            reflectRoot.visible = wasVisible;
            renderer.setRenderTarget(prevTarget);
            renderer.shadowMap.needsUpdate = prevShadowNeeds;
          }
        } else if (shouldRefreshFace) {
          const faceCam = cubeCamera.children[cubeFaceIdx];
          if (faceCam) {
            const prevShadowNeeds = renderer.shadowMap.needsUpdate;
            const prevTarget = renderer.getRenderTarget();
            const prevAutoClear = renderer.autoClear;
            const wasVisible = reflectRoot.visible;
            try {
              reflectRoot.visible = false;
              renderer.shadowMap.needsUpdate = false;
              renderer.autoClear = true;
              _reflOffset.set(0, 0.72, 0).add(reflectRoot.position);
              cubeCamera.position.copy(_reflOffset);
              cubeCamera.updateMatrixWorld();
              const prevMip = cubeRT.texture.generateMipmaps;
              cubeRT.texture.generateMipmaps = cubeFaceIdx === 5;
              renderer.setRenderTarget(cubeRT, cubeFaceIdx);
              renderer.clear();
              renderer.render(scene, faceCam);
              cubeRT.texture.generateMipmaps = prevMip;
            } finally {
              reflectRoot.visible = wasVisible;
              renderer.setRenderTarget(prevTarget);
              renderer.shadowMap.needsUpdate = prevShadowNeeds;
              renderer.autoClear = prevAutoClear;
            }
          }
          cubeFaceIdx = (cubeFaceIdx + 1) % 6;
          if (cubeFaceIdx === 0) {
            lastCubeX = reflectRoot.position.x;
            lastCubeZ = reflectRoot.position.z;
            if (reflectRoot.quaternion) lastCubeQuat.copy(reflectRoot.quaternion);
          }
        }
      }

      postEffects.render(scene, camera, {
        time: SHARED_GFX_UNIFORMS.uTime.value,
        sunDir: SHARED_GFX_UNIFORMS.uSunDir.value,
        sunColor: SHARED_GFX_UNIFORMS.uSunColor.value,
        heatHaze: activeFeatureFlags.heatHaze,
        godRays: activeFeatureFlags.godRays,
        motionBlur: activeFeatureFlags.motionBlur,
        playerSpeedNorm: frameHints?.playerSpeedNorm ?? 0,
        playerBoost: frameHints?.playerBoost ?? 0,
        playerMesh: frameHints?.playerMesh ?? reflectRoot,
        playerExhausts: frameHints?.playerExhausts ?? null,
      });
    },
    invalidateShadows() {
      shadowDirty = true;
    },
    getRenderStats() {
      const info = renderer.info;
      return {
        calls: info.render?.calls || 0,
        triangles: info.render?.triangles || 0,
        geometries: info.memory?.geometries || 0,
        textures: info.memory?.textures || 0,
        programs: info.programs?.length || 0,
        dpr: renderer.getPixelRatio(),
        quality: currentQuality,
        adaptiveTier,
        gpuClass,
      };
    },
    isIntegratedGpu() {
      return lowBandwidthGpu;
    },
    handleResize,
    dispose() {
      ro?.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      activeEnvRT?.dispose();
      hdrTextureRef?.dispose();
      pmrem.dispose();
      sky.mesh.geometry.dispose();
      sky.material.dispose();
      sunLight.shadow.map?.dispose();
      csm?.dispose();
      cubeRT?.dispose();
      postEffects.dispose();
      renderer.dispose();
    },
  };
}
