import { ALLOWED_CAR_IDS, ALLOWED_TRACK_IDS, DEFAULT_TRACK_ID } from './config.js';

export const ROOM_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_ID_REGEX = /^[A-Z0-9]{6}$/;

export function normalizeRoomId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase();
}

export function isValidRoomId(roomId) {
  return ROOM_ID_REGEX.test(roomId);
}

export function sanitizeNickname(raw, fallback = '') {
  if (typeof raw !== 'string') return fallback;
  // Strip control characters and angle brackets, collapse whitespace
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 18);
}

export function isValidCarId(carId) {
  return typeof carId === 'string' && ALLOWED_CAR_IDS.includes(carId);
}

export function sanitizeCarId(carId, fallback = ALLOWED_CAR_IDS[0]) {
  return isValidCarId(carId) ? carId : fallback;
}

export function isValidTrackId(trackId) {
  return typeof trackId === 'string' && ALLOWED_TRACK_IDS.includes(trackId);
}

export function sanitizeTrackId(trackId, fallback = DEFAULT_TRACK_ID) {
  return isValidTrackId(trackId) ? trackId : fallback;
}

export function sanitizePaintHex(raw, fallback = 0xf1f5f9) {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 0 || num > 0xffffff) return fallback;
  return num;
}

export const VALID_SETUP_PRESETS = ['balanced', 'high-speed', 'high-downforce', 'wet', 'custom'];
export const VALID_TIRE_COMPOUNDS = ['soft', 'medium', 'wet'];

export const DEFAULT_CAR_SETUP = Object.freeze({
  preset: 'balanced',
  engineMap: 0,
  brakeBalance: 56,
  suspStiffness: 0,
  rideHeight: 0,
  downforce: 0,
  tireCompound: 'medium',
  gearSpread: 0,
});

const PRESET_SETUPS = {
  balanced: { preset: 'balanced', engineMap: 0, brakeBalance: 56, suspStiffness: 0, rideHeight: 0, downforce: 0, tireCompound: 'medium', gearSpread: 0 },
  'high-speed': { preset: 'high-speed', engineMap: 1, brakeBalance: 57, suspStiffness: 1, rideHeight: -1, downforce: -2, tireCompound: 'medium', gearSpread: 2 },
  'high-downforce': { preset: 'high-downforce', engineMap: 1, brakeBalance: 55, suspStiffness: 2, rideHeight: -1, downforce: 2, tireCompound: 'soft', gearSpread: -2 },
  wet: { preset: 'wet', engineMap: -1, brakeBalance: 59, suspStiffness: -2, rideHeight: 1, downforce: 1, tireCompound: 'wet', gearSpread: -1 },
};

export function sanitizeTotalLaps(raw, fallback = 3) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  return rounded === 3 || rounded === 5 || (rounded >= 1 && rounded <= 10) ? rounded : fallback;
}

function finiteOr(val, def) {
  const n = Number(val);
  return Number.isFinite(n) ? n : def;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function sanitizeCarSetup(raw, fallback = DEFAULT_CAR_SETUP) {
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_CAR_SETUP;
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CAR_SETUP, ...base };
  }
  const presetRaw = typeof raw.preset === 'string' && VALID_SETUP_PRESETS.includes(raw.preset)
    ? raw.preset
    : base.preset || 'balanced';
  const seed = presetRaw !== 'custom' && PRESET_SETUPS[presetRaw] && raw.engineMap === undefined && raw.downforce === undefined
    ? PRESET_SETUPS[presetRaw]
    : base;

  const compoundRaw = typeof raw.tireCompound === 'string' && VALID_TIRE_COMPOUNDS.includes(raw.tireCompound)
    ? raw.tireCompound
    : seed.tireCompound || 'medium';

  return {
    preset: presetRaw,
    engineMap: Math.round(clamp(finiteOr(raw.engineMap, seed.engineMap ?? 0), -1, 1)),
    brakeBalance: Math.round(clamp(finiteOr(raw.brakeBalance, seed.brakeBalance ?? 56), 50, 64)),
    suspStiffness: Math.round(clamp(finiteOr(raw.suspStiffness, seed.suspStiffness ?? 0), -2, 2)),
    rideHeight: Math.round(clamp(finiteOr(raw.rideHeight, seed.rideHeight ?? 0), -1, 1)),
    downforce: Math.round(clamp(finiteOr(raw.downforce, seed.downforce ?? 0), -2, 2)),
    tireCompound: compoundRaw,
    gearSpread: Math.round(clamp(finiteOr(raw.gearSpread, seed.gearSpread ?? 0), -2, 2)),
  };
}

export function sanitizeTelemetry(raw, prevPlayer) {
  if (!raw || typeof raw !== 'object') return null;

  const px = clamp(finiteOr(raw.x, prevPlayer.pos.x), -2500, 2500);
  const py = clamp(finiteOr(raw.y, prevPlayer.pos.y), -50, 250);
  const pz = clamp(finiteOr(raw.z, prevPlayer.pos.z), -2500, 2500);

  let qx = finiteOr(raw.qx, prevPlayer.rot.x);
  let qy = finiteOr(raw.qy, prevPlayer.rot.y);
  let qz = finiteOr(raw.qz, prevPlayer.rot.z);
  let qw = finiteOr(raw.qw, prevPlayer.rot.w);
  const qLen = Math.hypot(qx, qy, qz, qw);
  if (qLen > 1e-5) {
    qx /= qLen;
    qy /= qLen;
    qz /= qLen;
    qw /= qLen;
  } else {
    qx = 0;
    qy = 0;
    qz = 0;
    qw = 1;
  }

  const vx = clamp(finiteOr(raw.vx, 0), -140, 140);
  const vy = clamp(finiteOr(raw.vy, 0), -80, 80);
  const vz = clamp(finiteOr(raw.vz, 0), -140, 140);

  const lap = Math.max(1, Math.min(20, Math.floor(finiteOr(raw.lap, prevPlayer.lap))));
  const checkpoint = Math.max(0, Math.min(12, Math.floor(finiteOr(raw.checkpoint, prevPlayer.checkpoint))));
  const trackProgress = clamp(finiteOr(raw.trackProgress, prevPlayer.trackProgress), 0, 1.01);
  const totalProgress = clamp(finiteOr(raw.totalProgress, prevPlayer.totalProgress), -1, 25);

  const lastLapMs =
    raw.lastLapMs !== null && raw.lastLapMs !== undefined && Number.isFinite(Number(raw.lastLapMs)) && Number(raw.lastLapMs) > 500
      ? Math.round(Number(raw.lastLapMs))
      : prevPlayer.lastLapMs;
  const bestLapMs =
    raw.bestLapMs !== null && raw.bestLapMs !== undefined && Number.isFinite(Number(raw.bestLapMs)) && Number(raw.bestLapMs) > 500
      ? prevPlayer.bestLapMs === null
        ? Math.round(Number(raw.bestLapMs))
        : Math.min(prevPlayer.bestLapMs, Math.round(Number(raw.bestLapMs)))
      : prevPlayer.bestLapMs;

  const seqRaw = Number(raw.seq);
  const seq = Number.isInteger(seqRaw) && seqRaw > 0 && seqRaw <= 2_000_000_000 ? seqRaw : null;
  const sentAt = Number.isFinite(Number(raw.sentAt)) ? Math.round(Number(raw.sentAt)) : null;

  return {
    seq,
    sentAt,
    pos: { x: px, y: py, z: pz },
    rot: { x: qx, y: qy, z: qz, w: qw },
    vel: { x: vx, y: vy, z: vz },
    speedMs: clamp(finiteOr(raw.speedMs, 0), -50, 140),
    forwardSpeed: clamp(finiteOr(raw.forwardSpeed, 0), -50, 140),
    rpm: clamp(finiteOr(raw.rpm, 950), 500, 12000),
    gear: typeof raw.gear === 'string' ? raw.gear.slice(0, 2) : clamp(Math.round(finiteOr(raw.gear, 1)), 1, 8),
    steerAngle: clamp(finiteOr(raw.steerAngle, 0), -0.9, 0.9),
    latAccel: clamp(finiteOr(raw.latAccel, prevPlayer.latAccel ?? 0), -35, 35),
    braking: Boolean(raw.braking),
    reversing: Boolean(raw.reversing),
    headlightsOn: raw.headlightsOn === undefined ? (prevPlayer.headlightsOn ?? true) : Boolean(raw.headlightsOn),
    drifting: Boolean(raw.drifting),
    offTrack: Boolean(raw.offTrack),
    boosting: Boolean(raw.boosting),
    wrongWay: Boolean(raw.wrongWay),
    brakeTemp: clamp(finiteOr(raw.brakeTemp, prevPlayer.brakeTemp ?? 0), 0, 1),
    exhaustFlash: clamp(finiteOr(raw.exhaustFlash, 0), 0, 1),
    damage: clamp(finiteOr(raw.damage, prevPlayer.damage ?? 0), 0, 1),
    lap,
    checkpoint,
    trackProgress,
    totalProgress,
    lastLapMs,
    bestLapMs,
  };
}

export function sanitizeCollisionReport(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const targetPlayerId = typeof raw.targetPlayerId === 'string' ? raw.targetPlayerId.trim().slice(0, 64) : '';
  if (!targetPlayerId) return null;

  const strength = clamp(finiteOr(raw.strength, 0), 0, 55);
  if (strength < 1.2) return null;

  let nx = finiteOr(raw.nx, 0);
  let nz = finiteOr(raw.nz, 0);
  const nLen = Math.hypot(nx, nz);
  if (nLen > 1e-4) {
    nx /= nLen;
    nz /= nLen;
  } else {
    return null;
  }

  const dvx = clamp(finiteOr(raw.dvx, nx * strength * 0.45), -26, 26);
  const dvz = clamp(finiteOr(raw.dvz, nz * strength * 0.45), -26, 26);
  const yawDelta = clamp(finiteOr(raw.yawDelta, 0), -2.4, 2.4);

  return {
    targetPlayerId,
    strength,
    nx,
    nz,
    dvx,
    dvz,
    yawDelta,
  };
}

/**
 * Sliding-window per-client rate limiter for room creation and join attempts.
 */
export class RateLimiter {
  constructor({ maxAttempts = 12, windowMs = 15000 } = {}) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  allow(key, now = Date.now()) {
    const id = String(key || 'unknown');
    let list = this.buckets.get(id);
    if (!list) {
      list = [];
      this.buckets.set(id, list);
    }
    const cutoff = now - this.windowMs;
    while (list.length && list[0] < cutoff) {
      list.shift();
    }
    if (list.length >= this.maxAttempts) {
      return false;
    }
    list.push(now);
    return true;
  }

  clearKey(key) {
    this.buckets.delete(String(key || 'unknown'));
  }
}
