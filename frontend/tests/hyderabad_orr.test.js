import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACK_PRESETS, buildCircuitCoreData } from '../src/tracks/circuitData.js';
import {
  HYDERABAD_JUNCTIONS,
  HYDERABAD_LANDMARKS,
  HYDERABAD_SECTORS,
  latLonToOrrXZ,
} from '../src/tracks/hyderabadOrrData.js';

test('Hyderabad ORR coexists with GP Circuit & Daytona 24H with accurate compass geography', () => {
  const ids = TRACK_PRESETS.map((p) => p.id);
  assert.ok(ids.includes('gp-circuit'), 'GP Circuit must remain available');
  assert.ok(ids.includes('daytona-road-course'), 'Daytona 24H must remain available');
  assert.ok(ids.includes('hyderabad-orr'), 'Hyderabad ORR must be registered');

  const patancheru = HYDERABAD_JUNCTIONS.find((j) => j.name === 'PATANCHERU');
  const medchal = HYDERABAD_JUNCTIONS.find((j) => j.name === 'MEDCHAL');
  const ghatkesar = HYDERABAD_JUNCTIONS.find((j) => j.name === 'GHATKESAR');
  const shamshabad = HYDERABAD_JUNCTIONS.find((j) => j.name === 'SHAMSHABAD');
  const gachibowli = HYDERABAD_JUNCTIONS.find((j) => j.name === 'GACHIBOWLI');
  assert.ok(patancheru && medchal && ghatkesar && shamshabad && gachibowli);

  // North = -Z, South = +Z, East = +X, West = -X
  assert.ok(medchal.z < shamshabad.z, 'Medchal must be north of Shamshabad');
  assert.ok(ghatkesar.x > gachibowli.x, 'Ghatkesar must be east of Gachibowli');
  assert.ok(patancheru.x < medchal.x, 'Patancheru must be west of Medchal');
  assert.ok(HYDERABAD_LANDMARKS.osmanSagar.x < HYDERABAD_LANDMARKS.hussainSagar.x, 'Osman Sagar west of Hussain Sagar');
  assert.ok(HYDERABAD_LANDMARKS.himayatSagar.z > HYDERABAD_LANDMARKS.osmanSagar.z, 'Himayat Sagar south of Osman Sagar');
  assert.ok(HYDERABAD_SECTORS.length >= 6, 'Must define at least 6 streaming sectors');
  assert.equal(typeof latLonToOrrXZ(17.425, 78.473).x, 'number');
});

test('Hyderabad ORR core loop is closed, finite, continuous, and drivable', () => {
  const core = buildCircuitCoreData('hyderabad-orr');
  assert.ok(core.totalLength > 5500, `Expected long expressway loop (>5.5km), got ${core.totalLength.toFixed(1)}m`);
  assert.ok(core.samples.length >= 400);
  assert.ok(core.checkpoints.length >= 5);
  assert.equal(core.gridSlots.length, 6);
  assert.equal(core.pitSamples.length, 0);

  for (const s of core.samples) {
    assert.ok(Number.isFinite(s.point.x) && Number.isFinite(s.point.y) && Number.isFinite(s.point.z));
  }
  const startInfo = core.getSurfaceInfoAt(core.finishLine.x, core.finishLine.z);
  assert.equal(startInfo.surface, 'asphalt', 'Finish line must sit on asphalt');
  assert.equal(startInfo.offTrack, false);

  const surf = core.getTrackSurfaceGeometryData();
  assert.ok(surf.roadIdx.length >= 1000, 'Road collider geometry must exist');
  assert.ok(surf.terrainIdx.length >= 1000, 'Terrain collider geometry must exist');
});
