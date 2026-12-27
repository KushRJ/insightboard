# InsightBoard

**Reporting automation in your browser.** Upload or paste a CSV and InsightBoard profiles it,
builds KPI cards, charts the trend with a forecast, flags anomalies, breaks the metric down by
segment, writes insights and exports a Markdown report.

> **Statistics in your browser — no server, no API keys.** Everything runs client-side in
> vanilla JavaScript. Your data never leaves the tab.

Part of [Kush Jain's portfolio](https://kushrj.github.io) — Data Scientist working on GenAI,
search/NLP and reporting automation (Grafana/CI-CD pipelines that eliminated 100% of daily
manual reporting). InsightBoard is the zero-cost, static-site distillation of that idea: the
daily report, generated automatically, with no infrastructure to run.

## The problem

Daily operational reporting is usually a person opening a spreadsheet, pivoting by region,
eyeballing the trend, hunting for spikes and writing three bullet points for a stakeholder.
It is slow, inconsistent and quietly error-prone. InsightBoard automates that exact loop —
profile → aggregate → trend → anomalies → segments → narrative → export — in the browser,
so a CSV export becomes a board-ready summary in seconds.

## Features

- **Bring your own data** — upload a CSV file or paste CSV text; or explore the bundled,
  deterministic sample dataset (90 days × 4 regions of fictional orders / revenue /
  support tickets, with a planted promo spike and outage dip).
- **Automatic data profiling** — inferred column types (date / number / categorical / text),
  missing values, unique counts, min / max / mean / median / standard deviation, top values
  and date ranges.
- **KPI cards** — totals, daily average and median, best day, and period change
  (last 7 days vs the prior 7 days).
- **Time-series chart** — hand-rolled canvas (no chart library), with a dashed
  linear-regression forecast for the next 7/14/30 days and a toggleable 7-day moving average.
- **Anomaly detection** — z-score flagging (threshold selectable: 2.0 / 2.5 / 3.0), marked on
  the chart and listed in a table with direction (spike/dip).
- **Segment breakdown** — bar chart plus table (value, share %, rows, average per row) for any
  categorical column such as region or channel.
- **Auto-generated insights** — trend direction and slope, momentum, best/worst segment,
  concentration risk, anomalies, volatility and missing-data warnings. Honestly labelled as
  template-generated: deterministic sentences filled with computed statistics, **no LLM**.
- **Export** — download a full Markdown report (KPIs, insights, segments, forecast, anomalies,
  column profile) or copy a short summary to the clipboard.
- **Production polish** — input validation with friendly errors (bad CSV, unclosed quotes, no
  date/numeric columns), empty states, responsive layout, keyboard-accessible controls with
  labels, focus styles and `aria-live` regions, semantic HTML, and a data-table alternative
  for every chart.

## Honest technique notes

| Piece | Technique | Limitation |
| --- | --- | --- |
| CSV parsing | Hand-written state machine (quoted fields, embedded commas/newlines, `""` escapes, CRLF, BOM) | Comma delimiter only; ragged rows are padded, not rejected |
| Type inference | ≥80% of present values must parse as date/number | Ambiguous slash dates are read as DD/MM/YYYY |
| Forecast | Ordinary least-squares linear regression on the day index | Straight-line only — no seasonality, no confidence intervals. R² is shown so you can judge it |
| Anomalies | Z-score vs series mean/std (population) | Sensitive to trend and to the outliers themselves; a robust median/MAD variant is on the roadmap |
| Insights | Deterministic templates over the computed statistics | No LLM, no causal claims — it describes, it does not explain *why* |

## Architecture

Pure logic is separated from DOM code so the analytics are unit-testable in Node with no
browser and no build step.

```mermaid
flowchart LR
    subgraph Input
        A[CSV upload / paste] --> P
        B[Bundled sample data<br/>seeded, deterministic] --> P
    end
    subgraph Core["js/analytics-core.js — pure, tested"]
        P[parseCSV] --> PR[profileColumns]
        PR --> AG[aggregateByDate /<br/>aggregateBySegment]
        AG --> ST[linearRegression · forecast<br/>movingAverage · z-score anomalies]
        ST --> IN[generateInsights<br/>template-generated]
        IN --> MD[buildMarkdownReport]
    end
    subgraph UI["Browser UI"]
        APP[js/app.js<br/>DOM wiring, validation] --> CH[js/charts.js<br/>hand-rolled canvas]
        APP --> DOM[KPI cards · tables ·<br/>insights · export]
    end
    Core --> APP
```

```
insightboard/
├── index.html                  # semantic page shell
├── css/styles.css              # dark portfolio theme, violet/amber accents
├── js/
│   ├── analytics-core.js       # pure logic: CSV, profiling, stats, insights, report
│   ├── charts.js               # hand-rolled canvas line/bar charts (HiDPI aware)
│   └── app.js                  # DOM wiring, state, export
├── tests/
│   └── analytics-core.test.js  # node --test unit tests
└── .github/workflows/
    ├── ci.yml                  # run tests on push / PR
    └── pages.yml               # deploy to GitHub Pages
```

## Run locally

No build step and no dependencies. ES modules just need to be served over HTTP:

```bash
git clone https://github.com/KushRJ/insightboard.git
cd insightboard
python3 -m http.server 8000
# then open localhost:8000 in your browser
```

## Tests

```bash
node --test
```

24 tests cover the CSV parser (quoted commas, embedded newlines, escaped quotes, CRLF/BOM,
ragged rows, error cases), type inference, profiling, aggregation, regression against known
slope/intercept, forecasting, moving averages, planted-outlier anomaly detection, period
change, insights, the Markdown report and sample-data determinism. CI runs the same command
on every push and pull request.

## Deploy to GitHub Pages

The included `.github/workflows/pages.yml` deploys the static site automatically:

1. Push this repository to GitHub.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Push to `main` — the workflow uploads the site with `actions/upload-pages-artifact` and
   publishes it with `actions/deploy-pages` (permissions: `pages: write`, `id-token: write`,
   environment: `github-pages`).

Hosting cost: **£0**. There is no backend, database or API key to pay for or leak.

## Privacy

Files are read with the browser File API and analysed in memory. Nothing is sent over the
network, stored in cookies/local storage, or tracked. Refreshing the page forgets your data.
The only external links on the page point to the GitHub repository and the portfolio site.

## Production upgrade path

This static app is deliberately the smallest honest version of a production reporting system.
In production, the same stages become:

1. **Scheduled pipelines** — Airflow/cron (or a CI schedule) ingesting source systems into a
   warehouse on a cadence, replacing manual CSV exports, with data-quality checks (freshness,
   null rates, schema drift) gating each run.
2. **Grafana / BI layer** — the KPI cards and trend charts become live Grafana or BI dashboards
   over the warehouse, with alerting wired to the anomaly detector (Slack/email when a z-score
   breaches threshold) instead of a human checking each morning.
3. **Stronger statistics** — seasonal decomposition (STL), robust anomaly detection
   (median/MAD, isolation forests), and probabilistic forecasting (Prophet/ARIMA/gradient
   boosting) with backtested accuracy, replacing the straight-line baseline.
4. **LLM narrative generation** — an LLM writing the stakeholder summary *grounded in the same
   computed statistics* (the numbers stay deterministic and auditable; the model only phrases
   them), with the template version as a fallback. This is the pattern behind GenAI reporting
   automation that removes daily manual reporting entirely while keeping figures trustworthy.

## Roadmap

- [ ] Robust anomaly detection (median absolute deviation) alongside z-score
- [ ] Seasonality-aware forecast (day-of-week decomposition) with prediction intervals
- [ ] Multi-metric comparison and dual-axis overlay
- [ ] Delimiter sniffing (semicolon/tab CSVs) and Excel `.xlsx` import
- [ ] Shareable, URL-encoded analysis state (still no server)

## License

[MIT](LICENSE) © 2026 Kush Jain
