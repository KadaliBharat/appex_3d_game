import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { formatNetworkError, resolveMultiplayerServerUrl } from '../src/multiplayer/networkClient.js';
import { RemoteCarRegistry } from '../src/multiplayer/remoteCarRegistry.js';
import { MultiplayerRaceController } from '../src/multiplayer/multiplayerRaceController.js';
import { buildCircuitCoreData } from '../src/tracks/circuitData.js';
import { RACE_STATES } from '../src/race/raceManager.js';

test('Multiplayer Client helpers: server URL resolution & friendly error mapping', () => {
  assert.equal(formatNetworkError('ROOM_NOT_FOUND'), 'Room not found. Double-check the 6-character Room ID.');
  assert.equal(formatNetworkError('ROOM_FULL'), 'Room is full (maximum 6 players).');
  assert.equal(formatNetworkError('RACE_ALREADY_STARTED'), 'Race already started in this room.');
  assert.ok(resolveMultiplayerServerUrl().startsWith('http'));
});

test('RemoteCarRegistry interpolates opponent vehicles persistently without recreating meshes', () => {
  const scene = new THREE.Scene();
  const registry = new RemoteCarRegistry(scene);
  const circuit = buildCircuitCoreData('gp-circuit');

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

  registry.upsertFromSnapshot(basePlayers, 'local_p1', circuit.gridSlots, 1000);
  const firstEntry = registry.entries.get('remote_p2');
  assert.ok(firstEntry?.mesh, 'Remote car mesh must spawn in Three.js scene');
  const originalMesh = firstEntry.mesh;

  // Push second snapshot 50ms later (+1.0m forward) and confirm mesh is reused & interpolated smoothly
  basePlayers[1] = {
    ...basePlayers[1],
    pos: { x: 11, y: 0, z: 108 },
  };
  registry.upsertFromSnapshot(basePlayers, 'local_p1', circuit.gridSlots, 1050);
  assert.equal(registry.entries.get('remote_p2').mesh, originalMesh, 'Remote mesh instance must persist across updates');

  // Render at interpolated target time 1025ms (t_server = 1125 with 100ms delay -> mid-point x ~ 10.5)
  registry.update(0.05, 1125);
  const posX = originalMesh.position.x;
  assert.ok(posX > 10.1 && posX < 10.9, `Expected smoothly interpolated position, got x=${posX}`);

  // Remove player cleanly
  registry.upsertFromSnapshot([basePlayers[0]], 'local_p1', circuit.gridSlots, 1100);
  assert.equal(registry.entries.size, 0, 'Left player must be cleanly removed from scene registry');
});

test('MultiplayerRaceController throttles telemetry updates (~18 Hz) and manages synced countdown', () => {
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
  const cd3 = ctrl.getCountdownDisplay(10100);
  assert.equal(cd3.text, '3');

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
      chassisBody: {
        translation: () => ({ x: 30, y: 0.04, z: 108 }),
        rotation: () => ({ x: 0, y: 0.7071, z: 0, w: 0.7071 }),
        linvel: () => ({ x: 12, y: 0, z: 0 }),
      },
    },
  };

  // Call update rapidly inside one frame (< 55ms window) -> should throttle to 1 packet initially
  fakeServerNow = 13500;
  ctrl.update(1 / 60, fakePlayer);
  ctrl.update(1 / 60, fakePlayer);
  assert.equal(ctrl.state, RACE_STATES.RACING);
  assert.equal(sentTelemetry.length, 1, 'Telemetry must be throttled rather than emitted on every rapid call');
});
