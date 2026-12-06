import * as THREE from 'three';
import {
  createApexChevronTexture,
  createArmcoTexture,
  createCatchFenceTexture,
  createDistanceBoardTexture,
  createFoliageTexture,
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

/**
 * Builds undulating natural landscape props: dense multi-species Pine & Broadleaf Oak woodlands,
 * low scrub bushes, roadside rock outcrops, perimeter service access roads, and distant mountains.
 */
export function buildLandscapeScenery(group, samples, preset) {
  const validTrees = [];
  const validRocks = [];
  const totalNeeded = preset?.treeCount ?? 1650;
  const hillAmp = preset?.hillAmplitude ?? 1.05;
  const hasBowl = preset?.hasStadiumBowl ?? true;

  // Build lush roadside woodland groves along track sightlines + ridge groves across the 4 km basin
  const groveCenters = [];
  const sampleStep = Math.max(1, Math.floor(samples.length / 52));
  for (let sIdx = 0, g = 0; sIdx < samples.length && g < 36; sIdx += sampleStep, g += 1) {
    const sp = samples[sIdx];
    const side = g % 2 === 0 ? 1 : -1;
    const off = 42 + seededRand(g, 311) * 58;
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
      // Cluster 75% of trees in natural groves (heavily lining trackside hills + ridge overlooks)
      const grove = groveCenters[i % groveCenters.length];
      const spreadA = seededRand(i, 11) * Math.PI * 2;
      const spreadR = Math.pow(seededRand(i, 23), 0.76) * (grove.nearRoad ? 42 : 78);
      tx = grove.x + Math.cos(spreadA) * spreadR;
      tz = grove.z + Math.sin(spreadA) * spreadR;
    } else {
      const ang = seededRand(i, 11) * Math.PI * 2;
      const rad = 80 + seededRand(i, 23) * 690;
      tx = 40 + Math.cos(ang) * rad;
      tz = -300 + Math.sin(ang) * rad;
    }

    if (isExcludedFacilityFootprint(tx, tz, hasBowl)) continue;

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
    if (minDist < 24.5) continue;

    const ty = sampleTerrainHillHeight(tx, tz, minDist, nearestY, hillAmp, { hasStadiumBowl: hasBowl });
    const scale = 0.90 + seededRand(i, 41) * 1.15;
    const kind = seededRand(i, 53);
    validTrees.push({
      x: tx,
      y: ty,
      z: tz,
      scale,
      type: kind > 0.46 ? 'pine' : kind > 0.14 ? 'oak' : 'bush',
      rot: seededRand(i, 67) * Math.PI * 2,
      tintRand: seededRand(i, 103),
    });

    // Scatter natural hillside & trackside granite rock outcrops
    if (validRocks.length < 360 && (ty > 3.2 || minDist < 72) && seededRand(i, 79) > 0.64) {
      validRocks.push({
        x: tx + (seededRand(i, 83) - 0.5) * 6,
        y: ty - 0.25,
        z: tz + (seededRand(i, 89) - 0.5) * 6,
        sx: 1.1 + seededRand(i, 91) * 2.4,
        sy: 0.75 + seededRand(i, 93) * 1.5,
        sz: 1.0 + seededRand(i, 95) * 2.1,
        rot: seededRand(i, 97) * Math.PI * 2,
        tint: seededRand(i, 101),
      });
    }
  }

  const barkMat = new THREE.MeshLambertMaterial({ color: 0x5c422c, emissive: 0x16100a });
  const pineCoreMat = new THREE.MeshLambertMaterial({ color: 0x2c5c26, emissive: 0x10220e });
  const oakCoreMat = new THREE.MeshLambertMaterial({ color: 0x3b762e, emissive: 0x142810 });

  const pineTex = createFoliageTexture(512, 'pine');
  const oakTex = createFoliageTexture(512, 'oak');
  const bushTex = createFoliageTexture(512, 'bush');

  const pineMat = new THREE.MeshLambertMaterial({ map: pineTex, alphaTest: 0.36, side: THREE.DoubleSide, emissive: 0x1a3415 });
  const oakMat = new THREE.MeshLambertMaterial({ map: oakTex, alphaTest: 0.36, side: THREE.DoubleSide, emissive: 0x1d3a17 });
  const bushMat = new THREE.MeshLambertMaterial({ map: bushTex, alphaTest: 0.36, side: THREE.DoubleSide, emissive: 0x1e3b17 });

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
    new THREE.Color(0xe7f4cf),
    new THREE.Color(0xd2e9ad),
    new THREE.Color(0xf2e4b8),
    new THREE.Color(0xbfe0a5),
  ];

  const trunkGeoPine = new THREE.CylinderGeometry(0.14, 0.42, 7.6, 6);
  const coreGeoPine = new THREE.ConeGeometry(0.92, 5.4, 7);
  const boughGeoPine = new THREE.PlaneGeometry(5.6, 5.2);
  const trunkGeoOak = new THREE.CylinderGeometry(0.24, 0.56, 4.8, 6);
  const coreGeoOak = new THREE.DodecahedronGeometry(1.38, 1);
  const crownGeoOak = new THREE.PlaneGeometry(6.2, 5.2);
  const bushCardGeo = new THREE.PlaneGeometry(3.2, 2.3);
  const oakOffsets = [
    [0, 5.4, 0],
    [1.1, 4.8, 0.8],
    [-1.0, 5.0, -0.9],
    [0, 6.2, 0.1],
  ];

  for (const qTrees of treeGroups) {
    if (!qTrees.length) continue;
    const pines = qTrees.filter((t) => t.type === 'pine');
    const oaks = qTrees.filter((t) => t.type === 'oak');
    const bushes = qTrees.filter((t) => t.type === 'bush');

    if (pines.length > 0) {
      const trunkInst = new THREE.InstancedMesh(trunkGeoPine, barkMat, pines.length);
      const coreInst = new THREE.InstancedMesh(coreGeoPine, pineCoreMat, pines.length);
      const boughsPerTree = 4;
      const boughInst = new THREE.InstancedMesh(boughGeoPine, pineMat, pines.length * boughsPerTree);

      pines.forEach((p, idx) => {
        const tint = paletteTints[Math.floor(p.tintRand * paletteTints.length) % paletteTints.length];
        dummy.position.set(p.x, p.y + 3.6 * p.scale, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, p.y + 5.8 * p.scale, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        coreInst.setMatrixAt(idx, dummy.matrix);
        coreInst.setColorAt(idx, tint);

        for (let b = 0; b < boughsPerTree; b += 1) {
          const tier = Math.floor(b / 2);
          const yOff = (3.3 + tier * 2.8) * p.scale;
          const wScale = (1.24 - tier * 0.34) * p.scale;
          dummy.position.set(p.x, p.y + yOff, p.z);
          dummy.rotation.set(0.14, p.rot + (b % 2) * (Math.PI * 0.5) + tier * 0.42, 0);
          dummy.scale.set(wScale, wScale, wScale);
          dummy.updateMatrix();
          const bIdx = idx * boughsPerTree + b;
          boughInst.setMatrixAt(bIdx, dummy.matrix);
          boughInst.setColorAt(bIdx, tint);
        }
      });
      trunkInst.computeBoundingSphere();
      coreInst.computeBoundingSphere();
      boughInst.computeBoundingSphere();
      if (coreInst.instanceColor) coreInst.instanceColor.needsUpdate = true;
      if (boughInst.instanceColor) boughInst.instanceColor.needsUpdate = true;
      registerSceneryInst(trunkInst, 1);
      registerSceneryInst(coreInst, 1);
      registerSceneryInst(boughInst, boughsPerTree);
      group.add(trunkInst, coreInst, boughInst);
    }

    if (oaks.length > 0) {
      const trunkInst = new THREE.InstancedMesh(trunkGeoOak, barkMat, oaks.length);
      const coreInst = new THREE.InstancedMesh(coreGeoOak, oakCoreMat, oaks.length);
      const cardsPerOak = oakOffsets.length;
      const crownInst = new THREE.InstancedMesh(crownGeoOak, oakMat, oaks.length * cardsPerOak);

      oaks.forEach((p, idx) => {
        const tint = paletteTints[Math.floor(p.tintRand * paletteTints.length) % paletteTints.length];
        dummy.position.set(p.x, p.y + 2.3 * p.scale, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, p.y + 5.3 * p.scale, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.set(1.25 * p.scale, 0.85 * p.scale, 1.25 * p.scale);
        dummy.updateMatrix();
        coreInst.setMatrixAt(idx, dummy.matrix);
        coreInst.setColorAt(idx, tint);

        for (let c = 0; c < cardsPerOak; c += 1) {
          const [ox, oy, oz] = oakOffsets[c];
          dummy.position.set(p.x + ox * p.scale, p.y + oy * p.scale, p.z + oz * p.scale);
          dummy.rotation.set((c % 3 - 1) * 0.38, p.rot + c * 0.78, (c % 2) * 0.25);
          dummy.scale.setScalar(p.scale * (0.88 + (c % 3) * 0.12));
          dummy.updateMatrix();
          const cIdx = idx * cardsPerOak + c;
          crownInst.setMatrixAt(cIdx, dummy.matrix);
          crownInst.setColorAt(cIdx, tint);
        }
      });
      trunkInst.computeBoundingSphere();
      coreInst.computeBoundingSphere();
      crownInst.computeBoundingSphere();
      if (coreInst.instanceColor) coreInst.instanceColor.needsUpdate = true;
      if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
      registerSceneryInst(trunkInst, 1);
      registerSceneryInst(coreInst, 1);
      registerSceneryInst(crownInst, cardsPerOak);
      group.add(trunkInst, coreInst, crownInst);
    }

    if (bushes.length > 0) {
      const cardsPerBush = 3;
      const bushInst = new THREE.InstancedMesh(bushCardGeo, bushMat, bushes.length * cardsPerBush);
      bushes.forEach((b, idx) => {
        const tint = paletteTints[Math.floor(b.tintRand * paletteTints.length) % paletteTints.length];
        for (let c = 0; c < cardsPerBush; c += 1) {
          dummy.position.set(b.x, b.y + 0.9 * b.scale, b.z);
          dummy.rotation.set(0.18, b.rot + c * (Math.PI / 3), 0);
          dummy.scale.setScalar(b.scale * 0.88);
          dummy.updateMatrix();
          const bIdx = idx * cardsPerBush + c;
          bushInst.setMatrixAt(bIdx, dummy.matrix);
          bushInst.setColorAt(bIdx, tint);
        }
      });
      bushInst.computeBoundingSphere();
      if (bushInst.instanceColor) bushInst.instanceColor.needsUpdate = true;
      registerSceneryInst(bushInst, cardsPerBush);
      group.add(bushInst);
    }
  }

  // Granite / Limestone Hillside Boulder Outcrops (380m cell frustum culled)
  if (validRocks.length > 0) {
    const rockGeo = new THREE.DodecahedronGeometry(1.0, 0);
    const rockMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x161411 });
    const rockTints = [new THREE.Color(0x7d766b), new THREE.Color(0x8e8679), new THREE.Color(0x6b6760)];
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
        dummy.rotation.set(r.rot * 0.3, r.rot, r.rot * 0.2);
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
