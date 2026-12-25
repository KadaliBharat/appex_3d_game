import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

import { buildCircuitCoreData, TRACK_PRESETS } from '../src/tracks/circuitData.js';
import { buildRealisticForestEnvironment, GRASS_SPECIES_IDS } from '../src/tracks/forestEnvironment.js';

const MODELS_DIR = path.resolve(import.meta.dirname, '../public/models');

test('Sand3D Stadium & Grass GLB asset suite exists with manifest', () => {
  const stadiumFiles = [
    'grandstand_bay.glb',
    'pit_garage_bay.glb',
    'race_control_tower.glb',
    'pedestrian_bridge.glb',
    'floodlight_tower.glb',
    'camera_platform.glb',
    'marshal_booth.glb',
    'ad_board_bay.glb',
    'manifest.json',
  ];
  for (const f of stadiumFiles) {
    const p = path.join(MODELS_DIR, 'stadium', f);
    assert.ok(fs.existsSync(p), `Missing stadium asset: ${f}`);
    assert.ok(fs.statSync(p).size > 400, `Stadium asset empty: ${f}`);
  }

  for (const g of GRASS_SPECIES_IDS) {
    const p = path.join(MODELS_DIR, 'trees', `${g}.glb`);
    assert.ok(fs.existsSync(p), `Missing grass variant: ${g}`);
    assert.ok(fs.statSync(p).size > 500, `Grass GLB empty: ${g}`);
  }
});

function buildExactSurfaceMaxHeightLookup(terrainGeo, shoulderGeo) {
  const cell = 18;
  const grid = new Map();
  for (const geo of [shoulderGeo, terrainGeo]) {
    if (!geo?.attributes?.position || !geo?.index) continue;
    const pos = geo.attributes.position.array;
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const x0 = pos[a], y0 = pos[a + 1], z0 = pos[a + 2];
      const x1 = pos[b], y1 = pos[b + 1], z1 = pos[b + 2];
      const x2 = pos[c], y2 = pos[c + 1], z2 = pos[c + 2];
      const denom = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
      if (Math.abs(denom) < 1e-6) continue;
      const tri = {
        x0, y0, z0, x1, y1, z1, x2, y2, z2,
        minX: Math.min(x0, x1, x2), maxX: Math.max(x0, x1, x2),
        minZ: Math.min(z0, z1, z2), maxZ: Math.max(z0, z1, z2),
        invDenom: 1 / denom,
      };
      for (let cz = Math.floor(tri.minZ / cell); cz <= Math.floor(tri.maxZ / cell); cz += 1) {
        for (let cx = Math.floor(tri.minX / cell); cx <= Math.floor(tri.maxX / cell); cx += 1) {
          const k = `${cx},${cz}`;
          let arr = grid.get(k);
          if (!arr) { arr = []; grid.set(k, arr); }
          arr.push(tri);
        }
      }
    }
  }
  return (x, z) => {
    const arr = grid.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`);
    if (!arr) return null;
    let best = -Infinity;
    for (const t of arr) {
      if (x < t.minX - 0.05 || x > t.maxX + 0.05 || z < t.minZ - 0.05 || z > t.maxZ + 0.05) continue;
      const w0 = ((t.z1 - t.z2) * (x - t.x2) + (t.x2 - t.x1) * (z - t.z2)) * t.invDenom;
      const w1 = ((t.z2 - t.z0) * (x - t.x2) + (t.x0 - t.x2) * (z - t.z2)) * t.invDenom;
      const w2 = 1 - w0 - w1;
      if (w0 < -0.002 || w1 < -0.002 || w2 < -0.002) continue;
      best = Math.max(best, w0 * t.y0 + w1 * t.y1 + w2 * t.y2);
    }
    return Number.isFinite(best) ? best : null;
  };
}

test('Both GP Circuit & Daytona scatter wide slope-grounded grass without floating or covering racing surfaces', () => {
  for (const preset of TRACK_PRESETS) {
    const core = buildCircuitCoreData(preset.id);
    const group = new THREE.Group();
    const forestCtrl = buildRealisticForestEnvironment(group, core.samples, core.preset, {
      getTerrainOnlyHeightAt: core.getTerrainOnlyHeightAt,
      getSurfaceInfoAt: core.getSurfaceInfoAt,
      terrainGeo: core.terrainGeo,
      shoulderGeo: core.shoulderGeo,
    });
    const sampleExactY = buildExactSurfaceMaxHeightLookup(core.terrainGeo, core.shoulderGeo);

    assert.ok(
      forestCtrl.stats.grassCount >= 3000,
      `${preset.id} grassCount too low: ${forestCtrl.stats.grassCount}`
    );
    assert.ok(
      forestCtrl.stats.treeCount >= 1000,
      `${preset.id} treeCount too low: ${forestCtrl.stats.treeCount}`
    );

    // Trigger High quality distance update near track origin to expose grass instances cleanly
    forestCtrl.setQuality('high');
    forestCtrl.update(1.0, { x: preset.finishLine.x, z: preset.finishLine.z });

    const pit = preset.pitWallBounds;
    const dummyPos = new THREE.Vector3();
    let inspectedInstances = 0;

    group.traverse((obj) => {
      if (!obj.isInstancedMesh || !obj.userData?.isGrassMesh) return;
      const step = Math.max(1, Math.floor(obj.count / 10));
      const m = new THREE.Matrix4();
      for (let i = 0; i < obj.count; i += step) {
        obj.getMatrixAt(i, m);
        dummyPos.setFromMatrixPosition(m);
        const surf = core.getSurfaceInfoAt(dummyPos.x, dummyPos.z);
        assert.notEqual(
          surf.surface,
          'asphalt',
          `${preset.id}: grass inside asphalt at (${dummyPos.x.toFixed(1)}, ${dummyPos.z.toFixed(1)})`
        );
        assert.notEqual(surf.surface, 'kerb', `${preset.id}: grass inside kerb`);
        assert.notEqual(surf.surface, 'gravel', `${preset.id}: grass inside gravel`);
        assert.notEqual(surf.surface, 'runoff_green', `${preset.id}: grass inside runoff`);
        assert.notEqual(surf.surface, 'pitlane', `${preset.id}: grass inside pitlane`);
        const exactY = sampleExactY(dummyPos.x, dummyPos.z);
        if (exactY !== null) {
          const deltaY = dummyPos.y - exactY;
          assert.ok(
            deltaY >= -0.06 && deltaY <= 0.02,
            `${preset.id}: floating/buried grass deltaY=${deltaY.toFixed(3)} at (${dummyPos.x.toFixed(1)}, ${dummyPos.z.toFixed(1)})`
          );
        }
        if (pit) {
          const inPitBox =
            dummyPos.x >= pit.blendXMin &&
            dummyPos.x <= pit.blendXMax &&
            dummyPos.z >= pit.blendZMin &&
            dummyPos.z <= pit.blendZMax;
          assert.equal(inPitBox, false, `${preset.id}: grass inside pit corridor`);
        }
        inspectedInstances += 1;
      }
    });

    assert.ok(inspectedInstances >= 15, `${preset.id} expected sampled grass instances >= 15, got ${inspectedInstances}`);
    forestCtrl.dispose();
  }
});
