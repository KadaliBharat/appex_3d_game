import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyGpuRenderer, QUALITY_PRESETS, resolveFeatureFlags } from '../src/core/engine.js';

test('GPU classification distinguishes RTX, Radeon RX, Intel Arc, Iris Xe, UHD, and software', () => {
  const rtx = classifyGpuRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)', { maxTextureSize: 16384 });
  assert.equal(rtx.gpuClass, 'dedicated_ultra');
  assert.equal(rtx.hardwareAccelerated, true);

  const rx = classifyGpuRenderer('ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', { maxTextureSize: 16384 });
  assert.equal(rx.gpuClass, 'dedicated_ultra');
  assert.equal(rx.hardwareAccelerated, true);

  const arc = classifyGpuRenderer('ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', { maxTextureSize: 16384 });
  assert.equal(arc.gpuClass, 'dedicated_ultra');
  assert.equal(arc.hardwareAccelerated, true);

  const iris = classifyGpuRenderer('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A0) Direct3D11 vs_5_0 ps_5_0, D3D11)', { maxTextureSize: 16384 });
  assert.equal(iris.gpuClass, 'integrated_capable');

  const uhd = classifyGpuRenderer('ANGLE (Intel, Intel(R) UHD Graphics (0x0000468B) Direct3D11 vs_5_0 ps_5_0, D3D11)', { maxTextureSize: 16384 });
  assert.equal(uhd.gpuClass, 'integrated_entry');
  assert.equal(uhd.hardwareAccelerated, true);

  const sw = classifyGpuRenderer('Google SwiftShader', { maxTextureSize: 8192 });
  assert.equal(sw.gpuClass, 'integrated_entry');
  assert.equal(sw.hardwareAccelerated, false);
});

test('Ultra and dedicated_ultra AUTO unlock max quality without restricting integrated GPUs', () => {
  assert.equal(QUALITY_PRESETS.ultra.maxDpr, 2.0);
  assert.equal(QUALITY_PRESETS.ultra.shadowSize, 2048);
  assert.equal(QUALITY_PRESETS.ultra.cascades, 3);

  const autoUltra = resolveFeatureFlags('auto', 'dedicated_ultra', 0);
  assert.equal(autoUltra.csmCascades, 3);
  assert.equal(autoUltra.dynamicReflections, true);
  assert.equal(autoUltra.reflectionSize, 512);
  assert.equal(autoUltra.pomSteps, 14);
  assert.equal(autoUltra.anisotropy, 16);

  const autoUhd = resolveFeatureFlags('auto', 'integrated_entry', 0);
  assert.equal(autoUhd.csmCascades, 0);
  assert.equal(autoUhd.dynamicReflections, false);
  assert.equal(autoUhd.pomSteps, 0);

  const highDed = resolveFeatureFlags('high', 'dedicated', 0);
  assert.equal(highDed.csmCascades, 2);
  assert.equal(highDed.reflectionSize, 256);

  const highUhd = resolveFeatureFlags('high', 'integrated_entry', 0);
  assert.equal(highUhd.csmCascades, 0);
  assert.equal(highUhd.dynamicReflections, true);
  assert.equal(highUhd.reflectionSize, 128);
});
