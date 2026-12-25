import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SPORTS_CARS, getCarSpec } from './carSpecs.js';
import { SHARED_GFX_UNIFORMS } from '../core/engine.js';
import {
  createBrakeRotorTextures,
  createCarPaintFlakeNormalMap,
  createHeadlightBeamTexture,
  createScratchDecalTexture,
  createTireSurfaceNormalMap,
} from '../tracks/pbrTextures.js';

const _templateCache = new Map();
const _dracoLoader = new DRACOLoader();
_dracoLoader.setDecoderPath('./draco/');

const _gltfLoader = new GLTFLoader();
_gltfLoader.setDRACOLoader(_dracoLoader);

let _contactShadowTex = null;
let _sharedRotorTextures = null;
let _sharedTireNormal = null;
let _sharedScratchTex = null;
let _sharedBeamTex = null;
let _sharedFlakeNormal = null;

function getSharedFlakeNormal() {
  if (!_sharedFlakeNormal) _sharedFlakeNormal = createCarPaintFlakeNormalMap(256);
  return _sharedFlakeNormal;
}

/**
 * Injects dual-scale metallic clearcoat flake micro-normals and sunlight sparkle
 * gated smoothly by SHARED_GFX_UNIFORMS.uFlakeStrength (zero runtime recompile).
 */
function applyClearcoatFlakeShader(mat) {
  if (!mat || !mat.isMeshPhysicalMaterial) return mat;
  const flakeNorm = getSharedFlakeNormal();
  if (flakeNorm) {
    mat.clearcoatNormalMap = flakeNorm;
    mat.clearcoatNormalScale = new THREE.Vector2(0.06, 0.06);
  }
  const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|apex-flake-v1`;
  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uFlakeStrength = SHARED_GFX_UNIFORMS.uFlakeStrength;
    shader.uniforms.uSunDir = SHARED_GFX_UNIFORMS.uSunDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFlakeWorldPos;\nvarying vec3 vFlakeWorldNorm;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFlakeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFlakeWorldNorm = normalize(mat3(modelMatrix) * objectNormal);'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFlakeStrength;
        uniform vec3 uSunDir;
        varying vec3 vFlakeWorldPos;
        varying vec3 vFlakeWorldNorm;
        vec3 _flakeHash33(vec3 p3) {
          p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yxz + 33.33);
          return fract((p3.xxy + p3.yxx) * p3.zyx);
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        if (uFlakeStrength > 0.01) {
          vec3 _cellA = floor(vFlakeWorldPos * 290.0);
          vec3 _rndA = _flakeHash33(_cellA) * 2.0 - 1.0;
          vec3 _fNorm = normalize(normalize(vFlakeWorldNorm) + _rndA * 0.28);
          vec3 _viewW = normalize(cameraPosition - vFlakeWorldPos);
          vec3 _halfV = normalize(normalize(uSunDir) + _viewW);
          float _sparkle = pow(max(0.0, dot(_fNorm, _halfV)), 42.0);
          float _glint = step(0.58, fract(_rndA.x * 13.7 + _rndA.y * 7.3)) * _sparkle;
          float _fres = 0.25 + 0.75 * pow(1.0 - max(0.0, dot(normalize(vFlakeWorldNorm), _viewW)), 2.0);
          reflectedLight.directSpecular += vec3(0.95, 0.96, 1.0) * (_glint * 0.78 * _fres * uFlakeStrength);
        }`
      );
  };
  return mat;
}

function getSharedRotorTextures() {
  if (!_sharedRotorTextures) _sharedRotorTextures = createBrakeRotorTextures(256);
  return _sharedRotorTextures;
}

function getSharedTireNormal() {
  if (!_sharedTireNormal) {
    _sharedTireNormal = createTireSurfaceNormalMap(128);
    if (_sharedTireNormal) _sharedTireNormal.anisotropy = 4;
  }
  return _sharedTireNormal;
}

function getSharedScratchTex() {
  if (!_sharedScratchTex) _sharedScratchTex = createScratchDecalTexture(128);
  return _sharedScratchTex;
}

function getSharedBeamTex() {
  if (!_sharedBeamTex) _sharedBeamTex = createHeadlightBeamTexture(128);
  return _sharedBeamTex;
}

function getContactShadowTexture() {
  if (_contactShadowTex || typeof document === 'undefined') return _contactShadowTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.16, size * 0.5, size * 0.5, size * 0.49);
  grad.addColorStop(0.0, 'rgba(2, 5, 10, 0.88)');
  grad.addColorStop(0.58, 'rgba(2, 5, 10, 0.56)');
  grad.addColorStop(1.0, 'rgba(2, 5, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  _contactShadowTex = new THREE.CanvasTexture(canvas);
  _contactShadowTex.colorSpace = THREE.SRGBColorSpace;
  return _contactShadowTex;
}

const _inFlightGlbs = new Map();
let _remainingPreloadPromise = null;

function loadGlbTemplate(url) {
  if (!url) return Promise.resolve(null);
  if (_templateCache.has(url)) return Promise.resolve(_templateCache.get(url));
  if (_inFlightGlbs.has(url)) return _inFlightGlbs.get(url);

  const p = _gltfLoader
    .loadAsync(url)
    .then((gltf) => {
      _templateCache.set(url, gltf.scene);
      return gltf.scene;
    })
    .finally(() => {
      _inFlightGlbs.delete(url);
    });
  _inFlightGlbs.set(url, p);
  return p;
}

export function isVehicleLoaded(carId, requireLod0 = true) {
  const spec = getCarSpec(carId);
  if (requireLod0) return _templateCache.has(spec.modelUrl);
  return Boolean(
    _templateCache.has(spec.modelUrl) ||
      (spec.lod1Url && _templateCache.has(spec.lod1Url)) ||
      (spec.lod2Url && _templateCache.has(spec.lod2Url))
  );
}

/**
 * Ensures one specific car (LOD0 and optionally LOD1/LOD2) is downloaded and decoded.
 */
export async function ensureVehicleLoaded(carId, { includeLods = false } = {}) {
  const spec = getCarSpec(carId);
  const urls = [spec.modelUrl];
  if (includeLods && typeof window !== 'undefined') {
    if (spec.lod1Url) urls.push(spec.lod1Url);
    if (spec.lod2Url) urls.push(spec.lod2Url);
  }
  await Promise.all(urls.filter(Boolean).map((u) => loadGlbTemplate(u)));
}

/**
 * Loads only the hero car's LOD0 plus opponent cars' lightweight LOD1/LOD2 assets up front,
 * slashing initial TTI network & Draco decode overhead by >75%.
 */
export async function preloadEssentialVehicleModels(heroCarId = SPORTS_CARS[0].id, onProgress) {
  const hero = getCarSpec(heroCarId);
  const urls = [hero.modelUrl];
  if (typeof window !== 'undefined') {
    for (const car of SPORTS_CARS) {
      if (car.id === hero.id) continue;
      if (car.lod2Url) urls.push(car.lod2Url);
      else urls.push(car.modelUrl);
    }
  }
  const uniqueUrls = [...new Set(urls.filter(Boolean))];
  let loaded = 0;
  await Promise.all(
    uniqueUrls.map(async (url) => {
      await loadGlbTemplate(url);
      loaded += 1;
      onProgress?.(loaded / uniqueUrls.length, url);
    })
  );
}

/**
 * Progressively streams remaining AI LOD1/LOD2 GLB levels (pausing during active races
 * so Draco WASM decodes never hitch gameplay frames).
 */
export async function preloadRemainingVehicleModels({ isPaused, includeHeroLod0 = false } = {}) {
  if (_remainingPreloadPromise) return _remainingPreloadPromise;
  const includeLods = typeof window !== 'undefined';
  const urls = [];
  for (const car of SPORTS_CARS) {
    if (includeHeroLod0) urls.push(car.modelUrl);
    if (includeLods) {
      if (car.lod1Url) urls.push(car.lod1Url);
      if (car.lod2Url) urls.push(car.lod2Url);
    }
  }
  const missing = [...new Set(urls.filter((u) => u && !_templateCache.has(u)))];
  _remainingPreloadPromise = (async () => {
    for (let i = 0; i < missing.length; i += 1) {
      while (isPaused?.()) {
        await new Promise((r) => setTimeout(r, 250));
      }
      await loadGlbTemplate(missing[i]).catch(() => null);
      await new Promise((r) => setTimeout(r, 45));
    }
  })();
  return _remainingPreloadPromise;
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
      await loadGlbTemplate(url);
      loaded += 1;
      onProgress?.(loaded / uniqueUrls.length, url);
    })
  );
}

function isPaintMaterialName(name = '') {
  const n = name.toLowerCase();
  return n.includes('bodypaint') || n.includes('paint 1') || n === 'paint1';
}

function isLiveryMaterialName(name = '') {
  return name.toLowerCase().includes('livery');
}

function isCarbonMaterialName(name = '') {
  return name.toLowerCase().includes('carbon');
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
  return name.toLowerCase().includes('lightlens');
}

function isGlassMaterialName(name = '') {
  const n = name.toLowerCase();
  return n.includes('glass') && !n.includes('lens');
}

function isBrakeDiscMaterialName(name = '') {
  return name.toLowerCase().includes('brakedisc');
}

function isBrakeCaliperMaterialName(name = '') {
  return name.toLowerCase().includes('brakecaliper');
}

function isRimMaterialName(name = '') {
  return name.toLowerCase() === 'rim' || name.toLowerCase().includes('wheelrim');
}

function isTireMaterialName(name = '') {
  return name.toLowerCase() === 'tire' || name.toLowerCase().includes('rubber');
}

const WHEEL_SLOT_CANDIDATES = [
  ['FrontLeft', 'WheelFrontL'],
  ['FrontRight', 'WheelFrontR'],
  ['RearLeft', 'WheelRearL'],
  ['RearRight', 'WheelRearR'],
];

/**
 * Adds ventilated slotted BrakeDisc + sculpted BrakeCaliper for models missing them (Ferrari 296 GT3).
 */
function ensureFallbackWheelBrakes(wheelIndex, spec, knucklePivot, spinPivot, discMat, caliperMat, isDetailLod) {
  let hasDisc = false;
  spinPivot.traverse((o) => {
    if (!o.isMesh) return;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    if (ms.some((m) => isBrakeDiscMaterialName(m?.name))) hasDisc = true;
  });

  const isLeft = wheelIndex % 2 === 0;
  const sideSign = isLeft ? 1 : -1;
  const rWheel = wheelIndex < 2 ? (spec.frontWheelRadius || spec.wheelRadius) : (spec.rearWheelRadius || spec.wheelRadius);
  const rotorR = Math.min(0.215, rWheel * 0.56);

  if (spec.missingRotorFallback) {
    // Replace flat oversized red ring plate inside Ferrari's BrakePad_* with crisp caliper block + true steel disc
    for (const child of [...knucklePivot.children]) {
      if (child === spinPivot) continue;
      if ((child.name || '').toLowerCase().includes('brakepad')) {
        child.visible = false;
      }
    }
    if (isDetailLod) {
      const calGeo = new THREE.BoxGeometry(0.056, 0.145, 0.088);
      const calMesh = new THREE.Mesh(calGeo, caliperMat);
      calMesh.position.set(sideSign * 0.022, 0.028, wheelIndex < 2 ? -rotorR * 0.72 : rotorR * 0.72);
      calMesh.rotation.x = wheelIndex < 2 ? -0.22 : 0.22;
      knucklePivot.add(calMesh);
    }
  }

  if (!hasDisc) {
    const discGeo = new THREE.CylinderGeometry(rotorR, rotorR, 0.024, isDetailLod ? 24 : 14);
    discGeo.rotateZ(Math.PI * 0.5);
    const discMesh = new THREE.Mesh(discGeo, discMat);
    discMesh.position.set(sideSign * 0.02, 0, 0);
    spinPivot.add(discMesh);
  }
}

/**
 * Wires independent steer knuckles (front wheels), spin hubs (tire + rotating rotor),
 * stationary calipers, clearcoat paint & livery, PBR carbon/rim/tire materials,
 * wing tilt pivot, exhaust pop flashes, reverse white indicators & reversible damage scuffs.
 */
function wireVehicleRig(spec, templateScene, { color, lodIndex = 0, allowShadows = true }) {
  const chassisAnchor = new THREE.Group();
  const bodyPivot = new THREE.Group();
  chassisAnchor.add(bodyPivot);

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
  const paintMats = [];
  const brakeLightMats = [];
  const headlightMats = [];
  const brakeDiscMats = [];
  const glassMats = [];
  const isDetailLod = lodIndex === 0;
  const hasPhysicalPaint = lodIndex <= 1;
  const castMainShadow = Boolean(allowShadows && lodIndex === 0);

  const rotorTextures = isDetailLod ? getSharedRotorTextures() : null;
  const tireNormal = isDetailLod ? getSharedTireNormal() : null;

  modelRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = castMainShadow;
    obj.receiveShadow = Boolean(lodIndex <= 1);

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats = mats.map((orig) => {
      if (!orig) return orig;
      if (sharedClonedMats.has(orig.uuid)) return sharedClonedMats.get(orig.uuid);

      const mName = orig.name || '';
      if (isPaintMaterialName(mName)) {
        const baseRough = spec.paintRoughness ?? 0.16;
        const baseCcRough = spec.paintClearcoatRoughness ?? 0.035;
        const cloned = hasPhysicalPaint
          ? new THREE.MeshPhysicalMaterial({
              color: paintColor.clone(),
              metalness: spec.paintMetalness ?? 0.34,
              roughness: baseRough,
              clearcoat: spec.paintClearcoat ?? 1.0,
              clearcoatRoughness: baseCcRough,
              ior: 1.5,
              envMapIntensity: 1.32,
            })
          : new THREE.MeshStandardMaterial({
              color: paintColor.clone(),
              metalness: spec.paintMetalness ?? 0.30,
              roughness: Math.max(0.18, baseRough * 1.1),
              envMapIntensity: 1.12,
            });
        cloned.name = mName;
        cloned.userData = { baseRoughness: baseRough, baseClearcoatRoughness: baseCcRough };
        applyClearcoatFlakeShader(cloned);
        primaryPaintMat = cloned;
        paintMats.push(cloned);
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isLiveryMaterialName(mName)) {
        const cloned = hasPhysicalPaint
          ? new THREE.MeshPhysicalMaterial({
              color: orig.color ? orig.color.clone() : new THREE.Color(0xffffff),
              metalness: Math.min(orig.metalness ?? 0.18, 0.28),
              roughness: Math.min(0.24, Math.max(0.16, orig.roughness ?? 0.18)),
              clearcoat: 0.96,
              clearcoatRoughness: 0.05,
              ior: 1.5,
              envMapIntensity: 1.2,
            })
          : orig.clone();
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isCarbonMaterialName(mName)) {
        if (orig.map) orig.map.anisotropy = 4;
        const cloned = hasPhysicalPaint
          ? new THREE.MeshPhysicalMaterial({
              color: orig.color ? orig.color.clone() : new THREE.Color(0xffffff),
              map: orig.map || null,
              metalness: 0.12,
              roughness: 0.30,
              clearcoat: 0.58,
              clearcoatRoughness: 0.18,
              envMapIntensity: 1.18,
            })
          : orig.clone();
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isRimMaterialName(mName)) {
        const cloned = new THREE.MeshStandardMaterial({
          color: new THREE.Color(spec.rimColor ?? 0x383f4a),
          metalness: spec.rimMetalness ?? 0.90,
          roughness: spec.rimRoughness ?? 0.22,
          envMapIntensity: 1.55,
        });
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isTireMaterialName(mName)) {
        const cloned = new THREE.MeshStandardMaterial({
          color: new THREE.Color(0x14161a),
          metalness: 0.04,
          roughness: 0.78,
          normalMap: tireNormal || null,
          normalScale: tireNormal ? new THREE.Vector2(0.45, 0.45) : new THREE.Vector2(1, 1),
          envMapIntensity: 0.85,
        });
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isBrakeDiscMaterialName(mName)) {
        const cloned = new THREE.MeshStandardMaterial({
          color: new THREE.Color(0x9aa2ad),
          metalness: 0.94,
          roughness: 0.24,
          emissive: new THREE.Color(0xff4a10),
          emissiveIntensity: 0.0,
          envMapIntensity: 1.55,
        });
        cloned.name = mName;
        brakeDiscMats.push(cloned);
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isBrakeCaliperMaterialName(mName)) {
        const cloned = new THREE.MeshStandardMaterial({
          color: new THREE.Color(spec.caliperColor ?? 0xdc2626),
          metalness: 0.54,
          roughness: 0.24,
          envMapIntensity: 1.35,
        });
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isBrakeLightMaterialName(mName)) {
        const cloned = orig.clone();
        cloned.color = new THREE.Color(0x4a0307);
        cloned.emissive = new THREE.Color(0xe60512);
        cloned.emissiveIntensity = 0.92;
        if ('roughness' in cloned) cloned.roughness = 0.14;
        if ('metalness' in cloned) cloned.metalness = 0.16;
        brakeLightMats.push(cloned);
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isHeadLightMaterialName(mName)) {
        const cloned = orig.clone();
        cloned.emissive = new THREE.Color(spec.headlightBeamColor || 0xf8fbff);
        cloned.emissiveIntensity = 2.6;
        headlightMats.push(cloned);
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isLightLensMaterialName(mName)) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        const cloned = hasPhysicalPaint
          ? new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(0xeef6ff),
              metalness: 0.02,
              roughness: 0.035,
              transparent: true,
              opacity: 0.14,
              clearcoat: 1.0,
              clearcoatRoughness: 0.03,
              ior: 1.5,
              envMapIntensity: 1.65,
              depthWrite: false,
              side: THREE.FrontSide,
            })
          : new THREE.MeshStandardMaterial({
              color: new THREE.Color(0xdbeafe),
              metalness: 0.08,
              roughness: 0.12,
              transparent: true,
              opacity: 0.22,
              depthWrite: false,
              side: THREE.FrontSide,
            });
        cloned.name = mName;
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (isGlassMaterialName(mName)) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        const cloned = hasPhysicalPaint
          ? new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(0x060f19),
              metalness: 0.06,
              roughness: 0.03,
              transparent: true,
              opacity: 0.54,
              clearcoat: 1.0,
              clearcoatRoughness: 0.025,
              ior: 1.52,
              envMapIntensity: 1.85,
              depthWrite: false,
              side: THREE.FrontSide,
            })
          : new THREE.MeshStandardMaterial({
              color: new THREE.Color(0x08121e),
              metalness: 0.12,
              roughness: 0.08,
              transparent: true,
              opacity: 0.58,
              envMapIntensity: 1.4,
              depthWrite: false,
              side: THREE.FrontSide,
            });
        cloned.name = mName;
        if (hasPhysicalPaint) glassMats.push(cloned);
        sharedClonedMats.set(orig.uuid, cloned);
        return cloned;
      }

      if (orig.isMeshStandardMaterial || orig.isMeshPhysicalMaterial) {
        orig.envMapIntensity = Math.min(Math.max(orig.envMapIntensity ?? 1.0, 1.05), 1.25);
      }
      return orig;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
  });

  // Fallback BrakeDisc & BrakeCaliper materials if car lacked native rotors (e.g. Ferrari 296 GT3)
  let fallbackDiscMat = null;
  if (!brakeDiscMats.length || spec.missingRotorFallback) {
    fallbackDiscMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffffff),
      map: rotorTextures?.map || null,
      normalMap: rotorTextures?.normalMap || null,
      metalness: 0.90,
      roughness: 0.28,
      emissive: new THREE.Color(0xff4a10),
      emissiveIntensity: 0.0,
      envMapIntensity: 1.5,
    });
    brakeDiscMats.push(fallbackDiscMat);
  }
  const fallbackCaliperMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(spec.caliperColor ?? 0xdc2626),
    metalness: 0.56,
    roughness: 0.24,
  });

  // Unsprung Wheels Container moves onto chassisAnchor so sprung body roll/pitch NEVER tilts tires into ground
  const wheelsRoot = modelRoot.getObjectByName('Wheels');
  const unsprungGroup = new THREE.Group();
  unsprungGroup.name = `${spec.id}_UnsprungWheels`;
  if (wheelsRoot) {
    unsprungGroup.add(wheelsRoot);
    chassisAnchor.add(unsprungGroup);
  }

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
      wheelNode = unsprungGroup.getObjectByName(candidate) || modelRoot.getObjectByName(candidate);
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
      if (cname.includes('brakepad') || cname.includes('caliper')) {
        knucklePivot.add(child);
      } else {
        spinPivot.add(child);
      }
    }
    wheelNode.parent.remove(wheelNode);

    ensureFallbackWheelBrakes(
      wheelIndex,
      spec,
      knucklePivot,
      spinPivot,
      fallbackDiscMat || brakeDiscMats[0],
      fallbackCaliperMat,
      isDetailLod
    );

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

  // Rear Wing AoA Pivot for functional setup adjustment on LOD0
  let wingPivot = null;
  if (isDetailLod) {
    const wingNode = modelRoot.getObjectByName('RearWing');
    if (wingNode && wingNode.parent) {
      const box = new THREE.Box3().setFromObject(wingNode);
      const center = new THREE.Vector3();
      box.getCenter(center);
      wingPivot = new THREE.Group();
      wingPivot.name = 'RearWing_AoAPivot';
      wingPivot.position.copy(center);
      wingNode.parent.add(wingPivot);
      wingNode.position.sub(center);
      wingPivot.add(wingNode);
    }
  }

  // Detail attachments (LOD0 only: Reverse white LEDs, Exhaust flames, Reversible Damage Scuffs)
  const reverseMats = [];
  const exhaustMeshes = [];
  const damageScuffs = [];
  let headlightBeamPool = null;

  if (isDetailLod) {
    const cz = spec.chassisCenterZ || 0;
    const hz = spec.chassisHalfExtents?.[2] || 2.34;
    const revMat = new THREE.MeshStandardMaterial({
      color: 0xd8e0eb,
      emissive: 0xffffff,
      emissiveIntensity: 0.0,
      roughness: 0.15,
    });
    reverseMats.push(revMat);
    const revGeo = new THREE.BoxGeometry(0.11, 0.036, 0.024);
    for (const sx of [-0.14, 0.14]) {
      const rLed = new THREE.Mesh(revGeo, revMat);
      rLed.position.set(sx, 0.56, cz - hz + 0.12);
      bodyPivot.add(rLed);
    }

    // Multi-layer GT3 Exhaust Afterfire Emitters anchored at each tailpipe/sidepipe
    attachExhaustEmitters(spec, bodyPivot, exhaustMeshes);

    // Reversible clearcoat scrape patches (hidden when undamaged)
    const scratchTex = getSharedScratchTex();
    if (scratchTex) {
      const scuffMat = new THREE.MeshBasicMaterial({
        map: scratchTex,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const hx = spec.chassisHalfExtents?.[0] || 1.0;
      const scuffSpecs = [
        { x: hx * 0.98, y: 0.58, z: cz + hz * 0.45, ry: Math.PI * 0.5, w: 0.9, h: 0.34 },
        { x: -hx * 0.98, y: 0.58, z: cz + hz * 0.45, ry: -Math.PI * 0.5, w: 0.9, h: 0.34 },
        { x: 0, y: 0.46, z: cz + hz * 0.98, ry: 0, w: 1.1, h: 0.28 },
      ];
      for (const sc of scuffSpecs) {
        const sMesh = new THREE.Mesh(new THREE.PlaneGeometry(sc.w, sc.h), scuffMat);
        sMesh.position.set(sc.x, sc.y, sc.z);
        sMesh.rotation.y = sc.ry;
        sMesh.visible = false;
        bodyPivot.add(sMesh);
        damageScuffs.push({ mesh: sMesh, mat: scuffMat });
      }
    }

    const beamTex = getSharedBeamTex();
    if (beamTex) {
      const beamMat = new THREE.MeshBasicMaterial({
        map: beamTex,
        color: new THREE.Color(spec.headlightBeamColor || 0xf4f9ff),
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const beamGeo = new THREE.PlaneGeometry(2.8, 7.5);
      beamGeo.rotateX(-Math.PI * 0.5);
      headlightBeamPool = new THREE.Mesh(beamGeo, beamMat);
      headlightBeamPool.position.set(0, 0.04, cz + hz + 3.4);
      headlightBeamPool.visible = false;
      chassisAnchor.add(headlightBeamPool);
    }
  }

  const mergeExclusions = [...steerPivots, ...spinPivots, ...exhaustMeshes, ...damageScuffs.map((d) => d.mesh)];
  if (steeringWheel) mergeExclusions.push(steeringWheel);
  if (wingPivot) mergeExclusions.push(wingPivot);
  if (headlightBeamPool) mergeExclusions.push(headlightBeamPool);
  mergeStaticBodyMeshes(bodyPivot, mergeExclusions);

  return {
    chassisAnchor,
    bodyPivot,
    modelRoot,
    steerAxis,
    steerPivots,
    spinPivots,
    spinEntries,
    wheelRestPositions,
    steeringWheel,
    baseSteeringZ,
    wingPivot,
    primaryPaintMat,
    paintMats,
    glassMats,
    brakeLightMats,
    headlightMats,
    brakeDiscMats,
    reverseMats,
    exhaustMeshes,
    damageScuffs,
    headlightBeamPool,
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

function mergeStaticBodyMeshes(bodyPivot, dynamicPivots) {
  const excluded = new Set(dynamicPivots || []);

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
      relMat.multiplyMatrices(invBody, m.matrixWorld);
      if (relMat.determinant() <= 1e-8 || Boolean(m.geometry.index) !== Boolean(sample.geometry.index)) {
        compatible = false;
        break;
      }
      const cg = m.geometry.clone();
      cg.applyMatrix4(relMat);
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

const EXHAUST_VERT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uSeed;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = position;
  float t = clamp(uv.y, 0.0, 1.0);
  // Keep nozzle base locked to exhaust mouth; progressively taper and whip downstream
  float taper = mix(1.0, 0.30, pow(t, 0.72));
  pos.xy *= taper;
  float whipPow = pow(t, 1.25);
  float w1 = sin(t * 9.5 - uTime * 34.0 + uSeed);
  float w2 = cos(t * 15.0 - uTime * 47.0 + uSeed * 1.7);
  pos.x += (w1 * 0.026 + w2 * 0.014) * whipPow;
  pos.y += (w2 * 0.022 - w1 * 0.013) * whipPow;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const EXHAUST_FRAG_SHADER = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uSeed;
varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
  return 0.62 * vnoise(p) + 0.38 * vnoise(p * 2.13 + vec2(4.7, 1.9));
}

void main() {
  float t = clamp(vUv.y, 0.0, 1.0);
  float rad = clamp(abs(vUv.x - 0.5) * 2.0, 0.0, 1.0);

  float n1 = fbm2(vec2(vUv.x * 3.8 + uSeed, t * 3.6 - uTime * 22.0));
  float n2 = fbm2(vec2(vUv.x * 6.4 - uSeed * 0.7, t * 6.0 - uTime * 34.0));
  float turb = n1 * 0.64 + n2 * 0.36;

  float entryFade = smoothstep(0.0, 0.08, t);
  float lenMask = 1.0 - smoothstep(0.30, 0.98, t + (turb - 0.5) * 0.44);
  float widthEnv = mix(0.90, 0.28, pow(t, 0.75)) + (turb - 0.48) * 0.26;
  float radialMask = 1.0 - smoothstep(0.08, max(0.18, widthEnv), rad + (n2 - 0.5) * 0.16);
  float bodyAlpha = entryFade * lenMask * radialMask;

  // Subtle blue hydrocarbon tint right near nozzle outlet
  float blueZone = smoothstep(0.25, 0.02, t) * entryFade * (1.0 - rad * 0.45);
  vec3 colBlue = vec3(0.24, 0.54, 1.0);

  // Bright yellow-white incandescent inner core + fiery orange outer flame
  float coreMask = smoothstep(0.58, 0.05, rad + t * 0.42 + (0.5 - n1) * 0.20) * smoothstep(0.75, 0.05, t);
  vec3 colOuter = mix(vec3(1.0, 0.40, 0.04), vec3(0.86, 0.16, 0.01), smoothstep(0.20, 0.90, t));
  vec3 col = mix(colOuter, vec3(1.0, 0.84, 0.26), smoothstep(0.14, 0.62, coreMask));
  col = mix(col, vec3(1.0, 0.97, 0.84), smoothstep(0.52, 0.90, coreMask));
  col = mix(col, colBlue, blueZone * 0.46);

  float alpha = clamp(bodyAlpha * (0.68 + 0.44 * turb) * uIntensity, 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const NOZZLE_HALO_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const NOZZLE_HALO_FRAG = /* glsl */ `
uniform float uIntensity;
varying vec2 vUv;
void main() {
  float d = length(vUv - vec2(0.5)) * 2.0;
  float glow = exp(-d * d * 4.5) * (1.0 - smoothstep(0.65, 1.0, d));
  vec3 col = mix(vec3(0.32, 0.58, 1.0), vec3(1.0, 0.88, 0.55), exp(-d * d * 6.0));
  float a = clamp(glow * 0.55 * uIntensity, 0.0, 1.0);
  gl_FragColor = vec4(col * a, a);
}
`;

/**
 * Attaches shader-driven volumetric racing afterfire emitters directly at each
 * vehicle-specific outlet defined in `spec.exhaustOutlets`.
 */
function attachExhaustEmitters(spec, bodyPivot, exhaustMeshes) {
  if (!Array.isArray(spec.exhaustOutlets) || spec.exhaustOutlets.length === 0) return;

  // Contoured segmented ribbon geometry locked cleanly at pipe nozzle (z = 0 -> +0.58)
  const plumeGeo = new THREE.PlaneGeometry(0.24, 0.58, 4, 10);
  plumeGeo.rotateX(Math.PI * 0.5);
  plumeGeo.translate(0, 0, 0.29);

  const haloGeo = new THREE.PlaneGeometry(0.18, 0.18);

  spec.exhaustOutlets.forEach((out, idx) => {
    const exGrp = new THREE.Group();
    exGrp.name = `exhaust_flame_${idx}`;
    exGrp.position.set(out.x, out.y, out.z);
    exGrp.lookAt(
      out.x + (out.dirX || 0),
      out.y + (out.dirY || 0),
      out.z + (out.dirZ ?? -1)
    );

    const seed = idx * 7.31 + (spec.id?.length || 5) * 1.13;
    const shaderMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uSeed: { value: seed },
      },
      vertexShader: EXHAUST_VERT_SHADER,
      fragmentShader: EXHAUST_FRAG_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const haloMat = new THREE.ShaderMaterial({
      uniforms: {
        uIntensity: { value: 0 },
      },
      vertexShader: NOZZLE_HALO_VERT,
      fragmentShader: NOZZLE_HALO_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const plumeGrp = new THREE.Group();
    for (let k = 0; k < 4; k++) {
      const fin = new THREE.Mesh(plumeGeo, shaderMat);
      fin.rotation.z = (k * Math.PI) / 4;
      plumeGrp.add(fin);
    }

    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.position.z = 0.025;

    exGrp.add(plumeGrp, haloMesh);
    const baseScale = out.scale ?? 0.78;
    exGrp.userData = {
      plumeGrp,
      haloMesh,
      shaderMat,
      haloMat,
      baseScale,
      phaseOffset: idx * 2.37,
    };
    exGrp.visible = false;
    bodyPivot.add(exGrp);
    exhaustMeshes.push(exGrp);
  });
}

/**
 * Configures a complete vehicle instance (optionally backed by THREE.LOD for AI & remote cars)
 * with contact shadow and decoupled sprung-body / wheel / lighting / damage animation controls.
 */
function configureCarInstance(spec, templates, { color, allowShadows = true, lodDistances = null }) {
  const carRoot = new THREE.Group();
  carRoot.name = `Car_${spec.id}`;

  const rigs = [];
  if (templates.length > 1) {
    const lod = new THREE.LOD();
    const distances = Array.isArray(lodDistances) && lodDistances.length ? lodDistances : [0, 12, 28];
    templates.forEach((tpl, idx) => {
      const rig = wireVehicleRig(spec, tpl, { color, lodIndex: idx, allowShadows });
      lod.addLevel(rig.chassisAnchor, distances[idx] ?? idx * 18);
      rigs.push(rig);
    });
    carRoot.add(lod);
  } else {
    const rig = wireVehicleRig(spec, templates[0], { color, lodIndex: 0, allowShadows });
    carRoot.add(rig.chassisAnchor);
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
  const wingPivots = rigs.map((r) => r.wingPivot).filter(Boolean);
  const paintMats = rigs.flatMap((r) => r.paintMats);
  const brakeLightMats = rigs.flatMap((r) => r.brakeLightMats);
  const headlightMats = rigs.flatMap((r) => r.headlightMats);
  const brakeDiscMats = rigs.flatMap((r) => r.brakeDiscMats);
  const glassMats = rigs.flatMap((r) => r.glassMats || []);
  const reverseMats = rigs.flatMap((r) => r.reverseMats);
  const exhaustMeshes = rigs.flatMap((r) => r.exhaustMeshes);
  const damageScuffs = rigs.flatMap((r) => r.damageScuffs);
  const headlightBeamPool = rigs[0].headlightBeamPool;

  const shadowTex = getContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    color: 0xffffff,
  });
  const shadowGeo = new THREE.PlaneGeometry(spec.width * 1.18, spec.length * 1.14);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.set(0, 0.025, spec.chassisCenterZ || 0);
  contactShadow.renderOrder = 1;
  carRoot.add(contactShadow);

  const sharedTemplateGeos = new Set();
  const sharedTemplateMats = new Set();
  for (const tpl of templates) {
    tpl?.traverse?.((obj) => {
      if (obj.isMesh) {
        if (obj.geometry) sharedTemplateGeos.add(obj.geometry);
        const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of ms) {
          if (m) sharedTemplateMats.add(m);
        }
      }
    });
  }

  carRoot.userData = {
    spec,
    _sharedTemplateGeos: sharedTemplateGeos,
    _sharedTemplateMats: sharedTemplateMats,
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
    wingPivots,
    paintMat: paintMats[0] || null,
    paintMats,
    glassMats,
    reflectionMats: [...paintMats, ...glassMats],
    brakeLightMats,
    headlightMat: headlightMats[0] || null,
    headlightMats,
    brakeDiscMats,
    reverseMats,
    exhaustMeshes,
    damageScuffs,
    headlightBeamPool,
    roll: 0,
    pitch: 0,
    spinAngle: 0,
    flickerClock: 0,
    nitroLevel: 0,
    _cockpitGlassMode: false,
    setCockpitGlassMode(enabled) {
      const next = Boolean(enabled);
      if (this._cockpitGlassMode === next) return;
      this._cockpitGlassMode = next;
      for (const mat of glassMats) {
        mat.opacity = next ? 0.06 : 0.34;
        if ('envMapIntensity' in mat) mat.envMapIntensity = next ? 0.18 : 1.75;
      }
    },
    setPaintColor(hexColor) {
      for (const mat of paintMats) {
        mat.color.setHex(hexColor);
      }
    },
    applySetupVisual(setup) {
      if (!setup) return;
      const heightOff = (setup.rideHeight || 0) * 0.012;
      for (const bp of bodyPivots) {
        bp.position.y = heightOff;
      }
      const wingRad = (setup.downforce || 0) * 0.035;
      for (const wp of wingPivots) {
        wp.rotation.x = wingRad;
      }
    },
  };

  return carRoot;
}

/**
 * Disposes per-instance cloned materials and procedural/merged geometries without
 * touching cached GLB template geometries or shared singleton textures.
 */
export function disposeCarInstance(carRoot) {
  if (!carRoot) return;
  const sharedGeos = carRoot.userData?._sharedTemplateGeos || null;
  const sharedMats = carRoot.userData?._sharedTemplateMats || null;
  const disposedGeos = new Set();
  const disposedMats = new Set();

  carRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.geometry && (!sharedGeos || !sharedGeos.has(obj.geometry)) && !disposedGeos.has(obj.geometry)) {
      disposedGeos.add(obj.geometry);
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && (!sharedMats || !sharedMats.has(m)) && !disposedMats.has(m)) {
          disposedMats.add(m);
          m.dispose();
        }
      }
    }
  });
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
  body.position.set(0, 0.56, spec.chassisCenterZ || 0);
  bodyPivot.add(body);
  const exhaustMeshes = [];
  attachExhaustEmitters(spec, bodyPivot, exhaustMeshes);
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
    wingPivots: [],
    paintMat,
    paintMats: [paintMat],
    brakeLightMats: [],
    headlightMat: null,
    headlightMats: [],
    brakeDiscMats: [],
    reverseMats: [],
    exhaustMeshes,
    damageScuffs: [],
    headlightBeamPool: null,
    roll: 0,
    pitch: 0,
    spinAngle: 0,
    flickerClock: 0,
    nitroLevel: 0,
    setPaintColor(hexColor) {
      paintMat.color.setHex(hexColor);
    },
    setCockpitGlassMode() {},
    applySetupVisual() {},
  };
  return car;
}

/**
 * Instantiates a realistic sports car from cached binary GLB templates.
 */
export function createSportsCar(carId, options = {}) {
  const spec = getCarSpec(carId);
  const lod0 = _templateCache.get(spec.modelUrl) || null;
  const lod1 = spec.lod1Url ? _templateCache.get(spec.lod1Url) || null : null;
  const lod2 = spec.lod2Url ? _templateCache.get(spec.lod2Url) || null : null;
  if (!lod0 && !lod1 && !lod2) {
    return buildFallbackGroup(spec, options.color);
  }
  let templates;
  let customDistances = options.lodDistances || null;
  if (options.useLod) {
    const pairs = [
      lod0 && (!customDistances || customDistances[1] > 0) ? [lod0, customDistances?.[0] ?? 0] : null,
      lod1 ? [lod1, customDistances?.[1] ?? 10] : null,
      lod2 ? [lod2, customDistances?.[2] ?? 24] : null,
    ].filter(Boolean);
    templates = pairs.map((p) => p[0]);
    if (pairs.length > 1) {
      // Ensure first LOD level activates at 0m even when streaming LOD0 asynchronously
      customDistances = pairs.map((p, idx) => (idx === 0 ? 0 : p[1]));
    }
  } else {
    templates = [lod0 || lod1 || lod2];
  }
  const inst = configureCarInstance(spec, templates, {
    ...options,
    lodDistances: customDistances,
    allowShadows: options.allowShadows ?? !options.useLod,
  });
  if (options.setup) {
    inst.userData?.applySetupVisual?.(options.setup);
  }
  return inst;
}

/**
 * Updates wheel spin, front steering knuckles, suspension vertical travel, decoupled sprung body
 * roll/pitch, steering wheel rotation, brake rotor glow, reverse/brake/headlights, exhaust flash & damage scuffs.
 */
export function updateCarVisual(
  car,
  {
    dt = 0.016,
    speed = 0,
    steerAngle = 0,
    accel = 0,
    latAccel = 0,
    braking = false,
    reversing = false,
    headlightsOn = true,
    sunsetMode = false,
    brakeTemp = 0,
    boosting = false,
    damage = 0,
    wheelRotations = null,
    wheelSuspensionOffsets = null,
  }
) {
  const d = car.userData;
  if (!d) return;
  d.flickerClock = (d.flickerClock || 0) + dt;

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
      sw.node.rotation.z = sw.baseZ - steerAngle * 2.15;
    }
  } else if (d.steeringWheel) {
    d.steeringWheel.rotation.z = d.baseSteeringZ - steerAngle * 2.15;
  }

  // Sprung chassis weight-transfer pitch & corner roll (wheels stay flat on road underneath)
  const speedNorm = Math.min(1, Math.abs(speed) / 45);
  const latFactor = latAccel !== 0 ? Math.max(-0.042, Math.min(0.042, latAccel * 0.0021)) : -steerAngle * speedNorm * 0.04;
  const targetRoll = latFactor;
  const targetPitch = Math.max(-0.024, Math.min(0.024, -accel * 0.0012));
  const alpha = Math.min(1, dt * 11.5);

  d.roll += (targetRoll - d.roll) * alpha;
  d.pitch += (targetPitch - d.pitch) * alpha;

  const bodyPivots = d.bodyPivots || (d.bodyPivot ? [d.bodyPivot] : []);
  for (const bp of bodyPivots) {
    bp.rotation.z = d.roll;
    bp.rotation.x = d.pitch;
  }

  // Reversible damage feedback: damaged light flicker, clearcoat surface wear, & scuff patches
  const dmg = Math.max(0, Math.min(1, damage));
  const flickerDim = dmg > 0.45 && Math.sin(d.flickerClock * 23) * Math.cos(d.flickerClock * 7) > 0.52 ? 0.35 : 1.0;

  for (const bmat of d.brakeLightMats) {
    bmat.emissiveIntensity = (braking ? 2.15 : headlightsOn ? 0.68 : 0.20) * flickerDim;
  }
  for (const hmat of d.headlightMats || []) {
    hmat.emissiveIntensity = (headlightsOn ? 2.8 : 0.14) * flickerDim;
  }
  if (d.headlightBeamPool) {
    const showPool = Boolean(headlightsOn && dmg < 0.85);
    d.headlightBeamPool.visible = showPool;
    if (showPool) {
      d.headlightBeamPool.material.opacity = (sunsetMode ? 0.38 : 0.14) * flickerDim;
    }
  }
  for (const rmat of d.reverseMats || []) {
    rmat.emissiveIntensity = reversing ? 3.8 : 0.0;
  }

  // Hot glowing rotors under repeated heavy braking
  const heatGlow = brakeTemp > 0.35 ? Math.pow((brakeTemp - 0.35) / 0.65, 1.55) * 2.2 : 0.0;
  for (const dmat of d.brakeDiscMats || []) {
    dmat.emissiveIntensity = heatGlow;
  }

  // Nitro exhaust afterfire: strictly synchronized with active boost, immediate shutoff
  if (boosting) {
    d.nitroLevel = Math.min(1, Math.max(0.72, (d.nitroLevel || 0) + dt * 26));
  } else {
    d.nitroLevel = 0;
  }

  const nitroLevel = d.nitroLevel;
  const showFlame = Boolean(boosting);

  if (d.exhaustMeshes?.length) {
    const speedStretch = 1 + Math.min(0.32, Math.abs(speed) * 0.005);
    const t = d.flickerClock;
    for (const ex of d.exhaustMeshes) {
      ex.visible = showFlame;
      if (!showFlame) continue;

      const ud = ex.userData;
      const ph = ud?.phaseOffset || 0;
      const baseScale = ud?.baseScale ?? 0.78;
      // Irregular multi-harmonic flicker & natural flame length pulsing
      const waveA = Math.sin(t * 89 + ph);
      const waveB = Math.sin(t * 151 + ph * 1.7);
      const waveC = Math.sin(t * 239 + ph * 0.6);
      const irregular = 0.86 + waveA * 0.13 + waveB * 0.09 + waveC * 0.06;

      const radScale = baseScale * (0.90 + nitroLevel * 0.14) * (0.93 + waveB * 0.08);
      const lenScale = baseScale * (0.92 + nitroLevel * 0.28) * speedStretch * irregular;
      ex.scale.set(radScale, radScale, lenScale);

      if (ud?.plumeGrp) {
        ud.plumeGrp.rotation.z = t * 9.5 + ph + waveA * 0.28;
      }
      if (ud?.shaderMat?.uniforms) {
        ud.shaderMat.uniforms.uTime.value = t;
        ud.shaderMat.uniforms.uIntensity.value = Math.max(0.65, nitroLevel * (0.88 + waveA * 0.16 + waveC * 0.08));
      }
      if (ud?.haloMat?.uniforms) {
        ud.haloMat.uniforms.uIntensity.value = Math.max(0.55, nitroLevel * (0.82 + waveB * 0.18));
      }
    }
  }

  // Reversible cosmetic clearcoat dulling & scuff decal overlays
  for (const pmat of d.paintMats || []) {
    const baseR = pmat.userData?.baseRoughness ?? (d.spec.paintRoughness || 0.14);
    const baseCcR = pmat.userData?.baseClearcoatRoughness ?? 0.035;
    const nextR = baseR + dmg * 0.24;
    if (Math.abs(pmat.roughness - nextR) > 0.008) {
      pmat.roughness = nextR;
      if ('clearcoatRoughness' in pmat) {
        pmat.clearcoatRoughness = baseCcR + dmg * 0.26;
      }
    }
  }
  if (d.damageScuffs?.length) {
    const showScuff = dmg >= 0.18;
    const scuffOp = showScuff ? Math.min(0.78, (dmg - 0.16) * 0.92) : 0;
    for (const sc of d.damageScuffs) {
      sc.mesh.visible = showScuff;
      sc.mat.opacity = scuffOp;
    }
  }
}
