import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseCSV,
  rowsToCSV,
  inferColumnType,
  profileColumns,
  parseDateValue,
  toNumber,
  aggregateByDate,
  aggregateBySegment,
  linearRegression,
  forecastSeries,
  movingAverage,
  detectAnomalies,
  periodChange,
  computeKpis,
  generateInsights,
  buildMarkdownReport,
  generateSampleData,
  mean,
  median,
  stdDev,
} from '../js/analytics-core.js';

const close = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `expected ${actual} ≈ ${expected}`);

/* ---------------- CSV parser ---------------- */

test('parseCSV parses a basic table', () => {
  const { headers, rows } = parseCSV('date,region,orders\n2026-12-01,North,10\n2026-12-02,South,20');
  assert.deepEqual(headers, ['date', 'region', 'orders']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].region, 'North');
  assert.equal(rows[1].orders, '20');
});

test('parseCSV handles quoted fields with commas', () => {
  const { rows } = parseCSV('name,note\n"Smith, John","paid, in full"\n"Doe, Jane",pending');
  assert.equal(rows[0].name, 'Smith, John');
  assert.equal(rows[0].note, 'paid, in full');
  assert.equal(rows[1].name, 'Doe, Jane');
});

test('parseCSV handles quoted fields with embedded newlines and escaped quotes', () => {
  const { rows } = parseCSV('id,comment\n1,"line one\nline two"\n2,"she said ""hello"""');
  assert.equal(rows[0].comment, 'line one\nline two');
  assert.equal(rows[1].comment, 'she said "hello"');
});

test('parseCSV handles CRLF, BOM, blank lines and ragged rows', () => {
  const { headers, rows } = parseCSV('\uFEFFa,b,c\r\n1,2,3\r\n\r\n4,5\r\n');
  assert.deepEqual(headers, ['a', 'b', 'c']);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].c, ''); // padded, not a crash
});

test('parseCSV de-duplicates repeated headers', () => {
  const { headers, rows } = parseCSV('value,value\n1,2');
  assert.deepEqual(headers, ['value', 'value_2']);
  assert.equal(rows[0].value_2, '2');
});

test('parseCSV rejects empty input, header-only input and unclosed quotes', () => {
  assert.throws(() => parseCSV(''), /No CSV data/);
  assert.throws(() => parseCSV('   \n '), /No CSV data/);
  assert.throws(() => parseCSV('a,b,c'), /no data rows/);
  assert.throws(() => parseCSV('a,b\n"unclosed,2'), /unclosed quoted field/);
});

test('rowsToCSV round-trips through parseCSV', () => {
  const headers = ['date', 'note'];
  const rows = [{ date: '2026-12-01', note: 'a, b "c"' }];
  const parsed = parseCSV(rowsToCSV(headers, rows));
  assert.deepEqual(parsed.rows, rows);
});

/* ---------------- Types, dates, numbers ---------------- */

test('inferColumnType detects date, number, categorical and text', () => {
  assert.equal(inferColumnType(['2026-01-01', '2026-01-02', '2026-01-03']), 'date');
  assert.equal(inferColumnType(['10', '20.5', '-3', '1,000']), 'number');
  assert.equal(inferColumnType(['North', 'South', 'North', 'East']), 'categorical');
  assert.equal(inferColumnType(['', '  ', null]), 'empty');
  const prose = Array.from({ length: 60 }, (_, i) => `a unique sentence number ${i} with words`);
  assert.equal(inferColumnType(prose), 'text');
});

test('parseDateValue accepts ISO and DD/MM/YYYY, rejects overflow dates', () => {
  assert.equal(parseDateValue('2026-12-27').toISOString().slice(0, 10), '2026-12-27');
  assert.equal(parseDateValue('27/12/2026').toISOString().slice(0, 10), '2026-12-27');
  assert.equal(parseDateValue('2026-02-31'), null);
  assert.equal(parseDateValue('not a date'), null);
  assert.equal(parseDateValue(''), null);
});

test('toNumber handles currency, thousands separators and percents', () => {
  assert.equal(toNumber('1,234.5'), 1234.5);
  assert.equal(toNumber('£99'), 99);
  assert.equal(toNumber('12%'), 12);
  assert.ok(Number.isNaN(toNumber('abc')));
  assert.ok(Number.isNaN(toNumber('')));
});

/* ---------------- Profiling ---------------- */

test('profileColumns computes numeric stats, missing and uniques', () => {
  const headers = ['date', 'region', 'orders'];
  const rows = [
    { date: '2026-12-01', region: 'North', orders: '10' },
    { date: '2026-12-02', region: 'North', orders: '20' },
    { date: '2026-12-03', region: 'South', orders: '' },
    { date: '2026-12-04', region: 'South', orders: '30' },
  ];
  const [date, region, orders] = profileColumns(headers, rows);
  assert.equal(date.type, 'date');
  assert.equal(date.minDate, '2026-12-01');
  assert.equal(date.maxDate, '2026-12-04');
  assert.equal(region.type, 'categorical');
  assert.equal(region.unique, 2);
  assert.deepEqual(region.topValues[0], { value: 'North', count: 2 });
  assert.equal(orders.type, 'number');
  assert.equal(orders.missing, 1);
  close(orders.missingPct, 25);
  assert.equal(orders.min, 10);
  assert.equal(orders.max, 30);
  close(orders.mean, 20);
  close(orders.median, 20);
  close(orders.std, Math.sqrt(200 / 3), 1e-9);
});

/* ---------------- Aggregation ---------------- */

test('aggregateByDate sums per day, sorts, and skips bad rows', () => {
  const rows = [
    { date: '2026-12-02', orders: '5' },
    { date: '2026-12-01', orders: '10' },
    { date: '2026-12-01', orders: '15' },
    { date: 'garbage', orders: '99' },
    { date: '2026-12-03', orders: 'n/a' },
  ];
  assert.deepEqual(aggregateByDate(rows, 'date', 'orders'), [
    { date: '2026-12-01', value: 25, count: 2 },
    { date: '2026-12-02', value: 5, count: 1 },
  ]);
  const means = aggregateByDate(rows, 'date', 'orders', 'mean');
  close(means[0].value, 12.5);
});

test('aggregateBySegment totals, shares and ordering', () => {
  const rows = [
    { region: 'North', revenue: '300' },
    { region: 'South', revenue: '100' },
    { region: 'North', revenue: '100' },
    { region: '', revenue: '100' },
  ];
  const segments = aggregateBySegment(rows, 'region', 'revenue');
  assert.equal(segments[0].segment, 'North');
  assert.equal(segments[0].value, 400);
  close(segments[0].sharePct, (400 / 600) * 100);
  assert.equal(segments[0].count, 2);
  close(segments[0].average, 200);
  assert.ok(segments.some((s) => s.segment === '(missing)'));
});

/* ---------------- Statistics ---------------- */

test('mean, median and stdDev on known values', () => {
  close(mean([1, 2, 3, 4]), 2.5);
  close(median([3, 1, 2]), 2);
  close(median([1, 2, 3, 4]), 2.5);
  close(stdDev([2, 4, 4, 4, 5, 5, 7, 9]), 2); // classic population-std example
});

test('linearRegression recovers a known slope and intercept exactly', () => {
  const xs = [0, 1, 2, 3, 4, 5];
  const ys = xs.map((x) => 3 * x + 7);
  const { slope, intercept, r2 } = linearRegression(xs, ys);
  close(slope, 3);
  close(intercept, 7);
  close(r2, 1);
});

test('linearRegression on noisy data matches hand-computed fit', () => {
  // Points (0,1) (1,2) (2,2) (3,3): slope 0.6, intercept 1.1
  const { slope, intercept, r2 } = linearRegression([0, 1, 2, 3], [1, 2, 2, 3]);
  close(slope, 0.6);
  close(intercept, 1.1);
  close(r2, 0.9);
  assert.throws(() => linearRegression([1], [2]), /at least 2/);
});

test('forecastSeries extrapolates the trend line', () => {
  const values = [10, 12, 14, 16, 18]; // slope 2, intercept 10
  const { slope, forecasts } = forecastSeries(values, 3);
  close(slope, 2);
  assert.deepEqual(forecasts.map((f) => f.value), [20, 22, 24]);
  assert.deepEqual(forecasts.map((f) => f.offset), [1, 2, 3]);
});

test('movingAverage is a trailing mean with null warm-up', () => {
  assert.deepEqual(movingAverage([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(movingAverage([5, 5, 5], 1), [5, 5, 5]);
  assert.throws(() => movingAverage([1, 2], 0), /positive integer/);
});

test('detectAnomalies finds a planted outlier and ignores flat series', () => {
  const values = [...Array(30).fill(100), 400]; // one huge spike
  const anomalies = detectAnomalies(values, 2.5);
  assert.equal(anomalies.length, 1);
  assert.equal(anomalies[0].index, 30);
  assert.ok(anomalies[0].zScore > 2.5);

  const dip = detectAnomalies([...Array(30).fill(50), 2], 2.5);
  assert.equal(dip.length, 1);
  assert.ok(dip[0].zScore < -2.5);

  assert.deepEqual(detectAnomalies([7, 7, 7, 7, 7], 2), []);
  assert.deepEqual(detectAnomalies([1, 100], 2), []); // too short
});

test('periodChange compares last window with the prior window', () => {
  // prior 7 days sum 70, last 7 days sum 84 → +20%
  const values = [...Array(7).fill(10), ...Array(7).fill(12)];
  close(periodChange(values, 7), 20);
  assert.equal(periodChange([1, 2, 3], 7), null);
});

test('computeKpis summarises a daily series', () => {
  const series = Array.from({ length: 14 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`,
    value: i < 7 ? 10 : 12,
    count: 1,
  }));
  const kpis = computeKpis(series, 7);
  assert.equal(kpis.total, 154);
  assert.equal(kpis.days, 14);
  assert.equal(kpis.max.value, 12);
  assert.equal(kpis.min.date, '2026-12-01');
  close(kpis.changePct, 20);
});

/* ---------------- Insights & report ---------------- */

test('generateInsights mentions trend, segments, anomalies and missing data', () => {
  const series = Array.from({ length: 20 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`,
    value: 100 + i * 5,
    count: 1,
  }));
  const insights = generateInsights({
    metric: 'revenue',
    segmentCol: 'region',
    series,
    segments: [
      { segment: 'North', value: 900, count: 10, average: 90, sharePct: 60 },
      { segment: 'South', value: 600, count: 10, average: 60, sharePct: 40 },
    ],
    anomalies: [{ index: 19, value: 195, zScore: 2.8 }],
    profile: [{ name: 'orders', missing: 2, count: 20, missingPct: 10 }],
    regression: { slope: 5, intercept: 100, r2: 0.9 },
    kpis: computeKpis(series, 7),
  });
  const text = insights.join('\n');
  assert.match(text, /Trend: revenue is rising/);
  assert.match(text, /"North" leads/);
  assert.match(text, /Concentration risk/);
  assert.match(text, /Anomalies: 1 day/);
  assert.match(text, /Data quality: column "orders" is missing 2/);
});

test('buildMarkdownReport contains KPIs, insights, segments and method note', () => {
  const series = [
    { date: '2026-12-01', value: 100, count: 2 },
    { date: '2026-12-02', value: 120, count: 2 },
  ];
  const report = buildMarkdownReport({
    generatedOn: '2026-12-27',
    sourceName: 'test.csv',
    rowCount: 4,
    metric: 'revenue',
    dateCol: 'date',
    segmentCol: 'region',
    kpis: computeKpis(series, 7),
    insights: ['Trend: revenue is rising.'],
    segments: [{ segment: 'North', value: 220, count: 4, average: 55, sharePct: 100 }],
    anomalies: [],
    series,
    profile: [{ name: 'revenue', type: 'number', missing: 0, missingPct: 0, unique: 4, min: 40, max: 70, mean: 55, median: 55, std: 11 }],
    forecast: forecastSeries([100, 120], 2),
    forecastPeriods: 2,
  });
  assert.match(report, /^# InsightBoard report/);
  assert.match(report, /## Key figures/);
  assert.match(report, /Total revenue \| 220/);
  assert.match(report, /template-generated/);
  assert.match(report, /No server, no LLM/);
  assert.match(report, /\| North \| 220 \| 100\.0% \|/);
  assert.match(report, /## Forecast \(linear regression\)/);
});

/* ---------------- Sample data ---------------- */

test('generateSampleData is deterministic: 90 days × 4 regions with planted anomalies', () => {
  const a = generateSampleData();
  const b = generateSampleData();
  assert.deepEqual(a, b);
  assert.deepEqual(a.headers, ['date', 'region', 'orders', 'revenue', 'support_tickets']);
  assert.equal(a.rows.length, 360);
  assert.equal(new Set(a.rows.map((r) => r.date)).size, 90);
  assert.equal(new Set(a.rows.map((r) => r.region)).size, 4);

  const daily = aggregateByDate(a.rows, 'date', 'revenue');
  assert.equal(daily.length, 90);
  const anomalies = detectAnomalies(daily.map((p) => p.value), 2.5);
  assert.ok(anomalies.length >= 1, 'planted promo spike should be detectable');

  const profile = profileColumns(a.headers, a.rows);
  assert.equal(profile.find((p) => p.name === 'date').type, 'date');
  assert.equal(profile.find((p) => p.name === 'region').type, 'categorical');
  assert.equal(profile.find((p) => p.name === 'revenue').type, 'number');
});
