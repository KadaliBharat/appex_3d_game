import * as THREE from 'three';
import {
  computeChaseKinematics,
  resolveCameraObstruction,
  stepSpringDamperScalar,
  stepSpringDamperVec3,
  updateFollowDirectionXZ,
} from './chaseCameraSolver.js';

export const CAMERA_MODES = Object.freeze([
  { id: 'chase', label: 'CHASE CAM', baseFov: 54.0 },
  { id: 'hood', label: 'HOOD CAM', baseFov: 62 },
  { id: 'cockpit', label: 'COCKPIT CAM', baseFov: 60 },
]);

/**
 * Dynamic multi-mode motorsport camera controller:
 * - Mode 0 (Chase): critically spring-damped third-person follow cam with velocity lag,
 *   accel/brake longitudinal shift, speed FOV, corner apex lead & lean roll, and
 *   Rapier + tunnel ceiling obstruction protection.
 * - Mode 1 (Hood) & Mode 2 (Cockpit): preserved first-person race views.
 * - Menu modes: Showroom turntable & overhead track panoramic sweep.
 */
export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.modeIndex = 0;

    this.currentPos = new THREE.Vector3(0, 6, -12);
    this.posVel = { x: 0, y: 0, z: 0 };
    this.currentLook = new THREE.Vector3(0, 1.5, 10);
    this.lookVel = { x: 0, y: 0, z: 0 };

    this.followDir = { x: 0, y: 0, z: 1 };
    this.distSpring = { value: 5.55, velocity: 0 };
    this.heightSpring = { value: 1.84, velocity: 0 };
    this.apexSpring = { value: 0, velocity: 0 };
    this.rollSpring = { value: 0, velocity: 0 };
    this.fovSpring = { value: 54.0, velocity: 0 };
    this.shakeAmplitude = 0;
    this.elapsed = 0;
    this.isLookingBack = false;
    this._wasLookingBack = false;
    this._lastModeIndex = 0;

    // Reusable scratch vectors (zero per-frame allocations)
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._pivot = new THREE.Vector3();
    this._rawDesired = new THREE.Vector3();
    this._clampedDesired = new THREE.Vector3();
    this._desiredLook = new THREE.Vector3();
    this._prevCarPos = new THREE.Vector3();
    this._hasPrevCar = false;
  }

  cycleMode() {
    this.modeIndex = (this.modeIndex + 1) % CAMERA_MODES.length;
    return CAMERA_MODES[this.modeIndex];
  }

  setMode(idx) {
    if (idx >= 0 && idx < CAMERA_MODES.length) {
      this.modeIndex = idx;
    }
    return CAMERA_MODES[this.modeIndex];
  }

  getModeLabel() {
    return CAMERA_MODES[this.modeIndex].label;
  }

  triggerShake(impactStrength = 8) {
    const amp = Math.min(0.28, Math.max(0, (impactStrength - 2.5) * 0.011));
    if (amp > this.shakeAmplitude) {
      this.shakeAmplitude = amp;
    }
  }

  snap(car, getGroundHeightAt = null) {
    if (!car) return;
    this._fwd.set(0, 0, 1).applyQuaternion(car.quaternion).normalize();
    this._fwd.y = 0;
    if (this._fwd.lengthSq() > 1e-4) this._fwd.normalize();
    else this._fwd.set(0, 0, 1);

    this.followDir.x = this._fwd.x;
    this.followDir.y = 0;
    this.followDir.z = this._fwd.z;

    this.distSpring.value = 5.55;
    this.distSpring.velocity = 0;
    this.heightSpring.value = 1.84;
    this.heightSpring.velocity = 0;
    this.apexSpring.value = 0;
    this.apexSpring.velocity = 0;
    this.rollSpring.value = 0;
    this.rollSpring.velocity = 0;
    this.fovSpring.value = CAMERA_MODES[this.modeIndex].baseFov;
    this.fovSpring.velocity = 0;
    this.posVel.x = this.posVel.y = this.posVel.z = 0;
    this.lookVel.x = this.lookVel.y = this.lookVel.z = 0;
    this._prevCarPos.copy(car.position);
    this._hasPrevCar = true;

    if (this.modeIndex === 0) {
      this.currentPos.set(
        car.position.x - this.followDir.x * 5.55,
        car.position.y + 1.84,
        car.position.z - this.followDir.z * 5.55
      );
      if (getGroundHeightAt) {
        this.currentPos.y = Math.max(this.currentPos.y, getGroundHeightAt(this.currentPos.x, this.currentPos.z) + 0.72);
      }
      this.currentLook.set(
        car.position.x + this.followDir.x * 11.2,
        car.position.y + 1.16,
        car.position.z + this.followDir.z * 11.2
      );
    } else {
      this._computeMountedTargets(car, 0);
      this.currentPos.copy(this._clampedDesired);
      this.currentLook.copy(this._desiredLook);
    }

    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
    this.camera.fov = this.fovSpring.value;
    this.camera.updateProjectionMatrix();
  }

  _computeMountedTargets(car, boosting, lookBack = false) {
    this._fwd.set(0, 0, 1).applyQuaternion(car.quaternion).normalize();
    this._right.set(1, 0, 0).applyQuaternion(car.quaternion).normalize();
    this._up.set(0, 1, 0).applyQuaternion(car.quaternion).normalize();

    const mounts = car.userData?.spec?.cameraMounts || {};
    if (lookBack) {
      const rear = mounts.rear || { x: 0, y: 1.54, z: -0.35, lookY: 1.38 };
      this._clampedDesired
        .copy(car.position)
        .addScaledVector(this._right, rear.x || 0)
        .addScaledVector(this._fwd, rear.z)
        .addScaledVector(this._up, rear.y);
      this._desiredLook
        .copy(car.position)
        .addScaledVector(this._right, rear.x || 0)
        .addScaledVector(this._fwd, -26)
        .addScaledVector(this._up, rear.lookY);
      return boosting ? 66 : 62;
    }

    if (this.modeIndex === 1) {
      // Hood camera (per-car calibrated clear height above front bonnet)
      const hood = mounts.hood || { x: 0, y: 1.16, z: 1.05, lookY: 0.96 };
      this._clampedDesired
        .copy(car.position)
        .addScaledVector(this._right, hood.x || 0)
        .addScaledVector(this._fwd, hood.z)
        .addScaledVector(this._up, hood.y);
      this._desiredLook
        .copy(car.position)
        .addScaledVector(this._right, hood.x || 0)
        .addScaledVector(this._fwd, 26)
        .addScaledVector(this._up, hood.lookY);
      return boosting ? 66 : 62;
    }

    // Cockpit camera (per-car driver-side / windshield cowl clear sightline)
    const cockpit = mounts.cockpit || { x: 0.34, y: 1.02, z: 0.55, lookY: 0.92 };
    this._clampedDesired
      .copy(car.position)
      .addScaledVector(this._right, cockpit.x)
      .addScaledVector(this._fwd, cockpit.z)
      .addScaledVector(this._up, cockpit.y);
    this._desiredLook
      .copy(car.position)
      .addScaledVector(this._right, cockpit.x * 0.65)
      .addScaledVector(this._fwd, 28)
      .addScaledVector(this._up, cockpit.lookY);
    return boosting ? 63 : 60;
  }

  updateMenuOrbit(car, elapsed) {
    if (!car) return;
    const angle = 0.72 + Math.sin(elapsed * 0.16) * 0.24;
    const radius = 5.4;
    const cx = car.position.x + Math.sin(angle) * radius;
    const cz = car.position.z + Math.cos(angle) * radius;
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(cx, car.position.y + 1.56, cz);
    this.camera.lookAt(car.position.x - 1.0, car.position.y + 0.62, car.position.z + 0.65);
    if (Math.abs(this.camera.fov - 46) > 0.1) {
      this.camera.fov = 46;
      this.camera.updateProjectionMatrix();
    }
  }

  updateMenuOverhead(elapsed, focus = null) {
    const cx = focus?.x ?? 0;
    const cz = focus?.z ?? -45;
    const radius = focus?.radius ?? 145;
    const height = focus?.height ?? 290;
    const a = elapsed * 0.055;
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(cx + Math.sin(a) * radius, height, cz + Math.cos(a) * radius);
    this.camera.lookAt(cx, 0, cz);
    if (Math.abs(this.camera.fov - 56) > 0.1) {
      this.camera.fov = 56;
      this.camera.updateProjectionMatrix();
    }
  }

  update(
    car,
    dt,
    {
      speed = 0,
      steerAngle = 0,
      longAccel = 0,
      latAccel = 0,
      worldVel = null,
      boosting = false,
      braking = false,
      inTunnel = false,
      lookBack = false,
      surfaceType = 'asphalt',
      getGroundHeightAt = null,
      raycastEnvironment = null,
    } = {}
  ) {
    if (!car) return;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsed += safeDt;
    const backActive = Boolean(lookBack);
    const viewChanged = backActive !== this._wasLookingBack || this.modeIndex !== this._lastModeIndex;
    this._wasLookingBack = backActive;
    this._lastModeIndex = this.modeIndex;
    this.isLookingBack = backActive;
    car.userData?.setCockpitGlassMode?.(this.modeIndex === 2 && !backActive);

    if (this.shakeAmplitude > 0.001) {
      this.shakeAmplitude *= Math.exp(-safeDt * 12.5);
    } else {
      this.shakeAmplitude = 0;
    }
    const shakeX = this.shakeAmplitude > 0.001 ? Math.sin(this.elapsed * 58) * this.shakeAmplitude : 0;
    const shakeY = this.shakeAmplitude > 0.001 ? Math.cos(this.elapsed * 73) * this.shakeAmplitude * 0.72 : 0;

    if (this.modeIndex !== 0) {
      // Bolt mounted Hood, Cockpit, & mounted Rear-View rigidly onto chassis frame so high speed causes ZERO trailing lag
      const mountedFov = this._computeMountedTargets(car, boosting, backActive);
      this.currentPos.copy(this._clampedDesired);
      this.currentLook.copy(this._desiredLook);
      this._prevCarPos.copy(car.position);
      this._hasPrevCar = true;
      const fovNow = stepSpringDamperScalar(this.fovSpring, mountedFov, 70, 0.95, safeDt);
      this.camera.up.copy(this._up);
      this.camera.position.set(
        this.currentPos.x + this._right.x * shakeX * 0.45,
        this.currentPos.y + shakeY * 0.45,
        this.currentPos.z + this._right.z * shakeX * 0.45
      );
      this.camera.lookAt(this.currentLook);
      if (Math.abs(this.camera.fov - fovNow) > 0.04) {
        this.camera.fov = fovNow;
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    this._fwd.set(0, 0, 1).applyQuaternion(car.quaternion).normalize();
    this._right.set(1, 0, 0).applyQuaternion(car.quaternion).normalize();
    updateFollowDirectionXZ(this.followDir, this._fwd, worldVel, speed, safeDt, this.followDir);

    // Camera right vector orthogonal to horizontal follow direction (Y-up cross followDir)
    const rightX = -this.followDir.z;
    const rightZ = this.followDir.x;

    // Smooth chassis bank roll derived from car local right vector Y elevation (0 on flat, ~0.35 rad on 20-deg oval bowls)
    const chassisBankRoll = Math.asin(Math.max(-0.5, Math.min(0.5, this._right.y)));

    // Sign-consistent lateral G dot camera right
    const signedLatAccel = Number.isFinite(latAccel) ? latAccel : 0;

    const kin = computeChaseKinematics({
      speedMs: speed,
      longAccel,
      latAccel: signedLatAccel,
      steerAngle,
      bankAngle: chassisBankRoll,
      boosting,
      braking,
      inTunnel,
      surfaceType,
      elapsed: this.elapsed,
    });

    const smoothDist = stepSpringDamperScalar(this.distSpring, kin.targetDist, 42, 0.92, safeDt);
    const smoothHeight = stepSpringDamperScalar(this.heightSpring, kin.targetHeight, 48, 0.94, safeDt);
    const smoothApex = stepSpringDamperScalar(this.apexSpring, kin.targetApexShift, 32, 0.92, safeDt);
    const smoothRoll = stepSpringDamperScalar(this.rollSpring, kin.targetRoll, 38, 0.94, safeDt);
    const smoothFov = stepSpringDamperScalar(this.fovSpring, kin.targetFov, 44, 0.95, safeDt);

    // Pivot inside car roof/cabin envelope slightly higher on steep banks to prevent barrier rim raycast snags
    const bankPivotBoost = Math.min(0.24, Math.abs(chassisBankRoll) * 0.68);
    this._pivot.set(car.position.x, car.position.y + 1.32 + bankPivotBoost, car.position.z);

    if (backActive) {
      // Hold B in Chase Cam: orbit cleanly ahead of nose looking backward at chasing cars
      const backDist = 5.35;
      this._rawDesired.set(
        car.position.x + this.followDir.x * backDist,
        car.position.y + 1.94,
        car.position.z + this.followDir.z * backDist
      );
      const tunnelCapY = inTunnel ? car.position.y + 5.65 : null;
      resolveCameraObstruction({
        pivotPos: this._pivot,
        desiredPos: this._rawDesired,
        resolvedOut: this._clampedDesired,
        minDist: 2.15,
        inTunnel,
        tunnelMaxCeilingY: tunnelCapY,
        getGroundHeightAt,
        raycastEnvironment,
      });
      this._desiredLook.set(
        car.position.x - this.followDir.x * 12.5,
        car.position.y + 1.15,
        car.position.z - this.followDir.z * 12.5
      );
      this.currentPos.copy(this._clampedDesired);
      this.currentLook.copy(this._desiredLook);
      this.posVel.x = this.posVel.y = this.posVel.z = 0;
      this.lookVel.x = this.lookVel.y = this.lookVel.z = 0;
      this._prevCarPos.copy(car.position);
      this._hasPrevCar = true;
      this.camera.up.set(0, 1, 0);
      this.camera.position.set(
        this.currentPos.x + rightX * shakeX * 0.6,
        this.currentPos.y + shakeY * 0.6,
        this.currentPos.z + rightZ * shakeX * 0.6
      );
      this.camera.lookAt(this.currentLook);
      if (Math.abs(this.camera.fov - smoothFov) > 0.04) {
        this.camera.fov = smoothFov;
        this.camera.updateProjectionMatrix();
      }
      return;
    }

    this._rawDesired.set(
      car.position.x - this.followDir.x * smoothDist + rightX * (smoothApex * 0.24),
      car.position.y + smoothHeight + kin.kerbMicroY,
      car.position.z - this.followDir.z * smoothDist + rightZ * (smoothApex * 0.24)
    );

    const tunnelCapY = inTunnel ? car.position.y + 5.65 : null;
    resolveCameraObstruction({
      pivotPos: this._pivot,
      desiredPos: this._rawDesired,
      resolvedOut: this._clampedDesired,
      minDist: 2.15,
      inTunnel,
      tunnelMaxCeilingY: tunnelCapY,
      getGroundHeightAt,
      raycastEnvironment,
    });

    if (viewChanged) {
      // Snap cleanly back onto Chase target when releasing B or exiting mounted cam without sweeping through car body
      this.currentPos.copy(this._clampedDesired);
      this.posVel.x = this.posVel.y = this.posVel.z = 0;
      this._desiredLook.set(
        car.position.x + this.followDir.x * kin.lookAheadDist + rightX * smoothApex,
        car.position.y + 1.16 + clampVerticalPitchOffset(this._fwd.y),
        car.position.z + this.followDir.z * kin.lookAheadDist + rightZ * smoothApex
      );
      this.currentLook.copy(this._desiredLook);
      this.lookVel.x = this.lookVel.y = this.lookVel.z = 0;
    } else if (this._hasPrevCar) {
      // Advance spring frame cleanly with car displacement so high-speed travel causes zero distance drift
      const dcx = car.position.x - this._prevCarPos.x;
      const dcy = car.position.y - this._prevCarPos.y;
      const dcz = car.position.z - this._prevCarPos.z;
      if (dcx * dcx + dcy * dcy + dcz * dcz < 36) {
        this.currentPos.x += dcx;
        this.currentPos.y += dcy;
        this.currentPos.z += dcz;
        this.currentLook.x += dcx;
        this.currentLook.y += dcy;
        this.currentLook.z += dcz;
      }
    }
    this._prevCarPos.copy(car.position);
    this._hasPrevCar = true;

    // If obstructed close to wall/ceiling, respond rapidly so camera never tunnels through geometry
    const wasClamped = this._clampedDesired.distanceToSquared(this._rawDesired) > 0.04;
    const posStiffness = wasClamped ? 220 : 120;
    stepSpringDamperVec3(this.currentPos, this.posVel, this._clampedDesired, posStiffness, 0.92, safeDt);

    // Hard final safety clamp against ground/tunnel after spring overshoot
    if (getGroundHeightAt) {
      this.currentPos.y = Math.max(this.currentPos.y, getGroundHeightAt(this.currentPos.x, this.currentPos.z) + 0.65);
    }
    if (inTunnel && tunnelCapY !== null && this.currentPos.y > tunnelCapY) {
      this.currentPos.y = tunnelCapY;
    }

    this._desiredLook.set(
      car.position.x + this.followDir.x * kin.lookAheadDist + rightX * smoothApex,
      car.position.y + 1.16 + clampVerticalPitchOffset(this._fwd.y),
      car.position.z + this.followDir.z * kin.lookAheadDist + rightZ * smoothApex
    );
    stepSpringDamperVec3(this.currentLook, this.lookVel, this._desiredLook, 185, 0.95, safeDt);

    // Apply delicate horizon roll around look direction
    this.camera.up.set(rightX * Math.sin(smoothRoll), Math.cos(smoothRoll), rightZ * Math.sin(smoothRoll)).normalize();
    this.camera.position.set(
      this.currentPos.x + rightX * shakeX,
      this.currentPos.y + shakeY,
      this.currentPos.z + rightZ * shakeX
    );
    this.camera.lookAt(this.currentLook);

    if (Math.abs(this.camera.fov - smoothFov) > 0.04) {
      this.camera.fov = smoothFov;
      this.camera.updateProjectionMatrix();
    }
  }
}

function clampVerticalPitchOffset(fwdY) {
  return Math.max(-1.1, Math.min(1.4, fwdY * 3.5));
}
