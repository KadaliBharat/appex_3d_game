import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TRACK_PRESETS, buildCircuitCoreData, getTrackPreset } from '../src/tracks/circuitData.js';
import {
  HYDERABAD_JUNCTIONS,
  HYDERABAD_LANDMARKS,
  HYDERABAD_SECTORS,
  latLonToOrrXZ,
} from '../src/tracks/hyderabadOrrData.js';
import { buildHyderabadOrrCircuit } from '../src/tracks/hyderabadOrr.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';
import { getCarSpec } from '../src/vehicles/carSpecs.js';

test('Unified HYDERABAD ORR is the single Hyderabad map option alongside GP & Daytona', () => {
  const ids = TRACK_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['gp-circuit', 'daytona-road-course', 'hyderabad-orr']);
  assert.ok(!ids.includes('hyderabad-kokapet'), 'Separate Kokapet ORR track option must NOT exist');

  // Verify every separate named exit exists inside the unified map
  const exitNames = new Set(HYDERABAD_JUNCTIONS.map((j) => j.exit));
  for (const required of ['EXIT 1', 'EXIT 1A', 'EXIT 3', 'EXIT 5', 'EXIT 6', 'EXIT 7', 'EXIT 8', 'EXIT 9', 'EXIT 11', 'EXIT 12', 'EXIT 14', 'EXIT 16', 'EXIT 18', 'EXIT 18A', 'EXIT 19']) {
    assert.ok(exitNames.has(required), `Missing separate interchange: ${required}`);
  }
  assert.equal(HYDERABAD_JUNCTIONS.length, 15);
  assert.equal(HYDERABAD_JUNCTIONS.find((j) => j.exit === 'EXIT 1')?.name, 'KOKAPET');
  assert.equal(HYDERABAD_JUNCTIONS.find((j) => j.exit === 'EXIT 1A')?.name, 'NEOPOLIS');
  assert.equal(HYDERABAD_JUNCTIONS.find((j) => j.exit === 'EXIT 18A')?.name, 'NARSINGI');
  assert.equal(HYDERABAD_JUNCTIONS.find((j) => j.exit === 'EXIT 19')?.name, 'GACHIBOWLI');

  // Verify all key Hyderabad & Kokapet regions exist in the unified coordinate frame
  for (const key of ['hussainSagar', 'osmanSagar', 'himayatSagar', 'kokapetLake', 'neopolis', 'kokapetSez', 'khajagudaHills', 'hitecCity', 'financialDistrict', 'nanakramguda', 'gachibowli', 'rgiaAirport']) {
    assert.ok(HYDERABAD_LANDMARKS[key], `Missing landmark region: ${key}`);
  }
  assert.ok(HYDERABAD_LANDMARKS.osmanSagar.x < HYDERABAD_LANDMARKS.hussainSagar.x, 'Osman Sagar west of Hussain Sagar');
  assert.ok(HYDERABAD_LANDMARKS.himayatSagar.z > HYDERABAD_LANDMARKS.osmanSagar.z, 'Himayat Sagar south of Osman Sagar');
  assert.ok(HYDERABAD_LANDMARKS.khajagudaHills.x > HYDERABAD_LANDMARKS.financialDistrict.x, 'Khajaguda Hills east of FD');
  assert.ok(HYDERABAD_LANDMARKS.neopolis.x < HYDERABAD_LANDMARKS.hitecCity.x, 'Neopolis west of HITEC City');
  assert.ok(HYDERABAD_SECTORS.length >= 6);
  assert.equal(typeof latLonToOrrXZ(17.425, 78.473).x, 'number');
});

test('Unified Hyderabad ORR builds continuous loop, discrete western colliders & passes Rapier3D checks', async () => {
  const core = buildCircuitCoreData('hyderabad-orr');
  assert.ok(core.totalLength > 5500, `Expected long expressway loop (>5.5km), got ${core.totalLength.toFixed(1)}m`);
  assert.ok(core.samples.length >= 400);
  assert.ok(core.checkpoints.length >= 5);
  assert.equal(core.gridSlots.length, 6);
  assert.equal(core.pitSamples.length, 0);

  const scene = new THREE.Scene();
  const preset = getTrackPreset('hyderabad-orr');
  const circuit = buildHyderabadOrrCircuit(scene, null, preset);
  try {
    const cc = circuit.customColliders;
    assert.ok(cc, 'Unified ORR must expose discrete customColliders');
    assert.ok(cc.boxRoads.length >= 5, `Expected separate western flyover colliders, got ${cc.boxRoads.length}`);
    assert.ok(cc.lakeWallColliders.length >= 100, `Expected shoreline walls for all 5 lakes, got ${cc.lakeWallColliders.length}`);
    assert.ok(cc.rockColliders.length >= 8, `Expected Khajaguda & Deccan rock colliders, got ${cc.rockColliders.length}`);
    assert.ok(cc.buildingColliders.length >= 40, `Expected solid western tower colliders, got ${cc.buildingColliders.length}`);

    const physics = await createPhysicsWorld(circuit);
    try {
      const spec = getCarSpec('bmw-m4-gt3');
      // 1. Driving on main ORR start/finish straight
      const vOrr = physics.addVehicle(spec, core.gridSlots[0]);
      vOrr.setControls({ throttle: 0.8, steer: 0, handbrake: false, nitro: false });
      for (let i = 0; i < 60; i += 1) physics.stepFixed(1 / 60);
      const pOrr = vOrr.chassisBody.translation();
      assert.ok(pOrr.y > -0.8 && pOrr.y < 3.0, `Vehicle fell or bounced off ORR: y=${pOrr.y.toFixed(2)}`);
      assert.ok(vOrr.speedMs > 2.0, `Vehicle should accelerate cleanly on ORR: speed=${vOrr.speedMs.toFixed(2)}`);
      physics.removeVehicle(vOrr);

      // 2. Verify Kokapet Lake shoreline barrier stops a car heading straight into water
      const kl = HYDERABAD_LANDMARKS.kokapetLake;
      const vLake = physics.addVehicle(spec, { x: kl.x + kl.rx + 12, y: 0.1, z: kl.z, yaw: -Math.PI * 0.5 });
      vLake.setControls({ throttle: 0.85, steer: 0, handbrake: false, nitro: false });
      for (let i = 0; i < 90; i += 1) physics.stepFixed(1 / 60);
      const pLake = vLake.chassisBody.translation();
      const normR = Math.hypot((pLake.x - kl.x) / kl.rx, (pLake.z - kl.z) / kl.rz);
      assert.ok(normR > 0.78, `Vehicle breached Kokapet Lake shoreline wall: normR=${normR.toFixed(2)}`);
      physics.removeVehicle(vLake);
    } finally {
      physics.destroy();
    }
  } finally {
    circuit.dispose?.();
  }
});
