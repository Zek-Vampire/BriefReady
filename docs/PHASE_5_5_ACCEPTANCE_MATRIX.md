# Phase 5.5 — Acceptance matrix

Status values: Verified, Implemented but partially verified, Partial, Experimental, Blocked, Deferred.

| Gate | Status | Evidence | Remaining gap |
|---|---|---|---|
| A — Critical correctness | **Verified** | Four P0 defects have regression tests that fail without the fix; 305 tests pass. | Broader route-level policy coverage is partial (see C). |
| B — Data integrity | **Verified** | Extraction retry retains old extractions and segments; failed retry preserves the usable extraction; live DB hash unchanged. | No long-running interrupted-extraction recovery worker. |
| C — Authorization | **Implemented, partially verified** | Capability table, legacy approval restricted to Owner/Reviewer, Editor/Viewer denied, four-role matrix, cross-project 404. | Middleware still gates several routes by suffix; not every route has an explicit capability. CSRF token absent. |
| D — Intelligence quality | **Partial** | Cross-source safety holds (0 contradictions labelled agreement); measured accuracy remains 0.583, equivalent recall 0.20. | No embeddings or semantic model (not authorized to download); corpus is not independently labelled. |
| E — Discovery quality | **Partial** | Ten domain profiles produce materially different directions, scored by project wording; persistent interpretations/decisions already exist. | No single unified conversational discovery loop; no provider-assisted adaptive questioning. |
| F — Planning correctness | **Partial** | True CPM forward/backward pass, explicit external prerequisites, blocked/provisional states, no 500 on excluded prerequisites. | Single-parent dependency model; no calendars, resource leveling or many-to-many dependency types. |
| G — Specification quality | **Partial** | Resource-oriented OpenAPI, specific permission/boundary scenarios, traceability resolution, version diff. | Architecture, data model and ADR text remain largely generic; no section-level editing. |
| H — Traceability | **Partial** | Citation resolution validated; requirement revisions and artifact links reported. | No separate traceability dimensions or exportable matrix; no task layer. |
| I — Browser verification | **Partial** | Three Chrome journeys pass, including persisted `Unreviewed` refinement state. | 3 of the 54 listed journey steps; many advanced flows remain API-only. |
| J — Reproducibility | **Verified locally** | README/env/lock/CI config exist; build and tests reproduce. | CI has never run (no Git, by directive); clean-machine install not performed. |
| K — Security | **Partial** | scrypt, sessions, membership, same-origin checks, headers, sign-in throttle, protected DB. | No explicit CSRF token, password reset, email verification, account recovery, distributed throttle, or external audit. |
| L — Accessibility and performance | **Partial** | Service benchmark recorded for 25–1000 requirements. | No WCAG audit or automated accessibility run; no API/browser latency benchmark. |
| M — Workspace compliance | **Verified** | No Git command, no remote access, no deployment, no protected-data migration. | — |

## What “Verified” means here

A gate is Verified only when the stated command was executed in this workspace and its output is recorded in `PHASE_5_5_FINAL_REPORT.md`. Static reading, a passing unit test that does not exercise the claim, or a frontend success message is not sufficient.
