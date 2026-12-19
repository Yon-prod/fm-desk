# FM Desk

A personal facilities-executive desk that works offline and installs like an app (PWA). Works without an account: data lives in your browser (IndexedDB). Optionally sign in (More > Cloud sync) to sync across devices through Supabase.

## What it does

- **Today**: routines with tick boxes that repeat daily, on chosen weekdays, or monthly. Day / Week / Month views. A "needs attention" list pulls overdue and soon-due items and expiring documents.
- **Notes**: rich editor with bold, italic, underline, strike, headings, bullet / numbered / tick lists, any custom text and highlight colour (recent colours remembered), tables with row/column tools, header row, cell colour and a column-sum row, date/time stamp, attached files and links to tracker items. Templates for site handover, defect log, bills, minutes.
- **Tracker**: Bills, POs, Invoices, Defects, Jobs, Contracts. Per-type status flow, due or expiry date, urgency badges (overdue, soon, ok), attachments, filters and search. Contracts warn at 90 / 30 days.
- **Vault**: attach PDFs and photos, view them inside the app (offline), search text inside PDFs. PDFs are read on-device to guess category (Invoice, PO, Contract, Quotation, Utility Bill, Licence/Cert, Insurance, Report) and pull reference no., vendor, amount, dates and expiry. One tap creates a tracker item from a document.
- **Backup**: export / import everything (including files) as one JSON file.

Scanned (image-only) PDFs have no text layer, so they are stored and viewable but not auto-read.

## Run locally

```
bash scripts/setup.sh          # builds ./dist (adds pdf.js and PNG icons)
python3 -m http.server -d dist 8080
```

Open http://localhost:8080 (a service worker needs http://localhost or https).

## Deploy on GitHub Pages

1. Repo **Settings > Pages > Build and deployment > Source: GitHub Actions** (one time).
2. Push to `main` (or run the "Deploy to GitHub Pages" workflow). It builds `dist` and publishes it.
3. Open the Pages URL on your phone and use "Add to Home Screen".

## Updating

Just push to `main`. The build stamps the commit id into the service worker, so each push is a new version. On the phone open **More > Check for update**; the app reloads itself on the new version (it also checks quietly each time it opens).

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css` | Shell and styling |
| `core.js` | Helpers, IndexedDB layer, routine rules, document analyser |
| `app.js` | All screens |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline and install |
| `scripts/`, `package.json`, `.github/workflows/pages.yml` | Build: fetches pdf.js (Apache-2.0), makes PNG icons, deploys to Pages |
