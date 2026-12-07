import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { SPORTS_CARS } from '../src/vehicles/carSpecs.js';
import { buildCircuitCoreData } from '../src/tracks/circuitData.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';
import { InputController } from '../src/core/input.js';
import { createSportsCar, updateCarVisual } from '../src/vehicles/carBuilder.js';
import { RemoteCarRegistry } from '../src/multiplayer/remoteCarRegistry.js';

const DT = 1 / 60;

function createOpenAsphaltCircuit() {
  const S = 1000;
  const roadPos = new Float32Array([-S, 0, -S, S, 0, -S, S, 0, S, -S, 0, S]);
  const roadIdx = new Uint32Array([0, 2, 1, 0, 3, 2]);
  const sample = {
    point: new THREE.Vector3(0, 0, 0),
    tangent: new THREE.Vector3(1, 0, 0),
    flatTangent: new THREE.Vector3(1, 0, 0),
    right: new THREE.Vector3(0, 0, 1),
    bankedRight: new THREE.Vector3(0, 0, 1),
    bankRad: 0,
    width: S * 2,
    getRoadHalfWidth: () => S,
    getBarrierHalfWidth: () => S,
    isBarrierSuppressed: () => true,
    isPitOpening: () => false,
  };
  return {
    totalLength: 4000,
    roadHalfWidth: S,
    barrierHalfWidth: S,
    samples: [sample],
    gridSlots: [{ x: 0, y: 0, z: 0, yaw: 0 }],
    getTrackSurfaceGeometryData: () => ({ roadPos, roadIdx }),
    getNearestSample: () => ({ index: 0, sample }),
    getGroundHeightAt: () => 0,
    getSurfaceInfoAt: (_x, _z, _hint, out) => {
      const res = out || { nearest: {}, projection: {}, _pitTmp: {} };
      res.surface = 'asphalt';
      res.offTrack = false;
      res.trackY = 0;
      res.roadHW = S;
      res.barrierHW = S;
      res.absLat = 0;
      res.nearest = { index: 0, sample };
      return res;
    },
  };
}

function getEuler(q) {
  return new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ');
}

function unwrapDelta(prevY, nextY) {
  let d = nextY - prevY;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

test('Steering Input Mapping: A/ArrowLeft steer left (+1), D/ArrowRight steer right (-1), and release recenters', () => {
  const prevWindow = globalThis.window;
  const listeners = new Map();
  globalThis.window = {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
  };

  try {
    const input = new InputController();
    const keyDown = listeners.get('keydown');
    const keyUp = listeners.get('keyup');
    assert.ok(keyDown && keyUp);

    keyDown({ code: 'KeyA', preventDefault() {}, target: { tagName: 'BODY' } });
    assert.equal(input.getState().steer, 1, 'KeyA must map to +1 (Left)');
    keyUp({ code: 'KeyA' });
    assert.equal(input.getState().steer, 0, 'Releasing KeyA must return steer to 0');

    keyDown({ code: 'ArrowRight', preventDefault() {}, target: { tagName: 'BODY' } });
    assert.equal(input.getState().steer, -1, 'ArrowRight must map to -1 (Right)');
    keyUp({ code: 'ArrowRight' });
    assert.equal(input.getState().steer, 0);

    keyDown({ code: 'ArrowLeft', preventDefault() {}, target: { tagName: 'BODY' } });
    keyDown({ code: 'KeyD', preventDefault() {}, target: { tagName: 'BODY' } });
    assert.equal(input.getState().steer, 0, 'Opposing inputs must cancel cleanly');

    keyDown({ code: 'KeyB', preventDefault() {}, target: { tagName: 'BODY' } });
    assert.equal(input.getState().lookBack, true, 'Holding KeyB must enable back view');
    keyUp({ code: 'KeyB' });
    assert.equal(input.getState().lookBack, false, 'Releasing KeyB must disable back view');
    input.destroy();
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test('All 6 GT3 Cars Steering Matrix: responsive left/right turn-in, tight turning radii, symmetry & stability at 20-220 km/h', async () => {
  const physics = await createPhysicsWorld(createOpenAsphaltCircuit());

  const speedThresholds = [
    { kmh: 20, minDeg025: 10.5, minDeg10: 58, maxRadiusM: 6.2 },
    { kmh: 60, minDeg025: 11.0, minDeg10: 64, maxRadiusM: 15.5 },
    { kmh: 100, minDeg025: 11.0, minDeg10: 50, maxRadiusM: 31.0 },
    { kmh: 160, minDeg025: 11.5, minDeg10: 50, maxRadiusM: 46.5 },
    { kmh: 220, minDeg025: 12.0, minDeg10: 52, maxRadiusM: 63.0 },
  ];

  try {
    for (const spec of SPORTS_CARS) {
      const car = physics.addVehicle(spec, { x: 0, y: 0.02, z: 0, yaw: 0 });

      for (const band of speedThresholds) {
        const ms = band.kmh / 3.6;

        const runTurn = (steerDir) => {
          car.resetToPose({ x: 0, y: 0.02, z: 0, yaw: 0 });
          for (let i = 0; i < 6; i += 1) physics.stepFixed(DT);
          car.chassisBody.setLinvel({ x: 0, y: 0, z: ms }, true);
          car.chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
          for (let i = 0; i < 3; i += 1) {
            car.setControls({ throttle: 0.35, steer: 0, handbrake: false, nitro: false });
            physics.stepFixed(DT);
          }

          const pStart = car.chassisBody.translation();
          const px = pStart.x;
          const pz = pStart.z;
          let prevYaw = getEuler(car.chassisBody.rotation()).y;
          let totalYaw = 0;
          let yaw025 = 0;
          let maxRollDeg = 0;
          let grounded = 0;

          for (let s = 1; s <= 60; s += 1) {
            const curV = Math.hypot(car.chassisBody.linvel().x, car.chassisBody.linvel().z);
            car.setControls({ throttle: curV < ms ? 0.85 : 0.25, steer: steerDir, handbrake: false, nitro: false });
            physics.stepFixed(DT);
            const e = getEuler(car.chassisBody.rotation());
            totalYaw += unwrapDelta(prevYaw, e.y);
            prevYaw = e.y;
            if (s === 15) yaw025 = (totalYaw * 180) / Math.PI;
            maxRollDeg = Math.max(maxRollDeg, Math.abs((e.z * 180) / Math.PI));
            if (car.vc.wheelIsInContact(0) && car.vc.wheelIsInContact(2)) grounded += 1;
          }

          const pEnd = car.chassisBody.translation();
          const chord = Math.hypot(pEnd.x - px, pEnd.z - pz);
          const totalDeg = (totalYaw * 180) / Math.PI;
          const radiusM = Math.abs(totalYaw) > 0.05 ? chord / (2 * Math.sin(Math.abs(totalYaw) * 0.5)) : Infinity;
          return { yaw025, totalDeg, radiusM, maxRollDeg, grounded, steerAngle: car.steerAngle };
        };

        const left = runTurn(1);
        const right = runTurn(-1);

        assert.ok(left.totalDeg >= band.minDeg10, `${spec.id} @ ${band.kmh}km/h Left turn too weak (${left.totalDeg.toFixed(1)} deg)`);
        assert.ok(right.totalDeg <= -band.minDeg10, `${spec.id} @ ${band.kmh}km/h Right turn too weak (${right.totalDeg.toFixed(1)} deg)`);
        assert.ok(left.yaw025 >= band.minDeg025, `${spec.id} @ ${band.kmh}km/h initial 0.25s turn-in weak (${left.yaw025.toFixed(1)} deg)`);
        assert.ok(left.radiusM <= band.maxRadiusM, `${spec.id} @ ${band.kmh}km/h radius too wide (${left.radiusM.toFixed(1)}m)`);
        assert.ok(
          Math.abs(Math.abs(left.totalDeg) - Math.abs(right.totalDeg)) <= 1.0,
          `${spec.id} @ ${band.kmh}km/h Left/Right asymmetry detected (${left.totalDeg.toFixed(2)} vs ${right.totalDeg.toFixed(2)})`
        );
        assert.ok(left.maxRollDeg < 4.5, `${spec.id} @ ${band.kmh}km/h body roll excessive (${left.maxRollDeg.toFixed(1)} deg)`);
        assert.equal(left.grounded, 60, `${spec.id} @ ${band.kmh}km/h wheels must stay grounded during cornering`);
        assert.ok(left.steerAngle > 0 && right.steerAngle < 0, `${spec.id} steerAngle sign must follow input`);
      }
    }
  } finally {
    physics.destroy();
  }
});

test('Steering Edge Regimes: stationary lock & return-to-center, full-throttle attack, hard braking, reverse, counter-steer, kerb & visual/MP parity', async () => {
  const openCircuit = createOpenAsphaltCircuit();
  const physics = await createPhysicsWorld(openCircuit);

  try {
    const car = physics.addVehicle(SPORTS_CARS[0], { x: 0, y: 0.02, z: 0, yaw: 0 });
    for (let i = 0; i < 8; i += 1) physics.stepFixed(DT);

    // 1. Stationary steering reaches lock cleanly & recenters rapidly when released
    for (let i = 0; i < 20; i += 1) {
      car.setControls({ throttle: 0, steer: 1, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    const stationaryLock = car.steerAngle;
    assert.ok(stationaryLock >= 0.56, `Stationary full left lock should reach >= 0.56 rad, got ${stationaryLock.toFixed(3)}`);

    for (let i = 0; i < 20; i += 1) {
      car.setControls({ throttle: 0, steer: 0, handbrake: false, nitro: false });
      physics.stepFixed(DT);
    }
    assert.ok(Math.abs(car.steerAngle) < 0.015, `Releasing steering key must recenter quickly, got ${car.steerAngle.toFixed(4)}`);

    // 2. Visual wheel knuckle & interior steering wheel parity with Rapier steer direction
    const model = createSportsCar(SPORTS_CARS[1].id, { color: 0xd40c18 });
    updateCarVisual(model, { dt: DT, speed: 20, steerAngle: stationaryLock });
    for (const p of model.userData.steerPivots) {
      assert.ok(Math.abs(p.rotation.y - stationaryLock) < 1e-5, 'Front steer knuckles must match left steer angle');
    }
    if (model.userData.steeringWheel) {
      assert.ok(model.userData.steeringWheel.rotation.z < model.userData.baseSteeringZ, 'Interior steering wheel must rotate left');
    }

    // 3. Full-throttle 60 km/h cornering avoids power-on understeer washout
    car.resetToPose({ x: 0, y: 0.02, z: 0, yaw: 0 });
    for (let i = 0; i < 6; i += 1) physics.stepFixed(DT);
    car.chassisBody.setLinvel({ x: 0, y: 0, z: 60 / 3.6 }, true);
    let prevY = getEuler(car.chassisBody.rotation()).y;
    let ftYaw = 0;
    for (let i = 0; i < 60; i += 1) {
      car.setControls({ throttle: 1, steer: 1, handbrake: false, nitro: false });
      physics.stepFixed(DT);
      const ny = getEuler(car.chassisBody.rotation()).y;
      ftYaw += unwrapDelta(prevY, ny);
      prevY = ny;
    }
    const ftDeg = (ftYaw * 180) / Math.PI;
    assert.ok(ftDeg >= 55, `Full-throttle 60km/h turn must stay agile (>= 55 deg/s), got ${ftDeg.toFixed(1)} deg`);

    // 4. Hard braking + steering from 140 km/h slows cleanly while still turning sharply
    car.resetToPose({ x: 0, y: 0.02, z: 0, yaw: 0 });
    for (let i = 0; i < 6; i += 1) physics.stepFixed(DT);
    car.chassisBody.setLinvel({ x: 0, y: 0, z: 140 / 3.6 }, true);
    prevY = getEuler(car.chassisBody.rotation()).y;
    let brkYaw = 0;
    for (let i = 0; i < 48; i += 1) {
      car.setControls({ throttle: -0.9, steer: -1, handbrake: false, nitro: false });
      physics.stepFixed(DT);
      const ny = getEuler(car.chassisBody.rotation()).y;
      brkYaw += unwrapDelta(prevY, ny);
      prevY = ny;
    }
    const brkDeg = (brkYaw * 180) / Math.PI;
    assert.ok(brkDeg <= -55, `Trail-braking right from 140km/h must turn cleanly, got ${brkDeg.toFixed(1)} deg`);
    assert.ok(car.actualSpeedMs * 3.6 < 95, `Braking + steering must shed significant speed, ended ${(car.actualSpeedMs * 3.6).toFixed(1)} km/h`);

    // 5. Reverse steering symmetry (Left vs Right in Gear R)
    const testReverse = (steerDir) => {
      car.resetToPose({ x: 0, y: 0.02, z: 0, yaw: 0 });
      for (let i = 0; i < 6; i += 1) physics.stepFixed(DT);
      car.chassisBody.setLinvel({ x: 0, y: 0, z: -8 }, true);
      let py = getEuler(car.chassisBody.rotation()).y;
      let sum = 0;
      for (let i = 0; i < 45; i += 1) {
        car.setControls({ throttle: -0.7, steer: steerDir, handbrake: false, nitro: false });
        physics.stepFixed(DT);
        const ny = getEuler(car.chassisBody.rotation()).y;
        sum += unwrapDelta(py, ny);
        py = ny;
      }
      return { yawDeg: (sum * 180) / Math.PI, gear: car.gear };
    };
    const revL = testReverse(1);
    const revR = testReverse(-1);
    assert.equal(revL.gear, 'R');
    assert.ok(revL.yawDeg < -15 && revR.yawDeg > 15, `Reverse steering must pivot rear symmetrically (L=${revL.yawDeg.toFixed(1)}, R=${revR.yawDeg.toFixed(1)})`);
    assert.ok(Math.abs(Math.abs(revL.yawDeg) - Math.abs(revR.yawDeg)) < 2.0, 'Reverse left/right steering must be symmetric');

    // 6. Remote MP car steering interpolation never interferes with local steering
    const scene = new THREE.Scene();
    const mpCircuit = buildCircuitCoreData('gp-circuit');
    const mpPhysics = await createPhysicsWorld(mpCircuit);
    try {
      const localCar = mpPhysics.addVehicle(SPORTS_CARS[0], mpCircuit.gridSlots[0]);
      const registry = new RemoteCarRegistry(scene, null, mpPhysics);
      registry.upsertFromSnapshot(
        [
          { playerId: 'local', carId: 'bmw-m4-gt3', nickname: 'Local', gridIndex: 0, connected: true },
          {
            playerId: 'remote',
            carId: 'ferrari-296-gt3',
            nickname: 'Remote',
            gridIndex: 1,
            connected: true,
            pos: { x: 0, y: 0, z: 120 },
            rot: { x: 0, y: 0.7071, z: 0, w: 0.7071 },
            vel: { x: 20, y: 0, z: 0 },
            speedMs: 20,
            steerAngle: -0.32,
          },
        ],
        'local',
        mpCircuit.gridSlots,
        1000,
        1
      );
      registry.upsertFromSnapshot(
        [
          { playerId: 'local', carId: 'bmw-m4-gt3', nickname: 'Local', gridIndex: 0, connected: true },
          {
            playerId: 'remote',
            carId: 'ferrari-296-gt3',
            nickname: 'Remote',
            gridIndex: 1,
            connected: true,
            pos: { x: 1, y: 0, z: 120 },
            rot: { x: 0, y: 0.7071, z: 0, w: 0.7071 },
            vel: { x: 20, y: 0, z: 0 },
            speedMs: 20,
            steerAngle: -0.34,
          },
        ],
        'local',
        mpCircuit.gridSlots,
        1050,
        2
      );
      localCar.setControls({ throttle: 0.8, steer: 1, handbrake: false, nitro: false });
      for (let i = 0; i < 25; i += 1) {
        registry.update(DT, 1020 + i * 16, { pingMs: 12, packetJitterMs: 2 });
        mpPhysics.stepFixed(DT);
      }
      assert.ok(localCar.steerAngle > 0.25, 'Local car left steering must remain isolated from remote right steerAngle');
      assert.ok(registry.entries.get('remote').vehicle.steerAngle < -0.2, 'Remote car vehicle state must preserve remote steerAngle telemetry');
      registry.clear();
    } finally {
      mpPhysics.destroy();
    }

    // 7. Kerb cornering on GP Circuit keeps wheels grounded & turns predictably
    const gpCircuit = buildCircuitCoreData('gp-circuit');
    const gpPhysics = await createPhysicsWorld(gpCircuit);
    try {
      const kerbSample = gpCircuit.samples.find((s) => s.curvature > 0.02);
      assert.ok(kerbSample, 'Circuit must have high-curvature corner with kerbs');
      const kx = kerbSample.point.x + kerbSample.right.x * (gpCircuit.roadHalfWidth - 1.2);
      const kz = kerbSample.point.z + kerbSample.right.z * (gpCircuit.roadHalfWidth - 1.2);
      const kYaw = Math.atan2(kerbSample.flatTangent.x, kerbSample.flatTangent.z);
      const gpCar = gpPhysics.addVehicle(SPORTS_CARS[2], { x: kx, y: kerbSample.point.y + 0.04, z: kz, yaw: kYaw });
      for (let i = 0; i < 5; i += 1) gpPhysics.stepFixed(DT);
      gpCar.chassisBody.setLinvel({ x: Math.sin(kYaw) * 20, y: 0, z: Math.cos(kYaw) * 20 }, true);
      let py = getEuler(gpCar.chassisBody.rotation()).y;
      let kerbYaw = 0;
      for (let i = 0; i < 30; i += 1) {
        gpCar.setControls({ throttle: 0.65, steer: 1, handbrake: false, nitro: false });
        gpPhysics.stepFixed(DT);
        const ny = getEuler(gpCar.chassisBody.rotation()).y;
        kerbYaw += unwrapDelta(py, ny);
        py = ny;
      }
      assert.ok((kerbYaw * 180) / Math.PI >= 20, `Kerb cornering must turn responsively, got ${(kerbYaw * 180 / Math.PI).toFixed(1)} deg`);
      assert.ok(gpCar.vc.wheelIsInContact(0) || gpCar.vc.wheelIsInContact(2), 'Wheels must retain contact crossing corner kerbs');
    } finally {
      gpPhysics.destroy();
    }
  } finally {
    physics.destroy();
  }
});
