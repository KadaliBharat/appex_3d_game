import crypto from 'node:crypto';
import { ALLOWED_CAR_IDS } from './config.js';
import { sanitizeCarSetup } from './validation.js';

export function createPlayerRecord({
  socketId,
  nickname,
  carId = ALLOWED_CAR_IDS[0],
  paintHex = 0xf1f5f9,
  setup = null,
  isHost = false,
  gridIndex = 0,
}) {
  const playerId = crypto.randomUUID();
  const reconnectToken = crypto.randomBytes(16).toString('hex');

  return {
    playerId,
    socketId,
    reconnectToken,
    nickname,
    carId,
    paintHex,
    setup: sanitizeCarSetup(setup),
    isHost,
    ready: false,
    connected: true,
    permanentlyDisconnected: false,
    disconnectedAt: null,
    reconnectDeadline: null,
    disconnectTimer: null,
    gridIndex,
    joinedAt: Date.now(),

    // Live race telemetry & results
    pos: { x: 0, y: 0, z: 108 },
    rot: { x: 0, y: 0.7071, z: 0, w: 0.7071 },
    vel: { x: 0, y: 0, z: 0 },
    speedMs: 0,
    forwardSpeed: 0,
    rpm: 950,
    gear: 1,
    steerAngle: 0,
    latAccel: 0,
    braking: false,
    reversing: false,
    headlightsOn: true,
    drifting: false,
    offTrack: false,
    boosting: false,
    wrongWay: false,
    brakeTemp: 0,
    exhaustFlash: 0,
    damage: 0,

    lap: 1,
    checkpoint: 0,
    trackProgress: 0,
    totalProgress: -0.02 * (gridIndex + 1),
    lastLapMs: null,
    bestLapMs: null,
    finishTimeMs: null,
    finished: false,
    finishOrder: null,
    rank: gridIndex + 1,
    status: 'connected',
    lastTelemetrySeq: 0,
    lastTelemetryServerTs: 0,
  };
}

export function resetPlayerRaceState(player, gridIndex) {
  player.gridIndex = gridIndex;
  player.rank = gridIndex + 1;
  player.lap = 1;
  player.checkpoint = 0;
  player.trackProgress = 0;
  player.totalProgress = -0.02 * (gridIndex + 1);
  player.lastLapMs = null;
  player.bestLapMs = null;
  player.finishTimeMs = null;
  player.finished = false;
  player.finishOrder = null;
  player.speedMs = 0;
  player.forwardSpeed = 0;
  player.rpm = 950;
  player.gear = 1;
  player.steerAngle = 0;
  player.latAccel = 0;
  player.braking = false;
  player.reversing = false;
  player.drifting = false;
  player.offTrack = false;
  player.boosting = false;
  player.wrongWay = false;
  player.brakeTemp = 0;
  player.exhaustFlash = 0;
  player.damage = 0;
  player.vel = { x: 0, y: 0, z: 0 };
  player.lastTelemetrySeq = 0;
  player.lastTelemetryServerTs = 0;
  player.status = player.connected ? 'racing' : 'disconnected';
}

export function toPublicLobbyPlayer(player) {
  return {
    playerId: player.playerId,
    nickname: player.nickname,
    carId: player.carId,
    paintHex: player.paintHex,
    setup: player.setup,
    isHost: player.isHost,
    ready: player.ready,
    connected: player.connected,
    gridIndex: player.gridIndex,
    status: player.connected ? 'connected' : 'reconnecting',
  };
}

export function toPublicRacePlayer(player) {
  return {
    playerId: player.playerId,
    nickname: player.nickname,
    carId: player.carId,
    paintHex: player.paintHex,
    setup: player.setup,
    isHost: player.isHost,
    connected: player.connected,
    gridIndex: player.gridIndex,
    rank: player.rank,
    lap: player.lap,
    checkpoint: player.checkpoint,
    trackProgress: player.trackProgress,
    totalProgress: player.totalProgress,
    lastLapMs: player.lastLapMs,
    bestLapMs: player.bestLapMs,
    finishTimeMs: player.finishTimeMs,
    finished: player.finished,
    status: player.finished ? 'finished' : player.connected ? 'racing' : 'disconnected',
    pos: player.pos,
    rot: player.rot,
    vel: player.vel,
    speedMs: player.speedMs,
    forwardSpeed: player.forwardSpeed,
    rpm: player.rpm,
    gear: player.gear,
    steerAngle: player.steerAngle,
    latAccel: player.latAccel,
    braking: player.braking,
    reversing: player.reversing,
    headlightsOn: player.headlightsOn,
    drifting: player.drifting,
    offTrack: player.offTrack,
    boosting: player.boosting,
    wrongWay: player.wrongWay,
    brakeTemp: player.brakeTemp,
    exhaustFlash: player.exhaustFlash,
    damage: player.damage,
  };
}
