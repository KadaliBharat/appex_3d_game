import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDeadzone, combineInputs, InputController, readGamepadState } from '../src/core/input.js';
import { classifyGpuRenderer, detectDeviceClass } from '../src/core/engine.js';

test('applyDeadzone suppresses stick drift and rescales smoothly', () => {
  assert.equal(applyDeadzone(0.05, 0.14), 0);
  assert.equal(applyDeadzone(-0.14, 0.14), 0);
  assert.ok(applyDeadzone(0.57, 0.14) > 0.49 && applyDeadzone(0.57, 0.14) < 0.51);
  assert.equal(applyDeadzone(-1.0, 0.14), -1);
  assert.equal(applyDeadzone(1.2, 0.14), 1);
});

test('readGamepadState maps analog steering, RT/LT triggers, buttons, and disconnects', () => {
  const off = readGamepadState(null);
  assert.equal(off.connected, false);
  assert.equal(off.throttle, 0);
  assert.equal(off.steer, 0);

  const mockPad = {
    connected: true,
    axes: [-0.6, 0], // left stick pushed left -> +steer
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
  };
  mockPad.buttons[7] = { pressed: true, value: 0.8 }; // RT
  mockPad.buttons[6] = { pressed: false, value: 0.02 }; // LT tiny drift inside deadzone
  mockPad.buttons[0] = { pressed: true, value: 1 }; // A handbrake
  mockPad.buttons[5] = { pressed: true, value: 1 }; // RB nitro
  mockPad.buttons[3] = { pressed: true, value: 1 }; // Y camera
  mockPad.buttons[4] = { pressed: true, value: 1 }; // LB look back
  mockPad.buttons[9] = { pressed: true, value: 1 }; // Start pause

  const st = readGamepadState(mockPad, { deadzone: 0.14 });
  assert.equal(st.connected, true);
  assert.equal(st.active, true);
  assert.ok(st.steer > 0.5);
  assert.ok(st.throttle > 0.7);
  assert.equal(st.handbrake, true);
  assert.equal(st.nitro, true);
  assert.equal(st.lookBack, true);
  assert.equal(st.buttons.camera, true);
  assert.equal(st.buttons.pause, true);

  // D-pad left/right fallback when stick is centered
  mockPad.axes[0] = 0.03; // inside dead zone
  mockPad.buttons[15] = { pressed: true, value: 1 }; // right
  const dpadSt = readGamepadState(mockPad, { deadzone: 0.14 });
  assert.equal(dpadSt.steer, -1);
});

test('combineInputs merges keyboard, touch, and gamepad without fighting', () => {
  const merged = combineInputs(
    { throttle: 0, steer: 0, handbrake: false, nitro: false, lookBack: false },
    { throttle: 1, steer: 0, handbrake: false, nitro: true, lookBack: false },
    { throttle: 0.4, steer: -0.65, handbrake: true, nitro: false, lookBack: true }
  );
  assert.equal(merged.throttle, 1);
  assert.equal(merged.steer, -0.65);
  assert.equal(merged.handbrake, true);
  assert.equal(merged.nitro, true);
  assert.equal(merged.lookBack, true);
});

test('detectDeviceClass and mobile GPU classification preserve desktop Ultra', () => {
  assert.equal(
    detectDeviceClass({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile', maxTouchPoints: 5, screenWidth: 390, screenHeight: 844, coarsePointer: true }),
    'mobile_phone'
  );
  assert.equal(
    detectDeviceClass({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', maxTouchPoints: 5, screenWidth: 1024, screenHeight: 768, coarsePointer: true }),
    'mobile_tablet'
  );
  assert.equal(
    detectDeviceClass({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159.0.0.0', maxTouchPoints: 10, screenWidth: 1920, screenHeight: 1080, coarsePointer: false }),
    'desktop'
  );

  assert.equal(classifyGpuRenderer('Adreno (TM) 740', { maxTextureSize: 8192 }).gpuClass, 'integrated_capable');
  assert.equal(classifyGpuRenderer('Mali-G78', { maxTextureSize: 8192 }).gpuClass, 'integrated_entry');
  assert.equal(classifyGpuRenderer('NVIDIA GeForce RTX 4080', { maxTextureSize: 16384 }).gpuClass, 'dedicated_ultra');
});

test('InputController keeps simultaneous GAS + NITRO touch states independent', () => {
  const input = new InputController();
  input.setTouchControl('accel', true);
  input.setTouchControl('nitro', true);
  let st = input.getState();
  assert.equal(st.throttle, 1);
  assert.equal(st.nitro, true);

  // Release GAS only -> NITRO remains active
  input.setTouchControl('accel', false);
  st = input.getState();
  assert.equal(st.throttle, 0);
  assert.equal(st.nitro, true);

  // Re-engage GAS, release NITRO only -> GAS remains active
  input.setTouchControl('accel', true);
  input.setTouchControl('nitro', false);
  st = input.getState();
  assert.equal(st.throttle, 1);
  assert.equal(st.nitro, false);

  // Steering + GAS + NITRO all simultaneously
  input.setTouchControl('left', true);
  input.setTouchControl('nitro', true);
  st = input.getState();
  assert.equal(st.throttle, 1);
  assert.equal(st.steer, 1);
  assert.equal(st.nitro, true);

  // clearTouch() clears all touch buttons safely (blur / visibilitychange / portrait pause)
  input.clearTouch();
  st = input.getState();
  assert.equal(st.throttle, 0);
  assert.equal(st.steer, 0);
  assert.equal(st.nitro, false);
});
