import { resetPlayerRaceState, toCompactRacePlayer, toPublicRacePlayer } from './playerManager.js';
import { sanitizeCollisionReport, sanitizeTelemetry } from './validation.js';

/**
 * Authoritative multiplayer race session coordinator.
 * Enforces host permissions, ready checks, synchronized start timestamps, standings, and results.
 */
export class MultiplayerRaceManager {
  constructor(config, roomManager) {
    this.config = config;
    this.roomManager = roomManager;
  }

  startRace(socketId, now = Date.now(), { onCountdownComplete } = {}) {
    const found = this.roomManager.getRoomPlayerBySocket(socketId);
    if (!found) {
      return { ok: false, code: 'NOT_IN_ROOM', error: 'You are not in a room.' };
    }
    const { room, player } = found;

    if (!player.isHost || room.hostId !== player.playerId) {
      return { ok: false, code: 'NOT_HOST', error: 'Only the room host can start the race.' };
    }
    if (room.state !== 'lobby' && room.state !== 'results') {
      return { ok: false, code: 'INVALID_ROOM_STATE', error: 'Race is already in progress.' };
    }

    const connectedPlayers = room.players.filter((p) => p.connected && !p.permanentlyDisconnected);
    if (connectedPlayers.length < this.config.minPlayersToStart) {
      return {
        ok: false,
        code: 'MIN_PLAYERS_REQUIRED',
        error: `At least ${this.config.minPlayersToStart} connected players are required to start.`,
      };
    }

    if (room.state === 'lobby') {
      const notReady = connectedPlayers.filter((p) => !p.ready);
      if (notReady.length > 0) {
        return {
          ok: false,
          code: 'PLAYERS_NOT_READY',
          error: `Waiting for all players to mark Ready (${connectedPlayers.length - notReady.length}/${connectedPlayers.length}).`,
        };
      }
    }

    // Keep only currently active connected players on the new starting grid
    room.players = connectedPlayers;
    room.finishCounter = 0;
    room.snapshotSeq = 0;
    room.collisionCooldowns?.clear?.();
    room.state = 'countdown';
    room.raceStartTimestamp = now + this.config.countdownDurationMs;

    room.players.forEach((p, idx) => {
      resetPlayerRaceState(p, idx);
    });

    if (room.countdownTimer) clearTimeout(room.countdownTimer);
    room.countdownTimer = setTimeout(() => {
      room.countdownTimer = null;
      if (room.state === 'countdown') {
        room.state = 'racing';
        if (onCountdownComplete) onCountdownComplete(room);
      }
    }, this.config.countdownDurationMs);

    return {
      ok: true,
      room,
      raceStartTimestamp: room.raceStartTimestamp,
      countdownDurationMs: this.config.countdownDurationMs,
    };
  }

  updateTelemetry(socketId, rawTelemetry) {
    const found = this.roomManager.getRoomPlayerBySocket(socketId);
    if (!found) return null;
    const { room, player } = found;
    if (room.state !== 'countdown' && room.state !== 'racing') return null;

    const clean = sanitizeTelemetry(rawTelemetry, player);
    if (!clean) return null;
    if (clean.seq !== null && clean.seq <= (player.lastTelemetrySeq || 0)) {
      return null;
    }
    if (clean.seq !== null) {
      player.lastTelemetrySeq = clean.seq;
    }
    player.lastTelemetryServerTs = clean.sentAt || Date.now();

    player.pos = clean.pos;
    player.rot = clean.rot;
    player.vel = clean.vel;
    player.speedMs = clean.speedMs;
    player.forwardSpeed = clean.forwardSpeed;
    player.rpm = clean.rpm;
    player.gear = clean.gear;
    player.steerAngle = clean.steerAngle;
    player.latAccel = clean.latAccel;
    player.braking = clean.braking;
    player.reversing = clean.reversing;
    player.headlightsOn = clean.headlightsOn;
    player.drifting = clean.drifting;
    player.offTrack = clean.offTrack;
    player.boosting = clean.boosting;
    player.wrongWay = clean.wrongWay;
    player.brakeTemp = clean.brakeTemp;
    player.exhaustFlash = clean.exhaustFlash;
    player.damage = clean.damage;

    if (!player.finished) {
      player.lap = clean.lap;
      player.checkpoint = clean.checkpoint;
      player.trackProgress = clean.trackProgress;
      player.totalProgress = clean.totalProgress;
      player.lastLapMs = clean.lastLapMs;
      player.bestLapMs = clean.bestLapMs;
    }

    return { room, player };
  }

  markPlayerFinished(socketId, rawResult = {}, now = Date.now()) {
    const found = this.roomManager.getRoomPlayerBySocket(socketId);
    if (!found) return { ok: false, code: 'NOT_IN_ROOM', error: 'You are not in a room.' };
    const { room, player } = found;

    if (room.state !== 'racing' && room.state !== 'results') {
      return { ok: false, code: 'INVALID_ROOM_STATE', error: 'Race is not currently active.' };
    }

    if (!player.finished) {
      room.finishCounter += 1;
      player.finished = true;
      player.finishOrder = room.finishCounter;
      player.lap = room.totalLaps;
      player.status = 'finished';

      const elapsedFromServerStart = room.raceStartTimestamp ? Math.max(1000, now - room.raceStartTimestamp) : null;
      const clientElapsed = Number(rawResult.finishTimeMs);
      if (Number.isFinite(clientElapsed) && clientElapsed > 1000 && elapsedFromServerStart !== null) {
        // Trust elapsed time closely bounded around server race duration
        const diff = Math.abs(clientElapsed - elapsedFromServerStart);
        player.finishTimeMs = diff <= 4000 ? Math.round(clientElapsed) : elapsedFromServerStart;
      } else {
        player.finishTimeMs = elapsedFromServerStart ?? Math.max(1000, Math.round(clientElapsed || 1000));
      }

      const clientBest = Number(rawResult.bestLapMs);
      if (Number.isFinite(clientBest) && clientBest > 500) {
        player.bestLapMs = player.bestLapMs === null ? Math.round(clientBest) : Math.min(player.bestLapMs, Math.round(clientBest));
      }

      player.totalProgress = room.totalLaps + 1.0 - player.finishOrder * 0.001;
    }

    this.recomputeRanks(room);
    const raceCompleted = this.checkRaceCompletion(room);

    return { ok: true, room, player, raceCompleted };
  }

  recomputeRanks(room) {
    const sorted = [...room.players].sort((a, b) => {
      if (a.finished && b.finished) return (a.finishOrder || 99) - (b.finishOrder || 99);
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.permanentlyDisconnected !== b.permanentlyDisconnected) {
        return a.permanentlyDisconnected ? 1 : -1;
      }
      return b.totalProgress - a.totalProgress;
    });
    sorted.forEach((p, idx) => {
      p.rank = idx + 1;
    });
    return sorted;
  }

  checkRaceCompletion(room) {
    if (room.state !== 'racing' && room.state !== 'countdown') return false;
    const activeConnected = room.players.filter((p) => p.connected && !p.permanentlyDisconnected);
    if (activeConnected.length === 0) return false;
    const allDone = activeConnected.every((p) => p.finished);
    if (!allDone) return false;

    room.state = 'results';
    if (room.countdownTimer) {
      clearTimeout(room.countdownTimer);
      room.countdownTimer = null;
    }
    this.recomputeRanks(room);
    return true;
  }

  returnToLobby(socketId) {
    const found = this.roomManager.getRoomPlayerBySocket(socketId);
    if (!found) return { ok: false, code: 'NOT_IN_ROOM', error: 'You are not in a room.' };
    const { room, player } = found;
    if (!player.isHost || room.hostId !== player.playerId) {
      return { ok: false, code: 'NOT_HOST', error: 'Only the room host can return the room to lobby.' };
    }

    if (room.countdownTimer) {
      clearTimeout(room.countdownTimer);
      room.countdownTimer = null;
    }

    room.state = 'lobby';
    room.raceStartTimestamp = null;
    room.finishCounter = 0;
    room.players = room.players.filter((p) => !p.permanentlyDisconnected);
    room.players.forEach((p, idx) => {
      p.ready = false;
      resetPlayerRaceState(p, idx);
      p.status = p.connected ? 'connected' : 'reconnecting';
    });

    return { ok: true, room };
  }

  relayCollision(socketId, rawCollision, now = Date.now()) {
    const found = this.roomManager.getRoomPlayerBySocket(socketId);
    if (!found) return null;
    const { room, player } = found;
    if (room.state !== 'racing') return null;

    const clean = sanitizeCollisionReport(rawCollision);
    if (!clean || clean.targetPlayerId === player.playerId) return null;

    const target = room.players.find(
      (p) => p.playerId === clean.targetPlayerId && p.connected && !p.permanentlyDisconnected
    );
    if (!target) return null;

    // Proximity sanity check prevents spoofed impacts from unrelated track locations
    const dx = target.pos.x - player.pos.x;
    const dz = target.pos.z - player.pos.z;
    if (dx * dx + dz * dz > 144) return null;

    const pairKey = player.playerId < target.playerId
      ? `${player.playerId}|${target.playerId}`
      : `${target.playerId}|${player.playerId}`;
    const lastHit = room.collisionCooldowns?.get(pairKey) || 0;
    if (now - lastHit < 220) return null;
    room.collisionCooldowns?.set(pairKey, now);

    return {
      room,
      sourcePlayer: player,
      targetPlayer: target,
      payload: {
        sourcePlayerId: player.playerId,
        targetPlayerId: target.playerId,
        strength: clean.strength,
        nx: clean.nx,
        nz: clean.nz,
        dvx: clean.dvx,
        dvz: clean.dvz,
        yawDelta: clean.yawDelta,
        serverNow: now,
      },
    };
  }

  buildRaceSnapshot(room, now = Date.now(), { compact = false } = {}) {
    const sorted = this.recomputeRanks(room);
    room.snapshotSeq = (room.snapshotSeq || 0) + 1;
    let activeCount = 0;
    for (let i = 0; i < room.players.length; i += 1) {
      const p = room.players[i];
      if (p.connected && !p.permanentlyDisconnected) activeCount += 1;
    }
    const mapper = compact ? toCompactRacePlayer : toPublicRacePlayer;
    if (compact) {
      const snap = {
        seq: room.snapshotSeq,
        roomState: room.state,
        serverNow: now,
        activeCount,
        players: sorted.map(mapper),
      };
      if (room.state === 'countdown' && room.raceStartTimestamp) {
        snap.raceStartTimestamp = room.raceStartTimestamp;
        snap.countdownRemainingMs = Math.max(0, room.raceStartTimestamp - now);
      }
      return snap;
    }
    return {
      seq: room.snapshotSeq,
      roomId: room.roomId,
      trackId: room.trackId,
      roomState: room.state,
      totalLaps: room.totalLaps,
      raceStartTimestamp: room.raceStartTimestamp,
      countdownRemainingMs:
        room.state === 'countdown' && room.raceStartTimestamp ? Math.max(0, room.raceStartTimestamp - now) : 0,
      serverNow: now,
      activeCount,
      players: sorted.map(mapper),
    };
  }
}
