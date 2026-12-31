import { getCarSpec, SPORTS_CARS } from '../vehicles/carSpecs.js';
import {
  clamp,
  computeEngineLayerState,
  computeRemoteVoiceMixScale,
  computeSpatialAiParams,
  computeSurfaceAndRoadState,
} from './engineAudioSolver.js';

const ENGINE_LOOP_KEYS = ['idle', 'low', 'mid', 'high', 'redline', 'accel_load', 'decel', 'overrun'];
const ENGINE_ONESHOT_KEYS = ['upshift', 'downshift', 'backfire', 'start', 'stop'];
const SFX_KEYS = [
  'tyre_screech',
  'tyre_rolling',
  'kerb_rumble',
  'gravel_loop',
  'brake_rasp',
  'collision_light',
  'collision_heavy',
  'nitro_whoosh',
  'crowd_ambience',
  'tunnel_ambience',
  'tunnel_ir',
];

function loadSavedAudioSettings() {
  const defaults = { muted: false, master: 0.85, engine: 0.9, sfx: 0.85 };
  if (typeof window === 'undefined' || !window.localStorage) return defaults;
  try {
    const raw = window.localStorage.getItem('apex_audio_settings');
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      muted: Boolean(parsed.muted),
      master: clamp(Number(parsed.master ?? 0.85), 0, 1),
      engine: clamp(Number(parsed.engine ?? 0.9), 0, 1),
      sfx: clamp(Number(parsed.sfx ?? 0.85), 0, 1),
    };
  } catch {
    return defaults;
  }
}

function saveAudioSettings(settings) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem('apex_audio_settings', JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Buffer-driven multi-layer automotive audio engine:
 * - Zero oscillator-synthesized engine sounds (100% decoded recorded OGG stems)
 * - 8 continuous RPM/load loop layers + 5 discrete event one-shots per GT3 car
 * - Recorded tyre screech, rolling asphalt, kerb rumble, gravel, brake rasp, crash & boost SFX
 * - Spatial stereo panning + Doppler shift + distance rolloff for 5 AI cars
 * - Stereo ConvolverNode concrete tunnel reverb + enclosed ambience with smooth wet/dry transitions
 */
export class RaceAudioEngine {
  constructor() {
    const saved = loadSavedAudioSettings();
    this.ctx = null;
    this.ready = false;
    this.muted = saved.muted;
    this.volumes = {
      master: saved.master,
      engine: saved.engine,
      sfx: saved.sfx,
    };

    this.masterGain = null;
    this.masterLimiter = null;
    this.engineBus = null;
    this.sfxBus = null;
    this.ambienceBus = null;
    this.tunnelSend = null;
    this.tunnelWetGain = null;
    this.tunnelConvolver = null;
    this.tunnelWetHighpass = null;
    this.tunnelWetLowpass = null;

    this.bufferCache = new Map();
    this.inFlightFetches = new Map();
    this.loopBounds = new Map(); // url -> { loopStart, loopEnd }
    this.manifestLoaded = false;
    this.totalExpectedBuffers = (ENGINE_LOOP_KEYS.length + ENGINE_ONESHOT_KEYS.length) + (SPORTS_CARS.length - 1) * 3 + SFX_KEYS.length;
    this.loadedCount = 0;

    this.activePlayerCarId = SPORTS_CARS[0].id;
    this.playerLayers = new Map(); // layerKey -> { src, gain, keyLoaded }
    this.playerInductionFilter = null;
    this.playerBarkFilter = null;
    this.sfxLoops = new Map(); // sfxKey -> { src, gain, filter }
    this.aiVoices = []; // Array of persistent dual-layer AI spatial rigs

    this.prevThrottle = 0;
    this.backfireCooldown = 0;
    this.wasActive = false;
    this.preloadPromise = null;
    this._playerNodesDirty = true;
    this._sfxNodesDirty = true;
    this._aiBuffersDirty = true;
    this._audioUpdateAcc = 0;
    this._aiAudioUpdateAcc = 0;
  }

  _initGraph() {
    if (this.ctx) return;
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();

    // Gentle transparent safety limiter preserves headroom without pumping
    this.masterLimiter = this.ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = -1.5;
    this.masterLimiter.knee.value = 10;
    this.masterLimiter.ratio.value = 2.0;
    this.masterLimiter.attack.value = 0.008;
    this.masterLimiter.release.value = 0.16;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.volumes.master;

    this.engineBus = this.ctx.createGain();
    this.engineBus.gain.value = this.volumes.engine;

    // Per-car architectural EQ + throttle-responsive induction lowpass & exhaust midrange bite
    this.playerLowShelfFilter = this.ctx.createBiquadFilter();
    this.playerLowShelfFilter.type = 'lowshelf';
    this.playerLowShelfFilter.frequency.value = 145;
    this.playerLowShelfFilter.gain.value = 1.2;

    this.playerBarkFilter = this.ctx.createBiquadFilter();
    this.playerBarkFilter.type = 'peaking';
    this.playerBarkFilter.frequency.value = 1150;
    this.playerBarkFilter.Q.value = 1.05;
    this.playerBarkFilter.gain.value = 1.5;

    this.playerAirFilter = this.ctx.createBiquadFilter();
    this.playerAirFilter.type = 'peaking';
    this.playerAirFilter.frequency.value = 3400;
    this.playerAirFilter.Q.value = 0.85;
    this.playerAirFilter.gain.value = 1.0;

    this.playerInductionFilter = this.ctx.createBiquadFilter();
    this.playerInductionFilter.type = 'lowpass';
    this.playerInductionFilter.frequency.value = 4200;
    this.playerInductionFilter.Q.value = 0.58;

    this.playerLowShelfFilter.connect(this.playerBarkFilter);
    this.playerBarkFilter.connect(this.playerAirFilter);
    this.playerAirFilter.connect(this.playerInductionFilter);
    this.playerInductionFilter.connect(this.engineBus);
    this.limiterPhase = 0;

    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = this.volumes.sfx;

    this.ambienceBus = this.ctx.createGain();
    this.ambienceBus.gain.value = 0.85 * this.volumes.sfx;

    this.tunnelSend = this.ctx.createGain();
    this.tunnelSend.gain.value = 0;

    // Bandpass-filter tunnel reverb send so low rumble & harsh highs never build up in convolver
    this.tunnelWetHighpass = this.ctx.createBiquadFilter();
    this.tunnelWetHighpass.type = 'highpass';
    this.tunnelWetHighpass.frequency.value = 240;

    this.tunnelWetLowpass = this.ctx.createBiquadFilter();
    this.tunnelWetLowpass.type = 'lowpass';
    this.tunnelWetLowpass.frequency.value = 2600;

    this.tunnelWetGain = this.ctx.createGain();
    this.tunnelWetGain.gain.value = 0;

    this.tunnelConvolver = this.ctx.createConvolver();

    // Clean dry routing -> masterGain -> limiter -> destination
    this.engineBus.connect(this.masterGain);
    this.sfxBus.connect(this.masterGain);
    this.ambienceBus.connect(this.masterGain);

    // Parallel tunnel reverb send (bandlimited for clear enclosed acoustics without comb mud)
    this.engineBus.connect(this.tunnelSend);
    this.sfxBus.connect(this.tunnelSend);
    this.tunnelSend.connect(this.tunnelWetHighpass);
    this.tunnelWetHighpass.connect(this.tunnelWetLowpass);
    this.tunnelWetLowpass.connect(this.tunnelConvolver);
    this.tunnelConvolver.connect(this.tunnelWetGain);
    this.tunnelWetGain.connect(this.masterGain);

    this.masterGain.connect(this.masterLimiter);
    this.masterLimiter.connect(this.ctx.destination);

    this.ready = true;
  }

  async _fetchAndDecode(url) {
    if (this.bufferCache.has(url)) return this.bufferCache.get(url);
    if (this.inFlightFetches.has(url)) return this.inFlightFetches.get(url);

    const task = (async () => {
      if (!this.ctx || typeof fetch !== 'function') return null;
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arrBuf = await res.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(arrBuf);
        this.bufferCache.set(url, decoded);
        this.loadedCount = this.bufferCache.size;
        return decoded;
      } catch {
        return null;
      } finally {
        this.inFlightFetches.delete(url);
      }
    })();

    this.inFlightFetches.set(url, task);
    return task;
  }

  async preloadCarBank(carId, customKeys = null) {
    const spec = getCarSpec(carId);
    const base = spec.audioProfile?.basePath || `./audio/engines/${spec.id}`;
    const keys = customKeys || [...ENGINE_LOOP_KEYS, ...ENGINE_ONESHOT_KEYS];
    const results = await Promise.all(keys.map((k) => this._fetchAndDecode(`${base}/${k}.ogg`)));
    this._playerNodesDirty = true;
    this._aiBuffersDirty = true;
    return results.every(Boolean);
  }

  async preloadSfxBank() {
    const results = await Promise.all(SFX_KEYS.map((k) => this._fetchAndDecode(`./audio/sfx/${k}.ogg`)));
    const irBuf = this.bufferCache.get('./audio/sfx/tunnel_ir.ogg');
    if (irBuf && this.tunnelConvolver && !this.tunnelConvolver.buffer) {
      this.tunnelConvolver.buffer = irBuf;
    }
    this._sfxNodesDirty = true;
    this._ensureSfxLoopNodes();
    return results.every(Boolean);
  }

  async _loadManifest() {
    if (this.manifestLoaded || typeof fetch !== 'function') return;
    this.manifestLoaded = true;
    try {
      const res = await fetch('./audio/manifest.json');
      if (!res.ok) return;
      const manifest = await res.json();
      for (const stems of Object.values(manifest.engines || {})) {
        for (const info of Object.values(stems || {})) {
          if (info?.path && Number.isFinite(info.loopStart) && Number.isFinite(info.loopEnd)) {
            this.loopBounds.set(info.path, { loopStart: info.loopStart, loopEnd: info.loopEnd });
          }
        }
      }
      for (const info of Object.values(manifest.sfx || {})) {
        if (info?.path && Number.isFinite(info.loopStart) && Number.isFinite(info.loopEnd)) {
          this.loopBounds.set(info.path, { loopStart: info.loopStart, loopEnd: info.loopEnd });
        }
      }
    } catch {
      // Fallback loop padding defaults apply gracefully
    }
  }

  _configureAndStartLoop(src, url, buf, phaseFrac = 0) {
    src.buffer = buf;
    src.loop = true;
    const bounds = this.loopBounds.get(url);
    const defaultPad = Math.min(0.16, buf.duration * 0.1);
    const loopStart = bounds ? clamp(bounds.loopStart, 0, buf.duration * 0.4) : defaultPad;
    const loopEnd = bounds ? clamp(bounds.loopEnd, loopStart + 0.2, buf.duration) : Math.max(loopStart + 0.2, buf.duration - defaultPad);
    if (loopEnd > loopStart + 0.2) {
      src.loopStart = loopStart;
      src.loopEnd = loopEnd;
    }
    const span = Math.max(0.1, loopEnd - loopStart);
    src.start(0, loopStart + (phaseFrac % 1) * span);
  }

  _startAllPreloads(priorityCarId) {
    if (this.preloadPromise) return this.preloadPromise;
    this.preloadPromise = (async () => {
      await this._loadManifest();
      await Promise.all([this.preloadSfxBank(), this.preloadCarBank(priorityCarId || this.activePlayerCarId)]);
      this._ensurePlayerLoopNodes();
      // Decode idle + low + mid + high OGGs for opponent cars staggered smoothly to avoid main-thread frame spikes
      for (const car of SPORTS_CARS) {
        if (car.id !== this.activePlayerCarId) {
          await this.preloadCarBank(car.id, ['idle', 'low']);
          await new Promise((r) => setTimeout(r, 24));
          await this.preloadCarBank(car.id, ['mid', 'high']);
          await new Promise((r) => setTimeout(r, 24));
        }
      }
      this._aiBuffersDirty = true;
      this._refreshAiLoopBuffers();
    })();
    return this.preloadPromise;
  }

  unlock(priorityCarId = null) {
    this._initGraph();
    if (!this.ctx) return;
    if (priorityCarId) this.activePlayerCarId = priorityCarId;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._startAllPreloads(this.activePlayerCarId);
    this._ensurePlayerLoopNodes();
    this._ensureSfxLoopNodes();
  }

  setPlayerCar(carId) {
    if (!carId || carId === this.activePlayerCarId) return;
    this.activePlayerCarId = carId;
    if (!this.ready) return;
    this.preloadCarBank(carId).then(() => {
      this._rebuildPlayerLoopNodes();
    });
  }

  _stopPlayerLoopNodes() {
    for (const node of this.playerLayers.values()) {
      try {
        node.src?.stop();
        node.src?.disconnect();
        node.gain?.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.playerLayers.clear();
  }

  _rebuildPlayerLoopNodes() {
    this._stopPlayerLoopNodes();
    this._playerNodesDirty = true;
    this._ensurePlayerLoopNodes();
  }

  _ensurePlayerLoopNodes() {
    if (!this.ready || !this.ctx || !this._playerNodesDirty) return;
    const spec = getCarSpec(this.activePlayerCarId);
    const base = spec.audioProfile?.basePath || `./audio/engines/${spec.id}`;
    const existingCar = this.playerLayers.get('_carId');
    if (existingCar && existingCar !== spec.id) {
      this._stopPlayerLoopNodes();
    }

    let missingAny = false;
    for (let kIdx = 0; kIdx < ENGINE_LOOP_KEYS.length; kIdx += 1) {
      const key = ENGINE_LOOP_KEYS[kIdx];
      if (this.playerLayers.has(key)) continue;
      const url = `${base}/${key}.ogg`;
      const buf = this.bufferCache.get(url);
      if (!buf) {
        missingAny = true;
        continue;
      }
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      const src = this.ctx.createBufferSource();
      src.connect(gain);
      gain.connect(this.playerLowShelfFilter || this.playerBarkFilter || this.engineBus);
      this._configureAndStartLoop(src, url, buf, kIdx * 0.13);
      this.playerLayers.set(key, { src, gain, carId: spec.id });
    }
    if (this.playerLayers.size > 0) {
      this.playerLayers.set('_carId', spec.id);
    }
    if (!missingAny) this._playerNodesDirty = false;
  }

  _ensureSfxLoopNodes() {
    if (!this.ready || !this.ctx || !this._sfxNodesDirty) return;
    const loopConfigs = [
      { key: 'tyre_screech', bus: this.sfxBus, offset: 0.0 },
      { key: 'tyre_rolling', bus: this.sfxBus, offset: 0.1 },
      { key: 'kerb_rumble', bus: this.sfxBus, offset: 0.0 },
      { key: 'gravel_loop', bus: this.sfxBus, offset: 0.2 },
      { key: 'brake_rasp', bus: this.sfxBus, offset: 0.05 },
      { key: 'nitro_whoosh', bus: this.sfxBus, offset: 0.0 },
      { key: 'crowd_ambience', bus: this.ambienceBus, offset: 0.0 },
      { key: 'tunnel_ambience', bus: this.ambienceBus, offset: 0.3 },
    ];
    let missingAny = false;
    for (let i = 0; i < loopConfigs.length; i += 1) {
      const cfg = loopConfigs[i];
      if (this.sfxLoops.has(cfg.key)) continue;
      const url = `./audio/sfx/${cfg.key}.ogg`;
      const buf = this.bufferCache.get(url);
      if (!buf) {
        missingAny = true;
        continue;
      }
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      const src = this.ctx.createBufferSource();
      src.connect(gain);
      gain.connect(cfg.bus);
      this._configureAndStartLoop(src, url, buf, cfg.offset);
      this.sfxLoops.set(cfg.key, { src, gain });
    }
    if (!missingAny) this._sfxNodesDirty = false;
  }

  _ensureAiRigCount(count) {
    if (!this.ready || !this.ctx) return;
    while (this.aiVoices.length < count) {
      const idx = this.aiVoices.length;
      const masterGain = this.ctx.createGain();
      masterGain.gain.value = 0;
      const lpFilter = this.ctx.createBiquadFilter();
      lpFilter.type = 'lowpass';
      lpFilter.frequency.value = 6500;
      lpFilter.Q.value = 0.65;
      const panner = this.ctx.createStereoPanner
        ? this.ctx.createStereoPanner()
        : this.ctx.createGain();

      masterGain.connect(lpFilter);
      lpFilter.connect(panner);
      panner.connect(this.engineBus);

      this.aiVoices.push({
        idx,
        carId: null,
        masterGain,
        lpFilter,
        panner,
        idleSrc: null,
        idleGain: this.ctx.createGain(),
        idleLowSrc: null,
        idleLowGain: this.ctx.createGain(),
        lowSrc: null,
        lowGain: this.ctx.createGain(),
        highSrc: null,
        highGain: this.ctx.createGain(),
      });
      const rig = this.aiVoices[idx];
      rig.idleGain.gain.value = 0;
      rig.idleLowGain.gain.value = 0;
      rig.lowGain.gain.value = 0;
      rig.highGain.gain.value = 0;
      rig.idleGain.connect(rig.masterGain);
      rig.idleLowGain.connect(rig.masterGain);
      rig.lowGain.connect(rig.masterGain);
      rig.highGain.connect(rig.masterGain);
    }
  }

  _refreshAiLoopBuffers(aiCars = null) {
    if (!this.ready || !this.ctx || !this.aiVoices.length) return;
    let missingAny = false;
    for (let i = 0; i < this.aiVoices.length; i += 1) {
      const rig = this.aiVoices[i];
      const targetCarId = aiCars?.[i]?.carSpec?.id || rig.carId;
      if (!targetCarId) {
        missingAny = true;
        continue;
      }
      const spec = getCarSpec(targetCarId);
      const base = spec.audioProfile?.basePath || `./audio/engines/${spec.id}`;
      const idleBandUrl = `${base}/idle.ogg`;
      const lowBandUrl = `${base}/low.ogg`;
      const midBandUrl = `${base}/mid.ogg`;
      const highBandUrl = `${base}/high.ogg`;
      const idleBandBuf = this.bufferCache.get(idleBandUrl);
      const lowBandBuf = this.bufferCache.get(lowBandUrl);
      const midBandBuf = this.bufferCache.get(midBandUrl);
      const highBandBuf = this.bufferCache.get(highBandUrl);
      if (!midBandBuf || !highBandBuf) {
        // Trigger background decode cleanly if another multiplayer driver uses a car not yet in cache
        this.preloadCarBank(spec.id, ['idle', 'low', 'mid', 'high']);
        missingAny = true;
        continue;
      }
      if (rig.carId === spec.id && rig.lowSrc && rig.highSrc && (!lowBandBuf || rig.idleLowSrc) && (!idleBandBuf || rig.idleSrc)) continue;

      try {
        rig.idleSrc?.stop();
        rig.idleLowSrc?.stop();
        rig.lowSrc?.stop();
        rig.highSrc?.stop();
      } catch {
        // Ignore
      }
      if (idleBandBuf) {
        rig.idleSrc = this.ctx.createBufferSource();
        rig.idleSrc.connect(rig.idleGain);
        this._configureAndStartLoop(rig.idleSrc, idleBandUrl, idleBandBuf, (i * 0.11) % 1);
      } else {
        rig.idleSrc = null;
      }
      if (lowBandBuf) {
        rig.idleLowSrc = this.ctx.createBufferSource();
        rig.idleLowSrc.connect(rig.idleLowGain);
        this._configureAndStartLoop(rig.idleLowSrc, lowBandUrl, lowBandBuf, (i * 0.17) % 1);
      } else {
        rig.idleLowSrc = null;
      }

      rig.lowSrc = this.ctx.createBufferSource();
      rig.lowSrc.connect(rig.lowGain);
      this._configureAndStartLoop(rig.lowSrc, midBandUrl, midBandBuf, (i * 0.23) % 1);

      rig.highSrc = this.ctx.createBufferSource();
      rig.highSrc.connect(rig.highGain);
      this._configureAndStartLoop(rig.highSrc, highBandUrl, highBandBuf, (i * 0.37) % 1);

      rig.carId = spec.id;
    }
    if (!missingAny) this._aiBuffersDirty = false;
  }

  _playBufferOneShot(url, volume = 0.25, playbackRate = 1.0, bus = null) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const buf = this.bufferCache.get(url);
    if (!buf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(clamp(playbackRate, 0.5, 1.8), now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(clamp(volume, 0, 1.2), now);
    src.connect(g);
    g.connect(bus || this.sfxBus);
    src.start(now);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
    };
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    saveAudioSettings({ muted: this.muted, ...this.volumes });
    if (this.ready && this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volumes.master, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  setVolumes({ master, engine, sfx } = {}) {
    if (master !== undefined) this.volumes.master = clamp(Number(master), 0, 1);
    if (engine !== undefined) this.volumes.engine = clamp(Number(engine), 0, 1);
    if (sfx !== undefined) this.volumes.sfx = clamp(Number(sfx), 0, 1);
    saveAudioSettings({ muted: this.muted, ...this.volumes });

    if (this.ready && this.ctx) {
      const now = this.ctx.currentTime;
      if (this.masterGain && !this.muted) {
        this.masterGain.gain.setTargetAtTime(this.volumes.master, now, 0.04);
      }
      if (this.engineBus) {
        this.engineBus.gain.setTargetAtTime(this.volumes.engine, now, 0.04);
      }
      if (this.sfxBus) {
        this.sfxBus.gain.setTargetAtTime(this.volumes.sfx, now, 0.04);
      }
      if (this.ambienceBus) {
        this.ambienceBus.gain.setTargetAtTime(this.volumes.sfx * 0.85, now, 0.04);
      }
    }
    return { ...this.volumes, muted: this.muted };
  }

  getVolumes() {
    return { ...this.volumes, muted: this.muted };
  }

  getStatus() {
    const loaded = this.bufferCache.size;
    const total = this.totalExpectedBuffers;
    let label = 'STANDBY';
    if (this.ready) {
      if (loaded >= total * 0.9) label = 'REC READY';
      else if (loaded > 0) label = `LOADING ${Math.round((loaded / total) * 100)}%`;
      else label = 'BUFFERING';
    }
    return {
      ready: this.ready,
      state: this.ctx?.state || 'uninitialized',
      loadedCount: loaded,
      totalCount: total,
      statusLabel: label,
      activeProfile: getCarSpec(this.activePlayerCarId)?.audioProfile?.family || 'GT3',
    };
  }

  /** Countdown & UI cues (only non-engine tone helper). */
  playTone(freq = 440, duration = 0.14) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  triggerEngineStart(carId = this.activePlayerCarId) {
    if (!this.ready || !this.ctx || this.muted) return;
    const spec = getCarSpec(carId);
    const base = spec.audioProfile?.basePath || `./audio/engines/${spec.id}`;
    this._playBufferOneShot(`${base}/start.ogg`, 0.34, 1.0, this.engineBus);
  }

  triggerEngineStop(carId = this.activePlayerCarId) {
    if (!this.ready || !this.ctx || this.muted) return;
    const spec = getCarSpec(carId);
    const base = spec.audioProfile?.basePath || `./audio/engines/${spec.id}`;
    this._playBufferOneShot(`${base}/stop.ogg`, 0.28, 1.0, this.engineBus);
  }

  playShiftBlip(upshift = true) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const spec = getCarSpec(this.activePlayerCarId);
    const base = spec.audioProfile?.basePath || `./audio/engines/${spec.id}`;
    const key = upshift ? 'upshift' : 'downshift';
    const pitchJitter = 0.97 + Math.random() * 0.06;
    this._playBufferOneShot(`${base}/${key}.ogg`, upshift ? 0.34 : 0.40, pitchJitter, this.engineBus);
    if (!upshift && this.backfireCooldown <= 0) {
      this._playBufferOneShot(`${base}/backfire.ogg`, 0.32, 0.95 + Math.random() * 0.12, this.engineBus);
      this.backfireCooldown = 0.38;
    }
  }

  playCollision(strength = 8) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const norm = clamp((strength - 5.5) / 22, 0.12, 1.0);
    const url = strength > 15 ? './audio/sfx/collision_heavy.ogg' : './audio/sfx/collision_light.ogg';
    this._playBufferOneShot(url, norm * 0.62, 0.92 + Math.random() * 0.16, this.sfxBus);
  }

  updateEngine({
    active = false,
    carId = null,
    rpm = 950,
    maxRpm = 8400,
    idleRpm = 950,
    throttle = 0,
    speedMs = 0,
    braking = false,
    boosting = false,
    drifting = false,
    offTrack = false,
    surfaceType = 'asphalt',
    slipRatio = 0,
    handbrake = false,
    longAccel = 0,
    inTunnel = false,
    atLimiter = false,
    isShifting = false,
    dt = 1 / 60,
  } = {}) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running') return;
    if (carId && carId !== this.activePlayerCarId) {
      this.setPlayerCar(carId);
    }
    this._ensurePlayerLoopNodes();
    this._ensureSfxLoopNodes();

    const now = this.ctx.currentTime;
    if (this.backfireCooldown > 0) this.backfireCooldown = Math.max(0, this.backfireCooldown - dt);

    if (!active) {
      if (!this.wasActive) return;
      this.wasActive = false;
      for (const key of ENGINE_LOOP_KEYS) {
        const node = this.playerLayers.get(key);
        node?.gain?.gain.setTargetAtTime(0, now, 0.08);
      }
      for (const sfx of this.sfxLoops.values()) {
        sfx.gain?.gain.setTargetAtTime(0, now, 0.08);
      }
      this.tunnelSend?.gain.setTargetAtTime(0, now, 0.1);
      this.tunnelWetGain?.gain.setTargetAtTime(0, now, 0.1);
      return;
    }
    this.wasActive = true;

    const spec = getCarSpec(this.activePlayerCarId);
    const prof = spec.audioProfile || {};
    const carGainMult = prof.masterGain ?? 0.96;
    if (atLimiter) {
      this.limiterPhase = (this.limiterPhase + dt * 26) % 1;
    } else {
      this.limiterPhase = 0;
    }
    const limiterPulse = atLimiter ? (0.5 + 0.5 * Math.cos(this.limiterPhase * Math.PI * 2)) : 1;

    const layerState = computeEngineLayerState({
      rpm,
      idleRpm: prof.idleRpm || idleRpm,
      maxRpm: spec.redlineRpm || maxRpm,
      throttle,
      speedMs,
      braking,
      boosting,
      longAccel,
      layerRefRpms: prof.layerRefRpms,
      atLimiter,
      isShifting,
      limiterPulse,
      eqPreset: prof.eqPreset,
    });

    // Lift-off exhaust pop / turbo boost dump / overrun crackle on high-RPM snap-off
    const popThresh = prof.overrunPopThreshold ?? 0.50;
    if (
      this.prevThrottle > 0.62 &&
      throttle < 0.08 &&
      layerState.normRpm > popThresh &&
      Math.abs(speedMs) > 12 &&
      this.backfireCooldown <= 0
    ) {
      const base = prof.basePath || `./audio/engines/${spec.id}`;
      const rate = prof.turboWastegate ? 1.18 + Math.random() * 0.12 : 0.94 + Math.random() * 0.12;
      this._playBufferOneShot(`${base}/backfire.ogg`, prof.turboWastegate ? 0.30 : 0.28, rate, this.engineBus);
      this.backfireCooldown = 0.42;
    }
    this.prevThrottle = throttle;

    const overrunBell = layerState.normRpm > 0.14 && layerState.normRpm < 0.44
      ? Math.sin(((layerState.normRpm - 0.14) / 0.30) * Math.PI)
      : 0;
    const overrunGain = Math.abs(speedMs) > 6 && throttle < 0.08
      ? clamp(overrunBell * 0.34, 0, 0.36)
      : 0;

    // Pace continuous Web Audio parameter scheduling at ~30 Hz without dropping responsiveness
    this._audioUpdateAcc += dt;
    if (this._audioUpdateAcc < 0.032) return;
    this._audioUpdateAcc = 0;

    if (this.playerLowShelfFilter && layerState.eq) {
      this.playerLowShelfFilter.frequency.setTargetAtTime(layerState.eq.lowFreq, now, 0.08);
      this.playerLowShelfFilter.gain.setTargetAtTime(layerState.eq.lowDb, now, 0.08);
    }
    if (this.playerAirFilter && layerState.eq) {
      this.playerAirFilter.frequency.setTargetAtTime(layerState.eq.airFreq, now, 0.08);
      this.playerAirFilter.gain.setTargetAtTime(layerState.eq.airDb, now, 0.08);
    }
    if (this.playerInductionFilter) {
      this.playerInductionFilter.frequency.setTargetAtTime(layerState.inductionCutoffHz || 4800, now, 0.045);
    }
    if (this.playerBarkFilter) {
      if (layerState.eq) {
        this.playerBarkFilter.frequency.setTargetAtTime(layerState.eq.midFreq, now, 0.08);
        this.playerBarkFilter.Q.setTargetAtTime(layerState.eq.midQ, now, 0.08);
      }
      this.playerBarkFilter.gain.setTargetAtTime(layerState.exhaustBarkDb || 0, now, 0.055);
    }

    for (const key of ENGINE_LOOP_KEYS) {
      const node = this.playerLayers.get(key);
      if (!node) continue;
      const gainVal = key === 'overrun' ? overrunGain : (layerState.gains[key] || 0);
      const rateVal = key === 'overrun' ? (layerState.rates.overrun || layerState.rates.decel) : (layerState.rates[key] || 1);
      node.gain.gain.setTargetAtTime(gainVal * 0.35 * carGainMult, now, 0.04);
      node.src.playbackRate.setTargetAtTime(rateVal, now, 0.045);
    }

    const road = computeSurfaceAndRoadState({
      speedMs,
      slipRatio,
      handbrake,
      drifting,
      braking,
      offTrack,
      surfaceType,
      inTunnel,
    });

    const setSfx = (k, gainVal, rateVal = 1.0, tau = 0.05) => {
      const node = this.sfxLoops.get(k);
      if (!node) return;
      node.gain.gain.setTargetAtTime(gainVal, now, tau);
      node.src.playbackRate.setTargetAtTime(rateVal, now, tau);
    };

    setSfx('tyre_screech', road.screechGain * 0.30, road.screechRate, 0.055);
    setSfx('tyre_rolling', road.rollingGain * 0.24, road.rollingRate, 0.07);
    setSfx('kerb_rumble', road.kerbGain * 0.38, road.kerbRate, 0.035);
    setSfx('gravel_loop', road.gravelGain * 0.32, road.gravelRate, 0.06);
    setSfx('brake_rasp', road.brakeGain * 0.20, road.brakeRate, 0.055);
    setSfx('nitro_whoosh', boosting ? 0.24 : 0, boosting ? 1.0 + clamp(Math.abs(speedMs) / 80, 0, 0.22) : 1.0, 0.06);
    setSfx('tunnel_ambience', road.tunnelTarget * 0.18, 0.92 + clamp(Math.abs(speedMs) / 90, 0, 0.18), 0.16);

    // Controlled smooth concrete tunnel reverb send (dry engine remains completely clean and clear)
    const sendTarget = road.tunnelTarget > 0 ? 0.28 : 0;
    const wetTarget = road.tunnelTarget > 0 ? clamp(0.18 + road.tunnelTarget * 0.14, 0.18, 0.30) : 0;
    this.tunnelSend?.gain.setTargetAtTime(sendTarget, now, 0.16);
    this.tunnelWetGain?.gain.setTargetAtTime(wetTarget, now, 0.16);
  }

  /**
   * Updates positional audio (distance rolloff, air-absorption LPF, stereo pan, Doppler shift,
   * and multi-car mix budget) for AI and Multiplayer opponent vehicles.
   */
  updateAiVehicles({
    active = false,
    listenerPos,
    listenerRight,
    listenerVel,
    aiRacers = [],
  } = {}) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running') return;
    if (!aiRacers.length) {
      if (this._aiWasActive) {
        this._aiWasActive = false;
        const now0 = this.ctx.currentTime;
        for (const rig of this.aiVoices) {
          rig.masterGain.gain.setTargetAtTime(0, now0, 0.06);
        }
      }
      return;
    }
    this._ensureAiRigCount(aiRacers.length);
    this._refreshAiLoopBuffers(aiRacers);

    const now = this.ctx.currentTime;
    if (!active || !listenerPos) {
      if (!this._aiWasActive) return;
      this._aiWasActive = false;
      for (const rig of this.aiVoices) {
        rig.masterGain.gain.setTargetAtTime(0, now, 0.08);
      }
      return;
    }
    this._aiWasActive = true;

    const spatialList = [];
    let audibleNearby = 0;
    for (let i = 0; i < aiRacers.length; i += 1) {
      const racer = aiRacers[i];
      const v = racer?.vehicle;
      if (!v) {
        spatialList.push(null);
        continue;
      }
      const sp = computeSpatialAiParams({
        listenerPos,
        listenerRight,
        listenerVel,
        sourcePos: v.currPos,
        sourceVel: v.worldVel,
      });
      spatialList.push(sp);
      if (sp.audible) audibleNearby += 1;
    }
    // Prevent 5 packed cars from clipping or drowning out the player's engine
    const groupScale = computeRemoteVoiceMixScale(Math.min(4, audibleNearby));

    let audibleRendered = 0;
    for (let i = 0; i < aiRacers.length; i += 1) {
      const rig = this.aiVoices[i];
      const racer = aiRacers[i];
      const v = racer?.vehicle;
      const spatial = spatialList[i];
      if (!rig || !v || !spatial || !rig.lowSrc || !rig.highSrc) continue;

      if (!spatial.audible || (audibleRendered >= 4 && spatial.distance > 45)) {
        rig.masterGain.gain.setTargetAtTime(0, now, 0.09);
        continue;
      }
      audibleRendered += 1;

      const redline = racer.carSpec.redlineRpm || 8200;
      const refs = racer.carSpec.audioProfile?.layerRefRpms || { low: 2500, mid: 4500, high: 6500 };
      const normRpm = clamp((v.rpm - 950) / Math.max(1000, redline - 950), 0, 1);

      const bandIdle = clamp(1 - normRpm / 0.26, 0, 1);
      const bandLow = clamp(1 - Math.abs(normRpm - 0.22) / 0.34, 0, 1);
      const bandMid = clamp(1 - Math.abs(normRpm - 0.54) / 0.38, 0, 1);
      const bandHigh = clamp((normRpm - 0.52) / 0.48, 0, 1);

      rig.masterGain.gain.setTargetAtTime(spatial.gain * 0.32 * groupScale, now, 0.045);
      rig.lpFilter?.frequency.setTargetAtTime(spatial.airCutoffHz || 6000, now, 0.05);
      if (rig.panner?.pan) {
        rig.panner.pan.setTargetAtTime(spatial.pan, now, 0.045);
      }

      if (rig.idleSrc) {
        rig.idleGain.gain.setTargetAtTime(bandIdle * 0.85, now, 0.05);
        const rIdle = clamp((v.rpm / Math.max(700, refs.idle || 1250)) * spatial.doppler, 0.78, 1.32);
        rig.idleSrc.playbackRate.setTargetAtTime(rIdle, now, 0.05);
      }

      if (rig.idleLowSrc) {
        rig.idleLowGain.gain.setTargetAtTime(bandLow * 0.9, now, 0.05);
        rig.lowGain.gain.setTargetAtTime(bandMid * 0.95, now, 0.05);
        rig.highGain.gain.setTargetAtTime(bandHigh, now, 0.05);
        const rLow = clamp((v.rpm / Math.max(800, refs.low || 2500)) * spatial.doppler, 0.72, 1.32);
        const rMid = clamp((v.rpm / Math.max(1200, refs.mid || 4500)) * spatial.doppler, 0.72, 1.32);
        const rHigh = clamp((v.rpm / Math.max(1800, refs.high || 6500)) * spatial.doppler, 0.72, 1.32);
        rig.idleLowSrc.playbackRate.setTargetAtTime(rLow, now, 0.05);
        rig.lowSrc.playbackRate.setTargetAtTime(rMid, now, 0.05);
        rig.highSrc.playbackRate.setTargetAtTime(rHigh, now, 0.05);
      } else {
        rig.lowGain.gain.setTargetAtTime(clamp(1 - normRpm * 0.8, 0.15, 0.95), now, 0.05);
        rig.highGain.gain.setTargetAtTime(clamp(normRpm * 1.0, 0.1, 0.95), now, 0.05);
        const basePitch = clamp(0.78 + normRpm * 0.44, 0.76, 1.24);
        rig.lowSrc.playbackRate.setTargetAtTime(clamp(basePitch * spatial.doppler, 0.70, 1.38), now, 0.05);
        rig.highSrc.playbackRate.setTargetAtTime(clamp((basePitch * 0.96) * spatial.doppler, 0.70, 1.38), now, 0.05);
      }
    }
  }

  updateCrowdAmbience({ active = false, excitement = 0.25 } = {}) {
    if (!this.ready || !this.ctx || this.ctx.state !== 'running') return;
    if (this._crowdWasActive === active && Math.abs((this._lastCrowdExcite ?? -1) - excitement) < 0.03) return;
    this._crowdWasActive = active;
    this._lastCrowdExcite = excitement;
    this._ensureSfxLoopNodes();
    const node = this.sfxLoops.get('crowd_ambience');
    if (!node) return;
    const now = this.ctx.currentTime;
    const target = active ? clamp(0.03 + excitement * 0.11, 0, 0.16) : 0;
    node.gain.gain.setTargetAtTime(target, now, 0.25);
  }

  pauseAudio() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    try {
      this.ctx.suspend?.()?.catch?.(() => {});
    } catch {
      // Ignore browser AudioContext suspend errors
    }
  }

  resumeAudio() {
    if (!this.ctx || this.ctx.state !== 'suspended') return;
    try {
      this.ctx.resume?.()?.catch?.(() => {});
    } catch {
      // Ignore browser AudioContext resume errors
    }
  }
}
