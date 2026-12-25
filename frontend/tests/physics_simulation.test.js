import test from 'node:test';
import assert from 'node:assert/strict';

import { SPORTS_CARS, AI_DRIVER_NAMES } from '../src/vehicles/carSpecs.js';
import { buildCircuitCoreData, TRACK_PRESETS, ROAD_HALF_WIDTH } from '../src/tracks/circuitData.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';
import { AIRacerController } from '../src/ai/aiDriver.js';
import { RACE_STATES, RaceManager } from '../src/race/raceManager.js';
import { computeTrackMapBounds, projectWorldToMap } from '../src/ui/trackMap.js';

const DT = 1 / 60;

function stepWorld(physics, aiList, vehicles, steps, isRacing = true) {
  for (let i = 0; i < steps; i += 1) {
    for (const ai of aiList) {
      ai.update(DT, vehicles, isRacing);
    }
    physics.stepFixed(DT);
  }
}

test('Section J (1-8, 11, 13): Rapier3D collisions, CCD, barrier bounds, off-road, braking/reverse, steering, suspension & 6 active AI cars', async () => {
  const circuit = buildCircuitCoreData();
  const physics = await createPhysicsWorld(circuit);

  try {
    // 1. Spawn all 6 racing cars on staggered grid slots (no initial overlap)
    const vehicles = SPORTS_CARS.slice(0, 6).map((spec, idx) => physics.addVehicle(spec, circuit.gridSlots[idx]));
    assert.equal(vehicles.length, 6);

    // Let suspension settle cleanly for 15 frames and check wheel ground contact + Y level
    for (let i = 0; i < 15; i += 1) {
      physics.stepFixed(DT);
    }
    for (const v of vehicles) {
      const p = v.chassisBody.translation();
      assert.ok(p.y > -0.2 && p.y < 0.8, `Car should rest on track surface, got y=${p.y}`);
      assert.ok(v.vc.wheelIsInContact(0) && v.vc.wheelIsInContact(2), 'Wheels must contact road trimesh');
    }

    // 2. Acceleration, steering, speedometer (m/s * 3.6), suspension & wheel rotation
    const player = vehicles[0];
    const startRotY = player.currQuat.y;
    for (let i = 0; i < 120; i += 1) {
      player.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: true });
      physics.stepFixed(DT);
    }
    const linVel = player.chassisBody.linvel();
    const actualVel = Math.hypot(linVel.x, linVel.y, linVel.z);
    assert.ok(actualVel > 12, `Car must accelerate progressively, got ${actualVel} m/s`);
    assert.ok(Math.abs(player.actualSpeedMs - actualVel) < 0.05, 'Speedometer source must equal rigidbody velocity magnitude');
    const wheelRots = player.getWheelRotations();
    assert.ok(Math.abs(wheelRots[2]) > 5, 'Rear wheels must rotate realistically when accelerating');
    const suspOffsets = player.getWheelSuspensionOffsets();
    assert.equal(suspOffsets.length, 4);
    assert.ok(suspOffsets.every((o) => Number.isFinite(o)));

    // Steer left and confirm heading turns
    for (let i = 0; i < 40; i += 1) {
      player.setControls({ throttle: 0.7, steer: 1, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    assert.notEqual(player.currQuat.y, startRotY, 'Steering must rotate vehicle heading');

    // Braking to stop, then holding reverse (-1) enters Gear R and reverses
    for (let i = 0; i < 120; i += 1) {
      player.setControls({ throttle: -1, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    assert.ok(player.speedMs < 0.5, `Car must decelerate under braking, speedMs=${player.speedMs}`);
    for (let i = 0; i < 90; i += 1) {
      player.setControls({ throttle: -1, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    assert.equal(player.gear, 'R', 'Reverse gear must engage when holding brake/reverse from standstill');
    assert.ok(player.speedMs < -2.0, `Car must reverse cleanly, got speedMs=${player.speedMs}`);

    // Traction control toggle
    assert.equal(physics.setTractionControl(false), false);
    assert.equal(physics.getTractionControl(), false);
    assert.equal(physics.setTractionControl(true), true);

    // 3. Player vs AI car collision + High-speed CCD + no tunneling or sky launch
    const pPose = { x: 0, y: 0.02, z: 108, yaw: Math.PI / 2 };
    const aiPose = { x: 10, y: 0.02, z: 108, yaw: Math.PI / 2 };
    player.resetToPose(pPose);
    vehicles[1].resetToPose(aiPose);
    vehicles[1].setControls({ throttle: 0, steer: 0, handbrake: true, nitro: false });

    for (let i = 0; i < 105; i += 1) {
      player.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: true });
      physics.stepFixed(DT);
    }
    const p1 = player.chassisBody.translation();
    const p2 = vehicles[1].chassisBody.translation();
    const dx = Math.abs(p1.x - p2.x);
    assert.ok(dx >= 4.0, `Full-length bumper colliders must prevent interpenetration (dx=${dx})`);
    assert.ok(p1.y < 2.2 && p2.y < 2.2, `Collision must not launch cars skyward (y1=${p1.y}, y2=${p2.y})`);
    assert.ok(p2.x > 10.2, `Impacted AI car must receive real rigid-body collision impulse (p2.x=${p2.x})`);

    // AI vs AI head-to-tail collision separation
    vehicles[3].resetToPose({ x: -10, y: 0.02, z: 108, yaw: Math.PI / 2 });
    vehicles[4].resetToPose({ x: -2, y: 0.02, z: 108, yaw: Math.PI / 2 });
    vehicles[3].chassisBody.setLinvel({ x: 30, y: 0, z: 0 }, true);
    for (let i = 0; i < 30; i += 1) {
      vehicles[3].setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      vehicles[4].setControls({ throttle: 0, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    const ai3 = vehicles[3].chassisBody.translation();
    const ai4 = vehicles[4].chassisBody.translation();
    assert.ok(Math.abs(ai4.x - ai3.x) >= 4.0, 'AI vs AI cars must collide cleanly at bumper bounds without overlapping');
    assert.ok(ai4.x > -1.0, `AI[4] must move forward on impact (ai4.x=${ai4.x})`);

    // 4. Car against safety barrier at high speed (CCD prevents tunneling)
    const fastCar = vehicles[2];
    fastCar.resetToPose({ x: 10, y: 0.02, z: 108, yaw: 0 }); // Aimed directly at outer barrier (+Z)
    fastCar.chassisBody.setLinvel({ x: 0, y: 0, z: 58 }, true);
    for (let i = 0; i < 45; i += 1) {
      fastCar.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    const fbPos = fastCar.chassisBody.translation();
    const nearestBar = circuit.getNearestSample(fbPos.x, fbPos.z);
    const distFromCenter = Math.hypot(fbPos.x - nearestBar.sample.point.x, fbPos.z - nearestBar.sample.point.z);
    assert.ok(distFromCenter <= circuit.barrierHalfWidth + 1.2, `Barrier must stop car cleanly (dist=${distFromCenter})`);
    assert.ok(fbPos.y >= -0.3 && fbPos.y < 2.4, `Barrier crash must keep car grounded (y=${fbPos.y})`);

    // 5. Entering & leaving the road (offTrack flag + speed cap reduction)
    fastCar.resetToPose({ x: 10, y: 0.02, z: 108 - (circuit.roadHalfWidth + 2.0), yaw: Math.PI / 2 });
    physics.stepFixed(DT);
    assert.equal(fastCar.offTrack, true, 'Car past asphalt edge must register offTrack');
    fastCar.resetToPose({ x: 10, y: 0.02, z: 108, yaw: Math.PI / 2 });
    physics.stepFixed(DT);
    assert.equal(fastCar.offTrack, false, 'Car centered on asphalt must clear offTrack');

    // 6. All 6 cars (1 player + 5 AI) racing simultaneously + AI-vs-AI collision handling
    vehicles.forEach((v, i) => v.resetToPose(circuit.gridSlots[i]));
    const ais = vehicles.slice(1).map((v, i) => new AIRacerController(v, circuit, i));
    player.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
    stepWorld(physics, ais, vehicles, 180, true); // 3 full seconds of simultaneous grid launch

    vehicles.forEach((v, i) => {
      const pos = v.chassisBody.translation();
      assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.z), `Car ${i} coordinates finite`);
      const moved = Math.hypot(pos.x - circuit.gridSlots[i].x, pos.z - circuit.gridSlots[i].z);
      assert.ok(moved > 18, `All 6 cars must actively race off grid; car ${i} moved ${moved.toFixed(1)}m`);
      assert.ok(pos.y > -0.4 && pos.y < 5.0, `Car ${i} stayed cleanly grounded (y=${pos.y})`);
    });
  } finally {
    physics.destroy();
  }
});

test('Section J (9, 10, 12): Authoritative RaceManager snapshot, live positions, lap progression & Minimap projection', async () => {
  const circuit = buildCircuitCoreData();
  const physics = await createPhysicsWorld(circuit);

  try {
    const vehicles = SPORTS_CARS.slice(0, 6).map((spec, idx) => physics.addVehicle(spec, circuit.gridSlots[idx]));
    const racers = vehicles.map((vehicle, idx) => ({
      id: SPORTS_CARS[idx].id,
      name: idx === 0 ? 'PLAYER' : AI_DRIVER_NAMES[idx - 1],
      carSpec: SPORTS_CARS[idx],
      paintHex: SPORTS_CARS[idx].defaultColor,
      isPlayer: idx === 0,
      slot: circuit.gridSlots[idx],
      vehicle,
      mesh: null,
    }));

    const rm = new RaceManager(circuit, { totalLaps: 3 });
    rm.setupGrid(racers);

    // Must never expose undefined before start / first render
    const preSnap = rm.getSnapshot();
    assert.equal(preSnap.playerPosition, 1);
    assert.equal(preSnap.totalCars, 6);
    assert.equal(preSnap.playerLap, 1);
    assert.equal(preSnap.totalLaps, 3);
    assert.equal(preSnap.playerCheckpoint, 0);

    rm.startCountdown(3);
    // Advance past 3.2s countdown
    for (let i = 0; i < 200; i += 1) rm.update(DT);
    assert.equal(rm.state, RACE_STATES.RACING);

    // Move AI[1] cleanly past sector 1 ahead of Player -> Player drops to P2
    const sampleCount = circuit.samples.length;
    const s1 = circuit.samples[(circuit.finishSampleIdx + Math.round(sampleCount * 0.18)) % sampleCount];
    vehicles[1].resetToPose({ x: s1.point.x, y: s1.point.y + 0.05, z: s1.point.z, yaw: Math.atan2(s1.flatTangent.x, s1.flatTangent.z) });
    rm.update(DT);
    assert.equal(rm.getSnapshot().playerPosition, 2, 'Player must drop to 2 / 6 when AI leads ahead on spline');

    // Walk Player cleanly through all 6 ordered sectors around circuit -> advance to Lap 2 and overtake P1
    for (const frac of [0.18, 0.35, 0.52, 0.68, 0.85, 0.02]) {
      const s = circuit.samples[(circuit.finishSampleIdx + Math.round(sampleCount * frac)) % sampleCount];
      vehicles[0].resetToPose({ x: s.point.x, y: s.point.y + 0.05, z: s.point.z, yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z) });
      rm.update(DT);
    }
    const postLapSnap = rm.getSnapshot();
    assert.equal(postLapSnap.playerLap, 2, 'Passing all ordered checkpoints and start line advances Lap 1 -> 2');
    assert.equal(postLapSnap.playerPosition, 1, 'Leader on Lap 2 retakes P1 / 6');

    // Minimap projection accuracy matches track bounds cleanly
    const bounds = computeTrackMapBounds(circuit.samples);
    const fs = circuit.samples[circuit.finishSampleIdx];
    const mappedFinish = projectWorldToMap(fs.point.x, fs.point.z, bounds, 312, 256, 22);
    assert.ok(mappedFinish.x > 20 && mappedFinish.x < 300);
    assert.ok(mappedFinish.y > 20 && mappedFinish.y < 240);
  } finally {
    physics.destroy();
  }
});

test('GP Circuit banking, gravel/kerb surface zones, and high-speed AI lap progression stay continuous', async () => {
  const circuit = buildCircuitCoreData('gp-circuit');
  const physics = await createPhysicsWorld(circuit);

  try {
    // 1. Verify zero spline self-overlap & continuous banked kerb/gravel surface geometry
    assert.ok(circuit.totalLength > 1400, `GP circuit should be >= 1400m, got ${circuit.totalLength}`);
    const surfData = circuit.getTrackSurfaceGeometryData();
    assert.ok(surfData.roadPos.length > 0 && surfData.pitPos.length > 0 && surfData.kerbPos.length > 0);
    assert.ok(circuit.greenRunoffGeo && circuit.gravelGeo, 'Circuit must include green runoff and gravel trap geometry');

    // Verify surface info differentiates asphalt vs gravel trap on high-curvature outer corner
    const gravelSample = circuit.samples.find((s) => s.gravelOuterSide !== 0);
    assert.ok(gravelSample, 'GP circuit must contain flared corner gravel zones');
    const outSign = gravelSample.gravelOuterSide;
    const gx = gravelSample.point.x + gravelSample.right.x * outSign * (circuit.roadHalfWidth + 5.0);
    const gz = gravelSample.point.z + gravelSample.right.z * outSign * (circuit.roadHalfWidth + 5.0);
    const surfInfo = circuit.getSurfaceInfoAt(gx, gz, gravelSample.index);
    assert.equal(surfInfo.surface, 'gravel');
    assert.equal(surfInfo.offTrack, true);

    // 2. Drive AI cars continuously for a full simulated lap across all 6 ordered checkpoints
    const vehicles = SPORTS_CARS.slice(0, 2).map((spec, idx) => physics.addVehicle(spec, circuit.gridSlots[idx]));
    const ais = vehicles.map((v, idx) => new AIRacerController(v, circuit, idx));
    const racers = vehicles.map((vehicle, idx) => ({
      id: SPORTS_CARS[idx].id,
      name: idx === 0 ? 'PLAYER' : AI_DRIVER_NAMES[idx - 1],
      carSpec: SPORTS_CARS[idx],
      paintHex: SPORTS_CARS[idx].defaultColor,
      isPlayer: idx === 0,
      slot: circuit.gridSlots[idx],
      vehicle,
      mesh: null,
    }));
    const rm = new RaceManager(circuit, { totalLaps: 2 });
    rm.setupGrid(racers);
    rm.startCountdown(2);
    for (let i = 0; i < 200; i += 1) rm.update(DT);

    // Simulate up to 130s (7800 ticks) until leader crosses into Lap 2 cleanly across the ~4 km GP lap
    for (let step = 0; step < 7800; step += 1) {
      for (const ai of ais) ai.update(DT, vehicles, true);
      physics.stepFixed(DT);
      rm.update(DT);
      if (rm.getSnapshot().playerLap >= 2) break;
    }

    const lapSnap = rm.getSnapshot();
    assert.ok(lapSnap.playerLap >= 2, `AI must complete a full 4.0km GP lap cleanly (got lap=${lapSnap.playerLap}, cp=${lapSnap.playerCheckpoint})`);

    for (const [idx, v] of vehicles.entries()) {
      const p = v.chassisBody.translation();
      const near = circuit.getNearestSample(p.x, p.z, v.lastSampleIdx);
      const lat = Math.hypot(p.x - near.sample.point.x, p.z - near.sample.point.z);
      assert.ok(p.y > -0.5 && p.y < 18, `Vehicle ${idx} elevation finite on hillside circuit (y=${p.y})`);
      assert.ok(lat <= near.sample.getBarrierHalfWidth(1) + 3.0, `Vehicle ${idx} contained within barriers (lat=${lat})`);
    }
  } finally {
    physics.destroy();
  }
});

test('All tracks maintain smooth corner radii above roadHalfWidth with zero suppressed barriers', () => {
  for (const preset of TRACK_PRESETS) {
    const circuit = buildCircuitCoreData(preset.id);
    let minRadius = Infinity;
    let suppressedSides = 0;

    for (const s of circuit.samples) {
      const r = s.curvature > 1e-4 ? 1 / s.curvature : 9999;
      if (r < minRadius) minRadius = r;
      if (s.isBarrierSuppressed('left')) suppressedSides += 1;
      if (s.isBarrierSuppressed('right')) suppressedSides += 1;
    }

    assert.ok(
      minRadius > ROAD_HALF_WIDTH + 2.0,
      `${preset.id} min corner radius must exceed road half-width (${ROAD_HALF_WIDTH}m) smoothly; got ${minRadius.toFixed(2)}m`
    );
    assert.equal(suppressedSides, 0, `${preset.id} must not suppress barriers cleanly around corners`);
  }
});

test('Controlled handbrake drift holds stable slip angle without spinning out and recovers on release', async () => {
  const baseCircuit = buildCircuitCoreData('gp-circuit');
  const s0 = baseCircuit.samples[0];
  const openCircuit = {
    ...baseCircuit,
    samples: baseCircuit.samples.map((s) => ({ ...s, getBarrierHalfWidth: () => 900 })),
    roadHalfWidth: 900,
    barrierHalfWidth: 900,
    getTrackSurfaceGeometryData: () => ({
      roadPos: new Float32Array([-900, 0, -900, -900, 0, 900, 900, 0, 900, 900, 0, -900]),
      roadIdx: new Uint32Array([0, 1, 2, 0, 2, 3]),
    }),
    getNearestSample: () => ({ index: 0, sample: { ...s0, getBarrierHalfWidth: () => 900 } }),
    getGroundHeightAt: () => 0,
    getSurfaceInfoAt: (x, z, hint) => ({
      surface: 'asphalt',
      offTrack: false,
      nearest: baseCircuit.getNearestSample(x, z, hint),
      barrierHW: 900,
    }),
  };

  const physics = await createPhysicsWorld(openCircuit);
  const toRemove = [];
  physics.world.forEachCollider((c) => {
    const cg = c.collisionGroups() >>> 16;
    if ((cg & 2) !== 0) toRemove.push(c);
  });
  for (const c of toRemove) physics.world.removeCollider(c, false);

  try {
    const v = physics.addVehicle(SPORTS_CARS[0], {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
    });

    for (let i = 0; i < 320; i += 1) {
      v.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }

    let maxSlipDeg = 0;
    let activeDriftFrames = 0;
    for (let i = 0; i < 90; i += 1) {
      v.setControls({ throttle: 1, steer: 1, handbrake: true, nitro: false });
      physics.stepFixed(DT);
      if (v.drifting) activeDriftFrames += 1;
      const lv = v.chassisBody.linvel();
      const q = v.chassisBody.rotation();
      const fwdX = 2 * (q.x * q.z + q.w * q.y);
      const fwdZ = 1 - 2 * (q.x * q.x + q.y * q.y);
      const dot = Math.max(-1, Math.min(1, (lv.x * fwdX + lv.z * fwdZ) / Math.max(0.1, Math.hypot(lv.x, lv.z))));
      const slipDeg = (Math.acos(dot) * 180) / Math.PI;
      if (slipDeg > maxSlipDeg) maxSlipDeg = slipDeg;
      assert.equal(v.braking, false, 'Throttle handbrake drift must not flag deceleration braking');
    }

    const driftEndKmh = v.actualSpeedMs * 3.6;
    assert.ok(activeDriftFrames >= 60, `Expected sustained drift frames >= 60, got ${activeDriftFrames}`);
    assert.ok(maxSlipDeg >= 18 && maxSlipDeg <= 38, `Expected controllable 18-38deg slip peak, got ${maxSlipDeg.toFixed(1)}deg`);
    assert.ok(driftEndKmh >= 42 && v.speedMs > 8, `Drift must sustain forward speed >= 42 km/h, got ${driftEndKmh.toFixed(1)} km/h`);

    for (let i = 0; i < 20; i += 1) {
      v.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    const lv = v.chassisBody.linvel();
    const q = v.chassisBody.rotation();
    const fwdX = 2 * (q.x * q.z + q.w * q.y);
    const fwdZ = 1 - 2 * (q.x * q.x + q.y * q.y);
    const dot = Math.max(-1, Math.min(1, (lv.x * fwdX + lv.z * fwdZ) / Math.max(0.1, Math.hypot(lv.x, lv.z))));
    const postRecoverySlipDeg = (Math.acos(dot) * 180) / Math.PI;
    assert.ok(postRecoverySlipDeg < 6, `Car must recover straight cleanly (<6deg slip), got ${postRecoverySlipDeg.toFixed(1)}deg`);
  } finally {
    physics.destroy();
  }
});

test('Surface Classification & Boundary Transitions: continuous projection distinguishes all 6 surface types accurately', () => {
  const circuit = buildCircuitCoreData('gp-circuit');
  const samples = circuit.samples;

  // Locate a corner with kerb + green runoff + outer gravel trap, plus straight without corner runoff
  const cornerIdx = samples.findIndex((s, i) => {
    const sNext = samples[(i + 1) % samples.length];
    return (
      (s.getSurfaceZones(1).gravel && sNext.getSurfaceZones(1).gravel && s.getSurfaceZones(1).kerb && sNext.getSurfaceZones(1).kerb) ||
      (s.getSurfaceZones(-1).gravel && sNext.getSurfaceZones(-1).gravel && s.getSurfaceZones(-1).kerb && sNext.getSurfaceZones(-1).kerb)
    );
  });
  assert.ok(cornerIdx >= 0, 'Must locate a corner with kerb, green runoff, and gravel trap');
  const cs = samples[cornerIdx];
  const csNext = samples[(cornerIdx + 1) % samples.length];
  const outSide = cs.getSurfaceZones(1).gravel && csNext.getSurfaceZones(1).gravel ? 1 : -1;
  const zones = cs.getSurfaceZones(outSide);

  const probe = (sample, lat) => {
    const px = sample.point.x + sample.bankedRight.x * lat;
    const pz = sample.point.z + sample.bankedRight.z * lat;
    return circuit.getSurfaceInfoAt(px, pz, sample.index);
  };

  // 1. Asphalt (center & inside road edge)
  const sAsphalt = probe(cs, 0);
  assert.equal(sAsphalt.surface, 'asphalt');
  assert.equal(sAsphalt.offTrack, false);
  const sAsphaltEdge = probe(cs, outSide * (circuit.roadHalfWidth - 0.3));
  assert.equal(sAsphaltEdge.surface, 'asphalt');
  assert.equal(sAsphaltEdge.offTrack, false);

  // 2. Kerb & Asphalt-to-Kerb boundary
  const sKerb = probe(cs, outSide * ((zones.kerb.in + zones.kerb.out) * 0.5 + 0.35));
  assert.equal(sKerb.surface, 'kerb');
  assert.equal(sKerb.offTrack, false);

  // 3. Green FIA runoff & Kerb-to-Green boundary
  const sGreen = probe(cs, outSide * ((zones.green.in + zones.green.out) * 0.5 + 0.25));
  assert.equal(sGreen.surface, 'runoff_green');
  assert.equal(sGreen.offTrack, true);

  // 4. Gravel trap & Green-to-Gravel boundary
  const sGravel = probe(cs, outSide * ((zones.gravel.in + zones.gravel.out) * 0.5));
  assert.equal(sGravel.surface, 'gravel');
  assert.equal(sGravel.offTrack, true);

  // 5. Grass outside barrier & on straight shoulder outside road edge
  const straightSample = samples.find((s) => s.curvature < 0.004 && Math.abs(s.point.z - 108) > 25);
  assert.ok(straightSample, 'Must locate straight grass shoulder sample away from pit lane');
  const sGrassShoulder = probe(straightSample, circuit.roadHalfWidth + 1.4);
  assert.equal(sGrassShoulder.surface, 'grass');
  assert.equal(sGrassShoulder.offTrack, true);

  // 6. Pit lane along entry, mid stalls, and exit (all offTrack === false)
  const pitMid = circuit.pitSamples[Math.floor(circuit.pitSamples.length * 0.5)];
  const pitEntry = circuit.pitSamples[7];
  const pitExit = circuit.pitSamples[circuit.pitSamples.length - 8];
  for (const ps of [pitEntry, pitMid, pitExit]) {
    const info = circuit.getSurfaceInfoAt(ps.point.x, ps.point.z);
    assert.equal(info.surface, 'pitlane', `Expected pitlane at (${ps.point.x.toFixed(1)}, ${ps.point.z.toFixed(1)}), got ${info.surface}`);
    assert.equal(info.offTrack, false);
  }

  // Continuous mid-segment interpolation accuracy check
  const nextS = samples[(cornerIdx + 1) % samples.length];
  const midX = (cs.point.x + nextS.point.x) * 0.5 + cs.bankedRight.x * 2.5;
  const midZ = (cs.point.z + nextS.point.z) * 0.5 + cs.bankedRight.z * 2.5;
  const midProj = circuit.projectOntoTrack(midX, midZ, cs.index);
  assert.ok(midProj.segmentT > 0.25 && midProj.segmentT < 0.75, `Segment interpolation parameter should sit cleanly mid-segment (${midProj.segmentT})`);
  assert.ok(Math.abs(midProj.signedLat - 2.5) < 0.35, `Signed lateral distance must match 2.5m (got ${midProj.signedLat.toFixed(2)})`);
});

test('Physics Surface Behavior, Pit Travel & High-Speed Barrier Containment: gravel drag, wheel contact, pit entry/exit, and wall CCD', async () => {
  const circuit = buildCircuitCoreData('gp-circuit');
  const pw = await createPhysicsWorld(circuit);

  try {
    const car = pw.addVehicle(SPORTS_CARS[0], { x: 0, y: 0, z: 108, yaw: Math.PI / 2 });

    // 1. Enter pit entry at race approach speed (~72 km/h) and drive through Pit Entry -> Pit Stalls -> Pit Exit without obstruction or false reset
    const pitEntrySample = circuit.pitSamples[3];
    const pitEntryYaw = Math.atan2(pitEntrySample.tangent.x, pitEntrySample.tangent.z);
    car.resetToPose({ x: pitEntrySample.point.x, y: pitEntrySample.point.y, z: pitEntrySample.point.z, yaw: pitEntryYaw });
    for (let i = 0; i < 15; i += 1) pw.stepFixed(DT);
    car.chassisBody.setLinvel({ x: pitEntrySample.tangent.x * 20, y: 0, z: pitEntrySample.tangent.z * 20 }, true);

    let sawPitlane = false;
    let wheelOffGroundCount = 0;
    for (let step = 0; step < 520; step += 1) {
      const pos = car.chassisBody.translation();
      // Steer gently along pitSamples centerline
      let bestP = 0;
      let bestD2 = Infinity;
      for (let p = 0; p < circuit.pitSamples.length; p += 1) {
        const d2 = (pos.x - circuit.pitSamples[p].point.x) ** 2 + (pos.z - circuit.pitSamples[p].point.z) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestP = p; }
      }
      const target = circuit.pitSamples[Math.min(circuit.pitSamples.length - 1, bestP + 3)];
      const q = car.chassisBody.rotation();
      const fwdX = 2 * (q.x * q.z + q.w * q.y);
      const fwdZ = 1 - 2 * (q.x * q.x + q.y * q.y);
      const dx = target.point.x - pos.x;
      const dz = target.point.z - pos.z;
      const cross = fwdX * dz - fwdZ * dx;
      const steerCmd = Math.max(-0.8, Math.min(0.8, -cross * 0.08));
      car.setControls({ throttle: 0.65, steer: steerCmd, handbrake: false, nitro: false });
      pw.stepFixed(DT);
      if (car.surfaceType === 'pitlane') sawPitlane = true;
      if (!car.vc.wheelIsInContact(0) || !car.vc.wheelIsInContact(2)) wheelOffGroundCount += 1;
      if (pos.x > 130) break;
    }
    const afterPitPos = car.chassisBody.translation();
    assert.ok(sawPitlane, 'Car driving pit spline must register pitlane surface');
    assert.ok(afterPitPos.x > 120, `Pit entry and exit must stay completely open to exit back onto track (x=${afterPitPos.x.toFixed(1)})`);
    assert.equal(wheelOffGroundCount, 0, 'Wheels must stay grounded throughout pit lane');

    // 2. Gravel deceleration test: spawn on outer corner gravel trap at 45 m/s and confirm strong slowdown & valid wheel ground contact
    const gravelIdx = circuit.samples.findIndex((s, i) => {
      const sNext = circuit.samples[(i + 1) % circuit.samples.length];
      return s.gravelOuterSide !== 0 && sNext.gravelOuterSide === s.gravelOuterSide;
    });
    assert.ok(gravelIdx >= 0);
    const gs = circuit.samples[gravelIdx];
    const gSide = gs.gravelOuterSide;
    const gZone = gs.getSurfaceZones(gSide).gravel;
    const midGravelLat = gSide * ((gZone.in + gZone.out) * 0.5);
    const gx = gs.point.x + gs.bankedRight.x * midGravelLat;
    const gz = gs.point.z + gs.bankedRight.z * midGravelLat;
    const gy = gs.point.y + gs.bankedRight.y * midGravelLat + 0.02;
    const gYaw = Math.atan2(gs.flatTangent.x, gs.flatTangent.z);
    car.resetToPose({ x: gx, y: gy, z: gz, yaw: gYaw });
    car.chassisBody.setLinvel({ x: gs.flatTangent.x * 45, y: 0, z: gs.flatTangent.z * 45 }, true);
    for (let i = 0; i < 90; i += 1) {
      car.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      pw.stepFixed(DT);
    }
    const gravelEndSpeed = car.actualSpeedMs;
    const gravelPostPos = car.chassisBody.translation();
    const gravelPostSurf = circuit.getSurfaceInfoAt(gravelPostPos.x, gravelPostPos.z, gravelIdx);
    assert.ok(gravelEndSpeed < 34, `Gravel resistance and lower speed cap must slow car from 45 m/s, got ${gravelEndSpeed.toFixed(1)} m/s`);
    assert.ok(car.vc.wheelIsInContact(0) && car.vc.wheelIsInContact(2), 'All axles must stay in contact with gravel collider');
    assert.ok(
      Math.abs(gravelPostPos.y - gravelPostSurf.surfaceY) < 0.35,
      `Car must rest smoothly on gravel collider (y=${gravelPostPos.y.toFixed(2)}, expected=${gravelPostSurf.surfaceY.toFixed(2)})`
    );

    // 3. High-speed (>180 km/h) angled barrier collision containment test (no tunneling, no sky launch, no barrel roll)
    const straightIdx = circuit.samples.findIndex((s) => s.point.z < -200 && s.curvature < 0.004);
    assert.ok(straightIdx >= 0);
    const ws = circuit.samples[straightIdx];
    const angledYaw = Math.atan2(ws.flatTangent.x + ws.right.x * 0.42, ws.flatTangent.z + ws.right.z * 0.42);
    car.resetToPose({ x: ws.point.x, y: ws.point.y + 0.05, z: ws.point.z, yaw: angledYaw });
    const dirX = Math.sin(angledYaw);
    const dirZ = Math.cos(angledYaw);
    car.chassisBody.setLinvel({ x: dirX * 56, y: 0, z: dirZ * 56 }, true); // 201 km/h!

    let maxHeightAboveTrack = -Infinity;
    for (let i = 0; i < 90; i += 1) {
      car.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      pw.stepFixed(DT);
      const cp = car.chassisBody.translation();
      const stepInfo = circuit.getSurfaceInfoAt(cp.x, cp.z, car.lastSampleIdx);
      assert.ok(
        stepInfo.absLat <= stepInfo.barrierHW + 0.3,
        `High-speed car must stay contained inside local barrier at step ${i} (${stepInfo.absLat.toFixed(2)} <= ${stepInfo.barrierHW.toFixed(2)})`
      );
      const heightAboveTrack = cp.y - stepInfo.trackY;
      if (heightAboveTrack > maxHeightAboveTrack) maxHeightAboveTrack = heightAboveTrack;
    }
    const hitTilt = car.chassisBody.rotation();
    assert.ok(maxHeightAboveTrack < 2.0, `Barrier impact must not launch car into the air (maxDeltaY=${maxHeightAboveTrack.toFixed(2)})`);
    assert.ok(hitTilt.x * hitTilt.x + hitTilt.z * hitTilt.z < 0.12, 'Barrier impact must not flip car upside down');
  } finally {
    pw.destroy();
  }
});

test('Multiplayer Kinematic Colliders: car-to-car physical impact, pit wall collision, impulse relay & cleanup', async () => {
  const circuit = buildCircuitCoreData('gp-circuit');
  const pw = await createPhysicsWorld(circuit);

  try {
    const localCar = pw.addVehicle(SPORTS_CARS[0], { x: 0, y: 0.02, z: 108, yaw: Math.PI / 2 });
    const remoteSpec = SPORTS_CARS[1];
    const remoteProxy = pw.addRemoteVehicle('remote_friend', remoteSpec, { x: 12, y: 0.02, z: 108, yaw: Math.PI / 2 });
    assert.equal(pw.remoteVehicles.length, 1);

    // 1. Accelerate local car directly into remote kinematic proxy at high speed -> must NOT pass through!
    localCar.chassisBody.setLinvel({ x: 36, y: 0, z: 0 }, true);
    let sawPendingRelay = null;
    for (let i = 0; i < 40; i += 1) {
      localCar.setControls({ throttle: 1, steer: 0, handbrake: false, nitro: false });
      pw.stepFixed(DT);
      if (localCar.pendingCollisionEvents.length > 0 && !sawPendingRelay) {
        sawPendingRelay = localCar.pendingCollisionEvents.shift();
      }
    }
    const postPos = localCar.chassisBody.translation();
    assert.ok(postPos.x < 10.0, `Local car must not pass through remote kinematic car (local x=${postPos.x.toFixed(2)}, remote x=12.0)`);
    assert.ok(postPos.y < 1.8, `Player-to-player collision must stay grounded (y=${postPos.y.toFixed(2)})`);
    assert.ok(sawPendingRelay, 'Car-to-car collision must enqueue bidirectional collision event for relay');
    assert.equal(sawPendingRelay.targetPlayerId, 'remote_friend');

    // 2. Apply received external collision impulse cleanly to impacted vehicle
    const preLv = localCar.chassisBody.linvel();
    const hitStrength = pw.applyExternalCollisionImpulse(localCar, { dvx: -10, dvz: 4, yawDelta: 0.4, strength: 12 });
    assert.equal(hitStrength, 12);
    const postLv = localCar.chassisBody.linvel();
    assert.ok(postLv.x < preLv.x - 5, 'External collision impulse must deflect receiving player rigid body');

    // 3. Pit wall collision check (dividing wall at Z = 119.2, X in -66..+76)
    localCar.resetToPose({ x: 10, y: 0.02, z: 108, yaw: 0 });
    localCar.chassisBody.setLinvel({ x: 0, y: 0, z: 34 }, true);
    for (let i = 0; i < 45; i += 1) {
      localCar.setControls({ throttle: 0.8, steer: 0, handbrake: false, nitro: false });
      pw.stepFixed(DT);
    }
    const pitWallPos = localCar.chassisBody.translation();
    assert.ok(pitWallPos.z < 119.0, `Pit dividing wall must stop car cleanly (z=${pitWallPos.z.toFixed(2)} < 119.0)`);

    // 4. Remove remote player cleanly
    pw.removeRemoteVehicle(remoteProxy);
    assert.equal(pw.remoteVehicles.length, 0);
  } finally {
    pw.destroy();
  }
});

test('Daytona International Speedway: 20-deg banked bowls, high-speed containment, pit wall & 6-car AI navigation', async () => {
  const circuit = buildCircuitCoreData('daytona-road-course');
  assert.equal(circuit.trackId, 'daytona-road-course');
  assert.equal(circuit.gridSlots.length, 6);
  const physics = await createPhysicsWorld(circuit);

  try {
    const cars = SPORTS_CARS.slice(0, 6).map((spec, idx) => physics.addVehicle(spec, circuit.gridSlots[idx]));
    const aiList = cars.map((v, idx) => new AIRacerController(v, circuit, idx));
    const rm = new RaceManager(circuit, { totalLaps: 2 });
    const entries = cars.map((v, idx) => ({
      id: v.spec.id,
      name: `DaytonaDriver_${idx + 1}`,
      carSpec: v.spec,
      paintHex: v.spec.defaultColor,
      isPlayer: idx === 0,
      slot: circuit.gridSlots[idx],
      vehicle: v,
      mesh: null,
    }));
    rm.setupGrid(entries);
    rm.startCountdown(2);
    rm.state = RACE_STATES.RACING;

    // 1. Run 6-car Daytona AI start through Tri-Oval & Turn 1 entry without boundary escapes
    for (let step = 0; step < 360; step += 1) {
      aiList.forEach((ctrl) => ctrl.update(DT, cars, true));
      physics.stepFixed(DT);
      rm.update(DT);
    }

    let movedAhead = 0;
    for (const [idx, v] of cars.entries()) {
      const p = v.chassisBody.translation();
      const near = circuit.getNearestSample(p.x, p.z, v.lastSampleIdx);
      const lat = Math.hypot(p.x - near.sample.point.x, p.z - near.sample.point.z);
      assert.ok(p.y > -1.0 && p.y < 14.0, `Daytona vehicle ${idx} altitude finite (${p.y})`);
      assert.ok(lat <= near.sample.getBarrierHalfWidth(1) + 2.0, `Daytona vehicle ${idx} contained within walls (lat=${lat.toFixed(2)})`);
      if (p.x < 25) movedAhead += 1;
    }
    assert.ok(movedAhead >= 4, `At least 4 Daytona grid cars must launch toward Turn 1 (-X direction), got ${movedAhead}`);

    // 2. Test East Banked Oval Bowl stability & grip at ~230 km/h on -0.35 rad banking
    const bankIdx = circuit.samples.findIndex((s) => s.point.x > 650 && Math.abs(s.bankAngle) > 0.25);
    assert.ok(bankIdx >= 0, 'Daytona East Oval Bowl banked sample must exist');
    const bs = circuit.samples[bankIdx];
    const bankYaw = Math.atan2(bs.flatTangent.x, bs.flatTangent.z);
    const car = cars[0];
    car.resetToPose({ x: bs.point.x, y: bs.point.y + 0.08, z: bs.point.z, yaw: bankYaw });
    car.chassisBody.setLinvel({ x: bs.flatTangent.x * 64, y: 0, z: bs.flatTangent.z * 64 }, true);
    const bankCtrl = new AIRacerController(car, circuit, 0);
    bankCtrl.nearestIndex = bankIdx;
    for (let step = 0; step < 180; step += 1) {
      bankCtrl.update(DT, cars, true);
      physics.stepFixed(DT);
    }
    const postBank = car.chassisBody.translation();
    const postSurf = circuit.getSurfaceInfoAt(postBank.x, postBank.z, bankIdx);
    assert.ok(
      postSurf.absLat <= postSurf.barrierHW + 0.5,
      `Car on 20-deg East Banking must remain cleanly contained inside SAFER barrier (absLat=${postSurf.absLat.toFixed(2)})`
    );
    assert.ok(car.vc.wheelIsInContact(0) && car.vc.wheelIsInContact(2), 'Front and rear tires must maintain contact on banked bowl');

    // 3. Daytona Pit dividing wall collision check (Z = -724.8, X in -54..+110)
    car.resetToPose({ x: 20, y: 0.04, z: -736, yaw: 0 });
    car.chassisBody.setLinvel({ x: 0, y: 0, z: 32 }, true);
    for (let i = 0; i < 45; i += 1) {
      car.setControls({ throttle: 0.8, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    const pitWallPos = car.chassisBody.translation();
    assert.ok(pitWallPos.z < -724.5, `Daytona Pit dividing wall must block inward crossing (z=${pitWallPos.z.toFixed(2)} < -724.5)`);

    // 4. Complete full Daytona road-course lap cleanly with AI lead car across all 6 checkpoints
    const fullPhys = await createPhysicsWorld(circuit);
    try {
      const lapCars = SPORTS_CARS.slice(0, 2).map((spec, idx) => fullPhys.addVehicle(spec, circuit.gridSlots[idx]));
      const lapAis = lapCars.map((v, idx) => new AIRacerController(v, circuit, idx));
      const lapRm = new RaceManager(circuit, { totalLaps: 2 });
      const lapEntries = lapCars.map((v, idx) => ({
        id: v.spec.id,
        name: `DaytonaLap_${idx + 1}`,
        carSpec: v.spec,
        paintHex: v.spec.defaultColor,
        isPlayer: idx === 0,
        slot: circuit.gridSlots[idx],
        vehicle: v,
        mesh: null,
      }));
      lapRm.setupGrid(lapEntries);
      lapRm.startCountdown(2);
      lapRm.state = RACE_STATES.RACING;
      for (let step = 0; step < 12000; step += 1) {
        lapAis.forEach((ctrl) => ctrl.update(DT, lapCars, true));
        fullPhys.stepFixed(DT);
        lapRm.update(DT);
        if (lapRm.getSnapshot().playerLap >= 2) break;
      }
      const lapSnap = lapRm.getSnapshot();
      assert.ok(
        lapSnap.playerLap >= 2,
        `AI must complete a full Daytona lap cleanly (got lap=${lapSnap.playerLap}, cp=${lapSnap.playerCheckpoint})`
      );
    } finally {
      fullPhys.destroy();
    }
  } finally {
    physics.destroy();
  }
});

test('Section M: Left/right track edge steering, banked bowls, pit openings & grace-period recovery preserve race progress', async () => {
  for (const trackId of ['gp-circuit', 'daytona-road-course']) {
    const circuit = buildCircuitCoreData(trackId);
    let callbackCount = 0;
    const physics = await createPhysicsWorld(circuit, {
      onVehicleRecover() {
        callbackCount += 1;
      },
    });
    try {
      const car = physics.addVehicle(SPORTS_CARS[0], circuit.gridSlots[0]);
      assert.equal(car.getWheelRotations(), car.getWheelRotations(), `${trackId}: wheel rotation buffer must be reused`);
      assert.equal(car.getWheelSuspensionOffsets(), car.getWheelSuspensionOffsets(), `${trackId}: wheel suspension buffer must be reused`);
      const probeSamples = trackId === 'daytona-road-course' ? [0, 126, 377, 660] : [0, 160, 280, 560];
      for (const sIdx of probeSamples) {
        const s = circuit.samples[sIdx];
        const rl = Math.hypot(s.right.x, s.right.z) || 1;
        for (const side of [-1, 1]) {
          const lat = side * (ROAD_HALF_WIDTH - 0.5);
          const px = s.point.x + (s.right.x / rl) * lat;
          const pz = s.point.z + (s.right.z / rl) * lat;
          const surf = circuit.getSurfaceInfoAt(px, pz, sIdx);
          car.resetToPose({
            x: px,
            y: surf.surfaceY + 0.08,
            z: pz,
            yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z),
          });
          for (let step = 0; step < 180; step += 1) {
            car.setControls({ throttle: 0.9, steer: side * 0.14, handbrake: false, nitro: false });
            physics.stepFixed(DT);
          }
        }
      }
      assert.equal(car.recoverCount, 0, `${trackId}: left/right edge & banked driving must never auto-reset`);
      assert.equal(callbackCount, 0, `${trackId}: no recovery toast should fire on edge driving`);

      // Check grace period + race preservation on genuine upside-down failure
      const rm = new RaceManager(circuit, { totalLaps: 3 });
      rm.setupGrid([{
        id: car.spec.id,
        name: 'Player',
        carSpec: car.spec,
        paintHex: car.spec.defaultColor,
        isPlayer: true,
        slot: circuit.gridSlots[0],
        vehicle: car,
        mesh: null,
      }]);
      rm.state = RACE_STATES.RACING;
      rm.racers[0].lap = 2;
      rm.racers[0].nextCheckpoint = 3;
      rm.raceElapsedMs = 42000;

      const s1 = circuit.samples[200];
      car.resetToPose({ x: s1.point.x, y: s1.point.y + 0.8, z: s1.point.z, yaw: 0 });
      // Flip chassis upside-down
      car.chassisBody.setRotation({ x: 1, y: 0, z: 0, w: 0 }, true);
      // 0.6s (< 1.5s grace) must NOT recover yet
      for (let i = 0; i < 36; i += 1) {
        physics.stepFixed(DT);
        rm.update(DT);
      }
      assert.equal(car.recoverCount, 0, `${trackId}: grace period must prevent immediate flip recovery`);

      // Keep inverted past 1.5s threshold -> must recover cleanly preserving race state
      for (let i = 0; i < 90; i += 1) {
        if (car.recoverCount > 0) break;
        car.chassisBody.setRotation({ x: 1, y: 0, z: 0, w: 0 }, true);
        physics.stepFixed(DT);
        rm.update(DT);
      }
      assert.equal(car.recoverCount, 1, `${trackId}: sustained flip (>1.5s) must trigger recovery`);
      assert.equal(rm.racers[0].lap, 2, `${trackId}: recovery must preserve lap`);
      assert.equal(rm.racers[0].nextCheckpoint, 3, `${trackId}: recovery must preserve checkpoint progress`);
      assert.ok(rm.raceElapsedMs > 42000, `${trackId}: recovery must preserve race timer`);
    } finally {
      physics.destroy();
    }
  }
});
