import crypto from 'node:crypto';
import { DEFAULT_TRACK_ID } from './config.js';
import { createPlayerRecord, toPublicLobbyPlayer } from './playerManager.js';
import {
  ROOM_ID_ALPHABET,
  isValidRoomId,
  normalizeRoomId,
  sanitizeCarId,
  sanitizeCarSetup,
  sanitizeNickname,
  sanitizePaintHex,
  sanitizeTotalLaps,
  sanitizeTrackId,
} from './validation.js';

/**
 * In-memory private room registry.
 * Rooms exist only for active sessions and automatically clean up when empty or after server restart.
 */
export class RoomManager {
  constructor(config, { onRoomMutated, onRaceCheckComplete } = {}) {
    this.config = config;
    this.rooms = new Map();
    this.socketToPlayer = new Map(); // socketId -> { roomId, playerId }
    this.onRoomMutated = onRoomMutated || null;
    this.onRaceCheckComplete = onRaceCheckComplete || null;
  }

  generateUniqueRoomId() {
    for (let attempt = 0; attempt < 64; attempt += 1) {
      let id = '';
      for (let i = 0; i < this.config.roomIdLength; i += 1) {
        id += ROOM_ID_ALPHABET[crypto.randomInt(ROOM_ID_ALPHABET.length)];
      }
      if (!this.rooms.has(id)) return id;
    }
    throw new Error('Failed to allocate unique room ID');
  }

  getRoom(rawRoomId) {
    const id = normalizeRoomId(rawRoomId);
    return id ? this.rooms.get(id) || null : null;
  }

  getSocketBinding(socketId) {
    return this.socketToPlayer.get(socketId) || null;
  }

  getRoomPlayerBySocket(socketId) {
    const binding = this.socketToPlayer.get(socketId);
    if (!binding) return null;
    const room = this.rooms.get(binding.roomId);
    if (!room) return null;
    const player = room.players.find((p) => p.playerId === binding.playerId);
    return player ? { room, player } : null;
  }

  serializeRoom(room) {
    return {
      roomId: room.roomId,
      trackId: room.trackId,
      state: room.state,
      hostId: room.hostId,
      maxPlayers: room.maxPlayers,
      totalLaps: room.totalLaps,
      raceStartTimestamp: room.raceStartTimestamp,
      countdownDurationMs: this.config.countdownDurationMs,
      players: room.players.map(toPublicLobbyPlayer),
    };
  }

  _clearPlayerDisconnectTimer(player) {
    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = null;
    }
  }

  _reassignGridIndices(room) {
    if (room.state === 'lobby') {
      room.players.forEach((p, idx) => {
        p.gridIndex = idx;
      });
    }
  }

  _transferHost(room) {
    room.players.forEach((p) => {
      p.isHost = false;
    });
    const nextHost = room.players.find((p) => p.connected) || room.players[0] || null;
    if (nextHost) {
      nextHost.isHost = true;
      room.hostId = nextHost.playerId;
      return nextHost;
    }
    room.hostId = null;
    return null;
  }

  _cleanupRoomIfEmpty(room) {
    const anyConnected = room.players.some((p) => p.connected);
    const anyPendingReconnect = room.players.some((p) => !p.connected && !p.permanentlyDisconnected);
    if (room.players.length === 0 || (!anyConnected && !anyPendingReconnect)) {
      this._destroyRoom(room);
      return true;
    }
    return false;
  }

  _destroyRoom(room) {
    for (const p of room.players) {
      this._clearPlayerDisconnectTimer(p);
      this.socketToPlayer.delete(p.socketId);
    }
    if (room.countdownTimer) {
      clearTimeout(room.countdownTimer);
      room.countdownTimer = null;
    }
    if (room.broadcastTimer) {
      clearInterval(room.broadcastTimer);
      room.broadcastTimer = null;
    }
    this.rooms.delete(room.roomId);
  }

  createRoom({ socketId, nickname, carId, paintHex, totalLaps, setup, trackId } = {}) {
    // Detach socket from any previous room before creating a fresh room
    if (this.socketToPlayer.has(socketId)) {
      this.leaveRoomBySocket(socketId);
    }

    const roomId = this.generateUniqueRoomId();
    const safeNick = sanitizeNickname(nickname, 'Host Driver');
    const safeCar = sanitizeCarId(carId);
    const safeColor = sanitizePaintHex(paintHex);
    const safeSetup = sanitizeCarSetup(setup);
    const safeLaps = sanitizeTotalLaps(totalLaps, this.config.defaultTotalLaps);
    const safeTrackId = sanitizeTrackId(trackId, DEFAULT_TRACK_ID);

    const hostPlayer = createPlayerRecord({
      socketId,
      nickname: safeNick,
      carId: safeCar,
      paintHex: safeColor,
      setup: safeSetup,
      isHost: true,
      gridIndex: 0,
    });

    const room = {
      roomId,
      trackId: safeTrackId,
      state: 'lobby', // lobby | countdown | racing | results
      hostId: hostPlayer.playerId,
      maxPlayers: this.config.maxPlayersPerRoom,
      totalLaps: safeLaps,
      raceStartTimestamp: null,
      countdownTimer: null,
      broadcastTimer: null,
      finishCounter: 0,
      snapshotSeq: 0,
      collisionCooldowns: new Map(),
      players: [hostPlayer],
      createdAt: Date.now(),
    };

    this.rooms.set(roomId, room);
    this.socketToPlayer.set(socketId, { roomId, playerId: hostPlayer.playerId });

    return {
      ok: true,
      room,
      player: hostPlayer,
      reconnectToken: hostPlayer.reconnectToken,
    };
  }

  joinRoom({ socketId, roomId: rawRoomId, nickname, carId, paintHex, setup, reconnectToken } = {}) {
    const roomId = normalizeRoomId(rawRoomId);
    if (!isValidRoomId(roomId)) {
      return { ok: false, code: 'INVALID_ROOM_ID', error: 'Invalid Room ID. Enter the 6-character room code.' };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found. Check the Room ID with the host.' };
    }

    // Resume an existing disconnected slot cleanly if valid reconnectToken is supplied
    if (typeof reconnectToken === 'string' && reconnectToken.length > 8) {
      const existing = room.players.find((p) => p.reconnectToken === reconnectToken && !p.permanentlyDisconnected);
      if (existing) {
        if (this.socketToPlayer.has(socketId)) {
          const cur = this.socketToPlayer.get(socketId);
          if (cur.roomId !== roomId || cur.playerId !== existing.playerId) {
            this.leaveRoomBySocket(socketId);
          }
        }
        this.socketToPlayer.delete(existing.socketId);
        this._clearPlayerDisconnectTimer(existing);
        existing.socketId = socketId;
        existing.connected = true;
        existing.disconnectedAt = null;
        existing.reconnectDeadline = null;
        existing.status = room.state === 'racing' ? (existing.finished ? 'finished' : 'racing') : 'connected';
        if (nickname) existing.nickname = sanitizeNickname(nickname, existing.nickname);
        this.socketToPlayer.set(socketId, { roomId, playerId: existing.playerId });

        // Ensure room still has a host if previous host vanished before this reconnect
        if (!room.hostId || !room.players.some((p) => p.playerId === room.hostId && p.isHost)) {
          existing.isHost = true;
          room.hostId = existing.playerId;
        }

        return {
          ok: true,
          reconnected: true,
          room,
          player: existing,
          reconnectToken: existing.reconnectToken,
        };
      }
    }

    // Disallow new joiners once countdown or race has started
    if (room.state !== 'lobby') {
      return { ok: false, code: 'RACE_ALREADY_STARTED', error: 'Cannot join: the race has already started.' };
    }

    if (room.players.length >= room.maxPlayers) {
      return { ok: false, code: 'ROOM_FULL', error: `Room is full (${room.maxPlayers}/${room.maxPlayers} players).` };
    }

    if (this.socketToPlayer.has(socketId)) {
      this.leaveRoomBySocket(socketId);
    }

    const safeNick = sanitizeNickname(nickname, '');
    if (!safeNick) {
      return { ok: false, code: 'INVALID_NICKNAME', error: 'Enter a valid nickname (1-18 characters).' };
    }

    const newPlayer = createPlayerRecord({
      socketId,
      nickname: safeNick,
      carId: sanitizeCarId(carId),
      paintHex: sanitizePaintHex(paintHex),
      setup: sanitizeCarSetup(setup),
      isHost: false,
      gridIndex: room.players.length,
    });

    room.players.push(newPlayer);
    this.socketToPlayer.set(socketId, { roomId, playerId: newPlayer.playerId });

    return {
      ok: true,
      reconnected: false,
      room,
      player: newPlayer,
      reconnectToken: newPlayer.reconnectToken,
    };
  }

  selectCar(socketId, { carId, paintHex, setup } = {}) {
    const found = this.getRoomPlayerBySocket(socketId);
    if (!found) return { ok: false, code: 'NOT_IN_ROOM', error: 'You are not connected to a room.' };
    const { room, player } = found;
    if (room.state !== 'lobby') {
      return { ok: false, code: 'INVALID_ROOM_STATE', error: 'Cannot switch cars after race start.' };
    }
    if (carId !== undefined) player.carId = sanitizeCarId(carId, player.carId);
    if (paintHex !== undefined) player.paintHex = sanitizePaintHex(paintHex, player.paintHex);
    if (setup !== undefined) player.setup = sanitizeCarSetup(setup, player.setup);
    return { ok: true, room, player };
  }

  setReady(socketId, ready) {
    const found = this.getRoomPlayerBySocket(socketId);
    if (!found) return { ok: false, code: 'NOT_IN_ROOM', error: 'You are not connected to a room.' };
    const { room, player } = found;
    if (room.state !== 'lobby') {
      return { ok: false, code: 'INVALID_ROOM_STATE', error: 'Ready state can only change in lobby.' };
    }
    player.ready = Boolean(ready);
    return { ok: true, room, player };
  }

  updateSettings(socketId, { totalLaps, trackId } = {}) {
    const found = this.getRoomPlayerBySocket(socketId);
    if (!found) return { ok: false, code: 'NOT_IN_ROOM', error: 'You are not connected to a room.' };
    const { room, player } = found;
    if (!player.isHost || room.hostId !== player.playerId) {
      return { ok: false, code: 'NOT_HOST', error: 'Only the room host can change race settings.' };
    }
    if (room.state !== 'lobby') {
      return { ok: false, code: 'INVALID_ROOM_STATE', error: 'Settings can only change in the lobby.' };
    }
    if (totalLaps !== undefined) {
      room.totalLaps = sanitizeTotalLaps(totalLaps, room.totalLaps);
    }
    if (trackId !== undefined) {
      room.trackId = sanitizeTrackId(trackId, room.trackId);
    }
    return { ok: true, room, player };
  }

  setTotalLaps(socketId, totalLaps) {
    return this.updateSettings(socketId, { totalLaps });
  }

  leaveRoomBySocket(socketId) {
    const found = this.getRoomPlayerBySocket(socketId);
    if (!found) {
      this.socketToPlayer.delete(socketId);
      return null;
    }
    const { room, player } = found;
    this.socketToPlayer.delete(socketId);
    this._clearPlayerDisconnectTimer(player);

    const wasHost = player.isHost || room.hostId === player.playerId;
    room.players = room.players.filter((p) => p.playerId !== player.playerId);

    if (room.players.length === 0) {
      this._destroyRoom(room);
      return { roomId: room.roomId, deleted: true, leftPlayer: player, room: null, newHost: null };
    }

    let newHost = null;
    if (wasHost) {
      newHost = this._transferHost(room);
    }
    this._reassignGridIndices(room);
    const deleted = this._cleanupRoomIfEmpty(room);

    if (!deleted && (room.state === 'racing' || room.state === 'countdown') && this.onRaceCheckComplete) {
      this.onRaceCheckComplete(room);
    }

    return {
      roomId: room.roomId,
      deleted,
      leftPlayer: player,
      room: deleted ? null : room,
      newHost,
    };
  }

  handleDisconnect(socketId, now = Date.now()) {
    const found = this.getRoomPlayerBySocket(socketId);
    if (!found) return null;
    const { room, player } = found;
    this.socketToPlayer.delete(socketId);

    // Prevent stale disconnects from clobbering an already-rebound active socket
    if (player.socketId !== socketId) return null;

    player.connected = false;
    player.disconnectedAt = now;
    player.reconnectDeadline = now + this.config.reconnectWindowMs;
    player.status = room.state === 'racing' ? 'disconnected' : 'reconnecting';

    this._clearPlayerDisconnectTimer(player);
    player.disconnectTimer = setTimeout(() => {
      this.finalizeDisconnect(room.roomId, player.playerId);
    }, this.config.reconnectWindowMs);

    return { room, player };
  }

  finalizeDisconnect(roomId, playerId) {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player || player.connected) return null;

    this._clearPlayerDisconnectTimer(player);
    const wasHost = player.isHost || room.hostId === player.playerId;

    if (room.state === 'lobby') {
      room.players = room.players.filter((p) => p.playerId !== playerId);
      this._reassignGridIndices(room);
    } else {
      player.permanentlyDisconnected = true;
      player.isHost = false;
      player.status = 'disconnected';
    }

    let newHost = null;
    if (wasHost && room.players.length > 0) {
      newHost = this._transferHost(room);
    }

    const deleted = this._cleanupRoomIfEmpty(room);
    if (!deleted) {
      if (this.onRoomMutated) this.onRoomMutated(room, { type: 'finalize_disconnect', player, newHost });
      if ((room.state === 'racing' || room.state === 'countdown') && this.onRaceCheckComplete) {
        this.onRaceCheckComplete(room);
      }
    }

    return { roomId, deleted, player, newHost, room: deleted ? null : room };
  }
}
