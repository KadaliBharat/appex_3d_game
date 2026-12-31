import * as THREE from 'three';
import './style.css';
import { createRenderEngine } from './core/engine.js';
import { stepFixedAccumulator } from './core/fixedTimestep.js';
import { InputController } from './core/input.js';
import { RaceAudioEngine } from './audio/audioEngine.js';
import { CameraRig } from './cameras/cameraRig.js';
import { createCircuit, getTrackPreset } from './tracks/circuit.js';
import { preloadForestAssets } from './tracks/forestEnvironment.js';
import { createCarPaintFlakeNormalMap, loadCircuitPBRTextures } from './tracks/pbrTextures.js';
import {
  createSportsCar,
  disposeCarInstance,
  ensureVehicleLoaded,
  preloadEssentialVehicleModels,
  preloadRemainingVehicleModels,
  preloadVehicleModels,
  updateCarVisual,
} from './vehicles/carBuilder.js';
import { createTireSmokeSystem } from './vehicles/smokeSystem.js';
import { AI_DRIVER_NAMES, SPORTS_CARS, getCarSpec } from './vehicles/carSpecs.js';
import { createPhysicsWorld } from './physics/physicsWorld.js';
import { AIRacerController } from './ai/aiDriver.js';
import { RACE_STATES, RaceManager } from './race/raceManager.js';
import { MultiplayerNetworkClient } from './multiplayer/networkClient.js';
import { RemoteCarRegistry } from './multiplayer/remoteCarRegistry.js';
import { MultiplayerRaceController } from './multiplayer/multiplayerRaceController.js';
import { GameHUD, formatRaceTime } from './ui/hud.js';

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _listenerRight = new THREE.Vector3();
const _camFwd = new THREE.Vector3();

async function bootstrap() {
  const canvas = document.getElementById('race-canvas');
  const uiRoot = document.getElementById('ui-root');
  const webglError = document.getElementById('webgl-error');

  const params = new URLSearchParams(window.location.search);
  const camShowcase = params.get('cam') || (params.has('showcase') ? 'grid' : '');
  const isShowcase = Boolean(camShowcase);
  if (isShowcase && uiRoot) {
    uiRoot.style.display = 'none';
  }
  const initialLighting = params.get('night') === '1' ? 'night' : params.get('sunset') === '1' ? 'sunset' : 'daylight';
  const debugTrack = params.get('debugTrack') === '1';
  const audio = new RaceAudioEngine();
  let engine = null;
  let hud = null;
  let physics = null;
  let circuit = null;
  let raceManager = null;
  let cameraRig = null;
  let pbrTextures = null;
  let flakeNormalMap = null;
  let activeTrackId = getTrackPreset(params.get('track')).id;
  let trackSwapToken = 0;
  let carSwapToken = 0;
  let input = null;

  const simTiming = { accumulator: 0 };
  let prevPerfNow = performance.now();

  function resetFrameTiming() {
    prevPerfNow = performance.now();
    simTiming.accumulator = 0;
    pausedRenderAcc = 0;
  }

  function silenceAndSuspendGameplayAudio() {
    audio.updateEngine({ active: false });
    audio.updateAiVehicles({ active: false, aiRacers });
    audio.updateCrowdAmbience({ active: false });
    audio.pauseAudio?.();
  }

  function clearAllInputs() {
    input?.clearKeys?.();
    hud?.clearTouchUi?.();
  }

  function pauseForBackground() {
    if (isMultiplayerActive()) {
      if (mpPaused) return false;
      if (mpRaceCtrl.state === RACE_STATES.RACING || mpRaceCtrl.state === RACE_STATES.COUNTDOWN) {
        mpPaused = true;
        clearAllInputs();
        resetFrameTiming();
        silenceAndSuspendGameplayAudio();
        hud.showPause(true, { isMultiplayer: true, reason: 'background' });
        return true;
      }
      return false;
    }
    if (!raceManager) return false;
    // Never pause garage/menu/results; never duplicate pause if already paused
    if (raceManager.state !== RACE_STATES.RACING && raceManager.state !== RACE_STATES.COUNTDOWN) {
      return false;
    }
    clearAllInputs();
    raceManager.pause();
    resetFrameTiming();
    silenceAndSuspendGameplayAudio();
    hud.showPause(true, { reason: 'background' });
    return true;
  }

  function handlePauseToggle() {
    if (isMultiplayerActive()) {
      if (mpRaceCtrl.state === RACE_STATES.RACING || mpRaceCtrl.state === RACE_STATES.COUNTDOWN) {
        mpPaused = !mpPaused;
        if (mpPaused) {
          clearAllInputs();
          resetFrameTiming();
          silenceAndSuspendGameplayAudio();
        } else {
          resetFrameTiming();
          audio.resumeAudio?.();
        }
        hud.showPause(mpPaused, { isMultiplayer: true });
      }
      return;
    }
    if (raceManager?.state === RACE_STATES.RACING || raceManager?.state === RACE_STATES.COUNTDOWN) {
      clearAllInputs();
      raceManager.pause();
      resetFrameTiming();
      silenceAndSuspendGameplayAudio();
      hud.showPause(true);
    } else if (raceManager?.state === RACE_STATES.PAUSED) {
      resetFrameTiming();
      audio.resumeAudio?.();
      raceManager.resume();
      hud.showPause(false);
    }
  }

  hud = new GameHUD(uiRoot, {
    async onCarChange(carId, color) {
      audio.setPlayerCar(carId);
      const token = ++carSwapToken;
      await ensureVehicleLoaded(carId, { includeLods: false });
      if (token !== carSwapToken) return;
      rebuildGridWithSelection(carId, color, hud.selectedSetup);
    },
    onSetupChange(setup) {
      if (playerRacer) {
        playerRacer.setup = setup;
        playerRacer.vehicle?.applySetup?.(setup);
        playerRacer.mesh?.userData?.applySetupVisual?.(setup);
      }
    },
    onColorChange(color) {
      if (playerRacer) {
        playerRacer.paintHex = color;
        playerRacer.mesh.userData?.setPaintColor?.(color);
      }
    },
    async onTrackChange(trackId) {
      if (!engine || !pbrTextures || trackId === activeTrackId) return;
      await switchTrack(trackId);
    },
    onQualityChange(q) {
      engine?.setQuality(q);
      circuit?.setQuality?.(q);
    },
    onMenuCamChange() {},
    onLightingChange(mode) {
      engine?.setLightingMode?.(mode);
      circuit?.setWeatherState?.({ lightingMode: mode });
      remoteRegistry.setSunsetMode(mode === 'sunset' || mode === 'night');
    },
    onTractionToggle() {
      if (!physics) return;
      const next = physics.setTractionControl(!physics.getTractionControl());
      hud.setTractionLabel(next);
    },
    onHeadlightsToggle() {
      headlightsOn = !headlightsOn;
      hud.setHeadlightsLabel(headlightsOn);
      if (playerRacer?.vehicle) {
        playerRacer.vehicle.headlightsOn = headlightsOn;
      }
      if (raceManager?.state === RACE_STATES.RACING || isMultiplayerActive()) {
        hud.showLapToast(headlightsOn ? 'HEADLIGHTS ON' : 'HEADLIGHTS OFF');
      }
    },
    onMuteToggle() {
      const m = audio.toggleMute();
      hud.setMuteLabel(m);
    },
    onVolumeChange(vols) {
      audio.setVolumes(vols);
    },
    async onStartRace({ carId, color, totalLaps, trackId, setup }) {
      audio.unlock(carId);
      await ensureVehicleLoaded(carId, { includeLods: false });
      if (trackId && trackId !== activeTrackId) {
        await switchTrack(trackId);
      }
      startRace(carId, color, totalLaps, setup || hud.selectedSetup);
      audio.triggerEngineStart(carId);
    },
    onPauseToggle() {
      handlePauseToggle();
    },
    onResume() {
      if (isMultiplayerActive()) {
        if (!mpPaused) return;
        mpPaused = false;
        resetFrameTiming();
        audio.resumeAudio?.();
        audio.unlock(activeCarId);
        hud.showPause(false);
        return;
      }
      audio.resumeAudio?.();
      audio.unlock(activeCarId);
      resetFrameTiming();
      raceManager?.resume();
      hud.showPause(false);
    },
    onRestart() {
      if (isMultiplayerActive()) {
        if (!mpPaused) return;
        mpPaused = false;
        resetFrameTiming();
        audio.resumeAudio?.();
        hud.showPause(false);
        return;
      }
      clearAllInputs();
      resetFrameTiming();
      audio.resumeAudio?.();
      audio.unlock(hud.selectedCarId);
      hud.showPause(false);
      startRace(hud.selectedCarId, hud.selectedColor, hud.selectedLaps, hud.selectedSetup);
      audio.triggerEngineStart(hud.selectedCarId);
    },
    onExitMenu() {
      if (isMultiplayerActive()) {
        mpPaused = false;
        hud.showPause(false);
        leaveMultiplayerRoom();
        return;
      }
      returnToMenu();
    },
    onModeSelect(mode) {
      if (mode === 'single' || mode === 'mode') {
        if (mpClient?.room) {
          leaveMultiplayerRoom();
        } else {
          sessionMode = mode === 'single' ? 'single' : 'mode';
        }
      } else if (mode === 'multiplayer') {
        sessionMode = 'multiplayer';
      }
    },
    async onMpCreateRoom({ nickname, carId, paintHex, totalLaps, trackId, setup }) {
      audio.unlock(carId);
      try {
        const [, res] = await Promise.all([
          ensureVehicleLoaded(carId, { includeLods: false }),
          mpClient.createRoom({ nickname, carId, paintHex, totalLaps, trackId, setup }),
        ]);
        if (res?.room?.trackId && res.room.trackId !== activeTrackId) {
          await switchTrack(res.room.trackId);
        }
        sessionMode = 'multiplayer';
        rebuildGridWithSelection(carId, paintHex, setup);
        hud.updateLobby(mpClient.room, mpClient.playerId, {
          status: mpClient.status,
          pingMs: mpClient.pingMs,
        });
        hud.showScreen('mp-lobby');
      } catch (err) {
        hud.showPortalError(err.message);
      }
    },
    async onMpJoinRoom({ roomId, nickname, carId, paintHex, setup }) {
      audio.unlock(carId);
      try {
        const [, res] = await Promise.all([
          ensureVehicleLoaded(carId, { includeLods: false }),
          mpClient.joinRoom({ roomId, nickname, carId, paintHex, setup }),
        ]);
        if (res?.room?.trackId && res.room.trackId !== activeTrackId) {
          await switchTrack(res.room.trackId);
        }
        sessionMode = 'multiplayer';
        rebuildGridWithSelection(carId, paintHex, setup);
        hud.updateLobby(res.room, res.playerId, {
          status: mpClient.status,
          pingMs: mpClient.pingMs,
        });
        if (res.room.state === 'countdown' || res.room.state === 'racing') {
          await beginMultiplayerRace({
            room: res.room,
            raceStartTimestamp: res.room.raceStartTimestamp,
            raceSnapshot: res.raceSnapshot,
          });
        } else {
          hud.showScreen('mp-lobby');
        }
      } catch (err) {
        hud.showPortalError(err.message);
      }
    },
    async onMpLeaveRoom() {
      await leaveMultiplayerRoom();
    },
    async onMpSelectCar({ carId, paintHex, setup }) {
      try {
        const token = ++carSwapToken;
        await ensureVehicleLoaded(carId, { includeLods: false });
        if (token === carSwapToken) {
          rebuildGridWithSelection(carId, paintHex, setup);
        }
        const room = await mpClient.selectCar({ carId, paintHex, setup });
        hud.updateLobby(room, mpClient.playerId, {
          status: mpClient.status,
          pingMs: mpClient.pingMs,
        });
      } catch (err) {
        hud.showLobbyNotice(err.message);
      }
    },
    async onMpToggleReady() {
      audio.unlock(hud.selectedCarId);
      try {
        const me = mpClient.room?.players?.find((p) => p.playerId === mpClient.playerId);
        const room = await mpClient.setReady(!(me?.ready));
        hud.updateLobby(room, mpClient.playerId, {
          status: mpClient.status,
          pingMs: mpClient.pingMs,
        });
      } catch (err) {
        hud.showLobbyNotice(err.message);
      }
    },
    async onMpUpdateSettings({ totalLaps, trackId }) {
      try {
        const room = await mpClient.updateSettings({ totalLaps, trackId });
        if (room?.trackId && room.trackId !== activeTrackId) {
          await switchTrack(room.trackId);
        }
        hud.updateLobby(room, mpClient.playerId, {
          status: mpClient.status,
          pingMs: mpClient.pingMs,
        });
      } catch (err) {
        hud.showLobbyNotice(err.message);
      }
    },
    async onMpStartRace() {
      try {
        await mpClient.startRace();
      } catch (err) {
        hud.showLobbyNotice(err.message);
      }
    },
    async onMpRaceAgain() {
      try {
        await mpClient.raceAgain();
      } catch (err) {
        hud.showLobbyNotice(err.message);
      }
    },
    async onMpReturnLobby() {
      try {
        await mpClient.returnToLobby();
      } catch (err) {
        hud.showLobbyNotice(err.message);
      }
    },
  });
  hud.setMuteLabel(audio.muted);
  hud.setVolumeValues(audio.getVolumes());

  hud.setLoadingProgress(0.08, 'Initializing WebGL2 Engine...');
  engine = createRenderEngine(canvas, hud.selectedQuality);
  engine?.setOnAdaptiveChange?.((tier) => {
    circuit?.setAdaptiveTier?.(tier);
  });
  if (circuit?.setQuality) circuit.setQuality(hud.selectedQuality);
  if (!engine) {
    document.getElementById('loading-overlay')?.classList.add('hidden');
    webglError?.classList.remove('hidden');
    return;
  }

  const nextFrame = () =>
    Promise.race([
      new Promise((r) => window.requestAnimationFrame(r)),
      new Promise((r) => setTimeout(r, 32)),
    ]);

  hud.setLoadingProgress(0.18, 'Loading Circuit Textures & Forest GLBs...');
  await nextFrame();
  const [loadedPbr] = await Promise.all([
    loadCircuitPBRTextures(),
    preloadForestAssets((frac) => {
      hud.setLoadingProgress(0.18 + frac * 0.18, 'Loading Circuit Textures & Forest GLBs...');
    }),
  ]);
  pbrTextures = loadedPbr;

  hud.setLoadingProgress(0.38, 'Building Grand Prix Circuit & Scenery...');
  await nextFrame();
  circuit = createCircuit(engine.scene, pbrTextures, activeTrackId, { isIntegratedGpu: engine.isIntegratedGpu() });
  circuit.setQuality?.(hud.selectedQuality);
  if (debugTrack) circuit.setTrackDebugMode?.(true);
  flakeNormalMap = createCarPaintFlakeNormalMap(128);

  hud.setLoadingProgress(0.55, 'Loading Sports Car GLB Models...');
  if (isShowcase) {
    await preloadVehicleModels((frac) => {
      hud.setLoadingProgress(0.55 + frac * 0.25, 'Loading Sports Car GLB Models...');
    });
  } else {
    await preloadEssentialVehicleModels(SPORTS_CARS[0].id, (frac) => {
      hud.setLoadingProgress(0.55 + frac * 0.25, 'Loading Sports Car GLB Models...');
    });
    window.setTimeout(() => {
      preloadRemainingVehicleModels({
        isPaused: () =>
          raceManager &&
          (raceManager.state === RACE_STATES.COUNTDOWN || raceManager.state === RACE_STATES.RACING),
      }).catch(() => {});
    }, 120);
  }

  hud.setLoadingProgress(0.84, 'Initializing Rapier3D Physics World...');
  await nextFrame();
  const physicsOpts = {
    onVehicleRecover(recoveredVehicle) {
      if (playerRacer && recoveredVehicle === playerRacer.vehicle) {
        hud.showLapToast('VEHICLE RECOVERED');
      }
    },
  };
  physics = await createPhysicsWorld(circuit, physicsOpts);
  hud.setTractionLabel(physics.getTractionControl());
  hud.selectedTrackId = activeTrackId;
  hud.root.querySelectorAll('[data-track-id]').forEach((b) => {
    b.classList.toggle('active', b.dataset.trackId === activeTrackId);
  });
  hud.setTrackName(circuit.preset.name);
  hud.updateMenuCircuitPreview(circuit);
  if (initialLighting === 'sunset' || initialLighting === 'night') {
    engine.setLightingMode(initialLighting);
    circuit.setWeatherState?.({ lightingMode: initialLighting });
  }

  cameraRig = new CameraRig(engine.camera);
  raceManager = new RaceManager(circuit, { totalLaps: 3 });
  const tireSmoke = createTireSmokeSystem(engine.scene);

  let racers = [];
  let aiRacers = [];
  let aiControllers = [];
  let playerRacer = null;
  let lastCountdownMark = null;
  let resultsShownForRace = false;
  let activeCarId = SPORTS_CARS[0].id;
  let activeColor = SPORTS_CARS[0].defaultColor;
  let headlightsOn = true;
  let lastPlayerGear = 1;
  let collisionAudioCooldown = 0;
  let countdownRevRpm = 950;

  let sessionMode = 'single'; // Single-player session mode
  let mpPaused = false;
  let lastMpState = RACE_STATES.MENU;
  let obscuredMenuAcc = 0;
  let menuPadCooldown = 0;
  let pausedRenderAcc = 0;
  const remoteRegistry = new RemoteCarRegistry(engine.scene, flakeNormalMap, physics);
  remoteRegistry.setSunsetMode(initialLighting === 'sunset' || initialLighting === 'night');
  const mpRaceCtrl = new MultiplayerRaceController({
    circuit,
    networkClient: null, // assigned immediately below
    remoteRegistry,
  });

  function isMultiplayerActive() {
    return sessionMode === 'multiplayer' && mpRaceCtrl.state !== RACE_STATES.MENU;
  }

  function spawnLocalOnlyPlayer(carId, paintHex, gridIdx = 0, setup = hud.selectedSetup) {
    clearGrid();
    activeCarId = carId;
    activeColor = paintHex;
    const spec = getCarSpec(carId);
    const slot = circuit.gridSlots[gridIdx % circuit.gridSlots.length] || circuit.gridSlots[0];
    const mesh = createSportsCar(spec.id, {
      color: paintHex,
      flakeNormalMap,
      useLod: false,
      setup,
    });
    mesh.position.set(slot.x, slot.y, slot.z);
    mesh.rotation.y = slot.yaw;
    engine.scene.add(mesh);

    const vehicle = physics.addVehicle(spec, slot, setup);
    vehicle.headlightsOn = headlightsOn;
    const racerObj = {
      id: mpClient.playerId || `${spec.id}_${gridIdx}`,
      name: mpClient.session?.nickname || 'YOU',
      carSpec: spec,
      paintHex,
      isPlayer: true,
      slot,
      mesh,
      vehicle,
    };
    racers = [racerObj];
    aiRacers = [];
    aiControllers = [];
    playerRacer = racerObj;
    return racerObj;
  }

  async function beginMultiplayerRace({ room, raceStartTimestamp, raceSnapshot }) {
    if (room?.trackId && room.trackId !== activeTrackId) {
      await switchTrack(room.trackId);
    }
    sessionMode = 'multiplayer';
    mpPaused = false;
    hud.showPause(false);
    remoteRegistry.clear();

    const myId = mpClient.playerId;
    const list = raceSnapshot?.players || room.players || [];
    const me = list.find((p) => p.playerId === myId) || room.players?.find((p) => p.playerId === myId);
    const carId = me?.carId || hud.selectedCarId;
    const paintHex = me?.paintHex ?? hud.selectedColor;
    const carSetup = me?.setup || hud.selectedSetup;
    const gridIdx = me?.gridIndex ?? 0;

    spawnLocalOnlyPlayer(carId, paintHex, gridIdx, carSetup);
    mpRaceCtrl.circuit = circuit;
    mpRaceCtrl.startSession({ room, raceStartTimestamp, playersSnapshot: list });
    remoteRegistry.upsertFromSnapshot(list, myId, circuit.gridSlots, mpClient.getServerNow());

    lastCountdownMark = null;
    lastMpState = RACE_STATES.COUNTDOWN;
    lastPlayerGear = 1;
    countdownRevRpm = 950;
    collisionAudioCooldown = 0;
    hud.toggleFullMap(false);
    hud.minimapBounds = null;
    audio.unlock(carId);
    audio.triggerEngineStart(carId);

    if (playerRacer) {
      cameraRig.setMode(0);
      cameraRig.snap(playerRacer.mesh, circuit.getGroundHeightAt);
      hud.setCameraLabel(cameraRig.getModeLabel());
      engine.updateShadowFocus(playerRacer.slot.x, playerRacer.slot.z);
      engine.setDynamicReflectionTarget?.(playerRacer.mesh, playerRacer.mesh.userData?.reflectionMats || []);
    }
    engine.registerDynamicCarRoots?.([
      ...(playerRacer ? [playerRacer.mesh] : []),
      ...remoteRegistry.getRacers().map((r) => r.mesh),
    ]);
    engine.syncCsmMaterials?.();
    engine.invalidateShadows();
    circuit.prewarmShaders?.(engine.renderer, engine.camera);
    engine.compileScene?.();
    hud.updateRaceTelemetry(mpRaceCtrl.getSnapshot(playerRacer), circuit, 0);
    hud.showScreen('race');
  }

  async function leaveMultiplayerRoom() {
    mpPaused = false;
    mpRaceCtrl.state = RACE_STATES.MENU;
    lastMpState = RACE_STATES.MENU;
    remoteRegistry.clear();
    await mpClient.leaveRoom();
    audio.triggerEngineStop(activeCarId);
    audio.updateEngine({ active: false });
    audio.updateAiVehicles({ active: false, aiRacers: [] });
    audio.updateCrowdAmbience({ active: false });
    sessionMode = 'multiplayer';
    buildGrid(hud.selectedCarId, hud.selectedColor, hud.selectedSetup);
    hud.showScreen('mp-portal');
  }

  const mpClient = new MultiplayerNetworkClient({
    onStatusChange(statusInfo) {
      hud.setNetworkStatus(statusInfo);
      if (mpClient.room && hud.screenMode === 'mp-lobby') {
        hud.updateLobby(mpClient.room, mpClient.playerId, statusInfo);
      }
    },
    async onRoomState(room, meta = {}) {
      if (room?.trackId && room.trackId !== activeTrackId && sessionMode === 'multiplayer') {
        await switchTrack(room.trackId);
      }
      hud.updateLobby(room, mpClient.playerId, {
        status: mpClient.status,
        pingMs: mpClient.pingMs,
        jitterMs: Math.round(Math.max(mpClient.rttJitterMs || 0, mpClient.netStats?.packetJitterMs || 0)),
      });
      if (meta.reconnected) {
        sessionMode = 'multiplayer';
        const me = room.players?.find((p) => p.playerId === mpClient.playerId);
        if ((room.state === 'countdown' || room.state === 'racing') && meta.raceSnapshot) {
          if (mpRaceCtrl.state === RACE_STATES.MENU) {
            await beginMultiplayerRace({
              room,
              raceStartTimestamp: room.raceStartTimestamp,
              raceSnapshot: meta.raceSnapshot,
            });
          } else {
            mpRaceCtrl.onServerRaceState(meta.raceSnapshot, circuit.gridSlots);
          }
        } else if (room.state === 'lobby') {
          if (me) rebuildGridWithSelection(me.carId, me.paintHex, me.setup);
          hud.showScreen('mp-lobby');
        }
      }
    },
    onNotice(notice) {
      if (notice?.type === 'host_transfer' && notice.newHostNickname) {
        const msg = `${notice.nickname || 'Previous host'} disconnected — ${notice.newHostNickname} is now Host.`;
        if (hud.screenMode === 'mp-lobby') hud.showLobbyNotice(msg);
        else hud.showLapToast(msg);
      } else if (notice?.type === 'player_disconnected' && notice.nickname) {
        const msg = `${notice.nickname} disconnected from the room.`;
        if (hud.screenMode === 'mp-lobby') hud.showLobbyNotice(msg);
        else hud.showLapToast(msg);
      }
    },
    async onCountdown(payload) {
      if (!circuit) return;
      await beginMultiplayerRace(payload);
    },
    onRaceStarted(payload) {
      mpRaceCtrl.onServerStarted(payload);
    },
    onRaceState(payload) {
      if (isMultiplayerActive()) {
        mpRaceCtrl.onServerRaceState(payload, circuit.gridSlots);
      }
    },
    onCollision(payload) {
      if (!isMultiplayerActive() || !playerRacer?.vehicle || !physics) return;
      const strength = physics.applyExternalCollisionImpulse(playerRacer.vehicle, payload);
      if (strength > 1.8 && !mpPaused) {
        if (collisionAudioCooldown <= 0) {
          audio.playCollision(Math.max(7.5, strength));
          collisionAudioCooldown = 0.22;
        }
        cameraRig.triggerShake(strength + 2.5);
        const pt = playerRacer.vehicle.chassisBody.translation();
        tireSmoke.emitImpactBurst?.(
          pt.x - (payload.nx || 0) * 1.4,
          pt.y + 0.5,
          pt.z - (payload.nz || 0) * 1.4,
          strength
        );
      }
    },
    onRaceResults(payload) {
      mpRaceCtrl.onServerResults(payload, circuit.gridSlots);
      if (sessionMode === 'multiplayer') {
        mpPaused = false;
        hud.showPause(false);
        hud.showMultiplayerResults(payload, {
          myPlayerId: mpClient.playerId,
          hostId: mpClient.room?.hostId,
        });
      }
    },
    onLobbyReturned({ room }) {
      mpPaused = false;
      mpRaceCtrl.state = RACE_STATES.MENU;
      lastMpState = RACE_STATES.MENU;
      remoteRegistry.clear();
      audio.triggerEngineStop(activeCarId);
      audio.updateEngine({ active: false });
      audio.updateAiVehicles({ active: false, aiRacers: [] });
      audio.updateCrowdAmbience({ active: false });
      buildGrid(hud.selectedCarId, hud.selectedColor, hud.selectedSetup);
      hud.updateLobby(room, mpClient.playerId, { status: mpClient.status, pingMs: mpClient.pingMs });
      hud.showScreen('mp-lobby');
    },
    onConnectionLost(msg) {
      if (sessionMode === 'multiplayer') {
        hud.showPortalError(msg);
      }
    },
  });
  mpRaceCtrl.networkClient = mpClient;

  function clearGrid() {
    for (const r of racers) {
      engine.scene.remove(r.mesh);
      disposeCarInstance(r.mesh);
      if (r.vehicle && physics) {
        physics.removeVehicle(r.vehicle);
      }
    }
    racers = [];
    aiRacers = [];
    aiControllers = [];
    playerRacer = null;
  }

  async function switchTrack(trackId) {
    const token = ++trackSwapToken;
    activeTrackId = trackId;
    clearGrid();
    if (physics) {
      physics.destroy();
      physics = null;
    }
    if (circuit) {
      circuit.dispose?.();
      circuit = null;
    }
    const nextCircuit = createCircuit(engine.scene, pbrTextures, trackId, { isIntegratedGpu: engine.isIntegratedGpu() });
    if (debugTrack) nextCircuit.setTrackDebugMode?.(true);
    const nextPhysics = await createPhysicsWorld(nextCircuit, physicsOpts);
    if (token !== trackSwapToken) {
      nextPhysics.destroy();
      nextCircuit.dispose?.();
      return;
    }
    circuit = nextCircuit;
    physics = nextPhysics;
    if (circuit?.preset?.hasHyderabadOrr && engine.camera.far < 2800) {
      engine.camera.far = 2800;
      engine.camera.updateProjectionMatrix();
    }
    remoteRegistry.setPhysicsWorld(physics);
    mpRaceCtrl.circuit = circuit;
    raceManager = new RaceManager(circuit, { totalLaps: hud.selectedLaps });
    hud.minimapBounds = null;
    hud.selectedTrackId = trackId;
    hud.root.querySelectorAll('[data-track-id]').forEach((b) => {
      b.classList.toggle('active', b.dataset.trackId === trackId);
    });
    hud.setTrackName(circuit.preset.name);
    hud.setPersonalBestTrack?.(trackId);
    hud.updateMenuCircuitPreview(circuit);
    hud.setTractionLabel(physics.getTractionControl());
    circuit.setQuality?.(hud.selectedQuality);
    circuit.setAdaptiveTier?.(engine.getRenderStats?.().adaptiveTier || 0);
    circuit.setWeatherState?.({ lightingMode: engine.getLightingMode() });
    buildGrid(hud.selectedCarId, hud.selectedColor, hud.selectedSetup);
  }

  function buildGrid(carId, paintHex, setup = hud.selectedSetup) {
    clearGrid();
    activeCarId = carId;
    activeColor = paintHex;

    const playerSpec = getCarSpec(carId);
    const aiPool = SPORTS_CARS.filter((c) => c.id !== carId);
    const lineup = [
      { spec: playerSpec, isPlayer: true, name: 'PLAYER', color: paintHex, setup },
      ...aiPool.slice(0, 5).map((spec, idx) => ({
        spec,
        isPlayer: false,
        name: AI_DRIVER_NAMES[idx % AI_DRIVER_NAMES.length],
        color: spec.defaultColor,
        setup: null,
      })),
    ];

    lineup.forEach((entry, slotIdx) => {
      const slot = circuit.gridSlots[slotIdx];
      const aiDistances =
        hud.selectedQuality === 'low' ||
        engine.isIntegratedGpu?.() ||
        (engine.getRenderStats?.().adaptiveTier || 0) >= 2
          ? [0, 6, 15]
          : [0, 10, 24];
      const mesh = createSportsCar(entry.spec.id, {
        color: entry.color,
        flakeNormalMap,
        useLod: !entry.isPlayer && camShowcase !== 'grid',
        lodDistances: !entry.isPlayer ? aiDistances : null,
        setup: entry.setup,
      });
      mesh.position.set(slot.x, slot.y, slot.z);
      mesh.rotation.y = slot.yaw;
      engine.scene.add(mesh);

      const vehicle = physics.addVehicle(entry.spec, slot, entry.setup);
      vehicle.headlightsOn = entry.isPlayer ? headlightsOn : true;
      const racerObj = {
        id: `${entry.spec.id}_${slotIdx}`,
        name: entry.name,
        carSpec: entry.spec,
        paintHex: entry.color,
        setup: entry.setup,
        isPlayer: entry.isPlayer,
        slot,
        mesh,
        vehicle,
      };
      racers.push(racerObj);

      if (entry.isPlayer) {
        playerRacer = racerObj;
      } else {
        aiRacers.push(racerObj);
        aiControllers.push(new AIRacerController(vehicle, circuit, slotIdx - 1));
      }
    });

    raceManager.setupGrid(racers);
    engine.registerDynamicCarRoots?.(racers.map((r) => r.mesh));
    if (playerRacer) {
      cameraRig.snap(playerRacer.mesh, circuit.getGroundHeightAt);
      engine.updateShadowFocus(playerRacer.slot.x, playerRacer.slot.z);
      engine.setDynamicReflectionTarget?.(playerRacer.mesh, playerRacer.mesh.userData?.reflectionMats || []);
    }
    engine.syncCsmMaterials?.();
    engine.invalidateShadows();
    // Pre-warm all AI LOD meshes & hidden car effects (exhaust flames) across both GP & Daytona track loads
    const lodRestore = [];
    const lodAutoRestore = [];
    const frustumRestore = [];
    engine.scene.traverse((obj) => {
      if (obj.isLOD) {
        if (obj.autoUpdate) {
          lodAutoRestore.push(obj);
          obj.autoUpdate = false;
        }
        for (const ch of obj.children) {
          if (!ch.visible) {
            lodRestore.push(ch);
            ch.visible = true;
          }
          ch.traverse((sub) => {
            if ((sub.isMesh || sub.isInstancedMesh) && sub.frustumCulled) {
              frustumRestore.push(sub);
              sub.frustumCulled = false;
            }
          });
        }
      } else if (obj.name && obj.name.startsWith('exhaust_flame_') && !obj.visible) {
        lodRestore.push(obj);
        obj.visible = true;
        obj.traverse((sub) => {
          if ((sub.isMesh || sub.isInstancedMesh) && sub.frustumCulled) {
            frustumRestore.push(sub);
            sub.frustumCulled = false;
          }
        });
      }
    });
    try {
      engine.renderer.compile(engine.scene, engine.camera);
      circuit.prewarmShaders?.(engine.renderer, engine.camera);
    } finally {
      for (const sub of frustumRestore) sub.frustumCulled = true;
      for (const ch of lodRestore) ch.visible = false;
      for (const obj of lodAutoRestore) obj.autoUpdate = true;
    }
    hud.updateRaceTelemetry(raceManager.getSnapshot(), circuit, 0);
  }

  function rebuildGridWithSelection(carId, color, setup = hud.selectedSetup) {
    if (carId === activeCarId && playerRacer) {
      activeColor = color;
      playerRacer.paintHex = color;
      playerRacer.setup = setup;
      playerRacer.mesh.userData?.setPaintColor?.(color);
      if (setup) {
        playerRacer.vehicle?.applySetup?.(setup);
        playerRacer.mesh.userData?.applySetupVisual?.(setup);
      }
      return;
    }
    buildGrid(carId, color, setup);
  }

  function startRace(carId, color, totalLaps, setup = hud.selectedSetup) {
    if (carId !== activeCarId || color !== activeColor) {
      buildGrid(carId, color, setup);
    } else {
      racers.forEach((r) => {
        if (r.mesh) r.mesh.visible = true;
        if (r.isPlayer && setup) {
          r.vehicle.applySetup?.(setup);
          r.mesh.userData?.applySetupVisual?.(setup);
        }
        r.vehicle.resetToPose(r.slot);
        r.vehicle.headlightsOn = r.isPlayer ? headlightsOn : true;
        r.mesh.position.set(r.slot.x, r.slot.y, r.slot.z);
        r.mesh.rotation.set(0, r.slot.yaw, 0);
      });
      aiControllers.forEach((ai, i) => ai.reset(racers[i + 1].slot));
    }

    input?.clearKeys?.();
    tireSmoke?.clear?.();
    hud.resetRaceUi?.();
    simTiming.accumulator = 0;
    pausedRenderAcc = 0;
    lastState = RACE_STATES.MENU;
    lastCountdownMark = null;
    resultsShownForRace = false;
    lastPlayerGear = 1;
    countdownRevRpm = 950;
    collisionAudioCooldown = 0;
    raceManager.startCountdown(totalLaps);
    if (playerRacer) {
      cameraRig.shakeAmplitude = 0;
      cameraRig.setMode(0);
      cameraRig.snap(playerRacer.mesh, circuit.getGroundHeightAt);
      hud.setCameraLabel(cameraRig.getModeLabel());
    }
    hud.updateRaceTelemetry(raceManager.getSnapshot(), circuit, 0);
    hud.showScreen('race');
  }

  function returnToMenu() {
    input?.clearKeys?.();
    tireSmoke?.clear?.();
    hud.resetRaceUi?.();
    hud.showPause(false);
    simTiming.accumulator = 0;
    pausedRenderAcc = 0;
    lastState = RACE_STATES.MENU;
    resultsShownForRace = false;
    lastCountdownMark = null;
    raceManager.state = RACE_STATES.MENU;
    audio.triggerEngineStop(activeCarId);
    audio.updateEngine({ active: false });
    audio.updateAiVehicles({ active: false, aiRacers });
    audio.updateCrowdAmbience({ active: false });
    buildGrid(hud.selectedCarId, hud.selectedColor, hud.selectedSetup);
    hud.showScreen('menu');
  }

  hud.setLoadingProgress(0.92, 'Spawning Grid & Compiling Shaders...');
  await nextFrame();
  buildGrid(hud.selectedCarId, hud.selectedColor, hud.selectedSetup);
  engine.invalidateShadows();

  input = new InputController({
    onCameraToggle() {
      const mode = cameraRig.cycleMode();
      hud.setCameraLabel(mode.label);
    },
    onCameraSelect(idx) {
      const mode = cameraRig.setMode(idx);
      hud.setCameraLabel(mode.label);
    },
      onReset() {
      const canResetSingle = raceManager.state === RACE_STATES.RACING;
      const canResetMp = isMultiplayerActive() && mpRaceCtrl.state === RACE_STATES.RACING && !mpRaceCtrl.local.finished;
      if ((!canResetSingle && !canResetMp) || !playerRacer) return;
      const t = playerRacer.vehicle.chassisBody.translation();
      const nearest = circuit.getNearestSample(t.x, t.z);
      const s = nearest.sample;
      playerRacer.vehicle.resetToPose({
        x: s.point.x,
        y: s.point.y + 0.1,
        z: s.point.z,
        yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z),
      });
      hud.showLapToast('CHASSIS RESET & REPAIRED');
    },
    onTractionToggle() {
      const next = physics.setTractionControl(!physics.getTractionControl());
      hud.setTractionLabel(next);
    },
    onHeadlightsToggle() {
      headlightsOn = !headlightsOn;
      hud.setHeadlightsLabel(headlightsOn);
      if (playerRacer?.vehicle) {
        playerRacer.vehicle.headlightsOn = headlightsOn;
      }
      if (raceManager?.state === RACE_STATES.RACING || isMultiplayerActive()) {
        hud.showLapToast(headlightsOn ? 'HEADLIGHTS ON' : 'HEADLIGHTS OFF');
      }
    },
    onMapToggle() {
      const spActive = raceManager.state === RACE_STATES.RACING || raceManager.state === RACE_STATES.COUNTDOWN;
      const mpActive = isMultiplayerActive() && (mpRaceCtrl.state === RACE_STATES.RACING || mpRaceCtrl.state === RACE_STATES.COUNTDOWN);
      if (spActive || mpActive) {
        hud.toggleFullMap();
      }
    },
    onPauseToggle() {
      handlePauseToggle();
    },
    onFpsToggle() {
      hud.toggleFps();
    },
    onMuteToggle() {
      hud.setMuteLabel(audio.toggleMute());
    },
    onInputMethodChange(method) {
      hud.setInputMethod?.(method);
    },
    onGamepadChange({ connected, id }) {
      hud.setGamepadStatus?.({ connected, id });
      if (raceManager?.state === RACE_STATES.RACING || raceManager?.state === RACE_STATES.COUNTDOWN) {
        hud.showLapToast(connected ? `GAMEPAD CONNECTED${id ? ` — ${id.slice(0, 22)}` : ''}` : 'GAMEPAD DISCONNECTED');
      }
    },
  });
  hud.bindTouchControls?.(input);
  const isMobileDevice = Boolean(engine.getGpuCapabilities?.().isMobile);
  const autoTouch =
    isMobileDevice ||
    (typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)')?.matches));
  if (autoTouch) {
    hud.setTouchControlsVisible?.(true);
  }
  hud.setMobileUiMode?.(isMobileDevice);
  hud.initMobileLandscapeGate?.(isMobileDevice, {
    onPortraitPause() {
      clearAllInputs();
      if (raceManager?.state === RACE_STATES.RACING || raceManager?.state === RACE_STATES.COUNTDOWN) {
        raceManager.pause();
        resetFrameTiming();
        silenceAndSuspendGameplayAudio();
        hud.showPause(true);
      }
    },
  });

  // Safe background lifecycle auto-pause (visibilitychange primary, pagehide/blur/pageshow fallbacks)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseForBackground();
    } else {
      resetFrameTiming();
    }
  });
  window.addEventListener('pagehide', () => {
    pauseForBackground();
  });
  window.addEventListener('blur', () => {
    pauseForBackground();
  });
  window.addEventListener('pageshow', () => {
    resetFrameTiming();
  });

  window.addEventListener('resize', () => engine.handleResize());

  hud.setLoadingProgress(1, 'Ready — Engine Running');
  if (isShowcase) {
    hud.showScreen('menu');
    document.getElementById('loading-overlay')?.classList.add('hidden');
  } else {
    sessionMode = 'single';
    hud.showScreen('menu');
    hud.hideLoading();
  }

  // Stream equirectangular HDR sky lighting asynchronously so startup stays fast
  engine.loadEnvironmentHDRI('./environments/qwantani_afternoon_puresky_1k.hdr');

  simTiming.accumulator = 0;
  prevPerfNow = performance.now();
  let elapsed = 0;
  const frameHistory = new Float32Array(120);
  const frameSortTmp = new Float32Array(120);
  let frameHistIdx = 0;
  let frameHistCount = 0;
  let fpsFrames = 0;
  let fpsWallMs = 0;
  let smoothedFrameMs = 16.6;
  let smoothedPhysicsMs = 0.8;
  let smoothedRenderMs = 4.0;
  let smoothedAiMs = 0.2;
  let smoothedCarVisMs = 0.2;
  let smoothedHudMs = 0.2;
  let smoothedJsTotalMs = 6.0;
  let lastState = RACE_STATES.MENU;

  function triggerCollisionEffects(pv) {
    if (!pv) return;
    if (pv.collisionImpact > 4.5) {
      if (collisionAudioCooldown <= 0) {
        audio.playCollision(Math.max(7.2, pv.collisionImpact));
        collisionAudioCooldown = 0.22;
      }
      cameraRig.triggerShake(pv.collisionImpact);
      const t = pv.chassisBody?.translation?.();
      if (t) {
        tireSmoke.emitImpactBurst?.(t.x, t.y + 0.52, t.z, pv.collisionImpact);
      }
      // Consume transient peak so continuous scrapes don't re-shake uncontrollably
      pv.collisionImpact *= 0.45;
    }
  }

  function tick() {
    window.requestAnimationFrame(tick);

    const nowPerf = performance.now();
    const rawFrameMs = Math.max(0.5, nowPerf - prevPerfNow);
    prevPerfNow = nowPerf;
    const realDt = rawFrameMs * 0.001;
    const visualDt = Math.min(0.085, realDt);
    elapsed += realDt;
    smoothedFrameMs = smoothedFrameMs * 0.88 + rawFrameMs * 0.12;
    frameHistory[frameHistIdx] = rawFrameMs;
    frameHistIdx = (frameHistIdx + 1) % 120;
    if (frameHistCount < 120) frameHistCount += 1;
    if (collisionAudioCooldown > 0) collisionAudioCooldown = Math.max(0, collisionAudioCooldown - realDt);
    fpsFrames += 1;
    fpsWallMs += rawFrameMs;
    if (fpsWallMs >= 400) {
      let low1Fps = (fpsFrames * 1000) / fpsWallMs;
      if (frameHistCount >= 10) {
        for (let k = 0; k < frameHistCount; k += 1) frameSortTmp[k] = frameHistory[k];
        const slice = frameSortTmp.subarray(0, frameHistCount);
        slice.sort();
        const p99Ms = slice[Math.min(frameHistCount - 1, Math.floor(frameHistCount * 0.99))];
        low1Fps = 1000 / Math.max(1, p99Ms);
      }
      const avgFps = (fpsFrames * 1000) / fpsWallMs;
      const mpActive = isMultiplayerActive();
      const mpMetrics = mpClient.getNetworkMetrics?.() || {};
      const remoteCount = mpActive ? remoteRegistry.getRemoteRacers().length : 0;
      const heapMB =
        typeof performance !== 'undefined' && performance.memory?.usedJSHeapSize
          ? performance.memory.usedJSHeapSize / 1048576
          : null;
      const renderStats = hud.fpsVisible ? engine.getRenderStats?.() : null;
      hud.updateFps(avgFps, {
        low1Fps,
        frameMs: smoothedFrameMs,
        physicsMs: smoothedPhysicsMs,
        renderMs: smoothedRenderMs,
        vehicleCount: mpActive ? (playerRacer ? 1 + remoteCount : remoteCount) : racers.length,
        audioLabel: audio.getStatus().statusLabel,
        isMultiplayer: mpActive,
        pingMs: mpMetrics.pingMs,
        jitterMs: Math.max(mpMetrics.packetJitterMs || 0, mpMetrics.rttJitterMs || 0),
        snapshotAgeMs: mpMetrics.snapshotAgeMs,
        rxHz: mpMetrics.rxHz,
        txHz: mpMetrics.txHz,
        interpDelayMs: remoteRegistry.currentInterpDelayMs,
        renderStats,
        heapMB,
      });
      if (typeof window !== 'undefined') {
        window.__APEX_PERF__ = {
          avgFps,
          low1Fps,
          frameMs: smoothedFrameMs,
          jsTotalMs: smoothedJsTotalMs,
          physicsMs: smoothedPhysicsMs,
          aiMs: smoothedAiMs,
          carVisualMs: smoothedCarVisMs,
          hudMs: smoothedHudMs,
          renderMs: smoothedRenderMs,
          renderStats,
          cullingStats: circuit?.getCullingStats?.() || null,
          heapMB,
        };
      }
      fpsFrames = 0;
      fpsWallMs = 0;
    }

    const activeState = isMultiplayerActive() ? mpRaceCtrl.state : raceManager?.state;
    const isMenuObscured =
      !isShowcase &&
      activeState === RACE_STATES.MENU &&
      (hud.screenMode === 'mode' || hud.screenMode === 'mp-portal' || hud.screenMode === 'mp-lobby');
    if (engine && activeState !== RACE_STATES.PAUSED && !isMenuObscured) {
      engine.adaptQuality?.(rawFrameMs, true);
    }

    if (!raceManager || !circuit || !physics) {
      const r0 = performance.now();
      engine.renderer.render(engine.scene, engine.camera);
      smoothedRenderMs = smoothedRenderMs * 0.85 + (performance.now() - r0) * 0.15;
      return;
    }

    if (isMultiplayerActive()) {
      const mpState = mpRaceCtrl.state;
      if (mpState === RACE_STATES.COUNTDOWN) {
        const cd = mpRaceCtrl.getCountdownDisplay();
        if (cd && cd.text !== lastCountdownMark) {
          lastCountdownMark = cd.text;
          audio.playTone(cd.text === 'GO!' ? 880 : 440, cd.text === 'GO!' ? 0.28 : 0.14);
        }
      } else if (lastMpState === RACE_STATES.COUNTDOWN && mpState === RACE_STATES.RACING) {
        audio.playTone(880, 0.3);
        hud.showLapToast('LIGHTS OUT — RACE STARTED!');
      }
      lastMpState = mpState;

      const isMpRacing = mpState === RACE_STATES.RACING;
      const isMpFinished = mpState === RACE_STATES.FINISHED || mpRaceCtrl.local.finished;
      const pInput = input.getState();
      if (playerRacer) {
        if (isMpRacing && !mpRaceCtrl.local.finished && !mpPaused) {
          playerRacer.vehicle.setControls(pInput);
        } else if (isMpFinished && !mpPaused) {
          playerRacer.vehicle.setControls({ throttle: 0.35, steer: 0, handbrake: false, nitro: false });
        } else {
          playerRacer.vehicle.setControls({ throttle: 0, steer: 0, handbrake: true, nitro: false });
        }
      }

      // 1. Interpolate remote cars & update kinematic collider targets BEFORE stepping Rapier
      const mpEvents = mpRaceCtrl.update(visualDt, playerRacer);

      // 2. Run bounded fixed-timestep physics (up to 5 substeps, preserving residual accumulator)
      const tPhyStart = performance.now();
      const stepRes = stepFixedAccumulator(simTiming, rawFrameMs, (dtFixed) => {
        physics.stepFixed(dtFixed);
      });
      smoothedPhysicsMs = smoothedPhysicsMs * 0.85 + (performance.now() - tPhyStart) * 0.15;

      // Flush newly detected vehicle-to-remote impacts immediately without waiting another frame
      const pendingHits = playerRacer?.vehicle?.pendingCollisionEvents;
      if (Array.isArray(pendingHits) && pendingHits.length > 0 && isMpRacing) {
        while (pendingHits.length > 0) {
          mpClient.sendCollision(pendingHits.shift());
        }
      }

      const interpAlpha = stepRes.interpAlpha;
      if (playerRacer) {
        const pv = playerRacer.vehicle;
        pv.getInterpolatedPose(interpAlpha, _pos, _quat);
        playerRacer.mesh.position.copy(_pos);
        playerRacer.mesh.quaternion.copy(_quat);
        updateCarVisual(playerRacer.mesh, {
          dt: visualDt,
          speed: pv.speedMs,
          steerAngle: pv.steerAngle,
          accel: pv.longAccel,
          latAccel: pv.latAccel,
          braking: pv.braking,
          reversing: pv.reversing,
          headlightsOn: pv.headlightsOn,
          sunsetMode: engine.getLightingMode?.() === 'sunset' || engine.getLightingMode?.() === 'night',
          brakeTemp: pv.brakeTemp,
          exhaustFlash: pv.exhaustFlash,
          boosting: Boolean(pv.boosting),
          damage: pv.damage,
          wheelRotations: pv.getWheelRotations(),
          wheelSuspensionOffsets: pv.getWheelSuspensionOffsets(),
        });
      }

      if (mpEvents.lapCompletedEvent) {
        const ev = mpEvents.lapCompletedEvent;
        const isNewPb = hud.savePersonalBest(ev.lapTimeMs);
        hud.showLapToast(
          `LAP ${ev.lapJustFinished} COMPLETE — ${formatRaceTime(ev.lapTimeMs)}${isNewPb ? ' (NEW TRACK RECORD!)' : ''}`
        );
      }

      const snapshot = mpRaceCtrl.getSnapshot(playerRacer);
      if (mpEvents.finishedNowEvent) {
        hud.showLapToast(`FINISH! P${snapshot.playerPosition} — WATCHING REMAINING RACERS`);
      }

      const remoteRacers = remoteRegistry.getRemoteRacers();
      let inTunnel = false;
      if (playerRacer) {
        const pv = playerRacer.vehicle;
        inTunnel = Boolean(circuit.isPointInTunnel?.(playerRacer.mesh.position.x, playerRacer.mesh.position.z));
        if (isMpRacing) {
          triggerCollisionEffects(pv);
        }
        cameraRig.update(playerRacer.mesh, visualDt, {
          speed: pv.speedMs,
          steerAngle: pv.steerAngle,
          longAccel: pv.longAccel,
          latAccel: pv.latAccel,
          worldVel: pv.worldVel,
          boosting: pv.boosting,
          braking: pv.braking,
          inTunnel,
          lookBack: Boolean(pInput.lookBack && !mpPaused),
          surfaceType: pv.surfaceType,
          getGroundHeightAt: circuit.getGroundHeightAt,
          raycastEnvironment: physics.raycastEnvironment,
        });
        hud.setCameraLabel(cameraRig.isLookingBack ? 'BACK VIEW' : cameraRig.getModeLabel());
        engine.updateShadowFocus(playerRacer.mesh.position.x, playerRacer.mesh.position.z);

        if (isMpRacing && pv.gear !== lastPlayerGear) {
          if (pv.gear >= 1 && lastPlayerGear >= 1) audio.playShiftBlip(pv.gear > lastPlayerGear);
          lastPlayerGear = pv.gear;
        }

        const idleBase = playerRacer.carSpec.audioProfile?.idleRpm || 950;
        const maxRpm = playerRacer.carSpec.redlineRpm || 8400;
        let effectiveRpm = pv.rpm;
        if (mpState === RACE_STATES.COUNTDOWN && Math.abs(pv.actualSpeedMs) < 1.5) {
          const targetGridRev = pInput.throttle > 0.05 ? idleBase + pInput.throttle * (maxRpm * 0.62) : idleBase;
          countdownRevRpm += (targetGridRev - countdownRevRpm) * Math.min(1, visualDt * 7.5);
          effectiveRpm = countdownRevRpm;
          pv.rpm = effectiveRpm;
        }

        audio.updateEngine({
          active: !mpPaused && (isMpRacing || mpState === RACE_STATES.COUNTDOWN),
          carId: playerRacer.carSpec.id,
          rpm: effectiveRpm,
          maxRpm,
          idleRpm: idleBase,
          throttle: isMpRacing ? Math.max(0, pInput.throttle) : Math.max(0, pInput.throttle * 0.65),
          speedMs: pv.actualSpeedMs,
          braking: pv.braking,
          boosting: pv.boosting,
          drifting: pv.drifting,
          offTrack: pv.offTrack,
          surfaceType: pv.surfaceType,
          slipRatio: pv.wheelSlip || 0,
          handbrake: pInput.handbrake,
          longAccel: pv.longAccel,
          inTunnel,
          atLimiter: pv.atLimiter,
          isShifting: pv.isShifting,
          dt: visualDt,
        });

        engine.camera.updateMatrixWorld();
        _listenerRight.setFromMatrixColumn(engine.camera.matrixWorld, 0);
        _camFwd.setFromMatrixColumn(engine.camera.matrixWorld, 2).negate();
        audio.updateAiVehicles({
          active: !mpPaused && (isMpRacing || mpState === RACE_STATES.COUNTDOWN),
          listenerPos: engine.camera.position,
          listenerRight: _listenerRight,
          listenerVel: pv.worldVel,
          aiRacers: remoteRacers,
        });

        const dBowl = Math.hypot(playerRacer.mesh.position.x + 172, playerRacer.mesh.position.z - 38);
        const dMain = Math.hypot(playerRacer.mesh.position.x, playerRacer.mesh.position.z - 108);
        const standProx = Math.max(0, 1 - Math.min(dBowl, dMain) / 110);
        const crowdExcite = standProx * 0.85 + (hud.toastTimer > 0 ? 0.65 : 0.2);
        audio.updateCrowdAmbience({ active: !mpPaused, excitement: crowdExcite });
        circuit.updateEnvironment?.(elapsed, 0.7 + crowdExcite, engine.camera.position, _camFwd, engine.camera);
      }

      hud.updateRaceTelemetry(snapshot, circuit, visualDt, { inTunnel });
      if (isMpRacing || isMpFinished) {
        tireSmoke.emitFromRacers(playerRacer ? [playerRacer, ...remoteRacers] : remoteRacers, visualDt);
      }
      tireSmoke.update(visualDt, engine.camera);
      engine.updateSky(elapsed);
      const tRenStart = performance.now();
      const pvMp = playerRacer?.vehicle;
      engine.render(true, {
        playerSpeedNorm: pvMp ? Math.min(1, Math.abs(pvMp.actualSpeedMs || 0) / 76) : 0,
        playerBoost: pvMp?.boosting ? 1.0 : 0.0,
        playerMesh: playerRacer?.mesh || null,
        playerExhausts: playerRacer?.carSpec?.exhaustOutlets || null,
      });
      smoothedRenderMs = smoothedRenderMs * 0.85 + (performance.now() - tRenStart) * 0.15;
      return;
    }

    const rState = raceManager.state;

    if (rState === RACE_STATES.MENU && playerRacer) {
      if (menuPadCooldown > 0) menuPadCooldown = Math.max(0, menuPadCooldown - realDt);
      if (hud.screenMode === 'menu' && input && menuPadCooldown <= 0) {
        const padState = input.pollGamepad?.();
        if (padState?.connected && Math.abs(padState.steer || 0) > 0.65) {
          hud.navigateCar?.(padState.steer > 0 ? -1 : 1);
          menuPadCooldown = 0.28;
        }
      }
      if (isMenuObscured) {
        obscuredMenuAcc += realDt;
        if (obscuredMenuAcc < 0.1) return;
        obscuredMenuAcc = 0;
      } else {
        obscuredMenuAcc = 0;
      }
      engine.updateSky(elapsed);
      const showCompetingCars = isShowcase || hud.menuCameraMode === 'overhead';
      for (let i = 0; i < aiRacers.length; i += 1) {
        if (aiRacers[i]?.mesh) aiRacers[i].mesh.visible = showCompetingCars;
      }
      if (isShowcase) {
        if (engine.camera.fov !== 50) {
          engine.camera.fov = 50;
          engine.camera.updateProjectionMatrix();
        }
        if (camShowcase === 'kokapet_aerial') {
          engine.setFogDensityOverride?.(0);
          engine.camera.near = 6;
          engine.camera.far = Math.max(engine.camera.far, 3600);
          engine.camera.fov = 58;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-80, 1180, -40);
          engine.camera.lookAt(-80, 0, -40);
        } else if (camShowcase === 'kokapet_exit1') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 2600);
          engine.camera.fov = 54;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-34, 96, 152);
          engine.camera.lookAt(-164, 4, 24);
        } else if (camShowcase === 'kokapet_1a') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 2600);
          engine.camera.fov = 54;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-372, 108, -28);
          engine.camera.lookAt(-235, 4, -162);
        } else if (camShowcase === 'kokapet_fd') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 2600);
          engine.camera.fov = 54;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-55, 88, -32);
          engine.camera.lookAt(110, 32, -235);
        } else if (camShowcase === 'kokapet_flyover') {
          engine.setFogDensityOverride?.(0.00014);
          engine.camera.far = Math.max(engine.camera.far, 2400);
          engine.camera.fov = 50;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(174, 34, -22);
          engine.camera.lookAt(136, 2, -108);
        } else if (camShowcase === 'kokapet_lakes') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 2800);
          engine.camera.fov = 56;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-310, 148, 490);
          engine.camera.lookAt(-180, 4, 150);
        } else if (camShowcase === 'kokapet_hills') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 2600);
          engine.camera.fov = 54;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(220, 74, 45);
          engine.camera.lookAt(385, 16, -98);
        } else if (camShowcase === 'overhead') {
          if (circuit?.preset?.hasHyderabadOrr) {
            engine.setFogDensityOverride?.(0);
            engine.camera.near = 10;
            engine.camera.far = Math.max(engine.camera.far, 4600);
            engine.camera.fov = 60;
            engine.camera.updateProjectionMatrix();
            engine.camera.position.set(10, 1850, 12);
            engine.camera.lookAt(10, 0, 12);
          } else if (circuit?.preset?.hasDaytonaComplex) {
            engine.setFogDensityOverride?.(null);
            if (engine.camera.far < 1800) {
              engine.camera.far = 1800;
            }
            engine.camera.fov = 74;
            engine.camera.updateProjectionMatrix();
            engine.camera.position.set(25, 760, -268);
            engine.camera.lookAt(25, 0, -268);
          } else {
            engine.setFogDensityOverride?.(null);
            engine.camera.fov = 58;
            engine.camera.updateProjectionMatrix();
            engine.camera.position.set(0, 445, -42);
            engine.camera.lookAt(-4, 0, -48);
          }
        } else if (camShowcase === 'west') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 3600);
          engine.camera.fov = 56;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-1080, 210, -240);
          engine.camera.lookAt(-520, 18, -120);
        } else if (camShowcase === 'hitec') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 3600);
          engine.camera.fov = 54;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-660, 132, -32);
          engine.camera.lookAt(-420, 34, -240);
        } else if (camShowcase === 'north') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 3600);
          engine.camera.fov = 56;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-180, 165, -720);
          engine.camera.lookAt(240, 8, -1040);
        } else if (camShowcase === 'east') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 3600);
          engine.camera.fov = 56;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(760, 175, -160);
          engine.camera.lookAt(1100, 10, -280);
        } else if (camShowcase === 'south') {
          engine.setFogDensityOverride?.(0.00018);
          engine.camera.far = Math.max(engine.camera.far, 3600);
          engine.camera.fov = 58;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(-340, 185, 1180);
          engine.camera.lookAt(40, 12, 660);
        } else if (camShowcase === 'stadium') {
          engine.camera.position.set(-134, 24, 2);
          engine.camera.lookAt(-186, 2, 46);
        } else if (camShowcase === 'pit') {
          engine.camera.position.set(-56, 7.5, 114.5);
          engine.camera.lookAt(30, 3.2, 134);
        } else {
          const fs = circuit.samples[circuit.finishSampleIdx] || circuit.samples[0];
          const tangent = fs.flatTangent;
          const right = fs.right;
          const behindX = circuit.finishLine.x - tangent.x * 22 + right.x * 7.8;
          const behindZ = circuit.finishLine.z - tangent.z * 22 + right.z * 7.8;
          const lookX = circuit.finishLine.x - tangent.x * 12;
          const lookZ = circuit.finishLine.z - tangent.z * 12;
          engine.camera.position.set(behindX, 4.0, behindZ);
          engine.camera.lookAt(lookX, 0.8, lookZ);
        }
      } else if (hud.menuCameraMode === 'overhead') {
        const overheadFocus = circuit?.preset?.hasHyderabadOrr
          ? { x: 20, z: 0, radius: 520, height: 1420 }
          : circuit?.preset?.hasDaytonaComplex
            ? { x: 40, z: -300, radius: 260, height: 420 }
            : null;
        cameraRig.updateMenuOverhead(elapsed, overheadFocus);
      } else {
        const isMob = Boolean(hud.isMobileUi);
        const isPort = typeof window !== 'undefined' && window.innerHeight > window.innerWidth;
        const reserve = isMob ? (isPort ? 0.38 : 0.34) : 0.22;
        cameraRig.updateMenuOrbit(playerRacer.mesh, elapsed, { bottomReserveFrac: reserve });
      }
      engine.camera.updateMatrixWorld();
      engine.camera.getWorldDirection(_camFwd);
      circuit.updateEnvironment?.(elapsed, 0.8, engine.camera.position, _camFwd, engine.camera);
      const tRenMenu = performance.now();
      engine.render(false);
      smoothedRenderMs = smoothedRenderMs * 0.85 + (performance.now() - tRenMenu) * 0.15;
      return;
    }

    if (rState === RACE_STATES.PAUSED) {
      pausedRenderAcc += realDt;
      if (pausedRenderAcc < 0.08) return;
      pausedRenderAcc = 0;
      engine.renderer.render(engine.scene, engine.camera);
      return;
    }

    // Countdown audio cues
    const prevState = lastState;
    if (rState === RACE_STATES.COUNTDOWN) {
      if (prevState !== RACE_STATES.COUNTDOWN) {
        frameHistIdx = 0;
        frameHistCount = 0;
        fpsFrames = 0;
        fpsWallMs = 0;
      }
      const cd = raceManager.getCountdownDisplay();
      if (cd && cd.text !== lastCountdownMark) {
        lastCountdownMark = cd.text;
        audio.playTone(cd.text === 'GO!' ? 880 : 440, cd.text === 'GO!' ? 0.28 : 0.14);
      }
    } else if ((lastState === RACE_STATES.COUNTDOWN || lastState === RACE_STATES.PAUSED) && rState === RACE_STATES.RACING) {
      frameHistIdx = 0;
      frameHistCount = 0;
      fpsFrames = 0;
      fpsWallMs = 0;
      if (lastState === RACE_STATES.COUNTDOWN) {
        audio.playTone(880, 0.3);
        hud.showLapToast('LIGHTS OUT — RACE STARTED!');
      }
    }
    lastState = rState;

    const isRacing = rState === RACE_STATES.RACING;
    const isFinished = rState === RACE_STATES.FINISHED;

    const pInput = input.getState();
    if (playerRacer) {
      if (isRacing) {
        playerRacer.vehicle.setControls(pInput);
      } else if (isFinished) {
        playerRacer.vehicle.setControls({ throttle: 0.4, steer: 0, handbrake: false, nitro: false });
      } else {
        playerRacer.vehicle.setControls({ throttle: 0, steer: 0, handbrake: true, nitro: false });
      }
    }

    let aiAccMs = 0;
    const tPhyStart = performance.now();
    const stepOpts = isMultiplayerActive()
      ? undefined
      : engine.isIntegratedGpu()
        ? { maxSteps: 3, maxFrameDt: 0.052 }
        : { maxSteps: 4, maxFrameDt: 0.068 };
    const spStep = stepFixedAccumulator(simTiming, rawFrameMs, (dtFixed) => {
      const tAi0 = performance.now();
      const playerProg = playerRacer?.totalProgress ?? 0;
      for (let i = 0; i < aiControllers.length; i += 1) {
        const aiRacer = racers[i + 1];
        const pacing = isRacing && aiRacer ? { playerProgress: playerProg, aiProgress: aiRacer.totalProgress ?? 0 } : null;
        aiControllers[i].update(dtFixed, physics.vehicles, isRacing || isFinished, pacing);
      }
      aiAccMs += performance.now() - tAi0;
      physics.stepFixed(dtFixed);
    }, stepOpts);
    const phyTotalMs = performance.now() - tPhyStart;
    const phyElapsedMs = Math.max(0, phyTotalMs - aiAccMs);
    smoothedAiMs = smoothedAiMs * 0.85 + aiAccMs * 0.15;
    smoothedPhysicsMs = smoothedPhysicsMs * 0.85 + phyElapsedMs * 0.15;

    const tCar0 = performance.now();
    const interpAlpha = spStep.interpAlpha;
    const isSunset = engine.getLightingMode?.() === 'sunset' || engine.getLightingMode?.() === 'night';
    for (const r of racers) {
      const rv = r.vehicle;
      rv.getInterpolatedPose(interpAlpha, _pos, _quat);
      r.mesh.position.copy(_pos);
      r.mesh.quaternion.copy(_quat);

      updateCarVisual(r.mesh, {
        dt: visualDt,
        speed: rv.speedMs,
        steerAngle: rv.steerAngle,
        accel: rv.longAccel,
        latAccel: rv.latAccel,
        braking: rv.braking,
        reversing: rv.reversing,
        headlightsOn: rv.headlightsOn,
        sunsetMode: isSunset,
        brakeTemp: rv.brakeTemp,
        exhaustFlash: rv.exhaustFlash,
        boosting: Boolean(rv.boosting),
        damage: rv.damage,
        wheelRotations: rv.getWheelRotations(),
        wheelSuspensionOffsets: rv.getWheelSuspensionOffsets(),
      });
    }
    smoothedCarVisMs = smoothedCarVisMs * 0.85 + (performance.now() - tCar0) * 0.15;

    const raceEvents = raceManager.update(visualDt);
    if (raceEvents.lapCompletedEvent) {
      const ev = raceEvents.lapCompletedEvent;
      const isNewPb = hud.savePersonalBest(ev.lapTimeMs);
      hud.showLapToast(
        `LAP ${ev.lapJustFinished} COMPLETE — ${formatRaceTime(ev.lapTimeMs)}${isNewPb ? ' (NEW TRACK RECORD!)' : ''}`
      );
    }

    const snapshot = raceManager.getSnapshot();
    if (raceManager.state === RACE_STATES.FINISHED && !resultsShownForRace) {
      resultsShownForRace = true;
      hud.showResults(snapshot.standings);
    }

    let inTunnel = false;
    if (playerRacer) {
      const pv = playerRacer.vehicle;
      inTunnel = Boolean(
        circuit.isPointInTunnel?.(playerRacer.mesh.position.x, playerRacer.mesh.position.z)
      );
      if (isRacing) {
        triggerCollisionEffects(pv);
      }

      cameraRig.update(playerRacer.mesh, visualDt, {
        speed: pv.speedMs,
        steerAngle: pv.steerAngle,
        longAccel: pv.longAccel,
        latAccel: pv.latAccel,
        worldVel: pv.worldVel,
        boosting: pv.boosting,
        braking: pv.braking,
        inTunnel,
        lookBack: Boolean(pInput.lookBack),
        surfaceType: pv.surfaceType,
        getGroundHeightAt: circuit.getGroundHeightAt,
        raycastEnvironment: physics.raycastEnvironment,
      });
      hud.setCameraLabel(cameraRig.isLookingBack ? 'BACK VIEW' : cameraRig.getModeLabel());
      engine.updateShadowFocus(playerRacer.mesh.position.x, playerRacer.mesh.position.z);

      if (isRacing && pv.gear !== lastPlayerGear) {
        if (pv.gear >= 1 && lastPlayerGear >= 1) {
          audio.playShiftBlip(pv.gear > lastPlayerGear);
        }
        lastPlayerGear = pv.gear;
      }

      const idleBase = playerRacer.carSpec.audioProfile?.idleRpm || 950;
      const maxRpm = playerRacer.carSpec.redlineRpm || 8400;
      let effectiveRpm = pv.rpm;
      if (rState === RACE_STATES.COUNTDOWN && Math.abs(pv.actualSpeedMs) < 1.5) {
        const targetGridRev = pInput.throttle > 0.05 ? idleBase + pInput.throttle * (maxRpm * 0.62) : idleBase;
        countdownRevRpm += (targetGridRev - countdownRevRpm) * Math.min(1, visualDt * 7.5);
        effectiveRpm = countdownRevRpm;
        pv.rpm = effectiveRpm;
      }

      audio.updateEngine({
        active: isRacing || rState === RACE_STATES.COUNTDOWN,
        carId: playerRacer.carSpec.id,
        rpm: effectiveRpm,
        maxRpm,
        idleRpm: idleBase,
        throttle: isRacing ? Math.max(0, pInput.throttle) : Math.max(0, pInput.throttle * 0.65),
        speedMs: pv.actualSpeedMs,
        braking: pv.braking,
        boosting: pv.boosting,
        drifting: pv.drifting,
        offTrack: pv.offTrack,
        surfaceType: pv.surfaceType,
        slipRatio: pv.wheelSlip || 0,
        handbrake: pInput.handbrake,
        longAccel: pv.longAccel,
        inTunnel,
        atLimiter: pv.atLimiter,
        isShifting: pv.isShifting,
        dt: visualDt,
      });

      engine.camera.updateMatrixWorld();
      _listenerRight.setFromMatrixColumn(engine.camera.matrixWorld, 0);
      _camFwd.setFromMatrixColumn(engine.camera.matrixWorld, 2).negate();
      audio.updateAiVehicles({
        active: isRacing || rState === RACE_STATES.COUNTDOWN,
        listenerPos: engine.camera.position,
        listenerRight: _listenerRight,
        listenerVel: pv.worldVel,
        aiRacers,
      });

      const dBowl = Math.hypot(playerRacer.mesh.position.x + 172, playerRacer.mesh.position.z - 38);
      const dMain = Math.hypot(playerRacer.mesh.position.x, playerRacer.mesh.position.z - 108);
      const standProx = Math.max(0, 1 - Math.min(dBowl, dMain) / 110);
      const crowdExcite = standProx * 0.85 + (hud.toastTimer > 0 ? 0.65 : 0.2);
      audio.updateCrowdAmbience({ active: isRacing || rState === RACE_STATES.COUNTDOWN, excitement: crowdExcite });
      circuit.updateEnvironment?.(elapsed, 0.7 + crowdExcite, engine.camera.position, _camFwd, engine.camera);
    }

    let trackDebug = null;
    if (debugTrack && playerRacer) {
      const px = playerRacer.mesh.position.x;
      const pz = playerRacer.mesh.position.z;
      const hint = playerRacer.vehicle.lastSampleIdx ?? playerRacer.vehicle.nearestSampleIdx ?? -1;
      const sInfo = circuit.getSurfaceInfoAt(px, pz, hint);
      const roadY = circuit.getRoadSurfaceHeightAt(px, pz, sInfo.nearest.index);
      const terrainY = circuit.getTerrainOnlyHeightAt(px, pz, sInfo.nearest.index);
      trackDebug = {
        x: px,
        z: pz,
        idx: sInfo.nearest.index,
        lat: sInfo.signedLat,
        surface: sInfo.surface,
        roadY,
        terrainY,
      };
      window.__apexDebug = {
        trackId: activeTrackId,
        trackDebug,
        camDist: engine.camera.position.distanceTo(playerRacer.mesh.position),
        speedMs: playerRacer.vehicle.actualSpeedMs ?? playerRacer.vehicle.speedMs ?? 0,
        rpm: playerRacer.vehicle.rpm,
        gear: playerRacer.vehicle.gear,
        audioState: audio.ctx?.state || 'none',
        inTunnel,
      };
    }

    const tHud0 = performance.now();
    hud.updateRaceTelemetry(snapshot, circuit, visualDt, { inTunnel, trackDebug });
    smoothedHudMs = smoothedHudMs * 0.85 + (performance.now() - tHud0) * 0.15;

    if (isRacing || isFinished) {
      tireSmoke.emitFromRacers(racers, visualDt);
    }
    tireSmoke.update(visualDt, engine.camera);

    engine.updateSky(elapsed);
    const tRenEnd = performance.now();
    const pvSp = playerRacer?.vehicle;
    engine.render(true, {
      playerSpeedNorm: pvSp ? Math.min(1, Math.abs(pvSp.actualSpeedMs || 0) / 76) : 0,
      playerBoost: pvSp?.boosting ? 1.0 : 0.0,
      playerMesh: playerRacer?.mesh || null,
      playerExhausts: playerRacer?.carSpec?.exhaustOutlets || null,
    });
    smoothedRenderMs = smoothedRenderMs * 0.85 + (performance.now() - tRenEnd) * 0.15;
    smoothedJsTotalMs = smoothedJsTotalMs * 0.85 + (performance.now() - nowPerf) * 0.15;
  }

  tick();
}

bootstrap().catch((err) => {
  console.error('Apex Racing 3D startup error:', err);
  const lbl = document.getElementById('loading-label');
  if (lbl) lbl.textContent = `Startup Error: ${err?.message || err}`;
});
