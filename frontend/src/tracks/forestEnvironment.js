import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { SHARED_GFX_UNIFORMS } from '../core/engine.js';
import {
  ATLAS_SPECIES_ORDER,
  createBarkTextures,
  createFoliageTexture,
  createTreeImpostorAtlasTexture,
} from './pbrTextures.js';
import { sampleTerrainHillHeight, seededRand } from './circuitData.js';

export const TREE_SPECIES = ATLAS_SPECIES_ORDER;
export const GRASS_SPECIES_IDS = Object.freeze([
  'grass_short',
  'grass_medium',
  'grass_tall_wild',
  'grass_dense_cluster',
  'grass_mondo',
  'grass_timothy',
  'grass_rushes',
  'grass_lemongrass',
  'ground_cover',
]);
export const LOD_THRESHOLDS = Object.freeze({
  lod0Max: 34,
  lod1Max: 76,
  lod2Max: 120,
  shadowMax: 24,
  bushMax: 54,
  grassNearMax: 20,
  grassMax: 34,
  hysteresis: 14,
});

const _tmpTan = new THREE.Vector3();
const _tmpRef = new THREE.Vector3();
const _tmpSide = new THREE.Vector3();
const _tmpBi = new THREE.Vector3();
const _tmpColA = new THREE.Color();
const _tmpColB = new THREE.Color();
const _tmpColC = new THREE.Color();
const _clEuler = new THREE.Euler();
const _clQuat = new THREE.Quaternion();
const _clVec = new THREE.Vector3();
const _projScreenMat = new THREE.Matrix4();
const _camInvMat = new THREE.Matrix4();
const _camFrustum = new THREE.Frustum();
const _lastLodQuat = new THREE.Quaternion();

function createEmptyGeoBuf() {
  return { pos: [], norm: [], uv: [], col: [], idx: [] };
}

function finalizeGeoBuf(buf) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
  geo.setIndex(buf.idx);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Extrudes a tapered trunk or branch limb along control points with basal root buttress flare.
 */
function pushTaperedLimb(buf, pts, radii, radialSegs, colBaseHex, colTopHex, uvScaleY = 1.6, seed = 1) {
  const baseVert = buf.pos.length / 3;
  _tmpColA.setHex(colBaseHex);
  _tmpColB.setHex(colTopHex);

  let lenAccum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(pts.length - 1, i + 1)];
    _tmpTan.set(pNext[0] - pPrev[0], pNext[1] - pPrev[1], pNext[2] - pPrev[2]);
    if (_tmpTan.lengthSq() < 1e-6) _tmpTan.set(0, 1, 0);
    _tmpTan.normalize();

    if (i > 0) {
      lenAccum += Math.hypot(p[0] - pPrev[0], p[1] - pPrev[1], p[2] - pPrev[2]);
    }
    _tmpRef.set(Math.abs(_tmpTan.y) > 0.92 ? 1 : 0, Math.abs(_tmpTan.y) > 0.92 ? 0 : 1, 0);
    _tmpSide.crossVectors(_tmpRef, _tmpTan).normalize();
    _tmpBi.crossVectors(_tmpTan, _tmpSide).normalize();

    const t = i / Math.max(1, pts.length - 1);
    _tmpColC.copy(_tmpColA).lerp(_tmpColB, t);
    const rad = radii[i];
    const isRootRing = i <= 1;

    for (let s = 0; s <= radialSegs; s += 1) {
      const uFrac = s / radialSegs;
      const ang = uFrac * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const fluted = isRootRing
        ? 1.0 + (1 - i * 0.45) * 0.20 * Math.sin(ang * 4 + seed)
        : 1.0 + 0.05 * Math.cos(ang * 3 + i + seed);
      const r = rad * fluted;

      const nx = _tmpSide.x * ca + _tmpBi.x * sa;
      const ny = _tmpSide.y * ca + _tmpBi.y * sa;
      const nz = _tmpSide.z * ca + _tmpBi.z * sa;

      buf.pos.push(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r);
      buf.norm.push(nx, ny, nz);
      buf.uv.push(uFrac * 2.0, lenAccum * uvScaleY * 0.25);
      buf.col.push(_tmpColC.r, _tmpColC.g, _tmpColC.b);
    }
  }

  const ringStride = radialSegs + 1;
  for (let i = 0; i < pts.length - 1; i += 1) {
    for (let s = 0; s < radialSegs; s += 1) {
      const a = baseVert + i * ringStride + s;
      const b = a + 1;
      const c = a + ringStride;
      const d = c + 1;
      buf.idx.push(a, c, b, b, c, d);
    }
  }
}

/**
 * Appends a cupped front+back botanical foliage spray with spherical crown normals and radial AO.
 */
function pushArchedCluster(
  buf,
  {
    cx,
    cy,
    cz,
    yaw = 0,
    pitch = 0,
    roll = 0,
    w = 2.2,
    h = 2.0,
    arch = 0.34,
    crownCenterY = 4.8,
    crownRadius = 2.8,
    aoInner = 0.56,
    aoOuter = 1.08,
    tintHex = 0xffffff,
  }
) {
  _clEuler.set(pitch, yaw, roll, 'YXZ');
  _clQuat.setFromEuler(_clEuler);
  _tmpColA.setHex(tintHex);

  const corners = [
    [-0.5, -0.5, 0, 0, -0.4],
    [0.5, -0.5, 1, 0, -0.4],
    [0.5, 0.5, 1, 1, -0.4],
    [-0.5, 0.5, 0, 1, -0.4],
    [0.0, 0.0, 0.5, 0.5, 0.28],
  ];
  const verts = [];
  for (let vi = 0; vi < corners.length; vi += 1) {
    const [lu, lv, uf, vf, cupScale] = corners[vi];
    _clVec.set(lu * w, lv * h, cupScale * arch).applyQuaternion(_clQuat);

    const wx = cx + _clVec.x;
    const wy = cy + _clVec.y;
    const wz = cz + _clVec.z;

    const dy = wy - crownCenterY;
    let nx = wx * 0.86;
    let ny = dy * 1.12 + crownRadius * 0.44;
    let nz = wz * 0.86;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    const radial = Math.min(1, Math.hypot(wx, dy * 0.82, wz) / Math.max(0.5, crownRadius));
    const skyBias = Math.max(0, Math.min(1, (dy / Math.max(0.5, crownRadius)) * 0.48 + 0.56));
    const ao = aoInner + (aoOuter - aoInner) * Math.max(0, Math.min(1, radial * 0.56 + skyBias * 0.44));

    verts.push({
      wx,
      wy,
      wz,
      nx,
      ny,
      nz,
      u: uf,
      v: vf,
      r: _tmpColA.r * ao,
      g: _tmpColA.g * ao,
      b: _tmpColA.b * ao,
    });
  }

  const frontBase = buf.pos.length / 3;
  for (const v of verts) {
    buf.pos.push(v.wx, v.wy, v.wz);
    buf.norm.push(v.nx, v.ny, v.nz);
    buf.uv.push(v.u, v.v);
    buf.col.push(v.r, v.g, v.b);
  }
  buf.idx.push(
    frontBase + 0, frontBase + 1, frontBase + 4,
    frontBase + 1, frontBase + 2, frontBase + 4,
    frontBase + 2, frontBase + 3, frontBase + 4,
    frontBase + 3, frontBase + 0, frontBase + 4
  );

  const backBase = buf.pos.length / 3;
  for (const v of verts) {
    buf.pos.push(v.wx, v.wy, v.wz);
    buf.norm.push(v.nx, v.ny, v.nz);
    buf.uv.push(v.u, v.v);
    buf.col.push(v.r * 0.94, v.g * 0.95, v.b * 0.95);
  }
  buf.idx.push(
    backBase + 0, backBase + 4, backBase + 1,
    backBase + 1, backBase + 4, backBase + 2,
    backBase + 2, backBase + 4, backBase + 3,
    backBase + 3, backBase + 4, backBase + 0
  );
}

function buildAerialCanopyCapTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  // Organic scalloped leafy canopy disc shaded sunlit center -> rich moss rim
  const lobes = 9;
  ctx.save();
  ctx.translate(32, 32);
  ctx.beginPath();
  for (let i = 0; i <= 48; i += 1) {
    const a = (i / 48) * Math.PI * 2;
    const r = 24 + Math.sin(a * lobes) * 3.2 + Math.cos(a * 5 + 0.8) * 2.1;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const grad = ctx.createRadialGradient(-4, -5, 3, 0, 0, 30);
  grad.addColorStop(0, '#5ea142');
  grad.addColorStop(0.55, '#3b7d31');
  grad.addColorStop(1, '#234d21');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds single camera-facing cylindrical billboard unit quad (2 tris = 6 indices, zero X-cross seam).
 */
function buildImpostorGeometry(width = 1.0, height = 1.0) {
  const buf = createEmptyGeoBuf();
  const hw = width * 0.5;
  const corners = [
    [-hw, -height * 0.02, 0, 0],
    [hw, -height * 0.02, 1, 0],
    [hw, height * 0.98, 1, 1],
    [-hw, height * 0.98, 0, 1],
  ];
  for (const [lx, y, u, v] of corners) {
    buf.pos.push(lx, y, 0);
    buf.norm.push(0, 0.72, 0.69);
    buf.uv.push(u, v);
    buf.col.push(1, 1, 1);
  }
  buf.idx.push(0, 1, 2, 0, 2, 3);
  return finalizeGeoBuf(buf);
}

function buildTrunkBranchHierarchy(trunkPts, trunkRadii, boughs, detailLevel, colBase, colTop, seed) {
  const trunkBuf = createEmptyGeoBuf();
  const radialSegs = detailLevel === 0 ? 7 : detailLevel === 1 ? 5 : 4;
  const pts =
    detailLevel === 2
      ? [trunkPts[0], trunkPts[Math.floor(trunkPts.length * 0.5)], trunkPts[trunkPts.length - 1]]
      : trunkPts;
  const rads =
    detailLevel === 2
      ? [trunkRadii[0], trunkRadii[Math.floor(trunkRadii.length * 0.5)], trunkRadii[trunkRadii.length - 1]]
      : trunkRadii;
  pushTaperedLimb(trunkBuf, pts, rads, radialSegs, colBase, colTop, 2.0, seed);

  if (detailLevel <= 1) {
    const branchSegs = detailLevel === 0 ? 5 : 4;
    boughs.forEach((bough, bIdx) => {
      pushTaperedLimb(trunkBuf, bough.pts, bough.radii, branchSegs, colBase, colTop, 1.5, seed + bIdx * 5);
      if (detailLevel === 0 && bough.twigs) {
        bough.twigs.forEach((twig, tIdx) => {
          pushTaperedLimb(trunkBuf, twig.pts, twig.radii, 4, colTop, colTop, 1.2, seed + bIdx * 11 + tIdx);
        });
      }
    });
  }
  return finalizeGeoBuf(trunkBuf);
}

function buildMultiLobeCrown(lobes, crownCenterY, crownRadius, detailLevel, seedShift = 0) {
  const crownBuf = createEmptyGeoBuf();
  let seedIdx = seedShift;
  const countFactor = detailLevel === 0 ? 1.0 : detailLevel === 1 ? 0.45 : 0.22;
  const sizeBoost = detailLevel === 0 ? 1.0 : detailLevel === 1 ? 1.24 : 1.46;

  for (const lobe of lobes) {
    const n = Math.max(1, Math.round(lobe.n * countFactor));
    for (let k = 0; k < n; k += 1) {
      seedIdx += 1;
      const a = (k / n) * Math.PI * 2 + seededRand(seedIdx, 7) * 0.7;
      const rad = lobe.r * (0.45 + seededRand(seedIdx, 11) * 0.65);
      pushArchedCluster(crownBuf, {
        cx: lobe.cx + Math.cos(a) * rad,
        cy: lobe.cy + (seededRand(seedIdx, 13) - 0.45) * (lobe.dy ?? 1.0),
        cz: lobe.cz + Math.sin(a) * rad,
        yaw: a + seededRand(seedIdx, 19) * 0.9,
        pitch: (lobe.pitchBase ?? 0) + (seededRand(seedIdx, 23) - 0.5) * (lobe.pitchVar ?? 0.8),
        roll: (seededRand(seedIdx, 29) - 0.5) * 0.45,
        w: lobe.w * sizeBoost * (0.86 + seededRand(seedIdx, 31) * 0.28),
        h: lobe.h * sizeBoost * (0.86 + seededRand(seedIdx, 37) * 0.28),
        arch: lobe.arch ?? 0.40,
        crownCenterY,
        crownRadius,
        aoInner: 0.58,
        aoOuter: 1.08,
      });
    }
  }
  return finalizeGeoBuf(crownBuf);
}

function buildOakVariant(variant, detailLevel) {
  const spread = variant === 0 ? 1.0 : 0.88;
  const hScale = variant === 0 ? 1.0 : 1.14;
  const trunkPts = [
    [0, -0.55, 0],
    [0.03, 0.35, -0.02],
    [0.08 * (variant ? -1 : 1), 1.45 * hScale, 0.05],
    [-0.04, 2.55 * hScale, 0.07],
  ];
  const trunkRadii = [0.36, 0.24, 0.19, 0.145];
  const boughs = [
    {
      pts: [[-0.02, 2.3 * hScale, 0.05], [0.58 * spread, 3.2 * hScale, 0.42 * spread], [1.18 * spread, 3.9 * hScale, 0.78 * spread]],
      radii: [0.115, 0.072, 0.028],
      twigs: [{ pts: [[0.85 * spread, 3.55 * hScale, 0.58 * spread], [1.35 * spread, 4.35 * hScale, 0.25 * spread]], radii: [0.038, 0.015] }],
    },
    {
      pts: [[-0.02, 2.35 * hScale, 0.04], [-0.62 * spread, 3.3 * hScale, 0.32 * spread], [-1.25 * spread, 4.05 * hScale, 0.52 * spread]],
      radii: [0.11, 0.068, 0.026],
      twigs: [{ pts: [[-0.85 * spread, 3.65 * hScale, 0.40 * spread], [-1.15 * spread, 4.55 * hScale, -0.15 * spread]], radii: [0.036, 0.014] }],
    },
    {
      pts: [[-0.02, 2.4 * hScale, 0.02], [0.24 * spread, 3.4 * hScale, -0.64 * spread], [0.52 * spread, 4.25 * hScale, -1.25 * spread]],
      radii: [0.105, 0.065, 0.025],
    },
    {
      pts: [[-0.03, 2.45 * hScale, 0.02], [-0.32 * spread, 3.7 * hScale, -0.24 * spread], [-0.48 * spread, 4.7 * hScale, -0.45 * spread]],
      radii: [0.095, 0.058, 0.024],
    },
  ];
  const lobes = [
    { cx: 0, cy: 5.0 * hScale, cz: 0, w: 2.95 * spread, h: 2.60, n: 8, r: 0.96 },
    { cx: 1.52 * spread, cy: 4.15 * hScale, cz: 0.92 * spread, w: 2.65 * spread, h: 2.25, n: 7, r: 0.88 },
    { cx: -1.48 * spread, cy: 4.25 * hScale, cz: 0.62 * spread, w: 2.62 * spread, h: 2.25, n: 7, r: 0.84 },
    { cx: 0.54 * spread, cy: 4.35 * hScale, cz: -1.38 * spread, w: 2.60 * spread, h: 2.25, n: 7, r: 0.84 },
    { cx: -0.62 * spread, cy: 4.50 * hScale, cz: -1.08 * spread, w: 2.52 * spread, h: 2.18, n: 6, r: 0.80 },
    { cx: -0.25, cy: 6.0 * hScale, cz: -0.18, w: 2.50 * spread, h: 2.12, n: 6, r: 0.74 },
  ];
  return {
    trunkGeo: buildTrunkBranchHierarchy(trunkPts, trunkRadii, boughs, detailLevel, 0x9c9d89, 0xb8ad9c, 21 + variant * 13),
    crownGeo: buildMultiLobeCrown(lobes, 4.7 * hScale, 3.35, detailLevel, variant * 101),
  };
}

function buildMapleVariant(variant, detailLevel) {
  const wScale = variant === 0 ? 1.0 : 0.90;
  const hScale = variant === 0 ? 1.0 : 1.12;
  const trunkPts = [
    [0, -0.55, 0],
    [-0.02, 0.35, 0.02],
    [0.04, 1.55 * hScale, -0.02],
    [0.01, 2.75 * hScale, 0.03],
  ];
  const trunkRadii = [0.29, 0.20, 0.155, 0.12];
  const boughs = [
    { pts: [[0.01, 2.45 * hScale, 0.02], [0.46, 3.7 * hScale, 0.34], [0.85, 4.8 * hScale, 0.56]], radii: [0.095, 0.056, 0.022] },
    { pts: [[0.01, 2.50 * hScale, 0.02], [-0.48, 3.8 * hScale, 0.25], [-0.88, 4.9 * hScale, 0.42]], radii: [0.092, 0.054, 0.022] },
    { pts: [[0.01, 2.55 * hScale, 0.02], [0.16, 3.9 * hScale, -0.50], [0.32, 5.05 * hScale, -0.84]], radii: [0.090, 0.054, 0.022] },
    { pts: [[0.01, 2.60 * hScale, 0.02], [-0.22, 4.1 * hScale, -0.26], [-0.30, 5.45 * hScale, -0.40]], radii: [0.088, 0.050, 0.020] },
  ];
  const lobes = [
    { cx: 0, cy: 5.35 * hScale, cz: 0, w: 2.85 * wScale, h: 2.52, n: 8, r: 0.88 },
    { cx: 1.08 * wScale, cy: 4.75 * hScale, cz: 0.74 * wScale, w: 2.45 * wScale, h: 2.22, n: 7, r: 0.76 },
    { cx: -1.10 * wScale, cy: 4.82 * hScale, cz: 0.50 * wScale, w: 2.42 * wScale, h: 2.20, n: 7, r: 0.76 },
    { cx: 0.40 * wScale, cy: 4.95 * hScale, cz: -1.04 * wScale, w: 2.42 * wScale, h: 2.20, n: 6, r: 0.74 },
    { cx: -0.28, cy: 6.45 * hScale, cz: 0.14, w: 2.30 * wScale, h: 2.08, n: 7, r: 0.66 },
  ];
  return {
    trunkGeo: buildTrunkBranchHierarchy(trunkPts, trunkRadii, boughs, detailLevel, 0xa29c8e, 0xbfb4a6, 41 + variant * 17),
    crownGeo: buildMultiLobeCrown(lobes, 5.25 * hScale, 3.05, detailLevel, 240 + variant * 89),
  };
}

function buildPineVariant(variant, detailLevel) {
  const highCrown = variant === 1;
  const hScale = highCrown ? 1.14 : 1.0;
  const trunkPts = [
    [0, -0.55, 0],
    [0.02, 0.35, 0.01],
    [0.04, 2.5 * hScale, 0.03],
    [-0.03, 5.1 * hScale, 0.05],
    [-0.05, 7.6 * hScale, -0.02],
    [0.01, 9.2 * hScale, 0.01],
  ];
  const trunkRadii = [0.26, 0.19, 0.14, 0.10, 0.055, 0.018];
  const boughs = [];
  for (let k = 0; k < 6; k += 1) {
    const a = k * 2.25 + variant * 0.9;
    const by = (highCrown ? 2.8 : 1.7) + k * 0.85 * hScale;
    const len = 0.88 - k * 0.07;
    boughs.push({
      pts: [[0, by, 0], [Math.cos(a) * len * 0.5, by - 0.08, Math.sin(a) * len * 0.5], [Math.cos(a) * len, by - 0.20, Math.sin(a) * len]],
      radii: [0.055, 0.032, 0.014],
    });
  }

  const crownBuf = createEmptyGeoBuf();
  const baseStartY = highCrown ? 2.65 : 1.80;
  const tiers = [
    { y: baseStartY, radius: 1.65, count: 6, sizeW: 2.85, sizeH: 2.02, pitch: 0.42, aoInner: 0.62 },
    { y: baseStartY + 1.05, radius: 1.48, count: 5, sizeW: 2.62, sizeH: 1.90, pitch: 0.38, aoInner: 0.65 },
    { y: baseStartY + 2.15, radius: 1.28, count: 5, sizeW: 2.38, sizeH: 1.78, pitch: 0.34, aoInner: 0.69 },
    { y: baseStartY + 3.25, radius: 1.05, count: 4, sizeW: 2.08, sizeH: 1.64, pitch: 0.30, aoInner: 0.73 },
    { y: baseStartY + 4.30, radius: 0.82, count: 4, sizeW: 1.78, sizeH: 1.46, pitch: 0.26, aoInner: 0.77 },
    { y: baseStartY + 5.30, radius: 0.58, count: 3, sizeW: 1.46, sizeH: 1.28, pitch: 0.22, aoInner: 0.81 },
    { y: baseStartY + 6.20, radius: 0.34, count: 3, sizeW: 1.15, sizeH: 1.08, pitch: 0.16, aoInner: 0.85 },
  ];
  const densityMul = detailLevel === 0 ? 1.0 : detailLevel === 1 ? 0.56 : 0.28;
  const wMul = detailLevel === 0 ? 1.0 : detailLevel === 1 ? 1.22 : 1.46;

  tiers.forEach((tier, tIdx) => {
    if (detailLevel === 2 && tIdx % 2 === 1) return;
    const c = Math.max(1, Math.round(tier.count * densityMul));
    for (let b = 0; b < c; b += 1) {
      if (detailLevel === 0 && seededRand(tIdx * 19 + b, 31 + variant) < 0.12) continue;
      const ang = (b / c) * Math.PI * 2 + tIdx * 0.78 + seededRand(tIdx * 13 + b, 3 + variant) * 0.42;
      const rJit = tier.radius * (0.82 + seededRand(tIdx * 17 + b, 5 + variant) * 0.34);
      pushArchedCluster(crownBuf, {
        cx: Math.cos(ang) * rJit,
        cy: tier.y + (seededRand(b, tIdx + 9 + variant) - 0.5) * 0.32,
        cz: Math.sin(ang) * rJit,
        yaw: -ang + Math.PI * 0.5,
        pitch: -0.60 + tier.pitch,
        roll: (seededRand(tIdx + b, 19 + variant) - 0.5) * 0.28,
        w: tier.sizeW * wMul,
        h: tier.sizeH * wMul,
        arch: 0.38,
        crownCenterY: 5.4 * hScale,
        crownRadius: 3.5,
        aoInner: tier.aoInner,
        aoOuter: 1.08,
      });
    }
    const vAng = tIdx * 1.18 + variant;
    pushArchedCluster(crownBuf, {
      cx: Math.cos(vAng) * tier.radius * 0.26,
      cy: tier.y + 0.36,
      cz: Math.sin(vAng) * tier.radius * 0.26,
      yaw: vAng,
      pitch: 0.15,
      roll: 0.12,
      w: tier.sizeW * 0.92 * wMul,
      h: tier.sizeH * 1.02 * wMul,
      arch: 0.26,
      crownCenterY: 5.4 * hScale,
      crownRadius: 3.5,
      aoInner: tier.aoInner * 0.95,
      aoOuter: 1.05,
    });
  });

  const apexY = highCrown ? 9.1 : 8.4;
  for (let s = 0; s < (detailLevel === 2 ? 1 : 3); s += 1) {
    pushArchedCluster(crownBuf, {
      cx: (seededRand(s, 7 + variant) - 0.5) * 0.12,
      cy: apexY + s * 0.35,
      cz: (seededRand(s, 11 + variant) - 0.5) * 0.12,
      yaw: s * 1.05,
      pitch: 0.08,
      roll: (s - 1) * 0.14,
      w: (0.98 - s * 0.14) * wMul,
      h: (1.24 - s * 0.16) * wMul,
      arch: 0.22,
      crownCenterY: 5.4 * hScale,
      crownRadius: 3.5,
      aoInner: 0.84,
      aoOuter: 1.10,
    });
  }

  return {
    trunkGeo: buildTrunkBranchHierarchy(trunkPts, trunkRadii, boughs, detailLevel, 0xa89b90, 0xc9bdb2, 11 + variant * 19),
    crownGeo: finalizeGeoBuf(crownBuf),
  };
}

function buildBirchVariant(variant, detailLevel) {
  const trunkBuf = createEmptyGeoBuf();
  const stemCount = variant === 0 ? 2 : 3;
  const segs = detailLevel === 0 ? 6 : detailLevel === 1 ? 5 : 4;
  for (let s = 0; s < stemCount; s += 1) {
    const a = (s / stemCount) * Math.PI * 2 + 0.4 + variant * 0.7;
    const ox = Math.cos(a) * (s === 0 ? 0.05 : 0.16);
    const oz = Math.sin(a) * (s === 0 ? 0.05 : 0.16);
    const topR = s === 0 ? 0.22 : 0.46;
    const hMax = s === 0 ? 7.2 : 6.1 - s * 0.4;
    const pts =
      detailLevel === 2
        ? [
            [0, -0.55, 0],
            [ox + Math.cos(a) * topR * 0.5, hMax * 0.5, oz + Math.sin(a) * topR * 0.5],
            [ox + Math.cos(a) * topR * 0.8, hMax, oz + Math.sin(a) * topR * 0.8],
          ]
        : [
            [0, -0.55, 0],
            [ox * 0.5, 0.4, oz * 0.5],
            [ox + Math.cos(a) * topR * 0.45, hMax * 0.36, oz + Math.sin(a) * topR * 0.45],
            [ox + Math.cos(a) * topR, hMax * 0.70, oz + Math.sin(a) * topR],
            [ox + Math.cos(a) * topR * 0.75, hMax, oz + Math.sin(a) * topR * 0.75],
          ];
    const r0 = s === 0 ? 0.175 : 0.115;
    const rads = detailLevel === 2 ? [r0, r0 * 0.5, 0.02] : [r0, r0 * 0.74, r0 * 0.56, r0 * 0.36, 0.018];
    pushTaperedLimb(trunkBuf, pts, rads, segs, 0xb8b8ae, 0xf7f5ef, 2.2, 51 + variant * 13 + s * 7);
  }

  const crownBuf = createEmptyGeoBuf();
  const total = detailLevel === 0 ? 28 : detailLevel === 1 ? 12 : 4;
  const wScale = detailLevel === 0 ? 1.0 : detailLevel === 1 ? 1.24 : 1.52;
  for (let i = 0; i < total; i += 1) {
    const t = i / Math.max(1, total - 1);
    const ang = i * 2.39996 + variant * 1.1;
    const rad = 0.42 + Math.sin(t * Math.PI) * 1.04;
    pushArchedCluster(crownBuf, {
      cx: Math.cos(ang) * rad,
      cy: 3.3 + t * 4.7 + (seededRand(i, 41 + variant) - 0.5) * 0.45,
      cz: Math.sin(ang) * rad,
      yaw: ang,
      pitch: (seededRand(i, 43 + variant) - 0.5) * 0.75,
      roll: (seededRand(i, 47 + variant) - 0.5) * 0.42,
      w: (1.92 - t * 0.44) * wScale,
      h: (1.82 - t * 0.36) * wScale,
      arch: 0.32,
      crownCenterY: 5.5,
      crownRadius: 2.75,
      aoInner: 0.68,
      aoOuter: 1.09,
    });
  }
  return { trunkGeo: finalizeGeoBuf(trunkBuf), crownGeo: finalizeGeoBuf(crownBuf) };
}

function buildAcaciaVariant(variant, detailLevel) {
  const spread = variant === 0 ? 1.05 : 0.92;
  const lean = variant === 0 ? 0.32 : -0.28;
  const trunkPts = [
    [0, -0.55, 0],
    [lean * 0.25, 0.65, 0.08],
    [lean * 0.8, 1.95, -0.10],
    [lean * 1.1, 3.05, 0.04],
  ];
  const trunkRadii = [0.30, 0.21, 0.16, 0.125];
  const boughs = [
    { pts: [[lean * 1.05, 2.85, 0.04], [lean + 1.15 * spread, 4.0, 0.65], [lean + 2.25 * spread, 4.7, 1.18]], radii: [0.092, 0.055, 0.02] },
    { pts: [[lean * 1.05, 2.90, 0.02], [lean - 1.20 * spread, 4.1, 0.45], [lean - 2.35 * spread, 4.75, 0.85]], radii: [0.090, 0.054, 0.02] },
    { pts: [[lean * 1.05, 2.90, 0.02], [lean + 0.35, 4.15, -1.25 * spread], [lean + 0.62, 4.82, -2.30 * spread]], radii: [0.088, 0.052, 0.02] },
    { pts: [[lean * 1.05, 2.95, 0.02], [lean - 0.55, 4.25, -1.10 * spread], [lean - 0.92, 4.95, -1.95 * spread]], radii: [0.084, 0.048, 0.018] },
  ];

  const crownBuf = createEmptyGeoBuf();
  const count = detailLevel === 0 ? 32 : detailLevel === 1 ? 12 : 4;
  const wScale = detailLevel === 0 ? 1.0 : detailLevel === 1 ? 1.28 : 1.62;
  for (let i = 0; i < count; i += 1) {
    const ringFrac = i / Math.max(1, count - 1);
    const a = i * 2.39996 + variant * 0.9;
    const rad = Math.pow(ringFrac, 0.55) * 3.15 * spread;
    const isOuter = ringFrac > 0.35;
    pushArchedCluster(crownBuf, {
      cx: lean + Math.cos(a) * rad,
      cy: (isOuter ? 4.88 : 5.22) + (seededRand(i, 53 + variant) - 0.5) * 0.36,
      cz: Math.sin(a) * rad,
      yaw: a,
      pitch: Math.PI * 0.42 + (seededRand(i, 59 + variant) - 0.5) * 0.24,
      roll: (seededRand(i, 61 + variant) - 0.5) * 0.22,
      w: (2.60 - ringFrac * 0.42) * wScale,
      h: (2.20 - ringFrac * 0.32) * wScale,
      arch: 0.22,
      crownCenterY: 4.95,
      crownRadius: 3.9,
      aoInner: 0.62,
      aoOuter: 1.08,
    });
  }
  return {
    trunkGeo: buildTrunkBranchHierarchy(trunkPts, trunkRadii, boughs, detailLevel, 0x9b9485, 0xb7af9d, 71 + variant * 11),
    crownGeo: finalizeGeoBuf(crownBuf),
  };
}

function buildCypressVariant(variant, detailLevel) {
  const hScale = variant === 0 ? 1.0 : 1.15;
  const trunkPts = [
    [0, -0.55, 0],
    [0.01, 1.5 * hScale, 0.01],
    [-0.02, 5.2 * hScale, -0.01],
    [0.01, 8.8 * hScale, 0.01],
  ];
  const trunkRadii = [0.24, 0.16, 0.09, 0.02];
  const boughs = [
    { pts: [[0, 2.2 * hScale, 0], [0.28, 3.8 * hScale, 0.22]], radii: [0.045, 0.014] },
    { pts: [[0, 3.5 * hScale, 0], [-0.26, 5.1 * hScale, -0.20]], radii: [0.042, 0.012] },
    { pts: [[0, 4.8 * hScale, 0], [0.22, 6.5 * hScale, -0.22]], radii: [0.038, 0.012] },
  ];

  const crownBuf = createEmptyGeoBuf();
  const count = detailLevel === 0 ? 30 : detailLevel === 1 ? 11 : 4;
  const wScale = detailLevel === 0 ? 1.0 : detailLevel === 1 ? 1.24 : 1.55;
  for (let i = 0; i < count; i += 1) {
    const t = i / Math.max(1, count - 1);
    const a = i * 2.39996 + variant * 1.4;
    const radEnv = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.62 + 0.10;
    const y = (1.55 + t * 7.8) * hScale;
    pushArchedCluster(crownBuf, {
      cx: Math.cos(a) * radEnv * 0.75,
      cy: y,
      cz: Math.sin(a) * radEnv * 0.75,
      yaw: a,
      pitch: (seededRand(i, 83 + variant) - 0.5) * 0.28,
      roll: (seededRand(i, 89 + variant) - 0.5) * 0.20,
      w: (1.44 - t * 0.58) * wScale,
      h: (2.25 - t * 0.65) * wScale,
      arch: 0.28,
      crownCenterY: 5.5 * hScale,
      crownRadius: 1.85,
      aoInner: 0.64,
      aoOuter: 1.06,
    });
  }
  return {
    trunkGeo: buildTrunkBranchHierarchy(trunkPts, trunkRadii, boughs, detailLevel, 0x8d8273, 0xa89c8b, 83 + variant * 13),
    crownGeo: finalizeGeoBuf(crownBuf),
  };
}

function buildBushVariant(variant, detailLevel) {
  const buf = createEmptyGeoBuf();
  const count = detailLevel === 0 ? 14 : 5;
  const wScale = detailLevel === 0 ? 1.0 : 1.32;
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2 + seededRand(i, 61 + variant) * 0.45;
    const isTop = i >= Math.floor(count * 0.65);
    const rad = isTop ? 0.28 : variant === 0 ? 0.72 : 0.56;
    pushArchedCluster(buf, {
      cx: Math.cos(a) * rad,
      cy: isTop ? 0.98 : 0.48 + seededRand(i, 67 + variant) * 0.26,
      cz: Math.sin(a) * rad,
      yaw: a,
      pitch: (isTop ? -0.35 : 0.08) + (seededRand(i, 71 + variant) - 0.5) * 0.35,
      roll: (seededRand(i, 73 + variant) - 0.5) * 0.35,
      w: (isTop ? 1.58 : 1.86) * wScale,
      h: (isTop ? 1.22 : 1.44) * wScale,
      arch: 0.32,
      crownCenterY: 0.62,
      crownRadius: 1.65,
      aoInner: 0.64,
      aoOuter: 1.06,
    });
  }
  return finalizeGeoBuf(buf);
}

/**
 * Multi-blade crossed roadside grass/herb tussock anchored slightly below Y=0 so UV v=0 grounds into terrain.
 */
function buildRoadsideGrassGeometry() {
  const buf = createEmptyGeoBuf();
  for (let k = 0; k < 3; k += 1) {
    const yaw = (k / 3) * Math.PI + 0.22;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const nx = -s;
    const nz = c;
    const hw = 0.85;
    const h = 0.82;
    const base = buf.pos.length / 3;
    const corners = [
      [-hw, -0.06, 0, 0],
      [hw, -0.06, 1, 0],
      [hw * 1.08, h, 1, 1],
      [-hw * 1.08, h, 0, 1],
    ];
    for (const [lx, y, u, v] of corners) {
      buf.pos.push(lx * c, y, lx * s);
      buf.norm.push(nx, 0.72, nz);
      buf.uv.push(u, v);
      const shade = v > 0.5 ? 1.0 : 0.62;
      buf.col.push(shade, shade, shade);
    }
    buf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    const rBase = buf.pos.length / 3;
    for (const [lx, y, u, v] of corners) {
      buf.pos.push(lx * c, y, lx * s);
      buf.norm.push(-nx, 0.72, -nz);
      buf.uv.push(u, v);
      const shade = v > 0.5 ? 0.96 : 0.60;
      buf.col.push(shade, shade, shade);
    }
    buf.idx.push(rBase, rBase + 2, rBase + 1, rBase, rBase + 3, rBase + 2);
  }
  return finalizeGeoBuf(buf);
}

const SPECIES_BUILDERS = {
  oak: { fn: buildOakVariant, impSize: [11.5, 9.56], barkGroup: 'oak' },
  maple: { fn: buildMapleVariant, impSize: [9.91, 9.40], barkGroup: 'oak' },
  pine: { fn: buildPineVariant, impSize: [7.89, 11.95], barkGroup: 'pine' },
  birch: { fn: buildBirchVariant, impSize: [9.10, 9.38], barkGroup: 'birch' },
  acacia: { fn: buildAcaciaVariant, impSize: [15.96, 7.62], barkGroup: 'acacia' },
  cypress: { fn: buildCypressVariant, impSize: [3.49, 11.58], barkGroup: 'acacia' },
};

const SHARED_WIND_UNIFORMS = {
  uWindTime: { value: 0 },
  uWindStrength: { value: 1.0 },
};

const _identityMat4 = new THREE.Matrix4();
let _forestAssetCache = null;
let _forestPreloadPromise = null;

/**
 * Attaches GPU vertex wind sway (and soft translucent crown normals on DoubleSide leaves) for InstancedMesh.
 */
function applyWindShader(
  material,
  windUniforms,
  { swayAmp = 0.095, flutterAmp = 0.048, isLeafMaterial = false, isDepth = false, preserveVertexColors = false, alphaMipBoost = false, key = 'leaf' } = {}
) {
  material.customProgramCacheKey = () =>
    `apex-wind-inst-${key}-${isLeafMaterial ? 'l' : 'b'}-${isDepth ? 'd' : 's'}-${preserveVertexColors ? 'v' : 'm'}-${alphaMipBoost ? 'a' : 'n'}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    if (isLeafMaterial && !isDepth) {
      shader.uniforms.uLeafTranslucency = SHARED_GFX_UNIFORMS.uLeafTranslucency;
      shader.uniforms.uSunDir = SHARED_GFX_UNIFORMS.uSunDir;
    }
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      isLeafMaterial && !isDepth
        ? '#include <common>\nuniform float uWindTime;\nuniform float uWindStrength;\nvarying vec3 vLeafWorldPos;'
        : '#include <common>\nuniform float uWindTime;\nuniform float uWindStrength;'
    );
    if (isLeafMaterial && !isDepth) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 _leafWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          _leafWp = instanceMatrix * _leafWp;
        #endif
        vLeafWorldPos = (modelMatrix * _leafWp).xyz;`
      );
    }
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vec3 _wOrigin = vec3(0.0);
      #ifdef USE_INSTANCING
        _wOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #else
        _wOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #endif
      float _h = max(0.0, transformed.y);
      float _gust = sin(uWindTime * 0.85 + _wOrigin.x * 0.042 + _wOrigin.z * 0.035);
      float _lean = (_gust + 0.35 * sin(uWindTime * 1.45 - _wOrigin.z * 0.06)) * ${swayAmp.toFixed(4)} * uWindStrength * pow(_h * 0.14, 1.35);
      float _flutter = sin(uWindTime * 2.8 + _wOrigin.x * 0.18 + transformed.x * 2.3 + transformed.z * 2.1) * ${flutterAmp.toFixed(4)} * uWindStrength * min(1.0, _h * 0.28);
      transformed.x += _lean + _flutter;
      transformed.z += _lean * 0.58 - _flutter * 0.72;
      `
    );
    if (isLeafMaterial && !isDepth && shader.fragmentShader.includes('#include <normal_fragment_begin>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform float uLeafTranslucency;
        uniform vec3 uSunDir;
        varying vec3 vLeafWorldPos;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `
        #include <normal_fragment_begin>
        #ifndef FLAT_SHADED
          // Preserve spherical outward crown normal on sunlit foliage backfaces (subsurface light transmission)
          normal = normalize(vNormal);
        #endif
        `
      );
      if (shader.fragmentShader.includes('#include <dithering_fragment>')) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `if (uLeafTranslucency > 0.01) {
            vec3 _leafViewW = normalize(cameraPosition - vLeafWorldPos);
            float _backLit = pow(clamp(dot(_leafViewW, -normalize(uSunDir)), 0.0, 1.0), 2.6);
            float _wrapLit = clamp(dot(normalize(vNormal), normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
            vec3 _sssCol = diffuseColor.rgb * vec3(1.15, 1.45, 0.45) * (_backLit * 0.62 + _wrapLit * 0.14) * uLeafTranslucency;
            gl_FragColor.rgb += _sssCol;
          }
          #include <dithering_fragment>`
        );
      }
      if (!preserveVertexColors && shader.fragmentShader.includes('#include <map_fragment>')) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
          #include <map_fragment>
          // Preserve mipmapped foliage cutout silhouette and sunlit woodland chlorophyll balance
          diffuseColor.a = clamp(diffuseColor.a * 1.24, 0.0, 1.0);
          float _leafLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = clamp(mix(vec3(_leafLum), diffuseColor.rgb, 1.26) * vec3(0.94, 1.04, 0.82), 0.0, 1.0);
          `
        );
      } else if (alphaMipBoost && shader.fragmentShader.includes('#include <map_fragment>')) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
          #include <map_fragment>
          diffuseColor.a = clamp(diffuseColor.a * 1.25, 0.0, 1.0);
          `
        );
      }
    }
  };
  return material;
}

/**
 * Configures a single camera-facing Y-axis cylindrical billboard shader for LOD3 distant trees (0 X-cross seams).
 */
function applyBillboardImpostorShader(material, windUniforms, { isSand3DAtlas = false } = {}) {
  material.customProgramCacheKey = () => `apex-lod3-billboard-${isSand3DAtlas ? 's3d' : 'v2'}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    shader.uniforms.uWindStrength = windUniforms.uWindStrength;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      attribute vec4 aAtlasRect;
      attribute vec2 aBillboardSize;
      uniform float uWindTime;
      uniform float uWindStrength;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      `
      #include <uv_vertex>
      #ifdef USE_MAP
        vMapUv = aAtlasRect.xy + vMapUv * aAtlasRect.zw;
      #endif
      `
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `
      vec3 _bFwdXZ = vec3(-viewMatrix[0][2], 0.0, -viewMatrix[2][2]);
      float _bFwdLen = length(_bFwdXZ);
      _bFwdXZ = _bFwdLen > 0.001 ? (_bFwdXZ / _bFwdLen) : vec3(0.0, 0.0, -1.0);
      vec3 objectNormal = normalize(vec3(0.0, 0.44, 0.0) - _bFwdXZ * 0.44);
      `
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
      vec3 _bRightXZ = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]);
      float _bRLen = length(_bRightXZ);
      _bRightXZ = _bRLen > 0.001 ? (_bRightXZ / _bRLen) : vec3(1.0, 0.0, 0.0);
      vec3 _bCenter = vec3(0.0);
      #ifdef USE_INSTANCING
        _bCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #else
        _bCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #endif
      float _bH = max(0.0, position.y);
      float _bGust = sin(uWindTime * 0.85 + _bCenter.x * 0.042 + _bCenter.z * 0.035) * 0.07 * uWindStrength * _bH;
      vec3 _bWorld = _bCenter
        + _bRightXZ * (position.x * aBillboardSize.x + _bGust)
        + vec3(0.0, position.y * aBillboardSize.y, _bGust * 0.55);
      vec4 mvPosition = viewMatrix * vec4(_bWorld, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      `
    );
    if (shader.fragmentShader.includes('#include <map_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        isSand3DAtlas
          ? `
        #include <map_fragment>
        diffuseColor.a = clamp(diffuseColor.a * 1.15, 0.0, 1.0);
        `
          : `
        #include <map_fragment>
        // Counteract studio-baked grey wash in tree_impostor_atlas so distant LOD3 matches sunlit LOD0-2 greens & barks
        diffuseColor.a = clamp(diffuseColor.a * 1.18, 0.0, 1.0);
        float _isLeaf = smoothstep(-0.012, 0.020, diffuseColor.g - diffuseColor.r) * smoothstep(0.008, 0.038, diffuseColor.g - diffuseColor.b);
        vec3 _impBark = pow(max(diffuseColor.rgb, vec3(0.001)), vec3(1.25)) * 0.52;
        vec3 _impLeaf = pow(max(diffuseColor.rgb, vec3(0.001)), vec3(1.28)) * vec3(0.32, 0.56, 0.155);
        diffuseColor.rgb = mix(_impBark, _impLeaf, _isLeaf);
        `
      );
    }
  };
  return material;
}

function bakeWorldGeo(mesh) {
  mesh.updateWorldMatrix(true, false);
  const geo = mesh.geometry.clone();
  if (!mesh.matrixWorld.equals(_identityMat4)) {
    geo.applyMatrix4(mesh.matrixWorld);
  }
  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  geo.computeBoundingSphere();
  return geo;
}

function getTriCount(geo) {
  return geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
}

function configureTextureQuality(tex, isSrgb = true) {
  if (!tex) return null;
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const SPECIES_LEAF_TINT = {
  oak: 0xcbe296,
  maple: 0xc6de90,
  pine: 0xe4f2c2,
  birch: 0xdcf2a6,
  acacia: 0xc2da8e,
  cypress: 0xd8ebb0,
};

const SPECIES_BARK_TINT = {
  oak: 0xe0d6c8,
  maple: 0xe2d8ca,
  pine: 0xd8cab8,
  birch: 0xb2aaa0,
  acacia: 0xb4aa98,
  cypress: 0xe4daca,
};

const PLANT_LEAF_TINT = {
  shrub_01: 0xbcd88a,
  shrub_02: 0xb8d486,
  fern_02: 0xa0c874,
  grass_medium_01: 0xe6f8b2,
  ground_cover: 0xcce49a,
};

function parseTreeGlbScene(gltf, sp, manifestMeta, sharedAtlasMats = null) {
  gltf.scene.updateMatrixWorld(true);
  const trunks = [];
  const crowns = [];

  gltf.scene.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const tag = `${obj.name || ''} ${obj.parent?.name || ''}`.toLowerCase();
    const mtag = (mat?.name || '').toLowerCase();
    const isCrown =
      tag.includes('crown') ||
      mtag.includes('leaves') ||
      Boolean(mat?.map && (mat?.alphaTest > 0 || mat?.transparent));
    const geo = bakeWorldGeo(obj);
    // Promote spherical crown AO stored in COLOR_1 (color_1) with lifted shadow floor so interior stays rich green, not ink-black
    if (isCrown && geo.attributes.color_1 && geo.attributes.color_1.count === geo.attributes.position.count) {
      const lifted = geo.attributes.color_1.clone();
      const arr = lifted.array;
      for (let k = 0; k < arr.length; k += 1) {
        arr[k] = arr[k] * 0.68 + 0.32;
      }
      geo.setAttribute('color', lifted);
    }
    const lodMatch = tag.match(/lod([012])/);
    const entry = {
      lodIdx: lodMatch ? Number(lodMatch[1]) : -1,
      tris: getTriCount(geo),
      geo,
      mat,
    };
    if (isCrown) crowns.push(entry);
    else trunks.push(entry);
  });

  const sortLodEntries = (arr) => {
    if (arr.length === 3 && arr.every((e) => e.lodIdx >= 0)) {
      return [...arr].sort((a, b) => a.lodIdx - b.lodIdx);
    }
    return [...arr].sort((a, b) => b.tris - a.tris);
  };

  const sortedTrunks = sortLodEntries(trunks);
  const sortedCrowns = sortLodEntries(crowns);
  const pickLod = (arr, i) => arr[Math.min(i, arr.length - 1)]?.geo || null;

  const srcBarkMat = sortedTrunks[0]?.mat;
  const srcCrownMat = sortedCrowns[0]?.mat;
  const usesSharedBark = Boolean(sharedAtlasMats?.barkMat && srcBarkMat?.name?.includes('Sand3D_BarkAtlas'));
  const usesSharedCrown = Boolean(sharedAtlasMats?.crownMat && srcCrownMat?.name?.includes('Sand3D_FoliageAtlas'));

  const barkMap = usesSharedBark ? null : configureTextureQuality(srcBarkMat?.map, true);
  const barkNormal = usesSharedBark ? null : configureTextureQuality(srcBarkMat?.normalMap, false);
  const leafMap = usesSharedCrown ? null : configureTextureQuality(srcCrownMat?.map, true);

  const lod0TrunkGeo = pickLod(sortedTrunks, 0);
  const lod0CrownGeo = pickLod(sortedCrowns, 0);

  const hasBarkVertexColors = Boolean(lod0TrunkGeo?.attributes?.color);
  const hasLeafVertexColors = Boolean(lod0CrownGeo?.attributes?.color);
  const isSand3DOpaqueBark = !barkMap && hasBarkVertexColors;
  const isSand3DOpaqueCrown = !leafMap && hasLeafVertexColors;

  const trunkMat = usesSharedBark
    ? sharedAtlasMats.barkMat
    : applyWindShader(
        new THREE.MeshStandardMaterial({
          map: barkMap,
          normalMap: barkNormal,
          normalScale: new THREE.Vector2(1.05, 1.05),
          color: isSand3DOpaqueBark ? 0xffffff : (SPECIES_BARK_TINT[sp] ?? 0xe0d6c8),
          roughness: 0.94,
          metalness: 0.0,
          vertexColors: hasBarkVertexColors,
          envMapIntensity: 0.22,
        }),
        SHARED_WIND_UNIFORMS,
        { swayAmp: 0.085, flutterAmp: 0.0, isLeafMaterial: false, preserveVertexColors: isSand3DOpaqueBark, key: `glb-bark-${sp}` }
      );

  const leafAlphaCut = leafMap ? (sp === 'birch' || sp === 'pine' || sp === 'acacia' ? 0.28 : 0.32) : 0;
  const crownMat = usesSharedCrown
    ? sharedAtlasMats.crownMat
    : applyWindShader(
        isSand3DOpaqueCrown
          ? new THREE.MeshStandardMaterial({
              color: 0xffffff,
              transparent: false,
              side: THREE.DoubleSide,
              roughness: 0.92,
              metalness: 0.0,
              vertexColors: true,
              envMapIntensity: 0.34,
            })
          : new THREE.MeshPhysicalMaterial({
              map: leafMap,
              color: SPECIES_LEAF_TINT[sp] ?? 0xcbe296,
              alphaTest: leafAlphaCut,
              transparent: false,
              side: THREE.DoubleSide,
              roughness: 0.90,
              metalness: 0.0,
              specularIntensity: 0.06,
              vertexColors: hasLeafVertexColors,
              envMapIntensity: 0.26,
            }),
        SHARED_WIND_UNIFORMS,
        {
          swayAmp: sp === 'cypress' ? 0.065 : 0.095,
          flutterAmp: 0.052,
          isLeafMaterial: true,
          preserveVertexColors: isSand3DOpaqueCrown,
          key: `glb-leaf-${sp}`,
        }
      );

  const crownDepthMat = usesSharedCrown
    ? sharedAtlasMats.crownDepthMat
    : leafMap
      ? applyWindShader(
          new THREE.MeshDepthMaterial({
            depthPacking: THREE.RGBADepthPacking,
            map: leafMap,
            alphaTest: leafAlphaCut + 0.04,
            side: THREE.DoubleSide,
          }),
          SHARED_WIND_UNIFORMS,
          { swayAmp: sp === 'cypress' ? 0.065 : 0.095, flutterAmp: 0.052, isLeafMaterial: true, isDepth: true, key: `glb-depth-${sp}` }
        )
      : undefined;

  const lods = [0, 1, 2].map((i) => ({
    trunkGeo: pickLod(sortedTrunks, i),
    crownGeo: pickLod(sortedCrowns, i),
  }));

  return {
    trunkMat,
    crownMat,
    crownDepthMat,
    lods,
    impostorSpan: manifestMeta?.impostorSpan || Math.max(SPECIES_BUILDERS[sp].impSize[0], SPECIES_BUILDERS[sp].impSize[1]),
  };
}

function parsePlantGlbScene(gltf, id, sharedAtlasMats = null) {
  gltf.scene.updateMatrixWorld(true);
  let targetMesh = null;
  gltf.scene.traverse((obj) => {
    if (!targetMesh && obj.isMesh && obj.geometry) {
      targetMesh = obj;
    }
  });
  const geo = bakeWorldGeo(targetMesh);
  if (geo.attributes.color_1 && geo.attributes.color_1.count === geo.attributes.position.count) {
    geo.setAttribute('color', geo.attributes.color_1);
  }
  const srcMat = Array.isArray(targetMesh.material) ? targetMesh.material[0] : targetMesh.material;
  const usesSharedAtlas = Boolean(
    sharedAtlasMats?.shrubMat &&
      (srcMat?.name?.includes('Sand3D_FoliageAtlas') || srcMat?.name?.includes('Sand3D_PlantsAtlas'))
  );
  const isGrass = id.startsWith('grass');
  const isGroundPlant = isGrass || id === 'ground_cover';
  const isShrub = id.startsWith('shrub');
  const anchorRootDepth = isShrub ? -0.08 : -0.035;
  geo.computeBoundingBox();
  if (geo.boundingBox && Math.abs(geo.boundingBox.min.y - anchorRootDepth) > 0.005) {
    geo.translate(0, -geo.boundingBox.min.y + anchorRootDepth, 0);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
  if (usesSharedAtlas) {
    return {
      geo,
      mat: isGroundPlant ? sharedAtlasMats.grassMat || sharedAtlasMats.shrubMat : sharedAtlasMats.shrubMat,
    };
  }
  const map = configureTextureQuality(srcMat?.map, true);
  const normalMap = configureTextureQuality(srcMat?.normalMap, false);
  const hasVertexColors = Boolean(geo.attributes.color);
  const isSand3DOpaque = !map && hasVertexColors;
  if (isSand3DOpaque && isGroundPlant && sharedAtlasMats?.sand3dGrassMat) {
    return { geo, mat: sharedAtlasMats.sand3dGrassMat };
  }
  const hasAlpha = Boolean(map && srcMat && (srcMat.transparent || srcMat.alphaTest > 0 || !isGroundPlant));

  const mat = applyWindShader(
    isSand3DOpaque
      ? new THREE.MeshStandardMaterial({
          color: 0xffffff,
          transparent: false,
          side: THREE.DoubleSide,
          roughness: 0.88,
          metalness: 0.0,
          vertexColors: true,
          envMapIntensity: 0.30,
        })
      : new THREE.MeshPhysicalMaterial({
          map,
          normalMap,
          color: new THREE.Color(PLANT_LEAF_TINT[id] ?? 0xbcd88a),
          alphaTest: hasAlpha ? 0.32 : 0,
          transparent: false,
          side: THREE.DoubleSide,
          roughness: 0.88,
          metalness: 0.0,
          specularIntensity: 0.06,
          vertexColors: hasVertexColors,
          envMapIntensity: 0.24,
        }),
    SHARED_WIND_UNIFORMS,
    {
      swayAmp: isGroundPlant ? 0.11 : 0.045,
      flutterAmp: isGroundPlant ? 0.07 : 0.038,
      isLeafMaterial: isShrub,
      preserveVertexColors: isSand3DOpaque,
      key: isSand3DOpaque && isGroundPlant ? 's3d-opaque-grass' : `glb-plant-${id}`,
    }
  );
  if (isSand3DOpaque && isGroundPlant && sharedAtlasMats) {
    sharedAtlasMats.sand3dGrassMat = mat;
  }
  return { geo, mat };
}

export function hasLoadedForestAssets() {
  return Boolean(_forestAssetCache);
}

export function getLoadedPropAsset(id) {
  return _forestAssetCache?.props?.[id] || null;
}

export function getLoadedStadiumAsset(id) {
  return _forestAssetCache?.stadium?.[id] || null;
}

function parseStadiumGlbScene(gltf) {
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  let minY = Infinity;
  const meshes = [];
  gltf.scene.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      meshes.push(obj);
    }
  });
  if (meshes.length === 0) return null;

  for (const mesh of meshes) {
    const geo = bakeWorldGeo(mesh);
    geo.computeBoundingBox();
    if (geo.boundingBox) {
      minY = Math.min(minY, geo.boundingBox.min.y);
    }
    const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matName = `${mesh.name || ''} ${srcMat?.name || ''}`;
    const isGlass = /glass/i.test(matName);
    const isLight = /light|led|flood/i.test(matName);
    const isSteel = /steel|metal|rail|truss/i.test(matName);
    const isSeat = /seat|accent|red/i.test(matName);
    const baseColor = srcMat?.color ? srcMat.color.clone() : new THREE.Color(0xb8c2ce);

    let mat;
    if (isLight) {
      mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        emissive: srcMat?.emissive ? srcMat.emissive.clone() : baseColor.clone(),
        emissiveIntensity: 1.4,
        roughness: 0.35,
        metalness: 0.1,
      });
    } else if (isGlass) {
      mat = new THREE.MeshStandardMaterial({
        color: 0x102742,
        roughness: 0.14,
        metalness: 0.72,
        envMapIntensity: 0.95,
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: typeof srcMat?.roughness === 'number' ? srcMat.roughness : (isSteel ? 0.45 : isSeat ? 0.50 : 0.84),
        metalness: typeof srcMat?.metalness === 'number' ? srcMat.metalness : (isSteel ? 0.62 : 0.04),
        vertexColors: Boolean(geo.attributes.color),
        envMapIntensity: isSteel ? 0.65 : 0.36,
      });
    }
    parts.push({ name: mesh.name || srcMat?.name || `part_${parts.length}`, geo, mat, castShadow: !isGlass && !isLight });
  }

  if (Number.isFinite(minY) && Math.abs(minY) > 0.005) {
    for (const p of parts) {
      p.geo.translate(0, -minY, 0);
      p.geo.computeBoundingSphere();
    }
  }
  return { parts };
}

function parsePropGlbScene(gltf, id) {
  gltf.scene.updateMatrixWorld(true);
  let targetMesh = null;
  gltf.scene.traverse((obj) => {
    if (!targetMesh && obj.isMesh && obj.geometry) {
      targetMesh = obj;
    }
  });
  if (!targetMesh) return null;
  const geo = bakeWorldGeo(targetMesh);
  if (geo.attributes.color_1 && geo.attributes.color_1.count === geo.attributes.position.count) {
    geo.setAttribute('color', geo.attributes.color_1);
  }
  const srcMat = Array.isArray(targetMesh.material) ? targetMesh.material[0] : targetMesh.material;
  const isRock = id.startsWith('rock');
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: Boolean(geo.attributes.color),
    roughness: isRock ? 0.92 : (typeof srcMat?.roughness === 'number' ? srcMat.roughness : 0.65),
    metalness: typeof srcMat?.metalness === 'number' ? srcMat.metalness : 0.05,
    envMapIntensity: isRock ? 0.30 : 0.38,
  });
  return { geo, mat };
}

/**
 * Preloads decoded CC0 Poly Haven botanical Draco GLBs, baked leaf atlas, and foliage materials.
 * Cached across circuit switches; falls back cleanly in headless Node environments.
 */
export async function preloadForestAssets(onProgress = null) {
  if (_forestAssetCache) return _forestAssetCache;
  if (_forestPreloadPromise) return _forestPreloadPromise;

  _forestPreloadPromise = (async () => {
    const base = './models/trees/';
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('./draco/');
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);
    const texLoader = new THREE.TextureLoader();

    const plantIds = [
      'shrub_01',
      'shrub_02',
      'fern_02',
      'grass_medium_01',
      ...GRASS_SPECIES_IDS,
    ];
    const stadiumIds = [
      'grandstand_bay',
      'pit_garage_bay',
      'race_control_tower',
      'pedestrian_bridge',
      'floodlight_tower',
      'camera_platform',
      'marshal_booth',
      'ad_board_bay',
    ];
    const total = TREE_SPECIES.length + plantIds.length + stadiumIds.length + 2;
    let completed = 0;
    const tick = () => {
      completed += 1;
      if (onProgress) onProgress(completed / total);
    };

    try {
      const manifestResp = await fetch(`${base}manifest.json`);
      if (!manifestResp.ok) throw new Error(`HTTP ${manifestResp.status} loading forest manifest`);
      const manifest = await manifestResp.json();
      tick();

      const impostorAtlasTex = await texLoader.loadAsync(`${base}tree_impostor_atlas.png`);
      configureTextureQuality(impostorAtlasTex, true);
      tick();

      const loadOptionalTex = async (fileName, isColor) => {
        try {
          const t = await texLoader.loadAsync(`${base}${fileName}`);
          return configureTextureQuality(t, isColor);
        } catch {
          return null;
        }
      };

      const [foliageAtlasTex, plantsAtlasTex, barkAtlasTex, barkNormalTex] = await Promise.all([
        loadOptionalTex('foliage_atlas.png', true),
        loadOptionalTex('foliage_plants_atlas.png', true),
        loadOptionalTex('bark_atlas.png', true),
        loadOptionalTex('bark_normal_atlas.png', false),
      ]);

      const sharedAtlasMats =
        foliageAtlasTex && barkAtlasTex
          ? {
              barkMat: applyWindShader(
                new THREE.MeshStandardMaterial({
                  map: barkAtlasTex,
                  normalMap: barkNormalTex,
                  normalScale: new THREE.Vector2(1.15, 1.15),
                  color: 0xffffff,
                  roughness: 0.92,
                  metalness: 0.0,
                  vertexColors: true,
                  envMapIntensity: 0.28,
                }),
                SHARED_WIND_UNIFORMS,
                { swayAmp: 0.085, flutterAmp: 0.0, isLeafMaterial: false, preserveVertexColors: true, key: 's3d-atlas-bark' }
              ),
              crownMat: applyWindShader(
                new THREE.MeshStandardMaterial({
                  map: foliageAtlasTex,
                  color: 0xffffff,
                  alphaTest: 0.40,
                  transparent: false,
                  side: THREE.DoubleSide,
                  roughness: 0.86,
                  metalness: 0.0,
                  vertexColors: true,
                  envMapIntensity: 0.36,
                }),
                SHARED_WIND_UNIFORMS,
                {
                  swayAmp: 0.092,
                  flutterAmp: 0.050,
                  isLeafMaterial: true,
                  preserveVertexColors: true,
                  alphaMipBoost: true,
                  key: 's3d-atlas-leaf',
                }
              ),
              crownDepthMat: applyWindShader(
                new THREE.MeshDepthMaterial({
                  depthPacking: THREE.RGBADepthPacking,
                  map: foliageAtlasTex,
                  alphaTest: 0.44,
                  side: THREE.DoubleSide,
                }),
                SHARED_WIND_UNIFORMS,
                { swayAmp: 0.092, flutterAmp: 0.050, isLeafMaterial: true, isDepth: true, key: 's3d-atlas-depth' }
              ),
              shrubMat: applyWindShader(
                new THREE.MeshStandardMaterial({
                  map: plantsAtlasTex || foliageAtlasTex,
                  color: 0xffffff,
                  alphaTest: 0.40,
                  transparent: false,
                  side: THREE.DoubleSide,
                  roughness: 0.88,
                  metalness: 0.0,
                  vertexColors: true,
                  envMapIntensity: 0.34,
                }),
                SHARED_WIND_UNIFORMS,
                {
                  swayAmp: 0.045,
                  flutterAmp: 0.036,
                  isLeafMaterial: true,
                  preserveVertexColors: true,
                  alphaMipBoost: true,
                  key: 's3d-atlas-shrub',
                }
              ),
              grassMat: applyWindShader(
                new THREE.MeshStandardMaterial({
                  map: plantsAtlasTex || foliageAtlasTex,
                  color: 0xffffff,
                  alphaTest: 0.38,
                  transparent: false,
                  side: THREE.DoubleSide,
                  roughness: 0.86,
                  metalness: 0.0,
                  vertexColors: true,
                  envMapIntensity: 0.32,
                }),
                SHARED_WIND_UNIFORMS,
                {
                  swayAmp: 0.13,
                  flutterAmp: 0.08,
                  isLeafMaterial: false,
                  preserveVertexColors: true,
                  alphaMipBoost: true,
                  key: 's3d-atlas-grass',
                }
              ),
              sand3dGrassMat: applyWindShader(
                new THREE.MeshStandardMaterial({
                  color: 0xffffff,
                  transparent: false,
                  side: THREE.DoubleSide,
                  roughness: 0.86,
                  metalness: 0.0,
                  vertexColors: true,
                  envMapIntensity: 0.30,
                }),
                SHARED_WIND_UNIFORMS,
                {
                  swayAmp: 0.11,
                  flutterAmp: 0.07,
                  isLeafMaterial: false,
                  preserveVertexColors: true,
                  key: 's3d-opaque-grass',
                }
              ),
            }
          : null;

      const species = {};
      await Promise.all(
        TREE_SPECIES.map(async (sp) => {
          const gltf = await gltfLoader.loadAsync(`${base}${sp}.glb`);
          species[sp] = parseTreeGlbScene(gltf, sp, manifest.trees?.[sp], sharedAtlasMats);
          tick();
        })
      );

      const plants = {};
      await Promise.all(
        plantIds.map(async (pid) => {
          const gltf = await gltfLoader.loadAsync(`${base}${pid}.glb`);
          plants[pid] = parsePlantGlbScene(gltf, pid, sharedAtlasMats);
          tick();
        })
      );

      const propIds = ['rock_01', 'rock_02', 'track_barrier', 'marshal_booth', 'grandstand_prop', 'concrete_barrier_scan', 'boulder_scan_01', 'boulder_scan_02'];
      const props = {};
      await Promise.all(
        propIds.map(async (prId) => {
          try {
            const gltf = await gltfLoader.loadAsync(`./models/props/${prId}.glb`);
            const parsed = parsePropGlbScene(gltf, prId);
            if (parsed) props[prId] = parsed;
          } catch {
            // Optional prop fallback handled gracefully by environmentScenery
          }
        })
      );

      const stadium = {};
      await Promise.all(
        stadiumIds.map(async (stId) => {
          try {
            const gltf = await gltfLoader.loadAsync(`./models/stadium/${stId}.glb`);
            const parsed = parseStadiumGlbScene(gltf);
            if (parsed) stadium[stId] = parsed;
          } catch {
            // Optional stadium GLB fallback handled by stadiumCrowd / environmentScenery
          } finally {
            tick();
          }
        })
      );

      const markShared = (geo, mat) => {
        if (geo?.userData) geo.userData.sharedAsset = true;
        if (mat?.userData) mat.userData.sharedAsset = true;
      };
      for (const spData of Object.values(species)) {
        markShared(null, spData.trunkMat);
        markShared(null, spData.crownMat);
        markShared(null, spData.crownDepthMat);
        for (const lod of spData.lods || []) {
          markShared(lod.trunkGeo);
          markShared(lod.crownGeo);
        }
      }
      for (const pl of Object.values(plants)) markShared(pl.geo, pl.mat);
      for (const pr of Object.values(props)) markShared(pr.geo, pr.mat);
      for (const st of Object.values(stadium)) {
        for (const p of st.parts || []) markShared(p.geo, p.mat);
      }

      _forestAssetCache = { species, plants, props, stadium, impostorAtlasTex, manifest, isPreloaded: true };
      return _forestAssetCache;
    } catch (err) {
      console.warn('Forest GLB asset preload failed; using fallback procedural trees:', err);
      _forestPreloadPromise = null;
      return null;
    } finally {
      dracoLoader.dispose();
    }
  })();

  return _forestPreloadPromise;
}

/**
 * Generates lightweight procedural botanical geometries for unit tests and headless Node verification.
 */
export function buildBotanicalAssetLibrary() {
  const trees = {};
  for (const sp of TREE_SPECIES) {
    const entry = SPECIES_BUILDERS[sp];
    const variants = [0, 1].map((v) => ({
      lod0: entry.fn(v, 0),
      lod1: entry.fn(v, 1),
      lod2: entry.fn(v, 2),
    }));
    const impostorGeo = buildImpostorGeometry(entry.impSize[0], entry.impSize[1]);
    trees[sp] = { variants, impostorGeo };
  }
  const bushVariants = [0, 1].map((v) => ({
    lod0: buildBushVariant(v, 0),
    lod1: buildBushVariant(v, 1),
  }));
  const grassGeo = buildRoadsideGrassGeometry();
  return { trees, bushVariants, grassGeo };
}

function buildFallbackAssetPack(trackedGeos, trackedMats, trackedTexs) {
  const lib = buildBotanicalAssetLibrary();
  const trackG = (g) => { trackedGeos.push(g); return g; };
  const trackM = (m) => { trackedMats.push(m); return m; };
  const trackT = (t) => { if (t) trackedTexs.push(t); return t; };

  const barkPair = createBarkTextures(128, 'oak');
  trackT(barkPair.map);
  trackT(barkPair.normalMap);

  const barkMat = trackM(
    applyWindShader(
      new THREE.MeshStandardMaterial({
        map: barkPair.map,
        normalMap: barkPair.normalMap,
        vertexColors: true,
        roughness: 0.9,
      }),
      SHARED_WIND_UNIFORMS,
      { swayAmp: 0.085, flutterAmp: 0, isLeafMaterial: false, key: 'fb-bark' }
    )
  );

  const species = {};
  for (const sp of TREE_SPECIES) {
    const leafTex = trackT(createFoliageTexture(256, sp));
    const crownMat = trackM(
      applyWindShader(
        new THREE.MeshStandardMaterial({
          map: leafTex,
          alphaTest: 0.38,
          side: THREE.DoubleSide,
          vertexColors: true,
          roughness: 0.84,
        }),
        SHARED_WIND_UNIFORMS,
        { swayAmp: 0.09, flutterAmp: 0.048, isLeafMaterial: true, key: `fb-leaf-${sp}` }
      )
    );
    const crownDepthMat = trackM(
      new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: leafTex,
        alphaTest: 0.40,
        side: THREE.DoubleSide,
      })
    );
    const v0 = lib.trees[sp].variants[0];
    const v1 = lib.trees[sp].variants[1];
    trackG(lib.trees[sp].impostorGeo);
    for (const vr of [v0, v1]) {
      trackG(vr.lod0.trunkGeo); trackG(vr.lod0.crownGeo);
      trackG(vr.lod1.trunkGeo); trackG(vr.lod1.crownGeo);
      trackG(vr.lod2.trunkGeo); trackG(vr.lod2.crownGeo);
    }
    species[sp] = {
      trunkMat: barkMat,
      crownMat,
      crownDepthMat,
      lods: [v0.lod0, v0.lod1, v0.lod2],
      impostorSpan: Math.max(SPECIES_BUILDERS[sp].impSize[0], SPECIES_BUILDERS[sp].impSize[1]),
    };
  }

  for (const bv of lib.bushVariants) { trackG(bv.lod0); trackG(bv.lod1); }
  trackG(lib.grassGeo);

  const bushMat = trackM(
    new THREE.MeshStandardMaterial({
      map: trackT(createFoliageTexture(256, 'bush')),
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.82,
    })
  );
  const grassMat = trackM(
    new THREE.MeshStandardMaterial({
      map: trackT(createFoliageTexture(256, 'grass')),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.84,
    })
  );

  const plants = {
    shrub_01: { geo: lib.bushVariants[0].lod0, mat: bushMat },
    shrub_02: { geo: lib.bushVariants[1].lod0, mat: bushMat },
    fern_02: { geo: lib.bushVariants[0].lod1, mat: bushMat },
    grass_medium_01: { geo: lib.grassGeo, mat: grassMat },
    grass_short: { geo: lib.grassGeo, mat: grassMat },
    grass_medium: { geo: lib.grassGeo, mat: grassMat },
    grass_tall_wild: { geo: lib.grassGeo, mat: grassMat },
    grass_dense_cluster: { geo: lib.grassGeo, mat: grassMat },
    grass_mondo: { geo: lib.grassGeo, mat: grassMat },
    grass_timothy: { geo: lib.grassGeo, mat: grassMat },
    grass_rushes: { geo: lib.grassGeo, mat: grassMat },
    grass_lemongrass: { geo: lib.grassGeo, mat: grassMat },
    ground_cover: { geo: lib.grassGeo, mat: grassMat },
  };
  const impostorAtlasTex = trackT(createTreeImpostorAtlasTexture(256));
  return { species, plants, props: {}, stadium: {}, impostorAtlasTex, isPreloaded: false };
}

function getMinimumTrackClearance(tx, tz, samples) {
  let minDistSq = Infinity;
  let nearestIdx = 0;
  for (let k = 0; k < samples.length; k += 1) {
    const sp = samples[k].point;
    const dx = tx - sp.x;
    const dz = tz - sp.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDistSq) {
      minDistSq = d2;
      nearestIdx = k;
    }
  }
  const nearest = samples[nearestIdx];
  const signedSide = (tx - nearest.point.x) * nearest.right.x + (tz - nearest.point.z) * nearest.right.z >= 0 ? 1 : -1;
  return {
    minDist: Math.sqrt(minDistSq),
    nearest,
    nearestY: nearest.point.y,
    nearestBarrierHW: nearest.getBarrierHalfWidth(signedSide),
  };
}

function isCornerInsideSightline(tx, tz, nearest, minDist) {
  if (minDist > 42) return false;
  const signedCurv = nearest.signedCurvature || 0;
  if (Math.abs(signedCurv) < 0.015) return false;
  const rx = tx - nearest.point.x;
  const rz = tz - nearest.point.z;
  const lat = rx * nearest.right.x + rz * nearest.right.z;
  return signedCurv * lat < 0;
}

function createLod3CellInstancedMesh(cellTrees, baseQuadGeo, impostorMat, speciesPack, paletteTints) {
  const impGeo = new THREE.InstancedBufferGeometry();
  impGeo.setAttribute('position', baseQuadGeo.attributes.position);
  impGeo.setAttribute('normal', baseQuadGeo.attributes.normal);
  impGeo.setAttribute('uv', baseQuadGeo.attributes.uv);
  if (baseQuadGeo.index) impGeo.setIndex(baseQuadGeo.index);

  const count = cellTrees.length;
  const rectArr = new Float32Array(count * 4);
  const sizeArr = new Float32Array(count * 2);
  const pad = 0.005;
  const uSpan = 1 / 3 - pad * 2;
  const vSpan = 0.5 - pad * 2;

  const dummy = new THREE.Object3D();
  const impInst = new THREE.InstancedMesh(impGeo, impostorMat, count);
  impInst.visible = false;
  impInst.castShadow = false;
  impInst.receiveShadow = false;

  for (let i = 0; i < count; i += 1) {
    const p = cellTrees[i];
    const spIdx = Math.max(0, TREE_SPECIES.indexOf(p.species));
    const uCol = spIdx % 3;
    const vRow = Math.floor(spIdx / 3);
    rectArr[i * 4 + 0] = uCol / 3 + pad;
    rectArr[i * 4 + 1] = (1 - vRow) * 0.5 + pad;
    rectArr[i * 4 + 2] = uSpan;
    rectArr[i * 4 + 3] = vSpan;

    const span = speciesPack[p.species].impostorSpan;
    sizeArr[i * 2 + 0] = span * p.scale * p.sxFactor;
    sizeArr[i * 2 + 1] = span * p.scale * p.syFactor;

    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    impInst.setMatrixAt(i, dummy.matrix);

    const tint = paletteTints[Math.floor(p.tintRand * paletteTints.length) % paletteTints.length];
    impInst.setColorAt(i, tint);
  }

  impGeo.setAttribute('aAtlasRect', new THREE.InstancedBufferAttribute(rectArr, 4));
  impGeo.setAttribute('aBillboardSize', new THREE.InstancedBufferAttribute(sizeArr, 2));
  impGeo.instanceCount = count;

  impInst.instanceMatrix.needsUpdate = true;
  if (impInst.instanceColor) impInst.instanceColor.needsUpdate = true;
  impInst.computeBoundingSphere();
  if (impInst.boundingSphere) impInst.boundingSphere.radius += 26;

  return { impInst, impGeo };
}

/**
 * Spatial 2D triangle sampler over the actual rendered terrainGeo + shoulderGeo meshes,
 * returning exact barycentric surface height and slope normal at any world (x, z).
 */
function createExactGroundSampler(terrainGeo, shoulderGeo, fallbackHeightFn) {
  const cellSize = 18;
  const buckets = new Map();
  let triCount = 0;

  for (const geo of [shoulderGeo, terrainGeo]) {
    if (!geo?.attributes?.position || !geo?.index) continue;
    const pos = geo.attributes.position.array;
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3;
      const b = idx[i + 1] * 3;
      const c = idx[i + 2] * 3;
      const x0 = pos[a], y0 = pos[a + 1], z0 = pos[a + 2];
      const x1 = pos[b], y1 = pos[b + 1], z1 = pos[b + 2];
      const x2 = pos[c], y2 = pos[c + 1], z2 = pos[c + 2];

      const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
      const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-6) continue;
      nx /= nLen; ny /= nLen; nz /= nLen;

      const denomXZ = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
      if (Math.abs(denomXZ) < 1e-6) continue;

      const minX = Math.min(x0, x1, x2);
      const maxX = Math.max(x0, x1, x2);
      const minZ = Math.min(z0, z1, z2);
      const maxZ = Math.max(z0, z1, z2);
      const tri = {
        x0, y0, z0, x1, y1, z1, x2, y2, z2,
        minX, maxX, minZ, maxZ,
        nx, ny, nz,
        invDenom: 1 / denomXZ,
      };
      triCount += 1;
      const c0x = Math.floor(minX / cellSize);
      const c1x = Math.floor(maxX / cellSize);
      const c0z = Math.floor(minZ / cellSize);
      const c1z = Math.floor(maxZ / cellSize);
      for (let cz = c0z; cz <= c1z; cz += 1) {
        for (let cx = c0x; cx <= c1x; cx += 1) {
          const key = `${cx},${cz}`;
          let arr = buckets.get(key);
          if (!arr) { arr = []; buckets.set(key, arr); }
          arr.push(tri);
        }
      }
    }
  }

  return function sampleExactGround(x, z, nearestIdx = -1) {
    if (triCount > 0) {
      const cx = Math.floor(x / cellSize);
      const cz = Math.floor(z / cellSize);
      const tris = buckets.get(`${cx},${cz}`);
      let bestY = -Infinity;
      let bestNx = 0, bestNy = 1, bestNz = 0;
      let hit = false;
      if (tris) {
        for (let k = 0; k < tris.length; k += 1) {
          const t = tris[k];
          if (x < t.minX - 0.05 || x > t.maxX + 0.05 || z < t.minZ - 0.05 || z > t.maxZ + 0.05) continue;
          const w0 = ((t.z1 - t.z2) * (x - t.x2) + (t.x2 - t.x1) * (z - t.z2)) * t.invDenom;
          const w1 = ((t.z2 - t.z0) * (x - t.x2) + (t.x0 - t.x2) * (z - t.z2)) * t.invDenom;
          const w2 = 1 - w0 - w1;
          if (w0 < -0.002 || w1 < -0.002 || w2 < -0.002) continue;
          const hy = w0 * t.y0 + w1 * t.y1 + w2 * t.y2;
          if (hy > bestY) {
            bestY = hy;
            bestNx = t.nx;
            bestNy = t.ny;
            bestNz = t.nz;
            hit = true;
          }
        }
      }
      if (hit) {
        return { y: bestY, nx: bestNx, ny: bestNy, nz: bestNz, hitRenderedMesh: true };
      }
    }
    const fy = fallbackHeightFn ? fallbackHeightFn(x, z, nearestIdx) : null;
    return { y: fy, nx: 0, ny: 1, nz: 0, hitRenderedMesh: false };
  };
}

/**
 * Builds natural clustered forests, understory shrubs, ferns, and slope-grounded multi-species grass
 * using Sand3D GLBs, 4-tier instanced LOD, single-quad cylindrical LOD3 billboards,
 * leaf-masked directional shadows, GPU wind animation, and deterministic resource disposal.
 */
export function buildRealisticForestEnvironment(
  group,
  samples,
  preset,
  { isExcludedFacilityFootprint, getTerrainOnlyHeightAt, getSurfaceInfoAt, terrainGeo, shoulderGeo, onRockCandidate } = {}
) {
  const hillAmp = preset?.hillAmplitude ?? 1.05;
  const hasBowl = preset?.hasStadiumBowl ?? true;
  const targetTreeTotal = Math.round((preset?.treeCount ?? 1650) * 2.35);

  const trackedGeos = [];
  const trackedMats = [];
  const trackedTexs = [];

  const assetPack = _forestAssetCache || buildFallbackAssetPack(trackedGeos, trackedMats, trackedTexs);

  const baseQuadGeo = buildImpostorGeometry(1.0, 1.0);
  trackedGeos.push(baseQuadGeo);

  const isSand3DAtlas = Boolean(assetPack.manifest?.sand3d);
  const impostorMat = applyBillboardImpostorShader(
    isSand3DAtlas
      ? new THREE.MeshStandardMaterial({
          map: assetPack.impostorAtlasTex,
          color: 0xffffff,
          alphaTest: 0.36,
          transparent: false,
          side: THREE.FrontSide,
          roughness: 0.94,
          metalness: 0.0,
          envMapIntensity: 0.32,
        })
      : new THREE.MeshPhysicalMaterial({
          map: assetPack.impostorAtlasTex,
          color: 0xffffff,
          alphaTest: 0.36,
          transparent: false,
          side: THREE.FrontSide,
          roughness: 0.94,
          metalness: 0.0,
          specularIntensity: 0.04,
          envMapIntensity: 0.20,
        }),
    SHARED_WIND_UNIFORMS,
    { isSand3DAtlas }
  );
  trackedMats.push(impostorMat);

  const pitCorridor = preset?.pitWallBounds;
  const isDaytonaPreset = Boolean(preset?.hasDaytonaComplex);
  const sampleExactGround = createExactGroundSampler(terrainGeo, shoulderGeo, getTerrainOnlyHeightAt);
  const evaluatePlacement = (tx, tz, minClear = 24.5, respectBarrier = false, isGrassPlacement = false) => {
    if (isExcludedFacilityFootprint?.(tx, tz, preset)) return null;
    if (
      pitCorridor &&
      tx >= pitCorridor.blendXMin - 4 &&
      tx <= pitCorridor.blendXMax + 4 &&
      tz >= pitCorridor.blendZMin - 2 &&
      tz <= pitCorridor.blendZMax + 6
    ) {
      return null;
    }
    if (isDaytonaPreset && Math.hypot((tx - 295) / 168, (tz + 268) / 154) < 1.0) {
      return null;
    }
    const { minDist, nearest, nearestY, nearestBarrierHW } = getMinimumTrackClearance(tx, tz, samples);
    const reqDist = respectBarrier ? Math.max(minClear, nearestBarrierHW + 1.45) : minClear;
    if (minDist < reqDist) return null;
    if (isGrassPlacement && getSurfaceInfoAt) {
      const surfInfo = getSurfaceInfoAt(tx, tz, nearest.index);
      if (surfInfo && surfInfo.surface !== 'grass') {
        return null;
      }
    }
    const exact = sampleExactGround(tx, tz, nearest.index);
    const ty =
      exact.y !== null && Number.isFinite(exact.y)
        ? exact.y
        : sampleTerrainHillHeight(tx, tz, minDist, nearestY, hillAmp, {
            hasStadiumBowl: hasBowl,
            hasDaytonaComplex: isDaytonaPreset,
          });
    if (isGrassPlacement && exact.ny < 0.52) return null;
    return { ty, minDist, nearest, nearestBarrierHW, nx: exact.nx, ny: exact.ny, nz: exact.nz };
  };

  const groveCenters = [];
  // Targeted scenic central infield & lakeside park groves (strictly validated clear of road/facilities below)
  const infieldAnchors = isDaytonaPreset
    ? [
        [295, -90, 'mediterranean'],
        [470, -268, 'oak_maple'],
        [150, -140, 'mediterranean'],
        [210, -430, 'pine_birch'],
        [460, -420, 'oak_maple'],
        [-60, -350, 'pine_birch'],
        [520, -160, 'mediterranean'],
        [40, -160, 'oak_maple'],
      ]
    : [
        [60, -180, 'oak_maple'],
        [190, -230, 'pine_birch'],
        [260, -380, 'mediterranean'],
        [-40, -320, 'oak_maple'],
        [140, -420, 'pine_birch'],
        [340, -200, 'oak_maple'],
      ];
  for (const [gx, gz, biome] of infieldAnchors) {
    groveCenters.push({ x: gx, z: gz, nearRoad: true, biome });
  }
  const sampleStep = Math.max(1, Math.floor(samples.length / 76));
  for (let sIdx = 0, g = 0; sIdx < samples.length && g < 76; sIdx += sampleStep, g += 1) {
    const sp = samples[sIdx];
    const side = g % 2 === 0 ? 1 : -1;
    const off = 30 + seededRand(g, 311) * 68;
    groveCenters.push({
      x: sp.point.x + sp.right.x * side * off,
      z: sp.point.z + sp.right.z * side * off,
      nearRoad: true,
      biome: g % 3 === 0 ? 'pine_birch' : g % 3 === 1 ? 'oak_maple' : 'mediterranean',
    });
  }
  for (let g = 0; g < 54; g += 1) {
    const gAng = seededRand(g, 407) * Math.PI * 2;
    const gRad = 120 + seededRand(g, 411) * 630;
    groveCenters.push({
      x: 40 + Math.cos(gAng) * gRad,
      z: -300 + Math.sin(gAng) * gRad,
      nearRoad: false,
      biome: g % 3 === 0 ? 'pine_birch' : g % 3 === 1 ? 'oak_maple' : 'mixed',
    });
  }

  const validTrees = [];
  const validBushes = [];
  const validGrass = [];
  const underTypes = ['shrub_01', 'shrub_02', 'fern_02'];

  for (let i = 0; i < targetTreeTotal * 6 && validTrees.length < targetTreeTotal; i += 1) {
    let tx;
    let tz;
    let biome = 'mixed';
    if (i % 5 !== 0) {
      const grove = groveCenters[i % groveCenters.length];
      biome = grove.biome;
      const spreadA = seededRand(i, 11) * Math.PI * 2;
      const spreadR = Math.pow(seededRand(i, 23), 0.72) * (grove.nearRoad ? 44 : 84);
      tx = grove.x + Math.cos(spreadA) * spreadR;
      tz = grove.z + Math.sin(spreadA) * spreadR;
    } else {
      const ang = seededRand(i, 11) * Math.PI * 2;
      const rad = 78 + seededRand(i, 23) * (preset?.hasDaytonaComplex ? 820 : 700);
      tx = 40 + Math.cos(ang) * rad;
      tz = -300 + Math.sin(ang) * rad;
    }

    const hit = evaluatePlacement(tx, tz, 24.5);
    if (!hit) continue;
    const { ty, minDist, nearest } = hit;

    const sightlineCut = isCornerInsideSightline(tx, tz, nearest, minDist);
    const rKind = seededRand(i, 53);

    if (sightlineCut || rKind < 0.14) {
      const pType = sightlineCut && seededRand(i, 151) > 0.45 ? 'fern_02' : underTypes[i % underTypes.length];
      validBushes.push({
        plantId: pType,
        x: tx,
        y: ty - 0.02,
        z: tz,
        nx: hit.nx,
        ny: hit.ny,
        nz: hit.nz,
        scale: sightlineCut ? 0.65 + seededRand(i, 41) * 0.28 : 0.80 + seededRand(i, 41) * 0.56,
        sxFactor: 1.04,
        syFactor: 0.92,
        rot: seededRand(i, 67) * Math.PI * 2,
        tintRand: seededRand(i, 103),
      });
      continue;
    }

    let species;
    const cxCell = Math.round(tx / 200);
    const czCell = Math.round(tz / 200);
    const cellTriplet = Math.abs(cxCell * 7 + czCell * 13) % 4;
    if (ty > 8.2 && rKind < 0.68) {
      species = rKind < 0.50 ? 'pine' : 'birch';
    } else if (biome === 'pine_birch') {
      species = rKind < 0.50 ? 'pine' : rKind < 0.78 ? 'birch' : 'oak';
    } else if (biome === 'mediterranean') {
      species = rKind < 0.36 ? 'cypress' : rKind < 0.68 ? 'acacia' : 'oak';
    } else if (cellTriplet === 0) {
      species = rKind < 0.45 ? 'oak' : rKind < 0.75 ? 'maple' : 'birch';
    } else if (cellTriplet === 1) {
      species = rKind < 0.45 ? 'pine' : rKind < 0.78 ? 'oak' : 'cypress';
    } else if (cellTriplet === 2) {
      species = rKind < 0.45 ? 'maple' : rKind < 0.78 ? 'birch' : 'acacia';
    } else {
      species = rKind < 0.45 ? 'oak' : rKind < 0.78 ? 'pine' : 'maple';
    }

    const baseScale = (species === 'cypress' ? 0.98 + seededRand(i, 41) * 0.66 : 0.96 + seededRand(i, 41) * 0.86);
    validTrees.push({
      x: tx,
      y: ty - 0.12 * baseScale,
      z: tz,
      species,
      scale: baseScale,
      sxFactor: 0.88 + seededRand(i, 59) * 0.24,
      syFactor: 0.88 + seededRand(i, 61) * 0.24,
      rot: seededRand(i, 67) * Math.PI * 2,
      leanX: (seededRand(i, 71) - 0.5) * 0.065,
      leanZ: (seededRand(i, 73) - 0.5) * 0.065,
      tintRand: seededRand(i, 103),
    });

    if (minDist < 125 && seededRand(i, 107) > 0.48) {
      const bAng = seededRand(i, 109) * Math.PI * 2;
      const bDist = 2.1 + seededRand(i, 113) * 2.4;
      const bx = tx + Math.cos(bAng) * bDist;
      const bz = tz + Math.sin(bAng) * bDist;
      const bHit = evaluatePlacement(bx, bz, 22.0);
      if (bHit) {
        const uType = underTypes[(i + Math.floor(seededRand(i, 127) * 3)) % underTypes.length];
        validBushes.push({
          plantId: uType,
          x: bx,
          y: bHit.ty - 0.04,
          z: bz,
          scale: 0.76 + seededRand(i, 127) * 0.52,
          sxFactor: 1.05,
          syFactor: 0.94,
          rot: seededRand(i, 131) * Math.PI * 2,
          tintRand: seededRand(i, 137),
        });
      }
    }

    if (onRockCandidate) {
      onRockCandidate(tx, ty, tz, minDist, i);
    }
  }

  const pickCellMeadowBiome = (x, z) => {
    const cxCell = Math.round(x / 110);
    const czCell = Math.round(z / 110);
    const h = Math.abs(cxCell * 17 + czCell * 31) % 4;
    if (h === 0) return ['grass_timothy', 'grass_tall_wild'];
    if (h === 1) return ['grass_dense_cluster', 'grass_lemongrass'];
    if (h === 2) return ['grass_timothy', 'grass_dense_cluster'];
    return ['grass_tall_wild', 'grass_lemongrass'];
  };

  // 1. Lush Trackside Grass Verges & Outer Embankments (continuous slope-grounded tufts outside barriers)
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    for (const side of [-1, 1]) {
      const barrierHW = s.getBarrierHalfWidth(side);
      for (let c = 0; c < 6; c += 1) {
        const seedIdx = i * 12 + (side > 0 ? 6 : 0) + c;
        if (seededRand(seedIdx, 509) < 0.12) continue;
        const off = barrierHW + 1.0 + seededRand(seedIdx, 521) * 14.5;
        const gx = s.point.x + s.right.x * side * off + (seededRand(seedIdx, 523) - 0.5) * 2.6;
        const gz = s.point.z + s.right.z * side * off + (seededRand(seedIdx, 541) - 0.5) * 2.6;
        const gHit = evaluatePlacement(gx, gz, barrierHW + 1.15, true, true);
        if (!gHit) continue;
        const nearPad = isDaytonaPreset
          ? gz < -615 || (gx > 85 && gx < 220 && gz > -510 && gz < -340)
          : gz > 35 || (gx > -275 && gx < -65 && gz > -45 && gz < 120);
        const vPick = seededRand(seedIdx, 569);
        let variant;
        if (off < barrierHW + 4.8) {
          variant =
            vPick < 0.44
              ? 'grass_short'
              : vPick < 0.68
                ? 'ground_cover'
                : vPick < 0.88
                  ? nearPad
                    ? 'grass_mondo'
                    : 'grass_dense_cluster'
                  : 'grass_medium';
        } else {
          const [spA] = pickCellMeadowBiome(gx, gz);
          variant =
            vPick < 0.36
              ? 'grass_medium'
              : vPick < 0.62
                ? 'grass_dense_cluster'
                : vPick < 0.84
                  ? spA
                  : 'grass_short';
        }
        const scaleBase =
          variant === 'grass_tall_wild' || variant === 'grass_timothy'
            ? 1.05 + seededRand(seedIdx, 547) * 0.38
            : variant === 'ground_cover'
              ? 0.95 + seededRand(seedIdx, 547) * 0.38
              : 1.06 + seededRand(seedIdx, 547) * 0.42;
        validGrass.push({
          variant,
          x: gx,
          y: gHit.ty - 0.015,
          z: gz,
          nx: gHit.nx,
          ny: gHit.ny,
          nz: gHit.nz,
          scale: scaleBase,
          rot: seededRand(seedIdx, 557) * Math.PI * 2,
          tintRand: seededRand(seedIdx, 563),
        });
      }
    }
  }

  // 2. Full-circuit inner infield meadows, stadium embankments, Lake Lloyd banks & hillsides
  let minBndX = Infinity;
  let maxBndX = -Infinity;
  let minBndZ = Infinity;
  let maxBndZ = -Infinity;
  for (let i = 0; i < samples.length; i += 2) {
    const p = samples[i].point;
    if (p.x < minBndX) minBndX = p.x;
    if (p.x > maxBndX) maxBndX = p.x;
    if (p.z < minBndZ) minBndZ = p.z;
    if (p.z > maxBndZ) maxBndZ = p.z;
  }
  const meadowPad = 125;
  const gridStep = 10.5;
  const maxGrassTotal = 11500;
  let mSeed = 10000;
  for (let gz0 = minBndZ - meadowPad; gz0 <= maxBndZ + meadowPad && validGrass.length < maxGrassTotal; gz0 += gridStep) {
    for (let gx0 = minBndX - meadowPad; gx0 <= maxBndX + meadowPad && validGrass.length < maxGrassTotal; gx0 += gridStep) {
      mSeed += 1;
      for (let sub = 0; sub < 2 && validGrass.length < maxGrassTotal; sub += 1) {
        const sId = mSeed * 3 + sub;
        if (seededRand(sId, 601) < 0.16) continue;
        const gx = gx0 + seededRand(sId, 607) * gridStep;
        const gz = gz0 + seededRand(sId, 613) * gridStep;
        const gHit = evaluatePlacement(gx, gz, 13.0, true, true);
        if (!gHit || gHit.minDist > 145) continue;
        const nearTrack = gHit.minDist < (gHit.nearestBarrierHW || 11.6) + 9.0;
        const lakeNorm = isDaytonaPreset ? Math.hypot((gx - 295) / 168, (gz + 268) / 154) : 99;
        const isWetBank = (isDaytonaPreset && lakeNorm >= 1.0 && lakeNorm <= 1.24) || (gHit.minDist > 38 && gHit.ty < 0.85 && seededRand(sId, 647) > 0.72);
        const vp = seededRand(sId, 617);
        let variant;
        if (isWetBank) {
          variant = vp < 0.56 ? 'grass_rushes' : vp < 0.82 ? 'grass_tall_wild' : 'grass_medium';
        } else if (nearTrack) {
          variant = vp < 0.42 ? 'grass_short' : vp < 0.68 ? 'grass_medium' : vp < 0.85 ? 'ground_cover' : 'grass_dense_cluster';
        } else {
          const [spA, spB] = pickCellMeadowBiome(gx, gz);
          variant =
            vp < 0.34
              ? 'grass_medium'
              : vp < 0.60
                ? spA
                : vp < 0.82
                  ? spB
                  : vp < 0.92
                    ? 'ground_cover'
                    : 'grass_mondo';
        }
        const scaleBase =
          variant === 'grass_rushes' || variant === 'grass_timothy' || variant === 'grass_tall_wild'
            ? 1.08 + seededRand(sId, 619) * 0.42
            : variant === 'ground_cover'
              ? 0.96 + seededRand(sId, 619) * 0.40
              : 1.08 + seededRand(sId, 619) * 0.44;
        validGrass.push({
          variant,
          x: gx,
          y: gHit.ty - 0.015,
          z: gz,
          nx: gHit.nx,
          ny: gHit.ny,
          nz: gHit.nz,
          scale: scaleBase,
          rot: seededRand(sId, 631) * Math.PI * 2,
          tintRand: seededRand(sId, 641),
        });
      }
    }
  }

  // 110m spatial grid keeps close LOD0/grass pockets localized so off-camera cells cull tightly
  const CELL_SIZE = 110;
  const cellsMap = new Map();
  const getOrCreateCell = (x, z) => {
    const cx = Math.round(x / CELL_SIZE);
    const cz = Math.round(z / CELL_SIZE);
    const key = `${cx},${cz}`;
    let cell = cellsMap.get(key);
    if (!cell) {
      cell = {
        cx: cx * CELL_SIZE,
        cz: cz * CELL_SIZE,
        trees: [],
        bushes: [],
        grass: [],
        bounds: new THREE.Box3(),
        grassBounds: new THREE.Box3(),
        hasGrassBounds: false,
        lodGroups: [[], [], [], []],
        shadowCasters: [],
        bushInsts: [],
        grassInsts: [],
        grassNearInsts: [],
        grassMidInsts: [],
        activeLod: -1,
        activeShadow: false,
        culledByView: false,
      };
      cellsMap.set(key, cell);
    }
    return cell;
  };

  for (const t of validTrees) getOrCreateCell(t.x, t.z).trees.push(t);
  for (const b of validBushes) getOrCreateCell(b.x, b.z).bushes.push(b);
  for (const g of validGrass) getOrCreateCell(g.x, g.z).grass.push(g);

  const dummy = new THREE.Object3D();
  const paletteTints = [
    new THREE.Color(0xeff6dc),
    new THREE.Color(0xdcecc0),
    new THREE.Color(0xcce2ae),
    new THREE.Color(0xf0efc2),
    new THREE.Color(0xd6e6b8),
    new THREE.Color(0xe3efd0),
  ];
  const barkTints = [
    new THREE.Color(0xf2ece4),
    new THREE.Color(0xe6ded4),
    new THREE.Color(0xdcd2c6),
  ];

  const _bndMin = new THREE.Vector3();
  const _bndMax = new THREE.Vector3();
  const cells = Array.from(cellsMap.values());
  for (const cell of cells) {
    for (const t of cell.trees) {
      const rPad = 10 * t.scale * t.sxFactor;
      const hPad = 24 * t.scale * t.syFactor;
      _bndMin.set(t.x - rPad, t.y - 1.5, t.z - rPad);
      _bndMax.set(t.x + rPad, t.y + hPad, t.z + rPad);
      cell.bounds.expandByPoint(_bndMin);
      cell.bounds.expandByPoint(_bndMax);
    }
    for (const b of cell.bushes) {
      const rPad = 3.2 * b.scale * b.sxFactor;
      const hPad = 4.0 * b.scale * b.syFactor;
      _bndMin.set(b.x - rPad, b.y - 0.8, b.z - rPad);
      _bndMax.set(b.x + rPad, b.y + hPad, b.z + rPad);
      cell.bounds.expandByPoint(_bndMin);
      cell.bounds.expandByPoint(_bndMax);
      cell.grassBounds.expandByPoint(_bndMin);
      cell.grassBounds.expandByPoint(_bndMax);
      cell.hasGrassBounds = true;
    }
    for (const g of cell.grass) {
      const rPad = 2.0 * g.scale;
      const hPad = 2.2 * g.scale;
      _bndMin.set(g.x - rPad, g.y - 0.6, g.z - rPad);
      _bndMax.set(g.x + rPad, g.y + hPad, g.z + rPad);
      cell.bounds.expandByPoint(_bndMin);
      cell.bounds.expandByPoint(_bndMax);
      cell.grassBounds.expandByPoint(_bndMin);
      cell.grassBounds.expandByPoint(_bndMax);
      cell.hasGrassBounds = true;
    }
    if (cell.bounds.isEmpty()) {
      const half = CELL_SIZE * 0.5;
      cell.bounds.set(
        _bndMin.set(cell.cx - half, -2, cell.cz - half),
        _bndMax.set(cell.cx + half, 24, cell.cz + half)
      );
    }
  }
  const instancedEntries = [];

  for (const cell of cells) {
    // 1. Trees: LOD0, LOD1, LOD2 InstancedMesh per species (reusing shared decoded GLBs -> zero vertex copies!)
    for (const sp of TREE_SPECIES) {
      const list = cell.trees.filter((t) => t.species === sp);
      if (!list.length) continue;
      const spData = assetPack.species[sp];

      for (let lod = 0; lod < 3; lod += 1) {
        const lodGeo = spData.lods[lod];
        const trunkInst = new THREE.InstancedMesh(lodGeo.trunkGeo, spData.trunkMat, list.length);
        const crownInst = new THREE.InstancedMesh(lodGeo.crownGeo, spData.crownMat, list.length);
        trunkInst.visible = false;
        crownInst.visible = false;
        trunkInst.receiveShadow = lod <= 1;
        crownInst.receiveShadow = false;
        if (lod === 0 && spData.crownDepthMat) {
          crownInst.customDepthMaterial = spData.crownDepthMat;
        }

        for (let idx = 0; idx < list.length; idx += 1) {
          const p = list[idx];
          const tint = paletteTints[Math.floor(p.tintRand * paletteTints.length) % paletteTints.length];
          const bTint = barkTints[idx % barkTints.length];
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(p.leanX, p.rot, p.leanZ, 'YXZ');
          dummy.scale.set(p.scale * p.sxFactor, p.scale * p.syFactor, p.scale * p.sxFactor);
          dummy.updateMatrix();
          trunkInst.setMatrixAt(idx, dummy.matrix);
          crownInst.setMatrixAt(idx, dummy.matrix);
          trunkInst.setColorAt(idx, bTint);
          crownInst.setColorAt(idx, tint);
        }

        trunkInst.instanceMatrix.needsUpdate = true;
        crownInst.instanceMatrix.needsUpdate = true;
        if (trunkInst.instanceColor) trunkInst.instanceColor.needsUpdate = true;
        if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
        trunkInst.computeBoundingSphere();
        crownInst.computeBoundingSphere();

        cell.lodGroups[lod].push(trunkInst, crownInst);
        if (lod === 0) {
          cell.shadowCasters.push(trunkInst, crownInst);
        }
        instancedEntries.push({ inst: trunkInst, maxCount: list.length });
        instancedEntries.push({ inst: crownInst, maxCount: list.length });
        group.add(trunkInst, crownInst);
      }
    }

    // 2. LOD3: 1 single camera-facing cylindrical billboard InstancedMesh per cell across all species
    if (cell.trees.length > 0) {
      const { impInst, impGeo } = createLod3CellInstancedMesh(
        cell.trees,
        baseQuadGeo,
        impostorMat,
        assetPack.species,
        paletteTints
      );
      trackedGeos.push(impGeo);
      cell.lodGroups[3].push(impInst);
      instancedEntries.push({ inst: impInst, impGeo, maxCount: cell.trees.length });
      group.add(impInst);
    }

    // 3. Understory Shrubs & Woodland Ferns
    for (const plantId of underTypes) {
      const pList = cell.bushes.filter((b) => b.plantId === plantId);
      if (!pList.length) continue;
      const pData = assetPack.plants[plantId];
      const pInst = new THREE.InstancedMesh(pData.geo, pData.mat, pList.length);
      pInst.visible = false;
      pInst.castShadow = false;
      pInst.receiveShadow = true;

      for (let idx = 0; idx < pList.length; idx += 1) {
        const b = pList[idx];
        const tint = paletteTints[Math.floor(b.tintRand * paletteTints.length) % paletteTints.length];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.rot, 0);
        dummy.scale.set(b.scale * b.sxFactor, b.scale * b.syFactor, b.scale * b.sxFactor);
        dummy.updateMatrix();
        pInst.setMatrixAt(idx, dummy.matrix);
        pInst.setColorAt(idx, tint);
      }

      pInst.instanceMatrix.needsUpdate = true;
      if (pInst.instanceColor) pInst.instanceColor.needsUpdate = true;
      pInst.computeBoundingSphere();
      cell.bushInsts.push(pInst);
      instancedEntries.push({ inst: pInst, maxCount: pList.length });
      group.add(pInst);
    }

    // 4. Multi-Species Sand3D Grass, Rushes & Ground Cover (slope-aligned, root-grounded, culled by distance)
    if (cell.grass.length > 0) {
      const grassTints = [
        new THREE.Color(0xcde89a),
        new THREE.Color(0xdcf0a6),
        new THREE.Color(0xbcd982),
        new THREE.Color(0xe0e68e),
        new THREE.Color(0xb0d17a),
      ];
      const upVec = new THREE.Vector3(0, 1, 0);
      const slopeNorm = new THREE.Vector3();
      const slopeQuat = new THREE.Quaternion();
      const yawQuat = new THREE.Quaternion();
      for (const gvId of GRASS_SPECIES_IDS) {
        const gList = cell.grass.filter((g) => (g.variant || 'grass_medium') === gvId);
        if (!gList.length) continue;
        const gData = assetPack.plants[gvId] || assetPack.plants.grass_medium_01;
        if (!gData) continue;
        const gInst = new THREE.InstancedMesh(gData.geo, gData.mat, gList.length);
        gInst.userData.isGrassMesh = true;
        gInst.visible = false;
        gInst.castShadow = false;
        gInst.receiveShadow = false;

        const isTallUpright = gvId === 'grass_timothy' || gvId === 'grass_rushes';
        const tiltWeight = isTallUpright ? 0.48 : 0.88;

        for (let idx = 0; idx < gList.length; idx += 1) {
          const g = gList[idx];
          const tint = grassTints[Math.floor(g.tintRand * grassTints.length) % grassTints.length];
          dummy.position.set(g.x, g.y, g.z);
          slopeNorm.set(
            (g.nx || 0) * tiltWeight,
            1 - tiltWeight + (g.ny ?? 1) * tiltWeight,
            (g.nz || 0) * tiltWeight
          ).normalize();
          slopeQuat.setFromUnitVectors(upVec, slopeNorm);
          yawQuat.setFromAxisAngle(upVec, g.rot);
          dummy.quaternion.copy(slopeQuat).multiply(yawQuat);
          dummy.scale.set(g.scale, g.scale * 0.96, g.scale);
          dummy.updateMatrix();
          gInst.setMatrixAt(idx, dummy.matrix);
          gInst.setColorAt(idx, tint);
        }

        gInst.instanceMatrix.needsUpdate = true;
        if (gInst.instanceColor) gInst.instanceColor.needsUpdate = true;
        gInst.computeBoundingSphere();
        cell.grassInsts.push(gInst);
        if (gvId === 'grass_medium') cell.grassMidInsts.push(gInst);
        else cell.grassNearInsts.push(gInst);
        instancedEntries.push({ inst: gInst, maxCount: gList.length });
        group.add(gInst);
      }
    }
  }

  // 5. Overhead Aerial Canopy-Cap Layer (1 draw call, visible only at high altitude so trackside LOD0-3 stay pure)
  let aerialCapInst = null;
  const aerialCapTex = validTrees.length > 0 ? buildAerialCanopyCapTexture() : null;
  if (aerialCapTex) {
    const capGeo = new THREE.PlaneGeometry(1, 1);
    capGeo.rotateX(-Math.PI / 2);
    const capMat = new THREE.MeshLambertMaterial({
      map: aerialCapTex,
      alphaTest: 0.25,
      transparent: false,
      side: THREE.FrontSide,
    });
    trackedGeos.push(capGeo);
    trackedMats.push(capMat);
    trackedTexs.push(aerialCapTex);

    aerialCapInst = new THREE.InstancedMesh(capGeo, capMat, validTrees.length);
    aerialCapInst.userData.isAerialCanopyCap = true;
    aerialCapInst.visible = false;
    aerialCapInst.castShadow = false;
    aerialCapInst.receiveShadow = false;

    const capPalette = {
      oak: [new THREE.Color(0x96cf78), new THREE.Color(0xa6d984), new THREE.Color(0x88bf6d)],
      maple: [new THREE.Color(0xa9cf6c), new THREE.Color(0xc9bd6d), new THREE.Color(0x94bf64)],
      pine: [new THREE.Color(0x6da669), new THREE.Color(0x5f965d), new THREE.Color(0x7ab071)],
      birch: [new THREE.Color(0xb6db80), new THREE.Color(0xa4cf72), new THREE.Color(0xc4e08a)],
      acacia: [new THREE.Color(0x9ec26a), new THREE.Color(0xb0c973), new THREE.Color(0x8eb25f)],
      cypress: [new THREE.Color(0x5c915e), new THREE.Color(0x4f8254), new THREE.Color(0x699e69)],
    };

    for (let idx = 0; idx < validTrees.length; idx += 1) {
      const t = validTrees[idx];
      const pal = capPalette[t.species] || capPalette.oak;
      const tint = pal[Math.floor(t.tintRand * pal.length) % pal.length];
      const baseDiam =
        t.species === 'cypress'
          ? 3.8
          : t.species === 'pine'
            ? 7.4
            : t.species === 'acacia'
              ? 9.6
              : 8.8;
      const diamX = baseDiam * t.scale * (t.sxFactor || 1.0);
      const diamZ = baseDiam * t.scale * (0.9 + (t.tintRand || 0) * 0.22);
      const crownY = t.y + (t.species === 'cypress' ? 5.8 : 4.7) * t.scale + (t.tintRand - 0.5) * 0.45;
      dummy.position.set(t.x, crownY, t.z);
      dummy.rotation.set(0, t.rot || 0, 0);
      dummy.scale.set(diamX, 1, diamZ);
      dummy.updateMatrix();
      aerialCapInst.setMatrixAt(idx, dummy.matrix);
      aerialCapInst.setColorAt(idx, tint);
    }

    aerialCapInst.instanceMatrix.needsUpdate = true;
    if (aerialCapInst.instanceColor) aerialCapInst.instanceColor.needsUpdate = true;
    aerialCapInst.computeBoundingSphere();
    instancedEntries.push({ inst: aerialCapInst, maxCount: validTrees.length });
    group.add(aerialCapInst);
  }

  let qualityLevel = 'auto';
  let adaptiveTier = 0;
  let qualityDensity = 1.0;
  let shadowsAllowed = true;
  let lastLodCamX = Infinity;
  let lastLodCamZ = Infinity;
  let lastLodCamY = Infinity;
  let lastLodFwdX = 0;
  let lastLodFwdZ = -1;
  let lastHasFwd = false;
  let lastHasCam = false;
  let lastCamFov = 0;
  let lastCamFar = 0;
  let lastCamAspect = 0;
  const activeThresholds = { ...LOD_THRESHOLDS };
  const cullingStats = {
    totalCells: cells.length,
    visibleCells: 0,
    culledCells: 0,
    lodCounts: [0, 0, 0, 0],
    visibleBushMeshes: 0,
    visibleGrassMeshes: 0,
    visibleInstancedMeshes: 0,
    totalInstancedMeshes: 0,
  };

  const recomputeForestBudget = () => {
    const effLow = qualityLevel === 'low' || (qualityLevel === 'auto' && adaptiveTier >= 3);
    const effMed = qualityLevel === 'medium' || (qualityLevel === 'auto' && adaptiveTier >= 1);
    const effUltra = qualityLevel === 'ultra';
    const effHigh = qualityLevel === 'high' || effUltra;
    if (effLow) {
      qualityDensity = 0.46;
      shadowsAllowed = false;
      activeThresholds.lod0Max = 24;
      activeThresholds.lod1Max = 54;
      activeThresholds.lod2Max = 88;
      activeThresholds.shadowMax = 0;
      activeThresholds.bushMax = 34;
      activeThresholds.grassNearMax = qualityLevel === 'low' ? 0 : 15;
      activeThresholds.grassMax = qualityLevel === 'low' ? 18 : 22;
      SHARED_WIND_UNIFORMS.uWindStrength.value = 0.55;
    } else if (effMed) {
      const tScale = qualityLevel === 'auto' && adaptiveTier >= 2 ? 0.72 : 0.86;
      qualityDensity = qualityLevel === 'auto' && adaptiveTier >= 2 ? 0.60 : 0.78;
      shadowsAllowed = false;
      activeThresholds.lod0Max = Math.max(26, Math.round(LOD_THRESHOLDS.lod0Max * tScale));
      activeThresholds.lod1Max = Math.round(LOD_THRESHOLDS.lod1Max * tScale);
      activeThresholds.lod2Max = Math.round(LOD_THRESHOLDS.lod2Max * tScale);
      activeThresholds.shadowMax = 0;
      activeThresholds.bushMax = Math.round(LOD_THRESHOLDS.bushMax * tScale);
      activeThresholds.grassNearMax = qualityLevel === 'auto' && adaptiveTier >= 2 ? 16 : 20;
      activeThresholds.grassMax = qualityLevel === 'auto' && adaptiveTier >= 2 ? 24 : 30;
      SHARED_WIND_UNIFORMS.uWindStrength.value = 0.85;
    } else {
      qualityDensity = 1.0;
      shadowsAllowed = effHigh;
      activeThresholds.lod0Max = effUltra ? 105 : effHigh ? 90 : LOD_THRESHOLDS.lod0Max;
      activeThresholds.lod1Max = effUltra ? 205 : effHigh ? 185 : LOD_THRESHOLDS.lod1Max;
      activeThresholds.lod2Max = effUltra ? 340 : effHigh ? 310 : LOD_THRESHOLDS.lod2Max;
      activeThresholds.shadowMax = effUltra ? 70 : effHigh ? 55 : 0;
      activeThresholds.bushMax = effUltra ? 160 : effHigh ? 145 : LOD_THRESHOLDS.bushMax;
      activeThresholds.grassNearMax = effUltra ? 40 : effHigh ? 34 : LOD_THRESHOLDS.grassNearMax;
      activeThresholds.grassMax = effUltra ? 96 : effHigh ? 88 : LOD_THRESHOLDS.grassMax;
      SHARED_WIND_UNIFORMS.uWindStrength.value = 1.0;
    }
    for (const entry of instancedEntries) {
      const nextCount = Math.max(1, Math.min(entry.maxCount, Math.round(entry.maxCount * qualityDensity)));
      entry.inst.count = nextCount;
      if (entry.impGeo) entry.impGeo.instanceCount = nextCount;
    }
    updateCellLod(lastLodCamX, lastLodCamZ, true, lastLodFwdX, lastLodFwdZ, lastHasFwd, null, lastLodCamY);
  };

  const updateCellLod = (camX, camZ, force = false, camFwdX = 0, camFwdZ = 0, hasFwd = false, camera = null, camY = 0) => {
    const useFrustum = Boolean(camera && camera.projectionMatrix && camera.matrixWorldInverse);
    const movedSq = (camX - lastLodCamX) ** 2 + (camZ - lastLodCamZ) ** 2 + (camY - lastLodCamY) ** 2;
    let turned = false;
    let projChanged = false;
    if (useFrustum) {
      const q = camera.quaternion;
      const qDot = q ? Math.abs(q.dot(_lastLodQuat)) : 0;
      turned = !lastHasCam || qDot < 0.99985;
      projChanged =
        Math.abs((camera.fov || 0) - lastCamFov) > 0.25 ||
        Math.abs((camera.far || 0) - lastCamFar) > 1.0 ||
        Math.abs((camera.aspect || 0) - lastCamAspect) > 0.01;
    } else {
      turned = hasFwd && (!lastHasFwd || (camFwdX * lastLodFwdX + camFwdZ * lastLodFwdZ) < 0.9965);
    }
    if (!force && movedSq < 4.0 && !turned && !projChanged) return;

    lastLodCamX = camX;
    lastLodCamY = camY;
    lastLodCamZ = camZ;
    if (hasFwd) {
      lastLodFwdX = camFwdX;
      lastLodFwdZ = camFwdZ;
      lastHasFwd = true;
    } else {
      lastHasFwd = false;
    }
    if (useFrustum) {
      if (camera.quaternion) _lastLodQuat.copy(camera.quaternion);
      lastHasCam = true;
      lastCamFov = camera.fov || 0;
      lastCamFar = camera.far || 0;
      lastCamAspect = camera.aspect || 0;
      if (camera.matrixWorld) {
        _camInvMat.copy(camera.matrixWorld).invert();
        _projScreenMat.multiplyMatrices(camera.projectionMatrix, _camInvMat);
      } else {
        _projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      }
      _camFrustum.setFromProjectionMatrix(_projScreenMat);
    } else {
      lastHasCam = false;
    }

    const h = activeThresholds.hysteresis;
    const t0 = activeThresholds.lod0Max;
    const t1 = activeThresholds.lod1Max;
    const t2 = activeThresholds.lod2Max;
    const tSh = activeThresholds.shadowMax;
    const half = CELL_SIZE * 0.5;
    const rearCullDot = -(half + 14);
    const camFar = useFrustum && camera.far ? camera.far : Infinity;

    let visCells = 0;
    let culledCount = 0;
    let l0 = 0;
    let l1 = 0;
    let l2 = 0;
    let l3 = 0;
    let visBush = 0;
    let visGrass = 0;
    let visInst = 0;

    for (const cell of cells) {
      const dx = Math.max(0, Math.abs(cell.cx - camX) - half);
      const dz = Math.max(0, Math.abs(cell.cz - camZ) - half);
      const dist = Math.hypot(dx, dz);

      const toCellX = cell.cx - camX;
      const toCellZ = cell.cz - camZ;
      const fwdProj = hasFwd ? toCellX * camFwdX + toCellZ * camFwdZ : dist;
      let viewCulled;
      if (useFrustum) {
        viewCulled = dist > camFar + 28 || !_camFrustum.intersectsBox(cell.bounds);
      } else {
        // Fallback rear-view dot culling for headless calls without a camera frustum
        viewCulled = hasFwd && (fwdProj < rearCullDot || (fwdProj < -18 && dist > 32));
      }

      if (viewCulled) {
        culledCount += 1;
        if (!cell.culledByView) {
          cell.culledByView = true;
          for (let l = 0; l < 4; l += 1) {
            for (const m of cell.lodGroups[l]) m.visible = false;
          }
          for (const m of cell.bushInsts) m.visible = false;
          for (const m of cell.grassInsts) m.visible = false;
          if (cell.activeShadow) {
            cell.activeShadow = false;
            for (const m of cell.shadowCasters) m.castShadow = false;
          }
        }
        continue;
      }

      visCells += 1;
      const wasCulled = cell.culledByView;
      cell.culledByView = false;

      // Off-axis cells outside the forward sightline cone step smoothly to lighter LODs without popping ahead
      const centerDist = Math.hypot(toCellX, toCellZ);
      const offAxisBias = hasFwd && centerDist > 36 && fwdProj < centerDist * 0.28 ? 24 : 0;
      const effDist = dist + offAxisBias;

      let nextLod = wasCulled ? -1 : cell.activeLod;
      if (nextLod < 0) {
        nextLod = effDist < t0 ? 0 : effDist < t1 ? 1 : effDist < t2 ? 2 : 3;
      } else if (nextLod === 0) {
        if (effDist > t0 + h) nextLod = effDist < t1 ? 1 : effDist < t2 ? 2 : 3;
      } else if (nextLod === 1) {
        if (effDist < t0 - h) nextLod = 0;
        else if (effDist > t1 + h) nextLod = effDist < t2 ? 2 : 3;
      } else if (nextLod === 2) {
        if (effDist < t1 - h) nextLod = effDist < t0 ? 0 : 1;
        else if (effDist > t2 + h) nextLod = 3;
      } else if (effDist < t2 - h) {
        nextLod = effDist < t1 ? (effDist < t0 ? 0 : 1) : 2;
      }

      if (wasCulled || nextLod !== cell.activeLod) {
        cell.activeLod = nextLod;
        for (let l = 0; l < 4; l += 1) {
          const vis = l === nextLod;
          for (const m of cell.lodGroups[l]) m.visible = vis;
        }
      }
      if (nextLod === 0) l0 += 1;
      else if (nextLod === 1) l1 += 1;
      else if (nextLod === 2) l2 += 1;
      else l3 += 1;
      visInst += cell.lodGroups[nextLod].length;

      const wantShadow = shadowsAllowed && nextLod === 0 && dist < tSh;
      if (wantShadow !== cell.activeShadow) {
        cell.activeShadow = wantShadow;
        for (const m of cell.shadowCasters) m.castShadow = wantShadow;
      }

      const groundInView = !useFrustum || (cell.hasGrassBounds && _camFrustum.intersectsBox(cell.grassBounds));
      const showBush = groundInView && dist < activeThresholds.bushMax && (useFrustum || !hasFwd || fwdProj > -half * 0.65);
      for (const m of cell.bushInsts) m.visible = showBush;
      if (showBush) {
        visBush += cell.bushInsts.length;
        visInst += cell.bushInsts.length;
      }

      const grassInFwd = useFrustum ? groundInView : (!hasFwd || fwdProj > -18);
      const showGrassMid = activeThresholds.grassMax > 0 && grassInFwd && dist < activeThresholds.grassMax;
      const showGrassNear = activeThresholds.grassNearMax > 0 && grassInFwd && dist < activeThresholds.grassNearMax && (useFrustum || !hasFwd || fwdProj >= dist * 0.15 || dist < 12);
      for (const m of cell.grassMidInsts) m.visible = showGrassMid;
      for (const m of cell.grassNearInsts) m.visible = showGrassNear;
      if (showGrassMid) {
        visGrass += cell.grassMidInsts.length;
        visInst += cell.grassMidInsts.length;
      }
      if (showGrassNear) {
        visGrass += cell.grassNearInsts.length;
        visInst += cell.grassNearInsts.length;
      }
    }

    if (aerialCapInst) {
      aerialCapInst.visible = camY > 45;
    }

    cullingStats.totalCells = cells.length;
    cullingStats.visibleCells = visCells;
    cullingStats.culledCells = culledCount;
    cullingStats.lodCounts[0] = l0;
    cullingStats.lodCounts[1] = l1;
    cullingStats.lodCounts[2] = l2;
    cullingStats.lodCounts[3] = l3;
    cullingStats.visibleBushMeshes = visBush;
    cullingStats.visibleGrassMeshes = visGrass;
    cullingStats.visibleInstancedMeshes = visInst;
    cullingStats.totalInstancedMeshes = instancedEntries.length;
  };

  updateCellLod(0, 108, true);

  // Collect one representative mesh per distinct shader/LOD variant for upfront compilation
  const prewarmMeshes = [];
  const seenShaderKeys = new Set();
  for (const cell of cells) {
    for (let lod = 0; lod < 4; lod += 1) {
      for (const m of cell.lodGroups[lod]) {
        const key = `${lod}:${m.material?.uuid || ''}:${m.customDepthMaterial ? 1 : 0}`;
        if (!seenShaderKeys.has(key)) {
          seenShaderKeys.add(key);
          prewarmMeshes.push(m);
        }
      }
    }
    for (const m of cell.bushInsts) {
      const key = `bush:${m.material?.uuid || ''}`;
      if (!seenShaderKeys.has(key)) {
        seenShaderKeys.add(key);
        prewarmMeshes.push(m);
      }
    }
    for (const m of cell.grassInsts) {
      const key = `grass:${m.material?.uuid || ''}`;
      if (!seenShaderKeys.has(key)) {
        seenShaderKeys.add(key);
        prewarmMeshes.push(m);
      }
    }
  }

  return {
    stats: {
      treeCount: validTrees.length,
      bushCount: validBushes.length,
      grassCount: validGrass.length,
      cellCount: cells.length,
    },
    prewarmShaders(renderer, scene, camera) {
      if (!renderer || !scene || !camera) return;
      const restoreVis = [];
      const restoreShadow = [];
      const restoreFrustum = [];
      const prevShadowAuto = renderer.shadowMap ? renderer.shadowMap.autoUpdate : false;
      let warmRt = null;
      try {
        for (const m of prewarmMeshes) {
          if (m.customDepthMaterial && !m.castShadow) {
            restoreShadow.push(m);
            m.castShadow = true;
          }
        }
        // Temporarily unhide & bypass frustum culling on ALL forest cells during a 1x1 offscreen warmup draw
        // so WebGL uploads every InstancedMesh instanceMatrix, instanceColor & LOD3 bufferData during load (zero mid-race VBO stalls).
        for (const entry of instancedEntries) {
          const m = entry.inst;
          if (!m.visible) {
            restoreVis.push(m);
            m.visible = true;
          }
          if (m.frustumCulled) {
            restoreFrustum.push(m);
            m.frustumCulled = false;
          }
        }
        renderer.compile(scene, camera);
        if (typeof renderer.setRenderTarget === 'function' && typeof renderer.render === 'function' && typeof THREE.WebGLRenderTarget === 'function') {
          const prevRt = renderer.getRenderTarget?.() || null;
          warmRt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });
          if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
          renderer.setRenderTarget(warmRt);
          renderer.render(scene, camera);
          renderer.setRenderTarget(prevRt);
        }
      } finally {
        if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadowAuto;
        warmRt?.dispose?.();
        for (const m of restoreVis) m.visible = false;
        for (const m of restoreShadow) m.castShadow = false;
        for (const m of restoreFrustum) m.frustumCulled = true;
      }
    },
    update(elapsedSeconds, cameraPos, cameraFwd = null, camera = null) {
      SHARED_WIND_UNIFORMS.uWindTime.value = elapsedSeconds;
      if (cameraPos) {
        const hasFwd = Boolean(cameraFwd && (cameraFwd.x !== 0 || cameraFwd.z !== 0));
        let fx = 0;
        let fz = 0;
        if (hasFwd) {
          const flen = Math.hypot(cameraFwd.x, cameraFwd.z) || 1;
          fx = cameraFwd.x / flen;
          fz = cameraFwd.z / flen;
        }
        updateCellLod(cameraPos.x, cameraPos.z, false, fx, fz, hasFwd, camera, cameraPos.y || 0);
      }
    },
    getCullingStats() {
      return {
        ...cullingStats,
        lodCounts: [...cullingStats.lodCounts],
      };
    },
    setQuality(level) {
      qualityLevel = level || 'auto';
      if (level !== 'auto') adaptiveTier = 0;
      recomputeForestBudget();
    },
    setAdaptiveTier(tier) {
      const next = Math.max(0, Math.min(3, Number(tier) || 0));
      if (next !== adaptiveTier) {
        adaptiveTier = next;
        if (qualityLevel === 'auto') recomputeForestBudget();
      }
    },
    dispose() {
      for (const g of trackedGeos) g.dispose();
      for (const m of trackedMats) m.dispose();
      for (const t of trackedTexs) t.dispose();
    },
  };
}
