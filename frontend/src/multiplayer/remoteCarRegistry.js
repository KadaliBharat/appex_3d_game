import * as THREE from 'three';
import {
  createSportsCar,
  disposeCarInstance,
  ensureVehicleLoaded,
  isVehicleLoaded,
  updateCarVisual,
} from '../vehicles/carBuilder.js';
import { getCarSpec } from '../vehicles/carSpecs.js';

const MIN_INTERP_DELAY_MS = 55;
const MAX_INTERP_DELAY_MS = 165;
const MAX_EXTRAPOLATE_MS = 180;
const SNAP_DISTANCE_M = 28;
const MAX_SNAPSHOT_BUFFER = 16;

const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpVel = new THREE.Vector3();

export function computeAdaptiveInterpDelayMs({ pingMs = 0, packetJitterMs = 0, minMs = MIN_INTERP_DELAY_MS, maxMs = MAX_INTERP_DELAY_MS } = {}) {
  const safePing = Number.isFinite(pingMs) ? Math.max(0, pingMs) : 0;
  const safeJit = Number.isFinite(packetJitterMs) ? Math.max(0, packetJitterMs) : 0;
  // Base 52ms covers one 20 Hz interval (50ms), expanding dynamically with observed network jitter
  const target = 52 + safeJit * 1.85 + safePing * 0.12;
  return Math.max(minMs, Math.min(maxMs, Math.round(target)));
}

function createNicknameSprite(nickname, connected = true) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const draw = (labelText, isOnline) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = isOnline ? 'rgba(9, 14, 24, 0.84)' : 'rgba(120, 53, 15, 0.9)';
    ctx.strokeStyle = isOnline ? 'rgba(56, 189, 248, 0.85)' : 'rgba(251, 191, 36, 0.95)';
    ctx.lineWidth = 3;
    const x = 12;
    const y = 12;
    const w = canvas.width - 24;
    const h = canvas.height - 24;
    const r = 14;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isOnline ? '#f8fafc' : '#fef3c7';
    ctx.font = '700 26px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = isOnline ? labelText : `${labelText} (OFFLINE)`;
    ctx.fillText(text.slice(0, 22), canvas.width * 0.5, canvas.height * 0.5);
  };

  draw(nickname, connected);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.position.set(0, 1.85, 0);
  sprite.scale.set(2.9, 0.65, 1);
  sprite.userData = {
    lastNickname: nickname,
    lastConnected: connected,
    updateLabel(nextNick, nextOnline) {
      if (nextNick === this.lastNickname && nextOnline === this.lastConnected) return;
      this.lastNickname = nextNick;
      this.lastConnected = nextOnline;
      draw(nextNick, nextOnline);
      tex.needsUpdate = true;
    },
    dispose() {
      tex.dispose();
      mat.dispose();
    },
  };
  return sprite;
}

/**
 * Maintains persistent LOD-enabled GT3 meshes, real Rapier kinematic chassis colliders,
 * and pooled jitter-adaptive snapshot interpolation buffers for every remote player.
 */
export class RemoteCarRegistry {
  constructor(scene, flakeNormalMap = null, physics = null) {
    this.scene = scene;
    this.flakeNormalMap = flakeNormalMap;
    this.physics = physics;
    this.entries = new Map(); // playerId -> entry
    this.currentInterpDelayMs = MIN_INTERP_DELAY_MS;
    this.sunsetMode = false;
    this._cachedList = [];
    this._listDirty = true;
  }

  setPhysicsWorld(physics) {
    this.physics = physics;
  }

  setSunsetMode(sunset) {
    this.sunsetMode = Boolean(sunset);
  }

  _buildCarMesh(carId, paintHex, nickname, connected, setup = null) {
    const mesh = createSportsCar(carId, {
      color: paintHex,
      flakeNormalMap: this.flakeNormalMap,
      useLod: true,
      allowShadows: true,
      lodDistances: [0, 18, 44],
      setup,
    });
    mesh.traverse((obj) => {
      if (obj.isMesh) {
        obj.frustumCulled = true;
      }
    });
    const labelSprite = createNicknameSprite(nickname, connected);
    if (labelSprite) {
      mesh.add(labelSprite);
    }
    this.scene.add(mesh);
    return { mesh, labelSprite };
  }

  _upgradeRemoteMeshWhenReady(entry) {
    if (!entry || isVehicleLoaded(entry.carId, true)) return;
    const expectedCarId = entry.carId;
    ensureVehicleLoaded(expectedCarId, { includeLods: true })
      .then(() => {
        const current = this.entries.get(entry.playerId);
        if (!current || current !== entry || current.carId !== expectedCarId) return;
        this._disposeEntryMesh(entry);
        const rebuilt = this._buildCarMesh(entry.carId, entry.paintHex, entry.name, entry.connected, entry.setup);
        entry.mesh = rebuilt.mesh;
        entry.labelSprite = rebuilt.labelSprite;
        entry.mesh.position.copy(entry.vehicle.currPos);
        entry.mesh.quaternion.copy(entry.vehicle.currQuat);
      })
      .catch(() => {});
  }

  _attachRemoteCollider(entry) {
    if (!this.physics?.addRemoteVehicle || !entry) return null;
    const v = entry.vehicle;
    return this.physics.addRemoteVehicle(entry.playerId, entry.carSpec, {
      x: v.currPos.x,
      y: v.currPos.y,
      z: v.currPos.z,
      quat: v.currQuat,
    });
  }

  _detachRemoteCollider(entry) {
    if (entry?.remotePhysics && this.physics?.removeRemoteVehicle) {
      this.physics.removeRemoteVehicle(entry.remotePhysics);
    }
    if (entry) entry.remotePhysics = null;
  }

  _disposeEntryMesh(entry) {
    if (!entry) return;
    if (entry.labelSprite) {
      entry.labelSprite.userData?.dispose?.();
      entry.mesh?.remove(entry.labelSprite);
      entry.labelSprite = null;
    }
    if (entry.mesh) {
      this.scene.remove(entry.mesh);
      disposeCarInstance(entry.mesh);
      entry.mesh = null;
    }
  }

  _createSnapshotSlot() {
    return {
      seq: 0,
      t: 0,
      pos: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      vel: new THREE.Vector3(),
      speedMs: 0,
      rpm: 950,
      gear: 1,
      steerAngle: 0,
      latAccel: 0,
      longAccel: 0,
      braking: false,
      reversing: false,
      headlightsOn: true,
      drifting: false,
      offTrack: false,
      brakeTemp: 0,
      exhaustFlash: 0,
      boosting: false,
      damage: 0,
    };
  }

  upsertFromSnapshot(players, localPlayerId, gridSlots, snapshotServerNow, snapshotSeq = 0) {
    const activeRemoteIds = new Set();

    for (const p of players) {
      if (p.playerId === localPlayerId) continue;
      activeRemoteIds.add(p.playerId);

      const existing = this.entries.get(p.playerId);
      const resolvedCarId = p.carId || existing?.carId;
      const resolvedNick = p.nickname || existing?.name || 'Racer';
      const resolvedPaint = p.paintHex ?? existing?.paintHex;
      const resolvedSetup = p.setup ?? existing?.setup ?? null;
      const slot = gridSlots[p.gridIndex % gridSlots.length] || gridSlots[0];
      const spec = getCarSpec(resolvedCarId);
      const pos = p.pos || { x: slot.x, y: slot.y, z: slot.z };
      const q = p.rot || {
        x: 0,
        y: Math.sin(slot.yaw * 0.5),
        z: 0,
        w: Math.cos(slot.yaw * 0.5),
      };
      const vel = p.vel || { x: 0, y: 0, z: 0 };

      let entry = existing;
      if (!entry) {
        const { mesh, labelSprite } = this._buildCarMesh(resolvedCarId, resolvedPaint, resolvedNick, p.connected, resolvedSetup);
        mesh.position.set(pos.x, pos.y, pos.z);
        mesh.quaternion.set(q.x, q.y, q.z, q.w);

        const currPos = new THREE.Vector3(pos.x, pos.y, pos.z);
        const currQuat = new THREE.Quaternion(q.x, q.y, q.z, q.w);
        const worldVel = new THREE.Vector3(vel.x, vel.y, vel.z);

        entry = {
          id: p.playerId,
          playerId: p.playerId,
          name: resolvedNick,
          isPlayer: false,
          isRemote: true,
          carId: spec.id,
          paintHex: resolvedPaint ?? spec.defaultColor,
          setup: resolvedSetup,
          carSpec: spec,
          slot,
          mesh,
          labelSprite,
          connected: Boolean(p.connected),
          finished: Boolean(p.finished),
          rank: p.rank || 1,
          lap: p.lap || 1,
          lastSeq: 0,
          snapshots: [],
          freePool: [],
          remotePhysics: null,
          vehicle: {
            spec,
            currPos,
            currQuat,
            worldVel,
            speedMs: p.speedMs || 0,
            actualSpeedMs: p.speedMs || 0,
            longAccel: 0,
            latAccel: p.latAccel || 0,
            rpm: p.rpm || 950,
            gear: p.gear || 1,
            steerAngle: p.steerAngle || 0,
            braking: Boolean(p.braking),
            reversing: Boolean(p.reversing),
            headlightsOn: p.headlightsOn !== false,
            drifting: Boolean(p.drifting),
            offTrack: Boolean(p.offTrack),
            brakeTemp: p.brakeTemp || 0,
            exhaustFlash: p.exhaustFlash || 0,
            boosting: Boolean(p.boosting),
            damage: p.damage || 0,
            surfaceType: 'asphalt',
            wheelSlip: p.drifting ? 1.1 : 0,
            chassisBody: {
              translation: () => entry.remotePhysics?.chassisBody?.translation?.() || currPos,
              rotation: () => entry.remotePhysics?.chassisBody?.rotation?.() || currQuat,
            },
          },
        };
        entry.remotePhysics = this._attachRemoteCollider(entry);
        entry.remotePhysics?.setEnabled?.(Boolean(p.connected));
        this.entries.set(p.playerId, entry);
        this._listDirty = true;
        this._upgradeRemoteMeshWhenReady(entry);
      } else {
        if (resolvedCarId && entry.carId !== resolvedCarId) {
          this._disposeEntryMesh(entry);
          this._detachRemoteCollider(entry);
          const rebuilt = this._buildCarMesh(resolvedCarId, resolvedPaint, resolvedNick, p.connected, resolvedSetup);
          entry.mesh = rebuilt.mesh;
          entry.labelSprite = rebuilt.labelSprite;
          entry.carId = resolvedCarId;
          entry.carSpec = spec;
          entry.vehicle.spec = spec;
          entry.setup = resolvedSetup;
          entry.mesh.position.copy(entry.vehicle.currPos);
          entry.mesh.quaternion.copy(entry.vehicle.currQuat);
          entry.remotePhysics = this._attachRemoteCollider(entry);
          this._upgradeRemoteMeshWhenReady(entry);
        } else {
          if (resolvedPaint !== undefined && entry.paintHex !== resolvedPaint) {
            entry.mesh.userData?.setPaintColor?.(resolvedPaint);
          }
          if (resolvedSetup) {
            entry.setup = resolvedSetup;
            entry.mesh.userData?.applySetupVisual?.(resolvedSetup);
          }
        }
        if (resolvedPaint !== undefined) entry.paintHex = resolvedPaint;
        entry.name = resolvedNick;
        entry.connected = Boolean(p.connected);
        entry.finished = Boolean(p.finished);
        entry.rank = p.rank || entry.rank;
        entry.lap = p.lap || entry.lap;
        entry.labelSprite?.userData?.updateLabel?.(resolvedNick, p.connected);
        entry.remotePhysics?.setEnabled?.(Boolean(p.connected));
      }

      if (snapshotSeq > 0 && snapshotSeq <= entry.lastSeq) {
        continue;
      }

      const stamp = Number.isFinite(snapshotServerNow) ? snapshotServerNow : Date.now();
      const last = entry.snapshots[entry.snapshots.length - 1];
      if (last) {
        const distJump = Math.hypot(pos.x - last.pos.x, pos.y - last.pos.y, pos.z - last.pos.z);
        if (distJump > SNAP_DISTANCE_M) {
          while (entry.snapshots.length) {
            entry.freePool.push(entry.snapshots.pop());
          }
          entry.vehicle.currPos.set(pos.x, pos.y, pos.z);
          entry.vehicle.currQuat.set(q.x, q.y, q.z, q.w);
          entry.remotePhysics?.setTarget?.(entry.vehicle.currPos, entry.vehicle.currQuat, vel, entry.connected);
        } else if (stamp <= last.t) {
          continue;
        }
      }

      entry.lastSeq = Math.max(entry.lastSeq, snapshotSeq || 0);
      const snap = entry.freePool.pop() || this._createSnapshotSlot();
      snap.seq = snapshotSeq || 0;
      snap.t = stamp;
      snap.pos.set(pos.x, pos.y, pos.z);
      snap.quat.set(q.x, q.y, q.z, q.w).normalize();
      snap.vel.set(vel.x, vel.y, vel.z);
      snap.speedMs = p.speedMs || 0;
      snap.rpm = p.rpm || 950;
      snap.gear = p.gear || 1;
      snap.steerAngle = p.steerAngle || 0;
      snap.latAccel = p.latAccel || 0;
      snap.longAccel = last ? Math.max(-25, Math.min(20, (p.speedMs - last.speedMs) / Math.max(0.02, (stamp - last.t) * 0.001))) : 0;
      snap.braking = Boolean(p.braking);
      snap.reversing = Boolean(p.reversing);
      snap.headlightsOn = p.headlightsOn !== false;
      snap.drifting = Boolean(p.drifting);
      snap.offTrack = Boolean(p.offTrack);
      snap.brakeTemp = p.brakeTemp || 0;
      snap.exhaustFlash = p.exhaustFlash || 0;
      snap.boosting = Boolean(p.boosting);
      snap.damage = p.damage || 0;
      entry.snapshots.push(snap);

      if (entry.snapshots.length > MAX_SNAPSHOT_BUFFER) {
        entry.freePool.push(entry.snapshots.shift());
      }
    }

    for (const [id, entry] of this.entries.entries()) {
      if (!activeRemoteIds.has(id)) {
        this._detachRemoteCollider(entry);
        this._disposeEntryMesh(entry);
        this.entries.delete(id);
        this._listDirty = true;
      }
    }
  }

  update(dt, estimatedServerNow, netStats = null) {
    if (netStats) {
      const targetDelay = computeAdaptiveInterpDelayMs({
        pingMs: netStats.pingMs,
        packetJitterMs: netStats.packetJitterMs ?? netStats.rttJitterMs ?? 0,
      });
      // Smoothly ramp adaptive buffer delay so renderTime never jumps abruptly
      const delayAlpha = 1 - Math.exp(-Math.min(0.1, Math.max(0.004, dt)) * 4.5);
      this.currentInterpDelayMs += (targetDelay - this.currentInterpDelayMs) * delayAlpha;
    }

    const renderTime = estimatedServerNow - this.currentInterpDelayMs;
    const safeDt = Math.min(0.1, Math.max(0.004, dt));
    const catchupAlpha = 1 - Math.exp(-safeDt * 24);

    for (const entry of this.entries.values()) {
      const snaps = entry.snapshots;
      const v = entry.vehicle;

      if (snaps.length >= 2) {
        while (snaps.length >= 3 && snaps[1].t <= renderTime) {
          entry.freePool.push(snaps.shift());
        }
        const s0 = snaps[0];
        const s1 = snaps[1];

        if (renderTime <= s0.t) {
          _tmpPos.copy(s0.pos);
          _tmpQuat.copy(s0.quat);
          _tmpVel.copy(s0.vel);
          v.speedMs = s0.speedMs;
          v.rpm = s0.rpm;
          v.steerAngle = s0.steerAngle;
          v.latAccel = s0.latAccel;
          v.longAccel = s0.longAccel;
          v.braking = s0.braking;
          v.reversing = s0.reversing;
          v.headlightsOn = s0.headlightsOn;
          v.drifting = s0.drifting;
          v.offTrack = s0.offTrack;
          v.brakeTemp = s0.brakeTemp;
          v.exhaustFlash = s0.exhaustFlash;
          v.boosting = s0.boosting;
          v.damage = s0.damage;
        } else if (renderTime <= s1.t) {
          const span = Math.max(1, s1.t - s0.t);
          const alpha = Math.max(0, Math.min(1, (renderTime - s0.t) / span));
          _tmpPos.lerpVectors(s0.pos, s1.pos, alpha);
          _tmpQuat.slerpQuaternions(s0.quat, s1.quat, alpha);
          _tmpVel.lerpVectors(s0.vel, s1.vel, alpha);
          v.speedMs = s0.speedMs + (s1.speedMs - s0.speedMs) * alpha;
          v.rpm = s0.rpm + (s1.rpm - s0.rpm) * alpha;
          v.steerAngle = s0.steerAngle + (s1.steerAngle - s0.steerAngle) * alpha;
          v.latAccel = s0.latAccel + (s1.latAccel - s0.latAccel) * alpha;
          v.longAccel = s0.longAccel + (s1.longAccel - s0.longAccel) * alpha;
          v.braking = s1.braking;
          v.reversing = s1.reversing;
          v.headlightsOn = s1.headlightsOn;
          v.drifting = s1.drifting;
          v.offTrack = s1.offTrack;
          v.brakeTemp = s0.brakeTemp + (s1.brakeTemp - s0.brakeTemp) * alpha;
          v.exhaustFlash = s1.exhaustFlash;
          v.boosting = s1.boosting;
          v.damage = s1.damage;
        } else {
          // Bounded damped extrapolation to bridge short packet stalls without overshooting corners
          const extrapMs = Math.min(MAX_EXTRAPOLATE_MS, Math.max(0, renderTime - s1.t));
          const extrapSec = extrapMs * 0.001;
          const damp = extrapSec > 0.08 ? Math.exp(-(extrapSec - 0.08) * 3.8) : 1.0;
          _tmpPos.copy(s1.pos).addScaledVector(s1.vel, extrapSec * damp);
          _tmpQuat.copy(s1.quat);
          _tmpVel.copy(s1.vel).multiplyScalar(damp);
          v.speedMs = s1.speedMs * damp;
          v.rpm = s1.rpm;
          v.steerAngle = s1.steerAngle;
          v.latAccel = s1.latAccel;
          v.longAccel = s1.longAccel;
          v.braking = s1.braking;
          v.reversing = s1.reversing;
          v.headlightsOn = s1.headlightsOn;
          v.drifting = s1.drifting;
          v.offTrack = s1.offTrack;
          v.brakeTemp = s1.brakeTemp;
          v.exhaustFlash = s1.exhaustFlash;
          v.boosting = s1.boosting;
          v.damage = s1.damage;
        }

        const distSq = v.currPos.distanceToSquared(_tmpPos);
        if (distSq > SNAP_DISTANCE_M * SNAP_DISTANCE_M) {
          v.currPos.copy(_tmpPos);
          v.currQuat.copy(_tmpQuat);
        } else {
          v.currPos.lerp(_tmpPos, catchupAlpha);
          v.currQuat.slerp(_tmpQuat, catchupAlpha);
        }
        v.worldVel.copy(_tmpVel);
        v.actualSpeedMs = Math.hypot(_tmpVel.x, _tmpVel.y, _tmpVel.z);
        v.wheelSlip = v.drifting ? 1.15 : 0;
      } else if (snaps.length === 1) {
        const s0 = snaps[0];
        v.currPos.copy(s0.pos);
        v.currQuat.copy(s0.quat);
        v.worldVel.copy(s0.vel);
        v.speedMs = s0.speedMs;
        v.actualSpeedMs = Math.hypot(s0.vel.x, s0.vel.y, s0.vel.z);
      }

      // Synchronize kinematic Rapier collider target with visible interpolated vehicle pose
      entry.remotePhysics?.setTarget?.(v.currPos, v.currQuat, v.worldVel, entry.connected);

      if (entry.mesh) {
        entry.mesh.position.copy(v.currPos);
        entry.mesh.quaternion.copy(v.currQuat);
        updateCarVisual(entry.mesh, {
          dt: safeDt,
          speed: v.speedMs,
          steerAngle: v.steerAngle,
          accel: v.longAccel || 0,
          latAccel: v.latAccel || 0,
          braking: v.braking,
          reversing: Boolean(v.reversing),
          headlightsOn: v.headlightsOn !== false,
          sunsetMode: this.sunsetMode,
          brakeTemp: v.brakeTemp || 0,
          exhaustFlash: v.exhaustFlash || 0,
          boosting: Boolean(v.boosting),
          damage: v.damage || 0,
        });
      }
    }
  }

  getRemoteRacers() {
    if (this._listDirty) {
      this._cachedList = Array.from(this.entries.values());
      this._listDirty = false;
    }
    return this._cachedList;
  }

  clear() {
    for (const entry of this.entries.values()) {
      this._detachRemoteCollider(entry);
      this._disposeEntryMesh(entry);
    }
    this.entries.clear();
    this._cachedList = [];
    this._listDirty = false;
  }
}
