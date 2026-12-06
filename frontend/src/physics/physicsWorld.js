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
const _tmpWheelWorld = new THREE.Vector3();

function yawToQuat(yaw) {
  const half = yaw * 0.5;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
}

/**
 * Appends a watertight 3D closed-box barrier prism across a polyline of cross-sections
 * [start..end] along (centerX, centerY, centerZ) with outward normal dir (dx, dz).
 */
function appendClosedBarrierPrism(verts, indices, ringPts, closeLoop = false) {
  const mCount = ringPts.length;
  if (mCount < 2) return;
  const baseVert = verts.length / 3;
  const halfThick = 0.225;

  for (let m = 0; m < mCount; m += 1) {
    const pt = ringPts[m];
    const inX = pt.x - pt.outX * halfThick;
    const inZ = pt.z - pt.outZ * halfThick;
    const outX = pt.x + pt.outX * halfThick;
    const outZ = pt.z + pt.outZ * halfThick;
    const y0 = pt.y0;
    const y1 = pt.y1;
    // 0: inner bottom, 1: inner top, 2: outer top, 3: outer bottom
    verts.push(
      inX, y0, inZ,
      inX, y1, inZ,
      outX, y1, outZ,
      outX, y0, outZ
    );
  }

  const segCount = closeLoop ? mCount : mCount - 1;
  // Determine prism winding orientation from cross-product of tangent(m=0->1) and up
  const p0 = ringPts[0];
  const p1 = ringPts[1 % mCount];
  const tx = p1.x - p0.x;
  const tz = p1.z - p0.z;
  // In XZ: (T x +Y) = (-tz, 0, tx). Compare dot with outward vector p0.out
  const flipWinding = (-tz * p0.outX + tx * p0.outZ) < 0;

  for (let m = 0; m < segCount; m += 1) {
    const mNext = closeLoop ? (m + 1) % mCount : m + 1;
    const v0 = baseVert + m * 4;
    const v1 = baseVert + mNext * 4;
    // Faces: inner (0-1), top (1-2), outer (2-3), bottom (3-0)
    for (let f = 0; f < 4; f += 1) {
      const fNext = (f + 1) % 4;
      const a = v0 + f;
      const b = v0 + fNext;
      const c = v1 + f;
      const d = v1 + fNext;
      if (!flipWinding) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  if (!closeLoop) {
    const s0 = baseVert;
    const e0 = baseVert + (mCount - 1) * 4;
    if (!flipWinding) {
      indices.push(s0, s0 + 2, s0 + 1, s0, s0 + 3, s0 + 2);
      indices.push(e0, e0 + 1, e0 + 2, e0, e0 + 2, e0 + 3);
    } else {
      indices.push(s0, s0 + 1, s0 + 2, s0, s0 + 2, s0 + 3);
      indices.push(e0, e0 + 2, e0 + 1, e0, e0 + 3, e0 + 2);
    }
  }
}

function buildBarrierWallTrimesh(samples, defaultHalfWidth, sideSign) {
  const verts = [];
  const indices = [];
  const n = samples.length;

  const isActive = (idx) => {
    const s = samples[idx];
    return !s.isBarrierSuppressed?.(sideSign) && !s.isPitOpening?.(sideSign);
  };

  let allActive = true;
  for (let i = 0; i < n; i += 1) {
    if (!isActive(i)) {
      allActive = false;
      break;
    }
  }

  const makeRingPt = (idx) => {
    const s = samples[idx % n];
    const hw = s.getBarrierHalfWidth ? s.getBarrierHalfWidth(sideSign) : defaultHalfWidth;
    const br = s.bankedRight || s.right;
    const x = s.point.x + br.x * sideSign * hw;
    const yBase = s.point.y + br.y * sideSign * hw;
    const z = s.point.z + br.z * sideSign * hw;
    return {
      x,
      z,
      y0: yBase - 1.2,
      y1: yBase + 3.4,
      outX: s.right.x * sideSign,
      outZ: s.right.z * sideSign,
    };
  };

  if (allActive) {
    const ringPts = [];
    for (let i = 0; i < n; i += 1) {
      ringPts.push(makeRingPt(i));
    }
    appendClosedBarrierPrism(verts, indices, ringPts, true);
  } else {
    // Partition closed loop cleanly starting at an inactive gap so wrap-around runs stay intact
    let startGap = 0;
    while (startGap < n && isActive(startGap)) startGap += 1;
    let run = [];
    for (let offset = 0; offset <= n; offset += 1) {
      const idx = (startGap + offset) % n;
      if (isActive(idx) && offset < n) {
        run.push(makeRingPt(idx));
      } else if (run.length >= 2) {
        appendClosedBarrierPrism(verts, indices, run, false);
        run = [];
      } else {
        run = [];
      }
    }
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
  };
}

function buildPitOuterBarrierTrimesh(pitSamples, roadSamples) {
  if (!pitSamples || pitSamples.length < 2) return null;
  const verts = [];
  const indices = [];
  const clearSq = 10.5 * 10.5;
  let run = [];

  for (let p = 0; p < pitSamples.length; p += 1) {
    const ps = pitSamples[p];
    const wx = ps.point.x - ps.right.x * 3.85;
    const wz = ps.point.z - ps.right.z * 3.85;
    let clearOfMain = true;
    for (let k = 0; k < roadSamples.length; k += 1) {
      const a = roadSamples[k].point;
      if ((wx - a.x) ** 2 + (wz - a.z) ** 2 > 900) continue;
      const b = roadSamples[(k + 1) % roadSamples.length].point;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((wx - a.x) * dx + (wz - a.z) * dz) / lenSq)) : 0;
      if ((wx - (a.x + dx * t)) ** 2 + (wz - (a.z + dz * t)) ** 2 < clearSq) {
        clearOfMain = false;
        break;
      }
    }
    if (clearOfMain) {
      run.push({
        x: wx,
        z: wz,
        y0: ps.point.y - 1.2,
        y1: ps.point.y + 3.0,
        outX: -ps.right.x,
        outZ: -ps.right.z,
      });
    } else {
      if (run.length >= 2) appendClosedBarrierPrism(verts, indices, run, false);
      run = [];
    }
  }
  if (run.length >= 2) appendClosedBarrierPrism(verts, indices, run, false);
  if (!indices.length) return null;
  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
  };
}

/**
 * Fixed-60Hz Rapier3D physics world with Continuous Collision Detection (CCD),
 * beveled roundCuboid + cabin compound vehicle colliders, road/verge/green/gravel/terrain trimeshes,
 * watertight 3D Armco/pit barrier walls, 4-wheel raycast suspension, gear-ratio torque, and Traction Control.
 */
export async function createPhysicsWorld(circuit) {
  await RAPIER.init();

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const vehicles = [];
  const remoteVehicles = [];
  let tractionControl = true;

  // Fallback deep safety ground plane well below all terrain depressions & Turn 1 valley
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(40, -6.0, -300));
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(1200, 1.0, 1200)
      .setFriction(0.75)
      .setCollisionGroups(GROUP_GROUND),
    groundBody
  );

  // Track tarmac, partitioned shoulder verge, beveled kerbs, green runoff, gravel traps, pit lane & terrain trimeshes
  const trackBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const surf = circuit.getTrackSurfaceGeometryData();
  if (surf?.terrainPos && surf?.terrainIdx && surf.terrainIdx.length >= 3) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.terrainPos), new Uint32Array(surf.terrainIdx))
        .setFriction(0.72)
        .setRestitution(0.0)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.vergePos && surf?.vergeIdx && surf.vergeIdx.length >= 3) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.vergePos), new Uint32Array(surf.vergeIdx))
        .setFriction(0.84)
        .setRestitution(0.0)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.roadPos && surf?.roadIdx && surf.roadIdx.length >= 3) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.roadPos), new Uint32Array(surf.roadIdx))
        .setFriction(1.45)
        .setRestitution(0.0)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.pitPos && surf?.pitIdx && surf.pitIdx.length >= 3) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.pitPos), new Uint32Array(surf.pitIdx))
        .setFriction(1.35)
        .setRestitution(0.0)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.kerbPos && surf?.kerbIdx && surf.kerbIdx.length >= 3) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.kerbPos), new Uint32Array(surf.kerbIdx))
        .setFriction(1.22)
        .setRestitution(0.0)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.greenPos && surf?.greenIdx && surf.greenIdx.length >= 3) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.greenPos), new Uint32Array(surf.greenIdx))
        .setFriction(1.06)
        .setRestitution(0.0)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }
  if (surf?.gravelPos && surf?.gravelIdx && surf.gravelIdx.length >= 3) {
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(surf.gravelPos), new Uint32Array(surf.gravelIdx))
        .setFriction(0.56)
        .setRestitution(0.0)
        .setCollisionGroups(GROUP_GROUND),
      trackBody
    );
  }

  // Watertight inner & outer variable safety barrier collision walls + outer south pit wall
  const wallBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  for (const side of [-1, 1]) {
    const wallMesh = buildBarrierWallTrimesh(circuit.samples, circuit.barrierHalfWidth, side);
    if (wallMesh.indices.length >= 3) {
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(wallMesh.vertices, wallMesh.indices)
          .setFriction(0.06)
          .setRestitution(0.04)
          .setCollisionGroups(GROUP_WALLS),
        wallBody
      );
    }
  }
  if (circuit.pitSamples && circuit.pitSamples.length > 1) {
    const pitOuterWall = buildPitOuterBarrierTrimesh(circuit.pitSamples, circuit.samples);
    if (pitOuterWall) {
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(pitOuterWall.vertices, pitOuterWall.indices)
          .setFriction(0.06)
          .setRestitution(0.04)
          .setCollisionGroups(GROUP_WALLS),
        wallBody
      );
    }
  }

  // Pit dividing wall (strictly X = -66..+76 leaving Pit Entry/Exit open) + pit garage + grandstand structural safety colliders
  const staticStructures = [
    [5, 1.4, 119.2, 71, 1.6, 0.45],     // Pit wall (-66..+76, clear of Pit Entry/Exit ramps)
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
      wheelLocalPts: wheelPts,
      wheelSurfaces: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
      _chassisSurfOut: { nearest: {}, projection: {}, _pitTmp: {} },
      _wheelSurfOut: [
        { nearest: {}, projection: {}, _pitTmp: {} },
        { nearest: {}, projection: {}, _pitTmp: {} },
        { nearest: {}, projection: {}, _pitTmp: {} },
        { nearest: {}, projection: {}, _pitTmp: {} },
      ],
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
      pendingCollisionEvents: [],
      remoteImpactCooldowns: new Map(),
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

  function addRemoteVehicle(playerId, carSpec, pose = {}) {
    const startY = (pose.y ?? 0) + 0.06;
    const initQ = pose.quat || yawToQuat(pose.yaw || 0);
    const rbDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(pose.x ?? 0, startY, pose.z ?? 108)
      .setRotation({ x: initQ.x ?? 0, y: initQ.y ?? 0, z: initQ.z ?? 0, w: initQ.w ?? 1 });

    const chassisBody = world.createRigidBody(rbDesc);
    const [hx, hy, hz] = carSpec.chassisHalfExtents || [1.10, 0.25, 2.34];
    const lowerCol = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(hx - 0.1, Math.min(0.22, hy), hz - 0.1, 0.1)
        .setTranslation(0, 0.45, 0)
        .setFriction(0.06)
        .setRestitution(0.08)
        .setCollisionGroups(GROUP_VEHICLE),
      chassisBody
    );
    const cabinCol = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(hx * 0.68, 0.18, hz * 0.42, 0.08)
        .setTranslation(0, 0.84, -0.06)
        .setFriction(0.06)
        .setRestitution(0.08)
        .setCollisionGroups(GROUP_VEHICLE),
      chassisBody
    );

    const entry = {
      playerId,
      spec: carSpec,
      chassisBody,
      colliders: [lowerCol, cabinCol],
      enabled: true,
      currPos: new THREE.Vector3(pose.x ?? 0, startY, pose.z ?? 108),
      currQuat: new THREE.Quaternion(initQ.x ?? 0, initQ.y ?? 0, initQ.z ?? 0, initQ.w ?? 1),
      worldVel: { x: 0, y: 0, z: 0 },
      targetPos: new THREE.Vector3(pose.x ?? 0, startY, pose.z ?? 108),
      targetQuat: new THREE.Quaternion(initQ.x ?? 0, initQ.y ?? 0, initQ.z ?? 0, initQ.w ?? 1),
      hasPendingTarget: false,
      setTarget(pos, quat, vel = null, enabled = true) {
        this.targetPos.set(pos.x, pos.y + 0.02, pos.z);
        this.targetQuat.set(quat.x, quat.y, quat.z, quat.w).normalize();
        if (vel) {
          this.worldVel.x = vel.x || 0;
          this.worldVel.y = vel.y || 0;
          this.worldVel.z = vel.z || 0;
        }
        this.hasPendingTarget = true;
        if (this.enabled !== Boolean(enabled)) {
          this.setEnabled(enabled);
        }
      },
      setEnabled(flag) {
        const next = Boolean(flag);
        this.enabled = next;
        for (const col of this.colliders) {
          col.setSensor(!next);
        }
      },
    };
    remoteVehicles.push(entry);
    return entry;
  }

  function removeRemoteVehicle(entry) {
    if (!entry) return;
    const idx = remoteVehicles.indexOf(entry);
    if (idx !== -1) remoteVehicles.splice(idx, 1);
    if (entry.chassisBody) {
      try {
        world.removeRigidBody(entry.chassisBody);
      } catch {
        // Ignore if already removed
      }
      entry.chassisBody = null;
      entry.colliders = [];
    }
  }

  function applyExternalCollisionImpulse(entry, impact = {}) {
    if (!entry?.chassisBody) return 0;
    const lv = entry.chassisBody.linvel();
    const av = entry.chassisBody.angvel();
    const dvx = Math.max(-22, Math.min(22, Number(impact.dvx) || 0));
    const dvz = Math.max(-22, Math.min(22, Number(impact.dvz) || 0));
    const yawDelta = Math.max(-1.8, Math.min(1.8, Number(impact.yawDelta) || 0));
    const nextVx = Math.max(-95, Math.min(95, lv.x + dvx));
    const nextVz = Math.max(-95, Math.min(95, lv.z + dvz));
    entry.chassisBody.setLinvel({ x: nextVx, y: Math.min(1.6, lv.y), z: nextVz }, true);
    entry.chassisBody.setAngvel({ x: av.x * 0.5, y: av.y + yawDelta, z: av.z * 0.5 }, true);
    const strength = Math.max(0, Math.min(45, Number(impact.strength) || Math.hypot(dvx, dvz)));
    entry.collisionImpact = Math.max(entry.collisionImpact || 0, strength);
    return strength;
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
      ? circuit.getSurfaceInfoAt(t.x, t.z, entry.lastSampleIdx, entry._chassisSurfOut)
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

    let wheelGravelCount = 0;
    let wheelOffTrackCount = 0;
    let wheelDragSum = 0;
    const wPts = entry.wheelLocalPts;
    for (let w = 0; w < 4; w += 1) {
      let wSurface = surfInfo.surface;
      if (circuit.getSurfaceInfoAt && wPts) {
        const lp = wPts[w];
        _tmpWheelWorld.set(lp.x, 0, lp.z).applyQuaternion(_tmpQuat);
        const wInfo = circuit.getSurfaceInfoAt(
          t.x + _tmpWheelWorld.x,
          t.z + _tmpWheelWorld.z,
          entry.lastSampleIdx,
          entry._wheelSurfOut[w]
        );
        wSurface = wInfo.surface;
      }
      entry.wheelSurfaces[w] = wSurface;
      if (wSurface === 'gravel') {
        wheelGravelCount += 1;
        wheelOffTrackCount += 1;
        wheelDragSum += 3.5;
      } else if (wSurface === 'runoff_green') {
        wheelOffTrackCount += 1;
        wheelDragSum += 0.65;
      } else if (wSurface === 'grass') {
        wheelOffTrackCount += 1;
        wheelDragSum += 1.6;
      } else {
        wheelDragSum += 0.36;
      }
    }
    const avgWheelDragK = wheelDragSum * 0.25;
    const gravelPresence = Math.max(isGravel ? 0.5 : 0, wheelGravelCount * 0.25);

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
    const wheelSpeedCap =
      gravelPresence >= 0.5 ? 0.48 : wheelOffTrackCount >= 3 && !isRunoff ? 0.68 : isGravel ? 0.48 : isRunoff ? 0.88 : isOffTrack ? 0.68 : isKerb ? 0.98 : 1.0;
    const maxSpd = spec.maxSpeedMs * wheelSpeedCap * (canBoost ? 1.08 : 1.0);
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

    const baseSideNominal = (spec.sideGrip || 3.1) * 0.44;
    const tcOffSlideCut = tractionControl ? 0 : Math.min(0.18, Math.abs(entry.steerAngle) * Math.max(0, controls.throttle) * 0.36);
    const rearGripScale = tractionControl ? 1.06 : 0.88 - tcOffSlideCut;
    const frontNominalStiff = baseSideNominal * (1.02 + 0.08 * driftFactor);
    const rearDriftStiff = controls.handbrake ? baseSideNominal * 0.48 : baseSideNominal * (rearGripScale - 0.18 * driftFactor);
    const rearNominalStiff = baseSideNominal * rearGripScale + (rearDriftStiff - baseSideNominal * rearGripScale) * driftFactor;

    const weightTransfer = Math.max(-0.28, Math.min(0.28, longAccel * 0.018));
    const nominalFrontSlip = 2.2 - weightTransfer + 0.08 * driftFactor;
    const rearSlipBase = tractionControl ? 2.3 : 1.9 - tcOffSlideCut * 1.4;
    const targetRearSlip = controls.handbrake ? 1.08 : rearSlipBase - 0.35 * driftFactor + weightTransfer;
    const nominalRearSlip = (rearSlipBase + weightTransfer) + (targetRearSlip - (rearSlipBase + weightTransfer)) * driftFactor;

    for (let w = 0; w < 4; w += 1) {
      const wSurf = entry.wheelSurfaces[w];
      const gripMult =
        wSurf === 'gravel'
          ? 0.54
          : wSurf === 'runoff_green'
            ? 0.86
            : wSurf === 'grass'
              ? 0.66
              : wSurf === 'kerb'
                ? 0.94
                : 1.0;
      const slipMult =
        wSurf === 'gravel'
          ? 0.61
          : wSurf === 'runoff_green'
            ? 0.89
            : wSurf === 'grass'
              ? 0.705
              : wSurf === 'kerb'
                ? 0.945
                : 1.0;
      const isFront = w < 2;
      vc.setWheelSideFrictionStiffness(w, (isFront ? frontNominalStiff : rearNominalStiff) * gripMult);
      vc.setWheelFrictionSlip(w, Math.max(isFront ? 1.15 : 0.95, (isFront ? nominalFrontSlip : nominalRearSlip) * slipMult));
    }

    // Aerodynamic downforce + surface rolling drag (gravel sink resistance slows wide cars consistently across masses)
    const speedSq = lv.x * lv.x + lv.z * lv.z;
    const chassisDragK = isGravel ? 3.5 : isRunoff ? 0.65 : isOffTrack ? 1.6 : 0.36;
    const massScale = (spec.massKg || 1260) / 1260;
    const dragK = Math.max(chassisDragK, avgWheelDragK) * massScale;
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
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const rv of remoteVehicles) {
      if (rv.hasPendingTarget && rv.chassisBody) {
        rv.chassisBody.setNextKinematicTranslation({
          x: rv.targetPos.x,
          y: rv.targetPos.y,
          z: rv.targetPos.z,
        });
        rv.chassisBody.setNextKinematicRotation({
          x: rv.targetQuat.x,
          y: rv.targetQuat.y,
          z: rv.targetQuat.z,
          w: rv.targetQuat.w,
        });
        rv.currPos.copy(rv.targetPos);
        rv.currQuat.copy(rv.targetQuat);
        rv.hasPendingTarget = false;
      }
    }

    for (const v of vehicles) {
      const p = v.chassisBody.translation();
      const q = v.chassisBody.rotation();
      v.prevPos.set(p.x, p.y, p.z);
      v.prevQuat.set(q.x, q.y, q.z, q.w);
      v.prevSpeedMs = v.actualSpeedMs;
      if (!v.prevWorldVel) v.prevWorldVel = { x: 0, y: 0, z: 0 };
      const preLv = v.chassisBody.linvel();
      v.prevWorldVel.x = preLv.x;
      v.prevWorldVel.y = preLv.y;
      v.prevWorldVel.z = preLv.z;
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
      const impulseVecMag = Math.hypot(lv.x - v.prevWorldVel.x, lv.z - v.prevWorldVel.z);
      const measuredImpact = Math.max(speedDrop, impulseVecMag * 0.9);
      v.collisionImpact = measuredImpact > 4.2 ? measuredImpact : Math.max(0, v.collisionImpact - 18 * dt);
      v.actualSpeedMs = postSpeed;

      // Detect active vehicle-to-remote kinematic contact for bidirectional collision relay & feedback
      if (remoteVehicles.length > 0 && measuredImpact > 2.2) {
        const [hx, , hz] = v.spec.chassisHalfExtents || [1.05, 0.24, 2.34];
        for (const rv of remoteVehicles) {
          if (!rv.enabled || !rv.chassisBody) continue;
          const dx = rv.currPos.x - p.x;
          const dz = rv.currPos.z - p.z;
          const [rhx, , rhz] = rv.spec.chassisHalfExtents || [1.05, 0.24, 2.34];
          const maxContactRange = hz + rhz + hx + rhx;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.05 && dist < maxContactRange * 0.86) {
            const lastHit = v.remoteImpactCooldowns.get(rv.playerId) || 0;
            if (nowPerf - lastHit >= 260) {
              v.remoteImpactCooldowns.set(rv.playerId, nowPerf);
              const nx = dx / dist;
              const nz = dz / dist;
              const relVx = v.prevWorldVel.x - (rv.worldVel.x || 0);
              const relVz = v.prevWorldVel.z - (rv.worldVel.z || 0);
              const closingSpeed = Math.max(0, relVx * nx + relVz * nz);
              const strength = Math.max(measuredImpact, closingSpeed);
              if (strength > 1.8) {
                const massRatio = Math.min(1.4, (v.spec.massKg || 1280) / (rv.spec.massKg || 1280));
                const transfer = Math.min(18, (closingSpeed * 0.58 + measuredImpact * 0.35) * massRatio);
                v.pendingCollisionEvents.push({
                  targetPlayerId: rv.playerId,
                  strength: Number(strength.toFixed(2)),
                  nx: Number(nx.toFixed(4)),
                  nz: Number(nz.toFixed(4)),
                  dvx: Number((nx * transfer).toFixed(3)),
                  dvz: Number((nz * transfer).toFixed(3)),
                  yawDelta: Number((Math.max(-1.2, Math.min(1.2, (nx * relVz - nz * relVx) * 0.045))).toFixed(3)),
                  contactX: Number((p.x + dx * 0.5).toFixed(2)),
                  contactY: Number((p.y + 0.55).toFixed(2)),
                  contactZ: Number((p.z + dz * 0.5).toFixed(2)),
                });
                v.collisionImpact = Math.max(v.collisionImpact, strength + 2.5);
              }
            }
          }
        }
      }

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
      const sInfo = circuit.getSurfaceInfoAt
        ? circuit.getSurfaceInfoAt(p.x, p.z, v.lastSampleIdx, v._stepSurfOut || (v._stepSurfOut = { nearest: {}, projection: {}, _pitTmp: {} }))
        : null;
      const nearest = sInfo?.nearest || circuit.getNearestSample(p.x, p.z, v.lastSampleIdx);
      const trackY = sInfo?.trackY ?? nearest.sample.point.y;
      const sampleIdx = nearest.index;
      v.lastSampleIdx = sampleIdx;
      if (lv.y > 2.6 || Math.abs(av.x) > 1.8 || Math.abs(av.z) > 1.8) {
        v.chassisBody.setLinvel({ x: lv.x, y: Math.min(2.6, lv.y), z: lv.z }, true);
        v.chassisBody.setAngvel({ x: av.x * 0.45, y: av.y, z: av.z * 0.45 }, true);
      }

      // Guard airborne bottom-out so flipped/airborne chassis never passes beneath track surface
      if (!v.vc.wheelIsInContact(0) && !v.vc.wheelIsInContact(2)) {
        const minSurfaceY = circuit.getGroundHeightAt
          ? circuit.getGroundHeightAt(p.x, p.z, sampleIdx)
          : trackY;
        if (p.y < minSurfaceY + 0.02) {
          v.chassisBody.setTranslation({ x: p.x, y: minSurfaceY + 0.02, z: p.z }, true);
          if (lv.y < 0) v.chassisBody.setLinvel({ x: lv.x, y: 0, z: lv.z }, true);
        }
      }

      // Auto-recover if car inverted or vaulted past variable barrier boundary (preserving valid pit lane travel)
      const qTilt = q.x * q.x + q.z * q.z;
      const wallLim =
        sInfo?.barrierHW ??
        (nearest.sample.getBarrierHalfWidth
          ? nearest.sample.getBarrierHalfWidth(
              (p.x - nearest.sample.point.x) * nearest.sample.right.x +
                (p.z - nearest.sample.point.z) * nearest.sample.right.z >=
                0
                ? 1
                : -1
            )
          : circuit.barrierHalfWidth);
      const latDist = sInfo?.absLat ?? Math.hypot(p.x - nearest.sample.point.x, p.z - nearest.sample.point.z);
      const inPitCorridor = wallLim < 400 && sInfo?.surface === 'pitlane';
      if (qTilt > 0.24 || p.y < trackY - 2.0 || (!inPitCorridor && latDist > wallLim + 4.5)) {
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
    remoteVehicles,
    setTractionControl(enabled) {
      tractionControl = Boolean(enabled);
      return tractionControl;
    },
    getTractionControl() {
      return tractionControl;
    },
    addVehicle,
    addRemoteVehicle,
    removeRemoteVehicle,
    applyExternalCollisionImpulse,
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
