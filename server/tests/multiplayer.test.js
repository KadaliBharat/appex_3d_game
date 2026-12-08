import test from 'node:test';
import assert from 'node:assert/strict';
import { io as ioClient } from 'socket.io-client';

import { loadConfig } from '../src/config.js';
import { RoomManager } from '../src/roomManager.js';
import { MultiplayerRaceManager } from '../src/raceManager.js';
import { createMultiplayerServer } from '../src/server.js';
import { isValidRoomId, sanitizeNickname, RateLimiter } from '../src/validation.js';

function createClient(url) {
  return ioClient(url, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event} ack`)), 4000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for event ${event}`)), 4000);
    const handler = (data) => {
      if (predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    };
    socket.on(event, handler);
  });
}

test('Validation & RateLimiter: Room ID format, nickname sanitization, and rate limit', () => {
  assert.equal(isValidRoomId('R7K2PX'), true);
  assert.equal(isValidRoomId('bad'), false);
  assert.equal(isValidRoomId('R7K2P!'), false);

  assert.equal(sanitizeNickname('  <b>Max</b>  \n  Verstappen  '), 'bMax/b Verstappen');
  assert.equal(sanitizeNickname('   VeryLongDriverNameExceedingLimit  ').length, 18);

  const rl = new RateLimiter({ maxAttempts: 3, windowMs: 1000 });
  assert.equal(rl.allow('ip1', 100), true);
  assert.equal(rl.allow('ip1', 200), true);
  assert.equal(rl.allow('ip1', 300), true);
  assert.equal(rl.allow('ip1', 400), false);
  assert.equal(rl.allow('ip1', 1200), true);
});

test('RoomManager & RaceManager unit rules: unique room IDs, join checks, capacity, host permissions, ready checks, and cleanup', () => {
  const cfg = loadConfig({ maxPlayersPerRoom: 6, reconnectWindowMs: 250, countdownDurationMs: 150 });
  const rm = new RoomManager(cfg);
  const raceMgr = new MultiplayerRaceManager(cfg, rm);

  // 1. Unique Room ID generation
  const ids = new Set();
  for (let i = 0; i < 30; i += 1) {
    const out = rm.createRoom({ socketId: `tmp_${i}`, nickname: `Host${i}` });
    assert.ok(isValidRoomId(out.room.roomId));
    ids.add(out.room.roomId);
    rm.leaveRoomBySocket(`tmp_${i}`);
  }
  assert.equal(ids.size, 30, 'All generated 6-character Room IDs must be unique');
  assert.equal(rm.rooms.size, 0, 'Empty rooms must clean up cleanly');

  // 2. Create room + invalid join rejections
  const hostOut = rm.createRoom({ socketId: 's_host', nickname: 'Alice', carId: 'bmw-m4-gt3', totalLaps: 3 });
  const roomId = hostOut.room.roomId;
  assert.equal(hostOut.player.isHost, true);

  assert.equal(rm.joinRoom({ socketId: 's_bad', roomId: '12', nickname: 'Bob' }).code, 'INVALID_ROOM_ID');
  assert.equal(rm.joinRoom({ socketId: 's_miss', roomId: 'ZZZZ99', nickname: 'Bob' }).code, 'ROOM_NOT_FOUND');

  // 3. Reject start with < 2 players
  assert.equal(raceMgr.startRace('s_host').code, 'MIN_PLAYERS_REQUIRED');

  // 4. Fill room up to 6 players (allow duplicate cars!) and reject 7th player
  for (let p = 2; p <= 6; p += 1) {
    const j = rm.joinRoom({
      socketId: `s_${p}`,
      roomId,
      nickname: `Friend${p}`,
      carId: 'bmw-m4-gt3',
    });
    assert.equal(j.ok, true, `Player ${p} should join cleanly`);
    assert.equal(j.player.gridIndex, p - 1);
  }
  assert.equal(rm.joinRoom({ socketId: 's_7', roomId, nickname: 'Late7' }).code, 'ROOM_FULL');

  // 5. Reject non-host start & unready start
  assert.equal(raceMgr.startRace('s_2').code, 'NOT_HOST');
  assert.equal(raceMgr.startRace('s_host').code, 'PLAYERS_NOT_READY');

  // Ready all players cleanly
  rm.setReady('s_host', true);
  for (let p = 2; p <= 6; p += 1) rm.setReady(`s_${p}`, true);

  const started = raceMgr.startRace('s_host', 10000);
  assert.equal(started.ok, true);
  assert.equal(started.room.state, 'countdown');
  assert.equal(started.raceStartTimestamp, 10000 + cfg.countdownDurationMs);

  // Clean up remaining countdown timer so Node test exits promptly
  rm._destroyRoom(started.room);
});

test('Socket.IO End-to-End Integration: room create/join, ready, countdown, telemetry, reconnect, host transfer, finish & results', async () => {
  const srv = createMultiplayerServer({
    port: 0,
    corsOrigin: '*',
    reconnectWindowMs: 400,
    countdownDurationMs: 120,
    stateBroadcastHz: 25,
  });
  const port = await srv.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${port}`;

  const c1 = createClient(url);
  const c2 = createClient(url);
  let c3 = null;
  let c2Re = null;

  try {
    await Promise.all([waitForEvent(c1, 'connect'), waitForEvent(c2, 'connect')]);

    // Host creates room
    const created = await emitAck(c1, 'room:create', {
      nickname: 'HostOne',
      carId: 'bmw-m4-gt3',
      paintHex: 0xf1f5f9,
      totalLaps: 2,
    });
    assert.equal(created.ok, true);
    const roomId = created.room.roomId;
    assert.equal(created.room.players.length, 1);

    // Friend 2 joins room
    const joined2 = await emitAck(c2, 'room:join', {
      roomId,
      nickname: 'FriendTwo',
      carId: 'ferrari-296-gt3',
      paintHex: 0xd40c18,
    });
    assert.equal(joined2.ok, true);
    assert.equal(joined2.room.players.length, 2);

    // Disallow non-host starting race
    const badStart = await emitAck(c2, 'race:start', {});
    assert.equal(badStart.code, 'NOT_HOST');

    // Ready up both players & start race
    await emitAck(c1, 'player:ready', { ready: true });
    await emitAck(c2, 'player:ready', { ready: true });

    const countdownP1 = waitForEvent(c1, 'race:countdown');
    const countdownP2 = waitForEvent(c2, 'race:countdown');
    const startedAck = await emitAck(c1, 'race:start', {});
    assert.equal(startedAck.ok, true);
    const [cd1, cd2] = await Promise.all([countdownP1, countdownP2]);
    assert.equal(cd1.raceStartTimestamp, cd2.raceStartTimestamp, 'Both players must receive the exact same start timestamp');

    // Friend 3 cannot join after countdown/race started
    c3 = createClient(url);
    await waitForEvent(c3, 'connect');
    const lateJoin = await emitAck(c3, 'room:join', { roomId, nickname: 'LateComer', carId: 'bentley-continental-gt3' });
    assert.equal(lateJoin.code, 'RACE_ALREADY_STARTED');

    // Wait for race:started transition
    await waitForEvent(c1, 'race:started');

    // Send telemetry & verify 20+Hz state sync reaches peer
    c2.emit('player:telemetry', {
      x: 42.5,
      y: 0.05,
      z: 108.1,
      qx: 0,
      qy: 0.7071,
      qz: 0,
      qw: 0.7071,
      vx: 35,
      vy: 0,
      vz: 0,
      speedMs: 35,
      rpm: 6200,
      gear: 4,
      lap: 1,
      checkpoint: 2,
      trackProgress: 0.42,
      totalProgress: 0.42,
    });
    const statePacket = await waitForEvent(
      c1,
      'race:state',
      (snap) => snap.players.some((p) => p.nickname === 'FriendTwo' && p.speedMs > 30)
    );
    const remoteTwo = statePacket.players.find((p) => p.nickname === 'FriendTwo');
    assert.ok(Math.abs(remoteTwo.pos.x - 42.5) < 0.01);
    assert.equal(remoteTwo.gear, 4);

    // Reconnection test: drop c2 abruptly then reconnect with reconnectToken within grace window -> zero duplicate entries!
    c2.disconnect();
    await waitForEvent(
      c1,
      'room:state',
      (d) => d.room.players.some((p) => p.nickname === 'FriendTwo' && !p.connected)
    );

    c2Re = createClient(url);
    await waitForEvent(c2Re, 'connect');
    const rej = await emitAck(c2Re, 'room:join', {
      roomId,
      reconnectToken: joined2.reconnectToken,
    });
    assert.equal(rej.ok, true);
    assert.equal(rej.reconnected, true);
    assert.equal(rej.room.players.length, 2, 'Reconnection must resume slot cleanly without duplicating players');
    assert.equal(rej.playerId, joined2.playerId);

    // Host transfer test: c1 permanently disconnects (grace = 400ms) -> FriendTwo becomes host automatically!
    const hostTransferPromise = waitForEvent(
      c2Re,
      'room:state',
      (d) => d.room.hostId === joined2.playerId
    );
    c1.disconnect();
    const promoted = await hostTransferPromise;
    assert.equal(promoted.room.players.find((p) => p.playerId === joined2.playerId).isHost, true);

    // Remaining active player crosses finish line -> room reaches results state
    const finishRes = await emitAck(c2Re, 'player:finish', { finishTimeMs: 42150, bestLapMs: 20500 });
    assert.equal(finishRes.ok, true);
    assert.equal(finishRes.raceSnapshot.roomState, 'results');
    const rTwo = finishRes.raceSnapshot.players.find((p) => p.playerId === joined2.playerId);
    assert.equal(rTwo.finished, true);
    assert.equal(rTwo.bestLapMs, 20500);

    // Host returns room to lobby, then leaves -> room is completely cleaned up
    const lobbyRes = await emitAck(c2Re, 'race:return_lobby', {});
    assert.equal(lobbyRes.ok, true);
    assert.equal(lobbyRes.room.state, 'lobby');
    await emitAck(c2Re, 'room:leave', {});
    assert.equal(srv.roomManager.rooms.size, 0, 'Empty room must be cleaned up when last player leaves');
  } finally {
    c1?.disconnect();
    c2?.disconnect();
    c3?.disconnect();
    c2Re?.disconnect();
    await srv.close();
  }
});

test('Sequenced telemetry rejection, 6-player 20Hz sync & proximity-validated collision relay', async () => {
  const srv = createMultiplayerServer({
    port: 0,
    corsOrigin: '*',
    reconnectWindowMs: 400,
    countdownDurationMs: 80,
    stateBroadcastHz: 20,
  });
  const port = await srv.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${port}`;
  const clients = [];

  try {
    for (let i = 0; i < 6; i += 1) {
      const sock = createClient(url);
      clients.push(sock);
      await waitForEvent(sock, 'connect');
    }

    const hostCreate = await emitAck(clients[0], 'room:create', { nickname: 'Driver1', carId: 'bmw-m4-gt3' });
    const roomId = hostCreate.room.roomId;
    const playerIds = [hostCreate.playerId];
    await emitAck(clients[0], 'player:ready', { ready: true });

    for (let i = 1; i < 6; i += 1) {
      const joined = await emitAck(clients[i], 'room:join', {
        roomId,
        nickname: `Driver${i + 1}`,
        carId: 'ferrari-296-gt3',
      });
      assert.equal(joined.ok, true);
      playerIds.push(joined.playerId);
      await emitAck(clients[i], 'player:ready', { ready: true });
    }

    await emitAck(clients[0], 'race:start', {});
    await waitForEvent(clients[0], 'race:started');

    // Sequence enforcement: send seq=10 then stale seq=8 from clients[1]; server must preserve seq=10 position
    clients[1].emit('player:telemetry', { seq: 10, x: 55.0, y: 0.04, z: 108.0, speedMs: 28 });
    await new Promise((r) => setTimeout(r, 35));
    clients[1].emit('player:telemetry', { seq: 8, x: 12.0, y: 0.04, z: 108.0, speedMs: 5 });

    const snapA = await waitForEvent(
      clients[0],
      'race:state',
      (s) => s.seq >= 1 && s.players.some((p) => p.playerId === playerIds[1] && Math.abs(p.pos.x - 55.0) < 0.01)
    );
    assert.equal(snapA.players.length, 6, 'All 6 active cars must appear in 20Hz snapshot');
    const p1Pos = snapA.players.find((p) => p.playerId === playerIds[1]).pos.x;
    assert.ok(Math.abs(p1Pos - 55.0) < 0.01, `Stale seq=8 telemetry must be ignored, got x=${p1Pos}`);

    // Place Driver 1 & Driver 2 close together and relay valid collision -> Driver 2 receives race:collision
    clients[0].emit('player:telemetry', { seq: 20, x: 53.0, y: 0.04, z: 108.0, speedMs: 32 });
    await new Promise((r) => setTimeout(r, 35));

    const hitPromise = waitForEvent(clients[1], 'race:collision');
    clients[0].emit('player:collision', {
      targetPlayerId: playerIds[1],
      strength: 14,
      nx: 1,
      nz: 0,
      dvx: 8.5,
      dvz: 0,
      yawDelta: 0.25,
    });
    const relayed = await hitPromise;
    assert.equal(relayed.sourcePlayerId, playerIds[0]);
    assert.equal(relayed.targetPlayerId, playerIds[1]);
    assert.ok(relayed.dvx > 8.0);

    // Distant spoofed collision (>12m apart) must be rejected silently
    clients[5].emit('player:telemetry', { seq: 15, x: -300.0, y: 0.04, z: -200.0, speedMs: 20 });
    await new Promise((r) => setTimeout(r, 35));
    let spoofReceived = false;
    const spoofListener = () => { spoofReceived = true; };
    clients[5].on('race:collision', spoofListener);
    clients[0].emit('player:collision', {
      targetPlayerId: playerIds[5],
      strength: 25,
      nx: 1,
      nz: 0,
      dvx: 15,
      dvz: 0,
    });
    await new Promise((r) => setTimeout(r, 120));
    clients[5].off('race:collision', spoofListener);
    assert.equal(spoofReceived, false, 'Server must reject spoofed collision beyond proximity range');
  } finally {
    clients.forEach((s) => s?.disconnect());
    await srv.close();
  }
});

test('GT3 Setup Validation & Telemetry Visual Sync across create/join/select_car/race:state', async () => {
  const srv = createMultiplayerServer({
    port: 0,
    corsOrigin: '*',
    reconnectWindowMs: 400,
    countdownDurationMs: 80,
    stateBroadcastHz: 25,
  });
  const port = await srv.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${port}`;
  const host = createClient(url);
  const guest = createClient(url);

  try {
    await Promise.all([waitForEvent(host, 'connect'), waitForEvent(guest, 'connect')]);

    // Out-of-bounds setup must be sanitized/clamped cleanly
    const created = await emitAck(host, 'room:create', {
      nickname: 'SetupHost',
      carId: 'ferrari-296-gt3',
      setup: { preset: 'high-downforce', engineMap: 99, brakeBalance: 88, downforce: 10, tireCompound: 'soft', gearSpread: -9 },
    });
    assert.equal(created.ok, true);
    const hostSetup = created.room.players[0].setup;
    assert.equal(hostSetup.engineMap, 1);
    assert.equal(hostSetup.brakeBalance, 64);
    assert.equal(hostSetup.downforce, 2);
    assert.equal(hostSetup.tireCompound, 'soft');
    assert.equal(hostSetup.gearSpread, -2);

    const joined = await emitAck(guest, 'room:join', {
      roomId: created.room.roomId,
      nickname: 'SetupGuest',
      carId: 'lamborghini-huracan-gt3',
      setup: { preset: 'wet', tireCompound: 'wet', rideHeight: 1 },
    });
    assert.equal(joined.ok, true);
    assert.equal(joined.room.players[1].setup.preset, 'wet');
    assert.equal(joined.room.players[1].setup.tireCompound, 'wet');

    // Update setup in lobby & verify broadcast
    const sel = await emitAck(guest, 'player:select_car', {
      carId: 'bmw-m4-gt3',
      paintHex: 0x2563eb,
      setup: { preset: 'high-speed', downforce: -2, gearSpread: 2, tireCompound: 'medium' },
    });
    assert.equal(sel.ok, true);
    const meGuest = sel.room.players.find((p) => p.nickname === 'SetupGuest');
    assert.equal(meGuest.carId, 'bmw-m4-gt3');
    assert.equal(meGuest.setup.preset, 'high-speed');
    assert.equal(meGuest.setup.downforce, -2);

    await emitAck(host, 'player:ready', { ready: true });
    await emitAck(guest, 'player:ready', { ready: true });
    await emitAck(host, 'race:start', {});
    await waitForEvent(host, 'race:started');

    guest.emit('player:telemetry', {
      seq: 5,
      x: 10,
      y: 0.05,
      z: 108,
      speedMs: 52,
      latAccel: 14.5,
      reversing: false,
      headlightsOn: false,
      brakeTemp: 0.78,
      exhaustFlash: 0.9,
      damage: 0.32,
      braking: true,
    });

    const snap = await waitForEvent(
      host,
      'race:state',
      (s) => s.players.some((p) => p.nickname === 'SetupGuest' && p.brakeTemp > 0.7)
    );
    const gState = snap.players.find((p) => p.nickname === 'SetupGuest');
    assert.equal(gState.headlightsOn, false);
    assert.ok(Math.abs(gState.latAccel - 14.5) < 0.01);
    assert.ok(Math.abs(gState.brakeTemp - 0.78) < 0.01);
    assert.ok(Math.abs(gState.exhaustFlash - 0.9) < 0.01);
    assert.ok(Math.abs(gState.damage - 0.32) < 0.01);
    assert.equal(gState.setup.preset, 'high-speed');
  } finally {
    host?.disconnect();
    guest?.disconnect();
    await srv.close();
  }
});

test('Daytona Track Selection & Host Lobby Track Settings Sync across create/join/room:settings/race:countdown', async () => {
  const srv = createMultiplayerServer({
    port: 0,
    corsOrigin: '*',
    reconnectWindowMs: 400,
    countdownDurationMs: 80,
    stateBroadcastHz: 25,
  });
  const port = await srv.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${port}`;
  const host = createClient(url);
  const guest = createClient(url);

  try {
    await Promise.all([waitForEvent(host, 'connect'), waitForEvent(guest, 'connect')]);

    const created = await emitAck(host, 'room:create', {
      nickname: 'DaytonaHost',
      carId: 'ferrari-296-gt3',
      trackId: 'daytona-road-course',
      totalLaps: 5,
    });
    assert.equal(created.ok, true);
    assert.equal(created.room.trackId, 'daytona-road-course');
    assert.equal(created.room.totalLaps, 5);

    const joined = await emitAck(guest, 'room:join', {
      roomId: created.room.roomId,
      nickname: 'DaytonaGuest',
      carId: 'ford-mustang-gt3',
    });
    assert.equal(joined.ok, true);
    assert.equal(joined.room.trackId, 'daytona-road-course');

    // Non-host cannot switch track
    const denied = await emitAck(guest, 'room:settings', { trackId: 'gp-circuit' });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'NOT_HOST');

    // Host can switch track in lobby and syncs room:state + countdown
    const switchedToGp = await emitAck(host, 'room:settings', { trackId: 'gp-circuit' });
    assert.equal(switchedToGp.ok, true);
    assert.equal(switchedToGp.room.trackId, 'gp-circuit');

    const switchedBack = await emitAck(host, 'room:settings', { trackId: 'daytona-road-course', totalLaps: 3 });
    assert.equal(switchedBack.ok, true);
    assert.equal(switchedBack.room.trackId, 'daytona-road-course');
    assert.equal(switchedBack.room.totalLaps, 3);

    await emitAck(host, 'player:ready', { ready: true });
    await emitAck(guest, 'player:ready', { ready: true });
    const cdPromise = waitForEvent(guest, 'race:countdown');
    await emitAck(host, 'race:start', {});
    const cd = await cdPromise;
    assert.equal(cd.room.trackId, 'daytona-road-course');
  } finally {
    host?.disconnect();
    guest?.disconnect();
    await srv.close();
  }
});
