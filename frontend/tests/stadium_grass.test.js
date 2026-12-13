import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

import { buildCircuitCoreData, TRACK_PRESETS } from '../src/tracks/circuitData.js';
import { buildRealisticForestEnvironment } from '../src/tracks/forestEnvironment.js';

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

  for (const g of ['grass_short.glb', 'grass_medium.glb', 'grass_tall_wild.glb']) {
    const p = path.join(MODELS_DIR, 'trees', g);
    assert.ok(fs.existsSync(p), `Missing grass variant: ${g}`);
    assert.ok(fs.statSync(p).size > 500, `Grass GLB empty: ${g}`);
  }
});

test('Both GP Circuit & Daytona scatter wide meadow/verge grass without covering road, pit, kerbs, or barriers', () => {
  for (const preset of TRACK_PRESETS) {
    const core = buildCircuitCoreData(preset.id);
    const group = new THREE.Group();
    const forestCtrl = buildRealisticForestEnvironment(group, core.samples, core.preset, {});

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
      if (!obj.isInstancedMesh) return;
      if (obj.castShadow || obj.receiveShadow || !obj.material || obj.material.side !== THREE.DoubleSide) return;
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
