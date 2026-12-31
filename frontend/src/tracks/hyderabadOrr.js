import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BARRIER_HALF_WIDTH,
  ROAD_HALF_WIDTH,
  buildBankedRibbon,
  buildCircuitCoreData,
  seededRand,
} from './circuitData.js';
import {
  HYDERABAD_INNER_RING,
  HYDERABAD_JUNCTIONS,
  HYDERABAD_LANDMARKS,
  HYDERABAD_MUSI_RIVER,
  HYDERABAD_RADIALS,
  HYDERABAD_SECTORS,
} from './hyderabadOrrData.js';
import { createSponsorBannerTexture } from './pbrTextures.js';

function createHighwayLaneTexture(lanes = 4, reverseArrows = false) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#2d333d';
  ctx.fillRect(0, 0, 256, 512);
  // Subtle aggregate asphalt speckle
  for (let i = 0; i < 1800; i += 1) {
    const x = seededRand(i, 11) * 256;
    const y = seededRand(i, 29) * 512;
    const v = 38 + Math.floor(seededRand(i, 47) * 28);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Subtle tire wear polish strips per lane
  const laneW = 256 / lanes;
  ctx.fillStyle = 'rgba(18, 22, 28, 0.24)';
  for (let l = 0; l < lanes; l += 1) {
    const cx = (l + 0.5) * laneW;
    ctx.fillRect(cx - laneW * 0.24, 0, 10, 512);
    ctx.fillRect(cx + laneW * 0.14, 0, 10, 512);
  }
  // Outer continuous shoulder lines (yellow inner median, white outer)
  ctx.fillStyle = reverseArrows ? '#f8fafc' : '#fbbf24';
  ctx.fillRect(6, 0, 6, 512);
  ctx.fillStyle = reverseArrows ? '#fbbf24' : '#f8fafc';
  ctx.fillRect(244, 0, 6, 512);
  // Dashed lane dividers for 4 crisp lanes
  ctx.fillStyle = 'rgba(241, 245, 249, 0.86)';
  for (let l = 1; l < lanes; l += 1) {
    const lx = l * laneW - 2.5;
    for (let y = 18; y < 512; y += 96) {
      ctx.fillRect(lx, y, 5, 44);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 220);
  tex.anisotropy = 8;
  return tex;
}

function createHighwaySignTexture(exitCode, mainName, subText) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  // Authentic HMDA / NHAI forest-green reflective gantry sign
  ctx.fillStyle = '#065f46';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(18, 18, 110, 36);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(exitCode, 73, 37);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 34px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(mainName, 146, 46);
  ctx.fillStyle = '#d1fae5';
  ctx.font = '700 20px sans-serif';
  ctx.fillText(subText, 24, 92);
  ctx.fillStyle = '#fbbf24';
  ctx.font = '900 28px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('ORR 8-LANE  ↗', 486, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGlassTowerWindowTextures() {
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
  cd.fillStyle = '#1f2d42';
  cd.fillRect(0, 0, 128, 256);
  ce.fillStyle = '#000000';
  ce.fillRect(0, 0, 128, 256);
  const cols = 8;
  const rows = 20;
  const cw = 128 / cols;
  const rh = 256 / rows;
  for (let r = 0; r < rows; r += 1) {
    for (let cl = 0; cl < cols; cl += 1) {
      const lit = seededRand(r * 31 + cl * 17, 73);
      cd.fillStyle = lit > 0.55 ? '#6ba3d6' : lit > 0.28 ? '#3d638c' : '#243a54';
      cd.fillRect(cl * cw + 2, r * rh + 2, cw - 4, rh - 4);
      if (lit > 0.42) {
        const warm = seededRand(r * 19 + cl * 41, 131);
        ce.fillStyle = warm > 0.62 ? '#ffd98a' : warm > 0.25 ? '#9fd3ff' : '#fff3c4';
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

function createResidentialFacadeTextures() {
  if (typeof document === 'undefined') return { map: null, emissiveMap: null };
  const cDiff = document.createElement('canvas');
  const cEm = document.createElement('canvas');
  cDiff.width = 128;
  cDiff.height = 128;
  cEm.width = 128;
  cEm.height = 128;
  const cd = cDiff.getContext('2d');
  const ce = cEm.getContext('2d');
  if (!cd || !ce) return { map: null, emissiveMap: null };
  cd.fillStyle = '#ddd7cc';
  cd.fillRect(0, 0, 128, 128);
  ce.fillStyle = '#000000';
  ce.fillRect(0, 0, 128, 128);
  const cols = 6;
  const rows = 10;
  const cw = 128 / cols;
  const rh = 128 / rows;
  for (let r = 0; r < rows; r += 1) {
    cd.fillStyle = 'rgba(90, 96, 108, 0.16)';
    cd.fillRect(0, r * rh, 128, 2);
    for (let cl = 0; cl < cols; cl += 1) {
      const rnd = seededRand(r * 23 + cl * 13, 197);
      cd.fillStyle = rnd > 0.5 ? '#4e5d70' : '#323f50';
      cd.fillRect(cl * cw + 3, r * rh + 3, cw - 6, rh - 5);
      if (rnd > 0.56) {
        ce.fillStyle = rnd > 0.8 ? '#ffd894' : '#ffe8b8';
        ce.fillRect(cl * cw + 3, r * rh + 3, cw - 6, rh - 5);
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

function buildDeccanGraniteHillGeometry() {
  const geo = new THREE.DodecahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const crag =
      1.0 +
      Math.sin(x * 4.7 + z * 3.3) * 0.16 +
      Math.cos(y * 5.2 - x * 2.9) * 0.12 +
      Math.sin(z * 6.1 + y * 4.1) * 0.08;
    // Flat-topped Deccan mesa profile: steeper rocky sides, terraced plateau top
    const mesaY = y > 0.55 ? 0.55 + (y - 0.55) * 0.35 : Math.max(-0.2, y);
    pos.setXYZ(i, x * crag, mesaY * (0.95 + Math.abs(Math.sin(x * 2.5)) * 0.12), z * crag);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildOrganicTreeCrownGeometry() {
  const mainLobe = new THREE.IcosahedronGeometry(4.4, 1);
  mainLobe.scale(1.12, 0.78, 1.06);
  const mp = mainLobe.attributes.position;
  for (let i = 0; i < mp.count; i += 1) {
    const x = mp.getX(i);
    const y = mp.getY(i);
    const z = mp.getZ(i);
    const bump = 1.0 + Math.sin(x * 1.1 + z * 0.9) * 0.12 + Math.cos(y * 1.3 - x * 0.8) * 0.08;
    mp.setXYZ(i, x * bump, y * bump, z * bump);
  }
  mainLobe.translate(0, 0.4, 0);
  const sideLobe = new THREE.IcosahedronGeometry(3.15, 1);
  sideLobe.scale(1.1, 0.82, 1.05);
  sideLobe.translate(2.35, -0.35, 1.25);
  const merged = mergeGeometries([mainLobe, sideLobe], false);
  mainLobe.dispose();
  sideLobe.dispose();
  if (merged) {
    merged.computeVertexNormals();
    return merged;
  }
  return new THREE.IcosahedronGeometry(4.6, 1);
}

function buildPolylineRibbon(points, halfWidth, yOffset = 0.08, closed = false, uRepeat = 1) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(p.x, p.y ?? 0, p.z)),
    closed,
    'catmullrom',
    0.45
  );
  const segs = Math.max(24, Math.round(curve.getLength() / 22));
  const up = new THREE.Vector3(0, 1, 0);
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    const p = curve.getPointAt(closed ? t % 1 : t);
    const tang = curve.getTangentAt(closed ? t % 1 : t).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(up, tang).normalize();
    pos.push(
      p.x - right.x * halfWidth,
      p.y + yOffset,
      p.z - right.z * halfWidth,
      p.x + right.x * halfWidth,
      p.y + yOffset,
      p.z + right.z * halfWidth
    );
    uv.push(0, t * uRepeat, 1, t * uRepeat);
  }
  for (let i = 0; i < segs; i += 1) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildLakeMesh(cx, cz, rx, rz, y, material, segs = 36) {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    const wob = 1.0 + Math.sin(a * 3 + 0.5) * 0.09 + Math.cos(a * 5 - 0.8) * 0.06;
    const px = Math.cos(a) * rx * wob;
    const py = Math.sin(a) * rz * wob;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(cx, y, cz);
  mesh.receiveShadow = true;
  return mesh;
}

function isNearAnyRoadOrLake(x, z, samples, minRoadDist = 28) {
  const minD2 = minRoadDist * minRoadDist;
  for (let i = 0; i < samples.length; i += 3) {
    const p = samples[i].point;
    const dx = x - p.x;
    const dz = z - p.z;
    if (dx * dx + dz * dz < minD2) return true;
  }
  const lms = HYDERABAD_LANDMARKS;
  if (Math.hypot((x - lms.hussainSagar.x) / (lms.hussainSagar.rx + 28), (z - lms.hussainSagar.z) / (lms.hussainSagar.rz + 28)) < 1) return true;
  if (Math.hypot((x - lms.osmanSagar.x) / (lms.osmanSagar.rx + 24), (z - lms.osmanSagar.z) / (lms.osmanSagar.rz + 24)) < 1) return true;
  if (Math.hypot((x - lms.himayatSagar.x) / (lms.himayatSagar.rx + 24), (z - lms.himayatSagar.z) / (lms.himayatSagar.rz + 24)) < 1) return true;
  if (Math.hypot((x - lms.shamirpetLake.x) / (lms.shamirpetLake.rx + 18), (z - lms.shamirpetLake.z) / (lms.shamirpetLake.rz + 18)) < 1) return true;
  // RGIA Airport runway keep-out box
  if (Math.abs(x - lms.rgiaAirport.x) < 195 && Math.abs(z - lms.rgiaAirport.z) < 92) return true;
  return false;
}

function findNearestSampleForPoint(samples, x, z) {
  let bestIdx = 0;
  let bestD2 = Infinity;
  for (let i = 0; i < samples.length; i += 1) {
    const p = samples[i].point;
    const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  return { idx: bestIdx, sample: samples[bestIdx] };
}

/**
 * Builds the full sector-streamed Hyderabad Nehru Outer Ring Road (8-lane expressway,
 * radial highways, Inner Ring Road, Musi River, HITEC City / Financial District skyline,
 * RGIA Airport, Hussain Sagar / Osman Sagar / Himayat Sagar, toll plazas & night lighting).
 */
export function buildHyderabadOrrCircuit(scene, pbrTextures, preset) {
  const core = buildCircuitCoreData(preset.id);
  const {
    samples,
    terrainGeo,
    asphaltGeo,
    shoulderGeo,
    finishSampleIdx,
    gridSlots,
  } = core;

  const group = new THREE.Group();
  group.name = 'hyderabad-orr-world';
  scene.add(group);

  const trackedDisposables = [];
  const track = (obj) => {
    if (obj) trackedDisposables.push(obj);
    return obj;
  };

  // --- Shared Expressways & City Lighting Materials ---
  const highwayTexFwd = track(createHighwayLaneTexture(4, false));
  const highwayTexRev = track(createHighwayLaneTexture(4, true));
  const towerTex = createGlassTowerWindowTextures();
  if (towerTex.map) track(towerTex.map);
  if (towerTex.emissiveMap) track(towerTex.emissiveMap);
  const resTex = createResidentialFacadeTextures();
  if (resTex.map) track(resTex.map);
  if (resTex.emissiveMap) track(resTex.emissiveMap);

  const asphaltMat = track(
    new THREE.MeshStandardMaterial({
      map: highwayTexFwd || pbrTextures?.asphalt?.map || null,
      normalMap: pbrTextures?.asphalt?.normalMap || null,
      normalScale: new THREE.Vector2(0.45, 0.45),
      color: highwayTexFwd ? 0xd8dee6 : 0x353b45,
      roughness: 0.72,
      metalness: 0.04,
      envMapIntensity: 0.55,
    })
  );
  const opposingAsphaltMat = track(
    new THREE.MeshStandardMaterial({
      map: highwayTexRev || pbrTextures?.asphalt?.map || null,
      color: highwayTexRev ? 0xcbd5e1 : 0x2f3540,
      roughness: 0.78,
      metalness: 0.04,
    })
  );
  const concreteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x9aa3af,
      roughness: 0.86,
      metalness: 0.05,
    })
  );
  const darkConcreteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.84,
      metalness: 0.12,
    })
  );
  const roadArterialMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x3a414d,
      roughness: 0.82,
      metalness: 0.04,
    })
  );
  const lampHeadMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: 0xffb74d,
      emissiveIntensity: 0.35,
      roughness: 0.25,
    })
  );
  const towerGlassMat = track(
    new THREE.MeshStandardMaterial({
      map: towerTex.map,
      emissiveMap: towerTex.emissiveMap,
      emissive: new THREE.Color(0xffdfa0),
      emissiveIntensity: 0.08,
      color: 0xc2d4ea,
      roughness: 0.26,
      metalness: 0.62,
      envMapIntensity: 1.0,
    })
  );
  const towerRoofMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x3b4452,
      roughness: 0.85,
      metalness: 0.18,
    })
  );
  const resRoofMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x8f8a80,
      roughness: 0.9,
      metalness: 0.04,
    })
  );
  const residentialMat = track(
    new THREE.MeshStandardMaterial({
      map: resTex.map,
      emissiveMap: resTex.emissiveMap,
      color: 0xe6dfd3,
      emissive: new THREE.Color(0xffe0a8),
      emissiveIntensity: 0.03,
      roughness: 0.78,
      metalness: 0.05,
    })
  );
  const runwayBeaconMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.55,
      roughness: 0.2,
    })
  );
  const necklaceLampMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: 0xffcf70,
      emissiveIntensity: 0.45,
      roughness: 0.2,
    })
  );
  const lakeMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x1e6c99,
      roughness: 0.16,
      metalness: 0.06,
      clearcoat: 0.75,
      clearcoatRoughness: 0.18,
    })
  );
  const riverMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x255b70,
      roughness: 0.28,
      metalness: 0.08,
    })
  );
  const terrainMat = track(
    new THREE.MeshStandardMaterial({
      map: pbrTextures?.grass?.map || null,
      normalMap: pbrTextures?.grass?.normalMap || null,
      normalScale: new THREE.Vector2(0.7, 0.7),
      vertexColors: true,
      color: 0xd9e0c7,
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const shoulderMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x8ea668,
      roughness: 0.92,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    })
  );
  const steelMat = track(new THREE.MeshStandardMaterial({ color: 0x273244, metalness: 0.72, roughness: 0.34 }));
  const treeLeafMat = track(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const trunkMat = track(new THREE.MeshLambertMaterial({ color: 0x5c432d }));

  // 1. Deccan Plateau Base Terrain + Racing 4-Lane Expressway Carriageway
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  const shoulderMesh = new THREE.Mesh(shoulderGeo, shoulderMat);
  shoulderMesh.receiveShadow = true;
  group.add(shoulderMesh);

  const roadMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // 2. Central Median Barrier + Opposing 4-Lane Carriageway (= Authentic 8-Lane Divided Expressway!)
  // Side +1 is the outer side of the clockwise loop; place opposing carriageway outside (+1) so it never cuts across the inner city!
  const medianCenterLat = ROAD_HALF_WIDTH + 2.6;
  const oppInnerLat = ROAD_HALF_WIDTH + 4.4;
  const oppOuterLat = oppInnerLat + ROAD_HALF_WIDTH * 2;
  const opposingGeo = track(
    buildBankedRibbon(samples, () => [oppInnerLat, oppOuterLat], 0.025, 2)
  );
  const opposingMesh = new THREE.Mesh(opposingGeo, opposingAsphaltMat);
  opposingMesh.receiveShadow = true;
  group.add(opposingMesh);

  // Continuous raised concrete jersey median + outer expressway guardrails
  const buildWallRibbon = (lat, height = 1.15, thick = 0.75) => {
    const pos = [];
    const idx = [];
    const cols = 4;
    const hw = thick * 0.5;
    for (let i = 0; i <= samples.length; i += 1) {
      const s = samples[i % samples.length];
      const rx = s.bankedRight.x;
      const ry = s.bankedRight.y;
      const rz = s.bankedRight.z;
      const cx = s.point.x + rx * lat;
      const cy = s.point.y + ry * lat;
      const cz = s.point.z + rz * lat;
      pos.push(
        cx - rx * hw, cy - 0.12, cz - rz * hw,
        cx - rx * hw * 0.65, cy + height, cz - rz * hw * 0.65,
        cx + rx * hw * 0.65, cy + height, cz + rz * hw * 0.65,
        cx + rx * hw, cy - 0.12, cz + rz * hw
      );
    }
    for (let i = 0; i < samples.length; i += 1) {
      for (let c = 0; c < cols - 1; c += 1) {
        const a = i * cols + c;
        const b = a + 1;
        const c0 = a + cols;
        const d = c0 + 1;
        idx.push(a, c0, b, b, c0, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return track(g);
  };

  group.add(new THREE.Mesh(buildWallRibbon(medianCenterLat, 1.12, 1.35), concreteMat));
  group.add(new THREE.Mesh(buildWallRibbon(-BARRIER_HALF_WIDTH, 1.05, 0.7), concreteMat));
  group.add(new THREE.Mesh(buildWallRibbon(oppOuterLat + 1.2, 1.05, 0.7), concreteMat));

  // 3. Instanced Double-Arm Highway Streetlights along the 8-Lane Median
  const lampStep = 6;
  const lampCount = Math.floor(samples.length / lampStep);
  const poleGeo = track(new THREE.CylinderGeometry(0.14, 0.22, 8.6, 6));
  const armGeo = track(new THREE.BoxGeometry(7.2, 0.16, 0.22));
  const bulbGeo = track(new THREE.BoxGeometry(1.15, 0.22, 0.42));
  const poleInst = new THREE.InstancedMesh(poleGeo, steelMat, lampCount);
  const armInst = new THREE.InstancedMesh(armGeo, steelMat, lampCount);
  const bulbInst = new THREE.InstancedMesh(bulbGeo, lampHeadMat, lampCount * 2);
  const dummy = new THREE.Object3D();
  let bIdx = 0;
  for (let i = 0; i < lampCount; i += 1) {
    const s = samples[i * lampStep];
    const yaw = Math.atan2(s.flatTangent.x, s.flatTangent.z);
    const lx = s.point.x + s.right.x * medianCenterLat;
    const ly = s.point.y + s.bankedRight.y * medianCenterLat;
    const lz = s.point.z + s.right.z * medianCenterLat;
    dummy.position.set(lx, ly + 4.3, lz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lx, ly + 8.5, lz);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    armInst.setMatrixAt(i, dummy.matrix);

    for (const sgn of [-1, 1]) {
      dummy.position.set(lx + s.right.x * sgn * 3.1, ly + 8.35, lz + s.right.z * sgn * 3.1);
      dummy.rotation.set(0, yaw, 0);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(bIdx++, dummy.matrix);
    }
  }
  poleInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  bulbInst.instanceMatrix.needsUpdate = true;
  group.add(poleInst, armInst, bulbInst);

  // 4. Start / Finish Checkered Line, 5-Bulb Countdown Gantry & Grid Boxes
  const fs = samples[finishSampleIdx] || samples[0];
  const finishYaw = Math.atan2(fs.flatTangent.x, fs.flatTangent.z);
  const checkCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (checkCanvas) {
    checkCanvas.width = 256;
    checkCanvas.height = 64;
    const cctx = checkCanvas.getContext('2d');
    if (cctx) {
      for (let r = 0; r < 4; r += 1) {
        for (let c = 0; c < 16; c += 1) {
          cctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#0f172a';
          cctx.fillRect(c * 16, r * 16, 16, 16);
        }
      }
    }
    const checkTex = track(new THREE.CanvasTexture(checkCanvas));
    checkTex.colorSpace = THREE.SRGBColorSpace;
    const lineGeo = track(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2 - 0.6, 3.2));
    lineGeo.rotateX(-Math.PI / 2);
    const finishMesh = new THREE.Mesh(lineGeo, track(new THREE.MeshStandardMaterial({ map: checkTex, roughness: 0.7 })));
    finishMesh.position.set(fs.point.x, fs.point.y + 0.055, fs.point.z);
    finishMesh.rotation.y = finishYaw;
    group.add(finishMesh);
  }

  const gantry = new THREE.Group();
  gantry.position.set(fs.point.x + fs.right.x * 9.8, fs.point.y, fs.point.z + fs.right.z * 9.8);
  gantry.rotation.y = finishYaw - Math.PI / 2;
  const gParts = [];
  for (const gz of [-21.5, 21.5]) {
    const leg = new THREE.BoxGeometry(1.4, 10.2, 1.4);
    leg.translate(0, 5.1, gz);
    gParts.push(leg);
  }
  const mergedGantry = mergeGeometries(gParts, false);
  for (const pg of gParts) pg.dispose();
  if (mergedGantry) gantry.add(new THREE.Mesh(track(mergedGantry), steelMat));
  const bannerTex = createSponsorBannerTexture('HYDERABAD OUTER RING ROAD', 'NEHRU ORR · HMDA 8-LANE EXPRESSWAY', '#065f46', '#fbbf24');
  if (bannerTex) track(bannerTex);
  const bannerBeam = new THREE.Mesh(
    track(new THREE.BoxGeometry(2.2, 2.4, 44)),
    track(new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.36 }))
  );
  bannerBeam.position.set(0, 9.2, 0);
  gantry.add(bannerBeam);

  const startLightMats = [];
  for (let l = 0; l < 5; l += 1) {
    const lz = -14.2 + l * 2.2;
    const bulbMat = track(
      new THREE.MeshStandardMaterial({ color: 0x2a0808, emissive: 0xff1e1e, emissiveIntensity: 0, roughness: 0.25 })
    );
    startLightMats.push(bulbMat);
    const bulb = new THREE.Mesh(track(new THREE.CylinderGeometry(0.32, 0.32, 0.18, 12)), bulbMat);
    bulb.rotation.z = Math.PI / 2;
    bulb.position.set(-1.3, 7.6, lz);
    gantry.add(bulb);
  }
  group.add(gantry);

  // Starting grid markings
  if (gridSlots.length > 0) {
    const gMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 }));
    const gGeo = track(new THREE.PlaneGeometry(1, 1));
    gGeo.rotateX(-Math.PI / 2);
    const gInst = new THREE.InstancedMesh(gGeo, gMat, gridSlots.length * 3);
    let gi = 0;
    for (const slot of gridSlots) {
      const sy = slot.yaw ?? finishYaw;
      const fx = Math.sin(sy);
      const fz = Math.cos(sy);
      const rx = fz;
      const rz = -fx;
      dummy.position.set(slot.x + fx * 2.35, (slot.y ?? 0) + 0.052, slot.z + fz * 2.35);
      dummy.rotation.set(0, sy - Math.PI / 2, 0);
      dummy.scale.set(0.18, 1, 2.2);
      dummy.updateMatrix();
      gInst.setMatrixAt(gi++, dummy.matrix);
      for (const sgn of [-1, 1]) {
        dummy.position.set(slot.x + fx * 1.65 + rx * sgn * 1.0, (slot.y ?? 0) + 0.052, slot.z + fz * 1.65 + rz * sgn * 1.0);
        dummy.rotation.set(0, sy - Math.PI / 2, 0);
        dummy.scale.set(1.4, 1, 0.18);
        dummy.updateMatrix();
        gInst.setMatrixAt(gi++, dummy.matrix);
      }
    }
    gInst.instanceMatrix.needsUpdate = true;
    group.add(gInst);
  }

  // 5. Sector Groups (for geographic streaming, distance culling & LOD!)
  const sectorMap = new Map();
  for (const sDef of HYDERABAD_SECTORS) {
    const sg = new THREE.Group();
    sg.name = `hyd_sector_${sDef.id}`;
    group.add(sg);
    sectorMap.set(sDef.id, { def: sDef, group: sg });
  }

  // 6. Named ORR Interchanges — EVERY exit has its own separate geometry, name, ramps, overpass & toll plaza
  const tollRoofMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x065f46,
      emissive: new THREE.Color(0x10b981),
      emissiveIntensity: 0.15,
      roughness: 0.35,
      metalness: 0.3,
    })
  );
  const rampGeo = track(new THREE.TorusGeometry(28, 3.6, 6, 22, Math.PI * 1.45));
  rampGeo.rotateX(Math.PI / 2);
  const trumpetGeo = track(new THREE.TorusGeometry(34, 3.4, 6, 28, Math.PI * 1.65));
  trumpetGeo.rotateX(Math.PI / 2);
  const overpassGeo = track(new THREE.BoxGeometry(84, 1.4, 11.5));
  const tollCanopyGeo = track(new THREE.BoxGeometry(16, 1.8, 34));

  const extraRoadColliders = [];
  const extraWallColliders = [];
  const extraLakeWallColliders = [];
  const extraRockColliders = [];
  const extraBuildingColliders = [];
  const addFlatBoxCollider = (arr, id, kind, x, y, z, hx, hy, hz, yaw = 0) => {
    arr.push({ id, kind, x, y, z, hx, hy, hz, yaw });
  };

  for (const jn of HYDERABAD_JUNCTIONS) {
    const sGroup = sectorMap.get(jn.sector)?.group || group;
    const nearest = findNearestSampleForPoint(samples, jn.x, jn.z).sample;
    const yaw = Math.atan2(nearest.flatTangent.x, nearest.flatTangent.z);
    const jNode = new THREE.Group();
    jNode.position.set(nearest.point.x, nearest.point.y, nearest.point.z);
    jNode.rotation.y = yaw;

    // Overpass flyover bridge spanning the 8-lane expressway
    const deck = new THREE.Mesh(overpassGeo, darkConcreteMat);
    deck.position.set(9.5, 7.6, 0);
    deck.castShadow = jn.detail === 'kokapet' || jn.detail === 'neopolis';
    jNode.add(deck);
    // Register separate overpass deck collider in world coordinates for high-detail western exits
    if (jn.detail) {
      const rx = Math.cos(yaw) * 9.5;
      const rz = -Math.sin(yaw) * 9.5;
      addFlatBoxCollider(
        extraRoadColliders,
        `flyover_${jn.exit.toLowerCase().replace(/\s+/g, '_')}`,
        'flyover',
        nearest.point.x + rx,
        nearest.point.y + 7.6,
        nearest.point.z + rz,
        42,
        0.7,
        5.75,
        yaw
      );
    }
    for (const px of [-16, 9.5, 36]) {
      const pier = new THREE.Mesh(track(new THREE.CylinderGeometry(1.1, 1.35, 7.6, 8)), concreteMat);
      pier.position.set(px, 3.8, 0);
      jNode.add(pier);
    }

    // Separate Exit 1A Neopolis iconic 270° Trumpet Loop vs Cloverleaf / Standard Trumpet ramps
    if (jn.detail === 'neopolis') {
      const loopMesh = new THREE.Mesh(trumpetGeo, roadArterialMat);
      loopMesh.position.set(-48, 0.55, -24);
      loopMesh.scale.set(1, 0.25, 1);
      jNode.add(loopMesh);
      const slipA = new THREE.Mesh(rampGeo, roadArterialMat);
      slipA.position.set(42, 0.5, 32);
      slipA.scale.set(0.95, 0.22, 0.95);
      jNode.add(slipA);
      // West connector avenue straight into Neopolis Layout
      const neoSpur = new THREE.Mesh(track(new THREE.BoxGeometry(118, 0.5, 10.5)), roadArterialMat);
      neoSpur.position.set(-90, 0.45, 0);
      jNode.add(neoSpur);
    } else {
      const loopOffsets =
        jn.type === 'cloverleaf'
          ? [[-22, -32], [-22, 32], [44, -32], [44, 32]]
          : [[-22, -30], [42, 30]];
      for (const [ox, oz] of loopOffsets) {
        const ramp = new THREE.Mesh(rampGeo, roadArterialMat);
        ramp.position.set(ox, 0.48, oz);
        ramp.scale.set(1, 0.22, 1);
        jNode.add(ramp);
      }
      if (jn.detail === 'kokapet') {
        const kSpur = new THREE.Mesh(track(new THREE.BoxGeometry(92, 0.5, 10.5)), roadArterialMat);
        kSpur.position.set(-76, 0.45, 0);
        jNode.add(kSpur);
      }
    }

    // Outer Toll Plaza Canopy on the side apron (never blocks racing lane!)
    if (jn.hasToll) {
      const canopy = new THREE.Mesh(tollCanopyGeo, tollRoofMat);
      canopy.position.set(52, 6.4, -22);
      jNode.add(canopy);
      const base = new THREE.Mesh(track(new THREE.BoxGeometry(10, 1.2, 32)), concreteMat);
      base.position.set(52, 0.6, -22);
      jNode.add(base);
    }

    // Authentic green reflective HMDA overhead gantry sign
    const signTex = createHighwaySignTexture(jn.exit, jn.name, jn.sub);
    if (signTex) {
      track(signTex);
      const signBoard = new THREE.Mesh(
        track(new THREE.BoxGeometry(38, 4.4, 0.7)),
        track(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.35, emissive: new THREE.Color(0x064e3b), emissiveIntensity: 0.18 }))
      );
      signBoard.position.set(9.5, 10.6, -6.2);
      jNode.add(signBoard);
    }
    sGroup.add(jNode);
  }

  // Independent parallel West & East Service Roads along the high-detail Kokapet–Neopolis–Gachibowli–Narsingi corridor
  const westSvcPts = [];
  const eastSvcPts = [];
  for (let off = -36; off <= 56; off += 4) {
    const si = (samples.length + off) % samples.length;
    const s = samples[si];
    westSvcPts.push({ x: s.point.x - s.right.x * 22.5, y: s.point.y, z: s.point.z - s.right.z * 22.5 });
    eastSvcPts.push({ x: s.point.x + s.right.x * 42.0, y: s.point.y, z: s.point.z + s.right.z * 42.0 });
  }
  const westGroupSvc = sectorMap.get('west_it')?.group || group;
  westGroupSvc.add(new THREE.Mesh(track(buildPolylineRibbon(westSvcPts, 3.8, 0.48, false, 16)), roadArterialMat));
  westGroupSvc.add(new THREE.Mesh(track(buildPolylineRibbon(eastSvcPts, 3.8, 0.48, false, 16)), roadArterialMat));

  // Financial District Elevated Viaduct cleanly crossing over Nanakramguda connector (separate deck collider!)
  const fdDeck = new THREE.Mesh(track(new THREE.BoxGeometry(108, 1.3, 10.8)), darkConcreteMat);
  fdDeck.position.set(-510, 6.4, -148);
  fdDeck.rotation.y = 0.2;
  westGroupSvc.add(fdDeck);
  for (const dx of [-42, 0, 42]) {
    const p = new THREE.Mesh(track(new THREE.CylinderGeometry(1.0, 1.25, 6.4, 8)), concreteMat);
    p.position.set(-510 + dx * Math.cos(0.2), 3.2, -148 - dx * Math.sin(0.2));
    westGroupSvc.add(p);
  }
  addFlatBoxCollider(extraRoadColliders, 'flyover_fd_viaduct', 'flyover', -510, 6.4, -148, 54, 0.65, 5.4, 0.2);

  // 7. Radial Highways, Inner Ring Road & Musi River (Vector Urban Network)
  const centralGroup = sectorMap.get('central_city')?.group || group;
  for (const radial of HYDERABAD_RADIALS) {
    centralGroup.add(new THREE.Mesh(track(buildPolylineRibbon(radial, 5.2, 0.62, false, 8)), roadArterialMat));
  }
  centralGroup.add(new THREE.Mesh(track(buildPolylineRibbon(HYDERABAD_INNER_RING, 4.8, 0.62, true, 18)), roadArterialMat));
  centralGroup.add(new THREE.Mesh(track(buildPolylineRibbon(HYDERABAD_MUSI_RIVER, 13.5, 0.46, false, 10)), riverMat));

  // Bridges spanning Musi River along major radial corridors
  const bridgeGeo = track(new THREE.BoxGeometry(22, 1.2, 34));
  for (const bx of [-220, -60, 88, 260]) {
    const br = new THREE.Mesh(bridgeGeo, concreteMat);
    br.position.set(bx, 2.8, HYDERABAD_MUSI_RIVER[3].z);
    centralGroup.add(br);
  }

  // 8. Major Hyderabad Water Bodies (Hussain Sagar, Osman Sagar, Himayat Sagar, Shamirpet Lake)
  const lm = HYDERABAD_LANDMARKS;
  const hussain = buildLakeMesh(lm.hussainSagar.x, lm.hussainSagar.z, lm.hussainSagar.rx, lm.hussainSagar.rz, 0.52, lakeMat);
  centralGroup.add(hussain);
  // Tank Bund & Necklace Road ring encircling Hussain Sagar + Glowing Necklace Lights
  const tbRing = [];
  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * Math.PI * 2;
    const wob = 1.0 + Math.sin(a * 3 + 0.5) * 0.09 + Math.cos(a * 5 - 0.8) * 0.06;
    tbRing.push({
      x: lm.hussainSagar.x + Math.cos(a) * (lm.hussainSagar.rx * wob + 10),
      z: lm.hussainSagar.z + Math.sin(a) * (lm.hussainSagar.rz * wob + 10),
      y: 0.44,
    });
  }
  centralGroup.add(new THREE.Mesh(track(buildPolylineRibbon(tbRing, 5.0, 0.12, true, 14)), roadArterialMat));
  const neckGeo = track(new THREE.SphereGeometry(2.1, 6, 6));
  const neckInst = new THREE.InstancedMesh(neckGeo, necklaceLampMat, tbRing.length);
  for (let i = 0; i < tbRing.length; i += 1) {
    dummy.position.set(tbRing[i].x, 4.2, tbRing[i].z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    neckInst.setMatrixAt(i, dummy.matrix);
  }
  neckInst.instanceMatrix.needsUpdate = true;
  centralGroup.add(neckInst);

  // Buddha Statue monument on Gibraltar Rock island in Hussain Sagar
  const rockIso = new THREE.Mesh(track(new THREE.CylinderGeometry(14, 19, 3.2, 12)), concreteMat);
  rockIso.position.set(lm.hussainSagar.x, 1.6, lm.hussainSagar.z);
  const buddhaPlinth = new THREE.Mesh(track(new THREE.CylinderGeometry(6, 7.5, 5.0, 12)), track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65 })));
  buddhaPlinth.position.set(lm.hussainSagar.x, 5.0, lm.hussainSagar.z);
  const buddhaCol = new THREE.Mesh(track(new THREE.CylinderGeometry(2.4, 3.4, 18.0, 10)), track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xffe8b0, emissiveIntensity: 0.18, roughness: 0.48 })));
  buddhaCol.position.set(lm.hussainSagar.x, 15.8, lm.hussainSagar.z);
  centralGroup.add(rockIso, buddhaPlinth, buddhaCol);

  // Osman Sagar (West) & Himayat Sagar (SW)
  const lakesGroup = sectorMap.get('lakes_sw')?.group || group;
  lakesGroup.add(buildLakeMesh(lm.osmanSagar.x, lm.osmanSagar.z, lm.osmanSagar.rx, lm.osmanSagar.rz, 0.52, lakeMat));
  lakesGroup.add(buildLakeMesh(lm.himayatSagar.x, lm.himayatSagar.z, lm.himayatSagar.rx, lm.himayatSagar.rz, 0.52, lakeMat));

  // Shamirpet Lake (North)
  const northGroup = sectorMap.get('north')?.group || group;
  northGroup.add(buildLakeMesh(lm.shamirpetLake.x, lm.shamirpetLake.z, lm.shamirpetLake.rx, lm.shamirpetLake.rz, 0.52, lakeMat));

  // Kokapet Lake (Kotha Cheruvu — nestled between Exit 1 Kokapet & Financial District)
  if (lm.kokapetLake) {
    lakesGroup.add(buildLakeMesh(lm.kokapetLake.x, lm.kokapetLake.z, lm.kokapetLake.rx, lm.kokapetLake.rz, 0.52, lakeMat));
  }

  // Solid shoreline containment wall colliders for ALL 5 lakes (prevents driving across water!)
  for (const [lkId, lk] of [
    ['hussain_sagar', lm.hussainSagar],
    ['osman_sagar_gandipet', lm.osmanSagar],
    ['himayat_sagar', lm.himayatSagar],
    ['shamirpet_lake', lm.shamirpetLake],
    ['kokapet_lake', lm.kokapetLake],
  ]) {
    if (!lk) continue;
    const segs = 24;
    for (let i = 0; i < segs; i += 1) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const w0 = 1.0 + Math.sin(a0 * 3 + 0.5) * 0.09 + Math.cos(a0 * 5 - 0.8) * 0.06;
      const w1 = 1.0 + Math.sin(a1 * 3 + 0.5) * 0.09 + Math.cos(a1 * 5 - 0.8) * 0.06;
      const x0 = lk.x + Math.cos(a0) * lk.rx * w0;
      const z0 = lk.z + Math.sin(a0) * lk.rz * w0;
      const x1 = lk.x + Math.cos(a1) * lk.rx * w1;
      const z1 = lk.z + Math.sin(a1) * lk.rz * w1;
      const dx = x1 - x0;
      const dz = z1 - z0;
      addFlatBoxCollider(
        extraLakeWallColliders,
        `lake_wall_${lkId}_${i}`,
        'lake_wall',
        (x0 + x1) * 0.5,
        1.5,
        (z0 + z1) * 0.5,
        0.9,
        2.2,
        Math.hypot(dx, dz) * 0.5 + 0.4,
        Math.atan2(dx, dz)
      );
    }
  }

  // 9. Western Hyderabad Skyline: HITEC City, Financial District, Gachibowli, Kokapet & Nanakramguda
  const westGroup = sectorMap.get('west_it')?.group || group;
  // Iconic cylindrical Cyber Towers landmark at HITEC City
  const cyberBase = new THREE.Mesh(
    track(new THREE.CylinderGeometry(18, 20, 74, 20)),
    [towerGlassMat, towerRoofMat, darkConcreteMat]
  );
  cyberBase.position.set(lm.hitecCity.x, 37, lm.hitecCity.z);
  const cyberRing = new THREE.Mesh(track(new THREE.CylinderGeometry(22, 22, 8, 20)), concreteMat);
  cyberRing.position.set(lm.hitecCity.x, 76, lm.hitecCity.z);
  westGroup.add(cyberBase, cyberRing);

  // Instanced glass corporate towers across Western IT Corridor + Central Hyderabad
  const glassBuildings = [];
  const resBuildings = [];
  const addCluster = (cx, cz, count, spread, minH, maxH, glassChance, seedOff) => {
    for (let i = 0; i < count; i += 1) {
      const a = seededRand(i + seedOff, 17) * Math.PI * 2;
      const r = 18 + Math.sqrt(seededRand(i + seedOff, 31)) * spread;
      const bx = cx + Math.cos(a) * r;
      const bz = cz + Math.sin(a) * r;
      if (isNearAnyRoadOrLake(bx, bz, samples, 32)) continue;
      const h = minH + seededRand(i + seedOff, 53) * (maxH - minH);
      const w = 12 + seededRand(i + seedOff, 71) * 18;
      const d = 12 + seededRand(i + seedOff, 89) * 18;
      const rot = seededRand(i + seedOff, 103) * Math.PI;
      const rec = { x: bx, z: bz, w, h, d, rot };
      if (seededRand(i + seedOff, 127) < glassChance) glassBuildings.push(rec);
      else resBuildings.push(rec);
    }
  };

  addCluster(lm.hitecCity.x, lm.hitecCity.z, 72, 130, 32, 92, 0.78, 100);
  addCluster(lm.financialDistrict.x + 88, lm.financialDistrict.z, 54, 110, 38, 110, 0.85, 250);
  addCluster(lm.gachibowli.x + 70, lm.gachibowli.z - 28, 42, 96, 26, 72, 0.65, 380);
  addCluster(lm.kokapet.x - 52, lm.kokapet.z + 20, 36, 95, 28, 86, 0.68, 490);
  if (lm.neopolis) addCluster(lm.neopolis.x, lm.neopolis.z, 34, 86, 36, 98, 0.72, 1120);
  if (lm.kokapetSez) addCluster(lm.kokapetSez.x, lm.kokapetSez.z, 22, 68, 22, 64, 0.58, 1240);
  addCluster(lm.centralCity.x, lm.centralCity.z + 32, 95, 220, 14, 52, 0.32, 610);
  addCluster(lm.urbanEast.x, lm.urbanEast.z, 58, 195, 12, 34, 0.22, 820);
  addCluster(lm.industrialNorth.x, lm.industrialNorth.z, 34, 165, 8, 20, 0.12, 940);

  // Solid building footprint colliders for major western towers (HITEC, FD, Kokapet, Neopolis)
  for (let i = 0; i < glassBuildings.length; i += 1) {
    const b = glassBuildings[i];
    if (b.x < -280) {
      addFlatBoxCollider(extraBuildingColliders, `bld_col_g_${i}`, 'building', b.x, b.h * 0.5, b.z, b.w * 0.5, b.h * 0.5, b.d * 0.5, b.rot);
    }
  }

  // Amber tower cranes on active Kokapet / Neopolis construction sites
  const craneMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.35 }));
  for (const [cx, cz, ch] of [
    [(lm.neopolis?.x ?? -780) + 18, (lm.neopolis?.z ?? -220) - 10, 82],
    [(lm.kokapetSez?.x ?? -720) - 12, (lm.kokapetSez?.z ?? -80) + 14, 68],
    [lm.financialDistrict.x + 110, lm.financialDistrict.z - 22, 94],
  ]) {
    if (isNearAnyRoadOrLake(cx, cz, samples, 32)) continue;
    const mast = new THREE.Mesh(track(new THREE.BoxGeometry(1.6, ch, 1.6)), craneMat);
    mast.position.set(cx, ch * 0.5, cz);
    const jib = new THREE.Mesh(track(new THREE.BoxGeometry(28, 1.2, 1.4)), craneMat);
    jib.position.set(cx + 10, ch, cz);
    westGroup.add(mast, jib);
  }

  const unitBoxGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const glassBoxMats = [towerGlassMat, towerGlassMat, towerRoofMat, darkConcreteMat, towerGlassMat, towerGlassMat];
  const glassInst = new THREE.InstancedMesh(unitBoxGeo, glassBoxMats, Math.max(1, glassBuildings.length));
  for (let i = 0; i < glassBuildings.length; i += 1) {
    const b = glassBuildings[i];
    dummy.position.set(b.x, b.h * 0.5, b.z);
    dummy.rotation.set(0, b.rot, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    glassInst.setMatrixAt(i, dummy.matrix);
  }
  glassInst.instanceMatrix.needsUpdate = true;
  group.add(glassInst);

  const resBoxMats = [residentialMat, residentialMat, resRoofMat, darkConcreteMat, residentialMat, residentialMat];
  const resInst = new THREE.InstancedMesh(unitBoxGeo, resBoxMats, Math.max(1, resBuildings.length));
  const tintPalette = [new THREE.Color(0xe5ddd0), new THREE.Color(0xcfd6de), new THREE.Color(0xdcc8b4), new THREE.Color(0xc2ccd6), new THREE.Color(0xe2d4c2)];
  for (let i = 0; i < resBuildings.length; i += 1) {
    const b = resBuildings[i];
    dummy.position.set(b.x, b.h * 0.5, b.z);
    dummy.rotation.set(0, b.rot, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    resInst.setMatrixAt(i, dummy.matrix);
    resInst.setColorAt(i, tintPalette[i % tintPalette.length]);
  }
  resInst.instanceMatrix.needsUpdate = true;
  if (resInst.instanceColor) resInst.instanceColor.needsUpdate = true;
  group.add(resInst);

  // 10. Southern ORR & Rajiv Gandhi International Airport (RGIA, Shamshabad)
  const southGroup = sectorMap.get('south_airport')?.group || group;
  const apX = lm.rgiaAirport.x;
  const apZ = lm.rgiaAirport.z;
  const tarmacMat = track(new THREE.MeshStandardMaterial({ color: 0x333c4a, roughness: 0.85 }));
  const apron = new THREE.Mesh(track(new THREE.PlaneGeometry(360, 155)), tarmacMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(apX, 0.48, apZ);
  southGroup.add(apron);

  // Dual runways + white centerline dashes + glowing night edge beacons
  const stripeMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 }));
  const runwayMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 }));
  for (const rz of [-42, 42]) {
    const rw = new THREE.Mesh(track(new THREE.PlaneGeometry(336, 20)), runwayMat);
    rw.rotation.x = -Math.PI / 2;
    rw.position.set(apX, 0.60, apZ + rz);
    southGroup.add(rw);
    for (let sx = -140; sx <= 140; sx += 28) {
      const dash = new THREE.Mesh(track(new THREE.PlaneGeometry(16, 2.2)), stripeMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(apX + sx, 0.68, apZ + rz);
      southGroup.add(dash);
    }
  }
  const beaconGeo = track(new THREE.SphereGeometry(1.15, 6, 6));
  const beaconCoords = [];
  for (const rz of [-46, -26, 26, 46]) {
    for (let sx = -160; sx <= 160; sx += 26) {
      beaconCoords.push([apX + sx, 1.4, apZ + rz]);
    }
  }
  const beaconInst = new THREE.InstancedMesh(beaconGeo, runwayBeaconMat, beaconCoords.length);
  beaconCoords.forEach(([x, y, z], i) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    beaconInst.setMatrixAt(i, dummy.matrix);
  });
  beaconInst.instanceMatrix.needsUpdate = true;
  southGroup.add(beaconInst);

  // Sweeping curved RGIA passenger terminal & ATC control tower
  const terminal = new THREE.Mesh(
    track(new THREE.BoxGeometry(118, 13, 38)),
    track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.4, roughness: 0.3 }))
  );
  terminal.position.set(apX, 7.0, apZ);
  const termRoof = new THREE.Mesh(
    track(new THREE.BoxGeometry(128, 2.4, 46)),
    track(new THREE.MeshStandardMaterial({ color: 0x1e3a5f, metalness: 0.55, roughness: 0.25 }))
  );
  termRoof.position.set(apX, 14.7, apZ);
  const atcShaft = new THREE.Mesh(track(new THREE.CylinderGeometry(3.6, 5.2, 42, 10)), concreteMat);
  atcShaft.position.set(apX + 74, 21.2, apZ);
  const atcPod = new THREE.Mesh(
    track(new THREE.CylinderGeometry(8.2, 6.2, 6.5, 10)),
    [towerGlassMat, towerRoofMat, darkConcreteMat]
  );
  atcPod.position.set(apX + 74, 43.7, apZ);
  southGroup.add(terminal, termRoof, atcShaft, atcPod);

  // 11. Deccan Granite Hills & Instanced Greenery across the entire basin
  const rockMat = track(new THREE.MeshStandardMaterial({ color: 0x766754, roughness: 0.96, metalness: 0.02, flatShading: true }));
  const hillCoords = [
    [-420, -820, 56, 26], [380, -890, 68, 32], [790, -640, 54, 28],
    [960, -140, 48, 24], [-860, -490, 62, 28], [-640, 620, 50, 22],
    [480, 640, 52, 24], [-220, -480, 40, 18],
    // Khajaguda Hills granite boulder ridge east of Financial District
    [-332, -125, 42, 26], [-292, -96, 36, 22], [-356, -84, 30, 18],
  ];
  const hillGeo = track(buildDeccanGraniteHillGeometry());
  for (let hi = 0; hi < hillCoords.length; hi += 1) {
    const [hx, hz, hr, hh] = hillCoords[hi];
    if (isNearAnyRoadOrLake(hx, hz, samples, 48)) continue;
    const hMesh = new THREE.Mesh(hillGeo, rockMat);
    const groundY = core.getTerrainOnlyHeightAt ? core.getTerrainOnlyHeightAt(hx, hz) : -0.25;
    hMesh.position.set(hx, groundY + hh * 0.14, hz);
    hMesh.scale.set(hr, hh, hr * 0.82);
    hMesh.rotation.y = seededRand(hx + hz, 19) * Math.PI;
    group.add(hMesh);
    addFlatBoxCollider(extraRockColliders, `rock_col_${hi}`, 'rock', hx, groundY + hh * 0.35, hz, hr * 0.72, hh * 0.5, hr * 0.62, hMesh.rotation.y);
  }

  const treeCoords = [];
  for (let i = 0; i < 2800 && treeCoords.length < 1450; i += 1) {
    const tx = -1420 + seededRand(i, 19) * 2900;
    const tz = -1240 + seededRand(i, 37) * 2500;
    if (isNearAnyRoadOrLake(tx, tz, samples, 34)) continue;
    treeCoords.push({
      x: tx,
      z: tz,
      y: core.getTerrainOnlyHeightAt ? core.getTerrainOnlyHeightAt(tx, tz) : -0.25,
      s: 0.9 + seededRand(i, 61) * 1.0,
      tint: seededRand(i, 79),
    });
  }
  const crownGeo = track(buildOrganicTreeCrownGeometry());
  const trunkGeo = track(new THREE.CylinderGeometry(0.62, 0.92, 5.8, 6));
  const crownInst = new THREE.InstancedMesh(crownGeo, treeLeafMat, Math.max(1, treeCoords.length));
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, treeCoords.length));
  const treeTints = [
    new THREE.Color(0x2d6625),
    new THREE.Color(0x3b7b30),
    new THREE.Color(0x4c8c39),
    new THREE.Color(0x285621),
    new THREE.Color(0x599140),
  ];
  treeCoords.forEach((tc, i) => {
    dummy.position.set(tc.x, tc.y + 7.1 * tc.s, tc.z);
    dummy.rotation.set(0, tc.tint * Math.PI * 2, 0);
    dummy.scale.set(tc.s, tc.s * 0.9, tc.s);
    dummy.updateMatrix();
    crownInst.setMatrixAt(i, dummy.matrix);
    crownInst.setColorAt(i, treeTints[i % treeTints.length]);
    dummy.position.set(tc.x, tc.y + 2.8 * tc.s, tc.z);
    dummy.scale.set(tc.s, tc.s, tc.s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
  });
  crownInst.instanceMatrix.needsUpdate = true;
  if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
  trunkInst.instanceMatrix.needsUpdate = true;
  group.add(crownInst, trunkInst);

  // --- Sector Streaming & Adaptive Culling Controller ---
  let activeSectors = HYDERABAD_SECTORS.length;
  const updateSectors = (cameraPos) => {
    if (!cameraPos) return;
    const isAerial = cameraPos.y > 420;
    let visCount = 0;
    for (const { def, group: sg } of sectorMap.values()) {
      const dist = Math.hypot(cameraPos.x - def.x, cameraPos.z - def.z);
      const visible = isAerial || def.id === 'central_city' || dist <= def.cullRadius;
      if (sg.visible !== visible) sg.visible = visible;
      if (visible) visCount += 1;
    }
    activeSectors = visCount;
  };

  // --- Color-Coded Collision-Debug Overlay (?debugTrack=1) ---
  const debugGroup = new THREE.Group();
  debugGroup.name = 'hyderabad_orr_collision_debug';
  debugGroup.visible = false;
  let debugBuilt = false;
  function ensureDebugOverlay() {
    if (debugBuilt) return;
    debugBuilt = true;
    const flyMat = track(new THREE.MeshBasicMaterial({ color: 0xd946ef, wireframe: true, transparent: true, opacity: 0.78 }));
    for (const rc of extraRoadColliders) {
      const m = new THREE.Mesh(track(new THREE.BoxGeometry(rc.hx * 2, rc.hy * 2, rc.hz * 2)), flyMat);
      m.position.set(rc.x, rc.y, rc.z);
      m.rotation.y = rc.yaw;
      debugGroup.add(m);
    }
    const lkMat = track(new THREE.MeshBasicMaterial({ color: 0x3b82f6, wireframe: true, transparent: true, opacity: 0.75 }));
    for (const lc of extraLakeWallColliders) {
      const m = new THREE.Mesh(track(new THREE.BoxGeometry(lc.hx * 2, lc.hy * 2, lc.hz * 2)), lkMat);
      m.position.set(lc.x, lc.y, lc.z);
      m.rotation.y = lc.yaw;
      debugGroup.add(m);
    }
    const bldMat = track(new THREE.MeshBasicMaterial({ color: 0xfacc15, wireframe: true, transparent: true, opacity: 0.48 }));
    for (const bc of extraBuildingColliders) {
      const m = new THREE.Mesh(track(new THREE.BoxGeometry(bc.hx * 2, bc.hy * 2, bc.hz * 2)), bldMat);
      m.position.set(bc.x, bc.y, bc.z);
      m.rotation.y = bc.yaw;
      debugGroup.add(m);
    }
    const rkMat = track(new THREE.MeshBasicMaterial({ color: 0xf97316, wireframe: true, transparent: true, opacity: 0.55 }));
    for (const rk of extraRockColliders) {
      const m = new THREE.Mesh(track(new THREE.BoxGeometry(rk.hx * 2, rk.hy * 2, rk.hz * 2)), rkMat);
      m.position.set(rk.x, rk.y, rk.z);
      m.rotation.y = rk.yaw;
      debugGroup.add(m);
    }
    group.add(debugGroup);
  }

  return {
    ...core,
    group,
    startLightMats,
    totalSpectators: 0,
    customColliders: {
      boxRoads: extraRoadColliders,
      wallColliders: extraWallColliders,
      lakeWallColliders: extraLakeWallColliders,
      rockColliders: extraRockColliders,
      buildingColliders: extraBuildingColliders,
    },
    setStartLights(countLit) {
      for (let i = 0; i < startLightMats.length; i += 1) {
        startLightMats[i].emissiveIntensity = i < countLit ? 4.5 : 0.0;
      }
    },
    updateEnvironment(_elapsed, _excitement, cameraPos) {
      updateSectors(cameraPos);
    },
    getCullingStats() {
      return {
        totalCells: HYDERABAD_SECTORS.length,
        visibleCells: activeSectors,
        culledCells: HYDERABAD_SECTORS.length - activeSectors,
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
    setWeatherState({ rainIntensity = 0, lightingMode = 'daylight' } = {}) {
      const wetness = Math.max(0, Math.min(1, rainIntensity));
      const isNight = lightingMode === 'night';
      const isSunset = lightingMode === 'sunset';
      asphaltMat.roughness = 0.72 - wetness * 0.46;
      asphaltMat.envMapIntensity = 0.55 + wetness * 1.2 + (isNight ? 0.3 : 0);
      lampHeadMat.emissiveIntensity = isNight ? 5.6 : isSunset ? 2.8 : 0.35;
      towerGlassMat.emissiveIntensity = isNight ? 1.85 : isSunset ? 0.42 : 0.08;
      residentialMat.emissiveIntensity = isNight ? 0.72 : isSunset ? 0.14 : 0.03;
      runwayBeaconMat.emissiveIntensity = isNight ? 5.2 : isSunset ? 2.2 : 0.55;
      necklaceLampMat.emissiveIntensity = isNight ? 5.0 : isSunset ? 2.2 : 0.45;
      tollRoofMat.emissiveIntensity = isNight ? 1.3 : isSunset ? 0.45 : 0.15;
    },
    setTrackDebugMode(enabled) {
      if (enabled) ensureDebugOverlay();
      debugGroup.visible = Boolean(enabled);
    },
    dispose() {
      terrainGeo?.dispose?.();
      asphaltGeo?.dispose?.();
      shoulderGeo?.dispose?.();
      for (const d of trackedDisposables) d?.dispose?.();
      scene.remove(group);
    },
  };
}
