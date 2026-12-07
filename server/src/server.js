import http from 'node:http';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { Server as SocketIOServer } from 'socket.io';
import { loadConfig } from './config.js';
import { RoomManager } from './roomManager.js';
import { MultiplayerRaceManager } from './raceManager.js';
import { registerSocketHandlers } from './socketHandlers.js';

export function createMultiplayerServer(overrides = {}) {
  const config = loadConfig(overrides);
  const startedAt = Date.now();
  const roomManager = new RoomManager(config);
  const raceManager = new MultiplayerRaceManager(config, roomManager);
  const elDelay = monitorEventLoopDelay({ resolution: 20 });
  elDelay.enable();

  const httpServer = http.createServer((req, res) => {
    const corsOrigin = config.corsOrigins.includes('*') ? '*' : (config.corsOrigins[0] || '*');
    if (req.url === '/health' || req.url === '/') {
      const mem = process.memoryUsage();
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': corsOrigin,
      });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'apex-racing-3d-multiplayer',
          rooms: roomManager.rooms.size,
          connectedSockets: io.engine?.clientsCount || 0,
          maxPlayersPerRoom: config.maxPlayersPerRoom,
          uptimeMs: Date.now() - startedAt,
          rssMB: Number((mem.rss / 1048576).toFixed(1)),
          heapUsedMB: Number((mem.heapUsed / 1048576).toFixed(1)),
          eventLoopP95Ms: Number((elDelay.percentile(95) / 1e6).toFixed(2)),
        })
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin(origin, callback) {
        // Allow non-browser / same-origin clients cleanly and configured browser origins
        if (!origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} not allowed by CORS_ORIGIN`));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    pingInterval: 10000,
    pingTimeout: 8000,
  });

  registerSocketHandlers(io, { config, roomManager, raceManager });

  return {
    config,
    httpServer,
    io,
    roomManager,
    raceManager,
    listen(port = config.port, host = '0.0.0.0') {
      return new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(port, host, () => {
          const addr = httpServer.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      });
    },
    async close() {
      elDelay.disable();
      for (const room of [...roomManager.rooms.values()]) {
        roomManager._destroyRoom(room);
      }
      await new Promise((resolve) => io.close(() => resolve()));
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  const srv = createMultiplayerServer();
  const actualPort = await srv.listen();
  console.info(`Apex Racing 3D multiplayer server listening on port ${actualPort} (CORS: ${srv.config.corsOrigins.join(', ')})`);

  const shutdown = async () => {
    await srv.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
