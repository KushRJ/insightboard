/**
 * app.js — DOM wiring for InsightBoard.
 * All computation lives in analytics-core.js; all drawing in charts.js.
 */
import {
  parseCSV,
  profileColumns,
  aggregateByDateWithMeta,
  aggregateBySegment,
  forecastSeries,
  movingAverage,
  detectAnomalies,
  computeKpis,
  generateInsights,
  buildMarkdownReport,
  generateSampleData,
  formatNumber,
  formatPct,
} from './analytics-core.js';
import { drawLineChart, drawBarChart } from './charts.js';

const $ = (id) => document.getElementById(id);

const els = {
  file: $('csv-file'),
  paste: $('csv-paste'),
  parsePaste: $('parse-paste'),
  loadSample: $('load-sample'),
  status: $('dataset-status'),
  error: $('error-box'),
  dateCol: $('date-col'),
  metricCol: $('metric-col'),
  segmentCol: $('segment-col'),
  agg: $('agg'),
  forecastPeriods: $('forecast-periods'),
  threshold: $('anomaly-threshold'),
  showMa: $('show-ma'),
  kpis: $('kpi-cards'),
  trendChart: $('trend-chart'),
  chartSummary: $('chart-summary'),
  seriesBody: document.querySelector('#series-table tbody'),
  segmentChart: $('segment-chart'),
  segmentBody: document.querySelector('#segment-table tbody'),
  segmentEmpty: $('segment-empty'),
  anomalyBody: document.querySelector('#anomaly-table tbody'),
  anomalyEmpty: $('anomaly-empty'),
  insights: $('insights-list'),
  profileBody: document.querySelector('#profile-table tbody'),
  download: $('download-report'),
  copy: $('copy-summary'),
  copyStatus: $('copy-status'),
};

const state = {
  sourceName: 'Bundled sample dataset (fictional operations data)',
  headers: [],
  rows: [],
  profile: [],
  analysis: null, // last computed analysis, reused for export
};

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = !message;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function fillSelect(select, options, preferred) {
  select.innerHTML = '';
  for (const option of options) {
    const el = document.createElement('option');
    el.value = option.value;
    el.textContent = option.label;
    select.appendChild(el);
  }
  if (preferred && options.some((o) => o.value === preferred)) select.value = preferred;
}

/** Load a dataset, infer sensible defaults, then analyse. */
function loadDataset({ headers, rows }, sourceName) {
  state.headers = headers;
  state.rows = rows;
  state.sourceName = sourceName;
  state.profile = profileColumns(headers, rows);
  showError('');

  const dateCols = state.profile.filter((p) => p.type === 'date').map((p) => p.name);
  const numericCols = state.profile.filter((p) => p.type === 'number').map((p) => p.name);
  const segmentCols = state.profile
    .filter((p) => p.type === 'categorical' && p.unique >= 2 && p.unique <= 50)
    .map((p) => p.name);

  if (!dateCols.length) {
    showError('No date column detected. InsightBoard needs a column of dates like 2026-12-01 to build the time series. Check your header row and date format, then try again.');
  } else if (!numericCols.length) {
    showError('No numeric column detected. Add a metric column (orders, revenue, tickets…) with plain numbers, then try again.');
  }

  fillSelect(els.dateCol, (dateCols.length ? dateCols : headers).map((c) => ({ value: c, label: c })), dateCols[0]);
  fillSelect(
    els.metricCol,
    (numericCols.length ? numericCols : headers).map((c) => ({ value: c, label: c })),
    numericCols.includes('revenue') ? 'revenue' : numericCols[0],
  );
  fillSelect(
    els.segmentCol,
    [{ value: '', label: '(none)' }, ...segmentCols.map((c) => ({ value: c, label: c }))],
    segmentCols[0] || '',
  );

  els.status.textContent = `${sourceName} — ${rows.length.toLocaleString('en-GB')} rows × ${headers.length} columns. Analysed locally in your browser.`;
  analyse();
}

function analyse() {
  if (!state.rows.length) return;
  const dateCol = els.dateCol.value;
  const metric = els.metricCol.value;
  const segmentCol = els.segmentCol.value || null;
  const agg = els.agg.value;
  const forecastPeriods = Number(els.forecastPeriods.value);
  const threshold = Number(els.threshold.value);

  const { series, skipped } = aggregateByDateWithMeta(state.rows, dateCol, metric, agg);
  if (series.length < 3) {
    showError(`Only ${series.length} usable day(s) after parsing "${dateCol}" and "${metric}". Check that the date column holds real dates and the metric column holds numbers — at least 3 days are needed for a trend.`);
    state.analysis = null;
    renderEmpty();
    return;
  }
  showError(skipped ? `Note: ${skipped} row(s) were skipped because their date or ${metric} value could not be parsed.` : '');

  const values = series.map((p) => p.value);
  const forecast = forecastSeries(values, forecastPeriods);
  const ma = els.showMa.checked ? movingAverage(values, 7) : null;
  const anomalies = detectAnomalies(values, threshold);
  const anomalyIdx = new Set(anomalies.map((a) => a.index));
  const segments = segmentCol ? aggregateBySegment(state.rows, segmentCol, metric, agg) : [];
  const kpis = computeKpis(series, 7);
  const insights = generateInsights({
    metric, segmentCol, series, segments, anomalies,
    profile: state.profile, regression: forecast, kpis,
  });

  state.analysis = {
    dateCol, metric, segmentCol, agg, series, forecast, forecastPeriods,
    anomalies, segments, kpis, insights,
  };

  renderKpis(kpis, metric, agg);
  drawLineChart(els.trendChart, {
    labels: series.map((p) => p.date),
    values,
    forecastValues: forecast.forecasts.map((f) => f.value),
    movingAvg: ma,
    anomalyIndices: anomalyIdx,
  });
  els.trendChart.setAttribute(
    'aria-label',
    `Line chart of daily ${metric} from ${kpis.firstDate} to ${kpis.lastDate}. ` +
    `Average ${formatNumber(kpis.average)} per day, ${anomalies.length} anomalies flagged` +
    (forecastPeriods ? `, forecast for the next ${forecastPeriods} days shown dashed.` : '.'),
  );
  els.chartSummary.textContent =
    `${kpis.days} days · trend ${forecast.slope >= 0 ? '+' : ''}${formatNumber(forecast.slope)} ${metric}/day · ` +
    `R² ${forecast.r2.toFixed(2)} · ${anomalies.length} anomal${anomalies.length === 1 ? 'y' : 'ies'} at z ≥ ${threshold}. ` +
    'The forecast is a straight-line extrapolation — a baseline, not a promise.';

  renderSeriesTable(series, ma, anomalyIdx);
  renderSegments(segments, segmentCol);
  renderAnomalies(anomalies, series);
  renderInsights(insights);
  renderProfile();
}

function renderEmpty() {
  els.kpis.innerHTML = '<p class="empty">No KPIs yet — load a CSV with a date column and a numeric metric.</p>';
  els.insights.innerHTML = '<li>Nothing to summarise yet.</li>';
  els.seriesBody.innerHTML = '';
  els.segmentBody.innerHTML = '';
  els.anomalyBody.innerHTML = '';
  renderProfile();
}

function renderKpis(kpis, metric, agg) {
  const change = kpis.changePct;
  const changeHtml = change === null
    ? 'needs 14+ days of history'
    : `<span class="${change >= 0 ? 'up' : 'down'}">${formatPct(change)}</span> last 7d vs prior 7d`;
  const cards = [
    { label: `Total ${metric}`, value: formatNumber(kpis.total), note: `${kpis.firstDate} → ${kpis.lastDate}` },
    { label: 'Daily average', value: formatNumber(kpis.average), note: `median ${formatNumber(kpis.median)} · σ ${formatNumber(kpis.std)}` },
    { label: 'Momentum', value: change === null ? '—' : formatPct(change), note: changeHtml },
    { label: 'Best day', value: formatNumber(kpis.max.value), note: kpis.max.date },
    { label: 'Days analysed', value: String(kpis.days), note: agg === 'sum' ? 'summed per day' : 'averaged per day' },
  ];
  els.kpis.innerHTML = cards.map((c) => `
    <article class="kpi">
      <p class="kpi-label">${escapeHtml(c.label)}</p>
      <p class="kpi-value">${escapeHtml(c.value)}</p>
      <p class="kpi-note">${c.note}</p>
    </article>`).join('');
}

function renderSeriesTable(series, ma, anomalyIdx) {
  els.seriesBody.innerHTML = series.map((p, i) => `
    <tr>
      <td>${escapeHtml(p.date)}</td>
      <td>${formatNumber(p.value)}</td>
      <td>${ma && ma[i] !== null ? formatNumber(ma[i]) : '—'}</td>
      <td>${anomalyIdx.has(i) ? '<span class="flag">⚠ anomaly</span>' : ''}</td>
    </tr>`).join('');
}

function renderSegments(segments, segmentCol) {
  const has = Boolean(segmentCol && segments.length);
  els.segmentEmpty.hidden = has;
  els.segmentChart.style.display = has ? '' : 'none';
  if (!has) { els.segmentBody.innerHTML = ''; return; }
  drawBarChart(els.segmentChart, segments.slice(0, 12));
  els.segmentChart.setAttribute(
    'aria-label',
    `Bar chart: ${segments[0].segment} leads with ${formatNumber(segments[0].value)}` +
    (segments.length > 1 ? `, ${segments[segments.length - 1].segment} is lowest.` : '.'),
  );
  els.segmentBody.innerHTML = segments.map((s) => `
    <tr>
      <td>${escapeHtml(s.segment)}</td>
      <td>${formatNumber(s.value)}</td>
      <td>${s.sharePct === null ? '—' : `${s.sharePct.toFixed(1)}%`}</td>
      <td>${s.count}</td>
      <td>${formatNumber(s.average)}</td>
    </tr>`).join('');
}

function renderAnomalies(anomalies, series) {
  els.anomalyEmpty.hidden = anomalies.length > 0;
  els.anomalyBody.innerHTML = anomalies.map((a) => `
    <tr>
      <td>${escapeHtml(series[a.index]?.date ?? a.index)}</td>
      <td>${formatNumber(a.value)}</td>
      <td>${a.zScore.toFixed(2)}</td>
      <td>${a.zScore > 0 ? '▲ spike' : '▼ dip'}</td>
    </tr>`).join('');
}

function renderInsights(insights) {
  els.insights.innerHTML = insights.map((text) => `<li>${escapeHtml(text)}</li>`).join('');
}

function renderProfile() {
  els.profileBody.innerHTML = state.profile.map((p) => {
    let detail = '—';
    if (p.type === 'date' && p.minDate) detail = `${p.minDate} → ${p.maxDate}`;
    else if (p.topValues?.length) detail = p.topValues.map((t) => `${t.value} (${t.count})`).join(', ');
    const cell = (v) => (v === undefined ? '—' : formatNumber(v));
    return `<tr>
      <td><strong>${escapeHtml(p.name)}</strong></td>
      <td><span class="type-pill">${escapeHtml(p.type)}</span></td>
      <td>${p.missing} (${p.missingPct.toFixed(1)}%)</td>
      <td>${p.unique}</td>
      <td>${cell(p.min)}</td><td>${cell(p.max)}</td>
      <td>${cell(p.mean)}</td><td>${cell(p.median)}</td><td>${cell(p.std)}</td>
      <td>${escapeHtml(detail)}</td>
    </tr>`;
  }).join('');
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

function currentReport() {
  if (!state.analysis) return null;
  const a = state.analysis;
  return buildMarkdownReport({
    generatedOn: new Date().toISOString().slice(0, 10),
    sourceName: state.sourceName,
    rowCount: state.rows.length,
    metric: a.metric,
    dateCol: a.dateCol,
    segmentCol: a.segmentCol,
    kpis: a.kpis,
    insights: a.insights,
    segments: a.segments,
    anomalies: a.anomalies,
    series: a.series,
    profile: state.profile,
    forecast: a.forecast,
    forecastPeriods: a.forecastPeriods,
  });
}

els.download.addEventListener('click', () => {
  const report = currentReport();
  if (!report) { showError('Load a valid dataset before exporting a report.'); return; }
  const blob = new Blob([report], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'insightboard-report.md';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
});

els.copy.addEventListener('click', async () => {
  if (!state.analysis) { showError('Load a valid dataset before copying a summary.'); return; }
  const a = state.analysis;
  const summary = [
    `InsightBoard summary — ${a.metric} (${a.kpis.firstDate} → ${a.kpis.lastDate})`,
    `Total ${formatNumber(a.kpis.total)} · daily avg ${formatNumber(a.kpis.average)} · last 7d vs prior 7d ${formatPct(a.kpis.changePct)} · ${a.anomalies.length} anomalies.`,
    ...a.insights.slice(0, 3),
  ].join('\n');
  try {
    await navigator.clipboard.writeText(summary);
    els.copyStatus.textContent = 'Summary copied to clipboard.';
  } catch {
    els.copyStatus.textContent = 'Clipboard unavailable in this browser — use the Markdown download instead.';
  }
});

/* ------------------------------------------------------------------ */
/* Input events                                                        */
/* ------------------------------------------------------------------ */

els.file.addEventListener('change', async () => {
  const file = els.file.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    loadDataset(parseCSV(text), file.name);
  } catch (err) {
    showError(`Could not read "${file.name}": ${err.message}`);
  }
});

els.parsePaste.addEventListener('click', () => {
  try {
    loadDataset(parseCSV(els.paste.value), 'Pasted CSV');
  } catch (err) {
    showError(err.message);
  }
});

els.loadSample.addEventListener('click', () => {
  loadDataset(generateSampleData(), 'Bundled sample dataset (fictional operations data)');
});

for (const control of [els.dateCol, els.metricCol, els.segmentCol, els.agg, els.forecastPeriods, els.threshold, els.showMa]) {
  control.addEventListener('change', analyse);
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(analyse, 150);
});

// Start with the bundled sample so the dashboard is alive on first paint.
loadDataset(generateSampleData(), 'Bundled sample dataset (fictional operations data)');
