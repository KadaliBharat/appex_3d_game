/**
 * Pure, framework-free solver functions for buffer-driven multi-layer racing audio:
 * - RPM & load layer equal-power crossfade weights (no main engine oscillators)
 * - Telemetry-driven gearshift / overrun / backfire trigger rules
 * - Road, tyre slip, braking, kerb rumble, gravel & tunnel mix calculations
 * - AI spatial distance attenuation, stereo panning, and Doppler pitch shift
 */

export const SPEED_OF_SOUND_MS = 343;

export const LAYER_CENTERS = Object.freeze({
  idle: 0.05,
  low: 0.24,
  mid: 0.49,
  high: 0.73,
  redline: 0.94,
});

export const LAYER_WIDTHS = Object.freeze({
  idle: 0.16,
  low: 0.19,
  mid: 0.20,
  high: 0.19,
  redline: 0.19,
});

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function hannWeight(normRpm, center, halfWidth) {
  const dist = Math.abs(normRpm - center);
  if (dist >= halfWidth) return 0;
  // Equal-power half-cosine curve ensures constant perceived loudness across crossovers
  return Math.cos((dist / halfWidth) * (Math.PI * 0.5));
}

export function computeCharacterEqParams(eqPreset = {}) {
  return {
    lowFreq: clamp(Number(eqPreset.lowFreq ?? 145), 75, 280),
    lowDb: clamp(Number(eqPreset.lowDb ?? 0.6), -3, 3),
    midFreq: clamp(Number(eqPreset.midHz ?? 1150), 380, 3200),
    midDb: clamp(Number(eqPreset.midDb ?? 1.2), -2.5, 2.8),
    midQ: clamp(Number(eqPreset.midQ ?? 0.95), 0.5, 2.0),
    airFreq: clamp(Number(eqPreset.airHz ?? 3400), 2200, 6500),
    airDb: clamp(Number(eqPreset.airDb ?? 0.6), -3, 2.2),
  };
}

/**
 * Computes smooth crossfade gains & bounded playback rates for the multi-layer engine stem bank.
 */
export function computeEngineLayerState({
  rpm = 950,
  idleRpm = 950,
  maxRpm = 8400,
  throttle = 0,
  speedMs = 0,
  braking = false,
  boosting = false,
  longAccel = 0,
  layerRefRpms = null,
  atLimiter = false,
  isShifting = false,
  limiterPulse = 1,
  eqPreset = null,
}) {
  const safeMax = Math.max(3000, maxRpm);
  const safeIdle = Math.max(650, Math.min(idleRpm, safeMax * 0.25));
  const normRpm = clamp((rpm - safeIdle) / Math.max(1000, safeMax - safeIdle), 0, 1.05);
  const clampedNorm = clamp(normRpm, 0, 1);

  const absSpeed = Math.abs(speedMs);
  const posThrottle = clamp(throttle, 0, 1);

  const idleRaw = clamp(1 - clampedNorm / 0.22, 0, 1);
  const stationaryBoost = absSpeed < 1.5 && posThrottle < 0.08 ? 0.88 : 0.82;
  const idleRawGain = Math.sqrt(idleRaw) * stationaryBoost;

  const lowRaw = hannWeight(clampedNorm, LAYER_CENTERS.low, LAYER_WIDTHS.low);
  const midRaw = hannWeight(clampedNorm, LAYER_CENTERS.mid, LAYER_WIDTHS.mid);
  const highRaw = hannWeight(clampedNorm, LAYER_CENTERS.high, LAYER_WIDTHS.high);
  const redRaw = clampedNorm >= 0.73
    ? clamp((clampedNorm - 0.73) / 0.23, 0, 1) ** 0.75
    : 0;

  // Constant-power normalization across continuous RPM bands prevents volume stacking/distortion in crossovers
  const bandEnergy = Math.hypot(idleRawGain, lowRaw, midRaw, highRaw, redRaw);
  const normScale = bandEnergy > 1.0 ? 1.0 / bandEnergy : 1.0;

  // Throttle load & engine braking character crossfade
  const isCoasting = absSpeed > 4.5 && posThrottle < 0.10;
  const decelFactor = isCoasting
    ? clamp((clampedNorm - 0.10) * 1.45, 0, 1) * (braking ? 1.0 : 0.82)
    : 0;

  const accelLoadFactor = clamp(
    posThrottle * (0.35 + 0.55 * clamp(clampedNorm + 0.12, 0, 1)) +
      (boosting ? 0.18 : 0) +
      clamp(longAccel / 22, 0, 0.10),
    0,
    0.92
  );

  // Clean headroom: smooth drive curve (no off-idle dip) and strongly crossfade out throttle body during engine braking
  const driveMult = 0.72 + 0.24 * posThrottle + (boosting ? 0.06 : 0) - decelFactor * 0.86;
  const masterPresence = clamp(driveMult, 0.04, 0.98);

  const refs = layerRefRpms || {
    idle: safeIdle + 150,
    low: safeIdle + (safeMax - safeIdle) * 0.25,
    mid: safeIdle + (safeMax - safeIdle) * 0.50,
    high: safeIdle + (safeMax - safeIdle) * 0.74,
    redline: safeIdle + (safeMax - safeIdle) * 0.93,
    accel_load: safeIdle + (safeMax - safeIdle) * 0.60,
    decel: safeIdle + (safeMax - safeIdle) * 0.48,
  };

  const rate = (ref, minR = 0.80, maxR = 1.24) => clamp(rpm / Math.max(500, ref), minR, maxR);
  // Throttle-reactive induction aperture + sequential ignition-cut / soft rev-limiter pulse
  const limiterDuck = atLimiter ? 0.74 + 0.26 * clamp(limiterPulse, 0, 1) : 1;
  const shiftCutDuck = isShifting ? 0.68 : 1;
  const loadEnvelope = limiterDuck * shiftCutDuck;

  const eq = computeCharacterEqParams(eqPreset || {});
  const inductionCutoffHz = Math.round(
    clamp(
      2600 + posThrottle * 6800 + clampedNorm * 1800 + (boosting ? 900 : 0) + (atLimiter ? 350 : 0),
      2200,
      11200
    )
  );
  const exhaustBarkDb = Number(
    clamp(
      eq.midDb * 0.50 +
        posThrottle * 1.65 +
        clampedNorm * 0.65 +
        (boosting ? 0.55 : 0) -
        decelFactor * 1.1,
      -2.0,
      3.6
    ).toFixed(2)
  );

  return {
    normRpm: clampedNorm,
    inductionCutoffHz,
    exhaustBarkDb,
    eq,
    gains: {
      idle: clamp(idleRawGain * normScale * (1 - decelFactor * 0.72), 0, 0.95),
      low: clamp(lowRaw * normScale * masterPresence * loadEnvelope, 0, 0.95),
      mid: clamp(midRaw * normScale * masterPresence * loadEnvelope, 0, 0.95),
      high: clamp(highRaw * normScale * (0.68 + 0.28 * posThrottle + (boosting ? 0.08 : 0)) * (1 - decelFactor * 0.92) * loadEnvelope, 0, 0.95),
      redline: clamp(redRaw * normScale * (0.72 + 0.26 * posThrottle + (boosting ? 0.08 : 0)) * (1 - decelFactor * 0.92) * limiterDuck, 0, 0.98),
      accel_load: clamp(accelLoadFactor * hannWeight(Math.max(0.28, clampedNorm), 0.62, 0.56) * 0.42 * loadEnvelope, 0, 0.46),
      decel: clamp(decelFactor * 0.54 * clamp((clampedNorm - 0.30) / 0.22, 0, 1), 0, 0.58),
    },
    rates: {
      idle: rate(refs.idle, 0.85, 1.24),
      low: rate(refs.low, 0.80, 1.23),
      mid: rate(refs.mid, 0.80, 1.22),
      high: rate(refs.high, 0.82, 1.20),
      redline: rate(refs.redline, 0.84, 1.18),
      accel_load: rate(refs.accel_load, 0.80, 1.24),
      decel: rate(refs.decel, 0.80, 1.22),
      overrun: rate(refs.overrun || (refs.decel * 0.78), 0.78, 1.22),
    },
  };
}

/**
 * Computes recorded road surface, tire slip, kerb rumble, gravel, brake, and tunnel mix gains.
 */
export function computeSurfaceAndRoadState({
  speedMs = 0,
  slipRatio = 0,
  handbrake = false,
  drifting = false,
  braking = false,
  offTrack = false,
  surfaceType = 'asphalt',
  inTunnel = false,
}) {
  const absSpeed = Math.abs(speedMs);
  const speedNorm = clamp(absSpeed / 70, 0, 1);

  const isGravel = surfaceType === 'gravel';
  const isGrass = surfaceType === 'grass' || (offTrack && !isGravel);
  const isKerb = surfaceType === 'kerb';

  const rollingGain = absSpeed > 1.8 && !isGravel
    ? clamp(speedNorm * 0.42 + (isGrass ? 0.08 : 0), 0, 0.48)
    : 0;

  const effectiveSlip = clamp(
    slipRatio + (handbrake && absSpeed > 5 ? 0.55 : 0) + (drifting ? 0.35 : 0),
    0,
    2.0
  );
  const screechGain = absSpeed > 3.5 && !isGravel && !isGrass
    ? clamp((effectiveSlip - 0.24) * 0.52, 0, 0.55)
    : 0;

  const kerbGain = isKerb && absSpeed > 2.0
    ? clamp(speedNorm * 0.68 + 0.14, 0, 0.78)
    : 0;

  const gravelGain = (isGravel || isGrass) && absSpeed > 1.5
    ? clamp((isGravel ? 0.75 : 0.44) * Math.sqrt(speedNorm) + clamp(effectiveSlip * 0.2, 0, 0.2), 0, 0.82)
    : 0;

  const brakeGain = braking && absSpeed > 4.5
    ? clamp(speedNorm * 0.44 + 0.08, 0, 0.50)
    : 0;

  return {
    rollingGain,
    rollingRate: clamp(0.75 + speedNorm * 0.58, 0.75, 1.38),
    screechGain,
    screechRate: clamp(0.86 + clamp(effectiveSlip, 0, 1.5) * 0.22 + speedNorm * 0.14, 0.85, 1.32),
    kerbGain,
    kerbRate: clamp(0.72 + speedNorm * 0.85, 0.72, 1.65),
    gravelGain,
    gravelRate: clamp(0.76 + speedNorm * 0.54, 0.76, 1.35),
    brakeGain,
    brakeRate: clamp(0.85 + speedNorm * 0.32, 0.85, 1.22),
    tunnelTarget: inTunnel ? clamp(0.48 + speedNorm * 0.42, 0.48, 0.92) : 0,
  };
}

/**
 * Spatial attenuation, stereo panorama, and smooth Doppler shift for AI opponent vehicles.
 */
export function computeSpatialAiParams({
  listenerPos,
  listenerRight,
  listenerVel = { x: 0, y: 0, z: 0 },
  sourcePos,
  sourceVel = { x: 0, y: 0, z: 0 },
  maxDistance = 115,
  refDistance = 8.5,
  playerPriorityScale = 0.26,
}) {
  const dx = sourcePos.x - listenerPos.x;
  const dy = sourcePos.y - listenerPos.y;
  const dz = sourcePos.z - listenerPos.z;
  const dist = Math.hypot(dx, dy, dz);

  if (dist >= maxDistance) {
    return { audible: false, gain: 0, pan: 0, doppler: 1, distance: dist, airCutoffHz: 1300 };
  }

  const invDist = dist > 0.001 ? 1 / dist : 0;
  const ux = dx * invDist;
  const uy = dy * invDist;
  const uz = dz * invDist;

  // Rolloff fades smoothly to zero near maxDistance without sharp cutoff clicks
  const rawAtten = refDistance / Math.max(refDistance, dist);
  const edgeFade = clamp(1 - Math.max(0, dist - maxDistance * 0.65) / (maxDistance * 0.35), 0, 1);
  const gain = clamp(Math.pow(rawAtten, 1.15) * edgeFade * playerPriorityScale, 0, playerPriorityScale);

  const rightDot = listenerRight
    ? ux * listenerRight.x + uz * listenerRight.z
    : 0;
  const pan = clamp(rightDot, -0.92, 0.92);

  // Relative radial velocity (positive when closing distance toward listener)
  const vLRadial = listenerVel.x * ux + listenerVel.y * uy + listenerVel.z * uz;
  const vSRadial = sourceVel.x * ux + sourceVel.y * uy + sourceVel.z * uz;
  const closingRate = clamp(vLRadial - vSRadial, -45, 45);
  const doppler = clamp((SPEED_OF_SOUND_MS + closingRate) / SPEED_OF_SOUND_MS, 0.88, 1.14);
  const airCutoffHz = Math.round(clamp(10600 - dist * 88, 1300, 10600));

  return {
    audible: gain > 0.006,
    gain,
    pan,
    doppler,
    distance: dist,
    airCutoffHz,
  };
}

export function computeRemoteVoiceMixScale(audibleCount = 1) {
  const n = Math.max(1, audibleCount);
  return clamp(1 / Math.sqrt(n), 0.42, 1.0);
}
