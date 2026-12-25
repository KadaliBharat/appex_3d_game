import * as THREE from 'three';
import { solveAIControls } from './aiSolver.js';

export { solveAIControls };

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _quat = new THREE.Quaternion();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Autonomous motorsport AI controller for each of the 5 opponent grid racers.
 * Uses circuit racing-line spline look-ahead, upcoming curvature braking, overtaking,
 * collision avoidance, and stuck recovery.
 */
export class AIRacerController {
  constructor(vehicleEntry, circuit, racerIndex) {
    this.vehicle = vehicleEntry;
    this.circuit = circuit;
    this.racerIndex = racerIndex;

    // Distinct driver abilities across the 5 AI competitors
    const tiers = [0.97, 0.94, 0.92, 0.95, 0.90];
    this.aggression = tiers[racerIndex % tiers.length];
    this.baseLaneOffset = ((racerIndex % 3) - 1) * 1.15;
    this.dynamicLaneOffset = this.baseLaneOffset;

    this.nearestIndex = circuit.finishSampleIdx;
    this.stuckTimer = 0;
    this.wrongWayTimer = 0;
    this.reverseTimer = 0;
    this.stuckAttempts = 0;
    this.recoverStabilizeTimer = 0;
  }

  reset(pose) {
    this.vehicle.resetToPose(pose);
    this.nearestIndex = this.circuit.getNearestSample(pose.x, pose.z).index;
    this.dynamicLaneOffset = this.baseLaneOffset;
    this.stuckTimer = 0;
    this.wrongWayTimer = 0;
    this.reverseTimer = 0;
    this.stuckAttempts = 0;
    this.recoverStabilizeTimer = 0;
  }

  update(dt, allVehicles, raceActive, pacing = null) {
    if (!raceActive) {
      this.vehicle.setControls({ throttle: 0, steer: 0, handbrake: true, nitro: false });
      return;
    }

    const body = this.vehicle.chassisBody;
    const p = body.translation();
    const r = body.rotation();
    _quat.set(r.x, r.y, r.z, r.w);
    _fwd.set(0, 0, 1).applyQuaternion(_quat).normalize();
    _right.set(1, 0, 0).applyQuaternion(_quat).normalize();
    _up.set(0, 1, 0).applyQuaternion(_quat).normalize();

    const samples = this.circuit.samples;
    const n = samples.length;
    const nearest = this.circuit.getNearestSample(p.x, p.z, this.nearestIndex);
    this.nearestIndex = nearest.index;
    const sSample = samples[this.nearestIndex];

    const speed = this.vehicle.speedMs;
    const carLat = (p.x - sSample.point.x) * sSample.right.x + (p.z - sSample.point.z) * sSample.right.z;
    const maxLane = this.circuit.roadHalfWidth * 0.68;

    // Safe two-sided overtaking lane selection + anti-rear-end throttle modulation
    let avoidOffset = this.baseLaneOffset;
    let trafficThrottleCap = 1.0;
    let closestBlocked = Infinity;
    let leftClear = true;
    let rightClear = true;
    const leftCand = clamp(carLat - 3.6, -maxLane, maxLane);
    const rightCand = clamp(carLat + 3.6, -maxLane, maxLane);
    if (Math.abs(leftCand - carLat) < 1.6) leftClear = false;
    if (Math.abs(rightCand - carLat) < 1.6) rightClear = false;

    for (const other of allVehicles) {
      if (other === this.vehicle) continue;
      const op = other.chassisBody.translation();
      const dx = op.x - p.x;
      const dz = op.z - p.z;
      const fwdDist = dx * _fwd.x + dz * _fwd.z;
      const sideDist = dx * _right.x + dz * _right.z;

      // Check side-by-side clearance for both candidate passing lanes
      if (fwdDist > -4.5 && fwdDist < 12.0) {
        if (sideDist < -1.2 && sideDist > -5.4) leftClear = false;
        if (sideDist > 1.2 && sideDist < 5.4) rightClear = false;
      }

      if (fwdDist > -1.0 && fwdDist < 18.0 && Math.abs(sideDist) < 2.6 && fwdDist < closestBlocked) {
        closestBlocked = fwdDist;
        const otherSpeed = other.speedMs ?? 0;
        if (fwdDist < 9.5 && Math.abs(sideDist) < 2.15 && speed > otherSpeed + 1.5) {
          trafficThrottleCap = fwdDist < 5.5 ? -0.35 : 0.25;
        }
      }
    }

    if (closestBlocked < 18.0) {
      if (leftClear && !rightClear) {
        avoidOffset = leftCand;
      } else if (rightClear && !leftClear) {
        avoidOffset = rightCand;
      } else if (leftClear && rightClear) {
        avoidOffset = Math.abs(leftCand - this.baseLaneOffset) <= Math.abs(rightCand - this.baseLaneOffset)
          ? leftCand
          : rightCand;
      } else {
        // Boxed in temporarily — hold current lane and match traffic speed
        avoidOffset = clamp(carLat, -maxLane, maxLane);
        if (closestBlocked < 12.0) trafficThrottleCap = Math.min(trafficThrottleCap, 0.35);
      }
    }

    // Off-track recovery bias pulls back to asphalt center cleanly
    if (this.vehicle.offTrack) {
      avoidOffset = clamp(this.baseLaneOffset * 0.4, -2.2, 2.2);
    }

    // Collision reaction: stabilize throttle briefly after heavy impact
    if (this.vehicle.collisionImpact > 7.5) {
      this.recoverStabilizeTimer = 0.65;
    } else if (this.recoverStabilizeTimer > 0) {
      this.recoverStabilizeTimer -= dt;
    }

    const laneAlpha = 1 - Math.exp(-3.8 * dt);
    this.dynamicLaneOffset += (avoidOffset - this.dynamicLaneOffset) * laneAlpha;

    // Dynamic look-ahead sample along circuit spline (10m..28m ahead)
    const stepLen = this.circuit.totalLength / n;
    const lookSamples = Math.round(clamp((10 + Math.max(0, speed) * 0.28) / stepLen, 3, 14));
    const targetSample = samples[(this.nearestIndex + lookSamples) % n];

    // Inside apex hugging proportional to upcoming corner direction
    const apexShift = -Math.sign(targetSample.signedCurvature) * Math.min(2.7, targetSample.curvature * 58);
    const desiredOffset = clamp(
      this.dynamicLaneOffset + apexShift * 0.55,
      -this.circuit.roadHalfWidth * 0.72,
      this.circuit.roadHalfWidth * 0.72
    );

    const targetX = targetSample.point.x + targetSample.right.x * desiredOffset;
    const targetZ = targetSample.point.z + targetSample.right.z * desiredOffset;

    // Scan peak curvature up to 68m ahead for corner entry braking into heavy GP hairpins
    const brakeScanCount = Math.round(clamp(68 / stepLen, 10, 32));
    let maxCurv = 0;
    for (let k = 1; k <= brakeScanCount; k += 1) {
      const c = samples[(this.nearestIndex + k) % n].curvature;
      if (c > maxCurv) maxCurv = c;
    }

    // Track flipped/tipped or sustained wrong-way states for clean crash recovery
    const headingDot = _fwd.x * sSample.flatTangent.x + _fwd.z * sSample.flatTangent.z;
    const isFlipped = _up.y < 0.35;
    if ((headingDot < -0.35 && Math.abs(speed) > 1.2) || isFlipped) {
      this.wrongWayTimer += dt;
    } else {
      this.wrongWayTimer = Math.max(0, this.wrongWayTimer - dt * 2);
    }

    // Wall/traffic stuck detection & clean recovery
    if (Math.abs(speed) < 1.8) {
      this.stuckTimer += dt;
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
      if (speed > 8) this.stuckAttempts = 0;
    }

    const recoverNow = this.wrongWayTimer > 1.6 || (this.stuckTimer > 2.0 && this.stuckAttempts >= 1);
    if (recoverNow) {
      const recoverIdx = (this.nearestIndex + 2) % n;
      const rs = samples[recoverIdx];
      this.vehicle.resetToPose({
        x: rs.point.x + rs.right.x * this.baseLaneOffset,
        y: rs.point.y + (rs.bankedRight?.y || 0) * this.baseLaneOffset + 0.08,
        z: rs.point.z + rs.right.z * this.baseLaneOffset,
        yaw: Math.atan2(rs.flatTangent.x, rs.flatTangent.z),
      });
      this.nearestIndex = recoverIdx;
      this.dynamicLaneOffset = this.baseLaneOffset;
      this.reverseTimer = 0;
      this.stuckTimer = 0;
      this.wrongWayTimer = 0;
      this.stuckAttempts = 0;
      this.recoverStabilizeTimer = 0.75;
    } else if (this.stuckTimer > 2.0 && this.reverseTimer <= 0) {
      this.reverseTimer = 1.0;
      this.stuckTimer = 0;
      this.stuckAttempts += 1;
    }

    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
    }

    // Gentle, fair difficulty pacing relative to player progress (bounded ±0.05, no teleporting)
    let effAggression = this.aggression;
    if (pacing && Number.isFinite(pacing.playerProgress) && Number.isFinite(pacing.aiProgress)) {
      const gap = pacing.aiProgress - pacing.playerProgress;
      if (gap > 0.25) effAggression -= Math.min(0.05, (gap - 0.25) * 0.14);
      else if (gap < -0.22) effAggression += Math.min(0.045, (-gap - 0.22) * 0.14);
    }
    effAggression = clamp(effAggression, 0.85, 1.02);

    const controls = solveAIControls({
      posX: p.x,
      posZ: p.z,
      fwdX: _fwd.x,
      fwdZ: _fwd.z,
      speedMs: speed,
      targetX,
      targetZ,
      maxCornerCurvature: maxCurv,
      maxSpeedMs: this.vehicle.spec.maxSpeedMs * (this.recoverStabilizeTimer > 0 ? 0.78 : 1.0),
      aggression: effAggression,
      stuckMode: this.reverseTimer > 0,
      trafficThrottleCap,
    });

    this.vehicle.setControls(controls);
  }
}
