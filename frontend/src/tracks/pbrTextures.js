import * as THREE from 'three';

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
    safeLoad('./textures/pbr/sparse_grass_diff_1k.jpg', { isColor: true, repeatX: 175, repeatY: 175 }),
    safeLoad('./textures/pbr/sparse_grass_nor_gl_1k.jpg', { isColor: false, repeatX: 175, repeatY: 175 }),
    safeLoad('./textures/pbr/sparse_grass_rough_1k.jpg', { isColor: false, repeatX: 175, repeatY: 175 }),
    safeLoad('./textures/pbr/aerial_grass_rock_diff_1k.jpg', { isColor: true, repeatX: 1.6, repeatY: 520 }),
    safeLoad('./textures/pbr/aerial_grass_rock_nor_gl_1k.jpg', { isColor: false, repeatX: 1.6, repeatY: 520 }),
    safeLoad('./textures/pbr/concrete_barrier_diff_1k.jpg', { isColor: true, repeatX: 6, repeatY: 1 }),
    safeLoad('./textures/pbr/concrete_barrier_nor_gl_1k.jpg', { isColor: false, repeatX: 6, repeatY: 1 }),
  ])
    .then(
      ([
        asphaltDiff,
        asphaltNorm,
        asphaltRough,
        grassDiff,
        grassNorm,
        grassRough,
        rockGrassDiff,
        rockGrassNorm,
        concreteDiff,
        concreteNorm,
      ]) => ({
        asphalt: { map: asphaltDiff, normalMap: asphaltNorm, roughnessMap: asphaltRough },
        grass: { map: grassDiff, normalMap: grassNorm, roughnessMap: grassRough },
        hillside: { map: rockGrassDiff, normalMap: rockGrassNorm },
        concrete: { map: concreteDiff, normalMap: concreteNorm },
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
 * Tileable weathered tree bark diffuse + height-derived normal texture pair (natural ash-brown & moss).
 */
export function createBarkTextures(size = 256) {
  if (typeof document === 'undefined') return { map: null, normalMap: null };
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { map: null, normalMap: null };

  const img = ctx.createImageData(size, size);
  const out = img.data;
  const heightBuf = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      // Seamless vertical bark furrows + fine horizontal lenticel grain
      const angle = u * Math.PI * 2;
      const vAngle = v * Math.PI * 2;
      const furrow =
        Math.sin(angle * 7 + Math.sin(vAngle * 2) * 0.9) * 0.45 +
        Math.sin(angle * 15 - Math.cos(vAngle * 3) * 0.7) * 0.30 +
        Math.sin(angle * 29 + vAngle * 4) * 0.15;
      const grain = (hash2d(x, y, 409) - 0.5) * 0.22 + (hash2d(x >> 1, y >> 2, 419) - 0.5) * 0.28;
      const hVal = Math.max(0, Math.min(1, 0.54 + furrow * 0.34 + grain * 0.32));
      heightBuf[y * size + x] = hVal;

      // Natural sunlit weathered grey-umber bark palette so ridges read clearly against foliage & sky
      const crevice = Math.pow(hVal, 1.25);
      let r = 88 + crevice * 94;
      let g = 78 + crevice * 82;
      let b = 67 + crevice * 70;

      // Subtle lichen / moss speckles along bark plates
      const lichen = hash2d(x >> 2, y >> 2, 503);
      if (lichen > 0.82 && hVal > 0.48) {
        r = r * 0.72 + 124 * 0.28;
        g = g * 0.72 + 132 * 0.28;
        b = b * 0.72 + 102 * 0.28;
      }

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

  const normalMap = heightBufferToNormalTexture(heightBuf, size, 1.85, 1, 1);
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

/**
 * High-detail botanical leaf/needle spray cluster textures (512px) for multi-tier organic 3D foliage cards.
 */
export function createFoliageTexture(size = 512, species = 'oak') {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const k = size / 512;
  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;
  const cy = species === 'bush' ? size * 0.54 : size * 0.50;

  if (species === 'pine') {
    // Central woody conifer shoot hub + dark needle depth core so bough tufts look dense & full
    ctx.strokeStyle = '#3b2f24';
    ctx.lineCap = 'round';
    for (let b = 0; b < 7; b += 1) {
      const ang = (b / 7) * Math.PI * 2 + (hash2d(b, 1, 91) - 0.5) * 0.35;
      const bLen = size * (0.28 + hash2d(b, 2, 91) * 0.11);
      ctx.lineWidth = Math.max(1.8, (4.8 - b * 0.15) * k);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * bLen, cy + Math.sin(ang) * bLen);
      ctx.stroke();
    }

    // Soft scalloped inner spruce silhouette cushion (natural forest tone, avoids ink-black ACES crush)
    for (let i = 0; i < 190; i += 1) {
      const r = Math.sqrt(hash2d(i, 1, 161)) * size * 0.30;
      const ang = hash2d(i, 2, 161) * Math.PI * 2;
      const tx = cx + Math.cos(ang) * r;
      const ty = cy + Math.sin(ang) * r * 0.92;
      const tr = (12 + hash2d(i, 3, 161) * 14) * k;
      ctx.fillStyle = hash2d(i, 4, 161) > 0.45 ? '#2f4926' : '#3a572d';
      ctx.beginPath();
      ctx.arc(tx, ty, tr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Rich radiating spruce needle fans from shadowed inner green to warm alpine olive needle tips
    for (let i = 0; i < 920; i += 1) {
      const lobe = Math.floor(hash2d(i, 7, 173) * 7);
      const lobeAng = (lobe / 7) * Math.PI * 2;
      const radialT = Math.pow(hash2d(i, 1, 173), 0.72);
      const r = radialT * size * (0.37 + 0.06 * Math.sin(lobeAng * 5));
      const ang = lobeAng + (hash2d(i, 2, 173) - 0.5) * 0.85;
      const lx = cx + Math.cos(ang) * r;
      const ly = cy + Math.sin(ang) * r;
      const sprayLen = (11 + (1 - radialT * 0.3) * 14 + hash2d(i, 3, 173) * 8) * k;
      const dir = ang + (hash2d(i, 4, 173) - 0.5) * 0.55;
      const shade = hash2d(i, 5, 173) * 0.65 + radialT * 0.35;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(dir);
      ctx.strokeStyle =
        shade < 0.28
          ? '#2d4725'
          : shade < 0.56
            ? '#3e5e31'
            : shade < 0.82
              ? '#52753d'
              : '#698d4b';
      ctx.lineWidth = Math.max(1.2, 2.3 * k);
      for (let n = -2; n <= 2; n += 1) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(n * 0.28) * sprayLen, Math.sin(n * 0.28) * sprayLen);
        ctx.stroke();
      }
      ctx.restore();
    }
    bleedAlphaColor(ctx, size, 62, 92, 48);
  } else {
    const isBirch = species === 'birch';
    const isBush = species === 'bush';
    // Branching woody twig armature radiating from bouquet center
    ctx.strokeStyle = isBirch ? '#6e685c' : '#574839';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, (isBirch ? 3.2 : 4.5) * k);
    const branchCount = isBirch ? 8 : 7;
    for (let b = 0; b < branchCount; b += 1) {
      const ang = (b / branchCount) * Math.PI * 2 + hash2d(b, 3, 73) * 0.35;
      const len = size * (isBirch ? 0.32 : 0.28);
      ctx.beginPath();
      ctx.moveTo(cx, cy + size * 0.06);
      ctx.quadraticCurveTo(
        cx + Math.cos(ang + 0.18) * len * 0.55,
        cy + Math.sin(ang + 0.18) * len * 0.55,
        cx + Math.cos(ang) * len,
        cy + Math.sin(ang) * len
      );
      ctx.stroke();
    }

    // Inner organic sub-clump depth leaves (natural shaded moss-olive backdrop)
    const innerCount = isBirch ? 130 : isBush ? 180 : 210;
    for (let i = 0; i < innerCount; i += 1) {
      const r = Math.sqrt(hash2d(i, 1, 79)) * size * (isBirch ? 0.28 : 0.31);
      const ang = hash2d(i, 2, 79) * Math.PI * 2;
      const lx = cx + Math.cos(ang) * r;
      const ly = cy + Math.sin(ang) * r * (isBush ? 0.82 : 0.94);
      const lr = (11 + hash2d(i, 3, 79) * 14) * k;
      ctx.fillStyle = isBirch ? '#3c582b' : isBush ? '#3b5626' : '#324d23';
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Scalloped multi-lobe leaf cluster sprays with natural midrib detail
    const leafCount = isBirch ? 780 : isBush ? 820 : 980;
    const radScale = isBush ? 0.41 : 0.43;
    const lobeCount = isBirch ? 6 : 5;
    for (let i = 0; i < leafCount; i += 1) {
      const u = hash2d(i, 1, 71);
      const ang = hash2d(i, 2, 71) * Math.PI * 2;
      const lobeMod = 0.84 + 0.16 * Math.cos(ang * lobeCount + 0.6);
      const r = Math.pow(u, 0.58) * size * radScale * lobeMod;
      const lx = cx + Math.cos(ang) * r;
      const ly = cy + Math.sin(ang) * r * (isBush ? 0.82 : 0.94);
      const leafL = (isBirch ? 9 : 11) * k + hash2d(i, 3, 71) * (isBirch ? 9 : 12) * k;
      const leafW = leafL * (isBirch ? 0.48 : 0.58);
      const radialT = r / (size * radScale);
      const shade = hash2d(i, 4, 71) * 0.65 + radialT * 0.35;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(ang + (hash2d(i, 6, 71) - 0.5) * 1.3);
      if (isBirch) {
        ctx.fillStyle =
          shade < 0.25 ? '#3f5d2c' : shade < 0.56 ? '#5a7b38' : shade < 0.84 ? '#749646' : '#8cab53';
      } else if (isBush) {
        ctx.fillStyle =
          shade < 0.25 ? '#3a5425' : shade < 0.58 ? '#537032' : shade < 0.85 ? '#6b8940' : '#809b4b';
      } else {
        ctx.fillStyle =
          shade < 0.25 ? '#335023' : shade < 0.56 ? '#496c30' : shade < 0.85 ? '#60853d' : '#789b4b';
      }
      ctx.beginPath();
      ctx.moveTo(-leafL, 0);
      ctx.quadraticCurveTo(0, -leafW, leafL, 0);
      ctx.quadraticCurveTo(0, leafW, -leafL, 0);
      ctx.fill();

      // Subtle central leaf midrib highlight on outer sunlit leaves
      if (shade > 0.72) {
        ctx.strokeStyle = 'rgba(205, 224, 150, 0.22)';
        ctx.lineWidth = Math.max(0.8, 1.2 * k);
        ctx.beginPath();
        ctx.moveTo(-leafL * 0.65, 0);
        ctx.lineTo(leafL * 0.65, 0);
        ctx.stroke();
      }
      ctx.restore();
    }
    bleedAlphaColor(ctx, size, isBirch ? 70 : 54, isBirch ? 102 : 84, isBirch ? 46 : 38);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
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
/**
 * Crisp blue-orange exhaust backfire pop flash sprite texture.
 */
export function createExhaustFlameTexture(size = 64) {
  if (_cachedFlameTex || typeof document === 'undefined') return _cachedFlameTex;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.03, size * 0.5, size * 0.5, size * 0.48);
  grad.addColorStop(0.0, 'rgba(255, 250, 235, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 165, 55, 0.92)');
  grad.addColorStop(0.58, 'rgba(95, 165, 255, 0.52)');
  grad.addColorStop(1.0, 'rgba(40, 80, 220, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _cachedFlameTex = tex;
  return _cachedFlameTex;
}
