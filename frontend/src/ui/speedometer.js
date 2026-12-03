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

/**
 * Draws a transparent etched-crystal analog speedometer (no heavy opaque box) + luminous sweep onto 2D canvas.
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

  const state = computeAnalogDialState(telemetry);

  ctx.clearRect(0, 0, w, h);

  // Subtle translucent frosted crystal lens wash — lets tarmac & car pass directly through
  const lensGrad = ctx.createRadialGradient(
    cx - radius * 0.25,
    cy - radius * 0.3,
    radius * 0.05,
    cx,
    cy,
    radius
  );
  lensGrad.addColorStop(0, 'rgba(224, 242, 254, 0.09)');
  lensGrad.addColorStop(0.55, 'rgba(148, 197, 255, 0.05)');
  lensGrad.addColorStop(0.86, 'rgba(15, 23, 42, 0.14)');
  lensGrad.addColorStop(1, 'rgba(224, 247, 255, 0.16)');

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = lensGrad;
  ctx.fill();
  ctx.clip();

  // Whisper-thin upper-left glass specular highlight sheen
  const sheenGrad = ctx.createLinearGradient(
    cx - radius,
    cy - radius,
    cx + radius * 0.35,
    cy + radius * 0.25
  );
  sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.20)');
  sheenGrad.addColorStop(0.4, 'rgba(255, 255, 255, 0.05)');
  sheenGrad.addColorStop(0.65, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = sheenGrad;
  ctx.beginPath();
  ctx.ellipse(
    cx - radius * 0.18,
    cy - radius * 0.4,
    radius * 0.9,
    radius * 0.48,
    -0.42,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.restore();

  // Delicate etched outer crystal rim
  ctx.beginPath();
  ctx.arc(cx, cy, radius, START_ANGLE - 0.12, START_ANGLE + SWEEP_ANGLE + 0.12);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(240, 249, 255, 0.42)';
  ctx.stroke();

  // Translucent frosted RPM / Speed perimeter track + luminous active arc
  const rpmRadius = radius * 0.91;
  ctx.beginPath();
  ctx.arc(cx, cy, rpmRadius, START_ANGLE, START_ANGLE + SWEEP_ANGLE);
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  if (state.rpmFraction > 0.01) {
    const rpmEnd = START_ANGLE + state.rpmFraction * SWEEP_ANGLE;
    const rpmColor =
      state.rpmFraction > 0.88
        ? 'rgba(251, 113, 133, 0.95)'
        : state.rpmFraction > 0.68
          ? 'rgba(251, 191, 36, 0.92)'
          : 'rgba(224, 242, 254, 0.88)';
    ctx.save();
    ctx.shadowColor = state.rpmFraction > 0.88 ? '#fb7185' : '#bae6fd';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, rpmRadius, START_ANGLE, rpmEnd);
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = rpmColor;
    ctx.stroke();
    ctx.restore();
  }

  // Etched crystal speed ticks (subtle crisp radial glass lines + crimson redline end marks)
  const tickOuter = radius * 0.83;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.max(10, Math.round(radius * 0.115))}px "Barlow Condensed", sans-serif`;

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

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = isMajor ? 2.1 : 1.1;
    ctx.strokeStyle = isDanger
      ? 'rgba(251, 113, 133, 0.88)'
      : isMajor
        ? 'rgba(255, 255, 255, 0.85)'
        : 'rgba(255, 255, 255, 0.36)';
    ctx.stroke();

    if (isMajor) {
      const lx = cx + Math.cos(ang) * (tickOuter - radius * 0.215);
      const ly = cy + Math.sin(ang) * (tickOuter - radius * 0.215);
      ctx.save();
      ctx.shadowColor = 'rgba(2, 8, 20, 0.72)';
      ctx.shadowBlur = 4;
      ctx.fillStyle = isDanger ? 'rgba(254, 205, 211, 0.92)' : 'rgba(248, 250, 252, 0.86)';
      ctx.fillText(String(spd), lx, ly);
      ctx.restore();
    }
  }

  // Sleek translucent luminous white-crystal needle
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.needleAngleRad);
  ctx.shadowColor = state.nearRedline ? 'rgba(251, 113, 133, 0.95)' : 'rgba(255, 255, 255, 0.92)';
  ctx.shadowBlur = 12;

  ctx.beginPath();
  ctx.moveTo(radius * 0.14, -2.2);
  ctx.lineTo(radius * 0.80, -0.7);
  ctx.lineTo(radius * 0.80, 0.7);
  ctx.lineTo(radius * 0.14, 2.2);
  ctx.closePath();
  ctx.fillStyle = state.nearRedline ? '#fda4af' : 'rgba(255, 255, 255, 0.95)';
  ctx.fill();
  ctx.restore();

  // Whisper-light etched glass gear ring cleanly above slanted digital readout (like Forza/crystal reference)
  const gearY = cy - radius * 0.11;
  const gearR = radius * 0.155;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, gearY, gearR, 0, Math.PI * 2);
  ctx.fillStyle = state.nearRedline ? 'rgba(225, 29, 72, 0.42)' : 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = state.nearRedline ? 'rgba(254, 205, 211, 0.9)' : 'rgba(255, 255, 255, 0.42)';
  ctx.stroke();

  ctx.shadowColor = 'rgba(2, 8, 20, 0.8)';
  ctx.shadowBlur = 5;
  ctx.fillStyle = state.nearRedline ? '#ffe4e6' : 'rgba(255, 255, 255, 0.92)';
  ctx.font = `italic 800 ${Math.round(radius * 0.19)}px "Barlow Condensed", sans-serif`;
  ctx.fillText(state.gearLabel, cx - 1, gearY + 1);
  ctx.restore();

  // Bold italicized crystal speed readout (floating crisp white numerals + soft ambient shadow)
  ctx.save();
  ctx.shadowColor = 'rgba(2, 8, 22, 0.85)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
  ctx.font = `italic 900 ${Math.round(radius * 0.46)}px "Barlow Condensed", sans-serif`;
  ctx.fillText(String(state.kmh), cx - 2, cy + radius * 0.41);

  ctx.shadowBlur = 5;
  ctx.fillStyle = 'rgba(224, 242, 254, 0.82)';
  ctx.font = `italic 700 ${Math.round(radius * 0.105)}px "Inter", sans-serif`;
  ctx.fillText('KM/H', cx, cy + radius * 0.70);
  ctx.restore();
}
