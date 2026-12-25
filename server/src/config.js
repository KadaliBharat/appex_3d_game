import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Centralized server configuration.
 * Rooms are stored in memory only for v1 — rooms are temporary and clear on server restart or when empty.
 */

function loadLocalEnvFile() {
  try {
    const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const envPath = path.join(serverRoot, '.env');
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore optional .env read errors
  }
}

export const ALLOWED_CAR_IDS = Object.freeze([
  'bmw-m4-gt3',
  'ferrari-296-gt3',
  'lamborghini-huracan-gt3',
  'mercedes-amg-gt3',
  'bentley-continental-gt3',
  'ford-mustang-gt3',
  'porsche-911-gt3-r',
]);

export const ALLOWED_TRACK_IDS = Object.freeze([
  'gp-circuit',
  'daytona-road-course',
]);

export const DEFAULT_TRACK_ID = 'gp-circuit';

export function loadConfig(overrides = {}) {
  loadLocalEnvFile();
  const rawCors = overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173';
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
