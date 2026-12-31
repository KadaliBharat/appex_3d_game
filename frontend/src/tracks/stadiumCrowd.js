import * as THREE from 'three';
import { createTimingBoardTexture, createSponsorBannerTexture } from './pbrTextures.js';
import { seededRand } from './circuitData.js';
import { getLoadedStadiumAsset } from './forestEnvironment.js';
import { SHARED_GFX_UNIFORMS } from '../core/engine.js';

function emitStadiumInstancedAsset(group, asset, matrices, castShadow = false) {
  if (!asset || !asset.parts?.length || !matrices?.length) return [];
  const created = [];
  for (const part of asset.parts) {
    const inst = new THREE.InstancedMesh(part.geo, part.mat, matrices.length);
    for (let i = 0; i < matrices.length; i += 1) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.frustumCulled = true;
    inst.receiveShadow = true;
    inst.castShadow = Boolean(castShadow && part.castShadow);
    group.add(inst);
    created.push(inst);
  }
  return created;
}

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
  // Sculpted 4-sided tapered torso jacket
  const torso = new THREE.CylinderGeometry(0.18, 0.145, 0.48, 4);
  torso.scale(1.22, 1.0, 0.72);
  torso.translate(0, hipY + 0.25, 0);
  if (leanX) torso.rotateX(leanX);
  parts.push({ geo: torso, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.18 });

  // Neck + sculpted ovoid human head
  const neck = new THREE.CylinderGeometry(0.052, 0.072, 0.11, 4, 1, true);
  neck.translate(0, hipY + 0.54, leanX * 0.44);
  parts.push({ geo: neck, color: 0xffffff, skinMask: 1.0, armMask: 0.25 });

  const head = new THREE.SphereGeometry(0.10, 4, 3);
  head.scale(0.88, 1.08, 0.96);
  head.translate(0, hipY + 0.67, leanX * 0.46 + 0.01);
  parts.push({ geo: head, color: 0xffffff, skinMask: 1.0, armMask: 0.32 });

  if (hasCap) {
    const crown = new THREE.SphereGeometry(0.105, 4, 2, 0, Math.PI * 2, 0, Math.PI * 0.52);
    crown.scale(0.92, 0.96, 1.0);
    crown.translate(0, hipY + 0.69, leanX * 0.46);
    parts.push({ geo: crown, color: 0xd1d5db, clothMask: 0.72, armMask: 0.32 });

    const brim = new THREE.BoxGeometry(0.15, 0.018, 0.09);
    brim.rotateX(0.14);
    brim.translate(0, hipY + 0.70, leanX * 0.46 + 0.10);
    parts.push({ geo: brim, color: 0x1e2530, clothMask: 0.25, armMask: 0.32 });
  } else {
    const hair = new THREE.SphereGeometry(0.103, 4, 2, 0, Math.PI * 2, 0, Math.PI * 0.6);
    hair.scale(0.93, 1.02, 1.03);
    hair.rotateX(-0.22);
    hair.translate(0, hipY + 0.69, leanX * 0.46 - 0.014);
    parts.push({ geo: hair, color: 0x221b17, clothMask: 0.0, armMask: 0.32 });
  }

  for (const sgn of [-1, 1]) {
    if (armPose === 'cheering') {
      const upper = new THREE.BoxGeometry(0.088, 0.24, 0.088);
      upper.rotateZ(sgn * 0.85);
      upper.rotateX(-0.45);
      upper.translate(sgn * 0.24, hipY + 0.50, 0.08);
      parts.push({ geo: upper, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.65 });

      const fore = new THREE.BoxGeometry(0.072, 0.23, 0.072);
      fore.rotateZ(sgn * 0.28);
      fore.rotateX(-0.35);
      fore.translate(sgn * 0.32, hipY + 0.68, 0.15);
      parts.push({ geo: fore, color: 0xffffff, skinMask: 1.0, armMask: 0.92 });
    } else if (armPose === 'lap') {
      const upper = new THREE.BoxGeometry(0.088, 0.23, 0.088);
      upper.rotateX(0.32);
      upper.rotateZ(-sgn * 0.12);
      upper.translate(sgn * 0.21, hipY + 0.34, 0.05);
      parts.push({ geo: upper, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.35 });

      const fore = new THREE.BoxGeometry(0.070, 0.21, 0.070);
      fore.rotateX(1.22);
      fore.rotateY(-sgn * 0.24);
      fore.translate(sgn * 0.16, hipY + 0.19, 0.20);
      parts.push({ geo: fore, color: 0xffffff, skinMask: 1.0, armMask: 0.42 });
    } else {
      const upper = new THREE.BoxGeometry(0.088, 0.25, 0.088);
      upper.rotateZ(-sgn * 0.08);
      upper.translate(sgn * 0.22, hipY + 0.32, 0.01);
      parts.push({ geo: upper, color: 0xf1f5f9, clothMask: 1.0, armMask: 0.32 });

      const fore = new THREE.BoxGeometry(0.070, 0.22, 0.070);
      fore.rotateX(0.18);
      fore.translate(sgn * 0.23, hipY + 0.12, 0.04);
      parts.push({ geo: fore, color: 0xffffff, skinMask: 1.0, armMask: 0.45 });
    }
  }
}

function createSeatedSpectatorGeo() {
  const parts = [];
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
  const mat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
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
  const mat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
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

  const bayAsset = getLoadedStadiumAsset('grandstand_bay');
  if (bayAsset && crowdCollectors?.grandstandBays) {
    stand.updateMatrixWorld(true);
    const localMat = stand.matrixWorld.clone();
    const bayCount = Math.max(1, Math.round(width / 18.0));
    const baySpan = width / bayCount;
    const scaleX = baySpan / 18.0;
    const scaleY = tiers >= 11 ? 1.18 : tiers <= 7 ? 0.92 : 1.0;
    const scaleZ = scaleY;
    const bayDummy = new THREE.Object3D();
    const scaleVec = new THREE.Vector3(scaleX, scaleY, scaleZ);
    const bayPos = new THREE.Vector3();
    const bayQuat = new THREE.Quaternion();
    stand.getWorldQuaternion(bayQuat);

    for (let b = 0; b < bayCount; b += 1) {
      const bx = -width * 0.5 + (b + 0.5) * baySpan;
      bayPos.set(bx, 0, 0).applyMatrix4(localMat);
      bayDummy.position.copy(bayPos);
      bayDummy.quaternion.copy(bayQuat);
      bayDummy.scale.copy(scaleVec);
      bayDummy.updateMatrix();
      crowdCollectors.grandstandBays.push(bayDummy.matrix.clone());
    }

    if (hasRoof && bayCount >= 4 && crowdCollectors.floodlightTowers) {
      for (const sgn of [-1, 1]) {
        bayPos.set(sgn * (width * 0.5 + 3.2), 0, -3.5 * scaleZ).applyMatrix4(localMat);
        bayDummy.position.copy(bayPos);
        bayDummy.quaternion.copy(bayQuat);
        bayDummy.scale.setScalar(1.0);
        bayDummy.updateMatrix();
        crowdCollectors.floodlightTowers.push(bayDummy.matrix.clone());
      }
    }

    if (hasJumbotron && ledTex) {
      const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.72 });
      const ledFrame = new THREE.Mesh(new THREE.BoxGeometry(16.5, 8.8, 0.8), steelMat);
      ledFrame.position.set(0, 14.2 * scaleY, -7.8 * scaleZ);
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
      screen.position.set(0, 14.2 * scaleY, -7.36 * scaleZ);
      stand.add(screen);
      parent.add(stand);
    }

    const worldPos = new THREE.Vector3();
    const tierRows = 8;
    const colsPerBay = Math.max(8, Math.floor((baySpan - 1.6) / 1.52));
    for (let b = 0; b < bayCount; b += 1) {
      const bayCenterX = -width * 0.5 + (b + 0.5) * baySpan;
      for (let t = 0; t < tierRows; t += 1) {
        const rz = (1.1 - t * 1.08) * scaleZ;
        const ry = (1.76 + t * 0.56) * scaleY;
        for (let c = 0; c < colsPerBay; c += 1) {
          const localBayX = -baySpan * 0.45 + ((c + 0.5) / colsPerBay) * baySpan * 0.90;
          if (Math.abs(localBayX) < 0.98 * scaleX) continue;
          const sx = bayCenterX + localBayX;
          const r = seededRand((c + b * 19) * 131 + t * 97 + Math.round(x + z), 19);
          if (r < 0.22) continue;
          const jitterX = (seededRand(c + b, t + 7) - 0.5) * 0.14;
          const jitterZ = (seededRand(c + b, t + 13) - 0.5) * 0.10;
          localPosToWorld(localMat, sx + jitterX, ry, rz + jitterZ, worldPos);
          const isCheering = r > 0.935;
          const isStanding = r > 0.76 || t === 0;
          const scale = 0.92 + seededRand(c + t + b, 37) * 0.18;
          const yawJitter = (seededRand((c + b) * 3, t + 41) - 0.5) * 0.28;
          const bucket = isCheering
            ? crowdCollectors.cheering
            : isStanding
              ? crowdCollectors.watching
              : crowdCollectors.seated;
          bucket.push({
            pos: worldPos.clone(),
            quat: bayQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawJitter)),
            scale,
            seed: (c + b * 17) * 37 + t * 19 + Math.round(Math.abs(x + z)),
          });
          if (isStanding && t >= 2 && seededRand((c + b) * 17, t + 53) > 0.985) {
            crowdCollectors.flags.push({
              pos: worldPos.clone().add(new THREE.Vector3(0, 1.55 * scale, 0)),
              quat: bayQuat.clone(),
              seed: (c + b) * 59 + t * 23,
            });
          }
        }
      }
    }
    return;
  }

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x4b5769, roughness: 0.84 });
  const concDeckMat = new THREE.MeshStandardMaterial({ color: 0x5c697c, roughness: 0.78 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x242f40, roughness: 0.42, metalness: 0.72 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xcdd6e2, roughness: 0.38, metalness: 0.44 });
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
  podiumWall.castShadow = false;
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

  const spacingX = 1.48;
  const cols = Math.floor((width - 2.4) / spacingX);

  for (let t = 0; t < tiers; t += 1) {
    const rz = frontSetback - 1.15 - t * tierDepth + 0.14;
    const ry = 1.62 + t * tierRise;
    for (let c = 0; c < cols; c += 1) {
      const sx = -width * 0.48 + 0.9 + c * spacingX;
      // Leave clean clear stairways down the aisles
      if (aislePositions.some((ax) => Math.abs(sx - ax) < aisleWidth * 0.56)) continue;

      // Occasional empty seat gap so crowd density looks realistic while keeping GPU draw fast
      const r = seededRand(c * 131 + t * 97 + Math.round(x + z), 19);
      if (r < 0.22) continue;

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
  const crowdCollectors = {
    seated: [],
    watching: [],
    cheering: [],
    flags: [],
    grandstandBays: [],
    floodlightTowers: [],
    adBoards: [],
  };

  const isDaytona = Boolean(preset?.hasDaytonaComplex);
  const apronZ = isDaytona ? -695 : 144;
  const apronX = isDaytona ? 30 : 2;

  // -------------------------------------------------------------------------
  // 1. Paddock Apron, Concrete Pit Wall, 8-Bay Pit Complex, VIP Deck & Tower
  // -------------------------------------------------------------------------
  const apronGeo = new THREE.PlaneGeometry(isDaytona ? 250 : 212, isDaytona ? 56 : 54);
  apronGeo.rotateX(-Math.PI / 2);
  const apron = new THREE.Mesh(
    apronGeo,
    new THREE.MeshStandardMaterial({
      map: pbr?.asphalt?.map || null,
      color: 0x545b66,
      roughness: 0.85,
    })
  );
  apron.position.set(apronX, 0.018, apronZ);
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
  const redAccent = new THREE.MeshStandardMaterial({ color: isDaytona ? 0xf59e0b : 0xdc2626, roughness: 0.42 });
  const bayDark = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.78 });
  const vipGlass = new THREE.MeshPhysicalMaterial({
    color: 0x0d2137,
    roughness: 0.08,
    metalness: 0.25,
    clearcoat: 1.0,
    envMapIntensity: 1.6,
  });

  // Main Pit Concrete Dividing Wall (GP Circuit Z=119.2; Daytona Z=-724.8)
  const pitWallZ = isDaytona ? -724.8 : 119.2;
  const pitWallX = isDaytona ? 28 : 5;
  const pitWall = new THREE.Mesh(new THREE.BoxGeometry(isDaytona ? 164 : 142, 1.18, 0.82), concreteMat);
  pitWall.position.set(pitWallX, 0.59, pitWallZ);
  pitWall.castShadow = false;
  pitWall.receiveShadow = true;
  group.add(pitWall);

  // Team Pit Wall Timing Stands
  const pitPodDummy = new THREE.Object3D();
  const standPodsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(8.5, 2.2, 1.8), darkMetal, 6);
  const roofPodsInst = new THREE.InstancedMesh(new THREE.BoxGeometry(9.0, 0.24, 2.4), whiteTrim, 6);
  const podZ = isDaytona ? -723.6 : 120.4;
  const podRoofZ = isDaytona ? -723.8 : 120.2;
  for (let p = 0; p < 6; p += 1) {
    const px = (isDaytona ? -34 : -46) + p * 24;
    pitPodDummy.position.set(px, 1.1, podZ);
    pitPodDummy.updateMatrix();
    standPodsInst.setMatrixAt(p, pitPodDummy.matrix);
    pitPodDummy.position.set(px, 2.6, podRoofZ);
    pitPodDummy.updateMatrix();
    roofPodsInst.setMatrixAt(p, pitPodDummy.matrix);
  }
  standPodsInst.instanceMatrix.needsUpdate = true;
  roofPodsInst.instanceMatrix.needsUpdate = true;
  group.add(standPodsInst, roofPodsInst);

  // 8-Bay Multi-Story Pit Garages + Upper VIP Hospitality Suite Terrace
  const pitCenterX = isDaytona ? 30 : 4;
  const pitAsset = getLoadedStadiumAsset('pit_garage_bay');
  if (pitAsset) {
    const pitMatrices = [];
    for (let b = 0; b < 8; b += 1) {
      pitPodDummy.position.set(pitCenterX - 63 + b * 18.0, 0, apronZ);
      pitPodDummy.rotation.set(0, Math.PI, 0);
      pitPodDummy.scale.setScalar(1.0);
      pitPodDummy.updateMatrix();
      pitMatrices.push(pitPodDummy.matrix.clone());
    }
    emitStadiumInstancedAsset(group, pitAsset, pitMatrices, false);

    const redFascia = new THREE.Mesh(new THREE.BoxGeometry(148, 0.42, 0.35), redAccent);
    redFascia.position.set(pitCenterX, 10.02, apronZ - 12.6);
    group.add(redFascia);

    const vipSpecZ = apronZ - 9.6;
    const vipSpecX0 = isDaytona ? -42 : -68;
    for (let v = 0; v < 85; v += 1) {
      const vx = vipSpecX0 + v * 1.7 + (seededRand(v, 3) - 0.5) * 0.4;
      const isCheer = seededRand(v, 11) > 0.76;
      const targetList = isCheer ? crowdCollectors.cheering : crowdCollectors.watching;
      targetList.push({
        pos: new THREE.Vector3(vx, 5.76, vipSpecZ + (seededRand(v, 5) - 0.5) * 0.4),
        quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
        scale: 0.94 + seededRand(v, 9) * 0.14,
        seed: v * 13,
      });
    }
  } else {
    const pitBuilding = new THREE.Group();
    pitBuilding.position.set(pitCenterX, 0, apronZ);

    const lowerShell = new THREE.Mesh(new THREE.BoxGeometry(148, 5.4, 15.5), darkMetal);
    lowerShell.position.set(0, 2.7, 0);
    lowerShell.receiveShadow = true;
    pitBuilding.add(lowerShell);

    const doorInst = new THREE.InstancedMesh(new THREE.BoxGeometry(12.4, 3.8, 0.45), bayDark, 8);
    const doorLightMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xfff5dc, emissiveIntensity: 1.4 });
    const doorLightInst = new THREE.InstancedMesh(new THREE.BoxGeometry(12.0, 0.25, 0.5), doorLightMat, 8);
    for (let b = 0; b < 8; b += 1) {
      const bx = -62 + b * 17.6;
      pitPodDummy.position.set(bx, 1.9, -7.8);
      pitPodDummy.updateMatrix();
      doorInst.setMatrixAt(b, pitPodDummy.matrix);
      pitPodDummy.position.set(bx, 4.15, -7.85);
      pitPodDummy.updateMatrix();
      doorLightInst.setMatrixAt(b, pitPodDummy.matrix);
    }
    doorInst.instanceMatrix.needsUpdate = true;
    doorLightInst.instanceMatrix.needsUpdate = true;
    pitBuilding.add(doorInst, doorLightInst);

    const vipFloor = new THREE.Mesh(new THREE.BoxGeometry(152, 0.55, 19.5), whiteTrim);
    vipFloor.position.set(0, 5.6, -1.5);
    pitBuilding.add(vipFloor);

    const vipLounge = new THREE.Mesh(new THREE.BoxGeometry(142, 3.8, 13.5), vipGlass);
    vipLounge.position.set(0, 7.8, 0.5);
    pitBuilding.add(vipLounge);

    const vipRoof = new THREE.Mesh(new THREE.BoxGeometry(156, 0.72, 22), whiteTrim);
    vipRoof.position.set(0, 10.1, -2.0);
    pitBuilding.add(vipRoof);

    const redFascia = new THREE.Mesh(new THREE.BoxGeometry(156, 0.42, 0.35), redAccent);
    redFascia.position.set(0, 10.22, -13.0);
    pitBuilding.add(redFascia);
    group.add(pitBuilding);

    const vipSpecZ = apronZ - 10.5;
    const vipSpecX0 = isDaytona ? -42 : -68;
    for (let v = 0; v < 85; v += 1) {
      const vx = vipSpecX0 + v * 1.7 + (seededRand(v, 3) - 0.5) * 0.4;
      const isCheer = seededRand(v, 11) > 0.76;
      const targetList = isCheer ? crowdCollectors.cheering : crowdCollectors.watching;
      targetList.push({
        pos: new THREE.Vector3(vx, 5.88, vipSpecZ + (seededRand(v, 5) - 0.5) * 0.5),
        quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
        scale: 0.94 + seededRand(v, 9) * 0.14,
        seed: v * 13,
      });
    }
  }

  // Multi-Story Race Control & Media Center Tower beside Pit Entry
  const rcAsset = getLoadedStadiumAsset('race_control_tower');
  if (rcAsset) {
    pitPodDummy.position.set(isDaytona ? 122 : -88, 0, isDaytona ? -691 : 146);
    pitPodDummy.rotation.set(0, Math.PI, 0);
    pitPodDummy.scale.setScalar(1.0);
    pitPodDummy.updateMatrix();
    emitStadiumInstancedAsset(group, rcAsset, [pitPodDummy.matrix.clone()], false);
  } else {
    const rcTower = new THREE.Group();
    rcTower.position.set(isDaytona ? 128 : -84, 0, isDaytona ? -691 : 146);
    const rcPodium = new THREE.Mesh(new THREE.BoxGeometry(14, 15, 11), darkMetal);
    rcPodium.position.set(0, 7.5, 0);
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
  }

  // Tall Illuminated Timing Totem beside Start/Finish
  if (ledTex) {
    const totemX = isDaytona ? 22 : 54;
    const totemZ = isDaytona ? -721 : 123.5;
    const totem = new THREE.Mesh(new THREE.BoxGeometry(0.85, 14.5, 4.4), darkMetal);
    totem.position.set(totemX, 7.25, totemZ);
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
    screenMesh.position.set(isDaytona ? totemX + 0.48 : 53.52, 9.6, totemZ);
    screenMesh.rotation.y = isDaytona ? Math.PI / 2 : -Math.PI / 2;
    group.add(screenMesh);
  }

  // Parked Paddock Team Transporters & Support Vehicles behind Pit Building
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
  const truckZ = isDaytona ? -677 : 160;
  for (let i = 0; i < 6; i += 1) {
    const tx = (isDaytona ? -36 : -54) + i * 24;
    dObj.position.set(tx, 1.85, truckZ);
    dObj.rotation.set(0, 0.08 * (i % 2 === 0 ? 1 : -1), 0);
    dObj.updateMatrix();
    trailerInst.setMatrixAt(i, dObj.matrix);
    trailerInst.setColorAt(i, new THREE.Color(truckColors[i]));

    dObj.position.set(tx - 7.8, 1.45, truckZ);
    dObj.updateMatrix();
    cabInst.setMatrixAt(i, dObj.matrix);
  }
  trailerInst.instanceMatrix.needsUpdate = true;
  if (trailerInst.instanceColor) trailerInst.instanceColor.needsUpdate = true;
  cabInst.instanceMatrix.needsUpdate = true;
  trailerInst.castShadow = false;
  group.add(trailerInst, cabInst);

  // -------------------------------------------------------------------------
  // 2. Covered Mega Grandstands & Twin Stadium Bowl / Daytona Speedway Complex
  // -------------------------------------------------------------------------
  if (isDaytona) {
    // 3 connected Tri-Oval Frontstretch Mega Grandstands overlooking Start/Finish straight (+Z facing track)
    for (const gx of [-96, 28, 152]) {
      buildGrandstandArchitecture(group, {
        x: gx,
        y: 0,
        z: -766,
        rotY: 0,
        width: 112,
        tiers: 13,
        hasRoof: true,
        hasJumbotron: gx === 28,
        hasCables: true,
        crowdCollectors,
        ledTex,
      });
    }

    // Iconic DAYTONA Roof Signboard overlooking Frontstretch Mega Stand
    const daytonaBannerTex = createSponsorBannerTexture('DAYTONA', 'WORLD CENTER OF RACING · 3.56 MI', '#0b132b', '#f59e0b');
    const daytonaSign = new THREE.Mesh(
      new THREE.BoxGeometry(84, 5.2, 1.2),
      new THREE.MeshStandardMaterial({ map: daytonaBannerTex, roughness: 0.35 })
    );
    daytonaSign.position.set(28, 18.8, -778);
    group.add(daytonaSign);

    // East Banked Bowl Super-Stand perched cleanly on outer berm overlooking Turns 3 & 4 high banking
    buildGrandstandArchitecture(group, {
      x: 856,
      y: 4.45,
      z: -155,
      rotY: -Math.PI * 0.5,
      width: 122,
      tiers: 10,
      hasRoof: true,
      hasJumbotron: true,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });

    // International Horseshoe Infield Spectator Stand overlooking T3 Hairpin & Lake Lloyd
    buildGrandstandArchitecture(group, {
      x: 145,
      y: 0.2,
      z: -425,
      rotY: -Math.PI * 0.5,
      width: 76,
      tiers: 8,
      hasRoof: true,
      hasJumbotron: false,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });

    // Lake Lloyd — Iconic Daytona Center-East Infield Lake with organic shoreline, deep water gradient & center island
    const buildOrganicLakeShape = (baseR, seedOffset = 0) => {
      const shape = new THREE.Shape();
      const segs = 72;
      for (let i = 0; i <= segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        const wobble =
          1 +
          0.042 * Math.sin(a * 3 + 0.6 + seedOffset) +
          0.026 * Math.cos(a * 5 - 1.1) +
          0.015 * Math.sin(a * 7 + 0.4);
        const px = Math.cos(a) * baseR * 1.04 * wobble;
        const py = Math.sin(a) * baseR * 0.92 * wobble;
        if (i === 0) shape.moveTo(px, py);
        else shape.lineTo(px, py);
      }
      return shape;
    };

    const lakeRimGeo = new THREE.ShapeGeometry(buildOrganicLakeShape(141));
    lakeRimGeo.rotateX(-Math.PI / 2);
    const lakeRimMesh = new THREE.Mesh(
      lakeRimGeo,
      new THREE.MeshStandardMaterial({ color: 0xd4c7a3, roughness: 0.92 })
    );
    lakeRimMesh.position.set(295, -0.22, -268);
    lakeRimMesh.receiveShadow = true;
    group.add(lakeRimMesh);

    let lakeWaterTex = null;
    if (typeof document !== 'undefined') {
      const lc = document.createElement('canvas');
      lc.width = 256;
      lc.height = 256;
      const lctx = lc.getContext('2d');
      if (lctx) {
        const grad = lctx.createRadialGradient(128, 128, 12, 128, 128, 126);
        grad.addColorStop(0, '#0a4a75');
        grad.addColorStop(0.55, '#12648f');
        grad.addColorStop(0.84, '#1b85a8');
        grad.addColorStop(1, '#31a1ba');
        lctx.fillStyle = grad;
        lctx.fillRect(0, 0, 256, 256);
        lakeWaterTex = new THREE.CanvasTexture(lc);
        lakeWaterTex.colorSpace = THREE.SRGBColorSpace;
      }
    }
    const lakeGeo = new THREE.ShapeGeometry(buildOrganicLakeShape(132));
    lakeGeo.rotateX(-Math.PI / 2);
    // Map bounding XZ onto [0,1] UVs for the radial water depth gradient
    const lPos = lakeGeo.attributes.position;
    const lUv = new Float32Array(lPos.count * 2);
    for (let i = 0; i < lPos.count; i += 1) {
      lUv[i * 2] = lPos.getX(i) / (142 * 2) + 0.5;
      lUv[i * 2 + 1] = lPos.getZ(i) / (128 * 2) + 0.5;
    }
    lakeGeo.setAttribute('uv', new THREE.BufferAttribute(lUv, 2));
    const lakeMat = new THREE.MeshPhysicalMaterial({
      map: lakeWaterTex,
      color: lakeWaterTex ? 0xffffff : 0x12648f,
      roughness: 0.16,
      metalness: 0.14,
      clearcoat: 0.85,
      clearcoatRoughness: 0.10,
      envMapIntensity: 1.35,
    });
    lakeMat.customProgramCacheKey = () => 'apex-lake-ripples-v2';
    lakeMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = SHARED_GFX_UNIFORMS.uTime;
      shader.uniforms.uRippleIntensity = SHARED_GFX_UNIFORMS.uRippleIntensity;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uRippleIntensity;\nvarying vec3 vLakeWorldPos;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 _lakeWp = modelMatrix * vec4(transformed, 1.0);
          float _radialD = length(_lakeWp.xz - vec2(295.0, -268.0));
          float _swell = sin(_radialD * 0.24 - uTime * 1.8) * 0.018 + sin(_lakeWp.x * 0.12 + _lakeWp.z * 0.10 + uTime * 1.1) * 0.014;
          transformed.y += _swell * uRippleIntensity;
          vLakeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uRippleIntensity;\nvarying vec3 vLakeWorldPos;')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          if (uRippleIntensity > 0.01) {
            float _camDist = length(cameraPosition - vLakeWorldPos);
            float _distFade = 1.0 - smoothstep(110.0, 320.0, _camDist);
            if (_distFade > 0.01) {
              vec2 _p = vLakeWorldPos.xz;
              vec2 _fountainVec = _p - vec2(295.0, -268.0);
              float _fDist = max(0.5, length(_fountainVec));
              vec2 _fDir = _fountainVec / _fDist;
              float _ring = cos(_fDist * 0.55 - uTime * 2.8) * exp(-_fDist * 0.012) * 0.16;
              float _w1 = cos(_p.x * 0.36 + _p.y * 0.24 + uTime * 1.8) * 0.07;
              float _w2 = sin(_p.x * 0.22 - _p.y * 0.42 - uTime * 1.4) * 0.07;
              vec3 _rPerturb = vec3(_fDir.x * _ring + _w1, 0.0, _fDir.y * _ring + _w2) * uRippleIntensity * _distFade;
              normal = normalize(normal + (viewMatrix * vec4(_rPerturb, 0.0)).xyz);
            }
          }`
        );
    };
    const lakeMesh = new THREE.Mesh(lakeGeo, lakeMat);
    lakeMesh.position.set(295, -0.14, -268);
    lakeMesh.receiveShadow = true;
    group.add(lakeMesh);

    // Center landscaped Daytona Lake Lloyd fountain island, modern gazebo pavilion & timber pier
    const islandGeo = new THREE.CylinderGeometry(18, 22, 0.45, 24);
    const islandMesh = new THREE.Mesh(
      islandGeo,
      new THREE.MeshStandardMaterial({ color: 0x458a34, roughness: 0.88 })
    );
    islandMesh.position.set(295, 0.04, -268);
    islandMesh.receiveShadow = true;
    const gazeboRoof = new THREE.Mesh(
      new THREE.ConeGeometry(8.2, 3.6, 8),
      new THREE.MeshStandardMaterial({ color: 0xcfd8e3, roughness: 0.42, metalness: 0.35 })
    );
    gazeboRoof.position.set(295, 5.4, -268);
    const gazeboBase = new THREE.Mesh(
      new THREE.CylinderGeometry(6.8, 7.2, 0.55, 8),
      concreteMat
    );
    gazeboBase.position.set(295, 0.48, -268);
    const gazeboCore = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 3.4, 3.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.18, metalness: 0.65 })
    );
    gazeboCore.position.set(295, 2.35, -268);
    const pierMesh = new THREE.Mesh(new THREE.BoxGeometry(28, 0.25, 3.8), concreteMat);
    pierMesh.position.set(172, 0.06, -268);
    group.add(islandMesh, gazeboBase, gazeboCore, gazeboRoof, pierMesh);

    // Scenic Daytona Infield Lakeside Fan Village (west shore facing Lake Lloyd)
    const dVillage = new THREE.Group();
    dVillage.position.set(106, 0.14, -268);
    const dDeck = new THREE.Mesh(new THREE.BoxGeometry(58, 0.36, 62), concreteMat);
    dDeck.receiveShadow = true;
    const dLoungeHull = new THREE.Mesh(
      new THREE.BoxGeometry(36, 6.2, 16),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.48, metalness: 0.14 })
    );
    dLoungeHull.position.set(4, 3.2, 0);
    const dLoungeGlass = new THREE.Mesh(
      new THREE.BoxGeometry(34.5, 4.2, 16.3),
      new THREE.MeshStandardMaterial({ color: 0x1e4060, roughness: 0.14, metalness: 0.72 })
    );
    dLoungeGlass.position.set(4, 3.4, 0);
    const dLoungeRoof = new THREE.Mesh(
      new THREE.BoxGeometry(44, 0.75, 22),
      new THREE.MeshStandardMaterial({ color: 0x263242, roughness: 0.38, metalness: 0.55 })
    );
    dLoungeRoof.position.set(4, 6.5, 0);
    const dLoungeFascia = new THREE.Mesh(
      new THREE.BoxGeometry(44.2, 0.42, 22.2),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35, metalness: 0.3 })
    );
    dLoungeFascia.position.set(4, 7.0, 0);
    const dTentMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.55, metalness: 0.08 });
    const dTentGeo = new THREE.ConeGeometry(9.5, 4.2, 4);
    for (const tz of [-19, 19]) {
      const tent = new THREE.Mesh(dTentGeo, dTentMat);
      tent.position.set(-4, 4.4, tz);
      tent.rotation.y = Math.PI * 0.25;
      const base = new THREE.Mesh(new THREE.BoxGeometry(12, 2.4, 12), concreteMat);
      base.position.set(-4, 1.3, tz);
      dVillage.add(base, tent);
    }
    const dBoardwalk = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.24, 52),
      new THREE.MeshStandardMaterial({ color: 0x8a6d4b, roughness: 0.85 })
    );
    dBoardwalk.position.set(24, 0.2, 0);
    dVillage.add(dDeck, dLoungeHull, dLoungeGlass, dLoungeRoof, dLoungeFascia, dBoardwalk);
    group.add(dVillage);
  } else {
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

    // Scenic GP Circuit Central Infield Paddock Club & Media Village
    const gpVillage = new THREE.Group();
    gpVillage.position.set(110, 0.14, -205);
    const gpApron = new THREE.Mesh(new THREE.BoxGeometry(82, 0.36, 56), concreteMat);
    gpApron.receiveShadow = true;
    const gpHull = new THREE.Mesh(
      new THREE.BoxGeometry(44, 6.2, 16),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.48, metalness: 0.14 })
    );
    gpHull.position.set(-10, 3.2, -10);
    const gpGlass = new THREE.Mesh(
      new THREE.BoxGeometry(42.5, 4.2, 16.3),
      new THREE.MeshStandardMaterial({ color: 0x1e4060, roughness: 0.14, metalness: 0.72 })
    );
    gpGlass.position.set(-10, 3.4, -10);
    const gpRoof = new THREE.Mesh(
      new THREE.BoxGeometry(50, 0.75, 22),
      new THREE.MeshStandardMaterial({ color: 0x263242, roughness: 0.38, metalness: 0.55 })
    );
    gpRoof.position.set(-10, 6.5, -10);
    const gpFascia = new THREE.Mesh(
      new THREE.BoxGeometry(50.2, 0.42, 22.2),
      new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.35, metalness: 0.3 })
    );
    gpFascia.position.set(-10, 7.0, -10);
    const gpTentMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.52, metalness: 0.08 });
    const gpTentGeo = new THREE.ConeGeometry(9.2, 4.0, 4);
    for (const [tx, tz] of [[24, -12], [24, 12], [-22, 13]]) {
      const tent = new THREE.Mesh(gpTentGeo, gpTentMat);
      tent.position.set(tx, 4.3, tz);
      tent.rotation.y = Math.PI * 0.25;
      const base = new THREE.Mesh(new THREE.BoxGeometry(11.6, 2.3, 11.6), concreteMat);
      base.position.set(tx, 1.25, tz);
      gpVillage.add(base, tent);
    }
    const gpIsland = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2, 7.8, 0.55, 20),
      new THREE.MeshStandardMaterial({ color: 0x428a33, roughness: 0.88 })
    );
    gpIsland.position.set(4, 0.35, 14);
    gpVillage.add(gpApron, gpHull, gpGlass, gpRoof, gpFascia, gpIsland);
    group.add(gpVillage);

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
      x: 644,
      y: 2.5,
      z: 100,
      rotY: -2.69,
      width: 68,
      tiers: 7,
      hasRoof: true,
      hasJumbotron: false,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });

    // Turn 5 Hairpin Hillside Grandstand (Portimao style sweeping ridge stand)
    buildGrandstandArchitecture(group, {
      x: 568,
      y: 13.3,
      z: -612,
      rotY: -0.71,
      width: 74,
      tiers: 8,
      hasRoof: true,
      hasJumbotron: true,
      hasCables: false,
      crowdCollectors,
      ledTex,
    });

    // Turn 8 Alpine Amphitheater Natural Hillside Spectator Bank
    buildGrandstandArchitecture(group, {
      x: -496,
      y: 12.4,
      z: -662,
      rotY: 0.55,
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
  }

  // Emit batched Sand3D modular Grandstand Bays & flanking Floodlight Towers
  emitStadiumInstancedAsset(group, getLoadedStadiumAsset('grandstand_bay'), crowdCollectors.grandstandBays, false);
  emitStadiumInstancedAsset(group, getLoadedStadiumAsset('floodlight_tower'), crowdCollectors.floodlightTowers, false);

  // -------------------------------------------------------------------------
  // 3. Sand3D Trackside Ad Hoardings, Camera Towers & Sponsor Boards
  // -------------------------------------------------------------------------
  const adAsset = getLoadedStadiumAsset('ad_board_bay');
  const camAsset = getLoadedStadiumAsset('camera_platform');
  const camMatrices = [];
  const adCheckDummy = new THREE.Object3D();

  const boardGeo = new THREE.BoxGeometry(0.4, 2.8, 14);
  const boardSampleFracs = [0.02, 0.14, 0.24, 0.34, 0.46, 0.62, 0.78, 0.90];
  boardSampleFracs.forEach((frac, idx) => {
    const sIdx = Math.floor(frac * samples.length) % samples.length;
    const s = samples[sIdx];
    const side = idx % 2 === 0 ? 1 : -1;
    const hw = s.getBarrierHalfWidth(side) + 3.6;
    const bx = s.point.x + s.right.x * side * hw;
    const bz = s.point.z + s.right.z * side * hw;
    let minOtherSq = Infinity;
    for (let k = 0; k < samples.length; k += 2) {
      const d2 = (bx - samples[k].point.x) ** 2 + (bz - samples[k].point.z) ** 2;
      if (d2 < minOtherSq) minOtherSq = d2;
    }
    if (minOtherSq < (hw - 2.0) ** 2) return;
    const baseY = s.point.y + s.bankedRight.y * side * hw;

    if (idx < 5) {
      const tex = sponsorTextures[idx % sponsorTextures.length];
      const mesh = new THREE.Mesh(boardGeo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.46 }));
      mesh.position.set(bx, baseY + 2.1, bz);
      mesh.rotation.y = Math.atan2(s.flatTangent.x, s.flatTangent.z);
      group.add(mesh);
    }

    if (adAsset) {
      const adX = bx + s.flatTangent.x * 16;
      const adZ = bz + s.flatTangent.z * 16;
      adCheckDummy.position.set(adX, baseY - 0.1, adZ);
      adCheckDummy.rotation.set(0, Math.atan2(-s.right.x * side, -s.right.z * side), 0);
      adCheckDummy.scale.setScalar(1.0);
      adCheckDummy.updateMatrix();
      crowdCollectors.adBoards.push(adCheckDummy.matrix.clone());
    }

    if (camAsset && idx % 2 === 1) {
      adCheckDummy.position.set(bx - s.flatTangent.x * 18, baseY - 0.15, bz - s.flatTangent.z * 18);
      adCheckDummy.rotation.set(0, Math.atan2(-s.right.x * side, -s.right.z * side), 0);
      adCheckDummy.scale.setScalar(1.0);
      adCheckDummy.updateMatrix();
      camMatrices.push(adCheckDummy.matrix.clone());
    }
  });
  emitStadiumInstancedAsset(group, adAsset, crowdCollectors.adBoards, false);
  emitStadiumInstancedAsset(group, camAsset, camMatrices, false);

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
      const key = `${Math.round(it.pos.x / 155)},${Math.round(it.pos.z / 155)}`;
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
    flagInst.computeBoundingSphere();
    flagInst.frustumCulled = true;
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
      const ratio = level === 'low' ? 0.14 : level === 'medium' || level === 'auto' ? 0.32 : 0.72;
      for (const entry of instancedCrowdMeshes) {
        entry.mesh.count = Math.max(1, Math.floor(entry.maxCount * ratio));
      }
    },
    setAdaptiveTier(tier) {
      const ratio = tier >= 3 ? 0.16 : tier === 2 ? 0.22 : tier === 1 ? 0.28 : 0.34;
      for (const entry of instancedCrowdMeshes) {
        entry.mesh.count = Math.max(1, Math.floor(entry.maxCount * ratio));
      }
    },
  };
}
