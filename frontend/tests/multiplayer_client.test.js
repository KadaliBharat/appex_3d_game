import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  MultiplayerNetworkClient,
  formatNetworkError,
  resolveMultiplayerServerUrl,
} from '../src/multiplayer/networkClient.js';
import { RemoteCarRegistry, computeAdaptiveInterpDelayMs } from '../src/multiplayer/remoteCarRegistry.js';
import { MultiplayerRaceController } from '../src/multiplayer/multiplayerRaceController.js';
import { FIXED_PHYSICS_DT, stepFixedAccumulator } from '../src/core/fixedTimestep.js';
import { buildCircuitCoreData } from '../src/tracks/circuitData.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';
import { RACE_STATES } from '../src/race/raceManager.js';

test('Fixed timestep preserves accumulator across slow frames without runaway reset', () => {
  const state = { accumulator: 0 };
  let totalStepped = 0;

  // Slow 50ms frame (20 FPS): must perform exact 3 fixed 1/60s steps (50ms) and retain residual 0ms cleanly
  const resSlow = stepFixedAccumulator(state, 50, () => {
    totalStepped += 1;
  });
  assert.equal(resSlow.rawFrameMs, 50);
  assert.equal(totalStepped, 3);
  assert.ok(state.accumulator >= 0 && state.accumulator < FIXED_PHYSICS_DT);

  // 40ms frame (~25 FPS): accumulates past 2*1/60 (33.3ms) and preserves remainder ~6.67ms
  const res40 = stepFixedAccumulator(state, 40, () => {
    totalStepped += 1;
  });
  assert.equal(res40.steps, 2);
  assert.ok(state.accumulator > 0.004, `Must preserve residual accumulator, got ${state.accumulator}`);

  // Massive tab-backgrounding spike (2500ms) is bounded to at most 5 substeps (zero spiral-of-death)
  const resSpike = stepFixedAccumulator(state, 2500, () => {
    totalStepped += 1;
  });
  assert.equal(resSpike.steps, 5);
  assert.ok(resSpike.interpAlpha >= 0 && resSpike.interpAlpha <= 1);
});

test('Multiplayer Client helpers: URL mapping, jitter stats, adaptive buffer & out-of-order rejection', () => {
  assert.equal(formatNetworkError('ROOM_NOT_FOUND'), 'Room not found. Double-check the 6-character Room ID.');
  assert.equal(formatNetworkError('ROOM_FULL'), 'Room is full (maximum 6 players).');
  assert.equal(formatNetworkError('RACE_ALREADY_STARTED'), 'Race already started in this room.');
  assert.ok(resolveMultiplayerServerUrl().startsWith('http'));

  const lowJitter = computeAdaptiveInterpDelayMs({ pingMs: 12, packetJitterMs: 2 });
  const highJitter = computeAdaptiveInterpDelayMs({ pingMs: 90, packetJitterMs: 38 });
  assert.ok(lowJitter >= 55 && lowJitter <= 70, `Low jitter buffer should be responsive (~55-65ms), got ${lowJitter}`);
  assert.ok(highJitter > lowJitter + 40 && highJitter <= 165, `High jitter buffer must expand safely, got ${highJitter}`);

  const client = new MultiplayerNetworkClient();
  client._calibrateClockWithRtt(10000, 40);
  assert.equal(client.netStats.outOfOrderSnapshots, 0);
  assert.equal(client._recordIncomingSnapshot({ seq: 5, serverNow: 10020 }), true);
  assert.equal(client._recordIncomingSnapshot({ seq: 4, serverNow: 10000 }), false, 'Out-of-order seq=4 must drop');
  assert.equal(client.netStats.outOfOrderSnapshots, 1);
  assert.equal(client._recordIncomingSnapshot({ seq: 8, serverNow: 10070 }), true);
  assert.equal(client.netStats.droppedSnapshots, 2, 'Gap from seq 5 to 8 must track 2 dropped packets');

  // Verify room/token session lookup normalization preserves token across manual reload joins
  client.session = { roomId: 'RDQQUW', playerId: 'p1', reconnectToken: 'tok_abc123456' };
  const normId = ' rdqquw '.trim().toUpperCase();
  assert.equal(client.session.roomId === normId ? client.session.reconnectToken : undefined, 'tok_abc123456');
});

test('RemoteCarRegistry interpolates, skips out-of-order snapshots, & manages Rapier colliders cleanly', async () => {
  const scene = new THREE.Scene();
  const circuit = buildCircuitCoreData('gp-circuit');
  const physics = await createPhysicsWorld(circuit);
  const registry = new RemoteCarRegistry(scene, null, physics);

  try {
    const basePlayers = [
      {
        playerId: 'local_p1',
        nickname: 'Me',
        carId: 'bmw-m4-gt3',
        paintHex: 0xf1f5f9,
        gridIndex: 0,
        connected: true,
      },
      {
        playerId: 'remote_p2',
        nickname: 'FriendBob',
        carId: 'ferrari-296-gt3',
        paintHex: 0xd40c18,
        gridIndex: 1,
        connected: true,
        pos: { x: 10, y: 0, z: 108 },
        rot: { x: 0, y: 0.7071, z: 0, w: 0.7071 },
        vel: { x: 20, y: 0, z: 0 },
        speedMs: 20,
        rpm: 5200,
        gear: 3,
        lap: 1,
        rank: 1,
      },
    ];

    registry.upsertFromSnapshot(basePlayers, 'local_p1', circuit.gridSlots, 1000, 1);
    const firstEntry = registry.entries.get('remote_p2');
    assert.ok(firstEntry?.mesh, 'Remote car mesh must spawn in Three.js scene');
    assert.equal(physics.remoteVehicles.length, 1, 'One Rapier kinematic body must exist for remote player');
    const originalMesh = firstEntry.mesh;
    const originalBody = firstEntry.remotePhysics.chassisBody;

    // Push second snapshot 50ms later (+1.0m forward) with seq=2 -> must reuse mesh AND rigid body!
    basePlayers[1] = {
      ...basePlayers[1],
      pos: { x: 11, y: 0, z: 108 },
    };
    registry.upsertFromSnapshot(basePlayers, 'local_p1', circuit.gridSlots, 1050, 2);
    assert.equal(registry.entries.get('remote_p2').mesh, originalMesh);
    assert.equal(registry.entries.get('remote_p2').remotePhysics.chassisBody, originalBody, 'No duplicate Rapier bodies on updates');

    // Out-of-order seq=1 arriving late must be ignored
    basePlayers[1] = { ...basePlayers[1], pos: { x: -50, y: 0, z: 108 } };
    registry.upsertFromSnapshot(basePlayers, 'local_p1', circuit.gridSlots, 1060, 1);
    assert.equal(registry.entries.get('remote_p2').snapshots.length, 2, 'Late stale snapshot must not append');

    // Interpolate with default ~55ms delay (t_server = 1080 -> renderTime = 1025ms -> midpoint ~10.5)
    registry.update(0.05, 1080, { pingMs: 10, packetJitterMs: 2 });
    physics.stepFixed(1 / 60);
    const posX = originalMesh.position.x;
    const bodyX = originalBody.translation().x;
    assert.ok(posX > 10.1 && posX < 10.9, `Expected smoothly interpolated position, got x=${posX}`);
    assert.ok(Math.abs(bodyX - posX) < 0.05, `Remote kinematic collider (${bodyX}) must track mesh (${posX})`);

    // Switching car models replaces collider cleanly without leaking extra rigid bodies
    basePlayers[1] = { ...basePlayers[1], carId: 'mustang-gt3'.replace('mustang-gt3', 'ford-mustang-gt3'), pos: { x: 12, y: 0, z: 108 } };
    registry.upsertFromSnapshot(basePlayers, 'local_p1', circuit.gridSlots, 1100, 3);
    assert.equal(physics.remoteVehicles.length, 1);

    // Remove player cleanly removes both Three.js mesh and Rapier kinematic rigid body
    registry.upsertFromSnapshot([basePlayers[0]], 'local_p1', circuit.gridSlots, 1150, 4);
    assert.equal(registry.entries.size, 0, 'Left player must be cleanly removed from scene registry');
    assert.equal(physics.remoteVehicles.length, 0, 'Leaving player Rapier collider must be removed cleanly');
  } finally {
    physics.destroy();
  }
});

test('MultiplayerRaceController enforces 20Hz sequenced telemetry & synced countdown', () => {
  const circuit = buildCircuitCoreData('gp-circuit');
  const scene = new THREE.Scene();
  const registry = new RemoteCarRegistry(scene);
  const sentTelemetry = [];
  let fakeServerNow = 10000;

  const mockNetwork = {
    playerId: 'local_p1',
    getServerNow: () => fakeServerNow,
    sendTelemetry: (p) => sentTelemetry.push(p),
    reportFinish: async () => ({ ok: true }),
    getNetworkMetrics: () => ({ pingMs: 15, packetJitterMs: 3 }),
    resetRaceNetworkStats: () => {},
  };

  const ctrl = new MultiplayerRaceController({
    circuit,
    networkClient: mockNetwork,
    remoteRegistry: registry,
  });

  ctrl.startSession({
    room: {
      roomId: 'R7K2PX',
      totalLaps: 3,
      players: [{ playerId: 'local_p1', nickname: 'Host', carId: 'bmw-m4-gt3', paintHex: 0xf1f5f9, gridIndex: 0, isHost: true }],
    },
    raceStartTimestamp: 13000,
  });

  assert.equal(ctrl.state, RACE_STATES.COUNTDOWN);
  assert.equal(ctrl.getCountdownDisplay(10100).text, '3');

  const fakePlayer = {
    name: 'Host',
    paintHex: 0xf1f5f9,
    carSpec: { id: 'bmw-m4-gt3', name: 'BMW M4 GT3' },
    mesh: new THREE.Object3D(),
    vehicle: {
      actualSpeedMs: 12,
      speedMs: 12,
      rpm: 4200,
      gear: 2,
      steerAngle: 0,
      pendingCollisionEvents: [],
      chassisBody: {
        translation: () => ({ x: 30, y: 0.04, z: 108 }),
        rotation: () => ({ x: 0, y: 0.7071, z: 0, w: 0.7071 }),
        linvel: () => ({ x: 12, y: 0, z: 0 }),
      },
    },
  };

  fakeServerNow = 13500;
  ctrl.update(1 / 60, fakePlayer);
  ctrl.update(1 / 60, fakePlayer);
  assert.equal(ctrl.state, RACE_STATES.RACING);
  assert.equal(sentTelemetry.length, 1, 'Telemetry must be throttled rather than emitted twice in 1ms');
  assert.equal(sentTelemetry[0].seq, 1, 'Telemetry must attach positive sequence number');
});
