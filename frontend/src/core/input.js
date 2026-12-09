/**
 * Keyboard input controller:
 * WASD / Arrows steer & throttle/brake, Space handbrake, Shift nitro,
 * C / 1-3 camera modes, R reset car to track, Esc/P pause, F3 FPS counter, M mute.
 */
export class InputController {
  constructor(handlers = {}) {
    this.keys = new Set();
    this.handlers = handlers;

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
    };

    this._onKeyUp = (event) => {
      this.keys.delete(event.code);
    };

    this._onBlur = () => {
      this.keys.clear();
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  getState() {
    const accel = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const brakeReverse = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const handbrake = this.keys.has('Space');
    const nitro = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const lookBack = this.keys.has('KeyB');

    return {
      throttle: (accel ? 1 : 0) - (brakeReverse ? 1 : 0),
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      handbrake,
      nitro,
      lookBack,
    };
  }

  clearKeys() {
    this.keys.clear();
  }

  destroy() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
  }
}
