# Shift absence calculator

This offline-first browser tool analyses shift labour costs, short-term absence patterns, and daily rest gaps using plain HTML, CSS, and JavaScript. It has no backend and needs no build step.

## Data and privacy

The calculator opens completely blank. Everything runs locally in your browser, with no accounts or tracking and nothing uploaded to any server.

The optional demo button generates random synthetic rows with generic IDs like `STAFF-01` purely so you can see how the calculator works. Those are not real workplace records. Clear the demo and paste or upload your own CSVs to get an accurate local breakdown, ideally using anonymised IDs rather than staff names.

## What it calculates

All of the calculations run in `workforce-engine.js`:

- Bradford Factor (`S^2 x D`) with configurable review bands
- Absence rate percentage
- Scheduled vs actual labour cost variance, including overtime multipliers and agency cover, worked out in integer pence to avoid floating-point rounding drift
- 11-hour daily rest-gap checks across consecutive shifts, including overnight shifts

## Outputs and exports

The browser view pairs summary KPI cards with Bradford Factor and labour-cost SVG charts, plus pre-sorted, accessible breakdown tables. Reports export as CSV or JSON.

## Project structure

- `index.html` holds the browser interface, CSV inputs, SVG charts, tables, and export controls.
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
