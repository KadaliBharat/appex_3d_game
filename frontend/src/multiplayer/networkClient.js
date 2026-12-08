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
 * Tracks rolling packet arrival intervals, RFC-3550 jitter, snapshot age, and Hz update rate.
 */
export function createNetworkStatsTracker() {
  return {
    lastSnapshotSeq: 0,
    lastArrivalPerfMs: 0,
    packetJitterMs: 0,
    snapshotAgeMs: 0,
    droppedSnapshots: 0,
    outOfOrderSnapshots: 0,
    rxWindowStartMs: 0,
    rxWindowCount: 0,
    rxHz: 0,
    txWindowStartMs: 0,
    txWindowCount: 0,
    txHz: 0,
  };
}

/**
 * Browser Socket.IO multiplayer client managing RTT-calibrated server clock sync,
 * real jitter/snapshot-age telemetry, out-of-order rejection, room/lobby RPCs,
 * automatic reconnect-token resumption, and collision event relays.
 */
export class MultiplayerNetworkClient {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.serverUrl = resolveMultiplayerServerUrl();
    this.socket = null;
    this.status = 'disconnected'; // disconnected | connecting | connected | reconnecting | error
    this.pingMs = null;
    this.prevRttMs = null;
    this.rttJitterMs = 0;
    this._serverOffsetMs = 0;
    this._hasClockSample = false;
    this._syncTimer = null;

    this.netStats = createNetworkStatsTracker();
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
      jitterMs: Math.round(Math.max(this.rttJitterMs, this.netStats.packetJitterMs)),
    });
  }

  /**
   * Calibrates server clock offset ONLY from RTT-measured RPC replies so one-way
   * 20 Hz broadcasts never introduce half-RTT sawtooth jitter into interpolation time.
   */
  _calibrateClockWithRtt(serverNow, rttMs) {
    if (!Number.isFinite(serverNow) || !Number.isFinite(rttMs)) return;
    const clampedRtt = Math.max(0, Math.min(2000, rttMs));
    const targetOffset = serverNow + clampedRtt * 0.5 - Date.now();
    if (!this._hasClockSample) {
      this._serverOffsetMs = targetOffset;
      this._hasClockSample = true;
    } else {
      const weight = clampedRtt <= (this.pingMs ?? clampedRtt) + 25 ? 0.35 : 0.12;
      this._serverOffsetMs = this._serverOffsetMs * (1 - weight) + targetOffset * weight;
    }

    if (this.prevRttMs !== null) {
      const diff = Math.abs(clampedRtt - this.prevRttMs);
      this.rttJitterMs = this.rttJitterMs + (diff - this.rttJitterMs) * 0.25;
    }
    this.prevRttMs = clampedRtt;
  }

  resetRaceNetworkStats() {
    this.netStats = createNetworkStatsTracker();
  }

  getServerNow() {
    return Date.now() + this._serverOffsetMs;
  }

  getNetworkMetrics() {
    return {
      pingMs: this.pingMs,
      rttJitterMs: Number(this.rttJitterMs.toFixed(1)),
      packetJitterMs: Number(this.netStats.packetJitterMs.toFixed(1)),
      snapshotAgeMs: Math.round(this.netStats.snapshotAgeMs),
      rxHz: Number(this.netStats.rxHz.toFixed(1)),
      txHz: Number(this.netStats.txHz.toFixed(1)),
      droppedSnapshots: this.netStats.droppedSnapshots,
      outOfOrderSnapshots: this.netStats.outOfOrderSnapshots,
    };
  }

  get playerId() {
    return this.session?.playerId || null;
  }

  _recordIncomingSnapshot(payload) {
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const st = this.netStats;

    if (Number.isInteger(payload?.seq)) {
      if (payload.seq <= st.lastSnapshotSeq) {
        st.outOfOrderSnapshots += 1;
        return false;
      }
      if (st.lastSnapshotSeq > 0 && payload.seq > st.lastSnapshotSeq + 1) {
        st.droppedSnapshots += payload.seq - st.lastSnapshotSeq - 1;
      }
      st.lastSnapshotSeq = payload.seq;
    }

    if (st.lastArrivalPerfMs > 0) {
      const interMs = nowPerf - st.lastArrivalPerfMs;
      const dev = Math.abs(interMs - 50); // Expected 20 Hz interval = 50ms
      st.packetJitterMs = st.packetJitterMs + (dev - st.packetJitterMs) * 0.18;
    }
    st.lastArrivalPerfMs = nowPerf;

    if (Number.isFinite(payload?.serverNow)) {
      const age = Math.max(0, Math.min(1500, this.getServerNow() - payload.serverNow));
      st.snapshotAgeMs = st.snapshotAgeMs === 0 ? age : st.snapshotAgeMs * 0.75 + age * 0.25;
    }

    if (st.rxWindowStartMs === 0) st.rxWindowStartMs = nowPerf;
    st.rxWindowCount += 1;
    const rxElapsed = nowPerf - st.rxWindowStartMs;
    if (rxElapsed >= 1000) {
      st.rxHz = (st.rxWindowCount * 1000) / rxElapsed;
      st.rxWindowStartMs = nowPerf;
      st.rxWindowCount = 0;
    }
    return true;
  }

  _recordOutboundTelemetry() {
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const st = this.netStats;
    if (st.txWindowStartMs === 0) st.txWindowStartMs = nowPerf;
    st.txWindowCount += 1;
    const txElapsed = nowPerf - st.txWindowStartMs;
    if (txElapsed >= 1000) {
      st.txHz = (st.txWindowCount * 1000) / txElapsed;
      st.txWindowStartMs = nowPerf;
      st.txWindowCount = 0;
    }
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

      if (wasInRoom && this.status !== 'reconnecting_done') {
        try {
          const t0 = Date.now();
          const res = await this._emitAck('room:join', {
            roomId: this.session.roomId,
            reconnectToken: this.session.reconnectToken,
          });
          if (res?.ok && res.room) {
            this.room = res.room;
            this._calibrateClockWithRtt(res.serverNow, Date.now() - t0);
            this.resetRaceNetworkStats();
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
      this.callbacks.onRoomState?.(payload.room);
    });

    socket.on('room:notice', (notice) => {
      this.callbacks.onNotice?.(notice);
    });

    socket.on('race:countdown', (payload) => {
      if (payload?.room) this.room = payload.room;
      this.resetRaceNetworkStats();
      this._syncClock();
      this.callbacks.onCountdown?.(payload);
    });

    socket.on('race:started', (payload) => {
      this.callbacks.onRaceStarted?.(payload);
    });

    socket.on('race:state', (payload) => {
      if (!this._recordIncomingSnapshot(payload)) return;
      this.callbacks.onRaceState?.(payload);
    });

    socket.on('race:collision', (payload) => {
      this.callbacks.onCollision?.(payload);
    });

    socket.on('race:results', (payload) => {
      this.callbacks.onRaceResults?.(payload);
    });

    socket.on('race:lobby_returned', (payload) => {
      if (payload?.room) this.room = payload.room;
      this.resetRaceNetworkStats();
      this.callbacks.onLobbyReturned?.(payload);
    });
  }

  _startClockSyncLoop() {
    this._stopClockSyncLoop();
    this._syncClock();
    this._syncTimer = window.setInterval(() => this._syncClock(), 2500);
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
      this._calibrateClockWithRtt(res.serverNow, rtt);
      this.callbacks.onStatusChange?.({
        status: this.status,
        detail: this.serverUrl,
        serverUrl: this.serverUrl,
        pingMs: this.pingMs,
        jitterMs: Math.round(Math.max(this.rttJitterMs, this.netStats.packetJitterMs)),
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

  async createRoom({ nickname, carId, paintHex, totalLaps = 3, setup = null, trackId = 'gp-circuit' } = {}) {
    await this.connect();
    const t0 = Date.now();
    const res = await this._emitAck('room:create', { nickname, carId, paintHex, totalLaps, setup, trackId });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    this._calibrateClockWithRtt(res.serverNow, Date.now() - t0);
    this._saveSession({
      roomId: res.room.roomId,
      playerId: res.playerId,
      reconnectToken: res.reconnectToken,
      nickname,
    });
    return res;
  }

  async joinRoom({ roomId, nickname, carId, paintHex, reconnectToken, setup = null } = {}) {
    await this.connect();
    const t0 = Date.now();
    const normRoomId = String(roomId || '').trim().toUpperCase();
    const resumeToken =
      reconnectToken || (this.session?.roomId === normRoomId ? this.session.reconnectToken : undefined);
    const res = await this._emitAck('room:join', {
      roomId: normRoomId,
      nickname,
      carId,
      paintHex,
      setup,
      reconnectToken: resumeToken,
    });
    if (!res?.ok) {
      throw new Error(formatNetworkError(res?.code, res?.error));
    }
    this.room = res.room;
    this._calibrateClockWithRtt(res.serverNow, Date.now() - t0);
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
    this.resetRaceNetworkStats();
    if (!this.socket?.connected) return;
    try {
      await this._emitAck('room:leave', {});
    } catch {
      // Ignore if socket already closed
    }
  }

  async selectCar({ carId, paintHex, setup }) {
    const payload = { carId, paintHex };
    if (setup !== undefined) payload.setup = setup;
    const res = await this._emitAck('player:select_car', payload);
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

  async updateSettings({ totalLaps, trackId } = {}) {
    const payload = {};
    if (totalLaps !== undefined) payload.totalLaps = totalLaps;
    if (trackId !== undefined) payload.trackId = trackId;
    const res = await this._emitAck('room:settings', payload);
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
    this._recordOutboundTelemetry();
    this.socket.emit('player:telemetry', payload);
  }

  sendCollision(payload) {
    if (!this.socket?.connected || !payload) return;
    this.socket.emit('player:collision', payload);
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
    this._hasClockSample = false;
    this.resetRaceNetworkStats();
    this._setStatus('disconnected');
  }
}
