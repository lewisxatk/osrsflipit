# OSRS Hub Master Overhaul — Phase 1

**Branch:** `feat/combat-studio-engine-intelligence`  
**Baseline commit:** `d45b21f1efd54b3e50e195f608c9e923d3bfa919`  
**Phase 1 implementation commit:** `76a2b900bac77a5506ebbb2ebf1aa0a62c03b21a`  
**Rollback branch:** `backup/pre-phase-1-2026-12-30`

## Phase 1 scope

Establish the shared OSRS Hub design system and site-wide UI language: semantic tokens/themes, typography and spacing, surfaces, motion and focus states; consolidate the five global CSS layers; standardize shared controls, cards, tables, menus, modals, notifications and loading/error/empty states; redesign navigation/sidebar/mobile navigation and page hierarchy; and verify consistency, interactions, empty states and responsive layouts.

## Repository inspection

- Confirmed the live development branch HEAD before changes: `d45b21f1efd54b3e50e195f608c9e923d3bfa919`.
- Confirmed the app imports `styles.css`, `upgrade.css`, `osrshub2.css`, `watched-redesign.css` and `layout-refresh.css` sequentially from `src/main.jsx`.
- Confirmed `watched-redesign.css` applies a locked dark visual system broadly, while `layout-refresh.css` contains a second set of `data-theme="watched"` overrides. This duplication and the hidden theme picker are migration risks.
- Confirmed the source entry point contains extensive existing app logic and that the app has existing theme, account, market and navigation behaviour that must not be replaced.
- Created rollback branch `backup/pre-phase-1-2026-12-30` at the exact pre-Phase-1 HEAD above.

## Implemented in this pass

Updated `src/layout-refresh.css` with a semantic design foundation:

- Semantic surface, text, border, accent and status-color aliases.
- Shared spacing, radius, shadow, focus-ring and motion tokens.
- Explicit token palettes for light, graphite, aurora and watched themes.
- Consistent keyboard focus treatment and forced-colour support.
- Shared accessible interaction defaults, control touch behaviour and checkbox/radio accent treatment.
- Shared modal/menu, table, empty/loading, skeleton and notification primitives.
- Reduced-motion handling and mobile input sizing safeguards.
- Responsive navigation spacing refinements at tablet widths.

The additions are intentionally incremental and retain the current legacy stylesheets and page-specific rules until their selector ownership and theme dependencies can be migrated safely.

## Not yet complete / verification gates

- The five global stylesheets have **not** yet been consolidated. Removing or merging them without a full selector-ownership map risks breaking existing pages and themes.
- The navigation/sidebar/mobile navigation has **not** received a complete component-level redesign. Existing markup and behaviour need a route/component inventory and browser-based visual iteration first.
- Reusable React component primitives for buttons, fields, cards, tables, menus, dialogs and feedback states have not been extracted; this pass establishes styling foundations only.
- The theme picker and all four theme variants require interaction and visual verification. Existing `watched-redesign.css` contains a `display:none` rule for `.themePicker`, which needs to be addressed as part of the theme-control migration rather than silently bypassed.
- Desktop, tablet and mobile screenshots must be captured from a deployment built from the final Phase 1 commit. The currently known test Worker deployment is stale and cannot be treated as evidence for this commit.
- CI, browser interaction checks, visual comparisons, page-by-page consistency checks and the final /killcritic audit remain required before Phase 1 can be marked complete.

## Preservation constraints

No app routes, React state, market calculations, API routes, account keys, Discord OAuth, D1 schema, data sources or Combat Studio calculations were intentionally changed. No production deployment or database migration was performed.

## Current status

**PARTIALLY COMPLETE — foundation started; full Phase 1 acceptance gate not met.**

Do not start Phase 2 until the outstanding Phase 1 work and verification gates are completed and approved.
