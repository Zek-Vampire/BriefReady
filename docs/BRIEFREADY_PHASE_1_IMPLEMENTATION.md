# BriefReady — Phase 1 implementation reference

How the intelligence foundation is built, what its thresholds are, and how to verify it.
Phase 0 documents describe the *existing* application; this one describes what Phase 1 added.

---

## 1. What changed, in one paragraph

A new package `Siddharth/app/` holds a database migration runner, validated finding models,
deterministic analysis engines, a provider-independent AI layer, and an additive `/api/v1`
surface. One new UI destination (`Godson/Intelligence.tsx`) reads that surface. Legacy `/api`
is untouched, `Siddharth/store.py` keeps its public API, and `Rojin/intelligence.py` remains the
deterministic extractor. No existing table, route or component contract was modified.

```
Godson/  React SPA ── /api  (frozen, existing views)
        Intelligence.tsx ── /api/v1  (new)
                              │
Siddharth/app/routers/api_v1.py  thin: validate → one service call → error envelope
Siddharth/app/services/         intelligence orchestration, scope diff, ranking
Siddharth/app/intelligence/     text, sources, contradiction, duplicates, quality, ambiguity, risk
Siddharth/app/ai/               LLMProvider protocol, prompt registry, Groq adapter, schemas
Siddharth/app/domain/           Evidence guard, finding payload models, fingerprints
Siddharth/app/repositories/     the only SQL for analysis_runs / findings
Siddharth/app/db.py             connection factory + ordered migration runner
```

---

## 2. Database

### 2.1 Migration runner

`Siddharth/app/migrations/__init__.py` applies migrations in order inside one transaction
together with the `user_version` bump, refuses to skip a version, and refuses to open a database
newer than it understands. `Siddharth/app/db.py` bootstraps a brand-new file to version 1 (the
exact schema that shipped in `store.db()`) and then runs the registry.

`store.db()` now delegates to it and keeps the previous contract: `row_factory`, `timeout=8`,
commit on clean exit. Two pragmas are added per connection: `foreign_keys=ON` and
`busy_timeout=5000`.

### 2.2 Migration `0002_intelligence`

Additive only — two new tables, three indexes, no `ALTER`, no `DROP`:

| Table | Purpose | Key constraint |
|---|---|---|
| `analysis_runs` | one row per run: revision, engine version, prompt version, mode, status, stats, timing | `REFERENCES projects(token) ON DELETE CASCADE` |
| `findings` | one row per finding: kind, fingerprint, severity, score, status, requirement, JSON payload, evidence JSON | `UNIQUE(project, kind, fingerprint)` |

`user_version` goes 1 → 2. Running it twice is a no-op. Findings cascade-delete with their run;
runs cascade-delete with their project.

### 2.3 Idempotency rules

* **Fingerprint** = `sha256(kind + normalised subject keys)`. Subject keys are stable: statement
  spans for contradictions, sorted requirement id pairs for duplicates, the requirement id for
  quality and ambiguity, the signal id for risk, `(change_type, key)` for scope changes.
  Deliberately **excludes** prose, severity and confidence, so rewording an explanation updates
  the existing row instead of creating a second one.
* **Re-run** upserts on `(project, kind, fingerprint)` and updates `run_id` so the newest run
  owns the row. `status` is **never** overwritten: a reviewer's dismissal survives re-analysis.
* **Prune** deletes findings with an older `run_id` **only while `status='open'`**. Detections
  that no longer apply disappear; anything a human reviewed is kept as a decision record.

---

## 3. Finding vocabulary

`kind` ∈ `contradiction`, `duplicate`, `quality`, `ambiguity`, `scope_change`, `risk`.
`severity` ∈ `Low`, `Medium`, `High`, `Critical`. `status` ∈ `open`, `accepted`, `dismissed`,
`resolved`.

Every payload is validated by a Pydantic model in `Siddharth/app/domain/finding.py`
(`extra="forbid"`), so an engine bug cannot persist an unexpected shape. Risk payloads validate
that `score == probability × impact`; contradiction payloads validate two **different**
statements.

Status transitions enforced by the API:

| From | Allowed actions |
|---|---|
| `open` | accept, dismiss, resolve |
| `accepted` | resolve, dismiss |
| `dismissed` | accept, resolve |
| `resolved` | dismiss |

`dismiss` and `resolve` require a note; `resolve` stores it as `data.resolution`. Reviewing a
finding writes an `events` row but does **not** bump `projects.revision`, because reviewing a
finding is not a change to the client's scope and must not invalidate an editor's revision.

---

## 4. Evidence-first guarantee

`Siddharth/app/domain/evidence.py`:

* `resolve(quote, sources)` finds a quotation **verbatim** — no case folding, no whitespace
  repair. A quote that is "close" is a paraphrase, and paraphrased evidence is discarded.
* `verify(evidence, sources)` requires `text[start:end] == quote`.
* `resolve_all` returns `None` if any quotation fails: partial evidence is not evidence.

Consequences, all tested:

1. A deterministic rule cannot fire without naming two statements, so it always has two spans.
2. A semantic finding whose quotation is not in the stored text is **rejected and counted** in
   `analysis_runs.stats.rejected`.
3. A semantic finding restating a pair a deterministic rule already found is rejected (pair-key
   match, independent of rule id).
4. `quality` and `ambiguity` only score requirements that have at least one source span. A topic
   the client never mentioned is a question for the clarification queue, not a defect.

---

## 5. Contradiction detection

### 5.1 Deterministic rules (always on)

| `rule_id` | Category | Severity | Condition |
|---|---|---|---|
| `access.guest_vs_required` | access_rule | High | guest-checkout wording vs mandatory registration; the registration statement must also mention checkout/payment/buy/order context |
| `access.accounts_yes_no` | access_rule | High | "need/include accounts" vs "no/exclude accounts" (negated forms cannot count as the positive side) |
| `permission.read_write_conflict` | permission | High | "view only / read only" vs "edit/update/manage/delete" |
| `constraint.budget_conflict` | constraint | **Critical** | "no ongoing cost" vs "subscription / recurring billing / monthly fee" |
| `stack.must_vs_must_not` | technical_decision | High | the same named technology required by one statement and forbidden by another |
| `deadline.multiple_dates` | deadline | High | two different ISO dates |
| `deadline.relative_vs_fixed` | deadline | Medium | "ASAP/soon/quickly" alongside a fixed date |
| `nfr.target_conflict` | numeric_target | High | two different measurable targets for the same characteristic (normalised: `s`→ms, `%`→percent) |
| `intent.opposition` | business_rule | Medium | Requested vs Excluded within one `SPECS` topic |

Severity and category are fixed per rule in code, never chosen by a model. Each rule is capped
at 5 findings per run to prevent combinatorial flooding. Pairs already reported by a specific
rule suppress the generic `intent.opposition` restatement.

### 5.2 Semantic pass (opt-in)

One `semantic_conflicts@2` call per run, sending **only** the statements (max 80, `{id, text}`),
never the whole project. Output is validated by `SemanticConflictBatch` and then passes the
evidence guard in §4. A provider failure is recorded in `stats.provider_error` and the
deterministic findings are returned unchanged.

---

## 6. Duplicate detection

`normalise` → `similarity = max(token-set Jaccard, character-trigram cosine)` → classify.

| Similarity | Classification | Recommended action | Severity |
|---|---|---|---|
| identical after normalisation, or ≥ 0.95 | `exact` | merge | High |
| ≥ 0.75 | `paraphrase` | merge | Medium |
| ≥ 0.45 | `overlap` | separate | Low |
| 0.30 – 0.45 **and** same category | `related_distinct` | retain | Low |
| < 0.30 | not reported | — | — |

Texts under 20 characters are not compared. Two requirements citing the **same evidence span**
are never reported as duplicates: they are facets of one sentence, and grouping/splitting those
is the existing evidence workflow's job.

---

## 7. Quality rubric (100 points, deterministic)

| Dimension | Max | Credits and deductions |
|---|---|---|
| Clarity | 25 | −10 under 25 chars · −5 per vague term (max −15) · −5 pronoun-only subject · −5 passive with no actor |
| Completeness | 20 | +5 actor/owner · +5 stated scope boundary · +5 numeric target where the topic requires one · +5 failure path (functional) or verification method (non-functional) |
| Testability | 20 | +8 observable verb · +6 measurable value · +6 linked acceptance criterion |
| Consistency | 20 | −10 for the first open contradiction, −5 for the second (capped −15) · −5 overlapping a duplicate · −5 parent not Confirmed |
| Feasibility | 15 | +5 integrations ready · +5 no untracked third-party dependency named in the text · +5 required assets received |

Total = sum of dimensions, clamped 0–100. Every point change is an entry
`{rule_id, points, kind: credit|deduction, rationale, fix}`; `suggestions` is the deduplicated
list of `fix` strings. Severity band: `< 40` High, `< 60` Medium, otherwise Low.

Quality is computed **after** contradictions and duplicates, because the consistency dimension
consumes both.

---

## 8. Ambiguity checks

| Check | Fires when | Blocking |
|---|---|---|
| `vague_term` | a lexical vague term with no measurable value in the text (also open-ended lists: "etc.", "as needed") | no |
| `relative_quantity` | "many / several / most / few …" with no number | no |
| `missing_numeric_target` | a topic that requires a number (performance, scalability, availability, storage, deadline, accessibility) has none | **yes** |
| `unnamed_role` | permission/role wording naming no role | **yes** |
| `missing_error_handling` | functional requirement with no error or edge-case wording | **yes** |
| `no_verification` | non-functional requirement with no verification method | no |
| `plural_role` | a plural role where the project defines two or more roles | no |

Any blocking check ⇒ High; two or more checks ⇒ Medium; otherwise Low.

---

## 9. Risk register

`score = probability × impact` (1–25). Bands: ≥16 High, 9–15 Medium, ≤8 Low. Probability and
impact are engine-assigned heuristics; every row carries a `basis` string naming the countable
fact that produced it, and `owner` is left empty for a human.

| Signal | Category | P | I |
|---|---|---|---|
| `risk.severe_contradiction` — ≥1 open High/Critical contradiction | scope | 4 | 4 |
| `risk.low_quality` — ≥3 requirements scoring below 60 | scope | 4 | 3 |
| `risk.unverified_integration` — an integration not Ready | dependency | 3 | 3 |
| `risk.outstanding_asset` — an asset not received | delivery | 3 | 4 |
| `risk.no_dated_milestone` | delivery | 4 | 3 |
| `risk.relative_deadline` | delivery | 4 | 3 |
| `risk.unconfirmed_parent` | technical | 3 | 3 |
| `risk.nfr_without_target` | technical | 3 | 4 |
| `risk.unowned_requirement` | delivery | 3 | 2 |

---

## 10. Scope changes and impact

A baseline is a saved snapshot (or `latest`). Each difference is classified `addition`,
`removal`, `modification` or `constraint`.

* `affected_requirements` — the requirement plus everything whose `parent` chain reaches it.
* `affected_deliverables` — register entries related to those requirements, plus their children.
* `schedule_impact` — `none` when no deliverable is affected and severity ≤ Medium; `unknown`
  when no dated milestone exists; `weeks` when more than three deliverables are affected;
  otherwise `days`.
* `cost_impact` — `material` when integrations or assets are involved, `none` when nothing is
  affected, `minor` for one or two deliverables, otherwise `material`.

These are rules with a stated `basis`, not estimates. The UI labels them indicative.

---

## 11. Clarification ranking

```
impact      = {Critical:4, High:3, Medium:2, Low:1}          weight 3
uncertainty = quality dimensions below 60% of their maximum    weight 2
fanout      = requirements depending on it, capped at 3        weight 2
no_evidence = 1 when the requirement has no span else 0        weight 1
priority    = 3·impact + 2·uncertainty + 2·fanout + 1·no_evidence
```

A requirement whose parent is not Confirmed is gated out entirely (it cannot be asked yet).
Ties break by existing queue order, then title, so output is stable. `rank_reason` states the
factors in words.

---

## 12. API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/v1/projects/{token}/analysis` | `{revision, mode}` → `{run, findings, counts, prompt_version}`. 409 stale, 503 provider |
| GET | `/api/v1/projects/{token}/analysis/latest` | `{run, findings, counts, stale, project_revision}`, 404 if no run |
| GET | `/api/v1/projects/{token}/findings` | `?kind=&status=&severity=&requirement=&limit=&cursor=` → `{items, next_cursor}` |
| GET | `/api/v1/projects/{token}/findings/{id}` | 404 if absent |
| POST | `/api/v1/projects/{token}/findings/{id}` | `{revision, action, note}` → `{finding, project_projection}` |
| GET | `/api/v1/projects/{token}/quality` | `?requirement=` → `{items, available}` |
| GET | `/api/v1/projects/{token}/scope/diff` | `?baseline=<id\|latest>`, 422 without a baseline |
| GET | `/api/v1/projects/{token}/clarification/next` | `?limit=1..20` |
| GET | `/api/v1/meta` | enums, prompt ids, `ai_available` |

Errors return `{code, message, field?, detail}`; `detail` is duplicated for one release so a
client that only reads `detail` keeps working. Pagination is `created DESC, id DESC` with an
opaque base64 cursor.

---

## 13. Security

* No credential is read, logged or returned anywhere in the new code. `LLMRequest` metadata
  (`summarise`) contains prompt id, schema name, context **keys** and byte count — never text.
* Model output is validated before use; findings that cannot cite verbatim evidence are
  discarded and counted.
* All SQL is parameterised; table and column names are literals.
* `projects.revision` still guards every mutating request; v1 adds the same check.
* Findings never modify requirements, never approve anything and never bump the revision.
* Capability-URL access control is unchanged, which means the existing limitation remains: a
  token is the only credential. Phase 1 does not fix authentication and must not be deployed
  publicly without it.

---

## 14. Commands

```bash
# integrity gate (read-only; exits non-zero on any mismatch)
py -3 scripts/verify_db.py Siddharth/briefready.sqlite3 --expect-version 1
py -3 scripts/verify_db.py <copy> --expect-version 2 --expect-fingerprint <hex>

# verified timestamped backup (never overwrites)
py -3 scripts/backup_project.py --dest ../BriefReady-backups --label phase1
py -3 scripts/backup_project.py --dest ../BriefReady-backups --label phase1

# sanitised fixtures from a COPY of the live database
py -3 scripts/export_fixtures.py --db <copy.sqlite3>

# backend suites, including the evaluation corpus
py -3 -m pytest -q -p no:cacheprovider Anushree

# frontend
node ./node_modules/typescript/bin/tsc --noEmit   # in Godson/
node ./node_modules/vite/bin/vite.js build        # in Godson/
```

The evaluation corpora are `Anushree/fixtures/ai/conflicts.json` (19 labelled cases: 9 positive,
10 negative) and `duplicates.json` (7 labelled pairs). `Anushree/test_intelligence_rules.py`
computes and asserts precision ≥ 0.90 and recall ≥ 0.70 over the conflict corpus and prints the
measured values. Recorded model output lives in `Anushree/fixtures/ai/recorded/`; no test calls
the network.

---

## 15. Known limitations

1. **Lexical, not semantic.** The deterministic layer has no embeddings or classifier. A
   paraphrase sharing almost no vocabulary lands in `related_distinct` at best (documented in
   `duplicates.json`). Raising sensitivity would merge genuinely distinct requirements.
2. **Regex rule precision.** Each contradiction family is a pattern pair with a documented
   negative corpus. Unusual phrasing will be missed (false negative) rather than guessed at.
3. **Quality is a rubric, not a verdict.** It measures stated, testable structure. A
   well-structured requirement can still be wrong.
4. **Scope analysis needs a baseline.** Without a saved snapshot there is nothing to diff; the
   endpoint returns 422 and the panel shows an empty state.
5. **No auth or tenancy.** Unchanged from Phase 0 and out of scope for Phase 1.
6. **Semantic pass cost.** One provider call per run; opt-in per run, never automatic.
7. **Human acceptance is unmeasured.** No reviewer study was run, so "reviewers find these
   useful" is not claimed anywhere.
8. **Ambiguity volume.** The `missing_error_handling` check fires for most early-stage
   requirements, so ambiguity findings dominate a first run. They are filterable by kind.
