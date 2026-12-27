/**
 * charts.js — hand-rolled canvas charts (no chart library).
 * Handles devicePixelRatio scaling so lines stay crisp on retina displays.
 * Every chart is paired with a data table in the DOM for accessibility.
 */

const COLORS = {
  grid: 'rgba(167, 179, 199, 0.14)',
  axis: '#a7b3c7',
  line: '#5b9dff',
  forecast: '#a78bfa',
  movingAvg: '#38d9a9',
  anomaly: '#fbbf24',
  bar: '#5b9dff',
  barAlt: '#a78bfa',
};

function prepareCanvas(canvas, cssHeight) {
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || canvas.parentElement?.clientWidth || 640;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  canvas.style.height = `${cssHeight}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  return { ctx, width: cssWidth, height: cssHeight };
}

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step = 10 ** Math.floor(Math.log10(span / count));
  const err = span / count / step;
  const niceStep = err >= 7.5 ? step * 10 : err >= 3.5 ? step * 5 : err >= 1.5 ? step * 2 : step;
  const start = Math.floor(min / niceStep) * niceStep;
  const ticks = [];
  for (let v = start; v <= max + niceStep * 0.5; v += niceStep) ticks.push(Number(v.toFixed(10)));
  return ticks;
}

function compact(n) {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${Math.round(n / 1000)}k`;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return `${Math.round(n * 10) / 10}`;
}

/**
 * Time-series line chart with optional forecast (dashed), moving average
 * and anomaly markers.
 * data: { labels, values, forecastValues, movingAvg, anomalyIndices, metric }
 */
export function drawLineChart(canvas, data) {
  const { labels, values, forecastValues = [], movingAvg = null, anomalyIndices = new Set() } = data;
  const { ctx, width, height } = prepareCanvas(canvas, 320);
  const pad = { top: 16, right: 16, bottom: 34, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  if (!values.length || plotW <= 0) return;

  const all = [...values, ...forecastValues, ...(movingAvg ? movingAvg.filter((v) => v !== null) : [])];
  let min = Math.min(...all);
  let max = Math.max(...all);
  const spanPad = (max - min || 1) * 0.08;
  min -= spanPad; max += spanPad;
  if (min > 0 && min < max * 0.25) min = 0;

  const totalPoints = values.length + forecastValues.length;
  const x = (i) => pad.left + (totalPoints === 1 ? plotW / 2 : (i / (totalPoints - 1)) * plotW);
  const y = (v) => pad.top + plotH - ((v - min) / (max - min)) * plotH;

  // Grid + y axis
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (const tick of niceTicks(min, max)) {
    if (tick < min || tick > max) continue;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath(); ctx.moveTo(pad.left, y(tick)); ctx.lineTo(width - pad.right, y(tick)); ctx.stroke();
    ctx.fillStyle = COLORS.axis;
    ctx.textAlign = 'right';
    ctx.fillText(compact(tick), pad.left - 8, y(tick));
  }

  // X labels (first, middle, last + forecast end)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const labelIdx = [...new Set([0, Math.floor((values.length - 1) / 2), values.length - 1])];
  for (const i of labelIdx) {
    if (labels[i]) ctx.fillText(labels[i].slice(5), x(i), height - pad.bottom + 8);
  }
  if (forecastValues.length) {
    ctx.fillStyle = COLORS.forecast;
    ctx.fillText(`+${forecastValues.length}d forecast`, x(totalPoints - 1) - 24, height - pad.bottom + 8);
  }

  const strokePath = (points, color, widthPx, dash = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = widthPx;
    ctx.setLineDash(dash);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let started = false;
    points.forEach((p) => {
      if (p === null) { started = false; return; }
      if (!started) { ctx.moveTo(p[0], p[1]); started = true; }
      else ctx.lineTo(p[0], p[1]);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // Area fill under the actuals
  ctx.beginPath();
  values.forEach((v, i) => (i === 0 ? ctx.moveTo(x(i), y(v)) : ctx.lineTo(x(i), y(v))));
  ctx.lineTo(x(values.length - 1), pad.top + plotH);
  ctx.lineTo(x(0), pad.top + plotH);
  ctx.closePath();
  const gradient = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
  gradient.addColorStop(0, 'rgba(91, 157, 255, 0.28)');
  gradient.addColorStop(1, 'rgba(91, 157, 255, 0.02)');
  ctx.fillStyle = gradient;
  ctx.fill();

  if (movingAvg) {
    strokePath(movingAvg.map((v, i) => (v === null ? null : [x(i), y(v)])), COLORS.movingAvg, 2);
  }
  strokePath(values.map((v, i) => [x(i), y(v)]), COLORS.line, 2.25);

  if (forecastValues.length) {
    const pts = [[x(values.length - 1), y(values[values.length - 1])],
      ...forecastValues.map((v, i) => [x(values.length + i), y(v)])];
    strokePath(pts, COLORS.forecast, 2.25, [6, 5]);
    const last = pts[pts.length - 1];
    ctx.fillStyle = COLORS.forecast;
    ctx.beginPath(); ctx.arc(last[0], last[1], 3.5, 0, Math.PI * 2); ctx.fill();
  }

  // Anomaly markers
  for (const i of anomalyIndices) {
    if (values[i] === undefined) continue;
    ctx.fillStyle = COLORS.anomaly;
    ctx.strokeStyle = '#0b0f17';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x(i), y(values[i]), 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
}

/** Horizontal bar chart for segment breakdown. items: [{segment, value}] */
export function drawBarChart(canvas, items) {
  const rowH = 34;
  const cssHeight = Math.max(120, items.length * rowH + 24);
  const { ctx, width, height } = prepareCanvas(canvas, cssHeight);
  if (!items.length) return;
  const labelW = Math.min(150, Math.max(70, width * 0.28));
  const pad = { top: 8, right: 64, bottom: 8, left: labelW };
  const plotW = width - pad.left - pad.right;
  const max = Math.max(...items.map((i) => i.value), 0) || 1;

  ctx.font = '12px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  items.forEach((item, i) => {
    const cy = pad.top + i * rowH + rowH / 2;
    const barH = 18;
    const barW = Math.max(2, (Math.max(0, item.value) / max) * plotW);

    ctx.fillStyle = COLORS.axis;
    ctx.textAlign = 'right';
    const label = item.segment.length > 18 ? `${item.segment.slice(0, 17)}…` : item.segment;
    ctx.fillText(label, pad.left - 10, cy);

    const gradient = ctx.createLinearGradient(pad.left, 0, pad.left + barW, 0);
    gradient.addColorStop(0, COLORS.bar);
    gradient.addColorStop(1, COLORS.barAlt);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.roundRect(pad.left, cy - barH / 2, barW, barH, 5);
    ctx.fill();

    ctx.fillStyle = '#eef2f9';
    ctx.textAlign = 'left';
    ctx.fillText(compact(item.value), pad.left + barW + 8, cy);
  });
  void height;
}
