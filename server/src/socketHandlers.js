import { RateLimiter } from './validation.js';

/**
 * Attaches Socket.IO room/lobby/race handlers with server-authoritative validation,
 * clock sync, 20 Hz synchronized state broadcasting, and reconnection support.
 */
export function registerSocketHandlers(io, { config, roomManager, raceManager }) {
  const roomActionLimiter = new RateLimiter({ maxAttempts: 24, windowMs: 15000 });
  const telemetryTimestamps = new Map(); // socketId -> last telemetry time

  function getClientRateKey(socket) {
    return socket.handshake?.address || socket.id;
  }

  function broadcastRoomState(room) {
    if (!room) return;
    io.to(room.roomId).emit('room:state', {
      room: roomManager.serializeRoom(room),
      serverNow: Date.now(),
    });
  }

  function ensureRoomBroadcastLoop(room) {
    if (!room || room.broadcastTimer) return;
    const intervalMs = Math.max(30, Math.round(1000 / config.stateBroadcastHz));
    room.broadcastTimer = setInterval(() => {
      if (!roomManager.rooms.has(room.roomId)) {
        clearInterval(room.broadcastTimer);
        room.broadcastTimer = null;
        return;
      }
      if (room.state === 'countdown' || room.state === 'racing') {
        if (room.players.some((p) => p.connected && !p.permanentlyDisconnected)) {
          io.to(room.roomId).emit('race:state', raceManager.buildRaceSnapshot(room, Date.now(), { compact: true }));
        }
      } else {
        clearInterval(room.broadcastTimer);
        room.broadcastTimer = null;
      }
    }, intervalMs);
  }

  function stopRoomBroadcastLoop(room) {
    if (room?.broadcastTimer) {
      clearInterval(room.broadcastTimer);
      room.broadcastTimer = null;
    }
  }

  roomManager.onRoomMutated = (room, meta) => {
    broadcastRoomState(room);
    if (meta?.player) {
      io.to(room.roomId).emit('room:notice', {
        type: meta.newHost ? 'host_transfer' : 'player_disconnected',
        playerId: meta.player.playerId,
        nickname: meta.player.nickname,
        newHostId: meta.newHost?.playerId || null,
        newHostNickname: meta.newHost?.nickname || null,
      });
    }
  };

  roomManager.onRaceCheckComplete = (room) => {
    if (raceManager.checkRaceCompletion(room)) {
      stopRoomBroadcastLoop(room);
      io.to(room.roomId).emit('race:results', raceManager.buildRaceSnapshot(room, Date.now()));
      broadcastRoomState(room);
    }
  };

  io.on('connection', (socket) => {
    socket.on('time:sync', (payload, ack) => {
      if (typeof ack === 'function') {
        ack({ clientSentAt: payload?.clientSentAt ?? 0, serverNow: Date.now() });
      }
    });

    socket.on('room:create', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!roomActionLimiter.allow(getClientRateKey(socket))) {
        return reply({ ok: false, code: 'RATE_LIMITED', error: 'Too many room requests. Please wait a moment.' });
      }
      if (payload !== undefined && payload !== null && typeof payload !== 'object') {
        return reply({ ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid room creation request.' });
      }

      const res = roomManager.createRoom({
        socketId: socket.id,
        nickname: payload?.nickname,
        carId: payload?.carId,
        paintHex: payload?.paintHex,
        totalLaps: payload?.totalLaps,
        setup: payload?.setup,
        trackId: payload?.trackId,
      });

      socket.join(res.room.roomId);
      broadcastRoomState(res.room);
      return reply({
        ok: true,
        room: roomManager.serializeRoom(res.room),
        playerId: res.player.playerId,
        reconnectToken: res.reconnectToken,
        serverNow: Date.now(),
      });
    });

    socket.on('room:join', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!roomActionLimiter.allow(getClientRateKey(socket))) {
        return reply({ ok: false, code: 'RATE_LIMITED', error: 'Too many join attempts. Please wait a moment.' });
      }
      if (!payload || typeof payload !== 'object') {
        return reply({ ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid join request.' });
      }

      const res = roomManager.joinRoom({
        socketId: socket.id,
        roomId: payload.roomId,
        nickname: payload.nickname,
        carId: payload.carId,
        paintHex: payload.paintHex,
        setup: payload.setup,
        reconnectToken: payload.reconnectToken,
      });

      if (!res.ok) {
        return reply(res);
      }

      socket.join(res.room.roomId);
      broadcastRoomState(res.room);

      const snapshot =
        res.room.state === 'countdown' || res.room.state === 'racing' || res.room.state === 'results'
          ? raceManager.buildRaceSnapshot(res.room, Date.now())
          : null;

      return reply({
        ok: true,
        reconnected: Boolean(res.reconnected),
        room: roomManager.serializeRoom(res.room),
        playerId: res.player.playerId,
        reconnectToken: res.reconnectToken,
        raceSnapshot: snapshot,
        serverNow: Date.now(),
      });
    });

    socket.on('room:leave', (_payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const out = roomManager.leaveRoomBySocket(socket.id);
      if (out?.roomId) {
        socket.leave(out.roomId);
      }
      if (out && !out.deleted && out.room) {
        broadcastRoomState(out.room);
      }
      return reply({ ok: true });
    });

    socket.on('player:select_car', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!payload || typeof payload !== 'object') {
        return reply({ ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid car selection.' });
      }
      const res = roomManager.selectCar(socket.id, payload);
      if (!res.ok) return reply(res);
      broadcastRoomState(res.room);
      return reply({ ok: true, room: roomManager.serializeRoom(res.room) });
    });

    socket.on('player:ready', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const ready = Boolean(payload?.ready);
      const res = roomManager.setReady(socket.id, ready);
      if (!res.ok) return reply(res);
      broadcastRoomState(res.room);
      return reply({ ok: true, room: roomManager.serializeRoom(res.room) });
    });

    socket.on('room:settings', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!payload || typeof payload !== 'object') {
        return reply({ ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid settings update.' });
      }
      const res = roomManager.updateSettings(socket.id, {
        totalLaps: payload.totalLaps,
        trackId: payload.trackId,
      });
      if (!res.ok) return reply(res);
      broadcastRoomState(res.room);
      return reply({ ok: true, room: roomManager.serializeRoom(res.room) });
    });

    const handleStart = (ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const res = raceManager.startRace(socket.id, Date.now(), {
        onCountdownComplete(activeRoom) {
          io.to(activeRoom.roomId).emit('race:started', {
            roomId: activeRoom.roomId,
            serverNow: Date.now(),
            raceSnapshot: raceManager.buildRaceSnapshot(activeRoom, Date.now()),
          });
          broadcastRoomState(activeRoom);
        },
      });
      if (!res.ok) return reply(res);

      broadcastRoomState(res.room);
      ensureRoomBroadcastLoop(res.room);

      const snapshot = raceManager.buildRaceSnapshot(res.room, Date.now());
      io.to(res.room.roomId).emit('race:countdown', {
        room: roomManager.serializeRoom(res.room),
        raceStartTimestamp: res.raceStartTimestamp,
        countdownDurationMs: res.countdownDurationMs,
        raceSnapshot: snapshot,
        serverNow: Date.now(),
      });

      return reply({
        ok: true,
        raceStartTimestamp: res.raceStartTimestamp,
        room: roomManager.serializeRoom(res.room),
      });
    };

    socket.on('race:start', (_payload, ack) => handleStart(ack));
    socket.on('race:again', (_payload, ack) => handleStart(ack));

    socket.on('race:return_lobby', (_payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const res = raceManager.returnToLobby(socket.id);
      if (!res.ok) return reply(res);
      stopRoomBroadcastLoop(res.room);
      broadcastRoomState(res.room);
      io.to(res.room.roomId).emit('race:lobby_returned', {
        room: roomManager.serializeRoom(res.room),
        serverNow: Date.now(),
      });
      return reply({ ok: true, room: roomManager.serializeRoom(res.room) });
    });

    socket.on('player:telemetry', (payload) => {
      const now = Date.now();
      const prevTs = telemetryTimestamps.get(socket.id) || 0;
      // Guard against runaway frame-rate packet spam (>35 Hz)
      if (now - prevTs < 25) return;
      telemetryTimestamps.set(socket.id, now);
      raceManager.updateTelemetry(socket.id, payload);
    });

    socket.on('player:collision', (payload) => {
      const relayed = raceManager.relayCollision(socket.id, payload, Date.now());
      if (!relayed) return;
      io.to(relayed.targetPlayer.socketId).emit('race:collision', relayed.payload);
    });

    socket.on('player:finish', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const res = raceManager.markPlayerFinished(socket.id, payload || {}, Date.now());
      if (!res.ok) return reply(res);

      const snap = raceManager.buildRaceSnapshot(res.room, Date.now());
      io.to(res.room.roomId).emit('race:state', snap);

      if (res.raceCompleted) {
        stopRoomBroadcastLoop(res.room);
        io.to(res.room.roomId).emit('race:results', snap);
        broadcastRoomState(res.room);
      }

      return reply({ ok: true, raceSnapshot: snap });
    });

    socket.on('disconnect', () => {
      telemetryTimestamps.delete(socket.id);
      const res = roomManager.handleDisconnect(socket.id, Date.now());
      if (res?.room) {
        broadcastRoomState(res.room);
        if (res.room.state === 'racing' || res.room.state === 'countdown') {
          io.to(res.room.roomId).emit('race:state', raceManager.buildRaceSnapshot(res.room, Date.now()));
        }
      }
    });
  });
}
