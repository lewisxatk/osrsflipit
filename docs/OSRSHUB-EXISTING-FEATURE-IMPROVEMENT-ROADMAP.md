# OSRS Hub — Existing feature improvement roadmap

Audit basis: source inspection of `src/main.jsx`, `src/CombatStudioPage.jsx`, `src/LevellingPage.jsx` on `feat/ivory-ink-design-system` at 2026-12-30. This is an improvement list, not a proposal to duplicate existing features.

## Existing feature inventory confirmed in source

OSRS Hub already contains: Alerts and alert rules; optional Discord DM notifications; Watchlists; Quick Tools Dock; Quick Profit Calculator; High Alcher / High Alch Finder; Smart Flip Finder; Market Radar, Market Pulse and Market Spotlight; Opportunity Feed and Price Drop Radar; Trading Terminal and mini price history; Historical Backtester; Flip Map; Finance Intelligence, portfolio and bankroll tracking; Dashboard and Dashboard Workspace; Command Palette; item search and context menu; item panel and full detail; multi-graph comparison; Volume Surge Screener; Market Opportunity Lab; Last Hour Scanner; Recipes and training comparisons; Money Makers; OSRS Brain / knowledge search / Intelligence Lab; Account Studio / Account Brain; Combat Studio / PVM intelligence / loot simulator; Quest Pathway / training planner; Data Control Centre.

## 20 high-value improvements to what already exists

### Quick access and navigation
1. **Make Quick Tools Dock contextual.** Keep the existing dock, but surface different relevant actions on Market, item details, Trading Terminal, Combat Studio and Account pages. Allow users to pin/hide actions; never add a permanent row of buttons.
2. **Upgrade the existing Command Palette.** Add grouped commands, recent destinations, item lookup, direct actions (open calculator, create alert, add to watchlist), keyboard shortcut hints, and fuzzy matching. Do not build a second command system.
3. **Make item context actions consistent.** Standardise the existing item context menu and full-detail panel so Add to Watchlist, Create Alert, Compare, Price History, High Alch and Copy Item Link are in predictable places.
4. **Add recently used tools to Quick Tools.** Record the user's last few tools locally and let them pin favourites; make this optional and privacy-respecting.

### Alerts and notifications
5. **Add alert rule templates.** One-click templates for price below/above, margin threshold, ROI threshold, volume surge, flip score and alch profit. Templates prefill the existing RuleModal; user confirms before saving.
6. **Add alert cooldown and deduplication.** Prevent repeated alerts for the same item/rule while the condition remains true; configurable quiet period and re-arm behaviour.
7. **Improve alert explanation.** Every alert should say what changed, observed value, target, timestamp, source/freshness and a direct action to inspect the item.
8. **Add alert folders and bulk controls.** Pause/resume, group, duplicate, edit and bulk-delete rules. Keep existing Discord frequency and sound preferences.
9. **Add notification delivery health.** Show whether browser tab monitoring, Discord connection and last delivery are healthy; clearly distinguish a rule trigger from a message successfully delivered.

### Watchlists and trading
10. **Upgrade Watchlists with saved views.** Save filters, sort order, columns and selected watchlist as a named view. Reuse existing watchlist data; do not create a second watchlist store.
11. **Add watchlist change summaries.** A compact daily/session summary of largest price, margin, ROI and volume changes, with stale-data warnings.
12. **Make Quick Profit Calculator item-aware.** When launched from an item, prefill current prices and tax assumptions; allow quantity, buy/sell price and nature rune costs where relevant.
13. **Make High Alch Finder more decision-ready.** Add filters for net profit after nature rune, GE buy price, GE limit capacity, ROI, volume and minimum confidence/freshness. Show capital required and estimated time-to-buy as estimates, not promises.
14. **Improve Smart Flip Finder evidence.** Explain its score using margin, ROI, liquidity, volatility, update age and buy-limit constraints; provide a confidence/freshness breakdown and explain why a result was filtered out.
15. **Add execution-aware trade tracking.** Connect existing flip log, portfolio and bankroll views into one trade lifecycle: planned, bought, partially sold, completed. Track actual quantities and realised profit separately from theoretical margin.

### Charts, analysis and research
16. **Standardise chart interaction.** Reuse one consistent chart toolbar, date-range controls, crosshair/tooltip style, annotation handling, expand/close behaviour and mobile gestures across Terminal, item history, backtester and comparison.
17. **Improve Historical Backtester transparency.** Show assumptions, data gaps, fee/tax treatment, slippage settings, sample size and out-of-sample caveats next to results. Never present historical outcomes as guaranteed forecasts.
18. **Make Market Radar and Opportunity Feed explainable.** Each signal should include the reason, time window, supporting metrics, risk flags and a link to the underlying price/volume chart.
19. **Add a compact data freshness layer.** Standardise source, last-updated time, stale status and fallback-source labels across price tables, alerts, alch finder, charts and combat item data.

### Personalisation and account workflows
20. **Make Dashboard Workspace genuinely personal.** Allow reorder, hide/show, compact/comfortable density and saved layouts (Trading, PvM, Skilling, Account). Preserve existing dashboard pins and cloud sync; provide reset-to-default.

## Delivery order

- Batch A: items 1–4 and 5–9 (quick access and alert quality).
- Batch B: items 10–15 (watchlist, alch and trade execution).
- Batch C: items 16–19 (charts, explainability and data trust).
- Batch D: item 20 (personal workspace polish).

## Engineering constraints

- Improve existing components and stores; do not create duplicate alerts, watchlists, calculators, command palettes or dashboards.
- Preserve existing APIs, calculations, Discord integration, D1/account sync and local storage keys.
- Add tests for behaviour and data freshness; avoid screenshot-only sign-off.
- Keep each feature optional and progressively disclosed; mobile-first and keyboard accessible.
- Clearly label estimates and never imply a price alert is guaranteed delivery.
