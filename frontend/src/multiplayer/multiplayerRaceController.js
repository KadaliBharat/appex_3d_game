import { evaluateCheckpointStep, RACE_STATES } from '../race/raceManager.js';
import { getCarSpec } from '../vehicles/carSpecs.js';

const TELEMETRY_INTERVAL_MS = 50; // Fixed 20 Hz outbound network sync independent of FPS
const r2 = (v) => Math.round((v || 0) * 100) / 100;
const r3 = (v) => Math.round((v || 0) * 1000) / 1000;
const r4 = (v) => Math.round((v || 0) * 10000) / 10000;

/**
 * Coordinates the local player's Rapier simulation, server-synchronized countdown,
 * checkpoint/lap progression, 20 Hz sequenced telemetry updates, collision relays, and standings.
 */
export class MultiplayerRaceController {
  constructor({ circuit, networkClient, remoteRegistry }) {
    this.circuit = circuit;
    this.networkClient = networkClient;
    this.remoteRegistry = remoteRegistry;

    this.state = RACE_STATES.MENU;
    this.roomId = null;
    this.totalLaps = 3;
    this.raceStartTimestamp = 0;
    this.lightsLit = 0;
    this.lastSendMs = -1;
    this.telemetrySeq = 0;
    this.serverPlayers = [];
    this._playerMetaById = new Map();
    this.localFinishedReported = false;

    this.local = {
      lap: 1,
      nextCheckpoint: 1,
      lastSampleIndex: circuit.finishSampleIdx,
      trackProgress: 0,
      totalProgress: -0.02,
      lapStartMs: 0,
      lastLapMs: null,
      bestLapMs: null,
      finishTimeMs: null,
      finished: false,
      wrongWay: false,
      rank: 1,
    };
  }

  startSession({ room, raceStartTimestamp, playersSnapshot = null }) {
    this.roomId = room.roomId;
    this.totalLaps = room.totalLaps || 3;
    this.raceStartTimestamp = raceStartTimestamp || Date.now() + 3200;
    this.state = RACE_STATES.COUNTDOWN;
    this.lightsLit = 1;
    this.circuit.setStartLights?.(1);
    this.lastSendMs = -1;
    this.telemetrySeq = 0;
    this.localFinishedReported = false;
    this.networkClient.resetRaceNetworkStats?.();

    const myId = this.networkClient.playerId;
    const baseList = playersSnapshot || room.players || [];
    const me = baseList.find((p) => p.playerId === myId);
    const gridIdx = me?.gridIndex ?? 0;

    this.local = {
      lap: 1,
      nextCheckpoint: 1,
      lastSampleIndex: this.circuit.finishSampleIdx,
      trackProgress: 0,
      totalProgress: -0.015 * (gridIdx + 1),
      lapStartMs: 0,
      lastLapMs: null,
      bestLapMs: null,
      finishTimeMs: null,
      finished: false,
      wrongWay: false,
      rank: gridIdx + 1,
    };
    this.serverPlayers = baseList;
    this._cachePlayerMeta(baseList);
  }

  _cachePlayerMeta(list) {
    if (!Array.isArray(list)) return;
    for (const p of list) {
      if (!p?.playerId) continue;
      const prev = this._playerMetaById.get(p.playerId);
      if (p.nickname || p.carId || p.paintHex !== undefined || p.setup) {
        this._playerMetaById.set(p.playerId, {
          nickname: p.nickname ?? prev?.nickname,
          carId: p.carId ?? prev?.carId,
          paintHex: p.paintHex ?? prev?.paintHex,
          setup: p.setup ?? prev?.setup,
          isHost: p.isHost ?? prev?.isHost ?? false,
        });
      }
    }
  }

  _hydrateCompactPlayers(list) {
    if (!Array.isArray(list)) return [];
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      if (!p?.playerId) continue;
      const meta = this._playerMetaById.get(p.playerId);
      if (meta) {
        if (!p.nickname && meta.nickname) p.nickname = meta.nickname;
        if (!p.carId && meta.carId) p.carId = meta.carId;
        if (p.paintHex === undefined && meta.paintHex !== undefined) p.paintHex = meta.paintHex;
        if (!p.setup && meta.setup) p.setup = meta.setup;
        if (p.isHost === undefined) p.isHost = meta.isHost;
      }
    }
    this._cachePlayerMeta(list);
    return list;
  }

  onServerCountdown({ room, raceStartTimestamp, raceSnapshot }) {
    if (raceStartTimestamp) this.raceStartTimestamp = raceStartTimestamp;
    if (raceSnapshot?.players) {
      this._hydrateCompactPlayers(raceSnapshot.players);
      this.serverPlayers = raceSnapshot.players;
    }
    if (room?.totalLaps) this.totalLaps = room.totalLaps;
    if (room?.players) this._cachePlayerMeta(room.players);
  }

  onServerStarted({ raceSnapshot }) {
    this.state = RACE_STATES.RACING;
    this.lightsLit = 0;
    this.circuit.setStartLights?.(0);
    if (raceSnapshot?.players) {
      this._hydrateCompactPlayers(raceSnapshot.players);
      this.serverPlayers = raceSnapshot.players;
    }
  }

  onServerRaceState(raceSnapshot, gridSlots) {
    if (!raceSnapshot) return;
    if (raceSnapshot.raceStartTimestamp) {
      this.raceStartTimestamp = raceSnapshot.raceStartTimestamp;
    }
    if (raceSnapshot.roomState === 'racing' && this.state === RACE_STATES.COUNTDOWN) {
      this.state = RACE_STATES.RACING;
      this.lightsLit = 0;
      this.circuit.setStartLights?.(0);
    } else if (raceSnapshot.roomState === 'results') {
      this.state = RACE_STATES.FINISHED;
    }
    if (Array.isArray(raceSnapshot.players)) {
      this._hydrateCompactPlayers(raceSnapshot.players);
      this.serverPlayers = raceSnapshot.players;
      this.remoteRegistry.upsertFromSnapshot(
        raceSnapshot.players,
        this.networkClient.playerId,
        gridSlots,
        raceSnapshot.serverNow,
        raceSnapshot.seq || 0
      );
    }
  }

  onServerResults(raceSnapshot, gridSlots) {
    this.state = RACE_STATES.FINISHED;
    if (Array.isArray(raceSnapshot?.players)) {
      this._hydrateCompactPlayers(raceSnapshot.players);
      this.serverPlayers = raceSnapshot.players;
      this.remoteRegistry.upsertFromSnapshot(
        raceSnapshot.players,
        this.networkClient.playerId,
        gridSlots,
        raceSnapshot.serverNow,
        raceSnapshot.seq || 0
      );
    }
  }

  getCountdownDisplay(serverNow = this.networkClient.getServerNow()) {
    if (this.state !== RACE_STATES.COUNTDOWN) return null;
    const remSec = Math.max(0, (this.raceStartTimestamp - serverNow) / 1000);
    if (remSec > 2.2) return { text: '3', sub: 'ENGINES READY', lights: 2 };
    if (remSec > 1.2) return { text: '2', sub: 'HOLD THE LINE', lights: 4 };
    if (remSec > 0.25) return { text: '1', sub: 'SET...', lights: 5 };
    return { text: 'GO!', sub: 'LIGHTS OUT', lights: 0 };
  }

  update(dt, playerRacer) {
    const serverNow = this.networkClient.getServerNow();
    let lapCompletedEvent = null;
    let finishedNowEvent = false;

    if (this.state === RACE_STATES.COUNTDOWN) {
      const disp = this.getCountdownDisplay(serverNow);
      if (disp && disp.lights !== this.lightsLit) {
        this.lightsLit = disp.lights;
        this.circuit.setStartLights?.(this.lightsLit);
      }
      if (serverNow >= this.raceStartTimestamp) {
        this.state = RACE_STATES.RACING;
        this.lightsLit = 0;
        this.circuit.setStartLights?.(0);
      }
    }

    const raceElapsedMs = Math.max(0, serverNow - this.raceStartTimestamp);

    if (this.state === RACE_STATES.RACING && playerRacer?.vehicle?.chassisBody) {
      const v = playerRacer.vehicle;
      const t = v.chassisBody.translation();
      const nearest = this.circuit.getNearestSample(t.x, t.z, this.local.lastSampleIndex);
      this.local.lastSampleIndex = nearest.index;

      const q = v.chassisBody.rotation();
      const fwdX = 2 * (q.x * q.z + q.w * q.y);
      const fwdZ = 1 - 2 * (q.x * q.x + q.y * q.y);
      const dotFwd = fwdX * nearest.sample.flatTangent.x + fwdZ * nearest.sample.flatTangent.z;
      const spd = v.actualSpeedMs ?? Math.abs(v.speedMs);
      this.local.wrongWay = dotFwd < -0.35 && spd > 2.5;

      if (!this.local.finished) {
        const samples = this.circuit.samples;
        const n = samples.length;
        const finishIdx = this.circuit.finishSampleIdx;
        const cpCount = this.circuit.checkpoints.length;

        const relSample = (nearest.index - finishIdx + n) % n;
        const progress = relSample / n;
        this.local.trackProgress = progress;

        const stepRes = evaluateCheckpointStep({
          sampleIndex: nearest.index,
          finishSampleIdx: finishIdx,
          sampleCount: n,
          checkpointCount: cpCount,
          currentNextCp: this.local.nextCheckpoint,
          currentLap: this.local.lap,
          totalLaps: this.totalLaps,
        });

        this.local.nextCheckpoint = stepRes.nextCp;

        if (stepRes.completedLap) {
          const lapDuration = Math.max(1000, raceElapsedMs - this.local.lapStartMs);
          this.local.lastLapMs = lapDuration;
          if (this.local.bestLapMs === null || lapDuration < this.local.bestLapMs) {
            this.local.bestLapMs = lapDuration;
          }
          this.local.lapStartMs = raceElapsedMs;

          lapCompletedEvent = {
            lapJustFinished: this.local.lap,
            lapTimeMs: lapDuration,
            isBest: this.local.bestLapMs === lapDuration,
          };

          if (stepRes.finishedRace) {
            this.local.finished = true;
            this.local.finishTimeMs = raceElapsedMs;
            this.local.totalProgress = this.totalLaps + 1.0 - raceElapsedMs * 0.000001;
            finishedNowEvent = true;
          } else {
            this.local.lap = stepRes.lap;
          }
        }

        if (!this.local.finished) {
          const effectiveProg = this.local.nextCheckpoint <= 1 && progress > 0.8 ? progress - 1.0 : progress;
          this.local.totalProgress = (this.local.lap - 1) + effectiveProg;
        }
      }
    }

    // Update smooth remote vehicle interpolation every frame using observed network jitter
    const netMetrics = this.networkClient.getNetworkMetrics?.() || null;
    this.remoteRegistry.update(dt, serverNow, netMetrics);

    // Relay validated vehicle-to-remote Rapier collision events cleanly
    const pendingHits = playerRacer?.vehicle?.pendingCollisionEvents;
    if (Array.isArray(pendingHits) && pendingHits.length > 0 && this.state === RACE_STATES.RACING) {
      while (pendingHits.length > 0) {
        const hit = pendingHits.shift();
        this.networkClient.sendCollision?.(hit);
      }
    }

    // Send fixed-rate 20 Hz local telemetry independent of rendering FPS
    const wallNow = performance.now();
    if (
      (this.state === RACE_STATES.COUNTDOWN || this.state === RACE_STATES.RACING) &&
      playerRacer?.vehicle?.chassisBody &&
      (this.lastSendMs < 0 || wallNow - this.lastSendMs >= TELEMETRY_INTERVAL_MS)
    ) {
      this.lastSendMs = this.lastSendMs < 0 ? wallNow : this.lastSendMs + TELEMETRY_INTERVAL_MS;
      if (wallNow - this.lastSendMs > TELEMETRY_INTERVAL_MS * 2) {
        this.lastSendMs = wallNow;
      }
      this.telemetrySeq += 1;
      const v = playerRacer.vehicle;
      const p = v.chassisBody.translation();
      const q = v.chassisBody.rotation();
      const lv = v.chassisBody.linvel();
      this.networkClient.sendTelemetry({
        seq: this.telemetrySeq,
        sentAt: Math.round(serverNow),
        x: r3(p.x),
        y: r3(p.y),
        z: r3(p.z),
        qx: r4(q.x),
        qy: r4(q.y),
        qz: r4(q.z),
        qw: r4(q.w),
        vx: r2(lv.x),
        vy: r2(lv.y),
        vz: r2(lv.z),
        speedMs: r2(v.actualSpeedMs ?? Math.abs(v.speedMs)),
        forwardSpeed: r2(v.speedMs ?? 0),
        rpm: Math.round(v.rpm ?? 950),
        gear: v.gear ?? 1,
        steerAngle: r3(v.steerAngle ?? 0),
        latAccel: r2(v.latAccel ?? 0),
        braking: Boolean(v.braking),
        reversing: Boolean(v.reversing),
        headlightsOn: v.headlightsOn !== false,
        drifting: Boolean(v.drifting),
        offTrack: Boolean(v.offTrack),
        boosting: Boolean(v.boosting),
        wrongWay: Boolean(this.local.wrongWay),
        brakeTemp: r2(v.brakeTemp ?? 0),
        exhaustFlash: r2(v.exhaustFlash ?? 0),
        damage: r3(v.damage ?? 0),
        lap: this.local.lap,
        checkpoint: Math.max(0, this.local.nextCheckpoint - 1),
        trackProgress: r4(this.local.trackProgress),
        totalProgress: r4(this.local.totalProgress),
        lastLapMs: this.local.lastLapMs,
        bestLapMs: this.local.bestLapMs,
      });
    }

    if (finishedNowEvent && !this.localFinishedReported) {
      this.localFinishedReported = true;
      this.networkClient
        .reportFinish({
          finishTimeMs: this.local.finishTimeMs,
          bestLapMs: this.local.bestLapMs,
        })
        .catch(() => {});
    }

    return {
      lapCompletedEvent,
      finishedNowEvent,
      raceElapsedMs,
    };
  }

  getSnapshot(playerRacer) {
    const serverNow = this.networkClient.getServerNow();
    const myId = this.networkClient.playerId;
    const totalLaps = Math.max(1, Number(this.totalLaps) || 3);
    const totalCheckpoints = Math.max(1, this.circuit?.checkpoints?.length || 6);
    const raceTimerMs =
      this.state === RACE_STATES.COUNTDOWN ? 0 : Math.max(0, serverNow - this.raceStartTimestamp);
    const lapTimerMs =
      this.state === RACE_STATES.COUNTDOWN ? 0 : Math.max(0, raceTimerMs - this.local.lapStartMs);

    const remoteMap = new Map(
      this.remoteRegistry.getRemoteRacers().map((r) => [r.playerId, r])
    );

    const standings = (this.serverPlayers || []).map((sp) => {
      const isMe = sp.playerId === myId;
      if (isMe && playerRacer) {
        return {
          id: sp.playerId,
          playerId: sp.playerId,
          name: sp.nickname || playerRacer.name,
          isPlayer: true,
          isHost: Boolean(sp.isHost),
          connected: true,
          carSpec: playerRacer.carSpec,
          paintHex: playerRacer.paintHex,
          vehicle: playerRacer.vehicle,
          mesh: playerRacer.mesh,
          rank: sp.rank || this.local.rank,
          lap: Math.min(totalLaps, this.local.lap),
          bestLapMs: this.local.bestLapMs ?? sp.bestLapMs,
          finishTimeMs: this.local.finishTimeMs ?? sp.finishTimeMs,
          finished: this.local.finished || sp.finished,
          status: this.local.finished || sp.finished ? 'finished' : 'racing',
          totalProgress: this.local.totalProgress,
        };
      }

      const rem = remoteMap.get(sp.playerId);
      return {
        id: sp.playerId,
        playerId: sp.playerId,
        name: sp.nickname,
        isPlayer: false,
        isHost: Boolean(sp.isHost),
        connected: Boolean(sp.connected),
        carSpec: rem?.carSpec || getCarSpec(sp.carId),
        paintHex: rem?.paintHex ?? sp.paintHex,
        vehicle: rem?.vehicle || null,
        mesh: rem?.mesh || null,
        rank: sp.rank || 1,
        lap: Math.min(totalLaps, Math.max(1, sp.lap || 1)),
        bestLapMs: sp.bestLapMs,
        finishTimeMs: sp.finishTimeMs,
        finished: Boolean(sp.finished),
        status: sp.status || (sp.finished ? 'finished' : sp.connected ? 'racing' : 'disconnected'),
        totalProgress: sp.totalProgress ?? 0,
      };
    });

    standings.sort((a, b) => (a.rank || 99) - (b.rank || 99));
    const playerEntry = standings.find((s) => s.isPlayer) || {
      rank: 1,
      lap: this.local.lap,
      bestLapMs: this.local.bestLapMs,
      finished: this.local.finished,
      vehicle: playerRacer?.vehicle,
    };

    const rawNextCp = Math.max(1, this.local.nextCheckpoint || 1);
    const activeCount = standings.filter((s) => s.connected).length;

    return {
      isMultiplayer: true,
      roomId: this.roomId,
      state: this.state,
      totalLaps,
      totalCars: Math.max(1, standings.length || 1),
      activeCount: Math.max(1, activeCount || standings.length || 1),
      totalCheckpoints,
      raceTimerMs,
      lapTimerMs,
      playerPosition: playerEntry.rank || 1,
      playerLap: Math.min(totalLaps, Math.max(1, this.local.lap)),
      playerCheckpoint: Math.min(totalCheckpoints, Math.max(0, rawNextCp - 1)),
      nextCheckpointIdx: rawNextCp % totalCheckpoints,
      playerBestLapMs: this.local.bestLapMs,
      playerWrongWay: Boolean(this.local.wrongWay),
      localFinished: Boolean(this.local.finished),
      countdown: this.getCountdownDisplay(serverNow),
      standings,
      playerRacer: playerEntry,
    };
  }
}
