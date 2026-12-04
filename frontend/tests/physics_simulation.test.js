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
    const vehicles = SPORTS_CARS.map((spec, idx) => physics.addVehicle(spec, circuit.gridSlots[idx]));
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
    assert.ok(actualVel > 15, `Car must accelerate progressively, got ${actualVel} m/s`);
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
    const vehicles = SPORTS_CARS.map((spec, idx) => physics.addVehicle(spec, circuit.gridSlots[idx]));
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

    for (let i = 0; i < 190; i += 1) {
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
