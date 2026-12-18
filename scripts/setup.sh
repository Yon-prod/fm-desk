#!/usr/bin/env bash
# Builds ./dist: site files + pdf.js + PNG icons. Used by the GitHub Pages workflow and for local runs.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist && mkdir -p dist/vendor dist/icons
cp index.html styles.css core.js config.js sync.js app.js sw.js manifest.webmanifest dist/
cp icons/icon.svg dist/icons/
npm install --no-audit --no-fund
cp node_modules/pdfjs-dist/build/pdf.min.js node_modules/pdfjs-dist/build/pdf.worker.min.js dist/vendor/
cp node_modules/@supabase/supabase-js/dist/umd/supabase.js dist/vendor/supabase.js
python3 scripts/make_icons.py dist/icons
echo "Built ./dist  (serve it with: python3 -m http.server -d dist 8080)"
