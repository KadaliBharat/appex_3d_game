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

  updateMenuOrbit(car, elapsed, { bottomReserveFrac = 0.24 } = {}) {
    if (!car) return;
    // Derive car-local forward (+Z) and right (+X) axes so every track yields a true front 3/4 hero angle
    this._fwd.set(0, 0, 1).applyQuaternion(car.quaternion);
    this._fwd.y = 0;
    if (this._fwd.lengthSq() > 1e-4) this._fwd.normalize();
    else this._fwd.set(0, 0, 1);
    this._right.set(this._fwd.z, 0, -this._fwd.x); // local right orthogonal to Y-up

    // Automatically frame distance from the selected model's actual physical dimensions + viewport aspect
    const spec = car.userData?.spec || {};
    const carLen = Number(spec.length) || 4.8;
    const carWid = Number(spec.width) || 2.05;
    const carHeight = 1.32;
    const aspect = Math.max(0.4, Number(this.camera.aspect) || 16 / 9);
    const isPortrait = aspect < 1.0;

    // Gentle front 3/4 turntable sway positioned from the OPEN track side (negative local right) so catch fences never block portrait cameras
    const yaw = (isPortrait ? 0.42 : 0.60) + Math.sin(elapsed * 0.22) * (isPortrait ? 0.08 : 0.12);
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);

    // Projected horizontal & vertical span from this angle
    const projSpanW = Math.abs(sinY) * carLen + Math.abs(cosY) * carWid;
    const projSpanD = Math.abs(cosY) * carLen + Math.abs(sinY) * carWid;

    const targetFov = isPortrait ? 48 : 40;
    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    const vFovRad = (targetFov * Math.PI) / 180;
    const tanV = Math.tan(vFovRad * 0.5);
    const tanH = tanV * aspect;

    // Fit full car (body + splitter + wing + wheels) with breathing room in BOTH axes
    const fillW = isPortrait ? 0.88 : 0.56;
    const fillH = isPortrait ? 0.46 : 0.52;
    const distH = (projSpanW * 0.5) / Math.max(0.05, tanH * fillW) + projSpanD * 0.28;
    const distV = (carHeight * 0.62) / Math.max(0.05, tanV * fillH) + projSpanD * 0.28;
    const radius = Math.max(isPortrait ? 5.2 : 4.9, Math.min(isPortrait ? 8.6 : 9.0, Math.max(distH, distV)));

    // Keep lateral offset strictly inside track lane width so portrait phones stay inside barriers
    const latOffset = Math.min(isPortrait ? 3.2 : 6.0, sinY * radius) * -1;
    const fwdOffset = cosY * radius;

    // Shift camera target slightly downward so the 3D car sits proudly ABOVE the bottom selector dock
    const elevH = isPortrait ? 1.52 : 1.48;
    const camX = car.position.x + this._fwd.x * fwdOffset + this._right.x * latOffset;
    const camZ = car.position.z + this._fwd.z * fwdOffset + this._right.z * latOffset;
    const camY = car.position.y + elevH;

    const visibleHeightAtCar = 2 * radius * tanV;
    const shiftDownFrac = Math.max(0.06, Math.min(0.24, bottomReserveFrac * 0.48));
    const lookY = car.position.y + carHeight * 0.46 - visibleHeightAtCar * shiftDownFrac;

    this.camera.up.set(0, 1, 0);
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(car.position.x, lookY, car.position.z);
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
