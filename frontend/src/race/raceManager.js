/**
 * Authoritative motorsport race rules engine:
 * - 3-second F1/GT starting lights countdown (5 red pods -> Lights Out!)
 * - Sequential ordered checkpoint validation (anti-shortcut)
 * - Real continuous spline track progress & live 1st..6th classification
 * - Lap times, best lap tracking, wrong-way warning, pause & race finish results
 */

export const RACE_STATES = Object.freeze({
  MENU: 'menu',
  COUNTDOWN: 'countdown',
  RACING: 'racing',
  PAUSED: 'paused',
  FINISHED: 'finished',
});

/**
 * Pure checkpoint & lap advancement transition function (testable directly in Node).
 */
export function evaluateCheckpointStep({
  sampleIndex,
  finishSampleIdx,
  sampleCount,
  checkpointCount,
  currentNextCp,
  currentLap,
  totalLaps,
}) {
  const relIdx = (sampleIndex - finishSampleIdx + sampleCount) % sampleCount;
  const sector = Math.floor((relIdx / sampleCount) * checkpointCount);

  let nextCp = currentNextCp;
  let lap = currentLap;
  let completedLap = false;
  let finishedRace = false;

  if (nextCp > 0 && nextCp < checkpointCount && sector === nextCp) {
    nextCp += 1;
  } else if (nextCp === checkpointCount && (sector === 0 || relIdx < Math.floor(sampleCount / (checkpointCount * 2)))) {
    // Passed all ordered sectors around track & crossed Start/Finish cleanly!
    completedLap = true;
    nextCp = 1;
    if (lap >= totalLaps) {
      finishedRace = true;
    } else {
      lap += 1;
    }
  }

  return { sector, nextCp, lap, completedLap, finishedRace };
}

export class RaceManager {
  constructor(circuit, { totalLaps = 3 } = {}) {
    this.circuit = circuit;
    this.totalLaps = totalLaps;
    this.state = RACE_STATES.MENU;
    this.countdownTimer = 0;
    this.lightsLit = 0;
    this.raceElapsedMs = 0;
    this.racers = [];
  }

  setupGrid(racerConfigs) {
    // racerConfigs: [{ id, name, isPlayer, paintHex, carSpec, vehicle, mesh, slot }]
    this.racers = racerConfigs.map((cfg, idx) => ({
      ...cfg,
      paintHex: cfg.paintHex ?? cfg.carSpec?.defaultColor ?? 0xe11d48,
      gridIndex: idx,
      rank: idx + 1,
      lap: 1,
      nextCheckpoint: 1,
      lastSampleIndex: this.circuit.finishSampleIdx,
      trackProgress: 0,
      totalProgress: -0.02 * (idx + 1), // Start order behind finish line before Lap 1
      lapStartMs: 0,
      lastLapMs: null,
      bestLapMs: null,
      finishTimeMs: null,
      finished: false,
      wrongWay: false,
    }));
    this.raceElapsedMs = 0;
    this.lightsLit = 0;
    this.circuit.setStartLights(0);
  }

  startCountdown(totalLaps = this.totalLaps) {
    this.totalLaps = totalLaps;
    this.state = RACE_STATES.COUNTDOWN;
    this._pausedFromState = null;
    this._resultsFrozen = false;
    this.countdownTimer = 3.2;
    this.raceElapsedMs = 0;
    this.lightsLit = 1;
    this.circuit.setStartLights(1);

    this.racers.forEach((r, idx) => {
      r.lap = 1;
      r.nextCheckpoint = 1;
      r.lastSampleIndex = this.circuit.finishSampleIdx;
      r.trackProgress = 0;
      r.totalProgress = -0.015 * (idx + 1);
      r.lapStartMs = 0;
      r.lastLapMs = null;
      r.bestLapMs = null;
      r.finishTimeMs = null;
      r.finished = false;
      r.wrongWay = false;
      r.rank = idx + 1;
    });
  }

  pause() {
    if (this.state === RACE_STATES.RACING || this.state === RACE_STATES.COUNTDOWN) {
      this._pausedFromState = this.state;
      this.state = RACE_STATES.PAUSED;
    }
  }

  resume() {
    if (this.state === RACE_STATES.PAUSED) {
      this.state = this._pausedFromState === RACE_STATES.COUNTDOWN ? RACE_STATES.COUNTDOWN : RACE_STATES.RACING;
      this._pausedFromState = null;
    }
  }

  getCountdownDisplay() {
    if (this.state !== RACE_STATES.COUNTDOWN) return null;
    if (this.countdownTimer > 2.2) return { text: '3', sub: 'ENGINES READY', lights: 2 };
    if (this.countdownTimer > 1.2) return { text: '2', sub: 'HOLD THE LINE', lights: 4 };
    if (this.countdownTimer > 0.25) return { text: '1', sub: 'SET...', lights: 5 };
    return { text: 'GO!', sub: 'LIGHTS OUT', lights: 0 };
  }

  update(dt) {
    if (this.state === RACE_STATES.COUNTDOWN) {
      this.countdownTimer -= dt;
      const disp = this.getCountdownDisplay();
      if (disp && disp.lights !== this.lightsLit) {
        this.lightsLit = disp.lights;
        this.circuit.setStartLights(this.lightsLit);
      }
      if (this.countdownTimer <= 0) {
        this.state = RACE_STATES.RACING;
        this.lightsLit = 0;
        this.circuit.setStartLights(0);
      }
      return { startedNow: this.state === RACE_STATES.RACING, lapCompletedEvent: null };
    }

    if (this.state !== RACE_STATES.RACING) {
      return { startedNow: false, lapCompletedEvent: null };
    }

    this.raceElapsedMs += dt * 1000;
    const samples = this.circuit.samples;
    const n = samples.length;
    const finishIdx = this.circuit.finishSampleIdx;
    const cpCount = this.circuit.checkpoints.length;

    let lapCompletedEvent = null;

    for (const racer of this.racers) {
      const t = racer.vehicle.chassisBody.translation();
      const nearest = this.circuit.getNearestSample(t.x, t.z, racer.lastSampleIndex);
      racer.lastSampleIndex = nearest.index;

      // Wrong-way check (car heading vs sample forward tangent)
      const q = racer.vehicle.chassisBody.rotation();
      const fwdX = 2 * (q.x * q.z + q.w * q.y);
      const fwdZ = 1 - 2 * (q.x * q.x + q.y * q.y);
      const dotFwd = fwdX * nearest.sample.flatTangent.x + fwdZ * nearest.sample.flatTangent.z;
      const spd = racer.vehicle.actualSpeedMs ?? Math.abs(racer.vehicle.speedMs);
      racer.wrongWay = dotFwd < -0.35 && spd > 2.5;

      if (!racer.finished) {
        const relSample = (nearest.index - finishIdx + n) % n;
        const progress = relSample / n;
        racer.trackProgress = progress;

        const stepRes = evaluateCheckpointStep({
          sampleIndex: nearest.index,
          finishSampleIdx: finishIdx,
          sampleCount: n,
          checkpointCount: cpCount,
          currentNextCp: racer.nextCheckpoint,
          currentLap: racer.lap,
          totalLaps: this.totalLaps,
        });

        racer.nextCheckpoint = stepRes.nextCp;

        if (stepRes.completedLap) {
          const lapDuration = this.raceElapsedMs - racer.lapStartMs;
          racer.lastLapMs = lapDuration;
          if (racer.bestLapMs === null || lapDuration < racer.bestLapMs) {
            racer.bestLapMs = lapDuration;
          }
          racer.lapStartMs = this.raceElapsedMs;

          if (racer.isPlayer) {
            lapCompletedEvent = {
              lapJustFinished: racer.lap,
              lapTimeMs: lapDuration,
              isBest: racer.bestLapMs === lapDuration,
            };
          }

          if (stepRes.finishedRace) {
            racer.finished = true;
            racer.finishTimeMs = this.raceElapsedMs;
            racer.totalProgress = this.totalLaps + 1.0 - (this.raceElapsedMs * 0.000001);
          } else {
            racer.lap = stepRes.lap;
          }
        }

        if (!racer.finished) {
          // Guard wraparound near grid line before checkpoint 1 is crossed on lap 1
          const effectiveProg = racer.nextCheckpoint <= 1 && progress > 0.8 ? progress - 1.0 : progress;
          racer.totalProgress = (racer.lap - 1) + effectiveProg;
        }
      }
    }

    // Rank racers descending by finish time (when finished) or totalProgress
    const sorted = this._sortedBuf || (this._sortedBuf = []);
    sorted.length = this.racers.length;
    for (let i = 0; i < this.racers.length; i += 1) sorted[i] = this.racers[i];
    sorted.sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTimeMs ?? 0) - (b.finishTimeMs ?? 0);
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.totalProgress - a.totalProgress;
    });
    for (let idx = 0; idx < sorted.length; idx += 1) {
      sorted[idx].rank = idx + 1;
    }

    const player = this.racers.find((r) => r.isPlayer);
    if (player && player.finished && this.state === RACE_STATES.RACING) {
      this.state = RACE_STATES.FINISHED;
      this._resultsFrozen = true;
      // Assign monotonic estimated finish times to remaining AI racers & freeze standings for Results
      let prevEst = this.raceElapsedMs + 400;
      for (const r of sorted) {
        if (!r.finished) {
          const remainingLaps = Math.max(0.02, this.totalLaps - Math.max(0, r.totalProgress));
          const avgLapMs = this.raceElapsedMs / Math.max(0.5, r.totalProgress);
          const est = Math.max(prevEst, this.raceElapsedMs + remainingLaps * avgLapMs);
          r.finishTimeMs = est;
          prevEst = est + 180;
        }
      }
    }

    return { startedNow: false, lapCompletedEvent };
  }

  getStandings() {
    const buf = this._standingsBuf || (this._standingsBuf = []);
    buf.length = this.racers.length;
    for (let i = 0; i < this.racers.length; i += 1) buf[i] = this.racers[i];
    return buf.sort((a, b) => (a.rank || 99) - (b.rank || 99));
  }

  /**
   * Authoritative single source of truth for HUD, Leaderboard, Minimap & Finish Screen.
   * Guarantees integer values before first render (never undefined / NaN).
   */
  getSnapshot() {
    const standings = this.getStandings();
    const playerRacer = standings.find((r) => r.isPlayer) || standings[0] || null;
    const totalCars = Math.max(1, standings.length || 6);
    const totalLaps = Math.max(1, Number(this.totalLaps) || 3);
    const totalCheckpoints = Math.max(1, this.circuit?.checkpoints?.length || 6);

    const playerPosition = Number.isFinite(playerRacer?.rank) ? playerRacer.rank : 1;
    const playerLap = Number.isFinite(playerRacer?.lap) ? Math.min(totalLaps, Math.max(1, playerRacer.lap)) : 1;
    const rawNextCp = Number.isFinite(playerRacer?.nextCheckpoint) ? playerRacer.nextCheckpoint : 1;
    const playerCheckpoint = Math.min(totalCheckpoints, Math.max(0, rawNextCp - 1));
    const lapElapsedMs = Math.max(0, this.raceElapsedMs - (playerRacer?.lapStartMs ?? 0));

    return {
      state: this.state,
      totalLaps,
      totalCars,
      totalCheckpoints,
      raceTimerMs: Math.max(0, this.raceElapsedMs),
      lapTimerMs: lapElapsedMs,
      playerPosition,
      playerLap,
      playerCheckpoint,
      nextCheckpointIdx: rawNextCp % totalCheckpoints,
      playerBestLapMs: playerRacer?.bestLapMs ?? null,
      playerWrongWay: Boolean(playerRacer?.wrongWay),
      countdown: this.getCountdownDisplay(),
      standings,
      playerRacer,
    };
  }
}
