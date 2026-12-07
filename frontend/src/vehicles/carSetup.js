/**
 * Functional GT3 car setup presets & clamped parameter validation.
 * Every adjustment maps directly to Rapier3D physics, drivetrain, aero, tires, brakes & visual wing/height.
 */

export const TIRE_COMPOUNDS = Object.freeze({
  soft: {
    id: 'soft',
    label: 'SOFT SLICK',
    dryGripMult: 1.065,
    wetOffGripMult: 0.95,
    slipWindowMult: 0.94,
    rollDragMult: 1.04,
  },
  medium: {
    id: 'medium',
    label: 'MEDIUM SLICK',
    dryGripMult: 1.0,
    wetOffGripMult: 1.0,
    slipWindowMult: 1.0,
    rollDragMult: 1.0,
  },
  wet: {
    id: 'wet',
    label: 'WET / GROOVED',
    dryGripMult: 0.94,
    wetOffGripMult: 1.18,
    slipWindowMult: 1.12,
    rollDragMult: 1.05,
  },
});

export const SETUP_PRESETS = Object.freeze({
  balanced: {
    id: 'balanced',
    label: 'BALANCED',
    description: 'Neutral FIA GT3 baseline setup across fast sweeps and technical kerbs.',
    engineMap: 0,      // -1 Endurance, 0 Race, +1 Qualifying/Attack
    brakeBalance: 56,  // % Front brake torque distribution (50..64)
    suspStiffness: 0,  // -2 Soft .. +2 Stiff
    rideHeight: 0,     // -1 Low (-12mm) .. +1 High (+12mm)
    downforce: 0,      // -2 Low Drag .. +2 Max Wing
    tireCompound: 'medium',
    gearSpread: 0,     // -2 Short Accel .. +2 Tall Vmax
  },
  'high-speed': {
    id: 'high-speed',
    label: 'HIGH SPEED',
    description: 'Low-drag rear wing, lowered rake, hard slicks & tall top gear for straights.',
    engineMap: 1,
    brakeBalance: 57,
    suspStiffness: 1,
    rideHeight: -1,
    downforce: -2,
    tireCompound: 'medium',
    gearSpread: 2,
  },
  'high-downforce': {
    id: 'high-downforce',
    label: 'HIGH DOWNFORCE',
    description: 'Steep rear wing angle, soft slicks, stiffer springs & punchy short gearing.',
    engineMap: 1,
    brakeBalance: 55,
    suspStiffness: 2,
    rideHeight: -1,
    downforce: 2,
    tireCompound: 'soft',
    gearSpread: -2,
  },
  wet: {
    id: 'wet',
    label: 'WET / MIXED',
    description: 'Progressive torque map, forward brake bias, supple suspension & grooved wet tires.',
    engineMap: -1,
    brakeBalance: 59,
    suspStiffness: -2,
    rideHeight: 1,
    downforce: 1,
    tireCompound: 'wet',
    gearSpread: -1,
  },
});

export const DEFAULT_CAR_SETUP = SETUP_PRESETS.balanced;

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeCarSetup(raw = null) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CAR_SETUP };
  }
  const presetKey = typeof raw.preset === 'string' && SETUP_PRESETS[raw.preset] ? raw.preset : 'custom';
  const compound = typeof raw.tireCompound === 'string' && TIRE_COMPOUNDS[raw.tireCompound] ? raw.tireCompound : 'medium';

  const normalized = {
    preset: presetKey,
    engineMap: clampInt(raw.engineMap, -1, 1, 0),
    brakeBalance: clampInt(raw.brakeBalance, 50, 64, 56),
    suspStiffness: clampInt(raw.suspStiffness, -2, 2, 0),
    rideHeight: clampInt(raw.rideHeight, -1, 1, 0),
    downforce: clampInt(raw.downforce, -2, 2, 0),
    tireCompound: compound,
    gearSpread: clampInt(raw.gearSpread, -2, 2, 0),
  };

  // Snap preset label automatically if values match a named preset
  for (const p of Object.values(SETUP_PRESETS)) {
    if (
      normalized.engineMap === p.engineMap &&
      normalized.brakeBalance === p.brakeBalance &&
      normalized.suspStiffness === p.suspStiffness &&
      normalized.rideHeight === p.rideHeight &&
      normalized.downforce === p.downforce &&
      normalized.tireCompound === p.tireCompound &&
      normalized.gearSpread === p.gearSpread
    ) {
      normalized.preset = p.id;
      break;
    }
  }
  return normalized;
}

export function getPresetSetup(presetId) {
  const base = SETUP_PRESETS[presetId] || SETUP_PRESETS.balanced;
  return normalizeCarSetup({ ...base, preset: base.id });
}

/**
 * Resolves effective physics parameters from base car spec + player tuning setup.
 */
export function resolveCarPhysicsSpec(baseSpec, rawSetup = null) {
  const setup = normalizeCarSetup(rawSetup);
  const compound = TIRE_COMPOUNDS[setup.tireCompound] || TIRE_COMPOUNDS.medium;

  const powerMult = 1 + setup.engineMap * 0.045;
  const engineBrakeMult = 1 - setup.engineMap * 0.14;
  const throttleResponseMult = 1 + setup.engineMap * 0.12;

  const downforceScale = 1 + setup.downforce * 0.11 + (setup.rideHeight < 0 ? 0.04 : setup.rideHeight > 0 ? -0.04 : 0);
  const dragScale = 1 + setup.downforce * 0.08 + (setup.rideHeight > 0 ? 0.03 : -0.015);

  const stiffScale = 1 + setup.suspStiffness * 0.09;
  const dampScale = 1 + setup.suspStiffness * 0.07;
  const rideDeltaM = setup.rideHeight * 0.012;

  // Higher gearSpread (+1/+2) lengthens top-end gearing (smaller ratio multiplier); negative shortens gears
  const finalDriveMult = 1 - setup.gearSpread * 0.032;
  const resolvedGearRatios = (baseSpec.gearRatios || [0, 3.1, 2.2, 1.65, 1.28, 1.02, 0.82]).map((r, i) =>
    i === 0 ? 0 : Number((r * finalDriveMult).toFixed(3))
  );

  // Theoretical aero-balanced max speed reflects engine power vs drag area + gearing stretch
  const baseVmax = baseSpec.maxSpeedMs || 76;
  const setupVmax = baseVmax * (1 + setup.gearSpread * 0.024 - setup.downforce * 0.018 + setup.engineMap * 0.014);

  return {
    ...baseSpec,
    setup,
    tireCompoundData: compound,
    engineForce: (baseSpec.engineForce || 5000) * powerMult,
    enginePowerMult: (baseSpec.enginePowerMult || 1.0) * powerMult,
    engineBrakeCoeff: (baseSpec.engineBrakeCoeff || 1.0) * engineBrakeMult,
    throttleResponseMult,
    brakeBalanceFront: setup.brakeBalance / 100,
    suspensionStiffness: (baseSpec.suspensionStiffness || 43) * stiffScale,
    suspensionDamping: (baseSpec.suspensionDamping || 4.4) * dampScale,
    suspensionRest: Math.max(0.24, Math.min(0.32, (baseSpec.suspensionRest || 0.28) + rideDeltaM)),
    rideHeightOffset: rideDeltaM,
    downforceCoeff: (baseSpec.downforceCoeff || 2.6) * downforceScale,
    dragAreaCdA: (baseSpec.dragAreaCdA || 0.90) * dragScale,
    sideGrip: (baseSpec.sideGrip || 3.2) * compound.dryGripMult,
    gearRatios: resolvedGearRatios,
    maxSpeedMs: Math.max(66, Math.min(86, setupVmax)),
    wingAngleRad: setup.downforce * 0.032,
  };
}

/**
 * Computes genuine HUD ratings (0-99) directly reflecting resolved car spec + setup.
 */
export function computeEffectiveRatings(baseSpec, rawSetup = null) {
  const eff = resolveCarPhysicsSpec(baseSpec, rawSetup);
  const setup = eff.setup;
  const cmp = eff.tireCompoundData;

  const baseSpeed = Math.round(((eff.maxSpeedMs - 55) / 28) * 100);
  const accelFactor = (eff.engineForce / (eff.massKg || 1300)) * (1 - setup.gearSpread * 0.025) * cmp.dryGripMult;
  const handlingFactor = eff.sideGrip * (1 + (eff.downforceCoeff - 2.3) * 0.08) * (1 + (baseSpec.steerGain - 1.0) * 0.35);

  const topSpeedRating = Math.max(65, Math.min(99, Math.round(baseSpeed)));
  const accelRating = Math.max(65, Math.min(99, Math.round((accelFactor - 3.35) * 32 + 78)));
  const handlingRating = Math.max(65, Math.min(99, Math.round((handlingFactor - 2.9) * 30 + 79)));

  return {
    topSpeedRating,
    accelRating,
    handlingRating,
    estTopKmh: Math.round(eff.maxSpeedMs * 3.6),
  };
}
