/**
 * Shared fixed-timestep accumulator helper with bounded catch-up, separate raw wall-clock
 * frame timing vs simulation delta clamping, and fractional render interpolation alpha.
 */
export const FIXED_PHYSICS_DT = 1 / 60;
export const MAX_SIM_FRAME_DT = 0.085; // ~5 fixed 60 Hz substeps max per rendered frame
export const MAX_PHYSICS_SUBSTEPS = 5;

export function stepFixedAccumulator(state, rawFrameMs, stepFn, options = {}) {
  const fixedDt = options.fixedDt ?? FIXED_PHYSICS_DT;
  const maxFrameDt = options.maxFrameDt ?? MAX_SIM_FRAME_DT;
  const maxSteps = options.maxSteps ?? MAX_PHYSICS_SUBSTEPS;

  const safeRawMs = Number.isFinite(rawFrameMs) && rawFrameMs > 0 ? rawFrameMs : fixedDt * 1000;
  const simDt = Math.min(maxFrameDt, safeRawMs * 0.001);

  state.accumulator += simDt;
  let steps = 0;

  while (state.accumulator >= fixedDt && steps < maxSteps) {
    stepFn(fixedDt);
    state.accumulator -= fixedDt;
    steps += 1;
  }

  // Prevent an infinite spiral of death on multi-second tab backgrounding while
  // preserving residual sub-step time across normal slow frames (never reset to 0).
  const maxCarry = fixedDt * 1.5;
  if (steps >= maxSteps && state.accumulator > maxCarry) {
    state.accumulator = fixedDt * 0.5;
  }

  return {
    rawFrameMs: safeRawMs,
    simDt,
    steps,
    interpAlpha: Math.max(0, Math.min(1, state.accumulator / fixedDt)),
  };
}
