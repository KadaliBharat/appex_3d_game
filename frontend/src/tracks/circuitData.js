import * as THREE from 'three';
import { HYDERABAD_ORR_PRESET } from './hyderabadOrrData.js';
import { HYDERABAD_KOKAPET_PRESET } from './kokapetPrototypeData.js';

export const ROAD_HALF_WIDTH = 7.6;
export const BARRIER_HALF_WIDTH = 11.6;
export const SAMPLES_COUNT = 800;

/**
 * Full-scale (~4.0 km) International Grand Prix Circuit spline inspired by undulating
 * Iberian/European circuits (fast DRS straight, Portimao elevation sweeps, technical hairpins,
 * Alpine Ridge sweepers, and Foro Sol twin-grandstand Stadium Bowl finish).
 */
const GP_CIRCUIT_POINTS = [
  new THREE.Vector3(-88, 0.0, 108),    // Pit Exit / Final Corner exit onto Main Straight (Y=0)
  new THREE.Vector3(105, 0.0, 108),    // Starting Grid & Gantry (Y=0)
  new THREE.Vector3(440, 0.0, 106),    // Long flat-out DRS straight (~530m straight)
  new THREE.Vector3(650, 3.6, 55),     // Turn 1 heavy braking & sweeping crest
  new THREE.Vector3(730, 9.2, -95),    // Turn 2 uphill fast sweeper (Hilltop Stand)
  new THREE.Vector3(565, 13.8, -245),  // Turn 3 Portimao Ridge crest drop
  new THREE.Vector3(665, 16.5, -430),  // Turn 4 fast S-bend exit
  new THREE.Vector3(500, 12.8, -620),  // Turn 5 downhill braking zone (gravel trap)
  new THREE.Vector3(280, 8.6, -715),   // Turn 5 Hairpin apex & exit (Grandstand)
  new THREE.Vector3(120, 6.4, -540),   // Turn 6 infield sweeping left
  new THREE.Vector3(-60, 10.4, -690),  // Turn 7 long climbing curve
  new THREE.Vector3(-320, 14.2, -700), // Back Ridge high-speed straight
  new THREE.Vector3(-565, 11.2, -560), // Turn 8 Alpine Bowl outer sweep
  new THREE.Vector3(-640, 6.8, -320),  // Turn 8-9 parabolic descent
  new THREE.Vector3(-470, 3.8, -165),  // Turn 9 sweeping fast bend
  new THREE.Vector3(-255, 2.4, -102),  // Turn 10 fast infield entry
  new THREE.Vector3(-156, 1.8, -32),   // Turn 10 smooth infield apex
  new THREE.Vector3(-174, 1.3, 12),    // Stadium Bowl Entry (Turn 11)
  new THREE.Vector3(-200, 0.8, 44),    // Foro Sol Stadium Bowl West Sweep
  new THREE.Vector3(-184, 0.35, 82),   // Final Horseshoe Bend (Turn 13)
  new THREE.Vector3(-144, 0.0, 105),   // Final Corner accelerating onto flat Y=0 Main Straight
];

/**
 * Full-scale (~5.75 km / 3.57 mi) Daytona International Speedway Road Course spline
 * inspired by the Rolex 24H layout: high-banked Tri-Oval Frontstretch, sharp braking into
 * Turn 1, International Horseshoe & West Horseshoe infield road course, smooth oval merge
 * onto 20-deg West Banking Bowl, flat-out Backstretch + Le Mans Bus Stop Chicane, and
 * sweeping 20-deg East Banking Bowl (Turns 3 & 4).
 */
const DAYTONA_CIRCUIT_POINTS = [
  new THREE.Vector3(388, 1.4, -682),   // Exiting East Oval T4 onto Tri-Oval Frontstretch
  new THREE.Vector3(195, 0.0, -736),   // Tri-Oval East Flat Straight (Start grid approach)
  new THREE.Vector3(40, 0.0, -736),    // Start / Finish Checkered Line & Gantry (Y=0)
  new THREE.Vector3(-160, 0.0, -736),  // Tri-Oval West Frontstretch
  new THREE.Vector3(-355, 0.4, -692),  // Tri-Oval West Dogleg Braking
  new THREE.Vector3(-452, 0.2, -616),  // Turn 1 (Left dive into infield)
  new THREE.Vector3(-372, 0.0, -504),  // Turn 2 (Curves East onto infield straight)
  new THREE.Vector3(-148, 0.0, -496),  // Approach to International Horseshoe
  new THREE.Vector3(28, 0.2, -478),    // Turn 3 International Horseshoe entry
  new THREE.Vector3(94, 0.3, -412),    // International Horseshoe apex
  new THREE.Vector3(-8, 0.2, -352),    // International Horseshoe exit West
  new THREE.Vector3(-238, 0.0, -284),  // Diagonal infield chute SW
  new THREE.Vector3(-398, 0.0, -172),  // Turn 5 West Horseshoe entry
  new THREE.Vector3(-486, 0.1, -98),   // West Horseshoe SW apex
  new THREE.Vector3(-546, 0.2, -182),  // West Horseshoe exit heading NNW
  new THREE.Vector3(-534, 0.3, -276),  // Infield return chute heading toward Turn 6
  new THREE.Vector3(-572, 0.9, -338),  // Turn 6 Oval Merge Kink onto West Banked Bowl
  new THREE.Vector3(-684, 2.8, -292),  // Oval Turn 1/2 entry rising onto banking
  new THREE.Vector3(-762, 4.4, -162),  // West Oval Bowl High-Bank Mid
  new THREE.Vector3(-742, 4.4, 34),    // West Oval Bowl Exit Bowl
  new THREE.Vector3(-596, 2.5, 158),   // Oval Turn 2 Exit descending onto Backstretch
  new THREE.Vector3(-345, 0.2, 196),   // Backstretch West
  new THREE.Vector3(-45, 0.0, 196),    // Backstretch Mid (flat-out speedway straight)
  new THREE.Vector3(115, 0.0, 196),    // Le Mans Chicane (Bus Stop) braking
  new THREE.Vector3(165, 0.0, 166),    // Le Mans Chicane left flick
  new THREE.Vector3(230, 0.0, 166),    // Le Mans Chicane right flick
  new THREE.Vector3(282, 0.0, 196),    // Backstretch East Exit
  new THREE.Vector3(468, 0.8, 188),    // Oval Turn 3 Entry onto banking
  new THREE.Vector3(692, 3.6, 84),     // East Oval Bowl Entry
  new THREE.Vector3(812, 4.8, -144),   // East Oval Bowl Apex
  new THREE.Vector3(788, 4.8, -394),   // East Oval Bowl Turn 4
  new THREE.Vector3(620, 3.0, -582),   // Turn 4 Exit sweeping onto Tri-Oval Frontstretch
];

export const TRACK_PRESETS = [
  {
    id: 'gp-circuit',
    name: 'Apex International Circuit',
    shortName: 'GP CIRCUIT',
    subtitle: 'Full 4.0 km Grand Prix Stadium & Ridge',
    controlPoints: GP_CIRCUIT_POINTS,
    finishLine: { x: 40, z: 108 },
    pitWallBounds: { side: -1, xMin: -68, xMax: 78, wallZ: 119.2, blendXMin: -128, blendXMax: 148, blendZMin: 94, blendZMax: 142, straightZMin: 96, straightXMin: -104, straightXMax: 108 },
    hillAmplitude: 1.05,
    treeCount: 1650,
    grassPalette: [0x9ad864, 0x7ab849, 0x8cc956],
    asphaltTint: 0x454d58,
    tunnels: [],
    hasStadiumBowl: true,
    hasDaytonaComplex: false,
    cornerNames: [
      [0.12, 'TURN 1 · DRS CREST'],
      [0.26, 'TURN 3 · RIDGE ESSES'],
      [0.40, 'TURN 5 · HAIRPIN'],
      [0.68, 'TURN 8 · ALPINE BOWL'],
      [0.83, 'TURN 10 · INFIELD'],
      [0.90, 'STADIUM CHICANE'],
      [0.96, 'FINAL HORSESHOE'],
    ],
  },
  {
    id: 'daytona-road-course',
    name: 'Daytona International Speedway',
    shortName: 'DAYTONA 24H',
    subtitle: '3.56 mi (5.73 km) High-Banked Tri-Oval & Infield',
    controlPoints: DAYTONA_CIRCUIT_POINTS,
    finishLine: { x: 40, z: -736 },
    pitWallBounds: { side: 1, xMin: -54, xMax: 110, wallZ: -724.8, blendXMin: -165, blendXMax: 215, blendZMin: -750, blendZMax: -702, straightZMin: -748, straightZMax: -724, straightXMin: -145, straightXMax: 185 },
    maxBankAngle: 0.35,
    hillAmplitude: 0.34,
    treeCount: 1850,
    grassPalette: [0x82ca4f, 0x62a43a, 0x76b848],
    asphaltTint: 0x3b424c,
    tunnels: [],
    hasStadiumBowl: false,
    hasDaytonaComplex: true,
    cornerNames: [
      [0.16, 'TURN 1 · INFIELD ENTRY'],
      [0.28, 'TURN 3 · INTL HORSESHOE'],
      [0.40, 'TURN 5 · WEST HORSESHOE'],
      [0.45, 'OVAL MERGE KINK'],
      [0.50, 'WEST BANKED BOWL'],
      [0.72, 'LE MANS CHICANE'],
      [0.86, 'EAST BANKED BOWL'],
    ],
  },
  HYDERABAD_ORR_PRESET,
  HYDERABAD_KOKAPET_PRESET,
];

export function getTrackPreset(trackId) {
  return TRACK_PRESETS.find((t) => t.id === trackId) || TRACK_PRESETS[0];
}

export function seededRand(i, salt = 17) {
  const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Computes lateral position relative to centerline taking variable camber and edge drops into account.
 */
export function buildBankedRibbon(samples, getLatBounds, yOffset = 0, radialSegs = 2, opts = {}) {
  const cols = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const innerEdgeDrop = opts.innerEdgeDrop ?? 0;

  for (let i = 0; i <= samples.length; i += 1) {
    const s = samples[i % samples.length];
    const [leftLat, rightLat] = getLatBounds(s, i % samples.length);
    const vCoord = i / samples.length;

    for (let c = 0; c < cols; c += 1) {
      const u = c / radialSegs;
      const lat = leftLat + (rightLat - leftLat) * u;
      // Subtle -0.008m edge drainage crown blended smoothly with corner banking (never drops below shoulder)
      const normLat = Math.abs(lat) / Math.max(ROAD_HALF_WIDTH, Math.abs(rightLat), Math.abs(leftLat));
      const crownDrop = (1 - Math.min(1, Math.abs(s.bankAngle) / 0.04)) * -0.008 * normLat * normLat;
      const nearRoadEdge = innerEdgeDrop !== 0 && Math.abs(lat) <= ROAD_HALF_WIDTH + 0.35 ? innerEdgeDrop : 0;
      const bx = s.point.x + s.bankedRight.x * lat;
      const by = s.point.y + s.bankedRight.y * lat + yOffset + crownDrop + nearRoadEdge;
      const bz = s.point.z + s.bankedRight.z * lat;
      positions.push(bx, by, bz);
      uvs.push(u, vCoord);
    }
  }

  for (let i = 0; i < samples.length; i += 1) {
    for (let c = 0; c < radialSegs; c += 1) {
      const a = i * cols + c;
      const b = a + 1;
      const c0 = a + cols;
      const d = c0 + 1;
      indices.push(a, c0, b, b, c0, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates seamless variable-width runoff, green painted FIA apron, gravel trap,
 * and gentle beveled kerb geometries aligned cleanly to road surface height.
 */
function buildRunoffSegmentRibbon(samples, startIdx, endIdx, sideSign, innerLat, width, {
  outerWidthFn = null,
  innerYOff = 0.008,
  midPeakYOff = null,
  outerYOff = 0.004,
  repeatVScale = 1,
} = {}) {
  const count = endIdx - startIdx;
  if (count < 2) return null;

  const hasPeak = midPeakYOff !== null;
  const cols = hasPeak ? 4 : 2;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let k = 0; k <= count; k += 1) {
    const s = samples[(startIdx + k) % samples.length];
    const w = outerWidthFn ? outerWidthFn(s, startIdx + k) : width;
    const vCoord = (k / Math.max(1, count)) * repeatVScale;

    const fracs = hasPeak ? [0.0, 0.25, 0.78, 1.0] : [0.0, 1.0];
    const yOffs = hasPeak ? [innerYOff, midPeakYOff, midPeakYOff * 0.92, outerYOff] : [innerYOff, outerYOff];

    for (let j = 0; j < cols; j += 1) {
      const lat = sideSign * (innerLat + fracs[j] * w);
      positions.push(
        s.point.x + s.bankedRight.x * lat,
        s.point.y + s.bankedRight.y * lat + yOffs[j],
        s.point.z + s.bankedRight.z * lat
      );
      uvs.push(fracs[j], vCoord);
    }
  }

  for (let k = 0; k < count; k += 1) {
    for (let j = 0; j < cols - 1; j += 1) {
      const a = k * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (sideSign > 0) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const BOWL_TERRACE_PADS = [
  { x: 644, z: 100, y: 2.35, rx: 48, rz: 46 },    // Turn 1 / Turn 2 Hilltop Crest Stand
  { x: 568, z: -612, y: 13.15, rx: 52, rz: 46 },  // Turn 5 Hairpin Grandstand
  { x: -496, z: -662, y: 12.25, rx: 48, rz: 46 }, // Turn 8 Alpine Amphitheater
];

const STD_TERRACE_PADS = [
  { x: 196, z: 48, y: 1.35, rx: 44, rz: 44 },
  { x: -112, z: -206, y: 2.05, rx: 46, rz: 42 },
];

const DAYTONA_TERRACE_PADS = [
  { x: 856, z: -155, y: 4.35, rx: 58, rz: 76 },   // East Banked Bowl Super-Stand berm pad
  { x: 145, z: -425, y: 0.25, rx: 46, rz: 48 },   // International Horseshoe Infield Stand pad
  { x: 295, z: -268, y: -0.45, rx: 144, rz: 130 }, // Smoothly graded Lake Lloyd basin
];

export function sampleTerrainHillHeight(x, z, minTrackDist, trackY, hillAmplitude = 1.0, extraMask = {}) {
  if (extraMask.hasKokapetPrototype) {
    // Depress terrain cleanly beneath Nanakramguda–ISB underpass trench (x≈136, z∈[-198,18], floor y=-4.0)
    const uDx = Math.abs(x - 136);
    if (uDx < 22 && z > -205 && z < 26) {
      const tEnd = z < -125 ? Math.max(0, Math.min(1, (z + 205) / 80)) : z > -65 ? Math.max(0, Math.min(1, (26 - z) / 91)) : 1.0;
      const tSide = Math.max(0, Math.min(1, (22 - uDx) / 11));
      const w = tEnd * tEnd * (3 - 2 * tEnd) * (tSide * tSide * (3 - 2 * tSide));
      return -0.22 * (1 - w) + -4.55 * w;
    }
    const rim = Math.max(0, Math.hypot((x + 80) * 0.9, z + 40) - 640) * 0.055;
    return -0.22 + Math.min(24, rim);
  }
  if (extraMask.hasHyderabadOrr) {
    if (minTrackDist <= 22.0) return trackY - 0.55;
    const blend = Math.min(1, (minTrackDist - 22.0) / 48);
    const smooth = blend * blend * (3 - 2 * blend);
    // Gentle Deccan plateau kept below water bodies (lakes at y=0.42, airport at y=0.44)
    const undul =
      Math.sin(x * 0.0042 + 0.4) * Math.cos(z * 0.004 - 0.3) * 0.22 +
      Math.sin((x + z) * 0.0075) * 0.10;
    const rim = Math.max(0, Math.hypot(x * 0.88, z) - 1310) * 0.04;
    return (trackY - 0.55) * (1 - smooth) + (-0.28 + undul + Math.min(18, rim)) * smooth;
  }
  const flatCutoff = extraMask.isApron ? 0 : 22.0;
  let baseH;
  if (extraMask.isApron || minTrackDist <= flatCutoff) {
    baseH = trackY - 0.55;
  } else {
    const blend = Math.min(1, (minTrackDist - flatCutoff) / 48);
    const smooth = blend * blend * (3 - 2 * blend);

    // Mediterranean / European GP hillside terrain surrounding full 4 km basin (or coastal Florida rim for Daytona)
    const rimRadius = extraMask.hasDaytonaComplex ? 790 : 640;
    const edgeDist = Math.max(0, Math.hypot((x - 40) * 0.85, (z + 300) * 0.96) - rimRadius);
    const rimLift = Math.min(48, edgeDist * 0.14);
    const ridgeA = Math.sin(x * 0.013 + 0.5) * Math.cos(z * 0.012 - 0.3) * 9.8;
    const ridgeB = Math.sin((x + z) * 0.022) * 4.4 + Math.cos((x - z) * 0.018) * 3.8;
    const detail = Math.sin(x * 0.055) * Math.cos(z * 0.052) * 0.9;
    const rawHill = Math.max(0.0, (rimLift + ridgeA + ridgeB + detail + 3.6) * hillAmplitude);

    baseH = trackY - 0.55 + smooth * (0.45 + rawHill);
  }

  // Smoothly level hillside pads beneath all outer corner grandstands so slopes never clip stands/spectators
  const pads = extraMask.hasDaytonaComplex
    ? DAYTONA_TERRACE_PADS
    : extraMask.hasStadiumBowl === false
      ? STD_TERRACE_PADS
      : BOWL_TERRACE_PADS;
  for (let i = 0; i < pads.length; i += 1) {
    const pad = pads[i];
    const nd = Math.hypot((x - pad.x) / pad.rx, (z - pad.z) / pad.rz);
    if (nd < 1.0) {
      return pad.y;
    }
    if (nd < 1.72) {
      const t = (nd - 1.0) / 0.72;
      const w = t * t * (3 - 2 * t);
      baseH = pad.y * (1 - w) + baseH * w;
    }
  }
  return baseH;
}

function isFlatPitOrBowlZone(x, z, hasStadiumBowl, hasDaytonaComplex = false, hasHyderabadOrr = false) {
  if (hasHyderabadOrr) return false;
  if (hasDaytonaComplex) {
    // Daytona Frontstretch Pit & Garage Apron + Mega Grandstand Pad (Z = -796..-668)
    if (x > -145 && x < 190 && z > -796 && z < -668) return true;
    return false;
  }
  // Pit complex apron south of Z=108 straight
  if (x > -108 && x < 118 && z > 102 && z < 164) return true;
  // Main Grandstand apron north of straight
  if (x > -102 && x < 102 && z > 72 && z < 112) return true;
  // Stadium Bowl concrete arena pad (-225..-120, -10..88)
  if (hasStadiumBowl && x > -235 && x < -118 && z > -14 && z < 92) return true;
  return false;
}

function pointSegDistXZ(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  const cx = ax + vx * t;
  const cz = az + vz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return { distSq: dx * dx + dz * dz, t };
}

function buildSegmentSpatialGrid(samples, cell = 24) {
  const segMap = new Map();
  const n = samples.length;
  for (let k = 0; k < n; k += 1) {
    const a = samples[k].point;
    const b = samples[(k + 1) % n].point;
    const minGX = Math.floor(Math.min(a.x, b.x) / cell) - 1;
    const maxGX = Math.floor(Math.max(a.x, b.x) / cell) + 1;
    const minGZ = Math.floor(Math.min(a.z, b.z) / cell) - 1;
    const maxGZ = Math.floor(Math.max(a.z, b.z) / cell) + 1;
    for (let gx = minGX; gx <= maxGX; gx += 1) {
      for (let gz = minGZ; gz <= maxGZ; gz += 1) {
        const key = `${gx},${gz}`;
        let arr = segMap.get(key);
        if (!arr) {
          arr = [];
          segMap.set(key, arr);
        }
        arr.push(k);
      }
    }
  }
  return { cell, segMap };
}

function buildTerrainGeometry(samples, pitSamples, preset, segGrid) {
  const isKokapet = Boolean(preset?.hasKokapetPrototype);
  const isHyderabad = Boolean(preset?.hasHyderabadOrr);
  const sizeX = isKokapet ? 1900 : isHyderabad ? 3400 : 2100;
  const sizeZ = isKokapet ? 1700 : isHyderabad ? 3000 : 1660;
  const segsX = isKokapet ? 140 : isHyderabad ? 176 : 180;
  const segsZ = isKokapet ? 128 : isHyderabad ? 156 : 144;
  const centerX = isKokapet ? -80 : isHyderabad ? 40 : 40;
  const centerZ = isKokapet ? -40 : isHyderabad ? 10 : -300;
  const baseGeo = new THREE.PlaneGeometry(sizeX, sizeZ, segsX, segsZ);
  baseGeo.rotateX(-Math.PI / 2);
  baseGeo.translate(centerX, 0, centerZ);

  const basePos = baseGeo.attributes.position;
  const baseIdx = baseGeo.index;
  const vCount = basePos.count;
  const vColors = new Float32Array(vCount * 3);
  const vRoadDist = new Float32Array(vCount);
  const vPitDist = new Float32Array(vCount);

  const [lowHex, midHex, rockHex] = preset?.grassPalette || [0x6e8b47, 0x567238, 0x8d795a];
  const hillAmp = preset?.hillAmplitude ?? 1.0;
  const grassLow = new THREE.Color(lowHex);
  const grassMid = new THREE.Color(midHex);
  const grassDry = new THREE.Color(rockHex);
  const tmpColor = new THREE.Color();

  const { cell, segMap } = segGrid;

  function measureCorridor(x, z) {
    const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    const cand = segMap.get(key);
    let bestD2 = Infinity;
    let bestY = 0;
    let bestSideEdgeY = 0;
    let bestMinNeighborY = 0;
    let bestBarrierHW = BARRIER_HALF_WIDTH;

    const lowEdgeY = (seg) =>
      seg.point.y -
      Math.abs(seg.bankedRight.y) * Math.max(ROAD_HALF_WIDTH + 3.0, seg.getBarrierHalfWidth(1), seg.getBarrierHalfWidth(-1));

    const computeSegSideEdgeY = (seg, tSeg, s0, s1) => {
      const cx = s0.point.x + (s1.point.x - s0.point.x) * tSeg;
      const cz = s0.point.z + (s1.point.z - s0.point.z) * tSeg;
      const cy = s0.point.y + (s1.point.y - s0.point.y) * tSeg;
      const rx = s0.bankedRight.x + (s1.bankedRight.x - s0.bankedRight.x) * tSeg;
      const ry = s0.bankedRight.y + (s1.bankedRight.y - s0.bankedRight.y) * tSeg;
      const rz = s0.bankedRight.z + (s1.bankedRight.z - s0.bankedRight.z) * tSeg;
      const hwSide = Math.max(seg.getBarrierHalfWidth(-1), seg.getBarrierHalfWidth(1));
      const signedLat = (x - cx) * rx + (z - cz) * rz;
      const clampedLat = Math.max(-hwSide, Math.min(hwSide, signedLat));
      return cy + ry * clampedLat;
    };

    if (cand) {
      for (let m = 0; m < cand.length; m += 1) {
        const k = cand[m];
        const s0 = samples[k];
        const s1 = samples[(k + 1) % samples.length];
        const { distSq, t } = pointSegDistXZ(x, z, s0.point.x, s0.point.z, s1.point.x, s1.point.z);
        if (distSq < bestD2) {
          bestD2 = distSq;
          bestY = s0.point.y + (s1.point.y - s0.point.y) * t;
          bestSideEdgeY = computeSegSideEdgeY(t < 0.5 ? s0 : s1, t, s0, s1);
          bestMinNeighborY = Math.min(lowEdgeY(s0), lowEdgeY(s1));
          bestBarrierHW = Math.max(s0.getBarrierHalfWidth(-1), s0.getBarrierHalfWidth(1), s1.getBarrierHalfWidth(-1), s1.getBarrierHalfWidth(1));
        }
      }
    }
    if (bestD2 === Infinity) {
      for (let k = 0; k < samples.length; k += 2) {
        const s0 = samples[k];
        const s1 = samples[(k + 1) % samples.length];
        const { distSq, t } = pointSegDistXZ(x, z, s0.point.x, s0.point.z, s1.point.x, s1.point.z);
        if (distSq < bestD2) {
          bestD2 = distSq;
          bestY = s0.point.y + (s1.point.y - s0.point.y) * t;
          bestSideEdgeY = computeSegSideEdgeY(t < 0.5 ? s0 : s1, t, s0, s1);
          bestMinNeighborY = Math.min(lowEdgeY(s0), lowEdgeY(s1));
          bestBarrierHW = Math.max(s0.getBarrierHalfWidth(-1), s0.getBarrierHalfWidth(1));
        }
      }
    }

    let bestPitD2 = Infinity;
    let bestPitY = 0;
    const pb = preset?.pitWallBounds;
    const isHyd = Boolean(preset?.hasHyderabadOrr);
    const inPitSearch = isHyd
      ? false
      : pb
        ? x > pb.blendXMin - 20 && x < pb.blendXMax + 20 && z > pb.blendZMin - 15 && z < pb.blendZMax + 15
        : x > -145 && x < 155 && z > 96 && z < 142;
    if (pitSamples && inPitSearch) {
      for (let k = 0; k < pitSamples.length - 1; k += 1) {
        const p0 = pitSamples[k].point;
        const p1 = pitSamples[k + 1].point;
        const { distSq, t } = pointSegDistXZ(x, z, p0.x, p0.z, p1.x, p1.z);
        if (distSq < bestPitD2) {
          bestPitD2 = distSq;
          bestPitY = p0.y + (p1.y - p0.y) * t;
        }
      }
    }

    return {
      roadDist: Math.sqrt(bestD2),
      roadY: bestY,
      sideEdgeY: bestSideEdgeY,
      minRoadY: bestMinNeighborY,
      barrierHW: bestBarrierHW,
      pitDist: Math.sqrt(bestPitD2),
      pitY: bestPitY,
    };
  }

  function evalTerrainColor(x, z, h, roadDist) {
    const slopeTint = Math.min(1, Math.max(0, (h - 5) / 24));
    const noiseTint = seededRand(Math.round(x * 0.25) * 197 + Math.round(z * 0.25), 7) * 0.22;
    const vergeDry = Math.min(1, Math.max(0, 1 - (roadDist - 12) / 26)) * 0.35;
    tmpColor
      .copy(grassMid)
      .lerp(grassLow, vergeDry + noiseTint)
      .lerp(grassDry, slopeTint * 0.72);
    return tmpColor;
  }

  for (let i = 0; i < vCount; i += 1) {
    const x = basePos.getX(i);
    const z = basePos.getZ(i);
    const m = measureCorridor(x, z);
    vRoadDist[i] = m.roadDist;
    vPitDist[i] = m.pitDist;

    const isDaytona = Boolean(preset?.hasDaytonaComplex);
    const isHyd = Boolean(preset?.hasHyderabadOrr);
    const inApron = isFlatPitOrBowlZone(x, z, preset.hasStadiumBowl, isDaytona, isHyd || isKokapet);
    let h = isKokapet
      ? sampleTerrainHillHeight(x, z, m.roadDist, m.roadY, hillAmp, { hasKokapetPrototype: true })
      : isHyd
      ? sampleTerrainHillHeight(x, z, m.roadDist, m.roadY, hillAmp, { hasHyderabadOrr: true })
      : inApron
        ? (isDaytona
            ? (z > -475 && z < -90 && x > 115 && x < 470 ? -0.35 : -0.18)
            : (z > 100 && z < 166 ? -0.18 : Math.max(-0.18, m.roadY - 0.28)))
        : sampleTerrainHillHeight(x, z, Math.max(0, m.roadDist - Math.max(0, m.barrierHW - BARRIER_HALF_WIDTH)), m.roadY, hillAmp, {
            hasStadiumBowl: preset.hasStadiumBowl,
            hasDaytonaComplex: isDaytona,
          });

    // Depress coarse terrain vertices cleanly beneath asphalt cutouts and gently blend under banked embankments (zero 7m cliff steps or terrain spikes poking through)
    if (m.roadDist <= ROAD_HALF_WIDTH + 1.8) {
      h = Math.min(h, Math.min(m.minRoadY, m.sideEdgeY) - 0.68);
    } else if (m.roadDist <= m.barrierHW + 21.0) {
      const embT = Math.max(0, Math.min(1, (m.roadDist - m.barrierHW) / 21.0));
      const embW = embT * embT * (3 - 2 * embT);
      const embH = m.sideEdgeY * (1 - embW) + h * embW - 0.14 * (1 - embW);
      h = Math.min(h, Math.max(embH, m.minRoadY - 0.55));
    }
    if (m.pitDist <= 6.2) {
      h = Math.min(h, m.pitY - 0.45);
    }
    basePos.setY(i, h);

    const c = evalTerrainColor(x, z, h, m.roadDist);
    vColors[i * 3] = c.r;
    vColors[i * 3 + 1] = c.g;
    vColors[i * 3 + 2] = c.b;
  }

  // Cut out terrain triangles that overlap or bridge across the racing asphalt & pit-lane corridors
  const cutoutRoadHalfW = ROAD_HALF_WIDTH + 1.05;
  const cutoutPitHalfW = 2.95;
  function pointInCutout(px, pz) {
    const m = measureCorridor(px, pz);
    return m.roadDist < cutoutRoadHalfW || m.pitDist < cutoutPitHalfW;
  }

  function triangleTouchesCutout(x0, z0, x1, z1, x2, z2) {
    const cx = (x0 + x1 + x2) / 3;
    const cz = (z0 + z1 + z2) / 3;
    return (
      pointInCutout(x0, z0) ||
      pointInCutout(x1, z1) ||
      pointInCutout(x2, z2) ||
      pointInCutout(cx, cz) ||
      pointInCutout((x0 + x1) * 0.5, (z0 + z1) * 0.5) ||
      pointInCutout((x1 + x2) * 0.5, (z1 + z2) * 0.5) ||
      pointInCutout((x2 + x0) * 0.5, (z2 + z0) * 0.5)
    );
  }

  const keptIndices = [];
  for (let i = 0; i < baseIdx.count; i += 3) {
    const i0 = baseIdx.getX(i);
    const i1 = baseIdx.getX(i + 1);
    const i2 = baseIdx.getX(i + 2);

    // Quick reject using vertex distances (skip cutout holes for Kokapet so entire city ground stays solid)
    if (!isKokapet) {
      const allInRoad =
        vRoadDist[i0] < cutoutRoadHalfW && vRoadDist[i1] < cutoutRoadHalfW && vRoadDist[i2] < cutoutRoadHalfW;
      const allInPit =
        vPitDist[i0] < cutoutPitHalfW && vPitDist[i1] < cutoutPitHalfW && vPitDist[i2] < cutoutPitHalfW;
      if (allInRoad || allInPit) continue;
    }

    // Exact multi-point corridor clip (centroid & edge midpoints) near road/pit/shoulder envelope
    const nearTrack =
      !isKokapet &&
      (Math.min(vRoadDist[i0], vRoadDist[i1], vRoadDist[i2]) < ROAD_HALF_WIDTH + 14.0 ||
        Math.min(vPitDist[i0], vPitDist[i1], vPitDist[i2]) < 11.5);
    if (nearTrack) {
      const x0 = basePos.getX(i0);
      const z0 = basePos.getZ(i0);
      const x1 = basePos.getX(i1);
      const z1 = basePos.getZ(i1);
      const x2 = basePos.getX(i2);
      const z2 = basePos.getZ(i2);
      if (triangleTouchesCutout(x0, z0, x1, z1, x2, z2)) {
        continue;
      }
    }

    keptIndices.push(i0, i1, i2);
  }

  // Append left & right outer perimeter terrain embankment skirts with concave-safe lateral reach and smooth berm slopes
  const skirtPos = [];
  const skirtCol = [];
  const skirtUv = [];
  const skirtIdx = [];
  let skirtVertOffset = vCount;

  const skirtOffsets = [0.16, 4.8, 12.0, 21.0];
  const maxSkirtReach = skirtOffsets[skirtOffsets.length - 1];
  for (const side of [-1, 1]) {
    const cols = skirtOffsets.length;
    const baseVert = skirtVertOffset;
    // Clamp concave inside corners cleanly so outer embankment rings never fold inside-out past curvature centers
    const outerLatPerSample = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i];
      const hw = s.getBarrierHalfWidth(side);
      const desired = hw + maxSkirtReach;
      if (s.signedCurvature * side < -0.008) {
        const radiusLimit = (1 / Math.abs(s.signedCurvature)) * 0.72;
        outerLatPerSample[i] = Math.max(hw + 0.55, Math.min(desired, radiusLimit));
      } else {
        outerLatPerSample[i] = desired;
      }
    }
    for (let pass = 0; pass < 3; pass += 1) {
      for (let i = 0; i < samples.length; i += 1) {
        const prev = outerLatPerSample[(i - 1 + samples.length) % samples.length];
        const next = outerLatPerSample[(i + 1) % samples.length];
        outerLatPerSample[i] = Math.min(outerLatPerSample[i], prev + 1.8, next + 1.8);
      }
    }

    for (let i = 0; i <= samples.length; i += 1) {
      const sIdx = i % samples.length;
      const s = samples[sIdx];
      const hw = s.getBarrierHalfWidth(side);
      const clampedMaxOffset = Math.max(0.55, outerLatPerSample[sIdx] - hw);
      const offsetScale = clampedMaxOffset / maxSkirtReach;
      for (let j = 0; j < cols; j += 1) {
        const effOffset = skirtOffsets[j] * (j === 0 ? 1 : offsetScale);
        const lat = side * (hw + effOffset);
        const sx = s.point.x + s.bankedRight.x * lat;
        const sz = s.point.z + s.bankedRight.z * lat;
        const edgeY = s.point.y + s.bankedRight.y * (side * hw) - 0.025;
        const m = measureCorridor(sx, sz);
        const hillY = preset?.hasHyderabadOrr
          ? Math.max(-0.35, m.roadY - 0.55)
          : isFlatPitOrBowlZone(sx, sz, preset.hasStadiumBowl, Boolean(preset?.hasDaytonaComplex))
            ? (preset?.hasDaytonaComplex
                ? (sz > -475 && sz < -90 && sx > 115 && sx < 470 ? -0.35 : -0.18)
                : (sz > 100 && sz < 166 ? -0.18 : Math.max(-0.18, m.roadY - 0.28)))
            : sampleTerrainHillHeight(sx, sz, Math.max(0, m.roadDist - Math.max(0, m.barrierHW - BARRIER_HALF_WIDTH)), m.roadY, hillAmp, {
                hasStadiumBowl: preset.hasStadiumBowl,
                hasDaytonaComplex: Boolean(preset?.hasDaytonaComplex),
              });
        const tSlope = Math.max(0, Math.min(1, effOffset / Math.max(0.5, clampedMaxOffset)));
        const wSlope = tSlope * tSlope * (3 - 2 * tSlope);
        let sy = j === 0 ? edgeY : edgeY * (1 - wSlope) + hillY * wSlope;
        if (m.roadDist < ROAD_HALF_WIDTH + 3.2) {
          sy = Math.min(sy, m.minRoadY - 0.55);
        }
        if (m.pitDist < 5.0) {
          sy = Math.min(sy, m.pitY - 0.45);
        }
        skirtPos.push(sx, sy, sz);
        skirtUv.push((sx - 40) / sizeX + 0.5, 0.5 - (sz + 300) / sizeZ);
        const c = evalTerrainColor(sx, sz, sy, m.roadDist);
        skirtCol.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < samples.length; i += 1) {
      for (let j = 0; j < cols - 1; j += 1) {
        const a = baseVert + i * cols + j;
        const b = a + 1;
        const c0 = a + cols;
        const d = c0 + 1;
        const va = (a - vCount) * 3;
        const vb = (b - vCount) * 3;
        const vc = (c0 - vCount) * 3;
        const vd = (d - vCount) * 3;
        // Skip skirt quads whose vertices/edges encroach on adjacent track loops or pit corridor
        if (
          triangleTouchesCutout(
            skirtPos[va],
            skirtPos[va + 2],
            skirtPos[vb],
            skirtPos[vb + 2],
            skirtPos[vc],
            skirtPos[vc + 2]
          ) ||
          triangleTouchesCutout(
            skirtPos[vb],
            skirtPos[vb + 2],
            skirtPos[vd],
            skirtPos[vd + 2],
            skirtPos[vc],
            skirtPos[vc + 2]
          )
        ) {
          continue;
        }
        const pushUpwardTri = (i0, i1, i2) => {
          const p0 = (i0 - vCount) * 3;
          const p1 = (i1 - vCount) * 3;
          const p2 = (i2 - vCount) * 3;
          const ny =
            (skirtPos[p1 + 2] - skirtPos[p0 + 2]) * (skirtPos[p2] - skirtPos[p0]) -
            (skirtPos[p1] - skirtPos[p0]) * (skirtPos[p2 + 2] - skirtPos[p0 + 2]);
          if (ny > 1e-4) {
            skirtIdx.push(i0, i1, i2);
          }
        };
        if (side > 0) {
          pushUpwardTri(a, c0, b);
          pushUpwardTri(b, c0, d);
        } else {
          pushUpwardTri(a, b, c0);
          pushUpwardTri(b, d, c0);
        }
      }
    }
    skirtVertOffset += (samples.length + 1) * cols;
  }

  // Append flat pit-lane grass collar skirt so coarse terrain grid cutouts never leave cracks beside pit lane
  if (pitSamples && pitSamples.length > 1) {
    const pitSkirtOffsets = [2.85, 6.4, 14.5];
    const pitOuterCutR2 = 2.55 * 2.55;
    const roadOuterCutR2 = (ROAD_HALF_WIDTH - 0.45) ** 2;
    const isPitCollarTriInCutout = (x0, z0, x1, z1, x2, z2) => {
      const pts = [
        [x0, z0],
        [x1, z1],
        [x2, z2],
        [(x0 + x1 + x2) / 3, (z0 + z1 + z2) / 3],
        [(x0 + x1) * 0.5, (z0 + z1) * 0.5],
        [(x1 + x2) * 0.5, (z1 + z2) * 0.5],
        [(x2 + x0) * 0.5, (z2 + z0) * 0.5],
      ];
      for (let p = 0; p < pts.length; p += 1) {
        const m = measureCorridor(pts[p][0], pts[p][1]);
        if (m.roadDist * m.roadDist < roadOuterCutR2 || m.pitDist * m.pitDist < pitOuterCutR2) {
          return true;
        }
      }
      return false;
    };

    for (const side of [-1, 1]) {
      const cols = pitSkirtOffsets.length;
      const baseVert = skirtVertOffset;
      for (let i = 0; i < pitSamples.length; i += 1) {
        const ps = pitSamples[i];
        for (let j = 0; j < cols; j += 1) {
          const lat = side * pitSkirtOffsets[j];
          const sx = ps.point.x + ps.right.x * lat;
          const sz = ps.point.z + ps.right.z * lat;
          const m = measureCorridor(sx, sz);
          const flatY = isFlatPitOrBowlZone(sx, sz, preset.hasStadiumBowl, Boolean(preset?.hasDaytonaComplex))
            ? (preset?.hasDaytonaComplex ? -0.18 : (sz > 100 && sz < 166 ? -0.18 : Math.max(-0.18, m.roadY - 0.28)))
            : sampleTerrainHillHeight(
                sx,
                sz,
                Math.max(0, m.roadDist - Math.max(0, m.barrierHW - BARRIER_HALF_WIDTH)),
                m.roadY,
                hillAmp,
                { hasStadiumBowl: preset.hasStadiumBowl, hasDaytonaComplex: Boolean(preset?.hasDaytonaComplex) }
              );
          let sy = j === 0 ? ps.point.y - 0.025 : flatY;
          if (m.roadDist < ROAD_HALF_WIDTH + 0.35) {
            sy = Math.min(sy, m.minRoadY - 0.08);
          }
          skirtPos.push(sx, sy, sz);
          skirtUv.push((sx - 40) / sizeX + 0.5, 0.5 - (sz + 300) / sizeZ);
          const c = evalTerrainColor(sx, sz, sy, m.roadDist);
          skirtCol.push(c.r, c.g, c.b);
        }
      }
      for (let i = 0; i < pitSamples.length - 1; i += 1) {
        for (let j = 0; j < cols - 1; j += 1) {
          const a = baseVert + i * cols + j;
          const b = a + 1;
          const c0 = a + cols;
          const d = c0 + 1;
          const va = (a - vCount) * 3;
          const vb = (b - vCount) * 3;
          const vc = (c0 - vCount) * 3;
          const vd = (d - vCount) * 3;
          if (
            isPitCollarTriInCutout(
              skirtPos[va],
              skirtPos[va + 2],
              skirtPos[vb],
              skirtPos[vb + 2],
              skirtPos[vc],
              skirtPos[vc + 2]
            ) ||
            isPitCollarTriInCutout(
              skirtPos[vb],
              skirtPos[vb + 2],
              skirtPos[vd],
              skirtPos[vd + 2],
              skirtPos[vc],
              skirtPos[vc + 2]
            )
          ) {
            continue;
          }
          if (side > 0) {
            skirtIdx.push(a, c0, b, b, c0, d);
          } else {
            skirtIdx.push(a, b, c0, b, d, c0);
          }
        }
      }
      skirtVertOffset += pitSamples.length * cols;
    }
  }

  const totalVerts = vCount + skirtPos.length / 3;
  const finalPos = new Float32Array(totalVerts * 3);
  finalPos.set(basePos.array, 0);
  finalPos.set(skirtPos, vCount * 3);

  const finalCol = new Float32Array(totalVerts * 3);
  finalCol.set(vColors, 0);
  finalCol.set(skirtCol, vCount * 3);

  const baseUv = baseGeo.attributes.uv;
  const finalUv = new Float32Array(totalVerts * 2);
  finalUv.set(baseUv.array, 0);
  finalUv.set(skirtUv, vCount * 2);

  const allIdx = new Uint32Array(keptIndices.length + skirtIdx.length);
  allIdx.set(keptIndices, 0);
  allIdx.set(skirtIdx, keptIndices.length);

  baseGeo.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(finalCol, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(finalUv, 2));
  geo.setIndex(new THREE.BufferAttribute(allIdx, 1));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Pure circuit spline, surface geometries, variable runoffs, kerbs, barriers,
 * pit lane route, checkpoints & grid slots builder (headless Node testable).
 */
export function buildCircuitCoreData(trackId = 'gp-circuit') {
  const preset = getTrackPreset(trackId);
  const curve = new THREE.CatmullRomCurve3(preset.controlPoints, true, 'catmullrom', 0.48);
  const totalLength = curve.getLength();
  const up = new THREE.Vector3(0, 1, 0);

  const isDaytona = Boolean(preset?.hasDaytonaComplex);
  const isHyderabad = Boolean(preset?.hasHyderabadOrr || preset?.hasKokapetPrototype);
  const pb = preset?.pitWallBounds;
  const isPointOnMainPitZone = (pt) =>
    isHyderabad
      ? false
      : isDaytona
        ? pt.z < pb.straightZMax && pt.z > pb.straightZMin && pt.x > pb.straightXMin && pt.x < pb.straightXMax
        : pt.z > 96 && pt.x > -104 && pt.x < 108;

  const rawPoints = [];
  for (let i = 0; i < SAMPLES_COUNT; i += 1) {
    const pt = curve.getPointAt(i / SAMPLES_COUNT);
    // Keep main Start/Finish straight strictly flat Y=0 so grid boxes & pit wall align seamlessly
    if (isHyderabad) {
      if (pt.x < -580 && pt.z > -380 && pt.z < -40) {
        pt.y = 0;
      }
    } else if (isDaytona) {
      if (pt.z < -724 && pt.x > -170 && pt.x < 210) {
        pt.y = 0;
      }
    } else if (pt.z > 98 && pt.x > -110 && pt.x < 150) {
      pt.y = 0;
    }
    rawPoints.push(pt);
  }

  // First pass: position, tangent, flatRight, curvature
  const temp = [];
  let accumArc = 0;
  for (let i = 0; i < SAMPLES_COUNT; i += 1) {
    const prev = rawPoints[(i - 1 + SAMPLES_COUNT) % SAMPLES_COUNT];
    const curr = rawPoints[i];
    const next = rawPoints[(i + 1) % SAMPLES_COUNT];

    if (i > 0) {
      accumArc += curr.distanceTo(rawPoints[i - 1]);
    }
    const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
    const flatTangent = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
    const right = new THREE.Vector3().crossVectors(up, flatTangent).normalize();

    const segPrev = new THREE.Vector3().subVectors(curr, prev);
    const segNext = new THREE.Vector3().subVectors(next, curr);
    segPrev.y = 0;
    segNext.y = 0;
    segPrev.normalize();
    segNext.normalize();
    const angleDiff = Math.acos(Math.max(-1, Math.min(1, segPrev.dot(segNext))));
    const signCurv = Math.sign(segPrev.x * segNext.z - segPrev.z * segNext.x);
    const curvature = angleDiff / Math.max(0.5, curr.distanceTo(prev));

    temp.push({
      index: i,
      t: i / SAMPLES_COUNT,
      arcLength: accumArc,
      point: curr.clone(),
      tangent,
      flatTangent,
      right,
      curvature,
      signedCurvature: curvature * signCurv,
    });
  }

  // Second pass: smooth corner banking + per-side longitudinal-smoothed barrier flares for gravel traps
  const smoothstep01 = (a, b, v) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const rawBank = temp.map((s) => {
    const onMainStraight = isPointOnMainPitZone(s.point);
    if (onMainStraight) return 0;
    if (isDaytona) {
      // Daytona high-banked oval bowls (~20 deg / -0.35 rad) with smooth entry/exit ramps,
      // gentle tri-oval flank banking, and subtle FIA camber in technical infield corners
      const eastBowl = smoothstep01(405, 565, s.point.x);
      const westBowl = smoothstep01(-580, -680, s.point.x) * smoothstep01(-360, -250, s.point.z);
      const ovalBowl = Math.max(eastBowl, westBowl);
      if (ovalBowl > 0.01) {
        return -0.35 * ovalBowl;
      }
      if (Math.abs(s.curvature) < 0.0065) return 0;
      return Math.max(-0.07, Math.min(0.07, s.signedCurvature * 1.65));
    }
    if (Math.abs(s.curvature) < 0.007) return 0;
    return Math.max(-0.075, Math.min(0.075, s.signedCurvature * 1.95));
  });

  const rawFlarePos = temp.map((s) => {
    const onPitStraight = isPointOnMainPitZone(s.point);
    if (onPitStraight || s.signedCurvature <= 0.015) return 0;
    if (isDaytona && Math.abs(rawBank[s.index]) > 0.14) return 0;
    return Math.min(8.5, (s.signedCurvature - 0.015) * 310);
  });
  const rawFlareNeg = temp.map((s) => {
    const onPitStraight = isPointOnMainPitZone(s.point);
    if (onPitStraight || s.signedCurvature >= -0.015) return 0;
    if (isDaytona && Math.abs(rawBank[s.index]) > 0.14) return 0;
    return Math.min(8.5, (-s.signedCurvature - 0.015) * 310);
  });

  function smoothPerSideFlare(raw) {
    const spread = new Float32Array(SAMPLES_COUNT);
    const win = 5;
    for (let i = 0; i < SAMPLES_COUNT; i += 1) {
      let peak = 0;
      for (let k = -win; k <= win; k += 1) {
        const idx = (i + k + SAMPLES_COUNT) % SAMPLES_COUNT;
        const w = 1 - Math.abs(k) / (win + 1.5);
        const val = raw[idx] * w;
        if (val > peak) peak = val;
      }
      spread[i] = peak;
    }
    // Average pass + slope clamp guarantees <= ~9 deg transition angle across every S-bend inflection
    const smooth = new Float32Array(SAMPLES_COUNT);
    for (let i = 0; i < SAMPLES_COUNT; i += 1) {
      let sum = 0;
      for (let k = -2; k <= 2; k += 1) {
        sum += spread[(i + k + SAMPLES_COUNT) % SAMPLES_COUNT];
      }
      smooth[i] = sum / 5;
    }
    const maxStep = 0.72;
    for (let pass = 0; pass < 3; pass += 1) {
      for (let i = 0; i < SAMPLES_COUNT; i += 1) {
        const prev = smooth[(i - 1 + SAMPLES_COUNT) % SAMPLES_COUNT];
        const next = smooth[(i + 1) % SAMPLES_COUNT];
        smooth[i] = Math.min(smooth[i], prev + maxStep, next + maxStep);
      }
    }
    return smooth;
  }

  const flarePos = smoothPerSideFlare(rawFlarePos);
  const flareNeg = smoothPerSideFlare(rawFlareNeg);

  const samples = temp.map((s, i) => {
    let bankSum = 0;
    const win = 5;
    for (let k = -win; k <= win; k += 1) {
      const idx = (i + k + SAMPLES_COUNT) % SAMPLES_COUNT;
      bankSum += rawBank[idx];
    }
    const bankAngle = bankSum / (win * 2 + 1);
    const bankedRight = s.right
      .clone()
      .multiplyScalar(Math.cos(bankAngle))
      .addScaledVector(up, Math.sin(bankAngle))
      .normalize();
    const normal = new THREE.Vector3().crossVectors(s.tangent, bankedRight).normalize();
    if (normal.y < 0) normal.negate();

    const fP = flarePos[i];
    const fN = flareNeg[i];
    const flare = Math.max(fP, fN);
    const innerBarrierHW = BARRIER_HALF_WIDTH + fN;
    const outerBarrierHW = BARRIER_HALF_WIDTH + fP;

    return {
      ...s,
      bankAngle,
      bankedRight,
      normal,
      leftBarrierHalfWidth: outerBarrierHW,
      rightBarrierHalfWidth: innerBarrierHW,
      gravelOuterSide: flare > 2.2 ? (fP >= fN ? 1 : -1) : 0,
      flareAmount: flare,
      getBarrierHalfWidth(sideSign) {
        return sideSign > 0 ? outerBarrierHW : innerBarrierHW;
      },
      isGravelSide(sideSign) {
        return (sideSign > 0 ? fP : fN) > 2.4;
      },
    };
  });

  const finishX = preset?.finishLine?.x ?? 40;
  const finishZ = preset?.finishLine?.z ?? 108;
  const finishSampleIdx = samples.reduce((best, s, idx) => {
    const d = Math.hypot(s.point.x - finishX, s.point.z - finishZ);
    const bestD = Math.hypot(samples[best].point.x - finishX, samples[best].point.z - finishZ);
    return d < bestD ? idx : best;
  }, 0);

  const checkpoints = [];
  const cpCount = 6;
  for (let k = 0; k < cpCount; k += 1) {
    const sIdx = (finishSampleIdx + Math.floor((k / cpCount) * samples.length)) % samples.length;
    const s = samples[sIdx];
    checkpoints.push({
      index: k,
      sampleIndex: sIdx,
      point: s.point.clone(),
      tangent: s.flatTangent.clone(),
      right: s.right.clone(),
      halfWidth: BARRIER_HALF_WIDTH + 6.5,
    });
  }

  const tunnelSegments = (preset.tunnels || []).map(([t0, t1]) => {
    const startIdx = Math.max(8, Math.floor(t0 * SAMPLES_COUNT));
    const endIdx = Math.min(SAMPLES_COUNT - 8, Math.floor(t1 * SAMPLES_COUNT));
    return { startIdx, endIdx };
  });

  function isPointInTunnel(x, z) {
    if (!tunnelSegments.length) return false;
    const r2 = (BARRIER_HALF_WIDTH + 1.2) ** 2;
    for (const seg of tunnelSegments) {
      for (let i = seg.startIdx; i <= seg.endIdx; i += 2) {
        const p = samples[i].point;
        const dx = x - p.x;
        const dz = z - p.z;
        if (dx * dx + dz * dz <= r2) return true;
      }
    }
    return false;
  }

  // FIA Grid Boxes behind Start/Finish along main straight tangent
  const finishSamp = samples[finishSampleIdx];
  const gridFwd = finishSamp.flatTangent;
  const gridRight = finishSamp.right;
  const gridYaw = Math.atan2(gridFwd.x, gridFwd.z);
  const gridSlots = [];
  for (let i = 0; i < 6; i += 1) {
    const row = Math.floor(i / 2);
    const col = i % 2 === 0 ? -1 : 1;
    const backDist = 10.0 + row * 10.5 + (i % 2) * 3.8;
    const gx = finishX - gridFwd.x * backDist - gridRight.x * (col * 2.65);
    const gz = finishZ - gridFwd.z * backDist - gridRight.z * (col * 2.65);
    gridSlots.push({ x: gx, y: 0.02, z: gz, yaw: gridYaw });
  }

  // Separate Pit Entry -> Pit Lane -> Pit Exit spline alongside main straight
  const pitLanePoints = isDaytona
    ? [
        new THREE.Vector3(196, 0.0, -736.0),
        new THREE.Vector3(162, 0.0, -728.0),
        new THREE.Vector3(124, 0.0, -720.4),
        new THREE.Vector3(40, 0.0, -720.4),
        new THREE.Vector3(-68, 0.0, -720.4),
        new THREE.Vector3(-110, 0.0, -728.0),
        new THREE.Vector3(-150, 0.0, -736.0),
      ]
    : [
        new THREE.Vector3(-124, 0.0, 108),
        new THREE.Vector3(-92, 0.0, 114.5),
        new THREE.Vector3(-64, 0.0, 123.6),
        new THREE.Vector3(6, 0.0, 123.6),
        new THREE.Vector3(74, 0.0, 123.6),
        new THREE.Vector3(106, 0.0, 114.0),
        new THREE.Vector3(136, 0.0, 108.0),
      ];
  const pitCurve = new THREE.CatmullRomCurve3(pitLanePoints, false, 'catmullrom', 0.45);
  const pitSamples = [];
  const pitSegs = 48;
  const PIT_LANE_HALF_WIDTH = 3.2;
  const pitYOffsetAt = (idx) => {
    const edgeDist = Math.min(idx, pitSegs - idx);
    const t = Math.min(1, edgeDist / 8);
    const smooth = t * t * (3 - 2 * t);
    return 0.036 + (0.022 - 0.036) * smooth;
  };
  if (!isHyderabad) {
    for (let i = 0; i <= pitSegs; i += 1) {
      const pt = pitCurve.getPointAt(i / pitSegs);
      const tang = pitCurve.getTangentAt(i / pitSegs).setY(0).normalize();
      const rVec = new THREE.Vector3().crossVectors(up, tang).normalize();
      pitSamples.push({ point: pt, tangent: tang, right: rVec, yOffset: pitYOffsetAt(i) });
    }
  }
  const pitLaneGeo = (() => {
    if (isHyderabad || pitSamples.length < 2) {
      const empty = new THREE.BufferGeometry();
      empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
      empty.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
      empty.setIndex([]);
      return empty;
    }
    const pos = [];
    const uv = [];
    const idx = [];
    pitSamples.forEach((ps, i) => {
      pos.push(
        ps.point.x - ps.right.x * PIT_LANE_HALF_WIDTH,
        ps.point.y + ps.yOffset,
        ps.point.z - ps.right.z * PIT_LANE_HALF_WIDTH,
        ps.point.x + ps.right.x * PIT_LANE_HALF_WIDTH,
        ps.point.y + ps.yOffset,
        ps.point.z + ps.right.z * PIT_LANE_HALF_WIDTH
      );
      uv.push(0, (i / pitSegs) * 14, 1, (i / pitSegs) * 14);
    });
    for (let i = 0; i < pitSegs; i += 1) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  })();

  const segGrid = buildSegmentSpatialGrid(samples, 24);

  // Third pass: clamp barrier half-widths strictly clear of adjacent road legs & pit apron,
  // and flag pit entry/exit openings so barriers open cleanly where pit tarmac splits/merges.
  const minRoadBarrierClear = ROAD_HALF_WIDTH + 0.85;
  const minRoadBarrierClearSq = minRoadBarrierClear * minRoadBarrierClear;
  const minPitBarrierClearSq = 3.55 * 3.55;

  function minClearanceFromCorridors(px, pz, selfIdx) {
    let bestRoadD2 = Infinity;
    for (let k = 0; k < SAMPLES_COUNT; k += 1) {
      const dIdx = Math.min(
        (k - selfIdx + SAMPLES_COUNT) % SAMPLES_COUNT,
        (selfIdx - k + SAMPLES_COUNT) % SAMPLES_COUNT
      );
      if (dIdx < 3) continue;
      const a = samples[k].point;
      const b = samples[(k + 1) % SAMPLES_COUNT].point;
      const { distSq } = pointSegDistXZ(px, pz, a.x, a.z, b.x, b.z);
      if (distSq < bestRoadD2) bestRoadD2 = distSq;
    }
    let bestPitD2 = Infinity;
    for (let p = 0; p < pitSamples.length - 1; p += 1) {
      const a = pitSamples[p].point;
      const b = pitSamples[p + 1].point;
      const { distSq } = pointSegDistXZ(px, pz, a.x, a.z, b.x, b.z);
      if (distSq < bestPitD2) bestPitD2 = distSq;
    }
    return { bestRoadD2, bestPitD2 };
  }

  const safeHWList = [];
  for (let i = 0; i < SAMPLES_COUNT; i += 1) {
    const s = samples[i];
    const safeHW = { '-1': s.getBarrierHalfWidth(-1), '1': s.getBarrierHalfWidth(1) };
    const suppressed = { '-1': false, '1': false };
    const pitOpen = { '-1': false, '1': false };

    for (const side of [-1, 1]) {
      const targetHW = safeHW[String(side)];
      const bxTarget = s.point.x + s.bankedRight.x * side * targetHW;
      const bzTarget = s.point.z + s.bankedRight.z * side * targetHW;
      const clr = minClearanceFromCorridors(bxTarget, bzTarget, i);

      const inPitBlendZone = pb
        ? s.point.z > pb.blendZMin && s.point.z < pb.blendZMax && s.point.x > pb.blendXMin && s.point.x < pb.blendXMax
        : s.point.z > 94 && s.point.x > -128 && s.point.x < 148;
      if (inPitBlendZone) {
        // Detect if the pit lane tarmac crosses this sample's barrier line outside main road asphalt
        let pitCrossesBarrier = false;
        for (let probeLat = ROAD_HALF_WIDTH + 0.5; probeLat <= targetHW + 1.0; probeLat += 1.2) {
          const px = s.point.x + s.right.x * side * probeLat;
          const pz = s.point.z + s.right.z * side * probeLat;
          for (let p = 0; p < pitSamples.length - 1; p += 1) {
            const p0 = pitSamples[p].point;
            const p1 = pitSamples[p + 1].point;
            const { distSq, t } = pointSegDistXZ(px, pz, p0.x, p0.z, p1.x, p1.z);
            if (distSq < (PIT_LANE_HALF_WIDTH + 0.35) ** 2) {
              const pitX = p0.x + (p1.x - p0.x) * t;
              const pitZ = p0.z + (p1.z - p0.z) * t;
              const pitLatFromRoad = (pitX - s.point.x) * s.right.x * side + (pitZ - s.point.z) * s.right.z * side;
              if (pitLatFromRoad > ROAD_HALF_WIDTH - 2.0 && pitLatFromRoad < targetHW + PIT_LANE_HALF_WIDTH + 0.5) {
                pitCrossesBarrier = true;
                break;
              }
            }
          }
          if (pitCrossesBarrier) break;
        }
        if (pitCrossesBarrier) {
          pitOpen[String(side)] = true;
        }
      }

      const pitBlocked = !inPitBlendZone && clr.bestPitD2 < minPitBarrierClearSq;
      if (clr.bestRoadD2 < minRoadBarrierClearSq || pitBlocked) {
        let foundHW = null;
        for (let testHW = targetHW - 0.5; testHW >= ROAD_HALF_WIDTH + 0.55; testHW -= 0.4) {
          const tx = s.point.x + s.bankedRight.x * side * testHW;
          const tz = s.point.z + s.bankedRight.z * side * testHW;
          const c2 = minClearanceFromCorridors(tx, tz, i);
          const pitOk = inPitBlendZone || c2.bestPitD2 >= minPitBarrierClearSq;
          if (c2.bestRoadD2 >= minRoadBarrierClearSq && pitOk) {
            foundHW = testHW;
            break;
          }
        }
        if (foundHW !== null) {
          safeHW[String(side)] = foundHW;
        } else {
          safeHW[String(side)] = ROAD_HALF_WIDTH + 0.45;
          suppressed[String(side)] = true;
        }
      }
    }

    safeHWList.push(safeHW);
    s.getBarrierHalfWidth = (sideSign) => safeHW[sideSign > 0 ? '1' : '-1'];
    s.isBarrierSuppressed = (sideSign) => suppressed[sideSign > 0 ? '1' : '-1'];
    s.isPitOpening = (sideSign) => pitOpen[sideSign > 0 ? '1' : '-1'];
  }

  // Smooth pull-in only (Math.min) after Pass 3 so tight loop clamps never create sharp barrier spikes or inward kinks
  for (let pass = 0; pass < 8; pass += 1) {
    for (let i = 0; i < SAMPLES_COUNT; i += 1) {
      const prevHW = safeHWList[(i - 1 + SAMPLES_COUNT) % SAMPLES_COUNT];
      const nextHW = safeHWList[(i + 1) % SAMPLES_COUNT];
      safeHWList[i]['-1'] = Math.min(safeHWList[i]['-1'], prevHW['-1'] + 0.85, nextHW['-1'] + 0.85);
      safeHWList[i]['1'] = Math.min(safeHWList[i]['1'], prevHW['1'] + 0.85, nextHW['1'] + 0.85);
    }
  }

  // Precompute unified corner surface zone bounds (kerb, green runoff, gravel trap) per sample & side
  // so visuals, Rapier colliders, shoulders, and getSurfaceInfoAt share identical spatial boundaries.
  const kerbRuns = [];
  const greenRuns = [];
  const gravelRuns = [];
  const sideZones = Array.from({ length: SAMPLES_COUNT }, () => ({
    '-1': { kerb: null, green: null, gravel: null, kerbCap: false, greenCap: false, gravelCap: false },
    '1': { kerb: null, green: null, gravel: null, kerbCap: false, greenCap: false, gravelCap: false },
  }));

  for (let i = 0; i < SAMPLES_COUNT; i += 1) {
    const s = samples[i];
    const inCorner = s.curvature > 0.012 && (!isDaytona || Math.abs(s.bankAngle) < 0.14);
    const onPitStraight = isPointOnMainPitZone(s.point);
    if (onPitStraight) continue;

    if (inCorner) {
      let j = i;
      while (j < SAMPLES_COUNT && samples[j].curvature > 0.011) j += 1;
      if (j - i >= 4) {
        const apexSign = samples[Math.floor((i + j) * 0.5)].signedCurvature > 0 ? -1 : 1;
        const apexKey = apexSign > 0 ? '1' : '-1';
        const outSign = -apexSign;
        const outKey = outSign > 0 ? '1' : '-1';

        const kInStart = i;
        const kInEnd = Math.min(SAMPLES_COUNT - 1, j);
        kerbRuns.push({ start: kInStart, end: kInEnd, sideSign: apexSign, innerYOff: 0.028, midPeakYOff: 0.068, outerYOff: 0.008, width: 1.32, vScale: Math.max(2, Math.round((kInEnd - kInStart) * 0.65)) });
        for (let k = kInStart; k <= kInEnd; k += 1) {
          const maxKerbOut = Math.max(ROAD_HALF_WIDTH + 0.35, samples[k].getBarrierHalfWidth(apexSign) - 0.25);
          sideZones[k][apexKey].kerb = { in: ROAD_HALF_WIDTH - 0.18, out: Math.min(ROAD_HALF_WIDTH + 1.14, maxKerbOut) };
          if (k === kInStart || k === kInEnd) sideZones[k][apexKey].kerbCap = true;
        }

        const kOutStart = Math.max(i, Math.floor(i + (j - i) * 0.25));
        const kOutEnd = Math.min(SAMPLES_COUNT - 1, j + 4);
        if (kOutEnd - kOutStart >= 2) {
          kerbRuns.push({ start: kOutStart, end: kOutEnd, sideSign: outSign, innerYOff: 0.028, midPeakYOff: 0.066, outerYOff: 0.018, width: 1.28, vScale: Math.max(2, Math.round((kOutEnd - kOutStart) * 0.55)) });
          for (let k = kOutStart; k <= kOutEnd; k += 1) {
            const maxKerbOut = Math.max(ROAD_HALF_WIDTH + 0.35, samples[k].getBarrierHalfWidth(outSign) - 0.25);
            sideZones[k][outKey].kerb = { in: ROAD_HALF_WIDTH - 0.18, out: Math.min(ROAD_HALF_WIDTH + 1.10, maxKerbOut) };
            if (k === kOutStart || k === kOutEnd) sideZones[k][outKey].kerbCap = true;
          }
        }

        // Green FIA painted runoff on outer corner where barrier clearance allows >= 2.2m beyond road edge
        const gStart = i;
        const gEnd = Math.min(SAMPLES_COUNT - 1, j);
        let greenSubStart = null;
        for (let k = gStart; k <= gEnd + 1; k += 1) {
          const valid = k <= gEnd && samples[k].getBarrierHalfWidth(outSign) >= ROAD_HALF_WIDTH + 2.2;
          if (valid && greenSubStart === null) greenSubStart = k;
          if ((!valid || k > gEnd) && greenSubStart !== null) {
            const subEnd = k - 1;
            if (subEnd - greenSubStart >= 2) {
              greenRuns.push({ start: greenSubStart, end: subEnd, sideSign: outSign });
              for (let m = greenSubStart; m <= subEnd; m += 1) {
                const kerbAtM = sideZones[m][outKey].kerb;
                const gIn = kerbAtM ? Math.min(kerbAtM.out - 0.04, ROAD_HALF_WIDTH + 1.06) : ROAD_HALF_WIDTH - 0.04;
                const gOut = Math.min(ROAD_HALF_WIDTH + 3.62, samples[m].getBarrierHalfWidth(outSign) + 0.04);
                sideZones[m][outKey].green = { in: gIn, out: gOut };
                if (m === greenSubStart || m === subEnd) sideZones[m][outKey].greenCap = true;
              }
            }
            greenSubStart = null;
          }
        }

        // Outer gravel trap strictly inside green runoff end and inside barrier line (never poking outside barrier!)
        let gravSubStart = null;
        for (let k = gStart; k <= gEnd + 1; k += 1) {
          const zOut = k <= gEnd ? sideZones[k][outKey] : null;
          const valid = k <= gEnd && zOut?.green && samples[k].getBarrierHalfWidth(outSign) >= ROAD_HALF_WIDTH + 5.2;
          if (valid && gravSubStart === null) gravSubStart = k;
          if ((!valid || k > gEnd) && gravSubStart !== null) {
            const subEnd = k - 1;
            if (subEnd - gravSubStart >= 2) {
              gravelRuns.push({ start: gravSubStart, end: subEnd, sideSign: outSign });
              for (let m = gravSubStart; m <= subEnd; m += 1) {
                const grIn = sideZones[m][outKey].green.out - 0.04;
                const grOut = samples[m].getBarrierHalfWidth(outSign) + 0.08;
                sideZones[m][outKey].gravel = { in: grIn, out: grOut };
                if (m === gravSubStart || m === subEnd) sideZones[m][outKey].gravelCap = true;
              }
            }
            gravSubStart = null;
          }
        }
      }
      i = j;
    }
  }

  for (let i = 0; i < SAMPLES_COUNT; i += 1) {
    const zNeg = sideZones[i]['-1'];
    const zPos = sideZones[i]['1'];
    const zNegNext = sideZones[(i + 1) % SAMPLES_COUNT]['-1'];
    const zPosNext = sideZones[(i + 1) % SAMPLES_COUNT]['1'];
    const hasPosGravel = Boolean(zPos.gravel && zPosNext.gravel);
    const hasNegGravel = Boolean(zNeg.gravel && zNegNext.gravel);
    samples[i].gravelOuterSide = hasPosGravel ? 1 : hasNegGravel ? -1 : 0;
    samples[i].isGravelSide = (sideSign) => Boolean(sideSign > 0 ? hasPosGravel : hasNegGravel);
    samples[i].getSurfaceZones = (sideSign) => sideZones[i][sideSign > 0 ? '1' : '-1'];
  }

  // Core unified drivable ribbons shared directly with Rapier PhysicsWorld:
  // Terrain has explicit road+pit cutouts; left/right shoulders partition seamlessly outside asphalt/kerb/green/gravel
  const terrainGeo = buildTerrainGeometry(samples, pitSamples, preset, segGrid);
  const asphaltGeo = buildBankedRibbon(samples, () => [-ROAD_HALF_WIDTH, ROAD_HALF_WIDTH], 0.04, 4);

  function shoulderInnerLatFor() {
    // Keep inner verge continuous from just beneath the road edge on every sample
    // so kerb/gravel end-caps never create diagonal gaps on corners or banking.
    return ROAD_HALF_WIDTH - 0.25;
  }

  function tuckShoulderBelowRunoffs(geo, sideSign) {
    const key = sideSign > 0 ? '1' : '-1';
    const pos = geo.attributes.position;
    const radialSegs = 4;
    const cols = radialSegs + 1;
    for (let i = 0; i <= SAMPLES_COUNT; i += 1) {
      const idx = i % SAMPLES_COUNT;
      const s = samples[idx];
      const z = sideZones[idx][key];
      const hw = s.getBarrierHalfWidth(sideSign);
      const innerLat = shoulderInnerLatFor();
      const outerLat = hw + 0.45;
      const zoneMaxLat = z.gravel ? z.gravel.out : z.green ? z.green.out : z.kerb ? z.kerb.out : 0;
      for (let c = 0; c < cols; c += 1) {
        const u = c / radialSegs;
        const absLat = innerLat + (outerLat - innerLat) * u;
        if (absLat <= ROAD_HALF_WIDTH - 0.02 || (zoneMaxLat > 0 && absLat <= zoneMaxLat + 0.08)) {
          const vIdx = i * cols + c;
          pos.setY(vIdx, pos.getY(vIdx) - 0.035);
        }
      }
    }
  }

  const shoulderLeftGeo = buildBankedRibbon(
    samples,
    (s) => [-s.getBarrierHalfWidth(-1) - 0.45, -shoulderInnerLatFor()],
    0.008,
    4,
    { innerEdgeDrop: -0.022 }
  );
  const shoulderRightGeo = buildBankedRibbon(
    samples,
    (s) => [shoulderInnerLatFor(), s.getBarrierHalfWidth(1) + 0.45],
    0.008,
    4,
    { innerEdgeDrop: -0.022 }
  );
  tuckShoulderBelowRunoffs(shoulderLeftGeo, -1);
  tuckShoulderBelowRunoffs(shoulderRightGeo, 1);

  function evalCorridorClearance(x, z) {
    const gx = Math.floor(x / segGrid.cell);
    const gz = Math.floor(z / segGrid.cell);
    const cand = segGrid.segMap.get(`${gx},${gz}`);
    let bestRoadD2 = Infinity;
    let bestRoadY = 0;
    if (cand) {
      for (let k = 0; k < cand.length; k += 1) {
        const i = cand[k];
        const s0 = samples[i];
        const s1 = samples[(i + 1) % SAMPLES_COUNT];
        const { distSq, t } = pointSegDistXZ(x, z, s0.point.x, s0.point.z, s1.point.x, s1.point.z);
        if (distSq < bestRoadD2) {
          bestRoadD2 = distSq;
          const cx = s0.point.x + (s1.point.x - s0.point.x) * t;
          const cy = s0.point.y + (s1.point.y - s0.point.y) * t;
          const cz = s0.point.z + (s1.point.z - s0.point.z) * t;
          const rx = s0.bankedRight.x + (s1.bankedRight.x - s0.bankedRight.x) * t;
          const ry = s0.bankedRight.y + (s1.bankedRight.y - s0.bankedRight.y) * t;
          const rz = s0.bankedRight.z + (s1.bankedRight.z - s0.bankedRight.z) * t;
          const lat = (x - cx) * rx + (z - cz) * rz;
          const clampedLat = Math.max(-ROAD_HALF_WIDTH, Math.min(ROAD_HALF_WIDTH, lat));
          bestRoadY = cy + ry * clampedLat + 0.04;
        }
      }
    }
    let bestPitD2 = Infinity;
    let bestPitY = 0;
    for (let i = 0; i < pitSamples.length - 1; i += 1) {
      const p0 = pitSamples[i];
      const p1 = pitSamples[i + 1];
      const { distSq, t } = pointSegDistXZ(x, z, p0.point.x, p0.point.z, p1.point.x, p1.point.z);
      if (distSq < bestPitD2) {
        bestPitD2 = distSq;
        const yOff = p0.yOffset + (p1.yOffset - p0.yOffset) * t;
        bestPitY = p0.point.y + (p1.point.y - p0.point.y) * t + yOff;
      }
    }
    return { bestRoadD2, bestRoadY, bestPitD2, bestPitY };
  }

  function clampShoulderOutsideCorridors(geo) {
    const posAttr = geo.attributes.position;
    const roadClampR2 = (ROAD_HALF_WIDTH + 0.25) ** 2;
    const pitClampR2 = (PIT_LANE_HALF_WIDTH + 0.1) ** 2;
    for (let v = 0; v < posAttr.count; v += 1) {
      const vx = posAttr.getX(v);
      const vy = posAttr.getY(v);
      const vz = posAttr.getZ(v);
      const { bestRoadD2, bestRoadY, bestPitD2, bestPitY } = evalCorridorClearance(vx, vz);
      let nextY = vy;
      if (bestRoadD2 < roadClampR2) {
        nextY = Math.min(nextY, bestRoadY - 0.065);
      }
      if (bestPitD2 < pitClampR2) {
        nextY = Math.min(nextY, bestPitY - 0.055);
      }
      if (nextY !== vy) {
        posAttr.setY(v, nextY);
      }
    }
    const oldIdx = geo.index.array;
    const kept = [];
    // Account for ~20 deg banking horizontal foreshortening (cos(0.35)=0.94 -> 7.35*0.94=6.9m)
    const innerRoadCullR2 = (ROAD_HALF_WIDTH * 0.84) ** 2;
    const innerPitCullR2 = (PIT_LANE_HALF_WIDTH * 0.72) ** 2;
    for (let k = 0; k < oldIdx.length; k += 3) {
      const ia = oldIdx[k];
      const ib = oldIdx[k + 1];
      const ic = oldIdx[k + 2];
      const x0 = posAttr.getX(ia);
      const z0 = posAttr.getZ(ia);
      const x1 = posAttr.getX(ib);
      const z1 = posAttr.getZ(ib);
      const x2 = posAttr.getX(ic);
      const z2 = posAttr.getZ(ic);
      const cx = (x0 + x1 + x2) / 3;
      const cz = (z0 + z1 + z2) / 3;
      const cClr = evalCorridorClearance(cx, cz);
      const m01 = evalCorridorClearance((x0 + x1) * 0.5, (z0 + z1) * 0.5);
      const m12 = evalCorridorClearance((x1 + x2) * 0.5, (z1 + z2) * 0.5);
      const m20 = evalCorridorClearance((x2 + x0) * 0.5, (z2 + z0) * 0.5);
      if (
        cClr.bestRoadD2 >= innerRoadCullR2 &&
        m01.bestRoadD2 >= innerRoadCullR2 &&
        m12.bestRoadD2 >= innerRoadCullR2 &&
        m20.bestRoadD2 >= innerRoadCullR2 &&
        cClr.bestPitD2 >= innerPitCullR2 &&
        m01.bestPitD2 >= innerPitCullR2
      ) {
        kept.push(ia, ib, ic);
      }
    }
    geo.setIndex(kept);
    geo.computeVertexNormals();
  }

  clampShoulderOutsideCorridors(shoulderLeftGeo);
  clampShoulderOutsideCorridors(shoulderRightGeo);

  // Build beveled low-profile apex kerbs + painted FIA green runoff + outer gravel traps from unified sideZones
  const kerbParts = [];
  const greenRunoffParts = [];
  const gravelParts = [];

  for (const run of kerbRuns) {
    const key = run.sideSign > 0 ? '1' : '-1';
    const kGeo = buildRunoffSegmentRibbon(samples, run.start, run.end, run.sideSign, ROAD_HALF_WIDTH - 0.18, run.width, {
      outerWidthFn: (samp, idx) => {
        const kz = sideZones[idx % SAMPLES_COUNT][key].kerb;
        return kz ? kz.out - kz.in : run.width;
      },
      innerYOff: run.innerYOff,
      midPeakYOff: run.midPeakYOff,
      outerYOff: run.outerYOff,
      repeatVScale: run.vScale,
    });
    if (kGeo) kerbParts.push(kGeo);
  }

  for (const run of greenRuns) {
    const key = run.sideSign > 0 ? '1' : '-1';
    const count = run.end - run.start;
    if (count < 2) continue;
    const cols = 2;
    const positions = [];
    const uvs = [];
    const indices = [];
    const vScale = Math.max(2, Math.round(count * 0.4));
    for (let k = 0; k <= count; k += 1) {
      const idx = (run.start + k) % SAMPLES_COUNT;
      const s = samples[idx];
      const gz = sideZones[idx][key].green;
      const gIn = gz ? gz.in : ROAD_HALF_WIDTH - 0.04;
      const gOut = gz ? gz.out : ROAD_HALF_WIDTH + 3.6;
      const vCoord = (k / count) * vScale;
      const lats = [run.sideSign * gIn, run.sideSign * gOut];
      const yOffs = [0.022, 0.020];
      for (let j = 0; j < cols; j += 1) {
        positions.push(
          s.point.x + s.bankedRight.x * lats[j],
          s.point.y + s.bankedRight.y * lats[j] + yOffs[j],
          s.point.z + s.bankedRight.z * lats[j]
        );
        uvs.push(j, vCoord);
      }
    }
    for (let k = 0; k < count; k += 1) {
      const a = k * 2;
      const b = a + 1;
      const c = a + 2;
      const d = c + 1;
      if (run.sideSign > 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    gGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    gGeo.setIndex(indices);
    gGeo.computeVertexNormals();
    greenRunoffParts.push(gGeo);
  }

  for (const run of gravelRuns) {
    const key = run.sideSign > 0 ? '1' : '-1';
    const count = run.end - run.start;
    if (count < 2) continue;
    const positions = [];
    const uvs = [];
    const indices = [];
    const vScale = Math.max(3, Math.round(count * 0.5));
    for (let k = 0; k <= count; k += 1) {
      const idx = (run.start + k) % SAMPLES_COUNT;
      const s = samples[idx];
      const gr = sideZones[idx][key].gravel;
      const grIn = gr ? gr.in : ROAD_HALF_WIDTH + 3.55;
      const grOut = gr ? gr.out : s.getBarrierHalfWidth(run.sideSign) + 0.08;
      const vCoord = (k / count) * vScale;
      const lats = [run.sideSign * grIn, run.sideSign * grOut];
      const yOffs = [0.015, 0.013];
      for (let j = 0; j < 2; j += 1) {
        positions.push(
          s.point.x + s.bankedRight.x * lats[j],
          s.point.y + s.bankedRight.y * lats[j] + yOffs[j],
          s.point.z + s.bankedRight.z * lats[j]
        );
        uvs.push(j, vCoord);
      }
    }
    for (let k = 0; k < count; k += 1) {
      const a = k * 2;
      const b = a + 1;
      const c = a + 2;
      const d = c + 1;
      if (run.sideSign > 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    gGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    gGeo.setIndex(indices);
    gGeo.computeVertexNormals();
    gravelParts.push(gGeo);
  }

  function mergeGeos(list) {
    if (!list.length) return null;
    const totalVerts = list.reduce((acc, g) => acc + g.attributes.position.count, 0);
    const totalIdx = list.reduce((acc, g) => acc + g.index.count, 0);
    const pos = new Float32Array(totalVerts * 3);
    const norm = new Float32Array(totalVerts * 3);
    const uv = new Float32Array(totalVerts * 2);
    const idx = new Uint32Array(totalIdx);

    let vOff = 0;
    let iOff = 0;
    for (const g of list) {
      const pAttr = g.attributes.position;
      const nAttr = g.attributes.normal;
      const uAttr = g.attributes.uv;
      pos.set(pAttr.array, vOff * 3);
      norm.set(nAttr.array, vOff * 3);
      uv.set(uAttr.array, vOff * 2);
      const gi = g.index.array;
      for (let k = 0; k < gi.length; k += 1) {
        idx[iOff + k] = gi[k] + vOff;
      }
      vOff += pAttr.count;
      iOff += gi.length;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    return merged;
  }

  const shoulderGeo = mergeGeos([shoulderLeftGeo, shoulderRightGeo]);
  const kerbGeo = mergeGeos(kerbParts);
  const greenRunoffGeo = mergeGeos(greenRunoffParts);
  const gravelGeo = mergeGeos(gravelParts);

  const seenSegStamp = new Int32Array(SAMPLES_COUNT);
  let searchStamp = 0;

  /**
   * Projects world XZ coordinates continuously onto the nearest closed-loop track segment,
   * using the local sample hint first and O(1) spatial hash lookup outside the hint window.
   */
  function projectOntoTrack(x, z, hintIndex = -1, out = null) {
    let bestSegIdx = 0;
    let bestT = 0;
    let bestD2 = Infinity;

    if (hintIndex >= 0 && hintIndex < SAMPLES_COUNT) {
      // Narrow 7-segment local sweep first covers >98% of consecutive 60 Hz physics steps
      for (let offset = -2; offset <= 4; offset += 1) {
        const segIdx = (hintIndex + offset + SAMPLES_COUNT) % SAMPLES_COUNT;
        const a = samples[segIdx].point;
        const b = samples[(segIdx + 1) % SAMPLES_COUNT].point;
        const { distSq, t } = pointSegDistXZ(x, z, a.x, a.z, b.x, b.z);
        if (distSq < bestD2) {
          bestD2 = distSq;
          bestSegIdx = segIdx;
          bestT = t;
        }
      }
      if (bestD2 >= 18 * 18) {
        const win = 28;
        for (let offset = -win; offset <= win; offset += 1) {
          if (offset >= -2 && offset <= 4) continue;
          const segIdx = (hintIndex + offset + SAMPLES_COUNT) % SAMPLES_COUNT;
          const a = samples[segIdx].point;
          const b = samples[(segIdx + 1) % SAMPLES_COUNT].point;
          const { distSq, t } = pointSegDistXZ(x, z, a.x, a.z, b.x, b.z);
          if (distSq < bestD2) {
            bestD2 = distSq;
            bestSegIdx = segIdx;
            bestT = t;
          }
        }
      }
    }

    if (bestD2 >= 26 * 26) {
      searchStamp += 1;
      if (searchStamp > 0x7ffffff0) {
        seenSegStamp.fill(0);
        searchStamp = 1;
      }
      const gxCenter = Math.floor(x / segGrid.cell);
      const gzCenter = Math.floor(z / segGrid.cell);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const cand = segGrid.segMap.get(`${gxCenter + dx},${gzCenter + dz}`);
          if (!cand) continue;
          for (let k = 0; k < cand.length; k += 1) {
            const segIdx = cand[k];
            if (seenSegStamp[segIdx] === searchStamp) continue;
            seenSegStamp[segIdx] = searchStamp;
            const a = samples[segIdx].point;
            const b = samples[(segIdx + 1) % SAMPLES_COUNT].point;
            const { distSq, t } = pointSegDistXZ(x, z, a.x, a.z, b.x, b.z);
            if (distSq < bestD2) {
              bestD2 = distSq;
              bestSegIdx = segIdx;
              bestT = t;
            }
          }
        }
      }

      if (bestD2 >= 46 * 46) {
        for (let segIdx = 0; segIdx < SAMPLES_COUNT; segIdx += 1) {
          const a = samples[segIdx].point;
          const b = samples[(segIdx + 1) % SAMPLES_COUNT].point;
          const { distSq, t } = pointSegDistXZ(x, z, a.x, a.z, b.x, b.z);
          if (distSq < bestD2) {
            bestD2 = distSq;
            bestSegIdx = segIdx;
            bestT = t;
          }
        }
      }
    }

    const nextIdx = (bestSegIdx + 1) % SAMPLES_COUNT;
    const s0 = samples[bestSegIdx];
    const s1 = samples[nextIdx];
    const omt = 1 - bestT;

    const px = s0.point.x * omt + s1.point.x * bestT;
    const py = s0.point.y * omt + s1.point.y * bestT;
    const pz = s0.point.z * omt + s1.point.z * bestT;

    let tx = s0.tangent.x * omt + s1.tangent.x * bestT;
    let ty = s0.tangent.y * omt + s1.tangent.y * bestT;
    let tz = s0.tangent.z * omt + s1.tangent.z * bestT;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    let rx = s0.right.x * omt + s1.right.x * bestT;
    let rz = s0.right.z * omt + s1.right.z * bestT;
    const rLen = Math.hypot(rx, rz) || 1;
    rx /= rLen;
    rz /= rLen;

    let brx = s0.bankedRight.x * omt + s1.bankedRight.x * bestT;
    let bry = s0.bankedRight.y * omt + s1.bankedRight.y * bestT;
    let brz = s0.bankedRight.z * omt + s1.bankedRight.z * bestT;
    const brLen = Math.hypot(brx, bry, brz) || 1;
    brx /= brLen;
    bry /= brLen;
    brz /= brLen;

    const bankAngle = s0.bankAngle * omt + s1.bankAngle * bestT;
    const curvature = s0.curvature * omt + s1.curvature * bestT;
    const signedCurvature = s0.signedCurvature * omt + s1.signedCurvature * bestT;

    const horizLat = (x - px) * rx + (z - pz) * rz;
    const cosB = Math.max(0.5, Math.cos(bankAngle));
    const signedLat = horizLat / cosB;
    const absLat = Math.abs(signedLat);
    const sideSign = signedLat >= 0 ? 1 : -1;

    const hw0 = s0.getBarrierHalfWidth(sideSign);
    const hw1 = s1.getBarrierHalfWidth(sideSign);
    const barrierHW = hw0 * omt + hw1 * bestT;

    const clampedLat = Math.max(-ROAD_HALF_WIDTH, Math.min(ROAD_HALF_WIDTH, signedLat));
    const normLat = Math.abs(clampedLat) / ROAD_HALF_WIDTH;
    const crownDrop = (1 - Math.min(1, Math.abs(bankAngle) / 0.04)) * -0.008 * normLat * normLat;
    const roadY = py + bry * clampedLat + 0.04 + crownDrop;

    const sampleIndex = bestT < 0.5 ? bestSegIdx : nextIdx;
    const res = out || {};
    res.segmentIndex = bestSegIdx;
    res.nextIndex = nextIdx;
    res.segmentT = bestT;
    res.sampleIndex = sampleIndex;
    res.sample = samples[sampleIndex];
    res.distSq = bestD2;
    res.pointX = px;
    res.pointY = py;
    res.pointZ = pz;
    res.tangentX = tx;
    res.tangentY = ty;
    res.tangentZ = tz;
    res.rightX = rx;
    res.rightZ = rz;
    res.bankedRightX = brx;
    res.bankedRightY = bry;
    res.bankedRightZ = brz;
    res.bankAngle = bankAngle;
    res.curvature = curvature;
    res.signedCurvature = signedCurvature;
    res.signedLat = signedLat;
    res.absLat = absLat;
    res.sideSign = sideSign;
    res.barrierHW = barrierHW;
    res.roadY = roadY;
    return res;
  }

  /**
   * Projects world XZ coordinates onto the pit-lane spline when within the pit apron bounding box.
   */
  function projectOntoPitLane(x, z, out = null) {
    if (isHyderabad || pitSamples.length < 2) return null;
    const minPX = pb ? pb.blendXMin - 15 : -142;
    const maxPX = pb ? pb.blendXMax + 15 : 152;
    const minPZ = pb ? pb.blendZMin - 4 : 98;
    const maxPZ = pb ? pb.blendZMax + 6 : 142;
    if (x < minPX || x > maxPX || z < minPZ || z > maxPZ) return null;
    let bestIdx = 0;
    let bestT = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < pitSamples.length - 1; i += 1) {
      const a = pitSamples[i].point;
      const b = pitSamples[i + 1].point;
      const { distSq, t } = pointSegDistXZ(x, z, a.x, a.z, b.x, b.z);
      if (distSq < bestD2) {
        bestD2 = distSq;
        bestIdx = i;
        bestT = t;
      }
    }
    const p0 = pitSamples[bestIdx];
    const p1 = pitSamples[bestIdx + 1];
    const omt = 1 - bestT;
    const yOff = p0.yOffset * omt + p1.yOffset * bestT;
    const pitY = p0.point.y * omt + p1.point.y * bestT + yOff;
    const res = out || {};
    res.segmentIndex = bestIdx;
    res.segmentT = bestT;
    res.distSq = bestD2;
    res.dist = Math.sqrt(bestD2);
    res.pitY = pitY;
    return res;
  }

  function getNearestSample(x, z, hintIndex = -1, out = null) {
    const proj = projectOntoTrack(x, z, hintIndex, out?.projection || null);
    const res = out || {};
    res.index = proj.sampleIndex;
    res.sample = proj.sample;
    res.distSq = proj.distSq;
    res.projection = proj;
    return res;
  }

  /**
   * Classifies surface type under any world position (asphalt, kerb, runoff_green,
   * gravel, grass, pitlane) directly from continuous segment projection + unified zone bounds
   * so tire physics, HUD/penalties, and Rapier colliders agree seamlessly.
   */
  function getSurfaceInfoAt(x, z, hintIndex = -1, out = null) {
    const res = out || {};
    const proj = projectOntoTrack(x, z, hintIndex, res.projection || null);
    const nearest = res.nearest || {};
    nearest.index = proj.sampleIndex;
    nearest.sample = proj.sample;
    nearest.distSq = proj.distSq;
    nearest.projection = proj;

    const sideKey = proj.sideSign > 0 ? '1' : '-1';
    const z0 = sideZones[proj.segmentIndex][sideKey];
    const z1 = sideZones[proj.nextIndex][sideKey];
    const t = proj.segmentT;
    const omt = 1 - t;

    let surface = 'grass';
    let offTrack = true;
    let surfaceY = proj.pointY + proj.bankedRightY * proj.signedLat - 0.004;

    const resolveZoneAt = (zoneName) => {
      const a = z0[zoneName];
      const b = z1[zoneName];
      if (a && b) {
        return { in: a.in * omt + b.in * t, out: a.out * omt + b.out * t };
      }
      if (t >= 0.99 && b) {
        const next2 = sideZones[(proj.nextIndex + 1) % SAMPLES_COUNT][sideKey][zoneName];
        if (next2) return b;
      }
      if (t <= 0.01 && a) {
        const prev0 = sideZones[(proj.segmentIndex - 1 + SAMPLES_COUNT) % SAMPLES_COUNT][sideKey][zoneName];
        if (prev0) return a;
      }
      return null;
    };

    const pitProj = projectOntoPitLane(x, z, res._pitTmp || null);
    if (pitProj && pitProj.dist <= PIT_LANE_HALF_WIDTH + 0.18 && proj.absLat > ROAD_HALF_WIDTH) {
      surface = 'pitlane';
      offTrack = false;
      surfaceY = pitProj.pitY;
    } else if (proj.absLat <= ROAD_HALF_WIDTH + 0.06) {
      surface = 'asphalt';
      offTrack = false;
      surfaceY = proj.roadY;
    } else {
      const kZone = resolveZoneAt('kerb');
      const hasKerb = kZone !== null && proj.absLat >= kZone.in - 0.04 && proj.absLat <= kZone.out + 0.04;

      const gZone = resolveZoneAt('green');
      const hasGreen = gZone !== null && proj.absLat >= gZone.in - 0.04 && proj.absLat <= gZone.out + 0.04;

      const grZone = resolveZoneAt('gravel');
      const hasGravel =
        grZone !== null &&
        proj.absLat >= grZone.in - 0.04 &&
        proj.absLat <= Math.min(grZone.out + 0.15, proj.barrierHW + 0.2);

      if (hasKerb) {
        surface = 'kerb';
        offTrack = false;
        const frac = Math.max(0, Math.min(1, (proj.absLat - kZone.in) / Math.max(0.2, kZone.out - kZone.in)));
        const kOff = frac < 0.25 ? 0.028 + (0.067 - 0.028) * (frac / 0.25) : 0.067 - 0.052 * ((frac - 0.25) / 0.75);
        surfaceY = proj.pointY + proj.bankedRightY * proj.signedLat + kOff;
      } else if (hasGreen) {
        surface = 'runoff_green';
        offTrack = true;
        surfaceY = proj.pointY + proj.bankedRightY * proj.signedLat + 0.021;
      } else if (hasGravel) {
        surface = 'gravel';
        offTrack = true;
        surfaceY = proj.pointY + proj.bankedRightY * proj.signedLat + 0.014;
      }
    }

    res.surface = surface;
    res.offTrack = offTrack;
    res.nearest = nearest;
    res.projection = proj;
    res.signedLat = proj.signedLat;
    res.absLat = proj.absLat;
    res.barrierHW = proj.barrierHW;
    res.curvature = proj.curvature;
    res.surfaceY = surfaceY;
    res.trackY = proj.pointY;
    return res;
  }

  function getRoadSurfaceHeightAt(x, z, hintIndex = -1) {
    return projectOntoTrack(x, z, hintIndex).roadY;
  }

  function getTerrainOnlyHeightAt(x, z, hintIndex = -1) {
    const proj = projectOntoTrack(x, z, hintIndex);
    const minDist = Math.sqrt(proj.distSq);
    if (isFlatPitOrBowlZone(x, z, preset.hasStadiumBowl, isDaytona, isHyderabad)) {
      return isDaytona
        ? (z > -475 && z < -90 && x > 115 && x < 470 ? -0.35 : -0.18)
        : (z > 100 && z < 166 ? -0.18 : Math.max(-0.18, proj.pointY - 0.28));
    }
    const maxB = Math.max(
      proj.sample.getBarrierHalfWidth(-1),
      proj.sample.getBarrierHalfWidth(1),
      proj.barrierHW
    );
    const lowEdge = proj.pointY - Math.abs(proj.sample.bankedRight.y) * Math.max(ROAD_HALF_WIDTH + 3.0, maxB);
    const clampedLat = Math.max(-maxB, Math.min(maxB, proj.signedLat));
    const sideEdgeY = proj.pointY + proj.bankedRightY * clampedLat;
    let h = sampleTerrainHillHeight(
      x,
      z,
      Math.max(0, minDist - Math.max(0, maxB - BARRIER_HALF_WIDTH)),
      proj.pointY,
      preset.hillAmplitude,
      { hasStadiumBowl: preset.hasStadiumBowl, hasDaytonaComplex: isDaytona, hasHyderabadOrr: Boolean(preset?.hasHyderabadOrr), hasKokapetPrototype: Boolean(preset?.hasKokapetPrototype) }
    );
    if (minDist <= ROAD_HALF_WIDTH + 1.8) {
      h = Math.min(h, lowEdge - 0.68);
    } else if (minDist <= maxB + 21.0) {
      const embT = Math.max(0, Math.min(1, (minDist - maxB) / 21.0));
      const embW = embT * embT * (3 - 2 * embT);
      h = sideEdgeY * (1 - embW) + h * embW;
    }
    return h;
  }

  function getGroundHeightAt(x, z, hintIndex = -1) {
    const info = getSurfaceInfoAt(x, z, hintIndex);
    if (info.surface !== 'grass' || info.absLat <= info.barrierHW) {
      return info.surfaceY;
    }
    if (isFlatPitOrBowlZone(x, z, preset.hasStadiumBowl, isDaytona, isHyderabad)) {
      return isDaytona
        ? (z > -475 && z < -90 && x > 115 && x < 470 ? -0.32 : -0.06)
        : (z > 100 && z < 166 ? -0.06 : Math.max(-0.06, info.trackY - 0.08));
    }
    return getTerrainOnlyHeightAt(x, z, info.nearest.index);
  }

  return {
    trackId: preset.id,
    preset,
    curve,
    samples,
    pitSamples,
    pitLaneHalfWidth: PIT_LANE_HALF_WIDTH,
    pitLaneGeo,
    totalLength,
    roadHalfWidth: ROAD_HALF_WIDTH,
    barrierHalfWidth: BARRIER_HALF_WIDTH,
    finishSampleIdx,
    checkpoints,
    tunnelSegments,
    isPointInTunnel,
    gridSlots,
    finishLine: { x: finishX, z: finishZ },
    terrainGeo,
    asphaltGeo,
    shoulderGeo,
    kerbGeo,
    greenRunoffGeo,
    gravelGeo,
    setStartLights() {},
    projectOntoTrack,
    projectOntoPitLane,
    getNearestSample,
    getSurfaceInfoAt,
    getRoadSurfaceHeightAt,
    getTerrainOnlyHeightAt,
    getGroundHeightAt,
    getTrackSurfaceGeometryData() {
      return {
        roadPos: asphaltGeo.attributes.position.array,
        roadIdx: asphaltGeo.index.array,
        pitPos: pitLaneGeo.attributes.position.array,
        pitIdx: pitLaneGeo.index.array,
        vergePos: shoulderGeo.attributes.position.array,
        vergeIdx: shoulderGeo.index.array,
        kerbPos: kerbGeo?.attributes.position.array || null,
        kerbIdx: kerbGeo?.index.array || null,
        greenPos: greenRunoffGeo?.attributes.position.array || null,
        greenIdx: greenRunoffGeo?.index.array || null,
        gravelPos: gravelGeo?.attributes.position.array || null,
        gravelIdx: gravelGeo?.index.array || null,
        terrainPos: terrainGeo.attributes.position.array,
        terrainIdx: terrainGeo.index.array,
      };
    },
  };
}
