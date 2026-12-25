import * as THREE from 'three';
import { SHARED_GFX_UNIFORMS } from '../core/engine.js';

const MAX_PUFFS = 136;
const _tmpQuat = new THREE.Quaternion();
const _tmpMat = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpScale = new THREE.Vector3();
const _tmpCol = new THREE.Color();
const _rearOffset = new THREE.Vector3();
const _exhaustDir = new THREE.Vector3();

function createSmokeTexture() {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.04, size * 0.5, size * 0.5, size * 0.48);
  grad.addColorStop(0.0, 'rgba(244, 247, 252, 0.55)');
  grad.addColorStop(0.42, 'rgba(226, 232, 240, 0.28)');
  grad.addColorStop(1.0, 'rgba(226, 232, 240, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Lightweight zero-allocation instanced tire smoke & gravel dust emitter
 * shared across all active vehicles in a single WebGL draw call.
 */
export function createTireSmokeSystem(scene) {
  const tex = createSmokeTexture();
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 0.78,
    color: 0xffffff,
  });
  mat.customProgramCacheKey = () => 'apex-volumetric-smoke-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED_GFX_UNIFORMS.uTime;
    shader.uniforms.uSunDir = SHARED_GFX_UNIFORMS.uSunDir;
    shader.uniforms.uSmokeDetail = SHARED_GFX_UNIFORMS.uSmokeDetail;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSmokeUv;\nvarying vec3 vSmokeWorldPos;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSmokeUv = uv;
        vec4 _swp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          _swp = instanceMatrix * _swp;
        #endif
        vSmokeWorldPos = (modelMatrix * _swp).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uSmokeDetail;
        varying vec2 vSmokeUv;
        varying vec3 vSmokeWorldPos;
        float _sHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float _sNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(_sHash(i), _sHash(i + vec2(1.0, 0.0)), f.x),
            mix(_sHash(i + vec2(0.0, 1.0)), _sHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        if (uSmokeDetail > 0.05) {
          vec2 _cUv = vSmokeUv - 0.5;
          float _rad = length(_cUv);
          float _seed = floor(vSmokeWorldPos.x * 0.5) + floor(vSmokeWorldPos.z * 0.5) * 3.1;
          vec2 _flow = _cUv * 4.2 + vec2(uTime * 0.45 + _seed, -uTime * 0.65);
          float _fbm = _sNoise(_flow) * 0.6 + _sNoise(_flow * 2.1 + 4.3) * 0.4;
          float _wisp = mix(1.0, smoothstep(0.24, 0.88, _fbm + (0.5 - _rad) * 0.55), clamp(uSmokeDetail * 0.65, 0.0, 0.75));
          // Self-shadowed volumetric lobe shading along sunlight elevation
          float _sunShade = 0.76 + 0.34 * clamp(_cUv.y * 1.8 + _fbm * 0.45 * clamp(uSunDir.y + 0.4, 0.2, 1.2), -0.4, 1.0);
          diffuseColor.rgb *= mix(1.0, _sunShade, min(1.0, uSmokeDetail));
          diffuseColor.a *= _wisp;
        }`
      );
  };

  const mesh = new THREE.InstancedMesh(geo, mat, MAX_PUFFS);
  _tmpMat.makeScale(0, 0, 0);
  _tmpCol.setRGB(0.88, 0.90, 0.93);
  for (let i = 0; i < MAX_PUFFS; i += 1) {
    mesh.setMatrixAt(i, _tmpMat);
    mesh.setColorAt(i, _tmpCol);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  // Keep 1 zero-scale instance visible at startup so WebGLRenderer.compile() warms USE_INSTANCING_COLOR upfront.
  mesh.count = 1;
  mesh.visible = true;
  scene.add(mesh);

  const puffs = Array.from({ length: MAX_PUFFS }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 0.7,
    size0: 0.65,
    size1: 2.3,
    kind: 'smoke', // 'smoke' | 'dust' | 'spark'
  }));
  let cursor = 0;
  let spawnCooldown = 0;
  let hasActive = false;

  function spawnAt(x, y, z, vx, vy, vz, kind = 'smoke') {
    const p = puffs[cursor];
    cursor = (cursor + 1) % MAX_PUFFS;
    p.active = true;
    hasActive = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.kind = kind;
    if (kind === 'nitro_spark') {
      p.life = 0.12 + Math.random() * 0.10;
      p.size0 = 0.095;
      p.size1 = 0.015;
    } else if (kind === 'spark') {
      p.life = 0.24 + Math.random() * 0.14;
      p.size0 = 0.24;
      p.size1 = 0.07;
    } else if (kind === 'damage') {
      p.life = 0.72 + Math.random() * 0.26;
      p.size0 = 0.32;
      p.size1 = 1.45;
    } else if (kind === 'dust') {
      p.life = 0.52 + Math.random() * 0.22;
      p.size0 = 0.55;
      p.size1 = 1.9;
    } else {
      p.life = 0.65 + Math.random() * 0.28;
      p.size0 = 0.72;
      p.size1 = 2.65;
    }
  }

  return {
    emitFromRacers(racers, dt) {
      spawnCooldown -= dt;
      if (spawnCooldown > 0) return;
      spawnCooldown = 0.032;

      for (let i = 0; i < racers.length; i += 1) {
        const r = racers[i];
        const v = r.vehicle;
        if (!v) continue;

        const q = r.mesh.quaternion;
        const vel = v.worldVel || { x: 0, y: 0, z: 0 };

        // Emit subtle engine bay steam/smoke when vehicle suffers heavy chassis damage
        const dmg = v.damage || 0;
        if (dmg > 0.60 && Math.random() < (dmg - 0.50) * 1.4) {
          _rearOffset.set((Math.random() - 0.5) * 0.35, 0.86, (v.spec.chassisCenterZ || 0) + 0.9).applyQuaternion(q);
          spawnAt(
            r.mesh.position.x + _rearOffset.x,
            r.mesh.position.y + _rearOffset.y,
            r.mesh.position.z + _rearOffset.z,
            vel.x * 0.22 + (Math.random() - 0.5) * 0.45,
            1.15 + Math.random() * 0.7,
            vel.z * 0.22 + (Math.random() - 0.5) * 0.45,
            'damage'
          );
        }

        // Emit small occasional glowing sparks along active Nitro exhaust outlets
        if (v.boosting && Array.isArray(v.spec?.exhaustOutlets) && (r.isPlayer || Math.random() < 0.45)) {
          for (let oi = 0; oi < v.spec.exhaustOutlets.length; oi += 1) {
            if (Math.random() > 0.26) continue;
            const out = v.spec.exhaustOutlets[oi];
            _rearOffset.set(out.x, out.y, out.z).applyQuaternion(q);
            _exhaustDir.set(out.dirX || 0, out.dirY || 0, out.dirZ ?? -1).normalize().applyQuaternion(q);
            const sparkSpd = 9.5 + Math.random() * 7.5;
            spawnAt(
              r.mesh.position.x + _rearOffset.x + _exhaustDir.x * 0.14,
              r.mesh.position.y + _rearOffset.y + _exhaustDir.y * 0.14,
              r.mesh.position.z + _rearOffset.z + _exhaustDir.z * 0.14,
              vel.x * 0.45 + _exhaustDir.x * sparkSpd + (Math.random() - 0.5) * 1.4,
              vel.y * 0.45 + _exhaustDir.y * sparkSpd + (Math.random() - 0.35) * 1.1,
              vel.z * 0.45 + _exhaustDir.z * sparkSpd + (Math.random() - 0.5) * 1.4,
              'nitro_spark'
            );
          }
        }

        if (v.actualSpeedMs < 5.5) continue;
        const isGravel = v.surfaceType === 'gravel' || v.surfaceType === 'grass';
        const isSlipping = v.drifting || v.wheelSlip > 0.74 || (v.surfaceType === 'gravel' && v.actualSpeedMs > 7);
        if (!isSlipping) continue;

        const halfTrack = (v.spec.rearTrackHalfWidth || v.spec.trackHalfWidth || 0.84) * 0.95;
        const rearZ = -((v.spec.wheelBase || 2.68) * 0.48);

        for (const side of [-1, 1]) {
          if (!r.isPlayer && Math.random() > 0.55) continue;
          _rearOffset.set(side * halfTrack, 0.22, rearZ).applyQuaternion(q);
          spawnAt(
            r.mesh.position.x + _rearOffset.x + (Math.random() - 0.5) * 0.16,
            r.mesh.position.y + _rearOffset.y,
            r.mesh.position.z + _rearOffset.z + (Math.random() - 0.5) * 0.16,
            vel.x * 0.14 + (Math.random() - 0.5) * 0.8,
            0.7 + Math.random() * 0.65,
            vel.z * 0.14 + (Math.random() - 0.5) * 0.8,
            isGravel ? 'dust' : 'smoke'
          );
        }
      }
    },

    emitImpactBurst(x, y, z, strength = 8) {
      const count = Math.min(8, Math.max(3, Math.round(strength * 0.35)));
      for (let i = 0; i < count; i += 1) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 3.5 + Math.random() * 6.5;
        spawnAt(
          x + (Math.random() - 0.5) * 0.35,
          y + Math.random() * 0.25,
          z + (Math.random() - 0.5) * 0.35,
          Math.cos(ang) * spd,
          1.4 + Math.random() * 3.0,
          Math.sin(ang) * spd,
          'spark'
        );
      }
    },

    update(dt, camera) {
      if (!hasActive && mesh.count === 0) return;
      _tmpQuat.copy(camera.quaternion);
      let activeIdx = 0;
      for (let i = 0; i < MAX_PUFFS; i += 1) {
        const p = puffs[i];
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vy += (p.kind === 'spark' || p.kind === 'nitro_spark' ? -7.5 : 0) * dt;
        p.vy *= 1 - Math.min(1, dt * 1.4);

        const t = p.age / p.life;
        const fade = Math.sin((1 - t) * Math.PI * 0.5);
        const s = p.kind === 'nitro_spark'
          ? p.size0 + (p.size1 - p.size0) * t
          : (p.size0 + (p.size1 - p.size0) * Math.sqrt(t)) * (0.4 + 0.6 * fade);

        _tmpPos.set(p.x, p.y, p.z);
        _tmpScale.set(s, s, s);
        _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
        mesh.setMatrixAt(activeIdx, _tmpMat);
        if (p.kind === 'nitro_spark') {
          _tmpCol.setRGB(1.0, 0.72 + (1 - t) * 0.24, 0.22 + (1 - t) * 0.25);
        } else if (p.kind === 'spark') {
          _tmpCol.setRGB(1.0 * fade, 0.72 * fade, 0.22 * fade);
        } else if (p.kind === 'damage') {
          _tmpCol.setRGB(0.32 * fade, 0.34 * fade, 0.38 * fade);
        } else if (p.kind === 'dust') {
          _tmpCol.setRGB(0.84 * fade, 0.74 * fade, 0.54 * fade);
        } else {
          _tmpCol.setRGB(0.88 * fade, 0.90 * fade, 0.93 * fade);
        }
        mesh.setColorAt(activeIdx, _tmpCol);
        activeIdx += 1;
      }
      hasActive = activeIdx > 0;
      mesh.count = activeIdx;
      mesh.visible = hasActive;
      if (hasActive) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },

    clear() {
      for (let i = 0; i < MAX_PUFFS; i += 1) {
        puffs[i].active = false;
      }
      cursor = 0;
      hasActive = false;
      spawnCooldown = 0;
      mesh.count = 0;
      mesh.visible = false;
    },

    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
      tex?.dispose();
    },
  };
}
