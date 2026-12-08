import { PAINT_SWATCHES, SPORTS_CARS, getCarSpec } from '../vehicles/carSpecs.js';
import { DEFAULT_CAR_SETUP, SETUP_PRESETS, TIRE_COMPOUNDS, normalizeCarSetup } from '../vehicles/carSetup.js';
import { TRACK_PRESETS, getTrackPreset } from '../tracks/circuit.js';

function getShortPresetLabel(presetId) {
  if (presetId === 'high-speed') return 'LOW DRAG';
  if (presetId === 'high-downforce') return 'HIGH DF';
  if (presetId === 'wet') return 'WET';
  if (presetId === 'balanced') return 'BALANCED';
  return 'CUSTOM';
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMultiplayerScreensMarkup(selectedCarId, selectedColor, serverUrl) {
  return `
    <!-- Section 1: Clean Motorsport Mode Selection Screen -->
    <section id="mode-select-screen" class="mp-stage-overlay">
      <div class="mp-mode-card glass-panel">
        <div class="mp-eyebrow">APEX GP CIRCUIT (4.0 KM) · DAYTONA SPEEDWAY (3.56 MI)</div>
        <h1 class="mp-hero-title">CHOOSE RACE MODE</h1>
        <p class="mp-hero-sub">Select offline Championship practice against 5 AI drivers or race online in private Socket.IO rooms with friends.</p>

        <div class="mp-mode-grid">
          <button id="btn-mode-single" type="button" class="mp-mode-option">
            <span class="mp-mode-badge cyan">OFFLINE · AI GRID</span>
            <strong>SINGLE PLAYER</strong>
            <small>Full 6-car GT3 championship grid with 5 adaptive AI opponents, customizable laps & graphics.</small>
            <span class="mp-mode-cta">ENTER GARAGE →</span>
          </button>

          <button id="btn-mode-multiplayer" type="button" class="mp-mode-option featured">
            <span class="mp-mode-badge amber">ONLINE · PRIVATE ROOMS</span>
            <strong>MULTIPLAYER WITH FRIENDS</strong>
            <small>Create a private 6-character Room ID or join friends online (up to 6 human drivers).</small>
            <span class="mp-mode-cta">OPEN MULTIPLAYER →</span>
          </button>
        </div>
      </div>
    </section>

    <!-- Sections 2 & 3: Multiplayer Portal (Create Room + Join Room) -->
    <section id="mp-portal-screen" class="mp-stage-overlay hidden">
      <div class="mp-portal-card glass-panel">
        <div class="mp-header-row">
          <div>
            <div class="mp-eyebrow">PRIVATE ONLINE SESSIONS</div>
            <h2 class="mp-section-title">MULTIPLAYER PADDOCK</h2>
          </div>
          <div class="mp-header-right">
            <span id="mp-portal-conn-chip" class="status-chip">SERVER READY</span>
            <button id="btn-mp-back-mode" type="button" class="chip-btn">← MODE SELECT</button>
          </div>
        </div>

        <div id="mp-portal-error" class="mp-error-banner hidden" role="alert"></div>

        <div class="mp-server-note">
          <span>SERVER: <strong id="mp-server-url-label">${escapeHtml(serverUrl)}</strong></span>
          <span>MAX ROOM CAPACITY: <strong>6 PLAYERS</strong></span>
        </div>

        <div class="mp-portal-grid">
          <div class="mp-subpanel">
            <h3>CREATE PRIVATE ROOM</h3>
            <p class="mp-panel-desc">Host a private circuit session and share your unique 6-character Room ID with friends.</p>

            <label class="mp-field-label" for="mp-create-nickname">HOST NICKNAME</label>
            <input id="mp-create-nickname" class="mp-input" type="text" maxlength="18" placeholder="Driver Name" value="Host Driver" />

            <div class="mp-field-label" style="margin-top:0.75rem">CIRCUIT</div>
            <div class="pill-row">
              ${TRACK_PRESETS.map(
                (t, idx) => `
                <button type="button" class="pill-opt ${idx === 0 ? 'active' : ''}" data-mp-create-track="${t.id}" title="${escapeHtml(t.subtitle)}">
                  ${escapeHtml(t.shortName)}
                </button>`
              ).join('')}
            </div>

            <div class="mp-field-label" style="margin-top:0.75rem">RACE DISTANCE</div>
            <div class="pill-row">
              <button type="button" class="pill-opt active" data-mp-create-laps="3">3 LAPS</button>
              <button type="button" class="pill-opt" data-mp-create-laps="5">5 LAPS</button>
            </div>

            <button id="btn-mp-create-room" type="button" class="btn-enter">CREATE PRIVATE ROOM →</button>
          </div>

          <div class="mp-subpanel">
            <h3>JOIN ROOM WITH ID</h3>
            <p class="mp-panel-desc">Enter the 6-character Room ID shared by your friend to join their private lobby.</p>

            <label class="mp-field-label" for="mp-join-room-id">ROOM ID</label>
            <input id="mp-join-room-id" class="mp-input mp-room-input" type="text" maxlength="6" placeholder="R7K2PX" autocomplete="off" />

            <label class="mp-field-label" for="mp-join-nickname" style="margin-top:0.75rem">YOUR NICKNAME</label>
            <input id="mp-join-nickname" class="mp-input" type="text" maxlength="18" placeholder="Your Nickname" value="Racer" />

            <div class="mp-actions-row">
              <button id="btn-mp-join-room" type="button" class="btn-enter" style="margin-top:0">JOIN ROOM →</button>
              <button id="btn-mp-join-back" type="button" class="btn-secondary">BACK</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Section 4: Multiplayer Lobby -->
    <section id="mp-lobby-screen" class="mp-stage-overlay hidden">
      <div class="mp-lobby-card glass-panel">
        <div class="mp-header-row">
          <div class="mp-room-id-cluster">
            <span class="mp-eyebrow">PRIVATE ROOM</span>
            <div class="mp-room-code-row">
              <span class="mp-room-label">ROOM ID:</span>
              <strong id="lobby-room-id" class="mp-room-code">------</strong>
              <button id="btn-lobby-copy" type="button" class="mini-chip-btn">COPY ROOM ID</button>
              <span id="lobby-player-count" class="status-chip">1 / 6</span>
            </div>
          </div>
          <div class="mp-header-right">
            <span id="lobby-conn-chip" class="status-chip">CONNECTED</span>
            <button id="btn-lobby-leave" type="button" class="chip-btn">LEAVE ROOM</button>
          </div>
        </div>

        <div id="lobby-notice-banner" class="mp-error-banner hidden" role="status"></div>

        <div class="mp-lobby-grid">
          <div class="mp-subpanel">
            <div class="mp-subpanel-head">
              <h3>DRIVERS IN LOBBY</h3>
              <span id="lobby-laps-badge" class="mp-laps-pill">3 LAPS · GP CIRCUIT</span>
            </div>
            <div id="lobby-player-list" class="mp-player-list"></div>
          </div>

          <div class="mp-subpanel">
            <h3>SELECT YOUR GT3 CAR</h3>
            <div id="mp-car-grid" class="mp-car-grid">
              ${SPORTS_CARS.map(
                (c) => `
                <button type="button" class="car-pill ${c.id === selectedCarId ? 'active' : ''}" data-mp-car-id="${c.id}">
                  <strong>${c.name}</strong>
                  <small>${c.classLabel}</small>
                </button>`
              ).join('')}
            </div>

            <div class="mp-field-label" style="margin-top:0.7rem">LIVERY COLOR</div>
            <div id="mp-swatch-row" class="swatch-row">
              ${PAINT_SWATCHES.map(
                (s) => `
                <button
                  type="button"
                  class="swatch-btn ${s.hex === selectedColor ? 'active' : ''}"
                  data-mp-color="${s.hex}"
                  title="${s.label}"
                  style="background:#${s.hex.toString(16).padStart(6, '0')}"
                ></button>`
              ).join('')}
            </div>

            <div class="mp-field-label" style="margin-top:0.62rem">GT3 SETUP PRESET &amp; TIRE COMPOUND</div>
            <div class="setup-preset-row" style="margin-bottom:5px">
              ${Object.values(SETUP_PRESETS)
                .map(
                  (p) => `
                <button type="button" class="pill-opt ${p.id === DEFAULT_CAR_SETUP.preset ? 'active' : ''}" data-mp-setup-preset="${p.id}">
                  ${getShortPresetLabel(p.id)}
                </button>`
                )
                .join('')}
            </div>
            <div class="compound-row">
              ${Object.values(TIRE_COMPOUNDS)
                .map(
                  (c) => `
                <button type="button" class="pill-opt ${c.id === DEFAULT_CAR_SETUP.tireCompound ? 'active' : ''}" data-mp-compound="${c.id}">
                  ${c.label.toUpperCase()}
                </button>`
                )
                .join('')}
            </div>

            <div id="lobby-host-laps-wrap" class="mp-host-settings hidden">
              <div class="mp-field-label" style="margin-top:0.75rem">HOST CIRCUIT</div>
              <div class="pill-row" style="margin-bottom:0.45rem">
                ${TRACK_PRESETS.map(
                  (t, idx) => `
                  <button type="button" class="pill-opt ${idx === 0 ? 'active' : ''}" data-mp-lobby-track="${t.id}">
                    ${escapeHtml(t.shortName)}
                  </button>`
                ).join('')}
              </div>
              <div class="mp-field-label" style="margin-top:0.35rem">HOST RACE LAPS</div>
              <div class="pill-row">
                <button type="button" class="pill-opt active" data-mp-lobby-laps="3">3 LAPS</button>
                <button type="button" class="pill-opt" data-mp-lobby-laps="5">5 LAPS</button>
              </div>
            </div>

            <div class="mp-lobby-actions">
              <button id="btn-lobby-ready" type="button" class="btn-secondary">MARK READY</button>
              <button id="btn-lobby-start" type="button" class="btn-enter hidden" style="margin-top:0" disabled>START RACE →</button>
            </div>
            <div id="lobby-start-hint" class="mp-hint-text">At least 2 players must join and be Ready to start.</div>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function renderMultiplayerResultsMarkup() {
  return `
    <div id="mp-results-modal" class="modal-overlay hidden">
      <div class="modal-card mp-results-card">
        <h2 id="mp-results-title">MULTIPLAYER RACE RESULTS</h2>
        <table class="results-table">
          <thead>
            <tr>
              <th>POS</th>
              <th>NICKNAME</th>
              <th>CAR</th>
              <th>TOTAL TIME</th>
              <th>BEST LAP</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody id="mp-results-body"></tbody>
        </table>
        <div id="mp-results-wait-note" class="mp-hint-text hidden" style="margin-bottom:0.75rem">Waiting for room host to start the next race or return to lobby...</div>
        <div class="modal-actions">
          <button id="btn-mp-race-again" class="btn-enter hidden" style="margin-top:0" type="button">RACE AGAIN</button>
          <button id="btn-mp-return-lobby" class="btn-secondary hidden" type="button">RETURN TO LOBBY</button>
          <button id="btn-mp-results-leave" class="btn-secondary" type="button">LEAVE ROOM</button>
        </div>
      </div>
    </div>
  `;
}

export function updateLobbyDOM(room, myPlayerId, networkStatus = {}) {
  if (!room) return;
  const idEl = document.getElementById('lobby-room-id');
  if (idEl) idEl.textContent = room.roomId || '------';

  const countEl = document.getElementById('lobby-player-count');
  if (countEl) countEl.textContent = `${room.players.length} / ${room.maxPlayers || 6}`;

  const connEl = document.getElementById('lobby-conn-chip');
  if (connEl) {
    const st = (networkStatus.status || 'connected').toUpperCase();
    const ping = Number.isFinite(networkStatus.pingMs) ? ` · ${networkStatus.pingMs}MS` : '';
    connEl.textContent = `${st}${ping}`;
  }

  const trackShort = getTrackPreset(room.trackId).shortName;
  const lapsBadge = document.getElementById('lobby-laps-badge');
  if (lapsBadge) lapsBadge.textContent = `${room.totalLaps || 3} LAPS · ${trackShort}`;

  const me = room.players.find((p) => p.playerId === myPlayerId);
  const amHost = Boolean(me?.isHost || room.hostId === myPlayerId);

  const hostLapsWrap = document.getElementById('lobby-host-laps-wrap');
  hostLapsWrap?.classList.toggle('hidden', !amHost);
  document.querySelectorAll('[data-mp-lobby-laps]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.mpLobbyLaps) === Number(room.totalLaps || 3));
  });
  document.querySelectorAll('[data-mp-lobby-track]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mpLobbyTrack === (room.trackId || TRACK_PRESETS[0].id));
  });

  if (me) {
    document.querySelectorAll('[data-mp-car-id]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mpCarId === me.carId);
    });
    document.querySelectorAll('[data-mp-color]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.mpColor) === Number(me.paintHex));
    });
    const mySetup = normalizeCarSetup(me.setup);
    document.querySelectorAll('[data-mp-setup-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mpSetupPreset === mySetup.preset);
    });
    document.querySelectorAll('[data-mp-compound]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mpCompound === mySetup.tireCompound);
    });
  }

  const listEl = document.getElementById('lobby-player-list');
  if (listEl) {
    listEl.innerHTML = room.players
      .map((p) => {
        const spec = getCarSpec(p.carId);
        const pSetup = normalizeCarSetup(p.setup);
        const setupShort = getShortPresetLabel(pSetup.preset);
        const swatchHex = `#${(Number(p.paintHex) || spec.defaultColor).toString(16).padStart(6, '0')}`;
        const isMe = p.playerId === myPlayerId;
        const connBadge = p.connected
          ? '<span class="mp-tag online">ONLINE</span>'
          : '<span class="mp-tag warn">RECONNECTING</span>';
        const hostBadge = p.isHost ? '<span class="mp-tag host">HOST</span>' : '';
        const readyBadge = p.ready
          ? '<span class="mp-tag ready">READY</span>'
          : '<span class="mp-tag wait">NOT READY</span>';

        return `
          <div class="mp-player-row ${isMe ? 'self' : ''}">
            <div class="mp-player-main">
              <span class="mp-car-dot" style="background:${swatchHex}"></span>
              <div>
                <strong>${escapeHtml(p.nickname)}${isMe ? ' (YOU)' : ''}</strong>
                <small>${escapeHtml(spec.name)} · ${escapeHtml(setupShort)} · ${escapeHtml(pSetup.tireCompound.toUpperCase())} · GRID P${(p.gridIndex ?? 0) + 1}</small>
              </div>
            </div>
            <div class="mp-player-badges">
              ${hostBadge}
              ${connBadge}
              ${readyBadge}
            </div>
          </div>`;
      })
      .join('');
  }

  const readyBtn = document.getElementById('btn-lobby-ready');
  if (readyBtn && me) {
    readyBtn.textContent = me.ready ? 'READY ✓ (CLICK TO UNREADY)' : 'MARK READY';
    readyBtn.classList.toggle('mp-ready-active', Boolean(me.ready));
  }

  const startBtn = document.getElementById('btn-lobby-start');
  const hintEl = document.getElementById('lobby-start-hint');
  const connected = room.players.filter((p) => p.connected);
  const allReady = connected.length >= 2 && connected.every((p) => p.ready);

  if (startBtn) {
    startBtn.classList.toggle('hidden', !amHost);
    startBtn.disabled = !amHost || !allReady;
  }

  if (hintEl) {
    if (!amHost) {
      hintEl.textContent = me?.ready
        ? 'You are Ready — waiting for host to start the race.'
        : 'Select your car and click MARK READY when ready.';
    } else if (connected.length < 2) {
      hintEl.textContent = `Share Room ID ${room.roomId} — at least 2 players must join before starting.`;
    } else if (!allReady) {
      const readyCount = connected.filter((p) => p.ready).length;
      hintEl.textContent = `Waiting for all players to be Ready (${readyCount} / ${connected.length} ready).`;
    } else {
      hintEl.textContent = 'All drivers Ready — click START RACE!';
    }
  }
}
