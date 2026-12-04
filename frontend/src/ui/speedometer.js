export const MAX_SPEEDO_KMH = 320;
const START_ANGLE = (135 * Math.PI) / 180; // bottom-left ~225 deg math space
const SWEEP_ANGLE = (270 * Math.PI) / 180; // 270 deg clockwise sweep to bottom-right

/**
 * Computes normalized analog speedometer & tachometer needle angles and labels.
 * Pure helper exported for unit testing and canvas rendering.
 */
export function computeAnalogDialState({
  speedMs = 0,
  rpm = 1000,
  redlineRpm = 8500,
  gear = 1,
} = {}) {
  const safeSpeedMs = Number.isFinite(speedMs) ? Math.max(0, speedMs) : 0;
  const kmhExact = safeSpeedMs * 3.6;
  const kmhClamped = Math.min(MAX_SPEEDO_KMH, kmhExact);
  const speedFraction = kmhClamped / MAX_SPEEDO_KMH;
  const needleAngleRad = START_ANGLE + speedFraction * SWEEP_ANGLE;

  const safeRedline = Math.max(4000, Number(redlineRpm) || 8500);
  const safeRpm = Number.isFinite(rpm) ? Math.max(0, Math.min(safeRedline * 1.05, rpm)) : 950;
  const rpmFraction = Math.max(0, Math.min(1, safeRpm / safeRedline));

  let gearLabel = '1';
  if (typeof gear === 'string') {
    gearLabel = gear;
  } else if (gear < 0) {
    gearLabel = 'R';
  } else if (gear === 0) {
    gearLabel = 'N';
  } else {
    gearLabel = String(gear);
  }

  return {
    kmh: Math.round(kmhExact),
    kmhClamped,
    speedFraction,
    needleAngleRad,
    rpmFraction,
    rpmThousands: (safeRpm / 1000).toFixed(1),
    gearLabel,
    nearRedline: rpmFraction >= 0.86,
  };
}

const _bgCache = new Map();

function getStaticCrystalDialCanvas(w, h) {
  const key = `${w}x${h}`;
  const cached = _bgCache.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') return null;

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const octx = off.getContext('2d');
  if (!octx) return null;

  const cx = w * 0.5;
  const cy = h * 0.5;
  const radius = Math.min(w, h) * 0.455;

  // Translucent frosted crystal lens + subtle dark center contrast so digits pop cleanly without GPU backdrop blur
  const lensGrad = octx.createRadialGradient(
    cx - radius * 0.22,
    cy - radius * 0.28,
    radius * 0.05,
    cx,
    cy,
    radius
  );
  lensGrad.addColorStop(0, 'rgba(18, 32, 54, 0.46)');
  lensGrad.addColorStop(0.58, 'rgba(12, 22, 40, 0.36)');
  lensGrad.addColorStop(0.86, 'rgba(18, 30, 50, 0.28)');
  lensGrad.addColorStop(1, 'rgba(224, 247, 255, 0.22)');

  octx.save();
  octx.beginPath();
  octx.arc(cx, cy, radius, 0, Math.PI * 2);
  octx.fillStyle = lensGrad;
  octx.fill();
  octx.clip();

  const sheenGrad = octx.createLinearGradient(
    cx - radius,
    cy - radius,
    cx + radius * 0.35,
    cy + radius * 0.25
  );
  sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
  sheenGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.06)');
  sheenGrad.addColorStop(0.66, 'rgba(255, 255, 255, 0.0)');
  octx.fillStyle = sheenGrad;
  octx.beginPath();
  octx.ellipse(
    cx - radius * 0.18,
    cy - radius * 0.4,
    radius * 0.9,
    radius * 0.48,
    -0.42,
    0,
    Math.PI * 2
  );
  octx.fill();
  octx.restore();

  octx.beginPath();
  octx.arc(cx, cy, radius, START_ANGLE - 0.12, START_ANGLE + SWEEP_ANGLE + 0.12);
  octx.lineWidth = 1.6;
  octx.strokeStyle = 'rgba(240, 249, 255, 0.48)';
  octx.stroke();

  const rpmRadius = radius * 0.91;
  octx.beginPath();
  octx.arc(cx, cy, rpmRadius, START_ANGLE, START_ANGLE + SWEEP_ANGLE);
  octx.lineWidth = 4.5;
  octx.lineCap = 'round';
  octx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  octx.stroke();

  const tickOuter = radius * 0.83;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  octx.font = `700 ${Math.max(10, Math.round(radius * 0.115))}px "Barlow Condensed", sans-serif`;

  for (let spd = 0; spd <= MAX_SPEEDO_KMH; spd += 10) {
    const frac = spd / MAX_SPEEDO_KMH;
    const ang = START_ANGLE + frac * SWEEP_ANGLE;
    const isMajor = spd % 40 === 0;
    const isMid = spd % 20 === 0;
    const len = isMajor ? radius * 0.12 : isMid ? radius * 0.075 : radius * 0.042;
    const isDanger = spd >= 260;

    const x1 = cx + Math.cos(ang) * tickOuter;
    const y1 = cy + Math.sin(ang) * tickOuter;
    const x2 = cx + Math.cos(ang) * (tickOuter - len);
    const y2 = cy + Math.sin(ang) * (tickOuter - len);

    octx.beginPath();
    octx.moveTo(x1, y1);
    octx.lineTo(x2, y2);
    octx.lineWidth = isMajor ? 2.1 : 1.1;
    octx.strokeStyle = isDanger
      ? 'rgba(251, 113, 133, 0.90)'
      : isMajor
        ? 'rgba(255, 255, 255, 0.88)'
        : 'rgba(255, 255, 255, 0.38)';
    octx.stroke();

    if (isMajor) {
      const lx = cx + Math.cos(ang) * (tickOuter - radius * 0.215);
      const ly = cy + Math.sin(ang) * (tickOuter - radius * 0.215);
      octx.fillStyle = 'rgba(2, 8, 20, 0.72)';
      octx.fillText(String(spd), lx, ly + 1.2);
      octx.fillStyle = isDanger ? 'rgba(254, 205, 211, 0.95)' : 'rgba(248, 250, 252, 0.92)';
      octx.fillText(String(spd), lx, ly);
    }
  }

  _bgCache.set(key, off);
  return off;
}

/**
 * Draws the cached transparent etched-crystal dial + zero-blur active RPM sweep, needle, gear & readout.
 */
export function renderAnalogSpeedometer(canvas, telemetry) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const radius = Math.min(w, h) * 0.455;
  const rpmRadius = radius * 0.91;

  const state = computeAnalogDialState(telemetry);

  ctx.clearRect(0, 0, w, h);

  const staticBg = getStaticCrystalDialCanvas(w, h);
  if (staticBg) {
    ctx.drawImage(staticBg, 0, 0);
  }

  // Active RPM glow arc using fast layered stroke (zero CPU shadowBlur)
  if (state.rpmFraction > 0.01) {
    const rpmEnd = START_ANGLE + state.rpmFraction * SWEEP_ANGLE;
    const glowCol =
      state.rpmFraction > 0.88
        ? 'rgba(251, 113, 133, 0.26)'
        : state.rpmFraction > 0.68
          ? 'rgba(251, 191, 36, 0.24)'
          : 'rgba(125, 211, 252, 0.24)';
    const coreCol =
      state.rpmFraction > 0.88
        ? 'rgba(251, 113, 133, 0.96)'
        : state.rpmFraction > 0.68
          ? 'rgba(251, 191, 36, 0.94)'
          : 'rgba(224, 242, 254, 0.92)';

    ctx.beginPath();
    ctx.arc(cx, cy, rpmRadius, START_ANGLE, rpmEnd);
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.strokeStyle = glowCol;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, rpmRadius, START_ANGLE, rpmEnd);
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = coreCol;
    ctx.stroke();
  }

  // Luminous crisp needle without Gaussian blur overhead
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.needleAngleRad);
  ctx.beginPath();
  ctx.moveTo(radius * 0.14, -3.4);
  ctx.lineTo(radius * 0.80, -1.5);
  ctx.lineTo(radius * 0.80, 1.5);
  ctx.lineTo(radius * 0.14, 3.4);
  ctx.closePath();
  ctx.fillStyle = state.nearRedline ? 'rgba(251, 113, 133, 0.35)' : 'rgba(186, 230, 253, 0.35)';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(radius * 0.14, -2.0);
  ctx.lineTo(radius * 0.80, -0.65);
  ctx.lineTo(radius * 0.80, 0.65);
  ctx.lineTo(radius * 0.14, 2.0);
  ctx.closePath();
  ctx.fillStyle = state.nearRedline ? '#fda4af' : 'rgba(255, 255, 255, 0.96)';
  ctx.fill();
  ctx.restore();

  // Frosted gear ring & crisp bold italicized digital speed readout
  const gearY = cy - radius * 0.11;
  const gearR = radius * 0.155;
  ctx.beginPath();
  ctx.arc(cx, gearY, gearR, 0, Math.PI * 2);
  ctx.fillStyle = state.nearRedline ? 'rgba(225, 29, 72, 0.48)' : 'rgba(15, 23, 42, 0.34)';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = state.nearRedline ? 'rgba(254, 205, 211, 0.9)' : 'rgba(255, 255, 255, 0.45)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `italic 800 ${Math.round(radius * 0.19)}px "Barlow Condensed", sans-serif`;
  ctx.fillStyle = 'rgba(2, 8, 20, 0.72)';
  ctx.fillText(state.gearLabel, cx - 1, gearY + 2.2);
  ctx.fillStyle = state.nearRedline ? '#ffe4e6' : 'rgba(255, 255, 255, 0.96)';
  ctx.fillText(state.gearLabel, cx - 1, gearY + 1);

  const kmhStr = String(state.kmh);
  ctx.font = `italic 900 ${Math.round(radius * 0.46)}px "Barlow Condensed", sans-serif`;
  ctx.fillStyle = 'rgba(2, 8, 22, 0.78)';
  ctx.fillText(kmhStr, cx - 2, cy + radius * 0.41 + 2.0);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.fillText(kmhStr, cx - 2, cy + radius * 0.41);

  ctx.font = `italic 700 ${Math.round(radius * 0.105)}px "Inter", sans-serif`;
  ctx.fillStyle = 'rgba(2, 8, 22, 0.72)';
  ctx.fillText('KM/H', cx, cy + radius * 0.70 + 1.2);
  ctx.fillStyle = 'rgba(224, 242, 254, 0.88)';
  ctx.fillText('KM/H', cx, cy + radius * 0.70);
}
