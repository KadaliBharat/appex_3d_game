import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCircuitCoreData, getTrackPreset, TRACK_PRESETS } from '../src/tracks/circuitData.js';
import {
  KOKAPET_LANDMARKS,
  MEDIAN_GAP,
  ORR_HALF_WIDTH,
  buildKokapetRoadGraph,
  samplePolylineAt,
} from '../src/tracks/kokapetPrototypeData.js';
import { buildKokapetColliderManifest } from '../src/tracks/kokapetPrototype.js';
import { createPhysicsWorld } from '../src/physics/physicsWorld.js';
import { getCarSpec } from '../src/vehicles/carSpecs.js';

function assertFiniteTriMesh(positions, indices, label) {
  assert.ok(positions.length >= 9 && positions.length % 3 === 0, `${label}: invalid positions length`);
  assert.ok(indices.length >= 3 && indices.length % 3 === 0, `${label}: invalid indices length`);
  for (let i = 0; i < positions.length; i += 1) {
    assert.ok(Number.isFinite(positions[i]), `${label}: non-finite vertex coordinate at ${i}`);
  }
  const maxVert = positions.length / 3 - 1;
  for (let i = 0; i < indices.length; i += 1) {
    assert.ok(indices[i] >= 0 && indices[i] <= maxVert, `${label}: index out of bounds`);
  }
}

test('Kokapet Prototype coexists with GP, Daytona, and full Hyderabad ORR', () => {
  assert.deepEqual(
    TRACK_PRESETS.map((t) => t.id),
    ['gp-circuit', 'daytona-road-course', 'hyderabad-orr', 'hyderabad-kokapet']
  );
  const p = getTrackPreset('hyderabad-kokapet');
  assert.equal(p.hasKokapetPrototype, true);
  // Real-world WGS84 compass layout checks:
  // Gachibowli north of Financial District, FD north of Kokapet Lake, Gandipet SW of Kokapet Lake,
  // Neopolis west of Exit 1, Khajaguda Hills east of Financial District
  assert.ok(KOKAPET_LANDMARKS.gachibowli.z < KOKAPET_LANDMARKS.financialDistrict.z, 'Gachibowli must be north of FD');
  assert.ok(KOKAPET_LANDMARKS.financialDistrict.z < KOKAPET_LANDMARKS.kokapetLake.z, 'FD must be north of Kokapet Lake');
  assert.ok(KOKAPET_LANDMARKS.gandipetLake.x < KOKAPET_LANDMARKS.exit1.x, 'Gandipet Lake must be west of Exit 1');
  assert.ok(KOKAPET_LANDMARKS.gandipetLake.z > KOKAPET_LANDMARKS.neopolis.z, 'Gandipet Lake must be south of Neopolis');
  assert.ok(KOKAPET_LANDMARKS.neopolis.x < KOKAPET_LANDMARKS.exit1A.x, 'Neopolis must be west of Exit 1A');
  assert.ok(KOKAPET_LANDMARKS.khajagudaHills.x > KOKAPET_LANDMARKS.financialDistrict.x, 'Khajaguda Hills must be east of FD');
});

test('Kokapet road graph: connectivity, carriageway separation & multi-level crossing clearances', () => {
  const { edges, crossings } = buildKokapetRoadGraph();
  assert.ok(edges.length >= 24, `expected >=24 separate road edges, got ${edges.length}`);
  const byId = new Map();
  for (const e of edges) {
    assert.ok(!byId.has(e.id), `duplicate road edge id: ${e.id}`);
    byId.set(e.id, e);
  }
  // 1. Connectivity graph integrity
  for (const e of edges) {
    for (const target of [...(e.connectsTo || []), ...(e.connectsFrom || [])]) {
      assert.ok(byId.has(target), `edge ${e.id} references unknown neighbor ${target}`);
    }
    if (e.type.includes('ramp')) {
      assert.ok((e.connectsFrom || []).length >= 1, `ramp ${e.id} missing connectsFrom`);
      assert.ok((e.connectsTo || []).length >= 1, `ramp ${e.id} missing connectsTo`);
    }
  }
  // 2. Physical separation: ORR NB vs SB (two 4-lane carriageways + median)
  const nb = byId.get('orr_nb');
  const sb = byId.get('orr_sb');
  const svcE = byId.get('svc_east');
  const svcW = byId.get('svc_west');
  assert.ok(nb && sb && svcE && svcW, 'main carriageways and parallel service roads must exist separately');
  let minNbSb = Infinity;
  let minNbSvc = Infinity;
  for (let i = 0; i <= 60; i += 1) {
    const p = samplePolylineAt(nb.points, i / 60).p;
    for (let j = 0; j <= 100; j += 1) {
      minNbSb = Math.min(minNbSb, Math.hypot(p.x - samplePolylineAt(sb.points, j / 100).p.x, p.z - samplePolylineAt(sb.points, j / 100).p.z));
      minNbSvc = Math.min(minNbSvc, Math.hypot(p.x - samplePolylineAt(svcE.points, j / 100).p.x, p.z - samplePolylineAt(svcE.points, j / 100).p.z));
    }
  }
  assert.ok(minNbSb >= ORR_HALF_WIDTH * 2 + MEDIAN_GAP - 0.5, `ORR NB/SB too close: ${minNbSb.toFixed(2)}`);
  assert.ok(minNbSvc >= 11.0, `East service road overlaps ORR NB: ${minNbSvc.toFixed(2)}`);

  // 3. Multi-level grade-separated crossing clearances (flyovers & underpass)
  for (const c of crossings) {
    const up = byId.get(c.upperEdgeId);
    const lo = byId.get(c.lowerEdgeId);
    let bestD = Infinity;
    let upY = 0;
    let loY = 0;
    for (let i = 0; i <= 80; i += 1) {
      const p = samplePolylineAt(up.points, i / 80).p;
      for (let j = 0; j <= 80; j += 1) {
        const q = samplePolylineAt(lo.points, j / 80).p;
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (d < bestD) {
          bestD = d;
          upY = p.y;
          loY = q.y;
        }
      }
    }
    const clearance = upY - loY;
    assert.ok(
      clearance >= c.minClearanceM,
      `crossing ${c.id} insufficient vertical clearance: ${clearance.toFixed(2)}m < ${c.minClearanceM}m`
    );
  }
});

test('Kokapet collider manifest: 100% separate road coverage, barriers, buildings & lake walls', () => {
  const m = buildKokapetColliderManifest();
  assert.equal(m.roadSegments.length, m.roadGraph.edges.length, 'every road edge must emit its own separate collider');
  for (const rs of m.roadSegments) {
    assertFiniteTriMesh(rs.positions, rs.indices, rs.id);
  }
  assert.ok(m.wallColliders.length >= 16, 'expected separate barrier/parapet wall colliders');
  for (const wc of m.wallColliders) {
    assertFiniteTriMesh(wc.positions, wc.indices, wc.id);
  }
  assert.ok(m.buildingColliders.length >= 60, `expected dense city building colliders, got ${m.buildingColliders.length}`);
  assert.ok(m.lakeWallColliders.length >= 60, 'expected Gandipet + Kokapet lake shoreline containment walls');
  assert.ok(m.rockColliders.length >= 5, 'expected Khajaguda granite rock colliders');
});

test('Kokapet Rapier3D physics: driving on ORR, elevated flyover, underpass, building & lake containment', async () => {
  const preset = getTrackPreset('hyderabad-kokapet');
  const core = buildCircuitCoreData('hyderabad-kokapet');
  const manifest = buildKokapetColliderManifest();
  const mockCircuit = {
    ...core,
    preset,
    customColliders: {
      roadSegments: manifest.roadSegments,
      wallColliders: manifest.wallColliders,
      buildingColliders: manifest.buildingColliders,
      lakeWallColliders: manifest.lakeWallColliders,
      rockColliders: manifest.rockColliders,
    },
  };
  const physics = await createPhysicsWorld(mockCircuit);
  const spec = getCarSpec('bmw-m4-gt3');

  try {
    // 1. ORR NB main carriageway support (no falling through!)
    const slot0 = core.gridSlots[0];
    const vOrr = physics.addVehicle(spec, slot0);
    vOrr.setControls({ throttle: 0.7, steer: 0, handbrake: false, nitro: false });
    for (let i = 0; i < 60; i += 1) physics.stepFixed(1 / 60);
    const pOrr = vOrr.chassisBody.translation();
    assert.ok(pOrr.y > -0.8 && pOrr.y < 3.0, `vehicle fell or popped on ORR NB: y=${pOrr.y.toFixed(2)}`);
    assert.ok(vOrr.speedMs > 2.0, `vehicle should accelerate cleanly on ORR NB, speed=${vOrr.speedMs.toFixed(2)}`);
    physics.removeVehicle(vOrr);

    // 2. Elevated Kokapet Exit 1 Flyover deck support (y ≈ 8.4m!)
    const vFly = physics.addVehicle(spec, { x: -170, y: 8.65, z: 26, yaw: Math.PI * 0.5 });
    vFly.setControls({ throttle: 0.5, steer: 0, handbrake: false, nitro: false });
    for (let i = 0; i < 45; i += 1) physics.stepFixed(1 / 60);
    const pFly = vFly.chassisBody.translation();
    assert.ok(pFly.y > 7.4 && pFly.y < 10.6, `vehicle fell through Exit 1 flyover deck: y=${pFly.y.toFixed(2)}`);
    physics.removeVehicle(vFly);

    // 3. Nanakramguda Underpass (y = -4.0m) directly BELOW Financial District Flyover (y = +5.4m)
    const vUnder = physics.addVehicle(spec, { x: 136, y: -3.75, z: -95, yaw: 0 });
    vUnder.setControls({ throttle: 0.75, steer: 0, handbrake: false, nitro: false });
    for (let i = 0; i < 90; i += 1) physics.stepFixed(1 / 60);
    const pUnder = vUnder.chassisBody.translation();
    assert.ok(pUnder.y > -5.0 && pUnder.y < -2.2, `underpass elevation invalid: y=${pUnder.y.toFixed(2)}`);
    assert.ok(pUnder.z > -93, `underpass vehicle should advance unobstructed under bridge, z=${pUnder.z.toFixed(2)}`);
    physics.removeVehicle(vUnder);

    // 4. Solid Building Footprint Collision (cannot drive through!)
    const bld = manifest.buildingColliders[0];
    const startX = bld.x + (bld.hx + 4.0);
    const vBld = physics.addVehicle(spec, { x: startX, y: 0.1, z: bld.z, yaw: -Math.PI * 0.5 });
    vBld.setControls({ throttle: 0.8, steer: 0, handbrake: false, nitro: false });
    for (let i = 0; i < 75; i += 1) physics.stepFixed(1 / 60);
    const pBld = vBld.chassisBody.translation();
    const distFromCenter = Math.hypot(pBld.x - bld.x, pBld.z - bld.z);
    assert.ok(distFromCenter > Math.min(bld.hx, bld.hz) * 0.75, `vehicle penetrated solid building: dist=${distFromCenter.toFixed(2)}`);
    physics.removeVehicle(vBld);

    // 5. Lake Shoreline Containment (cannot drive into Kokapet Lake!)
    const lk = KOKAPET_LANDMARKS.kokapetLake;
    const vLake = physics.addVehicle(spec, { x: lk.x + lk.rx + 12, y: 0.1, z: lk.z, yaw: -Math.PI * 0.5 });
    vLake.setControls({ throttle: 0.85, steer: 0, handbrake: false, nitro: false });
    for (let i = 0; i < 90; i += 1) physics.stepFixed(1 / 60);
    const pLake = vLake.chassisBody.translation();
    const normR = Math.hypot((pLake.x - lk.x) / lk.rx, (pLake.z - lk.z) / lk.rz);
    assert.ok(normR > 0.82, `vehicle drove into Kokapet Lake! normR=${normR.toFixed(2)}`);
    physics.removeVehicle(vLake);
  } finally {
    physics.destroy();
  }
});
