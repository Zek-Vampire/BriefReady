# BriefReady — Phase 5.6 Domain Invariants

Canonical rules that every code path must obey. These invariants are enforced by the domain service layer, not only by route middleware.

## Authorization

| Rule | Enforcement |
|---|---|
| Only Owner or Reviewer may approve a requirement | `require(role, "requirement.approve")` in `requirements.approve()` and all approval routes |
| Only Owner or Editor may edit a requirement's wording | `require(role, "requirement.edit")` in `requirements.edit()` and review commands |
| Reviewer may approve through designated endpoints only | Route middleware restricts Reviewer to `/review`, `/comments`, `/read`, `/change-requests`, `/evidence` |
| Authorization failures return HTTP 403 | `require()` raises `HTTPException(403, ...)` |
| Invalid input returns HTTP 422 | `must()` raises `HTTPException(422, ...)` |
| Missing authentication returns HTTP 401 | `authorize()` middleware |
| Inaccessible project returns HTTP 404 | `authorize()` middleware and `store.load()` |

## Requirement lifecycle

| Rule | Enforcement |
|---|---|
| Lifecycle and legacy `status` must never disagree | `sync_status()` derives `status` from `lifecycle` on every write |
| A confirmed requirement whose answer changes loses approval | `edit()` demotes to `Unreviewed` with `decisionOrigin="Edited after approval"` |
| Explicit confirmation requires `requirement.approve` | `edit()` checks `lifecycle == "Confirmed"` → `require(role, "requirement.approve")` |
| Ordinary editing requires `requirement.edit` | `edit()` checks `lifecycle != "Confirmed"` → `require(role, "requirement.edit")` |
| Restoration creates an unapproved working copy | `restored_rows()` demotes confirmed rows to `Unreviewed` |

## Revision identity

| Rule | Enforcement |
|---|---|
| Approval must match the exact submitted revision wording | `validate_pending_revision()` checks `proposed == answer.strip()` |
| Only the current pending revision may be approved | `validate_pending_revision()` checks `row.refinement_revision == revision_id` |
| A settled revision cannot be re-approved | `settle_revision()` requires `status == 'submitted'` |
| Approved revision identity recorded separately | `row["approved_revision"] = revision_id; row.pop("refinement_revision")` |
| Pointer changes persisted in same transaction | `approve()` accepts `conn`; `store.save()` and `settle_revision()` share the transaction |

## Source versions

| Rule | Enforcement |
|---|---|
| Only usable extractions become preferred | `usable_extraction()` filters to `("ok", "warning")` |
| Newer failed/empty version doesn't hide older usable | `promote_usable_version()` only promotes when `candidate.version > current.version` |
| Failed/empty attempts durably recorded | `_record_failed_attempt()` creates extraction with `status="failed"` |
| Historical citations never redirected to preferred | `evidence()` uses `segment_id` or `extraction_id` to resolve exact attempt |

## Evidence

| Rule | Enforcement |
|---|---|
| Quotation must exactly match offsets in provenance text | `exact_span()` checks `text[start:end] == quote` |
| No `quote in text` fallback | Removed; exact span only |
| Original references validated against project source | `_reference_ok()` with `source == "original"` |
| Client response references validated against response text | `_reference_ok()` with `kind == "Client response"` |
| Upload references validated through evidence chain | `_reference_ok()` with `version` → `_evidence_ok()` |

## Scheduling (CPM)

| Rule | Enforcement |
|---|---|
| Forward pass: `earliest_start = max(earliest_finish of predecessors)` | `delivery.scenario()` |
| Backward pass: `latest_finish = min(latest_start of successors)` | `delivery.scenario()` |
| Full precision internally; round only for presentation | Internal float arithmetic |
| Free float calculated separately | `delivery.scenario()` |
| Scheduling cycles rejected | DAG validation in `delivery.scenario()` |
| Only scheduling dependencies influence scheduling | Typed relationships; only `Requires`/`Blocks` etc. that are scheduling-type |

## Traceability

| Rule | Enforcement |
|---|---|
| Missing link reported as gap, never inferred | `traceability.matrix()` reports gaps for each missing dimension |
| Separate dimensions with actual denominators | Source, business objective, design, delivery, test, approval |
| Count actual relationships, not record counts | `buckets()` maps requirement IDs to linking records |
| Distinguish missing/valid/stale/invalid/not-applicable | Gap kinds in matrix output |
| Exportable matrix | `GET /studio/traceability` returns full JSON |

## Notifications

| Rule | Enforcement |
|---|---|
| Requirement edit triggers `notify_stale()` | `store.save()` path calls `repo.notify_stale()` |
| Revision approval triggers `notify_stale()` | `api.py` approval endpoint calls `repo.notify_stale()` |
| Revision rejection updates review state | Workbench review endpoint sets status |
| Stakeholder response triggers invalidation | `confirm_response()` in `requirements.py` |
| Snapshot restoration triggers invalidation | `restored_rows()` + `store.save()` |
