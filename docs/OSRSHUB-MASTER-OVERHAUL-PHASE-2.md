# OSRS Hub Master Overhaul — Phase 2: Graph Overhaul

**Branch:** feat/combat-studio-engine-intelligence  
**Rollback branch:** backup/pre-phase-2-graph-overhaul-2026-12-30  
**Baseline commit:** 90b2ceea029316296773ab419af2957d3793bfef

## Scope
Turn the existing OSRS trading charts into a professional market-analysis experience without replacing chart technology unless measured evidence justifies it. Preserve the existing Recharts implementation and user preferences while improving data integrity and interaction quality.

## Implemented in this pass
- Added a small chart-data engine that normalizes timestamped market observations, validates positive price values, normalizes volume, sorts samples chronologically and deterministically resolves duplicate timestamps.
- Retains missing buy/sell values as null instead of dropping one side of a timestamp. All Trading Terminal buy/sell line and area series and Item Analytics comparison lines explicitly break across missing observations. Tooltip values now show an em dash for missing observations and never interpolate or carry forward a neighbouring price.
- Added unit tests for ordering, duplicate handling, invalid data, missing series values and safe empty inputs. Added runtime regression coverage to ensure the Terminal tooltip cannot fabricate prices and every relevant series breaks across missing observations.
- Added a Recharts Brush navigator for selecting a visible time window, an explicit reset-zoom control, fullscreen chart expansion and CSV export of normalized observed history. CSV keeps missing buy/sell values blank rather than interpolating them.
- Added per-item chart annotations: users can label the latest observed sample, notes are persisted locally, rendered as chart reference markers and can be individually removed.
- Refined chart toolbar hierarchy and theme-aware control surfaces after live desktop/mobile inspection: compact wrapped control rows, consistent focus rings, no oversized white default buttons, fullscreen chart sizing, and 64px reserved space on narrow mobile widths so the floating quick calculator cannot cover the last chart action.
- Existing Trading Terminal timeframes, buy/sell toggles, volume bars, line/area modes, crosshair, colour preferences, comparison selection, historical replay and Item Analytics multi-graph views remain intact.
- Kept Recharts because it is already integrated and the current evidence does not justify a high-risk library replacement. A performance/feature comparison against Lightweight Charts remains a separate measured decision; do not replace the engine on assumption alone.

## Files
- src/chart-engine.js — new pure chart-history normalization helpers.
- src/main.jsx — normalizes Trading Terminal historical data and retry results; explicitly preserves chart gaps with connectNulls=false; derives margin series from normalized observations.
- tests/chart-engine.test.mjs — chart data integrity and CSV export tests.
- tests/terminal-runtime-regression.test.mjs — retained terminal control regression checks and added Brush/fullscreen/export/annotation coverage.
- docs/OSRSHUB-MASTER-OVERHAUL-PHASE-2.md — phase implementation and verification record.

## Preservation
No trading margin/ROI/tax calculations, market refresh cadence, API routes, account/OAuth flows, alerts, watchlists, scanner profiles, D1 schema or Combat Studio code were changed. Historical requests remain read-only.

## Final verification

- Final reviewed application source commit: `e197ff67464c14526cc189d1981eb46ed9d6d96c`.
- Latest responsive toolbar stylesheet/test/doc follow-up commit: `88a6e7ebc809d589a50f421cb03ff7fb1bb839da`.
- Latest GitHub Actions run #301: **SUCCESS** — [view run](https://github.com/lewisxatk/osrsflipit/actions/runs/52747565816).
- Regression suite: **177 passed, 0 failed**.
- Production build: **Vite 6.4.6 built successfully**.
- Wrangler dry-run using `wrangler.test.jsonc`: **passed**.
- Cloudflare Git integration branch preview: latest preview version 450, URL https://694718d7-osrsflipit.prices-app.workers.dev; source alias `feat-combat-studio-engine-intelligence`.
- Browser verification against the current preview:
  - Desktop 1440×1000: Trading Terminal renders; timeframe controls, buy/sell visibility, volume/grid, line/area, crosshair, reset zoom, CSV export, fullscreen, annotation entry and Brush are visible.
  - Mobile 390×844: Trading Terminal renders; chart controls wrap without being covered by the floating quick calculator after reserving toolbar space. Timeframe controls and mobile navigation remain available.
  - The final preview loads the app without the earlier recoverable React startup error. That temporal-dead-zone issue was caught during live preview inspection, fixed by moving the brush-reset effect after selected-item initialization, and guarded by a regression test.
- No production Worker deployment, production database migration or merge to `main` was performed.
- The dedicated `osrshubtest` Worker deployment step remains skipped because repository Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are not configured. The Wrangler dry run and branch preview do not constitute a deployment to `osrshubtest`.

## Remaining scope / sign-off boundary

- The current Recharts implementation was retained because it is integrated and the live preview handles the existing historical series. A controlled performance benchmark against Lightweight Charts on the same larger dataset has not been completed.
- Point annotations are implemented and persistent per item. Full freehand trendline/shape drawing tools are not implemented.
- The dedicated `osrshubtest` Worker has not been updated from this branch.
- Phase 2 is therefore **PARTIALLY COMPLETE**: the implemented chart improvements, automated tests, production build and current branch-preview desktop/mobile inspection pass, but the above benchmark, richer drawing tools and dedicated test-Worker deployment remain outstanding. Production remains untouched.
