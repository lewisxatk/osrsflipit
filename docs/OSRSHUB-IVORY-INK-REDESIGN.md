# OSRS Hub — Ivory & Ink redesign

## Delivery structure

This redesign is deliberately split into two implementation phases.

### Phase 3 — Visual system and navigation
- Introduce Ivory & Ink as the new default visual identity, with a coordinated dark companion theme.
- Establish paper, surface, ink, muted, burgundy, bronze, positive and negative semantic tokens.
- Use an editorial display face, clean sans-serif interface typography and tabular/monospaced numeric styling. Keep the font stack local/system compatible with the current Content Security Policy; do not introduce third-party font requests without changing and reviewing CSP.
- Replace desktop Unicode sidebar glyphs with consistent Lucide icons.
- Make the desktop rail compact by default, expandable on hover/focus, and pinnable open. Preserve all destinations and active states.
- Align the mobile bottom bar to Home, Market, Trading, Combat and More, with the remaining destinations in the More sheet.
- Remove redundant desktop navigation links from the header while retaining global search, notifications, calculator, account and settings controls.
- Apply a coherent editorial treatment to page headings, cards, tables, forms, controls, charts, overlays, empty states and status indicators.
- Preserve all routes, calculations, APIs, data sources, account integrations, local preferences and existing chart capabilities.

### Phase 4 — Motion and productivity enhancements
- Add a shared motion system for page changes, detail drawers, graph open/close, menus and sidebar expansion.
- Respect prefers-reduced-motion and keyboard accessibility.
- Improve graph transitions and detail presentation without changing the chart engine or its current features.
- Add a global command palette (/, Ctrl/Cmd+K), keyboard shortcuts, contextual inspector, personal dashboard layout, saved views and activity centre as individually tested features.
- Add robust loading, empty and error states where gaps are found.
- Keep all new product features separate from visual-only changes so each can be tested and rolled back independently.

## Guardrails
- No production deployment, main merge or D1 migration.
- Do not delete legacy CSS or remove theme choices without proving they are obsolete.
- Avoid broad global overrides where semantic component rules can be used.
- Keep existing Recharts behaviour and the Phase 2 chart integrity fixes.
- Test desktop, tablet and mobile, including keyboard navigation and reduced motion.

## Phase 3 implementation notes

Implemented on the isolated branch `feat/ivory-ink-design-system`:
- Added `src/ivory-ink.css`, loaded last through `src/design-system.css`, with Ivory and matching Ink semantic palettes.
- First-visit theme is Ivory & Ink; existing saved theme choices are retained and the legacy theme picker remains available.
- Uses local/system font stacks because the current CSP restricts font sources to self/data. Display headings use a platform serif stack; interface controls use the existing Inter/system stack; numeric values use tabular figures. No remote font requests or CSP weakening.
- Replaced desktop sidebar glyph characters with Lucide icons and reorganised the labels into Workspace and Intelligence & Tools.
- Added compact desktop navigation rail that expands on hover/focus and can be pinned open. The pin preference is stored locally.
- Mobile primary navigation is now Home, Market, Trading, Combat and More; existing destinations remain accessible in the More sheet.
- Applied theme-specific treatments to surfaces, tables, controls, detail overlays and Trading Terminal chart controls without changing chart data or interaction code.
- Updated legacy navigation/theme regression assertions to reflect the intentional design changes.

## Verification status

- GitHub Actions run #327 is the current validation run for commit `392cde654483e8ee2824320667cb49560aff27e9`.
- Earlier validation runs exposed two legacy test expectations tied to the old Unicode navigation glyph and Watched default theme. Those expectations were updated to the new approved design; a further theme browser-colour-scheme assertion was fixed.
- Final CI, visual preview inspection at desktop/tablet/mobile, and live dedicated test Worker deployment remain sign-off gates.
- The test Worker deployment requires the repository's test-only Cloudflare Actions secrets. No production deployment or merge into `main` has been performed.

Phase 3 must not be marked complete until the latest CI run and visual inspection are green.


## 2026-12-30 sign-off checkpoint

- Current branch HEAD at checkpoint: `467fd71deedc93639f2f00871560954408f6d97b`.
- The previously inspected archive was built from `6b69201fbcc5579ce4d1ed59dc1a70c0b160320a`, not the current HEAD, and must not be deployed as the final build.
- Validation workflow includes an automatic test Worker deployment on pushes when both `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets are present. Otherwise it intentionally skips deployment.
- The test Worker remains `osrshubtest`; production Worker `osrsflipit` must not be touched.
- Sign-off requires a build artifact whose BUILD-INFO commit equals the branch HEAD, a successful deployment step (or a confirmed permission block), HTTP verification of the test URL, and visual review at desktop/tablet/mobile.


## Test deployment trigger clarification

The deployment step is intentionally restricted to push events:
`github.event_name == 'push'`.
Pull-request validation runs perform tests, build and Wrangler dry-run only. A successful PR run with a skipped deployment does not prove that Cloudflare secrets are missing. The next push to this branch is the correct way to exercise the isolated test deployment step.


## Deployment credential re-check — 2026-12-30

A new push is required to re-evaluate the repository Actions deployment secrets. The previous successful push workflow (#341) completed before the latest credential setup and its deploy step was skipped. Do not treat that run as a live deployment. Verify a subsequent push run's deploy step and the resulting Cloudflare Worker version before sign-off.
