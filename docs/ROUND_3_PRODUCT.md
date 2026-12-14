# Round 3 — Redline Choreography Frontend Integration

## Problem
Replace BriefReady's Aurora frontend with the approved Redline Choreography frontend while preserving all existing backend behavior, security, and data flow. The visual design, typography, colors, custom cursors, animations, and motion system must match Redline Choreography exactly. No design may be generic, may not use Tailwind or shadcn components, and may not introduce new dependencies.

## Users
- Unauthenticated visitors viewing the public landing page
- Signed-in users accessing their workspace
- Operators configuring demo credentials for judge access
- Collaborators with Owner/Editor/Reviewer/Viewer roles

## Features (Redline-preserved)
- White-and-red default light theme; black-and-red dark theme
- Inter/Segoe UI typography with editorial hierarchy
- Sidebar 248px (226px mobile), sticky header, grid layout
- Landing page with hero, feature sections, moving light atmosphere
- Authentication with demo credentials button and read-only walkthrough
- Project library with sidebar navigation, project cards, search
- Evidence explorer with split panels and selected-content fade
- Source library with upload panel and document preview
- Intelligence with finding filter and resolve/dismiss actions
- Assistant with conversation composer and turn entries
- Clarification with decision queue and agreed wording
- Scope/planning/acceptance with register surfaces
- Brief editor with local edit, copy, export
- History with snapshots and restore actions
- Workbench with panels, traceability, integration content
- Custom SVG cursor substitution (arrow, hand, I-beam) on fine pointers
- Moving red light layers (atmosphere, grid, orbit) on hero/auth/workspace
- Glowing border on featured cards (one resting accent)
- Staggered fade entrances per route (650ms expressive, 680ms scroll)
- Focus halo, label underline, composer beam on input focus
- Motion toggle switch with OS reduced-motion respect
- Responsive layouts from 370px to 1600px+
- Background glow mask masking at workspace edges
- No cursor halo, no DOM follower, no system-wide cursor changes

## Architecture
- Redline presentation layer in `Godson/redline/`:
  - `style.css` — theme/layout tokens, workspace glow mask, cursor fallback
  - `motion.css` — WAAPI timing, glow/border/press effects, reduced motion
  - `motion.d.ts` — TypeScript types for `installMotion`, `motionEnabled`, etc.
  - `motion.js` — zero-dependency WAAPI controller (installMotion, motionScroll, setMotionEnabled)
  - `production.css` — production-only states and controls
  - `icons.tsx` — SVG paths for arrow, diagonal, chevron, down, plus, search, folder, layers, scan, spark, chat, check, checkcircle, branch, moon, sun, menu, close, upload, download, copy, alert, logout, settings, user, more, filter, link, send, info, eye
  - `primitives.tsx` — `MotionToggle`, `Atmosphere`, `Brand`, `Pill`, `Trail` React components
- Production behavior preserved in `Godson/`:
  - `studio.tsx` — root component, App shell, rail, topbar, workspace-main, installs motion
  - `Account.tsx` — session gate, auth UI, recovery, security panel, demo credentials
  - `Landing.tsx` — public landing, hero with product panel, workflow beam, bento, product tour
  - `routes.ts` — validated hash routes, safe return paths
  - `ProjectLibrary.tsx` — org panel, generated-art demo figure
  - `Evidence.tsx`, `Sources.tsx`, `Intelligence.tsx` — split-pane layouts, data binding
  - `Workbench.tsx` — floating rail, sticky topbar, page header with readiness score
  - All API requests, CSRF, permission checks, state transitions, error handling preserved
- Cloudflare Workers/D1 backend unchanged
- Hono API, D1 database, Groq/local analysis all preserved
- No new network requests from the frontend; all data is locally stored or server-provided

## Three improvements (Round 3)
1. **Redline visual integration** — Complete frontend restyling from Aurora to Redline Choreography with original CSS tokens, SVG cursor assets, moving light layers, and WAAPI-driven staggered entrances while preserving 100% of backend API behavior and security invariants.
2. **Workspace background glow correction** — Added full-width atmosphere mask (`mask-image` + `mask-composite: intersect`) in `Godson/redline/style.css` so the red illumination spans the entire workspace width rather than being clipped by the centered content container, adapted from the E04 ownership rule.
3. **Demo credentials UX** — Added dedicated "Fill demo credentials" button on the login screen that populates isolated sample account handles when operator-configured via `VITE_PUBLIC_DEMO_HANDLE`/`VITE_PUBLIC_DEMO_PASSWORD` env vars, with a read-only walkthrough link when demo access is not configured. Never embeds administrator passwords or silently authenticates visitors.

## Local vs Live Evidence
- All Redline motion, cursor, and atmosphere effects are purely client-side WAAPI/CSS; no live data or provider calls are required.
- Judge workspace provisioning uses `scripts/seed-judge.mjs` with real APIs but isolated disposable D1; credentials are written to `Siddharth/judge-credentials.local.txt` (mode 600, git-ignored).
- The Redline preview contains synthetic data only; that preview logic must NOT become the production data layer. Production uses genuine backend data from the Hono API.

## Judge Seed / Reset
- Run `node scripts/seed-judge.mjs --url http://127.0.0.1:8787` to sign up, create a "Commerce platform" project with 8 decisions, upload policy source, approve checkout/refunds/orders/payment, add 5 criteria/assumption, generate artifact, and run deterministic analysis.
- Credentials written to `Siddharth/judge-credentials.local.txt` (mode 600).
- Git-ignored: `judge-credentials.local.txt`, `*.local.txt`.
- Rate limit may apply on repeated sign-in attempts; restart disposable Worker/D1 if needed.

## Limits
- Redline motion, cursor, and atmosphere are opt-on via data-motion attribute or top-screen switch; pause on hidden tab or OS reduced-motion.
- No cursor halo, no DOM follower, no system-wide cursor changes.
- Background glow mask only affects workspace `.rl-paper` inside `.workspace-main`; does not introduce horizontal overflow.
- All Redline CSS/tokens are sourced from the downloaded ZIP; no third-party fonts, images, or animation components added.
- Production demo credentials must be configured via environment variables by the operator; the implementation agent must not invent or embed working passwords.
