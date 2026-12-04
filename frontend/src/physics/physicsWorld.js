import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { computeGearAndRpm } from './drivetrain.js';

export { computeGearAndRpm };

const GROUP_GROUND = 0x0001000f;
const GROUP_WALLS = 0x0002000f;
const GROUP_VEHICLE = 0x00040006; // Chassis collides with walls & other vehicles; wheels raycast GROUP_GROUND directly
const WHEEL_RAY_MASK = 0x000f0001; // Membership all, raycasts hit ground bit 0 only
const CAMERA_RAY_MASK = 0x00080003; // Camera probe hits ground (bit 0) + walls/structures (bit 1), ignores vehicles

const _tmpVec = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpForward = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();

function yawToQuat(yaw) {
  const half = yaw * 0.5;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
}

function buildBarrierWallTrimesh(samples, defaultHalfWidth, sideSign) {
  const verts = [];
  const indices = [];
  const n = samples.length;

  for (let i = 0; i <= n; i += 1) {
    const s = samples[i % n];
    const hw = (s.getBarrierHalfWidth ? s.getBarrierHalfWidth(sideSign) : defaultHalfWidth) - 0.15;
    const x = s.point.x + s.right.x * sideSign * hw;
    const z = s.point.z + s.right.z * sideSign * hw;
    const y0 = s.point.y - 1.0;
    const y1 = s.point.y + 3.2;
    verts.push(x, y0, z, x, y1, z);
  }

  for (let i = 0; i < n; i += 1) {
    const s = samples[i];
    const sNext = samples[(i + 1) % n];
    if (s.isBarrierSuppressed?.(sideSign) || sNext.isBarrierSuppressed?.(sideSign)) continue;
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    if (sideSign > 0) {
      indices.push(a, c, b, b, c, d);
    } else {
      indices.push(a, b, c, b, d, c);
    }
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
  };
}

/**
 * Fixed-60Hz Rapier3D physics world with Continuous Collision Detection (CCD),
 * beveled roundCuboid + cabin compound vehicle colliders, road/verge/terrain trimeshes,
 * Armco barrier walls, 4-wheel raycast suspension, gear-ratio torque, and Traction Control.
 */
export async function createPhysicsWorld(circuit) {
  await RAPIER.init();

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const vehicles = [];
  let tractionControl = true;

  // Fallback deep safety ground plane covering full ~4.0 km circuit terrain basin
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(40, -1.5, -300));
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(1200, 1.0, 1200)
      .setFriction(0.85)
      .setCollisionGroups(GROUP_GROUND),
    groundBody
  );

  // Track tarmac, shoulder verge, beveled kerbs, pit lane & surrounding terrain trimeshes
  const trackBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const surf = circuit.getTrackSurfaceGeometryData();
  if (surf?.terrainPos && surf?.terrainIdx) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.terrainPos), new Uint32Array(surf.terrainIdx))
        .setFriction(0.75)
        .setRestitution(0.01)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.vergePos && surf?.vergeIdx) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.vergePos), new Uint32Array(surf.vergeIdx))
        .setFriction(0.88)
        .setRestitution(0.01)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.roadPos && surf?.roadIdx) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.roadPos), new Uint32Array(surf.roadIdx))
        .setFriction(1.45)
        .setRestitution(0.01)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.pitPos && surf?.pitIdx) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.pitPos), new Uint32Array(surf.pitIdx))
        .setFriction(1.35)
        .setRestitution(0.01)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.kerbPos && surf?.kerbIdx) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.kerbPos), new Uint32Array(surf.kerbIdx))
        .setFriction(1.22)
        .setRestitution(0.01)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }

  // Inner & outer variable safety barrier collision walls (low friction & low restitution prevent climbing)
  const wallBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  for (const side of [-1, 1]) {
    const wallMesh = buildBarrierWallTrimesh(circuit.samples, circuit.barrierHalfWidth, side);
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(wallMesh.vertices, wallMesh.indices)
        .setFriction(0.08)
        .setRestitution(0.05)
        .setCollisionGroups(GROUP_WALLS),
      wallBody
    );
  }

  // Pit dividing concrete wall + pit building + grandstand structural safety colliders
  const staticStructures = [
    [4, 1.4, 119.2, 81, 1.6, 0.45],     // Pit wall
    [4, 3.0, 144.0, 74, 3.0, 8.0],      // Pit garage complex
    [-84, 8.0, 146.0, 7, 8.0, 5.5],     // Race Control tower
  ];
  if (circuit.preset?.hasStadiumBowl) {
    staticStructures.push(
      [-6, 4.0, 68.0, 61, 4.0, 11.0],   // Main straight grandstand base
      [-100, 4.0, 36.0, 11, 4.0, 39.0], // East Foro Sol wing
      [-236, 4.0, 42.0, 11, 4.0, 41.0]  // West Foro Sol wing
    );
  }
  for (const [sx, sy, sz, hx, hy, hz] of staticStructures) {
    const sb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(sx, sy, sz));
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.08).setRestitution(0.05).setCollisionGroups(GROUP_WALLS),
      sb
    );
  }

  function addVehicle(carSpec, spawnSlot) {
    const startY = (spawnSlot.y ?? 0) + 0.06;
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawnSlot.x, startY, spawnSlot.z)
      .setRotation(yawToQuat(spawnSlot.yaw))
      .setLinearDamping(0.06)
      .setAngularDamping(0.65)
      .setCcdEnabled(true)
      .setCanSleep(false);

    const chassisBody = world.createRigidBody(rbDesc);

    // Beveled lower hull + upper greenhouse roof collider aligned to exact GLB body envelope
    const [hx, hy, hz] = carSpec.chassisHalfExtents || [1.10, 0.25, 2.34];
    const lowerDesc = RAPIER.ColliderDesc.roundCuboid(hx - 0.1, Math.min(0.22, hy), hz - 0.1, 0.1)
      .setTranslation(0, 0.45, 0)
      .setMass(carSpec.massKg)
      .setFriction(0.08)
      .setRestitution(0.04)
      .setCollisionGroups(GROUP_VEHICLE);
    world.createCollider(lowerDesc, chassisBody);

    const cabinDesc = RAPIER.ColliderDesc.roundCuboid(hx * 0.68, 0.18, hz * 0.42, 0.08)
      .setTranslation(0, 0.84, -0.06)
      .setMass(2)
      .setFriction(0.08)
      .setRestitution(0.04)
      .setCollisionGroups(GROUP_VEHICLE);
    world.createCollider(cabinDesc, chassisBody);

    const vc = world.createVehicleController(chassisBody);
    vc.indexUpAxis = 1;
    if ('setIndexForwardAxis' in vc) {
      vc.setIndexForwardAxis = 2;
    } else {
      vc.indexForwardAxis = 2;
    }

    const r = carSpec.wheelRadius || 0.36;
    const restLen = carSpec.suspensionRest || 0.28;
    const eqSag = 9.81 / (4 * (carSpec.suspensionStiffness || 42));
    const connY = r + restLen - eqSag;
    const halfTrack = carSpec.trackHalfWidth || 0.85;
    const halfWb = (carSpec.wheelBase || 2.68) * 0.5;

    const wheelPts = [
      { x: halfTrack, y: connY, z: halfWb },   // Front Left
      { x: -halfTrack, y: connY, z: halfWb },  // Front Right
      { x: halfTrack, y: connY, z: -halfWb },  // Rear Left
      { x: -halfTrack, y: connY, z: -halfWb }, // Rear Right
    ];

    const suspDir = { x: 0, y: -1, z: 0 };
    const axleCs = { x: -1, y: 0, z: 0 };

    wheelPts.forEach((pt, idx) => {
      vc.addWheel(pt, suspDir, axleCs, restLen, r);
      vc.setWheelMaxSuspensionTravel(idx, 0.22);
      vc.setWheelSuspensionStiffness(idx, carSpec.suspensionStiffness || 42);
      vc.setWheelSuspensionCompression(idx, carSpec.suspensionDamping || 4.4);
      vc.setWheelSuspensionRelaxation(idx, (carSpec.suspensionDamping || 4.4) * 1.15);
      vc.setWheelMaxSuspensionForce(idx, carSpec.massKg * 28);
      vc.setWheelFrictionSlip(idx, idx < 2 ? 2.15 : 2.25);
      vc.setWheelSideFrictionStiffness(idx, 1.0);
    });

    const entry = {
      spec: carSpec,
      chassisBody,
      vc,
      eqSag,
      restLen,
      spawnSlot: { ...spawnSlot },
      steerAngle: 0,
      throttleInput: 0,
      nitro: 100,
      boosting: false,
      offTrack: false,
      gear: 1,
      rpm: 950,
      speedMs: 0,
      actualSpeedMs: 0,
      collisionImpact: 0,
      lastSampleIdx: 0,
      prevSpeedMs: 0,
      prevForwardSpeed: 0,
      prevPos: new THREE.Vector3(spawnSlot.x, startY, spawnSlot.z),
      currPos: new THREE.Vector3(spawnSlot.x, startY, spawnSlot.z),
      prevQuat: new THREE.Quaternion(0, Math.sin(spawnSlot.yaw * 0.5), 0, Math.cos(spawnSlot.yaw * 0.5)),
      currQuat: new THREE.Quaternion(0, Math.sin(spawnSlot.yaw * 0.5), 0, Math.cos(spawnSlot.yaw * 0.5)),
      controls: { throttle: 0, steer: 0, handbrake: false, nitro: false },
      setControls(next) {
        this.controls.throttle = next.throttle ?? 0;
        this.controls.steer = next.steer ?? 0;
        this.controls.handbrake = Boolean(next.handbrake);
        this.controls.nitro = Boolean(next.nitro);
      },
      resetToPose(pose) {
        const y = (pose.y ?? 0) + 0.06;
        chassisBody.setTranslation({ x: pose.x, y, z: pose.z }, true);
        chassisBody.setRotation(yawToQuat(pose.yaw), true);
        chassisBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
        chassisBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
        this.controls.throttle = 0;
        this.controls.steer = 0;
        this.controls.handbrake = false;
        this.controls.nitro = false;
        this.throttleInput = 0;
        for (let i = 0; i < 4; i += 1) {
          vc.setWheelSteering(i, 0);
          vc.setWheelEngineForce(i, 0);
          vc.setWheelBrake(i, 0);
        }
        this.steerAngle = 0;
        this.speedMs = 0;
        this.prevForwardSpeed = 0;
        this.actualSpeedMs = 0;
        this.collisionImpact = 0;
        this.nitro = 100;
        this.prevPos.set(pose.x, y, pose.z);
        this.currPos.set(pose.x, y, pose.z);
        const q = yawToQuat(pose.yaw);
        this.prevQuat.set(q.x, q.y, q.z, q.w);
        this.currQuat.set(q.x, q.y, q.z, q.w);
      },
      getInterpolatedPose(alpha, outPos, outQuat) {
        outPos.lerpVectors(this.prevPos, this.currPos, alpha);
        outQuat.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
      },
      getWheelRotations() {
        return [
          vc.wheelRotation(0) ?? 0,
          vc.wheelRotation(1) ?? 0,
          vc.wheelRotation(2) ?? 0,
          vc.wheelRotation(3) ?? 0,
        ];
      },
      getWheelSuspensionOffsets() {
        const res = [];
        for (let i = 0; i < 4; i += 1) {
          const len = vc.wheelSuspensionLength(i);
          if (len === null || len === undefined || !vc.wheelIsInContact(i)) {
            res.push(-0.04);
          } else {
            res.push(Math.max(-0.09, Math.min(0.09, (this.restLen - this.eqSag) - len)));
          }
        }
        return res;
      },
    };

    vehicles.push(entry);
    return entry;
  }

  function applyVehicleControl(entry, dt) {
    const { chassisBody, vc, spec, controls } = entry;
    const t = chassisBody.translation();
    const r = chassisBody.rotation();
    _tmpQuat.set(r.x, r.y, r.z, r.w);
    _tmpForward.set(0, 0, 1).applyQuaternion(_tmpQuat).normalize();

    const lv = chassisBody.linvel();
    _tmpVec.set(lv.x, lv.y, lv.z);
    const forwardSpeed = _tmpVec.dot(_tmpForward);
    const longAccel = (forwardSpeed - entry.prevForwardSpeed) / Math.max(0.008, dt);
    entry.prevForwardSpeed = forwardSpeed;
    entry.actualSpeedMs = _tmpVec.length();
    entry.speedMs = forwardSpeed;

    const surfInfo = circuit.getSurfaceInfoAt
      ? circuit.getSurfaceInfoAt(t.x, t.z, entry.lastSampleIdx)
      : (() => {
          const nst = circuit.getNearestSample(t.x, t.z, entry.lastSampleIdx);
          const lat = Math.hypot(t.x - nst.sample.point.x, t.z - nst.sample.point.z);
          return {
            surface: lat > circuit.roadHalfWidth + 0.45 ? 'grass' : 'asphalt',
            offTrack: lat > circuit.roadHalfWidth + 0.45,
            nearest: nst,
            barrierHW: circuit.barrierHalfWidth,
          };
        })();
    entry.lastSampleIdx = surfInfo.nearest.index;
    entry.surfaceType = surfInfo.surface;
    const isOffTrack = surfInfo.offTrack;
    const isGravel = surfInfo.surface === 'gravel';
    const isRunoff = surfInfo.surface === 'runoff_green';
    const isKerb = surfInfo.surface === 'kerb';
    entry.offTrack = isOffTrack;

    const rightX = _tmpRight.set(1, 0, 0).applyQuaternion(_tmpQuat);
    const latSpeed = _tmpVec.x * rightX.x + _tmpVec.z * rightX.z;
    const signedSlip = Math.atan2(latSpeed, Math.max(2.5, Math.abs(forwardSpeed)));
    const absSlip = Math.abs(signedSlip);
    const counterSteering = controls.steer * signedSlip > 0.005 && absSlip > 0.14;

    // Speed-sensitive steering limit with extra counter-steer lock during active drifts
    const speedRatio = Math.min(1, Math.abs(forwardSpeed) / 60);
    const driftSteerBonus = counterSteering ? Math.min(0.18, absSlip * 0.34) : (controls.handbrake ? 0.08 : 0);
    const maxSteer = Math.min(0.68, 0.56 - speedRatio * 0.34 + driftSteerBonus);
    const targetSteer = controls.steer * maxSteer;
    const steerRate = 1 - Math.exp(-(counterSteering ? 12.0 : 9.5) * dt);
    entry.steerAngle += (targetSteer - entry.steerAngle) * steerRate;
    vc.setWheelSteering(0, entry.steerAngle);
    vc.setWheelSteering(1, entry.steerAngle);

    const canBoost = controls.nitro && controls.throttle > 0.1 && entry.nitro > 1;
    entry.boosting = canBoost;
    if (canBoost) {
      entry.nitro = Math.max(0, entry.nitro - 24 * dt);
    } else {
      entry.nitro = Math.min(100, entry.nitro + 7.5 * dt);
    }

    const gearInfo = computeGearAndRpm(forwardSpeed, spec, canBoost);
    entry.gear = gearInfo.gear;
    entry.rpm = gearInfo.rpm;

    const gearIdx = typeof gearInfo.gear === 'number' ? gearInfo.gear : 1;
    const gearRatio = (spec.gearRatios && spec.gearRatios[gearIdx]) || 1.5;
    const ratioBoost = 0.72 + Math.min(0.42, gearRatio * 0.14);

    const boostMult = canBoost ? 1.24 : 1.0;
    const surfaceSpeedCap = isGravel ? 0.48 : isRunoff ? 0.88 : isOffTrack ? 0.68 : isKerb ? 0.98 : 1.0;
    const maxSpd = spec.maxSpeedMs * surfaceSpeedCap * (canBoost ? 1.08 : 1.0);
    const speedCapFactor = Math.max(0, 1 - Math.max(0, forwardSpeed - maxSpd * 0.74) / (maxSpd * 0.3));

    // Traction Control reduces wheelspin torque when steering sharply at power (disabled during manual handbrake drift)
    const lateralSlipDemand = Math.abs(entry.steerAngle) * Math.max(0, forwardSpeed / 30);
    const tcTorqueCut = tractionControl && !controls.handbrake ? Math.max(0.76, 1 - lateralSlipDemand * 0.28) : 1.0;

    let driveForce = 0;
    let brakeImpulse = 0;

    // Progressive drift state ramps smoothly on manual handbrake or sustained TC-OFF full-lock power-oversteer
    const wantsDrift =
      (Boolean(controls.handbrake) && forwardSpeed > 5.5) ||
      (!tractionControl && Math.abs(entry.steerAngle) > 0.18 && controls.throttle > 0.65 && forwardSpeed > 16);
    const driftRampRate = wantsDrift ? 11.0 : 5.5;
    entry.driftFactor = (entry.driftFactor || 0) + ((wantsDrift ? 1 : 0) - (entry.driftFactor || 0)) * (1 - Math.exp(-driftRampRate * dt));
    const driftFactor = entry.driftFactor;
    const activeThrottleDrift = Boolean(controls.handbrake) && controls.throttle > 0.15 && forwardSpeed > 5.5;

    if (controls.throttle > 0.05) {
      const driftTorqueBoost = activeThrottleDrift ? 1 + 0.45 * driftFactor : !tractionControl && driftFactor > 0.2 ? 1 + 0.18 * driftFactor : 1.0;
      driveForce = spec.engineForce * controls.throttle * boostMult * ratioBoost * tcTorqueCut * speedCapFactor * driftTorqueBoost;
      entry.throttleInput = controls.throttle;
    } else if (controls.throttle < -0.05) {
      if (forwardSpeed > 1.6) {
        brakeImpulse = (spec.brakeForce || 90) * Math.abs(controls.throttle);
      } else {
        const revFactor = forwardSpeed > -16 ? 1 : 0;
        driveForce = -spec.engineForce * 0.44 * Math.abs(controls.throttle) * revFactor;
      }
      entry.throttleInput = controls.throttle;
    } else {
      entry.throttleInput = 0;
    }

    vc.setWheelEngineForce(0, driveForce * 0.35);
    vc.setWheelEngineForce(1, driveForce * 0.35);
    vc.setWheelEngineForce(2, driveForce * 0.65);
    vc.setWheelEngineForce(3, driveForce * 0.65);

    const frontBrake = brakeImpulse;
    // Brief initiation brake nip under throttle until rear steps out; full rear brake only when off-throttle
    const handbrakeBrake = activeThrottleDrift
      ? (absSlip < 0.16 ? (spec.brakeForce || 90) * 0.22 : 0)
      : (spec.brakeForce || 90) * 1.1;
    const rearBrake = controls.handbrake ? handbrakeBrake : brakeImpulse * 0.85;
    vc.setWheelBrake(0, frontBrake);
    vc.setWheelBrake(1, frontBrake);
    vc.setWheelBrake(2, rearBrake);
    vc.setWheelBrake(3, rearBrake);

    const gripSurface = isGravel ? 0.54 : isRunoff ? 0.86 : isOffTrack ? 0.66 : isKerb ? 0.94 : 1.0;
    const baseSide = (spec.sideGrip || 3.1) * 0.44 * gripSurface;
    const tcOffSlideCut = tractionControl ? 0 : Math.min(0.18, Math.abs(entry.steerAngle) * Math.max(0, controls.throttle) * 0.36);
    const rearGripScale = tractionControl ? 1.06 : 0.88 - tcOffSlideCut;
    const frontStiff = baseSide * (1.02 + 0.08 * driftFactor);
    const rearDriftStiff = controls.handbrake ? baseSide * 0.48 : baseSide * (rearGripScale - 0.18 * driftFactor);
    const rearStiff = baseSide * rearGripScale + (rearDriftStiff - baseSide * rearGripScale) * driftFactor;
    vc.setWheelSideFrictionStiffness(0, frontStiff);
    vc.setWheelSideFrictionStiffness(1, frontStiff);
    vc.setWheelSideFrictionStiffness(2, rearStiff);
    vc.setWheelSideFrictionStiffness(3, rearStiff);

    // Weight transfer approximation shifts grip forward during braking & rear during acceleration
    const weightTransfer = Math.max(-0.28, Math.min(0.28, longAccel * 0.018));
    const slipBaseFront = isGravel ? 1.35 : isRunoff ? 1.95 : isOffTrack ? 1.55 : isKerb ? 2.08 : 2.2;
    const slipBaseRear = isGravel
      ? 1.32
      : isRunoff
        ? 1.92
        : isOffTrack
          ? 1.55
          : tractionControl
            ? 2.3
            : 1.9 - tcOffSlideCut * 1.4;
    const slipFront = Math.max(1.15, slipBaseFront - weightTransfer + 0.08 * driftFactor);
    const targetSlipRear = controls.handbrake ? 1.08 : slipBaseRear - 0.35 * driftFactor + weightTransfer;
    const slipRear = Math.max(0.95, (slipBaseRear + weightTransfer) + (targetSlipRear - (slipBaseRear + weightTransfer)) * driftFactor);
    vc.setWheelFrictionSlip(0, slipFront);
    vc.setWheelFrictionSlip(1, slipFront);
    vc.setWheelFrictionSlip(2, slipRear);
    vc.setWheelFrictionSlip(3, slipRear);

    // Aerodynamic downforce + surface rolling drag (gravel sink resistance slows wide cars safely)
    const speedSq = lv.x * lv.x + lv.z * lv.z;
    const dragK = isGravel ? 3.5 : isRunoff ? 0.65 : isOffTrack ? 1.6 : 0.36;
    const downforce = -(spec.downforceCoeff || 2.3) * speedSq;
    // Sustain forward drive carry during active throttle drift so cornering scrub doesn't stall speed
    const driftCarry =
      activeThrottleDrift && absSlip > 0.18 && forwardSpeed < maxSpd * 0.62 && !isOffTrack
        ? (spec.massKg || 1260) * 2.8 * driftFactor * controls.throttle * dt
        : 0;
    chassisBody.applyImpulse(
      {
        x: (-lv.x * Math.sqrt(speedSq) * dragK * dt) + _tmpForward.x * driftCarry,
        y: downforce * dt,
        z: (-lv.z * Math.sqrt(speedSq) * dragK * dt) + _tmpForward.z * driftCarry,
      },
      true
    );

    vc.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, WHEEL_RAY_MASK);

    // Controlled drift yaw-rate limiter & self-aligning slip stabilizer (holds smooth 18-32deg slides, zero spin-outs)
    if (forwardSpeed > 4.5 && (driftFactor > 0.02 || absSlip > 0.16) && (vc.wheelIsInContact(2) || vc.wheelIsInContact(3))) {
      const av = chassisBody.angvel();
      const maxDriftYaw = 1.28;
      const clampedSteerYaw = Math.max(-maxDriftYaw, Math.min(maxDriftYaw, controls.steer * (0.88 + 0.26 * driftFactor)));
      const driftTargetMaxSlip = controls.handbrake ? 0.42 : 0.36;
      const excessSlip = Math.max(0, absSlip - driftTargetMaxSlip);
      const slipRestoreYaw = Math.sign(signedSlip) * Math.min(3.2, excessSlip * 6.4);
      const selfAlignYaw = !controls.handbrake && Math.abs(controls.steer) < 0.25 ? signedSlip * 3.4 : 0;
      const targetYaw = clampedSteerYaw + slipRestoreYaw + selfAlignYaw;
      const yawDampRate = controls.handbrake ? 11.5 : absSlip > 0.26 ? 13.0 : 5.5;
      const blend = 1 - Math.exp(-yawDampRate * dt);
      const newYaw = Math.max(-maxDriftYaw * 1.15, Math.min(maxDriftYaw * 1.15, av.y + (targetYaw - av.y) * blend));
      chassisBody.setAngvel({ x: av.x, y: newYaw, z: av.z }, true);
    }
  }

  function stepFixed(dt = 1 / 60) {
    for (const v of vehicles) {
      const p = v.chassisBody.translation();
      const q = v.chassisBody.rotation();
      v.prevPos.set(p.x, p.y, p.z);
      v.prevQuat.set(q.x, q.y, q.z, q.w);
      v.prevSpeedMs = v.actualSpeedMs;
      applyVehicleControl(v, dt);
    }

    world.step();

    for (const v of vehicles) {
      const p = v.chassisBody.translation();
      const q = v.chassisBody.rotation();
      const lv = v.chassisBody.linvel();
      const av = v.chassisBody.angvel();

      // Update live post-step speed accurately from actual rigid body velocity
      const postSpeed = Math.hypot(lv.x, lv.y, lv.z);
      const speedDrop = v.prevSpeedMs - postSpeed;
      v.collisionImpact = speedDrop > 6.5 ? speedDrop : Math.max(0, v.collisionImpact - 18 * dt);
      v.actualSpeedMs = postSpeed;

      _tmpQuat.set(q.x, q.y, q.z, q.w);
      _tmpForward.set(0, 0, 1).applyQuaternion(_tmpQuat);
      _tmpVec.set(1, 0, 0).applyQuaternion(_tmpQuat);
      const forwardSpeed = lv.x * _tmpForward.x + lv.z * _tmpForward.z;
      const latSpeed = lv.x * _tmpVec.x + lv.z * _tmpVec.z;
      const safeDt = Math.max(0.008, dt);
      const prevFwd = v._prevForwardSpeed ?? forwardSpeed;
      const prevLat = v._prevLatSpeed ?? latSpeed;
      v._prevForwardSpeed = forwardSpeed;
      v._prevLatSpeed = latSpeed;
      const rawLongAccel = Math.max(-35, Math.min(35, (forwardSpeed - prevFwd) / safeDt));
      const rawLatAccel = Math.max(-35, Math.min(35, (latSpeed - prevLat) / safeDt + forwardSpeed * av.y));
      v.longAccel = (v.longAccel || 0) * 0.65 + rawLongAccel * 0.35;
      v.latAccel = (v.latAccel || 0) * 0.65 + rawLatAccel * 0.35;
      v.braking = (v.controls.throttle < -0.08 && forwardSpeed > 1.8) || (Boolean(v.controls.handbrake) && v.controls.throttle <= 0.15 && postSpeed > 2.0);
      const slipAngle = Math.atan2(Math.abs(latSpeed), Math.max(2.2, Math.abs(forwardSpeed)));
      v.drifting = (Math.abs(latSpeed) > 2.4 || (Boolean(v.controls.handbrake) && Math.abs(v.steerAngle) > 0.06)) && postSpeed > 7.5;
      v.wheelSlip = Math.min(2.0, slipAngle * 2.2 + (v.controls.handbrake && postSpeed > 4.0 ? 0.72 : 0) + (v.braking && postSpeed > 20 ? 0.28 : 0));
      if (!v.worldVel) v.worldVel = { x: 0, y: 0, z: 0 };
      v.worldVel.x = lv.x;
      v.worldVel.y = lv.y;
      v.worldVel.z = lv.z;

      // Prevent collisions from launching cars skyward or inducing barrel-rolls
      const nearest = circuit.getNearestSample(p.x, p.z, v.lastSampleIdx);
      const trackY = nearest.sample.point.y;
      if (lv.y > 2.6 || Math.abs(av.x) > 1.8 || Math.abs(av.z) > 1.8) {
        v.chassisBody.setLinvel({ x: lv.x, y: Math.min(2.6, lv.y), z: lv.z }, true);
        v.chassisBody.setAngvel({ x: av.x * 0.45, y: av.y, z: av.z * 0.45 }, true);
      }

      // Guard airborne bottom-out so flipped/airborne chassis never passes beneath track surface
      if (!v.vc.wheelIsInContact(0) && !v.vc.wheelIsInContact(2)) {
        const minSurfaceY = circuit.getGroundHeightAt
          ? circuit.getGroundHeightAt(p.x, p.z, nearest.index)
          : trackY;
        if (p.y < minSurfaceY + 0.02) {
          v.chassisBody.setTranslation({ x: p.x, y: minSurfaceY + 0.02, z: p.z }, true);
          if (lv.y < 0) v.chassisBody.setLinvel({ x: lv.x, y: 0, z: lv.z }, true);
        }
      }

      // Auto-recover if car inverted or vaulted past variable barrier boundary
      const qTilt = q.x * q.x + q.z * q.z;
      const dxLat = p.x - nearest.sample.point.x;
      const dzLat = p.z - nearest.sample.point.z;
      const sideSign = dxLat * nearest.sample.right.x + dzLat * nearest.sample.right.z >= 0 ? 1 : -1;
      const wallLim = nearest.sample.getBarrierHalfWidth
        ? nearest.sample.getBarrierHalfWidth(sideSign)
        : circuit.barrierHalfWidth;
      const latDist = Math.hypot(dxLat, dzLat);
      if (qTilt > 0.24 || p.y < trackY - 2.0 || latDist > wallLim + 4.5) {
        const s = nearest.sample;
        v.resetToPose({
          x: s.point.x,
          y: s.point.y + 0.08,
          z: s.point.z,
          yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z),
        });
        continue;
      }

      v.currPos.set(p.x, p.y, p.z);
      v.currQuat.set(q.x, q.y, q.z, q.w);
    }
  }

  return {
    world,
    vehicles,
    setTractionControl(enabled) {
      tractionControl = Boolean(enabled);
      return tractionControl;
    },
    getTractionControl() {
      return tractionControl;
    },
    addVehicle,
    removeVehicle(entry) {
      const idx = vehicles.indexOf(entry);
      if (idx !== -1) vehicles.splice(idx, 1);
      if (entry?.vc) world.removeVehicleController(entry.vc);
      if (entry?.chassisBody) world.removeRigidBody(entry.chassisBody);
    },
    raycastEnvironment(origin, dir, maxToi = 12) {
      const ray = new RAPIER.Ray(origin, dir);
      const hit = world.castRay(ray, maxToi, true, undefined, CAMERA_RAY_MASK);
      return hit ? hit.timeOfImpact : null;
    },
    stepFixed,
    destroy() {
      world.free();
    },
  };
}
