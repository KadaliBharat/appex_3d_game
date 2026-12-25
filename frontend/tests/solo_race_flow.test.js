import test from 'node:test';
import assert from 'node:assert/strict';
import { AIRacerController, solveAIControls } from '../src/ai/aiDriver.js';
import { RACE_STATES, RaceManager } from '../src/race/raceManager.js';

function createMockCircuit() {
  const n = 60;
  const samples = Array.from({ length: n }, (_, i) => {
    const z = i * 10;
    return {
      index: i,
      point: { x: 0, y: 0, z },
      right: { x: 1, y: 0, z: 0 },
      bankedRight: { x: 1, y: 0, z: 0 },
      flatTangent: { x: 0, y: 0, z: 1 },
      curvature: 0,
      signedCurvature: 0,
    };
  });
  let lights = 0;
  return {
    samples,
    totalLength: n * 10,
    roadHalfWidth: 8,
    finishSampleIdx: 0,
    checkpoints: [0, 1, 2, 3, 4, 5],
    getNearestSample(x, z) {
      const idx = ((Math.round(z / 10) % n) + n) % n;
      return { index: idx, sample: samples[idx] };
    },
    setStartLights(cnt) {
      lights = cnt;
    },
    getLights() {
      return lights;
    },
  };
}

function createMockVehicle({ x = 0, y = 0, z = 0, q = { x: 0, y: 0, z: 0, w: 1 }, speedMs = 0 } = {}) {
  let pos = { x, y, z };
  let rot = { ...q };
  let controls = { throttle: 0, steer: 0, handbrake: false, nitro: false };
  let resetCount = 0;
  return {
    spec: { maxSpeedMs: 70 },
    speedMs,
    actualSpeedMs: speedMs,
    offTrack: false,
    collisionImpact: 0,
    chassisBody: {
      translation: () => pos,
      rotation: () => rot,
    },
    setControls(c) {
      controls = { ...c };
    },
    getControls() {
      return controls;
    },
    getResetCount() {
      return resetCount;
    },
    resetToPose(pose) {
      pos = { x: pose.x, y: pose.y, z: pose.z };
      const half = (pose.yaw || 0) * 0.5;
      rot = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
      this.speedMs = 0;
      this.actualSpeedMs = 0;
      this.collisionImpact = 0;
      resetCount += 1;
    },
  };
}

test('Solo RaceManager: starting lights, pause/resume, frozen finish results, and clean restart reset', () => {
  const circuit = createMockCircuit();
  const rm = new RaceManager(circuit, { totalLaps: 2 });
  const playerVeh = createMockVehicle({ z: 0 });
  const aiVeh = createMockVehicle({ z: 0 });
  rm.setupGrid([
    { id: 'player', name: 'PLAYER', isPlayer: true, carSpec: { name: 'BMW' }, vehicle: playerVeh },
    { id: 'ai-1', name: 'AI 1', isPlayer: false, carSpec: { name: 'AMG' }, vehicle: aiVeh },
  ]);

  rm.startCountdown(2);
  assert.equal(rm.state, RACE_STATES.COUNTDOWN);
  assert.equal(rm.lightsLit, 1);

  rm.update(0.6);
  rm.pause();
  assert.equal(rm.state, RACE_STATES.PAUSED);
  const pausedTimer = rm.countdownTimer;
  rm.update(1.0);
  assert.equal(rm.countdownTimer, pausedTimer);
  rm.resume();
  assert.equal(rm.state, RACE_STATES.COUNTDOWN);

  rm.update(1.0);
  rm.update(1.0);
  rm.update(1.0);
  assert.equal(rm.state, RACE_STATES.RACING);
  assert.equal(rm.lightsLit, 0);
  assert.equal(circuit.getLights(), 0);

  // Advance player through 2 full laps sequentially; keep AI behind on Lap 1
  for (let lap = 1; lap <= 2; lap += 1) {
    for (let s = 1; s <= 6; s += 1) {
      const idx = s === 6 ? 0 : s * 10;
      playerVeh.resetToPose({ x: 0, y: 0, z: idx * 10, yaw: 0 });
      aiVeh.resetToPose({ x: 0, y: 0, z: 120, yaw: 0 });
      rm.update(2.0);
    }
  }

  assert.equal(rm.state, RACE_STATES.FINISHED);
  const frozenStandings = rm.getStandings().map((r) => ({ id: r.id, rank: r.rank, finishTimeMs: r.finishTimeMs }));
  assert.equal(frozenStandings[0].id, 'player');
  assert.equal(frozenStandings[0].rank, 1);
  assert.ok(frozenStandings[1].finishTimeMs > frozenStandings[0].finishTimeMs);

  // Subsequent updates while FINISHED must not mutate frozen results
  aiVeh.resetToPose({ x: 0, y: 0, z: 0, yaw: 0 });
  rm.update(5.0);
  const afterStandings = rm.getStandings().map((r) => ({ id: r.id, rank: r.rank, finishTimeMs: r.finishTimeMs }));
  assert.deepEqual(afterStandings, frozenStandings);

  // Restart clears all progress, timers, finish flags, and checkpoints
  rm.startCountdown(3);
  assert.equal(rm.state, RACE_STATES.COUNTDOWN);
  assert.equal(rm.totalLaps, 3);
  assert.equal(rm.raceElapsedMs, 0);
  const snap = rm.getSnapshot();
  assert.equal(snap.playerLap, 1);
  assert.equal(snap.playerCheckpoint, 0);
  assert.equal(snap.playerBestLapMs, null);
  assert.equal(snap.standings.every((r) => !r.finished && r.finishTimeMs === null), true);
});

test('AI overtaking respects trafficThrottleCap and recovers cleanly from flipped/wrong-way crashes', () => {
  const brakeCtrl = solveAIControls({
    posX: 0,
    posZ: 0,
    fwdX: 0,
    fwdZ: 1,
    speedMs: 25,
    targetX: 0,
    targetZ: 20,
    maxCornerCurvature: 0,
    maxSpeedMs: 70,
    trafficThrottleCap: -0.35,
  });
  assert.ok(brakeCtrl.throttle < 0);
  assert.equal(brakeCtrl.nitro, false);

  const circuit = createMockCircuit();
  const aiVeh = createMockVehicle({ x: 2, y: 0, z: 100, speedMs: 12, q: { x: 0, y: 1, z: 0, w: 0 } }); // facing backward
  const blocker = createMockVehicle({ x: 2, y: 0, z: 108, speedMs: 10 });
  const ctrl = new AIRacerController(aiVeh, circuit, 0);
  const resetsBefore = aiVeh.getResetCount();

  // Sustained wrong-way triggers clean upright forward reset
  ctrl.update(1.0, [aiVeh, blocker], true, { playerProgress: 0.5, aiProgress: 0.5 });
  ctrl.update(0.8, [aiVeh, blocker], true, { playerProgress: 0.5, aiProgress: 0.5 });
  assert.equal(aiVeh.getResetCount(), resetsBefore + 1);
  assert.equal(ctrl.wrongWayTimer, 0);
  assert.equal(ctrl.stuckTimer, 0);
  assert.equal(ctrl.stuckAttempts, 0);

  // Explicit reset() clears all AI timers & lane offset
  ctrl.stuckTimer = 1.5;
  ctrl.wrongWayTimer = 1.2;
  ctrl.reverseTimer = 0.7;
  ctrl.dynamicLaneOffset = 4.2;
  ctrl.reset({ x: 0, y: 0, z: 0, yaw: 0 });
  assert.equal(ctrl.stuckTimer, 0);
  assert.equal(ctrl.wrongWayTimer, 0);
  assert.equal(ctrl.reverseTimer, 0);
  assert.equal(ctrl.dynamicLaneOffset, ctrl.baseLaneOffset);
});
