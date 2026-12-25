import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { SPORTS_CARS, getCarSpec } from '../src/vehicles/carSpecs.js';
import {
  DEFAULT_CAR_SETUP,
  SETUP_PRESETS,
  TIRE_COMPOUNDS,
  computeEffectiveRatings,
  getPresetSetup,
  normalizeCarSetup,
  resolveCarPhysicsSpec,
} from '../src/vehicles/carSetup.js';
import { createSportsCar, updateCarVisual } from '../src/vehicles/carBuilder.js';
import {
  computeGearAndRpm,
  createDrivetrainState,
  evaluateEngineTorqueCurve,
  stepDrivetrain,
  wheelSpeedToEngineRpm,
} from '../src/physics/drivetrain.js';
import { buildCircuitCoreData } from '../src/tracks/circuit.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';
import { computeCharacterEqParams, computeEngineLayerState } from '../src/audio/engineAudioSolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = path.resolve(__dirname, '../public/models');

function parseGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('ascii', 0, 4), 'glTF', `Invalid GLB magic in ${filePath}`);
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.toString('ascii', 16, 20);
  assert.equal(chunkType, 'JSON', `Missing JSON chunk in ${filePath}`);
  return JSON.parse(buf.toString('utf8', 20, 20 + chunkLen));
}

function measureGlbMeshBounds(json, targetPrefix = null) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const nodeNames = new Set();

  for (const node of json.nodes || []) {
    if (node.name) nodeNames.add(node.name);
    if (node.mesh === undefined) continue;
    if (targetPrefix && (!node.name || !node.name.startsWith(targetPrefix))) continue;
    const mesh = json.meshes[node.mesh];
    const t = node.translation || [0, 0, 0];
    const s = node.scale || [1, 1, 1];
    for (const prim of mesh.primitives || []) {
      const posIdx = prim.attributes?.POSITION;
      if (posIdx === undefined) continue;
      const acc = json.accessors[posIdx];
      if (!acc?.min || !acc?.max) continue;
      minX = Math.min(minX, t[0] + acc.min[0] * s[0]);
      maxX = Math.max(maxX, t[0] + acc.max[0] * s[0]);
      minY = Math.min(minY, t[1] + acc.min[1] * s[1]);
      maxY = Math.max(maxY, t[1] + acc.max[1] * s[1]);
      minZ = Math.min(minZ, t[2] + acc.min[2] * s[2]);
      maxZ = Math.max(maxZ, t[2] + acc.max[2] * s[2]);
    }
  }
  return { nodeNames, minX, maxX, minY, maxY, minZ, maxZ };
}

test('GT3 Fleet Parity: all 7 GLB & LOD assets, verified dimensions, wheel/rotor audit & unique specs', () => {
  assert.equal(SPORTS_CARS.length, 7);

  const uniqueMass = new Set();
  const uniqueForce = new Set();
  const uniqueFinalDrive = new Set();
  const uniqueEqMidHz = new Set();

  for (const spec of SPORTS_CARS) {
    uniqueMass.add(spec.massKg);
    uniqueForce.add(spec.engineForce);
    uniqueFinalDrive.add(spec.finalDrive);
    uniqueEqMidHz.add(spec.audioProfile?.eqPreset?.midHz);

    // Every vehicle must expose LOD0, LOD1 & LOD2 GLB files on disk
    const lod0Path = path.join(MODELS_DIR, `${spec.id}.glb`);
    const lod1Path = path.join(MODELS_DIR, `${spec.id}_lod1.glb`);
    const lod2Path = path.join(MODELS_DIR, `${spec.id}_lod2.glb`);
    assert.ok(fs.existsSync(lod0Path), `Missing LOD0 GLB: ${lod0Path}`);
    assert.ok(fs.existsSync(lod1Path), `Missing LOD1 GLB: ${lod1Path}`);
    assert.ok(fs.existsSync(lod2Path), `Missing LOD2 GLB: ${lod2Path}`);

    const json = parseGlbJson(lod0Path);
    const all = measureGlbMeshBounds(json);

    for (const wName of ['Wheel_FrontLeft', 'Wheel_FrontRight', 'Wheel_RearLeft', 'Wheel_RearRight']) {
      assert.ok(all.nodeNames.has(wName), `${spec.id} missing GLB wheel node ${wName}`);
    }

    // Compare chassis half-extents against verified overall GLB footprint (within reasonable collision fit)
    const glbHalfW = (all.maxX - all.minX) * 0.5;
    const glbHalfL = (all.maxZ - all.minZ) * 0.5;
    assert.ok(Math.abs(spec.chassisHalfExtents[0] - glbHalfW) <= 0.14, `${spec.id} collider halfWidth mismatch`);
    assert.ok(Math.abs(spec.chassisHalfExtents[2] - glbHalfL) <= 0.25, `${spec.id} collider halfLength mismatch`);

    const hasDiscMat = (json.materials || []).some((m) => m.name === 'BrakeDisc');
    if (spec.id === 'ferrari-296-gt3') {
      assert.equal(hasDiscMat, false, 'Ferrari GLB lacks BrakeDisc material so fallback rotors must stay enabled');
      assert.equal(spec.missingRotorFallback, true);
    } else {
      assert.equal(hasDiscMat, true, `${spec.id} GLB must contain BrakeDisc material`);
    }

    assert.ok(Array.isArray(spec.exhaustOutlets) && spec.exhaustOutlets.length >= 2, `${spec.id} needs exhaustOutlets`);
  }

  assert.equal(uniqueMass.size, 7, 'All 7 GT3 cars must have distinct masses');
  assert.equal(uniqueForce.size, 7, 'All 7 GT3 cars must have distinct engine force ratings');
  assert.ok(uniqueFinalDrive.size >= 6, 'Gear/final drive ratios must vary realistically across GT3 platforms');
  assert.equal(uniqueEqMidHz.size, 7, 'All 7 cars must have distinct architectural audio EQ curves');
});

test('Functional GT3 Setups: clamping, effective ratings & distinct speed vs downforce physics curves', () => {
  const m4 = getCarSpec('bmw-m4-gt3');
  const clamped = normalizeCarSetup({
    preset: 'bogus',
    engineMap: 99,
    brakeBalance: 92,
    suspStiffness: -9,
    rideHeight: 5,
    downforce: 99,
    tireCompound: 'invalid',
    gearSpread: -9,
  });
  assert.equal(clamped.engineMap, 1);
  assert.equal(clamped.brakeBalance, 64);
  assert.equal(clamped.suspStiffness, -2);
  assert.equal(clamped.rideHeight, 1);
  assert.equal(clamped.downforce, 2);
  assert.equal(clamped.tireCompound, 'medium');
  assert.equal(clamped.gearSpread, -2);

  const highSpeed = getPresetSetup('high-speed');
  const highDf = getPresetSetup('high-downforce');
  const wetSetup = getPresetSetup('wet');

  const hsSpec = resolveCarPhysicsSpec(m4, highSpeed);
  const hdSpec = resolveCarPhysicsSpec(m4, highDf);
  const wetSpec = resolveCarPhysicsSpec(m4, wetSetup);

  assert.ok(hsSpec.maxSpeedMs > hdSpec.maxSpeedMs + 3.0, 'High-Speed setup must achieve higher Vmax than High-Downforce');
  assert.ok(hsSpec.dragAreaCdA < hdSpec.dragAreaCdA * 0.85, 'High-Speed setup must noticeably reduce aero drag');
  assert.ok(hdSpec.downforceCoeff > hsSpec.downforceCoeff * 1.45, 'High-Downforce setup must generate far more downforce');
  assert.ok(hdSpec.sideGrip > hsSpec.sideGrip, 'Soft slicks on High-DF must increase dry peak side grip');
  assert.ok(wetSpec.tireCompoundData.wetOffGripMult > TIRE_COMPOUNDS.soft.wetOffGripMult);
  assert.ok(hsSpec.gearRatios[6] < hdSpec.gearRatios[6], 'High-Speed tall gearing must lower 6th gear ratio');

  const rHs = computeEffectiveRatings(m4, highSpeed);
  const rHd = computeEffectiveRatings(m4, highDf);
  assert.ok(rHs.topSpeedRating > rHd.topSpeedRating, 'HUD Speed rating must respond to setup changes');
  assert.ok(rHd.handlingRating > rHs.handlingRating, 'HUD Handling rating must respond to setup changes');
});

test('Drivetrain Realism: torque curves, ratio-locked RPMs, sequential shift cut/blip & rev limiter', () => {
  const lambo = getCarSpec('lamborghini-huracan-gt3');
  const bentley = getCarSpec('bentley-continental-gt3');

  // Twin-turbo Bentley builds stronger low-end torque than high-rev NA V10 Lambo at 20% norm RPM
  const lowBentley = evaluateEngineTorqueCurve(0.20, bentley.torqueProfile);
  const lowLambo = evaluateEngineTorqueCurve(0.20, lambo.torqueProfile);
  assert.ok(lowBentley > lowLambo + 0.08, `Expected turbo V8 low-end > NA V10 (${lowBentley} vs ${lowLambo})`);

  // Ratio link: higher speed yields proportionally higher wheel-locked RPM
  const rpm30 = wheelSpeedToEngineRpm(30, 3, lambo);
  const rpm45 = wheelSpeedToEngineRpm(45, 3, lambo);
  assert.ok(Math.abs(rpm45 / rpm30 - 1.5) < 0.01);

  const state = createDrivetrainState(lambo);
  let sawUpshift = false;
  let sawLimiter = false;
  for (let i = 0; i < 60; i += 1) {
    const vMs = 2 + i * 1.3;
    const out = stepDrivetrain(state, { dt: 1 / 60, forwardSpeedMs: vMs, throttle: 1, spec: lambo });
    if (out.shiftEvent === 'up') sawUpshift = true;
    if (out.atLimiter) sawLimiter = true;
  }
  assert.equal(sawUpshift, true, 'Full-throttle sweep must trigger sequential upshift');
  assert.ok(state.gear >= 4, `Expected climb to 4th+ gear, got G${state.gear}`);

  // Holding 6th gear above redline speed must hit soft rev-limiter bounce with ignition cut
  const limState = createDrivetrainState(lambo);
  limState.gear = 6;
  limState.rpm = (lambo.redlineRpm || 8400) * 0.99;
  const limOut = stepDrivetrain(limState, { dt: 1 / 60, forwardSpeedMs: 92, throttle: 1, spec: lambo });
  assert.equal(limOut.atLimiter || sawLimiter, true, 'Must activate soft rev-limiter at redline');
  assert.ok(limOut.driveCut <= 0.3, `Limiter ignition cut must reduce drive torque cleanly (got ${limOut.driveCut})`);

  const stat = computeGearAndRpm(68, lambo, false);
  assert.ok(stat.gear >= 5 && stat.rpm > 5000);
});

test('Rapier3D GT3 Physics: RWD propulsion, setup speed/handling differentiation, brake heat & damage reset', async () => {
  const circuit = buildCircuitCoreData('gp-circuit');
  const physics = await createPhysicsWorld(circuit);

  try {
    const ferrari = getCarSpec('ferrari-296-gt3');
    const slot0 = circuit.gridSlots[0];
    const slot1 = circuit.gridSlots[3];

    const carHs = physics.addVehicle(ferrari, slot0, getPresetSetup('high-speed'));
    const carHd = physics.addVehicle(ferrari, slot1, getPresetSetup('high-downforce'));

    assert.ok(carHs.spec.maxSpeedMs > carHd.spec.maxSpeedMs);

    // Run full throttle cleanly for 4.0 seconds (240 steps)
    for (let s = 0; s < 240; s += 1) {
      carHs.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      carHd.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(1 / 60);
    }

    assert.ok(carHs.actualSpeedMs > 20, `Ferrari High-Speed must launch crisply >72km/h in 4s (got ${carHs.actualSpeedMs})`);
    assert.ok(
      carHs.actualSpeedMs >= carHd.actualSpeedMs - 0.5,
      `Low-drag setup should equal or exceed high-DF top speed buildup (${carHs.actualSpeedMs} vs ${carHd.actualSpeedMs})`
    );

    // Hard braking must build brake temperature, engage reversing on sustained reverse, and clear on reset
    for (let s = 0; s < 90; s += 1) {
      carHs.setControls({ throttle: -1, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(1 / 60);
    }
    assert.ok(carHs.brakeTemp > 0.05, `Hard braking must raise thermal brakeTemp (got ${carHs.brakeTemp})`);

    // Collision damage increments and resets cleanly on resetToPose
    physics.applyExternalCollisionImpulse(carHs, { nx: 1, nz: 0, dvx: 10, dvz: 0, strength: 18, yawDelta: 0.2 });
    assert.ok(carHs.damage > 0.1, `Collision impulse must apply cosmetic chassis damage (got ${carHs.damage})`);
    carHs.resetToPose(slot0);
    assert.equal(carHs.damage, 0, 'Resetting vehicle must clear chassis damage');
    assert.equal(carHs.brakeTemp, 0, 'Resetting vehicle must reset brake rotor temperature');

    // Live applySetup mutates spec cleanly
    carHs.applySetup(getPresetSetup('wet'));
    assert.equal(carHs.setup.tireCompound, 'wet');
    assert.equal(carHs.spec.tireCompoundData.id, 'wet');
  } finally {
    physics.destroy();
  }
});

test('GT3 Visual CarBuilder & Audio EQ: fallback procedural rig builds cleanly & updates lights/rotors/damage without DOM', () => {
  const eqBmw = computeCharacterEqParams(getCarSpec('bmw-m4-gt3').audioProfile.eqPreset);
  const eqLambo = computeCharacterEqParams(getCarSpec('lamborghini-huracan-gt3').audioProfile.eqPreset);
  assert.notEqual(eqBmw.midFreq, eqLambo.midFreq);
  assert.ok(eqLambo.airDb > eqBmw.lowDb || eqLambo.midFreq > eqBmw.midFreq);

  const limQuiet = computeEngineLayerState({ rpm: 8300, maxRpm: 8400, throttle: 1, atLimiter: true, limiterPulse: 0 });
  const limPeak = computeEngineLayerState({ rpm: 8300, maxRpm: 8400, throttle: 1, atLimiter: true, limiterPulse: 1 });
  assert.ok(limPeak.gains.redline > limQuiet.gains.redline, 'Rev limiter pulse must modulate redline engine layer gain');

  // Verify createSportsCar + updateCarVisual across all 6 cars cleanly even in headless Node (fallback path)
  for (const spec of SPORTS_CARS) {
    const car = createSportsCar(spec.id, { setup: getPresetSetup('high-downforce') });
    assert.equal(car.userData?.spec?.id, spec.id);
    car.userData.applySetupVisual?.(getPresetSetup('high-speed'));
    updateCarVisual(car, {
      dt: 1 / 60,
      speed: 45,
      steerAngle: 0.25,
      accel: 6,
      latAccel: 14,
      braking: true,
      reversing: false,
      headlightsOn: true,
      sunsetMode: true,
      brakeTemp: 0.85,
      exhaustFlash: 0.9,
      damage: 0.55,
    });
    updateCarVisual(car, {
      dt: 1 / 60,
      speed: 0,
      damage: 0,
      brakeTemp: 0,
      exhaustFlash: 0,
      reversing: true,
      headlightsOn: false,
    });
  }
});

test('All 6 GT3 Cars: realistic ~120 km/h speed progression & speedometer display parity', async () => {
  const { computeAnalogDialState } = await import('../src/ui/speedometer.js');
  const baseSample = {
    point: { x: -200, y: 0, z: 0 },
    flatTangent: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    bankedRight: { x: 1, y: 0, z: 0 },
    bankAngle: 0,
    curvature: 0,
    getBarrierHalfWidth: () => 50,
    isBarrierSuppressed: () => true,
  };
  const flatCircuit = {
    samples: [baseSample],
    roadHalfWidth: 40,
    barrierHalfWidth: 50,
    getNearestSample: (x, z) => ({ index: 0, sample: { ...baseSample, point: { x: -200, y: 0, z } } }),
    getTrackSurfaceGeometryData: () => ({
      roadPos: [-300, 0, -50, -100, 0, -50, -300, 0, 5000, -100, 0, 5000],
      roadIdx: [0, 2, 1, 1, 2, 3],
    }),
  };
  const phys = await createPhysicsWorld(flatCircuit);
  try {
    for (const spec of SPORTS_CARS) {
      const v = phys.addVehicle(spec, { x: -200, y: 0.05, z: 0, yaw: 0 });
      let s5 = 0;
      let s10 = 0;
      let s15 = 0;
      for (let step = 1; step <= 900; step += 1) {
        v.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
        phys.stepFixed(1 / 60);
        const kmh = v.actualSpeedMs * 3.6;
        const dial = computeAnalogDialState({
          speedMs: v.actualSpeedMs,
          rpm: v.rpm,
          redlineRpm: spec.redlineRpm,
          gear: v.gear,
        });
        assert.equal(dial.kmh, Math.round(kmh), `${spec.id} dial speed must match rigidbody m/s * 3.6`);
        if (step === 300) s5 = kmh;
        if (step === 600) s10 = kmh;
        if (step === 900) s15 = kmh;
      }
      phys.removeVehicle(v);
      assert.ok(s5 >= 70 && s5 <= 105, `${spec.id} 5s speed expected 70-105 km/h (got ${s5.toFixed(1)})`);
      assert.ok(s10 >= 115 && s10 <= 148, `${spec.id} 10s speed expected ~120 km/h range [115-148] (got ${s10.toFixed(1)})`);
      assert.ok(s15 >= 145 && s15 <= 178, `${spec.id} 15s speed expected progressive pull [145-178] (got ${s15.toFixed(1)})`);
    }
  } finally {
    phys.destroy();
  }
});

test('Nitro Exhaust Flames: all 6 cars ignite immediately on Nitro, flicker, and extinguish cleanly on release/depletion', async () => {
  const expectedCounts = {
    'bmw-m4-gt3': 4,
    'ferrari-296-gt3': 2,
    'lamborghini-huracan-gt3': 2,
    'mercedes-amg-gt3': 2,
    'bentley-continental-gt3': 2,
    'ford-mustang-gt3': 2,
    'porsche-911-gt3-r': 2,
  };

  for (const spec of SPORTS_CARS) {
    const car = createSportsCar(spec.id, { setup: getPresetSetup('balanced') });
    const outlets = car.userData?.exhaustMeshes || [];
    assert.equal(outlets.length, expectedCounts[spec.id], `${spec.id} must match expected pipe count`);
    assert.equal(outlets.length, spec.exhaustOutlets.length, `${spec.id} must build an exhaust emitter per pipe`);

    // Inactive when Nitro is off (even if exhaustFlash > 0)
    updateCarVisual(car, { dt: 1 / 60, speed: 30, boosting: false, exhaustFlash: 0.08 });
    for (const ex of outlets) {
      assert.equal(ex.visible, false, `${spec.id} exhaust flame must stay hidden when Nitro is inactive`);
      assert.ok(
        ex.userData?.plumeGrp && ex.userData?.haloMesh && ex.userData?.shaderMat?.uniforms,
        `${spec.id} emitter requires shader plume and heat halo layers`
      );
    }

    // Immediate ignition on Nitro activation (even from standstill)
    updateCarVisual(car, { dt: 0.016, speed: 0, boosting: true, exhaustFlash: 0.05 });
    const scales = [];
    for (let f = 0; f < 4; f += 1) {
      updateCarVisual(car, { dt: 0.025, speed: 25 + f * 5, boosting: true, exhaustFlash: 0.05 });
      scales.push(outlets[0].scale.z);
      for (const ex of outlets) {
        assert.equal(ex.visible, true, `${spec.id} exhaust flame must ignite immediately while boosting`);
        assert.ok(ex.scale.z > 0.45, `${spec.id} exhaust flame scale.z expected > 0.45 (got ${ex.scale.z})`);
        assert.ok((ex.userData.shaderMat.uniforms.uIntensity.value || 0) >= 0.65, `${spec.id} shader flame intensity must activate`);
      }
    }
    const maxS = Math.max(...scales);
    const minS = Math.min(...scales);
    assert.ok(maxS > minS, `${spec.id} flame length must vary naturally across frames (${minS.toFixed(3)}..${maxS.toFixed(3)})`);

    // Immediate clean shutoff on single-frame release
    updateCarVisual(car, { dt: 1 / 60, speed: 30, boosting: false, exhaustFlash: 0 });
    for (const ex of outlets) {
      assert.equal(ex.visible, false, `${spec.id} exhaust flame must extinguish immediately when Nitro stops`);
    }
  }

  // Verify physicsWorld triggers immediate low-speed ignition and stops cleanly on release/depletion
  const baseSample = {
    point: { x: 0, y: 0, z: 0 },
    flatTangent: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    bankedRight: { x: 1, y: 0, z: 0 },
    bankAngle: 0,
    curvature: 0,
    getBarrierHalfWidth: () => 50,
    isBarrierSuppressed: () => true,
  };
  const flatCircuit = {
    samples: [baseSample],
    roadHalfWidth: 40,
    barrierHalfWidth: 50,
    getNearestSample: (x, z) => ({ index: 0, sample: { ...baseSample, point: { x: 0, y: 0, z } } }),
    getTrackSurfaceGeometryData: () => ({
      roadPos: [-100, 0, -50, 100, 0, -50, -100, 0, 5000, 100, 0, 5000],
      roadIdx: [0, 2, 1, 1, 2, 3],
    }),
  };
  const phys = await createPhysicsWorld(flatCircuit);
  try {
    const v = phys.addVehicle(SPORTS_CARS[0], { x: 0, y: 0.05, z: 0, yaw: 0 });
    v.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: true });
    phys.stepFixed(1 / 60);
    assert.equal(v.boosting, true, 'Nitro must activate immediately even from low/zero speed');
    assert.ok(v.exhaustFlash >= 0.04, 'exhaustFlash must fire immediately on Nitro');

    v.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
    phys.stepFixed(1 / 60);
    assert.equal(v.boosting, false, 'Nitro must deactivate immediately on release');

    // Step until exhausted
    v.nitro = 1.1;
    v.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: true });
    for (let i = 0; i < 6; i += 1) phys.stepFixed(1 / 60);
    assert.equal(v.boosting, false, 'Nitro must stop cleanly when gauge is depleted');
    phys.removeVehicle(v);
  } finally {
    phys.destroy();
  }
});
