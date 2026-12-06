import * as THREE from 'three';
import { createSportsCar, updateCarVisual } from '../vehicles/carBuilder.js';
import { getCarSpec } from '../vehicles/carSpecs.js';

const INTERP_DELAY_MS = 100;
const MAX_EXTRAPOLATE_MS = 220;
const SNAP_DISTANCE_M = 28;
const MAX_SNAPSHOT_BUFFER = 16;

const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpVel = new THREE.Vector3();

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
 * Maintains persistent GT3 vehicle meshes and timestamped interpolation buffers
 * for every remote multiplayer opponent on the circuit.
 */
export class RemoteCarRegistry {
  constructor(scene, flakeNormalMap = null) {
    this.scene = scene;
    this.flakeNormalMap = flakeNormalMap;
    this.entries = new Map(); // playerId -> entry
  }

  _buildCarMesh(carId, paintHex, nickname, connected) {
    const mesh = createSportsCar(carId, {
      color: paintHex,
      flakeNormalMap: this.flakeNormalMap,
      useLod: false,
    });
    const labelSprite = createNicknameSprite(nickname, connected);
    if (labelSprite) {
      mesh.add(labelSprite);
    }
    this.scene.add(mesh);
    return { mesh, labelSprite };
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
      entry.mesh = null;
    }
  }

  upsertFromSnapshot(players, localPlayerId, gridSlots, snapshotServerNow) {
    const activeRemoteIds = new Set();

    for (const p of players) {
      if (p.playerId === localPlayerId) continue;
      activeRemoteIds.add(p.playerId);

      const slot = gridSlots[p.gridIndex % gridSlots.length] || gridSlots[0];
      const spec = getCarSpec(p.carId);
      const pos = p.pos || { x: slot.x, y: slot.y, z: slot.z };
      const q = p.rot || {
        x: 0,
        y: Math.sin(slot.yaw * 0.5),
        z: 0,
        w: Math.cos(slot.yaw * 0.5),
      };
      const vel = p.vel || { x: 0, y: 0, z: 0 };

      let entry = this.entries.get(p.playerId);
      if (!entry) {
        const { mesh, labelSprite } = this._buildCarMesh(p.carId, p.paintHex, p.nickname, p.connected);
        mesh.position.set(pos.x, pos.y, pos.z);
        mesh.quaternion.set(q.x, q.y, q.z, q.w);

        const currPos = new THREE.Vector3(pos.x, pos.y, pos.z);
        const currQuat = new THREE.Quaternion(q.x, q.y, q.z, q.w);
        const worldVel = new THREE.Vector3(vel.x, vel.y, vel.z);

        entry = {
          id: p.playerId,
          playerId: p.playerId,
          name: p.nickname,
          isPlayer: false,
          isRemote: true,
          carId: p.carId,
          paintHex: p.paintHex,
          carSpec: spec,
          slot,
          mesh,
          labelSprite,
          connected: Boolean(p.connected),
          finished: Boolean(p.finished),
          rank: p.rank || 1,
          lap: p.lap || 1,
          snapshots: [],
          vehicle: {
            spec,
            currPos,
            currQuat,
            worldVel,
            speedMs: p.speedMs || 0,
            actualSpeedMs: p.speedMs || 0,
            rpm: p.rpm || 950,
            gear: p.gear || 1,
            steerAngle: p.steerAngle || 0,
            braking: Boolean(p.braking),
            drifting: Boolean(p.drifting),
            offTrack: Boolean(p.offTrack),
            surfaceType: 'asphalt',
            wheelSlip: p.drifting ? 1.1 : 0,
            chassisBody: {
              translation: () => currPos,
              rotation: () => currQuat,
            },
          },
        };
        this.entries.set(p.playerId, entry);
      } else {
        if (entry.carId !== p.carId) {
          this._disposeEntryMesh(entry);
          const rebuilt = this._buildCarMesh(p.carId, p.paintHex, p.nickname, p.connected);
          entry.mesh = rebuilt.mesh;
          entry.labelSprite = rebuilt.labelSprite;
          entry.carId = p.carId;
          entry.carSpec = spec;
          entry.vehicle.spec = spec;
          entry.mesh.position.copy(entry.vehicle.currPos);
          entry.mesh.quaternion.copy(entry.vehicle.currQuat);
        } else if (entry.paintHex !== p.paintHex) {
          entry.mesh.userData?.setPaintColor?.(p.paintHex);
        }
        entry.paintHex = p.paintHex;
        entry.name = p.nickname;
        entry.connected = Boolean(p.connected);
        entry.finished = Boolean(p.finished);
        entry.rank = p.rank || entry.rank;
        entry.lap = p.lap || entry.lap;
        entry.labelSprite?.userData?.updateLabel?.(p.nickname, p.connected);
      }

      // Guard against duplicate timestamped packets or large teleportation jumps
      const stamp = Number.isFinite(snapshotServerNow) ? snapshotServerNow : Date.now();
      const last = entry.snapshots[entry.snapshots.length - 1];
      if (last) {
        const distJump = Math.hypot(pos.x - last.pos.x, pos.y - last.pos.y, pos.z - last.pos.z);
        if (distJump > SNAP_DISTANCE_M) {
          entry.snapshots.length = 0;
          entry.vehicle.currPos.set(pos.x, pos.y, pos.z);
          entry.vehicle.currQuat.set(q.x, q.y, q.z, q.w);
        } else if (stamp <= last.t) {
          continue;
        }
      }

      entry.snapshots.push({
        t: stamp,
        pos: new THREE.Vector3(pos.x, pos.y, pos.z),
        quat: new THREE.Quaternion(q.x, q.y, q.z, q.w),
        vel: new THREE.Vector3(vel.x, vel.y, vel.z),
        speedMs: p.speedMs || 0,
        rpm: p.rpm || 950,
        gear: p.gear || 1,
        steerAngle: p.steerAngle || 0,
        braking: Boolean(p.braking),
        drifting: Boolean(p.drifting),
        offTrack: Boolean(p.offTrack),
      });
      if (entry.snapshots.length > MAX_SNAPSHOT_BUFFER) {
        entry.snapshots.shift();
      }
    }

    for (const [id, entry] of this.entries.entries()) {
      if (!activeRemoteIds.has(id)) {
        this._disposeEntryMesh(entry);
        this.entries.delete(id);
      }
    }
  }

  update(dt, estimatedServerNow) {
    const renderTime = estimatedServerNow - INTERP_DELAY_MS;

    for (const entry of this.entries.values()) {
      const snaps = entry.snapshots;
      const v = entry.vehicle;

      if (snaps.length >= 2) {
        while (snaps.length >= 3 && snaps[1].t <= renderTime) {
          snaps.shift();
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
          v.braking = s0.braking;
          v.drifting = s0.drifting;
        } else if (renderTime <= s1.t) {
          const span = Math.max(1, s1.t - s0.t);
          const alpha = Math.max(0, Math.min(1, (renderTime - s0.t) / span));
          _tmpPos.lerpVectors(s0.pos, s1.pos, alpha);
          _tmpQuat.slerpQuaternions(s0.quat, s1.quat, alpha);
          _tmpVel.lerpVectors(s0.vel, s1.vel, alpha);
          v.speedMs = s0.speedMs + (s1.speedMs - s0.speedMs) * alpha;
          v.rpm = s0.rpm + (s1.rpm - s0.rpm) * alpha;
          v.steerAngle = s0.steerAngle + (s1.steerAngle - s0.steerAngle) * alpha;
          v.braking = s1.braking;
          v.drifting = s1.drifting;
        } else {
          // Slight bounded velocity extrapolation to absorb transient packet jitter smoothly
          const extrapMs = Math.min(MAX_EXTRAPOLATE_MS, Math.max(0, renderTime - s1.t));
          const extrapSec = extrapMs * 0.001;
          _tmpPos.copy(s1.pos).addScaledVector(s1.vel, extrapSec);
          _tmpQuat.copy(s1.quat);
          _tmpVel.copy(s1.vel);
          v.speedMs = s1.speedMs;
          v.rpm = s1.rpm;
          v.steerAngle = s1.steerAngle;
          v.braking = s1.braking;
          v.drifting = s1.drifting;
        }

        // Exponential catch-up blend prevents sudden snapping when recovering from lag spikes
        const distSq = v.currPos.distanceToSquared(_tmpPos);
        if (distSq > SNAP_DISTANCE_M * SNAP_DISTANCE_M) {
          v.currPos.copy(_tmpPos);
          v.currQuat.copy(_tmpQuat);
        } else {
          const blend = 1 - Math.exp(-Math.min(0.1, Math.max(0.004, dt)) * 22);
          v.currPos.lerp(_tmpPos, blend);
          v.currQuat.slerp(_tmpQuat, blend);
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

      if (entry.mesh) {
        entry.mesh.position.copy(v.currPos);
        entry.mesh.quaternion.copy(v.currQuat);
        updateCarVisual(entry.mesh, {
          dt,
          speed: v.speedMs,
          steerAngle: v.steerAngle,
          accel: 0,
          braking: v.braking,
        });
      }
    }
  }

  getRemoteRacers() {
    return Array.from(this.entries.values());
  }

  clear() {
    for (const entry of this.entries.values()) {
      this._disposeEntryMesh(entry);
    }
    this.entries.clear();
  }
}
