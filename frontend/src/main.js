import * as THREE from 'three';
import './style.css';
import { createRenderEngine } from './core/engine.js';
import { InputController } from './core/input.js';
import { RaceAudioEngine } from './audio/audioEngine.js';
import { CameraRig } from './cameras/cameraRig.js';
import { createCircuit, getTrackPreset } from './tracks/circuit.js';
import { createCarPaintFlakeNormalMap, loadCircuitPBRTextures } from './tracks/pbrTextures.js';
import { createSportsCar, preloadVehicleModels, updateCarVisual } from './vehicles/carBuilder.js';
import { createTireSmokeSystem } from './vehicles/smokeSystem.js';
import { AI_DRIVER_NAMES, SPORTS_CARS, getCarSpec } from './vehicles/carSpecs.js';
import { createPhysicsWorld } from './physics/physicsWorld.js';
import { AIRacerController } from './ai/aiDriver.js';
import { RACE_STATES, RaceManager } from './race/raceManager.js';
import { GameHUD, formatRaceTime } from './ui/hud.js';

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _listenerRight = new THREE.Vector3();
const FIXED_DT = 1 / 60;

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
  const initialLighting = params.get('sunset') === '1' ? 'sunset' : 'daylight';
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

  hud = new GameHUD(uiRoot, {
    onCarChange(carId, color) {
      audio.setPlayerCar(carId);
      rebuildGridWithSelection(carId, color);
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
    },
    onTractionToggle() {
      if (!physics) return;
      const next = physics.setTractionControl(!physics.getTractionControl());
      hud.setTractionLabel(next);
    },
    onMuteToggle() {
      const m = audio.toggleMute();
      hud.setMuteLabel(m);
    },
    onVolumeChange(vols) {
      audio.setVolumes(vols);
    },
    async onStartRace({ carId, color, totalLaps, trackId }) {
      audio.unlock(carId);
      if (trackId && trackId !== activeTrackId) {
        await switchTrack(trackId);
      }
      startRace(carId, color, totalLaps);
      audio.triggerEngineStart(carId);
    },
    onResume() {
      audio.unlock(activeCarId);
      raceManager?.resume();
      hud.showPause(false);
    },
    onRestart() {
      audio.unlock(hud.selectedCarId);
      hud.showPause(false);
      startRace(hud.selectedCarId, hud.selectedColor, hud.selectedLaps);
      audio.triggerEngineStart(hud.selectedCarId);
    },
    onExitMenu() {
      returnToMenu();
    },
  });
  hud.setMuteLabel(audio.muted);
  hud.setVolumeValues(audio.getVolumes());

  hud.setLoadingProgress(0.08, 'Initializing WebGL2 Engine...');
  engine = createRenderEngine(canvas, hud.selectedQuality);
  if (circuit?.setQuality) circuit.setQuality(hud.selectedQuality);
  if (!engine) {
    document.getElementById('loading-overlay')?.classList.add('hidden');
    webglError?.classList.remove('hidden');
    return;
  }

  const nextFrame = () => new Promise((r) => window.requestAnimationFrame(r));

  hud.setLoadingProgress(0.18, 'Loading PBR Circuit Textures...');
  await nextFrame();
  pbrTextures = await loadCircuitPBRTextures();

  hud.setLoadingProgress(0.38, 'Building Grand Prix Circuit & Scenery...');
  await nextFrame();
  circuit = createCircuit(engine.scene, pbrTextures, activeTrackId);
  circuit.setQuality?.(hud.selectedQuality);
  if (debugTrack) circuit.setTrackDebugMode?.(true);
  flakeNormalMap = createCarPaintFlakeNormalMap(128);

  hud.setLoadingProgress(0.55, 'Loading Sports Car GLB Models...');
  await preloadVehicleModels((frac) => {
    hud.setLoadingProgress(0.55 + frac * 0.25, 'Loading Sports Car GLB Models...');
  });

  hud.setLoadingProgress(0.84, 'Initializing Rapier3D Physics World...');
  await nextFrame();
  physics = await createPhysicsWorld(circuit);
  hud.setTractionLabel(physics.getTractionControl());
  hud.setTrackName(circuit.preset.name);
  hud.updateMenuCircuitPreview(circuit);
  if (initialLighting === 'sunset') {
    engine.setLightingMode('sunset');
    circuit.setWeatherState?.({ lightingMode: 'sunset' });
  }

  cameraRig = new CameraRig(engine.camera);
  raceManager = new RaceManager(circuit, { totalLaps: 3 });
  const tireSmoke = createTireSmokeSystem(engine.scene);

  let racers = [];
  let aiRacers = [];
  let aiControllers = [];
  let playerRacer = null;
  let lastCountdownMark = null;
  let activeCarId = SPORTS_CARS[0].id;
  let activeColor = SPORTS_CARS[0].defaultColor;
  let lastPlayerGear = 1;
  let collisionAudioCooldown = 0;
  let countdownRevRpm = 950;

  function clearGrid() {
    for (const r of racers) {
      engine.scene.remove(r.mesh);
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
    const nextCircuit = createCircuit(engine.scene, pbrTextures, trackId);
    if (debugTrack) nextCircuit.setTrackDebugMode?.(true);
    const nextPhysics = await createPhysicsWorld(nextCircuit);
    if (token !== trackSwapToken) {
      nextPhysics.destroy();
      nextCircuit.dispose?.();
      return;
    }
    circuit = nextCircuit;
    physics = nextPhysics;
    raceManager = new RaceManager(circuit, { totalLaps: hud.selectedLaps });
    hud.minimapBounds = null;
    hud.setTrackName(circuit.preset.name);
    hud.updateMenuCircuitPreview(circuit);
    hud.setTractionLabel(physics.getTractionControl());
    circuit.setQuality?.(hud.selectedQuality);
    circuit.setWeatherState?.({ lightingMode: engine.getLightingMode() });
    buildGrid(hud.selectedCarId, hud.selectedColor);
  }

  function buildGrid(carId, paintHex) {
    clearGrid();
    activeCarId = carId;
    activeColor = paintHex;

    const playerSpec = getCarSpec(carId);
    const aiPool = SPORTS_CARS.filter((c) => c.id !== carId);
    const lineup = [
      { spec: playerSpec, isPlayer: true, name: 'PLAYER', color: paintHex },
      ...aiPool.slice(0, 5).map((spec, idx) => ({
        spec,
        isPlayer: false,
        name: AI_DRIVER_NAMES[idx % AI_DRIVER_NAMES.length],
        color: spec.defaultColor,
      })),
    ];

    lineup.forEach((entry, slotIdx) => {
      const slot = circuit.gridSlots[slotIdx];
      const mesh = createSportsCar(entry.spec.id, {
        color: entry.color,
        flakeNormalMap,
        useLod: !entry.isPlayer && !isShowcase,
      });
      mesh.position.set(slot.x, slot.y, slot.z);
      mesh.rotation.y = slot.yaw;
      engine.scene.add(mesh);

      const vehicle = physics.addVehicle(entry.spec, slot);
      const racerObj = {
        id: `${entry.spec.id}_${slotIdx}`,
        name: entry.name,
        carSpec: entry.spec,
        paintHex: entry.color,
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
    if (playerRacer) {
      cameraRig.snap(playerRacer.mesh, circuit.getGroundHeightAt);
      engine.updateShadowFocus(playerRacer.slot.x, playerRacer.slot.z);
    }
    engine.invalidateShadows();
    hud.updateRaceTelemetry(raceManager.getSnapshot(), circuit, 0);
  }

  function rebuildGridWithSelection(carId, color) {
    if (carId === activeCarId && playerRacer) {
      activeColor = color;
      playerRacer.paintHex = color;
      playerRacer.mesh.userData?.setPaintColor?.(color);
      return;
    }
    buildGrid(carId, color);
  }

  function startRace(carId, color, totalLaps) {
    if (carId !== activeCarId || color !== activeColor) {
      buildGrid(carId, color);
    } else {
      racers.forEach((r) => {
        r.vehicle.resetToPose(r.slot);
        r.mesh.position.set(r.slot.x, r.slot.y, r.slot.z);
        r.mesh.rotation.set(0, r.slot.yaw, 0);
      });
      aiControllers.forEach((ai, i) => ai.reset(racers[i + 1].slot));
    }

    lastCountdownMark = null;
    lastPlayerGear = 1;
    countdownRevRpm = 950;
    collisionAudioCooldown = 0;
    hud.toggleFullMap(false);
    raceManager.startCountdown(totalLaps);
    if (playerRacer) {
      cameraRig.setMode(0);
      cameraRig.snap(playerRacer.mesh, circuit.getGroundHeightAt);
      hud.setCameraLabel(cameraRig.getModeLabel());
    }
    hud.updateRaceTelemetry(raceManager.getSnapshot(), circuit, 0);
    hud.showScreen('race');
  }

  function returnToMenu() {
    raceManager.state = RACE_STATES.MENU;
    audio.triggerEngineStop(activeCarId);
    audio.updateEngine({ active: false });
    audio.updateAiVehicles({ active: false, aiRacers });
    audio.updateCrowdAmbience({ active: false });
    buildGrid(hud.selectedCarId, hud.selectedColor);
    hud.showScreen('menu');
  }

  hud.setLoadingProgress(0.92, 'Spawning Grid & Compiling Shaders...');
  await nextFrame();
  buildGrid(hud.selectedCarId, hud.selectedColor);
  // Pre-warm all AI LOD levels so LOD transitions never compile shaders mid-race
  const _lodRestore = [];
  engine.scene.traverse((obj) => {
    if (obj.isLOD) {
      for (const ch of obj.children) {
        if (!ch.visible) {
          _lodRestore.push(ch);
          ch.visible = true;
        }
      }
    }
  });
  engine.renderer.compile(engine.scene, engine.camera);
  for (const ch of _lodRestore) ch.visible = false;
  engine.invalidateShadows();

  const input = new InputController({
    onCameraToggle() {
      const mode = cameraRig.cycleMode();
      hud.setCameraLabel(mode.label);
    },
    onCameraSelect(idx) {
      const mode = cameraRig.setMode(idx);
      hud.setCameraLabel(mode.label);
    },
    onReset() {
      if (raceManager.state !== RACE_STATES.RACING || !playerRacer) return;
      const t = playerRacer.vehicle.chassisBody.translation();
      const nearest = circuit.getNearestSample(t.x, t.z);
      const s = nearest.sample;
      playerRacer.vehicle.resetToPose({
        x: s.point.x,
        y: s.point.y + 0.1,
        z: s.point.z,
        yaw: Math.atan2(s.flatTangent.x, s.flatTangent.z),
      });
    },
    onTractionToggle() {
      const next = physics.setTractionControl(!physics.getTractionControl());
      hud.setTractionLabel(next);
    },
    onMapToggle() {
      if (raceManager.state === RACE_STATES.RACING || raceManager.state === RACE_STATES.COUNTDOWN) {
        hud.toggleFullMap();
      }
    },
    onPauseToggle() {
      if (raceManager.state === RACE_STATES.RACING) {
        raceManager.pause();
        hud.showPause(true);
        audio.updateEngine({ active: false });
        audio.updateAiVehicles({ active: false, aiRacers });
      } else if (raceManager.state === RACE_STATES.PAUSED) {
        raceManager.resume();
        hud.showPause(false);
      }
    },
    onFpsToggle() {
      hud.toggleFps();
    },
    onMuteToggle() {
      hud.setMuteLabel(audio.toggleMute());
    },
  });

  window.addEventListener('resize', () => engine.handleResize());

  hud.setLoadingProgress(1, 'Ready — Engine Running');
  hud.showScreen('menu');
  if (isShowcase) {
    document.getElementById('loading-overlay')?.classList.add('hidden');
  } else {
    hud.hideLoading();
  }

  // Stream equirectangular HDR sky lighting asynchronously so startup stays fast
  engine.loadEnvironmentHDRI('./environments/qwantani_afternoon_puresky_1k.hdr');

  const clock = new THREE.Clock();
  let accumulator = 0;
  let elapsed = 0;
  let fpsFrames = 0;
  let fpsTimer = 0;
  let smoothedFrameMs = 16.6;
  let smoothedPhysicsMs = 0.8;
  let lastState = RACE_STATES.MENU;

  function tick() {
    window.requestAnimationFrame(tick);

    const frameDt = Math.min(0.036, clock.getDelta());
    elapsed += frameDt;
    smoothedFrameMs = smoothedFrameMs * 0.9 + frameDt * 1000 * 0.1;
    if (collisionAudioCooldown > 0) collisionAudioCooldown = Math.max(0, collisionAudioCooldown - frameDt);
    fpsFrames += 1;
    fpsTimer += frameDt;
    if (fpsTimer >= 0.4) {
      hud.updateFps(fpsFrames / fpsTimer, {
        frameMs: smoothedFrameMs,
        physicsMs: smoothedPhysicsMs,
        vehicleCount: racers.length,
        audioLabel: audio.getStatus().statusLabel,
      });
      fpsFrames = 0;
      fpsTimer = 0;
    }

    if (!raceManager || !circuit || !physics) {
      engine.renderer.render(engine.scene, engine.camera);
      return;
    }

    const rState = raceManager.state;

    if (rState === RACE_STATES.MENU && playerRacer) {
      engine.updateSky(elapsed);
      circuit.updateEnvironment?.(elapsed, 0.8);
      if (isShowcase) {
        const fz = circuit.finishLine.z;
        if (engine.camera.fov !== 50) {
          engine.camera.fov = 50;
          engine.camera.updateProjectionMatrix();
        }
        if (camShowcase === 'overhead') {
          engine.camera.fov = 58;
          engine.camera.updateProjectionMatrix();
          engine.camera.position.set(0, 445, -42);
          engine.camera.lookAt(-4, 0, -48);
        } else if (camShowcase === 'stadium') {
          engine.camera.position.set(-134, 24, 2);
          engine.camera.lookAt(-186, 2, 46);
        } else if (camShowcase === 'pit') {
          engine.camera.position.set(-56, 7.5, 114.5);
          engine.camera.lookAt(30, 3.2, 134);
        } else {
          engine.camera.position.set(38.0, 4.0, fz - 7.8);
          engine.camera.lookAt(17.5, 0.8, fz + 0.4);
        }
      } else if (hud.menuCameraMode === 'overhead') {
        cameraRig.updateMenuOverhead(elapsed);
      } else {
        cameraRig.updateMenuOrbit(playerRacer.mesh, elapsed);
      }
      engine.render(false);
      return;
    }

    if (rState === RACE_STATES.PAUSED) {
      engine.renderer.render(engine.scene, engine.camera);
      return;
    }

    // Countdown audio cues
    if (rState === RACE_STATES.COUNTDOWN) {
      const cd = raceManager.getCountdownDisplay();
      if (cd && cd.text !== lastCountdownMark) {
        lastCountdownMark = cd.text;
        audio.playTone(cd.text === 'GO!' ? 880 : 440, cd.text === 'GO!' ? 0.28 : 0.14);
      }
    } else if (lastState === RACE_STATES.COUNTDOWN && rState === RACE_STATES.RACING) {
      audio.playTone(880, 0.3);
      hud.showLapToast('LIGHTS OUT — RACE STARTED!');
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

    for (const ai of aiControllers) {
      ai.update(frameDt, physics.vehicles, isRacing || isFinished);
    }

    accumulator += frameDt;
    const tPhyStart = performance.now();
    let phySteps = 0;
    while (accumulator >= FIXED_DT && phySteps < 2) {
      physics.stepFixed(FIXED_DT);
      accumulator -= FIXED_DT;
      phySteps += 1;
    }
    if (accumulator > FIXED_DT) accumulator = 0;
    const phyElapsedMs = performance.now() - tPhyStart;
    smoothedPhysicsMs = smoothedPhysicsMs * 0.85 + phyElapsedMs * 0.15;

    const interpAlpha = accumulator / FIXED_DT;
    for (const r of racers) {
      r.vehicle.getInterpolatedPose(interpAlpha, _pos, _quat);
      r.mesh.position.copy(_pos);
      r.mesh.quaternion.copy(_quat);

      updateCarVisual(r.mesh, {
        dt: frameDt,
        speed: r.vehicle.speedMs,
        steerAngle: r.vehicle.steerAngle,
        accel: r.vehicle.throttleInput * 20,
        braking: r.vehicle.controls.throttle < -0.1 || r.vehicle.controls.handbrake,
        wheelRotations: r.vehicle.getWheelRotations(),
        wheelSuspensionOffsets: r.vehicle.getWheelSuspensionOffsets(),
      });
    }

    const raceEvents = raceManager.update(frameDt);
    if (raceEvents.lapCompletedEvent) {
      const ev = raceEvents.lapCompletedEvent;
      const isNewPb = hud.savePersonalBest(ev.lapTimeMs);
      hud.showLapToast(
        `LAP ${ev.lapJustFinished} COMPLETE — ${formatRaceTime(ev.lapTimeMs)}${isNewPb ? ' (NEW TRACK RECORD!)' : ''}`
      );
    }

    const snapshot = raceManager.getSnapshot();
    if (raceManager.state === RACE_STATES.FINISHED && lastState !== RACE_STATES.FINISHED) {
      hud.showResults(snapshot.standings);
    }

    let inTunnel = false;
    if (playerRacer) {
      const pv = playerRacer.vehicle;
      inTunnel = Boolean(
        circuit.isPointInTunnel?.(playerRacer.mesh.position.x, playerRacer.mesh.position.z)
      );

      cameraRig.update(playerRacer.mesh, frameDt, {
        speed: pv.speedMs,
        steerAngle: pv.steerAngle,
        longAccel: pv.longAccel,
        latAccel: pv.latAccel,
        worldVel: pv.worldVel,
        boosting: pv.boosting,
        braking: pv.braking,
        inTunnel,
        surfaceType: pv.surfaceType,
        getGroundHeightAt: circuit.getGroundHeightAt,
        raycastEnvironment: physics.raycastEnvironment,
      });
      engine.updateShadowFocus(playerRacer.mesh.position.x, playerRacer.mesh.position.z);

      if (isRacing && pv.gear !== lastPlayerGear) {
        if (pv.gear >= 1 && lastPlayerGear >= 1) {
          audio.playShiftBlip(pv.gear > lastPlayerGear);
        }
        lastPlayerGear = pv.gear;
      }
      if (isRacing && pv.collisionImpact > 7.0 && collisionAudioCooldown <= 0) {
        audio.playCollision(pv.collisionImpact);
        collisionAudioCooldown = 0.25;
      }

      const idleBase = playerRacer.carSpec.audioProfile?.idleRpm || 950;
      const maxRpm = playerRacer.carSpec.redlineRpm || 8400;
      let effectiveRpm = pv.rpm;
      if (rState === RACE_STATES.COUNTDOWN && Math.abs(pv.actualSpeedMs) < 1.5) {
        const targetGridRev = pInput.throttle > 0.05 ? idleBase + pInput.throttle * (maxRpm * 0.62) : idleBase;
        countdownRevRpm += (targetGridRev - countdownRevRpm) * Math.min(1, frameDt * 7.5);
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
        dt: frameDt,
      });

      engine.camera.updateMatrixWorld();
      _listenerRight.setFromMatrixColumn(engine.camera.matrixWorld, 0);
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
      circuit.updateEnvironment?.(elapsed, 0.7 + crowdExcite);
    }

    let trackDebug = null;
    if (debugTrack && playerRacer) {
      const px = playerRacer.mesh.position.x;
      const pz = playerRacer.mesh.position.z;
      const hint = playerRacer.vehicle.nearestSampleIdx ?? -1;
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

    hud.updateRaceTelemetry(snapshot, circuit, frameDt, { inTunnel, trackDebug });

    if (isRacing || isFinished) {
      tireSmoke.emitFromRacers(racers, frameDt);
    }
    tireSmoke.update(frameDt, engine.camera);

    engine.updateSky(elapsed);
    engine.render();
  }

  tick();
}

bootstrap().catch((err) => {
  console.error('Apex Racing 3D startup error:', err);
  const lbl = document.getElementById('loading-label');
  if (lbl) lbl.textContent = `Startup Error: ${err?.message || err}`;
});
