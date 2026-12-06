import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SPORTS_CARS, getCarSpec } from './carSpecs.js';

const _templateCache = new Map();
const _dracoLoader = new DRACOLoader();
_dracoLoader.setDecoderPath('./draco/');

const _gltfLoader = new GLTFLoader();
_gltfLoader.setDRACOLoader(_dracoLoader);

let _contactShadowTex = null;
function getContactShadowTexture() {
  if (_contactShadowTex || typeof document === 'undefined') return _contactShadowTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.14, size * 0.5, size * 0.5, size * 0.49);
  grad.addColorStop(0.0, 'rgba(3, 6, 12, 0.72)');
  grad.addColorStop(0.55, 'rgba(3, 6, 12, 0.44)');
  grad.addColorStop(1.0, 'rgba(3, 6, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  _contactShadowTex = new THREE.CanvasTexture(canvas);
  _contactShadowTex.colorSpace = THREE.SRGBColorSpace;
  return _contactShadowTex;
}

/**
 * Preloads all unique Draco-compressed .glb sports car models (LOD0, plus LOD1/LOD2 in browser)
 * once before spawning the 6-car grid.
 */
export async function preloadVehicleModels(onProgress) {
  const includeLods = typeof window !== 'undefined';
  const urls = [];
  for (const car of SPORTS_CARS) {
    urls.push(car.modelUrl);
    if (includeLods) {
      if (car.lod1Url) urls.push(car.lod1Url);
      if (car.lod2Url) urls.push(car.lod2Url);
    }
  }
  const uniqueUrls = [...new Set(urls)];
  let loaded = 0;

  await Promise.all(
    uniqueUrls.map(async (url) => {
      if (_templateCache.has(url)) {
        loaded += 1;
        onProgress?.(loaded / uniqueUrls.length, url);
        return;
      }
      const gltf = await _gltfLoader.loadAsync(url);
      _templateCache.set(url, gltf.scene);
      loaded += 1;
      onProgress?.(loaded / uniqueUrls.length, url);
    })
  );
}

function isPaintMaterialName(name = '') {
  const n = name.toLowerCase();
  return n.includes('bodypaint') || n.includes('paint 1') || n === 'paint1';
}

function isBrakeLightMaterialName(name = '') {
  const n = name.toLowerCase();
  return n.includes('taillight') || n.includes('brakelight');
}

function isHeadLightMaterialName(name = '') {
  const n = name.toLowerCase();
  return n.includes('headlight') || n.includes('emissive');
}

function isLightLensMaterialName(name = '') {
  const n = name.toLowerCase();
  return n.includes('lightlens');
}

function isGlassMaterialName(name = '') {
  const n = name.toLowerCase();
  return n.includes('glass') && !n.includes('lens');
}

const WHEEL_SLOT_CANDIDATES = [
  ['FrontLeft', 'WheelFrontL'],
  ['FrontRight', 'WheelFrontR'],
  ['RearLeft', 'WheelRearL'],
  ['RearRight', 'WheelRearR'],
];

/**
 * Wires independent steer knuckles (front wheels), spin hubs (tire + rim),
 * stationary brake calipers/rotors, clearcoat metallic paint, polycarbonate
 * light lenses, tinted windows, and brake glow materials for one template mesh.
 */
function wireVehicleRig(spec, templateScene, { color, flakeNormalMap, lodIndex = 0, allowShadows = true }) {
  const bodyPivot = new THREE.Group();
  const modelRoot = templateScene.clone(true);
  const scale = spec.modelScale || 1.0;
  modelRoot.scale.setScalar(scale);

  modelRoot.updateMatrixWorld(true);
  if (spec.modelFormat === 'glb-carconcept') {
    modelRoot.position.set(0, 0.015 * scale, 0);
  }
  bodyPivot.add(modelRoot);

  const paintColor = new THREE.Color(color ?? spec.defaultColor);
  const sharedClonedMats = new Map();
  let primaryPaintMat = null;
  const brakeLightMats = [];
  let headlightMat = null;
  const isDetailLod = lodIndex === 0;
  const castMainShadow = Boolean(allowShadows && lodIndex === 0);

  modelRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = castMainShadow;
    obj.receiveShadow = Boolean(allowShadows && lodIndex <= 1);

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats = mats.map((orig) => {
      if (!orig) return orig;
      if (sharedClonedMats.has(orig.uuid)) return sharedClonedMats.get(orig.uuid);

      const mName = orig.name || '';
      if (isPaintMaterialName(mName)) {
        const cloned = isDetailLod
          ? new THREE.MeshPhysicalMaterial({
              color: paintColor.clone(),
              metalness: spec.paintMetalness ?? 0.42,
              roughness: spec.paintRoughness ?? 0.15,
              clearcoat: spec.paintClearcoat ?? 1.0,
              clearcoatRoughness: 0.04,
              envMapIntensity: 1.45,
              normalMap: flakeNormalMap || null,
              normalScale: flakeNormalMap ? new THREE.Vector2(0.1, 0.1) : new THREE.Vector2(1, 1),
            })
          : new THREE.MeshStandardMaterial({
              color: paintColor.clone(),
              metalness: spec.paintMetalness ?? 0.42,
              roughness: Math.max(0.14, (spec.paintRoughness ?? 0.15) * 1.15),
              envMapIntensity: 1.35,
            });
        cloned.name = mName;
        primaryPaintMat = cloned;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isBrakeLightMaterialName(mName)) {
        const cloned = orig.clone();
        cloned.color = new THREE.Color(0x991111);
        cloned.emissive = new THREE.Color(0xff1e1e);
        cloned.emissiveIntensity = 0.7;
        brakeLightMats.push(cloned);
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isHeadLightMaterialName(mName)) {
        const cloned = orig.clone();
        cloned.emissive = new THREE.Color(0xf8fbff);
        cloned.emissiveIntensity = 2.4;
        headlightMat = cloned;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isLightLensMaterialName(mName)) {
        obj.castShadow = false;
        const cloned = isDetailLod
          ? new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(0xeef6ff),
              metalness: 0.02,
              roughness: 0.04,
              transparent: true,
              opacity: 0.14,
              clearcoat: 1.0,
              clearcoatRoughness: 0.03,
              envMapIntensity: 1.8,
              depthWrite: false,
            })
          : new THREE.MeshStandardMaterial({
              color: new THREE.Color(0xdbeafe),
              metalness: 0.1,
              roughness: 0.15,
              transparent: true,
              opacity: 0.25,
              depthWrite: false,
            });
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isGlassMaterialName(mName)) {
        obj.castShadow = false;
        const cloned = isDetailLod
          ? new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(0x0b1522),
              metalness: 0.08,
              roughness: 0.05,
              transparent: true,
              opacity: 0.42,
              clearcoat: 1.0,
              clearcoatRoughness: 0.03,
              envMapIntensity: 1.75,
              depthWrite: false,
              side: THREE.DoubleSide,
            })
          : new THREE.MeshStandardMaterial({
              color: new THREE.Color(0x0b1522),
              metalness: 0.15,
              roughness: 0.12,
            });
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (orig.isMeshStandardMaterial || orig.isMeshPhysicalMaterial) {
        orig.envMapIntensity = Math.max(orig.envMapIntensity || 1.0, 1.35);
      }
      return orig;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
  });

  const isConcept = spec.modelFormat === 'glb-carconcept';
  const steerAxis = isConcept ? 'z' : 'y';
  const steerPivots = [];
  const spinPivots = [];
  const spinEntries = [];
  const wheelRestPositions = [];

  for (let wheelIndex = 0; wheelIndex < WHEEL_SLOT_CANDIDATES.length; wheelIndex += 1) {
    const candidates = WHEEL_SLOT_CANDIDATES[wheelIndex];
    let wheelNode = null;
    for (const candidate of candidates) {
      wheelNode = modelRoot.getObjectByName(candidate);
      if (wheelNode && wheelNode.parent) break;
    }
    if (!wheelNode || !wheelNode.parent) continue;

    const restPos = wheelNode.position.clone();
    wheelRestPositions.push(restPos);

    const knucklePivot = new THREE.Group();
    knucklePivot.name = `${wheelNode.name}_Knuckle`;
    knucklePivot.position.copy(wheelNode.position);
    knucklePivot.rotation.copy(wheelNode.rotation);
    knucklePivot.scale.copy(wheelNode.scale);
    wheelNode.parent.add(knucklePivot);

    const spinPivot = new THREE.Group();
    spinPivot.name = `${wheelNode.name}_Spin`;
    knucklePivot.add(spinPivot);

    const children = [...wheelNode.children];
    for (const child of children) {
      const cname = (child.name || '').toLowerCase();
      if (cname.includes('brakepad') || cname.includes('brakedisc') || cname.includes('caliper')) {
        knucklePivot.add(child);
      } else {
        spinPivot.add(child);
      }
    }

    wheelNode.parent.remove(wheelNode);

    if (wheelIndex < 2) {
      steerPivots.push(knucklePivot);
    }
    spinPivots.push(spinPivot);
    spinEntries.push({
      wheelIndex,
      spinPivot,
      knucklePivot,
      restY: restPos.y,
    });
  }

  const steeringWheel =
    modelRoot.getObjectByName('InteriorSteeringWheel') ||
    modelRoot.getObjectByName('InteriorSteeringWheel01') ||
    null;
  const baseSteeringZ = steeringWheel ? steeringWheel.rotation.z : 0;

  mergeStaticBodyMeshes(bodyPivot, [...steerPivots, ...spinPivots], steeringWheel);

  return {
    bodyPivot,
    modelRoot,
    steerAxis,
    steerPivots,
    spinPivots,
    spinEntries,
    wheelRestPositions,
    steeringWheel,
    baseSteeringZ,
    primaryPaintMat,
    brakeLightMats,
    headlightMat,
  };
}

function isUnderExcludedBranch(obj, excludedSet) {
  let cur = obj;
  while (cur) {
    if (excludedSet.has(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

function mergeStaticBodyMeshes(bodyPivot, dynamicPivots, steeringWheel) {
  const excluded = new Set(dynamicPivots || []);
  if (steeringWheel) excluded.add(steeringWheel);

  bodyPivot.updateMatrixWorld(true);
  const invBody = new THREE.Matrix4().copy(bodyPivot.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const buckets = new Map();

  bodyPivot.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || Array.isArray(obj.material) || !obj.material) return;
    if (isUnderExcludedBranch(obj, excluded)) return;
    const attrSig = Object.keys(obj.geometry.attributes).sort().join(',');
    const idxSig = obj.geometry.index ? 'I' : 'N';
    const key = `${obj.material.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${idxSig}|${attrSig}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(obj);
  });

  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const sample = list[0];
    const clonedGeos = [];
    let compatible = true;
    for (const m of list) {
      const cg = m.geometry.clone();
      relMat.multiplyMatrices(invBody, m.matrixWorld);
      cg.applyMatrix4(relMat);
      if (Boolean(cg.index) !== Boolean(sample.geometry.index)) {
        compatible = false;
        cg.dispose();
        break;
      }
      clonedGeos.push(cg);
    }
    if (!compatible) {
      for (const cg of clonedGeos) cg.dispose();
      continue;
    }
    const merged = mergeGeometries(clonedGeos, false);
    for (const cg of clonedGeos) cg.dispose();
    if (!merged) continue;

    const mergedMesh = new THREE.Mesh(merged, sample.material);
    mergedMesh.castShadow = sample.castShadow;
    mergedMesh.receiveShadow = sample.receiveShadow;
    bodyPivot.add(mergedMesh);
    for (const oldMesh of list) {
      oldMesh.parent?.remove(oldMesh);
    }
  }
}

/**
 * Configures a complete vehicle instance (optionally backed by THREE.LOD for AI cars)
 * with soft ambient occlusion card and unified visual animation controls.
 */
function configureCarInstance(spec, templates, { color, flakeNormalMap, allowShadows = true, lodDistances = null }) {
  const carRoot = new THREE.Group();
  carRoot.name = `Car_${spec.id}`;

  const rigs = [];
  if (templates.length > 1) {
    const lod = new THREE.LOD();
    const distances = Array.isArray(lodDistances) && lodDistances.length ? lodDistances : [0, 9, 20];
    templates.forEach((tpl, idx) => {
      const rig = wireVehicleRig(spec, tpl, { color, flakeNormalMap, lodIndex: idx, allowShadows });
      lod.addLevel(rig.bodyPivot, distances[idx] ?? idx * 12);
      rigs.push(rig);
    });
    carRoot.add(lod);
  } else {
    const rig = wireVehicleRig(spec, templates[0], { color, flakeNormalMap, lodIndex: 0, allowShadows });
    carRoot.add(rig.bodyPivot);
    rigs.push(rig);
  }

  const bodyPivots = rigs.map((r) => r.bodyPivot);
  const steerPivots = rigs.flatMap((r) => r.steerPivots);
  const spinPivots = rigs.flatMap((r) => r.spinPivots);
  const spinEntries = rigs.flatMap((r) => r.spinEntries);
  const wheelRestPositions = rigs[0].wheelRestPositions;
  const steeringWheels = rigs
    .filter((r) => r.steeringWheel)
    .map((r) => ({ node: r.steeringWheel, baseZ: r.baseSteeringZ }));
  const paintMats = rigs.map((r) => r.primaryPaintMat).filter(Boolean);
  const brakeLightMats = rigs.flatMap((r) => r.brakeLightMats);

  const shadowTex = getContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    color: 0xffffff,
  });
  const shadowGeo = new THREE.PlaneGeometry(spec.width * 1.18, spec.length * 1.12);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.025;
  contactShadow.renderOrder = 1;
  carRoot.add(contactShadow);

  carRoot.userData = {
    spec,
    bodyPivot: bodyPivots[0],
    bodyPivots,
    modelRoot: rigs[0].modelRoot,
    steerPivots,
    spinPivots,
    spinEntries,
    wheelRestPositions,
    steerAxis: rigs[0].steerAxis,
    wheelRadius: spec.wheelRadius,
    steeringWheel: steeringWheels[0]?.node || null,
    steeringWheels,
    baseSteeringZ: steeringWheels[0]?.baseZ || 0,
    paintMat: paintMats[0] || null,
    paintMats,
    brakeLightMats,
    headlightMat: rigs[0].headlightMat,
    roll: 0,
    pitch: 0,
    spinAngle: 0,
    setPaintColor(hexColor) {
      for (const mat of paintMats) {
        mat.color.setHex(hexColor);
      }
    },
  };

  return carRoot;
}

/**
 * Fallback procedural sculpted car mesh only if GLB cache was not preloaded
 * (e.g., headless unit tests without DOM/network). Keeps API consistent.
 */
function buildFallbackGroup(spec, color) {
  const car = new THREE.Group();
  const bodyPivot = new THREE.Group();
  car.add(bodyPivot);
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: color ?? spec.defaultColor,
    metalness: spec.paintMetalness ?? 0.45,
    roughness: spec.paintRoughness ?? 0.18,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(spec.width, 0.72, spec.length), paintMat);
  body.position.y = 0.56;
  bodyPivot.add(body);
  car.userData = {
    spec,
    bodyPivot,
    bodyPivots: [bodyPivot],
    steerPivots: [],
    spinPivots: [],
    spinEntries: [],
    wheelRestPositions: [],
    steerAxis: 'y',
    wheelRadius: spec.wheelRadius,
    steeringWheel: null,
    steeringWheels: [],
    baseSteeringZ: 0,
    paintMat,
    paintMats: [paintMat],
    brakeLightMats: [],
    headlightMat: null,
    roll: 0,
    pitch: 0,
    spinAngle: 0,
    setPaintColor(hexColor) {
      paintMat.color.setHex(hexColor);
    },
  };
  return car;
}

/**
 * Instantiates a realistic sports car from cached binary GLB templates.
 */
export function createSportsCar(carId, options = {}) {
  const spec = getCarSpec(carId);
  const lod0 = _templateCache.get(spec.modelUrl);
  if (!lod0) {
    return buildFallbackGroup(spec, options.color);
  }
  const templates = [lod0];
  if (options.useLod) {
    const lod1 = spec.lod1Url ? _templateCache.get(spec.lod1Url) : null;
    const lod2 = spec.lod2Url ? _templateCache.get(spec.lod2Url) : null;
    if (lod1) templates.push(lod1);
    if (lod2) templates.push(lod2);
  }
  return configureCarInstance(spec, templates, {
    ...options,
    allowShadows: options.allowShadows ?? !options.useLod,
  });
}

/**
 * Updates wheel spin, front steering knuckle angles, optional suspension height,
 * body roll/pitch, interior steering wheel turn, and brake-light glow.
 */
export function updateCarVisual(
  car,
  {
    dt = 0.016,
    speed = 0,
    steerAngle = 0,
    accel = 0,
    braking = false,
    wheelRotations = null,
    wheelSuspensionOffsets = null,
  }
) {
  const d = car.userData;
  if (!d) return;

  const entries = d.spinEntries;
  if (Array.isArray(wheelRotations) && entries?.length) {
    for (const entry of entries) {
      const rot = wheelRotations[entry.wheelIndex];
      if (rot !== undefined) {
        entry.spinPivot.rotation.x = rot;
      }
    }
  } else {
    const spinDelta = (speed / Math.max(0.2, d.wheelRadius)) * dt;
    d.spinAngle += spinDelta;
    for (const w of d.spinPivots) {
      w.rotation.x = d.spinAngle;
    }
  }

  if (Array.isArray(wheelSuspensionOffsets) && entries?.length) {
    for (const entry of entries) {
      const offset = wheelSuspensionOffsets[entry.wheelIndex];
      if (offset !== undefined) {
        entry.knucklePivot.position.y = entry.restY + offset;
      }
    }
  }

  for (const pivot of d.steerPivots) {
    if (d.steerAxis === 'z') {
      pivot.rotation.z = steerAngle;
    } else {
      pivot.rotation.y = steerAngle;
    }
  }

  if (d.steeringWheels?.length) {
    for (const sw of d.steeringWheels) {
      sw.node.rotation.z = sw.baseZ - steerAngle * 2.1;
    }
  } else if (d.steeringWheel) {
    d.steeringWheel.rotation.z = d.baseSteeringZ - steerAngle * 2.1;
  }

  // Subtle dynamic aerodynamic pitch & roll on top of rigid-body suspension tilt
  const speedNorm = Math.min(1, Math.abs(speed) / 45);
  const targetRoll = -steerAngle * speedNorm * 0.045;
  const targetPitch = Math.max(-0.025, Math.min(0.025, -accel * 0.001));
  const alpha = Math.min(1, dt * 11);

  d.roll += (targetRoll - d.roll) * alpha;
  d.pitch += (targetPitch - d.pitch) * alpha;

  const bodyPivots = d.bodyPivots || (d.bodyPivot ? [d.bodyPivot] : []);
  for (const bp of bodyPivots) {
    bp.rotation.z = d.roll;
    bp.rotation.x = d.pitch;
  }

  for (const bmat of d.brakeLightMats) {
    bmat.emissiveIntensity = braking ? 4.2 : 0.75;
  }
}
