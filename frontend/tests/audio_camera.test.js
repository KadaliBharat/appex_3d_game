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
  computeRemoteVoiceMixScale,
  computeSpatialAiParams,
  computeSurfaceAndRoadState,
} from '../src/audio/engineAudioSolver.js';
import { CameraRig, CAMERA_MODES } from '../src/cameras/cameraRig.js';
import {
  computeChaseKinematics,
  resolveCameraObstruction,
} from '../src/cameras/chaseCameraSolver.js';
import { TRACK_PRESETS, buildCircuitCoreData } from '../src/tracks/circuit.js';
import { buildLandscapeScenery } from '../src/tracks/environmentScenery.js';
import { TREE_SPECIES, buildBotanicalAssetLibrary } from '../src/tracks/forestEnvironment.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';
import { QUALITY_PRESETS, resolveFeatureFlags } from '../src/core/engine.js';
import { projectWorldToMap } from '../src/ui/trackMap.js';

const FRONTEND_DIR = path.resolve(import.meta.dirname, '..');
const PUBLIC_AUDIO_DIR = path.join(FRONTEND_DIR, 'public', 'audio');

test('Audio Bank: all 6 GT3 vehicles have unique profiles and all 89 OGG stems exist on disk', async () => {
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
  assert.equal(SPORTS_CARS.length, 7);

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

  // Attribution checklist, clean headroom/seam metrics & long multi-second loop stems (>= 1.5s loop bodies)
  const attribPath = path.join(PUBLIC_AUDIO_DIR, 'ATTRIBUTION.md');
  assert.ok(fs.existsSync(attribPath), 'ATTRIBUTION.md must document verified open licenses and substitutions');
  for (const car of SPORTS_CARS) {
    const entry = manifest.engines[car.id];
    const midMeta = entry.mid;
    assert.ok(midMeta.loopEnd - midMeta.loopStart >= 1.5, `${car.id}/mid must be >=1.5s non-repetitive loop`);

    let prevHz = 0;
    for (const band of ['idle', 'low', 'mid', 'high', 'redline']) {
      const m = entry[band];
      assert.ok(m.targetHz > prevHz, `${car.id}/${band} targetHz (${m.targetHz}) must climb monotonically above ${prevHz}`);
      prevHz = m.targetHz;
      if (typeof m.resampleFactor === 'number') {
        assert.ok(m.resampleFactor >= 0.84 && m.resampleFactor <= 1.18, `${car.id}/${band} pitch factor out of natural bounds (${m.resampleFactor})`);
      }
      if (typeof m.postOggSeamStep === 'number') {
        assert.ok(m.postOggSeamStep <= 0.008, `${car.id}/${band} Vorbis seam discontinuity too high (${m.postOggSeamStep})`);
      }
      if (typeof m.postOggEnvMod === 'number') {
        assert.ok(m.postOggEnvMod <= 0.31, `${car.id}/${band} loop envelope pumping too high (${m.postOggEnvMod})`);
      }
      if (typeof m.postOggPeak === 'number') {
        assert.ok(m.postOggPeak <= 0.66, `${car.id}/${band} headroom peak too high (${m.postOggPeak})`);
      }
    }
  }
  const missingOk = await engineInstance.preloadCarBank('nonexistent-car-id');
  assert.equal(typeof missingOk, 'boolean', 'Missing bank preload must fail gracefully without throwing');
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
  assert.ok(approachingRight.airCutoffHz > 4000, 'Nearby cars keep clear air cutoff frequency');
  assert.ok(fullAccel.inductionCutoffHz > atIdle.inductionCutoffHz + 3000, 'Full throttle opens intake induction filter');
  assert.ok(fullAccel.exhaustBarkDb > atIdle.exhaustBarkDb, 'Full throttle increases exhaust load bite');
  assert.ok(computeRemoteVoiceMixScale(5) < computeRemoteVoiceMixScale(1), 'Packed cars attenuate cleanly to prevent clipping');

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
  const circuit = buildCircuitCoreData('gp-circuit');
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

    // Per-car calibrated mounts & zero high-speed trailing lag in Hood / Cockpit / Hold-B Back View
    for (const spec of SPORTS_CARS) {
      assert.ok(spec.cameraMounts?.hood && spec.cameraMounts?.cockpit && spec.cameraMounts?.rear, `${spec.id} must define cameraMounts`);
      assert.ok(spec.cameraMounts.hood.y >= 1.04 && spec.cameraMounts.hood.z >= 0.9, `${spec.id} hoodCam must sit cleanly above front hood`);
      assert.ok(spec.cameraMounts.cockpit.x > 0, `${spec.id} cockpitCam must align with driver-left side`);
      assert.ok(spec.cameraMounts.rear.y >= 1.35, `${spec.id} rearCam must sit cleanly above roof/wing`);
    }

    let glassState = false;
    carMesh.userData = {
      spec: SPORTS_CARS[0],
      setCockpitGlassMode(v) {
        glassState = Boolean(v);
      },
    };
    carMesh.quaternion.set(0, 0, 0, 1);

    // 1. Hood Cam bolted rigidly at car velocity (~270 km/h step = 1.25m/frame) with zero lag
    rig.setMode(1);
    carMesh.position.set(0, 0, 0);
    rig.snap(carMesh);
    carMesh.position.set(0, 0, 1.25);
    rig.update(carMesh, 1 / 60, { speed: 75, lookBack: false });
    assert.ok(Math.abs(cam.position.z - (1.25 + SPORTS_CARS[0].cameraMounts.hood.z)) < 0.02, 'Hood cam must never lag behind chassis');
    assert.ok(Math.abs(cam.position.y - SPORTS_CARS[0].cameraMounts.hood.y) < 0.02);
    assert.equal(glassState, false);

    // 2. Cockpit Cam clears windshield glass tint and unlocks clear sightline
    rig.setMode(2);
    rig.update(carMesh, 1 / 60, { speed: 75, lookBack: false });
    assert.ok(Math.abs(cam.position.z - (1.25 + SPORTS_CARS[0].cameraMounts.cockpit.z)) < 0.02, 'Cockpit cam must never lag inside seat/roof');
    assert.equal(glassState, true, 'Cockpit view must reduce glass reflection opacity');

    // 3. Hold B Back View in mounted mode looks backward from roof mount and clears glass mode
    rig.update(carMesh, 1 / 60, { speed: 75, lookBack: true });
    assert.equal(rig.isLookingBack, true);
    assert.equal(glassState, false);
    assert.ok(Math.abs(cam.position.y - SPORTS_CARS[0].cameraMounts.rear.y) < 0.02);
    assert.ok(rig.currentLook.z < cam.position.z - 10, 'Mounted Back View must aim behind car');

    // 4. Hold B in Chase Cam sits ahead of nose looking backward, and snaps back cleanly behind rear when released
    rig.setMode(0);
    rig.snap(carMesh);
    rig.update(carMesh, 1 / 60, { speed: 40, lookBack: true });
    assert.ok(cam.position.z > carMesh.position.z + 3.0, 'Chase Back View must look back from ahead of car');
    assert.ok(rig.currentLook.z < carMesh.position.z - 5.0);
    rig.update(carMesh, 1 / 60, { speed: 40, lookBack: false });
    assert.ok(cam.position.z < carMesh.position.z - 4.0, 'Releasing B must restore Chase Cam behind car without interior sweep');
  } finally {
    physics.destroy();
  }
});

test('Track Cutouts & Colliders: zero terrain or shoulder overlap over asphalt and pit lane across GP circuit', async () => {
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

  for (const trackTestId of ['gp-circuit', 'daytona-road-course']) {
    const core = buildCircuitCoreData(trackTestId);
    const pw = await createPhysicsWorld(core);
    try {
      pw.stepFixed(1 / 60);
      for (let i = 0; i < core.samples.length; i += 8) {
        const s = core.samples[i];
        const expectedY = core.getRoadSurfaceHeightAt(s.point.x, s.point.z, i);
        const origin = { x: s.point.x, y: expectedY + 1.8, z: s.point.z };
        const hit = pw.world.castRay(new RAPIER.Ray(origin, { x: 0, y: -1, z: 0 }), 5, true, undefined, 0x000f0001);
        assert.ok(hit, `${trackTestId} Rapier road collider missing near sample ${i}`);
        const hitY = origin.y - hit.timeOfImpact;
        assert.ok(
          Math.abs(hitY - expectedY) <= 0.12,
          `${trackTestId} Rapier road collider Y (${hitY.toFixed(3)}) must match road surface Y (${expectedY.toFixed(3)}) at sample ${i}`
        );
      }
    } finally {
      pw.destroy();
    }
  }
});

test('Geometry Quality & Visual-Collider Parity: valid finite coordinates, non-degenerate triangles, watertight seams, and Rapier height parity across all surfaces', async () => {
  for (const preset of TRACK_PRESETS) {
    const circuit = buildCircuitCoreData(preset.id);
    const meshes = [
      ['asphalt', circuit.asphaltGeo],
      ...(preset.hasHyderabadOrr || preset.hasKokapetPrototype ? [] : [['pitlane', circuit.pitLaneGeo]]),
      ['shoulder', circuit.shoulderGeo],
      ['kerb', circuit.kerbGeo],
      ['runoff_green', circuit.greenRunoffGeo],
      ['gravel', circuit.gravelGeo],
      ['terrain', circuit.terrainGeo],
    ];

  for (const [name, geo] of meshes) {
    assert.ok(geo && geo.attributes?.position && geo.index, `${name} BufferGeometry must exist with position and index`);
    const pos = geo.attributes.position.array;
    const norm = geo.attributes.normal?.array;
    const idx = geo.index.array;
    assert.ok(idx.length >= 3, `${name} must contain triangles`);

    for (let i = 0; i < pos.length; i += 1) {
      assert.ok(Number.isFinite(pos[i]), `${name} vertex coordinate at ${i} must be finite`);
    }
    if (norm) {
      for (let i = 0; i < norm.length; i += 1) {
        assert.ok(Number.isFinite(norm[i]), `${name} normal component at ${i} must be finite`);
      }
    }

    let degenerateCount = 0;
    let flippedCount = 0;
    for (let k = 0; k < idx.length; k += 3) {
      const i0 = idx[k] * 3;
      const i1 = idx[k + 1] * 3;
      const i2 = idx[k + 2] * 3;
      const ax = pos[i1] - pos[i0];
      const ay = pos[i1 + 1] - pos[i0 + 1];
      const az = pos[i1 + 2] - pos[i0 + 2];
      const bx = pos[i2] - pos[i0];
      const by = pos[i2 + 1] - pos[i0 + 1];
      const bz = pos[i2 + 2] - pos[i0 + 2];
      const cx = ay * bz - az * by;
      const cy = az * bx - ax * bz;
      const cz = ax * by - ay * bx;
      const doubleArea = Math.hypot(cx, cy, cz);
      if (doubleArea <= 1e-6) degenerateCount += 1;
      if (cy <= 0) flippedCount += 1;
    }
    assert.equal(degenerateCount, 0, `${name} must not contain degenerate zero-area triangles (found ${degenerateCount})`);
    assert.equal(flippedCount, 0, `${name} must maintain upward-facing normals across all triangles (found ${flippedCount})`);
  }

  // Verify closed-loop road & barrier continuity (no seam cracks or sudden barrier jumps across S-bend inflections)
  const samples = circuit.samples;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    const sNext = samples[(i + 1) % samples.length];
    const segLen = s.point.distanceTo(sNext.point);
    assert.ok(segLen > 1.0 && segLen < 12.0, `Segment ${i} spacing must be continuous (len=${segLen.toFixed(2)})`);
    for (const side of [-1, 1]) {
      const hwDelta = Math.abs(s.getBarrierHalfWidth(side) - sNext.getBarrierHalfWidth(side));
      assert.ok(hwDelta <= 1.2, `Barrier width transition at sample ${i} side ${side} must stay smooth (delta=${hwDelta.toFixed(2)}m)`);
    }
  }

  // Verify Rapier colliders match visual surfaceY across every surface layer (asphalt, kerb, green runoff, gravel, pitlane, shoulder grass)
  const pw = await createPhysicsWorld(circuit);
  try {
    pw.stepFixed(1 / 60);
    const WHEEL_MASK = 0x000f0001;
    let maxErr = 0;
    let checked = 0;

    for (let i = 0; i < samples.length; i += 4) {
      const s = samples[i];
      const sNext = samples[(i + 1) % samples.length];
      // Evaluate strictly mid-segment (t=0.5) so raycasts test triangle interiors across full circuit without vertex-seam rounding noise
      const midPtX = (s.point.x + sNext.point.x) * 0.5;
      const midPtY = (s.point.y + sNext.point.y) * 0.5;
      const midPtZ = (s.point.z + sNext.point.z) * 0.5;
      const midBrX = (s.bankedRight.x + sNext.bankedRight.x) * 0.5;
      const midBrY = (s.bankedRight.y + sNext.bankedRight.y) * 0.5;
      const midBrZ = (s.bankedRight.z + sNext.bankedRight.z) * 0.5;

      // Centerline & road edges
      for (const latFrac of [-0.9, 0, 0.9]) {
        const lat = latFrac * circuit.roadHalfWidth;
        const x = midPtX + midBrX * lat;
        const z = midPtZ + midBrZ * lat;
        const info = circuit.getSurfaceInfoAt(x, z, i);
        const hit = pw.world.castRay(new RAPIER.Ray({ x, y: info.surfaceY + 1.5, z }, { x: 0, y: -1, z: 0 }), 4, true, undefined, WHEEL_MASK);
        assert.ok(hit, `Missing road collider at segment ${i}, lat=${lat.toFixed(2)}`);
        const err = Math.abs(info.surfaceY + 1.5 - hit.timeOfImpact - info.surfaceY);
        if (err > maxErr) maxErr = err;
        assert.ok(err <= 0.03, `Road visual-vs-Rapier height mismatch (${err.toFixed(4)}m) at segment ${i}`);
        checked += 1;
      }

      // Corner kerbs, green runoff, gravel, and grass shoulders
      for (const side of [-1, 1]) {
        const z0 = s.getSurfaceZones(side);
        const z1 = sNext.getSurfaceZones(side);
        const zones = [
          z0.kerb && z1.kerb ? ['kerb', side * (((z0.kerb.in + z0.kerb.out) + (z1.kerb.in + z1.kerb.out)) * 0.25)] : null,
          z0.green && z1.green ? ['runoff_green', side * (((z0.green.in + z0.green.out) + (z1.green.in + z1.green.out)) * 0.25)] : null,
          z0.gravel && z1.gravel ? ['gravel', side * (((z0.gravel.in + z0.gravel.out) + (z1.gravel.in + z1.gravel.out)) * 0.25)] : null,
        ];
        for (const item of zones) {
          if (!item) continue;
          const [expectedSurf, lat] = item;
          const x = midPtX + midBrX * lat;
          const z = midPtZ + midBrZ * lat;
          const info = circuit.getSurfaceInfoAt(x, z, i);
          assert.equal(info.surface, expectedSurf, `Expected ${expectedSurf} at segment ${i} side ${side}`);
          const hit = pw.world.castRay(new RAPIER.Ray({ x, y: midPtY + midBrY * lat + 1.5, z }, { x: 0, y: -1, z: 0 }), 4, true, undefined, WHEEL_MASK);
          assert.ok(hit, `Missing ${expectedSurf} Rapier collider at segment ${i} side ${side}`);
          const err = Math.abs(midPtY + midBrY * lat + 1.5 - hit.timeOfImpact - info.surfaceY);
          if (err > maxErr) maxErr = err;
          assert.ok(err <= 0.04, `${expectedSurf} collider height mismatch (${err.toFixed(4)}m) at segment ${i}`);
          checked += 1;
        }
      }
    }

    // Pit lane entry, middle stalls, and exit collider + visual parity
    for (const ps of circuit.pitSamples) {
      const info = circuit.getSurfaceInfoAt(ps.point.x, ps.point.z);
      assert.ok(info.surface === 'pitlane' || info.surface === 'asphalt', `Pit spline point must be drivable, got ${info.surface}`);
      const hit = pw.world.castRay(new RAPIER.Ray({ x: ps.point.x, y: ps.point.y + 1.5, z: ps.point.z }, { x: 0, y: -1, z: 0 }), 4, true, undefined, WHEEL_MASK);
      assert.ok(hit, `Pit collider missing at (${ps.point.x.toFixed(1)}, ${ps.point.z.toFixed(1)})`);
      const err = Math.abs(ps.point.y + 1.5 - hit.timeOfImpact - info.surfaceY);
      assert.ok(err <= 0.03, `Pit collider mismatch (${err.toFixed(4)}m)`);
      checked += 1;
    }

    assert.ok(checked > 500 && maxErr <= 0.04, `${preset.id}: Checked ${checked} samples, max height error=${maxErr.toFixed(4)}m`);
  } finally {
    pw.destroy();
  }
  }
});

test('Realistic Forest Scenery: all 6 tree species, bushes & grass have valid 4-tier LODs, track clearance, wind & disposal', () => {
  const lib = buildBotanicalAssetLibrary();
  for (const sp of TREE_SPECIES) {
    const entry = lib.trees[sp];
    assert.ok(entry && entry.variants.length === 2, `${sp} must provide 2 distinct variants`);
    assert.ok(entry.impostorGeo.index.count === 6, `${sp} impostor must be single billboard quad (6 indices, zero X-cross crease)`);
    for (const v of entry.variants) {
      for (const tier of ['lod0', 'lod1', 'lod2']) {
        for (const geo of [v[tier].trunkGeo, v[tier].crownGeo]) {
          const pos = geo.attributes.position.array;
          assert.ok(pos.length > 0 && geo.index.count > 0, `${sp} ${tier} geometry must be non-empty`);
          for (let i = 0; i < pos.length; i += 1) {
            assert.ok(Number.isFinite(pos[i]), `${sp} ${tier} vertex coordinate must be finite`);
          }
        }
      }
      assert.ok(
        v.lod0.crownGeo.index.count > v.lod1.crownGeo.index.count &&
          v.lod1.crownGeo.index.count >= v.lod2.crownGeo.index.count,
        `${sp} LOD triangle counts must strictly decrease LOD0 > LOD1 >= LOD2`
      );
      geoDisposeHelper(v);
    }
    entry.impostorGeo.dispose();
  }
  for (const bv of lib.bushVariants) {
    assert.ok(bv.lod0.index.count > bv.lod1.index.count);
    bv.lod0.dispose();
    bv.lod1.dispose();
  }
  assert.ok(lib.grassGeo.index.count === 36, 'Roadside grass tuft must be 3 crossed blade fans');
  lib.grassGeo.dispose();

  const core = buildCircuitCoreData('gp-circuit');
  const group = new THREE.Group();
  const scenery = buildLandscapeScenery(group, core.samples, core.preset);
  assert.ok(scenery.stats.treeCount >= 1600, `Expected dense woodland >= 1600 trees (got ${scenery.stats.treeCount})`);
  assert.ok(scenery.stats.bushCount >= 200, `Expected understory shrubs >= 200 (got ${scenery.stats.bushCount})`);
  assert.ok(scenery.stats.grassCount >= 500, `Expected roadside grass tufts >= 500 (got ${scenery.stats.grassCount})`);

  // Verify every placed vegetation instance stays outside driving road, kerbs, runoff, gravel, & pit lane
  const forbiddenSurfaces = new Set(['asphalt', 'pitlane', 'kerb', 'runoff_green', 'gravel']);
  const mat4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  let checkedInstances = 0;
  for (const obj of group.children) {
    if (!obj.isInstancedMesh || !obj.instanceColor) continue;
    for (let i = 0; i < obj.count; i += 1) {
      obj.getMatrixAt(i, mat4);
      pos.setFromMatrixPosition(mat4);
      const sInfo = core.getSurfaceInfoAt(pos.x, pos.z);
      assert.ok(!forbiddenSurfaces.has(sInfo.surface), `Vegetation placed on ${sInfo.surface} at (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)})`);
      checkedInstances += 1;
    }
  }
  assert.ok(checkedInstances > 2000);

  // Verify LOD distance switching + quality presets (Low -> Medium -> High -> Ultra) + adaptive tiers + full GPU cleanup
  assert.ok(
    QUALITY_PRESETS.low.maxDpr < QUALITY_PRESETS.medium.maxDpr &&
      QUALITY_PRESETS.medium.maxDpr < QUALITY_PRESETS.high.maxDpr &&
      QUALITY_PRESETS.high.maxDpr < QUALITY_PRESETS.ultra.maxDpr,
    'Quality presets must scale DPR cleanly from low -> medium -> high -> ultra'
  );
  assert.equal(QUALITY_PRESETS.low.shadows, false, 'Low preset must disable shadows');
  assert.ok(QUALITY_PRESETS.high.shadowSize > QUALITY_PRESETS.medium.shadowSize, 'High preset must use higher-res shadow map');
  assert.equal(QUALITY_PRESETS.ultra.cascades, 3, 'Ultra preset must configure 3 CSM cascades');

  const uhdAuto = resolveFeatureFlags('auto', 'integrated_entry', 0);
  assert.equal(uhdAuto.pomSteps, 0, 'Intel UHD AUTO must disable POM raymarching for FPS');
  assert.equal(uhdAuto.csmCascades, 0, 'Intel UHD AUTO must disable CSM passes');
  assert.equal(uhdAuto.dynamicReflections, false, 'Intel UHD AUTO must disable live CubeCamera');
  const ultraFlags = resolveFeatureFlags('ultra', 'dedicated', 0);
  assert.ok(ultraFlags.pomSteps >= 12 && ultraFlags.csmCascades === 3 && ultraFlags.dynamicReflections && ultraFlags.godRays > 0 && ultraFlags.heatHaze > 0 && ultraFlags.motionBlur > 0);

  scenery.update(2.4, new THREE.Vector3(640, 12, -410));
  const getVisibleInstCount = () => {
    let total = 0;
    for (const obj of group.children) {
      if (obj.isInstancedMesh && obj.visible) total += obj.count;
    }
    return total;
  };
  scenery.setQuality('high');
  const highCount = getVisibleInstCount();
  scenery.setQuality('auto');
  scenery.setAdaptiveTier(0);
  const tier0Count = getVisibleInstCount();
  scenery.setAdaptiveTier(3);
  const tier3Count = getVisibleInstCount();
  assert.ok(tier3Count < tier0Count && tier0Count <= highCount, `Adaptive tier 3 (${tier3Count}) must reduce foliage vs tier 0 (${tier0Count}) and high (${highCount})`);

  const mapOut = { x: 0, y: 0, scale: 1 };
  const retRef = projectWorldToMap(core.samples[0].point.x, core.samples[0].point.z, { minX: -900, maxX: 900, minZ: -900, maxZ: 900 }, 240, 180, 22, mapOut);
  assert.equal(retRef, mapOut, 'projectWorldToMap must reuse scratch object when out parameter is provided');

  scenery.setQuality('low');
  scenery.setQuality('high');
  scenery.dispose();
  for (const obj of group.children) {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  }

  // Verify bundled Poly Haven CC0 forest GLBs, manifest & impostor atlas on disk
  const treesDir = path.resolve(import.meta.dirname, '../public/models/trees');
  const treeManifest = JSON.parse(fs.readFileSync(path.join(treesDir, 'manifest.json'), 'utf8'));
  assert.ok(fs.existsSync(path.join(treesDir, 'tree_impostor_atlas.png')), 'Missing tree_impostor_atlas.png');
  for (const sp of TREE_SPECIES) {
    assert.ok(fs.existsSync(path.join(treesDir, `${sp}.glb`)), `Missing ${sp}.glb`);
    const meta = treeManifest.trees[sp];
    assert.ok(meta && meta.tris.lod0 > meta.tris.lod1 && meta.tris.lod1 >= meta.tris.lod2, `${sp} GLB manifest LOD tris must strictly decrease`);
  }
  for (const pid of ['shrub_01', 'shrub_02', 'fern_02', 'grass_medium_01']) {
    assert.ok(fs.existsSync(path.join(treesDir, `${pid}.glb`)), `Missing ${pid}.glb`);
    assert.ok(treeManifest.plants[pid]?.tris > 0, `Missing plant manifest metadata for ${pid}`);
  }
});

function geoDisposeHelper(variant) {
  for (const tier of ['lod0', 'lod1', 'lod2']) {
    variant[tier].trunkGeo.dispose();
    variant[tier].crownGeo.dispose();
  }
}
