import { TRACK_PRESETS } from '../tracks/circuit.js';
import { PAINT_SWATCHES, SPORTS_CARS, getCarSpec } from '../vehicles/carSpecs.js';
import {
  DEFAULT_CAR_SETUP,
  SETUP_PRESETS,
  TIRE_COMPOUNDS,
  computeEffectiveRatings,
  getPresetSetup,
  normalizeCarSetup,
} from '../vehicles/carSetup.js';
import { resolveMultiplayerServerUrl } from '../multiplayer/networkClient.js';
import {
  renderMultiplayerResultsMarkup,
  renderMultiplayerScreensMarkup,
  updateLobbyDOM,
} from './multiplayerUi.js';
import { renderAnalogSpeedometer } from './speedometer.js';
import { computeTrackMapBounds, renderCircuitPreview, renderTrackMap } from './trackMap.js';
import { getAdjacentCarId, getGarageCarIndex, getGarageCarMeta } from './garageCatalog.js';

export function formatRaceTime(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--.--';
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const hundredths = Math.floor((totalSec * 100) % 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export class GameHUD {
  constructor(rootEl, callbacks) {
    this.root = rootEl;
    this.callbacks = callbacks;
    this.selectedCarId = SPORTS_CARS[0].id;
    this.selectedColor = SPORTS_CARS[0].defaultColor;
    this.selectedSetup = normalizeCarSetup(DEFAULT_CAR_SETUP);
    this.tuningExpanded = false;
    this.selectedTrackId = TRACK_PRESETS[0].id;
    this.selectedLaps = 3;
    this.selectedQuality = 'auto';
    this.selectedLighting = 'daylight';
    this.menuCameraMode = 'showroom';
    this.fpsVisible = false;
    this.fullMapVisible = false;
    this.touchControlsVisible = false;
    this.gamepadConnected = false;
    this.activeInputMethod = 'keyboard';
    this._mobileGateEnabled = false;
    this.minimapBounds = null;
    this.toastTimer = 0;
    this._uiRedrawAcc = 0;
    this._lastLeaderboardSig = '';
    this.mpCreateLaps = 3;
    this.mpCreateTrackId = TRACK_PRESETS[0].id;
    this.screenMode = 'menu';

    this.personalBestMs = this._loadPersonalBest(this.selectedTrackId);
    this.mobileMapMode = 'mini';
    this._minimapBoundsTrackId = null;
    this._mobProgrammaticScrollUntil = 0;
    this._mobScrollTimer = null;

    this.loadingOverlay = document.getElementById('loading-overlay');
    this.loadingLabel = document.getElementById('loading-label');
    this.loadingFill = document.getElementById('loading-fill');
    this.loadingPct = document.getElementById('loading-pct');

    this._render();
    this._bindEvents();
  }

  _bestLapStorageKey(trackId = this.selectedTrackId) {
    return !trackId || trackId === 'gp-circuit' ? 'apex_best_lap_ms' : `apex_best_lap_ms_${trackId}`;
  }

  _loadPersonalBest(trackId = this.selectedTrackId) {
    try {
      const raw = window.localStorage?.getItem(this._bestLapStorageKey(trackId));
      const num = Number(raw);
      return Number.isFinite(num) && num > 1000 ? num : null;
    } catch {
      return null;
    }
  }

  setPersonalBestTrack(trackId) {
    this.personalBestMs = this._loadPersonalBest(trackId);
    const el = document.getElementById('menu-best-lap');
    if (el) el.textContent = formatRaceTime(this.personalBestMs);
  }

  savePersonalBest(ms) {
    if (!Number.isFinite(ms) || ms <= 1000) return false;
    if (this.personalBestMs === null || ms < this.personalBestMs) {
      this.personalBestMs = ms;
      try {
        window.localStorage?.setItem(this._bestLapStorageKey(this.selectedTrackId), String(Math.round(ms)));
      } catch {
        // Ignore storage quota issues
      }
      const el = document.getElementById('menu-best-lap');
      if (el) el.textContent = formatRaceTime(ms);
      return true;
    }
    return false;
  }

  _render() {
    const activeCar = getCarSpec(this.selectedCarId);
    const activeMeta = getGarageCarMeta(activeCar.id);
    const activeIdx = getGarageCarIndex(activeCar.id);
    const totalCars = SPORTS_CARS.length;

    this.root.innerHTML = `
      <header class="topbar">
        <div class="brand-row">
          <div class="brand-mark">A</div>
          <div class="brand-text">
            <strong>APEX RACING 3D</strong>
            <small>GRAND PRIX MOTORSPORT SIMULATOR</small>
          </div>
        </div>
        <div class="top-status">
          <button id="btn-tc" class="chip-btn" type="button">TC ON</button>
          <button id="btn-lights" class="chip-btn active" type="button" title="Toggle Headlights (L)">LIGHTS ON</button>
          <button id="btn-mute" class="chip-btn" type="button">AUDIO ON</button>
          <button id="btn-touch-toggle" class="chip-btn" type="button" title="Toggle On-Screen Touch Controls">TOUCH</button>
          <span id="input-chip" class="status-chip input-chip" title="Active Control Method">KB</span>
          <span id="quality-chip" class="status-chip">AUTO</span>
          <span id="cam-chip" class="status-chip">CHASE CAM</span>
          <button id="btn-perf" class="chip-btn" type="button" title="Toggle Performance Diagnostics (F)">PERF</button>
          <span id="fps-chip" class="status-chip hidden">60 FPS</span>
        </div>
      </header>

      ${renderMultiplayerScreensMarkup(this.selectedCarId, this.selectedColor, resolveMultiplayerServerUrl())}

      <div id="mobile-landscape-gate" class="mobile-landscape-gate hidden" role="status" aria-live="polite" aria-label="Rotate your device to landscape">
        <div class="mobile-rotate-wrap">
          <svg class="rotate-phone-svg" viewBox="0 0 64 64" width="76" height="76" fill="none" aria-hidden="true">
            <rect x="20" y="10" width="24" height="44" rx="4.5" stroke="#fbbf24" stroke-width="3.2" fill="rgba(251,191,36,0.08)" />
            <circle cx="32" cy="48" r="2" fill="#fbbf24" />
            <line x1="27" y1="15" x2="37" y2="15" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" />
          </svg>
          <p class="rotate-msg">ROTATE YOUR DEVICE TO LANDSCAPE</p>
        </div>
      </div>

      <section id="menu-screen" class="menu-screen showroom-stage hidden">
        <!-- Dedicated Mobile Garage (Portrait + Landscape, shown via body.is-mobile-ui) -->
        <div id="mobile-garage" class="mobile-garage" aria-label="Mobile Garage">
          <div class="mob-garage-top">
            <div class="mob-brand-pill">
              <span class="mob-brand-mark" aria-hidden="true">A</span>
              <span class="mob-brand-copy">
                <strong>APEX 3D</strong>
                <small id="mob-track-name">${this.selectedTrackId === 'hyderabad-kokapet' ? 'KOKAPET' : this.selectedTrackId === 'hyderabad-orr' ? 'HYD ORR' : this.selectedTrackId === 'daytona-road-course' ? 'DAYTONA 24H' : 'GP CIRCUIT'}</small>
              </span>
            </div>
            <div class="mob-garage-actions">
              <button id="btn-mob-cam" type="button" class="mob-icon-pill">CAM</button>
              <button id="btn-mob-light" type="button" class="mob-icon-pill">DAY</button>
              <button id="btn-mob-mute" type="button" class="mob-icon-pill">SND</button>
              <button id="btn-mob-settings" type="button" class="mob-icon-pill mob-settings-toggle" aria-expanded="false" aria-controls="mob-settings-drawer">
                <span aria-hidden="true">⚙</span>
                <span id="mob-settings-summary">GP · 3L · AUTO</span>
              </button>
            </div>
          </div>

          <div class="mob-garage-stage">
            <aside id="mob-settings-drawer" class="mob-settings-drawer hidden" aria-label="Race Settings">
              <div class="mob-drawer-head">
                <span class="mob-sec-label">RACE SETTINGS</span>
                <button id="btn-mob-settings-close" type="button" class="mob-drawer-close" aria-label="Close Settings">✕</button>
              </div>
              <div class="mob-section">
                <span class="mob-sec-label">TRACK</span>
                <div class="mob-seg-row">
                  ${TRACK_PRESETS.map(
                    (t) => `
                    <button type="button" class="mob-seg-btn ${t.id === this.selectedTrackId ? 'active' : ''}" data-track-id="${t.id}">
                      ${t.id === 'hyderabad-kokapet' ? 'KOKAPET' : t.id === 'hyderabad-orr' ? 'HYD ORR' : t.id === 'daytona-road-course' ? 'DAYTONA' : 'GP'}
                    </button>`
                  ).join('')}
                </div>
              </div>
              <div class="mob-section">
                <span class="mob-sec-label">LAPS</span>
                <div class="mob-seg-row">
                  <button type="button" class="mob-seg-btn active" data-laps="3">3 LAPS</button>
                  <button type="button" class="mob-seg-btn" data-laps="5">5 LAPS</button>
                </div>
              </div>
              <div class="mob-section">
                <span class="mob-sec-label">GRAPHICS</span>
                <div class="mob-seg-row mob-qual-row">
                  <button type="button" class="mob-seg-btn active" data-qual="auto">AUTO</button>
                  <button type="button" class="mob-seg-btn" data-qual="low">LOW</button>
                  <button type="button" class="mob-seg-btn" data-qual="medium">MED</button>
                  <button type="button" class="mob-seg-btn" data-qual="high">HI</button>
                </div>
              </div>
              <div class="mob-section">
                <span class="mob-sec-label">LIVERY COLOR</span>
                <div class="mob-swatch-row">
                  ${PAINT_SWATCHES.map(
                    (s) => `
                    <button
                      type="button"
                      class="mob-swatch ${s.hex === this.selectedColor ? 'active' : ''}"
                      data-color="${s.hex}"
                      title="${s.label}"
                      style="background:#${s.hex.toString(16).padStart(6, '0')}"
                    ></button>`
                  ).join('')}
                </div>
              </div>
            </aside>
          </div>

          <div class="mob-garage-deck">
            <div class="mob-selected-info" aria-live="polite">
              <div class="mob-sel-head">
                <span id="mob-car-make" class="mob-sel-make">${activeMeta.manufacturer}</span>
                <strong id="mob-car-name">${activeMeta.fullName}</strong>
              </div>
              <div class="mob-sel-meta">
                <span id="mob-car-team" class="mob-sel-team">${activeMeta.drivetrain}</span>
                <span class="mob-sel-stats">
                  <b>SPD <em id="mob-stat-spd">${activeCar.topSpeedRating}</em></b>
                  <b>ACC <em id="mob-stat-acc">${activeCar.accelRating}</em></b>
                  <b>HDL <em id="mob-stat-hdl">${activeCar.handlingRating}</em></b>
                </span>
              </div>
            </div>

            <div class="mob-selector-shell">
              <div class="mob-carousel-nav">
                <button id="btn-mob-car-prev" type="button" class="mob-nav-arrow" aria-label="Previous car">‹</button>
                <div class="mob-nav-mid">
                  <span id="mob-car-counter" class="mob-car-counter">${activeIdx + 1} of ${totalCars}</span>
                  <div id="mob-car-dots" class="mob-car-dots" role="tablist" aria-label="Vehicle position">
                    ${SPORTS_CARS.map((c, idx) => {
                      const meta = getGarageCarMeta(c.id);
                      return `<button type="button" class="mob-car-dot ${c.id === this.selectedCarId ? 'active' : ''}" data-dot-car-id="${c.id}" aria-label="${idx + 1}: ${meta.fullName}"></button>`;
                    }).join('')}
                  </div>
                </div>
                <button id="btn-mob-car-next" type="button" class="mob-nav-arrow" aria-label="Next car">›</button>
              </div>

              <div id="mob-car-carousel" class="mob-car-carousel" role="listbox" aria-label="Select Car">
                ${SPORTS_CARS.map((c) => {
                  const meta = getGarageCarMeta(c.id);
                  const isAct = c.id === this.selectedCarId;
                  return `
                  <button
                    type="button"
                    role="option"
                    aria-selected="${isAct ? 'true' : 'false'}"
                    class="mob-car-card ${isAct ? 'active' : ''}"
                    data-car-id="${c.id}"
                  >
                    <div class="mob-car-thumb">
                      <img src="${meta.thumbnail}" alt="${meta.fullName}" loading="eager" draggable="false" />
                    </div>
                    <div class="mob-car-body">
                      <strong>${meta.fullName}</strong>
                      <small>${meta.manufacturer}</small>
                    </div>
                  </button>`;
                }).join('')}
              </div>
            </div>

            <div class="mob-garage-cta">
              <button id="btn-mob-start-race" class="mob-race-btn" type="button">RACE NOW →</button>
            </div>
          </div>
        </div>

        <div class="showroom-top-row">
          <div class="showroom-hero-info">
            <div class="showroom-meta-line">
              <span id="menu-track-label" class="intro-eyebrow">APEX GP CIRCUIT</span>
              <div style="display:flex;align-items:center;gap:6px">
                <button id="btn-sp-back-mode" type="button" class="mini-chip-btn hidden">← MODES</button>
                <span class="pb-badge">BEST <strong id="menu-best-lap">${formatRaceTime(this.personalBestMs)}</strong></span>
              </div>
            </div>
            <h1 id="showroom-car-name" class="showroom-title">${activeMeta.fullName}</h1>
            <p id="showroom-car-class" class="showroom-subtitle">${activeMeta.manufacturer.toUpperCase()} · ${activeMeta.teamLabel}</p>
            <div class="stat-bars compact">
              <div class="stat-row">
                <span>SPD</span>
                <div class="stat-track"><div id="stat-speed" class="stat-fill" style="width:${activeCar.topSpeedRating}%"></div></div>
                <strong id="val-speed">${activeCar.topSpeedRating}</strong>
              </div>
              <div class="stat-row">
                <span>ACC</span>
                <div class="stat-track"><div id="stat-accel" class="stat-fill" style="width:${activeCar.accelRating}%"></div></div>
                <strong id="val-accel">${activeCar.accelRating}</strong>
              </div>
              <div class="stat-row">
                <span>HDL</span>
                <div class="stat-track"><div id="stat-hand" class="stat-fill" style="width:${activeCar.handlingRating}%"></div></div>
                <strong id="val-hand">${activeCar.handlingRating}</strong>
              </div>
            </div>

            <div class="setup-garage-panel">
              <div class="session-head-row">
                <span class="dock-mini-label">GT3 SETUP PRESET</span>
                <button id="btn-toggle-tuning" type="button" class="mini-chip-btn">TUNE SETUP ▾</button>
              </div>
              <div class="setup-preset-row">
                ${Object.values(SETUP_PRESETS)
                  .map(
                    (p) => `
                  <button type="button" class="pill-opt ${p.id === this.selectedSetup.preset ? 'active' : ''}" data-setup-preset="${p.id}">
                    ${p.id === 'high-speed' ? 'LOW DRAG' : p.id === 'high-downforce' ? 'HIGH DF' : p.id === 'wet' ? 'WET' : 'BALANCED'}
                  </button>`
                  )
                  .join('')}
              </div>
              <div id="setup-tune-body" class="setup-tune-body hidden">
                <div class="compound-row">
                  ${Object.values(TIRE_COMPOUNDS)
                    .map(
                      (c) => `
                    <button type="button" class="pill-opt ${c.id === this.selectedSetup.tireCompound ? 'active' : ''}" data-setup-compound="${c.id}">
                      ${c.label.split(' ')[0]}
                    </button>`
                    )
                    .join('')}
                </div>
                <div class="setup-slider-row">
                  <span>ENGINE MAP</span>
                  <input id="tune-engine-map" type="range" min="-1" max="1" step="1" value="0" />
                  <strong id="val-tune-engine">RACE</strong>
                </div>
                <div class="setup-slider-row">
                  <span>BRAKE BIAS</span>
                  <input id="tune-brake-bias" type="range" min="50" max="64" step="1" value="56" />
                  <strong id="val-tune-bias">56% F</strong>
                </div>
                <div class="setup-slider-row">
                  <span>SUSPENSION</span>
                  <input id="tune-susp" type="range" min="-2" max="2" step="1" value="0" />
                  <strong id="val-tune-susp">0</strong>
                </div>
                <div class="setup-slider-row">
                  <span>RIDE HEIGHT</span>
                  <input id="tune-height" type="range" min="-1" max="1" step="1" value="0" />
                  <strong id="val-tune-height">0 mm</strong>
                </div>
                <div class="setup-slider-row">
                  <span>REAR WING</span>
                  <input id="tune-aero" type="range" min="-2" max="2" step="1" value="0" />
                  <strong id="val-tune-aero">0.0°</strong>
                </div>
                <div class="setup-slider-row">
                  <span>GEAR SPREAD</span>
                  <input id="tune-gear" type="range" min="-2" max="2" step="1" value="0" />
                  <strong id="val-tune-gear">STD</strong>
                </div>
              </div>
            </div>
          </div>

          <div class="showroom-session-dock">
            <div class="session-head-row">
              <span class="dock-mini-label">CIRCUIT</span>
              <div class="session-toggles">
                <button id="btn-menu-cam" type="button" class="mini-chip-btn">AERIAL VIEW</button>
                <button id="btn-lighting" type="button" class="mini-chip-btn">DAYLIGHT</button>
              </div>
            </div>
            <div id="track-grid" class="pill-row track-row">
              ${TRACK_PRESETS.map(
                (t) => `
                <button type="button" class="pill-opt ${t.id === this.selectedTrackId ? 'active' : ''}" data-track-id="${t.id}" title="${t.subtitle}">
                  ${t.shortName}
                </button>`
              ).join('')}
            </div>
            <div class="menu-map-box">
              <canvas id="menu-map-canvas" width="220" height="104"></canvas>
            </div>
            <div class="pill-row session-subrow">
              <button type="button" class="pill-opt active" data-laps="3">3 LAPS</button>
              <button type="button" class="pill-opt" data-laps="5">5 LAPS</button>
              <button type="button" class="pill-opt active" data-qual="auto">AUTO</button>
              <button type="button" class="pill-opt" data-qual="low">LOW</button>
              <button type="button" class="pill-opt" data-qual="medium">MED</button>
              <button type="button" class="pill-opt" data-qual="high">HIGH</button>
              <button type="button" class="pill-opt" data-qual="ultra">ULTRA</button>
            </div>
          </div>
        </div>

        <div class="showroom-bottom-dock">
          <div class="car-deck-header">
            <div class="car-deck-title-group">
              <span class="dock-mini-label">SELECT GT3 VEHICLE</span>
              <span id="car-deck-counter" class="car-deck-counter">${activeIdx + 1} of ${totalCars}</span>
              <span class="car-deck-hint" aria-hidden="true">← / → TO BROWSE</span>
            </div>

            <div class="car-deck-controls">
              <div class="paint-cluster">
                <span class="dock-mini-label">LIVERY</span>
                <div id="swatch-row" class="swatch-row">
                  ${PAINT_SWATCHES.map(
                    (s) => `
                    <button
                      type="button"
                      class="swatch-btn ${s.hex === this.selectedColor ? 'active' : ''}"
                      data-color="${s.hex}"
                      title="${s.label}"
                      aria-label="${s.label}"
                      style="background:#${s.hex.toString(16).padStart(6, '0')}"
                    ></button>`
                  ).join('')}
                </div>
              </div>

              <div class="car-nav-group">
                <button id="btn-car-prev" type="button" class="car-nav-btn" aria-label="Previous vehicle">‹</button>
                <button id="btn-car-next" type="button" class="car-nav-btn" aria-label="Next vehicle">›</button>
              </div>

              <button id="btn-start-race" class="btn-launch" type="button">RACE NOW →</button>
            </div>
          </div>

          <div class="car-strip-viewport">
            <div id="car-grid" class="car-strip" role="listbox" aria-label="GT3 Vehicles">
              ${SPORTS_CARS.map((c) => {
                const meta = getGarageCarMeta(c.id);
                const isAct = c.id === this.selectedCarId;
                return `
                <button
                  type="button"
                  role="option"
                  aria-selected="${isAct ? 'true' : 'false'}"
                  class="car-pill ${isAct ? 'active' : ''}"
                  data-car-id="${c.id}"
                >
                  <div class="car-card-thumb">
                    <img src="${meta.thumbnail}" alt="${meta.fullName}" loading="eager" draggable="false" />
                    <span class="car-card-make">${meta.manufacturer}</span>
                    <span class="car-card-active-tag" aria-hidden="true">ACTIVE</span>
                  </div>
                  <div class="car-card-meta">
                    <strong class="car-card-name">${meta.fullName}</strong>
                    <small class="car-card-team">${meta.teamLabel}</small>
                    <div class="car-card-stats">
                      <span>SPD <b>${c.topSpeedRating}</b></span>
                      <span>ACC <b>${c.accelRating}</b></span>
                      <span>HDL <b>${c.handlingRating}</b></span>
                    </div>
                  </div>
                </button>`;
              }).join('')}
            </div>
          </div>
        </div>
      </section>

      <div id="hud-layer" class="hud-layer hidden">
        <div id="mp-hud-bar" class="mp-hud-bar hidden">
          <span id="mp-hud-room" class="mp-hud-pill">ROOM ------</span>
          <span id="mp-hud-active" class="mp-hud-pill">2 ACTIVE</span>
          <span id="mp-hud-conn" class="mp-hud-pill ok">CONNECTED</span>
          <span id="mp-hud-net" class="mp-hud-pill">NET --</span>
        </div>
        <div id="mp-finished-banner" class="mp-finished-banner hidden"></div>

        <!-- Section 6 TOP-CENTER: Race Timer, Sector Progress Bar, Countdown & Wrong-Way Alert -->
        <div class="hud-top-center">
          <div class="telemetry-card center-timer">
            <span class="telemetry-label">RACE TIME</span>
            <div id="hud-time" class="telemetry-value">00:00.00</div>
          </div>
          <div class="telemetry-card center-sector">
            <div class="sector-head">
              <span class="telemetry-label">SECTOR CHECKPOINT</span>
              <strong id="hud-cp" class="sector-frac">0 / 6</strong>
            </div>
            <div class="cp-progress-track"><div id="hud-cp-fill" class="cp-progress-fill"></div></div>
          </div>
        </div>

        <!-- Section 6 TOP-RIGHT: Position, Lap Counter, Pause Button & Compact Standings Leaderboard -->
        <div class="hud-top-right">
          <div class="hud-cards-row">
            <div class="telemetry-card">
              <span class="telemetry-label">POSITION</span>
              <div id="hud-pos" class="telemetry-value">1 / 6</div>
            </div>
            <div class="telemetry-card">
              <span class="telemetry-label">LAP</span>
              <div id="hud-lap" class="telemetry-value">1 / 3</div>
            </div>
            <button id="btn-hud-pause" class="hud-pause-btn" type="button" aria-label="Pause Race" title="Pause Race">⏸ PAUSE</button>
          </div>
          <div id="leaderboard-card" class="leaderboard-card"></div>
        </div>

        <!-- Section 6 BOTTOM-LEFT: Spline-Derived Minimap + Clickable Expandable Map -->
        <div id="minimap-wrap" class="minimap-wrap" title="Click or press TAB for Full Track Map">
          <canvas id="minimap-canvas" width="312" height="256"></canvas>
          <span class="minimap-hint">TAB • FULL MAP</span>
        </div>

        <div id="fullmap-overlay" class="fullmap-overlay hidden">
          <div class="fullmap-card">
            <div class="fullmap-header">
              <h3 id="fullmap-title">APEX INTERNATIONAL CIRCUIT — LIVE TRACK MAP</h3>
              <button id="btn-close-fullmap" class="chip-btn" type="button">CLOSE (TAB)</button>
            </div>
            <canvas id="fullmap-canvas" width="760" height="520"></canvas>
          </div>
        </div>

        <div id="countdown-banner" class="countdown-banner hidden">
          <div id="countdown-num" class="countdown-num">3</div>
          <div id="countdown-sub" class="countdown-sub">ENGINES READY</div>
        </div>

        <div id="wrong-way-banner" class="wrong-way-banner hidden">WRONG WAY — TURN AROUND</div>
        <div id="lap-toast" class="lap-toast hidden"></div>
        <div id="track-debug-panel" class="hidden" style="position:fixed;left:24px;top:68px;z-index:40;padding:8px 10px;border-radius:8px;background:rgba(10,14,22,0.84);border:1px solid rgba(56,217,98,0.45);color:#d1fae5;font:600 11px/1.45 monospace;pointer-events:none"></div>

        <!-- Section 5 & 6 BOTTOM-RIGHT: Crystal Analog Speedometer + Nitro Boost & Status Pills -->
        <div class="hud-bottom-right">
          <div class="status-card crystal-panel">
            <div class="status-card-head">
              <span>NITRO BOOST</span>
              <strong id="hud-nitro-pct">100%</strong>
            </div>
            <div class="nitro-track"><div id="hud-nitro-fill" class="nitro-fill"></div></div>
            <div class="status-pills-row">
              <span id="hud-tc-badge" class="status-pill active-cyan">TC ON</span>
              <span id="hud-pill-lights" class="status-pill active-cyan">LIGHTS</span>
              <span id="hud-pill-brake" class="status-pill">BRAKE</span>
              <span id="hud-pill-drift" class="status-pill">DRIFT</span>
              <span id="hud-pill-brkt" class="status-pill">BRK OK</span>
              <span id="hud-pill-dmg" class="status-pill hidden">DMG 0%</span>
              <span id="hud-pill-offroad" class="status-pill">OFF-TRACK</span>
              <span id="hud-pill-tunnel" class="status-pill hidden">TUNNEL</span>
            </div>
          </div>
          <div class="analog-speedo-card crystal-speedo">
            <canvas id="speedo-canvas" width="240" height="240"></canvas>
            <div class="speedo-rpm-footer">
              <div class="rpm-row-head">
                <span>ENGINE RPM</span>
                <strong id="hud-rpm-val">1.0k</strong>
              </div>
              <div class="rpm-track"><div id="hud-rpm-fill" class="rpm-fill"></div></div>
            </div>
          </div>
        </div>

        <!-- Minimal Mobile Cockpit HUD (shown via body.is-mobile-ui) -->
        <div id="mobile-hud-cockpit" class="mobile-hud-cockpit" aria-label="Mobile Race Telemetry">
          <div class="mob-hud-tl">
            <div class="mob-hud-pills-row">
              <div class="mob-hud-pill"><small>POS</small><strong id="mob-hud-pos">P1/6</strong></div>
              <div class="mob-hud-pill"><small>LAP</small><strong id="mob-hud-lap">1/3</strong></div>
            </div>
            <div class="mob-telemetry-card" aria-label="Digital Telemetry">
              <div class="mob-speed-row">
                <div class="mob-speed-block">
                  <strong id="mob-speed">0</strong>
                  <small>KM/H</small>
                </div>
                <div class="mob-gear-badge" id="mob-gear">1</div>
              </div>
              <div class="mob-bar-row">
                <span class="mob-bar-lbl">RPM</span>
                <div class="mob-bar-track mob-rpm-track">
                  <div id="mob-rpm-fill" class="mob-rpm-fill"></div>
                  <i class="mob-shift-tick" aria-hidden="true"></i>
                </div>
              </div>
              <div class="mob-bar-row mob-nitro-row">
                <span class="mob-bar-lbl">N2O</span>
                <div class="mob-bar-track mob-nitro-track">
                  <div id="mob-nitro-fill" class="mob-nitro-fill"></div>
                </div>
                <b id="mob-nitro-pct">100%</b>
              </div>
              <div class="mob-status-row" aria-label="Driving Status">
                <span id="mob-status-gas" class="mob-stat-chip">GAS</span>
                <span id="mob-status-brk" class="mob-stat-chip">BRK</span>
                <span id="mob-status-nos" class="mob-stat-chip">NOS</span>
              </div>
            </div>
          </div>

          <div class="mob-hud-tc">
            <span id="mob-hud-time">00:00.00</span>
          </div>

          <div class="mob-hud-tr">
            <button type="button" class="mob-hud-btn mob-map-btn" id="btn-mob-map" aria-label="Cycle Map View">MAP <em id="mob-map-mode-lbl">MINI</em></button>
            <button type="button" class="mob-hud-btn" id="btn-mob-hud-cam" aria-label="Switch Camera">CAM</button>
            <button type="button" class="mob-hud-btn" data-touch="lookBack" aria-label="Look Back">BACK</button>
            <button type="button" class="mob-hud-btn mob-pause-btn" id="btn-mob-pause" aria-label="Pause Race">
              <svg class="mob-pause-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="5" y="4" width="5" height="16" rx="2" />
                <rect x="14" y="4" width="5" height="16" rx="2" />
              </svg>
            </button>
          </div>

          <div id="mob-map-panel" class="mob-map-panel mode-mini" data-map-mode="mini" aria-label="Track Map">
            <div class="mob-map-head">
              <span id="mob-map-track-name">GP CIRCUIT</span>
              <span class="mob-map-sectors">
                <i class="s1">S1</i><i class="s2">S2</i><i class="s3">S3</i>
              </span>
              <button type="button" id="btn-mob-map-close" class="mob-map-close" aria-label="Return to Mini-Map">✕</button>
            </div>
            <canvas id="mob-map-canvas" width="480" height="280"></canvas>
          </div>
        </div>

        <div id="touch-controls" class="touch-controls" aria-label="Touch Driving Controls">
          <div class="touch-cluster touch-cluster-left">
            <button type="button" class="touch-btn touch-glass-sq touch-steer-btn" data-touch="left" aria-label="Steer Left">
              <svg class="glass-arrow-svg" viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
                <path d="M27.5 6.8L8.2 18l19.3 11.2-5.4-11.2 5.4-11.2z" />
              </svg>
            </button>
            <button type="button" class="touch-btn touch-glass-sq touch-steer-btn" data-touch="right" aria-label="Steer Right">
              <svg class="glass-arrow-svg" viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
                <path d="M8.5 6.8L27.8 18 8.5 29.2l5.4-11.2-5.4-11.2z" />
              </svg>
            </button>
          </div>
          <div class="touch-cluster touch-cluster-right">
            <div class="touch-secondary-row">
              <button type="button" class="touch-btn touch-glass-sq touch-hb-glass" data-touch="handbrake" aria-label="Handbrake">
                <svg class="glass-hb-svg" viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true">
                  <circle cx="18" cy="18" r="9.5" />
                  <path d="M7.5 11.5a13 13 0 0 0 0 13M28.5 11.5a13 13 0 0 1 0 13" stroke-linecap="round" />
                  <text x="18" y="22.3" text-anchor="middle" fill="currentColor" stroke="none" font-family="Barlow Condensed, sans-serif" font-weight="900" font-size="13">P</text>
                </svg>
              </button>
            </div>
            <div class="touch-pedal-row">
              <button type="button" class="touch-btn touch-glass-sq touch-nitro touch-nitro-glass" data-touch="nitro" aria-label="Nitro Boost">
                <svg class="glass-nitro-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M13.6 2.2L4.8 13.4h6.1l-1.1 8.4 9.4-11.3h-6.1l.5-8.3z" />
                </svg>
                <span class="glass-nitro-label">NITRO</span>
                <i class="touch-nitro-charge"><b id="touch-nitro-bar"></b></i>
              </button>
              <button type="button" class="touch-btn touch-glass-pill touch-brake-glass" data-touch="brake" aria-label="Brake or Reverse">
                <svg class="glass-brake-svg" viewBox="0 0 46 62" fill="currentColor" aria-hidden="true">
                  <path d="M7 9c0-2.8 2.2-5 5-5h22c2.8 0 5 2.2 5 5v18c0 5-2 11-3.4 20-.4 2.4-2.5 4-4.9 4H15.3c-2.4 0-4.5-1.6-4.9-4C9 38 7 32 7 27V9z" fill-opacity="0.92" />
                  <g fill="#7c8594" fill-opacity="0.88">
                    <circle cx="14" cy="11.5" r="1.4" /><circle cx="23" cy="11.5" r="1.4" /><circle cx="32" cy="11.5" r="1.4" />
                    <circle cx="18.5" cy="17" r="1.4" /><circle cx="27.5" cy="17" r="1.4" />
                    <circle cx="14" cy="22.5" r="1.4" /><circle cx="23" cy="22.5" r="1.4" /><circle cx="32" cy="22.5" r="1.4" />
                    <rect x="12" y="34" width="22" height="3.2" rx="1.6" />
                    <rect x="12.8" y="40" width="20.4" height="3.2" rx="1.6" />
                    <rect x="13.8" y="46" width="18.4" height="3" rx="1.5" />
                  </g>
                </svg>
              </button>
              <button type="button" class="touch-btn touch-glass-pill touch-gas-glass" data-touch="accel" aria-label="Accelerate">
                <svg class="glass-gas-svg" viewBox="0 0 52 94" fill="currentColor" aria-hidden="true">
                  <path d="M16 5c0-2.8 2.2-5 5-5h21c2.8 0 5 2.2 5 5v82c0 2.8-2.2 5-5 5H10c-2.8 0-5-2.2-5-5V66c0-5.2 2.4-10.2 6.8-13.2L16 50V5z" fill-opacity="0.92" />
                  <g fill="#7c8594" fill-opacity="0.88">
                    <circle cx="24" cy="12" r="2" /><circle cx="38" cy="12" r="2" />
                    <circle cx="31" cy="21" r="2" />
                    <circle cx="24" cy="30" r="2" /><circle cx="38" cy="30" r="2" />
                    <circle cx="31" cy="39" r="2" />
                    <circle cx="24" cy="48" r="2" /><circle cx="38" cy="48" r="2" />
                    <rect x="11" y="64" width="30" height="4.2" rx="2.1" />
                    <rect x="11" y="72.5" width="30" height="4.2" rx="2.1" />
                    <rect x="11" y="81" width="30" height="4.2" rx="2.1" />
                  </g>
                </svg>
              </button>
            </div>
          </div>
        </div>

        <div class="controls-bar">
          <span><kbd>W/S</kbd> THROTTLE/BRAKE</span>
          <span><kbd>A/D</kbd> STEER</span>
          <span><kbd>SPACE</kbd> DRIFT</span>
          <span><kbd>SHIFT</kbd> BOOST</span>
          <span><kbd>C</kbd> CAM</span>
          <span><kbd>B</kbd> BACK</span>
          <span><kbd>T</kbd> TC</span>
          <span><kbd>L</kbd> LIGHTS</span>
          <span><kbd>TAB</kbd> MAP</span>
          <span><kbd>R</kbd> RESET</span>
          <button id="btn-controls-pause" class="controls-pause-btn" type="button" aria-label="Pause Race" title="Pause Race">PAUSE</button>
        </div>
      </div>

      <div id="pause-modal" class="modal-overlay hidden">
        <div class="modal-card">
          <h2 id="pause-title">RACE PAUSED</h2>
          <p id="pause-reason" class="pause-reason hidden"></p>
          <div class="pill-row" style="margin-bottom:0.85rem">
            <button type="button" class="pill-opt active" data-pause-qual="auto">QUALITY: AUTO</button>
            <button type="button" class="pill-opt" data-pause-qual="low">QUALITY: LOW</button>
            <button type="button" class="pill-opt" data-pause-qual="medium">QUALITY: MED</button>
            <button type="button" class="pill-opt" data-pause-qual="high">QUALITY: HIGH</button>
            <button type="button" class="pill-opt" data-pause-qual="ultra">QUALITY: ULTRA</button>
          </div>
          <div class="audio-mixer-card">
            <div class="mixer-row">
              <label for="vol-master">MASTER AUDIO</label>
              <input id="vol-master" type="range" min="0" max="100" value="85" />
              <span id="val-vol-master">85%</span>
            </div>
            <div class="mixer-row">
              <label for="vol-engine">ENGINE LEVEL</label>
              <input id="vol-engine" type="range" min="0" max="100" value="90" />
              <span id="val-vol-engine">90%</span>
            </div>
            <div class="mixer-row">
              <label for="vol-sfx">ROAD &amp; SFX</label>
              <input id="vol-sfx" type="range" min="0" max="100" value="85" />
              <span id="val-vol-sfx">85%</span>
            </div>
          </div>
          <div class="modal-actions">
            <button id="btn-resume" class="btn-enter" style="margin-top:0" type="button">RESUME RACE</button>
          </div>
          <div class="modal-actions">
            <button id="btn-restart" class="btn-secondary" type="button">RESTART</button>
            <button id="btn-exit-garage" class="btn-secondary" type="button">EXIT TO GARAGE</button>
          </div>
        </div>
      </div>

      <div id="results-modal" class="modal-overlay hidden">
        <div class="modal-card results-card">
          <h2 id="results-title">CHECKERED FLAG</h2>
          <div class="results-table-wrap">
          <table class="results-table">
            <thead>
              <tr>
                <th>POS</th>
                <th>DRIVER</th>
                <th>CAR</th>
                <th>TOTAL TIME</th>
                <th>BEST LAP</th>
              </tr>
            </thead>
            <tbody id="results-body"></tbody>
          </table>
          </div>
          <div class="modal-actions">
            <button id="btn-race-again" class="btn-enter" style="margin-top:0" type="button">RACE AGAIN</button>
            <button id="btn-results-garage" class="btn-secondary" type="button">GARAGE MENU</button>
          </div>
        </div>
      </div>

      ${renderMultiplayerResultsMarkup()}
    `;
  }

  selectCar(carId, { fromScroll = false, scroll = true } = {}) {
    const spec = getCarSpec(carId);
    const changed = spec.id !== this.selectedCarId;
    this.selectedCarId = spec.id;
    this.selectedColor = spec.defaultColor;

    this.root.querySelectorAll('[data-car-id]').forEach((b) => {
      const active = b.dataset.carId === spec.id;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    this.root.querySelectorAll('[data-dot-car-id]').forEach((d) => {
      d.classList.toggle('active', d.dataset.dotCarId === spec.id);
    });
    this.root.querySelectorAll('[data-color]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.color) === this.selectedColor);
    });

    const idx = getGarageCarIndex(spec.id);
    const counterTxt = `${idx + 1} of ${SPORTS_CARS.length}`;
    const deskCounter = document.getElementById('car-deck-counter');
    if (deskCounter) deskCounter.textContent = counterTxt;
    const mobCounter = document.getElementById('mob-car-counter');
    if (mobCounter) mobCounter.textContent = counterTxt;

    this._syncCarStats(spec);

    if (scroll) {
      this._scrollActiveCarIntoView(spec.id, { skipMobile: fromScroll });
    }
    if (changed || !fromScroll) {
      this.callbacks.onCarChange?.(this.selectedCarId, this.selectedColor);
    }
  }

  navigateCar(delta = 1) {
    const nextId = getAdjacentCarId(this.selectedCarId, delta);
    this.selectCar(nextId, { fromScroll: false, scroll: true });
    return nextId;
  }

  _scrollActiveCarIntoView(carId, { skipMobile = false } = {}) {
    const deskStrip = document.getElementById('car-grid');
    const deskCard = deskStrip?.querySelector(`[data-car-id="${carId}"]`);
    if (deskStrip && deskCard && deskStrip.scrollWidth > deskStrip.clientWidth + 4) {
      const targetLeft = deskCard.offsetLeft - (deskStrip.clientWidth - deskCard.offsetWidth) * 0.5;
      deskStrip.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
    }
    if (!skipMobile) {
      const mobStrip = document.getElementById('mob-car-carousel');
      const mobCard = mobStrip?.querySelector(`[data-car-id="${carId}"]`);
      if (mobStrip && mobCard) {
        this._mobProgrammaticScrollUntil = Date.now() + 520;
        const targetLeft = mobCard.offsetLeft - (mobStrip.clientWidth - mobCard.offsetWidth) * 0.5;
        mobStrip.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
      }
    }
  }

  _syncMobileSummary() {
    const el = document.getElementById('mob-settings-summary');
    if (!el) return;
    const trackTxt = this.selectedTrackId === 'hyderabad-kokapet' ? 'KKP' : this.selectedTrackId === 'hyderabad-orr' ? 'HYD' : this.selectedTrackId === 'daytona-road-course' ? 'DAY' : 'GP';
    const qualMap = { auto: 'AUTO', low: 'LOW', medium: 'MED', high: 'HI', ultra: 'ULT' };
    const qTxt = qualMap[this.selectedQuality] || String(this.selectedQuality || 'AUTO').toUpperCase();
    el.textContent = `${trackTxt} · ${this.selectedLaps}L · ${qTxt}`;
    const mobTrack = document.getElementById('mob-track-name');
    if (mobTrack) mobTrack.textContent = this.selectedTrackId === 'hyderabad-kokapet' ? 'KOKAPET' : this.selectedTrackId === 'hyderabad-orr' ? 'HYD ORR' : this.selectedTrackId === 'daytona-road-course' ? 'DAYTONA 24H' : 'GP CIRCUIT';
  }

  _bindEvents() {
    this.root.querySelectorAll('[data-car-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectCar(btn.dataset.carId, { fromScroll: false, scroll: true });
      });
    });

    this.root.querySelectorAll('[data-dot-car-id]').forEach((dot) => {
      dot.addEventListener('click', () => {
        this.selectCar(dot.dataset.dotCarId, { fromScroll: false, scroll: true });
      });
    });

    document.getElementById('btn-car-prev')?.addEventListener('click', () => this.navigateCar(-1));
    document.getElementById('btn-car-next')?.addEventListener('click', () => this.navigateCar(1));
    document.getElementById('btn-mob-car-prev')?.addEventListener('click', () => this.navigateCar(-1));
    document.getElementById('btn-mob-car-next')?.addEventListener('click', () => this.navigateCar(1));

    // Sync live 3D showroom car when mobile user swipes & snaps horizontally
    const mobCarousel = document.getElementById('mob-car-carousel');
    if (mobCarousel) {
      mobCarousel.addEventListener(
        'scroll',
        () => {
          if (Date.now() < this._mobProgrammaticScrollUntil) return;
          if (this._mobScrollTimer) window.clearTimeout(this._mobScrollTimer);
          this._mobScrollTimer = window.setTimeout(() => {
            if (this.screenMode !== 'menu' || !this.isMobileUi) return;
            const center = mobCarousel.scrollLeft + mobCarousel.clientWidth * 0.5;
            let bestCard = null;
            let bestDist = Infinity;
            mobCarousel.querySelectorAll('[data-car-id]').forEach((card) => {
              const cardCenter = card.offsetLeft + card.offsetWidth * 0.5;
              const d = Math.abs(cardCenter - center);
              if (d < bestDist) {
                bestDist = d;
                bestCard = card;
              }
            });
            const swipedId = bestCard?.dataset?.carId;
            if (swipedId && swipedId !== this.selectedCarId) {
              this.selectCar(swipedId, { fromScroll: true, scroll: false });
            }
          }, 95);
        },
        { passive: true }
      );
    }

    // Keyboard Left/Right browsing while inside the garage menu
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (this.screenMode !== 'menu') return;
        const tag = e.target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        if (e.code === 'ArrowLeft') {
          e.preventDefault();
          this.navigateCar(-1);
        } else if (e.code === 'ArrowRight') {
          e.preventDefault();
          this.navigateCar(1);
        }
      });
    }

    this.root.querySelectorAll('[data-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedColor = Number(btn.dataset.color);
        this.root.querySelectorAll('[data-color]').forEach((b) => {
          b.classList.toggle('active', Number(b.dataset.color) === this.selectedColor);
        });
        this.callbacks.onColorChange?.(this.selectedColor);
      });
    });

    this.root.querySelectorAll('[data-track-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedTrackId = btn.dataset.trackId;
        this.mpCreateTrackId = this.selectedTrackId;
        this.root.querySelectorAll('[data-track-id]').forEach((b) => {
          b.classList.toggle('active', b.dataset.trackId === this.selectedTrackId);
        });
        this.root.querySelectorAll('[data-mp-create-track]').forEach((b) => {
          b.classList.toggle('active', b.dataset.mpCreateTrack === this.selectedTrackId);
        });
        this._syncMobileSummary();
        this.callbacks.onTrackChange?.(this.selectedTrackId);
      });
    });

    this.root.querySelectorAll('[data-laps]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedLaps = Number(btn.dataset.laps);
        this.root.querySelectorAll('[data-laps]').forEach((b) => {
          b.classList.toggle('active', Number(b.dataset.laps) === this.selectedLaps);
        });
        this._syncMobileSummary();
      });
    });

    const handleQualitySelect = (q) => {
      this.selectedQuality = q;
      this.root.querySelectorAll('[data-qual]').forEach((b) => b.classList.toggle('active', b.dataset.qual === q));
      this.root.querySelectorAll('[data-pause-qual]').forEach((b) => b.classList.toggle('active', b.dataset.pauseQual === q));
      const chip = document.getElementById('quality-chip');
      if (chip) chip.textContent = q.toUpperCase();
      this._syncMobileSummary();
      this.callbacks.onQualityChange?.(q);
    };

    this.root.querySelectorAll('[data-qual]').forEach((btn) => {
      btn.addEventListener('click', () => handleQualitySelect(btn.dataset.qual));
    });
    this.root.querySelectorAll('[data-pause-qual]').forEach((btn) => {
      btn.addEventListener('click', () => handleQualitySelect(btn.dataset.pauseQual));
    });

    document.getElementById('btn-menu-cam')?.addEventListener('click', (e) => {
      this.menuCameraMode = this.menuCameraMode === 'showroom' ? 'overhead' : 'showroom';
      e.currentTarget.textContent = this.menuCameraMode === 'overhead' ? 'CAR SHOWROOM' : 'AERIAL VIEW';
      e.currentTarget.classList.toggle('active', this.menuCameraMode === 'overhead');
      this.callbacks.onMenuCamChange?.(this.menuCameraMode);
    });

    document.getElementById('btn-lighting')?.addEventListener('click', (e) => {
      const order = ['daylight', 'sunset', 'night'];
      const next = order[(order.indexOf(this.selectedLighting) + 1) % order.length];
      this.selectedLighting = next;
      e.currentTarget.textContent = next.toUpperCase();
      e.currentTarget.classList.toggle('active', next !== 'daylight');
      this.callbacks.onLightingChange?.(next);
    });

    document.getElementById('btn-tc')?.addEventListener('click', () => {
      this.callbacks.onTractionToggle?.();
    });

    document.getElementById('btn-lights')?.addEventListener('click', () => {
      this.callbacks.onHeadlightsToggle?.();
    });

    document.getElementById('btn-toggle-tuning')?.addEventListener('click', (e) => {
      this.tuningExpanded = !this.tuningExpanded;
      document.getElementById('setup-tune-body')?.classList.toggle('hidden', !this.tuningExpanded);
      e.currentTarget.textContent = this.tuningExpanded ? 'TUNE SETUP ▴' : 'TUNE SETUP ▾';
      e.currentTarget.classList.toggle('active', this.tuningExpanded);
    });

    this.root.querySelectorAll('[data-setup-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedSetup = getPresetSetup(btn.dataset.setupPreset);
        this._syncSetupUi();
        this._syncCarStats(getCarSpec(this.selectedCarId));
        this.callbacks.onSetupChange?.(this.selectedSetup);
      });
    });

    this.root.querySelectorAll('[data-setup-compound]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedSetup = normalizeCarSetup({
          ...this.selectedSetup,
          preset: 'custom',
          tireCompound: btn.dataset.setupCompound,
        });
        this._syncSetupUi();
        this._syncCarStats(getCarSpec(this.selectedCarId));
        this.callbacks.onSetupChange?.(this.selectedSetup);
      });
    });

    const bindSetupSlider = (id, onVal) => {
      document.getElementById(id)?.addEventListener('input', (e) => {
        const rawVal = Number(e.currentTarget.value);
        this.selectedSetup = normalizeCarSetup({
          ...this.selectedSetup,
          preset: 'custom',
          ...onVal(rawVal),
        });
        this._syncSetupUi();
        this._syncCarStats(getCarSpec(this.selectedCarId));
        this.callbacks.onSetupChange?.(this.selectedSetup);
      });
    };
    bindSetupSlider('tune-engine-map', (v) => ({ engineMap: v }));
    bindSetupSlider('tune-brake-bias', (v) => ({ brakeBalance: v }));
    bindSetupSlider('tune-susp', (v) => ({ suspStiffness: v }));
    bindSetupSlider('tune-height', (v) => ({ rideHeight: v }));
    bindSetupSlider('tune-aero', (v) => ({ downforce: v }));
    bindSetupSlider('tune-gear', (v) => ({ gearSpread: v }));

    document.getElementById('btn-mute')?.addEventListener('click', () => {
      this.callbacks.onMuteToggle?.();
    });

    document.getElementById('btn-perf')?.addEventListener('click', () => {
      this.toggleFps();
    });

    document.getElementById('btn-touch-toggle')?.addEventListener('click', () => {
      this.setTouchControlsVisible(!this.touchControlsVisible);
    });

    const bindVolSlider = (inputId, labelId, key) => {
      document.getElementById(inputId)?.addEventListener('input', (e) => {
        const pct = Math.max(0, Math.min(100, Number(e.currentTarget.value) || 0));
        const lbl = document.getElementById(labelId);
        if (lbl) lbl.textContent = `${Math.round(pct)}%`;
        this.callbacks.onVolumeChange?.({ [key]: pct / 100 });
      });
    };
    bindVolSlider('vol-master', 'val-vol-master', 'master');
    bindVolSlider('vol-engine', 'val-vol-engine', 'engine');
    bindVolSlider('vol-sfx', 'val-vol-sfx', 'sfx');

    document.getElementById('minimap-wrap')?.addEventListener('click', () => {
      this.toggleFullMap();
    });
    document.getElementById('btn-close-fullmap')?.addEventListener('click', () => {
      this.toggleFullMap(false);
    });

    document.getElementById('btn-start-race')?.addEventListener('click', () => {
      this.requestMobileFullscreenLandscape();
      this.callbacks.onStartRace?.({
        carId: this.selectedCarId,
        color: this.selectedColor,
        totalLaps: this.selectedLaps,
        trackId: this.selectedTrackId,
        setup: this.selectedSetup,
      });
    });

    const setMobSettingsOpen = (open) => {
      const drawer = document.getElementById('mob-settings-drawer');
      const toggleBtn = document.getElementById('btn-mob-settings');
      if (!drawer || !toggleBtn) return;
      drawer.classList.toggle('hidden', !open);
      toggleBtn.classList.toggle('active', open);
      toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };

    document.getElementById('btn-mob-settings')?.addEventListener('click', () => {
      const drawer = document.getElementById('mob-settings-drawer');
      setMobSettingsOpen(drawer ? drawer.classList.contains('hidden') : false);
    });
    document.getElementById('btn-mob-settings-close')?.addEventListener('click', () => {
      setMobSettingsOpen(false);
    });

    document.getElementById('btn-mob-start-race')?.addEventListener('click', () => {
      setMobSettingsOpen(false);
      this.requestMobileFullscreenLandscape();
      this.callbacks.onStartRace?.({
        carId: this.selectedCarId,
        color: this.selectedColor,
        totalLaps: this.selectedLaps,
        trackId: this.selectedTrackId,
        setup: this.selectedSetup,
      });
    });

    document.getElementById('btn-mob-cam')?.addEventListener('click', (e) => {
      this.menuCameraMode = this.menuCameraMode === 'showroom' ? 'overhead' : 'showroom';
      e.currentTarget.textContent = this.menuCameraMode === 'overhead' ? 'CAR' : 'CAM';
      e.currentTarget.classList.toggle('active', this.menuCameraMode === 'overhead');
      this.callbacks.onMenuCamChange?.(this.menuCameraMode);
    });

    document.getElementById('btn-mob-light')?.addEventListener('click', (e) => {
      const order = ['daylight', 'sunset', 'night'];
      const next = order[(order.indexOf(this.selectedLighting) + 1) % order.length];
      this.selectedLighting = next;
      e.currentTarget.textContent = next === 'night' ? 'NGT' : next === 'sunset' ? 'SUN' : 'DAY';
      e.currentTarget.classList.toggle('active', next !== 'daylight');
      this.callbacks.onLightingChange?.(next);
    });

    document.getElementById('btn-mob-mute')?.addEventListener('click', () => {
      this.callbacks.onMuteToggle?.();
    });

    document.getElementById('btn-mob-map')?.addEventListener('click', () => {
      this.cycleMobileMapMode();
    });
    document.getElementById('btn-mob-map-close')?.addEventListener('click', () => {
      this.setMobileMapMode('mini');
    });

    document.getElementById('btn-mob-pause')?.addEventListener('click', () => this.callbacks.onPauseToggle?.());

    document.getElementById('btn-hud-pause')?.addEventListener('click', () => this.callbacks.onPauseToggle?.());
    document.getElementById('btn-controls-pause')?.addEventListener('click', () => this.callbacks.onPauseToggle?.());
    document.getElementById('btn-resume')?.addEventListener('click', () => this.callbacks.onResume?.());
    document.getElementById('btn-restart')?.addEventListener('click', () => this.callbacks.onRestart?.());
    document.getElementById('btn-exit-garage')?.addEventListener('click', () => this.callbacks.onExitMenu?.());
    document.getElementById('btn-race-again')?.addEventListener('click', () => this.callbacks.onRestart?.());
    document.getElementById('btn-results-garage')?.addEventListener('click', () => this.callbacks.onExitMenu?.());

    // Mode Selection & Multiplayer Paddock Events
    document.getElementById('btn-mode-single')?.addEventListener('click', () => {
      this.showScreen('menu');
      this.callbacks.onModeSelect?.('single');
    });
    document.getElementById('btn-mode-multiplayer')?.addEventListener('click', () => {
      this.showPortalError('');
      this.showScreen('mp-portal');
      this.callbacks.onModeSelect?.('multiplayer');
    });
    document.getElementById('btn-sp-back-mode')?.addEventListener('click', () => {
      this.showScreen('mode');
      this.callbacks.onModeSelect?.('mode');
    });
    document.getElementById('btn-mp-back-mode')?.addEventListener('click', () => {
      this.showScreen('mode');
      this.callbacks.onModeSelect?.('mode');
    });
    document.getElementById('btn-mp-join-back')?.addEventListener('click', () => {
      this.showScreen('mode');
      this.callbacks.onModeSelect?.('mode');
    });

    const createNickEl = document.getElementById('mp-create-nickname');
    const joinNickEl = document.getElementById('mp-join-nickname');
    createNickEl?.addEventListener('input', () => {
      if (joinNickEl && (!joinNickEl.value.trim() || joinNickEl.value === 'Racer')) {
        joinNickEl.value = createNickEl.value;
      }
    });

    const joinRoomInput = document.getElementById('mp-join-room-id');
    joinRoomInput?.addEventListener('input', () => {
      joinRoomInput.value = joinRoomInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    });

    this.root.querySelectorAll('[data-mp-create-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mpCreateTrackId = btn.dataset.mpCreateTrack;
        this.root.querySelectorAll('[data-mp-create-track]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    this.root.querySelectorAll('[data-mp-create-laps]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mpCreateLaps = Number(btn.dataset.mpCreateLaps);
        this.root.querySelectorAll('[data-mp-create-laps]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    document.getElementById('btn-mp-create-room')?.addEventListener('click', () => {
      const nickname = document.getElementById('mp-create-nickname')?.value?.trim() || 'Host Driver';
      this.showPortalError('');
      this.callbacks.onMpCreateRoom?.({
        nickname,
        carId: this.selectedCarId,
        paintHex: this.selectedColor,
        totalLaps: this.mpCreateLaps,
        trackId: this.mpCreateTrackId,
        setup: this.selectedSetup,
      });
    });

    document.getElementById('btn-mp-join-room')?.addEventListener('click', () => {
      const roomId = document.getElementById('mp-join-room-id')?.value?.trim().toUpperCase() || '';
      const nickname = document.getElementById('mp-join-nickname')?.value?.trim() || '';
      this.showPortalError('');
      this.callbacks.onMpJoinRoom?.({
        roomId,
        nickname,
        carId: this.selectedCarId,
        paintHex: this.selectedColor,
        setup: this.selectedSetup,
      });
    });

    document.getElementById('btn-lobby-copy')?.addEventListener('click', async (e) => {
      const code = document.getElementById('lobby-room-id')?.textContent?.trim() || '';
      const btn = e.currentTarget;
      try {
        await navigator.clipboard?.writeText(code);
        btn.textContent = 'COPIED!';
        window.setTimeout(() => {
          btn.textContent = 'COPY ROOM ID';
        }, 1800);
      } catch {
        btn.textContent = code || 'COPY';
      }
    });

    document.getElementById('btn-lobby-leave')?.addEventListener('click', () => this.callbacks.onMpLeaveRoom?.());
    document.getElementById('btn-lobby-ready')?.addEventListener('click', () => this.callbacks.onMpToggleReady?.());
    document.getElementById('btn-lobby-start')?.addEventListener('click', () => this.callbacks.onMpStartRace?.());

    this.root.querySelectorAll('[data-mp-car-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const carId = btn.dataset.mpCarId;
        const spec = getCarSpec(carId);
        this.selectedCarId = carId;
        this.selectedColor = spec.defaultColor;
        this.callbacks.onMpSelectCar?.({ carId, paintHex: spec.defaultColor, setup: this.selectedSetup });
      });
    });

    this.root.querySelectorAll('[data-mp-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const paintHex = Number(btn.dataset.mpColor);
        this.selectedColor = paintHex;
        this.callbacks.onMpSelectCar?.({ carId: this.selectedCarId, paintHex, setup: this.selectedSetup });
      });
    });

    this.root.querySelectorAll('[data-mp-setup-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedSetup = getPresetSetup(btn.dataset.mpSetupPreset);
        this._syncSetupUi();
        this._syncCarStats(getCarSpec(this.selectedCarId));
        this.callbacks.onMpSelectCar?.({ carId: this.selectedCarId, paintHex: this.selectedColor, setup: this.selectedSetup });
      });
    });

    this.root.querySelectorAll('[data-mp-compound]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedSetup = normalizeCarSetup({
          ...this.selectedSetup,
          preset: 'custom',
          tireCompound: btn.dataset.mpCompound,
        });
        this._syncSetupUi();
        this._syncCarStats(getCarSpec(this.selectedCarId));
        this.callbacks.onMpSelectCar?.({ carId: this.selectedCarId, paintHex: this.selectedColor, setup: this.selectedSetup });
      });
    });

    this.root.querySelectorAll('[data-mp-lobby-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const trackId = btn.dataset.mpLobbyTrack;
        this.callbacks.onMpUpdateSettings?.({ trackId });
      });
    });

    this.root.querySelectorAll('[data-mp-lobby-laps]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const totalLaps = Number(btn.dataset.mpLobbyLaps);
        this.callbacks.onMpUpdateSettings?.({ totalLaps });
      });
    });

    document.getElementById('btn-mp-race-again')?.addEventListener('click', () => this.callbacks.onMpRaceAgain?.());
    document.getElementById('btn-mp-return-lobby')?.addEventListener('click', () => this.callbacks.onMpReturnLobby?.());
    document.getElementById('btn-mp-results-leave')?.addEventListener('click', () => this.callbacks.onMpLeaveRoom?.());
  }

  _syncSetupUi() {
    const s = normalizeCarSetup(this.selectedSetup);
    this.root.querySelectorAll('[data-setup-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.setupPreset === s.preset);
    });
    this.root.querySelectorAll('[data-setup-compound]').forEach((b) => {
      b.classList.toggle('active', b.dataset.setupCompound === s.tireCompound);
    });
    const setSlider = (id, valId, sliderVal, textVal) => {
      const inp = document.getElementById(id);
      const lbl = document.getElementById(valId);
      if (inp) inp.value = String(Math.round(sliderVal));
      if (lbl) lbl.textContent = textVal;
    };
    setSlider('tune-engine-map', 'val-tune-engine', s.engineMap, s.engineMap > 0 ? 'QUAL' : s.engineMap < 0 ? 'END' : 'RACE');
    setSlider('tune-brake-bias', 'val-tune-bias', s.brakeBalance, `${s.brakeBalance}% F`);
    setSlider('tune-susp', 'val-tune-susp', s.suspStiffness, `${s.suspStiffness >= 0 ? '+' : ''}${s.suspStiffness}`);
    setSlider('tune-height', 'val-tune-height', s.rideHeight, `${s.rideHeight * 12} mm`);
    setSlider('tune-aero', 'val-tune-aero', s.downforce, `${s.downforce >= 0 ? '+' : ''}${(s.downforce * 1.8).toFixed(1)}°`);
    setSlider('tune-gear', 'val-tune-gear', s.gearSpread, s.gearSpread > 0 ? `+${s.gearSpread} TALL` : s.gearSpread < 0 ? `${s.gearSpread} SHRT` : 'STD');
  }

  _syncCarStats(spec) {
    const meta = getGarageCarMeta(spec.id);
    const titleEl = document.getElementById('showroom-car-name');
    if (titleEl) titleEl.textContent = meta.fullName;
    const classEl = document.getElementById('showroom-car-class');
    if (classEl) classEl.textContent = `${meta.manufacturer.toUpperCase()} · ${meta.teamLabel}`;

    const eff = computeEffectiveRatings(spec, this.selectedSetup);
    const mobName = document.getElementById('mob-car-name');
    if (mobName) mobName.textContent = meta.fullName;
    const mobMake = document.getElementById('mob-car-make');
    if (mobMake) mobMake.textContent = meta.manufacturer;
    const mobTeam = document.getElementById('mob-car-team');
    if (mobTeam) mobTeam.textContent = meta.drivetrain;
    const mobSpd = document.getElementById('mob-stat-spd');
    if (mobSpd) mobSpd.textContent = String(eff.topSpeedRating);
    const mobAcc = document.getElementById('mob-stat-acc');
    if (mobAcc) mobAcc.textContent = String(eff.accelRating);
    const mobHdl = document.getElementById('mob-stat-hdl');
    if (mobHdl) mobHdl.textContent = String(eff.handlingRating);
    const spdEl = document.getElementById('stat-speed');
    if (spdEl) spdEl.style.width = `${eff.topSpeedRating}%`;
    const valSpd = document.getElementById('val-speed');
    if (valSpd) valSpd.textContent = String(eff.topSpeedRating);
    const accEl = document.getElementById('stat-accel');
    if (accEl) accEl.style.width = `${eff.accelRating}%`;
    const valAcc = document.getElementById('val-accel');
    if (valAcc) valAcc.textContent = String(eff.accelRating);
    const hdlEl = document.getElementById('stat-hand');
    if (hdlEl) hdlEl.style.width = `${eff.handlingRating}%`;
    const valHdl = document.getElementById('val-hand');
    if (valHdl) valHdl.textContent = String(eff.handlingRating);

    this.root.querySelectorAll('[data-color]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.color) === this.selectedColor);
    });
    this._syncSetupUi();
  }

  setLoadingProgress(pct, label) {
    if (this.loadingLabel) this.loadingLabel.textContent = label;
    if (this.loadingFill) this.loadingFill.style.width = `${Math.round(pct * 100)}%`;
    if (this.loadingPct) this.loadingPct.textContent = `${Math.round(pct * 100)}%`;
  }

  hideLoading() {
    this.loadingOverlay?.classList.add('fade-out');
    window.setTimeout(() => this.loadingOverlay?.classList.add('hidden'), 480);
  }

  setMuteLabel(muted) {
    const btn = document.getElementById('btn-mute');
    if (btn) btn.textContent = muted ? 'AUDIO OFF' : 'AUDIO ON';
    const mob = document.getElementById('btn-mob-mute');
    if (mob) {
      mob.textContent = muted ? 'MUTE' : 'SND';
      mob.classList.toggle('active', muted);
    }
  }

  setVolumeValues({ master = 0.85, engine = 0.9, sfx = 0.85 } = {}) {
    const apply = (id, valId, val) => {
      const pct = Math.round(Math.max(0, Math.min(1, val)) * 100);
      const inp = document.getElementById(id);
      const lbl = document.getElementById(valId);
      if (inp) inp.value = String(pct);
      if (lbl) lbl.textContent = `${pct}%`;
    };
    apply('vol-master', 'val-vol-master', master);
    apply('vol-engine', 'val-vol-engine', engine);
    apply('vol-sfx', 'val-vol-sfx', sfx);
  }

  setTractionLabel(enabled) {
    const btn = document.getElementById('btn-tc');
    if (btn) btn.textContent = enabled ? 'TC ON' : 'TC OFF';
    const badge = document.getElementById('hud-tc-badge');
    if (badge) {
      badge.textContent = enabled ? 'TC ON' : 'TC OFF';
      badge.className = `status-pill ${enabled ? 'active-cyan' : 'active-amber'}`;
    }
  }

  setHeadlightsLabel(enabled) {
    const btn = document.getElementById('btn-lights');
    if (btn) {
      btn.textContent = enabled ? 'LIGHTS ON' : 'LIGHTS OFF';
      btn.classList.toggle('active', Boolean(enabled));
    }
    const pill = document.getElementById('hud-pill-lights');
    if (pill) {
      pill.classList.toggle('active-cyan', Boolean(enabled));
    }
  }

  setTrackName(trackName) {
    const fmTitle = document.getElementById('fullmap-title');
    if (fmTitle) fmTitle.textContent = `${trackName.toUpperCase()} — LIVE TRACK MAP`;
    const trackLabel = document.getElementById('menu-track-label');
    if (trackLabel) trackLabel.textContent = trackName.toUpperCase();
  }

  updateMenuCircuitPreview(circuit) {
    renderCircuitPreview(document.getElementById('menu-map-canvas'), circuit);
  }

  toggleFullMap(forceState) {
    this.fullMapVisible = forceState !== undefined ? Boolean(forceState) : !this.fullMapVisible;
    document.getElementById('fullmap-overlay')?.classList.toggle('hidden', !this.fullMapVisible);
  }

  setCameraLabel(label) {
    if (this._lastCamLabel === label) return;
    this._lastCamLabel = label;
    const el = this._camChipEl || (this._camChipEl = document.getElementById('cam-chip'));
    if (el) el.textContent = label;
  }

  toggleFps(forceState) {
    this.fpsVisible = forceState !== undefined ? Boolean(forceState) : !this.fpsVisible;
    document.getElementById('fps-chip')?.classList.toggle('hidden', !this.fpsVisible);
    document.getElementById('btn-perf')?.classList.toggle('active', this.fpsVisible);
  }

  setTouchControlsVisible(visible) {
    this.touchControlsVisible = Boolean(visible);
    document.body?.classList?.toggle('show-touch', this.touchControlsVisible);
    document.getElementById('btn-touch-toggle')?.classList.toggle('active', this.touchControlsVisible);
  }

  setMobileUiMode(enabled) {
    this.isMobileUi = Boolean(enabled);
    document.body?.classList?.toggle('is-mobile-ui', this.isMobileUi);
  }

  setInputMethod(method) {
    this.activeInputMethod = method || 'keyboard';
    const el = document.getElementById('input-chip');
    if (!el) return;
    const label = this.activeInputMethod === 'gamepad' ? 'PAD' : this.activeInputMethod === 'touch' ? 'TOUCH' : 'KB';
    el.textContent = label;
    el.classList.toggle('pad-connected', this.gamepadConnected);
  }

  setGamepadStatus({ connected = false, id = '' } = {}) {
    this.gamepadConnected = Boolean(connected);
    const el = document.getElementById('input-chip');
    if (el) {
      el.classList.toggle('pad-connected', this.gamepadConnected);
      el.title = this.gamepadConnected ? `Gamepad Connected: ${id || 'Controller'}` : 'Active Control Method';
      if (this.gamepadConnected && this.activeInputMethod !== 'gamepad') {
        el.textContent = 'PAD READY';
      } else {
        this.setInputMethod(this.activeInputMethod);
      }
    }
  }

  isLandscapeViewport() {
    if (typeof window === 'undefined') return true;
    if (window.matchMedia) {
      const m = window.matchMedia('(orientation: landscape)');
      if (typeof m?.matches === 'boolean') return m.matches;
    }
    return (window.innerWidth || 0) >= (window.innerHeight || 0);
  }

  requestMobileFullscreenLandscape() {
    if (!this._mobileGateEnabled || typeof document === 'undefined') return;
    const docEl = document.documentElement;
    const reqFs =
      docEl.requestFullscreen ||
      docEl.webkitRequestFullscreen ||
      docEl.mozRequestFullScreen ||
      docEl.msRequestFullscreen;
    if (typeof reqFs === 'function') {
      try {
        const res = reqFs.call(docEl, { navigationUI: 'hide' });
        if (res?.catch) res.catch(() => {});
      } catch {
        // Unsupported or blocked — continue race normally
      }
    }
    if (typeof screen !== 'undefined' && typeof screen.orientation?.lock === 'function') {
      try {
        const lockRes = screen.orientation.lock('landscape');
        if (lockRes?.catch) lockRes.catch(() => {});
      } catch {
        // Unsupported or rejected (e.g. iPhone Safari) — continue race normally
      }
    }
  }

  _updateMobileGateView() {
    const gate = document.getElementById('mobile-landscape-gate');
    if (!gate) return;
    const needsLandscape = this.screenMode === 'race' || this.screenMode === 'pause';
    if (!this._mobileGateEnabled || !needsLandscape) {
      gate.classList.add('hidden');
      document.body?.classList?.remove('mobile-gated');
      return;
    }
    const shouldShow = !this.isLandscapeViewport();
    gate.classList.toggle('hidden', !shouldShow);
    document.body?.classList?.toggle('mobile-gated', shouldShow);
  }

  initMobileLandscapeGate(enabled, { onPortraitPause = null } = {}) {
    this._mobileGateEnabled = Boolean(enabled);
    if (!this._mobileGateEnabled) {
      this._updateMobileGateView();
      return;
    }

    const handleOrientationCheck = () => {
      const isLandscape = this.isLandscapeViewport();
      if (!isLandscape) {
        onPortraitPause?.();
      }
      this._updateMobileGateView();
    };

    window.addEventListener('orientationchange', handleOrientationCheck);
    window.addEventListener('resize', handleOrientationCheck);
    const mq = window.matchMedia?.('(orientation: landscape)');
    if (mq?.addEventListener) mq.addEventListener('change', handleOrientationCheck);

    // Pause immediately if already in portrait at startup? Menu isn't racing yet, so just show overlay
    this._updateMobileGateView();
  }

  bindTouchControls(inputController) {
    if (!inputController) return;
    const camBtn = document.getElementById('btn-mob-hud-cam');
    if (camBtn) {
      let lastCamTs = 0;
      const fireCam = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const now = Date.now();
        if (now - lastCamTs < 120) return;
        lastCamTs = now;
        inputController.handlers?.onCameraToggle?.();
      };
      camBtn.addEventListener('touchstart', fireCam, { passive: false });
      camBtn.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') fireCam(e);
      });
    }

    // Independent per-control touch/pointer ID tracking (GAS + NITRO + BRAKE + HB + BACK)
    const activeIds = new Map();
    const ctrlButtons = new Map();
    const getIds = (ctrl) => {
      let set = activeIds.get(ctrl);
      if (!set) {
        set = new Set();
        activeIds.set(ctrl, set);
      }
      return set;
    };
    const syncCtrl = (ctrl) => {
      const pressed = getIds(ctrl).size > 0;
      const btn = ctrlButtons.get(ctrl);
      if (btn) btn.classList.toggle('pressed', pressed);
      inputController.setTouchControl(ctrl, pressed);
    };

    const clearAllTouchButtons = () => {
      for (const [ctrl, set] of activeIds.entries()) {
        set.clear();
        ctrlButtons.get(ctrl)?.classList?.remove('pressed');
      }
      inputController.clearTouch?.();
    };
    this._clearTouchUi = clearAllTouchButtons;

    const buttons = this.root.querySelectorAll('[data-touch]');
    buttons.forEach((btn) => {
      const ctrl = btn.dataset.touch;
      ctrlButtons.set(ctrl, btn);

      btn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          const set = getIds(ctrl);
          for (let i = 0; i < e.changedTouches.length; i += 1) {
            set.add(`t:${e.changedTouches[i].identifier}`);
          }
          syncCtrl(ctrl);
        },
        { passive: false }
      );
      const endTouch = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const set = getIds(ctrl);
        for (let i = 0; i < e.changedTouches.length; i += 1) {
          set.delete(`t:${e.changedTouches[i].identifier}`);
        }
        syncCtrl(ctrl);
      };
      btn.addEventListener('touchend', endTouch, { passive: false });
      btn.addEventListener('touchcancel', endTouch, { passive: false });

      btn.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') return;
        e.preventDefault();
        e.stopPropagation();
        getIds(ctrl).add(`p:${e.pointerId}`);
        syncCtrl(ctrl);
      });
      const endPointer = (e) => {
        if (e.pointerType === 'touch') return;
        const set = getIds(ctrl);
        if (set.delete(`p:${e.pointerId}`)) {
          syncCtrl(ctrl);
        }
      };
      btn.addEventListener('pointerup', endPointer);
      btn.addEventListener('pointercancel', endPointer);
      btn.addEventListener('lostpointercapture', endPointer);
      btn.addEventListener('pointerleave', endPointer);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });

    window.addEventListener('blur', clearAllTouchButtons);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearAllTouchButtons();
    });
  }

  updateFps(fps, perf = {}) {
    const netEl = document.getElementById('mp-hud-net');
    if (netEl && perf.isMultiplayer) {
      const pingTxt = Number.isFinite(perf.pingMs) ? `${Math.round(perf.pingMs)}ms` : '--';
      const jitTxt = Number.isFinite(perf.jitterMs) ? `${Math.round(perf.jitterMs)}ms` : '0ms';
      const ageTxt = Number.isFinite(perf.snapshotAgeMs) ? `${Math.round(perf.snapshotAgeMs)}ms` : '--';
      const rxTxt = Number.isFinite(perf.rxHz) ? `${perf.rxHz.toFixed(0)}` : '0';
      const txTxt = Number.isFinite(perf.txHz) ? `${perf.txHz.toFixed(0)}` : '0';
      const intTxt = Number.isFinite(perf.interpDelayMs) ? `${Math.round(perf.interpDelayMs)}ms` : '--';
      netEl.textContent = `PING ${pingTxt} · JIT ${jitTxt} · AGE ${ageTxt} · ${txTxt}/${rxTxt}HZ · BUF ${intTxt}`;
    }

    if (!this.fpsVisible) return;
    const el = document.getElementById('fps-chip');
    if (!el) return;
    const frameMs = Number.isFinite(perf.frameMs) ? perf.frameMs.toFixed(1) : (1000 / Math.max(1, fps)).toFixed(1);
    const phyMs = Number.isFinite(perf.physicsMs) ? ` · PHY ${perf.physicsMs.toFixed(1)}ms` : '';
    const renMs = Number.isFinite(perf.renderMs) ? ` · REN ${perf.renderMs.toFixed(1)}ms` : '';
    const cars = Number.isFinite(perf.vehicleCount) ? ` · ${perf.vehicleCount}C` : '';
    let mpStats = '';
    if (perf.isMultiplayer) {
      const pingTxt = Number.isFinite(perf.pingMs) ? `${Math.round(perf.pingMs)}ms` : '--';
      const jitTxt = Number.isFinite(perf.jitterMs) ? `${Math.round(perf.jitterMs)}ms` : '0ms';
      const ageTxt = Number.isFinite(perf.snapshotAgeMs) ? `${Math.round(perf.snapshotAgeMs)}ms` : '--';
      const rxTxt = Number.isFinite(perf.rxHz) ? `${perf.rxHz.toFixed(0)}` : '0';
      const txTxt = Number.isFinite(perf.txHz) ? `${perf.txHz.toFixed(0)}` : '0';
      mpStats = ` · RTT ${pingTxt} · JIT ${jitTxt} · AGE ${ageTxt} · ${txTxt}/${rxTxt}HZ`;
    }
    const aud = perf.audioLabel ? ` · ${perf.audioLabel}` : '';
    let glTxt = '';
    let hwTxt = '';
    if (perf.renderStats) {
      const s = perf.renderStats;
      const resTxt = s.width && s.height ? `${s.width}×${s.height}` : `${Math.round(s.dpr * 100)}%`;
      glTxt = ` · ${s.calls}DC ${(s.triangles / 1000).toFixed(0)}kT G${s.geometries}/X${s.textures} ${resTxt} @${s.dpr.toFixed(2)}x`;
      const tierTxt =
        s.quality === 'auto' && s.effectiveTier ? `AUTO→${s.effectiveTier}` : (s.effectiveTier || String(s.quality || '').toUpperCase());
      const gpuTxt = s.shortGpuName || s.gpuClass || 'GPU';
      const apiTxt = s.webgpuAvailable ? 'WGPU+GL2' : 'GL2';
      const hwWarn = s.hardwareAccelerated === false ? ' [SW]' : '';
      hwTxt = `\n${tierTxt} · ${gpuTxt}${hwWarn} · ${apiTxt}`;
    }
    const heapTxt = Number.isFinite(perf.heapMB) ? ` · ${perf.heapMB.toFixed(0)}MB` : '';
    if (this.selectedQuality === 'auto' && perf.renderStats) {
      const chip = document.getElementById('quality-chip');
      if (chip) {
        chip.textContent =
          perf.renderStats.adaptiveTier > 0
            ? `AUTO (${Math.round(perf.renderStats.dpr * 100)}%)`
            : perf.renderStats.effectiveTier
              ? `AUTO (${perf.renderStats.effectiveTier})`
              : 'AUTO';
      }
    }
    const low1Txt = Number.isFinite(perf.low1Fps) ? ` (1% ${Math.round(perf.low1Fps)})` : '';
    el.textContent = `${Math.round(fps)} FPS${low1Txt} · FRM ${frameMs}ms${phyMs}${renMs}${mpStats}${cars}${glTxt}${heapTxt}${aud}${hwTxt}`;
  }

  showScreen(mode) {
    this.screenMode = mode;
    document.getElementById('mode-select-screen')?.classList.toggle('hidden', mode !== 'mode');
    document.getElementById('mp-portal-screen')?.classList.toggle('hidden', mode !== 'mp-portal');
    document.getElementById('mp-lobby-screen')?.classList.toggle('hidden', mode !== 'mp-lobby');
    document.getElementById('menu-screen')?.classList.toggle('hidden', mode !== 'menu');
    document.getElementById('hud-layer')?.classList.toggle('hidden', mode !== 'race');
    document.getElementById('pause-modal')?.classList.toggle('hidden', mode !== 'pause');
    document.getElementById('results-modal')?.classList.toggle('hidden', mode !== 'results');
    document.getElementById('mp-results-modal')?.classList.toggle('hidden', mode !== 'mp-results');
    this._updateMobileGateView();
  }

  showPortalError(msg) {
    const el = document.getElementById('mp-portal-error');
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  showLobbyNotice(msg) {
    const el = document.getElementById('lobby-notice-banner');
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
      window.setTimeout(() => el.classList.add('hidden'), 4500);
    }
  }

  setNetworkStatus({ status = 'disconnected', detail = '', pingMs = null, jitterMs = null } = {}) {
    const pingPart = Number.isFinite(pingMs)
      ? ` · ${pingMs}MS${Number.isFinite(jitterMs) && jitterMs > 0 ? ` (±${jitterMs}MS)` : ''}`
      : '';
    const labelMap = {
      disconnected: 'OFFLINE',
      connecting: 'CONNECTING...',
      connected: `CONNECTED${pingPart}`,
      reconnecting: 'RECONNECTING...',
      error: 'UNAVAILABLE',
    };
    const text = labelMap[status] || status.toUpperCase();
    const portalChip = document.getElementById('mp-portal-conn-chip');
    if (portalChip) portalChip.textContent = status === 'disconnected' ? 'READY' : text;
    const lobbyChip = document.getElementById('lobby-conn-chip');
    if (lobbyChip) lobbyChip.textContent = text;
    const hudConn = document.getElementById('mp-hud-conn');
    if (hudConn) {
      hudConn.textContent = text;
      hudConn.className = `mp-hud-pill ${status === 'connected' ? 'ok' : 'warn'}`;
    }
    if (status === 'error' && detail) {
      this.showPortalError(detail);
    }
  }

  updateLobby(room, myPlayerId, networkStatus) {
    updateLobbyDOM(room, myPlayerId, networkStatus);
  }

  showMultiplayerResults(snapshot, { myPlayerId, hostId } = {}) {
    const tbody = document.getElementById('mp-results-body');
    const title = document.getElementById('mp-results-title');
    const list = snapshot?.players || snapshot?.standings || [];
    const me = list.find((p) => p.playerId === myPlayerId || p.isPlayer);
    const amHost = Boolean(me?.isHost || (hostId && myPlayerId === hostId));

    if (title && me) {
      title.textContent = me.rank === 1 ? 'VICTORY — P1 FINISH' : `MULTIPLAYER RESULTS — P${me.rank}`;
    }
    if (tbody) {
      tbody.innerHTML = list
        .map((r) => {
          const isMe = r.playerId === myPlayerId || r.isPlayer;
          const spec = r.carSpec || getCarSpec(r.carId);
          const statusLabel = r.connected === false || r.status === 'disconnected'
            ? '<span class="mp-tag warn">DISCONNECTED</span>'
            : '<span class="mp-tag ready">FINISHED</span>';
          return `
            <tr class="${isMe ? 'player-row' : ''}">
              <td>P${r.rank}</td>
              <td>${(r.nickname || r.name || 'Driver').replace(/[<>&]/g, '')}${isMe ? ' (YOU)' : ''}</td>
              <td>${spec.name}</td>
              <td>${r.finishTimeMs ? formatRaceTime(r.finishTimeMs) : '--:--.--'}</td>
              <td>${formatRaceTime(r.bestLapMs)}</td>
              <td>${statusLabel}</td>
            </tr>`;
        })
        .join('');
    }

    document.getElementById('btn-mp-race-again')?.classList.toggle('hidden', !amHost);
    document.getElementById('btn-mp-return-lobby')?.classList.toggle('hidden', !amHost);
    document.getElementById('mp-results-wait-note')?.classList.toggle('hidden', amHost);
    this.showScreen('mp-results');
  }

  showPause(paused, { isMultiplayer = false, reason = '' } = {}) {
    document.getElementById('pause-modal')?.classList.toggle('hidden', !paused);
    const titleEl = document.getElementById('pause-title');
    if (titleEl) {
      titleEl.textContent = paused && reason === 'background' ? 'RACE PAUSED — GAME IN BACKGROUND' : 'RACE PAUSED';
    }
    const reasonEl = document.getElementById('pause-reason');
    if (reasonEl) {
      if (paused && reason === 'background') {
        reasonEl.textContent = 'Game moved to background. Tap Resume Race when ready.';
        reasonEl.classList.remove('hidden');
      } else {
        reasonEl.textContent = '';
        reasonEl.classList.add('hidden');
      }
    }
    document.getElementById('btn-restart')?.classList.toggle('hidden', isMultiplayer);
    const exitBtn = document.getElementById('btn-exit-garage');
    if (exitBtn) exitBtn.textContent = isMultiplayer ? 'LEAVE ROOM' : 'EXIT TO GARAGE';
  }

  clearTouchUi() {
    this._clearTouchUi?.();
  }

  showLapToast(text) {
    const el = document.getElementById('lap-toast');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    this.toastTimer = 3.2;
  }

  setMobileMapMode(mode = 'mini') {
    const valid = mode === 'expanded' || mode === 'full' ? mode : 'mini';
    this.mobileMapMode = valid;
    const panel = document.getElementById('mob-map-panel');
    if (panel) {
      panel.classList.remove('mode-mini', 'mode-expanded', 'mode-full');
      panel.classList.add(`mode-${valid}`);
      panel.dataset.mapMode = valid;
    }
    const lbl = document.getElementById('mob-map-mode-lbl');
    if (lbl) lbl.textContent = valid === 'expanded' ? 'EXP' : valid === 'full' ? 'FULL' : 'MINI';
    const btn = document.getElementById('btn-mob-map');
    if (btn) btn.classList.toggle('active', valid !== 'mini');
    this._uiRedrawAcc = 999; // force immediate redraw on next telemetry tick
  }

  cycleMobileMapMode() {
    const next = this.mobileMapMode === 'mini' ? 'expanded' : this.mobileMapMode === 'expanded' ? 'full' : 'mini';
    this.setMobileMapMode(next);
    return next;
  }

  resetRaceUi() {
    this.toastTimer = 0;
    this._uiRedrawAcc = 0;
    this._lastLeaderboardSig = '';
    this._lastUiState = {};
    this.toggleFullMap(false);
    this.setMobileMapMode('mini');
    document.getElementById('lap-toast')?.classList.add('hidden');
    document.getElementById('wrong-way-banner')?.classList.add('hidden');
    document.getElementById('pause-modal')?.classList.add('hidden');
    document.getElementById('results-modal')?.classList.add('hidden');
    const lbEl = document.getElementById('leaderboard-card');
    if (lbEl) lbEl.innerHTML = '';
    const cdEl = document.getElementById('countdown-banner');
    if (cdEl) cdEl.classList.add('hidden');
  }

  showResults(standings) {
    const tbody = document.getElementById('results-body');
    const title = document.getElementById('results-title');
    const player = standings.find((r) => r.isPlayer);
    document.getElementById('wrong-way-banner')?.classList.add('hidden');
    const leaderTimeMs = standings[0]?.finishTimeMs ?? null;
    if (title && player) {
      title.textContent = player.rank === 1 ? 'VICTORY — P1 FINISH' : `RACE COMPLETE — P${player.rank}`;
    }
    if (tbody) {
      tbody.innerHTML = standings
        .map((r, idx) => {
          const gapTxt =
            idx > 0 && Number.isFinite(r.finishTimeMs) && Number.isFinite(leaderTimeMs)
              ? ` <small style="opacity:0.75">(+${((r.finishTimeMs - leaderTimeMs) / 1000).toFixed(2)}s)</small>`
              : '';
          return `
        <tr class="${r.isPlayer ? 'player-row' : ''}">
          <td>P${r.rank}</td>
          <td>${r.name}${r.isPlayer ? ' (YOU)' : ''}</td>
          <td>${r.carSpec.name}</td>
          <td>${formatRaceTime(r.finishTimeMs)}${gapTxt}</td>
          <td>${formatRaceTime(r.bestLapMs)}</td>
        </tr>`;
        })
        .join('');
    }
    this.showScreen('results');
  }

  updateRaceTelemetry(snapshot, circuit, dt, { inTunnel = false, trackDebug = null } = {}) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        document.getElementById('lap-toast')?.classList.add('hidden');
      }
    }

    const prev = this._lastUiState || (this._lastUiState = {});

    const cdEl = document.getElementById('countdown-banner');
    const cdText = snapshot.countdown ? snapshot.countdown.text : '';
    const cdSub = snapshot.countdown ? snapshot.countdown.sub : '';
    if (cdText !== prev.cdText || cdSub !== prev.cdSub) {
      prev.cdText = cdText;
      prev.cdSub = cdSub;
      if (snapshot.countdown) {
        cdEl?.classList.remove('hidden');
        document.getElementById('countdown-num').textContent = cdText;
        document.getElementById('countdown-sub').textContent = cdSub;
      } else {
        cdEl?.classList.add('hidden');
      }
    }

    const posText = `${snapshot.playerPosition} / ${snapshot.totalCars}`;
    if (posText !== prev.posText) {
      prev.posText = posText;
      document.getElementById('hud-pos').textContent = posText;
    }
    const lapText = `${snapshot.playerLap} / ${snapshot.totalLaps}`;
    if (lapText !== prev.lapText) {
      prev.lapText = lapText;
      document.getElementById('hud-lap').textContent = lapText;
    }
    const cpText = `${snapshot.playerCheckpoint} / ${snapshot.totalCheckpoints}`;
    if (cpText !== prev.cpText) {
      prev.cpText = cpText;
      document.getElementById('hud-cp').textContent = cpText;
      const cpPct = snapshot.totalCheckpoints
        ? Math.min(100, Math.round((snapshot.playerCheckpoint / snapshot.totalCheckpoints) * 100))
        : 0;
      const cpFillEl = document.getElementById('hud-cp-fill');
      if (cpFillEl) cpFillEl.style.width = `${cpPct}%`;
    }

    const timeBucket = Math.floor((snapshot.lapTimerMs || 0) / 33);
    if (timeBucket !== prev.timeBucket) {
      prev.timeBucket = timeBucket;
      document.getElementById('hud-time').textContent = formatRaceTime(snapshot.lapTimerMs);
    }

    const playerRacer = snapshot.playerRacer;
    if (playerRacer?.vehicle) {
      const v = playerRacer.vehicle;
      const velMs = Number.isFinite(v.actualSpeedMs) ? v.actualSpeedMs : Math.abs(v.speedMs);
      const kmhQuant = Math.round(velMs * 3.6);
      const rpmPctNum = Math.min(100, Math.max(8, (v.rpm / (v.spec.redlineRpm || 8500)) * 100));
      const speedoKey = `${kmhQuant}|${Math.round(rpmPctNum)}|${v.gear ?? 1}`;
      const el = this._uiEls || (this._uiEls = {
        speedo: document.getElementById('speedo-canvas'),
        rpmFill: document.getElementById('hud-rpm-fill'),
        rpmVal: document.getElementById('hud-rpm-val'),
        nitroFill: document.getElementById('hud-nitro-fill'),
        nitroPct: document.getElementById('hud-nitro-pct'),
      });
      if (speedoKey !== prev.speedoKey) {
        prev.speedoKey = speedoKey;
        renderAnalogSpeedometer(el.speedo, {
          speedMs: velMs,
          rpm: v.rpm,
          redlineRpm: v.spec.redlineRpm || 8500,
          gear: v.gear ?? 1,
        });
      }

      const rpmScale = (rpmPctNum / 100).toFixed(2);
      if (rpmScale !== prev.rpmScale) {
        prev.rpmScale = rpmScale;
        if (el.rpmFill) el.rpmFill.style.transform = `scaleX(${rpmScale})`;
      }
      const rpmValText = `${((v.rpm || 950) / 1000).toFixed(1)}k`;
      if (rpmValText !== prev.rpmValText) {
        prev.rpmValText = rpmValText;
        if (el.rpmVal) el.rpmVal.textContent = rpmValText;
      }

      const nitroInt = Math.round(Math.max(0, Math.min(100, v.nitro ?? 100)));
      const nitroBoosting = Boolean(v.boosting);
      if (nitroInt !== prev.nitroInt) {
        prev.nitroInt = nitroInt;
        const nScale = (nitroInt / 100).toFixed(2);
        if (el.nitroFill) el.nitroFill.style.transform = `scaleX(${nScale})`;
        if (el.nitroPct) el.nitroPct.textContent = `${nitroInt}%`;
        const mobNitroFill = el.mobNitroFill || (el.mobNitroFill = document.getElementById('mob-nitro-fill'));
        const mobNitroPct = el.mobNitroPct || (el.mobNitroPct = document.getElementById('mob-nitro-pct'));
        const touchNitroBar = el.touchNitroBar || (el.touchNitroBar = document.getElementById('touch-nitro-bar'));
        if (mobNitroFill) mobNitroFill.style.transform = `scaleX(${nScale})`;
        if (mobNitroPct) mobNitroPct.textContent = `${nitroInt}%`;
        if (touchNitroBar) touchNitroBar.style.transform = `scaleX(${nScale})`;
        document.querySelector('[data-touch="nitro"]')?.classList?.toggle('empty', nitroInt < 2);
      }
      if (nitroBoosting !== prev.nitroBoosting) {
        prev.nitroBoosting = nitroBoosting;
        document.querySelector('[data-touch="nitro"]')?.classList?.toggle('boosting', nitroBoosting);
        document.getElementById('mob-nitro-fill')?.classList?.toggle('boosting', nitroBoosting);
      }

      if (this.isMobileUi) {
        const mSpd = el.mobSpd || (el.mobSpd = document.getElementById('mob-speed'));
        const mGear = el.mobGear || (el.mobGear = document.getElementById('mob-gear'));
        const mRpm = el.mobRpm || (el.mobRpm = document.getElementById('mob-rpm-fill'));
        if (mSpd && kmhQuant !== prev.mobKmh) {
          prev.mobKmh = kmhQuant;
          mSpd.textContent = String(kmhQuant);
        }
        const gearTxt = String(v.gear ?? 1);
        if (mGear && gearTxt !== prev.mobGear) {
          prev.mobGear = gearTxt;
          mGear.textContent = gearTxt;
        }
        if (mRpm && rpmScale !== prev.mobRpmScale) {
          prev.mobRpmScale = rpmScale;
          mRpm.style.transform = `scaleX(${rpmScale})`;
          mRpm.classList.toggle('redline', rpmPctNum >= 86);
        }
        const isGas = Boolean((v.controls?.throttle ?? 0) > 0.1);
        const isBrk = Boolean(v.braking);
        if (isGas !== prev.mobGas) {
          prev.mobGas = isGas;
          (el.mobStatGas || (el.mobStatGas = document.getElementById('mob-status-gas')))?.classList?.toggle('on-gas', isGas);
        }
        if (isBrk !== prev.mobBrk) {
          prev.mobBrk = isBrk;
          (el.mobStatBrk || (el.mobStatBrk = document.getElementById('mob-status-brk')))?.classList?.toggle('on-brk', isBrk);
        }
        if (nitroBoosting !== prev.mobNos) {
          prev.mobNos = nitroBoosting;
          (el.mobStatNos || (el.mobStatNos = document.getElementById('mob-status-nos')))?.classList?.toggle('on-nos', nitroBoosting);
        }
        const mPos = el.mobPos || (el.mobPos = document.getElementById('mob-hud-pos'));
        const mLap = el.mobLap || (el.mobLap = document.getElementById('mob-hud-lap'));
        const mTime = el.mobTime || (el.mobTime = document.getElementById('mob-hud-time'));
        const posTxt = `P${snapshot.playerPosition}/${snapshot.totalCars}`;
        if (mPos && posTxt !== prev.mobPos) {
          prev.mobPos = posTxt;
          mPos.textContent = posTxt;
        }
        const lapTxt = `${snapshot.playerLap}/${snapshot.totalLaps}`;
        if (mLap && lapTxt !== prev.mobLap) {
          prev.mobLap = lapTxt;
          mLap.textContent = lapTxt;
        }
        const mTimeBucket = Math.floor((snapshot.raceTimerMs || 0) / 33);
        if (mTime && mTimeBucket !== prev.mobTimeBucket) {
          prev.mobTimeBucket = mTimeBucket;
          mTime.textContent = formatRaceTime(snapshot.raceTimerMs);
        }
      }

      const bBrake = Boolean(v.braking);
      const bDrift = Boolean(v.drifting);
      const bOff = Boolean(v.offTrack);
      const bTun = Boolean(inTunnel);
      const brkTempState = (v.brakeTemp || 0) > 0.65 ? 2 : (v.brakeTemp || 0) > 0.35 ? 1 : 0;
      const dmgPct = Math.round((v.damage || 0) * 100);
      if (bBrake !== prev.bBrake) {
        prev.bBrake = bBrake;
        document.getElementById('hud-pill-brake')?.classList.toggle('active-red', bBrake);
      }
      if (bDrift !== prev.bDrift) {
        prev.bDrift = bDrift;
        document.getElementById('hud-pill-drift')?.classList.toggle('active-amber', bDrift);
      }
      if (bOff !== prev.bOff) {
        prev.bOff = bOff;
        document.getElementById('hud-pill-offroad')?.classList.toggle('active-red', bOff);
      }
      if (brkTempState !== prev.brkTempState) {
        prev.brkTempState = brkTempState;
        const brktEl = document.getElementById('hud-pill-brkt');
        if (brktEl) {
          brktEl.textContent = brkTempState === 2 ? 'BRK HOT' : brkTempState === 1 ? 'BRK WARM' : 'BRK OK';
          brktEl.classList.toggle('active-amber', brkTempState === 1);
          brktEl.classList.toggle('active-red', brkTempState === 2);
        }
      }
      if (dmgPct !== prev.dmgPct) {
        prev.dmgPct = dmgPct;
        const dmgEl = document.getElementById('hud-pill-dmg');
        if (dmgEl) {
          dmgEl.classList.toggle('hidden', dmgPct < 5);
          dmgEl.textContent = `DMG ${dmgPct}%`;
          dmgEl.classList.toggle('active-amber', dmgPct >= 5 && dmgPct < 45);
          dmgEl.classList.toggle('active-red', dmgPct >= 45);
        }
      }
      if (bTun !== prev.bTun) {
        prev.bTun = bTun;
        const tunnelPill = document.getElementById('hud-pill-tunnel');
        if (tunnelPill) {
          tunnelPill.classList.toggle('hidden', !bTun);
          tunnelPill.classList.toggle('active-cyan', bTun);
        }
      }
    }

    const ww = Boolean(snapshot.playerWrongWay);
    if (ww !== prev.ww) {
      prev.ww = ww;
      document.getElementById('wrong-way-banner')?.classList.toggle('hidden', !ww);
    }

    const dbgEl = document.getElementById('track-debug-panel');
    if (dbgEl) {
      if (trackDebug) {
        dbgEl.classList.remove('hidden');
        dbgEl.textContent =
          `XZ ${trackDebug.x.toFixed(1)},${trackDebug.z.toFixed(1)} | idx ${trackDebug.idx}` +
          ` | lat ${trackDebug.lat.toFixed(2)}m | ${trackDebug.surface}` +
          ` | rY ${trackDebug.roadY.toFixed(2)} tY ${trackDebug.terrainY.toFixed(2)}`;
      } else {
        dbgEl.classList.add('hidden');
      }
    }

    const mpBar = this._mpBarEl || (this._mpBarEl = document.getElementById('mp-hud-bar'));
    if (mpBar) {
      const isMp = Boolean(snapshot.isMultiplayer);
      if (isMp !== prev.isMp) {
        prev.isMp = isMp;
        mpBar.classList.toggle('hidden', !isMp);
      }
      if (isMp) {
        const roomStr = `ROOM ${snapshot.roomId || '------'}`;
        if (roomStr !== prev.roomStr) {
          prev.roomStr = roomStr;
          const rmEl = document.getElementById('mp-hud-room');
          if (rmEl) rmEl.textContent = roomStr;
        }
        const actStr = `${snapshot.activeCount || snapshot.totalCars} ACTIVE`;
        if (actStr !== prev.actStr) {
          prev.actStr = actStr;
          const actEl = document.getElementById('mp-hud-active');
          if (actEl) actEl.textContent = actStr;
        }
      }
    }

    const mpFinEl = document.getElementById('mp-finished-banner');
    if (mpFinEl) {
      const showWaiting = Boolean(snapshot.isMultiplayer && snapshot.localFinished && snapshot.state !== 'finished');
      mpFinEl.classList.toggle('hidden', !showWaiting);
      if (showWaiting) {
        mpFinEl.textContent = `FINISHED P${snapshot.playerPosition} — WATCHING REMAINING RACERS`;
      }
    }

    const lbEl = document.getElementById('leaderboard-card');
    if (lbEl) {
      const sig = snapshot.standings.map((r) => `${r.id}:${r.lap}:${r.rank}:${r.connected === false ? 0 : 1}:${r.finished ? 1 : 0}`).join('|');
      if (sig !== this._lastLeaderboardSig) {
        this._lastLeaderboardSig = sig;
        lbEl.innerHTML = snapshot.standings
          .map((r) => {
            const hex = `#${(Number(r.paintHex) || 0xe11d48).toString(16).padStart(6, '0')}`;
            const labelName = snapshot.isMultiplayer && r.isPlayer ? `${r.name} (YOU)` : r.name;
            const statusSuffix =
              r.connected === false
                ? ' · OFF'
                : r.finished
                  ? ' · FIN'
                  : ` L${r.lap}`;
            return `
              <div class="lb-row ${r.isPlayer ? 'player' : ''}">
                <span><i class="lb-swatch" style="background:${hex}"></i>${r.rank}. ${labelName}</span>
                <span>${statusSuffix}</span>
              </div>`;
          })
          .join('');
      }
    }

    this._uiRedrawAcc += dt;
    const mapCadence = this.fullMapVisible || this.mobileMapMode !== 'mini' ? 0.045 : 0.062;
    if (circuit && this._uiRedrawAcc >= mapCadence) {
      this._uiRedrawAcc = 0;
      const cid = circuit.trackId || 'gp-circuit';
      if (!this.minimapBounds || this._minimapBoundsTrackId !== cid) {
        this.minimapBounds = computeTrackMapBounds(circuit.samples);
        this._minimapBoundsTrackId = cid;
      }
      if (this.isMobileUi) {
        const mobMapName = this._uiEls?.mobMapName || ((this._uiEls = this._uiEls || {}).mobMapName = document.getElementById('mob-map-track-name'));
        const trackTitle = circuit.preset?.shortName || (cid === 'daytona-road-course' ? 'DAYTONA ROAD COURSE' : 'APEX GP CIRCUIT');
        if (mobMapName && mobMapName.textContent !== trackTitle) {
          mobMapName.textContent = trackTitle;
        }
        const mobCanvas = this._uiEls?.mobMapCanvas || ((this._uiEls = this._uiEls || {}).mobMapCanvas = document.getElementById('mob-map-canvas'));
        if (mobCanvas) {
          const mode = this.mobileMapMode || 'mini';
          renderTrackMap(
            mobCanvas,
            circuit,
            snapshot,
            this.minimapBounds,
            { expanded: mode !== 'mini', showSectors: mode === 'full', compactLabels: true }
          );
        }
      } else {
        const miniEl = this._uiEls?.minimap || ((this._uiEls = this._uiEls || {}).minimap = document.getElementById('minimap-canvas'));
        renderTrackMap(
          miniEl,
          circuit,
          snapshot,
          this.minimapBounds,
          { expanded: false }
        );
        if (this.fullMapVisible) {
          renderTrackMap(
            document.getElementById('fullmap-canvas'),
            circuit,
            snapshot,
            this.minimapBounds,
            { expanded: true }
          );
        }
      }
    }
  }
}
