# OSRS Hub Master Overhaul — Phase 1

**Branch:** `feat/combat-studio-engine-intelligence`  
**Pre-completion baseline:** `901d7c2dd40db5063faf1905fffd14f9ea4a3e82`  
**Rollback branch:** `backup/pre-phase-1-completion-2026-12-30`  
**Scope:** Shared design system, global styling pipeline, navigation, appearance and responsive UI foundations.

## Phase 1 deliverables

### Navigation and information architecture

- Rebuilt the desktop primary navigation as a semantic navigation landmark with shorter, clearer destinations: Home, Trading, Account, Combat and Tools.
- Kept the desktop workspace sidebar for broader navigation and tool discovery.
- Added explicit active-route indicators and accessible `aria-current` state to primary links, sidebar links and mobile destinations.
- Rebuilt the mobile More panel as React-controlled state rather than direct DOM class mutation; included Combat Studio and existing tools.
- Added clear dismissal behaviour for menus and popovers: click-away, Escape and route navigation.
- Preserved all existing route slugs and the hidden/directly routable destinations. No route renames or route deletions were made.
- Preserved global item search, notifications, calculator, Discord sign-in and refresh controls in the desktop shell.

### Appearance and theme behaviour

- Replaced the hard-coded Watched-only state with validated React state backed by the existing `osrsflipit-theme` preference.
- Added an accessible Appearance chooser with Watched, Graphite, Aurora and Void options, descriptions, swatches and pressed-state feedback.
- Applied the saved theme before first paint in `index.html` to avoid a visible theme flash.
- Preserved the existing `osrshub-theme` / `osrsflipit-theme` persistence effects and cloud sync path.
- Kept Watched as the default for new users and invalid stored values.

### Global style architecture and shared UI language

- Added `src/design-system.css` as the single global stylesheet entry point.
- Preserved the exact historical cascade order of `styles.css`, `upgrade.css`, `osrshub2.css`, `watched-redesign.css` and `layout-refresh.css`. Vite resolves the ordered CSS imports into the app's built stylesheet.
- This is a safe consolidation of the global import/cascade boundary, not a destructive removal of legacy page rules. The large legacy sheets remain separate source layers while selector ownership and page dependencies are migrated; physically merging or deleting them without a complete migration would risk regressions.
- Expanded `layout-refresh.css` into the final shared presentation layer for header navigation, dropdowns, appearance menu, sidebar, mobile navigation, page headings, buttons, inputs, cards, tables, dialogs, notifications, empty/loading states and focus behaviour.
- Added tablet and mobile breakpoints, reduced-motion handling and forced-colour focus styling.
- Existing React page components and their class contracts are retained. No parallel set of unused UI components was introduced.

## Files changed

- `src/main.jsx` — global stylesheet entry point; accessible navigation landmarks and active states; theme state, appearance selector and menu lifecycle; React-controlled mobile navigation.
- `index.html` — safe pre-paint restoration of a validated saved theme.
- `src/layout-refresh.css` — responsive navigation and shared component presentation layer.
- `src/design-system.css` — new ordered global stylesheet entry point.
- `tests/phase1-design-system.test.mjs` — new Phase 1 design-system/navigation contract tests.
- `tests/r40-workspaces.test.mjs` — updated Combat Studio route assertion for the new shortened navigation labels and dedicated tools destinations.
- `tests/r44-redesign.test.mjs` — updated navigation regression assertions for the new desktop primary nav.
- `tests/r49-terminal-frost-opera.test.mjs` — replaced the obsolete Watched-only lock assertion with saved multi-theme persistence and pre-paint restoration checks.
- `.github/workflows/validate.yml` — optional test-only Worker deployment on development-branch pushes when both Cloudflare secrets are configured.

## Preservation and regression scope

No market price formulas, margin/tax calculations, item data, charts, trading logic, API routes, D1 schema, Discord OAuth logic, account data formats, Combat Studio calculations or business logic were intentionally changed. Existing route names and destinations are preserved; only visible labels and menu interaction semantics are improved.

The full existing regression suite remains the main preservation gate. New Phase 1 tests cover the stylesheet entry point, appearance preference validation, primary/sidebar/mobile active states, accessible menus and accessibility CSS contracts.

## Deployment safety

- The test deployment command remains `npm run deploy:test`, which explicitly uses `wrangler.test.jsonc`.
- CI now deploys only on a push event and only when both `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets are configured.
- The Worker target and database are the isolated test resources. No D1 migration is run by this workflow.
- The production `deploy` script and `main` branch are not used by Phase 1.

## Visual verification

A final browser inspection must use the test Worker version built from the current Phase 1 commit. A stale test Worker or a successful Wrangler dry-run is not visual sign-off. Desktop, tablet and mobile should be checked for clipped navigation, overlap, horizontal overflow, correct active states and correct theme restoration.

## Acceptance record

- Implementation: complete in the development branch.
- Regression/build: pending the newest CI run.
- Test Worker deployment: conditional on the repository's Cloudflare Actions secrets; verify the resulting Worker version and commit annotation before treating as deployed.
- Browser visual verification: pending a test deployment built from the final Phase 1 source.
- Production deployment: not performed and not authorised.
