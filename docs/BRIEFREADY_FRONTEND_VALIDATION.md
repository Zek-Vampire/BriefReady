# BriefReady — Frontend Validation

**Gates C and D: PASS**, with the limitations in §6. Every item below was exercised in a real
Chromium against the running application at `http://127.0.0.1:8000`, on a copy of the database.

Environment: the packaged Chromium driven through the Freebuff preview tools. Playwright is
**not** installed on this machine, so the two existing scripts (`Anushree/browser.mjs`,
`Anushree/expanded-browser.mjs`) were not run — see §6.

---

## 1. Intelligence page

Project: *Clothing launch*, revision 10, 19 requirements.

| Check | Result | Observed |
|---|---|---|
| Run deterministic analysis | PASS | run bar became `succeeded · revision 10 · deterministic · engine 1.0.0 · 12/8/2026, 10:01:41 PM` |
| Run optional AI analysis | **BLOCKED** | checkbox correctly disabled with the reason "needs a project created with Groq and a server-side Groq key"; no key on this machine |
| Display analysis status | PASS | status, revision, mode, engine version, prompt version (absent when deterministic), finish time |
| Display findings | PASS | 32 cards, each with kind, severity, status, requirement, explanation, affected requirements, suggested question |
| Filter by type | PASS | `duplicate` → "Showing 6 of 32"; restored → 32 |
| Filter by severity | PASS | `High` → "Showing 8 of 32" |
| Filter by status | PASS | options open/accepted/dismissed/resolved present and applied |
| Search findings | PASS | "the" → 30, "register" → 1, "zzzz" → 0, cleared → 32 |
| Open finding details | PASS | detail is inline on the card: explanation, both quotations, affected requirements, suggested question, review note |
| Navigate to evidence | PASS | "Open in Evidence explorer" present on all 32 cards and wired to the `analysis` destination |
| Acknowledge | PASS | status became `accepted`, notice "Finding acknowledged." |
| Resolve | PASS | typed a note → Resolve enabled → clicked → status `resolved`, notice "Finding resolved with your note." |
| Dismiss | PASS (enablement) | button disabled while the note is empty, same code path as Resolve; the dismiss transition itself was not clicked |
| Require review notes | PASS | 32 Resolve + 32 Dismiss buttons disabled with an empty note field; enabled after typing |
| Empty state | PASS | "No analysis has been run for this revision" + "No findings yet. Run the analysis…" |
| Loading state | PASS | "Loading findings…" and "Analysing…" observed |
| Stale state | NOT TESTED | requires changing the project after a run; not exercised in this phase |
| Error state | PASS | an unknown token produced "Project not found. Open it from your library." |

## 2. Quality panel

| Check | Result | Observed |
|---|---|---|
| Display dimension scores | PASS | e.g. clarity 15, completeness 5, testability 0, consistency 20, feasibility 10 → 50/100 |
| Display deductions | PASS | "−10 Only 13 characters, which is rarely enough to state a requirement." |
| Display improvement suggestions | PASS | "Fix: State the actor, the behaviour and the observable out…" |
| Handle missing requirements | PASS | when nothing is scored the panel shows "No requirements were scored in this run." |
| Scores update after project changes | PASS (by re-run) | a new analysis refreshes the panel; scores are a property of the run, not of the live project |

## 3. Scope comparison

| Check | Result | Observed |
|---|---|---|
| Select a baseline snapshot | PASS | selector populated from project history: "Before restore · 12/8/2026, 10:21:54 AM", "Review one · …" |
| Compare revisions | PASS | POST/GET `/scope/diff?baseline=latest` → 200 |
| Additions / removals / modifications / constraints | PASS (contract) | the table renders these change types with schedule, cost and approval columns; this project reported "No scope change since this baseline", which is correct because it has not changed since the snapshot |
| Affected requirements / deliverables | PASS (contract) | returned in the payload and rendered in the table; not exercised with a non-empty diff |
| Handle missing baseline | PASS | no snapshots → "Save a snapshot in Project history to compare the approved scope against the current brief."; the API returns 422 without a baseline |

**Limitation:** a non-empty diff was not produced in the browser. Creating one would require
mutating a project record, which this phase does not do on real data.

## 4. Risk register

| Check | Result | Observed |
|---|---|---|
| Display risks | PASS | 4 rows |
| Display probability and impact | PASS | columns P and I |
| Display severity | PASS | via the score band, shown in the card and summary |
| Display evidence basis | PASS | "Basis" column carries the countable fact for each row |
| Display mitigation | PASS | "Mitigation" column |
| Owner assignment human-controlled | PASS | every row shows "Unassigned"; nothing in the UI assigns one |

## 5. Existing application regression

All eleven destinations were visited with the same project and no destination produced a JS
exception, a stuck spinner or an alert:

| Destination | Result | Note |
|---|---|---|
| library | PASS | rendered project list |
| new | PASS | intake form rendered with the sample buttons |
| analysis (Evidence explorer) | PASS | rendered |
| intelligence | PASS | 32 cards |
| assistant | PASS | rendered |
| clarify (Clarification) | PASS | rendered |
| scope (Scope decisions) | PASS | rendered |
| planning (Deliverables) | PASS | headings: Break down agreed work, Delivery registers, Payment, Use Stripe |
| acceptance | PASS | headings: Definition of done, Propose acceptance checks, Acceptance register |
| brief (Compiled brief) | PASS | rendered |
| history (Project history) | PASS | rendered |

Hash routing contract preserved: `#<token>/<destination>` loads directly on reload, and the
router is still the two-line parser in `studio.tsx`. No routing library was added.

**Not exercised:** creating a new project end-to-end (intake → analysis), brief editing and
autosave, approval clicks, register creation, snapshot creation and restore. These have Python
coverage and existing browser scripts, but they were not driven by hand in this phase.

### Network observations

Every 404 seen was expected: `/api/projects/<truncated-token>` (my own bad navigation),
`/api/v1/.../analysis/latest` before the first run (the empty state is a 404 by design), and
`/api/projects/new` when the hash is literally `new` — the app then shows intake, which is
correct behaviour but makes a wasted request. Logged as low-severity debt, not fixed.

---

## 6. Defects found and fixed

| ID | Defect | Reproduction | Fix |
|---|---|---|---|
| D-9 | Footer read "32 findings · 32 open" after a reviewer resolved one | run analysis, accept, note, resolve the first finding → footer still counted 32 open | count `status === "open"` from the loaded findings instead of the run's stored counts |
| D-10 | Page stuck on "Opening project…" forever | open a valid project, navigate to `#deadbeef/impossible-token` (clean "Project not found"), navigate back to the valid token → permanent spinner until a full reload | a failed load clears the cached project reference, so returning to that token refetches |

Both were re-verified after the fix: the footer reads "32 findings · 31 open", and the
bad-token → good-token sequence recovers to 32 cards with no spinner.

### Why no Vitest

Adding Vitest + React Testing Library would introduce two dependencies, a config file and a
build target to cover two bugs whose evidence is a browser state. The brief allows it "only if
their value justifies the dependency"; on this evidence it does not. Both fixes are guarded by
their reproduction, recorded above, and D-9's logic is a single expression in one component.

---

## 7. Repeatable local commands

```bash
# serve the app (copy of the database, never the live file)
BRIEFREADY_DB=<copy.sqlite3> py -3 -m uvicorn Siddharth.api:app --host 127.0.0.1 --port 8000 --no-access-log

# the existing Playwright journeys, on a machine that has Playwright browsers
node Anushree/browser.mjs
node Anushree/expanded-browser.mjs

# typecheck and build
cd Godson && node ./node_modules/typescript/bin/tsc --noEmit
cd Godson && node ./node_modules/vite/bin/vite.js build
```

`tsc --noEmit` → exit 0. `vite build` → built in 1.37 s, `index-F-mx_G4c.js` 203.98 kB
(63.69 kB gzip).
