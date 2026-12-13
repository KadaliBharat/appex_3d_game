import * as THREE from 'three';
import {
  BARRIER_HALF_WIDTH,
  ROAD_HALF_WIDTH,
  TRACK_PRESETS,
  buildBankedRibbon,
  buildCircuitCoreData,
  getTrackPreset,
} from './circuitData.js';
import {
  createGravelTexture,
  createGreenRunoffTexture,
  createKerbTexture,
  createRoadMarkingsTexture,
  createSponsorBannerTexture,
} from './pbrTextures.js';
import { buildStadiumAndCrowds } from './stadiumCrowd.js';
import { buildLandscapeScenery, buildSafetyInfrastructure } from './environmentScenery.js';

export { TRACK_PRESETS, getTrackPreset, buildCircuitCoreData };

function buildTerrainMesh(terrainGeo, pbr) {
  // Realistic PBR alpine meadow terrain with multi-scale world-space macro turf/clover/earth breakup (zero repeating tiles)
  const mat = new THREE.MeshStandardMaterial({
    map: pbr?.grass?.map || null,
    normalMap: pbr?.grass?.normalMap || null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    vertexColors: true,
    color: 0xd9dfd2,
    roughness: 0.93,
    metalness: 0.0,
    envMapIntensity: 0.28,
  });
  mat.customProgramCacheKey = () => 'apex-terrain-macro-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTerrainXZ;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTerrainXZ = (modelMatrix * vec4(transformed, 1.0)).xz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTerrainXZ;')
      .replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        float _m1 = sin(vTerrainXZ.x * 0.017) * cos(vTerrainXZ.y * 0.019) * 0.5 + 0.5;
        float _m2 = sin(vTerrainXZ.x * 0.053 + 1.4) * sin(vTerrainXZ.y * 0.049 - 0.7) * 0.5 + 0.5;
        vec3 _meadowTone = mix(vec3(0.84, 0.89, 0.77), vec3(1.06, 1.01, 0.88), clamp(_m1 * 0.65 + _m2 * 0.35, 0.0, 1.0));
        diffuseColor.rgb *= _meadowTone;
        `
      );
  };

  const mesh = new THREE.Mesh(terrainGeo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Vaulted concrete highway tunnel bores, stone portal headers, ceiling LED strips, and point lighting.
 */
function buildTunnels(group, samples, tunnelSegments, pbr) {
  if (!tunnelSegments?.length) return;

  const innerConcreteMat = new THREE.MeshStandardMaterial({
    map: pbr?.concrete?.map || null,
    normalMap: pbr?.concrete?.normalMap || null,
    color: 0x626c7c,
    emissive: 0x453726,
    emissiveIntensity: 0.68,
    roughness: 0.82,
    side: THREE.DoubleSide,
  });
  const portalMat = new THREE.MeshStandardMaterial({
    map: pbr?.concrete?.map || null,
    color: 0x64748b,
    roughness: 0.78,
  });
  const lampStripMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffd584,
    emissiveIntensity: 3.6,
    roughness: 0.25,
  });

  const archHalfW = BARRIER_HALF_WIDTH + 0.65;
  const archHeight = 7.6;
  const archSegs = 12;

  for (const seg of tunnelSegments) {
    const startIdx = seg.startIdx;
    const endIdx = seg.endIdx;
    const count = endIdx - startIdx + 1;
    if (count < 4) continue;

    const positions = [];
    const uvs = [];
    const indices = [];

    for (let k = 0; k < count; k += 1) {
      const s = samples[startIdx + k];
      const vCoord = k * 0.25;
      for (let a = 0; a <= archSegs; a += 1) {
        const frac = a / archSegs;
        const theta = Math.PI * (1 - frac);
        const lateral = Math.cos(theta) * archHalfW;
        const height = Math.max(-0.2, Math.sin(theta) * archHeight);
        positions.push(
          s.point.x + s.right.x * lateral,
          s.point.y + height,
          s.point.z + s.right.z * lateral
        );
        uvs.push(frac * 3, vCoord);
      }
    }

    const ringCols = archSegs + 1;
    for (let k = 0; k < count - 1; k += 1) {
      for (let a = 0; a < archSegs; a += 1) {
        const i0 = k * ringCols + a;
        const i1 = i0 + 1;
        const i2 = i0 + ringCols;
        const i3 = i2 + 1;
        indices.push(i0, i2, i1, i1, i2, i3);
      }
    }

    const tunnelGeo = new THREE.BufferGeometry();
    tunnelGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    tunnelGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    tunnelGeo.setIndex(indices);
    tunnelGeo.computeVertexNormals();

    const shellMesh = new THREE.Mesh(tunnelGeo, innerConcreteMat);
    shellMesh.castShadow = true;
    shellMesh.receiveShadow = true;
    group.add(shellMesh);

    for (const portalIdx of [startIdx, endIdx]) {
      const ps = samples[portalIdx];
      const yaw = Math.atan2(ps.flatTangent.x, ps.flatTangent.z);
      const portal = new THREE.Mesh(new THREE.BoxGeometry(archHalfW * 2.15, 2.2, 2.6), portalMat);
      portal.position.set(ps.point.x, ps.point.y + archHeight + 0.5, ps.point.z);
      portal.rotation.y = yaw;
      portal.castShadow = true;
      group.add(portal);
    }

    const lampIndices = [];
    for (let k = startIdx + 2; k <= endIdx - 2; k += 6) lampIndices.push(k);
    if (lampIndices.length > 0) {
      const stripGeo = new THREE.BoxGeometry(0.45, 0.14, 2.8);
      const stripInst = new THREE.InstancedMesh(stripGeo, lampStripMat, lampIndices.length);
      const d = new THREE.Object3D();
      lampIndices.forEach((si, idx) => {
        const s = samples[si];
        d.position.set(s.point.x, s.point.y + archHeight - 0.35, s.point.z);
        d.rotation.set(0, Math.atan2(s.flatTangent.x, s.flatTangent.z), 0);
        d.updateMatrix();
        stripInst.setMatrixAt(idx, d.matrix);
      });
      stripInst.instanceMatrix.needsUpdate = true;
      stripInst.computeBoundingSphere();
      group.add(stripInst);
    }
  }
}

/**
 * Generates the complete International Grand Prix circuit, banked tarmac, rubber wear &
 * braking markings, green FIA runoff, gravel traps, chamfered kerbs, stadium bowls with
 * GPU-animated crowds, catch fencing, tunnels, and varied terrain scenery.
 */
export function createCircuit(scene, pbrTextures = null, trackId = 'gp-circuit') {
  const group = new THREE.Group();
  scene.add(group);

  const core = buildCircuitCoreData(trackId);
  const {
    preset,
    samples,
    pitSamples,
    pitLaneGeo,
    terrainGeo,
    asphaltGeo,
    shoulderGeo,
    kerbGeo,
    greenRunoffGeo,
    gravelGeo,
    tunnelSegments,
    gridSlots,
    finishSampleIdx,
    finishLine,
  } = core;
  const finishX = finishLine.x;
  const finishZ = finishLine.z;
  const finishSample = samples[finishSampleIdx] || samples[0];
  const finishYaw = Math.atan2(finishSample.flatTangent.x, finishSample.flatTangent.z);

  // 1. Undulating PBR Terrain
  const terrainMesh = buildTerrainMesh(terrainGeo, pbrTextures);
  const defaultTerrainMat = terrainMesh.material;
  let debugTerrainMat = null;
  group.add(terrainMesh);

  // 2. Main PBR Racing Tarmac Ribbon + Rubber/Cracks/Line Markings Overlay + Pit Lane Road
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: pbrTextures?.asphalt?.map || null,
    normalMap: pbrTextures?.asphalt?.normalMap || null,
    roughnessMap: pbrTextures?.asphalt?.roughnessMap || null,
    color: pbrTextures?.asphalt?.map ? preset.asphaltTint : 0x242933,
    roughness: 0.80,
    metalness: 0.0,
    envMapIntensity: 0.42,
    normalScale: new THREE.Vector2(1.9, 1.9),
  });
  const roadMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const markingsTex = createRoadMarkingsTexture();
  let markingsMesh = null;
  if (markingsTex) {
    const markingsGeo = buildBankedRibbon(samples, () => [-ROAD_HALF_WIDTH, ROAD_HALF_WIDTH], 0.044, 4);
    const markingsMat = new THREE.MeshStandardMaterial({
      map: markingsTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      roughness: 0.74,
    });
    markingsMesh = new THREE.Mesh(markingsGeo, markingsMat);
    markingsMesh.receiveShadow = true;
    group.add(markingsMesh);
  }

  // Pit Entry, Pit Lane & Pit Exit Road Surface
  if (pitLaneGeo) {
    const pitMesh = new THREE.Mesh(pitLaneGeo, asphaltMat);
    pitMesh.receiveShadow = true;
    group.add(pitMesh);
  }

  // 3. Outer Verge Grass-Earth Transitional Shoulder
  const shoulderMat = new THREE.MeshStandardMaterial({
    map: pbrTextures?.hillside?.map || null,
    normalMap: pbrTextures?.hillside?.normalMap || null,
    normalScale: new THREE.Vector2(1.35, 1.35),
    color: 0xd0d4c6,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.28,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  const shoulderMesh = new THREE.Mesh(shoulderGeo, shoulderMat);
  shoulderMesh.receiveShadow = true;
  group.add(shoulderMesh);

  // 4. Painted FIA Emerald-Green Runoff Aprons & Raked Sand/Gravel Traps
  const greenRunoffTex = createGreenRunoffTexture();
  let greenMat = null;
  if (greenRunoffGeo) {
    greenMat = new THREE.MeshStandardMaterial({
      map: greenRunoffTex,
      roughness: 0.68,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const greenMesh = new THREE.Mesh(greenRunoffGeo, greenMat);
    greenMesh.receiveShadow = true;
    group.add(greenMesh);
  }

  const gravelTex = createGravelTexture();
  let gravelMat = null;
  if (gravelGeo) {
    gravelMat = new THREE.MeshStandardMaterial({
      map: gravelTex,
      roughness: 0.94,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const gravelMesh = new THREE.Mesh(gravelGeo, gravelMat);
    gravelMesh.receiveShadow = true;
    group.add(gravelMesh);
  }

  // 5. Raised Beveled / Weathered Red & White Apex & Exit Kerbs
  const kerbTex = createKerbTexture();
  let kerbMat = null;
  if (kerbGeo) {
    kerbMat = new THREE.MeshStandardMaterial({
      map: kerbTex,
      roughness: 0.62,
      metalness: 0.04,
    });
    const kerbMesh = new THREE.Mesh(kerbGeo, kerbMat);
    kerbMesh.receiveShadow = true;
    group.add(kerbMesh);
  }

  // 6. Start/Finish Checkered Line, 5-Bulb Countdown Gantry, and FIA Grid Boxes
  const checkCanvas = document.createElement('canvas');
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
  const checkTex = new THREE.CanvasTexture(checkCanvas);
  checkTex.colorSpace = THREE.SRGBColorSpace;

  const lineGeo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2 - 0.8, 3.0);
  lineGeo.rotateX(-Math.PI / 2);
  const finishLineMesh = new THREE.Mesh(
    lineGeo,
    new THREE.MeshStandardMaterial({ map: checkTex, roughness: 0.72 })
  );
  finishLineMesh.position.set(finishX, 0.048, finishZ);
  finishLineMesh.rotation.y = finishYaw;
  finishLineMesh.receiveShadow = true;
  group.add(finishLineMesh);

  const gantry = new THREE.Group();
  gantry.position.set(finishX, 0, finishZ);
  gantry.rotation.y = finishYaw - Math.PI / 2;
  const pylonMat = new THREE.MeshStandardMaterial({ color: 0x1e2532, metalness: 0.72, roughness: 0.35 });
  for (const gz of [-11.2, 11.2]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(1.2, 8.8, 1.2), pylonMat);
    leg.position.set(0, 4.4, gz);
    leg.castShadow = true;
    gantry.add(leg);
  }
  const spanTex = createSponsorBannerTexture(
    preset.name.toUpperCase(),
    preset.hasDaytonaComplex ? '3.56 MI ROLEX 24H ROAD COURSE' : 'INTERNATIONAL GRAND PRIX',
    '#0f172a',
    preset.hasDaytonaComplex ? '#f59e0b' : '#e11d48'
  );
  const beam = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 2.2, 24.0),
    new THREE.MeshStandardMaterial({ map: spanTex, roughness: 0.42 })
  );
  beam.position.set(0, 7.8, 0);
  beam.castShadow = true;
  gantry.add(beam);

  const startLightMats = [];
  for (let l = 0; l < 5; l += 1) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.9, 1.1), pylonMat);
    const lz = -4.4 + l * 2.2;
    pod.position.set(-1.25, 6.2, lz);
    gantry.add(pod);

    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0x2a0808,
      emissive: 0xff1e1e,
      emissiveIntensity: 0.0,
      roughness: 0.25,
    });
    startLightMats.push(bulbMat);
    const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.14, 16), bulbMat);
    bulb.rotation.z = Math.PI / 2;
    bulb.position.set(-1.5, 6.2, lz);
    gantry.add(bulb);
  }
  group.add(gantry);

  const gridMarkMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 });
  if (gridSlots.length > 0) {
    const gridGeo = new THREE.PlaneGeometry(1, 1);
    gridGeo.rotateX(-Math.PI / 2);
    const gridInst = new THREE.InstancedMesh(gridGeo, gridMarkMat, gridSlots.length * 3);
    const gDummy = new THREE.Object3D();
    let gIdx = 0;
    for (const slot of gridSlots) {
      const sYaw = slot.yaw ?? finishYaw;
      const fx = Math.sin(sYaw);
      const fz = Math.cos(sYaw);
      const rx = fz;
      const rz = -fx;
      gDummy.position.set(slot.x + fx * 2.35, 0.047, slot.z + fz * 2.35);
      gDummy.rotation.set(0, sYaw - Math.PI / 2, 0);
      gDummy.scale.set(0.16, 1, 2.1);
      gDummy.updateMatrix();
      gridInst.setMatrixAt(gIdx++, gDummy.matrix);

      for (const sgn of [-1, 1]) {
        gDummy.position.set(slot.x + fx * 1.65 + rx * sgn * 1.0, 0.047, slot.z + fz * 1.65 + rz * sgn * 1.0);
        gDummy.rotation.set(0, sYaw - Math.PI / 2, 0);
        gDummy.scale.set(1.4, 1, 0.16);
        gDummy.updateMatrix();
        gridInst.setMatrixAt(gIdx++, gDummy.matrix);
      }
    }
    gridInst.instanceMatrix.needsUpdate = true;
    group.add(gridInst);
  }

  // 7. Variable Safety Barriers, Concrete Walls, Catch Fencing, Tyre Stacks, Marshal Posts & Braking Signs
  const infra = buildSafetyInfrastructure(group, samples, preset, pbrTextures, pitSamples, core.getTerrainOnlyHeightAt);

  // 8. Mega Grandstands, Pit Complex, Foro Sol Stadium Bowl & 6,000+ GPU-Animated Spectators
  const sponsorTextures = [
    createSponsorBannerTexture('APEX TIRES', 'ULTRA GRIP SERIES', '#0f172a', '#ef4444'),
    createSponsorBannerTexture('VELOCE OILS', 'SYNTHETIC PRO', '#111827', '#f59e0b'),
    createSponsorBannerTexture('AEROX CARBON', 'MONOCOQUE LABS', '#18181b', '#38bdf8'),
    createSponsorBannerTexture('KINETIC FUEL', 'RACE SPEC 102', '#052e16', '#22c55e'),
  ];
  const stadiumCtrl = buildStadiumAndCrowds(group, samples, preset, pbrTextures, sponsorTextures);

  // 9. Vaulted Concrete & Overhead-Lit Tunnels
  buildTunnels(group, samples, tunnelSegments, pbrTextures);

  // 10. Natural Multi-Species Trees, Shrubs, Rocks, Perimeter Roads & Horizon Mountains
  const landscapeCtrl = buildLandscapeScenery(group, samples, preset, core.getTerrainOnlyHeightAt);

  return {
    ...core,
    group,
    startLightMats,
    totalSpectators: stadiumCtrl.totalSpectators,
    setStartLights(countLit) {
      for (let i = 0; i < startLightMats.length; i += 1) {
        startLightMats[i].emissiveIntensity = i < countLit ? 4.5 : 0.0;
      }
    },
    updateEnvironment(elapsedSeconds, crowdExcitement = 1.0, cameraPos = null) {
      stadiumCtrl.update(elapsedSeconds, crowdExcitement);
      landscapeCtrl?.update?.(elapsedSeconds, cameraPos);
    },
    prewarmShaders(renderer, camera) {
      landscapeCtrl?.prewarmShaders?.(renderer, group.parent || group, camera);
    },
    setQuality(level) {
      stadiumCtrl.setQuality(level);
      landscapeCtrl?.setQuality?.(level);
    },
    setAdaptiveTier(tier) {
      stadiumCtrl.setAdaptiveTier?.(tier);
      landscapeCtrl?.setAdaptiveTier?.(tier);
    },
    /**
     * Future-ready wet-weather / sunset surface material response hook.
     */
    setWeatherState({ rainIntensity = 0, lightingMode = 'daylight' } = {}) {
      const wetness = Math.max(0, Math.min(1, rainIntensity));
      asphaltMat.roughness = 0.80 - wetness * 0.58;
      asphaltMat.metalness = wetness * 0.24;
      asphaltMat.envMapIntensity = 0.42 + wetness * 1.45;
      if (infra?.lampHeadMat) {
        infra.lampHeadMat.emissiveIntensity = lightingMode === 'sunset' ? 2.8 : 0.95;
      }
    },
    setTrackDebugMode(enabled) {
      const dbg = Boolean(enabled);
      if (dbg && !debugTerrainMat) {
        debugTerrainMat = new THREE.MeshStandardMaterial({ color: 0x22a544, roughness: 0.95, metalness: 0.0 });
      }
      terrainMesh.material = dbg ? debugTerrainMat : defaultTerrainMat;
      if (markingsMesh) markingsMesh.visible = !dbg;
      asphaltMat.map = dbg ? null : (pbrTextures?.asphalt?.map || null);
      asphaltMat.normalMap = dbg ? null : (pbrTextures?.asphalt?.normalMap || null);
      asphaltMat.roughnessMap = dbg ? null : (pbrTextures?.asphalt?.roughnessMap || null);
      asphaltMat.color.setHex(dbg ? 0x2a2f3a : (pbrTextures?.asphalt?.map ? preset.asphaltTint : 0x242933));
      asphaltMat.needsUpdate = true;

      shoulderMat.map = dbg ? null : (pbrTextures?.hillside?.map || null);
      shoulderMat.normalMap = dbg ? null : (pbrTextures?.hillside?.normalMap || null);
      shoulderMat.color.setHex(dbg ? 0x38d962 : 0xd0d4c6);
      shoulderMat.needsUpdate = true;

      if (greenMat) {
        greenMat.map = dbg ? null : greenRunoffTex;
        greenMat.color.setHex(dbg ? 0x10b981 : 0xffffff);
        greenMat.needsUpdate = true;
      }
      if (gravelMat) {
        gravelMat.map = dbg ? null : gravelTex;
        gravelMat.color.setHex(dbg ? 0xd4a359 : 0xffffff);
        gravelMat.needsUpdate = true;
      }
      if (kerbMat) {
        kerbMat.map = dbg ? null : kerbTex;
        kerbMat.color.setHex(dbg ? 0xdc2626 : 0xffffff);
        kerbMat.needsUpdate = true;
      }
    },
    dispose() {
      landscapeCtrl?.dispose?.();
      defaultTerrainMat.dispose();
      debugTerrainMat?.dispose();
      group.traverse((obj) => {
        if (obj.geometry && !obj.geometry.userData?.sharedAsset) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !m.userData?.sharedAsset) m.dispose();
          }
        }
      });
      scene.remove(group);
    },
  };
}
