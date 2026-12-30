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
