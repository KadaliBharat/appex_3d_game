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
  return tex;
}

export async function loadCircuitPBRTextures() {
  const loader = new THREE.TextureLoader();

  const safeLoad = async (url, opts) => {
    try {
      const tex = await loader.loadAsync(url);
      return configureTex(tex, opts);
    } catch {
      return null;
    }
  };

  const [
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
  ] = await Promise.all([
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
  ]);

  return {
    asphalt: { map: asphaltDiff, normalMap: asphaltNorm, roughnessMap: asphaltRough },
    grass: { map: grassDiff, normalMap: grassNorm, roughnessMap: grassRough },
    hillside: { map: rockGrassDiff, normalMap: rockGrassNorm },
    concrete: { map: concreteDiff, normalMap: concreteNorm },
  };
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

/**
 * Fine metallic flake normal map for sports-car clearcoat paint reflections.
 */
export function createCarPaintFlakeNormalMap(size = 128) {
  if (typeof document === 'undefined') return null;
  const heightBuf = new Float32Array(size * size);
  for (let i = 0; i < size * size; i += 1) {
    heightBuf[i] = hash2d(i % size, Math.floor(i / size), 991);
  }
  return heightBufferToNormalTexture(heightBuf, size, 0.32, 8, 8);
}

/**
 * High-detail botanical leaf/needle cluster textures (512px) for instanced organic trees & shrubs.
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
  const cy = size * 0.52;

  if (species === 'pine') {
    // Central woody branch stems radiating outward + upward
    ctx.strokeStyle = '#4a3320';
    ctx.lineWidth = Math.max(1.5, 4 * k);
    for (let b = 0; b < 9; b += 1) {
      const ang = -Math.PI * 0.88 + (b / 8) * Math.PI * 0.76 - Math.PI * 0.0;
      const bLen = size * (0.28 + hash2d(b, 2, 81) * 0.14);
      ctx.beginPath();
      ctx.moveTo(cx, size * 0.78);
      ctx.lineTo(cx + Math.cos(ang) * bLen, size * 0.52 + Math.sin(ang) * bLen);
      ctx.stroke();
    }
    // Layered sunlit conifer needle clusters forming lush natural pine boughs
    for (let i = 0; i < 620; i += 1) {
      const yFrac = hash2d(i, 1, 173); // 0 top .. 1 bottom
      const coneHalfW = (0.08 + yFrac * 0.40) * size;
      const lx = cx + (hash2d(i, 2, 173) - 0.5) * 2 * coneHalfW;
      const ly = size * (0.09 + yFrac * 0.78);
      const sprayLen = (15 + hash2d(i, 3, 173) * 22) * k;
      const ang = (hash2d(i, 4, 173) - 0.5) * Math.PI * 0.95 - Math.PI * 0.5;
      const shade = hash2d(i, 5, 173);

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(ang);
      ctx.strokeStyle =
        shade < 0.25 ? '#1b3d1b' : shade < 0.56 ? '#2d5d26' : shade < 0.84 ? '#417d33' : '#5e9e42';
      ctx.lineWidth = Math.max(1.2, 2.5 * k);
      for (let n = -3; n <= 3; n += 1) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(n * 0.23) * sprayLen, Math.sin(n * 0.23) * sprayLen);
        ctx.stroke();
      }
      ctx.restore();
    }
  } else {
    // Crooked woodland oak branches
    ctx.strokeStyle = '#47321f';
    ctx.lineWidth = Math.max(2, 6 * k);
    for (let b = 0; b < 7; b += 1) {
      const ang = (b / 7) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy + size * 0.15);
      ctx.lineTo(cx + Math.cos(ang) * size * 0.26, cy + Math.sin(ang) * size * 0.22);
      ctx.stroke();
    }
    const count = species === 'bush' ? 420 : 660;
    const radScale = species === 'bush' ? 0.40 : 0.45;
    for (let i = 0; i < count; i += 1) {
      const r = Math.sqrt(hash2d(i, 1, 71)) * size * radScale;
      const ang = hash2d(i, 2, 71) * Math.PI * 2;
      const lx = cx + Math.cos(ang) * r;
      const ly = cy + Math.sin(ang) * r * (species === 'bush' ? 0.78 : 0.92);
      const leafR = (8 + hash2d(i, 3, 71) * 15) * k;
      const shade = hash2d(i, 4, 71);

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(ang + hash2d(i, 6, 71) * 0.8);
      if (shade < 0.26) {
        ctx.fillStyle = species === 'bush' ? '#254a1b' : '#1f4419';
      } else if (shade < 0.62) {
        ctx.fillStyle = species === 'bush' ? '#447228' : '#376a24';
      } else if (shade < 0.86) {
        ctx.fillStyle = species === 'bush' ? '#669536' : '#588c31';
      } else {
        ctx.fillStyle = species === 'bush' ? '#84af46' : '#77a840';
      }
      ctx.globalAlpha = 0.94;
      ctx.beginPath();
      ctx.moveTo(-leafR, 0);
      ctx.quadraticCurveTo(0, -leafR * 0.82, leafR, 0);
      ctx.quadraticCurveTo(0, leafR * 0.82, -leafR, 0);
      ctx.fill();
      ctx.restore();
    }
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
