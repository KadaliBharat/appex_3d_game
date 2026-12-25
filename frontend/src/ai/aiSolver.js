function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Pure control solver for AI cornering, braking, and look-ahead steering.
 */
export function solveAIControls({
  posX,
  posZ,
  fwdX,
  fwdZ,
  speedMs,
  targetX,
  targetZ,
  maxCornerCurvature,
  maxSpeedMs,
  aggression = 0.94,
  stuckMode = false,
  trafficThrottleCap = 1.0,
}) {
  if (stuckMode) {
    const dx = targetX - posX;
    const dz = targetZ - posZ;
    const desiredRight = dx * fwdZ - dz * fwdX;
    return {
      throttle: -0.75,
      steer: desiredRight >= 0 ? 0.55 : -0.55,
      handbrake: false,
      nitro: false,
    };
  }

  const dx = targetX - posX;
  const dz = targetZ - posZ;
  const dist = Math.max(0.1, Math.hypot(dx, dz));
  const dirX = dx / dist;
  const dirZ = dz / dist;

  // Cross product (fwd x dir).y -> positive means target is to the LEFT (+steer in Three.js)
  const crossY = fwdZ * dirX - fwdX * dirZ;
  const dot = fwdX * dirX + fwdZ * dirZ;
  const angleErr = Math.atan2(crossY, clamp(dot, -1, 1));

  const steer = clamp(angleErr * 1.45, -1, 1);

  const latGripAccel = 18.5 * aggression;
  const safeCornerSpeed =
    maxCornerCurvature > 0.004
      ? Math.min(maxSpeedMs, Math.sqrt(latGripAccel / maxCornerCurvature))
      : maxSpeedMs;

  const targetSpeed = safeCornerSpeed * aggression;
  const overshoot = speedMs - targetSpeed;

  let throttle = trafficThrottleCap;
  const handbrake = false;
  if (overshoot > 4.5) {
    throttle = -clamp((overshoot - 3.5) / 14, 0.25, 1.0);
  } else if (overshoot > 1.2) {
    throttle = Math.min(throttle, 0.25);
  } else if (Math.abs(angleErr) > 0.45 && speedMs > 24) {
    throttle = Math.min(throttle, 0.4);
  } else if (trafficThrottleCap < 0 && speedMs > 6) {
    throttle = trafficThrottleCap;
  }

  const nitro = throttle > 0.85 && maxCornerCurvature < 0.01 && Math.abs(angleErr) < 0.12 && speedMs > 28;

  return { throttle, steer, handbrake, nitro };
}
