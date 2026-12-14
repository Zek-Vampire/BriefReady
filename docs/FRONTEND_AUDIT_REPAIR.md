# Aurora frontend audit repair

The register below maps the 65 audit findings to the code changes and available evidence. The public demo is a read-only storefront walkthrough. Editable samples belong to separate accounts provisioned on disposable local Workers. The local seeder stores credentials for one origin and handle before creating data. A test interrupted artifact creation, resumed the seed, and repeated the run with the same project, artifact and history count.

## Change register

| Findings | Implementation | Acceptance evidence and limits |
| --- | --- | --- |
| L01–L03 | `Godson/Landing.tsx`, `Account.tsx`, `studio.tsx` remove event terminology and engineering gates from customer-facing copy. The homepage leads with the client request, a concrete storefront example and a concise security section. | Public landing and demo exercised in Chrome. A separate first-impression usability study was not run. |
| L04 | `Landing.tsx`, `landing.css`, `aurora-refinement.css` use one preview composition and a connector alongside the cards. | Landing captured at five widths in light and dark. |
| L05–L07 | `routes.ts`, `Account.tsx`, `Landing.tsx` validate routes and return targets, render the landing during a stalled session check, and use consistent signed-in actions. | Direct `#top`, unknown hash, home, stalled API and the public sample CTA exercised in Chrome. |
| A01–A04 | Removed both unverified JPEGs from public assets. CSS and stage data now supply the visuals. `public/briefready.svg` uses the geometry in `ui.tsx`. | Sample and landing visuals included in captures. Font provenance is recorded below. |
| D01–D03 | Public sample entry and resumable local-only `scripts/seed-judge.mjs`. | Read-only entry and interrupted/resumed/repeated editable seed passed locally. Public editable sessions were outside this implementation. |
| D04–D07 | `api.ts` requests session confirmation on authentication failures. `Account.tsx` preserves the return path, resets password fields and exposes security in a native modal. The theme is initialized by `public/theme.js` and shared by `ui.tsx`. | Browser signup, sign-out, recovery issuance and use, subsequent sign-in, and both theme presentations exercised. A forced expiry during every protected form was not exercised. |
| C01–C03 | `legacy.css` gives legacy rules lower precedence. Aurora supplies semantic colors, native scrollbar styling, and fewer bounded mobile scrollers. | Chrome viewport checks passed for the captured routes. Computed-style inventories, Firefox and hardware scrollbar behavior remain unverified. |
| C04–C07 | `aurora.css` improves muted colors and metadata sizing. `Controls.tsx` links labels and descriptions, normalizes badge tones and resets copy feedback. `DocumentText.tsx` preserves list semantics. Workspace print targets use white paper styling. | Token contrast calculations give at least 5.22:1 for the reported light muted-text pairs and 5.29:1 for white on the revised light accent endpoint. A full rendered contrast, forced-colors and printed-output pass remains open. |
| W01–W03 | `studio.tsx` makes the closed mobile drawer inert, contains and restores focus, scopes loaded data to the active route and limits the approval metric to review screens. | The browser tested open and closed drawer focus and captured all mounted workspace routes. |
| W04–W05 | The intake receives an explicit destination from `ProjectLibrary.tsx`; the shell keeps mutations scoped to their project and permits navigation during writes. | Browser tested organization switching. Slow overlapping writes and every intake entry point were not exercised across roles. |
| W06–W08 | `Clarify.tsx` filters stale queue IDs and handles no active rows. Library loads, empty queries and failures are distinct. Intake starts with the request and defaults to local analysis. | Route rendering verified in Chrome. Malformed queue and storage-denial fixtures were not run. |
| O01–O04 | `questionDialog.ts` supplies keyboard-accessible confirmations. `ProjectLibrary.tsx` puts settings below the index, identifies members by handle and keeps backup and local recovery separate. | Browser exercised invitation, role change, removal, wrong password, corrupted download rejection and verified archive export. Restore regression suite passed. |
| E01–E02 | `Evidence.tsx` scopes selection and excerpts, rejects mismatching ranges and opens the cited extraction instead of substituting the original request. | Worker successfully exercised version and source isolation. Browser visual checks covered Evidence. Historical and Unicode variants still need browser-specific coverage. |
| E03–E04 | `Sources.tsx`, `sources.css`, `api.ts` use one document selection control, a mobile detail view, stage-specific upload feedback, cancellation on route exit and an extraction timeout. | Browser upload and CSRF exercised. Exhaustive upload format and cancellation UI trials were not run. |
| Q01–Q02 | `Clarify.tsx` shows review progress, multiline wording and explicit replacement. `Registers.tsx` retains drafts when switching register categories. | Routes built and rendered. Register edits stay in memory while switching workspace routes. Only compiled brief edits are persisted across reloads. |
| Q03–Q04 | `Assistant.tsx` uses multiline input, escaped structured replies, near-bottom following and retained text on failure. Local mode links to evidence and clarification. | Local mode rendered in Chrome. Live AI and all recommendation states were not exercised. |
| I01–I04 | `Intelligence.tsx` groups review, comparisons, quality and scope. Findings link to a requirement through a validated hash, and failed reviews retain the note. | The Worker semantic lifecycle and isolated React analysis-browser test passed. Live AI and full-app semantic comparison interaction remain unverified. |
| P01–P04 | Workbench record and analysis views have separate modules. Planning can filter requirements, registers display batches of records, and artifact previews render structured plain text. | Routes built and rendered. A full Workbench operation parity matrix remains open. |
| G01–G04 | `Integrations.tsx` prompts for a password only at the relevant action, manages popup timeout and cancellation, preserves preview proofs, and distinguishes configuration, connection and delivery job state. | Phase 8 passed using local fixtures, including the Chrome connect, preview, publish, reconcile, sync and project-switch journey. Live provider authorization and production publishing remain unverified. |
| H01–H04 | `History.tsx` distinguishes loading and errors and offers bounded line diffs. `Draft.tsx` has storage-safe editing and preview. `api.ts` validates API responses and bounds requests. Older `Signal`, `Wireframe`, `Sandbox`, `desk.css`, `night.css` and `folio.css` remain historical references outside the production import graph. | Frontend and Worker builds passed. Long Unicode export, denied storage and recovery from an interrupted autosave still need browser trials. |
| M01–M02 | Removed scroll-triggered reveals and the recurring beam. The evidence trail animates once on entry for 650 ms, subject to reduced motion. Inputs and operational state remain available throughout. | Chrome route captures emulated reduced motion. No animation frame-rate or low-power device benchmarks were measured. |
| M03–M04 | `vite.config.js` and `Godson/DEVELOPMENT.md` point hot reload at the same Worker API tested with production assets and fresh migrated D1. `tests/phase7-browser.mjs` adds a screenshot mode. | Local browser captures cover the landing at 320, 390, 1024, 1280 and 1440 CSS px, plus 13 workspace routes at 390 and 1440 in both themes. These are post-change captures with representative app state. Full before/after, 200% zoom, slow-network and every state combination remain open. |

## Regression results

- Passed TypeScript builds for the Worker and frontend, the Vite production bundle, Wrangler dry-run, and the local Worker test suite.
- Passed the migration upgrade, semantic lifecycle, React analysis-browser, Python restore, and delivery fixture suites.
- Passed the local Chrome registration, mobile drawer, upload CSRF, security, organization, backup and restore journey.
- Passed 16 Python provenance and database-guard checks. The full Python reference run stalled, including a separate reproduction at the FastAPI TestClient session check.
- The checked-in reference SQLite hash is still `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`, matching the recorded baseline.

## Asset provenance

- `Godson/public/briefready.svg` is a repository-authored adaptation of the existing `Wordmark` SVG paths. The landing connector and sample illustrations use original SVG markup and CSS.
- `Godson/public/theme.js` initializes the saved or system theme before the app renders.
- `fc-scan` identifies the existing variable fonts as Plus Jakarta Sans and JetBrains Mono. Their repository-supplied OFL notices remain adjacent. The exact upstream binary URLs were not established.
  - `jakarta.woff2` SHA-256 `153fc85b70298beeb1d61a5f723331649e7f23bb77302a66e61cb3e2fbdb5e79`
  - `jetbrains.woff2` SHA-256 `83c005d49d8a6a50474c73a5a36ac0468076e9c4a29da7bdb14995d80560a5be`

Run the capture mode with `BRIEFREADY_AURORA_SCREENSHOTS=/tmp/briefready-aurora-screenshots npm run test:phase7:browser` after building `Godson`. The script creates disposable D1 stores and requires local loopback networking and Chrome.
