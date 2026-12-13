import * as THREE from 'three';
import { solveAIControls } from './aiSolver.js';

export { solveAIControls };

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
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
    this.reverseTimer = 0;
    this.stuckAttempts = 0;
    this.recoverStabilizeTimer = 0;
  }

  reset(pose) {
    this.vehicle.resetToPose(pose);
    this.nearestIndex = this.circuit.getNearestSample(pose.x, pose.z).index;
    this.dynamicLaneOffset = this.baseLaneOffset;
    this.stuckTimer = 0;
    this.reverseTimer = 0;
    this.stuckAttempts = 0;
    this.recoverStabilizeTimer = 0;
  }

  update(dt, allVehicles, raceActive) {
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

    const samples = this.circuit.samples;
    const n = samples.length;
    const nearest = this.circuit.getNearestSample(p.x, p.z, this.nearestIndex);
    this.nearestIndex = nearest.index;

    const speed = this.vehicle.speedMs;

    // Detect traffic directly ahead for overtaking lane selection
    let avoidOffset = this.baseLaneOffset;
    let closestBlocked = Infinity;
    for (const other of allVehicles) {
      if (other === this.vehicle) continue;
      const op = other.chassisBody.translation();
      const dx = op.x - p.x;
      const dz = op.z - p.z;
      const fwdDist = dx * _fwd.x + dz * _fwd.z;
      const sideDist = dx * _right.x + dz * _right.z;

      if (fwdDist > -2.5 && fwdDist < 17 && Math.abs(sideDist) < 2.8 && fwdDist < closestBlocked) {
        closestBlocked = fwdDist;
        // Shift smoothly to the clearer side of the track
        const sSample = samples[this.nearestIndex];
        const carLat = (p.x - sSample.point.x) * sSample.right.x + (p.z - sSample.point.z) * sSample.right.z;
        const passDir = sideDist >= 0 ? -1 : 1;
        avoidOffset = clamp(carLat + passDir * 3.4, -this.circuit.roadHalfWidth * 0.68, this.circuit.roadHalfWidth * 0.68);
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

    // Wall/traffic stuck detection & clean recovery
    if (Math.abs(speed) < 1.8) {
      this.stuckTimer += dt;
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
      if (speed > 8) this.stuckAttempts = 0;
    }

    if (this.stuckTimer > 2.0 && this.reverseTimer <= 0) {
      this.reverseTimer = 1.0;
      this.stuckTimer = 0;
      this.stuckAttempts += 1;
      if (this.stuckAttempts >= 2) {
        const rs = samples[(this.nearestIndex + 2) % n];
        this.vehicle.resetToPose({
          x: rs.point.x + rs.right.x * this.baseLaneOffset,
          y: rs.point.y + (rs.bankedRight?.y || 0) * this.baseLaneOffset + 0.08,
          z: rs.point.z + rs.right.z * this.baseLaneOffset,
          yaw: Math.atan2(rs.flatTangent.x, rs.flatTangent.z),
        });
        this.reverseTimer = 0;
        this.stuckAttempts = 0;
      }
    }

    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
    }

    const controls = solveAIControls({
      posX: p.x,
      posZ: p.z,
      fwdX: _fwd.x,
      fwdZ: _fwd.z,
      speedMs: speed,
      targetX,
      targetZ,
      maxCornerCurvature: maxCurv,
      maxSpeedMs: this.vehicle.spec.maxSpeedMs * (this.recoverStabilizeTimer > 0 ? 0.75 : 1.0),
      aggression: this.aggression,
      stuckMode: this.reverseTimer > 0,
    });

    this.vehicle.setControls(controls);
  }
}
