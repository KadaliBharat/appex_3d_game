/**
 * Pure kinematic & spring-damper solver helpers for APEX VELOCITY's third-person chase camera.
 * Designed for zero per-frame object allocations and full unit-testability in Node.
 */

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * 2nd-order critically/near-critically damped spring integration (mutates current & velocity in-place).
 */
export function stepSpringDamperScalar(state, target, stiffness, dampingRatio, dt) {
  const safeDt = clamp(dt, 0.0005, 0.05);
  const substeps = safeDt > 0.02 ? 2 : 1;
  const h = safeDt / substeps;
  const damping = 2 * dampingRatio * Math.sqrt(Math.max(1, stiffness));

  let x = state.value;
  let v = state.velocity;
  for (let i = 0; i < substeps; i += 1) {
    const force = stiffness * (target - x) - damping * v;
    v += force * h;
    x += v * h;
  }
  state.value = x;
  state.velocity = v;
  return x;
}

export function stepSpringDamperVec3(current, velocity, target, stiffness, dampingRatio, dt) {
  const safeDt = clamp(dt, 0.0005, 0.05);
  const substeps = safeDt > 0.02 ? 2 : 1;
  const h = safeDt / substeps;
  const damping = 2 * dampingRatio * Math.sqrt(Math.max(1, stiffness));

  for (let i = 0; i < substeps; i += 1) {
    const fx = stiffness * (target.x - current.x) - damping * velocity.x;
    const fy = stiffness * (target.y - current.y) - damping * velocity.y;
    const fz = stiffness * (target.z - current.z) - damping * velocity.z;
    velocity.x += fx * h;
    velocity.y += fy * h;
    velocity.z += fz * h;
    current.x += velocity.x * h;
    current.y += velocity.y * h;
    current.z += velocity.z * h;
  }
}

/**
 * Computes smoothed horizontal follow heading blending car orientation with velocity vector
 * so slides/drifts swing dynamically around the apex without reversing flip glitches.
 */
export function updateFollowDirectionXZ(prevDir, forwardDir, worldVel, speedMs, dt, out) {
  let fx = forwardDir.x;
  let fz = forwardDir.z;
  const fLen = Math.hypot(fx, fz);
  if (fLen > 1e-4) {
    fx /= fLen;
    fz /= fLen;
  } else {
    fx = 0;
    fz = 1;
  }

  let tx = fx;
  let tz = fz;

  if (worldVel && speedMs > 3.5) {
    const vx = worldVel.x;
    const vz = worldVel.z;
    const vHoriz = Math.hypot(vx, vz);
    if (vHoriz > 3.5) {
      const nvx = vx / vHoriz;
      const nvz = vz / vHoriz;
      const dotFwd = nvx * fx + nvz * fz;
      // Only blend toward velocity when travelling broadly forward (prevents spin/reverse whip)
      if (dotFwd > 0.15) {
        const velBlend = clamp((vHoriz - 3.5) / 18, 0, 0.44);
        tx = fx * (1 - velBlend) + nvx * velBlend;
        tz = fz * (1 - velBlend) + nvz * velBlend;
      }
    }
  }

  const tLen = Math.hypot(tx, tz);
  if (tLen > 1e-4) {
    tx /= tLen;
    tz /= tLen;
  }

  const yawRate = speedMs < 2 ? 7.5 : 8.5;
  const alpha = 1 - Math.exp(-yawRate * clamp(dt, 0.001, 0.05));
  let ox = prevDir.x + (tx - prevDir.x) * alpha;
  let oz = prevDir.z + (tz - prevDir.z) * alpha;
  const oLen = Math.hypot(ox, oz);
  if (oLen > 1e-4) {
    ox /= oLen;
    oz /= oLen;
  } else {
    ox = fx;
    oz = fz;
  }
  out.x = ox;
  out.y = 0;
  out.z = oz;
}

/**
 * Computes chase framing distances, height, dynamic speed FOV, corner roll, apex look-ahead,
 * and subtle kerb feel from live vehicle physics telemetry.
 */
export function computeChaseKinematics({
  speedMs = 0,
  longAccel = 0,
  latAccel = 0,
  steerAngle = 0,
  bankAngle = 0,
  boosting = false,
  braking = false,
  inTunnel = false,
  surfaceType = 'asphalt',
  elapsed = 0,
}) {
  const absSpeed = Math.abs(speedMs);
  const speedNorm = clamp(absSpeed / 72, 0, 1);

  // Modest ~5.55m chase framing (5.35-6.10m dynamic) keeps the car large while revealing upcoming corners
  const accelPull = clamp(longAccel / 34, -0.14, 0.22);
  const brakeTuck = braking ? -0.16 * clamp(absSpeed / 25, 0.25, 1) : 0;
  const boostPull = boosting ? 0.22 : 0;
  const tunnelPull = inTunnel ? -0.22 : 0;

  const targetDist = clamp(
    5.55 + speedNorm * 0.28 + accelPull + brakeTuck + boostPull + tunnelPull,
    5.32,
    6.10
  );

  const bankLift = clamp(Math.abs(bankAngle) / 0.35, 0, 1) * 0.22;
  const targetHeight = clamp(
    1.84 + bankLift - speedNorm * 0.04 - (boosting ? 0.02 : 0) - (inTunnel ? 0.14 : 0),
    1.64,
    2.12
  );

  // Controlled speed FOV keeps the car commanding and close without wide-angle shrinkage
  const targetFov = clamp(
    54.0 + Math.pow(speedNorm, 1.15) * 4.8 + (boosting ? 1.5 : 0) - (braking ? 0.8 : 0),
    52.5,
    60.3
  );

  // Look-ahead distance & corner apex horizontal offset
  const lookAheadDist = 11.2 + speedNorm * 2.6;
  const combinedTurn = clamp(latAccel * 0.065 + steerAngle * (0.4 + speedNorm * 1.4), -1.45, 1.45);
  const targetApexShift = -combinedTurn * 0.78;

  // Delicate horizon bank blending dynamic corner lean (+/-2 deg) + partial track banking (up to +/-7 deg max)
  const turnRoll = -clamp(combinedTurn * 0.022, -0.036, 0.036);
  const bankAssistRoll = clamp(bankAngle * 0.34, -0.125, 0.125);
  const targetRoll = clamp(turnRoll + bankAssistRoll, -0.14, 0.14);

  // Mild high-frequency suspension micro-texture ONLY on kerbs or gravel (never disorienting)
  let kerbMicroY = 0;
  if (absSpeed > 4 && surfaceType === 'kerb') {
    kerbMicroY = Math.sin(elapsed * 52) * 0.016 * clamp(speedNorm + 0.25, 0, 1);
  } else if (absSpeed > 5 && (surfaceType === 'gravel' || surfaceType === 'grass')) {
    kerbMicroY = (Math.sin(elapsed * 37) + Math.cos(elapsed * 61)) * 0.010;
  }

  return {
    targetDist,
    targetHeight,
    targetFov,
    lookAheadDist,
    targetApexShift,
    targetRoll,
    kerbMicroY,
  };
}

/**
 * Resolves camera obstructions against track barriers, buildings, terrain hills, and tunnel arches.
 * Mutates `resolvedOut` cleanly with zero heap allocation.
 */
export function resolveCameraObstruction({
  pivotPos,
  desiredPos,
  resolvedOut,
  minDist = 2.15,
  inTunnel = false,
  tunnelMaxCeilingY = null,
  getGroundHeightAt = null,
  raycastEnvironment = null,
}) {
  const dx = desiredPos.x - pivotPos.x;
  const dy = desiredPos.y - pivotPos.y;
  const dz = desiredPos.z - pivotPos.z;
  const fullDist = Math.hypot(dx, dy, dz);

  let safeDist = fullDist;
  if (raycastEnvironment && fullDist > 0.2) {
    const inv = 1 / fullDist;
    const hitToi = raycastEnvironment(
      { x: pivotPos.x, y: pivotPos.y, z: pivotPos.z },
      { x: dx * inv, y: dy * inv, z: dz * inv },
      fullDist + 0.35
    );
    if (hitToi !== null && hitToi > 0.35 && hitToi < fullDist + 0.25) {
      safeDist = Math.max(minDist, hitToi - 0.38);
    }
  }

  const ratio = fullDist > 1e-4 ? clamp(safeDist / fullDist, 0, 1) : 1;
  const rx = pivotPos.x + dx * ratio;
  let ry = pivotPos.y + dy * ratio;
  const rz = pivotPos.z + dz * ratio;

  if (getGroundHeightAt) {
    const groundY = getGroundHeightAt(rx, rz);
    if (ry < groundY + 0.72) {
      ry = groundY + 0.72;
    }
  }

  if (inTunnel && Number.isFinite(tunnelMaxCeilingY) && ry > tunnelMaxCeilingY) {
    ry = tunnelMaxCeilingY;
  }

  resolvedOut.x = rx;
  resolvedOut.y = ry;
  resolvedOut.z = rz;
}
