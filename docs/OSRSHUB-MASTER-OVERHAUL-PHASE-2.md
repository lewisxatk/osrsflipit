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
- Refined chart toolbar hierarchy and theme-aware control surfaces after live desktop/mobile inspection: compact wrapped control rows, consistent focus rings, no oversized white default buttons, fullscreen chart sizing, and reserved space so the floating quick calculator cannot cover the last mobile chart action.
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

## Verification

- Final branch head at last successful CI run: `5504cb48c300f001668e84f5faa1d5b36c8c77e0`.
- GitHub Actions run #288: **SUCCESS** — [view run](https://github.com/lewisxatk/osrsflipit/actions/runs/52746839136).
- Regression suite: **175 passed, 0 failed**.
- Production bundle: **Vite 6.4.6 built successfully**.
- Isolated test Worker Wrangler dry-run: **passed**.
- Test Worker deployment step: **skipped**, because `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are not configured in repository Actions secrets.
- Cloudflare branch preview: commit preview for the development branch was published by Cloudflare Git integration; branch preview URL: https://feat-combat-studio-engine-intelligence-osrsflipit.prices-app.workers.dev.
- Browser inspection: live Trading Terminal desktop preview inspected at 1440×1000. Verified chart plot, timeframe controls, buy/sell toggles, volume/grid, line/area, crosshair, reset zoom, CSV, fullscreen control and Brush navigator are visible and laid out cleanly. The toolbar was refined after the first inspection to remove oversized white button styling and improve wrapping.
- Mobile Trading Terminal preview inspected at 390×844 before the final toolbar refinement; responsive stacking, chart heading, timeframe controls and bottom navigation rendered. A second post-refinement mobile screenshot was rate-limited by Cloudflare Browser Rendering, so the final mobile annotation input/control spacing is not separately visually signed off.
- Latest branch commit includes saved per-item chart annotations and tests. The latest Cloudflare preview build for commit `5504cb48` was still marked in progress at the last check; the previous preview version was visually inspected. Do not claim the final annotation UI is live until Cloudflare reports that build complete.
- The dedicated `osrshubtest` Worker has not been updated by this workflow. A dry run is not a live deployment.
- No production Worker deployment, `main` merge or D1 migration was performed.

## Outstanding verification gates

1. Confirm Cloudflare Git integration finishes publishing the latest `5504cb48` commit preview, then inspect the annotation controls in the live browser.
2. Capture a final mobile viewport after the toolbar refinement and annotation controls.
3. Deploy to the dedicated `osrshubtest` Worker only after the required test-only Cloudflare Actions secrets are configured.

The implementation and automated CI checks are green. Phase 2 remains **PARTIALLY COMPLETE** until these live preview/test-environment gates are closed.
