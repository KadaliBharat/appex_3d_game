/**
 * Accurate spline-derived 2D track navigation renderer shared by the HUD Minimap,
 * Expandable Full Track Map overlay, and Main Menu Overhead Circuit Preview.
 */

export function computeTrackMapBounds(samples) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of samples) {
    if (s.point.x < minX) minX = s.point.x;
    if (s.point.x > maxX) maxX = s.point.x;
    if (s.point.z < minZ) minZ = s.point.z;
    if (s.point.z > maxZ) maxZ = s.point.z;
  }
  return { minX, maxX, minZ, maxZ };
}

export function projectWorldToMap(x, z, bounds, width, height, pad = 22, out = null) {
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanZ);
  const offsetX = (width - spanX * scale) * 0.5;
  const offsetY = (height - spanZ * scale) * 0.5;
  if (out) {
    out.x = offsetX + (x - bounds.minX) * scale;
    out.y = offsetY + (z - bounds.minZ) * scale;
    out.scale = scale;
    return out;
  }
  return {
    x: offsetX + (x - bounds.minX) * scale,
    y: offsetY + (z - bounds.minZ) * scale,
    scale,
  };
}

const _tmpMapPt = { x: 0, y: 0, scale: 1 };

function hexNumToCss(hex) {
  const n = Number(hex) || 0xe11d48;
  return `#${n.toString(16).padStart(6, '0')}`;
}

const _baseLayerCache = new Map();

function getCachedCircuitBaseCanvas(circuit, bounds, w, h, pad, expanded, showSectors = false) {
  if (typeof document === 'undefined') return null;
  const key = `${circuit.trackId || 'track'}|${w}x${h}|${expanded ? 1 : 0}|${showSectors ? 1 : 0}`;
  const cached = _baseLayerCache.get(key);
  if (cached) return cached;
  const offscreen = document.createElement('canvas');
  offscreen.width = w;
  offscreen.height = h;
  const offCtx = offscreen.getContext('2d');
  if (!offCtx) return null;
  drawCircuitBase(offCtx, circuit, bounds, w, h, pad, { expanded, showSectors });
  if (_baseLayerCache.size >= 12) {
    const oldestKey = _baseLayerCache.keys().next().value;
    _baseLayerCache.delete(oldestKey);
  }
  _baseLayerCache.set(key, offscreen);
  return offscreen;
}

const SECTOR_COLORS = ['#38bdf8', '#f59e0b', '#22c55e'];

function drawCircuitBase(ctx, circuit, bounds, w, h, pad, { expanded = false, preview = false, showSectors = false } = {}) {
  const samples = circuit.samples;

  // Optional Pit Entry / Pit Lane / Pit Exit detour line beside main straight
  if (circuit.pitSamples?.length) {
    ctx.beginPath();
    circuit.pitSamples.forEach((ps, i) => {
      const pt = projectWorldToMap(ps.point.x, ps.point.z, bounds, w, h, pad);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = expanded ? 5 : 2.8;
    ctx.stroke();
  }

  // Outer kerb casing & primary racing tarmac ribbon
  ctx.beginPath();
  samples.forEach((s, i) => {
    const pt = projectWorldToMap(s.point.x, s.point.z, bounds, w, h, pad);
    if (i === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  });
  ctx.closePath();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.lineWidth = expanded ? 18 : preview ? 8.5 : 11;
  ctx.lineJoin = 'round';
  ctx.stroke();

  if (showSectors && samples.length >= 6) {
    const finishIdx = circuit.finishSampleIdx || 0;
    const total = samples.length;
    const sectorLen = Math.floor(total / 3);
    ctx.lineCap = 'round';
    for (let sec = 0; sec < 3; sec += 1) {
      const startOff = sec * sectorLen;
      const endOff = sec === 2 ? total : (sec + 1) * sectorLen;
      ctx.beginPath();
      for (let off = startOff; off <= endOff; off += 1) {
        const s = samples[(finishIdx + off) % total];
        const pt = projectWorldToMap(s.point.x, s.point.z, bounds, w, h, pad);
        if (off === startOff) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.strokeStyle = SECTOR_COLORS[sec];
      ctx.lineWidth = expanded ? 10 : 6.5;
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  } else {
    ctx.strokeStyle = preview ? 'rgba(226, 232, 240, 0.82)' : 'rgba(203, 213, 225, 0.68)';
    ctx.lineWidth = expanded ? 11.5 : preview ? 5 : 6.8;
    ctx.stroke();
  }

  // Track flow direction chevrons evenly around circuit
  const arrowCount = 6;
  for (let k = 0; k < arrowCount; k += 1) {
    const idx = Math.floor(((k + 0.5) / arrowCount) * samples.length) % samples.length;
    const s = samples[idx];
    const p = projectWorldToMap(s.point.x, s.point.z, bounds, w, h, pad);
    const ang = Math.atan2(s.flatTangent.z, s.flatTangent.x);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(ang);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.beginPath();
    const sz = expanded ? 7 : preview ? 4 : 4.5;
    ctx.moveTo(sz, 0);
    ctx.lineTo(-sz * 0.7, -sz * 0.65);
    ctx.lineTo(-sz * 0.3, 0);
    ctx.lineTo(-sz * 0.7, sz * 0.65);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Start / Finish perpendicular checkered bar
  const fs = samples[circuit.finishSampleIdx];
  const fPt = projectWorldToMap(fs.point.x, fs.point.z, bounds, w, h, pad);
  const fAng = Math.atan2(fs.right.z, fs.right.x);
  ctx.save();
  ctx.translate(fPt.x, fPt.y);
  ctx.rotate(fAng);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(expanded ? -10 : -7, -2.5, expanded ? 20 : 14, 5);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(expanded ? -5 : -3.5, -2.5, expanded ? 5 : 3.5, 2.5);
  ctx.fillRect(0, 0, expanded ? 5 : 3.5, 2.5);
  ctx.restore();
}

/**
 * Renders an overhead wireframe circuit preview diagram in the Main Menu dock.
 */
export function renderCircuitPreview(canvas, circuit) {
  if (!canvas || !circuit?.samples?.length) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const pad = 16;
  const bounds = computeTrackMapBounds(circuit.samples);

  ctx.clearRect(0, 0, w, h);
  drawCircuitBase(ctx, circuit, bounds, w, h, pad, { preview: true });

  // Draw ordered sector dots
  for (const cp of circuit.checkpoints || []) {
    if (cp.index === 0) continue;
    const cPt = projectWorldToMap(cp.point.x, cp.point.z, bounds, w, h, pad, _tmpMapPt);
    ctx.beginPath();
    ctx.arc(cPt.x, cPt.y, 2.8, 0, Math.PI * 2);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
  }
}

function drawClampedLabel(ctx, text, px, py, w, h, offsetX = 10, offsetY = 4) {
  const tw = ctx.measureText(text).width;
  const tx = px + offsetX + tw > w - 12 ? Math.max(10, px - offsetX - tw) : Math.max(10, px + offsetX);
  const ty = Math.max(18, Math.min(h - 10, py + offsetY));
  ctx.fillText(text, tx, ty);
}

export function renderTrackMap(canvas, circuit, snapshot, bounds, { expanded = false, showSectors = false, compactLabels = false } = {}) {
  if (!canvas || !circuit || !snapshot) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const samples = circuit.samples;
  const w = canvas.width;
  const h = canvas.height;
  const pad = expanded ? Math.min(48, Math.round(Math.min(w, h) * 0.14)) : Math.min(22, Math.round(Math.min(w, h) * 0.12));

  ctx.clearRect(0, 0, w, h);
  const baseCanvas = getCachedCircuitBaseCanvas(circuit, bounds, w, h, pad, expanded, showSectors);
  if (baseCanvas) {
    ctx.drawImage(baseCanvas, 0, 0);
  } else {
    drawCircuitBase(ctx, circuit, bounds, w, h, pad, { expanded, showSectors });
  }

  // Render all checkpoints (1..5), highlighting next active gate prominently
  const cps = circuit.checkpoints || [];
  const activeIdx = snapshot.nextCheckpointIdx % Math.max(1, cps.length);
  for (const cp of cps) {
    if (cp.index === 0) continue;
    const cPt = projectWorldToMap(cp.point.x, cp.point.z, bounds, w, h, pad, _tmpMapPt);
    const cAng = Math.atan2(cp.right.z, cp.right.x);
    const isNext = cp.index === activeIdx;

    ctx.save();
    ctx.translate(cPt.x, cPt.y);
    ctx.rotate(cAng);
    ctx.fillStyle = isNext ? '#f59e0b' : 'rgba(148, 163, 184, 0.55)';
    ctx.fillRect(expanded ? -9 : -6, isNext ? -2.5 : -1.5, expanded ? 18 : 12, isNext ? 5 : 3);
    ctx.restore();

    if (isNext) {
      ctx.beginPath();
      ctx.arc(cPt.x, cPt.y, expanded ? 12 : 7, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (expanded && !compactLabels) {
        ctx.fillStyle = '#fde68a';
        ctx.font = '700 11px Inter, sans-serif';
        drawClampedLabel(ctx, `NEXT CP ${cp.index}`, cPt.x, cPt.y, w, h, 14, 4);
      }
    }
  }

  // Circuit-accurate corner names read from circuit.preset.cornerNames
  if (expanded && !compactLabels && circuit.preset?.cornerNames) {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.88)';
    ctx.font = '700 11px Inter, sans-serif';
    for (const [tFrac, label] of circuit.preset.cornerNames) {
      const s = samples[Math.floor(tFrac * samples.length) % samples.length];
      const pt = projectWorldToMap(s.point.x, s.point.z, bounds, w, h, pad);
      drawClampedLabel(ctx, label, pt.x, pt.y, w, h, 10, -9);
    }
  }

  // Draw AI racers first, then Player on top with heading chevron
  const racers = snapshot.standings || [];
  for (const r of racers) {
    if (r.isPlayer || !r.vehicle?.chassisBody) continue;
    const pos = r.vehicle.chassisBody.translation();
    const pt = projectWorldToMap(pos.x, pos.z, bounds, w, h, pad, _tmpMapPt);
    const col = hexNumToCss(r.paintHex);

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, expanded ? 7 : 5, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    if (expanded && !compactLabels) {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 11px Inter, sans-serif';
      drawClampedLabel(ctx, `P${r.rank} ${r.name}`, pt.x, pt.y, w, h, 10, 4);
    }
  }

  const player = snapshot.playerRacer;
  if (player?.vehicle?.chassisBody) {
    const pos = player.vehicle.chassisBody.translation();
    const q = player.vehicle.chassisBody.rotation();
    const fwdX = 2 * (q.x * q.z + q.w * q.y);
    const fwdZ = 1 - 2 * (q.x * q.x + q.y * q.y);
    const pt = projectWorldToMap(pos.x, pos.z, bounds, w, h, pad, _tmpMapPt);
    const headingAng = Math.atan2(fwdZ, fwdX);
    const col = hexNumToCss(player.paintHex);

    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.rotate(headingAng);
    const sz = expanded ? 12 : 8.5;
    ctx.beginPath();
    ctx.moveTo(sz, 0);
    ctx.lineTo(-sz * 0.75, -sz * 0.7);
    ctx.lineTo(-sz * 0.35, 0);
    ctx.lineTo(-sz * 0.75, sz * 0.7);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();

    if (expanded && (!compactLabels || showSectors)) {
      ctx.fillStyle = '#ffffff';
      ctx.font = compactLabels ? '800 13px Inter, sans-serif' : '800 12px Inter, sans-serif';
      drawClampedLabel(ctx, `P${player.rank} YOU`, pt.x, pt.y, w, h, 14, -10);
    }
  }
}
