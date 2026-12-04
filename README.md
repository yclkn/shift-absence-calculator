# Shift absence calculator

This offline-first browser tool works out shift labour costs, short-term absence patterns, and daily rest gaps using plain HTML, CSS, and JavaScript. It has no backend and needs no build step.

## Data and privacy

The calculator opens completely blank. Everything runs locally in your browser, with no accounts or tracking and nothing uploaded to any server.

The optional demo button generates random placeholder shifts, absences, and made-up hourly pay rates under generic IDs like `STAFF-01` purely so you can see how the tool behaves. Those are not real workplace or pay records. Clear the demo and enter or upload your own data to get an accurate local breakdown, ideally using anonymised IDs rather than staff names.

## Ways to enter data

A built-in 30-second guide at the top of the page explains how each number works in plain English before you enter anything. From there, you can work in two ways:

- Use the Quick check tab with no CSV needed. Test one person's Bradford Factor straight away, or add individual shift and absence rows one by one to see the full breakdown update immediately.
- Switch to the bulk CSV tab to paste rows, upload local `.csv` files, or download blank header-only `.csv` templates ready for Excel.

Pay rates are optional. Labour costs only calculate when you enter hourly pay rates, either as optional default rates in Quick check or inside the Shift CSV (`hourly_rate_gbp` and `agency_rate_gbp`). Leave pay rates blank in Quick check (or enter `0` in CSV) if you only want to track hours, absence rates, Bradford Factor, and 11-hour rest gaps without £ figures.

## What it calculates

All calculations run in `workforce-engine.js`, with UK defaults active out of the box (11-hour daily rest and illustrative Bradford bands of 51, 125, and 400) inside a collapsible settings panel:

- Bradford Factor (`S^2 x D`) with configurable review bands
- Absence rate percentage across the team size and period working days
- Planned vs actual labour cost variance, including overtime multipliers and agency cover, worked out in integer pence to avoid floating-point rounding drift
- 11-hour daily rest-gap checks across consecutive shifts, including overnight shifts crossing midnight

## Outputs and exports

Results open with a plain-English summary covering absences, rest gaps, and labour spend in normal manager terms. Below that sit summary KPI cards, Bradford Factor and labour-cost SVG charts (with a footnote showing the average hourly rate used), and pre-sorted, accessible breakdown tables. Reports export locally as CSV or JSON.

## Project structure

- `index.html` holds the browser interface, Quick check forms, CSV inputs, blank templates, SVG charts, tables, and export controls.
- `workforce-engine.js` handles the workforce maths and rest-gap checks.
- `tests/workforce-engine.test.mjs` runs the automated test suite.
- `.gitignore` keeps local untracked files out of Git.

## How to run it

Open `index.html` directly in your browser. If you prefer a local web server, start one from the project folder:

```bash
python3 -m http.server 8000
```

Run the automated tests with Node:

```bash
node --test tests/workforce-engine.test.mjs
```

## Disclaimer

This is a planning and analytical calculator only. It is not legal or HR advice, so always check thresholds against your own policies and current UK employment regulations on GOV.UK.
