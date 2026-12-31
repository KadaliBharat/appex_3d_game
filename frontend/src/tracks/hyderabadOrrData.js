import * as THREE from 'three';

/**
 * Geographic vector data for Hyderabad Nehru Outer Ring Road (HMDA ORR),
 * derived from real-world WGS84 coordinates (Patancheru, Dundigal, Medchal,
 * Shamirpet, Keesara, Ghatkesar, Pedda Amberpet, Bongulur, Tukkuguda,
 * Shamshabad/RGIA, APPA Junction, Narsingi, Gachibowli, HITEC City,
 * Financial District, Kokapet, Hussain Sagar, Osman Sagar, Himayat Sagar,
 * and Musi River).
 *
 * Projection: equirectangular centered on Hyderabad (17.392° N, 78.460° E),
 * scaled uniformly for playable GT3 expressway racing (~7.7 km continuous loop).
 * Compass convention: North = -Z, South = +Z, East = +X, West = -X.
 */

const ORIGIN_LAT = 17.392;
const ORIGIN_LON = 78.460;
const COS_LAT = Math.cos((ORIGIN_LAT * Math.PI) / 180);
const METERS_PER_DEG_LAT = 110574;
const METERS_PER_DEG_LON = 111320 * COS_LAT;
// 1 real-world km ≈ 48 world units (~7.5–8.0 km playable ORR loop)
export const HYD_WORLD_SCALE = 0.048;

export function latLonToOrrXZ(lat, lon) {
  return {
    x: Math.round((lon - ORIGIN_LON) * METERS_PER_DEG_LON * HYD_WORLD_SCALE * 10) / 10,
    z: Math.round(-(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT * HYD_WORLD_SCALE * 10) / 10,
  };
}

function pt(lat, lon, y = 0) {
  const { x, z } = latLonToOrrXZ(lat, lon);
  return new THREE.Vector3(x, y, z);
}

/**
 * Clockwise Nehru Outer Ring Road centerline loop starting on the
 * Western Financial District / Gachibowli straight (flat Y=0 start/finish),
 * heading North → Patancheru → Dundigal → Medchal → Shamirpet → Keesara →
 * Ghatkesar → Pedda Amberpet → Bongulur → Tukkuguda → Shamshabad (RGIA) →
 * APPA Junction → Narsingi → Gachibowli.
 */
const ORR_WAYPOINTS_WGS84 = [
  // Western IT corridor (flat Y=0 start/finish stretch facing North-NW)
  { lat: 17.400, lon: 78.350, y: 0.0 },   // Start/Finish approach — Gachibowli / Exit 19
  { lat: 17.428, lon: 78.332, y: 0.0 },   // Nanakramguda / Financial District straight
  { lat: 17.456, lon: 78.316, y: 0.0 },   // Kollur / Tellapur climb start
  { lat: 17.492, lon: 78.282, y: 2.2 },   // Muthangi approach
  { lat: 17.530, lon: 78.234, y: 3.4 },   // Exit 3 — Patancheru (NW bend)
  { lat: 17.552, lon: 78.270, y: 4.0 },   // Sultanpur curve
  { lat: 17.562, lon: 78.336, y: 4.4 },   // Exit 4A — Mallampet / Bowrampet
  // Northern arc (Dundigal → Medchal → Shamirpet)
  { lat: 17.569, lon: 78.411, y: 3.6 },   // Exit 5 — Dundigal / Gundlapochampally
  { lat: 17.571, lon: 78.487, y: 2.6 },   // Exit 6 — Medchal (Kandlakoya NH44)
  { lat: 17.575, lon: 78.567, y: 3.8 },   // Exit 7 — Shamirpet (Rajiv Rahadari)
  // Eastern arc (Keesara → Ghatkesar → Pedda Amberpet)
  { lat: 17.542, lon: 78.622, y: 4.6 },   // Shamirpet-Keesara ridge
  { lat: 17.516, lon: 78.649, y: 3.8 },   // Exit 8 — Keesara
  { lat: 17.447, lon: 78.683, y: 2.4 },   // Exit 9 — Ghatkesar (Warangal Hwy NH163)
  { lat: 17.382, lon: 78.672, y: 2.8 },   // Exit 10 — Taramatipet / Musi E crossing
  { lat: 17.320, lon: 78.639, y: 2.2 },   // Exit 11 — Pedda Amberpet (Vijayawada NH65)
  // Southern arc (Bongulur → Tukkuguda → Shamshabad / RGIA Airport)
  { lat: 17.248, lon: 78.591, y: 2.6 },   // Exit 12 — Bongulur (Nagarjunasagar Hwy)
  { lat: 17.216, lon: 78.545, y: 2.0 },   // Exit 13 — Raviryala
  { lat: 17.207, lon: 78.490, y: 1.4 },   // Exit 14 — Tukkuguda (Srisailam Hwy)
  { lat: 17.224, lon: 78.436, y: 1.0 },   // Exit 15 — Pedda Golconda / Airport South
  { lat: 17.245, lon: 78.398, y: 0.8 },   // Exit 16 — Shamshabad / RGIA Airport Hub
  // Return North (Rajendranagar → APPA → Narsingi → Gachibowli)
  { lat: 17.298, lon: 78.384, y: 1.6 },   // Exit 17 — Rajendranagar / Himayat Sagar east
  { lat: 17.355, lon: 78.375, y: 1.2 },   // Exit 18 — APPA Junction (TSPA)
  { lat: 17.382, lon: 78.361, y: 0.4 },   // Exit 18A — Narsingi / Kokapet interchange
];

export const HYDERABAD_ORR_POINTS = ORR_WAYPOINTS_WGS84.map((w) => pt(w.lat, w.lon, w.y));

const FINISH_XZ = latLonToOrrXZ(17.428, 78.332);

export const HYDERABAD_ORR_PRESET = Object.freeze({
  id: 'hyderabad-orr',
  name: 'Hyderabad Outer Ring Road',
  shortName: 'HYD ORR',
  subtitle: 'Nehru ORR · Scaled 8-Lane Expressway (Patancheru–RGIA–HITEC)',
  controlPoints: HYDERABAD_ORR_POINTS,
  finishLine: { x: FINISH_XZ.x, z: FINISH_XZ.z },
  pitWallBounds: null,
  maxBankAngle: 0.08,
  hillAmplitude: 0.42,
  treeCount: 1450,
  grassPalette: [0x82b453, 0x6f9e46, 0x91be5e],
  asphaltTint: 0x353b45,
  tunnels: [],
  hasStadiumBowl: false,
  hasDaytonaComplex: false,
  hasHyderabadOrr: true,
  isExpressway: true,
  cornerNames: [
    [0.01, 'EXIT 1 · KOKAPET'],
    [0.04, 'EXIT 1A · NEOPOLIS'],
    [0.07, 'EXIT 19 · GACHIBOWLI'],
    [0.18, 'EXIT 3 · PATANCHERU'],
    [0.29, 'EXIT 5 · DUNDIGAL'],
    [0.34, 'EXIT 6 · MEDCHAL'],
    [0.40, 'EXIT 7 · SHAMIRPET'],
    [0.48, 'EXIT 8 · KEESARA'],
    [0.54, 'EXIT 9 · GHATKESAR'],
    [0.64, 'EXIT 11 · PEDDA AMBERPET'],
    [0.71, 'EXIT 12 · BONGULUR'],
    [0.78, 'EXIT 14 · TUKKUGUDA'],
    [0.85, 'EXIT 16 · RGIA AIRPORT'],
    [0.93, 'EXIT 18 · APPA JUNCTION'],
    [0.97, 'EXIT 18A · NARSINGI'],
  ],
});

/**
 * Named ORR interchanges (toll plazas, green overhead gantry signage,
 * entry/exit ramps, and cloverleaf/trumpet highway junctions).
 */
export const HYDERABAD_JUNCTIONS = Object.freeze([
  { exit: 'EXIT 1', name: 'KOKAPET', sub: 'GOLDEN MILE · KOKAPET SEZ', lat: 17.416, lon: 78.340, type: 'cloverleaf', sector: 'west_it', hasToll: true, detail: 'kokapet' },
  { exit: 'EXIT 1A', name: 'NEOPOLIS', sub: 'TRUMPET INTERCHANGE · 120FT RD', lat: 17.442, lon: 78.324, type: 'trumpet', sector: 'west_it', hasToll: false, detail: 'neopolis' },
  { exit: 'EXIT 3', name: 'PATANCHERU', sub: 'NH-65 MUMBAI HWY', lat: 17.530, lon: 78.234, type: 'cloverleaf', sector: 'west_it', hasToll: true },
  { exit: 'EXIT 5', name: 'DUNDIGAL', sub: 'AIR FORCE ACADEMY RD', lat: 17.569, lon: 78.411, type: 'trumpet', sector: 'north', hasToll: true },
  { exit: 'EXIT 6', name: 'MEDCHAL', sub: 'NH-44 NAGPUR HWY', lat: 17.571, lon: 78.487, type: 'cloverleaf', sector: 'north', hasToll: true },
  { exit: 'EXIT 7', name: 'SHAMIRPET', sub: 'SH-1 KARIMNAGAR HWY', lat: 17.575, lon: 78.567, type: 'trumpet', sector: 'north', hasToll: true },
  { exit: 'EXIT 8', name: 'KEESARA', sub: 'ECIL / CHERLAPALLY', lat: 17.516, lon: 78.649, type: 'trumpet', sector: 'east', hasToll: false },
  { exit: 'EXIT 9', name: 'GHATKESAR', sub: 'NH-163 WARANGAL HWY', lat: 17.447, lon: 78.683, type: 'cloverleaf', sector: 'east', hasToll: true },
  { exit: 'EXIT 11', name: 'PEDDA AMBERPET', sub: 'NH-65 VIJAYAWADA HWY', lat: 17.320, lon: 78.639, type: 'cloverleaf', sector: 'east', hasToll: true },
  { exit: 'EXIT 12', name: 'BONGULUR', sub: 'SH-19 NAGARJUNASAGAR', lat: 17.248, lon: 78.591, type: 'trumpet', sector: 'south_airport', hasToll: false },
  { exit: 'EXIT 14', name: 'TUKKUGUDA', sub: 'NH-765 SRISAILAM HWY', lat: 17.207, lon: 78.490, type: 'cloverleaf', sector: 'south_airport', hasToll: true },
  { exit: 'EXIT 16', name: 'SHAMSHABAD', sub: 'RGIA AIRPORT · NH-44', lat: 17.245, lon: 78.398, type: 'cloverleaf', sector: 'south_airport', hasToll: true },
  { exit: 'EXIT 18', name: 'APPA JUNCTION', sub: 'TSPA / RAJENDRANAGAR', lat: 17.355, lon: 78.375, type: 'trumpet', sector: 'lakes_sw', hasToll: true },
  { exit: 'EXIT 18A', name: 'NARSINGI', sub: 'KOKAPET / GANDIPET', lat: 17.382, lon: 78.361, type: 'trumpet', sector: 'west_it', hasToll: false, detail: 'narsingi' },
  { exit: 'EXIT 19', name: 'GACHIBOWLI', sub: 'HITEC CITY · FINANCIAL DIST', lat: 17.400, lon: 78.350, type: 'cloverleaf', sector: 'west_it', hasToll: true, detail: 'gachibowli' },
].map((j) => ({ ...j, ...latLonToOrrXZ(j.lat, j.lon) })));

/**
 * Geographic landmark centers (water bodies, IT corridors, airport, urban core).
 */
export const HYDERABAD_LANDMARKS = Object.freeze({
  hussainSagar: { ...latLonToOrrXZ(17.425, 78.473), rx: 142, rz: 155 },
  osmanSagar: { ...latLonToOrrXZ(17.383, 78.298), rx: 145, rz: 108 },
  himayatSagar: { ...latLonToOrrXZ(17.304, 78.344), rx: 132, rz: 108 },
  kokapetLake: { x: -492, z: -88, rx: 42, rz: 30 },
  neopolis: latLonToOrrXZ(17.438, 78.302),
  kokapetSez: latLonToOrrXZ(17.410, 78.318),
  khajagudaHills: { x: -332, z: -125 },
  hitecCity: latLonToOrrXZ(17.442, 78.383),
  gachibowli: latLonToOrrXZ(17.436, 78.355),
  financialDistrict: latLonToOrrXZ(17.417, 78.346),
  nanakramguda: latLonToOrrXZ(17.412, 78.358),
  kokapet: latLonToOrrXZ(17.392, 78.332),
  rgiaAirport: latLonToOrrXZ(17.262, 78.468),
  shamirpetLake: { ...latLonToOrrXZ(17.596, 78.562), rx: 78, rz: 52 },
  centralCity: latLonToOrrXZ(17.395, 78.475),
  industrialNorth: latLonToOrrXZ(17.542, 78.458),
  urbanEast: latLonToOrrXZ(17.412, 78.595),
});

/**
 * Major radial arterial highways connecting Nehru ORR exits inward to
 * Hyderabad's Inner Ring Road and urban core.
 */
export const HYDERABAD_RADIALS = Object.freeze([
  // NH-65 West (Patancheru -> Kukatpally -> Hussain Sagar)
  [latLonToOrrXZ(17.530, 78.234), latLonToOrrXZ(17.492, 78.342), latLonToOrrXZ(17.460, 78.415), latLonToOrrXZ(17.435, 78.455)],
  // NH-44 North (Medchal -> Kompally -> Secunderabad)
  [latLonToOrrXZ(17.571, 78.487), latLonToOrrXZ(17.515, 78.488), latLonToOrrXZ(17.452, 78.492)],
  // SH-1 NE (Shamirpet -> Alwal -> Secunderabad)
  [latLonToOrrXZ(17.575, 78.567), latLonToOrrXZ(17.510, 78.535), latLonToOrrXZ(17.455, 78.508)],
  // NH-163 East (Ghatkesar -> Uppal -> Central)
  [latLonToOrrXZ(17.447, 78.683), latLonToOrrXZ(17.420, 78.590), latLonToOrrXZ(17.400, 78.525)],
  // NH-65 SE (Pedda Amberpet -> LB Nagar -> Malakpet)
  [latLonToOrrXZ(17.320, 78.639), latLonToOrrXZ(17.348, 78.556), latLonToOrrXZ(17.372, 78.505)],
  // NH-44 South (Shamshabad -> Attapur -> Mehdipatnam -> Central)
  [latLonToOrrXZ(17.245, 78.398), latLonToOrrXZ(17.318, 78.426), latLonToOrrXZ(17.372, 78.442), latLonToOrrXZ(17.398, 78.462)],
  // Old Mumbai Hwy (Gachibowli -> HITEC City -> Jubilee Hills -> Panjagutta)
  [latLonToOrrXZ(17.400, 78.350), latLonToOrrXZ(17.432, 78.382), latLonToOrrXZ(17.432, 78.428), latLonToOrrXZ(17.424, 78.458)],
  // Srisailam Hwy (Tukkuguda -> Santoshnagar -> Old City)
  [latLonToOrrXZ(17.207, 78.490), latLonToOrrXZ(17.288, 78.492), latLonToOrrXZ(17.352, 78.485)],
  // RGIA Airport Access Expressway (EXIT 16 Shamshabad -> RGIA Terminal)
  [latLonToOrrXZ(17.245, 78.398), latLonToOrrXZ(17.253, 78.432), latLonToOrrXZ(17.262, 78.468)],
]);

/**
 * Inner Ring Road loop encircling central Hyderabad & Hussain Sagar.
 */
export const HYDERABAD_INNER_RING = Object.freeze([
  latLonToOrrXZ(17.456, 78.448),
  latLonToOrrXZ(17.452, 78.516),
  latLonToOrrXZ(17.412, 78.548),
  latLonToOrrXZ(17.365, 78.534),
  latLonToOrrXZ(17.346, 78.486),
  latLonToOrrXZ(17.362, 78.436),
  latLonToOrrXZ(17.405, 78.424),
  latLonToOrrXZ(17.438, 78.428),
]);

/**
 * Musi River meandering West → East through central Hyderabad south of Hussain Sagar.
 */
export const HYDERABAD_MUSI_RIVER = Object.freeze([
  latLonToOrrXZ(17.382, 78.316),
  latLonToOrrXZ(17.376, 78.368),
  latLonToOrrXZ(17.374, 78.418),
  latLonToOrrXZ(17.368, 78.462),
  latLonToOrrXZ(17.370, 78.514),
  latLonToOrrXZ(17.378, 78.575),
  latLonToOrrXZ(17.382, 78.636),
  latLonToOrrXZ(17.386, 78.698),
]);

/**
 * Geographic streaming sectors (used for distance-based loading/unloading & LOD culling).
 */
export const HYDERABAD_SECTORS = Object.freeze([
  { id: 'west_it', label: 'Western IT Corridor', ...latLonToOrrXZ(17.435, 78.348), cullRadius: 1180 },
  { id: 'north', label: 'Northern ORR (Dundigal–Medchal–Shamirpet)', ...latLonToOrrXZ(17.555, 78.470), cullRadius: 1220 },
  { id: 'east', label: 'Eastern ORR (Keesara–Ghatkesar–Amberpet)', ...latLonToOrrXZ(17.425, 78.640), cullRadius: 1200 },
  { id: 'south_airport', label: 'Southern ORR & RGIA Airport', ...latLonToOrrXZ(17.235, 78.472), cullRadius: 1280 },
  { id: 'central_city', label: 'Central Hyderabad & Hussain Sagar', ...latLonToOrrXZ(17.410, 78.475), cullRadius: 1380 },
  { id: 'lakes_sw', label: 'Osman Sagar & Himayat Sagar', ...latLonToOrrXZ(17.345, 78.335), cullRadius: 1180 },
]);
