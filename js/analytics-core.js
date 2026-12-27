/**
 * analytics-core.js — pure, DOM-free analytics logic for InsightBoard.
 *
 * Everything here is deterministic and unit-tested (see tests/).
 * No network, no libraries: CSV parsing, profiling, regression,
 * moving averages, z-score anomalies, template insights and the
 * Markdown report are all computed locally in the browser.
 */

/* ------------------------------------------------------------------ */
/* Small numeric helpers                                               */
/* ------------------------------------------------------------------ */

export function mean(values) {
  if (!values.length) return NaN;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function median(values) {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Population standard deviation (describes this dataset, not a sample). */
export function stdDev(values) {
  if (!values.length) return NaN;
  const m = mean(values);
  return Math.sqrt(values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length);
}

export function sum(values) {
  return values.reduce((a, b) => a + b, 0);
}

/** Parse a cell into a finite number, or NaN. Handles "1,234", "£9.5", "12%". */
export function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (value === null || value === undefined) return NaN;
  const cleaned = String(value).trim().replace(/^[£$€]/, '').replace(/,/g, '').replace(/%$/, '');
  if (cleaned === '') return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Parse a date cell to a Date (UTC midnight), or null.
 * Supports YYYY-MM-DD, YYYY/MM/DD, DD/MM/YYYY and ISO timestamps.
 */
export function parseDateValue(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return utcDate(+m[1], +m[2], +m[3]);

  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    // Ambiguous slash dates are read as DD/MM/YYYY (documented in README).
    return utcDate(+m[3], +m[2], +m[1]);
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime()) && /[a-zA-Z]/.test(s)) {
    return utcDate(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
  }
  return null;
}

function utcDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  // Reject overflow dates such as 2026-02-31 rolling into March.
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d;
}

export function formatDateISO(date) {
  return date.toISOString().slice(0, 10);
}

export function isMissing(value) {
  return value === null || value === undefined || String(value).trim() === '';
}

/* ------------------------------------------------------------------ */
/* CSV parsing (quoted fields, embedded commas/newlines, "" escapes)  */
/* ------------------------------------------------------------------ */

/**
 * Parse CSV text into { headers, rows } where rows are objects keyed by header.
 * Throws a friendly Error on empty or header-less input.
 * Ragged rows are padded with '' (extra cells are dropped) rather than failing.
 */
export function parseCSV(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error('No CSV data found. Paste some CSV text or upload a .csv file first.');
  }
  const source = text.replace(/^\uFEFF/, '');
  const records = [];
  let field = '';
  let record = [];
  let inQuotes = false;

  const endField = () => { record.push(field); field = ''; };
  const endRecord = () => {
    endField();
    // Skip completely blank lines.
    if (!(record.length === 1 && record[0].trim() === '')) records.push(record);
    record = [];
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      if (field === '') inQuotes = true;
      else field += ch;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\n') {
      endRecord();
    } else if (ch === '\r') {
      if (source[i + 1] === '\n') i++;
      endRecord();
    } else {
      field += ch;
    }
  }
  if (inQuotes) {
    throw new Error('This CSV has an unclosed quoted field. Check for a missing closing quote (").');
  }
  if (field !== '' || record.length) endRecord();

  if (!records.length) throw new Error('No CSV data found. Paste some CSV text or upload a .csv file first.');

  const rawHeaders = records[0].map((h) => h.trim());
  if (rawHeaders.every((h) => h === '')) {
    throw new Error('The first row must contain column headers, e.g. date,region,orders,revenue.');
  }
  // De-duplicate headers so object rows never silently overwrite a column.
  const seen = new Map();
  const headers = rawHeaders.map((h, i) => {
    let name = h || `column_${i + 1}`;
    if (seen.has(name)) {
      const n = seen.get(name) + 1;
      seen.set(name, n);
      name = `${name}_${n}`;
    } else {
      seen.set(name, 1);
    }
    return name;
  });

  const rows = records.slice(1).map((cells) => {
    const row = {};
    headers.forEach((h, i) => { row[h] = (cells[i] ?? '').trim(); });
    return row;
  });

  if (!rows.length) throw new Error('The CSV has headers but no data rows. Add at least a few rows of data.');
  return { headers, rows };
}

/** Serialise rows back to CSV text (used for the sample-data download/copy). */
export function rowsToCSV(headers, rows) {
  const escape = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\n');
}

/* ------------------------------------------------------------------ */
/* Profiling                                                           */
/* ------------------------------------------------------------------ */

/**
 * Infer a column type from its non-missing values.
 * A column is 'date' or 'number' when >=80% of present values parse as such;
 * otherwise 'categorical' when it has few distinct values, else 'text'.
 */
export function inferColumnType(values) {
  const present = values.filter((v) => !isMissing(v));
  if (!present.length) return 'empty';
  const dateHits = present.filter((v) => parseDateValue(v) !== null).length;
  if (dateHits / present.length >= 0.8) return 'date';
  const numHits = present.filter((v) => !Number.isNaN(toNumber(v))).length;
  if (numHits / present.length >= 0.8) return 'number';
  const unique = new Set(present.map((v) => String(v).trim())).size;
  return unique <= Math.max(20, present.length * 0.5) ? 'categorical' : 'text';
}

/** Profile every column: type, missing, uniques and type-specific stats. */
export function profileColumns(headers, rows) {
  return headers.map((name) => {
    const values = rows.map((r) => r[name]);
    const present = values.filter((v) => !isMissing(v));
    const type = inferColumnType(values);
    const profile = {
      name,
      type,
      count: rows.length,
      missing: rows.length - present.length,
      missingPct: rows.length ? ((rows.length - present.length) / rows.length) * 100 : 0,
      unique: new Set(present.map((v) => String(v).trim())).size,
    };

    if (type === 'number') {
      const nums = present.map(toNumber).filter((n) => !Number.isNaN(n));
      profile.min = Math.min(...nums);
      profile.max = Math.max(...nums);
      profile.mean = mean(nums);
      profile.median = median(nums);
      profile.std = stdDev(nums);
      profile.sum = sum(nums);
    } else if (type === 'date') {
      const dates = present.map(parseDateValue).filter(Boolean).sort((a, b) => a - b);
      profile.minDate = dates.length ? formatDateISO(dates[0]) : null;
      profile.maxDate = dates.length ? formatDateISO(dates[dates.length - 1]) : null;
    } else if (type === 'categorical' || type === 'text') {
      const counts = new Map();
      for (const v of present) {
        const key = String(v).trim();
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      profile.topValues = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([value, count]) => ({ value, count }));
    }
    return profile;
  });
}

/* ------------------------------------------------------------------ */
/* Aggregation                                                         */
/* ------------------------------------------------------------------ */

/**
 * Aggregate a metric by calendar date, sorted ascending.
 * Returns [{ date: 'YYYY-MM-DD', value, count }]. Rows with an unparseable
 * date or non-numeric metric are skipped (and counted in `skipped` via the
 * returned array's companion — see aggregateByDateWithMeta).
 */
export function aggregateByDate(rows, dateCol, metricCol, agg = 'sum') {
  return aggregateByDateWithMeta(rows, dateCol, metricCol, agg).series;
}

export function aggregateByDateWithMeta(rows, dateCol, metricCol, agg = 'sum') {
  const buckets = new Map();
  let skipped = 0;
  for (const row of rows) {
    const date = parseDateValue(row[dateCol]);
    const value = toNumber(row[metricCol]);
    if (!date || Number.isNaN(value)) { skipped++; continue; }
    const key = formatDateISO(date);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(value);
  }
  const series = [...buckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, values]) => ({
      date,
      value: agg === 'mean' ? mean(values) : sum(values),
      count: values.length,
    }));
  return { series, skipped };
}

/** Aggregate a metric by a categorical segment, sorted descending by value. */
export function aggregateBySegment(rows, segmentCol, metricCol, agg = 'sum') {
  const buckets = new Map();
  for (const row of rows) {
    const value = toNumber(row[metricCol]);
    if (Number.isNaN(value)) continue;
    const key = isMissing(row[segmentCol]) ? '(missing)' : String(row[segmentCol]).trim();
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(value);
  }
  const total = sum([...buckets.values()].flat());
  return [...buckets.entries()]
    .map(([segment, values]) => {
      const value = agg === 'mean' ? mean(values) : sum(values);
      return {
        segment,
        value,
        count: values.length,
        average: mean(values),
        sharePct: agg === 'sum' && total !== 0 ? (value / total) * 100 : null,
      };
    })
    .sort((a, b) => b.value - a.value);
}

/* ------------------------------------------------------------------ */
/* Regression, forecast, moving average, anomalies                     */
/* ------------------------------------------------------------------ */

/** Ordinary least-squares linear regression. Returns { slope, intercept, r2 }. */
export function linearRegression(xs, ys) {
  if (xs.length !== ys.length) throw new Error('Regression inputs must have the same length.');
  if (xs.length < 2) throw new Error('Need at least 2 points to fit a trend line.');
  const xMean = mean(xs);
  const yMean = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - xMean) * (ys[i] - yMean);
    den += (xs[i] - xMean) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;
  const ssTot = ys.reduce((acc, y) => acc + (y - yMean) ** 2, 0);
  const ssRes = ys.reduce((acc, y, i) => acc + (y - (slope * xs[i] + intercept)) ** 2, 0);
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return { slope, intercept, r2 };
}

/**
 * Forecast the next `periods` points of a daily series by linear regression
 * on the day index. Deliberately simple and labelled as such in the UI.
 * Returns { slope, intercept, r2, fitted: [...], forecasts: [{offset, value}] }.
 */
export function forecastSeries(values, periods) {
  const xs = values.map((_, i) => i);
  const { slope, intercept, r2 } = linearRegression(xs, values);
  const fitted = xs.map((x) => slope * x + intercept);
  const forecasts = Array.from({ length: Math.max(0, periods) }, (_, i) => {
    const x = values.length + i;
    return { offset: i + 1, x, value: slope * x + intercept };
  });
  return { slope, intercept, r2, fitted, forecasts };
}

/** Trailing moving average; entries before the first full window are null. */
export function movingAverage(values, window) {
  if (!Number.isInteger(window) || window < 1) throw new Error('Moving-average window must be a positive integer.');
  return values.map((_, i) => {
    if (i < window - 1) return null;
    return mean(values.slice(i - window + 1, i + 1));
  });
}

/**
 * Z-score anomaly detection against the series mean/std.
 * Returns [{ index, value, zScore }] for |z| >= threshold, in index order.
 */
export function detectAnomalies(values, threshold = 2.5) {
  if (values.length < 3) return [];
  const m = mean(values);
  const sd = stdDev(values);
  if (sd === 0 || Number.isNaN(sd)) return [];
  const out = [];
  values.forEach((value, index) => {
    const zScore = (value - m) / sd;
    if (Math.abs(zScore) >= threshold) out.push({ index, value, zScore });
  });
  return out;
}

/**
 * Percentage change of the last `window` points vs the `window` before them.
 * Returns null when there is not enough history or the base is zero.
 */
export function periodChange(values, window = 7) {
  if (values.length < window * 2) return null;
  const recent = sum(values.slice(-window));
  const prior = sum(values.slice(-window * 2, -window));
  if (prior === 0) return null;
  return ((recent - prior) / Math.abs(prior)) * 100;
}

/** KPI summary for a daily series. */
export function computeKpis(series, window = 7) {
  const values = series.map((p) => p.value);
  if (!values.length) return null;
  const maxPoint = series.reduce((a, b) => (b.value > a.value ? b : a), series[0]);
  const minPoint = series.reduce((a, b) => (b.value < a.value ? b : a), series[0]);
  return {
    total: sum(values),
    average: mean(values),
    median: median(values),
    std: stdDev(values),
    days: values.length,
    max: maxPoint,
    min: minPoint,
    changePct: periodChange(values, window),
    changeWindow: window,
    firstDate: series[0].date,
    lastDate: series[series.length - 1].date,
  };
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

export function formatNumber(n, { decimals = null } = {}) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const d = decimals ?? (Number.isInteger(n) || Math.abs(n) >= 1000 ? 0 : Math.abs(n) >= 10 ? 1 : 2);
  return n.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function formatPct(n, decimals = 1) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(decimals)}%`;
}

/* ------------------------------------------------------------------ */
/* Template-generated insights (honestly labelled in the UI)           */
/* ------------------------------------------------------------------ */

/**
 * Build plain-English insight strings from computed statistics.
 * This is deterministic template generation — no LLM is involved.
 */
export function generateInsights({
  metric,
  segmentCol,
  series,
  segments = [],
  anomalies = [],
  profile = [],
  regression = null,
  kpis = null,
}) {
  const insights = [];
  if (!series.length) return ['No usable date + numeric rows were found, so there is nothing to summarise yet.'];
  const values = series.map((p) => p.value);
  const avg = mean(values);

  if (regression) {
    const direction = regression.slope > 0 ? 'rising' : regression.slope < 0 ? 'falling' : 'flat';
    const perWeek = regression.slope * 7;
    const pctOfAvg = avg !== 0 ? (perWeek / Math.abs(avg)) * 100 : 0;
    insights.push(
      `Trend: ${metric} is ${direction} by about ${formatNumber(Math.abs(regression.slope))} per day ` +
      `(${formatNumber(Math.abs(perWeek))} per week, roughly ${formatNumber(Math.abs(pctOfAvg))}% of the daily average). ` +
      `The straight-line fit explains ${(regression.r2 * 100).toFixed(0)}% of the variance (R² = ${regression.r2.toFixed(2)}), ` +
      (regression.r2 >= 0.5 ? 'so the trend is fairly consistent.' : 'so day-to-day noise dominates — treat the forecast cautiously.'),
    );
  }

  if (kpis && kpis.changePct !== null) {
    insights.push(
      `Momentum: the last ${kpis.changeWindow} days total ${formatPct(kpis.changePct)} versus the previous ${kpis.changeWindow} days.`,
    );
  }

  if (segments.length >= 2 && segmentCol) {
    const best = segments[0];
    const worst = segments[segments.length - 1];
    const share = best.sharePct !== null ? ` (${best.sharePct.toFixed(1)}% of the total)` : '';
    insights.push(
      `Segments: "${best.segment}" leads on ${metric} with ${formatNumber(best.value)}${share}, ` +
      `while "${worst.segment}" is lowest at ${formatNumber(worst.value)} across ${worst.count} rows.`,
    );
    if (best.sharePct !== null && best.sharePct >= 50) {
      insights.push(`Concentration risk: "${best.segment}" alone accounts for over half of ${metric}. A dip there will move the headline number.`);
    }
  }

  if (anomalies.length) {
    const extreme = [...anomalies].sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore))[0];
    const point = series[extreme.index];
    insights.push(
      `Anomalies: ${anomalies.length} day${anomalies.length === 1 ? '' : 's'} sit far from the average. ` +
      `The most extreme is ${point ? point.date : `index ${extreme.index}`} at ${formatNumber(extreme.value)} ` +
      `(z = ${extreme.zScore.toFixed(2)}). Worth checking for promotions, outages or data errors before reporting.`,
    );
  } else {
    insights.push('Anomalies: no days breach the current z-score threshold — the series looks stable at this sensitivity.');
  }

  const cv = avg !== 0 ? stdDev(values) / Math.abs(avg) : 0;
  insights.push(
    `Volatility: daily ${metric} varies with a standard deviation of ${formatNumber(stdDev(values))} ` +
    `around a mean of ${formatNumber(avg)} (coefficient of variation ${(cv * 100).toFixed(0)}%). ` +
    (cv > 0.4 ? 'That is high — weekly averages will read better than daily numbers.' : 'That is manageable for daily reporting.'),
  );

  const missingCols = profile.filter((p) => p.missing > 0);
  for (const col of missingCols) {
    insights.push(
      `Data quality: column "${col.name}" is missing ${col.missing} of ${col.count} values (${col.missingPct.toFixed(1)}%). ` +
      'Aggregates silently skip those rows.',
    );
  }
  if (!missingCols.length && profile.length) {
    insights.push('Data quality: no missing values in any column.');
  }

  return insights;
}

/* ------------------------------------------------------------------ */
/* Markdown report                                                     */
/* ------------------------------------------------------------------ */

export function buildMarkdownReport({
  title = 'InsightBoard report',
  generatedOn,
  sourceName = 'dataset',
  rowCount,
  metric,
  dateCol,
  segmentCol,
  kpis,
  insights = [],
  segments = [],
  anomalies = [],
  series = [],
  profile = [],
  forecast = null,
  forecastPeriods = 0,
}) {
  const lines = [];
  lines.push(`# ${title}`, '');
  lines.push(`- **Source:** ${sourceName} (${rowCount} rows)`);
  if (generatedOn) lines.push(`- **Generated:** ${generatedOn}`);
  lines.push(`- **Metric:** ${metric} by ${dateCol}${segmentCol ? `, segmented by ${segmentCol}` : ''}`);
  lines.push('- **Method:** statistics computed locally in the browser (linear-regression forecast, z-score anomalies, template-generated insights). No server, no LLM.', '');

  if (kpis) {
    lines.push('## Key figures', '');
    lines.push('| Measure | Value |', '| --- | ---: |');
    lines.push(`| Period | ${kpis.firstDate} → ${kpis.lastDate} (${kpis.days} days) |`);
    lines.push(`| Total ${metric} | ${formatNumber(kpis.total)} |`);
    lines.push(`| Daily average | ${formatNumber(kpis.average)} |`);
    lines.push(`| Daily median | ${formatNumber(kpis.median)} |`);
    lines.push(`| Best day | ${kpis.max.date} (${formatNumber(kpis.max.value)}) |`);
    lines.push(`| Worst day | ${kpis.min.date} (${formatNumber(kpis.min.value)}) |`);
    lines.push(`| Last ${kpis.changeWindow}d vs prior ${kpis.changeWindow}d | ${formatPct(kpis.changePct)} |`, '');
  }

  if (insights.length) {
    lines.push('## Insights (template-generated)', '');
    for (const insight of insights) lines.push(`- ${insight}`);
    lines.push('');
  }

  if (segments.length && segmentCol) {
    lines.push(`## ${metric} by ${segmentCol}`, '');
    lines.push(`| ${segmentCol} | ${metric} | Share | Rows | Average/row |`, '| --- | ---: | ---: | ---: | ---: |');
    for (const s of segments) {
      lines.push(`| ${s.segment} | ${formatNumber(s.value)} | ${s.sharePct === null ? '—' : `${s.sharePct.toFixed(1)}%`} | ${s.count} | ${formatNumber(s.average)} |`);
    }
    lines.push('');
  }

  if (forecast && forecastPeriods > 0) {
    lines.push('## Forecast (linear regression)', '');
    lines.push(`Slope ${formatNumber(forecast.slope)}/day, R² = ${forecast.r2.toFixed(2)}. Next ${forecastPeriods} periods:`, '');
    lines.push('| Offset | Forecast |', '| ---: | ---: |');
    for (const f of forecast.forecasts) lines.push(`| +${f.offset} | ${formatNumber(f.value)} |`);
    lines.push('');
  }

  lines.push('## Anomalies (z-score)', '');
  if (anomalies.length) {
    lines.push('| Date | Value | z-score |', '| --- | ---: | ---: |');
    for (const a of anomalies) {
      lines.push(`| ${series[a.index]?.date ?? a.index} | ${formatNumber(a.value)} | ${a.zScore.toFixed(2)} |`);
    }
  } else {
    lines.push('No anomalies above the selected threshold.');
  }
  lines.push('');

  if (profile.length) {
    lines.push('## Column profile', '');
    lines.push('| Column | Type | Missing | Unique | Min | Max | Mean | Median | Std |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const p of profile) {
      const cell = (v) => (v === undefined || v === null ? '—' : formatNumber(v));
      lines.push(`| ${p.name} | ${p.type} | ${p.missing} (${p.missingPct.toFixed(1)}%) | ${p.unique} | ${cell(p.min)} | ${cell(p.max)} | ${cell(p.mean)} | ${cell(p.median)} | ${cell(p.std)} |`);
    }
    lines.push('');
  }

  lines.push('---', 'Generated with InsightBoard — reporting automation in the browser.');
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* Bundled sample dataset (deterministic, seeded)                      */
/* ------------------------------------------------------------------ */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 90 days × 4 regions of fictional operations/sales data.
 * Upward trend + weekly seasonality + noise, with two planted anomalies
 * (a promo spike and an outage dip) so detection has something to find.
 * Fully deterministic: same output on every load.
 */
export function generateSampleData() {
  const rand = mulberry32(20261227);
  const regions = [
    { name: 'North', baseOrders: 420, aov: 86 },
    { name: 'South', baseOrders: 310, aov: 74 },
    { name: 'East', baseOrders: 265, aov: 92 },
    { name: 'West', baseOrders: 190, aov: 68 },
  ];
  const headers = ['date', 'region', 'orders', 'revenue', 'support_tickets'];
  const rows = [];
  const start = Date.UTC(2026, 8, 28); // 2026-09-28

  for (let day = 0; day < 90; day++) {
    const date = new Date(start + day * 86400000);
    const dow = date.getUTCDay();
    const weekendDip = dow === 0 || dow === 6 ? 0.72 : 1;
    const trend = 1 + day * 0.0045; // ~+40% across the quarter
    for (const region of regions) {
      const noise = 0.88 + rand() * 0.24;
      let orders = region.baseOrders * trend * weekendDip * noise;
      // Planted anomalies: promo spike (day 61) and outage dip (day 34).
      if (day === 61) orders *= 1.9;
      if (day === 34) orders *= 0.38;
      orders = Math.max(1, Math.round(orders));
      const revenue = Math.round(orders * region.aov * (0.94 + rand() * 0.12));
      const tickets = Math.max(0, Math.round(orders * 0.045 * (0.7 + rand() * 0.7) + (day === 34 ? 26 : 0)));
      rows.push({
        date: formatDateISO(date),
        region: region.name,
        orders: String(orders),
        revenue: String(revenue),
        support_tickets: String(tickets),
      });
    }
  }
  return { headers, rows };
}
