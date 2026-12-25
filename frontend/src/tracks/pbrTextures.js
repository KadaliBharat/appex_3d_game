import * as THREE from 'three';
import { SHARED_GFX_UNIFORMS } from '../core/engine.js';

/**
 * Loads Poly Haven CC0 1K PBR texture sets (asphalt, grass, hillside rock-grass, concrete barrier)
 * plus generates weathered FIA kerbs, gravel traps, green tarmac runoff, racing-line rubber wear,
 * catch fencing, stadium LED displays, foliage cards, and original motorsport signage textures.
 */

function hash2d(ix, iy, seed = 1337) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function heightBufferToNormalTexture(heightBuf, size, strength = 2.0, repeatX = 1, repeatY = 1) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const out = img.data;
  for (let y = 0; y < size; y += 1) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x += 1) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heightBuf[y * size + xm] - heightBuf[y * size + xp]) * strength;
      const dy = (heightBuf[ym * size + x] - heightBuf[yp * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1.0);
      const idx = (y * size + x) * 4;
      out[idx] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 2;
  return tex;
}

function configureTex(tex, { isColor = false, repeatX = 1, repeatY = 1, anisotropy = isColor ? 4 : 2 } = {}) {
  if (!tex) return null;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.userData = { ...(tex.userData || {}), sharedTexture: true };
  return tex;
}

let _cachedPBRTexturesPromise = null;

export function loadCircuitPBRTextures() {
  if (_cachedPBRTexturesPromise) return _cachedPBRTexturesPromise;
  const loader = new THREE.TextureLoader();

  const safeLoad = async (url, opts) => {
    try {
      const tex = await loader.loadAsync(url);
      return configureTex(tex, opts);
    } catch {
      return null;
    }
  };

  _cachedPBRTexturesPromise = Promise.all([
    safeLoad('./textures/pbr/asphalt_track_diff_1k.jpg', { isColor: true, repeatX: 4.5, repeatY: 880 }),
    safeLoad('./textures/pbr/asphalt_track_nor_gl_1k.jpg', { isColor: false, repeatX: 4.5, repeatY: 880 }),
    safeLoad('./textures/pbr/asphalt_track_rough_1k.jpg', { isColor: false, repeatX: 4.5, repeatY: 880 }),
    safeLoad('./textures/pbr/asphalt_track_disp_1k.jpg', { isColor: false, repeatX: 4.5, repeatY: 880 }),
    safeLoad('./textures/pbr/sparse_grass_diff_1k.jpg', { isColor: true, repeatX: 175, repeatY: 175 }),
    safeLoad('./textures/pbr/sparse_grass_nor_gl_1k.jpg', { isColor: false, repeatX: 175, repeatY: 175 }),
    safeLoad('./textures/pbr/sparse_grass_rough_1k.jpg', { isColor: false, repeatX: 175, repeatY: 175 }),
    safeLoad('./textures/pbr/aerial_grass_rock_diff_1k.jpg', { isColor: true, repeatX: 1.6, repeatY: 520 }),
    safeLoad('./textures/pbr/aerial_grass_rock_nor_gl_1k.jpg', { isColor: false, repeatX: 1.6, repeatY: 520 }),
    safeLoad('./textures/pbr/concrete_barrier_diff_1k.jpg', { isColor: true, repeatX: 6, repeatY: 1 }),
    safeLoad('./textures/pbr/concrete_barrier_nor_gl_1k.jpg', { isColor: false, repeatX: 6, repeatY: 1 }),
    safeLoad('./textures/pbr/concrete_barrier_disp_1k.jpg', { isColor: false, repeatX: 6, repeatY: 1 }),
  ])
    .then(
      ([
        asphaltDiff,
        asphaltNorm,
        asphaltRough,
        asphaltDisp,
        grassDiff,
        grassNorm,
        grassRough,
        rockGrassDiff,
        rockGrassNorm,
        concreteDiff,
        concreteNorm,
        concreteDisp,
      ]) => ({
        asphalt: { map: asphaltDiff, normalMap: asphaltNorm, roughnessMap: asphaltRough, displacementMap: asphaltDisp },
        grass: { map: grassDiff, normalMap: grassNorm, roughnessMap: grassRough },
        hillside: { map: rockGrassDiff, normalMap: rockGrassNorm },
        concrete: { map: concreteDiff, normalMap: concreteNorm, displacementMap: concreteDisp },
      })
    )
    .catch((err) => {
      _cachedPBRTexturesPromise = null;
      throw err;
    });

  return _cachedPBRTexturesPromise;
}

/**
 * Weathered red & white FIA apex kerb texture with rubber tire scuffs and concrete grain.
 */
export function createKerbTexture() {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Alternating painted red & weathered white blocks
  ctx.fillStyle = '#c81e22';
  ctx.fillRect(0, 0, size, size * 0.5);
  ctx.fillStyle = '#e6e8ec';
  ctx.fillRect(0, size * 0.5, size, size * 0.5);

  // Subtle concrete wear, painted chips & bitumen joint lines
  for (let i = 0; i < 420; i += 1) {
    const x = hash2d(i, 1, 31) * size;
    const y = hash2d(i, 2, 31) * size;
    const r = 1 + hash2d(i, 3, 31) * 4;
    ctx.fillStyle = hash2d(i, 4, 31) > 0.5 ? 'rgba(20, 22, 26, 0.24)' : 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(x, y, r, r * 0.8);
  }

  // Diagonal dark tire rubber scuffs across raised kerb crest
  for (let k = 0; k < 5; k += 1) {
    ctx.save();
    ctx.translate(size * (0.28 + k * 0.09), 0);
    ctx.rotate(0.12);
    ctx.fillStyle = `rgba(12, 14, 18, ${0.14 + (k % 2) * 0.12})`;
    ctx.fillRect(0, -10, 12, size + 20);
    ctx.restore();
  }

  // Outer bevel shadow seam
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fillRect(0, 0, size, 4);
  ctx.fillRect(0, size * 0.5 - 2, size, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Painted white track boundary lines, feathered rubbered-in racing groove, tar seal seams, and fine aggregate grain.
 */
export function createRoadMarkingsTexture(size = 1024) {
  if (typeof document === 'undefined') return null;
  const w = size;
  const h = size * 2;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);

  // Broad feathered dark rubber racing-line buildup along left & right wheel paths (zero hard seams)
  for (const cx of [w * 0.30, w * 0.70]) {
    const g = ctx.createLinearGradient(cx - w * 0.16, 0, cx + w * 0.16, 0);
    g.addColorStop(0, 'rgba(8, 10, 14, 0)');
    g.addColorStop(0.5, 'rgba(8, 10, 14, 0.34)');
    g.addColorStop(1, 'rgba(8, 10, 14, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - w * 0.16, 0, w * 0.32, h);
  }

  // Soft radial-feathered asphalt surface wear variations (eliminates boxy patch borders)
  for (let i = 0; i < 48; i += 1) {
    const px = hash2d(i, 1, 909) * w * 0.76 + w * 0.12;
    const py = hash2d(i, 2, 909) * h;
    const rx = 28 + hash2d(i, 3, 909) * 64;
    const dark = hash2d(i, 5, 909) > 0.45;
    const rg = ctx.createRadialGradient(px, py, 2, px, py, rx);
    rg.addColorStop(0, dark ? 'rgba(8, 10, 14, 0.14)' : 'rgba(130, 138, 152, 0.06)');
    rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(px, py, rx, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle wavy longitudinal bitumen tar sealant seams
  ctx.strokeStyle = 'rgba(6, 8, 12, 0.32)';
  ctx.lineWidth = 2.5;
  for (const seamX of [w * 0.24, w * 0.50, w * 0.76]) {
    ctx.beginPath();
    for (let y = 0; y <= h; y += 32) {
      const wob = Math.sin(y * 0.015 + seamX * 0.02) * 3.5;
      if (y === 0) ctx.moveTo(seamX + wob, y);
      else ctx.lineTo(seamX + wob, y);
    }
    ctx.stroke();
  }

  // Twin braking rubber skid streaks
  for (let i = 0; i < 12; i += 1) {
    const sy = hash2d(i, 7, 404) * h * 0.78;
    const sx = w * (0.24 + hash2d(i, 8, 404) * 0.48);
    const len = 70 + hash2d(i, 9, 404) * 140;
    const sg = ctx.createLinearGradient(0, sy, 0, sy + len);
    sg.addColorStop(0, 'rgba(8, 10, 14, 0)');
    sg.addColorStop(0.25, 'rgba(8, 10, 14, 0.28)');
    sg.addColorStop(0.8, 'rgba(8, 10, 14, 0.22)');
    sg.addColorStop(1, 'rgba(8, 10, 14, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(sx, sy, 5, len);
    ctx.fillRect(sx + 26, sy + 8, 5, len * 0.92);
  }

  // Fine high-frequency mineral aggregate micro-specks across tarmac width
  for (let i = 0; i < 4200; i += 1) {
    const gx = hash2d(i, 11, 55) * w;
    const gy = hash2d(i, 12, 55) * h;
    ctx.fillStyle = hash2d(i, 13, 55) > 0.52 ? 'rgba(215, 222, 232, 0.06)' : 'rgba(0, 0, 0, 0.14)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Crisp FIA solid white track boundary edge lines + subtle dark painted apron margin
  ctx.fillStyle = 'rgba(10, 12, 16, 0.35)';
  ctx.fillRect(0, 0, 18, h);
  ctx.fillRect(w - 18, 0, 18, h);
  ctx.fillStyle = 'rgba(244, 247, 250, 0.94)';
  ctx.fillRect(16, 0, 22, h);
  ctx.fillRect(w - 38, 0, 22, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 95);
  tex.anisotropy = 8;
  return tex;
}

/**
 * FIA emerald-green painted outer tarmac runoff texture with diagonal chevron accent bands.
 */
export function createGreenRunoffTexture(size = 256) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0d7c4a';
  ctx.fillRect(0, 0, size, size);

  // Subtle asphalt grain under green paint + rubber scuffs
  for (let i = 0; i < 1100; i += 1) {
    const x = hash2d(i, 1, 612) * size;
    const y = hash2d(i, 2, 612) * size;
    ctx.fillStyle = hash2d(i, 3, 612) > 0.5 ? 'rgba(6, 48, 28, 0.25)' : 'rgba(40, 168, 108, 0.18)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Painted white border line along outer edge of green runoff apron
  ctx.fillStyle = 'rgba(235, 240, 245, 0.72)';
  ctx.fillRect(size - 10, 0, 6, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Raked Mediterranean sand & rounded pea-gravel trap texture.
 */
export function createGravelTexture(size = 256) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#9c8669';
  ctx.fillRect(0, 0, size, size);

  // Concentric tractor rake ridges
  for (let x = 0; x < size; x += 8) {
    ctx.fillStyle = 'rgba(58, 44, 30, 0.14)';
    ctx.fillRect(x, 0, 3, size);
    ctx.fillStyle = 'rgba(220, 200, 175, 0.10)';
    ctx.fillRect(x + 3, 0, 2, size);
  }

  // Individual gravel stones
  for (let i = 0; i < 2400; i += 1) {
    const gx = hash2d(i, 1, 808) * size;
    const gy = hash2d(i, 2, 808) * size;
    const sz = 1.2 + hash2d(i, 3, 808) * 2.2;
    const v = hash2d(i, 4, 808);
    ctx.fillStyle = v > 0.65 ? '#baa588' : v > 0.3 ? '#877258' : '#685641';
    ctx.fillRect(gx, gy, sz, sz);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Alpha-tested galvanized steel spectator catch fence mesh texture.
 */
export function createCatchFenceTexture(size = 128) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);

  // Vertical & diagonal steel wire weave
  ctx.strokeStyle = 'rgba(195, 208, 224, 0.85)';
  ctx.lineWidth = 2;
  const step = 16;
  for (let x = -size; x < size * 2; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + size * 0.5, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + size * 0.5, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  // Horizontal tension steel cables
  ctx.fillStyle = 'rgba(148, 163, 184, 0.92)';
  ctx.fillRect(0, 4, size, 4);
  ctx.fillRect(0, size * 0.5 - 2, size, 4);
  ctx.fillRect(0, size - 6, size, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Stadium jumbo LED timing & leaderboard screen texture.
 */
export function createTimingBoardTexture(width = 512, height = 256) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#e11d48';
  ctx.fillRect(0, 0, width, 42);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 22px Arial Black, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX GRAND PRIX  ·  LIVE TIMING', 18, 21);

  const rows = [
    ['1', 'GT3  BMW', '1:28.412', '#38bdf8'],
    ['2', 'SCU  FER', '+0.248', '#ef4444'],
    ['3', 'SQD  LAM', '+0.615', '#22c55e'],
    ['4', 'AMG  MER', '+1.102', '#94a3b8'],
    ['5', 'END  BEN', '+1.840', '#f8fafc'],
    ['6', 'MUL  FRD', '+2.390', '#3b82f6'],
  ];

  ctx.font = '700 20px monospace';
  rows.forEach(([pos, name, gap, col], idx) => {
    const y = 68 + idx * 30;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
    ctx.fillRect(14, y - 12, width - 28, 24);
    ctx.fillStyle = col;
    ctx.fillRect(14, y - 12, 6, 24);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`${pos}   ${name}`, 30, y);
    ctx.fillStyle = idx === 0 ? '#fde047' : '#38bdf8';
    ctx.fillText(gap, width - 132, y);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

let _cachedFlakeNormal = null;
/**
 * Fine metallic flake normal map for sports-car clearcoat paint reflections.
 */
/**
 * Injects cotangent-space Parallax Occlusion Mapping (POM) driven cleanly by
 * SHARED_GFX_UNIFORMS (uPomDepth / uPomSteps) with zero runtime recompiles.
 */
export function applyParallaxOcclusionShader(mat, heightTex, { depthScale = 1.0, key = 'pom' } = {}) {
  if (!mat || !heightTex) return mat;
  const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|apex-pom-${key}`;
  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uPomHeightMap = { value: heightTex };
    shader.uniforms.uPomDepth = SHARED_GFX_UNIFORMS.uPomDepth;
    shader.uniforms.uPomSteps = SHARED_GFX_UNIFORMS.uPomSteps;
    shader.uniforms.uPomScale = { value: depthScale };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPomHeightMap;
        uniform float uPomDepth;
        uniform float uPomSteps;
        uniform float uPomScale;
        vec2 _computePomOffset(vec2 uv, vec3 viewPos, vec3 surfNormal) {
          float depth = uPomDepth * uPomScale;
          if (depth <= 0.0005 || uPomSteps < 1.0) return vec2(0.0);
          float camDist = length(viewPos);
          if (camDist > 95.0) return vec2(0.0);
          float distFade = 1.0 - smoothstep(45.0, 95.0, camDist);
          depth *= distFade;
          vec3 dp1 = dFdx(-viewPos);
          vec3 dp2 = dFdy(-viewPos);
          vec2 duv1 = dFdx(uv);
          vec2 duv2 = dFdy(uv);
          vec3 dp2perp = cross(dp2, surfNormal);
          vec3 dp1perp = cross(surfNormal, dp1);
          vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
          vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
          float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
          mat3 TBN = mat3(T * invmax, B * invmax, surfNormal);
          vec3 vDirTS = normalize(transpose(TBN) * normalize(viewPos));
          int numSteps = int(clamp(uPomSteps, 2.0, 14.0));
          float layerDepth = 1.0 / float(numSteps);
          vec2 P = (vDirTS.xy / max(0.22, abs(vDirTS.z))) * depth;
          vec2 deltaUv = P / float(numSteps);
          vec2 curUv = uv;
          float curH = 1.0 - texture2D(uPomHeightMap, curUv).r;
          float curLayer = 0.0;
          for (int i = 0; i < 14; i++) {
            if (i >= numSteps || curLayer >= curH) break;
            curUv -= deltaUv;
            curH = 1.0 - texture2D(uPomHeightMap, curUv).r;
            curLayer += layerDepth;
          }
          vec2 prevUv = curUv + deltaUv;
          float afterD = curH - curLayer;
          float beforeD = (1.0 - texture2D(uPomHeightMap, prevUv).r) - (curLayer - layerDepth);
          float w = clamp(afterD / max(0.0001, afterD - beforeD), 0.0, 1.0);
          vec2 finalUv = mix(curUv, prevUv, w);
          return finalUv - uv;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `vec2 _pomOffset = vec2(0.0);
        #ifdef USE_MAP
          _pomOffset = _computePomOffset(vMapUv, vViewPosition, normalize(vNormal));
          vec4 sampledDiffuseColor = texture2D( map, vMapUv + _pomOffset );
          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace('texture2D( normalMap, vNormalMapUv )', 'texture2D( normalMap, vNormalMapUv + _pomOffset )')
      .replace('texture2D( roughnessMap, vRoughnessMapUv )', 'texture2D( roughnessMap, vRoughnessMapUv + _pomOffset )');
  };
  return mat;
}

export function createCarPaintFlakeNormalMap(size = 128) {
  if (_cachedFlakeNormal || typeof document === 'undefined') return _cachedFlakeNormal;
  const heightBuf = new Float32Array(size * size);
  for (let i = 0; i < size * size; i += 1) {
    heightBuf[i] = hash2d(i % size, Math.floor(i / size), 991);
  }
  const tex = heightBufferToNormalTexture(heightBuf, size, 0.32, 8, 8);
  if (tex) tex.userData = { ...(tex.userData || {}), sharedTexture: true };
  _cachedFlakeNormal = tex;
  return _cachedFlakeNormal;
}

/**
 * Dilates opaque RGB pixel colors outward into fully transparent texels so WebGL bilinear
 * and mipmap filtering never produces dark soot halos around alpha-tested foliage silhouettes.
 */
function bleedAlphaColor(ctx, size, fallbackR = 46, fallbackG = 66, fallbackB = 34) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  let copy = new Uint8ClampedArray(d);

  for (let pass = 0; pass < 3; pass += 1) {
    const next = new Uint8ClampedArray(copy);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const idx = (y * size + x) * 4;
        if (copy[idx + 3] >= 24) continue;

        let sr = 0;
        let sg = 0;
        let sb = 0;
        let count = 0;
        for (let oy = -1; oy <= 1; oy += 1) {
          const ny = y + oy;
          if (ny < 0 || ny >= size) continue;
          for (let ox = -1; ox <= 1; ox += 1) {
            const nx = x + ox;
            if (nx < 0 || nx >= size) continue;
            const nIdx = (ny * size + nx) * 4;
            if (copy[nIdx + 3] >= 24) {
              sr += copy[nIdx];
              sg += copy[nIdx + 1];
              sb += copy[nIdx + 2];
              count += 1;
            }
          }
        }
        if (count > 0) {
          next[idx] = Math.round(sr / count);
          next[idx + 1] = Math.round(sg / count);
          next[idx + 2] = Math.round(sb / count);
        } else if (pass === 2) {
          next[idx] = fallbackR;
          next[idx + 1] = fallbackG;
          next[idx + 2] = fallbackB;
        }
      }
    }
    copy = next;
  }

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 24) {
      d[i] = copy[i];
      d[i + 1] = copy[i + 1];
      d[i + 2] = copy[i + 2];
    } else {
      // Preserve crisp silhouette coverage down mipmap chain
      d[i + 3] = Math.min(255, Math.round(d[i + 3] * 1.08));
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Tileable weathered tree bark diffuse + height-derived normal texture pair.
 * Supports species variants: 'oak' (default/maple), 'birch', 'pine', 'acacia' (also cypress).
 */
export function createBarkTextures(size = 256, variant = 'oak') {
  if (typeof document === 'undefined') return { map: null, normalMap: null };
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { map: null, normalMap: null };

  const img = ctx.createImageData(size, size);
  const out = img.data;
  const heightBuf = new Float32Array(size * size);
  const isBirch = variant === 'birch';
  const isPine = variant === 'pine';
  const isFibrous = variant === 'acacia' || variant === 'cypress';

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const angle = u * Math.PI * 2;
      const vAngle = v * Math.PI * 2;
      let hVal;
      let r;
      let g;
      let b;

      if (isBirch) {
        // Horizontal papery birch layers + dark charcoal lenticel eyes/slashes
        const paper =
          Math.sin(vAngle * 9 + Math.sin(angle * 3) * 0.4) * 0.16 +
          (hash2d(x >> 2, y, 421) - 0.5) * 0.18;
        const lenticelWave = hash2d((u * 14) | 0, (v * 34) | 0, 433);
        const stripMask = Math.sin(vAngle * 18 + hash2d(0, y >> 1, 439) * 3.1) > 0.72;
        const eyeCut = lenticelWave > 0.79 && Math.sin(angle * 5 + lenticelWave * 9.0) > 0.15;
        const isDarkMark = eyeCut || (stripMask && hash2d(x >> 3, y >> 1, 443) > 0.52);

        hVal = Math.max(0, Math.min(1, 0.72 + paper - (isDarkMark ? 0.42 : 0)));
        const tone = 206 + (hash2d(x, y, 449) - 0.5) * 26 + Math.sin(vAngle * 6) * 8;
        if (isDarkMark) {
          r = 44 + hash2d(x, y, 457) * 22;
          g = 41 + hash2d(x, y, 461) * 20;
          b = 38 + hash2d(x, y, 463) * 18;
        } else {
          r = tone + 6;
          g = tone + 3;
          b = tone - 4;
        }
      } else if (isPine) {
        // Plated reddish-brown Scots/Alpine pine bark scales
        const plate =
          Math.sin(angle * 6 + Math.sin(vAngle * 4) * 1.1) * 0.36 +
          Math.sin(vAngle * 8 + Math.cos(angle * 3) * 0.9) * 0.32 +
          Math.sin(angle * 19 + vAngle * 5) * 0.14;
        const grain = (hash2d(x, y, 467) - 0.5) * 0.24;
        hVal = Math.max(0, Math.min(1, 0.55 + plate * 0.36 + grain * 0.28));
        const plateHi = Math.pow(hVal, 1.15);
        r = 68 + plateHi * 88;
        g = 46 + plateHi * 60;
        b = 36 + plateHi * 44;
      } else {
        // Vertical diamond furrows for Oak/Maple or fine fibrous ridges for Acacia/Cypress
        const freqA = isFibrous ? 11 : 7;
        const freqB = isFibrous ? 23 : 15;
        const furrow =
          Math.sin(angle * freqA + Math.sin(vAngle * 2) * (isFibrous ? 0.5 : 0.95)) * 0.44 +
          Math.sin(angle * freqB - Math.cos(vAngle * 3) * 0.65) * 0.30 +
          Math.sin(angle * 31 + vAngle * 4) * 0.14;
        const grain = (hash2d(x, y, 409) - 0.5) * 0.22 + (hash2d(x >> 1, y >> 2, 419) - 0.5) * 0.26;
        hVal = Math.max(0, Math.min(1, 0.54 + furrow * 0.34 + grain * 0.32));
        const crevice = Math.pow(hVal, 1.25);
        if (isFibrous) {
          r = 82 + crevice * 78;
          g = 75 + crevice * 70;
          b = 64 + crevice * 60;
        } else {
          r = 78 + crevice * 86;
          g = 67 + crevice * 74;
          b = 56 + crevice * 62;
        }
        const lichen = hash2d(x >> 2, y >> 2, 503);
        if (lichen > 0.83 && hVal > 0.5) {
          r = r * 0.72 + 118 * 0.28;
          g = g * 0.72 + 128 * 0.28;
          b = b * 0.72 + 96 * 0.28;
        }
      }

      heightBuf[y * size + x] = hVal;
      const idx = (y * size + x) * 4;
      out[idx] = Math.max(0, Math.min(255, Math.round(r)));
      out[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      out[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const normalMap = heightBufferToNormalTexture(heightBuf, size, isBirch ? 1.15 : 1.95, 1, 1);
  return { map, normalMap };
}

/**
 * Stratified limestone/granite boulder texture with hairline mineral fractures & moss specks.
 */
export function createRockTexture(size = 256) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const out = img.data;
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const strata = Math.sin((u * 3 + v * 7) * Math.PI * 2) * 0.14 + Math.sin(v * Math.PI * 12) * 0.08;
      const grit = (hash2d(x, y, 613) - 0.5) * 0.16 + (hash2d(x >> 2, y >> 2, 617) - 0.5) * 0.22;
      const tone = Math.max(0.28, Math.min(1.0, 0.62 + strata + grit));
      const idx = (y * size + x) * 4;
      out[idx] = Math.round(146 * tone);
      out[idx + 1] = Math.round(140 * tone);
      out[idx + 2] = Math.round(128 * tone);
      out[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = 4;
  return tex;
}

const FOLIAGE_PALETTES = {
  oak: {
    twig: '#514132',
    inner: ['#2b451f', '#345225'],
    leaves: ['#2e4b21', '#456a2c', '#5b8139', '#739848'],
    bleed: [54, 84, 38],
  },
  maple: {
    twig: '#5a4033',
    inner: ['#33501f', '#3d5e24'],
    leaves: ['#355720', '#51792c', '#6c9237', '#89a742'],
    bleed: [64, 92, 40],
  },
  birch: {
    twig: '#6f695e',
    inner: ['#3b5929', '#486832'],
    leaves: ['#3f5d2c', '#5a7e39', '#759946', '#8fb155'],
    bleed: [70, 102, 46],
  },
  acacia: {
    twig: '#6a5e4d',
    inner: ['#384f26', '#445e2e'],
    leaves: ['#3e572a', '#557034', '#6b8640', '#819a4c'],
    bleed: [62, 84, 42],
  },
  cypress: {
    twig: '#3a3126',
    inner: ['#1c361e', '#244426'],
    leaves: ['#1e3920', '#2b4d2b', '#385f35', '#497240'],
    bleed: [36, 62, 34],
  },
  bush: {
    twig: '#4f4132',
    inner: ['#2f491f', '#3c5727'],
    leaves: ['#365023', '#4f6e30', '#67873e', '#7e9c49'],
    bleed: [58, 86, 40],
  },
};

function pickShadeColor(palette, shade) {
  if (shade < 0.26) return palette[0];
  if (shade < 0.56) return palette[1];
  if (shade < 0.84) return palette[2];
  return palette[3];
}

function drawOakLeaf(ctx, leafL, leafW) {
  ctx.beginPath();
  ctx.moveTo(-leafL, 0);
  ctx.bezierCurveTo(-leafL * 0.55, -leafW * 1.1, -leafL * 0.2, -leafW * 0.45, 0, -leafW);
  ctx.bezierCurveTo(leafL * 0.25, -leafW * 0.5, leafL * 0.65, -leafW * 1.05, leafL, 0);
  ctx.bezierCurveTo(leafL * 0.65, leafW * 1.05, leafL * 0.25, leafW * 0.5, 0, leafW);
  ctx.bezierCurveTo(-leafL * 0.2, leafW * 0.45, -leafL * 0.55, leafW * 1.1, -leafL, 0);
  ctx.fill();
}

function drawMapleLeaf(ctx, radius) {
  ctx.beginPath();
  ctx.moveTo(-radius * 0.35, 0);
  ctx.lineTo(-radius * 0.72, -radius * 0.55);
  ctx.lineTo(-radius * 0.16, -radius * 0.32);
  ctx.lineTo(0, -radius * 1.02);
  ctx.lineTo(radius * 0.16, -radius * 0.32);
  ctx.lineTo(radius * 0.76, -radius * 0.52);
  ctx.lineTo(radius * 0.35, 0);
  ctx.lineTo(radius * 0.76, radius * 0.52);
  ctx.lineTo(radius * 0.16, radius * 0.32);
  ctx.lineTo(0, radius * 1.02);
  ctx.lineTo(-radius * 0.16, radius * 0.32);
  ctx.lineTo(-radius * 0.72, radius * 0.55);
  ctx.closePath();
  ctx.fill();
}

export const ATLAS_SPECIES_ORDER = Object.freeze(['oak', 'maple', 'pine', 'birch', 'acacia', 'cypress']);

function paintFoliageToContext(ctx, ox, oy, size, species) {
  const k = size / 512;
  const cx = ox + size * 0.5;
  const cy = oy + (species === 'bush' ? size * 0.54 : size * 0.50);

  if (species === 'grass') {
    const blades = 240;
    for (let i = 0; i < blades; i += 1) {
      const bx = ox + size * (0.05 + hash2d(i, 1, 907) * 0.90);
      const bh = size * (0.36 + hash2d(i, 2, 907) * 0.56);
      const lean = (hash2d(i, 3, 907) - 0.5) * size * 0.28;
      const bw = (2.4 + hash2d(i, 4, 907) * 3.0) * k;
      const shade = hash2d(i, 5, 907);

      const grad = ctx.createLinearGradient(bx, oy + size, bx + lean, oy + size - bh);
      if (shade < 0.35) {
        grad.addColorStop(0, '#2a3d1c');
        grad.addColorStop(1, '#587833');
      } else if (shade < 0.75) {
        grad.addColorStop(0, '#334a21');
        grad.addColorStop(1, '#6f913f');
      } else {
        grad.addColorStop(0, '#3e5324');
        grad.addColorStop(1, '#8ca84d');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bx - bw, oy + size * 0.99);
      ctx.quadraticCurveTo(bx + lean * 0.38 - bw * 0.35, oy + size - bh * 0.55, bx + lean, oy + size - bh);
      ctx.quadraticCurveTo(bx + lean * 0.38 + bw * 0.45, oy + size - bh * 0.52, bx + bw, oy + size * 0.99);
      ctx.closePath();
      ctx.fill();
    }
    for (let f = 0; f < 24; f += 1) {
      const fx = ox + size * (0.12 + hash2d(f, 1, 919) * 0.76);
      const fy = oy + size * (0.16 + hash2d(f, 2, 919) * 0.40);
      ctx.fillStyle = hash2d(f, 3, 919) > 0.45 ? '#c4bf74' : '#e5e0c3';
      ctx.beginPath();
      ctx.arc(fx, fy, (1.8 + hash2d(f, 4, 919) * 2.0) * k, 0, Math.PI * 2);
      ctx.fill();
    }
    return [64, 92, 42];
  }

  if (species === 'pine') {
    ctx.strokeStyle = '#4a3527';
    ctx.lineCap = 'round';
    for (let b = 0; b < 9; b += 1) {
      const ang = (b / 9) * Math.PI * 2 + (hash2d(b, 1, 91) - 0.5) * 0.34;
      const bLen = size * (0.31 + hash2d(b, 2, 91) * 0.11);
      ctx.lineWidth = Math.max(1.6, (4.8 - b * 0.12) * k);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * bLen, cy + Math.sin(ang) * bLen);
      ctx.stroke();
    }

    // Fine lacy conifer needle fascicles (no flat opaque inner blobs)
    for (let i = 0; i < 1650; i += 1) {
      const lobe = Math.floor(hash2d(i, 7, 173) * 9);
      const lobeAng = (lobe / 9) * Math.PI * 2;
      const radialT = Math.pow(hash2d(i, 1, 173), 0.78);
      const r = radialT * size * (0.39 + 0.07 * Math.sin(lobeAng * 5));
      const ang = lobeAng + (hash2d(i, 2, 173) - 0.5) * 0.75;
      const lx = cx + Math.cos(ang) * r;
      const ly = cy + Math.sin(ang) * r;
      const sprayLen = (10 + (1 - radialT * 0.25) * 13 + hash2d(i, 3, 173) * 7) * k;
      const dir = ang + (hash2d(i, 4, 173) - 0.5) * 0.52;
      const shade = hash2d(i, 5, 173) * 0.65 + radialT * 0.35;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(dir);
      ctx.strokeStyle =
        shade < 0.28 ? '#233f21' : shade < 0.56 ? '#33572c' : shade < 0.82 ? '#497037' : '#618845';
      ctx.lineWidth = Math.max(1.0, 1.9 * k);
      for (let n = -3; n <= 3; n += 1) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(n * 0.24) * sprayLen, Math.sin(n * 0.24) * sprayLen);
        ctx.stroke();
      }
      ctx.restore();
    }
    return [52, 82, 42];
  }

  const pal = FOLIAGE_PALETTES[species] || FOLIAGE_PALETTES.oak;
  const isBirch = species === 'birch';
  const isBush = species === 'bush';
  const isMaple = species === 'maple';
  const isAcacia = species === 'acacia';
  const isCypress = species === 'cypress';

  // Delicate woody twig forks visible through sky perforations inside the spray
  ctx.strokeStyle = pal.twig;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.4, (isBirch || isAcacia ? 2.8 : 4.0) * k);
  const branchCount = isCypress ? 7 : 9;
  for (let b = 0; b < branchCount; b += 1) {
    const ang = isCypress
      ? -Math.PI * 0.5 + (b / (branchCount - 1) - 0.5) * 1.45
      : (b / branchCount) * Math.PI * 2 + hash2d(b, 3, 73) * 0.38;
    const len = size * (isBirch ? 0.35 : isAcacia ? 0.38 : 0.31);
    const mx = cx + Math.cos(ang + 0.16) * len * 0.55;
    const my = cy + Math.sin(ang + 0.16) * len * 0.55;
    const ex = cx + Math.cos(ang) * len;
    const ey = cy + Math.sin(ang) * len;
    ctx.beginPath();
    ctx.moveTo(cx, cy + size * (isCypress ? 0.24 : 0.04));
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
    // Sub-twig fork
    ctx.lineWidth = Math.max(0.9, 1.8 * k);
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx + Math.cos(ang - 0.55) * len * 0.42, my + Math.sin(ang - 0.55) * len * 0.42);
    ctx.stroke();
    ctx.lineWidth = Math.max(1.4, (isBirch || isAcacia ? 2.8 : 4.0) * k);
  }

  // Dense multi-scale crisp leaves with jagged natural outer lobes & light sky gaps (zero inner solid blobs)
  const leafCount = isAcacia ? 1550 : isCypress ? 1280 : isBirch ? 1050 : isMaple ? 1150 : 1320;
  const radScale = isBush ? 0.43 : 0.45;
  const lobeCount = isBirch || isMaple ? 6 : 5;
  for (let i = 0; i < leafCount; i += 1) {
    const u = hash2d(i, 1, 71);
    const ang = hash2d(i, 2, 71) * Math.PI * 2;
    const lobeMod = isCypress ? 0.88 : 0.78 + 0.22 * Math.cos(ang * lobeCount + 0.6);
    const r = Math.pow(u, 0.62) * size * radScale * lobeMod;
    const lx = cx + Math.cos(ang) * r * (isCypress ? 0.58 : isAcacia ? 1.06 : 1.0);
    const ly = cy + Math.sin(ang) * r * (isBush ? 0.82 : isAcacia ? 0.66 : isCypress ? 1.08 : 0.94);
    const radialT = r / (size * radScale);
    const shade = hash2d(i, 4, 71) * 0.65 + radialT * 0.35;

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(
      isCypress
        ? -Math.PI * 0.5 + (hash2d(i, 6, 71) - 0.5) * 0.58
        : ang + (hash2d(i, 6, 71) - 0.5) * 1.45
    );
    ctx.fillStyle = pickShadeColor(pal.leaves, shade);

    if (isAcacia) {
      const frondLen = (7 + hash2d(i, 3, 71) * 7) * k;
      ctx.beginPath();
      ctx.ellipse(0, 0, frondLen, frondLen * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (isCypress) {
      const plumeL = (9 + hash2d(i, 3, 71) * 8) * k;
      ctx.beginPath();
      ctx.moveTo(-plumeL * 0.45, 0);
      ctx.quadraticCurveTo(0, -plumeL * 0.30, plumeL, 0);
      ctx.quadraticCurveTo(0, plumeL * 0.30, -plumeL * 0.45, 0);
      ctx.fill();
    } else if (isMaple) {
      const radius = (8 + hash2d(i, 3, 71) * 7.5) * k;
      drawMapleLeaf(ctx, radius);
    } else if (species === 'oak') {
      const leafL = (9.5 + hash2d(i, 3, 71) * 9.5) * k;
      drawOakLeaf(ctx, leafL, leafL * 0.56);
    } else {
      const leafL = (isBirch ? 7.5 : 9.5) * k + hash2d(i, 3, 71) * (isBirch ? 8 : 10) * k;
      const leafW = leafL * (isBirch ? 0.48 : 0.56);
      ctx.beginPath();
      ctx.moveTo(-leafL, 0);
      ctx.quadraticCurveTo(0, -leafW, leafL, 0);
      ctx.quadraticCurveTo(0, leafW, -leafL, 0);
      ctx.fill();
    }

    if (shade > 0.74 && !isAcacia && !isCypress) {
      ctx.strokeStyle = 'rgba(215, 232, 165, 0.22)';
      ctx.lineWidth = Math.max(0.7, 1.0 * k);
      ctx.beginPath();
      ctx.moveTo(-5 * k, 0);
      ctx.lineTo(5 * k, 0);
      ctx.stroke();
    }
    ctx.restore();
  }
  return pal.bleed;
}

function paintImpostorToContext(ctx, ox, oy, size, species) {
  const k = size / 256;
  const pal = FOLIAGE_PALETTES[species] || FOLIAGE_PALETTES.oak;
  const isBirch = species === 'birch';
  const isAcacia = species === 'acacia';
  const isCypress = species === 'cypress';
  const isPine = species === 'pine';
  const cx = ox + size * 0.5;

  ctx.lineCap = 'round';
  ctx.strokeStyle = isBirch ? '#dcd8ce' : isPine ? '#543c2e' : '#584b3d';
  if (isBirch) {
    for (const dx of [-6 * k, 6 * k]) {
      ctx.lineWidth = 5.5 * k;
      ctx.beginPath();
      ctx.moveTo(cx + dx * 0.35, oy + size * 0.98);
      ctx.lineTo(cx + dx * 1.6, oy + size * 0.34);
      ctx.stroke();
      ctx.strokeStyle = '#312f2c';
      ctx.lineWidth = 1.5 * k;
      for (let t = 0; t < 6; t += 1) {
        const ty = oy + size * (0.42 + t * 0.085);
        ctx.beginPath();
        ctx.moveTo(cx + dx - 3 * k, ty);
        ctx.lineTo(cx + dx + 3 * k, ty);
        ctx.stroke();
      }
      ctx.strokeStyle = '#dcd8ce';
    }
  } else {
    ctx.lineWidth = (isPine ? 7.5 : isAcacia ? 8.5 : isCypress ? 6.5 : 10) * k;
    ctx.beginPath();
    ctx.moveTo(cx, oy + size * 0.98);
    ctx.lineTo(cx, oy + size * (isAcacia ? 0.38 : 0.34));
    ctx.stroke();
    if (isAcacia) {
      ctx.lineWidth = 4.5 * k;
      for (const bx of [-42, -14, 18, 42]) {
        ctx.beginPath();
        ctx.moveTo(cx, oy + size * 0.44);
        ctx.lineTo(cx + bx * k, oy + size * 0.25);
        ctx.stroke();
      }
    } else if (!isCypress) {
      ctx.lineWidth = 4.0 * k;
      for (const bx of [-28, 28]) {
        ctx.beginPath();
        ctx.moveTo(cx, oy + size * 0.52);
        ctx.lineTo(cx + bx * k, oy + size * 0.32);
        ctx.stroke();
      }
    }
  }

  const leafColors = isPine ? ['#223e20', '#31542a', '#466c35', '#5a8242'] : pal.leaves;
  // Crisp botanical stipple clusters (never smooth cartoon circles)
  const totalDabs = isPine ? 540 : isCypress ? 460 : 620;
  for (let i = 0; i < totalDabs; i += 1) {
    let x = 128;
    let y = 96;
    let shade = 0.5;
    if (isPine) {
      const h = hash2d(i, 1, 701);
      y = 22 + h * 172;
      const tierWave = 0.72 + 0.28 * Math.sin(h * Math.PI * 9);
      const spread = (8 + h * 68) * tierWave;
      x = 128 + (hash2d(i, 2, 701) - 0.5) * spread * 1.95;
      shade = (1 - h) * 0.45 + hash2d(i, 4, 701) * 0.55;
    } else if (isCypress) {
      const h = hash2d(i, 1, 709);
      y = 18 + h * 192;
      const widthEnv = Math.sin(h * Math.PI) * 26 + 6;
      x = 128 + (hash2d(i, 2, 709) - 0.5) * widthEnv * 1.7;
      shade = (1 - h) * 0.42 + hash2d(i, 4, 709) * 0.58;
    } else if (isAcacia) {
      const a = hash2d(i, 1, 719) * Math.PI * 2;
      const rad = Math.sqrt(hash2d(i, 2, 719));
      x = 128 + Math.cos(a) * rad * 102;
      y = 58 + Math.sin(a) * rad * 24 - hash2d(i, 3, 719) * 14;
      shade = (1 - (y - 30) / 56) * 0.5 + hash2d(i, 5, 719) * 0.5;
    } else {
      const a = hash2d(i, 1, 727) * Math.PI * 2;
      const lobe = 0.78 + 0.22 * Math.cos(a * 5 + 0.5);
      const rad = Math.sqrt(hash2d(i, 2, 727)) * lobe;
      x = 128 + Math.cos(a) * rad * (isBirch ? 62 : 84);
      y = 92 + Math.sin(a) * rad * (isBirch ? 74 : 68);
      shade = Math.max(0, (145 - y) / 115) * 0.45 + hash2d(i, 4, 727) * 0.55;
    }

    const r = (3.6 + hash2d(i, 6, 733) * 5.2) * k;
    ctx.save();
    ctx.translate(ox + x * k, oy + y * k);
    ctx.rotate(hash2d(i, 7, 733) * Math.PI);
    ctx.fillStyle = pickShadeColor(leafColors, shade);
    ctx.beginPath();
    ctx.moveTo(-r * 1.2, 0);
    ctx.quadraticCurveTo(0, -r * 0.75, r * 1.2, 0);
    ctx.quadraticCurveTo(0, r * 0.75, -r * 1.2, 0);
    ctx.fill();
    ctx.restore();
  }
  return isPine ? [48, 76, 38] : pal.bleed;
}

/**
 * High-detail botanical leaf/needle spray cluster & roadside grass textures (512px) for multi-tier organic 3D foliage cards.
 */
export function createFoliageTexture(size = 512, species = 'oak') {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const bleed = paintFoliageToContext(ctx, 0, 0, size, species);
  bleedAlphaColor(ctx, size, bleed[0], bleed[1], bleed[2]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function buildAtlasFromTiles(tileSize, drawTileFn) {
  if (typeof document === 'undefined') return null;
  const atlas = document.createElement('canvas');
  atlas.width = tileSize * 3;
  atlas.height = tileSize * 2;
  const actx = atlas.getContext('2d');
  const tile = document.createElement('canvas');
  tile.width = tileSize;
  tile.height = tileSize;
  const tctx = tile.getContext('2d');
  if (!actx || !tctx) return null;

  ATLAS_SPECIES_ORDER.forEach((sp, idx) => {
    tctx.clearRect(0, 0, tileSize, tileSize);
    const bleed = drawTileFn(tctx, 0, 0, tileSize, sp);
    bleedAlphaColor(tctx, tileSize, bleed[0], bleed[1], bleed[2]);
    actx.drawImage(tile, (idx % 3) * tileSize, Math.floor(idx / 3) * tileSize);
  });

  const tex = new THREE.CanvasTexture(atlas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Packs all 6 tree species' foliage sprays into a single 3x2 texture atlas for merged low-draw-call LOD1/LOD2 batches.
 */
export function createFoliageAtlasTexture(tileSize = 384) {
  return buildAtlasFromTiles(tileSize, paintFoliageToContext);
}

/**
 * Generates species-matched alpha-cutout billboard impostor textures (256px) for distant horizon forests.
 */
export function createTreeImpostorTexture(size = 256, species = 'oak') {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const bleed = paintImpostorToContext(ctx, 0, 0, size, species);
  bleedAlphaColor(ctx, size, bleed[0], bleed[1], bleed[2]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Packs all 6 tree species' impostor billboards into one 3x2 atlas for single-draw-call distant terrain forests.
 */
export function createTreeImpostorAtlasTexture(tileSize = 256) {
  return buildAtlasFromTiles(tileSize, paintImpostorToContext);
}

/**
 * Galvanized steel corrugated W-beam Armco barrier texture.
 */
export function createArmcoTexture(size = 128) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0.0, '#9aa6b4');
  grad.addColorStop(0.18, '#e2e8f0');
  grad.addColorStop(0.36, '#64748b');
  grad.addColorStop(0.52, '#cbd5e1');
  grad.addColorStop(0.72, '#475569');
  grad.addColorStop(0.88, '#d5dde7');
  grad.addColorStop(1.0, '#818f9e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Rivet seam lines
  ctx.fillStyle = 'rgba(30, 41, 59, 0.35)';
  ctx.fillRect(2, 0, 3, size);
  ctx.fillRect(size * 0.5, 0, 2, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  tex.anisotropy = 8;
  return tex;
}

/**
 * Sharp-corner FIA red & white directional chevron board texture.
 */
export function createApexChevronTexture(flipRight = false) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#d91620';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#f8fafc';
  const dir = flipRight ? 1 : -1;
  for (let x = -40; x < 296; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 32, 0);
    ctx.lineTo(x + 32 + dir * 28, 64);
    ctx.lineTo(x + 32, 128);
    ctx.lineTo(x, 128);
    ctx.lineTo(x + dir * 28, 64);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Corner braking-distance sign board (50m / 100m / 150m).
 */
export function createDistanceBoardTexture(metersText) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 118, 118);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 58px Arial Black, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(metersText), 64, 68);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Original fictional trackside sponsor banner texture generator.
 */
export function createSponsorBannerTexture(brandName, subtitle, bgHex, accentHex) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 22, 128);
  ctx.fillRect(490, 0, 22, 128);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 48px Impact, Arial Black, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(brandName, 256, 54);

  ctx.fillStyle = accentHex;
  ctx.font = '700 20px Arial, sans-serif';
  ctx.fillText(subtitle, 256, 98);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

let _cachedRotorTextures = null;
/**
 * Ventilated cross-drilled GT3 steel/carbon-ceramic brake rotor diffuse + radial normal map.
 */
export function createBrakeRotorTextures(size = 256) {
  if (_cachedRotorTextures || typeof document === 'undefined') return _cachedRotorTextures;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const out = img.data;
  const heightBuf = new Float32Array(size * size);
  const half = size * 0.5;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const rad = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const idx = (y * size + x) * 4;

      if (rad < 0.44) {
        out[idx] = 42;
        out[idx + 1] = 45;
        out[idx + 2] = 52;
        out[idx + 3] = 255;
        heightBuf[y * size + x] = 0.25;
      } else if (rad > 0.96) {
        out[idx] = 68;
        out[idx + 1] = 72;
        out[idx + 2] = 78;
        out[idx + 3] = 255;
        heightBuf[y * size + x] = 0.45;
      } else {
        const brush = Math.sin(rad * 190) * 0.06 + (hash2d(x, y, 711) - 0.5) * 0.04;
        const slotVal = Math.sin(ang * 10 + rad * 7.5);
        const isSlot = slotVal > 0.92;
        const tone = isSlot ? 0.34 : 0.72 + brush;
        out[idx] = Math.round(176 * tone);
        out[idx + 1] = Math.round(182 * tone);
        out[idx + 2] = Math.round(192 * tone);
        out[idx + 3] = 255;
        heightBuf[y * size + x] = isSlot ? 0.12 : 0.72 + brush;
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const normalMap = heightBufferToNormalTexture(heightBuf, size, 1.4, 1, 1);
  _cachedRotorTextures = { map, normalMap };
  if (map) map.userData = { ...(map.userData || {}), sharedTexture: true };
  if (normalMap) normalMap.userData = { ...(normalMap.userData || {}), sharedTexture: true };
  return _cachedRotorTextures;
}

let _cachedTireNormal = null;
/**
 * Subtle high-frequency motorsport slick rubber micro-grain normal map.
 */
export function createTireSurfaceNormalMap(size = 128) {
  if (_cachedTireNormal || typeof document === 'undefined') return _cachedTireNormal;
  const heightBuf = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fine = hash2d(x, y, 811) * 0.6 + hash2d(x >> 1, y, 823) * 0.4;
      const rib = Math.sin((x / size) * Math.PI * 16) * 0.14;
      heightBuf[y * size + x] = 0.5 + (fine - 0.5) * 0.35 + rib;
    }
  }
  _cachedTireNormal = heightBufferToNormalTexture(heightBuf, size, 0.55, 4, 4);
  if (_cachedTireNormal) _cachedTireNormal.userData = { ...(_cachedTireNormal.userData || {}), sharedTexture: true };
  return _cachedTireNormal;
}

let _cachedHeadlightPoolTex = null;
/**
 * Soft dual-beam GT3 racing headlight road projection texture.
 */
export function createHeadlightBeamTexture(size = 128) {
  if (_cachedHeadlightPoolTex || typeof document === 'undefined') return _cachedHeadlightPoolTex;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (const bx of [size * 0.34, size * 0.66]) {
    const grad = ctx.createRadialGradient(bx, size * 0.92, size * 0.02, bx, size * 0.45, size * 0.52);
    grad.addColorStop(0.0, 'rgba(244, 249, 255, 0.65)');
    grad.addColorStop(0.35, 'rgba(224, 240, 255, 0.32)');
    grad.addColorStop(0.8, 'rgba(200, 226, 255, 0.08)');
    grad.addColorStop(1.0, 'rgba(200, 226, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _cachedHeadlightPoolTex = tex;
  return _cachedHeadlightPoolTex;
}

let _cachedScratchTex = null;
/**
 * Reversible clearcoat scuff/scrape overlay texture for post-impact collision damage feedback.
 */
export function createScratchDecalTexture(size = 128) {
  if (_cachedScratchTex || typeof document === 'undefined') return _cachedScratchTex;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < 42; i += 1) {
    const y0 = size * (0.2 + hash2d(i, 1, 919) * 0.6);
    const x0 = size * (0.05 + hash2d(i, 2, 919) * 0.45);
    const len = size * (0.2 + hash2d(i, 3, 919) * 0.45);
    const dark = hash2d(i, 4, 919) > 0.42;
    ctx.strokeStyle = dark
      ? `rgba(24, 26, 32, ${0.42 + hash2d(i, 5, 919) * 0.42})`
      : `rgba(226, 232, 240, ${0.28 + hash2d(i, 6, 919) * 0.36})`;
    ctx.lineWidth = 1 + hash2d(i, 7, 919) * 2.4;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + len, y0 + (hash2d(i, 8, 919) - 0.5) * 14);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _cachedScratchTex = tex;
  return _cachedScratchTex;
}

let _cachedFlameTex = null;
let _cachedFlameCoreTex = null;

/**
 * Directional tapered racing-car afterfire outer flame plume texture.
 * Bottom of canvas (v = 0, z = 0) sits at the exhaust nozzle; top (v = 1, z > 0)
 * shoots outward into fragmented orange-amber tongues.
 */
export function createExhaustFlameTexture(size = 128) {
  if (_cachedFlameTex || typeof document === 'undefined') return _cachedFlameTex;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);

  // Outer tapered orange-red-amber jet plume silhouette
  const cx = size * 0.5;
  const jetGrad = ctx.createLinearGradient(cx, size * 0.98, cx, size * 0.02);
  jetGrad.addColorStop(0.0, 'rgba(255, 220, 140, 0.0)');
  jetGrad.addColorStop(0.08, 'rgba(255, 245, 200, 0.96)');
  jetGrad.addColorStop(0.24, 'rgba(255, 190, 65, 0.92)');
  jetGrad.addColorStop(0.55, 'rgba(255, 110, 22, 0.72)');
  jetGrad.addColorStop(0.82, 'rgba(220, 58, 12, 0.28)');
  jetGrad.addColorStop(1.0, 'rgba(180, 35, 8, 0.0)');

  // Overlapping turbulent flame tongues to avoid flat geometric cones
  const tongues = [
    { dx: 0.0, topY: 0.04, width: 0.26, alpha: 0.95 },
    { dx: -0.09, topY: 0.14, width: 0.19, alpha: 0.68 },
    { dx: 0.1, topY: 0.12, width: 0.18, alpha: 0.7 },
    { dx: -0.04, topY: 0.22, width: 0.22, alpha: 0.55 },
    { dx: 0.05, topY: 0.26, width: 0.2, alpha: 0.52 },
  ];

  for (const t of tongues) {
    ctx.save();
    ctx.globalAlpha = t.alpha;
    ctx.beginPath();
    const baseY = size * 0.95;
    const tipY = size * t.topY;
    const tipX = cx + size * t.dx;
    const halfW = size * t.width;
    ctx.moveTo(cx - halfW * 0.48, baseY);
    ctx.bezierCurveTo(
      cx - halfW * 1.05,
      size * 0.74,
      tipX - halfW * 0.55,
      size * 0.36,
      tipX,
      tipY
    );
    ctx.bezierCurveTo(
      tipX + halfW * 0.55,
      size * 0.36,
      cx + halfW * 1.05,
      size * 0.74,
      cx + halfW * 0.48,
      baseY
    );
    ctx.closePath();
    ctx.fillStyle = jetGrad;
    ctx.fill();
    ctx.restore();
  }

  // Soft golden hot core near nozzle mouth
  const rootGlow = ctx.createRadialGradient(
    cx,
    size * 0.84,
    size * 0.02,
    cx,
    size * 0.82,
    size * 0.28
  );
  rootGlow.addColorStop(0.0, 'rgba(255, 252, 230, 0.95)');
  rootGlow.addColorStop(0.45, 'rgba(255, 200, 95, 0.52)');
  rootGlow.addColorStop(1.0, 'rgba(255, 120, 30, 0.0)');
  ctx.fillStyle = rootGlow;
  ctx.fillRect(0, 0, size, size);

  // Subtle separated tip embers so tail end breaks up organically
  const embers = [
    [0.44, 0.14, 0.032],
    [0.56, 0.18, 0.028],
    [0.49, 0.08, 0.025],
    [0.39, 0.25, 0.026],
    [0.61, 0.24, 0.024],
  ];
  for (const [ex, ey, er] of embers) {
    const eg = ctx.createRadialGradient(
      size * ex,
      size * ey,
      0,
      size * ex,
      size * ey,
      size * er
    );
    eg.addColorStop(0.0, 'rgba(255, 215, 110, 0.85)');
    eg.addColorStop(0.55, 'rgba(255, 110, 28, 0.38)');
    eg.addColorStop(1.0, 'rgba(255, 80, 15, 0.0)');
    ctx.fillStyle = eg;
    ctx.beginPath();
    ctx.arc(size * ex, size * ey, size * er, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _cachedFlameTex = tex;
  return _cachedFlameTex;
}

/**
 * High-velocity electric-blue inner afterfire core with Mach shock-diamond nodes.
 */
export function createExhaustCoreTexture(size = 128) {
  if (_cachedFlameCoreTex || typeof document === 'undefined') return _cachedFlameCoreTex;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;

  const coreGrad = ctx.createLinearGradient(cx, size * 0.98, cx, size * 0.12);
  coreGrad.addColorStop(0.0, 'rgba(170, 225, 255, 0.0)');
  coreGrad.addColorStop(0.1, 'rgba(235, 250, 255, 1.0)');
  coreGrad.addColorStop(0.35, 'rgba(120, 205, 255, 0.95)');
  coreGrad.addColorStop(0.7, 'rgba(55, 140, 255, 0.65)');
  coreGrad.addColorStop(1.0, 'rgba(30, 85, 240, 0.0)');

  // Tight inner spear
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.14, size * 0.96);
  ctx.bezierCurveTo(
    cx - size * 0.24,
    size * 0.78,
    cx - size * 0.12,
    size * 0.35,
    cx,
    size * 0.12
  );
  ctx.bezierCurveTo(
    cx + size * 0.12,
    size * 0.35,
    cx + size * 0.24,
    size * 0.78,
    cx + size * 0.14,
    size * 0.96
  );
  ctx.closePath();
  ctx.fillStyle = coreGrad;
  ctx.fill();

  // Mach shock-diamond pressure nodes along the supersonic jet axis
  const diamonds = [
    { y: 0.84, rx: 0.11, ry: 0.075, alpha: 0.95 },
    { y: 0.65, rx: 0.085, ry: 0.068, alpha: 0.8 },
    { y: 0.46, rx: 0.06, ry: 0.055, alpha: 0.58 },
  ];
  for (const d of diamonds) {
    ctx.save();
    ctx.translate(cx, size * d.y);
    ctx.scale(1, d.ry / d.rx);
    const dg = ctx.createRadialGradient(0, 0, 0, 0, 0, size * d.rx);
    dg.addColorStop(0.0, `rgba(255, 255, 255, ${d.alpha})`);
    dg.addColorStop(0.42, `rgba(145, 225, 255, ${d.alpha * 0.78})`);
    dg.addColorStop(1.0, 'rgba(55, 135, 255, 0.0)');
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.arc(0, 0, size * d.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _cachedFlameCoreTex = tex;
  return _cachedFlameCoreTex;
}
