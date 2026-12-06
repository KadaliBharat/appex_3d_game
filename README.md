# Apex Racing 3D

A realistic single-player and online multiplayer motorsport simulator built with **Three.js**, **WebGL2**, **Rapier3D**, **Node.js**, and **Socket.IO**, running in Google Chrome.

---

## Architecture & Features

- **Mode Selection (`Single Player` & `Multiplayer With Friends`)**:
  - **Single Player**: Preserves the complete offline 6-car GT3 grid against 5 adaptive AI opponents on the 4 km Apex International Circuit.
  - **Multiplayer**: Private 6-character Room IDs (`R7K2PX`) managed by a server-authoritative Node.js + Socket.IO backend (`server/`), up to 6 human drivers per room (configurable), duplicate car picks allowed, synchronized server countdown timestamps, 18–20 Hz snapshot interpolation, per-opponent floating nickname tags, live multiplayer leaderboard/minimap, race results, reconnect window (30s default), and automatic host transfer.
  - *Note on v1 room storage*: Multiplayer rooms are stored **in-memory** on the Node server (`server/src/roomManager.js`). Rooms are temporary and clear when all players leave or when the backend restarts.
- **Real GLTF/GLB Sports Car Fleet (`frontend/src/vehicles/carBuilder.js`, `carSpecs.js`)**:
  - 6 GT3 race cars (`bmw-m4-gt3`, `ferrari-296-gt3`, `lamborghini-huracan-gt3`, `mercedes-amg-gt3`, `bentley-continental-gt3`, `ford-mustang-gt3`), shared across Single Player and Multiplayer remote vehicles.
- **Circuit, Terrain, Colliders & Rapier3D Physics (`frontend/src/tracks/`, `frontend/src/physics/physicsWorld.js`)**:
  - Continuous segment projection across all 6 surfaces (`asphalt`, `kerb`, `runoff_green`, `gravel`, `grass`, `pitlane`), non-overlapping Rapier trimesh ground colliders, watertight 3D closed-box safety barriers with unobstructed Pit Entry/Exit, 4-wheel suspension, TC, Nitro, and handbrake drifting.

See [`frontend/public/ASSETS_ATTRIBUTION.md`](frontend/public/ASSETS_ATTRIBUTION.md) for open asset licenses & sources.

---

## Local Development Setup

### 1. Install Dependencies

Backend (`server/`):
```bash
cd server
npm install
cp .env.example .env
```

Frontend (`frontend/`):
```bash
cd frontend
npm install
cp .env.example .env
```

### 2. Start Multiplayer Backend & Frontend

Terminal 1 — Start the Node.js Socket.IO backend (default port `3001`):
```bash
cd server
npm start
```

Terminal 2 — Start the Vite frontend dev server (default port `5173`):
```bash
cd frontend
npm run dev
```

---

## Testing Two Browser Windows Locally

1. Open `http://localhost:5173` in Browser Window A (e.g. Chrome) and open `http://localhost:5173` in Browser Window B (e.g. a second window or Incognito window).
2. In Window A, click **Multiplayer With Friends**, enter your nickname, select `3 LAPS` or `5 LAPS`, and click **Create Private Room** — note or click **Copy Room ID** (e.g. `R7K2PX`).
3. In Window B, click **Multiplayer With Friends**, enter the Room ID and your nickname, and click **Join Room**.
4. Confirm both players appear in the lobby (`2 / 6`), pick cars/colors, and both click **Mark Ready**.
5. Host (Window A) clicks **Start Race**.
6. Verify synchronized `3..2..1..GO!` countdown, staggered grid assignment, both GT3 cars rendered with nicknames on the circuit, and live driving movement synchronization across both windows.

---

## Automated Tests, Lint & Build

Backend tests (`server/`):
```bash
cd server
npm test
```

Frontend lint, unit/physics tests & production build (`frontend/`):
```bash
cd frontend
npm run lint
npm test
npm run build
```

---

## Production Deployment (Linux VM + Node.js + Nginx + HTTPS/WSS)

1. Point `frontend/.env` (`VITE_MULTIPLAYER_URL`) to your public HTTPS server URL (or omit to default to `window.location.origin` behind Nginx `/socket.io/` proxy) and run `npm run build` in `frontend/`.
2. Copy `frontend/dist/*` to `/var/www/apex-racing-3d`.
3. Configure `server/.env` with your production `CORS_ORIGIN=https://your-domain.example` and keep the Node backend running under `systemd` or `pm2` on `127.0.0.1:3001`.
4. Proxy `/socket.io/` and `/health` through Nginx with WebSocket upgrade headers (`Upgrade $http_upgrade`, `Connection "upgrade"`, HTTP/1.1) and TLS termination (`certbot` / HTTPS -> WSS) so clients online connect securely without exposing raw port `3001`.

```nginx
server {
    listen 80;
    server_name your-domain-or-ip;
    root /var/www/apex-racing-3d;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /socket.io/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location /health {
        proxy_pass http://127.0.0.1:3001;
    }
}
```
