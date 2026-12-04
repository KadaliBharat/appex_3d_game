import * as THREE from 'three';
import { createTimingBoardTexture } from './pbrTextures.js';
import { seededRand } from './circuitData.js';

function mergeStaticBoxes(geometries) {
  if (!geometries.length) return null;
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geometries) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const idx = new Uint32Array(totalIdx);
  let vOff = 0;
  let iOff = 0;
  for (const g of geometries) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    pos.set(p.array, vOff * 3);
    norm.set(n.array, vOff * 3);
    if (g.index) {
      const gi = g.index.array;
      for (let k = 0; k < gi.length; k += 1) idx[iOff + k] = gi[k] + vOff;
      iOff += gi.length;
    } else {
      for (let k = 0; k < p.count; k += 1) idx[iOff + k] = k + vOff;
      iOff += p.count;
    }
    vOff += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/**
 * Merges multi-part anatomical BufferGeometries (indexed) with baked linear vertex colors and per-vertex masks:
 * `aArmMask` (subtle wave weight) and `aMemberMask` (`x = jacket/cloth tint mask`, `y = skin tone mask`).
 */
function mergePartGeometries(parts) {
  let totalVerts = 0;
  let totalIdx = 0;
  const prepared = parts.map(({ geo, color = 0xe5e7eb, clothMask = 0, skinMask = 0, armMask = 0 }) => {
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const col = color instanceof THREE.Color ? color : new THREE.Color(color);
    const vCount = geo.attributes.position.count;
    const iCount = geo.index ? geo.index.count : vCount;
    totalVerts += vCount;
    totalIdx += iCount;
    return { g: geo, col, clothMask, skinMask, armMask, vCount, iCount };
  });

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const arm = new Float32Array(totalVerts);
  const masks = new Float32Array(totalVerts * 2);
  const idx = new Uint16Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const { g, col, clothMask, skinMask, armMask, vCount } of prepared) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    pos.set(p.array, vOff * 3);
    norm.set(n.array, vOff * 3);
    for (let k = 0; k < vCount; k += 1) {
      const i3 = (vOff + k) * 3;
      const i2 = (vOff + k) * 2;
      colors[i3] = col.r;
      colors[i3 + 1] = col.g;
      colors[i3 + 2] = col.b;
      masks[i2] = clothMask;
      masks[i2 + 1] = skinMask;
    }
    arm.fill(armMask, vOff, vOff + vCount);
    if (g.index) {
      const gi = g.index.array;
      for (let k = 0; k < gi.length; k += 1) idx[iOff + k] = gi[k] + vOff;
      iOff += gi.length;
    } else {
      for (let k = 0; k < vCount; k += 1) idx[iOff + k] = k + vOff;
      iOff += vCount;
    }
    vOff += vCount;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setAttribute('aArmMask', new THREE.BufferAttribute(arm, 1));
  merged.setAttribute('aMemberMask', new THREE.BufferAttribute(masks, 2));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

function addUpperBodyAndHeadParts(parts, { hipY, leanX = 0, hasCap = true, armPose = 'relaxed' }) {
  // Sculpted 5-sided tapered torso jacket (~20 tris)
  const torso = new THREE.CylinderGeometry(0.18, 0.145, 0.48, 5);
  torso.scale(1.22, 1.0, 0.72);
  torso.translate(0, hipY + 0.25, 0);
  if (leanX) torso.rotateX(leanX);
  parts.push({ geo: torso, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.18 });

  // Neck + sculpted ovoid human head (6x4 sphere = 36 tris)
  const neck = new THREE.CylinderGeometry(0.052, 0.072, 0.11, 5, 1, true);
  neck.translate(0, hipY + 0.54, leanX * 0.44);
  parts.push({ geo: neck, color: 0xffffff, skinMask: 1.0, armMask: 0.25 });

  const head = new THREE.SphereGeometry(0.10, 6, 4);
  head.scale(0.88, 1.08, 0.96);
  head.translate(0, hipY + 0.67, leanX * 0.46 + 0.01);
  parts.push({ geo: head, color: 0xffffff, skinMask: 1.0, armMask: 0.32 });

  if (hasCap) {
    const crown = new THREE.SphereGeometry(0.105, 6, 3, 0, Math.PI * 2, 0, Math.PI * 0.52);
    crown.scale(0.92, 0.96, 1.0);
    crown.translate(0, hipY + 0.69, leanX * 0.46);
    parts.push({ geo: crown, color: 0xd1d5db, clothMask: 0.72, armMask: 0.32 });

    const brim = new THREE.BoxGeometry(0.15, 0.018, 0.09);
    brim.rotateX(0.14);
    brim.translate(0, hipY + 0.70, leanX * 0.46 + 0.10);
    parts.push({ geo: brim, color: 0x1e2530, clothMask: 0.25, armMask: 0.32 });
  } else {
    const hair = new THREE.SphereGeometry(0.103, 6, 3, 0, Math.PI * 2, 0, Math.PI * 0.6);
    hair.scale(0.93, 1.02, 1.03);
    hair.rotateX(-0.22);
    hair.translate(0, hipY + 0.69, leanX * 0.46 - 0.014);
    parts.push({ geo: hair, color: 0x221b17, clothMask: 0.0, armMask: 0.32 });
  }

  for (const sgn of [-1, 1]) {
    if (armPose === 'cheering') {
      const upper = new THREE.CylinderGeometry(0.056, 0.048, 0.25, 4, 1, true);
      upper.rotateZ(sgn * 0.85);
      upper.rotateX(-0.45);
      upper.translate(sgn * 0.24, hipY + 0.50, 0.08);
      parts.push({ geo: upper, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.65 });

      const fore = new THREE.CylinderGeometry(0.044, 0.036, 0.24, 4);
      fore.rotateZ(sgn * 0.28);
      fore.rotateX(-0.35);
      fore.translate(sgn * 0.32, hipY + 0.68, 0.15);
      parts.push({ geo: fore, color: 0xffffff, skinMask: 1.0, armMask: 0.92 });
    } else if (armPose === 'lap') {
      const upper = new THREE.CylinderGeometry(0.056, 0.048, 0.24, 4, 1, true);
      upper.rotateX(0.32);
      upper.rotateZ(-sgn * 0.12);
      upper.translate(sgn * 0.21, hipY + 0.34, 0.05);
      parts.push({ geo: upper, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.35 });

      const fore = new THREE.CylinderGeometry(0.044, 0.035, 0.22, 4);
      fore.rotateX(1.22);
      fore.rotateY(-sgn * 0.24);
      fore.translate(sgn * 0.16, hipY + 0.19, 0.20);
      parts.push({ geo: fore, color: 0xffffff, skinMask: 1.0, armMask: 0.42 });
    } else {
      const upper = new THREE.CylinderGeometry(0.056, 0.048, 0.26, 4, 1, true);
      upper.rotateZ(-sgn * 0.08);
      upper.translate(sgn * 0.22, hipY + 0.32, 0.01);
      parts.push({ geo: upper, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.32 });

      const fore = new THREE.CylinderGeometry(0.044, 0.034, 0.23, 4);
      fore.rotateX(0.18);
      fore.translate(sgn * 0.23, hipY + 0.12, 0.04);
      parts.push({ geo: fore, color: 0xffffff, skinMask: 1.0, armMask: 0.45 });
    }
  }
}

function createSeatedSpectatorGeo() {
  const parts = [];
  for (const sgn of [-1, 1]) {
    const thigh = new THREE.CylinderGeometry(0.080, 0.070, 0.36, 4, 1, true);
    thigh.rotateX(Math.PI * 0.5);
    thigh.translate(sgn * 0.105, 0.16, 0.18);
    parts.push({ geo: thigh, color: 0x1e2a3a, clothMask: 0.18 });

    const calf = new THREE.CylinderGeometry(0.068, 0.052, 0.38, 4, 1, true);
    calf.translate(sgn * 0.105, -0.02, 0.34);
    parts.push({ geo: calf, color: 0x1e2a3a, clothMask: 0.18 });

    const shoe = new THREE.BoxGeometry(0.095, 0.065, 0.19);
    shoe.translate(sgn * 0.105, -0.22, 0.38);
    parts.push({ geo: shoe, color: 0x14171d, clothMask: 0.0 });
  }
  addUpperBodyAndHeadParts(parts, { hipY: 0.17, leanX: 0.06, hasCap: true, armPose: 'lap' });
  return mergePartGeometries(parts);
}

function createStandingWatchingGeo() {
  const parts = [];
  for (const sgn of [-1, 1]) {
    const leg = new THREE.CylinderGeometry(0.086, 0.060, 0.78, 4, 1, true);
    leg.translate(sgn * 0.105, 0.40, 0);
    parts.push({ geo: leg, color: 0x1f2b3b, clothMask: 0.16 });

    const shoe = new THREE.BoxGeometry(0.098, 0.068, 0.20);
    shoe.translate(sgn * 0.105, 0.034, 0.04);
    parts.push({ geo: shoe, color: 0x14171d, clothMask: 0.0 });
  }
  addUpperBodyAndHeadParts(parts, { hipY: 0.76, leanX: 0.04, hasCap: false, armPose: 'relaxed' });
  return mergePartGeometries(parts);
}

function createStandingSpectatorGeo() {
  const parts = [];
  for (const sgn of [-1, 1]) {
    const leg = new THREE.CylinderGeometry(0.086, 0.060, 0.78, 4, 1, true);
    leg.translate(sgn * 0.105, 0.40, 0);
    parts.push({ geo: leg, color: 0x262932, clothMask: 0.16 });

    const shoe = new THREE.BoxGeometry(0.098, 0.068, 0.20);
    shoe.translate(sgn * 0.105, 0.034, 0.04);
    parts.push({ geo: shoe, color: 0x14171d, clothMask: 0.0 });
  }
  addUpperBodyAndHeadParts(parts, { hipY: 0.76, leanX: 0.02, hasCap: true, armPose: 'cheering' });
  return mergePartGeometries(parts);
}

/**
 * GPU-animated multi-part crowd shader preserving natural skin tones, dark trousers, hair/caps,
 * and tailored team/spectator apparel while keeping natural breathing/applause motion.
 */
function createAnimatedCrowdMaterial(uniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.02,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCrowdTime = uniforms.uCrowdTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute float aArmMask;
         attribute vec2 aMemberMask;
         attribute vec4 aCrowdParam;
         uniform float uCrowdTime;`
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
         vec3 basePart = vec3(1.0);
         #ifdef USE_COLOR
           basePart = color.rgb;
         #endif
         vec3 jacketTint = vec3(0.22, 0.26, 0.32);
         #ifdef USE_INSTANCING_COLOR
           jacketTint = instanceColor.rgb;
         #endif
         vec3 skinFair = vec3(0.74, 0.50, 0.38);
         vec3 skinTan  = vec3(0.52, 0.32, 0.21);
         vec3 skinDeep = vec3(0.24, 0.14, 0.09);
         float st = clamp(aCrowdParam.w, 0.0, 1.0);
         vec3 skinCol = st < 0.5 ? mix(skinFair, skinTan, st * 2.0) : mix(skinTan, skinDeep, (st - 0.5) * 2.0);
         vec3 clothCol = basePart * jacketTint;
         vec3 nonCloth = mix(basePart, skinCol, aMemberMask.y);
         #if defined( USE_COLOR_ALPHA )
           vColor.rgb = mix(nonCloth, clothCol, aMemberMask.x);
         #elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
           vColor.rgb = mix(nonCloth, clothCol, aMemberMask.x);
         #endif`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float wave = uCrowdTime * aCrowdParam.y + aCrowdParam.x;
         float bounce = max(0.0, sin(wave)) * aCrowdParam.z;
         float sway = sin(wave * 0.6) * 0.022;
         float armClap = sin(wave * 1.9) * 0.055 * aArmMask;
         transformed.y += bounce * (0.015 + 0.045 * aArmMask);
         transformed.x += (sway + armClap * sign(transformed.x + 0.001));
         transformed.z += cos(wave * 0.9) * 0.015 * aArmMask;`
      );
  };
  mat.customProgramCacheKey = () => 'apex_realistic_crowd_v2';
  return mat;
}

/**
 * Animated fluttering spectator flag material driven by `uCrowdTime`.
 */
function createAnimatedFlagMaterial(uniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.62,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCrowdTime = uniforms.uCrowdTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         attribute vec4 aFlagParam;
         uniform float uCrowdTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float edgeMask = clamp(uv.x, 0.0, 1.0);
         float fWave = sin(uCrowdTime * aFlagParam.y + aFlagParam.x + uv.x * 5.2);
         transformed.z += fWave * 0.18 * edgeMask;
         transformed.y += cos(uCrowdTime * aFlagParam.y * 0.8 + aFlagParam.x) * 0.08 * edgeMask;`
      );
  };
  mat.customProgramCacheKey = () => 'apex_crowd_flag_v1';
  return mat;
}

/**
 * Generates seating & standing spectator placements across a grandstand and records
 * them cleanly into unified global seated/cheering/flag arrays for batched GPU instancing.
 */
function buildGrandstandArchitecture(
  parent,
  {
    x,
    y = 0,
    z,
    rotY = 0,
    width = 96,
    tiers = 11,
    hasRoof = true,
    hasJumbotron = false,
    hasCables = false,
    crowdCollectors,
    ledTex,
  }
) {
  const stand = new THREE.Group();
  stand.position.set(x, y, z);
  stand.rotation.y = rotY;

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x3b4454, roughness: 0.86 });
  const concDeckMat = new THREE.MeshStandardMaterial({ color: 0x4b5566, roughness: 0.78 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.72 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.48 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4, metalness: 0.65 });
  const seatBaseMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.58 });
  const stairMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.8 });

  const tierDepth = 1.65;
  const tierRise = 0.86;
  const frontSetback = 1.6;

  // Front podium concrete wall + safety rail overlooking track
  const podiumWall = new THREE.Mesh(
    new THREE.BoxGeometry(width + 2, 1.8, 0.8),
    concreteMat
  );
  podiumWall.position.set(0, 0.9, frontSetback - 0.5);
  podiumWall.castShadow = true;
  podiumWall.receiveShadow = true;
  stand.add(podiumWall);

  // Access Stairways dividing grandstand into realistic spectator seating blocks (3–5 bays)
  const aisleCount = Math.max(3, Math.floor(width / 22));
  const aisleWidth = 1.85;
  const aislePositions = [];
  for (let a = 0; a < aisleCount; a += 1) {
    const ax = -width * 0.42 + (a / Math.max(1, aisleCount - 1)) * width * 0.84;
    aislePositions.push(ax);
  }

  // Concrete stepped risers & seat benches
  const seatBenches = new THREE.InstancedMesh(
    new THREE.BoxGeometry(width - 1.5, 0.14, 0.56),
    seatBaseMat,
    tiers
  );
  const dummy = new THREE.Object3D();

  const concreteGeos = [];
  const steelGeos = [];
  const stairGeos = [];
  const railGeos = [];
  const corridorGeos = [];

  for (let t = 0; t < tiers; t += 1) {
    const rz = frontSetback - 1.2 - t * tierDepth;
    const ry = 1.6 + t * tierRise;
    const stepGeo = new THREE.BoxGeometry(width, tierRise + 0.45, tierDepth + 0.12);
    stepGeo.translate(0, ry - 0.45, rz);
    concreteGeos.push(stepGeo);

    dummy.position.set(0, ry + 0.08, rz + 0.12);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    seatBenches.setMatrixAt(t, dummy.matrix);
  }
  seatBenches.instanceMatrix.needsUpdate = true;
  stand.add(seatBenches);

  // Diagonal stepped stair ramps & side wall fascias
  const totalDepth = tiers * tierDepth;
  const totalHeight = 1.6 + tiers * tierRise;
  const diagLen = Math.hypot(totalDepth, totalHeight - 1.6);
  const diagPitch = Math.atan2(totalHeight - 1.6, totalDepth);

  for (const ax of aislePositions) {
    const sg = new THREE.BoxGeometry(aisleWidth, 0.16, diagLen);
    sg.rotateX(-diagPitch);
    sg.translate(ax, 1.65 + (totalHeight - 1.6) * 0.5, frontSetback - 1.2 - totalDepth * 0.5);
    stairGeos.push(sg);

    const hg = new THREE.BoxGeometry(0.08, 0.65, diagLen);
    hg.rotateX(-diagPitch);
    hg.translate(ax, 2.25 + (totalHeight - 1.6) * 0.5, frontSetback - 1.2 - totalDepth * 0.5);
    railGeos.push(hg);
  }

  // Rear structural facade wall & VIP hospitality box gallery behind top tier
  const rearZ = frontSetback - 1.5 - totalDepth;
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(width + 2, totalHeight + 3.2, 1.4), concDeckMat);
  backWall.position.set(0, (totalHeight + 3.2) * 0.5, rearZ - 0.6);
  backWall.receiveShadow = true;
  stand.add(backWall);

  // Entrance Vomitories / Access Corridors mid-tier
  const corridorDark = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.9 });
  for (const ax of aislePositions) {
    const vg = new THREE.BoxGeometry(2.6, 2.2, 1.5);
    vg.translate(ax, 1.8 + Math.floor(tiers * 0.35) * tierRise, frontSetback - 1.2 - Math.floor(tiers * 0.35) * tierDepth - 0.4);
    corridorGeos.push(vg);
  }

  // Side stair containment walls
  for (const sgn of [-1, 1]) {
    const swg = new THREE.BoxGeometry(0.75, totalHeight * 0.95, totalDepth + 2.5);
    swg.translate(sgn * (width * 0.5 + 0.35), totalHeight * 0.48, frontSetback - 1.0 - totalDepth * 0.5);
    concreteGeos.push(swg);
  }

  // Cantilevered Steel Roof Canopy + Tension Truss Cables + Stadium Floodlight Pods
  if (hasRoof) {
    const roofY = totalHeight + 4.8;
    const roofDepth = totalDepth + 7.5;
    const roofCenterZ = frontSetback + 1.4 - roofDepth * 0.5;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(width + 5, 0.55, roofDepth), roofMat);
    canopy.position.set(0, roofY, roofCenterZ);
    canopy.rotation.x = 0.085;
    stand.add(canopy);

    // Underside exposed steel truss ribs & edge floodlight housings
    const bayCount = Math.max(4, Math.floor(width / 14));
    for (let b = 0; b <= bayCount; b += 1) {
      const bx = -width * 0.48 + (b / bayCount) * width * 0.96;
      const rcg = new THREE.BoxGeometry(0.7, roofY + 1.2, 0.9);
      rcg.translate(bx, (roofY + 1.2) * 0.5, rearZ - 0.8);
      steelGeos.push(rcg);

      const tbg = new THREE.BoxGeometry(0.45, 0.72, roofDepth - 0.5);
      tbg.rotateX(0.085);
      tbg.translate(bx, roofY - 0.52, roofCenterZ);
      steelGeos.push(tbg);

      if (hasCables) {
        const pg = new THREE.BoxGeometry(0.65, 5.2, 0.65);
        pg.translate(bx, roofY + 2.6, rearZ - 0.8);
        steelGeos.push(pg);

        const cableLen = Math.hypot(roofDepth * 0.72, 4.4);
        const cg = new THREE.CylinderGeometry(0.05, 0.05, cableLen, 5);
        cg.rotateX(Math.PI * 0.5 + Math.atan2(4.4, roofDepth * 0.72));
        cg.translate(bx, roofY + 1.7, roofCenterZ - roofDepth * 0.14);
        railGeos.push(cg);
      }
    }

    const podGeos = [];
    const lightPodMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff3db,
      emissiveIntensity: 1.85,
      roughness: 0.2,
    });
    const frontRoofLipZ = roofCenterZ + roofDepth * 0.46;
    for (let b = 0; b < bayCount; b += 1) {
      const bx = -width * 0.44 + ((b + 0.5) / bayCount) * width * 0.92;
      const podG = new THREE.BoxGeometry(4.2, 0.42, 0.45);
      podG.rotateX(0.35);
      podG.translate(bx, roofY + 0.3, frontRoofLipZ);
      podGeos.push(podG);
    }
    const mergedPods = mergeStaticBoxes(podGeos);
    if (mergedPods) stand.add(new THREE.Mesh(mergedPods, lightPodMat));
  }

  const mergedConcrete = mergeStaticBoxes(concreteGeos);
  if (mergedConcrete) {
    const cm = new THREE.Mesh(mergedConcrete, concreteMat);
    cm.receiveShadow = true;
    stand.add(cm);
  }
  const mergedSteel = mergeStaticBoxes(steelGeos);
  if (mergedSteel) stand.add(new THREE.Mesh(mergedSteel, steelMat));
  const mergedStairs = mergeStaticBoxes(stairGeos);
  if (mergedStairs) stand.add(new THREE.Mesh(mergedStairs, stairMat));
  const mergedRails = mergeStaticBoxes(railGeos);
  if (mergedRails) stand.add(new THREE.Mesh(mergedRails, railMat));
  const mergedCorridors = mergeStaticBoxes(corridorGeos);
  if (mergedCorridors) stand.add(new THREE.Mesh(mergedCorridors, corridorDark));

  // Optional overhead Jumbotron / Live Timing LED Displays mounted above or beside stands
  if (hasJumbotron && ledTex) {
    const ledFrame = new THREE.Mesh(new THREE.BoxGeometry(16.5, 8.8, 0.8), steelMat);
    ledFrame.position.set(0, totalHeight + (hasRoof ? 8.2 : 5.4), rearZ + 1.2);
    stand.add(ledFrame);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(15.2, 7.6),
      new THREE.MeshStandardMaterial({
        map: ledTex,
        emissiveMap: ledTex,
        emissive: 0xffffff,
        emissiveIntensity: 0.65,
        roughness: 0.35,
      })
    );
    screen.position.set(0, totalHeight + (hasRoof ? 8.2 : 5.4), rearZ + 1.64);
    stand.add(screen);
  }

  parent.add(stand);

  // Transform spectator positions inside Stand local coordinates -> World space for unified GPU instancing
  stand.updateMatrixWorld(true);
  const localMat = stand.matrixWorld;
  const worldPos = new THREE.Vector3();
  const worldQuat = new THREE.Quaternion();
  stand.getWorldQuaternion(worldQuat);

  const spacingX = 0.96;
  const cols = Math.floor((width - 2.4) / spacingX);

  for (let t = 0; t < tiers; t += 1) {
    const rz = frontSetback - 1.15 - t * tierDepth + 0.14;
    const ry = 1.62 + t * tierRise;
    for (let c = 0; c < cols; c += 1) {
      const sx = -width * 0.48 + 0.9 + c * spacingX;
      // Leave clean clear stairways down the aisles
      if (aislePositions.some((ax) => Math.abs(sx - ax) < aisleWidth * 0.56)) continue;

      // Occasional empty seat gap (12%) so crowd density looks realistic rather than brick-solid
      const r = seededRand(c * 131 + t * 97 + Math.round(x + z), 19);
      if (r < 0.12) continue;

      const jitterX = (seededRand(c, t + 7) - 0.5) * 0.14;
      const jitterZ = (seededRand(c, t + 13) - 0.5) * 0.1;
      localPosToWorld(localMat, sx + jitterX, ry, rz + jitterZ, worldPos);

      // Occasional cheering fans (~6%) + standing (~18%) + seated members (~76%) for authentic grandstand realism
      const isCheering = r > 0.935;
      const isStanding = r > 0.76 || t === 0;
      const scale = 0.92 + seededRand(c + t, 37) * 0.18;
      const yawJitter = (seededRand(c * 3, t + 41) - 0.5) * 0.28;

      const bucket = isCheering
        ? crowdCollectors.cheering
        : isStanding
          ? crowdCollectors.watching
          : crowdCollectors.seated;
      bucket.push({
        pos: worldPos.clone(),
        quat: worldQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawJitter)),
        scale,
        seed: c * 37 + t * 19 + Math.round(Math.abs(x + z)),
      });

      // Sparse authentic team banners in upper stands only
      if (isStanding && t >= 2 && seededRand(c * 17, t + 53) > 0.985) {
        crowdCollectors.flags.push({
          pos: worldPos.clone().add(new THREE.Vector3(0, 1.55 * scale, 0)),
          quat: worldQuat.clone(),
          seed: c * 59 + t * 23,
        });
      }
    }
  }
}

function localPosToWorld(mat, lx, ly, lz, out) {
  out.set(lx, ly, lz).applyMatrix4(mat);
}

/**
 * Generates comprehensive Motorsport Stadium Architecture, Multi-Bay Pit Building, VIP Suites,
 * Race Control Tower, Paddock Fleet, Twin Foro Sol Stadium Bowl, and 6,000+ GPU-animated Spectators.
 */
export function buildStadiumAndCrowds(group, samples, preset, pbr, sponsorTextures) {
  const ledTex = createTimingBoardTexture(512, 256);
  const crowdUniforms = { uCrowdTime: { value: 0 } };
  const crowdCollectors = { seated: [], watching: [], cheering: [], flags: [] };

  // -------------------------------------------------------------------------
  // 1. Paddock Apron, Concrete Pit Wall, 8-Bay Pit Complex, VIP Deck & Tower
  // -------------------------------------------------------------------------
  const apronGeo = new THREE.PlaneGeometry(212, 54);
  apronGeo.rotateX(-Math.PI / 2);
  const apron = new THREE.Mesh(
    apronGeo,
    new THREE.MeshStandardMaterial({
      map: pbr?.asphalt?.map || null,
      color: 0x545b66,
      roughness: 0.85,
    })
  );
  apron.position.set(2, 0.018, 144);
  apron.receiveShadow = true;
  group.add(apron);

  const concreteMat = new THREE.MeshStandardMaterial({
    map: pbr?.concrete?.map || null,
    normalMap: pbr?.concrete?.normalMap || null,
    color: 0xcbd5e1,
    roughness: 0.74,
  });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x222c3d, roughness: 0.44, metalness: 0.62 });
  const whiteTrim = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 });
  const redAccent = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42 });
  const bayDark = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.78 });
  const vipGlass = new THREE.MeshPhysicalMaterial({
    color: 0x0d2137,
    roughness: 0.08,
    metalness: 0.25,
    clearcoat: 1.0,
    envMapIntensity: 1.6,
  });

  // Main Pit Concrete Dividing Wall along Z = 119.2 (separating Pit Straight & Pit Lane)
  const pitWall = new THREE.Mesh(new THREE.BoxGeometry(162, 1.18, 0.82), concreteMat);
  pitWall.position.set(4, 0.59, 119.2);
  pitWall.castShadow = true;
  pitWall.receiveShadow = true;
  group.add(pitWall);

  // Team Pit Wall Timing Stands along Z = 120.2
  for (let p = 0; p < 6; p += 1) {
    const px = -46 + p * 22;
    const standPod = new THREE.Mesh(new THREE.BoxGeometry(8.5, 2.2, 1.8), darkMetal);
    standPod.position.set(px, 1.1, 120.4);
    standPod.castShadow = true;
    group.add(standPod);
    const roofPod = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.24, 2.4), whiteTrim);
    roofPod.position.set(px, 2.6, 120.2);
    group.add(roofPod);
  }

  // 8-Bay Multi-Story Pit Garages + Upper VIP Hospitality Suite Terrace
  const pitBuilding = new THREE.Group();
  pitBuilding.position.set(4, 0, 144);

  const lowerShell = new THREE.Mesh(new THREE.BoxGeometry(148, 5.4, 15.5), darkMetal);
  lowerShell.position.set(0, 2.7, 0);
  lowerShell.castShadow = true;
  lowerShell.receiveShadow = true;
  pitBuilding.add(lowerShell);

  for (let b = 0; b < 8; b += 1) {
    const bx = -62 + b * 17.6;
    const door = new THREE.Mesh(new THREE.BoxGeometry(12.4, 3.8, 0.45), bayDark);
    door.position.set(bx, 1.9, -7.8);
    pitBuilding.add(door);

    const doorLight = new THREE.Mesh(
      new THREE.BoxGeometry(12.0, 0.25, 0.5),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xfff5dc, emissiveIntensity: 1.4 })
    );
    doorLight.position.set(bx, 4.15, -7.85);
    pitBuilding.add(doorLight);
  }

  // Upper 2nd-floor VIP Lounge Glass Gallery & Balconies
  const vipFloor = new THREE.Mesh(new THREE.BoxGeometry(152, 0.55, 19.5), whiteTrim);
  vipFloor.position.set(0, 5.6, -1.5);
  vipFloor.castShadow = true;
  pitBuilding.add(vipFloor);

  const vipLounge = new THREE.Mesh(new THREE.BoxGeometry(142, 3.8, 13.5), vipGlass);
  vipLounge.position.set(0, 7.8, 0.5);
  pitBuilding.add(vipLounge);

  const vipRoof = new THREE.Mesh(new THREE.BoxGeometry(156, 0.72, 22), whiteTrim);
  vipRoof.position.set(0, 10.1, -2.0);
  vipRoof.castShadow = true;
  pitBuilding.add(vipRoof);

  const redFascia = new THREE.Mesh(new THREE.BoxGeometry(156, 0.42, 0.35), redAccent);
  redFascia.position.set(0, 10.22, -13.0);
  pitBuilding.add(redFascia);
  group.add(pitBuilding);

  // Add VIP terrace spectators overlooking pit lane from balcony deck (Y=5.9, Z=133.5)
  for (let v = 0; v < 85; v += 1) {
    const vx = -68 + v * 1.7 + (seededRand(v, 3) - 0.5) * 0.4;
    const isCheer = seededRand(v, 11) > 0.76;
    const targetList = isCheer ? crowdCollectors.cheering : crowdCollectors.watching;
    targetList.push({
      // For VIP balcony row overlooking +Z track vs -Z pit
      pos: new THREE.Vector3(vx, 5.88, 133.5 + (seededRand(v, 5) - 0.5) * 0.5),
      quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
      scale: 0.94 + seededRand(v, 9) * 0.14,
      seed: v * 13,
    });
  }

  // Multi-Story Race Control & Media Center Tower beside Pit Entry
  const rcTower = new THREE.Group();
  rcTower.position.set(-84, 0, 146);
  const rcPodium = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 11), darkMetal);
  rcPodium.position.set(0, 7.5, 0);
  rcPodium.castShadow = true;
  rcTower.add(rcPodium);

  const rcDeck = new THREE.Mesh(new THREE.BoxGeometry(18, 4.6, 14), vipGlass);
  rcDeck.position.set(0, 17.2, -0.8);
  rcTower.add(rcDeck);

  const rcCap = new THREE.Mesh(new THREE.BoxGeometry(19.5, 0.65, 15.5), whiteTrim);
  rcCap.position.set(0, 19.8, -0.8);
  rcTower.add(rcCap);

  const rcRadar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.35, 6.2, 8), whiteTrim);
  rcRadar.position.set(0, 23.0, 0);
  rcTower.add(rcRadar);
  group.add(rcTower);

  // Tall Illuminated Timing Totem at Start/Finish (X=54, Z=122.5)
  if (ledTex) {
    const totem = new THREE.Mesh(new THREE.BoxGeometry(0.85, 14.5, 4.4), darkMetal);
    totem.position.set(54, 7.25, 123.5);
    totem.castShadow = true;
    group.add(totem);

    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(4.1, 7.6),
      new THREE.MeshStandardMaterial({
        map: ledTex,
        emissiveMap: ledTex,
        emissive: 0xffffff,
        emissiveIntensity: 0.72,
      })
    );
    screenMesh.position.set(53.52, 9.6, 123.5);
    screenMesh.rotation.y = -Math.PI / 2;
    group.add(screenMesh);
  }

  // Parked Paddock Team Transporters & Support Vehicles behind Pit Building (Z=158)
  const truckBodyGeo = new THREE.BoxGeometry(12.5, 3.6, 2.5);
  const cabGeo = new THREE.BoxGeometry(2.8, 2.8, 2.4);
  const truckColors = [0xdc2626, 0x1d4ed8, 0x16a34a, 0x94a3b8, 0xf8fafc, 0x0f172a];
  const trailerInst = new THREE.InstancedMesh(
    truckBodyGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42 }),
    6
  );
  const cabInst = new THREE.InstancedMesh(cabGeo, whiteTrim, 6);
  const dObj = new THREE.Object3D();
  for (let i = 0; i < 6; i += 1) {
    const tx = -54 + i * 22;
    dObj.position.set(tx, 1.85, 160);
    dObj.rotation.set(0, 0.08 * (i % 2 === 0 ? 1 : -1), 0);
    dObj.updateMatrix();
    trailerInst.setMatrixAt(i, dObj.matrix);
    trailerInst.setColorAt(i, new THREE.Color(truckColors[i]));

    dObj.position.set(tx - 7.8, 1.45, 160);
    dObj.updateMatrix();
    cabInst.setMatrixAt(i, dObj.matrix);
  }
  trailerInst.instanceMatrix.needsUpdate = true;
  if (trailerInst.instanceColor) trailerInst.instanceColor.needsUpdate = true;
  cabInst.instanceMatrix.needsUpdate = true;
  trailerInst.castShadow = true;
  group.add(trailerInst, cabInst);

  // -------------------------------------------------------------------------
  // 2. Covered Mega Grandstands & Twin Stadium Bowl Complex
  // -------------------------------------------------------------------------
  // Main Straight North Covered Mega Grandstand overlooking Start/Finish (front faces +Z track)
  buildGrandstandArchitecture(group, {
    x: -6,
    y: 0,
    z: 78,
    rotY: 0,
    width: 122,
    tiers: 11,
    hasRoof: true,
    hasJumbotron: true,
    hasCables: true,
    crowdCollectors,
    ledTex,
  });

  if (preset.hasStadiumBowl) {
    // Foro Sol Stadium Bowl East Covered Wing (inside infield overlooking Stadium Chicane -X)
    buildGrandstandArchitecture(group, {
      x: -102,
      y: 0.2,
      z: 36,
      rotY: -Math.PI * 0.5,
      width: 78,
      tiers: 13,
      hasRoof: true,
      hasJumbotron: true,
      hasCables: true,
      crowdCollectors,
      ledTex,
    });

    // Foro Sol Stadium Bowl West Covered Wing (outer perimeter facing East +X across Stadium Chicane)
    buildGrandstandArchitecture(group, {
      x: -234,
      y: 0.4,
      z: 42,
      rotY: Math.PI * 0.5,
      width: 82,
      tiers: 13,
      hasRoof: true,
      hasJumbotron: true,
      hasCables: true,
      crowdCollectors,
      ledTex,
    });

    // Turn 1 / Turn 2 Hilltop Crest Bleacher Stand (overlooking climbing sweeping section)
    buildGrandstandArchitecture(group, {
      x: 256,
      y: 4.8,
      z: 26,
      rotY: -Math.PI * 0.46,
      width: 68,
      tiers: 8,
      hasRoof: true,
      hasJumbotron: false,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });

    // Turn 5 Hairpin Hillside Grandstand (Portimao style sweeping ridge stand)
    buildGrandstandArchitecture(group, {
      x: 162,
      y: 3.4,
      z: -230,
      rotY: 0.16,
      width: 74,
      tiers: 9,
      hasRoof: true,
      hasJumbotron: true,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });

    // Turn 8 Alpine Amphitheater Natural Hillside Spectator Bank (matching Reference 4)
    buildGrandstandArchitecture(group, {
      x: -222,
      y: 6.2,
      z: -194,
      rotY: Math.PI * 0.24,
      width: 64,
      tiers: 7,
      hasRoof: false,
      hasJumbotron: false,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });
  } else {
    // Enhanced Turn 1 & Hairpin Grandstands for Alpine / Tunnel / Canyon circuits
    buildGrandstandArchitecture(group, {
      x: 196,
      y: 1.5,
      z: 48,
      rotY: -Math.PI * 0.42,
      width: 64,
      tiers: 8,
      hasRoof: true,
      hasJumbotron: true,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });
    buildGrandstandArchitecture(group, {
      x: -112,
      y: 2.2,
      z: -206,
      rotY: 0.12,
      width: 58,
      tiers: 7,
      hasRoof: false,
      hasJumbotron: false,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });
  }

  // -------------------------------------------------------------------------
  // 3. Sponsor Boards cleanly outside perimeter barrier alignment (never straddling tight S-bend peninsulas)
  // -------------------------------------------------------------------------
  const boardGeo = new THREE.BoxGeometry(14, 2.8, 0.4);
  const boardSampleFracs = [0.02, 0.14, 0.34, 0.46, 0.62];
  boardSampleFracs.forEach((frac, idx) => {
    const sIdx = Math.floor(frac * samples.length) % samples.length;
    const s = samples[sIdx];
    const side = idx % 2 === 0 ? 1 : -1;
    const hw = s.getBarrierHalfWidth(side) + 3.6;
    const bx = s.point.x + s.right.x * side * hw;
    const bz = s.point.z + s.right.z * side * hw;
    // Verify position does not overlap any neighboring hairpin/chicane leg
    let minOtherSq = Infinity;
    for (let k = 0; k < samples.length; k += 2) {
      const d2 = (bx - samples[k].point.x) ** 2 + (bz - samples[k].point.z) ** 2;
      if (d2 < minOtherSq) minOtherSq = d2;
    }
    if (minOtherSq < (hw - 2.0) ** 2) return;
    const tex = sponsorTextures[idx % sponsorTextures.length];
    const mesh = new THREE.Mesh(boardGeo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.46 }));
    mesh.position.set(bx, s.point.y + 2.2, bz);
    mesh.rotation.y = Math.atan2(s.flatTangent.x, s.flatTangent.z);
    group.add(mesh);
  });

  // -------------------------------------------------------------------------
  // 4. Batched GPU-Instanced Animated Crowd Meshes (~6,000+ Spectators!)
  // -------------------------------------------------------------------------
  // Authentic muted motorsport spectator & paddock apparel palette (no arcade rainbow blocks)
  const shirtPalette = [
    new THREE.Color(0x282d36), // Charcoal Hoodie
    new THREE.Color(0x1d2d44), // Motorsport Navy Jacket
    new THREE.Color(0x88242b), // Scuderia Matte Burgundy
    new THREE.Color(0x3a4a3a), // Racing Olive / Paddock Green
    new THREE.Color(0xd2cfc7), // Stone / Off-White Tee
    new THREE.Color(0x525b68), // Heather Graphite
    new THREE.Color(0x2b4b6f), // Alpine Slate Blue
    new THREE.Color(0x8a452d), // Terracotta Jacket
    new THREE.Color(0x1a1e24), // Obsidian Black
    new THREE.Color(0x4a3b31), // Espresso Leather Jacket
  ];

  const crowdMat = createAnimatedCrowdMaterial(crowdUniforms);
  const instancedCrowdMeshes = [];

  function buildSpatialCrowdBatches(geo, items) {
    if (!items.length) return;
    const zones = new Map();
    for (const it of items) {
      const key = `${Math.round(it.pos.x / 150)},${Math.round(it.pos.z / 150)}`;
      let list = zones.get(key);
      if (!list) {
        list = [];
        zones.set(key, list);
      }
      list.push(it);
    }
    const dummyObj = new THREE.Object3D();
    for (const zItems of zones.values()) {
      const count = zItems.length;
      const params = new Float32Array(count * 4);
      const instGeo = geo.clone();
      const mesh = new THREE.InstancedMesh(instGeo, crowdMat, count);

      for (let i = 0; i < count; i += 1) {
        const it = zItems[i];
        dummyObj.position.copy(it.pos);
        dummyObj.quaternion.copy(it.quat);
        dummyObj.scale.setScalar(it.scale);
        dummyObj.updateMatrix();
        mesh.setMatrixAt(i, dummyObj.matrix);
        mesh.setColorAt(i, shirtPalette[Math.floor(seededRand(it.seed, 91) * shirtPalette.length)]);

        params[i * 4] = seededRand(it.seed, 101) * Math.PI * 2;
        params[i * 4 + 1] = 1.6 + seededRand(it.seed, 103) * 2.2;
        params[i * 4 + 2] = 0.25 + seededRand(it.seed, 107) * 0.75;
        params[i * 4 + 3] = seededRand(it.seed, 113);
      }

      instGeo.setAttribute('aCrowdParam', new THREE.InstancedBufferAttribute(params, 4));
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.frustumCulled = true;
      group.add(mesh);
      instancedCrowdMeshes.push({ mesh, maxCount: count });
    }
    geo.dispose();
  }

  buildSpatialCrowdBatches(createSeatedSpectatorGeo(), crowdCollectors.seated);
  buildSpatialCrowdBatches(createStandingWatchingGeo(), crowdCollectors.watching);
  buildSpatialCrowdBatches(createStandingSpectatorGeo(), crowdCollectors.cheering);

  // Fluttering Spectator Team Flags
  if (crowdCollectors.flags.length > 0) {
    const fCount = crowdCollectors.flags.length;
    const flagGeo = new THREE.PlaneGeometry(1.15, 0.72, 6, 1);
    flagGeo.translate(0.58, 0.36, 0);
    const flagParams = new Float32Array(fCount * 4);
    const flagMat = createAnimatedFlagMaterial(crowdUniforms);
    const flagInst = new THREE.InstancedMesh(flagGeo, flagMat, fCount);
    const dummyObj = new THREE.Object3D();

    crowdCollectors.flags.forEach((fl, i) => {
      dummyObj.position.copy(fl.pos);
      dummyObj.quaternion.copy(fl.quat);
      dummyObj.scale.setScalar(1.0);
      dummyObj.updateMatrix();
      flagInst.setMatrixAt(i, dummyObj.matrix);
      flagInst.setColorAt(i, shirtPalette[i % shirtPalette.length]);
      flagParams[i * 4] = seededRand(fl.seed, 201) * Math.PI * 2;
      flagParams[i * 4 + 1] = 3.8 + seededRand(fl.seed, 203) * 2.6;
      flagParams[i * 4 + 2] = 1.0;
      flagParams[i * 4 + 3] = 1.0;
    });
    flagGeo.setAttribute('aFlagParam', new THREE.InstancedBufferAttribute(flagParams, 4));
    flagInst.instanceMatrix.needsUpdate = true;
    if (flagInst.instanceColor) flagInst.instanceColor.needsUpdate = true;
    flagInst.frustumCulled = false;
    group.add(flagInst);
    instancedCrowdMeshes.push({ mesh: flagInst, maxCount: fCount });
  }

  const totalSpectators =
    crowdCollectors.seated.length + crowdCollectors.watching.length + crowdCollectors.cheering.length;

  return {
    totalSpectators,
    totalFlags: crowdCollectors.flags.length,
    update(elapsedSeconds, crowdExcitement = 1.0) {
      crowdUniforms.uCrowdTime.value = elapsedSeconds * (0.95 + Math.min(0.65, crowdExcitement * 0.35));
    },
    setQuality(level) {
      const ratio = level === 'low' ? 0.32 : level === 'medium' ? 0.65 : 1.0;
      for (const entry of instancedCrowdMeshes) {
        entry.mesh.count = Math.max(1, Math.floor(entry.maxCount * ratio));
      }
    },
  };
}
