import * as THREE from 'three';

/**
 * Hyderabad ORR Realistic 3D Map Prototype — Geographic & Road-Graph Data
 * Focused sector: Kokapet, Kokapet SEZ, ORR Exit 1, Neopolis & Exit 1A,
 * Financial District, Nanakramguda, Gachibowli, Narsingi, Gandipet Lake
 * (Osman Sagar), Kokapet Lake (Kotha Cheruvu), and Khajaguda Hills.
 *
 * Geographic basis: OpenStreetMap / HMDA real-world WGS84 coordinates
 * centered at (17.406° N, 78.338° E).
 * Compass convention: North = -Z, South = +Z, East = +X, West = -X.
 * Scale: 0.14 world units per real meter (1 km = 140 world units).
 *
 * Note: Building footprints & heights are realistic architectural
 * approximations matching Hyderabad western IT/Neopolis skyline character.
 */

const ORIGIN_LAT = 17.406;
const ORIGIN_LON = 78.338;
const COS_LAT = Math.cos((ORIGIN_LAT * Math.PI) / 180);
const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LON = 111320 * COS_LAT;
export const KOKAPET_WORLD_SCALE = 0.14;

export function latLonToKokapetXZ(lat, lon) {
  return {
    x: Math.round((lon - ORIGIN_LON) * METERS_PER_DEG_LON * KOKAPET_WORLD_SCALE * 10) / 10,
    z: Math.round(-(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT * KOKAPET_WORLD_SCALE * 10) / 10,
  };
}

/**
 * Real-world landmark centers projected to prototype local XZ coordinates.
 * Arranged with proper compass orientation:
 * - Gachibowli (North)
 * - Financial District / Nanakramguda (Center-NE)
 * - Khajaguda Hills (East of Financial District)
 * - Narsingi (SE)
 * - Kokapet Lake (Center, east of ORR)
 * - Kokapet SEZ / Exit 1 (West-Center)
 * - Neopolis / Exit 1A (Far West)
 * - Gandipet / Osman Sagar Lake (SW)
 */
export const KOKAPET_LANDMARKS = Object.freeze({
  neopolis: { ...latLonToKokapetXZ(17.4055, 78.3080), label: 'Neopolis Layout' },
  exit1A: { ...latLonToKokapetXZ(17.4055, 78.3185), label: 'ORR Exit 1A · Neopolis Trumpet' },
  kokapetSez: { ...latLonToKokapetXZ(17.4005, 78.3205), label: 'Kokapet SEZ' },
  exit1: { ...latLonToKokapetXZ(17.4015, 78.3295), label: 'ORR Exit 1 · Kokapet' },
  kokapetLake: { x: 46, z: 76, rx: 64, rz: 44, label: 'Kokapet Lake (Kotha Cheruvu)' },
  gandipetLake: { ...latLonToKokapetXZ(17.3865, 78.3030), rx: 220, rz: 155, label: 'Gandipet Lake (Osman Sagar)' },
  financialDistrict: { ...latLonToKokapetXZ(17.4170, 78.3485), label: 'Financial District' },
  nanakramguda: { ...latLonToKokapetXZ(17.4145, 78.3415), label: 'Nanakramguda' },
  khajagudaHills: { ...latLonToKokapetXZ(17.4150, 78.3615), label: 'Khajaguda Hills' },
  gachibowli: { ...latLonToKokapetXZ(17.4325, 78.3475), label: 'Gachibowli · Exit 19' },
  narsingi: { ...latLonToKokapetXZ(17.3905, 78.3600), label: 'Narsingi · Exit 18A' },
});

/**
 * Geographic streaming & culling sectors.
 */
export const KOKAPET_SECTORS = Object.freeze([
  { id: 'kokapet_exit1', label: 'Kokapet & Exit 1', x: -130, z: 75, cullRadius: 680 },
  { id: 'neopolis_1a', label: 'Neopolis & Exit 1A', x: -380, z: 20, cullRadius: 680 },
  { id: 'financial_district', label: 'Financial District', x: 150, z: -155, cullRadius: 680 },
  { id: 'gachibowli', label: 'Gachibowli Corridor', x: 120, z: -410, cullRadius: 680 },
  { id: 'narsingi', label: 'Narsingi & Golden Mile', x: 260, z: 230, cullRadius: 680 },
  { id: 'lakes_khajaguda', label: 'Lakes & Khajaguda Hills', x: 80, z: 40, cullRadius: 820 },
]);

/**
 * Core ORR centerline waypoints running cleanly SW (Narsingi/Gandipet east shore)
 * -> NW (Kokapet Exit 1 -> Exit 1A Neopolis -> Nanakramguda West -> Gachibowli Exit 19).
 * Separate carriageways are offset strictly perpendicular to this axis with a 4.8m central median!
 */
const ORR_AXIS_PTS = [
  [-50, 410, 0.0],    // South approach (towards APPA / Exit 18)
  [-92, 260, 0.0],    // Narsingi–Kokapet approach
  [-136, 130, 0.0],   // Kokapet SEZ south
  [-168, 40, 0.0],    // Kokapet Exit 1 straight (at-grade under Golden Mile flyover!)
  [-184, -70, 0.0],   // Between Exit 1 and Exit 1A
  [-190, -180, 0.0],  // Neopolis Exit 1A zone (at-grade under Neopolis trumpet deck!)
  [-164, -300, 0.0],  // Nanakramguda west curve
  [-96, -405, 0.0],   // Financial District west
  [0, -490, 0.0],     // Gachibowli Exit 19 approach
  [120, -550, 0.0],   // Gachibowli north curve
];

function buildOffsetAxis(pts, lateralOffset, yOverrideFn = null) {
  const curve = new THREE.CatmullRomCurve3(
    pts.map(([x, z, y]) => new THREE.Vector3(x, y, z)),
    false,
    'catmullrom',
    0.45
  );
  const segCount = 60;
  const up = new THREE.Vector3(0, 1, 0);
  const out = [];
  for (let i = 0; i <= segCount; i += 1) {
    const t = i / segCount;
    const p = curve.getPointAt(t);
    const tang = curve.getTangentAt(t).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(tang, up).normalize();
    const y = yOverrideFn ? yOverrideFn(t, p) : p.y;
    out.push([
      Math.round((p.x + right.x * lateralOffset) * 100) / 100,
      Math.round(y * 100) / 100,
      Math.round((p.z + right.z * lateralOffset) * 100) / 100,
    ]);
  }
  return out;
}

/**
 * Sample a point and tangent along any polyline control array at normalized t in [0..1].
 */
export function samplePolylineAt(points, t) {
  const curve = new THREE.CatmullRomCurve3(
    points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    false,
    'catmullrom',
    0.42
  );
  const tc = Math.max(0, Math.min(1, t));
  const p = curve.getPointAt(tc);
  const tang = curve.getTangentAt(tc).normalize();
  const flatRight = new THREE.Vector3().crossVectors(
    new THREE.Vector3(tang.x, 0, tang.z).normalize(),
    new THREE.Vector3(0, 1, 0)
  ).normalize();
  return { p, tang, right: flatRight };
}

/**
 * Smooth S-curve cubic connector between two endpoints with matched tangent handles
 * so ramps, merges, diverges, and bridge approaches have zero steps or kinks.
 */
function buildRampPoints(pStart, tStart, pEnd, tEnd, handleLen = 36, yMidLift = 0, segs = 16) {
  const c0 = pStart.clone();
  const c1 = pStart.clone().addScaledVector(tStart, handleLen);
  const c2 = pEnd.clone().addScaledVector(tEnd, -handleLen);
  const c3 = pEnd.clone();
  const bez = new THREE.CubicBezierCurve3(c0, c1, c2, c3);
  const pts = [];
  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    const v = bez.getPointAt(t);
    const lift = yMidLift !== 0 ? Math.sin(t * Math.PI) * yMidLift : 0;
    pts.push([
      Math.round(v.x * 100) / 100,
      Math.round((v.y + lift) * 100) / 100,
      Math.round(v.z * 100) / 100,
    ]);
  }
  return pts;
}

// Physical separation constants (real-scale meters converted cleanly to prototype units)
export const ORR_HALF_WIDTH = 7.2;       // 4-lane carriageway (14.4m wide)
export const MEDIAN_GAP = 4.6;           // Physical central median separating NB & SB
export const SVC_OFFSET = 25.0;          // Independent parallel service road center offset from ORR axis
export const SVC_HALF_WIDTH = 3.8;       // 2-lane service road (7.6m wide)
export const RAMP_HALF_WIDTH = 3.4;      // 1-lane+shoulder exit/entry/loop ramp (6.8m wide)
export const ARTERIAL_HALF_WIDTH = 5.4;  // 4-lane divided radial/masterplan road
export const LOCAL_HALF_WIDTH = 3.6;     // 2-lane local access street

// Build exact separate ORR carriageways and parallel service roads
const NB_CENTER_OFF = +(ORR_HALF_WIDTH + MEDIAN_GAP * 0.5); // East side of axis (+right heading North)
const SB_CENTER_OFF = -(ORR_HALF_WIDTH + MEDIAN_GAP * 0.5); // West side of axis (-right heading North)

const orrNbPts = buildOffsetAxis(ORR_AXIS_PTS, NB_CENTER_OFF);
const orrSbPts = buildOffsetAxis(ORR_AXIS_PTS, SB_CENTER_OFF).reverse(); // Heading South!
const svcEastPts = buildOffsetAxis(ORR_AXIS_PTS, +SVC_OFFSET);
const svcWestPts = buildOffsetAxis(ORR_AXIS_PTS, -SVC_OFFSET).reverse();

// Anchor points along ORR & Service Roads for exact zero-gap ramp merge/diverge connections
const e1_nb_off = samplePolylineAt(orrNbPts, 0.34);     // Kokapet Exit 1 NB diverge
const e1_nb_on = samplePolylineAt(orrNbPts, 0.44);      // Kokapet Exit 1 NB merge
const e1_sb_off = samplePolylineAt(orrSbPts, 0.56);     // Kokapet Exit 1 SB diverge
const e1_sb_on = samplePolylineAt(orrSbPts, 0.66);      // Kokapet Exit 1 SB merge

const e1a_nb_off = samplePolylineAt(orrNbPts, 0.57);    // Neopolis Exit 1A NB diverge
const e1a_nb_on = samplePolylineAt(orrNbPts, 0.67);     // Neopolis Exit 1A NB merge
const e1a_sb_off = samplePolylineAt(orrSbPts, 0.33);    // Neopolis Exit 1A SB diverge
const e1a_sb_on = samplePolylineAt(orrSbPts, 0.43);     // Neopolis Exit 1A SB merge

// Elevated bridge centerline crossings (clearly separated vertically above ORR y=0 -> deck y=8.4!)
const GOLDEN_MILE_DECK_Y = 8.4;
const NEOPOLIS_DECK_Y = 8.2;
const FD_FLYOVER_DECK_Y = 5.4;
const UNDERPASS_FLOOR_Y = -4.0;

// Key road intersection anchor nodes
const kokapetWestHub = new THREE.Vector3(-258, 0.0, 26);
const kokapetEastHub = new THREE.Vector3(-76, 0.0, 26);
const neopolisWestHub = new THREE.Vector3(-332, 0.0, -172);
const neopolisEastHub = new THREE.Vector3(-96, 0.0, -172);

// Offset anchor points strictly onto the OUTER edge of carriageways (no crossing median!)
const edgePt = (s, sideSign, widthOffset) =>
  s.p.clone().addScaledVector(s.right, sideSign * widthOffset);

const e1_nb_off_start = edgePt(e1_nb_off, +1, ORR_HALF_WIDTH - 0.6);
const e1_nb_on_end = edgePt(e1_nb_on, +1, ORR_HALF_WIDTH - 0.6);
const e1_sb_off_start = edgePt(e1_sb_off, +1, ORR_HALF_WIDTH - 0.6);
const e1_sb_on_end = edgePt(e1_sb_on, +1, ORR_HALF_WIDTH - 0.6);

const e1a_nb_off_start = edgePt(e1a_nb_off, +1, ORR_HALF_WIDTH - 0.6);
const e1a_nb_on_end = edgePt(e1a_nb_on, +1, ORR_HALF_WIDTH - 0.6);
const e1a_sb_off_start = edgePt(e1a_sb_off, +1, ORR_HALF_WIDTH - 0.6);
const e1a_sb_on_end = edgePt(e1a_sb_on, +1, ORR_HALF_WIDTH - 0.6);

/**
 * Full Multi-Level Typed Road Network Graph.
 * Every segment has separate geometry, separate Rapier3D trimesh collider,
 * separate barrier/parapet colliders, and explicit connectivity metadata.
 */
export function buildKokapetRoadGraph() {
  const edges = [
    // 1. Physically separated 8-lane Nehru ORR main carriageways
    {
      id: 'orr_nb',
      type: 'main_carriageway',
      label: 'Nehru ORR Northbound (4 Lanes)',
      oneWay: true,
      lanes: 4,
      halfWidth: ORR_HALF_WIDTH,
      friction: 1.48,
      elevationKind: 'at_grade',
      barrierLeft: true,   // Central median barrier
      barrierRight: true,  // Outer barrier (suppressed strictly at ramp gore openings)
      openingsRight: [[0.32, 0.365], [0.415, 0.46], [0.55, 0.595], [0.645, 0.69]],
      sector: 'kokapet_exit1',
      points: orrNbPts,
      connectsTo: ['ramp_e1_nb_off', 'ramp_e1a_nb_off', 'radial_old_mumbai'],
      connectsFrom: ['ramp_e1_nb_on', 'ramp_e1a_nb_on'],
    },
    {
      id: 'orr_sb',
      type: 'main_carriageway',
      label: 'Nehru ORR Southbound (4 Lanes)',
      oneWay: true,
      lanes: 4,
      halfWidth: ORR_HALF_WIDTH,
      friction: 1.48,
      elevationKind: 'at_grade',
      barrierLeft: true,   // Central median barrier
      barrierRight: true,  // Outer barrier (suppressed strictly at ramp gore openings)
      openingsRight: [[0.31, 0.355], [0.405, 0.45], [0.54, 0.585], [0.635, 0.68]],
      sector: 'kokapet_exit1',
      points: orrSbPts,
      connectsTo: ['ramp_e1_sb_off', 'ramp_e1a_sb_off'],
      connectsFrom: ['ramp_e1_sb_on', 'ramp_e1a_sb_on', 'radial_old_mumbai'],
    },

    // 2. Independent parallel Service Roads (never merged with ORR!)
    {
      id: 'svc_east',
      type: 'service_road',
      label: 'ORR East Service Road (Kokapet–FD)',
      oneWay: false,
      lanes: 2,
      halfWidth: SVC_HALF_WIDTH,
      friction: 1.32,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: true,
      sector: 'kokapet_exit1',
      points: svcEastPts,
      connectsTo: ['radial_golden_mile', 'radial_neopolis_east'],
      connectsFrom: ['radial_golden_mile', 'radial_neopolis_east'],
    },
    {
      id: 'svc_west',
      type: 'service_road',
      label: 'ORR West Service Road (Neopolis–SEZ)',
      oneWay: false,
      lanes: 2,
      halfWidth: SVC_HALF_WIDTH,
      friction: 1.32,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: true,
      sector: 'neopolis_1a',
      points: svcWestPts,
      connectsTo: ['radial_kokapet_sez', 'radial_neopolis_spine'],
      connectsFrom: ['radial_kokapet_sez', 'radial_neopolis_spine'],
    },

    // 3. Kokapet Exit 1 Multi-Level Flyover (carries Golden Mile Rd OVER ORR & Service Roads!)
    {
      id: 'flyover_kokapet_e1',
      type: 'flyover',
      label: 'Kokapet Exit 1 Overpass Bridge',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.40,
      elevationKind: 'elevated',
      hasParapet: true,
      hasPillars: true,
      barrierLeft: true,
      barrierRight: true,
      sector: 'kokapet_exit1',
      points: [
        [-295, 0.0, 26],
        [-258, 0.6, 26],
        [-224, 5.2, 26],
        [-190, GOLDEN_MILE_DECK_Y, 26],
        [-152, GOLDEN_MILE_DECK_Y, 26],
        [-114, 5.0, 26],
        [-76, 0.6, 26],
        [-38, 0.0, 26],
      ],
      connectsTo: ['radial_golden_mile', 'radial_kokapet_sez'],
      connectsFrom: ['radial_golden_mile', 'radial_kokapet_sez'],
    },
    // Kokapet Exit 1 Ramps (physically separate diverge/merge + loop ramp)
    {
      id: 'ramp_e1_nb_off',
      type: 'exit_ramp',
      label: 'Exit 1 NB Off-Ramp → Kokapet / FD',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'kokapet_exit1',
      points: buildRampPoints(
        e1_nb_off_start,
        e1_nb_off.tang,
        kokapetEastHub,
        new THREE.Vector3(0.4, 0, -0.92).normalize(),
        42,
        0.0
      ),
      connectsFrom: ['orr_nb'],
      connectsTo: ['radial_golden_mile'],
    },
    {
      id: 'ramp_e1_nb_on',
      type: 'entry_ramp',
      label: 'Exit 1 NB On-Ramp ← Golden Mile Rd',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'kokapet_exit1',
      points: buildRampPoints(
        kokapetEastHub,
        new THREE.Vector3(-0.35, 0, -0.94).normalize(),
        e1_nb_on_end,
        e1_nb_on.tang,
        40,
        0.0
      ),
      connectsFrom: ['radial_golden_mile'],
      connectsTo: ['orr_nb'],
    },
    {
      id: 'ramp_e1_sb_off',
      type: 'exit_ramp',
      label: 'Exit 1 SB Off-Ramp → Kokapet SEZ',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'kokapet_exit1',
      points: buildRampPoints(
        e1_sb_off_start,
        e1_sb_off.tang,
        kokapetWestHub,
        new THREE.Vector3(-0.3, 0, 0.95).normalize(),
        38,
        0.0
      ),
      connectsFrom: ['orr_sb'],
      connectsTo: ['radial_kokapet_sez'],
    },
    {
      id: 'ramp_e1_sb_on',
      type: 'entry_ramp',
      label: 'Exit 1 SB On-Ramp ← Kokapet SEZ',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'kokapet_exit1',
      points: buildRampPoints(
        kokapetWestHub,
        new THREE.Vector3(0.35, 0, 0.94).normalize(),
        e1_sb_on_end,
        e1_sb_on.tang,
        38,
        0.0
      ),
      connectsFrom: ['radial_kokapet_sez'],
      connectsTo: ['orr_sb'],
    },
    {
      id: 'loop_e1_ne',
      type: 'loop_ramp',
      label: 'Exit 1 Cloverleaf Loop Ramp (NE)',
      oneWay: true,
      lanes: 1,
      halfWidth: 3.1,
      friction: 1.35,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'kokapet_exit1',
      points: [
        [-76, 0.2, 26],
        [-64, 0.2, 54],
        [-92, 0.2, 74],
        [-126, 0.2, 58],
        [-130, 0.15, 22],
        [-118, 0.05, -24],
      ],
      connectsFrom: ['flyover_kokapet_e1'],
      connectsTo: ['svc_east'],
    },

    // 4. Neopolis Trumpet Interchange (ORR Exit 1A — distinct west-side trumpet!)
    {
      id: 'flyover_neopolis_1a',
      type: 'flyover',
      label: 'Neopolis Exit 1A Trumpet Overpass',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.40,
      elevationKind: 'elevated',
      hasParapet: true,
      hasPillars: true,
      barrierLeft: true,
      barrierRight: true,
      sector: 'neopolis_1a',
      points: [
        [-360, 0.0, -172],
        [-312, 0.8, -172],
        [-248, 5.2, -172],
        [-208, NEOPOLIS_DECK_Y, -172],
        [-164, NEOPOLIS_DECK_Y, -172],
        [-126, 5.0, -172],
        [-96, 0.4, -172],
      ],
      connectsTo: ['radial_neopolis_spine', 'radial_neopolis_east'],
      connectsFrom: ['radial_neopolis_spine', 'radial_neopolis_east'],
    },
    {
      id: 'ramp_e1a_nb_off',
      type: 'exit_ramp',
      label: 'Exit 1A NB Off-Ramp → Neopolis',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'neopolis_1a',
      points: buildRampPoints(
        e1a_nb_off_start,
        e1a_nb_off.tang,
        neopolisEastHub,
        new THREE.Vector3(-0.6, 0, -0.8).normalize(),
        42,
        0.0
      ),
      connectsFrom: ['orr_nb'],
      connectsTo: ['flyover_neopolis_1a'],
    },
    {
      id: 'ramp_e1a_trumpet_loop',
      type: 'loop_ramp',
      label: 'Exit 1A Iconic 270° Trumpet Loop Ramp',
      oneWay: true,
      lanes: 2,
      halfWidth: 3.3,
      friction: 1.36,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'neopolis_1a',
      points: [
        [-312, 0.25, -172],
        [-338, 0.25, -132],
        [-314, 0.25, -88],
        [-262, 0.25, -82],
        [-230, 0.15, -118],
        [-238, 0.05, -158],
      ],
      connectsFrom: ['flyover_neopolis_1a'],
      connectsTo: ['svc_west'],
    },
    {
      id: 'ramp_e1a_nb_on',
      type: 'entry_ramp',
      label: 'Exit 1A NB On-Ramp ← Neopolis',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'neopolis_1a',
      points: buildRampPoints(
        neopolisEastHub,
        new THREE.Vector3(-0.2, 0, -0.98).normalize(),
        e1a_nb_on_end,
        e1a_nb_on.tang,
        40,
        0.0
      ),
      connectsFrom: ['flyover_neopolis_1a'],
      connectsTo: ['orr_nb'],
    },
    {
      id: 'ramp_e1a_sb_off',
      type: 'exit_ramp',
      label: 'Exit 1A SB Off-Ramp → Neopolis',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'neopolis_1a',
      points: buildRampPoints(
        e1a_sb_off_start,
        e1a_sb_off.tang,
        neopolisWestHub,
        new THREE.Vector3(-0.92, 0, 0.4).normalize(),
        42,
        0.0
      ),
      connectsFrom: ['orr_sb'],
      connectsTo: ['radial_neopolis_spine'],
    },
    {
      id: 'ramp_e1a_sb_on',
      type: 'entry_ramp',
      label: 'Exit 1A SB On-Ramp ← Neopolis',
      oneWay: true,
      lanes: 2,
      halfWidth: RAMP_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'ramp',
      barrierLeft: true,
      barrierRight: true,
      sector: 'neopolis_1a',
      points: buildRampPoints(
        neopolisWestHub,
        new THREE.Vector3(0.4, 0, 0.92).normalize(),
        e1a_sb_on_end,
        e1a_sb_on.tang,
        42,
        0.0
      ),
      connectsFrom: ['radial_neopolis_spine'],
      connectsTo: ['orr_sb'],
    },

    // 5. Radial Arterial Corridors (Golden Mile, Kokapet SEZ, Neopolis Spine, Financial District, Old Mumbai Hwy)
    {
      id: 'radial_golden_mile',
      type: 'radial',
      label: 'Golden Mile Road (Kokapet → Narsingi)',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.36,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'narsingi',
      points: [
        [-38, 0.0, 26],
        [45, 0.0, 148],
        [156, 0.0, 232],
        [285, 0.0, 248],
        [405, 0.0, 210],
      ],
      connectsFrom: ['flyover_kokapet_e1', 'svc_east'],
      connectsTo: ['radial_narsingi_fd'],
    },
    {
      id: 'radial_kokapet_sez',
      type: 'radial',
      label: 'Kokapet SEZ / Shankarpally Road',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.36,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'kokapet_exit1',
      points: [
        [-295, 0.0, 26],
        [-385, 0.0, 18],
        [-475, 0.0, -8],
        [-545, 0.0, -58],
      ],
      connectsFrom: ['flyover_kokapet_e1', 'svc_west'],
      connectsTo: ['local_neopolis_s'],
    },
    {
      id: 'radial_neopolis_spine',
      type: 'radial',
      label: 'Neopolis Master-Plan Boulevard (120ft Rd)',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.38,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'neopolis_1a',
      points: [
        [-360, 0.0, -172],
        [-455, 0.0, -162],
        [-545, 0.0, -138],
        [-605, 0.0, -98],
      ],
      connectsFrom: ['flyover_neopolis_1a', 'ramp_e1a_sb_off'],
      connectsTo: ['local_neopolis_n', 'local_neopolis_s'],
    },
    {
      id: 'radial_neopolis_east',
      type: 'radial',
      label: 'Nanakramguda–Financial District Link',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.36,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'financial_district',
      points: [
        [-96, 0.0, -172],
        [4, 0.0, -172],
        [104, 0.0, -172],
        [208, 0.0, -158],
      ],
      connectsFrom: ['flyover_neopolis_1a', 'svc_east'],
      connectsTo: ['flyover_fd_isb', 'underpass_nanakramguda'],
    },
    {
      id: 'radial_old_mumbai',
      type: 'radial',
      label: 'Old Mumbai Hwy (Gachibowli Exit 19)',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.40,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'gachibowli',
      points: [
        [120, 0.0, -550],
        [165, 0.0, -490],
        [190, 0.0, -395],
        [162, 0.0, -295],
        [136, 0.0, -210],
      ],
      connectsFrom: ['orr_nb'],
      connectsTo: ['underpass_nanakramguda', 'orr_sb'],
    },
    {
      id: 'radial_narsingi_fd',
      type: 'radial',
      label: 'Narsingi–Financial District Corridor',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.36,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'narsingi',
      points: [
        [285, 0.0, 248],
        [262, 0.0, 125],
        [242, 0.0, 12],
        [208, 0.0, -158],
      ],
      connectsFrom: ['radial_golden_mile'],
      connectsTo: ['radial_neopolis_east', 'flyover_fd_isb'],
    },

    // 6. Financial District Multi-Level Crossing: Underpass (y=-4.0m) cleanly BELOW Flyover (y=+5.4m)!
    {
      id: 'underpass_nanakramguda',
      type: 'underpass',
      label: 'Nanakramguda–ISB Grade-Separated Underpass',
      oneWay: false,
      lanes: 2,
      halfWidth: 4.8,
      friction: 1.36,
      elevationKind: 'underpass',
      barrierLeft: true,
      barrierRight: true,
      sector: 'financial_district',
      points: [
        [136, 0.0, -210],
        [136, -1.6, -162],
        [136, UNDERPASS_FLOOR_Y, -118],
        [136, UNDERPASS_FLOOR_Y, -72],
        [136, -1.6, -24],
        [136, 0.0, 28],
      ],
      connectsFrom: ['radial_old_mumbai'],
      connectsTo: ['local_fd_grid_a'],
    },
    {
      id: 'flyover_fd_isb',
      type: 'flyover',
      label: 'Financial District Elevated Viaduct (over Underpass)',
      oneWay: false,
      lanes: 4,
      halfWidth: ARTERIAL_HALF_WIDTH,
      friction: 1.40,
      elevationKind: 'elevated',
      hasParapet: true,
      hasPillars: true,
      barrierLeft: true,
      barrierRight: true,
      sector: 'financial_district',
      points: [
        [36, 0.0, -95],
        [72, 1.8, -95],
        [106, FD_FLYOVER_DECK_Y, -95],
        [168, FD_FLYOVER_DECK_Y, -95],
        [204, 1.8, -95],
        [242, 0.0, -95],
      ],
      connectsFrom: ['radial_neopolis_east'],
      connectsTo: ['radial_narsingi_fd'],
    },

    // 7. Local Connecting City Streets (Neopolis grid + Financial District internal grid)
    {
      id: 'local_neopolis_n',
      type: 'local',
      label: 'Neopolis North Avenue',
      oneWay: false,
      lanes: 2,
      halfWidth: LOCAL_HALF_WIDTH,
      friction: 1.28,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'neopolis_1a',
      points: [
        [-455, 0.0, -162],
        [-465, 0.0, -238],
        [-420, 0.0, -280],
        [-345, 0.0, -278],
      ],
      connectsFrom: ['radial_neopolis_spine'],
      connectsTo: ['svc_west'],
    },
    {
      id: 'local_neopolis_s',
      type: 'local',
      label: 'Neopolis South Connector (to Kokapet SEZ)',
      oneWay: false,
      lanes: 2,
      halfWidth: LOCAL_HALF_WIDTH,
      friction: 1.28,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'neopolis_1a',
      points: [
        [-455, 0.0, -162],
        [-462, 0.0, -96],
        [-475, 0.0, -8],
      ],
      connectsFrom: ['radial_neopolis_spine'],
      connectsTo: ['radial_kokapet_sez'],
    },
    {
      id: 'local_fd_grid_a',
      type: 'local',
      label: 'Financial District Campus Drive',
      oneWay: false,
      lanes: 2,
      halfWidth: LOCAL_HALF_WIDTH,
      friction: 1.30,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'financial_district',
      points: [
        [136, 0.0, 28],
        [152, 0.0, 96],
        [156, 0.0, 232],
      ],
      connectsFrom: ['underpass_nanakramguda'],
      connectsTo: ['radial_golden_mile'],
    },
    {
      id: 'local_fd_grid_b',
      type: 'local',
      label: 'ISB / Wipro Circle Loop Street',
      oneWay: false,
      lanes: 2,
      halfWidth: LOCAL_HALF_WIDTH,
      friction: 1.30,
      elevationKind: 'at_grade',
      barrierLeft: false,
      barrierRight: false,
      sector: 'financial_district',
      points: [
        [162, 0.0, -295],
        [258, 0.0, -278],
        [292, 0.0, -210],
        [208, 0.0, -158],
      ],
      connectsFrom: ['radial_old_mumbai'],
      connectsTo: ['radial_narsingi_fd'],
    },
  ];

  // Expected grade-separated crossings for automated clearance verification
  const crossings = [
    {
      id: 'crossing_kokapet_e1_nb',
      upperEdgeId: 'flyover_kokapet_e1',
      lowerEdgeId: 'orr_nb',
      minClearanceM: 6.2,
    },
    {
      id: 'crossing_kokapet_e1_sb',
      upperEdgeId: 'flyover_kokapet_e1',
      lowerEdgeId: 'orr_sb',
      minClearanceM: 6.2,
    },
    {
      id: 'crossing_neopolis_1a_nb',
      upperEdgeId: 'flyover_neopolis_1a',
      lowerEdgeId: 'orr_nb',
      minClearanceM: 6.0,
    },
    {
      id: 'crossing_neopolis_1a_sb',
      upperEdgeId: 'flyover_neopolis_1a',
      lowerEdgeId: 'orr_sb',
      minClearanceM: 6.0,
    },
    {
      id: 'crossing_fd_underpass',
      upperEdgeId: 'flyover_fd_isb',
      lowerEdgeId: 'underpass_nanakramguda',
      minClearanceM: 7.0,
    },
  ];

  return { edges, crossings };
}

/**
 * Playable continuous closed racing loop tracing actual Hyderabad western corridor roads:
 * ORR Northbound (Kokapet -> Exit 1A -> Gachibowli Exit 19)
 * -> Old Mumbai Hwy (Gachibowli -> Nanakramguda)
 * -> Financial District / Narsingi Corridor
 * -> Golden Mile Rd (Narsingi -> Kokapet Lake south)
 * -> ORR Return Connector south of Kokapet Exit 1.
 * Flat Y=0 start/finish straight on ORR Northbound near Kokapet Exit 1.
 */
const PLAYABLE_LOOP_WAYPOINTS = [
  new THREE.Vector3(-42, 0.0, 396),
  new THREE.Vector3(-82, 0.0, 260),
  new THREE.Vector3(-126, 0.0, 130),
  new THREE.Vector3(-158, 0.0, 40),    // Start/Finish straight (ORR NB)
  new THREE.Vector3(-174, 0.0, -70),
  new THREE.Vector3(-180, 0.0, -180),  // Past Neopolis Exit 1A
  new THREE.Vector3(-154, 0.0, -300),
  new THREE.Vector3(-86, 0.0, -405),
  new THREE.Vector3(8, 0.0, -490),     // Gachibowli Exit 19
  new THREE.Vector3(120, 0.0, -540),
  new THREE.Vector3(172, 0.0, -460),   // Old Mumbai Hwy east-south
  new THREE.Vector3(198, 0.0, -340),
  new THREE.Vector3(248, 0.0, -210),   // Financial District skyline
  new THREE.Vector3(270, 0.0, -40),
  new THREE.Vector3(286, 0.0, 135),    // Narsingi corridor
  new THREE.Vector3(268, 0.0, 245),    // Golden Mile corner
  new THREE.Vector3(156, 0.0, 286),
  new THREE.Vector3(48, 0.0, 355),
];

export const HYDERABAD_KOKAPET_PRESET = Object.freeze({
  id: 'hyderabad-kokapet',
  name: 'Hyderabad ORR — Kokapet & Financial District',
  shortName: 'KOKAPET ORR',
  subtitle: 'Prototype · Exit 1, Neopolis 1A, FD, Lakes & Khajaguda Hills',
  controlPoints: PLAYABLE_LOOP_WAYPOINTS,
  finishLine: { x: -158, z: 40 },
  pitWallBounds: null,
  maxBankAngle: 0.04,
  hillAmplitude: 0.35,
  treeCount: 950,
  grassPalette: [0x7da852, 0x6c9646, 0x8cb35b],
  asphaltTint: 0x313741,
  tunnels: [],
  hasStadiumBowl: false,
  hasDaytonaComplex: false,
  hasHyderabadOrr: false,
  hasKokapetPrototype: true,
  isExpressway: true,
  cornerNames: [
    [0.05, 'ORR NB · KOKAPET EXIT 1'],
    [0.18, 'ORR NB · NEOPOLIS EXIT 1A'],
    [0.34, 'EXIT 19 · GACHIBOWLI'],
    [0.50, 'OLD MUMBAI HWY · NANAKRAMGUDA'],
    [0.64, 'FINANCIAL DISTRICT'],
    [0.78, 'EXIT 18A · NARSINGI'],
    [0.90, 'GOLDEN MILE ROAD'],
  ],
});

/**
 * Curated architectural district clusters for realistic Hyderabad skyline variation.
 * Types: 'glass_tower' | 'it_campus' | 'apartment' | 'commercial' | 'parking' | 'hospital' | 'school' | 'construction'
 */
export const KOKAPET_DISTRICTS = Object.freeze([
  // Neopolis High-Rise Zone (west of Exit 1A)
  { id: 'neopolis_core', sector: 'neopolis_1a', cx: -465, cz: -175, radius: 135, count: 28, mix: ['apartment', 'glass_tower', 'construction', 'commercial', 'parking'] },
  // Financial District Corporate Skyline (NE of Kokapet Lake)
  { id: 'fd_core', sector: 'financial_district', cx: 110, cz: -235, radius: 145, count: 34, mix: ['glass_tower', 'it_campus', 'commercial', 'parking', 'construction'] },
  // Nanakramguda IT & Hospital Cluster
  { id: 'nanakramguda_core', sector: 'financial_district', cx: 20, cz: -105, radius: 95, count: 16, mix: ['it_campus', 'glass_tower', 'hospital', 'parking', 'commercial'] },
  // Gachibowli Corridor
  { id: 'gachibowli_core', sector: 'gachibowli', cx: 88, cz: -410, radius: 115, count: 22, mix: ['glass_tower', 'apartment', 'school', 'commercial'] },
  // Kokapet SEZ & Residential
  { id: 'kokapet_sez_core', sector: 'kokapet_exit1', cx: -320, cz: 78, radius: 95, count: 16, mix: ['apartment', 'commercial', 'construction', 'school'] },
  // Narsingi Residential Towers & Commercial
  { id: 'narsingi_core', sector: 'narsingi', cx: 360, cz: 195, radius: 115, count: 18, mix: ['apartment', 'commercial', 'hospital', 'parking'] },
]);

/**
 * Natural Khajaguda granite rock formations (distinct outcrops east of Financial District).
 */
export const KHAJAGUDA_ROCKS = Object.freeze([
  { x: 358, z: -135, rx: 62, ry: 34, rz: 48, yaw: 0.4 },
  { x: 405, z: -72, rx: 52, ry: 28, rz: 44, yaw: 1.2 },
  { x: 372, z: -18, rx: 46, ry: 24, rz: 36, yaw: 2.1 },
  { x: 438, z: -165, rx: 42, ry: 22, rz: 34, yaw: 0.8 },
  { x: 324, z: -195, rx: 32, ry: 18, rz: 28, yaw: 1.7 },
  // Distant western/northern rock ridges
  { x: -560, z: -310, rx: 68, ry: 30, rz: 50, yaw: 0.5 },
  { x: -245, z: 365, rx: 44, ry: 20, rz: 36, yaw: 2.4 },
]);
