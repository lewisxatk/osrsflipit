# OSRS Hub Master Overhaul — Phase 1

**Branch:** feat/combat-studio-engine-intelligence  
**Pre-completion baseline:** 901d7c2dd40db5063faf1905fffd14f9ea4a3e82  
**Rollback branch:** backup/pre-phase-1-completion-2026-12-30

## Scope and implementation

Phase 1 establishes a coherent global presentation layer, improves desktop/tablet/mobile navigation, makes existing appearance presets selectable and persistent, and provides an explicit style entry point while retaining legacy selector contracts.

### Navigation and information architecture
- Rebuilt the primary header navigation as semantic landmarks with concise destinations: Home, Trading, Account, Combat and Tools.
- Kept the broader desktop workspace sidebar. Combat Studio is included there so it remains reachable at tablet widths where the primary row collapses.
- Added active destination state via aria-current for primary, sidebar and mobile destinations.
- Replaced the mobile More panel's direct DOM class manipulation with React-controlled state. The panel includes Combat Studio and existing specialist tools.
- Menus close on outside pointer interaction, Escape and route changes.
- Preserved existing routes, direct URL paths and hidden legacy destinations. No route slug was removed or renamed.
- Preserved global item search, calculator, notifications, account / Discord login, data refresh and existing application actions. The compact mobile header retains an account/login control.

### Appearance and theme preferences
- Replaced hard-coded Watched-only React theme state with a validated, persistent appearance preference.
- Added an accessible chooser for all seven complete theme presets already supported by the app CSS: Watched (default), Graphite (existing dark value), Aurora, Void, Frost, Opera and Paper (existing light value).
- Added descriptive names, colour swatches and explicit pressed state for the active preset.
- Startup script restores the saved choice before first paint to reduce theme flash.
- Both existing preference keys (osrsflipit-theme and osrshub-theme) remain supported. The legacy graphite value migrates to dark.
- Native browser color-scheme metadata is set to light for Frost/Paper and dark for other presets.
- Existing local persistence and cloud-sync code continues to save both preference keys. Watched remains the default for new or invalid preferences.

### Global styles and shared UI language
- Added src/design-system.css as the single application-level stylesheet entry point.
- Preserved the existing global cascade order: styles.css, upgrade.css, osrshub2.css, watched-redesign.css and layout-refresh.css.
- This consolidates the import boundary and build entry point, not the physical source files. Legacy sheets remain separate because they contain large overlapping page-specific selectors and no complete selector-ownership map exists. Removing or flattening them in this pass would create unnecessary regression risk.
- Extended layout-refresh.css to provide consistent presentation for navigation, menus, appearance selection, sidebar, mobile bottom navigation, page headings, buttons, inputs, cards, tables, dialogs, notifications, empty/loading states and focus states.
- Added tablet/mobile rules, reduced-motion handling and forced-colour accessibility styling. The final responsive cascade hides the mobile bar on large desktops, restores it at tablet/phone breakpoints (overriding a legacy theme hide rule), and hides the top-level link row at tablet/phone widths to prevent duplicated and squeezed navigation.
- Existing React component contracts and class names are retained; no second unused UI component set was introduced.

## Files changed
- src/main.jsx — one design-system import; desktop primary navigation; sidebar and mobile navigation; accessible active state; React-controlled menus; seven-option appearance chooser and preference migration.
- index.html — pre-paint validated theme restoration, both legacy preference keys, Graphite alias migration and correct native light/dark scheme.
- src/design-system.css — new ordered global stylesheet entry point.
- src/layout-refresh.css — semantic tokens; shared component presentation; responsive navigation and themes; accessible menu and mobile login handling.
- .github/workflows/validate.yml — optional test-only deployment when both Cloudflare GitHub Actions secrets are present.
- tests/phase1-design-system.test.mjs — Phase 1 design-system, navigation, theme and accessibility contract tests.
- tests/r40-workspaces.test.mjs — route/navigation assertions updated for shorter labels and Combat Studio availability.
- tests/r44-redesign.test.mjs — primary navigation assertions updated for the redesigned shell.
- tests/r49-terminal-frost-opera.test.mjs — obsolete Watched-only lock assertions replaced with theme preference and migration checks; existing Terminal regressions retained.
- docs/OSRSHUB-MASTER-OVERHAUL-PHASE-1.md — implementation and acceptance record.

## Preservation

No market price formulas, margin/tax calculations, item data, chart logic, trading algorithms, API routes, D1 schema, Discord OAuth logic, account data formats or Combat Studio calculations were intentionally modified. Existing route names and data/business logic are preserved. No D1 migration was run.

## Deployment and release safety
- Test deployment uses npm run deploy:test and wrangler.test.jsonc, targeting Worker osrshubtest and its isolated D1 database.
- CI's optional test deployment only runs on a development-branch push and only when CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are available as GitHub Actions secrets.
- Production Worker, production D1 and main are not targets. No production deployment or merge has been performed.

## Verification record

- Development branch head at verification: `b58cb0520c4671a6b6603d6e16ee00728671ffbc`.
- GitHub Actions run #241: SUCCESS — [view run](https://github.com/lewisxatk/osrsflipit/actions/runs/52654142863).
- Regression suite: **164 passed, 0 failed**.
- Production build: **Vite 6.4.6 built successfully**.
- Test Worker validation: `wrangler deploy --dry-run --config wrangler.test.jsonc` succeeded.
- Versioned source and production build archives were packaged and uploaded.
- Browser smoke inspection of the CI build artifact was completed at 1440×1000, 1024×900 and 390×844. All three viewport widths stayed within the viewport with no horizontal document overflow.
- Responsive navigation behaviour was checked: large desktop shows the primary navigation without the mobile bar; tablet and phone show the fixed destination bar and hide the compressed top-level link row.
- Appearance selector: all seven options were selected and verified to update the document theme and the palette variables; light/dark native colour-scheme metadata was checked.
- Interaction checks: desktop Tools opens and Escape closes it; mobile More opens, includes Combat Studio, and Escape closes it.
- Browser smoke tests used a local CI build artifact with mocked API responses and local storage. This verifies shell rendering, responsive styling and client interactions; it does **not** verify live market data, OAuth, D1 or other deployed backend integrations.
- Actual test Worker deployment remains skipped because repository Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are not configured. A Wrangler dry run does not deploy the site. The currently deployed test Worker is still version 38 from 14 December 2026 and is not evidence of this Phase 1 build.
- Production deployment, `main` merge and D1 migrations were not performed.

## Remaining environment gate

To complete end-to-end test-environment verification, configure the two repository Actions secrets under **Settings → Secrets and variables → Actions**. Then rerun the development-branch workflow so its explicitly test-only `npm run deploy:test` step can publish to `osrshubtest`. Do not add a production API token or use the default production deploy script.
