/**
 * Centralized server configuration.
 * Rooms are stored in memory only for v1 — rooms are temporary and clear on server restart or when empty.
 */

export const ALLOWED_CAR_IDS = Object.freeze([
  'bmw-m4-gt3',
  'ferrari-296-gt3',
  'lamborghini-huracan-gt3',
  'mercedes-amg-gt3',
  'bentley-continental-gt3',
  'ford-mustang-gt3',
]);

export const DEFAULT_TRACK_ID = 'gp-circuit';

export function loadConfig(overrides = {}) {
  const rawCors = overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://127.0.0.1:5173,http://127.0.0.1:4173';
  const corsOrigins = Array.isArray(rawCors)
    ? rawCors
    : String(rawCors)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3001),
    corsOrigins,
    maxPlayersPerRoom: Math.max(2, Math.min(6, Number(overrides.maxPlayersPerRoom ?? process.env.MAX_PLAYERS_PER_ROOM ?? 6))),
    minPlayersToStart: Math.max(2, Number(overrides.minPlayersToStart ?? 2)),
    reconnectWindowMs: Math.max(1000, Number(overrides.reconnectWindowMs ?? process.env.RECONNECT_WINDOW_MS ?? 30000)),
    countdownDurationMs: Math.max(500, Number(overrides.countdownDurationMs ?? process.env.COUNTDOWN_DURATION_MS ?? 3200)),
    defaultTotalLaps: Math.max(1, Math.min(10, Number(overrides.defaultTotalLaps ?? process.env.DEFAULT_TOTAL_LAPS ?? 3))),
    stateBroadcastHz: Math.max(10, Math.min(30, Number(overrides.stateBroadcastHz ?? process.env.STATE_BROADCAST_HZ ?? 20))),
    roomIdLength: 6,
  };
}
