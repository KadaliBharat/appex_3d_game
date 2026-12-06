import { io } from 'socket.io-client';

const STORAGE_KEY = 'apex_mp_session_v1';

const ERROR_MESSAGES = {
  ROOM_NOT_FOUND: 'Room not found. Double-check the 6-character Room ID.',
  ROOM_FULL: 'Room is full (maximum 6 players).',
  INVALID_ROOM_ID: 'Invalid Room ID. Enter a 6-character room code (e.g. R7K2PX).',
  RACE_ALREADY_STARTED: 'Race already started in this room.',
  INVALID_NICKNAME: 'Please enter a valid nickname (1-18 characters).',
  NOT_HOST: 'Only the room host can perform that action.',
  MIN_PLAYERS_REQUIRED: 'At least 2 connected players are required to start.',
  PLAYERS_NOT_READY: 'All connected players must be Ready before starting.',
  RATE_LIMITED: 'Too many attempts. Please wait a few seconds and try again.',
  CONNECTION_LOST: 'Connection lost. Attempting to reconnect...',
  SERVER_UNAVAILABLE: 'Multiplayer server unavailable. Please check the server address.',
};

export function formatNetworkError(code, fallbackMessage) {
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  return fallbackMessage || ERROR_MESSAGES.SERVER_UNAVAILABLE;
}

export function resolveMultiplayerServerUrl() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const queryUrl = params.get('mpServer');
    if (queryUrl && queryUrl.trim()) {
      return queryUrl.trim().replace(/\/+$/, '');
    }
  }

  const envUrl = import.meta.env?.VITE_MULTIPLAYER_URL;
  if (envUrl && String(envUrl).trim()) {
    return String(envUrl).trim().replace(/\/+$/, '');
  }

  if (typeof window !== 'undefined') {
    const { protocol, hostname, port, origin } = window.location;
    if (port === '5173' || port === '4173') {
      return `${protocol}//${hostname}:3001`;
    }
    return origin;
  }

  return 'http://127.0.0.1:3001';
}

/**
 * Browser Socket.IO multiplayer client managing server clock sync, room/lobby RPCs,
 * automatic reconnect-token resumption, and throttled telemetry emission.
 */
export class MultiplayerNetworkClient {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.serverUrl = resolveMultiplayerServerUrl();
    this.socket = null;
    this.status = 'disconnected'; // disconnected | connecting | connected | reconnecting | error
    this.pingMs = null;
    this._serverOffsetMs = 0;
    this._syncTimer = null;

    this.session = this._loadSession();
    this.room = null;
  }

  _loadSession() {
    try {
      const raw = window.sessionStorage?.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _saveSession(next) {
    this.session = next;
    try {
      if (!next) {
        window.sessionStorage?.removeItem(STORAGE_KEY);
      } else {
        window.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota restrictions
    }
  }

  _setStatus(nextStatus, detail = '') {
    this.status = nextStatus;
    this.callbacks.onStatusChange?.({
      status: nextStatus,
      detail,
      serverUrl: this.serverUrl,
      pingMs: this.pingMs,
    });
  }

  _updateClockFromServer(serverNow, rttMs = 0) {
    if (!Number.isFinite(serverNow)) return;
    const targetOffset = serverNow + rttMs * 0.5 - Date.now();
    if (this._serverOffsetMs === 0) {
      this._serverOffsetMs = targetOffset;
    } else {
      this._serverOffsetMs = this._serverOffsetMs * 0.7 + targetOffset * 0.3;
    }
  }

  getServerNow() {
    return Date.now() + this._serverOffsetMs;
  }

  get playerId() {
    return this.session?.playerId || null;
  }

  async connect(customServerUrl = null) {
    if (customServerUrl && customServerUrl.trim()) {
      this.serverUrl = customServerUrl.trim().replace(/\/+$/, '');
    } else {
      this.serverUrl = resolveMultiplayerServerUrl();
    }

    if (this.socket?.connected) {
      return this.socket;
    }

    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }

    this._setStatus('connecting', this.serverUrl);

    const socket = io(this.serverUrl, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 12,
      reconnectionDelay: 900,
      reconnectionDelayMax: 4000,
      timeout: 7000,
    });
    this.socket = socket;

    this._bindSocketListeners(socket);

    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        this._setStatus('error', ERROR_MESSAGES.SERVER_UNAVAILABLE);
        reject(new Error(ERROR_MESSAGES.SERVER_UNAVAILABLE));
      }, 7500);

      const onConnect = () => {
        cleanup();
        this._syncClock();
        resolve();
      };

      const onError = (err) => {
        cleanup();
        const msg = err?.message || ERROR_MESSAGES.SERVER_UNAVAILABLE;
        this._setStatus('error', msg);
        reject(new Error(ERROR_MESSAGES.SERVER_UNAVAILABLE));
      };

      const cleanup = () => {
        window.clearTimeout(timeout);
        socket.off('connect', onConnect);
        socket.off('connect_error', onError);
      };

      socket.on('connect', onConnect);
      socket.on('connect_error', onError);
    });

    return socket;
  }

  _bindSocketListeners(socket) {
    socket.on('connect', async () => {
      const wasInRoom = Boolean(this.session?.roomId && this.session?.reconnectToken);
      this._setStatus('connected', this.serverUrl);
      this._startClockSyncLoop();

      // Re-attach cleanly to active room slot after transient connection loss
      if (wasInRoom && this.status !== 'reconnecting_done') {
        try {
          const res = await this._emitAck('room:join', {
            roomId: this.session.roomId,
            reconnectToken: this.session.reconnectToken,
          });
          if (res?.ok && res.room) {
            this.room = res.room;
            this._updateClockFromServer(res.serverNow);
            this.callbacks.onRoomState?.(res.room, { reconnected: true, raceSnapshot: res.raceSnapshot || null });
          } else {
            this._saveSession(null);
            this.room = null;
          }
        } catch {
          // Will retry on next reconnect attempt
        }
      }
    });

    socket.on('disconnect', (reason) => {
      this._stopClockSyncLoop();
      if (reason === 'io client disconnect') {
        this._setStatus('disconnected');
      } else {
        this._setStatus('reconnecting', ERROR_MESSAGES.CONNECTION_LOST);
      }
    });

    socket.io.on('reconnect_attempt', () => {
      this._setStatus('reconnecting', ERROR_MESSAGES.CONNECTION_LOST);
    });

    socket.io.on('reconnect_failed', () => {
      this._setStatus('error', ERROR_MESSAGES.SERVER_UNAVAILABLE);
      this.callbacks.onConnectionLost?.(ERROR_MESSAGES.SERVER_UNAVAILABLE);
    });

    socket.on('room:state', (payload) => {
      if (!payload?.room) return;
      this.room = payload.room;
      this._updateClockFromServer(payload.serverNow);
      this.callbacks.onRoomState?.(payload.room);
    });

    socket.on('room:notice', (notice) => {
      this.callbacks.onNotice?.(notice);
    });

    socket.on('race:countdown', (payload) => {
      if (payload?.room) this.room = payload.room;
      this._updateClockFromServer(payload?.serverNow);
      this.callbacks.onCountdown?.(payload);
    });

    socket.on('race:started', (payload) => {
      this._updateClockFromServer(payload?.serverNow);
      this.callbacks.onRaceStarted?.(payload);
    });

    socket.on('race:state', (payload) => {
      this._updateClockFromServer(payload?.serverNow);
      this.callbacks.onRaceState?.(payload);
    });

    socket.on('race:results', (payload) => {
      this._updateClockFromServer(payload?.serverNow);
      this.callbacks.onRaceResults?.(payload);
    });

    socket.on('race:lobby_returned', (payload) => {
      if (payload?.room) this.room = payload.room;
      this._updateClockFromServer(payload?.serverNow);
      this.callbacks.onLobbyReturned?.(payload);
    });
  }

  _startClockSyncLoop() {
    this._stopClockSyncLoop();
    this._syncClock();
    this._syncTimer = window.setInterval(() => this._syncClock(), 4000);
  }

  _stopClockSyncLoop() {
    if (this._syncTimer) {
      window.clearInterval(this._syncTimer);
      this._syncTimer = null;
    }
  }

  _syncClock() {
    if (!this.socket?.connected) return;
    const clientSentAt = Date.now();
    this.socket.emit('time:sync', { clientSentAt }, (res) => {
      if (!res || !Number.isFinite(res.serverNow)) return;
      const rtt = Math.max(0, Date.now() - clientSentAt);
      this.pingMs = Math.round(rtt);
      this._updateClockFromServer(res.serverNow, rtt);
      this.callbacks.onStatusChange?.({
        status: this.status,
        detail: this.serverUrl,
        serverUrl: this.serverUrl,
        pingMs: this.pingMs,
      });
    });
  }

  _emitAck(event, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!this.socket?.connected) {
        reject(new Error(ERROR_MESSAGES.SERVER_UNAVAILABLE));
        return;
      }
      const timer = window.setTimeout(() => {
        reject(new Error(ERROR_MESSAGES.SERVER_UNAVAILABLE));
      }, 6500);
      this.socket.emit(event, payload, (res) => {
        window.clearTimeout(timer);
        resolve(res || { ok: false, code: 'SERVER_UNAVAILABLE', error: ERROR_MESSAGES.SERVER_UNAVAILABLE });
      });
    });
  }

  async createRoom({ nickname, carId, paintHex, totalLaps = 3 } = {}) {
    await this.connect();
    const res = await this._emitAck('room:create', { nickname, carId, paintHex, totalLaps });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    this._updateClockFromServer(res.serverNow);
    this._saveSession({
      roomId: res.room.roomId,
      playerId: res.playerId,
      reconnectToken: res.reconnectToken,
      nickname,
    });
    return res;
  }

  async joinRoom({ roomId, nickname, carId, paintHex, reconnectToken } = {}) {
    await this.connect();
    const res = await this._emitAck('room:join', {
      roomId,
      nickname,
      carId,
      paintHex,
      reconnectToken,
    });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    this._updateClockFromServer(res.serverNow);
    this._saveSession({
      roomId: res.room.roomId,
      playerId: res.playerId,
      reconnectToken: res.reconnectToken,
      nickname: nickname || this.session?.nickname || '',
    });
    return res;
  }

  async leaveRoom() {
    this._saveSession(null);
    this.room = null;
    if (!this.socket?.connected) return;
    try {
      await this._emitAck('room:leave', {});
    } catch {
      // Ignore if socket already closed
    }
  }

  async selectCar({ carId, paintHex }) {
    const res = await this._emitAck('player:select_car', { carId, paintHex });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    return res.room;
  }

  async setReady(ready) {
    const res = await this._emitAck('player:ready', { ready: Boolean(ready) });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    return res.room;
  }

  async updateSettings({ totalLaps }) {
    const res = await this._emitAck('room:settings', { totalLaps });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    return res.room;
  }

  async startRace() {
    const res = await this._emitAck('race:start', {});
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    return res;
  }

  async raceAgain() {
    const res = await this._emitAck('race:again', {});
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    return res;
  }

  async returnToLobby() {
    const res = await this._emitAck('race:return_lobby', {});
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    return res.room;
  }

  sendTelemetry(payload) {
    if (!this.socket?.connected) return;
    this.socket.emit('player:telemetry', payload);
  }

  async reportFinish({ finishTimeMs, bestLapMs }) {
    const res = await this._emitAck('player:finish', { finishTimeMs, bestLapMs });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    return res;
  }

  disconnect() {
    this._stopClockSyncLoop();
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.room = null;
    this._saveSession(null);
    this._setStatus('disconnected');
  }
}
