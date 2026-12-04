import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

import { SPORTS_CARS } from '../src/vehicles/carSpecs.js';
import { RaceAudioEngine } from '../src/audio/audioEngine.js';
import {
  computeEngineLayerState,
  computeSpatialAiParams,
  computeSurfaceAndRoadState,
} from '../src/audio/engineAudioSolver.js';
import { CameraRig, CAMERA_MODES } from '../src/cameras/cameraRig.js';
import {
  computeChaseKinematics,
  resolveCameraObstruction,
} from '../src/cameras/chaseCameraSolver.js';
import { TRACK_PRESETS, buildCircuitCoreData } from '../src/tracks/circuit.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';

const FRONTEND_DIR = path.resolve(import.meta.dirname, '..');
const PUBLIC_AUDIO_DIR = path.join(FRONTEND_DIR, 'public', 'audio');

test('Audio Bank: all 6 GT3 vehicles have unique profiles and all 89 OGG stems exist on disk', () => {
  const manifestPath = path.join(PUBLIC_AUDIO_DIR, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'audio manifest.json must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const requiredEngineCategories = [
    'idle',
    'low',
    'mid',
    'high',
    'redline',
    'accel_load',
    'decel',
    'overrun',
    'upshift',
    'downshift',
    'backfire',
    'start',
    'stop',
  ];
  const requiredSfxKeys = [
    'tyre_screech',
    'tyre_rolling',
    'kerb_rumble',
    'gravel_loop',
    'brake_rasp',
    'collision_light',
    'collision_heavy',
    'nitro_whoosh',
    'crowd_ambience',
    'tunnel_ambience',
    'tunnel_ir',
  ];

  const basePaths = new Set();
  assert.equal(SPORTS_CARS.length, 6);

  for (const car of SPORTS_CARS) {
    assert.ok(car.audioProfile, `${car.id} must define audioProfile`);
    assert.ok(car.audioProfile.basePath, `${car.id} must define audioProfile.basePath`);
    assert.ok(!basePaths.has(car.audioProfile.basePath), `Duplicate engine audio path for ${car.id}`);
    basePaths.add(car.audioProfile.basePath);

    for (const cat of requiredEngineCategories) {
      const fp = path.join(PUBLIC_AUDIO_DIR, 'engines', car.id, `${cat}.ogg`);
      assert.ok(fs.existsSync(fp), `Missing stem: ${fp}`);
      assert.ok(fs.statSync(fp).size > 1000, `Stem unexpectedly small/corrupt: ${fp}`);
      assert.ok(manifest.engines[car.id]?.[cat], `Missing manifest entry for ${car.id}/${cat}`);
    }
  }

  for (const key of requiredSfxKeys) {
    const fp = path.join(PUBLIC_AUDIO_DIR, 'sfx', `${key}.ogg`);
    assert.ok(fs.existsSync(fp), `Missing SFX stem: ${fp}`);
    assert.ok(fs.statSync(fp).size > 1000, `SFX stem unexpectedly small: ${fp}`);
    assert.ok(manifest.sfx[key], `Missing manifest entry for sfx/${key}`);
  }

  // Verify Node instantiation stays safe without window/AudioContext and no sawtooth/triangle engine oscillators remain
  const audioSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'src', 'audio', 'audioEngine.js'), 'utf8');
  assert.equal(/sawtooth|triangle/.test(audioSrc), false, 'Engine audio must not use sawtooth/triangle oscillators');

  for (const car of SPORTS_CARS) {
    const entry = manifest.engines?.[car.id];
    assert.ok(entry, `Manifest must include engines entry for ${car.id}`);
    for (const cat of ['idle', 'low', 'mid', 'high', 'redline', 'accel_load', 'decel', 'overrun']) {
      const meta = entry[cat];
      assert.ok(meta && meta.loopEnd > meta.loopStart + 0.3, `Manifest ${car.id}/${cat} must define padded loop bounds`);
      assert.ok(meta.loopStart >= 0.08 && meta.loopEnd <= meta.dur - 0.08, `Manifest ${car.id}/${cat} loop margins must skip Vorbis padding`);
    }
  }

  const engineInstance = new RaceAudioEngine();
  assert.equal(engineInstance.getStatus().ready, false);
  engineInstance.setVolumes({ master: 0.7, engine: 0.85, sfx: 0.65 });
  assert.equal(engineInstance.getVolumes().master, 0.7);
});

test('Audio Solver: multi-layer RPM crossfade, throttle load, decel, road surface & AI Doppler spatial math', () => {
  const atIdle = computeEngineLayerState({
    rpm: 950,
    idleRpm: 950,
    maxRpm: 8400,
    throttle: 0,
    speedMs: 0,
  });
  assert.ok(atIdle.gains.idle > 0.7, `Idle gain must lead at idle, got ${atIdle.gains.idle}`);
  assert.equal(atIdle.gains.redline, 0);
  assert.equal(atIdle.gains.decel, 0);

  const fullAccel = computeEngineLayerState({
    rpm: 8100,
    idleRpm: 950,
    maxRpm: 8400,
    throttle: 1.0,
    speedMs: 68,
    boosting: true,
    longAccel: 11,
  });
  assert.ok(fullAccel.gains.redline > 0.65, `Redline layer must lead near redline, got ${fullAccel.gains.redline}`);
  assert.ok(
    fullAccel.gains.accel_load > 0.10 && fullAccel.gains.accel_load <= 0.46,
    `Full throttle load tapers cleanly near redline without clipping (${fullAccel.gains.accel_load})`
  );
  const midAccel = computeEngineLayerState({
    rpm: 5600,
    idleRpm: 950,
    maxRpm: 8400,
    throttle: 1.0,
    speedMs: 52,
    longAccel: 7,
  });
  assert.ok(midAccel.gains.accel_load > 0.35 && midAccel.gains.accel_load <= 0.46, 'Midrange full throttle load must engage prominently');
  assert.equal(fullAccel.gains.decel, 0);
  for (const [k, r] of Object.entries(fullAccel.rates)) {
    assert.ok(r >= 0.68 && r <= 1.34, `Layer ${k} pitch rate ${r} must remain natural`);
  }

  const coasting = computeEngineLayerState({
    rpm: 5600,
    idleRpm: 950,
    maxRpm: 8400,
    throttle: 0,
    speedMs: 42,
    braking: true,
  });
  assert.ok(
    coasting.gains.decel > 0.35 && coasting.gains.decel <= 0.58,
    `Decel overrun layer must engage cleanly when coasting/braking at speed (${coasting.gains.decel})`
  );

  const kerbRoad = computeSurfaceAndRoadState({
    speedMs: 45,
    slipRatio: 0.7,
    surfaceType: 'kerb',
    inTunnel: true,
    braking: true,
  });
  assert.ok(kerbRoad.kerbGain > 0.3 && kerbRoad.screechGain > 0.15 && kerbRoad.brakeGain > 0.1);
  assert.ok(kerbRoad.tunnelTarget > 0.5);

  const gravelRoad = computeSurfaceAndRoadState({ speedMs: 28, surfaceType: 'gravel', offTrack: true });
  assert.ok(gravelRoad.gravelGain > 0.35 && gravelRoad.screechGain === 0);

  const approachingRight = computeSpatialAiParams({
    listenerPos: { x: 0, y: 1, z: 0 },
    listenerRight: { x: 1, y: 0, z: 0 },
    listenerVel: { x: 0, y: 0, z: 30 },
    sourcePos: { x: 25, y: 1, z: 40 },
    sourceVel: { x: 0, y: 0, z: -15 },
  });
  assert.equal(approachingRight.audible, true);
  assert.ok(approachingRight.pan > 0.3, 'Source on listener right must pan positive');
  assert.ok(approachingRight.doppler > 1.04, 'Closing AI vehicle must shift Doppler pitch upward');

  const farAway = computeSpatialAiParams({
    listenerPos: { x: 0, y: 1, z: 0 },
    listenerRight: { x: 1, y: 0, z: 0 },
    sourcePos: { x: 250, y: 1, z: 0 },
  });
  assert.equal(farAway.audible, false);
  assert.equal(farAway.gain, 0);
});

test('Camera Rig: spring-damped dynamic chase framing, accel/brake shift, corner roll & Rapier obstruction protection', async () => {
  const restKin = computeChaseKinematics({ speedMs: 0, longAccel: 0, steerAngle: 0 });
  const boostKin = computeChaseKinematics({ speedMs: 68, longAccel: 10, boosting: true, steerAngle: 0 });
  const brakeKin = computeChaseKinematics({ speedMs: 36, longAccel: -16, braking: true, steerAngle: 0 });

  assert.ok(boostKin.targetDist > restKin.targetDist + 0.15, 'Accel + boost should smoothly extend chase distance');
  assert.ok(boostKin.targetDist >= 5.32 && boostKin.targetDist <= 6.10, `Chase distance must stay in 5.32-6.10m range (${boostKin.targetDist})`);
  assert.ok(boostKin.targetFov > restKin.targetFov + 3.0, 'High speed + boost should give controlled FOV speed cue');
  assert.ok(boostKin.targetFov <= 60.5, 'Chase FOV must stay tight so car fills frame');
  assert.ok(brakeKin.targetDist < restKin.targetDist, 'Heavy braking should tuck chase distance closer');
  assert.ok(brakeKin.targetFov < boostKin.targetFov, 'Braking FOV should be narrower than max boost FOV');

  // Verify Rapier barrier raycast obstruction pulls camera safely in front of wall and below tunnel ceiling
  const circuit = buildCircuitCoreData('tunnel-expressway');
  const physics = await createPhysicsWorld(circuit);
  try {
    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.25, 950);
    const rig = new CameraRig(cam);
    assert.equal(CAMERA_MODES.length, 3);
    assert.equal(rig.getModeLabel(), 'CHASE CAM');

    const v = physics.addVehicle(SPORTS_CARS[0], circuit.gridSlots[0]);
    const carMesh = new THREE.Object3D();
    const t0 = v.chassisBody.translation();
    const q0 = v.chassisBody.rotation();
    carMesh.position.set(t0.x, t0.y, t0.z);
    carMesh.quaternion.set(q0.x, q0.y, q0.z, q0.w);

    rig.snap(carMesh, circuit.getGroundHeightAt);
    const fovBefore = cam.fov;

    // Simulate straight full-throttle sprint in Rapier and feed telemetry into CameraRig
    for (let i = 0; i < 65; i += 1) {
      v.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: true });
      physics.stepFixed(1 / 60);
      const p = v.chassisBody.translation();
      const q = v.chassisBody.rotation();
      carMesh.position.set(p.x, p.y, p.z);
      carMesh.quaternion.set(q.x, q.y, q.z, q.w);
      rig.update(carMesh, 1 / 60, {
        speed: v.speedMs,
        steerAngle: v.steerAngle,
        longAccel: v.longAccel,
        latAccel: v.latAccel,
        worldVel: v.worldVel,
        boosting: v.boosting,
        braking: v.braking,
        inTunnel: false,
        surfaceType: v.surfaceType,
        getGroundHeightAt: circuit.getGroundHeightAt,
        raycastEnvironment: physics.raycastEnvironment,
      });
    }
    assert.ok(cam.fov > fovBefore + 1.0 && cam.fov <= 60.5, `Speed-sensitive chase FOV must rise mildly without shrinking car (${fovBefore} -> ${cam.fov})`);
    const sprintCamDist = Math.hypot(
      cam.position.x - carMesh.position.x,
      cam.position.z - carMesh.position.z
    );
    assert.ok(sprintCamDist >= 5.2 && sprintCamDist <= 6.2, `Chase camera must hold ~5.4-6.1m distance under boost (dist=${sprintCamDist})`);

    // Now test barrier wall obstruction resolution near straight pit/outer wall
    const clampedOut = { x: 0, y: 0, z: 0 };
    resolveCameraObstruction({
      pivotPos: { x: 0, y: 1.4, z: 114 },
      desiredPos: { x: 0, y: 2.2, z: 123 },
      resolvedOut: clampedOut,
      inTunnel: true,
      tunnelMaxCeilingY: 5.5,
      getGroundHeightAt: circuit.getGroundHeightAt,
      raycastEnvironment: physics.raycastEnvironment,
    });
    // Pit wall at z=118.75 blocks desired z=123 -> resolvedOut.z must stop strictly before 118.75!
    assert.ok(clampedOut.z < 118.75, `Obstruction raycast must keep camera inside barrier (z=${clampedOut.z})`);

    // Mode switching stays preserved (C / 1-3)
    assert.equal(rig.cycleMode().id, 'hood');
    assert.equal(rig.cycleMode().id, 'cockpit');
    assert.equal(rig.setMode(0).id, 'chase');
  } finally {
    physics.destroy();
  }
});

test('Track Cutouts & Colliders: zero terrain or shoulder overlap over asphalt and pit lane across all 4 circuits', async () => {
  function evalTriYAtXZ(p0, p1, p2, x, z) {
    const det = (p1.z - p2.z) * (p0.x - p2.x) + (p2.x - p1.x) * (p0.z - p2.z);
    if (Math.abs(det) < 1e-9) return null;
    const l1 = ((p1.z - p2.z) * (x - p2.x) + (p2.x - p1.x) * (z - p2.z)) / det;
    const l2 = ((p2.z - p0.z) * (x - p2.x) + (p0.x - p2.x) * (z - p2.z)) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) return null;
    return l1 * p0.y + l2 * p1.y + l3 * p2.y;
  }

  function buildTriGrid(geo, cellSize = 14) {
    const pos = geo.attributes.position;
    const idx = geo.index;
    const map = new Map();
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      const b = idx.getX(i + 1);
      const c = idx.getX(i + 2);
      const tri = {
        p0: { x: pos.getX(a), y: pos.getY(a), z: pos.getZ(a) },
        p1: { x: pos.getX(b), y: pos.getY(b), z: pos.getZ(b) },
        p2: { x: pos.getX(c), y: pos.getY(c), z: pos.getZ(c) },
      };
      const minX = Math.floor(Math.min(tri.p0.x, tri.p1.x, tri.p2.x) / cellSize);
      const maxX = Math.floor(Math.max(tri.p0.x, tri.p1.x, tri.p2.x) / cellSize);
      const minZ = Math.floor(Math.min(tri.p0.z, tri.p1.z, tri.p2.z) / cellSize);
      const maxZ = Math.floor(Math.max(tri.p0.z, tri.p1.z, tri.p2.z) / cellSize);
      for (let gx = minX; gx <= maxX; gx += 1) {
        for (let gz = minZ; gz <= maxZ; gz += 1) {
          const key = `${gx},${gz}`;
          let arr = map.get(key);
          if (!arr) {
            arr = [];
            map.set(key, arr);
          }
          arr.push(tri);
        }
      }
    }
    return (x, z) => {
      const tris = map.get(`${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`);
      if (!tris) return -Infinity;
      let maxY = -Infinity;
      for (const t of tris) {
        const y = evalTriYAtXZ(t.p0, t.p1, t.p2, x, z);
        if (y !== null && y > maxY) maxY = y;
      }
      return maxY;
    };
  }

  for (const preset of TRACK_PRESETS) {
    const core = buildCircuitCoreData(preset.id);
    const maxTerrainY = buildTriGrid(core.terrainGeo, 14);
    const maxShoulderY = buildTriGrid(core.shoulderGeo, 12);

    let terrainHits = 0;
    let shoulderHits = 0;
    let pitHits = 0;
    for (const s of core.samples) {
      for (const latFrac of [-0.92, -0.5, 0, 0.5, 0.92]) {
        const lat = latFrac * core.roadHalfWidth;
        const rx = s.point.x + s.bankedRight.x * lat;
        const rz = s.point.z + s.bankedRight.z * lat;
        const normLat = Math.abs(lat) / core.roadHalfWidth;
        const crownDrop = (1 - Math.min(1, Math.abs(s.bankAngle) / 0.04)) * -0.008 * normLat * normLat;
        const roadY = s.point.y + s.bankedRight.y * lat + 0.04 + crownDrop;
        if (maxTerrainY(rx, rz) >= roadY - 0.02) terrainHits += 1;
        if (maxShoulderY(rx, rz) >= roadY - 0.005) shoulderHits += 1;
      }
    }
    for (const ps of core.pitSamples) {
      for (const lat of [-2.8, 0, 2.8]) {
        const px = ps.point.x + ps.right.x * lat;
        const pz = ps.point.z + ps.right.z * lat;
        const py = ps.point.y + 0.011;
        if (maxTerrainY(px, pz) >= py - 0.01) pitHits += 1;
      }
    }

    assert.equal(terrainHits, 0, `${preset.id} terrain must never protrude above asphalt (${terrainHits})`);
    assert.equal(shoulderHits, 0, `${preset.id} shoulders must never protrude above asphalt (${shoulderHits})`);
    assert.equal(pitHits, 0, `${preset.id} terrain must never protrude above pit lane (${pitHits})`);

    let badBarriers = 0;
    for (const s of core.samples) {
      for (const side of [-1, 1]) {
        if (s.isBarrierSuppressed?.(side)) continue;
        const hw = s.getBarrierHalfWidth(side);
        const bx = s.point.x + s.bankedRight.x * side * hw;
        const bz = s.point.z + s.bankedRight.z * side * hw;
        let minD = Infinity;
        for (const other of core.samples) {
          const d = Math.hypot(bx - other.point.x, bz - other.point.z);
          if (d < minD) minD = d;
        }
        if (minD < core.roadHalfWidth + 0.70) badBarriers += 1;
      }
    }
    assert.equal(badBarriers, 0, `${preset.id} active barriers must never encroach onto asphalt (${badBarriers})`);
  }

  const gpCore = buildCircuitCoreData('gp-circuit');
  const gpPhysics = await createPhysicsWorld(gpCore);
  try {
    gpPhysics.stepFixed(1 / 60);
    for (let i = 0; i < gpCore.samples.length; i += 8) {
      const s = gpCore.samples[i];
      const expectedY = gpCore.getRoadSurfaceHeightAt(s.point.x, s.point.z, i);
      const origin = { x: s.point.x, y: expectedY + 1.8, z: s.point.z };
      const hit = gpPhysics.world.castRay(new RAPIER.Ray(origin, { x: 0, y: -1, z: 0 }), 5, true, undefined, 0x000f0001);
      assert.ok(hit, `Rapier road collider missing near sample ${i}`);
      const hitY = origin.y - hit.timeOfImpact;
      assert.ok(
        Math.abs(hitY - expectedY) <= 0.08,
        `Rapier road collider Y (${hitY.toFixed(3)}) must match road surface Y (${expectedY.toFixed(3)}) at sample ${i}`
      );
    }
  } finally {
    gpPhysics.destroy();
  }
});
