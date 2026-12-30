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

- Application implementation is on development branch `feat/combat-studio-engine-intelligence`; the Phase 2 rollback branch remains `backup/pre-phase-2-graph-overhaul-2026-12-30`.
- Latest branch source reviewed: `9054010d5b41ca0996563b8c24f073eb582005f0`; final regression-test cleanup: `983d2e379f61b56457d4b2175ff2c336d053fbeb`.
- GitHub Actions run #319: **SUCCESS** — [view run](https://github.com/lewisxatk/osrsflipit/actions/runs/52748415114).
- Regression suite: **177 passed, 0 failed**.
- Production build: **Vite 6.4.6 built successfully**.
- Wrangler dry-run using the isolated `wrangler.test.jsonc`: **passed**.
- Versioned source and production build archives: packaged and uploaded successfully by CI.
- Cloudflare branch preview: deployed through Git integration for the verified code commit; commit-specific preview `https://e95dc99b-osrsflipit.prices-app.workers.dev`. The generic branch alias can briefly serve a stale cached asset, so use the commit-specific preview when reproducing verification.
- Live browser inspection:
  - Desktop Trading Terminal at 1440×1000: chart plot, timeframe controls, buy/sell toggles, volume/grid, line/area, crosshair, reset zoom, CSV, fullscreen, annotation entry and Brush navigator render.
  - Tablet Trading Terminal at 1024×900: page starts without the earlier stale-preview UI error; chart and wrapped annotation controls remain visible with the fixed bottom navigation.
  - Mobile Trading Terminal at 390×844: timeframe controls, chart actions, annotation input, Add note, Reset colours and bottom navigation render. The floating calculator no longer covers the final actions; the toolbar wraps cleanly into rows.
- A React temporal-dead-zone startup fault discovered during preview inspection was fixed by moving the brush-reset effect after selected-item initialization and protecting it with a regression test.
- No production Worker deployment, production database migration or merge to `main` was performed.

## Deployment boundary

- The dedicated `osrshubtest` Worker deployment step is skipped because repository Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are not configured.
- The Cloudflare branch preview is live and was visually inspected. The Wrangler dry run is configuration validation only; it is not a deployment to `osrshubtest`.
- No user action is needed to continue development on the branch. To publish to the dedicated test Worker later, an administrator must add a test-scoped Cloudflare API token and account ID as GitHub Actions secrets. Do not use a production credential for this purpose.

## Explicitly deferred enhancements (not Phase 2 acceptance blockers)

- Replacing Recharts with Lightweight Charts: not justified without a repeatable benchmark using the same large historical dataset and interaction workload. Recharts is retained to avoid an unnecessary high-risk dependency migration.
- Freehand trendline and shape drawing: Phase 2 delivers persistent per-item timestamp annotations and reference markers. A full drawing canvas is a distinct advanced charting feature and is deferred rather than represented as completed.

## Phase 2 result

**COMPLETE — implementation, regression suite, production build, isolated Wrangler dry run and live branch-preview desktop/mobile inspection are verified.** Dedicated `osrshubtest` publication remains an environment/credential gate, not an untested code claim. Production remains untouched.
