/**
 * Unified input controller supporting:
 * - Desktop keyboard (WASD / Arrows, Space handbrake, Shift nitro, B look-back,
 *   C / 1-3 camera, R reset, T TC, L lights, Tab map, Esc/P pause, F3 FPS, M mute)
 * - Mobile / tablet touch controls (multi-touch safe buttons)
 * - USB / Bluetooth Gamepad API (analog steering, RT/LT triggers, dead zones, hot-plug)
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function applyDeadzone(raw, deadzone = 0.14) {
  const val = Number(raw) || 0;
  const abs = Math.abs(val);
  if (abs <= deadzone) return 0;
  const scaled = (abs - deadzone) / Math.max(1e-5, 1 - deadzone);
  return Math.sign(val) * clamp(scaled, 0, 1);
}

function btnVal(btn) {
  if (!btn) return 0;
  if (typeof btn === 'number') return clamp(btn, 0, 1);
  return clamp(Number(btn.value) || (btn.pressed ? 1 : 0), 0, 1);
}

function btnPressed(btn) {
  if (!btn) return false;
  if (typeof btn === 'number') return btn > 0.5;
  return Boolean(btn.pressed || (btn.value || 0) > 0.5);
}

export function readGamepadState(gamepad, { deadzone = 0.14 } = {}) {
  if (!gamepad || gamepad.connected === false) {
    return {
      connected: false,
      active: false,
      throttle: 0,
      steer: 0,
      handbrake: false,
      nitro: false,
      lookBack: false,
      buttons: {
        camera: false,
        pause: false,
        reset: false,
        headlights: false,
        map: false,
      },
    };
  }

  const axes = gamepad.axes || [];
  const buttons = gamepad.buttons || [];

  // Standard mapping: axes[0] left stick X (-1 left, +1 right -> invert so +1 left, -1 right)
  const stickSteer = -applyDeadzone(axes[0] || 0, deadzone);
  const dpadLeft = btnPressed(buttons[14]) ? 1 : 0;
  const dpadRight = btnPressed(buttons[15]) ? 1 : 0;
  const dpadSteer = dpadLeft - dpadRight;
  const steer = Math.abs(stickSteer) >= Math.abs(dpadSteer) ? stickSteer : dpadSteer;

  // RT (7) = accelerate, LT (6) = brake/reverse (with tiny trigger dead zone)
  const rt = applyDeadzone(btnVal(buttons[7]), 0.06);
  const lt = applyDeadzone(btnVal(buttons[6]), 0.06);
  const throttle = clamp(rt - lt, -1, 1);

  const handbrake = btnPressed(buttons[0]) || btnPressed(buttons[2]); // A/Cross or X/Square
  const nitro = btnPressed(buttons[1]) || btnPressed(buttons[5]); // B/Circle or RB/R1
  const lookBack = btnPressed(buttons[4]); // LB/L1

  const camera = btnPressed(buttons[3]); // Y/Triangle
  const pause = btnPressed(buttons[9]); // Start/Options
  const reset = btnPressed(buttons[8]); // Select/View
  const headlights = btnPressed(buttons[12]); // D-pad Up
  const map = btnPressed(buttons[13]); // D-pad Down

  const active =
    Math.abs(steer) > 0.02 ||
    Math.abs(throttle) > 0.02 ||
    handbrake ||
    nitro ||
    lookBack ||
    camera ||
    pause ||
    reset ||
    headlights ||
    map;

  return {
    connected: true,
    active,
    throttle,
    steer,
    handbrake,
    nitro,
    lookBack,
    buttons: { camera, pause, reset, headlights, map },
  };
}

export function combineInputs(kb, touch, pad) {
  const pickAxis = (a, b, c) => {
    let best = a;
    if (Math.abs(b) > Math.abs(best)) best = b;
    if (Math.abs(c) > Math.abs(best)) best = c;
    return clamp(best, -1, 1);
  };

  return {
    throttle: pickAxis(kb.throttle || 0, touch.throttle || 0, pad.throttle || 0),
    steer: pickAxis(kb.steer || 0, touch.steer || 0, pad.steer || 0),
    handbrake: Boolean(kb.handbrake || touch.handbrake || pad.handbrake),
    nitro: Boolean(kb.nitro || touch.nitro || pad.nitro),
    lookBack: Boolean(kb.lookBack || touch.lookBack || pad.lookBack),
  };
}

export class InputController {
  constructor(handlers = {}, options = {}) {
    this.keys = new Set();
    this.handlers = handlers;
    this.deadzone = options.deadzone ?? 0.14;
    this.touch = {
      left: false,
      right: false,
      accel: false,
      brake: false,
      handbrake: false,
      nitro: false,
      lookBack: false,
      steerAnalog: 0,
    };
    this.gamepadConnected = false;
    this.gamepadId = '';
    this.activeMethod = 'keyboard';
    this._prevPadButtons = { camera: false, pause: false, reset: false, headlights: false, map: false };

    this._onKeyDown = (event) => {
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) {
        return;
      }
      const code = event.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'F3', 'Tab'].includes(code)) {
        event.preventDefault();
      }
      if (!event.repeat) {
        if (code === 'KeyC') this.handlers.onCameraToggle?.();
        if (code === 'Digit1') this.handlers.onCameraSelect?.(0);
        if (code === 'Digit2') this.handlers.onCameraSelect?.(1);
        if (code === 'Digit3') this.handlers.onCameraSelect?.(2);
        if (code === 'KeyR') this.handlers.onReset?.();
        if (code === 'KeyT') this.handlers.onTractionToggle?.();
        if (code === 'KeyL') this.handlers.onHeadlightsToggle?.();
        if (code === 'Tab') this.handlers.onMapToggle?.();
        if (code === 'Escape' || code === 'KeyP') this.handlers.onPauseToggle?.();
        if (code === 'F3') this.handlers.onFpsToggle?.();
        if (code === 'KeyM') this.handlers.onMuteToggle?.();
      }
      this.keys.add(code);
      this._setActiveMethod('keyboard');
    };

    this._onKeyUp = (event) => {
      this.keys.delete(event.code);
    };

    this._onBlur = () => {
      this.keys.clear();
      this.clearTouch();
    };

    this._onGamepadConnected = (event) => {
      const pad = event?.gamepad;
      this.gamepadConnected = true;
      this.gamepadId = pad?.id || 'Controller';
      this.handlers.onGamepadChange?.({ connected: true, id: this.gamepadId });
    };

    this._onGamepadDisconnected = (event) => {
      const pad = event?.gamepad;
      this._syncGamepadConnection();
      if (!this.gamepadConnected) {
        this.handlers.onGamepadChange?.({ connected: false, id: pad?.id || '' });
        this._prevPadButtons = { camera: false, pause: false, reset: false, headlights: false, map: false };
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', this._onBlur);
      window.addEventListener('gamepadconnected', this._onGamepadConnected);
      window.addEventListener('gamepaddisconnected', this._onGamepadDisconnected);
      this._syncGamepadConnection();
    }
  }

  _setActiveMethod(method) {
    if (this.activeMethod !== method) {
      this.activeMethod = method;
      this.handlers.onInputMethodChange?.(method);
    }
  }

  _getActiveGamepad() {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    try {
      const list = navigator.getGamepads();
      if (!list) return null;
      for (let i = 0; i < list.length; i += 1) {
        const gp = list[i];
        if (gp && gp.connected) return gp;
      }
      return null;
    } catch {
      return null;
    }
  }

  _syncGamepadConnection() {
    const gp = this._getActiveGamepad();
    const wasConnected = this.gamepadConnected;
    this.gamepadConnected = Boolean(gp);
    this.gamepadId = gp?.id || '';
    if (this.gamepadConnected !== wasConnected) {
      this.handlers.onGamepadChange?.({ connected: this.gamepadConnected, id: this.gamepadId });
    }
    return gp;
  }

  setTouchControl(name, value) {
    if (!(name in this.touch)) return;
    if (name === 'steerAnalog') {
      this.touch.steerAnalog = clamp(Number(value) || 0, -1, 1);
      if (Math.abs(this.touch.steerAnalog) > 0.05) this._setActiveMethod('touch');
    } else {
      this.touch[name] = Boolean(value);
      if (value) this._setActiveMethod('touch');
    }
  }

  clearTouch() {
    this.touch.left = false;
    this.touch.right = false;
    this.touch.accel = false;
    this.touch.brake = false;
    this.touch.handbrake = false;
    this.touch.nitro = false;
    this.touch.lookBack = false;
    this.touch.steerAnalog = 0;
  }

  pollGamepad() {
    const gp = this._syncGamepadConnection();
    const state = readGamepadState(gp, { deadzone: this.deadzone });
    if (state.connected) {
      const prev = this._prevPadButtons;
      if (state.buttons.camera && !prev.camera) this.handlers.onCameraToggle?.();
      if (state.buttons.pause && !prev.pause) this.handlers.onPauseToggle?.();
      if (state.buttons.reset && !prev.reset) this.handlers.onReset?.();
      if (state.buttons.headlights && !prev.headlights) this.handlers.onHeadlightsToggle?.();
      if (state.buttons.map && !prev.map) this.handlers.onMapToggle?.();
      this._prevPadButtons = state.buttons;
      if (state.active) this._setActiveMethod('gamepad');
    }
    return state;
  }

  getState() {
    const accel = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const brakeReverse = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const kb = {
      throttle: (accel ? 1 : 0) - (brakeReverse ? 1 : 0),
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      handbrake: this.keys.has('Space'),
      nitro: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      lookBack: this.keys.has('KeyB'),
    };

    const tSteerBtn = (this.touch.left ? 1 : 0) - (this.touch.right ? 1 : 0);
    const touch = {
      throttle: (this.touch.accel ? 1 : 0) - (this.touch.brake ? 1 : 0),
      steer: Math.abs(this.touch.steerAnalog) >= Math.abs(tSteerBtn) ? this.touch.steerAnalog : tSteerBtn,
      handbrake: this.touch.handbrake,
      nitro: this.touch.nitro,
      lookBack: this.touch.lookBack,
    };

    const pad = this.pollGamepad();
    return combineInputs(kb, touch, pad);
  }

  clearKeys() {
    this.keys.clear();
    this.clearTouch();
  }

  destroy() {
    if (typeof window === 'undefined') return;
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('gamepadconnected', this._onGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this._onGamepadDisconnected);
  }
}
