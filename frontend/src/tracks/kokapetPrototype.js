import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  buildCircuitCoreData,
  seededRand,
} from './circuitData.js';
import {
  KOKAPET_DISTRICTS,
  KOKAPET_LANDMARKS,
  KOKAPET_SECTORS,
  KHAJAGUDA_ROCKS,
  ORR_HALF_WIDTH,
  buildKokapetRoadGraph,
} from './kokapetPrototypeData.js';
import { createSponsorBannerTexture } from './pbrTextures.js';

// --- Procedural Road, Sign & Architectural Facade Textures ---

function createSegmentRoadTexture(edge) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  const isMain = edge.type === 'main_carriageway';
  const isRamp = edge.type.includes('ramp');
  const isService = edge.type === 'service_road';
  const isBridge = edge.type === 'flyover';
  const isUnder = edge.type === 'underpass';

  ctx.fillStyle = isBridge ? '#363c47' : isUnder ? '#282d35' : isService ? '#3a404a' : '#2c323b';
  ctx.fillRect(0, 0, 256, 512);

  // Subtle asphalt aggregate texture
  for (let i = 0; i < 1400; i += 1) {
    const x = seededRand(i, 17) * 256;
    const y = seededRand(i, 41) * 512;
    const v = 38 + Math.floor(seededRand(i, 67) * 26);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Edge shoulder lines
  ctx.fillStyle = isMain ? '#fbbf24' : '#f1f5f9';
  ctx.fillRect(8, 0, 6, 512);
  ctx.fillStyle = isRamp ? '#fbbf24' : '#f8fafc';
  ctx.fillRect(242, 0, 6, 512);

  // Lane markings matching edge.lanes
  const lanes = Math.max(1, edge.lanes || 2);
  const laneW = 256 / lanes;
  if (lanes >= 2) {
    if (!edge.oneWay && lanes >= 4) {
      // Double yellow center line for 2-way 4-lane arterials/bridges
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(123, 0, 4, 512);
      ctx.fillRect(130, 0, 4, 512);
      ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
      for (const lx of [64, 192]) {
        for (let y = 16; y < 512; y += 92) ctx.fillRect(lx - 2, y, 4, 42);
      }
    } else {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
      for (let l = 1; l < lanes; l += 1) {
        const lx = l * laneW - 2;
        for (let y = 16; y < 512; y += 92) ctx.fillRect(lx, y, 4, 42);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function createHmdaSignTexture(exitCode, title, subtitle) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#065f46';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(18, 18, 118, 36);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(exitCode, 77, 36);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 32px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(title, 152, 42);
  ctx.fillStyle = '#d1fae5';
  ctx.font = '700 20px sans-serif';
  ctx.fillText(subtitle, 22, 92);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '900 26px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('NEHRU ORR ↗', 488, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFacadeTextures(bgHex, winA, winB, emA, emB, cols, rows, seed) {
  if (typeof document === 'undefined') return { map: null, emissiveMap: null };
  const cDiff = document.createElement('canvas');
  const cEm = document.createElement('canvas');
  cDiff.width = 128;
  cDiff.height = 256;
  cEm.width = 128;
  cEm.height = 256;
  const cd = cDiff.getContext('2d');
  const ce = cEm.getContext('2d');
  if (!cd || !ce) return { map: null, emissiveMap: null };
  cd.fillStyle = bgHex;
  cd.fillRect(0, 0, 128, 256);
  ce.fillStyle = '#000000';
  ce.fillRect(0, 0, 128, 256);
  const cw = 128 / cols;
  const rh = 256 / rows;
  for (let r = 0; r < rows; r += 1) {
    cd.fillStyle = 'rgba(0,0,0,0.18)';
    cd.fillRect(0, r * rh, 128, 2);
    for (let cl = 0; cl < cols; cl += 1) {
      const rnd = seededRand(r * 37 + cl * 19, seed);
      cd.fillStyle = rnd > 0.5 ? winA : winB;
      cd.fillRect(cl * cw + 2, r * rh + 2, cw - 4, rh - 4);
      if (rnd > 0.45) {
        ce.fillStyle = rnd > 0.72 ? emA : emB;
        ce.fillRect(cl * cw + 2, r * rh + 2, cw - 4, rh - 4);
      }
    }
  }
  const map = new THREE.CanvasTexture(cDiff);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  return { map, emissiveMap };
}

// --- Geometry Builders (Separate Road Meshes, Barrier Prisms, Granite Rocks, Multi-Lobe Trees) ---

function sampleEdgeFrames(edge) {
  const curve = new THREE.CatmullRomCurve3(
    edge.points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    false,
    'catmullrom',
    0.42
  );
  const len = curve.getLength();
  const segs = Math.max(20, Math.min(140, Math.ceil(len / 8.0)));
  const up = new THREE.Vector3(0, 1, 0);
  const frames = [];
  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    const p = curve.getPointAt(t);
    const tang = curve.getTangentAt(t).normalize();
    const flatT = new THREE.Vector3(tang.x, 0, tang.z);
    if (flatT.lengthSq() < 1e-6) flatT.set(0, 0, 1);
    flatT.normalize();
    const right = new THREE.Vector3().crossVectors(flatT, up).normalize();
    frames.push({ t, p, tang, flatT, right });
  }
  return { curve, len, frames };
}

function buildRoadRibbonData(frames, halfWidth, yLift = 0.0, uRepeat = 1) {
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i < frames.length; i += 1) {
    const { p, right, t } = frames[i];
    pos.push(
      p.x - right.x * halfWidth, p.y + yLift, p.z - right.z * halfWidth,
      p.x + right.x * halfWidth, p.y + yLift, p.z + right.z * halfWidth
    );
    uv.push(0, t * uRepeat, 1, t * uRepeat);
  }
  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return {
    geo,
    positions: new Float32Array(pos),
    indices: new Uint32Array(idx),
  };
}

function isInOpenings(t, openings) {
  if (!openings || !openings.length) return false;
  for (const [a, b] of openings) {
    if (t >= a && t <= b) return true;
  }
  return false;
}

function buildBarrierPrismRun(runFrames, latOffset, sideSign, height = 1.15, thick = 0.65) {
  const verts = [];
  const idx = [];
  const hw = thick * 0.5;
  for (let i = 0; i < runFrames.length; i += 1) {
    const { p, right } = runFrames[i];
    const cx = p.x + right.x * latOffset;
    const cz = p.z + right.z * latOffset;
    const y0 = p.y - 0.5;
    const y1 = p.y + height;
    verts.push(
      cx - right.x * hw, y0, cz - right.z * hw,
      cx - right.x * hw * 0.72, y1, cz - right.z * hw * 0.72,
      cx + right.x * hw * 0.72, y1, cz + right.z * hw * 0.72,
      cx + right.x * hw, y0, cz + right.z * hw
    );
  }
  for (let i = 0; i < runFrames.length - 1; i += 1) {
    const v0 = i * 4;
    const v1 = (i + 1) * 4;
    for (let f = 0; f < 4; f += 1) {
      const fn = (f + 1) % 4;
      idx.push(v0 + f, v0 + fn, v1 + f, v0 + fn, v1 + fn, v1 + f);
    }
  }
  // Cap ends
  idx.push(0, 2, 1, 0, 3, 2);
  const e = (runFrames.length - 1) * 4;
  idx.push(e, e + 1, e + 2, e, e + 2, e + 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return {
    geo,
    positions: new Float32Array(verts),
    indices: new Uint32Array(idx),
  };
}

function splitFramesByOpenings(frames, openings) {
  const runs = [];
  let cur = [];
  for (const f of frames) {
    if (!isInOpenings(f.t, openings)) {
      cur.push(f);
    } else {
      if (cur.length >= 2) runs.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

function buildGraniteRockGeo() {
  const geo = new THREE.DodecahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const crag =
      1.0 +
      Math.sin(x * 4.9 + z * 3.1) * 0.16 +
      Math.cos(y * 5.4 - x * 2.7) * 0.14 +
      Math.sin(z * 6.3 + y * 3.9) * 0.08;
    const flatY = y > 0.52 ? 0.52 + (y - 0.52) * 0.28 : Math.max(-0.22, y);
    pos.setXYZ(i, x * crag, flatY, z * crag);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildOrganicTreeGeo() {
  const mainLobe = new THREE.IcosahedronGeometry(3.8, 1);
  mainLobe.scale(1.12, 0.78, 1.04);
  mainLobe.translate(0, 0.3, 0);
  const sideLobe = new THREE.IcosahedronGeometry(2.7, 1);
  sideLobe.scale(1.08, 0.84, 1.06);
  sideLobe.translate(1.9, -0.35, 1.1);
  const merged = mergeGeometries([mainLobe, sideLobe], false);
  mainLobe.dispose();
  sideLobe.dispose();
  if (merged) {
    merged.computeVertexNormals();
    return merged;
  }
  return new THREE.IcosahedronGeometry(3.9, 1);
}

function makeLakePolygonPoints(cx, cz, rx, rz, segs = 40) {
  const pts = [];
  for (let i = 0; i < segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    const wob = 1.0 + Math.sin(a * 3 + 0.6) * 0.11 + Math.cos(a * 5 - 0.9) * 0.07 + Math.sin(a * 7 + 1.1) * 0.03;
    pts.push({ x: cx + Math.cos(a) * rx * wob, z: cz + Math.sin(a) * rz * wob });
  }
  return pts;
}

function distToSegmentsSq(x, z, edgeFramesList) {
  let minD2 = Infinity;
  for (const { frames } of edgeFramesList) {
    for (let i = 0; i < frames.length; i += 2) {
      const p = frames[i].p;
      const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
      if (d2 < minD2) minD2 = d2;
    }
  }
  return minD2;
}

function isInsideLake(x, z, pad = 16) {
  const g = KOKAPET_LANDMARKS.gandipetLake;
  if (Math.hypot((x - g.x) / (g.rx + pad), (z - g.z) / (g.rz + pad)) < 1.08) return true;
  const k = KOKAPET_LANDMARKS.kokapetLake;
  if (Math.hypot((x - k.x) / (k.rx + pad), (z - k.z) / (k.rz + pad)) < 1.08) return true;
  return false;
}

function isNearRock(x, z, pad = 12) {
  for (const r of KHAJAGUDA_ROCKS) {
    if (Math.hypot((x - r.x) / (r.rx + pad), (z - r.z) / (r.rz + pad)) < 1.0) return true;
  }
  return false;
}

/**
 * Pure-JS build of the Kokapet prototype collider descriptors so automated
 * Node tests can inspect every road segment, barrier, building & lake wall
 * directly alongside live Rapier3D physics.
 */
export function buildKokapetColliderManifest() {
  const roadGraph = buildKokapetRoadGraph();
  const roadSegments = [];
  const wallColliders = [];
  const buildingColliders = [];
  const lakeWallColliders = [];
  const edgeFramesList = [];

  for (const edge of roadGraph.edges) {
    const sampled = sampleEdgeFrames(edge);
    edgeFramesList.push({ edge, ...sampled });
    const uRepeat = Math.max(2, Math.round(sampled.len / 28));
    // Slight deterministic micro-offset per road type ONLY for co-planar at-grade visuals;
    // bridges/underpasses keep exact physical heights so crossings have true vertical clearance!
    const yVisual =
      edge.elevationKind === 'elevated' || edge.elevationKind === 'underpass'
        ? 0.0
        : edge.type === 'main_carriageway'
          ? 0.04
          : edge.type.includes('ramp')
            ? 0.06
            : edge.type === 'service_road'
              ? 0.03
              : 0.02;
    const ribbon = buildRoadRibbonData(sampled.frames, edge.halfWidth, yVisual, uRepeat);
    roadSegments.push({
      id: `road_${edge.id}`,
      edgeId: edge.id,
      type: edge.type,
      label: edge.label,
      elevationKind: edge.elevationKind,
      friction: edge.friction,
      halfWidth: edge.halfWidth,
      len: sampled.len,
      positions: ribbon.positions,
      indices: ribbon.indices,
    });

    if (edge.barrierLeft) {
      const runs = splitFramesByOpenings(sampled.frames, edge.openingsLeft);
      runs.forEach((run, ri) => {
        const bp = buildBarrierPrismRun(run, -(edge.halfWidth + 0.35), -1, edge.hasParapet ? 1.25 : 1.05, 0.62);
        wallColliders.push({
          id: `wall_${edge.id}_L${ri}`,
          edgeId: edge.id,
          side: 'L',
          positions: bp.positions,
          indices: bp.indices,
        });
      });
    }
    if (edge.barrierRight) {
      const runs = splitFramesByOpenings(sampled.frames, edge.openingsRight);
      runs.forEach((run, ri) => {
        const bp = buildBarrierPrismRun(run, +(edge.halfWidth + 0.35), +1, edge.hasParapet ? 1.25 : 1.05, 0.62);
        wallColliders.push({
          id: `wall_${edge.id}_R${ri}`,
          edgeId: edge.id,
          side: 'R',
          positions: bp.positions,
          indices: bp.indices,
        });
      });
    }
  }

  // Generate deterministic district buildings + solid footprint colliders clear of roads, lakes & rocks
  const buildings = [];
  let bSeed = 100;
  for (const dist of KOKAPET_DISTRICTS) {
    for (let i = 0; i < dist.count; i += 1) {
      bSeed += 1;
      const a = seededRand(bSeed, 13) * Math.PI * 2;
      const r = 14 + Math.sqrt(seededRand(bSeed, 29)) * dist.radius;
      const bx = dist.cx + Math.cos(a) * r;
      const bz = dist.cz + Math.sin(a) * r;
      if (isInsideLake(bx, bz, 28) || isNearRock(bx, bz, 18)) continue;
      if (distToSegmentsSq(bx, bz, edgeFramesList) < 25 * 25) continue;

      const kind = dist.mix[i % dist.mix.length];
      const yaw = seededRand(bSeed, 43) * Math.PI;
      let w = 16;
      let d = 16;
      let h = 42;
      if (kind === 'glass_tower') {
        w = 15 + seededRand(bSeed, 59) * 14;
        d = 15 + seededRand(bSeed, 61) * 12;
        h = 52 + seededRand(bSeed, 71) * 58;
      } else if (kind === 'it_campus') {
        w = 28 + seededRand(bSeed, 59) * 18;
        d = 18 + seededRand(bSeed, 61) * 12;
        h = 26 + seededRand(bSeed, 71) * 24;
      } else if (kind === 'apartment') {
        w = 16 + seededRand(bSeed, 59) * 12;
        d = 14 + seededRand(bSeed, 61) * 10;
        h = 40 + seededRand(bSeed, 71) * 44;
      } else if (kind === 'commercial') {
        w = 22 + seededRand(bSeed, 59) * 14;
        d = 16 + seededRand(bSeed, 61) * 10;
        h = 14 + seededRand(bSeed, 71) * 14;
      } else if (kind === 'parking') {
        w = 26;
        d = 18;
        h = 14;
      } else if (kind === 'hospital') {
        w = 30;
        d = 20;
        h = 22;
      } else if (kind === 'school') {
        w = 32;
        d = 16;
        h = 11;
      } else if (kind === 'construction') {
        w = 18;
        d = 18;
        h = 34 + seededRand(bSeed, 71) * 28;
      }
      const rec = { id: `bld_${dist.id}_${i}`, kind, sector: dist.sector, x: bx, z: bz, w, d, h, yaw };
      buildings.push(rec);
      buildingColliders.push({
        id: `col_${rec.id}`,
        kind: 'building',
        x: bx,
        y: h * 0.5,
        z: bz,
        hx: w * 0.5,
        hy: h * 0.5,
        hz: d * 0.5,
        yaw,
      });
    }
  }

  // Lake shoreline containment wall colliders (prevents driving across Gandipet or Kokapet Lake!)
  for (const [lakeId, lk] of [
    ['gandipet', KOKAPET_LANDMARKS.gandipetLake],
    ['kokapet', KOKAPET_LANDMARKS.kokapetLake],
  ]) {
    const poly = makeLakePolygonPoints(lk.x, lk.z, lk.rx, lk.rz, 32);
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segLen = Math.hypot(dx, dz);
      const yaw = Math.atan2(dx, dz);
      lakeWallColliders.push({
        id: `lake_wall_${lakeId}_${i}`,
        kind: 'lake_wall',
        x: mx,
        y: 1.5,
        z: mz,
        hx: 0.9,
        hy: 2.2,
        hz: segLen * 0.5 + 0.4,
        yaw,
      });
    }
  }

  // Solid rock colliders for Khajaguda hills
  const rockColliders = KHAJAGUDA_ROCKS.map((r, i) => ({
    id: `rock_col_${i}`,
    kind: 'rock',
    x: r.x,
    y: r.ry * 0.4,
    z: r.z,
    hx: r.rx * 0.72,
    hy: r.ry * 0.55,
    hz: r.rz * 0.72,
    yaw: r.yaw,
  }));

  return {
    roadGraph,
    edgeFramesList,
    roadSegments,
    wallColliders,
    buildings,
    buildingColliders,
    lakeWallColliders,
    rockColliders,
  };
}

/**
 * Full 3D Scene Builder for the Hyderabad ORR Kokapet Prototype.
 */
export function buildKokapetPrototypeCircuit(scene, pbrTextures, preset) {
  const core = buildCircuitCoreData(preset.id);
  const { samples, terrainGeo, finishSampleIdx } = core;

  const manifest = buildKokapetColliderManifest();
  const {
    roadGraph,
    edgeFramesList,
    roadSegments,
    wallColliders,
    buildings,
    buildingColliders,
    lakeWallColliders,
    rockColliders,
  } = manifest;

  const group = new THREE.Group();
  group.name = 'hyderabad-kokapet-prototype';
  scene.add(group);

  const trackedDisposables = [];
  const track = (obj) => {
    if (obj) trackedDisposables.push(obj);
    return obj;
  };

  // --- Sector Streaming Groups ---
  const sectorMap = new Map();
  for (const sDef of KOKAPET_SECTORS) {
    const sg = new THREE.Group();
    sg.name = `kokapet_sector_${sDef.id}`;
    group.add(sg);
    sectorMap.set(sDef.id, { def: sDef, group: sg });
  }
  const getSectorGroup = (id) => sectorMap.get(id)?.group || group;

  // --- Shared PBR Materials ---
  const glassTex = createFacadeTextures('#162436', '#6da7dc', '#385d87', '#ffe29c', '#9fd3ff', 8, 22, 101);
  const aptTex = createFacadeTextures('#cfc8bc', '#475569', '#2b3644', '#ffd894', '#fff0c9', 6, 16, 211);
  const campusTex = createFacadeTextures('#cbd5e1', '#38bdf8', '#1e3a5f', '#bae6fd', '#e0f2fe', 10, 8, 307);
  [glassTex.map, glassTex.emissiveMap, aptTex.map, aptTex.emissiveMap, campusTex.map, campusTex.emissiveMap].forEach((t) => track(t));

  const terrainMat = track(
    new THREE.MeshStandardMaterial({
      map: pbrTextures?.grass?.map || null,
      normalMap: pbrTextures?.grass?.normalMap || null,
      normalScale: new THREE.Vector2(0.55, 0.55),
      color: 0xc2cfa6,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const barrierMat = track(new THREE.MeshStandardMaterial({ color: 0xa6aeb8, roughness: 0.82, metalness: 0.08 }));
  const pierMat = track(new THREE.MeshStandardMaterial({ color: 0x8b949f, roughness: 0.88, metalness: 0.04 }));
  const steelMat = track(new THREE.MeshStandardMaterial({ color: 0x243041, metalness: 0.72, roughness: 0.34 }));
  const lampHeadMat = track(new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffb74d, emissiveIntensity: 0.4, roughness: 0.25 }));
  const glassMat = track(new THREE.MeshStandardMaterial({ map: glassTex.map, emissiveMap: glassTex.emissiveMap, emissive: 0xffdfa0, emissiveIntensity: 0.1, color: 0xc6d8ed, roughness: 0.24, metalness: 0.65 }));
  const roofDarkMat = track(new THREE.MeshStandardMaterial({ color: 0x3b4452, roughness: 0.86, metalness: 0.16 }));
  const aptMat = track(new THREE.MeshStandardMaterial({ map: aptTex.map, emissiveMap: aptTex.emissiveMap, emissive: 0xffe0a8, emissiveIntensity: 0.04, color: 0xe6dfd3, roughness: 0.78 }));
  const aptRoofMat = track(new THREE.MeshStandardMaterial({ color: 0x948d81, roughness: 0.9 }));
  const campusMat = track(new THREE.MeshStandardMaterial({ map: campusTex.map, emissiveMap: campusTex.emissiveMap, emissive: 0xbae6fd, emissiveIntensity: 0.08, roughness: 0.38, metalness: 0.42 }));
  const commercialMat = track(new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.68, metalness: 0.12 }));
  const hospitalMat = track(new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.6 }));
  const hospitalBandMat = track(new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 }));
  const schoolMat = track(new THREE.MeshStandardMaterial({ color: 0xe2cba4, roughness: 0.82 }));
  const parkingMat = track(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.86 }));
  const craneMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.5, metalness: 0.35 }));
  const rebarMat = track(new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.94 }));
  const rockMat = track(new THREE.MeshStandardMaterial({ color: 0x786855, roughness: 0.96, flatShading: true }));
  const shoreMat = track(new THREE.MeshStandardMaterial({ color: 0xa69473, roughness: 0.96 }));
  const waterMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x1b71a1,
      roughness: 0.14,
      metalness: 0.06,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
      transparent: true,
      opacity: 0.92,
    })
  );
  const treeLeafMat = track(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const trunkMat = track(new THREE.MeshLambertMaterial({ color: 0x5c432d }));

  // 1. Base Terrain Mesh (kept cleanly depressed below lakes & underpass ramp zone)
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Render EVERY Separate Typed Road Segment (no monolithic merged road!)
  const dummy = new THREE.Object3D();
  for (const { edge, frames, len } of edgeFramesList) {
    const segGroup = getSectorGroup(edge.sector);
    const segDesc = roadSegments.find((rs) => rs.edgeId === edge.id);
    if (!segDesc) continue;
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(segDesc.positions, 3));
    const uvs = [];
    const uRepeat = Math.max(2, Math.round(len / 28));
    for (let i = 0; i < frames.length; i += 1) uvs.push(0, frames[i].t * uRepeat, 1, frames[i].t * uRepeat);
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(segDesc.indices, 1));
    geo.computeVertexNormals();

    const roadTex = track(createSegmentRoadTexture(edge));
    const mat = track(
      new THREE.MeshStandardMaterial({
        map: roadTex,
        color: roadTex ? 0xe5e9f0 : 0x323842,
        roughness: edge.type === 'main_carriageway' ? 0.72 : 0.8,
        metalness: 0.04,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = segDesc.id;
    mesh.receiveShadow = true;
    mesh.castShadow = edge.elevationKind === 'elevated';
    segGroup.add(mesh);

    // Bridge concrete underside slab, supporting pillars & shadow-casting deck on flyovers
    if (edge.hasPillars) {
      const deckPos = [];
      const deckIdx = [];
      const hw = edge.halfWidth + 0.55;
      for (let i = 0; i < frames.length; i += 1) {
        const { p, right } = frames[i];
        if (p.y < 1.2) continue;
        const base = deckPos.length / 3;
        deckPos.push(
          p.x - right.x * hw, p.y - 1.1, p.z - right.z * hw,
          p.x + right.x * hw, p.y - 1.1, p.z + right.z * hw,
          p.x - right.x * hw, p.y - 0.02, p.z - right.z * hw,
          p.x + right.x * hw, p.y - 0.02, p.z + right.z * hw
        );
        if (base >= 4) {
          deckIdx.push(base - 4, base, base - 3, base - 3, base, base + 1);
          deckIdx.push(base - 4, base - 2, base, base - 2, base + 2, base);
          deckIdx.push(base - 3, base + 1, base - 1, base - 1, base + 1, base + 3);
        }
      }
      if (deckIdx.length >= 3) {
        const dg = track(new THREE.BufferGeometry());
        dg.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
        dg.setIndex(deckIdx);
        dg.computeVertexNormals();
        const dm = new THREE.Mesh(dg, pierMat);
        dm.castShadow = true;
        dm.receiveShadow = true;
        segGroup.add(dm);
      }
      // Cylindrical bridge piers grounded below y=0 (never block lower carriageways: placed on edge shoulders!)
      for (let i = 4; i < frames.length - 4; i += 4) {
        const f = frames[i];
        if (f.p.y < 3.0) continue;
        for (const sgn of [-1, 1]) {
          const px = f.p.x + f.right.x * sgn * (edge.halfWidth + 0.25);
          const pz = f.p.z + f.right.z * sgn * (edge.halfWidth + 0.25);
          // Skip placing a pier right inside the ORR NB/SB main lanes!
          if (edge.id === 'flyover_kokapet_e1' && Math.abs(px + 168) < 16) continue;
          if (edge.id === 'flyover_neopolis_1a' && Math.abs(px + 190) < 16) continue;
          if (edge.id === 'flyover_fd_isb' && Math.abs(px - 136) < 10) continue;
          const pier = new THREE.Mesh(
            track(new THREE.CylinderGeometry(0.95, 1.15, f.p.y + 0.5, 10)),
            pierMat
          );
          pier.position.set(px, (f.p.y - 0.5) * 0.5, pz);
          pier.castShadow = true;
          pier.receiveShadow = true;
          segGroup.add(pier);
        }
      }
    }

    // Underpass ceiling portal beams & warm sodium lighting strips
    if (edge.elevationKind === 'underpass') {
      for (const f of frames) {
        if (f.p.y > -2.4) continue;
        const idxNear = Math.round(f.t * 10);
        if (idxNear % 2 !== 0) continue;
      }
      for (const portalT of [0.22, 0.78]) {
        const pf = frames[Math.min(frames.length - 1, Math.round(portalT * (frames.length - 1)))];
        const beam = new THREE.Mesh(track(new THREE.BoxGeometry(edge.halfWidth * 2.4, 1.6, 2.2)), pierMat);
        beam.position.set(pf.p.x, pf.p.y + 5.2, pf.p.z);
        beam.rotation.y = Math.atan2(pf.flatT.x, pf.flatT.z);
        segGroup.add(beam);
      }
    }
  }

  // 3. Separate Visual Barriers, Central Median Jersey & Bridge Parapets (1:1 with Rapier wallColliders!)
  for (const wc of wallColliders) {
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(wc.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(wc.indices, 1));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, barrierMat);
    mesh.name = wc.id;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 4. Instanced Double-Arm Highway Streetlights along ORR Central Median
  const nbEntry = edgeFramesList.find((e) => e.edge.id === 'orr_nb');
  if (nbEntry) {
    const lampFrames = nbEntry.frames.filter((_, i) => i % 5 === 0);
    const poleGeo = track(new THREE.CylinderGeometry(0.14, 0.22, 8.8, 6));
    const armGeo = track(new THREE.BoxGeometry(6.8, 0.16, 0.22));
    const bulbGeo = track(new THREE.BoxGeometry(1.1, 0.22, 0.4));
    const poles = new THREE.InstancedMesh(poleGeo, steelMat, lampFrames.length);
    const arms = new THREE.InstancedMesh(armGeo, steelMat, lampFrames.length);
    const bulbs = new THREE.InstancedMesh(bulbGeo, lampHeadMat, lampFrames.length * 2);
    let bi = 0;
    lampFrames.forEach((f, i) => {
      const yaw = Math.atan2(f.flatT.x, f.flatT.z);
      const lx = f.p.x - f.right.x * (ORR_HALF_WIDTH + 2.3);
      const lz = f.p.z - f.right.z * (ORR_HALF_WIDTH + 2.3);
      dummy.position.set(lx, f.p.y + 4.4, lz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      dummy.position.set(lx, f.p.y + 8.7, lz);
      dummy.updateMatrix();
      arms.setMatrixAt(i, dummy.matrix);
      for (const sgn of [-1, 1]) {
        dummy.position.set(lx + f.right.x * sgn * 3.0, f.p.y + 8.55, lz + f.right.z * sgn * 3.0);
        dummy.updateMatrix();
        bulbs.setMatrixAt(bi++, dummy.matrix);
      }
    });
    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    group.add(poles, arms, bulbs);
  }

  // 5. Overhead Green HMDA Highway Signage Gantries & Start/Finish Countdown Lights
  const signConfigs = [
    { exit: 'EXIT 1', title: 'KOKAPET', sub: 'GOLDEN MILE · FINANCIAL DIST', x: -158, y: 11.2, z: 36, yaw: 0.25 },
    { exit: 'EXIT 1A', title: 'NEOPOLIS', sub: 'TRUMPET INTERCHANGE · 120FT RD', x: -182, y: 11.0, z: -158, yaw: 0.05 },
    { exit: 'EXIT 19', title: 'GACHIBOWLI', sub: 'OLD MUMBAI HWY · ISB RD', x: 10, y: 10.6, z: -492, yaw: -0.92 },
    { exit: 'FD', title: 'NANAKRAMGUDA', sub: 'UNDERPASS AHEAD · IT CORRIDOR', x: 136, y: 7.4, z: -195, yaw: 0.0 },
  ];
  for (const sc of signConfigs) {
    const tex = track(createHmdaSignTexture(sc.exit, sc.title, sc.sub));
    const board = new THREE.Mesh(
      track(new THREE.BoxGeometry(24, 3.6, 0.5)),
      track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, emissive: 0x064e3b, emissiveIntensity: 0.2 }))
    );
    board.position.set(sc.x, sc.y, sc.z);
    board.rotation.y = sc.yaw;
    group.add(board);
  }

  // Start/Finish Gantry (5-bulb countdown lights)
  const fs = samples[finishSampleIdx] || samples[0];
  const fYaw = Math.atan2(fs.flatTangent.x, fs.flatTangent.z);
  const sGantry = new THREE.Group();
  sGantry.position.set(fs.point.x, fs.point.y, fs.point.z);
  sGantry.rotation.y = fYaw - Math.PI / 2;
  const gBanner = track(createSponsorBannerTexture('HYDERABAD ORR · KOKAPET', 'EXIT 1 · NEOPOLIS · FINANCIAL DISTRICT', '#065f46', '#fbbf24'));
  const gBeam = new THREE.Mesh(track(new THREE.BoxGeometry(1.8, 2.2, 22)), track(new THREE.MeshStandardMaterial({ map: gBanner, roughness: 0.35 })));
  gBeam.position.set(0, 9.0, 0);
  sGantry.add(gBeam);
  for (const gz of [-10.5, 10.5]) {
    const leg = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 9.8, 1.1)), steelMat);
    leg.position.set(0, 4.9, gz);
    sGantry.add(leg);
  }
  const startLightMats = [];
  for (let l = 0; l < 5; l += 1) {
    const mat = track(new THREE.MeshStandardMaterial({ color: 0x2a0808, emissive: 0xff1e1e, emissiveIntensity: 0 }));
    startLightMats.push(mat);
    const bulb = new THREE.Mesh(track(new THREE.CylinderGeometry(0.3, 0.3, 0.16, 10)), mat);
    bulb.rotation.z = Math.PI / 2;
    bulb.position.set(-1.1, 7.5, -4.4 + l * 2.2);
    sGantry.add(bulb);
  }
  group.add(sGantry);

  // 6. Gandipet Lake (Osman Sagar) & Kokapet Lake (Kotha Cheruvu) with natural shorelines & embankments
  const lakesGroup = getSectorGroup('lakes_khajaguda');
  for (const [lid, lk] of [
    ['gandipet_lake', KOKAPET_LANDMARKS.gandipetLake],
    ['kokapet_lake', KOKAPET_LANDMARKS.kokapetLake],
  ]) {
    const poly = makeLakePolygonPoints(lk.x, lk.z, lk.rx, lk.rz, 40);
    const rimPoly = makeLakePolygonPoints(lk.x, lk.z, lk.rx + 6, lk.rz + 6, 40);
    const wShape = new THREE.Shape();
    const rShape = new THREE.Shape();
    poly.forEach((p, i) => (i === 0 ? wShape.moveTo(p.x - lk.x, -(p.z - lk.z)) : wShape.lineTo(p.x - lk.x, -(p.z - lk.z))));
    rimPoly.forEach((p, i) => (i === 0 ? rShape.moveTo(p.x - lk.x, -(p.z - lk.z)) : rShape.lineTo(p.x - lk.x, -(p.z - lk.z))));
    const wGeo = track(new THREE.ShapeGeometry(wShape, 1));
    wGeo.rotateX(-Math.PI / 2);
    const wMesh = new THREE.Mesh(wGeo, waterMat);
    wMesh.name = lid;
    wMesh.position.set(lk.x, 0.25, lk.z);
    wMesh.receiveShadow = true;

    const rGeo = track(new THREE.ShapeGeometry(rShape, 1));
    rGeo.rotateX(-Math.PI / 2);
    const rMesh = new THREE.Mesh(rGeo, shoreMat);
    rMesh.position.set(lk.x, 0.08, lk.z);
    lakesGroup.add(rMesh, wMesh);
  }

  // 7. Khajaguda Granite Rock Formations & Hills
  const rockGeo = track(buildGraniteRockGeo());
  KHAJAGUDA_ROCKS.forEach((r) => {
    const m = new THREE.Mesh(rockGeo, rockMat);
    m.position.set(r.x, r.ry * 0.14, r.z);
    m.scale.set(r.rx, r.ry, r.rz);
    m.rotation.y = r.yaw;
    m.castShadow = true;
    m.receiveShadow = true;
    lakesGroup.add(m);
  });

  // 8. Varied Hyderabad Urban Architecture (8 Distinct Archetypes!)
  const glassBoxMats = [glassMat, glassMat, roofDarkMat, roofDarkMat, glassMat, glassMat];
  const aptBoxMats = [aptMat, aptMat, aptRoofMat, roofDarkMat, aptMat, aptMat];
  const campusBoxMats = [campusMat, campusMat, roofDarkMat, roofDarkMat, campusMat, campusMat];
  const unitBox = track(new THREE.BoxGeometry(1, 1, 1));

  for (const b of buildings) {
    const bg = getSectorGroup(b.sector);
    const node = new THREE.Group();
    node.position.set(b.x, 0, b.z);
    node.rotation.y = b.yaw;

    if (b.kind === 'glass_tower') {
      const podium = new THREE.Mesh(unitBox, commercialMat);
      podium.scale.set(b.w * 1.12, 6, b.d * 1.12);
      podium.position.y = 3;
      const tower = new THREE.Mesh(unitBox, glassBoxMats);
      tower.scale.set(b.w, b.h - 6, b.d);
      tower.position.y = 6 + (b.h - 6) * 0.5;
      tower.castShadow = true;
      const crown = new THREE.Mesh(unitBox, roofDarkMat);
      crown.scale.set(b.w * 0.65, 3.5, b.d * 0.65);
      crown.position.y = b.h + 1.75;
      node.add(podium, tower, crown);
    } else if (b.kind === 'it_campus') {
      const wing = new THREE.Mesh(unitBox, campusBoxMats);
      wing.scale.set(b.w, b.h, b.d);
      wing.position.y = b.h * 0.5;
      const atrium = new THREE.Mesh(unitBox, glassBoxMats);
      atrium.scale.set(b.w * 0.42, b.h * 1.15, b.d * 1.08);
      atrium.position.y = b.h * 0.57;
      node.add(wing, atrium);
    } else if (b.kind === 'apartment') {
      const t = new THREE.Mesh(unitBox, aptBoxMats);
      t.scale.set(b.w, b.h, b.d);
      t.position.y = b.h * 0.5;
      node.add(t);
    } else if (b.kind === 'hospital') {
      const base = new THREE.Mesh(unitBox, hospitalMat);
      base.scale.set(b.w, b.h, b.d);
      base.position.y = b.h * 0.5;
      const band = new THREE.Mesh(unitBox, hospitalBandMat);
      band.scale.set(b.w * 1.02, 2.2, b.d * 1.02);
      band.position.y = b.h - 2.6;
      node.add(base, band);
    } else if (b.kind === 'school') {
      const base = new THREE.Mesh(unitBox, schoolMat);
      base.scale.set(b.w, b.h, b.d);
      base.position.y = b.h * 0.5;
      node.add(base);
    } else if (b.kind === 'parking') {
      for (let lv = 0; lv < 4; lv += 1) {
        const slab = new THREE.Mesh(unitBox, parkingMat);
        slab.scale.set(b.w, 1.2, b.d);
        slab.position.y = lv * 3.5 + 1.0;
        node.add(slab);
      }
    } else if (b.kind === 'construction') {
      const coreBox = new THREE.Mesh(unitBox, rebarMat);
      coreBox.scale.set(b.w, b.h, b.d);
      coreBox.position.y = b.h * 0.5;
      const mast = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, b.h + 18, 1.4)), craneMat);
      mast.position.set(b.w * 0.55, (b.h + 18) * 0.5, 0);
      const jib = new THREE.Mesh(track(new THREE.BoxGeometry(24, 1.2, 1.4)), craneMat);
      jib.position.set(b.w * 0.55 + 8, b.h + 17, 0);
      node.add(coreBox, mast, jib);
    } else {
      const c = new THREE.Mesh(unitBox, commercialMat);
      c.scale.set(b.w, b.h, b.d);
      c.position.y = b.h * 0.5;
      node.add(c);
    }
    bg.add(node);
  }

  // 9. Instanced Roadside & Park Trees (Organic Multi-Lobe Canopies)
  const treeCoords = [];
  for (let i = 0; i < 1800 && treeCoords.length < 950; i += 1) {
    const tx = -720 + seededRand(i, 23) * 1260;
    const tz = -640 + seededRand(i, 53) * 1160;
    if (isInsideLake(tx, tz, 14) || isNearRock(tx, tz, 6)) continue;
    if (distToSegmentsSq(tx, tz, edgeFramesList) < 15 * 15) continue;
    treeCoords.push({ x: tx, z: tz, s: 0.72 + seededRand(i, 79) * 0.75, rot: seededRand(i, 97) * Math.PI * 2 });
  }
  const crownGeo = track(buildOrganicTreeGeo());
  const trunkGeo = track(new THREE.CylinderGeometry(0.45, 0.7, 4.6, 6));
  const crownInst = new THREE.InstancedMesh(crownGeo, treeLeafMat, Math.max(1, treeCoords.length));
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, treeCoords.length));
  const greens = [new THREE.Color(0x2d6625), new THREE.Color(0x3b7b30), new THREE.Color(0x4c8c39), new THREE.Color(0x285621)];
  treeCoords.forEach((tc, i) => {
    dummy.position.set(tc.x, 5.4 * tc.s, tc.z);
    dummy.rotation.set(0, tc.rot, 0);
    dummy.scale.set(tc.s, tc.s * 0.88, tc.s);
    dummy.updateMatrix();
    crownInst.setMatrixAt(i, dummy.matrix);
    crownInst.setColorAt(i, greens[i % greens.length]);
    dummy.position.set(tc.x, 2.2 * tc.s, tc.z);
    dummy.scale.set(tc.s, tc.s, tc.s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
  });
  crownInst.instanceMatrix.needsUpdate = true;
  if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
  trunkInst.instanceMatrix.needsUpdate = true;
  group.add(crownInst, trunkInst);

  // 10. Collision-Debug Overlay Group (built 1:1 from actual Rapier collider descriptors!)
  const debugGroup = new THREE.Group();
  debugGroup.name = 'kokapet_collision_debug';
  debugGroup.visible = false;
  const dbgColorMap = {
    main_carriageway: 0x06b6d4, // Cyan
    service_road: 0x84cc16,     // Lime
    exit_ramp: 0xf59e0b,        // Amber
    entry_ramp: 0xf59e0b,
    loop_ramp: 0xfbbf24,
    flyover: 0xd946ef,          // Magenta
    underpass: 0xf97316,        // Orange
    radial: 0x22c55e,           // Green
    local: 0x4ade80,
  };
  let debugBuilt = false;
  function ensureDebugOverlay() {
    if (debugBuilt) return;
    debugBuilt = true;
    for (const rs of roadSegments) {
      const dg = track(new THREE.BufferGeometry());
      dg.setAttribute('position', new THREE.BufferAttribute(rs.positions, 3));
      dg.setIndex(new THREE.BufferAttribute(rs.indices, 1));
      const dm = new THREE.Mesh(
        dg,
        track(
          new THREE.MeshBasicMaterial({
            color: dbgColorMap[rs.type] || 0x22c55e,
            wireframe: true,
            transparent: true,
            opacity: 0.72,
            depthTest: true,
          })
        )
      );
      dm.position.y = 0.22;
      debugGroup.add(dm);
    }
    const wallDbgMat = track(new THREE.MeshBasicMaterial({ color: 0xef4444, wireframe: true, transparent: true, opacity: 0.65 }));
    for (const wc of wallColliders) {
      const wg = track(new THREE.BufferGeometry());
      wg.setAttribute('position', new THREE.BufferAttribute(wc.positions, 3));
      wg.setIndex(new THREE.BufferAttribute(wc.indices, 1));
      debugGroup.add(new THREE.Mesh(wg, wallDbgMat));
    }
    const bldDbgMat = track(new THREE.MeshBasicMaterial({ color: 0xfacc15, wireframe: true, transparent: true, opacity: 0.45 }));
    for (const bc of buildingColliders) {
      const bm = new THREE.Mesh(track(new THREE.BoxGeometry(bc.hx * 2, bc.hy * 2, bc.hz * 2)), bldDbgMat);
      bm.position.set(bc.x, bc.y, bc.z);
      bm.rotation.y = bc.yaw;
      debugGroup.add(bm);
    }
    const lakeDbgMat = track(new THREE.MeshBasicMaterial({ color: 0x3b82f6, wireframe: true, transparent: true, opacity: 0.75 }));
    for (const lc of lakeWallColliders) {
      const lm = new THREE.Mesh(track(new THREE.BoxGeometry(lc.hx * 2, lc.hy * 2, lc.hz * 2)), lakeDbgMat);
      lm.position.set(lc.x, lc.y, lc.z);
      lm.rotation.y = lc.yaw;
      debugGroup.add(lm);
    }
    group.add(debugGroup);
  }

  let activeSectors = KOKAPET_SECTORS.length;
  const updateSectors = (cameraPos) => {
    if (!cameraPos) return;
    const isAerial = cameraPos.y > 320;
    let vis = 0;
    for (const { def, group: sg } of sectorMap.values()) {
      const dist = Math.hypot(cameraPos.x - def.x, cameraPos.z - def.z);
      const show = isAerial || def.id === 'kokapet_exit1' || dist <= def.cullRadius;
      if (sg.visible !== show) sg.visible = show;
      if (show) vis += 1;
    }
    activeSectors = vis;
  };

  return {
    ...core,
    group,
    startLightMats,
    totalSpectators: 0,
    roadGraph,
    customColliders: {
      roadSegments,
      wallColliders,
      buildingColliders,
      lakeWallColliders,
      rockColliders,
    },
    setStartLights(countLit) {
      for (let i = 0; i < startLightMats.length; i += 1) {
        startLightMats[i].emissiveIntensity = i < countLit ? 4.5 : 0.0;
      }
    },
    updateEnvironment(elapsed, _excite, cameraPos) {
      updateSectors(cameraPos);
      // Subtle animated water shimmer ripple
      waterMat.roughness = 0.14 + Math.sin(elapsed * 1.6) * 0.03;
    },
    getCullingStats() {
      return {
        totalCells: KOKAPET_SECTORS.length,
        visibleCells: activeSectors,
        culledCells: KOKAPET_SECTORS.length - activeSectors,
      };
    },
    prewarmShaders() {},
    setQuality(level) {
      if (crownInst && treeCoords.length > 0) {
        const ratio = level === 'low' ? 0.45 : level === 'medium' ? 0.72 : 1.0;
        crownInst.count = Math.max(1, Math.round(treeCoords.length * ratio));
        trunkInst.count = crownInst.count;
      }
    },
    setAdaptiveTier(tier) {
      if (crownInst && treeCoords.length > 0) {
        const ratio = tier >= 3 ? 0.45 : tier >= 2 ? 0.65 : tier >= 1 ? 0.85 : 1.0;
        crownInst.count = Math.max(1, Math.round(treeCoords.length * ratio));
        trunkInst.count = crownInst.count;
      }
    },
    setWeatherState({ lightingMode = 'daylight' } = {}) {
      const isNight = lightingMode === 'night';
      const isSunset = lightingMode === 'sunset';
      lampHeadMat.emissiveIntensity = isNight ? 5.6 : isSunset ? 2.6 : 0.4;
      glassMat.emissiveIntensity = isNight ? 1.85 : isSunset ? 0.42 : 0.1;
      aptMat.emissiveIntensity = isNight ? 0.72 : isSunset ? 0.16 : 0.04;
      campusMat.emissiveIntensity = isNight ? 0.95 : isSunset ? 0.2 : 0.08;
    },
    setTrackDebugMode(enabled) {
      if (enabled) ensureDebugOverlay();
      debugGroup.visible = Boolean(enabled);
    },
    dispose() {
      terrainGeo?.dispose?.();
      for (const d of trackedDisposables) d?.dispose?.();
      scene.remove(group);
    },
  };
}
