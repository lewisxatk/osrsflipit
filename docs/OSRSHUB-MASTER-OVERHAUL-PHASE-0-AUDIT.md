# OSRS Hub Master Overhaul — Phase 0 Audit & Baseline

**Audit date:** 2026-12-29  
**Repository:** `lewisxatk/osrsflipit`  
**Audited branch:** `feat/combat-studio-engine-intelligence`  
**Audited HEAD:** `532307f6c6b37df645f10356233e64da1c34942c`  
**Production branch:** `main`  
**Status:** Phase 0 baseline captured; implementation has not started.

## 1. Repository and branch state

- Repository is public and accessible; GitHub connection reports admin, maintain, pull and push permissions.
- Default branch is `main`.
- The development branch `feat/combat-studio-engine-intelligence` is 65 commits ahead of `main`, 0 behind at the time of audit.
- `main` HEAD: `be7fbe478a85f9789bdd3f96451384e7a137cd4f`.
- Development HEAD: `532307f6c6b37df645f10356233e64da1c34942c`.
- Development HEAD commit: “Apply OSRS Hub layout and spacing refresh”.
- Existing PR #27 is associated with the development branch and targets `main`. It was not modified or merged as part of Phase 0.
- A new rollback branch was created at the exact audited development HEAD:
  `backup/pre-osrshub-master-overhaul-2026-12-29`.
- GitHub's remote repository state was inspected. A remote API cannot reveal uncommitted changes in a user's local working directory; those remain outside this audit.

## 2. Runtime and build stack

From `package.json`:

- React `^18.3.1`, React DOM `^18.3.1`.
- Vite `^6.0.0`, React Vite plugin `^4.3.4`.
- Recharts `^2.15.0`.
- lucide-react `^0.468.0`.
- Package scripts: `dev`, `build`, `preview`, `test`, `test:worker`, `deploy`, `db:migrate`.
- Automated tests use Node's built-in test runner over `tests/*.test.mjs`.
- The production deployment command builds with Vite then deploys via Wrangler using `wrangler.jsonc`.

The current graph implementation imports Recharts components in `src/main.jsx`. Lightweight Charts is not currently listed as a dependency.

## 3. Styling and architecture findings

The app imports five large global stylesheets in sequence from `src/main.jsx`:

1. `src/styles.css` — approximately 328 KB.
2. `src/upgrade.css` — approximately 185 KB.
3. `src/osrshub2.css` — approximately 90 KB.
4. `src/watched-redesign.css` — approximately 108 KB.
5. `src/layout-refresh.css` — approximately 16 KB.

The source entry point is approximately 501 KB and contains the main React application and a substantial amount of page, state, data and UI logic. This creates a large change surface and makes a careful dependency/selector inventory important before Phase 1.

Confirmed observations:

- `watched-redesign.css` describes itself as a Watched-inspired test-build design system and defines a dark charcoal/warm-white/orange visual language.
- `layout-refresh.css` describes itself as a presentation-only layer and defines spacing, header, card and font tokens.
- Both are imported after the older global styles, so later rules can override earlier rules.
- `src/index.css` also exists but is not among the five imports shown at the top of `src/main.jsx`; its usage needs to be checked before any removal or consolidation.
- Combat Studio has its own stylesheets and component styles, including `combat-studio.css`, `combat-studio-v2.css`, `combat-studio-visual.css`, `combat-studio/live-calculation-panel.css` and `combat-studio/loadout-workbench.css`.
- The app uses global CSS selectors in large files. Phase 1 must map ownership and import order rather than deleting files based only on their names.

**Architecture decision for Phase 1:** establish tokens and shared components incrementally, migrate page groups deliberately, and remove old CSS only after proving that no active component depends on it. Do not attempt a risky one-shot CSS deletion.

## 4. Existing product and integration preservation map

The following capabilities are visible in the audited source tree, package scripts, app entry point and release documentation. This is an initial map, not a claim that every edge case has been manually exercised.

### Market and trading
- Existing market API base: `/api/prices`.
- Existing refresh constant in `src/main.jsx`: 90 seconds.
- Existing price/tax/margin/ROI and scanner logic is part of the main app.
- Trading Terminal release documentation records a primary item chart, time ranges, buy/sell historical observations, watchlist, scanner, sorting and filters.
- Historical strategy helpers are imported from `src/backtest.js`.
- Market Radar helpers are imported from `src/market-radar.js`.
- CSV market export logic exists in the main app.

### Accounts and persistence
- Discord OAuth login/logout is implemented through Worker API routes.
- Cloud data keys include profiles, columns, widths, detail tiles, filters, watchlists, alerts, rules, themes, chart settings, flip log, bankroll, portfolio, dashboard pins, loadout data and terminal profiles.
- Existing cloud sync helpers collect and apply these keys.
- D1 migrations are present in `migrations/`; Phase 0 did not run or modify migrations.

### Alerts and Discord
- Alert rules and notification history are present.
- Discord notification connection, frequency, test, check and disconnect actions are present in the main app.
- Worker and Discord code are outside the scope of Phase 0 changes.

### Other product areas
- Combat Studio is a lazy-loaded page component.
- Levelling page is imported by the main app.
- Combat Studio has dedicated engine adapters, builders, optimizer, runtime client and regression tests.
- Additional app routes and page state are embedded in the large `src/main.jsx`; a full route-to-component inventory remains a Phase 1 audit task.

## 5. Existing test and CI baseline

GitHub Actions workflow: `.github/workflows/validate.yml`.

The workflow runs on pushes to `main` and `feat/combat-studio-engine-intelligence`, and on pull requests targeting `main`.

The latest verified run inspected for the audited HEAD:

- Workflow: “Validate OSRS Hub”.
- Run: #167.
- Run ID: `52636936428`.
- Head SHA: `532307f6c6b37df645f10356233e64da1c34942c`.
- Status: completed.
- Conclusion: success.
- Jobs: setup, checkout, Node setup, dependency install, regression tests, production build, archive packaging and artifact upload all completed successfully.

This is a successful CI baseline for the audited commit. It is not a substitute for rerunning CI after future changes.

## 6. Cloudflare deployment baseline

The repository's `wrangler.jsonc` identifies the production Worker name as `osrsflipit`, with assets, a D1 binding and a scheduled trigger. The production public origin in the config is `https://osrsflipit.prices-app.workers.dev`.

Cloudflare API inspection confirmed:

- Production Worker `osrsflipit` latest listed deployment: 2026-11-03.
- Test Worker `osrshubtest` latest deployment: 2026-12-14.
- The active test deployment has a version-specific preview URL:
  `https://31e00875-osrshubtest.prices-app.workers.dev`.
- The test Worker has its own D1 binding named `osrshubtest-db`; do not assume it is the production database.
- The test Worker has a workers.dev hostname `osrshubtest.prices-app.workers.dev`.

**Important limitation:** Cloudflare's deployment record confirms the test Worker and preview version exist, but this audit did not prove that the deployed Worker source exactly corresponds to GitHub HEAD `532307f...`. Do not assume that pushing a branch automatically updates this Worker. A deployment-to-commit mapping and live visual smoke test are still required before claiming the preview contains the audited source.

## 7. Baseline risks and Phase 1 priorities

1. Five sequential global CSS files create a high risk of specificity and override interactions.
2. The main React entry file is very large; route and component ownership should be documented before structural changes.
3. Existing design layers have different visual directions: the Watched-inspired system is a fixed dark design, while layout refresh introduces a separate token layer. Phase 1 must reconcile these with the existing Aurora, Graphite and Light preferences instead of accidentally disabling them.
4. `src/index.css` is present but not in the visible main import list; verify whether it is imported indirectly or unused before touching it.
5. Combat Studio's own CSS and lazy-loaded components need separate treatment so a global design-system migration does not regress it.
6. Production and test Workers are distinct. Database bindings and deployment state must be protected.
7. The GitHub Actions baseline is green, but the user-facing test preview was not visually inspected in a real browser during this audit.

## 8. Phase 0 completion record

- [x] Repository and permissions inspected.
- [x] Default branch and development branch identified.
- [x] Development branch compared with main.
- [x] Audited source tree and major styling layers inspected.
- [x] Package scripts and dependencies inspected.
- [x] Existing CI workflow and latest run inspected.
- [x] Cloudflare production and test Worker deployment records inspected.
- [x] Rollback branch created at audited development HEAD.
- [x] Existing product/integration preservation map recorded.
- [ ] Full interactive browser screenshot baseline at agreed desktop/tablet/mobile widths — not available through the connected GitHub/Cloudflare inspection tools used in this phase.
- [ ] Confirm exact GitHub commit represented by the deployed test Worker — not exposed by the deployment metadata inspected.
- [ ] Local uncommitted working-tree state — cannot be inspected through GitHub remote APIs.

**Phase 0 result:** PARTIALLY COMPLETE. Repository, backup, source, CI and Cloudflare baselines are captured. The remaining browser visual baseline and exact deployed-source mapping are explicit verification tasks, not assumed complete.

## 9. Rollback

The audited development state is preserved by branch:

`backup/pre-osrshub-master-overhaul-2026-12-29`

Target SHA:

`532307f6c6b37df645f10356233e64da1c34942c`

No application code, Worker code, database migration or production deployment was changed during this audit.


## 10. Follow-up verification (2026-12-30)

### CI for the audit commit

The workflow triggered by the audit-document commit has now completed:

- Run #169, ID `52640694995`.
- Commit: `23aec14f4793d5c271f244fa836a782e74d808af`.
- Conclusion: **success**.
- Regression tests, production build and versioned ZIP packaging all completed successfully.
- A versioned build artifact was uploaded: `osrshub-23aec14f4793d5c271f244fa836a782e74d808af-build-zips`.

### Live mobile visual baseline

Cloudflare Browser Rendering successfully captured a live screenshot of the active test preview at **390 × 844 CSS pixels**, mobile emulation enabled.

Visual observations from the screenshot:

- Mobile layout is present and the bottom navigation is visible with Home, Market, Trading, Account and Menu.
- The dashboard uses a dark charcoal/green palette with orange accents, bordered panels and a two-column metric-card layout.
- The hero heading wraps into a compact mobile composition and its two primary actions remain visible.
- The top utility/header row is compressed into logo, search and utility controls.
- The mobile view shows no obvious horizontal page overflow in the captured viewport.
- The first viewport is visually coherent, but some micro-labels and utility labels are small at phone width and should be assessed during the later responsive design phase.
- This screenshot is a baseline of the currently deployed test preview, not of the latest development commit.

A desktop screenshot and tablet screenshot were not successfully obtained in this verification session because Cloudflare Browser Rendering returned HTTP 429 rate-limit responses after the successful mobile capture. They remain unverified; no claim is made that all three responsive sizes were visually inspected.

### Test deployment source mapping

The Cloudflare API confirms that the active `osrshubtest` deployment was created **2026-12-14T14:05:34Z**, using version `31e00875-d6f9-4f14-95a4-f3483b2dc5ca` (version number 38).

The audited GitHub development commit `532307f6c6b37df645f10356233e64da1c34942c` and the Phase 0 audit commit `23aec14f4793d5c271f244fa836a782e74d808af` were created on **2026-12-29**. The Cloudflare version metadata does not contain a `workers/commit_sha` annotation.

**Conclusion:** the active test deployment predates the audited development commits by approximately 15 days. It cannot be treated as a deployment of the audited HEAD. The test Worker must be deployed from the intended development commit before it can serve as the Phase 1 visual verification target. No deployment was triggered in this audit.

### Final Phase 0 status

- Repository, branch, backup, codebase, CI and Cloudflare baselines: complete.
- CI for the Phase 0 audit commit: passed.
- Mobile visual baseline: captured and inspected.
- Desktop and tablet visual baselines: outstanding due Cloudflare Browser Rendering rate limiting.
- Exact deployment-to-commit match: resolved as **not matching / not proven**; the active deployment is stale and predates the audited commits.

**Phase 0 remains PARTIALLY COMPLETE** until desktop and tablet visual baselines are captured and the intended test commit is deployed and verified. This is an evidence-based hold, not a code implementation failure.


### Final follow-up (2026-12-30, latest check)

- Workflow run #171, ID `52641971239`, for commit `5ef55f8e52130b34e46baa47385c7beab13a4db8`, completed with conclusion **success**. The audit documentation update therefore passes the repository's regression-test, build and packaging workflow.
- The deployment configuration was re-checked. The repository's `npm run deploy` script invokes Wrangler with the root `wrangler.jsonc`, which names the production Worker `osrsflipit` and production D1 database `osrshub-accounts`. It is not safe to use for a test deployment.
- No dedicated test deploy script or test-specific Wrangler configuration is present in the inspected branch. The connected execution environment does not have a checked-out repository/build directory, so a verified build bundle cannot be uploaded to `osrshubtest` from this session without first establishing a safe source/build handoff. No production command was run and no Worker or database was modified.
- A further attempt to capture a tablet screenshot received Cloudflare Browser Rendering HTTP 429. Desktop/tablet visual evidence therefore remains outstanding.

**Current disposition:** CI is green, but Phase 0 is not signed off. Remaining closure work is (1) add a separate test-only deployment path with explicit `osrshubtest` and test D1 bindings, then deploy the audited development commit and verify its `workers/commit_sha`; and (2) capture desktop/tablet screenshots after the Browser Rendering rate limit clears. Production remains untouched.


### Final follow-up (2026-12-30, test deployment path)

- Added `wrangler.test.jsonc`, explicitly targeting Worker `osrshubtest`, its separate D1 database, test origin and `./site` assets. The production `wrangler.jsonc` was not changed.
- Added `npm run deploy:test`, which builds then deploys using only `wrangler.test.jsonc`. The existing `npm run deploy` production command remains unchanged.
- Added a CI dry-run validation of the test Worker configuration. Workflow run #178, ID `52643654751`, for commit `0bd89c8e70f6c89eb29a2ad59b93bc4e2e646de7`, completed with conclusion **success**. Its steps explicitly show regression tests, production build and “Validate isolated test Worker deployment (dry run only)” all passed.
- This proves the test config is syntactically accepted by Wrangler's deployment dry run. It does **not** prove a live deployment succeeded. No live deployment has been performed in this session, and the active test Worker remains the previously observed older deployment until a live deploy is confirmed.
- The development branch now has a safe, separate test deployment command. A live deployment still requires a runner with Cloudflare deployment credentials; CI currently validates only the dry run. Production remains untouched.

**Updated closure status:** code/config preparation and CI validation are complete. Phase 0 is still not signed off because live deployment to the test Worker, commit/version verification, and desktop/tablet browser screenshots remain outstanding. Mobile baseline is captured.