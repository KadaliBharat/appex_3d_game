import * as THREE from 'three';
import {
  applyParallaxOcclusionShader,
  createApexChevronTexture,
  createArmcoTexture,
  createCatchFenceTexture,
  createDistanceBoardTexture,
  createRockTexture,
  createSponsorBannerTexture,
} from './pbrTextures.js';
import { sampleTerrainHillHeight, seededRand } from './circuitData.js';
import { buildRealisticForestEnvironment, getLoadedPropAsset, getLoadedStadiumAsset } from './forestEnvironment.js';

function isPointClearOfOtherSegments(bx, bz, sampleIdx, samples, minClearDist = 20, minIdxGap = 16) {
  const minD2 = minClearDist * minClearDist;
  const n = samples.length;
  for (let k = 0; k < n; k += 1) {
    const dIdx = Math.min((k - sampleIdx + n) % n, (sampleIdx - k + n) % n);
    if (dIdx < minIdxGap) continue;
    const a = samples[k].point;
    const b = samples[(k + 1) % n].point;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((bx - a.x) * dx + (bz - a.z) * dz) / lenSq)) : 0;
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    if ((bx - px) ** 2 + (bz - pz) ** 2 < minD2) return false;
  }
  return true;
}

function isBarrierSpanClear(p0x, p0z, midX, midZ, p1x, p1z, sampleIdx, samples, minRoadDist = 8.4) {
  return (
    isPointClearOfOtherSegments(p0x, p0z, sampleIdx, samples, minRoadDist, 3) &&
    isPointClearOfOtherSegments(midX, midZ, sampleIdx, samples, minRoadDist, 3) &&
    isPointClearOfOtherSegments(p1x, p1z, sampleIdx, samples, minRoadDist, 3)
  );
}

/**
 * Checks whether a point lies inside flat stadium/pit footprintpads so trees/boulders stay outside buildings.
 */
function isExcludedFacilityFootprint(x, z, presetOrBowl) {
  const isDaytona = typeof presetOrBowl === 'object' && Boolean(presetOrBowl?.hasDaytonaComplex);
  const hasStadiumBowl = typeof presetOrBowl === 'object' ? Boolean(presetOrBowl?.hasStadiumBowl) : Boolean(presetOrBowl);
  if (isDaytona) {
    // Daytona Frontstretch Mega Grandstands + Pit Complex + Garages + Paddock (Z = -815..-662)
    if (x > -170 && x < 235 && z > -815 && z < -662) return true;
    // Daytona Infield Lake Lloyd water basin & shoreline apron + west lakeside village
    if (Math.hypot((x - 295) / 160, (z + 268) / 145) < 1.0) return true;
    if (x > 72 && x < 140 && z > -304 && z < -232) return true;
    // Daytona East Banked Bowl Super-Stand
    if (x > 798 && x < 910 && z > -245 && z < -65) return true;
    // Daytona International Horseshoe Infield Stand
    if (x > 102 && x < 205 && z > -480 && z < -370) return true;
    return false;
  }
  // Main pit + garages + grandstand pad around Z = 52..178
  if (x > -122 && x < 124 && z > 52 && z < 178) return true;
  // GP central infield Paddock Club & Media Village apron
  if (x > 64 && x < 156 && z > -238 && z < -172) return true;
  // Twin Stadium Bowl footprint
  if (hasStadiumBowl && x > -255 && x < -84 && z > -24 && z < 98) return true;
  // Turn 1/2 Crest, Turn 5 Hairpin & Turn 8 Alpine stands (4.0 km GP Circuit)
  if (hasStadiumBowl && x > 590 && x < 700 && z > 48 && z < 152) return true;
  if (hasStadiumBowl && x > 512 && x < 626 && z > -668 && z < -556) return true;
  if (hasStadiumBowl && x > -550 && x < -440 && z > -718 && z < -606) return true;
  return false;
}

/**
 * Builds continuous safety infrastructure: textured Armco barriers, concrete starter walls,
 * multi-row tyre stacks, spectator catch fencing, FIA corner chevron boards, circuit sector bridges,
 * braking distance boards, marshal posts, and overhead lighting towers.
 */
export function buildSafetyInfrastructure(group, samples, preset, pbr, pitSamples = [], getTerrainOnlyHeightAt = null) {
  const armcoTex = createArmcoTexture(128);
  const railMat = new THREE.MeshStandardMaterial({
    map: armcoTex,
    color: 0xdbe3ec,
    roughness: 0.34,
    metalness: 0.72,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.56,
    metalness: 0.5,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    map: pbr?.concrete?.map || null,
    normalMap: pbr?.concrete?.normalMap || null,
    color: 0xbfc7d2,
    roughness: 0.82,
  });
  applyParallaxOcclusionShader(wallMat, pbr?.concrete?.displacementMap, { depthScale: 1.05, key: 'wall-conc' });

  const fenceTex = createCatchFenceTexture(128);
  const fenceMat = new THREE.MeshLambertMaterial({
    map: fenceTex,
    alphaTest: 0.35,
    transparent: false,
    side: THREE.DoubleSide,
  });

  const railTransforms = [];
  const wallTransforms = [];
  const postTransforms = [];
  const tyreTransforms = [];
  const tyreColors = [];
  const fenceTransforms = [];
  const fencePostTransforms = [];
  const marshalPositions = [];
  const distanceBoards = [];

  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  const n = samples.length;

  for (let i = 0; i < n; i += 1) {
    const s = samples[i];
    const sNext = samples[(i + 1) % n];

    // Check brake zone peaks for 150m / 100m / 50m boards cleanly ahead of hairpins & T1
    const aheadFar = samples[(i + 18) % n].curvature;
    const aheadNear = samples[(i + 9) % n].curvature;
    if (s.curvature < 0.008 && aheadNear < 0.012 && aheadFar > 0.025 && i % 2 === 0) {
      if (samples[(i + 16) % n].curvature > 0.026 && samples[(i + 15) % n].curvature <= 0.026) {
        distanceBoards.push({ sample: samples[(i - 2 + n) % n], distText: '150' });
        distanceBoards.push({ sample: samples[(i + 5) % n], distText: '100' });
        distanceBoards.push({ sample: samples[(i + 11) % n], distText: '50' });
      }
    }

    for (const side of [-1, 1]) {
      if (
        s.isBarrierSuppressed?.(side) ||
        sNext.isBarrierSuppressed?.(side) ||
        s.isPitOpening?.(side) ||
        sNext.isPitOpening?.(side)
      ) {
        continue;
      }

      const hw0 = s.getBarrierHalfWidth(side);
      const hw1 = sNext.getBarrierHalfWidth(side);

      const p0x = s.point.x + s.bankedRight.x * side * hw0;
      const p0y = s.point.y + s.bankedRight.y * side * hw0;
      const p0z = s.point.z + s.bankedRight.z * side * hw0;

      const p1x = sNext.point.x + sNext.bankedRight.x * side * hw1;
      const p1y = sNext.point.y + sNext.bankedRight.y * side * hw1;
      const p1z = sNext.point.z + sNext.bankedRight.z * side * hw1;

      const midX = (p0x + p1x) * 0.5;
      const midY = (p0y + p1y) * 0.5;
      const midZ = (p0z + p1z) * 0.5;
      if (!isBarrierSpanClear(p0x, p0z, midX, midZ, p1x, p1z, i, samples, 8.4)) continue;

      if (pitSamples.length > 1) {
        let onPit = false;
        const pitClrSq = 3.35 * 3.35;
        for (let p = 0; p < pitSamples.length - 1; p += 1) {
          const a = pitSamples[p].point;
          const b = pitSamples[p + 1].point;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const lenSq = dx * dx + dz * dz;
          const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((midX - a.x) * dx + (midZ - a.z) * dz) / lenSq)) : 0;
          if ((midX - (a.x + dx * t)) ** 2 + (midZ - (a.z + dz * t)) ** 2 < pitClrSq) {
            onPit = true;
            break;
          }
        }
        if (onPit) continue;
      }

      const segDx = p1x - p0x;
      const segDy = p1y - p0y;
      const segDz = p1z - p0z;
      const yaw = Math.atan2(segDx, segDz);
      const horizLen = Math.hypot(segDx, segDz);
      const pitch = -Math.atan2(segDy, Math.max(0.01, horizLen));
      const segLen = Math.hypot(segDx, segDy, segDz) + 0.16;
      const avgBank = (s.bankAngle + sNext.bankAngle) * 0.5;
      const bankTilt = avgBank * 0.45;

      const isDaytona = Boolean(preset?.hasDaytonaComplex);
      const pb = preset?.pitWallBounds;

      // Concrete dividing pit wall is built seamlessly by stadiumCrowd without tall catch fencing
      if (pb) {
        if (side === pb.side && s.point.z >= pb.straightZMin && s.point.z <= (pb.straightZMax ?? 999) && s.point.x >= pb.xMin && s.point.x <= pb.xMax) {
          continue;
        }
      } else if (side === -1 && s.point.z > 96 && s.point.x >= -68 && s.point.x <= 78) {
        continue;
      }

      // Pit straight, open Stadium outer perimeter, and banked Daytona Oval rims get concrete SAFER/FIA walls
      const onMainStraight = isDaytona
        ? s.point.z > pb.straightZMin && s.point.z < pb.straightZMax && s.point.x > pb.straightXMin && s.point.x < pb.straightXMax
        : s.point.z > 96 && s.point.x > -104 && s.point.x < 108;
      const daytonaBankedWall = isDaytona && Math.abs(s.bankAngle) > 0.14 && side === -1;
      const wideOuterStadiumWall =
        preset.hasStadiumBowl &&
        side === -1 &&
        s.point.x < -140 &&
        s.point.z > -32 &&
        s.point.z < 90 &&
        isPointClearOfOtherSegments(midX, midZ, i, samples, 24, 6);
      const nearConcreteZone = onMainStraight || wideOuterStadiumWall || daytonaBankedWall;

      if (nearConcreteZone) {
        dummy.position.set(midX, midY + 0.48, midZ);
        dummy.rotation.set(pitch, yaw, bankTilt);
        dummy.scale.set(0.46, 1.24, segLen);
        dummy.updateMatrix();
        wallTransforms.push(dummy.matrix.clone());

        // Tall Catch Fencing above concrete barrier on high-crowd outer walls only (plane pre-rotated along local Z)
        const fenceLen = Math.hypot(segDx, segDy, segDz);
        dummy.position.set(midX, midY + 2.28, midZ);
        dummy.rotation.set(pitch, yaw, bankTilt * 0.65);
        dummy.scale.set(1, 2.5, fenceLen);
        dummy.updateMatrix();
        fenceTransforms.push(dummy.matrix.clone());

        if (i % 3 === 0) {
          dummy.position.set(p0x, p0y + 1.78, p0z);
          dummy.rotation.set(0, yaw, bankTilt * 0.65);
          dummy.scale.set(0.14, 3.6, 0.14);
          dummy.updateMatrix();
          fencePostTransforms.push(dummy.matrix.clone());
        }
      } else {
        for (const railY of [0.34, 0.70]) {
          dummy.position.set(midX, midY + railY, midZ);
          dummy.rotation.set(pitch, yaw, bankTilt);
          dummy.scale.set(0.18, 0.24, segLen);
          dummy.updateMatrix();
          railTransforms.push(dummy.matrix.clone());
        }
        if (i % 3 === 0) {
          dummy.position.set(p0x + s.right.x * side * 0.18, p0y + 0.44, p0z + s.right.z * side * 0.18);
          dummy.rotation.set(0, yaw, bankTilt);
          dummy.scale.set(0.16, 1.04, 0.16);
          dummy.updateMatrix();
          postTransforms.push(dummy.matrix.clone());
        }
      }

      // Multi-row impact-absorbing Tyre Stacks outside flared braking/sweeper corners (verified clear of tarmac)
      if (s.isGravelSide(side) && i % 2 === 0) {
        const inward = -side;
        const tx = midX + s.right.x * inward * 0.85;
        const tz = midZ + s.right.z * inward * 0.85;
        if (isPointClearOfOtherSegments(tx, tz, i, samples, 8.6, 3)) {
          for (let tier = 0; tier < 3; tier += 1) {
            dummy.position.set(tx, midY + 0.34 + tier * 0.5, tz);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.setScalar(1.0);
            dummy.updateMatrix();
            tyreTransforms.push(dummy.matrix.clone());
            const band = Math.floor(i / 4) % 3;
            tyreColors.push(
              new THREE.Color(band === 0 ? 0xc81e1e : band === 1 ? 0xe5e7eb : 0x1e222a)
            );
          }
        }
      }
    }

    // Trackside Marshal Observation Posts every ~48 samples on a clear outer perimeter grounded on rendered embankment
    if (i % 48 === 20) {
      const side = s.signedCurvature <= 0 ? -1 : 1;
      const hw = s.getBarrierHalfWidth(side);
      const mx = s.point.x + s.right.x * side * (hw + 2.4);
      const mz = s.point.z + s.right.z * side * (hw + 2.4);
      const edgeY = s.point.y + s.bankedRight.y * side * hw;
      const baseY = getTerrainOnlyHeightAt ? Math.min(edgeY, getTerrainOnlyHeightAt(mx, mz, i)) : edgeY;
      if (isPointClearOfOtherSegments(mx, mz, i, samples, 22) && !isExcludedFacilityFootprint(mx, mz, preset)) {
        marshalPositions.push({
          x: mx,
          y: baseY - 0.12,
          z: mz,
          yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z),
          side,
        });
      }
    }
  }

  // Outer perimeter concrete wall along Pit Lane (connects cleanly into main straight outer barrier)
  if (pitSamples.length > 1) {
    const pitWallClearSq = 10.5 * 10.5;
    const garageSign = preset?.pitWallBounds?.side ?? -1;
    for (let p = 0; p < pitSamples.length - 1; p += 1) {
      const a = pitSamples[p];
      const b = pitSamples[p + 1];
      const p0x = a.point.x + a.right.x * garageSign * 3.85;
      const p0z = a.point.z + a.right.z * garageSign * 3.85;
      const p1x = b.point.x + b.right.x * garageSign * 3.85;
      const p1z = b.point.z + b.right.z * garageSign * 3.85;
      const midX = (p0x + p1x) * 0.5;
      const midZ = (p0z + p1z) * 0.5;
      let clearOfMain = true;
      for (let k = 0; k < n; k += 1) {
        const s0 = samples[k].point;
        if ((midX - s0.x) ** 2 + (midZ - s0.z) ** 2 > 900) continue;
        const s1 = samples[(k + 1) % n].point;
        const dx = s1.x - s0.x;
        const dz = s1.z - s0.z;
        const lenSq = dx * dx + dz * dz;
        const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((midX - s0.x) * dx + (midZ - s0.z) * dz) / lenSq)) : 0;
        const dSq = (midX - (s0.x + dx * t)) ** 2 + (midZ - (s0.z + dz * t)) ** 2;
        if (dSq < pitWallClearSq) {
          clearOfMain = false;
          break;
        }
      }
      if (!clearOfMain) continue;
      const segDx = p1x - p0x;
      const segDz = p1z - p0z;
      const yaw = Math.atan2(segDx, segDz);
      const segLen = Math.hypot(segDx, segDz) + 0.16;
      dummy.position.set(midX, (a.point.y + b.point.y) * 0.5 + 0.54, midZ);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(0.46, 1.12, segLen);
      dummy.updateMatrix();
      wallTransforms.push(dummy.matrix.clone());
    }
  }

  function addInstanced(geo, mat, mats, cast = true) {
    if (!mats.length) return null;
    const cellBuckets = new Map();
    for (const m of mats) {
      const key = `${Math.round(m.elements[12] / 220)},${Math.round(m.elements[14] / 220)}`;
      let arr = cellBuckets.get(key);
      if (!arr) {
        arr = [];
        cellBuckets.set(key, arr);
      }
      arr.push(m);
    }
    let lastInst = null;
    for (const bucket of cellBuckets.values()) {
      const inst = new THREE.InstancedMesh(geo, mat, bucket.length);
      bucket.forEach((m, idx) => inst.setMatrixAt(idx, m));
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = cast;
      inst.receiveShadow = true;
      inst.computeBoundingSphere();
      inst.frustumCulled = true;
      group.add(inst);
      lastInst = inst;
    }
    return lastInst;
  }

  const fencePlaneGeo = new THREE.PlaneGeometry(1, 1);
  fencePlaneGeo.rotateY(Math.PI * 0.5);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), railMat, railTransforms, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), wallMat, wallTransforms, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), postMat, postTransforms, false);
  addInstanced(fencePlaneGeo, fenceMat, fenceTransforms, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), postMat, fencePostTransforms, false);

  if (tyreTransforms.length > 0) {
    const tyreInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.5, 12),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }),
      tyreTransforms.length
    );
    tyreTransforms.forEach((m, idx) => {
      tyreInst.setMatrixAt(idx, m);
      tyreInst.setColorAt(idx, tyreColors[idx]);
    });
    tyreInst.instanceMatrix.needsUpdate = true;
    if (tyreInst.instanceColor) tyreInst.instanceColor.needsUpdate = true;
    tyreInst.castShadow = false;
    tyreInst.computeBoundingSphere();
    tyreInst.frustumCulled = true;
    group.add(tyreInst);
  }

  // Trackside Marshal Flag Posts (Sand3D multi-part GLB instanced when loaded; primitive fallback for tests)
  if (marshalPositions.length > 0) {
    const marshalAsset = getLoadedStadiumAsset('marshal_booth');
    if (marshalAsset?.parts?.length) {
      for (const part of marshalAsset.parts) {
        const inst = new THREE.InstancedMesh(part.geo, part.mat, marshalPositions.length);
        marshalPositions.forEach((mp, idx) => {
          dummy.position.set(mp.x, mp.y - 0.05, mp.z);
          dummy.rotation.set(0, mp.yaw, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = false;
        inst.receiveShadow = true;
        inst.computeBoundingSphere();
        inst.frustumCulled = true;
        group.add(inst);
      }
    } else {
      const hutGeo = new THREE.BoxGeometry(2.1, 2.3, 2.1);
      const hutMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65 });
      const hutRoofMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.5 });
      const huts = new THREE.InstancedMesh(hutGeo, hutMat, marshalPositions.length);
      const roofs = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.25, 2.5), hutRoofMat, marshalPositions.length);
      marshalPositions.forEach((mp, idx) => {
        dummy.position.set(mp.x, mp.y + 1.15, mp.z);
        dummy.rotation.set(0, mp.yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        huts.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(mp.x, mp.y + 2.4, mp.z);
        dummy.updateMatrix();
        roofs.setMatrixAt(idx, dummy.matrix);
      });
      huts.instanceMatrix.needsUpdate = true;
      roofs.instanceMatrix.needsUpdate = true;
      huts.castShadow = false;
      group.add(huts, roofs);
    }
  }

  // Braking Distance Boards (deduplicated near key turns & batched per text into InstancedMeshes)
  const seenBoardSlots = new Set();
  const boardTransformsByText = new Map();
  distanceBoards.forEach(({ sample, distText }) => {
    const key = `${Math.round(sample.index / 3)}_${distText}`;
    if (seenBoardSlots.has(key)) return;
    seenBoardSlots.add(key);

    const yaw = Math.atan2(sample.flatTangent.x, sample.flatTangent.z);
    const outerSide = sample.signedCurvature <= 0 ? -1 : 1;
    const hw = sample.getBarrierHalfWidth(outerSide);
    const bx = sample.point.x + sample.right.x * outerSide * (hw + 1.1);
    const bz = sample.point.z + sample.right.z * outerSide * (hw + 1.1);
    // Skip if position overlaps an adjacent loop arm on tight chicanes
    const tooClose = samples.some((other) => {
      const dIdx = Math.abs(other.index - sample.index);
      if (dIdx < 16 || dIdx > samples.length - 16) return false;
      return (bx - other.point.x) ** 2 + (bz - other.point.z) ** 2 < 22 * 22;
    });
    if (tooClose) return;

    const edgeY = sample.point.y + sample.bankedRight.y * outerSide * hw;
    const terrainY = getTerrainOnlyHeightAt ? getTerrainOnlyHeightAt(bx, bz, sample.index) : edgeY;
    const boardY = Math.min(edgeY, terrainY) + 1.35;
    dummy.position.set(bx, boardY, bz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(1.0);
    dummy.updateMatrix();
    let list = boardTransformsByText.get(distText);
    if (!list) {
      list = [];
      boardTransformsByText.set(distText, list);
    }
    list.push(dummy.matrix.clone());
  });
  if (boardTransformsByText.size > 0) {
    const sharedBoardGeo = new THREE.BoxGeometry(1.15, 1.15, 0.08);
    for (const [distText, matrices] of boardTransformsByText.entries()) {
      if (!matrices.length) continue;
      const bTex = createDistanceBoardTexture(distText);
      const bMat = new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.45 });
      const bInst = new THREE.InstancedMesh(sharedBoardGeo, bMat, matrices.length);
      for (let idx = 0; idx < matrices.length; idx += 1) {
        bInst.setMatrixAt(idx, matrices[idx]);
      }
      bInst.instanceMatrix.needsUpdate = true;
      bInst.castShadow = false;
      bInst.receiveShadow = false;
      bInst.computeBoundingSphere();
      bInst.frustumCulled = true;
      group.add(bInst);
    }
  }

  // Track Lighting Towers & Stadium Masts (strictly outside clear outer edge & grounded cleanly on rendered embankment)
  const poleSpots = [];
  for (let i = 0; i < n; i += 28) {
    const s = samples[i];
    const side = s.signedCurvature <= 0 ? -1 : 1;
    const hw = s.getBarrierHalfWidth(side);
    const px = s.point.x + s.right.x * side * (hw + 1.8);
    const pz = s.point.z + s.right.z * side * (hw + 1.8);
    if (isExcludedFacilityFootprint(px, pz, preset)) continue;
    if (isPointClearOfOtherSegments(px, pz, i, samples, 22)) {
      const edgeY = s.point.y + s.bankedRight.y * side * hw;
      const groundY = getTerrainOnlyHeightAt ? Math.min(edgeY, getTerrainOnlyHeightAt(px, pz, i)) : edgeY;
      poleSpots.push({ s, side, hw, px, pz, baseY: groundY - 0.15 });
    }
  }
  const floodAsset = getLoadedStadiumAsset('floodlight_tower');
  let lampHeadMat = null;
  if (floodAsset?.parts?.length && poleSpots.length > 0) {
    const poleBuckets = new Map();
    for (const spot of poleSpots) {
      const key = `${Math.round(spot.px / 220)},${Math.round(spot.pz / 220)}`;
      let arr = poleBuckets.get(key);
      if (!arr) {
        arr = [];
        poleBuckets.set(key, arr);
      }
      arr.push(spot);
    }
    for (const bucket of poleBuckets.values()) {
      for (const part of floodAsset.parts) {
        if (/light/i.test(part.name)) lampHeadMat = part.mat;
        const inst = new THREE.InstancedMesh(part.geo, part.mat, bucket.length);
        bucket.forEach(({ s, side, px, pz, baseY }, idx) => {
          const aimYaw = Math.atan2(-s.right.x * side, -s.right.z * side);
          dummy.position.set(px, baseY, pz);
          dummy.rotation.set(0, aimYaw, 0);
          dummy.scale.setScalar(0.86);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = false;
        inst.receiveShadow = true;
        inst.computeBoundingSphere();
        if (inst.boundingSphere) inst.boundingSphere.radius += 14;
        inst.frustumCulled = true;
        group.add(inst);
      }
    }
  } else {
    const poleQuadBuckets = [[], [], [], []];
    for (const spot of poleSpots) {
      const qIdx = (spot.px >= 0 ? 1 : 0) + (spot.pz >= 0 ? 2 : 0);
      poleQuadBuckets[qIdx].push(spot);
    }
    lampHeadMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xfff3d1,
      emissiveIntensity: 0.95,
    });
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.26, 12.2, 8);
    const headGeo = new THREE.BoxGeometry(1.9, 0.36, 0.6);
    for (const bucket of poleQuadBuckets) {
      if (!bucket.length) continue;
      const poleInst = new THREE.InstancedMesh(poleGeo, postMat, bucket.length);
      const headInst = new THREE.InstancedMesh(headGeo, lampHeadMat, bucket.length);
      bucket.forEach(({ s, side, hw, px, pz, baseY }, idx) => {
        const yaw = Math.atan2(s.flatTangent.x, s.flatTangent.z);
        dummy.position.set(px, baseY + 5.8, pz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(s.point.x + s.right.x * side * (hw + 0.85), baseY + 11.8, s.point.z + s.right.z * side * (hw + 0.85));
        dummy.rotation.set(0, yaw + Math.PI * 0.5, 0);
        dummy.updateMatrix();
        headInst.setMatrixAt(idx, dummy.matrix);
      });
      poleInst.instanceMatrix.needsUpdate = true;
      headInst.instanceMatrix.needsUpdate = true;
      poleInst.computeBoundingSphere();
      headInst.computeBoundingSphere();
      poleInst.frustumCulled = true;
      headInst.frustumCulled = true;
      group.add(poleInst, headInst);
    }
  }

  // FIA Corner Apex Chevron Warning Boards outside sharp braking curves
  const chevronTexL = createApexChevronTexture(false);
  const chevronTexR = createApexChevronTexture(true);
  const chevronBoardsL = [];
  const chevronBoardsR = [];
  for (let i = 10; i < n - 10; i += 6) {
    const s = samples[i];
    if (s.curvature < 0.024) continue;
    const outerSide = s.signedCurvature <= 0 ? -1 : 1;
    if (s.isBarrierSuppressed?.(outerSide)) continue;
    const hw = s.getBarrierHalfWidth(outerSide);
    const cx = s.point.x + s.right.x * outerSide * (hw + 0.45);
    const cz = s.point.z + s.right.z * outerSide * (hw + 0.45);
    if (!isPointClearOfOtherSegments(cx, cz, i, samples, 10.5, 4)) continue;
    const yaw = Math.atan2(s.flatTangent.x, s.flatTangent.z);
    const chevY = s.point.y + s.bankedRight.y * outerSide * hw + 1.25;
    dummy.position.set(cx, chevY, cz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    if (s.signedCurvature > 0) chevronBoardsL.push(dummy.matrix.clone());
    else chevronBoardsR.push(dummy.matrix.clone());
  }
  const chevronGeo = new THREE.BoxGeometry(2.6, 1.1, 0.14);
  if (chevronBoardsL.length) {
    addInstanced(chevronGeo, new THREE.MeshStandardMaterial({ map: chevronTexL, roughness: 0.42 }), chevronBoardsL, false);
  }
  if (chevronBoardsR.length) {
    addInstanced(chevronGeo, new THREE.MeshStandardMaterial({ map: chevronTexR, roughness: 0.42 }), chevronBoardsR, false);
  }

  // Overhead Motorsport Sector Timing & Pedestrian Skybridge Portals
  const bridgeSpecs = [
    { frac: 0.41, brand: 'APEX VELOCITY', sub: 'SECTOR 2 · TELEMETRY', bg: '#0f172a', accent: '#f59e0b' },
    { frac: 0.74, brand: 'GT3 SERIES', sub: 'SECTOR 3 · SPEED TRAP', bg: '#18181b', accent: '#e11d48' },
  ];
  const tunnels = preset?.tunnels || [];
  const bridgeAsset = getLoadedStadiumAsset('pedestrian_bridge');
  for (const bs of bridgeSpecs) {
    if (tunnels.some(([t0, t1]) => bs.frac >= t0 - 0.03 && bs.frac <= t1 + 0.03)) continue;
    let sIdx = Math.floor(bs.frac * n) % n;
    for (let probe = 0; probe < 36; probe += 1) {
      const cand = samples[sIdx];
      const hw = Math.max(cand.getBarrierHalfWidth(-1), cand.getBarrierHalfWidth(1)) + 1.4;
      const pLx = cand.point.x - cand.right.x * hw;
      const pLz = cand.point.z - cand.right.z * hw;
      const pRx = cand.point.x + cand.right.x * hw;
      const pRz = cand.point.z + cand.right.z * hw;
      const piersClear =
        !isExcludedFacilityFootprint(pLx, pLz, preset) &&
        !isExcludedFacilityFootprint(pRx, pRz, preset) &&
        isPointClearOfOtherSegments(pLx, pLz, sIdx, samples, 11.5, 10) &&
        isPointClearOfOtherSegments(pRx, pRz, sIdx, samples, 11.5, 10);
      if (Math.abs(cand.bankAngle) < 0.07 && piersClear) break;
      sIdx = (sIdx + 1) % n;
    }
    const s = samples[sIdx];
    const yaw = Math.atan2(s.flatTangent.x, s.flatTangent.z);
    const bridgeHalfW = Math.max(s.getBarrierHalfWidth(-1), s.getBarrierHalfWidth(1)) + 1.2;
    const portalGrp = new THREE.Group();
    portalGrp.position.set(s.point.x, s.point.y, s.point.z);
    portalGrp.rotation.y = yaw;

    if (bridgeAsset?.parts?.length) {
      const spanScaleX = Math.max(0.95, (bridgeHalfW + 1.2) / 14.0);
      portalGrp.userData.bridgeData = { x: s.point.x, y: s.point.y - 0.3, z: s.point.z, yaw, spanScaleX };
      if (!group.userData._bridgeList) group.userData._bridgeList = [];
      group.userData._bridgeList.push(portalGrp.userData.bridgeData);
      const spanTex = createSponsorBannerTexture(bs.brand, bs.sub, bs.bg, bs.accent);
      const bannerMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(bridgeHalfW * 1.45, 1.45),
        new THREE.MeshStandardMaterial({ map: spanTex, roughness: 0.38, metalness: 0.2 })
      );
      bannerMesh.position.set(0, 8.6, 1.82);
      portalGrp.add(bannerMesh);
      const bannerBack = bannerMesh.clone();
      bannerBack.position.set(0, 8.6, -1.82);
      bannerBack.rotation.y = Math.PI;
      portalGrp.add(bannerBack);
    } else {
      const legGeo = new THREE.BoxGeometry(0.75, 8.0, 0.9);
      for (const sx of [-bridgeHalfW, bridgeHalfW]) {
        const legGroundOffset = Math.min(0, s.bankedRight.y * sx) - 0.35;
        const leg = new THREE.Mesh(legGeo, postMat);
        leg.position.set(sx, 3.6 + legGroundOffset * 0.5, 0);
        leg.castShadow = true;
        portalGrp.add(leg);
      }
      const spanTex = createSponsorBannerTexture(bs.brand, bs.sub, bs.bg, bs.accent);
      const beam = new THREE.Mesh(
        new THREE.BoxGeometry(bridgeHalfW * 2 + 1.2, 1.85, 1.15),
        new THREE.MeshStandardMaterial({ map: spanTex, roughness: 0.38, metalness: 0.2 })
      );
      beam.position.set(0, 7.2, 0);
      beam.castShadow = true;
      portalGrp.add(beam);
    }
    group.add(portalGrp);
  }

  if (bridgeAsset?.parts?.length && group.userData._bridgeList?.length) {
    const bList = group.userData._bridgeList;
    delete group.userData._bridgeList;
    const bridgeBuckets = new Map();
    for (const b of bList) {
      const key = `${Math.round(b.x / 200)},${Math.round(b.z / 200)}`;
      let arr = bridgeBuckets.get(key);
      if (!arr) {
        arr = [];
        bridgeBuckets.set(key, arr);
      }
      arr.push(b);
    }
    for (const bucket of bridgeBuckets.values()) {
      for (const part of bridgeAsset.parts) {
        const bInst = new THREE.InstancedMesh(part.geo, part.mat, bucket.length);
        bucket.forEach((b, idx) => {
          dummy.position.set(b.x, b.y, b.z);
          dummy.rotation.set(0, b.yaw, 0);
          dummy.scale.set(b.spanScaleX, 1.0, 1.0);
          dummy.updateMatrix();
          bInst.setMatrixAt(idx, dummy.matrix);
        });
        bInst.instanceMatrix.needsUpdate = true;
        bInst.castShadow = false;
        bInst.receiveShadow = true;
        bInst.computeBoundingSphere();
        if (bInst.boundingSphere) bInst.boundingSphere.radius += 16;
        bInst.frustumCulled = true;
        group.add(bInst);
      }
    }
  }

  return { lampHeadMat };
}

/**
 * Stratified angular granite/limestone hillside rock outcrop (replaces faceted soccer-ball dodecahedron).
 */
function buildRockAssetGeometry() {
  const base = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = base.attributes.position;
  const colArr = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const strata = Math.sin(v.x * 2.6 + v.y * 3.8) * 0.14 + Math.cos(v.z * 3.1 - v.x * 2.2) * 0.11;
    const ridge = Math.abs(Math.sin(v.x * 1.9 - v.z * 2.3)) * 0.12;
    const disp = 0.86 + strata + ridge;
    v.multiplyScalar(disp);
    if (v.y < -0.18) v.y = -0.18 + (v.y + 0.18) * 0.35;
    pos.setXYZ(i, v.x, v.y, v.z);

    const topBias = Math.max(0, Math.min(1, v.y * 0.75 + 0.45));
    const mossMix = Math.max(0, Math.min(0.35, (v.y - 0.25) * 0.5));
    const baseShade = 0.54 + topBias * 0.44;
    colArr[i * 3] = baseShade * (1 - mossMix) + 0.44 * mossMix;
    colArr[i * 3 + 1] = baseShade * (1 - mossMix) + 0.50 * mossMix;
    colArr[i * 3 + 2] = baseShade * (1 - mossMix) + 0.34 * mossMix;
  }

  base.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  base.computeVertexNormals();
  base.computeBoundingSphere();
  return base;
}

/**
 * Builds natural landscape environment: realistic multi-species 4-tier LOD forest ecosystem,
 * understory shrubs & roadside grass, stratified rock outcrops, perimeter service access road, and distant mountains.
 */
export function buildLandscapeScenery(group, samples, preset, groundContext = null) {
  const getTerrainOnlyHeightAt =
    typeof groundContext === 'function' ? groundContext : groundContext?.getTerrainOnlyHeightAt || null;
  const getSurfaceInfoAt = typeof groundContext === 'object' ? groundContext?.getSurfaceInfoAt || null : null;
  const terrainGeo = typeof groundContext === 'object' ? groundContext?.terrainGeo || null : null;
  const shoulderGeo = typeof groundContext === 'object' ? groundContext?.shoulderGeo || null : null;
  const validRocks = [];
  const hillAmp = preset?.hillAmplitude ?? 1.05;
  const dummy = new THREE.Object3D();

  const forestCtrl = buildRealisticForestEnvironment(group, samples, preset, {
    isExcludedFacilityFootprint,
    getTerrainOnlyHeightAt,
    getSurfaceInfoAt,
    terrainGeo,
    shoulderGeo,
    onRockCandidate(tx, ty, tz, minDist, i) {
      if (validRocks.length < 340 && minDist >= 28 && (ty > 3.2 || minDist < 72) && seededRand(i, 79) > 0.66) {
        const rx = tx + (seededRand(i, 83) - 0.5) * 6;
        const rz = tz + (seededRand(i, 89) - 0.5) * 6;
        const ry = getTerrainOnlyHeightAt ? getTerrainOnlyHeightAt(rx, rz) : ty;
        validRocks.push({
          x: rx,
          y: ry - 0.42,
          z: rz,
          sx: 1.15 + seededRand(i, 91) * 2.3,
          sy: 0.65 + seededRand(i, 93) * 1.1,
          sz: 1.05 + seededRand(i, 95) * 2.0,
          rot: seededRand(i, 97) * Math.PI * 2,
          tint: seededRand(i, 101),
        });
      }
    },
  });

  // Stratified Granite / Limestone Hillside Boulder Outcrops (Sand3D GLBs when loaded, procedural fallback for headless tests)
  const sceneryCullBuckets = [];
  const registerSceneryBucket = (mesh, kind) => {
    if (!mesh.boundingSphere) mesh.computeBoundingSphere();
    const bs = mesh.boundingSphere;
    if (!bs) return;
    sceneryCullBuckets.push({
      mesh,
      kind,
      cx: bs.center.x,
      cy: bs.center.y,
      cz: bs.center.z,
      radius: bs.radius,
    });
  };
  let rockTex = null;
  if (validRocks.length > 0) {
    const s3dRock1 = getLoadedPropAsset('rock_01');
    const s3dRock2 = getLoadedPropAsset('rock_02');
    const scanBoulder1 = getLoadedPropAsset('boulder_scan_01');
    const scanBoulder2 = getLoadedPropAsset('boulder_scan_02');
    const rockTints = [new THREE.Color(0xb2aca0), new THREE.Color(0xc2bbb0), new THREE.Color(0x9e988d)];
    const scanRockTints = [new THREE.Color(0xf6f3ee), new THREE.Color(0xebe7df), new THREE.Color(0xffffff)];

    const loadedRocks = [scanBoulder1, scanBoulder2, s3dRock1, s3dRock2].filter(Boolean);
    if (loadedRocks.length > 0) {
      const rockVariants = loadedRocks;
      const rockBuckets = new Map();
      validRocks.forEach((r, idx) => {
        const vIdx = idx % rockVariants.length;
        const cellKey = `${vIdx}:${Math.round(r.x / 180)},${Math.round(r.z / 180)}`;
        let entry = rockBuckets.get(cellKey);
        if (!entry) {
          entry = { vIdx, items: [] };
          rockBuckets.set(cellKey, entry);
        }
        entry.items.push(r);
      });
      for (const { vIdx, items } of rockBuckets.values()) {
        const asset = rockVariants[vIdx];
        const isScan = asset === scanBoulder1 || asset === scanBoulder2;
        const palette = isScan ? scanRockTints : rockTints;
        const rockInst = new THREE.InstancedMesh(asset.geo, asset.mat, items.length);
        items.forEach((r, idx) => {
          dummy.position.set(r.x, r.y + (isScan ? 0.04 : 0.24), r.z);
          dummy.rotation.set(r.rot * 0.14, r.rot, r.rot * 0.10);
          dummy.scale.set(r.sx * 0.92, r.sy * 0.92, r.sz * 0.92);
          dummy.updateMatrix();
          rockInst.setMatrixAt(idx, dummy.matrix);
          rockInst.setColorAt(idx, palette[Math.floor((r.tint || 0) * palette.length) % palette.length]);
        });
        rockInst.instanceMatrix.needsUpdate = true;
        if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
        rockInst.receiveShadow = true;
        rockInst.computeBoundingSphere();
        rockInst.frustumCulled = true;
        registerSceneryBucket(rockInst, 'rock');
        group.add(rockInst);
      }
    } else {
      const rockGeo = buildRockAssetGeometry();
      rockTex = createRockTexture(256);
      const rockMat = new THREE.MeshStandardMaterial({
        map: rockTex,
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.04,
        envMapIntensity: 0.28,
      });
      const rockMap = new Map();
      for (const r of validRocks) {
        const key = `${Math.round(r.x / 180)},${Math.round(r.z / 180)}`;
        let list = rockMap.get(key);
        if (!list) {
          list = [];
          rockMap.set(key, list);
        }
        list.push(r);
      }
      for (const bucket of rockMap.values()) {
        const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, bucket.length);
        bucket.forEach((r, idx) => {
          dummy.position.set(r.x, r.y, r.z);
          dummy.rotation.set(r.rot * 0.25, r.rot, r.rot * 0.15);
          dummy.scale.set(r.sx, r.sy, r.sz);
          dummy.updateMatrix();
          rockInst.setMatrixAt(idx, dummy.matrix);
          rockInst.setColorAt(idx, rockTints[Math.floor((r.tint || 0) * rockTints.length) % rockTints.length]);
        });
        rockInst.instanceMatrix.needsUpdate = true;
        if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
        rockInst.receiveShadow = true;
        rockInst.computeBoundingSphere();
        rockInst.frustumCulled = true;
        registerSceneryBucket(rockInst, 'rock');
        group.add(rockInst);
      }
    }
  }

  // Sand3D & Photogrammetry Trackside Props (concrete_barrier_scan, track_barrier, Sand3D camera_platform & covered corner grandstand bays)
  const scanBarrierProp = getLoadedPropAsset('concrete_barrier_scan');
  const barrierProp = getLoadedPropAsset('track_barrier');
  const camAsset = getLoadedStadiumAsset('camera_platform');
  const bayAsset = getLoadedStadiumAsset('grandstand_bay');
  if (scanBarrierProp || barrierProp || camAsset || bayAsset) {
    const bucketByCell = (spots, cellSize = 180) => {
      const map = new Map();
      for (const sp of spots) {
        const key = `${Math.round(sp.x / cellSize)},${Math.round(sp.z / cellSize)}`;
        let arr = map.get(key);
        if (!arr) {
          arr = [];
          map.set(key, arr);
        }
        arr.push(sp);
      }
      return Array.from(map.values());
    };

    const placeTracksideInstanced = (asset, spots, { castShadow = false, kind = 'prop' } = {}) => {
      if (!asset || !spots.length) return;
      for (const bucket of bucketByCell(spots, 180)) {
        const inst = new THREE.InstancedMesh(asset.geo, asset.mat, bucket.length);
        bucket.forEach((sp, idx) => {
          dummy.position.set(sp.x, sp.y, sp.z);
          dummy.rotation.set(0, sp.yaw, 0);
          dummy.scale.set(sp.scale || 1, sp.scale || 1, sp.scale || 1);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = castShadow;
        inst.receiveShadow = true;
        inst.computeBoundingSphere();
        inst.frustumCulled = true;
        registerSceneryBucket(inst, kind);
        group.add(inst);
      }
    };

    const placeMultiPartTrackside = (asset, spots, kind = 'prop') => {
      if (!asset?.parts?.length || !spots.length) return;
      for (const bucket of bucketByCell(spots, 180)) {
        for (const part of asset.parts) {
          const inst = new THREE.InstancedMesh(part.geo, part.mat, bucket.length);
          bucket.forEach((sp, idx) => {
            dummy.position.set(sp.x, sp.y, sp.z);
            dummy.rotation.set(0, sp.yaw, 0);
            dummy.scale.set(sp.scale || 1, sp.scale || 1, sp.scale || 1);
            dummy.updateMatrix();
            inst.setMatrixAt(idx, dummy.matrix);
          });
          inst.instanceMatrix.needsUpdate = true;
          inst.castShadow = false;
          inst.receiveShadow = true;
          inst.computeBoundingSphere();
          inst.frustumCulled = true;
          registerSceneryBucket(inst, kind);
          group.add(inst);
        }
      }
    };

    if (scanBarrierProp || barrierProp) {
      const scanBarrierSpots = [];
      const barrierSpots = [];
      for (let i = 4; i < samples.length && (scanBarrierSpots.length + barrierSpots.length) < 42; i += 5) {
        const s = samples[i];
        const curv = s.signedCurvature || 0;
        if (Math.abs(curv) < 0.012) continue;
        const side = curv > 0 ? -1 : 1;
        const bhw = s.getBarrierHalfWidth ? s.getBarrierHalfWidth(side) : 14;
        const off = bhw + 1.85;
        const bx = s.point.x + s.right.x * side * off;
        const bz = s.point.z + s.right.z * side * off;
        if (isExcludedFacilityFootprint(bx, bz, preset)) continue;
        if (!isPointClearOfOtherSegments(bx, bz, i, samples, bhw + 1.4, 3)) continue;
        const by = (getTerrainOnlyHeightAt ? getTerrainOnlyHeightAt(bx, bz) : s.point.y) - 0.05;
        const tan = s.flatTangent || s.tangent || { x: 1, z: 0 };
        const yaw = Math.atan2(-tan.z, tan.x);
        if (scanBarrierProp && (i % 2 === 0 || !barrierProp)) {
          scanBarrierSpots.push({ x: bx, y: by, z: bz, yaw });
        } else if (barrierProp) {
          barrierSpots.push({ x: bx, y: by, z: bz, yaw });
        }
      }
      if (scanBarrierProp && scanBarrierSpots.length) placeTracksideInstanced(scanBarrierProp, scanBarrierSpots, { kind: 'prop' });
      if (barrierProp && barrierSpots.length) placeTracksideInstanced(barrierProp, barrierSpots, { kind: 'prop' });
    }

    if (camAsset) {
      const camSpots = [];
      const bStep = Math.max(12, Math.floor(samples.length / 10));
      for (let i = 10; i < samples.length && camSpots.length < 10; i += bStep) {
        const s = samples[i];
        const side = camSpots.length % 2 === 0 ? 1 : -1;
        const bhw = s.getBarrierHalfWidth ? s.getBarrierHalfWidth(side) : 14;
        const off = bhw + 4.4;
        const bx = s.point.x + s.right.x * side * off;
        const bz = s.point.z + s.right.z * side * off;
        if (isExcludedFacilityFootprint(bx, bz, preset)) continue;
        if (!isPointClearOfOtherSegments(bx, bz, i, samples, bhw + 3.4, 3)) continue;
        const by = (getTerrainOnlyHeightAt ? getTerrainOnlyHeightAt(bx, bz) : s.point.y) - 0.06;
        const yaw = Math.atan2(-s.right.x * side, -s.right.z * side);
        camSpots.push({ x: bx, y: by, z: bz, yaw });
      }
      placeMultiPartTrackside(camAsset, camSpots, 'prop');
    }

    if (bayAsset) {
      const standSpots = [];
      const gStep = Math.max(18, Math.floor(samples.length / 5));
      for (let i = 28; i < samples.length && standSpots.length < 5; i += gStep) {
        const s = samples[i];
        const side = standSpots.length % 2 === 0 ? 1 : -1;
        const bhw = s.getBarrierHalfWidth ? s.getBarrierHalfWidth(side) : 14;
        const off = bhw + 14.5;
        const sx = s.point.x + s.right.x * side * off;
        const sz = s.point.z + s.right.z * side * off;
        if (isExcludedFacilityFootprint(sx, sz, preset)) continue;
        if (!isPointClearOfOtherSegments(sx, sz, i, samples, bhw + 12.5, 6)) continue;
        const sy = (getTerrainOnlyHeightAt ? getTerrainOnlyHeightAt(sx, sz) : s.point.y) - 0.10;
        const yaw = Math.atan2(-s.right.x * side, -s.right.z * side);
        standSpots.push({ x: sx, y: sy, z: sz, yaw, scale: 0.85 });
      }
      placeMultiPartTrackside(bayAsset, standSpots, 'building');
    }
  }

  // Outer Perimeter Service Road ring outside circuit (matching Reference 1 perimeter service lane)
  const svcPos = [];
  const svcIdx = [];
  const n = samples.length;
  for (let i = 0; i <= n; i += 4) {
    const s = samples[i % n];
    const lat = s.getBarrierHalfWidth(-1) + 4.8;
    const rx = s.point.x - s.right.x * lat;
    const rz = s.point.z - s.right.z * lat;
    const ry = isExcludedFacilityFootprint(rx, rz, preset)
      ? -0.45
      : getTerrainOnlyHeightAt
        ? getTerrainOnlyHeightAt(rx, rz, i % n) + 0.06
        : sampleTerrainHillHeight(rx, rz, lat, s.point.y, hillAmp, { hasStadiumBowl: preset?.hasStadiumBowl ?? true, hasDaytonaComplex: Boolean(preset?.hasDaytonaComplex) }) + 0.08;
    svcPos.push(
      rx - s.right.x * 1.9, ry, rz - s.right.z * 1.9,
      rx + s.right.x * 1.9, ry, rz + s.right.z * 1.9
    );
  }
  const ringPts = svcPos.length / 6;
  for (let i = 0; i < ringPts - 1; i += 1) {
    const a = i * 2;
    svcIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const svcGeo = new THREE.BufferGeometry();
  svcGeo.setAttribute('position', new THREE.Float32BufferAttribute(svcPos, 3));
  svcGeo.setIndex(svcIdx);
  svcGeo.computeVertexNormals();
  const svcMesh = new THREE.Mesh(
    svcGeo,
    new THREE.MeshStandardMaterial({ color: 0x545d69, roughness: 0.85 })
  );
  svcMesh.receiveShadow = true;
  group.add(svcMesh);

  // Continuous sculpted distant atmospheric mountain range horizon wrapping full 4 km basin
  const mtnAngSegs = 96;
  const mtnRadSegs = 4;
  const mtnRadii = [940, 1120, 1340, 1580];
  const mtnPos = [];
  const mtnColors = [];
  const mtnIdx = [];
  const mBaseCol = new THREE.Color(0x4a738d);
  const mPeakCol = new THREE.Color(0x7ca2bf);
  const mTmpCol = new THREE.Color();

  for (let r = 0; r < mtnRadSegs; r += 1) {
    const rad = mtnRadii[r];
    for (let a = 0; a <= mtnAngSegs; a += 1) {
      const ang = (a / mtnAngSegs) * Math.PI * 2;
      const mx = 40 + Math.cos(ang) * rad;
      const mz = -300 + Math.sin(ang) * rad;
      const ridgeProfile =
        r === 0
          ? 2.0
          : (Math.sin(ang * 5 + 0.4) * 32 +
              Math.cos(ang * 11 - 0.8) * 18 +
              Math.sin(ang * 23 + r * 1.7) * 10 +
              54) *
            (r === 1 ? 0.52 : r === 2 ? 1.0 : 0.78);
      const my = Math.max(-4, ridgeProfile * (preset.hillAmplitude || 1.0));
      mtnPos.push(mx, my, mz);
      const frac = Math.min(1, Math.max(0, (my - 10) / 90));
      mTmpCol.copy(mBaseCol).lerp(mPeakCol, frac);
      mtnColors.push(mTmpCol.r, mTmpCol.g, mTmpCol.b);
    }
  }
  const colsPerRing = mtnAngSegs + 1;
  for (let r = 0; r < mtnRadSegs - 1; r += 1) {
    for (let a = 0; a < mtnAngSegs; a += 1) {
      const i0 = r * colsPerRing + a;
      const i1 = i0 + 1;
      const i2 = i0 + colsPerRing;
      const i3 = i2 + 1;
      mtnIdx.push(i0, i1, i2, i1, i3, i2);
    }
  }
  const mtnGeo = new THREE.BufferGeometry();
  mtnGeo.setAttribute('position', new THREE.Float32BufferAttribute(mtnPos, 3));
  mtnGeo.setAttribute('color', new THREE.Float32BufferAttribute(mtnColors, 3));
  mtnGeo.setIndex(mtnIdx);
  mtnGeo.computeVertexNormals();
  group.add(
    new THREE.Mesh(
      mtnGeo,
      new THREE.MeshLambertMaterial({
        vertexColors: true,
        emissive: 0x1a222c,
      })
    )
  );

  let sceneryQuality = 'auto';
  let sceneryAdaptiveTier = 0;
  let lastScenX = Infinity;
  let lastScenZ = Infinity;
  let visibleSceneryBuckets = sceneryCullBuckets.length;

  const updateSceneryBuckets = (camX, camZ, force = false) => {
    if (!sceneryCullBuckets.length) return;
    if (!force && (camX - lastScenX) ** 2 + (camZ - lastScenZ) ** 2 < 16.0) return;
    lastScenX = camX;
    lastScenZ = camZ;
    const isLow = sceneryQuality === 'low' || (sceneryQuality === 'auto' && sceneryAdaptiveTier >= 3);
    const isHigh = sceneryQuality === 'high' || sceneryQuality === 'ultra';
    const rockDist = isLow ? 280 : isHigh ? 920 : 420;
    const propDist = isLow ? 240 : isHigh ? 760 : 360;
    const bldgDist = isLow ? 580 : 1200;
    let visCount = 0;
    for (const entry of sceneryCullBuckets) {
      const limit = entry.kind === 'rock' ? rockDist : entry.kind === 'building' ? bldgDist : propDist;
      const dist = Math.hypot(entry.cx - camX, entry.cz - camZ) - entry.radius;
      const vis = dist <= limit;
      entry.mesh.visible = vis;
      if (vis) visCount += 1;
    }
    visibleSceneryBuckets = visCount;
  };

  return {
    stats: forestCtrl.stats,
    prewarmShaders(renderer, scene, camera) {
      forestCtrl.prewarmShaders?.(renderer, scene, camera);
    },
    update(elapsedSeconds, cameraPos, cameraFwd = null, camera = null) {
      forestCtrl.update(elapsedSeconds, cameraPos, cameraFwd, camera);
      if (cameraPos) updateSceneryBuckets(cameraPos.x, cameraPos.z, false);
    },
    getCullingStats() {
      const fs = forestCtrl.getCullingStats?.() || null;
      return {
        forest: fs,
        sceneryBucketsTotal: sceneryCullBuckets.length,
        sceneryBucketsVisible: visibleSceneryBuckets,
      };
    },
    setQuality(level) {
      sceneryQuality = level || 'auto';
      if (level !== 'auto') sceneryAdaptiveTier = 0;
      forestCtrl.setQuality(level);
      updateSceneryBuckets(lastScenX, lastScenZ, true);
    },
    setAdaptiveTier(tier) {
      sceneryAdaptiveTier = Math.max(0, Math.min(3, Number(tier) || 0));
      forestCtrl.setAdaptiveTier?.(tier);
      updateSceneryBuckets(lastScenX, lastScenZ, true);
    },
    dispose() {
      forestCtrl.dispose();
      rockTex?.dispose();
    },
  };
}
