# BriefReady — Phase 5 Completion Report

**Phase:** 5 — Collaboration and stakeholder intelligence
**Status:** Complete, with the limitations listed in §6. Phases 6–8 were not started.
**Date:** 2026-12-08
**Live database:** not opened for writing, not migrated. SHA-256 is byte-identical to the
recorded baseline (`7e2cb7b7…572b9`, `user_version` 1, 12 projects / 269 entities / 68 events /
8 snapshots, `RESULT OK`).
**Git:** no repository exists (`.git` is empty). Nothing was initialised, staged, committed,
pushed or deployed.

---

## 1. Initial findings

This session began by reading the tree rather than trusting the previous reports. The repository is
organised by contributor (`Siddharth` backend, `Rojin` intelligence, `Godson` frontend,
`Anushree` tests/evaluation) with documentation in `docs/`. Before any edit:

| Observed | Evidence |
|---|---|
| Backend suite green | `268 → 258` tests at baseline (`pytest Anushree` from the project root) |
| Frontend builds | `npm --prefix Godson run build` (TypeScript + Vite) |
| Schema 4 already present | `0002`, `0003`, `0004_workspace.sql`; the live file is still v1 |
| Authentication already present | `Siddharth/app/identity.py` (scrypt, sessions, memberships, roles) |
| Workbench already present | `workbench.py` (632 lines) + `Workbench.tsx` (1013 lines) |
| Sources, delivery, artefacts already present | `services/sources.py`, `delivery.py`, `cross_source.py`, `artifact_export.py` |

The progress ledger's claim that Phases 2A–4 were delivered is broadly supported by the code and
its tests. The gaps that remained were narrower and specific to §17 of the directive:

| §17 requirement | State found | Why it failed the requirement |
|---|---|---|
| Comment threads, resolution | Flat comments only | No `parent`, no reply, comments explicitly barred from any resolution state |
| Author attribution | Work items carried `actor` but the dashboard did not join it | The UI could not show who commented |
| Decision supersession | Revisions existed; no supersession | `approved` was a terminal state, no `superseded` transition |
| Change-request content | Title, detail, target only | No affected requirements, delivery/cost impact, risks or required approvals |
| Change-request ↔ impact analysis | Separate endpoints | A proposal could not show the blast radius the impact view reports |
| Notifications for stale artefacts | Staleness computed on read only | Nobody was told when inputs changed; §17.8 lists "stale artifacts" explicitly |
| Stakeholder record | Org role + free-text authority | No project role, contact or separate review responsibilities |
| Meeting record | One `actions` blob | Decisions and open questions were indistinguishable from actions |
| Protected-database failure | `RuntimeError` inside the connection factory | Every request returned a bare `500 Internal Server Error` with no instruction |

The new Phase 5 code from the previous session (`test_team_delivery.py`, `test_workspace.py`) passed,
so these were genuine missing behaviours rather than broken ones.

---

## 2. Implementation summary

No schema migration was required. Every new field lives in an existing JSON body or an existing
free-text status column, which is why the live file could stay untouched.

| File | Change |
|---|---|
| `Siddharth/app/routers/workbench.py` | `Comment` model with `parent`; `Change` model with requirements, delivery/cost impact, risks and approvals; `superseded` review state plus an optional `replaces`; comment resolution; shared `impact_of()` used by both change requests and the impact view; dashboard joins the author handle; stakeholder, meeting and decision-alternatives fields |
| `Siddharth/app/repositories/workspace.py` | `notify_stale()` — one unread notice per invalidated technical document, idempotent while unread, capped at 200 records |
| `Siddharth/app/services/sources.py` | Calls `notify_stale()` after a new current version and after a removal, so version drift announces itself; records source uploads, revisions and removals in the project activity feed (§17.10) |
| `Siddharth/app/db.py` | The protected-database guard now raises an `ApiError(503, database_not_configured)` with the `BRIEFREADY_DB` instruction instead of a `RuntimeError` that surfaced as a bare 500 |
| `Godson/Workbench.tsx` | Reply-within-thread selector, "Resolve thread", supersession selector on approval, change-request fields and rendered impact, author and version in each record, project role/contact/review duties, meeting agenda/decisions/questions, decision alternatives |
| `Anushree/test_collaboration.py` | 7 new tests (threads, foreign-project reply, role-gated resolution, atomic supersession, change-request impact, stale notices, stakeholder/meeting persistence) |
| `Anushree/test_database_guard.py` | 3 new tests (live file refused with a code, HTTP 503 instead of 500, explicit database migrates to 4) |
| `Anushree/collaboration-browser.mjs` | Playwright journey for threads, resolution and change-request impact |

### Behavioural decisions worth recording

* **Resolution is not approval.** A comment can only move `posted → resolved`. It never enters the
  approval chain, because a discussion thread is not a decision.
* **Supersession is atomic and directional.** Approving record *B* with `replaces = A` writes *A* as
  `superseded` (with `superseded_by`) in the same transaction as *B*'s approval. A failed approval
  rolls both back. Only an approved record may be superseded, and only by an Owner or Reviewer.
* **A resolved thread rejects new replies** (409) rather than silently accepting them into a closed
  discussion.
* **Change requests never touch the baseline.** They store `impact` — the requirements, their
  dependants and the records naming either — but the project revision is unchanged; the test asserts
  this.
* **Stale notices are state, not blame.** Every member is notified, including the uploader, and the
  same unread notice is not duplicated by a second revision.
* **Discussion is immutable.** Comments are excluded from the revise endpoint, so a resolved thread
  keeps the wording it was resolved with; only its status changes.
* **The timeline includes documents.** Source uploads, revisions and removals are written to
  `activity` as well as `source_events`, because §17.10 asks the project timeline to show them.

---

## 3. Verification

All commands were run from the project root on the owner's machine (Linux, Python 3.15.2,
Node as installed, Chrome present).

| Check | Command | Result |
|---|---|---|
| Backend suite | `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree` | **268 passed** (258 baseline + 10 new) |
| Production build + typecheck | `npm --prefix Godson run build` | **passed** (`tsc --noEmit && vite build`) |
| Team journey (real Chrome) | `BRIEFREADY_URL=http://127.0.0.1:8010 node Anushree/team-browser.mjs` | **passed** — two accounts, invitation, submit, approve, notification |
| Collaboration journey (real Chrome) | `BRIEFREADY_URL=http://127.0.0.1:8010 node Anushree/collaboration-browser.mjs` | **passed** — thread, reply, author shown, resolve, change request with impact; zero `pageerror` |
| Isolated server | `BRIEFREADY_MODE=team BRIEFREADY_DB=/tmp/br-verify/db.sqlite3 … --port 8010` | health `200`; temp database and files removed afterwards |
| Live database integrity | `sha256sum` + `scripts/verify_db.py Siddharth/briefready.sqlite3` | **identical** to baseline; `problems 0`, `RESULT OK` |
| Guard behaviour | `test_database_guard.py` | 503 with `database_not_configured`, not a bare 500 |

The browser journeys are the only end-to-end evidence in this report. They cover two of the
twenty-two Phase 4.5 journey steps; the rest were exercised by API tests or not at all (§6).

---

## 4. Security review of what this phase added

| Surface | Control |
|---|---|
| Comment creation | Any non-Viewer member; target must exist in the same project; parent must be a comment in the same project |
| Comment resolution | Owner, Reviewer or Editor (Viewer blocked by the middleware); rationale mandatory |
| Supersession | Owner or Reviewer only; target must be an approved record of the same kind in the same project; self-supersession rejected |
| Change request | Any non-Viewer; every named requirement must exist in the project; unknown → 422/404 |
| Stale notices | Written only for members of the project; no content from the document beyond its title |
| Dashboard author | Read-only join; handles are already visible to members |

Direct-object-reference tests exist for cross-project comment parents and unknown requirements.
Role escalation was tested for Viewer and Editor. No new external surface, no file path, no secret.

---

## 5. What this phase did **not** need to change

Preserved deliberately: the legacy `/api` contract, `projects.source`, legacy evidence, the `events`
table, snapshots, every existing source route and the intelligence surface. No existing test was
edited to make a new behaviour pass; the one assertion that changed during development was a test
written in this session.

---

## 6. Remaining limitations

| Area | Limitation | Status |
|---|---|---|
| Live Groq | `GROQ_API_KEY` is not set in this environment; no live provider call was made | **Blocked** |
| Independent evaluation | No human reviewer scored contradictions, duplicates or approvals | **Not performed** |
| Phase 4.5 journey | 20 of 22 steps were not driven in a browser | **Not performed** |
| Accessibility | No WCAG 2.2 audit; keyboard paths are exercised incidentally by the journeys | **Not verified** |
| Performance | No benchmark was run; extraction and cross-source comparison are bounded but unmeasured | **Not measured** |
| Notifications | In-app only; no email or external channel | **Deferred (later phase)** |
| Supersede picker | Lists approved records on the current dashboard page (80 per page) | Known limit |
| Password recovery | No reset flow, no email verification, no lockout | **Absent** |
| Multi-workspace tenancy | Membership is per project; there is no tenant column | **Partial (§13.3 met per project)** |
| Security headers / CSP | Still absent | **Open (debt)** |
| Meetings | Structured records and source-uploaded notes; no transcription or AI extraction | **Deferred (§17.4 allows this)** |

---

## 7. Acceptance decision

**Complete with explicitly documented non-blocking limitations.**

§17.1–17.11 are satisfied to the degree the phase required, with two exceptions that are honestly
partial: notifications are in-app only (§17.8 allows this until external integrations are
authorised) and the supersede picker is page-scoped. Authentication and project membership — the
mandatory prerequisite in §17 — exist and are tested. No capability was marked complete on the
strength of a placeholder.

What would move this to unconditional completeness: a live provider run, an independent scoring
pass, the full 4.5 journey in a browser, an accessibility audit and a measured benchmark. None of
those were fabricated here.
