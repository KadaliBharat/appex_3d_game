import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export const QUALITY_PRESETS = Object.freeze({
  auto: { label: 'AUTO', maxDpr: 1.0, shadowSize: 768, shadows: true, envIntensity: 0.96, fogDensity: 0.00080, cameraFar: 740, shadowInterval: 4 },
  low: { label: 'LOW', maxDpr: 0.75, shadowSize: 512, shadows: false, envIntensity: 0.68, fogDensity: 0.00105, cameraFar: 540, shadowInterval: 0 },
  medium: { label: 'MEDIUM', maxDpr: 0.88, shadowSize: 768, shadows: true, envIntensity: 0.94, fogDensity: 0.00084, cameraFar: 740, shadowInterval: 5 },
  high: { label: 'HIGH', maxDpr: 1.35, shadowSize: 2048, shadows: true, envIntensity: 1.18, fogDensity: 0.00062, cameraFar: 1150, shadowInterval: 1 },
});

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
  let lastShadowX = 0;
  let lastShadowZ = 108;
  let shadowFrame = 0;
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
    const effShadowSize = preset.shadowSize || 768;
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
    sunLight.color.setHex(theme.sunColor);
    sunLight.intensity = theme.sunIntensity;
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
    const effShadowSize = preset.shadowSize || 768;
    scene.environmentIntensity = preset.envIntensity * (currentLighting === 'sunset' ? 0.68 : 1.0);
    scene.fog.density = preset.fogDensity;
    if (camera.far !== effFar) {
      camera.far = effFar;
      camera.updateProjectionMatrix();
    }
    // Keep shadowMap.enabled and sunLight.castShadow constant in 'auto' mode to avoid runtime shader recompiles
    if (sunLight.castShadow !== shadowsEnabled) sunLight.castShadow = shadowsEnabled;
    if (renderer.shadowMap.enabled !== shadowsEnabled) renderer.shadowMap.enabled = shadowsEnabled;

    if (sunLight.shadow.mapSize.width !== effShadowSize) {
      sunLight.shadow.mapSize.set(effShadowSize, effShadowSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
    shadowDirty = shadowsEnabled;
  };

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
    },
    updateShadowFocus(x, z) {
      updateSunTarget(x, z);
    },
    render(periodicShadow = true) {
      if (contextLost) return;
      shadowFrame += 1;
      const baseInterval = preset.shadowInterval;
      const interval =
        currentQuality === 'auto' && baseInterval > 0
          ? baseInterval + adaptiveTier * 2
          : baseInterval;
      const shadowsOn = resolveShadowsEnabled();
      if (shadowsOn && (shadowDirty || (periodicShadow && interval > 0 && shadowFrame % interval === 0))) {
        applySunTarget(pendingShadowX, pendingShadowZ);
        renderer.shadowMap.needsUpdate = true;
        shadowDirty = false;
      }
      renderer.render(scene, camera);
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
      renderer.dispose();
    },
  };
}
