import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SPORTS_CARS, AI_DRIVER_NAMES } from '../src/vehicles/carSpecs.js';
import { RACE_STATES, RaceManager, evaluateCheckpointStep } from '../src/race/raceManager.js';
import { solveAIControls } from '../src/ai/aiSolver.js';
import { computeGearAndRpm } from '../src/physics/drivetrain.js';
import { TRACK_PRESETS, buildCircuitCoreData } from '../src/tracks/circuit.js';
import { MAX_SPEEDO_KMH, computeAnalogDialState } from '../src/ui/speedometer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

test('all 7 car classes reference existing binary GLB files and complete specs', () => {
  assert.equal(SPORTS_CARS.length, 7);
  assert.equal(AI_DRIVER_NAMES.length, 5);
  for (const car of SPORTS_CARS) {
    assert.ok(car.modelUrl.startsWith('./models/') && car.modelUrl.endsWith('.glb'));
    const diskPath = path.join(publicDir, car.modelUrl.replace('./', ''));
    assert.ok(fs.existsSync(diskPath), `Missing model file: ${diskPath}`);
    assert.ok(car.massKg > 900 && car.engineForce > 2000);
  }
});

test('checkpoint logic requires ordered sector progression before counting a lap', () => {
  // Attempt to reverse across finish line on lap 1 should NOT complete lap
  const cheatRes = evaluateCheckpointStep({
    sampleIndex: 358,
    finishSampleIdx: 0,
    sampleCount: 360,
    checkpointCount: 6,
    currentNextCp: 1,
    currentLap: 1,
    totalLaps: 3,
  });
  assert.equal(cheatRes.completedLap, false);
  assert.equal(cheatRes.lap, 1);

  // Valid sequential sector sweep 1 -> 2 -> 3 -> 4 -> 5 -> finish
  let nextCp = 1;
  let lap = 1;
  for (const sampleIndex of [65, 125, 185, 245, 305]) {
    const step = evaluateCheckpointStep({
      sampleIndex,
      finishSampleIdx: 0,
      sampleCount: 360,
      checkpointCount: 6,
      currentNextCp: nextCp,
      currentLap: lap,
      totalLaps: 3,
    });
    nextCp = step.nextCp;
    assert.equal(step.completedLap, false);
  }
  assert.equal(nextCp, 6);

  const finishStep = evaluateCheckpointStep({
    sampleIndex: 2,
    finishSampleIdx: 0,
    sampleCount: 360,
    checkpointCount: 6,
    currentNextCp: nextCp,
    currentLap: lap,
    totalLaps: 3,
  });
  assert.equal(finishStep.completedLap, true);
  assert.equal(finishStep.lap, 2);
  assert.equal(finishStep.finishedRace, false);
});

test('AI solver steers toward target and brakes cleanly ahead of tight hairpins', () => {
  // Target to the left (+X when heading +Z) at high approach speed before sharp corner
  const sharpCorner = solveAIControls({
    posX: 0,
    posZ: 0,
    fwdX: 0,
    fwdZ: 1,
    speedMs: 55,
    targetX: 8,
    targetZ: 20,
    maxCornerCurvature: 0.045,
    maxSpeedMs: 74,
    aggression: 0.95,
  });
  assert.ok(sharpCorner.steer > 0.2, 'AI should steer left (+steer) toward +X target');
  assert.ok(sharpCorner.throttle < 0, 'AI should apply brakes entering sharp hairpin at 55 m/s');

  // Straight high-speed cruise triggers full throttle & nitro
  const straight = solveAIControls({
    posX: 0,
    posZ: 0,
    fwdX: 0,
    fwdZ: 1,
    speedMs: 42,
    targetX: 0,
    targetZ: 25,
    maxCornerCurvature: 0.002,
    maxSpeedMs: 74,
    aggression: 0.95,
  });
  assert.equal(straight.throttle, 1.0);
  assert.equal(straight.nitro, true);
});

test('transmission gear & RPM scale smoothly across speed bands', () => {
  const car = SPORTS_CARS[0];
  const idle = computeGearAndRpm(0, car, false);
  assert.equal(idle.gear, 1);
  assert.equal(idle.rpm, 950);

  const top = computeGearAndRpm(70, car, false);
  assert.equal(top.gear, 6);
  assert.ok(top.rpm <= car.redlineRpm && top.rpm > 6500);

  const rev = computeGearAndRpm(-8, car, false);
  assert.equal(rev.gear, 'R');
});

test('GP Circuit, Daytona, and Hyderabad ORR presets build closed splines, grid slots, and ordered checkpoints cleanly', () => {
  assert.equal(TRACK_PRESETS.length, 4);
  assert.deepEqual(
    TRACK_PRESETS.map((t) => t.id),
    ['gp-circuit', 'daytona-road-course', 'hyderabad-orr', 'hyderabad-kokapet']
  );
  for (const preset of TRACK_PRESETS) {
    const core = buildCircuitCoreData(preset.id);
    assert.equal(core.trackId, preset.id);
    assert.equal(core.gridSlots.length, 6);
    assert.equal(core.checkpoints.length, 6);
    assert.ok(core.totalLength > 700, `Track ${preset.id} length too short`);
    if (preset.id === 'daytona-road-course') {
      assert.ok(core.totalLength > 5200 && core.totalLength < 6300, `Daytona length expected ~5.73km, got ${core.totalLength.toFixed(1)}m`);
      const maxAbsBank = Math.max(...core.samples.map((s) => Math.abs(s.bankAngle)));
      assert.ok(maxAbsBank > 0.25, `Daytona oval bowls must carry steep banking (>0.25 rad), got ${maxAbsBank.toFixed(3)}`);
    }
  }
});

test('analog speedometer dial scales needle angle, digital km/h, and redline state cleanly', () => {
  const idle = computeAnalogDialState({ speedMs: 0, rpm: 950, redlineRpm: 8500, gear: 1 });
  const fast = computeAnalogDialState({ speedMs: 60, rpm: 7900, redlineRpm: 8500, gear: 5 });
  const capped = computeAnalogDialState({ speedMs: 110, rpm: 8500, redlineRpm: 8500, gear: 6 });
  const reverse = computeAnalogDialState({ speedMs: 5, rpm: 2400, redlineRpm: 8500, gear: 'R' });

  assert.equal(idle.kmh, 0);
  assert.equal(fast.kmh, 216);
  assert.ok(fast.needleAngleRad > idle.needleAngleRad);
  assert.equal(fast.nearRedline, true);
  assert.equal(capped.kmhClamped, MAX_SPEEDO_KMH);
  assert.equal(reverse.gearLabel, 'R');
});

test('RaceManager pause and resume freezes timers and preserves countdown or racing state', () => {
  const core = buildCircuitCoreData('gp-circuit');
  const rm = new RaceManager(core, { totalLaps: 3 });
  rm.setupGrid([]);
  rm.startCountdown(3);
  assert.equal(rm.state, RACE_STATES.COUNTDOWN);

  rm.update(0.5);
  const pausedCdTimer = rm.countdownTimer;
  rm.pause();
  assert.equal(rm.state, RACE_STATES.PAUSED);
  rm.update(1.0);
  assert.equal(rm.countdownTimer, pausedCdTimer);
  rm.resume();
  assert.equal(rm.state, RACE_STATES.COUNTDOWN);

  rm.state = RACE_STATES.RACING;
  rm.update(0.25);
  const elapsedBeforePause = rm.raceElapsedMs;
  rm.pause();
  assert.equal(rm.state, RACE_STATES.PAUSED);
  rm.update(2.0);
  assert.equal(rm.raceElapsedMs, elapsedBeforePause);
  rm.resume();
  assert.equal(rm.state, RACE_STATES.RACING);
});

test('RaceManager pause is idempotent on repeated background lifecycle events and ignores menu', () => {
  const core = buildCircuitCoreData('gp-circuit');
  const rm = new RaceManager(core, { totalLaps: 3 });
  rm.setupGrid([]);
  assert.equal(rm.state, RACE_STATES.MENU);
  rm.pause();
  assert.equal(rm.state, RACE_STATES.MENU, 'Garage/menu must not enter paused state');

  rm.startCountdown(3);
  rm.update(0.4);
  const frozenCd = rm.countdownTimer;
  // Simulate visibilitychange + blur + pagehide firing consecutively
  rm.pause();
  rm.pause();
  rm.pause();
  assert.equal(rm.state, RACE_STATES.PAUSED);
  assert.equal(rm._pausedFromState, RACE_STATES.COUNTDOWN);
  rm.update(3.0);
  assert.equal(rm.countdownTimer, frozenCd);
  rm.resume();
  assert.equal(rm.state, RACE_STATES.COUNTDOWN, 'Resume must restore countdown without skipping ahead');
});
