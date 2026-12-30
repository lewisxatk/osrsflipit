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
- Refined chart toolbar hierarchy and theme-aware control surfaces after live desktop/mobile inspection: compact wrapped control rows, consistent focus rings, no oversized white default buttons, and fullscreen chart sizing.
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
Record the final GitHub Actions workflow, exact commit, test totals and browser evidence after implementation. No test Worker or production deployment should be claimed from a dry run. Production deployment and merge to main are out of scope.
