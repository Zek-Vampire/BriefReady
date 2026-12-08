# BriefReady — Feature Matrix

> **Phase 0 baseline, re-assessed at the end of Phase 1 and again after Phase 1.5.** Rows
> carrying a **(P1)** mark were re-checked against the delivered Phase 1 code and its passing
> tests. Rows carrying a **(P1.5)** mark were re-assessed against the 250-case independent
> evaluation measured in `docs/BRIEFREADY_INDEPENDENT_AI_EVALUATION.md`, which is stricter than
> any test. Where Phase 1 added capability the mark moves; where measurement showed the
> capability does not work, the mark moves **down**. Every other row is the Phase 0 assessment,
> unchanged.

> **Phase 1.6/2B/2C/3/4 re-assessment (2026-12-08).** The tables in §2–§9 are the Phase 0/1
> assessment preserved as history. §14 records what now exists; where they conflict, §14 is
> authoritative. In particular, the "Absent" rows for uploads, specification documents,
> traceability and estimation describe the baseline, not the current build.

> **Phase 5 re-assessment.** Module H and the permission rows in §12 were re-read against the
> delivered collaboration code and its passing tests. Only those rows changed; the rest of this
> document is the Phase 1.5 assessment and its history is preserved.

Every proposed BriefReady 2.0 capability, mapped to what exists today, with the file that
implements it and the concrete gap. Status vocabulary:

- **Implemented** — works end-to-end in the running app and is exercised by a passing test.
- **Partial** — a real, working implementation exists, but a named part of the requirement does not.
- **Absent** — no implementation; do not describe it as present.
- **Verified** — this audit read the code and/or ran the test that covers it.
- **Claimed** — asserted in `Godson/DEVELOPMENT.md` but not independently exercised here.

---

## 1. Foundation already in place

| Capability | Status | Implementation | Verified |
|---|---|---|---|
| Single-source project intake (≤8,000 chars) | Implemented | `api.py::create`, `Intake` | Yes — `test_input_bounds`, `test_evidence_and_approval` |
| Deterministic topic extraction (9 topics) | Implemented | `Rojin/model.py::TOPICS`, `extract` | Yes — `test_intent`, `test_project_specific_checks` |
| Extended rule set (31 topic specs, 9 project types) | Implemented | `intelligence.py::SPECS`, `TYPES`, `analyse` | Yes — `test_scenario_and_evidence` |
| Unmapped statements remain reviewable | Implemented | `extract` (`statement-<offset>` rows) | Yes — `test_unmapped_statement_remains_reviewable` |
| Exact evidence spans (Unicode-safe) | Implemented | `intelligence.py::spans`, `domain.py::validate` | Yes — `test_group_split_merge_unicode` |
| Evidence rejection on mismatch | Implemented | `domain.validate`, `api.py` post-check | Yes — `test_domain_invariants` (422 on fabricated quote) |
| Requirement lifecycle (7 states) + phases (4) | Implemented | `intelligence.STATES/PHASES`, `review.py::command` | Yes — `test_dates_states_rejection_rematch_and_followup` |
| Intent classification (Requested/Excluded/Conditional/Optional/Future/Unspecified) | Implemented | `intelligence.py::intent` | Yes — `test_intent` (4 params) |
| Dependency applicability + cycle rejection | Implemented | `api.py::workspace.applies`, `review.py` parent walk | Yes — `test_custom_requirement_dependencies_are_recursive_and_acyclic` |
| Prioritised question queue | Implemented | `workspace()` ranks by severity then evidence presence | Yes — `test_account_branch_and_reversal` |
| Human approval only | Implemented | `api.py::approve`, `review.py` state guards | Yes — multiple |
| Optimistic concurrency (409) | Implemented | `store.save` revision check | Yes — `test_plan_history_and_restore` |
| Audit events + named snapshots + restore | Implemented | `store.save/history/version`, `review.py` | Yes — `test_plan_history_and_restore` |
| Compiled project brief (one document) | Implemented | `Anushree/compiler.ts::compile` | Yes — compiler read; covered indirectly by brief assertions in browser scripts (not run) |
| Definition of Done (8 checks) | Implemented | `compiler.ts::checks` | Yes — code read; `Planning` renders it |
| Register entities (13 kinds) | Implemented | `domain.RegisterEntry`, `review.KINDS`, `Registers.tsx` | Yes — `test_plan_history_and_restore` creates 6 kinds |
| Deliverable decomposition + acceptance criteria generation | Implemented (local + Groq) | `review.py` `breakdown`/`criteria`, `Breakdown` schema | Yes — `test_provider_fallback_and_ai_plan` |
| Responsibility matrix (implement/supply/review/approve) | Implemented | `Registers.tsx` table, `review.py` field validation | Yes — `test_plan_history_and_restore`; browser script (not run) |
| Project assistant with constrained recommendations | Implemented (Groq only) | `api.py::project_chat`, `groq_model.assistant_schema` | Yes — `test_groq_journey` covers chat path; assistant turn is monkeypatch-covered only |
| Single-decision clarification chat | Implemented | `api.py::chat`, `model.py::clarify` | Yes — `test_chat_and_isolation` |
| Questionnaire copy/print | Implemented | `compiler.ts::questionnaire`, `Clarify.tsx` | Yes — code read |
| Draft autosave + local recovery | Implemented | `Draft.tsx`, `review.py` `draft` | Claimed (browser script not run); code read |
| Library of saved projects | Implemented | `studio.tsx::recent/accept` (`localStorage`) | Claimed (browser script not run) |
| Rate limiting | Implemented (weak) | `api.py::limit` | No dedicated test |
| Offline fallback when provider fails | Implemented | `allow_local_fallback`, `review.py` try/except | Yes — `test_provider_fallback_and_ai_plan` |

---

## 2. Module A — Source Intelligence

| # | Capability | Status | Evidence / gap |
|---|---|---|---|
| A-1 | Upload multiple sources | **Absent** | No upload route; `Intake.source` is one string |
| A-2 | Extract content (PDF/DOCX/XLSX) | **Absent** | No parser dependency, no extraction code |
| A-3 | Images / screenshots / OCR | **Absent** | — |
| A-4 | Meeting transcripts as a source | **Absent** | — |
| A-5 | Audio recordings | **Absent** | — |
| A-6 | Website references | **Absent** | No fetch/SSRF-safe client |
| A-7 | Preserve original files | **Absent** | No object storage, no file table |
| A-8 | Associate sources with projects | **Partial** | One implicit source per project; client responses stored as `Client response` records with ids usable in `refs` |
| A-9 | Track processing status | **Absent** | Synchronous intake only |
| A-10 | Extract requirements from multiple sources | **Absent** | `analyse()` runs over single `source` |
| A-11 | Identify overlapping information | **Partial** | Multiple matching spans collapse into one row (`refs`), flag `duplicateCandidate`; works within one string |
| A-12 | Detect contradictory statements | **Partial** | `intelligence.py::conflicts` — see B-1 |
| A-13 | Maintain exact source references | **Implemented** | `{source,quote,start,end}` + validator |
| A-14 | Handle processing failures safely | **Partial** | AI failures degrade cleanly; no ingestion failures exist to handle |

**Net:** Module A is the largest structural gap. Nothing in it can be delivered without a source
table, a storage location, and a parser pipeline.

---

## 3. Module B — Advanced AI Intelligence (highest priority)

| # | Capability | Status | Evidence / gap |
|---|---|---|---|
| B-1 | Direct contradiction detection | **Implemented (P1)** | Nine deterministic rule families in `app/intelligence/contradiction.py`, each with a fixed severity and two verifiable spans: access guest-vs-register, accounts yes/no, permission read/write, budget vs recurring cost, stack must/must-not, two fixed dates, relative vs fixed date, two NFR targets, opposing intent. Measured on a 19-case labelled corpus (`fixtures/ai/conflicts.json`). Legacy `conflicts()` remains the extractor's own check |
| B-2 | Semantic contradictions | **Partial (P1)** | An opt-in, versioned (`semantic_conflicts@2`) provider pass returns structured conflicts; every quotation must appear **verbatim** in stored text and must not restate a rule finding, so fabricated evidence cannot persist. It is not an embedding/pair classifier: recall on unseen semantic paraphrases is unmeasured |
| B-3 | Cross-document contradictions | **Absent** | Single source (A-1) |
| B-4 | Conflicting technical decisions | **Implemented (P1)** | `stack.must_vs_must_not`: the same named technology required by one statement and forbidden by another |
| B-5 | Conflicting business rules | **Implemented (P1)** | `intent.opposition` (kept from the legacy engine) plus the budget/recurring-cost rule |
| B-6 | Conflicting deadlines | **Implemented (P1)** | `deadline.multiple_dates` (two distinct ISO dates) and `deadline.relative_vs_fixed` |
| B-7 | Conflicting permissions | **Implemented (P1)** | `permission.read_write_conflict`: "view only" vs an edit/manage action |
| B-8 | Structured conflict record (ID, statements, evidence refs, affected requirements, explanation, severity, suggested clarification, resolution status) | **Implemented (P1)** | `ContradictionPayload` validated by Pydantic: exactly two distinct statements with spans, category, affected requirements, explanation, suggested question, `detected_by`, `rule_id`; status lifecycle in the `findings` table |
| B-9 | Never silently resolve | **Implemented** | Conflicts land as `Proposed`; `review` requires an explicit `resolution` before `Confirmed` |
| B-10 | Explainable 100-point quality score (Clarity 25 / Completeness 20 / Testability 20 / Consistency 20 / Feasibility 15) | **Implemented (P1)** | `app/intelligence/quality.py` — deterministic rubric over the exact five dimensions and weights. Exact totals asserted for two requirements; scores only requirements that have a source span |
| B-11 | Explain every score / identify improvements | **Absent → Implemented (P1)** | Every point change is a `{rule_id, points, kind, rationale, fix}` entry; `suggestions` is drawn from those fixes and the Intelligence view renders each deduction with its remedy |
| B-12 | Exact duplicate detection | **Implemented (P1)** | Normalised comparison; identical text classifies `exact`. Two requirements citing the **same span** are never called duplicates. Measured: 3 exact findings across the 12 stored projects |
| B-13 | Paraphrased duplicate detection | **Partial (P1) → FAIL (P1.5)** | Measured on 50 held-out paraphrase pairs: recall **0.020**, precision 0.091 at the shipped threshold. The measured distributions of duplicate and distinct pairs overlap (median 0.48 vs 0.58) and a threshold sweep shows no setting exceeds ≈ recall 0.56 / precision 0.42. Lexical overlap cannot separate the two; an embedding-based measure is required (debt H1) |
| B-14 | Overlapping requirements | **Implemented (P1)** | `overlap` band (≥ 0.45) recommends *separate*, so related requirements are not proposed for merging. One such finding on real data |
| B-15 | Related-but-distinct classification | **Partial (P1.5)** | `related_distinct` band within a shared category, recommended action `retain`. Correct but mislabelled: 24 of 28 duplicate findings on real data are this case, so the `duplicate` kind mostly reports non-duplicates (debt M7) |
| B-16 | Merge / retain / separate actions | **Implemented** | `split`, `requirement` with `mergedInto`, cycle/self checks |
| B-17 | Scope creep detection vs approved scope | **Implemented (P1)** | `app/services/scope.py` diffs a saved snapshot against the current revision and classifies each difference as addition / removal / modification / constraint. Requires a baseline snapshot; without one the endpoint returns 422 |
| B-18 | Impact report (original scope, new request, affected requirements/deliverables, schedule impact, cost impact, required approval) | **Implemented (P1)** | Dependency propagation for affected requirements and deliverables; rule-derived schedule/cost labels with a `basis` string and an "indicative" framing in the UI |
| B-19 | Advanced ambiguity detection (vague terms, missing numeric constraints, unspecified behaviour/permissions, missing error handling, unclear NFRs) | **Implemented (P1.5)** | Seven checks in `app/intelligence/ambiguity.py`. Measured **30/30 recall** on held-out cases after three real bugs were fixed (percentage units never matched; the vague lexicon missed "acceptable"/"excellent"/"sufficient"; conditional branches counted as "no error path"). `plural_role` now requires permission context, and `missing_error_handling` is Medium on its own because it fired on 52 of 52 functional requirements |
| B-20 | Risk register (ID, category, probability, impact, score, evidence, affected requirements, mitigation, owner, status) | **Implemented (P1)** | Nine deterministic signals produce `risk` findings with `probability × impact`, category, evidence, affected requirements, mitigation, empty owner and status. Stored in `findings` rather than the register vocabulary (decision D5) |
| B-21 | Explainable, non-forecast risk predictions | **Implemented (P1)** | Every row states its `basis` (the countable fact that produced it) and the UI labels the register "Indicative risk, not a forecast" |
| B-22 | Adaptive clarification (adaptive questionnaires, contextual follow-ups, prioritisation, multi-requirement matching, incomplete/contradictory answer detection, technical recommendations, response history) | **Partial** | See Module C below |

---

## 4. Module C — Intelligent Clarification

| # | Capability | Status | Evidence / gap |
|---|---|---|---|
| C-1 | Adaptive questionnaires | **Partial** | Queue recomputes from applicability; `questionnaire()` groups by category |
| C-2 | Contextual follow-up questions | **Partial** | `Follow-up` record for vague accepted wording; two contextual question rewrites in `analyse()` |
| C-3 | Question prioritisation by uncertainty/impact/dependency/severity | **Implemented (P1)** | `services/ranking.py` scores `3·impact + 2·uncertainty + 2·fanout + 1·no_evidence`, gates out requirements whose parent is unconfirmed, and returns a `rank_reason`. Exposed at `/api/v1/.../clarification/next`; the legacy queue ordering is unchanged |
| C-4 | Multi-requirement response matching | **Implemented** | `interpret()` splits the reply into spans, matches each to a topic, one `Response` record per statement |
| C-5 | Incomplete-answer detection | **Absent** | — |
| C-6 | Contradictory-answer detection | **Partial** | `interpret()` re-runs `conflicts()` over prior responses plus new ones, so an answer contradicting an earlier answer is flagged |
| C-7 | Technical decision recommendations | **Partial** | `ALTERNATIVES` (8 topics) supplies 2–3 options with trade-off notes; shown as buttons |
| C-8 | Response history | **Implemented** | `Client response`/`Response` records with `previous`, `created`, `updated` |
| C-9 | Never discard original responses | **Implemented** | `review` blocks editing `Client response`/`Scope change` wording (`read-only` guard) |

---

## 5. Module D — Requirement Traceability

| # | Capability | Status | Evidence / gap |
|---|---|---|---|
| D-1 | Source → Evidence | **Implemented** | Span + source id |
| D-2 | Evidence → Requirement | **Implemented** | `rows[].refs` |
| D-3 | Requirement → Decision | **Implemented** | lifecycle, `origin`, `decisionOrigin`, `intent` |
| D-4 | Decision → Deliverable | **Implemented** | register `related` id |
| D-5 | Deliverable → Task | **Absent** | No task entity; deliverables and criteria are the deepest level |
| D-6 | → Acceptance criterion | **Implemented** | `Criterion` with `related`/`deliverable` |
| D-7 | → Approval | **Partial** | `Responsibility.approve`, entry `state`; no single approval chain per requirement |
| D-8 | Requirement dependency graph | **Partial** | `parent` links exist and are cycle-checked; no API to read the graph |
| D-9 | Relationship visualisation | **Absent** | No graph UI, no React Flow |
| D-10 | Requirement coverage | **Absent** | `readiness` = % confirmed of applicable, not coverage of sources |
| D-11 | Missing acceptance criteria detection | **Partial** | `checks()` "Acceptance" gate: every confirmed Functional requirement needs a criterion |
| D-12 | Unlinked deliverable detection | **Absent** | Deliverables may have empty `related`; nothing reports it |
| D-13 | Change impact propagation | **Partial** | Reopens linked confirmed `Deliverable`/`Criterion`; does not traverse dependencies |
| D-14 | Circular dependency prevention | **Implemented** | Parent-chain walk for requirements; containment walk for deliverables |
| D-15 | Every approved requirement stays traceable | **Implemented** | Validator rejects orphaned/incorrect spans |

---

## 6. Module E — Project Planning Intelligence

| # | Capability | Status | Evidence / gap |
|---|---|---|---|
| E-1 | Requirement prioritisation | **Partial** | 4-level severity with an explanation; no ranking output beyond the queue |
| E-2 | Dependency management | **Implemented** | Parent links, applicability, cycle checks |
| E-3 | Project estimation | **Absent** | No size/effort/cost model. `Sandbox.tsx` points are hardcoded demo constants |
| E-4 | Complexity analysis | **Absent** | — |
| E-5 | Milestone planning | **Partial** | `Milestone` records, ISO date extraction, deliverable association; no schedule |
| E-6 | Resource assignment | **Partial** | Responsibility roles per deliverable; no capacity/availability |
| E-7 | Risk-aware scheduling | **Absent** | No risk data to schedule against (B-20) |
| E-8 | Deliverable tracking | **Partial** | `state` + hierarchy tree; no progress/percent complete |
| E-9 | Explainable estimates with assumptions + confidence ranges | **Absent** | — |
| E-10 | Not presented as a quotation | **Implemented** | No estimates exist to misrepresent |

---

## 7. Module F — Technical Specification Generator

| # | Capability | Status | Evidence |
|---|---|---|---|
| F-1 | High-level architecture | Absent | — |
| F-2 | Component architecture | Absent | — |
| F-3 | Database schema | Absent | — |
| F-4 | ER diagrams | Absent | — |
| F-5 | API specifications | Absent | — |
| F-6 | Authentication requirements | Absent | — |
| F-7 | Integration requirements | **Partial** | `Integration` register (provider, purpose, function, owner, access status); no interface spec |
| F-8 | User stories | Absent | — |
| F-9 | Technical tasks | Absent | No task entity (D-5) |
| F-10 | Edge cases | Absent | — |
| F-11 | Testing scenarios | **Partial** | `Criterion` generation from confirmed wording |
| F-12 | Screen inventory | Absent | — |
| F-13 | User flows | Absent | — |
| F-14 | Wireframe descriptions | Absent | — |
| F-15 | Mark unresolved/unapproved status in output | **Partial** | Compiled brief tags each register line `[State]` and lists open checks; requirement status is not tagged inline |
| F-16 | Explain trade-offs and assumptions | **Partial** | `tradeoffs` per topic option in the decision UI; not carried into generated documents |

---

## 8. Module G — Documentation Studio

| # | Document | Status |
|---|---|---|
| G-1 | Project Brief | **Implemented** (single compiled document: original request, approved scope, exclusions, future work, 10 register sections, acceptance checklist, open checks, client questions — 17 sections) |
| G-2 | BRD | **Absent** |
| G-3 | SRS | **Absent** |
| G-4 | SOW | **Absent** |
| G-5 | Functional Requirements Specification | **Absent** (brief has an approved-scope section only) |
| G-6 | Non-Functional Requirements Specification | **Absent** |
| G-7 | Technical Design Document | **Absent** |
| G-8 | Architecture Document | **Absent** |
| G-9 | Risk Assessment | **Absent** (no risk register) |
| G-10 | Project Proposal | **Absent** |
| G-11 | Acceptance and Handover Document | **Partial** (acceptance register + completion checks, not a document) |
| G-12 | Editing | **Implemented** — `BriefEditor.tsx` textarea over `draft` |
| G-13 | Saving | **Implemented** — `draft` action + autosave + local recovery |
| G-14 | Version history | **Partial** — whole-project snapshots only; no per-document versions |
| G-15 | Source traceability in output | **Partial** — brief prints the original request and register lines with `related`; individual requirement citations are not emitted |
| G-16 | Approval status in output | **Partial** — register states are tagged; requirements are not |
| G-17 | PDF export | **Partial** — `window.print()` with print CSS only; no generated file |
| G-18 | DOCX export | **Absent** |
| G-19 | Markdown export | **Absent** — plain `.txt` download only |
| G-20 | Distinguish confirmed / assumption / unresolved / AI suggestion | **Partial** — `[State]` tags plus a dedicated `AI suggestion` register; assumptions and unresolved questions appear in separate sections |

---

## 9. Module H — Client Collaboration

Re-assessed at the end of Phase 5. The capability-token trust model is gone in team mode: every
request resolves an account and a project role before a handler runs.

| # | Capability | Status | Evidence |
|---|---|---|---|
| H-1 | Authenticated access | **Implemented** | `app/identity.py` — scrypt password hashing, HttpOnly `SameSite=strict` 12-hour sessions, revocation on sign-out |
| H-2 | Project-level permissions | **Implemented** | `members(project,user,role)` with Owner/Editor/Reviewer/Viewer enforced in the `authorize` dependency, not the UI |
| H-3 | Invitations | **Implemented** | Hashed single-use code, 24-hour expiry, registered accounts only, revocable |
| H-4 | Client questionnaire portal | **Partial** | Copyable/printable questionnaire; no separate client-facing portal |
| H-5 | Review UI for clients | **Implemented** | Members open the Workbench; Viewer is read-only, Reviewer may comment/review |
| H-6 | Comments | **Implemented (P5)** | Threaded via `parent`, author shown, `posted → resolved`, replies blocked on a resolved thread |
| H-7 | Document sharing | **Partial** | Export (MD/JSON/CSV/PDF/DOCX/OpenAPI); no share links |
| H-8 | Approval / rejection | **Implemented** | Rationale, exact version, actor, `superseded`; editing a record resets it to draft |
| H-9 | Activity history | **Implemented** | `activity` timeline with actor handle or an explicit local/system label |
| H-10 | Notifications | **Implemented (in-app)** | Read/unread notices with targets; no email channel |
| H-11 | Change requests | **Implemented (P5)** | Requirements, delivery/cost impact, risks, approvals, computed impact; baseline unchanged |
| H-12 | Meetings | **Partial** | Structured records (agenda, decisions, open questions, actions, participants); notes are ingested as a source; no transcription |

Migration to multi-user is blocked only on the items in
`docs/BRIEFREADY_PHASE_5_COMPLETION_REPORT.md` §6 (reset flows, headers, benchmarks), not on
authentication or authorization.

---

## 10. Module I — Meeting Intelligence

**Absent in full:** audio upload, transcription, requirement/decision/action-item extraction,
unresolved-question extraction, conflict detection from meetings, scope comparison, reviewable
proposals. No transcription dependency or storage exists.

The only adjacent capability is pasting a client reply into Clarification (`interpret`), which
covers the "reviewable proposed changes" half for text.

---

## 11. Module J — Integrations

| # | Capability | Status |
|---|---|---|
| J-1 | Extensible integration architecture | **Absent** — no interface, no credentials store, no webhook receiver |
| J-2 | GitHub / Jira / Trello / Drive / Calendar / Slack / Figma / Email | **Absent** — no client code |
| J-3 | Integration requirements captured as project data | **Partial** — `Integration` register seeded by 8 known provider names (`razorpay, stripe, paypal, auth0, firebase, google maps, twilio, aws s3, google analytics`), plus manual entry, with access readiness |
| J-4 | Implement only after core is stable | N/A — none implemented |

---

## 12. Cross-cutting 2.0 requirements

| Requirement | Status | Note |
|---|---|---|
| Workspace/tenant boundaries | **Partial (P5)** | Membership is per project; there is no tenant/organisation column |
| Backend-enforced permissions | **Implemented (P5)** | Owner/Editor/Reviewer/Viewer resolved server-side on every request; membership is re-validated again before a write commits |
| Immutable original evidence | **Implemented** | Source string is never rewritten; originals retained in `Client response` records |
| Immutable approval history | **Partial (P5)** | `work_versions` keeps every revision with actor and status, and approval names the exact version; legacy `events` rows are unchanged and still carry no actor |
| Input validation | **Implemented** | Pydantic bounds on every command (source 8,000; message 1,000/500; value 64,000; 24 fields; enum vocabularies) |
| Audit logging | **Partial** | Domain events yes; security/actor events no |
| Secure secrets management | **Implemented** | `GROQ_API_KEY` from environment only; nothing in source |
| Backup and restoration | **Partial** | In-DB snapshots only |
| Prompt-injection resistance | **Partial** | "treat as data" instruction + strict schema + quote-substring guard; no document-boundary framing |
| Enterprise navigation (12 areas) | **Partial (P1)** | 11 destinations exist; **Intelligence added in Phase 1**. Source Library, Architecture, Client Portal, Integrations and Settings remain absent |
| AI vs confirmed visual distinction | **Implemented** | Badges, origins, disabled post-decision controls |
| Interactive dependency graph / change comparison | **Partial** | Text diffing of two compiled briefs exists (`History.tsx`); no graph |
| Every control performs a real action | **Implemented (P1)** | `Sandbox.tsx` removed in W12; the last fabricated UI element is gone |

---

## 13. Summary (2026-12-08)

The Phase 0 counts in the earlier tables are retained as history but no longer describe the
product. Current status by module:

| Module | Status |
|---|---|
| Foundation | Implemented |
| A — Source Intelligence | Implemented with limitations (six formats; extraction synchronous) |
| B — Advanced AI Intelligence | Implemented with limitations (lexical semantic recall) |
| C — Intelligent Clarification | Implemented with limitations (one decision at a time) |
| D — Traceability | Implemented with limitations (no task entity) |
| E — Planning | Implemented with limitations (no calendars or calibration) |
| F — Technical Specifications | Implemented with limitations (no section-level editing) |
| G — Documentation Studio | Implemented with limitations (no share links) |
| H — Client Collaboration | Implemented with limitations (in-app notifications only) |
| I — Meeting Intelligence | Absent (no transcription or audio pipeline) |
| J — Integrations | Absent (the register captures requirements only) |

## 14. Phase 1.6, 2B, 2C, 3 and 4 — current implementation

### 1.6 — Stabilisation

`README.md` (setup, modes, verification), `.env.example`, `.gitignore`,
`.github/workflows/ci.yml` and `Siddharth/requirements.lock` (45 exact versions) exist. The CI YAML
parses and mirrors the locally passing commands, but it has never run on GitHub because the
repository still has no Git baseline.

### 2B — Cross-source relations

`services/cross_source.py` exposes `relationship()` (contradictory / equivalent / overlapping /
related_distinct / None), `precedence()`, and an advisory `precedence_hint()` attached to findings.
Authoritative source order is explicit configuration stored as a `Source precedence` work item; the
hint never resolves a finding. Drift diff and upload-time comparison use the same classifier.

Measured on `fixtures/cross_source/relations.json` (24 pairs): contradictory precision and recall
**1.00**, overall accuracy 0.583, paraphrase recall 0.20, and **zero** contradictions reported as
agreement. Full method and limits: `BRIEFREADY_CROSS_SOURCE_EVALUATION.md`.

Tests: `test_discovery_planning.py`, `test_specification.py::test_cross_source_classifier_never_calls_a_contradiction_a_duplicate`.

### 2C — Discovery

- Completeness: domain-aware coverage, per-category basis, gaps with a question and a reason
  (`services/completeness.py`, `GET /studio/completeness`).
- Readiness: weighted factors, blockers, band and ordered next actions
  (`services/readiness.py`, `GET /studio/readiness`).
- Refinement: original vs proposed wording, per-change reasons, suggested acceptance criterion
  (`services/refinement.py`, `POST /studio/refinements`). Applying is a separate explicit action in
  the UI that re-opens the requirement for review; nothing is rewritten by the proposal itself.
- Source precedence is configurable (`GET/POST /studio/precedence`).

Tests: `test_discovery_planning.py`; browser: `studio-browser.mjs`.

### 3 — Delivery intelligence

- PERT effort with confidence range, RICE and MoSCoW.
- Dependency- and capacity-aware schedule with `critical_path`, per-item `slack_days`, `critical`
  and `driver`, plus a `method` note stating that this is a dependency/capacity critical chain, not
  Goldratt's buffered method.
- Cost lines: labour plus infrastructure, licences and other (`CostLine`), all included in
  `Scenario.total` and `other_costs`.
- `POST /studio/scenarios/compare` returns duration/effort/cost deltas, added/removed items and
  warnings.
- Risks carry likelihood, impact, status and mitigation with a computed score and band; actual
  outcomes link an estimate and record actual hours with variance.

Tests: `test_discovery_planning.py`; browser: `studio-browser.mjs` (critical chain rendered).

### 4 — Technical specification

- `services/traceability.py` builds requirement → evidence → decisions → estimates → artefacts →
  criteria, and reports gaps: confirmed without criterion, decision without requirement, stale
  artefact (`GET /studio/traceability`).
- `GET /studio/items/{key}/diff/{before}/{after}` compares any two stored item versions.
- Test specifications now contain Given/When/Then scenarios per confirmed requirement, plus a short
  "how to use these scenarios" note.
- Exports remain MD/JSON/CSV/PDF/DOCX and validated OpenAPI.

Tests: `test_specification.py`; UI: traceability matrix and per-version diff in the Workbench.

### Verification

286 backend tests pass; the production build passes; three Playwright journeys pass in installed
Chrome against an isolated team-mode server. The live database was not modified (same SHA-256,
`user_version` 1, `RESULT OK`).
