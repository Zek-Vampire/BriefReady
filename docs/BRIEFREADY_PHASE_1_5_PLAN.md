# BriefReady — Phase 1.5 Validation Plan

Phase 1.5 is a quality gate, not a feature phase. Its job is to establish whether the Phase 1
intelligence is reliable, correct, reproducible, safe and ready to support Phase 2 — and to say
plainly where it is not.

Nothing in this phase adds a capability. Every code change is a repair of a defect proven by
validation, and each one carries a regression test.

---

## Baseline (measured before any edit)

| Item | State at start |
|---|---|
| Live database | `Siddharth/briefready.sqlite3`, `user_version` 1, 12 projects, 269 entities, 68 events, 8 snapshots, fingerprint `b8b3d79a…`, 0 problems |
| Backups | one (`20261208T152040Z-phase1-w1`) |
| Version control | **none** (no git, by the owner's decision) |
| Test suite | 99 passing |
| Fixtures | 12 sanitised project fixtures, 211 requirements |
| `GROQ_API_KEY` | **absent** in this environment |
| Phase 1 documented claim | 270 findings across 12 projects: 87 ambiguity, 101 quality, 28 duplicate, 54 risk, 0 contradiction |

---

## Workstreams and order

Workstream A ran first because its result decides whether anything else is trustworthy: the only
evaluation corpus that existed was written alongside the rules it tests.

| # | Workstream | Output | Gate |
|---|---|---|---|
| A | Independent AI evaluation | `Anushree/fixtures/ai/independent/*.json`, `Anushree/evaluate_intelligence.py`, `docs/BRIEFREADY_INDEPENDENT_AI_EVALUATION.md` | A |
| B | Groq validation | `Anushree/test_groq_validation.py`, `Anushree/groq_live_check.py`, `docs/BRIEFREADY_GROQ_VALIDATION.md` | B |
| C | Frontend validation | `docs/BRIEFREADY_FRONTEND_VALIDATION.md` | C, D |
| D | Finding quality review | `docs/BRIEFREADY_FINDING_QUALITY_REVIEW.md` | E |
| E | Database and migration safety | `docs/BRIEFREADY_DATABASE_VALIDATION.md` | F |
| F | Architectural debt review | `docs/BRIEFREADY_PHASE_1_5_TECHNICAL_DEBT.md` | G |
| G | Security readiness | `docs/BRIEFREADY_SECURITY_READINESS.md` | H |
| H | Required fixes | code + `Anushree/test_phase15_regression.py` | I, J |
| — | Completion report | `docs/BRIEFREADY_PHASE_1_5_COMPLETION_REPORT.md` | K |

### Sequencing rule used

1. Measure the engine with the corpus **before** touching it. That number is the independent
   result and it is reported as such.
2. Only then diagnose. A fix may only be made where the corpus exposes a *defect* (a rule that
   is wrong about the world), never merely where a threshold could be moved to improve a score.
3. Re-measure after fixing and report it separately, labelled as no longer held out. Tuning on
   the corpus and reporting the same corpus as independent is exactly what the brief forbids.

---

## What "done" means per gate

* **PASS** — the behaviour was exercised and observed, with the command or click recorded.
* **FAIL** — exercised and observed not to meet the bar. Stays FAIL.
* **BLOCKED** — cannot be exercised in this environment (no credential, no browser runner).
  Recorded with the exact command the owner can run.
* **NOT TESTED** — nothing was run. Never used to imply success.

A documentation page is not evidence that a gate passed. Every PASS in the completion report
points at a command output or an observed browser state.

---

## Explicit non-goals

* No new intelligence capability, no new endpoint, no new destination.
* No PostgreSQL migration, no auth system, no queue, no embeddings.
* No dependency added unless a gate cannot be met without it (none was: the browser checks use
  the packaged Chromium and the harness uses the existing Python environment).
* No git initialisation, commit, push or publish.
* The live database is not migrated in this phase.
