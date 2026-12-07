/**
 * Physically coupled 6-speed sequential GT3 drivetrain, engine torque curve,
 * launch clutch slip, sequential shift-cut/blip solver, and stateless fallback helper.
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

const TORQUE_CURVES = Object.freeze({
  // [normRpm, torqueFactor] breakpoints for each GT3 engine architecture
  'i6-turbo': [
    [0.0, 0.56],
    [0.22, 0.78],
    [0.45, 0.96],
    [0.72, 1.0],
    [0.92, 0.93],
    [0.99, 0.80],
    [1.02, 0.20],
  ],
  'v6-tt': [
    [0.0, 0.58],
    [0.24, 0.82],
    [0.48, 0.99],
    [0.76, 1.0],
    [0.94, 0.92],
    [0.99, 0.82],
    [1.02, 0.22],
  ],
  'v10-na': [
    [0.0, 0.52],
    [0.28, 0.69],
    [0.55, 0.84],
    [0.78, 0.96],
    [0.90, 1.0],
    [0.98, 0.94],
    [1.02, 0.25],
  ],
  'v8-na': [
    [0.0, 0.66],
    [0.22, 0.86],
    [0.46, 0.98],
    [0.68, 1.0],
    [0.90, 0.90],
    [0.98, 0.78],
    [1.02, 0.20],
  ],
  'v8-tt': [
    [0.0, 0.68],
    [0.20, 0.88],
    [0.42, 1.0],
    [0.70, 0.98],
    [0.90, 0.86],
    [0.98, 0.74],
    [1.02, 0.18],
  ],
  'v8-american': [
    [0.0, 0.68],
    [0.24, 0.89],
    [0.52, 1.0],
    [0.78, 0.94],
    [0.93, 0.84],
    [0.99, 0.75],
    [1.02, 0.20],
  ],
});

/**
 * Evaluates normalized engine torque multiplier (0..1) from normalized RPM (idle=0 .. redline=1).
 */
export function evaluateEngineTorqueCurve(normRpm, torqueProfile = 'i6-turbo') {
  const pts = TORQUE_CURVES[torqueProfile] || TORQUE_CURVES['i6-turbo'];
  const x = clamp(normRpm, 0, 1.05);
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i += 1) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const t = (x - x0) / Math.max(1e-5, x1 - x0);
      return y0 + (y1 - y0) * t;
    }
  }
  return 0.15;
}

export function getDrivenWheelCircumference(spec) {
  const r = spec?.rearWheelRadius || spec?.wheelRadius || 0.36;
  return 2 * Math.PI * Math.max(0.2, r);
}

export function wheelSpeedToEngineRpm(forwardSpeedMs, gear, spec) {
  const gIdx = Math.max(1, Math.min(6, Number(gear) || 1));
  const ratio = spec?.gearRatios?.[gIdx] || 1.5;
  const finalDrive = spec?.finalDrive || 4.7;
  const circ = getDrivenWheelCircumference(spec);
  const wheelRpm = (Math.max(0, forwardSpeedMs) / circ) * 60;
  return wheelRpm * ratio * finalDrive;
}

export function createDrivetrainState(spec) {
  const idleRpm = spec?.audioProfile?.idleRpm || 950;
  return {
    gear: 1,
    rpm: idleRpm,
    shiftTimer: 0,
    shiftType: null, // 'up' | 'down' | null
    blipRpm: 0,
    limiterPhase: 0,
    shiftCooldown: 0,
  };
}

/**
 * Advances sequential GT3 gearbox & engine RPM state from vehicle speed, slip & driver input.
 */
export function stepDrivetrain(
  state,
  {
    dt = 1 / 60,
    forwardSpeedMs = 0,
    throttle = 0, // -1..+1
    boosting = false,
    wheelSlipRatio = 0,
    spec,
  }
) {
  const idleRpm = spec?.audioProfile?.idleRpm || 950;
  const redlineRpm = spec?.redlineRpm || 8400;
  const shiftUpRpm = spec?.shiftUpRpm || Math.round(redlineRpm * 0.95);
  const shiftDownRpm = spec?.shiftDownRpm || Math.round(redlineRpm * 0.60);

  const safeDt = Math.max(0.004, Math.min(0.06, dt));
  if (state.shiftTimer > 0) state.shiftTimer = Math.max(0, state.shiftTimer - safeDt);
  if (state.shiftCooldown > 0) state.shiftCooldown = Math.max(0, state.shiftCooldown - safeDt);
  if (state.blipRpm > 0) state.blipRpm = Math.max(0, state.blipRpm - 3600 * safeDt);

  const absSpeed = Math.abs(forwardSpeedMs);
  const posThrottle = Math.max(0, throttle);
  let shiftEvent = null;

  // Engage Reverse below -0.9m/s or when holding brake/reverse at nearly stopped
  if (forwardSpeedMs < -0.9 || (forwardSpeedMs < 0.8 && throttle < -0.15 && absSpeed < 1.2 && state.gear === 'R')) {
    state.gear = 'R';
    state.shiftTimer = 0;
    const targetRevRpm = clamp(idleRpm + absSpeed * 265 + Math.abs(throttle) * 420, idleRpm, redlineRpm * 0.85);
    state.rpm += (targetRevRpm - state.rpm) * (1 - Math.exp(-12 * safeDt));
    return {
      gear: 'R',
      rpm: Math.round(state.rpm),
      torqueFactor: 0.92,
      driveCut: 1.0,
      shiftEvent: null,
      atLimiter: false,
      engineBrakeFactor: 0.1,
    };
  }

  if (state.gear === 'R' || typeof state.gear !== 'number') {
    state.gear = 1;
  }

  // Mechanical engine RPM tied strictly to wheel speed, gear ratio, final drive & tire slip flare
  const mechRpm = wheelSpeedToEngineRpm(Math.max(0, forwardSpeedMs), state.gear, spec);
  const slipFlare = clamp(wheelSlipRatio * 0.25 * posThrottle, 0, 0.14) * redlineRpm;

  // Launch clutch slip below 9.5 m/s in Gear 1 allows natural GT3 clutch launch flare
  let effectiveTargetRpm = mechRpm + slipFlare;
  if (state.gear === 1 && forwardSpeedMs < 9.5) {
    const lockFrac = clamp((forwardSpeedMs - 1.0) / 8.5, 0, 1);
    const clutchFlare = idleRpm + posThrottle * (2900 + (boosting ? 650 : 0) + lockFrac * 900);
    effectiveTargetRpm = clutchFlare * (1 - lockFrac * 0.72) + Math.max(mechRpm, clutchFlare) * (lockFrac * 0.72);
  }
  effectiveTargetRpm = Math.max(idleRpm, effectiveTargetRpm + state.blipRpm);

  // Smooth engine inertia response (faster flare on upshift/blip, snappy coupling)
  const inertiaRate = effectiveTargetRpm > state.rpm ? 18 : 13;
  state.rpm += (effectiveTargetRpm - state.rpm) * (1 - Math.exp(-inertiaRate * safeDt));

  // Sequential gearbox shifting with hysteresis & over-rev downshift protection
  const inShiftWindow = state.shiftTimer > 0 || state.shiftCooldown > 0;
  if (!inShiftWindow) {
    if (
      state.gear < 6 &&
      state.rpm >= shiftUpRpm &&
      posThrottle > 0.15 &&
      forwardSpeedMs > 12
    ) {
      state.gear += 1;
      state.shiftTimer = 0.095;
      state.shiftCooldown = 0.24;
      state.shiftType = 'up';
      shiftEvent = 'up';
    } else if (state.gear > 1) {
      const lowerMechRpm = wheelSpeedToEngineRpm(Math.max(0, forwardSpeedMs), state.gear - 1, spec);
      const underDownThresh = state.rpm < shiftDownRpm || (throttle < -0.25 && state.rpm < shiftDownRpm * 1.12);
      const safeForEngine = lowerMechRpm < redlineRpm * 0.94;
      if (underDownThresh && safeForEngine && forwardSpeedMs > 3.5) {
        state.gear -= 1;
        state.shiftTimer = 0.08;
        state.shiftCooldown = 0.20;
        state.shiftType = 'down';
        state.blipRpm = 520;
        shiftEvent = 'down';
      }
    }
  }

  // Soft rev-limiter bounce at top of current gear (>= 98.5% redline)
  let atLimiter = false;
  if (state.rpm >= redlineRpm * 0.985) {
    atLimiter = true;
    state.limiterPhase += safeDt * 42;
    const bounceDrop = 140 + Math.sin(state.limiterPhase) * 95;
    state.rpm = Math.min(redlineRpm, Math.max(redlineRpm * 0.96, state.rpm - bounceDrop));
  }

  const clampedRpm = clamp(state.rpm, idleRpm, redlineRpm);
  const normRpm = clamp((clampedRpm - idleRpm) / Math.max(1000, redlineRpm - idleRpm), 0, 1.05);
  const torqueFactor = evaluateEngineTorqueCurve(normRpm, spec?.torqueProfile) * (boosting ? 1.14 : 1.0);

  // Brief ignition-cut torque reduction during sequential upshift (~95ms) prevents speed teleport spikes
  const driveCut =
    state.shiftTimer > 0 && state.shiftType === 'up'
      ? 0.18
      : atLimiter
        ? 0.22
        : 1.0;

  const gearRatio = spec?.gearRatios?.[state.gear] || 1.2;
  const engineBrakeFactor = posThrottle < 0.08 && forwardSpeedMs > 3.0
    ? (spec?.engineBrakeCoeff || 1.0) * (0.28 + normRpm * 0.85) * (gearRatio / 1.4)
    : 0;

  return {
    gear: state.gear,
    rpm: Math.round(clampedRpm),
    normRpm,
    torqueFactor,
    driveCut,
    shiftEvent,
    atLimiter,
    engineBrakeFactor,
  };
}

/**
 * Pure stateless drivetrain lookup built directly from spec.gearRatios, finalDrive & wheelRadius
 * (used by unit tests & remote HUD fallback where stateful frame history isn't tracked).
 */
export function computeGearAndRpm(speedMs, spec, isBoosting = false) {
  const idleRpm = spec?.audioProfile?.idleRpm || 950;
  const redlineRpm = spec?.redlineRpm || 8400;
  const shiftUpRpm = spec?.shiftUpRpm || Math.round(redlineRpm * 0.95);
  const absSpeed = Math.abs(speedMs);

  if (speedMs < -1.2) {
    return {
      gear: 'R',
      rpm: Math.min(redlineRpm, Math.round(idleRpm + 350 + absSpeed * 250)),
    };
  }
  if (absSpeed < 1.0) {
    return { gear: 1, rpm: idleRpm };
  }

  let chosenGear = 6;
  for (let g = 1; g <= 6; g += 1) {
    const r = wheelSpeedToEngineRpm(absSpeed, g, spec);
    if (r <= shiftUpRpm) {
      chosenGear = g;
      break;
    }
  }

  let rpm = wheelSpeedToEngineRpm(absSpeed, chosenGear, spec);
  if (chosenGear === 1 && absSpeed < 8.5) {
    const t = clamp(absSpeed / 8.5, 0, 1);
    rpm = Math.max(rpm, idleRpm + 1400 + t * 2400);
  }
  if (isBoosting) rpm += 240;

  return {
    gear: chosenGear,
    rpm: Math.min(redlineRpm, Math.max(idleRpm, Math.round(rpm))),
  };
}
