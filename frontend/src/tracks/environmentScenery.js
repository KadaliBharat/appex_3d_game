import * as THREE from 'three';
import {
  createApexChevronTexture,
  createArmcoTexture,
  createBarkTextures,
  createCatchFenceTexture,
  createDistanceBoardTexture,
  createFoliageTexture,
  createRockTexture,
  createSponsorBannerTexture,
} from './pbrTextures.js';
import { sampleTerrainHillHeight, seededRand } from './circuitData.js';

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
function isExcludedFacilityFootprint(x, z, hasStadiumBowl) {
  // Main pit + garages + grandstand pad around Z = 52..178
  if (x > -122 && x < 124 && z > 52 && z < 178) return true;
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
export function buildSafetyInfrastructure(group, samples, preset, pbr, pitSamples = []) {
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
      const segLen = Math.hypot(segDx, segDy, segDz) + 0.16;

      // Concrete dividing pit wall along X=-68..+78 is built seamlessly by stadiumCrowd without tall catch fencing
      if (side === -1 && s.point.z > 96 && s.point.x >= -68 && s.point.x <= 78) {
        continue;
      }

      // Pit straight & open Stadium outer perimeter get concrete FIA walls; keep tight inner chicane islands fence-free
      const onMainStraight = s.point.z > 96 && s.point.x > -104 && s.point.x < 108;
      const wideOuterStadiumWall =
        preset.hasStadiumBowl &&
        side === -1 &&
        s.point.x < -140 &&
        s.point.z > -32 &&
        s.point.z < 90 &&
        isPointClearOfOtherSegments(midX, midZ, i, samples, 24, 6);
      const nearConcreteZone = onMainStraight || wideOuterStadiumWall;

      if (nearConcreteZone) {
        dummy.position.set(midX, midY + 0.54, midZ);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(0.46, 1.12, segLen);
        dummy.updateMatrix();
        wallTransforms.push(dummy.matrix.clone());

        // Tall Catch Fencing above concrete barrier on high-crowd outer walls only
        const fenceLen = Math.hypot(segDx, segDy, segDz);
        dummy.position.set(midX, midY + 2.3, midZ);
        dummy.rotation.set(0, yaw + Math.PI * 0.5, 0);
        dummy.scale.set(fenceLen, 2.5, 1);
        dummy.updateMatrix();
        fenceTransforms.push(dummy.matrix.clone());

        if (i % 3 === 0) {
          dummy.position.set(p0x, p0y + 1.85, p0z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(0.14, 3.6, 0.14);
          dummy.updateMatrix();
          fencePostTransforms.push(dummy.matrix.clone());
        }
      } else {
        for (const railY of [0.36, 0.72]) {
          dummy.position.set(midX, midY + railY, midZ);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(0.18, 0.24, segLen);
          dummy.updateMatrix();
          railTransforms.push(dummy.matrix.clone());
        }
        if (i % 3 === 0) {
          dummy.position.set(p0x + s.right.x * side * 0.18, p0y + 0.48, p0z + s.right.z * side * 0.18);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(0.16, 0.96, 0.16);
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

    // Trackside Marshal Observation Posts every ~48 samples on a clear outer perimeter
    if (i % 48 === 20) {
      const side = s.signedCurvature <= 0 ? -1 : 1;
      const hw = s.getBarrierHalfWidth(side);
      const mx = s.point.x + s.right.x * side * (hw + 2.4);
      const mz = s.point.z + s.right.z * side * (hw + 2.4);
      if (isPointClearOfOtherSegments(mx, mz, i, samples, 22) && !isExcludedFacilityFootprint(mx, mz, preset.hasStadiumBowl)) {
        marshalPositions.push({
          x: mx,
          y: s.point.y,
          z: mz,
          yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z),
          side,
        });
      }
    }
  }

  // Outer south perimeter concrete wall along Pit Lane (connects cleanly into main straight outer barrier)
  if (pitSamples.length > 1) {
    const pitWallClearSq = 10.5 * 10.5;
    for (let p = 0; p < pitSamples.length - 1; p += 1) {
      const a = pitSamples[p];
      const b = pitSamples[p + 1];
      const p0x = a.point.x - a.right.x * 3.85;
      const p0z = a.point.z - a.right.z * 3.85;
      const p1x = b.point.x - b.right.x * 3.85;
      const p1z = b.point.z - b.right.z * 3.85;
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
      const key = `${Math.round(m.elements[12] / 260)},${Math.round(m.elements[14] / 260)}`;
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

  addInstanced(new THREE.BoxGeometry(1, 1, 1), railMat, railTransforms, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), wallMat, wallTransforms, false);
  addInstanced(new THREE.BoxGeometry(1, 1, 1), postMat, postTransforms, false);
  addInstanced(new THREE.PlaneGeometry(1, 1), fenceMat, fenceTransforms, false);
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

  // Trackside Marshal Flag Posts + Broadcast Camera Cranes
  if (marshalPositions.length > 0) {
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

  // Braking Distance Boards (deduplicated near key turns)
  const seenBoardSlots = new Set();
  distanceBoards.forEach(({ sample, distText }) => {
    const key = `${Math.round(sample.index / 3)}_${distText}`;
    if (seenBoardSlots.has(key)) return;
    seenBoardSlots.add(key);

    const bTex = createDistanceBoardTexture(distText);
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
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.15, 0.08),
      new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.45 })
    );
    board.position.set(bx, sample.point.y + 1.45, bz);
    board.rotation.y = yaw;
    group.add(board);
  });

  // Track Lighting Towers & Stadium Masts (strictly outside clear outer edge & grounded cleanly)
  const poleSpots = [];
  for (let i = 0; i < n; i += 28) {
    const s = samples[i];
    const side = s.signedCurvature <= 0 ? -1 : 1;
    const hw = s.getBarrierHalfWidth(side);
    const px = s.point.x + s.right.x * side * (hw + 1.8);
    const pz = s.point.z + s.right.z * side * (hw + 1.8);
    if (isExcludedFacilityFootprint(px, pz, preset.hasStadiumBowl)) continue;
    if (isPointClearOfOtherSegments(px, pz, i, samples, 22)) {
      poleSpots.push({ s, side, hw, px, pz });
    }
  }
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xfff3d1,
    emissiveIntensity: 0.95,
  });
  const poleGeo = new THREE.CylinderGeometry(0.14, 0.26, 12.2, 8);
  const headGeo = new THREE.BoxGeometry(1.9, 0.36, 0.6);
  const poleQuadBuckets = [[], [], [], []];
  for (const spot of poleSpots) {
    const qIdx = (spot.px >= 0 ? 1 : 0) + (spot.pz >= 0 ? 2 : 0);
    poleQuadBuckets[qIdx].push(spot);
  }
  for (const bucket of poleQuadBuckets) {
    if (!bucket.length) continue;
    const poleInst = new THREE.InstancedMesh(poleGeo, postMat, bucket.length);
    const headInst = new THREE.InstancedMesh(headGeo, lampHeadMat, bucket.length);
    bucket.forEach(({ s, side, hw, px, pz }, idx) => {
      const yaw = Math.atan2(s.flatTangent.x, s.flatTangent.z);
      dummy.position.set(px, s.point.y + 5.8, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(s.point.x + s.right.x * side * (hw + 0.85), s.point.y + 11.8, s.point.z + s.right.z * side * (hw + 0.85));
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
    dummy.position.set(cx, s.point.y + 1.35, cz);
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

  // Overhead Motorsport Sector Timing & Brand Bridge Portals
  const bridgeSpecs = [
    { frac: 0.41, brand: 'APEX VELOCITY', sub: 'SECTOR 2 · TELEMETRY', bg: '#0f172a', accent: '#f59e0b' },
    { frac: 0.74, brand: 'GT3 SERIES', sub: 'SECTOR 3 · SPEED TRAP', bg: '#18181b', accent: '#e11d48' },
  ];
  const tunnels = preset?.tunnels || [];
  for (const bs of bridgeSpecs) {
    if (tunnels.some(([t0, t1]) => bs.frac >= t0 - 0.03 && bs.frac <= t1 + 0.03)) continue;
    const sIdx = Math.floor(bs.frac * n) % n;
    const s = samples[sIdx];
    const yaw = Math.atan2(s.flatTangent.x, s.flatTangent.z);
    const bridgeHalfW = Math.max(s.getBarrierHalfWidth(-1), s.getBarrierHalfWidth(1)) + 1.2;
    const portalGrp = new THREE.Group();
    portalGrp.position.set(s.point.x, s.point.y, s.point.z);
    portalGrp.rotation.y = yaw;

    const legGeo = new THREE.BoxGeometry(0.75, 7.6, 0.9);
    for (const sx of [-bridgeHalfW, bridgeHalfW]) {
      const leg = new THREE.Mesh(legGeo, postMat);
      leg.position.set(sx, 3.8, 0);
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
    group.add(portalGrp);
  }

  return { lampHeadMat };
}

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

const _tmpTan = new THREE.Vector3();
const _tmpRef = new THREE.Vector3();
const _tmpSide = new THREE.Vector3();
const _tmpBi = new THREE.Vector3();
const _tmpColA = new THREE.Color();
const _tmpColB = new THREE.Color();
const _tmpColC = new THREE.Color();

/**
 * Extrudes an organic tapered trunk or limb tube along control points with root flare & vertex AO.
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
      // Organic fluted root flare at trunk base + subtle bark eccentricity along shaft
      const fluted = isRootRing
        ? 1.0 + (1 - i * 0.5) * 0.16 * Math.sin(ang * 4 + seed)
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

const _clEuler = new THREE.Euler();
const _clQuat = new THREE.Quaternion();
const _clVec = new THREE.Vector3();

/**
 * Appends an arched 3x3 curved foliage spray (Front + Back geometry sharing outward proxy-crown normals
 * and baked interior-to-tip Ambient Occlusion) so trees look lush & cohesive from all 360 angles.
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
    w = 2.4,
    h = 2.2,
    arch = 0.34,
    crownCenterY = 4.8,
    crownRadius = 2.8,
    aoInner = 0.42,
    aoOuter = 1.06,
    tintHex = 0xffffff,
  }
) {
  _clEuler.set(pitch, yaw, roll, 'YXZ');
  _clQuat.setFromEuler(_clEuler);
  _tmpColA.setHex(tintHex);

  const verts = [];
  for (let iy = 0; iy < 3; iy += 1) {
    const vf = iy * 0.5; // 0..1
    const lv = vf - 0.5; // -0.5..+0.5
    for (let ix = 0; ix < 3; ix += 1) {
      const uf = ix * 0.5;
      const lu = uf - 0.5;
      // Softly cupped parabolic dome instead of flat card
      const cupZ = (0.28 - (lu * lu + lv * lv) * 1.35) * arch;
      _clVec.set(lu * w, lv * h, cupZ).applyQuaternion(_clQuat);

      const wx = cx + _clVec.x;
      const wy = cy + _clVec.y;
      const wz = cz + _clVec.z;

      // Smoothed proxy-crown normal pointing outward + skyward around canopy volume
      const dx = wx;
      const dy = wy - crownCenterY;
      const dz = wz;
      let nx = dx * 0.86;
      let ny = dy * 1.12 + crownRadius * 0.42;
      let nz = dz * 0.86;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      const radial = Math.min(1, Math.hypot(dx, dy * 0.82, dz) / Math.max(0.5, crownRadius));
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
  }

  // Front face copy (9 verts)
  const frontBase = buf.pos.length / 3;
  for (const v of verts) {
    buf.pos.push(v.wx, v.wy, v.wz);
    buf.norm.push(v.nx, v.ny, v.nz);
    buf.uv.push(v.u, v.v);
    buf.col.push(v.r, v.g, v.b);
  }
  for (let iy = 0; iy < 2; iy += 1) {
    for (let ix = 0; ix < 2; ix += 1) {
      const a = frontBase + iy * 3 + ix;
      const b = a + 1;
      const c = a + 3;
      const d = c + 1;
      buf.idx.push(a, b, c, b, d, c);
    }
  }

  // Back face copy with IDENTICAL outward normal (gentle underside bounce, prevents black crush)
  const backBase = buf.pos.length / 3;
  for (const v of verts) {
    buf.pos.push(v.wx, v.wy, v.wz);
    buf.norm.push(v.nx, v.ny, v.nz);
    buf.uv.push(v.u, v.v);
    buf.col.push(v.r * 0.95, v.g * 0.96, v.b * 0.96);
  }
  for (let iy = 0; iy < 2; iy += 1) {
    for (let ix = 0; ix < 2; ix += 1) {
      const a = backBase + iy * 3 + ix;
      const b = a + 1;
      const c = a + 3;
      const d = c + 1;
      buf.idx.push(a, c, b, b, c, d);
    }
  }
}

/**
 * Alpine Spruce / Pine: slim curving grey-brown trunk anchored -0.55m underground + 7 tiers of cascading boughs.
 */
function buildPineAssetGeometries() {
  const trunkBuf = createEmptyGeoBuf();
  pushTaperedLimb(
    trunkBuf,
    [
      [0, -0.55, 0],
      [0.01, 0.25, 0.0],
      [0.03, 2.2, 0.02],
      [-0.02, 4.8, 0.04],
      [-0.04, 7.2, -0.02],
      [0.0, 8.6, 0.0],
    ],
    [0.24, 0.175, 0.13, 0.095, 0.05, 0.018],
    6,
    0x989c86,
    0xbdb2a4,
    2.2,
    11
  );
  // Short weathered lower conifer twigs tucked below lowest greenery tier
  for (let k = 0; k < 3; k += 1) {
    const a = k * 2.15 + 0.5;
    const by = 1.2 + k * 0.25;
    pushTaperedLimb(
      trunkBuf,
      [
        [0, by, 0],
        [Math.cos(a) * 0.42, by - 0.1, Math.sin(a) * 0.42],
      ],
      [0.038, 0.012],
      4,
      0x998e80,
      0x857a6d,
      1.2,
      k + 2
    );
  }

  const crownBuf = createEmptyGeoBuf();
  const tiers = [
    { y: 1.85, radius: 1.62, count: 6, sizeW: 2.75, sizeH: 2.05, pitch: 0.42, aoInner: 0.64 },
    { y: 2.85, radius: 1.48, count: 5, sizeW: 2.55, sizeH: 1.92, pitch: 0.40, aoInner: 0.67 },
    { y: 3.90, radius: 1.28, count: 5, sizeW: 2.30, sizeH: 1.78, pitch: 0.36, aoInner: 0.70 },
    { y: 4.95, radius: 1.06, count: 4, sizeW: 2.02, sizeH: 1.62, pitch: 0.32, aoInner: 0.74 },
    { y: 5.95, radius: 0.84, count: 4, sizeW: 1.72, sizeH: 1.45, pitch: 0.28, aoInner: 0.78 },
    { y: 6.95, radius: 0.60, count: 3, sizeW: 1.42, sizeH: 1.28, pitch: 0.24, aoInner: 0.82 },
    { y: 7.80, radius: 0.38, count: 3, sizeW: 1.12, sizeH: 1.08, pitch: 0.18, aoInner: 0.86 },
  ];
  tiers.forEach((tier, tIdx) => {
    for (let b = 0; b < tier.count; b += 1) {
      const ang = (b / tier.count) * Math.PI * 2 + tIdx * 0.72 + seededRand(tIdx * 13 + b, 3) * 0.35;
      const rJit = tier.radius * (0.85 + seededRand(tIdx * 17 + b, 5) * 0.3);
      pushArchedCluster(crownBuf, {
        cx: Math.cos(ang) * rJit,
        cy: tier.y + (seededRand(b, tIdx + 9) - 0.5) * 0.28,
        cz: Math.sin(ang) * rJit,
        yaw: -ang + Math.PI * 0.5,
        pitch: -0.62 + tier.pitch, // Sloping outward-downward boughs catch overhead skylight cleanly
        roll: (seededRand(tIdx + b, 19) - 0.5) * 0.26,
        w: tier.sizeW,
        h: tier.sizeH,
        arch: 0.38,
        crownCenterY: 5.0,
        crownRadius: 3.4,
        aoInner: tier.aoInner,
        aoOuter: 1.08,
      });
    }
    // Steep angled vertical cross-tuft bridging tiers cleanly when viewed horizontally from track level
    const vAng = tIdx * 1.18;
    pushArchedCluster(crownBuf, {
      cx: Math.cos(vAng) * tier.radius * 0.26,
      cy: tier.y + 0.35,
      cz: Math.sin(vAng) * tier.radius * 0.26,
      yaw: vAng,
      pitch: 0.14,
      roll: 0.12,
      w: tier.sizeW * 0.94,
      h: tier.sizeH * 1.04,
      arch: 0.28,
      crownCenterY: 5.0,
      crownRadius: 3.4,
      aoInner: tier.aoInner * 0.96,
      aoOuter: 1.04,
    });
  });

  // Irregular feathery crown spire at apex (no rigid cone tip)
  for (let s = 0; s < 3; s += 1) {
    pushArchedCluster(crownBuf, {
      cx: 0,
      cy: 8.45 + s * 0.32,
      cz: 0,
      yaw: s * 1.05,
      pitch: 0.08,
      roll: (s - 1) * 0.12,
      w: 0.96 - s * 0.14,
      h: 1.22 - s * 0.16,
      arch: 0.22,
      crownCenterY: 5.0,
      crownRadius: 3.4,
      aoInner: 0.84,
      aoOuter: 1.10,
    });
  }

  return { trunkGeo: finalizeGeoBuf(trunkBuf), crownGeo: finalizeGeoBuf(crownBuf) };
}

/**
 * Broadleaf European Oak: crooked root-flared trunk forking into 4 boughs tucked cleanly inside multi-lobe canopy.
 */
function buildOakAssetGeometries() {
  const trunkBuf = createEmptyGeoBuf();
  pushTaperedLimb(
    trunkBuf,
    [
      [0, -0.55, 0],
      [0.02, 0.28, -0.01],
      [0.06, 1.35, 0.04],
      [-0.03, 2.35, 0.07],
    ],
    [0.30, 0.21, 0.165, 0.135],
    6,
    0x9ea28a,
    0xc4b8a8,
    2.0,
    21
  );
  // Forked primary limbs kept shorter so tips tuck cleanly inside foliage dome rather than poking past edges
  const boughSpecs = [
    [0.72, 3.45, 0.50, 0.095],
    [-0.78, 3.55, 0.36, 0.092],
    [0.28, 3.75, -0.76, 0.090],
    [-0.36, 3.95, -0.28, 0.085],
  ];
  boughSpecs.forEach(([bx, by, bz, br], idx) => {
    pushTaperedLimb(
      trunkBuf,
      [
        [-0.02, 2.15, 0.05],
        [bx * 0.55, 2.9, bz * 0.55],
        [bx, by, bz],
      ],
      [br, br * 0.62, 0.024],
      5,
      0xb6aa9a,
      0x8e8376,
      1.6,
      30 + idx
    );
  });

  const crownBuf = createEmptyGeoBuf();
  const lobes = [
    { cx: 0, cy: 4.85, cz: 0, w: 3.15, h: 2.75, n: 6, r: 0.78 },
    { cx: 1.22, cy: 4.10, cz: 0.80, w: 2.72, h: 2.35, n: 5, r: 0.72 },
    { cx: -1.25, cy: 4.15, cz: 0.50, w: 2.68, h: 2.30, n: 5, r: 0.72 },
    { cx: 0.42, cy: 4.28, cz: -1.20, w: 2.72, h: 2.32, n: 5, r: 0.72 },
    { cx: -0.42, cy: 5.60, cz: -0.32, w: 2.55, h: 2.20, n: 4, r: 0.65 },
  ];
  let seedIdx = 0;
  for (const lobe of lobes) {
    for (let k = 0; k < lobe.n; k += 1) {
      seedIdx += 1;
      const a = (k / lobe.n) * Math.PI * 2 + seededRand(seedIdx, 7) * 0.55;
      const ox = lobe.cx + Math.cos(a) * lobe.r * (0.55 + seededRand(seedIdx, 11) * 0.55);
      const oy = lobe.cy + (seededRand(seedIdx, 13) - 0.45) * 1.15;
      const oz = lobe.cz + Math.sin(a) * lobe.r * (0.55 + seededRand(seedIdx, 17) * 0.55);
      pushArchedCluster(crownBuf, {
        cx: ox,
        cy: oy,
        cz: oz,
        yaw: a + seededRand(seedIdx, 19) * 0.9,
        pitch: (seededRand(seedIdx, 23) - 0.5) * 0.85,
        roll: (seededRand(seedIdx, 29) - 0.5) * 0.45,
        w: lobe.w * (0.88 + seededRand(seedIdx, 31) * 0.24),
        h: lobe.h * (0.88 + seededRand(seedIdx, 37) * 0.24),
        arch: 0.44,
        crownCenterY: 4.55,
        crownRadius: 3.05,
        aoInner: 0.65,
        aoOuter: 1.08,
      });
    }
  }

  return { trunkGeo: finalizeGeoBuf(trunkBuf), crownGeo: finalizeGeoBuf(crownBuf) };
}

/**
 * Slender Woodland Silver Birch: pale twin-forked grey-white bark stems & airy dappled crown.
 */
function buildBirchAssetGeometries() {
  const trunkBuf = createEmptyGeoBuf();
  pushTaperedLimb(
    trunkBuf,
    [
      [0, -0.55, 0],
      [-0.04, 0.35, 0.02],
      [-0.14, 2.2, 0.08],
      [-0.24, 4.4, 0.12],
      [-0.14, 6.5, 0.05],
    ],
    [0.18, 0.13, 0.10, 0.062, 0.02],
    6,
    0x888a80,
    0xf2efe8,
    2.4,
    41
  );
  pushTaperedLimb(
    trunkBuf,
    [
      [-0.03, 0.15, 0.02],
      [0.22, 1.8, -0.09],
      [0.40, 3.9, -0.18],
      [0.32, 5.7, -0.12],
    ],
    [0.11, 0.082, 0.05, 0.02],
    5,
    0x9b9c92,
    0xefece4,
    2.4,
    47
  );

  const crownBuf = createEmptyGeoBuf();
  for (let i = 0; i < 20; i += 1) {
    const t = i / 19;
    const ang = i * 2.39996;
    const rad = 0.45 + Math.sin(t * Math.PI) * 0.95;
    pushArchedCluster(crownBuf, {
      cx: Math.cos(ang) * rad,
      cy: 3.3 + t * 4.5 + (seededRand(i, 41) - 0.5) * 0.45,
      cz: Math.sin(ang) * rad,
      yaw: ang,
      pitch: (seededRand(i, 43) - 0.5) * 0.72,
      roll: (seededRand(i, 47) - 0.5) * 0.42,
      w: 2.02 - t * 0.50,
      h: 1.92 - t * 0.40,
      arch: 0.32,
      crownCenterY: 5.4,
      crownRadius: 2.65,
      aoInner: 0.68,
      aoOuter: 1.09,
    });
  }

  return { trunkGeo: finalizeGeoBuf(trunkBuf), crownGeo: finalizeGeoBuf(crownBuf) };
}

/**
 * Low Undergrowth Scrub Bush: hugs terrain slope (-0.25m root anchor) around trees & clearings.
 */
function buildBushAssetGeometry() {
  const buf = createEmptyGeoBuf();
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * Math.PI * 2 + seededRand(i, 61) * 0.4;
    const isTop = i >= 7;
    const rad = isTop ? 0.25 : 0.65;
    pushArchedCluster(buf, {
      cx: Math.cos(a) * rad,
      cy: isTop ? 0.96 : 0.48 + seededRand(i, 67) * 0.26,
      cz: Math.sin(a) * rad,
      yaw: a,
      pitch: (isTop ? -0.35 : 0.08) + (seededRand(i, 71) - 0.5) * 0.35,
      roll: (seededRand(i, 73) - 0.5) * 0.35,
      w: isTop ? 1.65 : 1.95,
      h: isTop ? 1.25 : 1.48,
      arch: 0.32,
      crownCenterY: 0.60,
      crownRadius: 1.60,
      aoInner: 0.66,
      aoOuter: 1.06,
    });
  }
  return finalizeGeoBuf(buf);
}

/**
 * Stratified angular granite/limestone hillside rock outcrop (replaces faceted soccer-ball dodecahedron).
 */
function buildRockAssetGeometry() {
  const base = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = base.attributes.position;
  const colArr = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    // Planar rock strata + asymmetrical boulder lobes
    const strata = Math.sin(v.x * 2.6 + v.y * 3.8) * 0.14 + Math.cos(v.z * 3.1 - v.x * 2.2) * 0.11;
    const ridge = Math.abs(Math.sin(v.x * 1.9 - v.z * 2.3)) * 0.12;
    const disp = 0.86 + strata + ridge;
    v.multiplyScalar(disp);
    if (v.y < -0.18) v.y = -0.18 + (v.y + 0.18) * 0.35; // Embedded ground skirt
    pos.setXYZ(i, v.x, v.y, v.z);

    // Darker recessed ground contact + subtle olive moss tint on upward crests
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
 * Builds undulating natural landscape props: multi-species Pine, Oak, Birch woodlands with forked trunks,
 * undergrowth scrub bushes, stratified rock outcrops, perimeter service access roads, and distant mountains.
 */
export function buildLandscapeScenery(group, samples, preset) {
  const validTrees = [];
  const validRocks = [];
  const totalNeeded = preset?.treeCount ?? 1650;
  const hillAmp = preset?.hillAmplitude ?? 1.05;
  const hasBowl = preset?.hasStadiumBowl ?? true;

  const isTreePlacementValid = (tx, tz) => {
    if (isExcludedFacilityFootprint(tx, tz, hasBowl)) return null;
    let minDistSq = Infinity;
    let nearestY = 0;
    for (let k = 0; k < samples.length; k += 4) {
      const sp = samples[k].point;
      const dx = tx - sp.x;
      const dz = tz - sp.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minDistSq) {
        minDistSq = d2;
        nearestY = sp.y;
      }
    }
    const minDist = Math.sqrt(minDistSq);
    if (minDist < 24.5) return null;
    const ty = sampleTerrainHillHeight(tx, tz, minDist, nearestY, hillAmp, { hasStadiumBowl: hasBowl });
    return { ty, minDist };
  };

  // Build lush roadside woodland groves along track sightlines + ridge groves across the 4 km basin
  const groveCenters = [];
  const sampleStep = Math.max(1, Math.floor(samples.length / 52));
  for (let sIdx = 0, g = 0; sIdx < samples.length && g < 36; sIdx += sampleStep, g += 1) {
    const sp = samples[sIdx];
    const side = g % 2 === 0 ? 1 : -1;
    const off = 40 + seededRand(g, 311) * 58;
    groveCenters.push({
      x: sp.point.x + sp.right.x * side * off,
      z: sp.point.z + sp.right.z * side * off,
      nearRoad: true,
    });
  }
  for (let g = 0; g < 26; g += 1) {
    const gAng = seededRand(g, 407) * Math.PI * 2;
    const gRad = 150 + seededRand(g, 411) * 580;
    groveCenters.push({ x: 40 + Math.cos(gAng) * gRad, z: -300 + Math.sin(gAng) * gRad, nearRoad: false });
  }

  for (let i = 0; i < totalNeeded * 6 && validTrees.length < totalNeeded; i += 1) {
    let tx;
    let tz;
    if (i % 4 !== 0) {
      const grove = groveCenters[i % groveCenters.length];
      const spreadA = seededRand(i, 11) * Math.PI * 2;
      const spreadR = Math.pow(seededRand(i, 23), 0.78) * (grove.nearRoad ? 42 : 78);
      tx = grove.x + Math.cos(spreadA) * spreadR;
      tz = grove.z + Math.sin(spreadA) * spreadR;
    } else {
      const ang = seededRand(i, 11) * Math.PI * 2;
      const rad = 80 + seededRand(i, 23) * 690;
      tx = 40 + Math.cos(ang) * rad;
      tz = -300 + Math.sin(ang) * rad;
    }

    const hit = isTreePlacementValid(tx, tz);
    if (!hit) continue;
    const { ty, minDist } = hit;

    const scale = 0.88 + seededRand(i, 41) * 1.02;
    const kind = seededRand(i, 53);
    // Higher hills favor Alpine Pines; meadow edges mix Broadleaf Oaks, Silver Birches, Pines & Shrubs
    let species;
    if (kind < 0.14) {
      species = 'bush';
    } else if (kind < (ty > 7.5 ? 0.64 : 0.54)) {
      species = 'pine';
    } else if (kind < 0.86) {
      species = 'oak';
    } else {
      species = 'birch';
    }

    validTrees.push({
      x: tx,
      y: ty,
      z: tz,
      scale,
      sxFactor: 0.90 + seededRand(i, 59) * 0.22,
      syFactor: 0.88 + seededRand(i, 61) * 0.24,
      type: species,
      rot: seededRand(i, 67) * Math.PI * 2,
      leanX: (seededRand(i, 71) - 0.5) * 0.08,
      leanZ: (seededRand(i, 73) - 0.5) * 0.08,
      tintRand: seededRand(i, 103),
    });

    // Ground prominent roadside trees with tucked companion scrub bushes so trunks nestle into turf
    if (species !== 'bush' && minDist < 95 && validTrees.length < totalNeeded - 1 && seededRand(i, 107) > 0.58) {
      const bAng = seededRand(i, 109) * Math.PI * 2;
      const bDist = 1.9 + seededRand(i, 113) * 1.6;
      const bx = tx + Math.cos(bAng) * bDist;
      const bz = tz + Math.sin(bAng) * bDist;
      const bHit = isTreePlacementValid(bx, bz);
      if (bHit) {
        validTrees.push({
          x: bx,
          y: bHit.ty,
          z: bz,
          scale: 0.72 + seededRand(i, 127) * 0.55,
          sxFactor: 1.05,
          syFactor: 0.88,
          type: 'bush',
          rot: seededRand(i, 131) * Math.PI * 2,
          leanX: 0,
          leanZ: 0,
          tintRand: seededRand(i, 137),
        });
      }
    }

    // Scatter natural embedded hillside & trackside stratified granite outcrops
    if (validRocks.length < 340 && (ty > 3.2 || minDist < 72) && seededRand(i, 79) > 0.66) {
      validRocks.push({
        x: tx + (seededRand(i, 83) - 0.5) * 6,
        y: ty - 0.35,
        z: tz + (seededRand(i, 89) - 0.5) * 6,
        sx: 1.15 + seededRand(i, 91) * 2.3,
        sy: 0.65 + seededRand(i, 93) * 1.1,
        sz: 1.05 + seededRand(i, 95) * 2.0,
        rot: seededRand(i, 97) * Math.PI * 2,
        tint: seededRand(i, 101),
      });
    }
  }

  const barkTex = createBarkTextures(256);
  const barkMat = new THREE.MeshStandardMaterial({
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.42,
  });

  const pineTex = createFoliageTexture(512, 'pine');
  const oakTex = createFoliageTexture(512, 'oak');
  const birchTex = createFoliageTexture(512, 'birch');
  const bushTex = createFoliageTexture(512, 'bush');

  const foliageOpts = (map) => ({
    map,
    alphaTest: 0.34,
    side: THREE.FrontSide,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.52,
  });

  const pineMat = new THREE.MeshStandardMaterial(foliageOpts(pineTex));
  const oakMat = new THREE.MeshStandardMaterial(foliageOpts(oakTex));
  const birchMat = new THREE.MeshStandardMaterial(foliageOpts(birchTex));
  const bushMat = new THREE.MeshStandardMaterial(foliageOpts(bushTex));

  const pineAssets = buildPineAssetGeometries();
  const oakAssets = buildOakAssetGeometries();
  const birchAssets = buildBirchAssetGeometries();
  const bushGeo = buildBushAssetGeometry();

  const treeBucketMap = new Map();
  for (const t of validTrees) {
    const key = `${Math.round(t.x / 380)},${Math.round(t.z / 380)}`;
    let list = treeBucketMap.get(key);
    if (!list) {
      list = [];
      treeBucketMap.set(key, list);
    }
    list.push(t);
  }
  const treeGroups = Array.from(treeBucketMap.values());
  const sceneryInsts = [];
  const registerSceneryInst = (inst, mult = 1) => {
    sceneryInsts.push({ inst, maxCount: inst.count, mult });
  };
  const dummy = new THREE.Object3D();
  const paletteTints = [
    new THREE.Color(0xffffff),
    new THREE.Color(0xf0f4df),
    new THREE.Color(0xe1ebd2),
    new THREE.Color(0xf5edd4),
    new THREE.Color(0xd2dfc2),
  ];

  const emitTreeSpecies = (list, assets, crownMat, hasTrunk = true) => {
    if (!list.length) return;
    const trunkInst = hasTrunk ? new THREE.InstancedMesh(assets.trunkGeo, barkMat, list.length) : null;
    const crownInst = new THREE.InstancedMesh(
      hasTrunk ? assets.crownGeo : assets,
      crownMat,
      list.length
    );

    list.forEach((p, idx) => {
      const tint = paletteTints[Math.floor(p.tintRand * paletteTints.length) % paletteTints.length];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.leanX, p.rot, p.leanZ, 'YXZ');
      dummy.scale.set(p.scale * p.sxFactor, p.scale * p.syFactor, p.scale * p.sxFactor);
      dummy.updateMatrix();
      if (trunkInst) trunkInst.setMatrixAt(idx, dummy.matrix);
      crownInst.setMatrixAt(idx, dummy.matrix);
      crownInst.setColorAt(idx, tint);
    });

    if (trunkInst) {
      trunkInst.instanceMatrix.needsUpdate = true;
      trunkInst.computeBoundingSphere();
      registerSceneryInst(trunkInst, 1);
      group.add(trunkInst);
    }
    crownInst.instanceMatrix.needsUpdate = true;
    crownInst.computeBoundingSphere();
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    registerSceneryInst(crownInst, 1);
    group.add(crownInst);
  };

  for (const qTrees of treeGroups) {
    if (!qTrees.length) continue;
    emitTreeSpecies(
      qTrees.filter((t) => t.type === 'pine'),
      pineAssets,
      pineMat,
      true
    );
    emitTreeSpecies(
      qTrees.filter((t) => t.type === 'oak'),
      oakAssets,
      oakMat,
      true
    );
    emitTreeSpecies(
      qTrees.filter((t) => t.type === 'birch'),
      birchAssets,
      birchMat,
      true
    );
    emitTreeSpecies(
      qTrees.filter((t) => t.type === 'bush'),
      bushGeo,
      bushMat,
      false
    );
  }

  // Stratified Granite / Limestone Hillside Boulder Outcrops (380m cell frustum culled)
  if (validRocks.length > 0) {
    const rockGeo = buildRockAssetGeometry();
    const rockTex = createRockTexture(256);
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockTex,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.28,
    });
    const rockTints = [new THREE.Color(0x9a9488), new THREE.Color(0xaba496), new THREE.Color(0x888378)];
    const rockMap = new Map();
    for (const r of validRocks) {
      const key = `${Math.round(r.x / 380)},${Math.round(r.z / 380)}`;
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
      group.add(rockInst);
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
    const minDist = lat;
    const ry = sampleTerrainHillHeight(rx, rz, minDist, s.point.y, hillAmp, { hasStadiumBowl: hasBowl }) + 0.08;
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
    new THREE.MeshStandardMaterial({ color: 0x454950, roughness: 0.88 })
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
  const mBaseCol = new THREE.Color(0x4b5c6e);
  const mPeakCol = new THREE.Color(0x6d7d8e);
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

  return {
    setQuality(level) {
      const ratio = level === 'low' ? 0.55 : level === 'medium' ? 0.90 : 1.0;
      for (const entry of sceneryInsts) {
        const groupCount = Math.max(1, Math.round(entry.maxCount / entry.mult));
        const keptGroups = Math.max(1, Math.min(groupCount, Math.round(groupCount * ratio)));
        entry.inst.count = Math.min(entry.maxCount, keptGroups * entry.mult);
      }
    },
  };
}
