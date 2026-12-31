import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { createDrivetrainState, computeGearAndRpm, stepDrivetrain } from './drivetrain.js';
import { normalizeCarSetup, resolveCarPhysicsSpec } from '../vehicles/carSetup.js';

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
    verts.push(
      inX, y0, inZ,
      inX, y1, inZ,
      outX, y1, outZ,
      outX, y0, outZ
    );
  }

  const segCount = closeLoop ? mCount : mCount - 1;
  const p0 = ringPts[0];
  const p1 = ringPts[1 % mCount];
  const tx = p1.x - p0.x;
  const tz = p1.z - p0.z;
  const flipWinding = (-tz * p0.outX + tx * p0.outZ) < 0;

  for (let m = 0; m < segCount; m += 1) {
    const mNext = closeLoop ? (m + 1) % mCount : m + 1;
    const v0 = baseVert + m * 4;
    const v1 = baseVert + mNext * 4;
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

function buildPitOuterBarrierTrimesh(pitSamples, roadSamples, garageSideSign = -1) {
  if (!pitSamples || pitSamples.length < 2) return null;
  const verts = [];
  const indices = [];
  const clearSq = 10.5 * 10.5;
  let run = [];

  for (let p = 0; p < pitSamples.length; p += 1) {
    const ps = pitSamples[p];
    const wx = ps.point.x + ps.right.x * garageSideSign * 3.85;
    const wz = ps.point.z + ps.right.z * garageSideSign * 3.85;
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
        outX: ps.right.x * garageSideSign,
        outZ: ps.right.z * garageSideSign,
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
 * aligned compound chassis colliders, staggered-radius 4-wheel raycast suspension,
 * ratio-linked sequential drivetrain, combined-slip load sensitivity, aero balance, and brake heat.
 */
export async function createPhysicsWorld(circuit, opts = {}) {
  await RAPIER.init();

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const vehicles = [];
  const remoteVehicles = [];
  let tractionControl = true;

  const isKokapet = Boolean(circuit.preset?.hasKokapetPrototype && circuit.customColliders);
  const groundBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(isKokapet ? -80 : 40, isKokapet ? -14.0 : -6.0, isKokapet ? -40 : -300)
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(1200, 1.0, 1200)
      .setFriction(0.75)
      .setCollisionGroups(GROUP_GROUND),
    groundBody
  );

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
  if (isKokapet) {
    // Separate per-segment Rapier3D colliders — ZERO oversized monolithic road mesh!
    const cc = circuit.customColliders;
    for (const seg of cc.roadSegments || []) {
      if (!seg.positions || !seg.indices || seg.indices.length < 3) continue;
      const sb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(new Float32Array(seg.positions), new Uint32Array(seg.indices))
          .setFriction(seg.friction || 1.36)
          .setRestitution(0.0)
          .setCollisionGroups(GROUP_GROUND),
        sb
      );
    }
    for (const wc of cc.wallColliders || []) {
      if (!wc.positions || !wc.indices || wc.indices.length < 3) continue;
      const wb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(new Float32Array(wc.positions), new Uint32Array(wc.indices))
          .setFriction(0.06)
          .setRestitution(0.04)
          .setCollisionGroups(GROUP_WALLS),
        wb
      );
    }
    for (const bc of [...(cc.buildingColliders || []), ...(cc.lakeWallColliders || []), ...(cc.rockColliders || [])]) {
      const bb = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(bc.x, bc.y, bc.z).setRotation(yawToQuat(bc.yaw || 0))
      );
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(bc.hx, bc.hy, bc.hz)
          .setFriction(0.1)
          .setRestitution(0.04)
          .setCollisionGroups(GROUP_WALLS),
        bb
      );
    }
  } else {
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
    const garageSide = circuit.preset?.pitWallBounds?.side ?? -1;
    const pitOuterWall = buildPitOuterBarrierTrimesh(circuit.pitSamples, circuit.samples, garageSide);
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

  const staticStructures = circuit.preset?.hasHyderabadOrr || circuit.preset?.hasKokapetPrototype
    ? []
    : circuit.preset?.hasDaytonaComplex
      ? [
          [28, 1.4, -724.8, 82, 1.6, 0.45],     // Daytona concrete Pit Dividing Wall
          [28, 3.0, -695.0, 82, 3.0, 8.2],      // Daytona 10-Bay Pit & Garage Complex
          [128, 8.0, -691.0, 7, 8.0, 5.5],      // Daytona Race Control & Scoring Tower
          [25, 5.0, -772.0, 125, 5.0, 12.0],    // Tri-Oval Frontstretch Mega Grandstands
        ]
      : [
          [5, 1.4, 119.2, 71, 1.6, 0.45],
          [4, 3.0, 144.0, 74, 3.0, 8.0],
          [-84, 8.0, 146.0, 7, 8.0, 5.5],
        ];
  if (circuit.preset?.hasStadiumBowl) {
    staticStructures.push(
      [-6, 4.0, 68.0, 61, 4.0, 11.0],
      [-100, 4.0, 36.0, 11, 4.0, 39.0],
      [-236, 4.0, 42.0, 11, 4.0, 41.0]
    );
  }
  for (const [sx, sy, sz, hx, hy, hz] of staticStructures) {
    const sb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(sx, sy, sz));
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.08).setRestitution(0.05).setCollisionGroups(GROUP_WALLS),
      sb
    );
  }
  }

  function addVehicle(carSpec, spawnSlot, setup = null) {
    const effSpec = resolveCarPhysicsSpec(carSpec, setup);
    const startY = (spawnSlot.y ?? 0) + 0.06;
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawnSlot.x, startY, spawnSlot.z)
      .setRotation(yawToQuat(spawnSlot.yaw))
      .setLinearDamping(0.01)
      .setAngularDamping(0.46)
      .setCcdEnabled(true)
      .setCanSleep(false);

    const chassisBody = world.createRigidBody(rbDesc);

    const [hx, hy, hz] = effSpec.chassisHalfExtents || [1.02, 0.23, 2.34];
    const centerZ = effSpec.chassisCenterZ || 0;
    const lowerDesc = RAPIER.ColliderDesc.roundCuboid(hx - 0.1, Math.min(0.22, hy), hz - 0.1, 0.1)
      .setTranslation(0, 0.45, centerZ)
      .setMass(effSpec.massKg)
      .setFriction(0.08)
      .setRestitution(0.04)
      .setCollisionGroups(GROUP_VEHICLE);
    world.createCollider(lowerDesc, chassisBody);

    const cabinDesc = RAPIER.ColliderDesc.roundCuboid(hx * 0.68, 0.18, hz * 0.42, 0.08)
      .setTranslation(0, 0.84, centerZ - 0.08)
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

    const rFront = effSpec.frontWheelRadius || effSpec.wheelRadius || 0.36;
    const rRear = effSpec.rearWheelRadius || effSpec.wheelRadius || 0.36;
    const restLen = effSpec.suspensionRest || 0.28;
    const eqSag = 9.81 / (4 * (effSpec.suspensionStiffness || 43));
    const connYFront = rFront + restLen - eqSag;
    const connYRear = rRear + restLen - eqSag;
    const halfTrackF = effSpec.frontTrackHalfWidth || effSpec.trackHalfWidth || 0.84;
    const halfTrackR = effSpec.rearTrackHalfWidth || effSpec.trackHalfWidth || 0.84;
    const halfWb = (effSpec.wheelBase || 2.68) * 0.5;

    const wheelPts = [
      { x: halfTrackF, y: connYFront, z: halfWb, r: rFront },
      { x: -halfTrackF, y: connYFront, z: halfWb, r: rFront },
      { x: halfTrackR, y: connYRear, z: -halfWb, r: rRear },
      { x: -halfTrackR, y: connYRear, z: -halfWb, r: rRear },
    ];

    const suspDir = { x: 0, y: -1, z: 0 };
    const axleCs = { x: -1, y: 0, z: 0 };

    wheelPts.forEach((pt, idx) => {
      vc.addWheel(pt, suspDir, axleCs, restLen, pt.r);
      vc.setWheelMaxSuspensionTravel(idx, 0.22);
      vc.setWheelSuspensionStiffness(idx, effSpec.suspensionStiffness || 43);
      vc.setWheelSuspensionCompression(idx, effSpec.suspensionDamping || 4.5);
      vc.setWheelSuspensionRelaxation(idx, (effSpec.suspensionDamping || 4.5) * 1.16);
      vc.setWheelMaxSuspensionForce(idx, effSpec.massKg * 28);
      vc.setWheelFrictionSlip(idx, idx < 2 ? 2.15 : 2.35);
      vc.setWheelSideFrictionStiffness(idx, 1.0);
    });

    const entry = {
      baseSpec: carSpec,
      spec: effSpec,
      setup: effSpec.setup,
      chassisBody,
      vc,
      eqSag,
      restLen,
      drivetrainState: createDrivetrainState(effSpec),
      wheelLocalPts: wheelPts,
      wheelSurfaces: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
      _wheelRotBuf: [0, 0, 0, 0],
      _wheelSuspBuf: [0, 0, 0, 0],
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
      rpm: effSpec.audioProfile?.idleRpm || 950,
      speedMs: 0,
      actualSpeedMs: 0,
      collisionImpact: 0,
      damage: 0,
      brakeTemp: 0,
      exhaustFlash: 0,
      headlightsOn: true,
      reversing: false,
      atLimiter: false,
      absActive: false,
      lastSampleIdx: circuit.getNearestSample ? circuit.getNearestSample(spawnSlot.x ?? 0, spawnSlot.z ?? 108).index : 0,
      lastSafeSampleIdx: circuit.getNearestSample ? circuit.getNearestSample(spawnSlot.x ?? 0, spawnSlot.z ?? 108).index : 0,
      offBoundsTimer: 0,
      flippedTimer: 0,
      undergroundTimer: 0,
      recoverCount: 0,
      prevSpeedMs: 0,
      prevForwardSpeed: 0,
      prevPos: new THREE.Vector3(spawnSlot.x, startY, spawnSlot.z),
      currPos: new THREE.Vector3(spawnSlot.x, startY, spawnSlot.z),
      prevQuat: new THREE.Quaternion(0, Math.sin(spawnSlot.yaw * 0.5), 0, Math.cos(spawnSlot.yaw * 0.5)),
      currQuat: new THREE.Quaternion(0, Math.sin(spawnSlot.yaw * 0.5), 0, Math.cos(spawnSlot.yaw * 0.5)),
      pendingCollisionEvents: [],
      remoteImpactCooldowns: new Map(),
      controls: { throttle: 0, steer: 0, handbrake: false, nitro: false },
      applySetup(nextSetup) {
        const clean = normalizeCarSetup(nextSetup);
        const resolved = resolveCarPhysicsSpec(this.baseSpec, clean);
        this.spec = resolved;
        this.setup = resolved.setup;
        this.eqSag = 9.81 / (4 * (resolved.suspensionStiffness || 43));
        this.restLen = resolved.suspensionRest || 0.28;
        const rf = resolved.frontWheelRadius || resolved.wheelRadius || 0.36;
        const rr = resolved.rearWheelRadius || resolved.wheelRadius || 0.36;
        const cf = rf + this.restLen - this.eqSag;
        const cr = rr + this.restLen - this.eqSag;
        for (let i = 0; i < 4; i += 1) {
          this.vc.setWheelSuspensionRestLength?.(i, this.restLen);
          this.vc.setWheelSuspensionStiffness(i, resolved.suspensionStiffness || 43);
          this.vc.setWheelSuspensionCompression(i, resolved.suspensionDamping || 4.5);
          this.vc.setWheelSuspensionRelaxation(i, (resolved.suspensionDamping || 4.5) * 1.16);
          if (this.wheelLocalPts[i]) {
            this.wheelLocalPts[i].y = i < 2 ? cf : cr;
            this.vc.setWheelChassisConnectionPointCs?.(i, this.wheelLocalPts[i]);
          }
        }
      },
      setControls(next) {
        this.controls.throttle = next.throttle ?? 0;
        this.controls.steer = next.steer ?? 0;
        this.controls.handbrake = Boolean(next.handbrake);
        this.controls.nitro = Boolean(next.nitro);
      },
      resetToPose(pose, resetOpts = {}) {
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
        this.drivetrainState = createDrivetrainState(this.spec);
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
        this.brakeTemp = 0;
        this.exhaustFlash = 0;
        this.reversing = false;
        this.atLimiter = false;
        this.absActive = false;
        this.gear = 1;
        this.rpm = this.spec.audioProfile?.idleRpm || 950;
        if (!resetOpts?.preserveState) {
          this.damage = 0;
          this.nitro = 100;
        }
        this.offBoundsTimer = 0;
        this.flippedTimer = 0;
        this.undergroundTimer = 0;
        if (this._stepSurfOut?.nearest) this._stepSurfOut.nearest.sample = null;
        if (this._chassisSurfOut?.nearest) this._chassisSurfOut.nearest.sample = null;
        if (circuit.getNearestSample) {
          const resetIdx = circuit.getNearestSample(pose.x, pose.z).index;
          this.lastSampleIdx = resetIdx;
          if (!resetOpts?.keepSafeIdx) {
            this.lastSafeSampleIdx = resetIdx;
          }
        }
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
        const out = this._wheelRotBuf;
        out[0] = vc.wheelRotation(0) ?? 0;
        out[1] = vc.wheelRotation(1) ?? 0;
        out[2] = vc.wheelRotation(2) ?? 0;
        out[3] = vc.wheelRotation(3) ?? 0;
        return out;
      },
      getWheelSuspensionOffsets() {
        const out = this._wheelSuspBuf;
        const baseLen = this.restLen - this.eqSag;
        for (let i = 0; i < 4; i += 1) {
          const len = vc.wheelSuspensionLength(i);
          if (len === null || len === undefined || !vc.wheelIsInContact(i)) {
            out[i] = -0.045;
          } else {
            const diff = baseLen - len;
            out[i] = diff < -0.09 ? -0.09 : diff > 0.09 ? 0.09 : diff;
          }
        }
        return out;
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
    const [hx, hy, hz] = carSpec.chassisHalfExtents || [1.02, 0.23, 2.34];
    const centerZ = carSpec.chassisCenterZ || 0;
    const lowerCol = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(hx - 0.1, Math.min(0.22, hy), hz - 0.1, 0.1)
        .setTranslation(0, 0.45, centerZ)
        .setFriction(0.06)
        .setRestitution(0.08)
        .setCollisionGroups(GROUP_VEHICLE),
      chassisBody
    );
    const cabinCol = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(hx * 0.68, 0.18, hz * 0.42, 0.08)
        .setTranslation(0, 0.84, centerZ - 0.08)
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
    if (strength > 5.0) {
      entry.damage = Math.min(1.0, (entry.damage || 0) + (strength - 4.5) * 0.025);
    }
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
    let wheelKerbCount = 0;
    let wheelDragSum = 0;
    const wPts = entry.wheelLocalPts;
    const roadHW = circuit.roadHalfWidth || 7.5;
    const pb = circuit.preset?.pitWallBounds;
    const outsidePitBounds = pb
      ? t.x < pb.blendXMin - 10 || t.x > pb.blendXMax + 10 || t.z < pb.blendZMin - 10 || t.z > pb.blendZMax + 10
      : t.x < -145 || t.x > 155 || t.z < 95 || t.z > 145;
    const allWheelsGuaranteedAsphalt =
      surfInfo.surface === 'asphalt' &&
      !isOffTrack &&
      outsidePitBounds &&
      surfInfo.projection &&
      surfInfo.projection.absLat <= roadHW - 2.3;

    if (allWheelsGuaranteedAsphalt) {
      for (let w = 0; w < 4; w += 1) {
        entry.wheelSurfaces[w] = 'asphalt';
      }
      wheelDragSum = 0.24 * 4;
    } else {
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
          wheelDragSum += 3.6;
        } else if (wSurface === 'runoff_green') {
          wheelOffTrackCount += 1;
          wheelDragSum += 0.65;
        } else if (wSurface === 'grass') {
          wheelOffTrackCount += 1;
          wheelDragSum += 1.65;
        } else {
          if (wSurface === 'kerb') wheelKerbCount += 1;
          wheelDragSum += 0.24;
        }
      }
    }
    const avgWheelDragK = wheelDragSum * 0.25;
    const gravelPresence = Math.max(isGravel ? 0.5 : 0, wheelGravelCount * 0.25);

    const rightX = _tmpRight.set(1, 0, 0).applyQuaternion(_tmpQuat);
    const latSpeed = _tmpVec.x * rightX.x + _tmpVec.z * rightX.z;
    const signedSlip = Math.atan2(latSpeed, Math.max(2.5, Math.abs(forwardSpeed)));
    const absSlip = Math.abs(signedSlip);
    const counterSteering = controls.steer * signedSlip > 0.005 && absSlip > 0.14;

    // Speed-sensitive steering geometry + car agility & high-speed stability character
    const absSpd = Math.abs(forwardSpeed);
    const speedRatio = Math.min(1, absSpd / 64);
    const speedCurve = Math.pow(speedRatio, 0.72);
    const driftSteerBonus = counterSteering ? Math.min(0.22, absSlip * 0.40) : controls.handbrake ? 0.08 : 0;
    const baseLock = 0.62 * (spec.steerGain || 1.0);
    const speedAtten = 0.43 * (spec.steerSpeedStability || 1.0);
    const maxSteer = Math.min(0.70, Math.max(0.16, baseLock - speedCurve * speedAtten + driftSteerBonus));
    const targetSteer = clamp(controls.steer * maxSteer, -maxSteer, maxSteer);
    const returningToCenter =
      Math.abs(targetSteer) < Math.abs(entry.steerAngle) ||
      targetSteer * entry.steerAngle < -1e-4;
    const steerSpeedHz = counterSteering ? 22.0 : returningToCenter ? 24.0 : 17.5;
    const steerRate = 1 - Math.exp(-steerSpeedHz * dt);
    entry.steerAngle += (targetSteer - entry.steerAngle) * steerRate;
    if (Math.abs(controls.steer) < 1e-4 && Math.abs(entry.steerAngle) < 0.002) {
      entry.steerAngle = 0;
    }
    vc.setWheelSteering(0, entry.steerAngle);
    vc.setWheelSteering(1, entry.steerAngle);

    const canBoost = controls.nitro && controls.throttle > 0.1 && entry.nitro > 1;
    entry.boosting = canBoost;
    if (canBoost) {
      entry.nitro = Math.max(0, entry.nitro - 24 * dt);
    } else {
      entry.nitro = Math.min(100, entry.nitro + 7.5 * dt);
    }

    // Sequential ratio-coupled drivetrain + torque curve + shift cut/blip
    const dtOut = stepDrivetrain(entry.drivetrainState, {
      dt,
      forwardSpeedMs: forwardSpeed,
      throttle: controls.throttle,
      boosting: canBoost,
      wheelSlipRatio: entry.wheelSlip || 0,
      spec,
    });
    entry.gear = dtOut.gear;
    entry.rpm = dtOut.rpm;
    entry.atLimiter = dtOut.atLimiter;
    entry.reversing = dtOut.gear === 'R' || (forwardSpeed < -0.5 && controls.throttle < -0.1);

    if (entry.exhaustFlash > 0) entry.exhaustFlash = Math.max(0, entry.exhaustFlash - dt);
    if (dtOut.shiftEvent === 'up' || dtOut.shiftEvent === 'down') {
      entry.exhaustFlash = 0.09;
    } else if (canBoost) {
      entry.exhaustFlash = Math.max(entry.exhaustFlash, 0.05);
    }

    const gearIdx = typeof dtOut.gear === 'number' ? dtOut.gear : 1;
    const gearRatio = (spec.gearRatios && spec.gearRatios[gearIdx]) || 1.5;
    const effFinalDrive = spec.finalDrive || 4.7;
    const rearRad = spec.rearWheelRadius || spec.wheelRadius || 0.36;
    // True gear multiplication: 1st gear launches firmly (~1.58x), tapering naturally through 3rd (~1.00x) to 6th (~0.56x)
    const overallRatio = (gearRatio * effFinalDrive) / Math.max(0.25, rearRad);
    const mechLeverage = clamp(0.24 + overallRatio / 29.0, 0.56, 1.58);

    const boostMult = canBoost ? 1.24 : 1.0;
    const wheelSpeedCap =
      gravelPresence >= 0.5 ? 0.48 : wheelOffTrackCount >= 3 && !isRunoff ? 0.68 : isGravel ? 0.48 : isRunoff ? 0.88 : isOffTrack ? 0.68 : isKerb ? 0.98 : 1.0;
    const maxSpd = spec.maxSpeedMs * wheelSpeedCap * (canBoost ? 1.08 : 1.0);
    const speedCapFactor = Math.max(0, 1 - Math.max(0, forwardSpeed - maxSpd * 0.90) / (maxSpd * 0.14));

    const throttleResp = clamp((spec.throttleResponseMult || 1.0) * (controls.throttle > 0 ? controls.throttle : 0), 0, 1.12);
    const lateralSlipDemand = Math.abs(entry.steerAngle) * Math.max(0, forwardSpeed / 30);
    const tcTorqueCut = tractionControl && !controls.handbrake ? Math.max(0.88, 1 - lateralSlipDemand * 0.14) : 1.0;

    let driveForce = 0;
    let brakeEffort = 0;

    const wantsDrift =
      (Boolean(controls.handbrake) && forwardSpeed > 5.5) ||
      (!tractionControl && Math.abs(entry.steerAngle) > 0.16 && controls.throttle > 0.62 && forwardSpeed > 15);
    const driftRampRate = wantsDrift ? 11.2 : 5.5;
    entry.driftFactor = (entry.driftFactor || 0) + ((wantsDrift ? 1 : 0) - (entry.driftFactor || 0)) * (1 - Math.exp(-driftRampRate * dt));
    const driftFactor = entry.driftFactor;
    const activeThrottleDrift = Boolean(controls.handbrake) && controls.throttle > 0.15 && forwardSpeed > 5.5;

    if (controls.throttle > 0.05) {
      const driftTorqueBoost = activeThrottleDrift ? 1 + 0.44 * driftFactor : !tractionControl && driftFactor > 0.2 ? 1 + 0.22 * driftFactor : 1.0;
      driveForce =
        spec.engineForce *
        Math.min(1.0, throttleResp) *
        mechLeverage *
        (0.66 + 0.34 * dtOut.torqueFactor) *
        dtOut.driveCut *
        boostMult *
        tcTorqueCut *
        speedCapFactor *
        driftTorqueBoost;
      entry.throttleInput = controls.throttle;
    } else if (controls.throttle < -0.05) {
      if (forwardSpeed > 1.4) {
        brakeEffort = Math.abs(controls.throttle);
      } else {
        const revFactor = forwardSpeed > -16 ? 1 : 0;
        driveForce = -spec.engineForce * 0.46 * Math.abs(controls.throttle) * revFactor;
      }
      entry.throttleInput = controls.throttle;
    } else {
      entry.throttleInput = 0;
    }

    // Engine braking on lift-off in gear
    const engineBrakeForce = dtOut.engineBrakeFactor * 2.1;

    // Authentic GT3 RWD drive balance (0% front drive, 100% rear drive split cleanly across rear axle)
    vc.setWheelEngineForce(0, 0);
    vc.setWheelEngineForce(1, 0);
    vc.setWheelEngineForce(2, driveForce * 0.5);
    vc.setWheelEngineForce(3, driveForce * 0.5);

    // Braking force with adjustable Front/Rear Bias & ABS vs lockup simulation
    const baseBrake = spec.brakeForce || 95;
    const frontBias = clamp(spec.brakeBalanceFront || 0.56, 0.48, 0.66);
    const rearBias = 1.0 - frontBias;
    const absMod = tractionControl && brakeEffort > 0.72 && absSlip > 0.12 ? 0.88 : 1.0;
    entry.absActive = tractionControl && brakeEffort > 0.72 && forwardSpeed > 15;
    const tempFade = entry.brakeTemp > 0.88 ? 0.90 : 1.0;

    const frontBrake = baseBrake * brakeEffort * (frontBias * 1.85) * absMod * tempFade;
    const handbrakeBrake = activeThrottleDrift
      ? (absSlip < 0.16 ? baseBrake * 0.24 : 0)
      : baseBrake * 1.15;
    const rearBrake = controls.handbrake
      ? handbrakeBrake
      : baseBrake * brakeEffort * (rearBias * 1.95) * absMod * tempFade + engineBrakeForce;

    vc.setWheelBrake(0, frontBrake);
    vc.setWheelBrake(1, frontBrake);
    vc.setWheelBrake(2, rearBrake);
    vc.setWheelBrake(3, rearBrake);

    // Brake disc thermal accumulation (rises under hard high-speed braking, cools with speed airflow)
    const heatIn = brakeEffort * Math.max(0, forwardSpeed) * 0.0085 * dt;
    const coolOut = (0.09 + Math.abs(forwardSpeed) * 0.0085) * (entry.brakeTemp || 0) * dt;
    entry.brakeTemp = clamp((entry.brakeTemp || 0) + heatIn - coolOut, 0, 1);

    // Tire Physics: weight transfer, combined-slip friction ellipse, compound & surface grip
    const cmp = spec.tireCompoundData || { dryGripMult: 1, wetOffGripMult: 1, slipWindowMult: 1, rollDragMult: 1 };
    const weightBiasF = spec.weightBiasFront || 0.48;
    const gripRatio = (spec.sideGrip || 3.24) / 3.24;
    const baseSideNominal = (spec.sideGrip || 3.24) * 0.68;
    const tcOffSlideCut = tractionControl ? 0 : Math.min(0.20, Math.abs(entry.steerAngle) * Math.max(0, controls.throttle) * 0.38);
    const rearGripScale = tractionControl ? 1.02 : 0.84 - tcOffSlideCut;

    // Combined longitudinal + lateral friction ellipse + brake lockup penalty when TC OFF
    const longUsage = clamp(Math.abs(driveForce) / (spec.massKg * 9.5) + brakeEffort * 0.88, 0, 1.0);
    const ellipseScale = Math.sqrt(Math.max(0.74, 1.0 - 0.16 * longUsage * longUsage));
    const frontLockCut = !tractionControl && brakeEffort > 0.82 && frontBias > 0.60 && forwardSpeed > 20 ? 0.88 : 1.0;
    const rearTrailBiasCut = brakeEffort > 0.5 && rearBias > 0.43 ? 0.90 : 1.0;

    // Aero downforce bonus adds grip smoothly with speed squared across both axles (steps back cleanly during manual drift)
    const speedSq = lv.x * lv.x + lv.z * lv.z;
    const aeroGripBonus = Math.min(0.36, (spec.downforceCoeff || 2.55) * speedSq * 0.000018) * (1 - driftFactor * 0.85);
    const aeroSlipBoost = Math.min(0.50, (spec.downforceCoeff || 2.55) * speedSq * 0.000056) * (1 - driftFactor * 0.85);

    const frontNominalStiff = baseSideNominal * (1.06 - (controls.handbrake ? 0.16 * driftFactor : -0.08 * driftFactor) + aeroGripBonus * (spec.aeroBalanceFront || 0.48) * 2) * ellipseScale * frontLockCut;
    const rearDriftStiff = controls.handbrake ? baseSideNominal * 0.42 : baseSideNominal * (rearGripScale - 0.18 * driftFactor);
    const rearNominalStiff = (baseSideNominal * rearGripScale + (rearDriftStiff - baseSideNominal * rearGripScale) * driftFactor + aeroGripBonus * (1 - (spec.aeroBalanceFront || 0.48)) * 2 * baseSideNominal) * ellipseScale * rearTrailBiasCut;

    const weightTransfer = clamp(longAccel * 0.011, -0.14, 0.16);
    const loadFrontFactor = clamp(1 - weightTransfer * (0.30 / Math.max(0.35, weightBiasF)), 0.86, 1.24);
    const loadRearFactor = clamp(1 + weightTransfer * (0.26 / Math.max(0.35, 1 - weightBiasF)), 0.84, 1.18);

    const handbrakeFrontRelief = controls.handbrake ? 0.48 * driftFactor : 0;
    const nominalFrontSlip = (3.25 * gripRatio * (cmp.slipWindowMult || 1) + aeroSlipBoost * ((spec.aeroBalanceFront || 0.48) / 0.48) - handbrakeFrontRelief) * loadFrontFactor + 0.06 * driftFactor;
    const rearSlipBase = (tractionControl ? 3.55 : 2.92 - tcOffSlideCut * 1.45) * gripRatio * (cmp.slipWindowMult || 1) + aeroSlipBoost * ((1 - (spec.aeroBalanceFront || 0.48)) / 0.52);
    const targetRearSlip = controls.handbrake ? 1.02 : rearSlipBase - 0.34 * driftFactor;
    const nominalRearSlip = (rearSlipBase + (targetRearSlip - rearSlipBase) * driftFactor) * loadRearFactor;

    for (let w = 0; w < 4; w += 1) {
      const wSurf = entry.wheelSurfaces[w];
      let gripMult = 1.0;
      let slipMult = 1.0;
      if (wSurf === 'gravel') {
        gripMult = 0.54 * (cmp.wetOffGripMult > 1 ? 1.08 : 1.0);
        slipMult = 0.61;
      } else if (wSurf === 'runoff_green') {
        gripMult = 0.86 * (cmp.wetOffGripMult || 1);
        slipMult = 0.89;
      } else if (wSurf === 'grass') {
        gripMult = 0.66 * (cmp.wetOffGripMult || 1);
        slipMult = 0.705;
      } else if (wSurf === 'kerb') {
        gripMult = 0.94;
        slipMult = 0.945;
      }
      const isFront = w < 2;
      vc.setWheelSideFrictionStiffness(w, (isFront ? frontNominalStiff : rearNominalStiff) * gripMult);
      vc.setWheelFrictionSlip(w, Math.max(isFront ? 1.15 : 0.95, (isFront ? nominalFrontSlip : nominalRearSlip) * slipMult));
    }

    // Physical aerodynamic drag (0.5 * rho * CdA * v^2, rho = 1.225 kg/m^3) + tire rolling & drivetrain losses
    const spdMag = Math.sqrt(speedSq);
    const aeroDragK = 0.6125 * (spec.dragAreaCdA || 0.89);
    const massScale = (spec.massKg || 1280) / 1280;
    const offRoadSinkK = Math.max(isGravel ? 3.4 : isRunoff ? 0.55 : isOffTrack ? 1.55 : 0, Math.max(0, avgWheelDragK - 0.24)) * massScale * (cmp.rollDragMult || 1);
    const quadDragK = aeroDragK + offRoadSinkK;
    const rollingResistN = spdMag > 0.15 ? (spec.massKg || 1280) * 9.81 * 0.015 * (cmp.rollDragMult || 1) : 0;
    const drivetrainViscousN = 5.0 * massScale * spdMag;
    const totalResScale = spdMag > 1e-4 ? (quadDragK * speedSq + rollingResistN + drivetrainViscousN) / spdMag : 0;
    const downforce = -(spec.downforceCoeff || 2.55) * speedSq;
    const kerbBumpY = wheelKerbCount > 0 && Math.abs(forwardSpeed) > 14 ? (Math.sin((t.x + t.z) * 1.4) * 0.42 * spec.massKg * dt) : 0;

    const driftCarry =
      activeThrottleDrift && absSlip > 0.14 && forwardSpeed < maxSpd * 0.66 && !isOffTrack
        ? (spec.massKg || 1280) * 8.2 * driftFactor * controls.throttle * dt
        : 0;
    chassisBody.applyImpulse(
      {
        x: (-lv.x * totalResScale * dt) + _tmpForward.x * driftCarry,
        y: downforce * dt + kerbBumpY,
        z: (-lv.z * totalResScale * dt) + _tmpForward.z * driftCarry,
      },
      true
    );

    vc.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, WHEEL_RAY_MASK);

    // Controlled drift yaw-rate limiter & self-aligning slip stabilizer scaled by vehicle yawStability
    if (forwardSpeed > 4.5 && (driftFactor > 0.05 || absSlip > 0.28) && (vc.wheelIsInContact(2) || vc.wheelIsInContact(3))) {
      const av = chassisBody.angvel();
      const yawStab = spec.yawStability || 1.0;
      const maxDriftYaw = 1.45 / Math.sqrt(yawStab);
      const clampedSteerYaw = clamp(controls.steer * (1.22 + 0.32 * driftFactor), -maxDriftYaw, maxDriftYaw);
      const driftTargetMaxSlip = controls.handbrake ? 0.42 : 0.36;
      const excessSlip = Math.max(0, absSlip - driftTargetMaxSlip);
      const slipRestoreYaw = Math.sign(signedSlip) * Math.min(3.2, excessSlip * 6.4 * yawStab);
      const selfAlignYaw = !controls.handbrake && Math.abs(controls.steer) < 0.25 ? signedSlip * 3.4 * yawStab : 0;
      const targetYaw = clampedSteerYaw + slipRestoreYaw + selfAlignYaw;
      const yawDampRate = (controls.handbrake ? 11.5 : absSlip > 0.26 ? 13.0 : 5.5) * yawStab;
      const blend = 1 - Math.exp(-yawDampRate * dt);
      const newYaw = clamp(av.y + (targetYaw - av.y) * blend, -maxDriftYaw * 1.15, maxDriftYaw * 1.15);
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

      const postSpeed = Math.hypot(lv.x, lv.y, lv.z);
      const speedDrop = v.prevSpeedMs - postSpeed;
      const impulseVecMag = Math.hypot(lv.x - v.prevWorldVel.x, lv.z - v.prevWorldVel.z);
      const measuredImpact = Math.max(speedDrop, impulseVecMag * 0.9);
      if (measuredImpact > 4.2) {
        v.collisionImpact = measuredImpact;
        if (measuredImpact > 5.5) {
          v.damage = Math.min(1.0, (v.damage || 0) + (measuredImpact - 5.0) * 0.018);
        }
      } else {
        v.collisionImpact = Math.max(0, v.collisionImpact - 18 * dt);
      }
      v.actualSpeedMs = postSpeed;

      if (remoteVehicles.length > 0 && measuredImpact > 2.2) {
        const [hx, , hz] = v.spec.chassisHalfExtents || [1.02, 0.23, 2.34];
        for (const rv of remoteVehicles) {
          if (!rv.enabled || !rv.chassisBody) continue;
          const dx = rv.currPos.x - p.x;
          const dz = rv.currPos.z - p.z;
          const [rhx, , rhz] = rv.spec.chassisHalfExtents || [1.02, 0.23, 2.34];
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

      const movedDist = Math.abs(p.x - v.currPos.x) + Math.abs(p.z - v.currPos.z);
      const sInfo = circuit.getSurfaceInfoAt
        ? movedDist < 0.04 && v._stepSurfOut?.nearest?.sample
          ? v._stepSurfOut
          : circuit.getSurfaceInfoAt(p.x, p.z, v.lastSampleIdx, v._stepSurfOut || (v._stepSurfOut = { nearest: {}, projection: {}, _pitTmp: {} }))
        : null;
      const nearest = sInfo?.nearest || circuit.getNearestSample(p.x, p.z, v.lastSampleIdx);
      const trackY = sInfo?.trackY ?? nearest.sample.point.y;
      const sampleIdx = nearest.index;
      v.lastSampleIdx = sampleIdx;
      if (lv.y > 2.6 || Math.abs(av.x) > 1.8 || Math.abs(av.z) > 1.8) {
        v.chassisBody.setLinvel({ x: lv.x, y: Math.min(2.6, lv.y), z: lv.z }, true);
        v.chassisBody.setAngvel({ x: av.x * 0.45, y: av.y, z: av.z * 0.45 }, true);
      }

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
      const expectedGroundY = sInfo?.surfaceY ?? trackY;

      if (!isKokapet && !v.vc.wheelIsInContact(0) && !v.vc.wheelIsInContact(2)) {
        const minSurfaceY =
          sInfo && latDist <= wallLim
            ? expectedGroundY
            : circuit.getGroundHeightAt
              ? circuit.getGroundHeightAt(p.x, p.z, sampleIdx)
              : expectedGroundY;
        if (p.y < minSurfaceY + 0.02) {
          v.chassisBody.setTranslation({ x: p.x, y: minSurfaceY + 0.02, z: p.z }, true);
          if (lv.y < 0) v.chassisBody.setLinvel({ x: lv.x, y: 0, z: lv.z }, true);
        }
      }

      const upX = 2 * (q.x * q.y - q.w * q.z);
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      const upZ = 2 * (q.y * q.z + q.w * q.x);
      const sn = nearest.sample.normal;
      const localUpDot = sn ? upX * sn.x + upY * sn.y + upZ * sn.z : upY;
      const wheelContacts =
        (v.vc.wheelIsInContact(0) ? 1 : 0) +
        (v.vc.wheelIsInContact(1) ? 1 : 0) +
        (v.vc.wheelIsInContact(2) ? 1 : 0) +
        (v.vc.wheelIsInContact(3) ? 1 : 0);

      if (wheelContacts >= 2 && localUpDot >= 0.72 && latDist <= wallLim + 0.35 && p.y >= expectedGroundY - 0.6) {
        v.lastSafeSampleIdx = sampleIdx;
      }

      const inPitCorridor =
        wallLim < 400 &&
        (sInfo?.surface === 'pitlane' ||
          Boolean(sInfo?.pitProjection?.inside) ||
          (sInfo?.pitProjection?.absLat ?? Infinity) <= (circuit.pitLaneHalfWidth || 3.2) + 5.5);

      const isFlipped = localUpDot < 0.25 && upY < 0.38;
      const isOutOfBounds = !isKokapet && !inPitCorridor && latDist > wallLim + 8.5;
      const isUnderground = !isKokapet && p.y < expectedGroundY - 4.5;

      v.flippedTimer = isFlipped ? v.flippedTimer + dt : Math.max(0, v.flippedTimer - dt * 2.5);
      v.offBoundsTimer = isOutOfBounds ? v.offBoundsTimer + dt : Math.max(0, v.offBoundsTimer - dt * 2.0);
      v.undergroundTimer = isUnderground ? v.undergroundTimer + dt : Math.max(0, v.undergroundTimer - dt * 4.0);

      const fallLimitY = isKokapet ? -12.0 : -4.2;
      if (p.y < fallLimitY || v.undergroundTimer >= 0.35 || v.flippedTimer >= 1.5 || v.offBoundsTimer >= 1.4) {
        const safeIdx = Number.isInteger(v.lastSafeSampleIdx) ? v.lastSafeSampleIdx : sampleIdx;
        const s = (!isOutOfBounds && latDist <= wallLim + 1.0)
          ? nearest.sample
          : circuit.samples[safeIdx] || nearest.sample;
        v.recoverCount = (v.recoverCount || 0) + 1;
        v.resetToPose(
          {
            x: s.point.x,
            y: s.point.y + 0.08,
            z: s.point.z,
            yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z),
          },
          { preserveState: true, keepSafeIdx: true }
        );
        opts?.onVehicleRecover?.(v);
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

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
