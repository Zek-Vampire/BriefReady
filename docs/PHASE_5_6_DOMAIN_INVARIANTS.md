# BriefReady — Phase 5.6 Domain Invariants

## Authorization Invariants

**Only Owner or Reviewer may approve a requirement.**
This invariant must hold regardless of whether approval originates from:
- A legacy endpoint (PUT /api/projects/{token}/{key})
- A Workbench endpoint (POST /{action} command)
- A requirement command (action="requirement")
- A stakeholder response approval (apply_response)
- A refinement revision application
- A restored snapshot
- An AI recommendation
- A future integration

**Service enforcing this rule**: `requirements.approve()` service in `Siddharth/app/services/requirements.py`
**Route-operation permission matrix**: Every API route and mutation command must validate `requirement.approve` capability from the CAPABILITIES table in `identity.py`:
```python
"requirement.approve": frozenset({"Owner", "Reviewer"})
```

## Requirement Lifecycle Invariants

**Lifecycle and legacy status must never disagree.**
The `lifecycle` and `status` fields must be consistent at all times. Contradictory combinations such as `lifecycle = Unreviewed` and `status = confirmed` must not occur.

**Authoritative state model:**
- Working draft: `lifecycle = Draft` or `Unreviewed`
- Submitted revision: `lifecycle = Submitted` or similar
- Approved baseline: `lifecycle = Confirmed` and `status = confirmed`
- Rejected revision: `lifecycle = Rejected`
- Superseded revision: `lifecycle = Superseded`
- Deferred requirement: `lifecycle = Deferred`
- Archived requirement: `lifecycle = Archived`

**Derivation rule**: If compatibility requires both `status` and `lifecycle`, derive one from the authoritative state or validate their consistency at every write.

**Revision identity**: Two revisions may contain identical wording but represent different historical decisions. Revision identity must use explicit revision IDs, not wording equality.

**Canonical lifecycle service responsibility**:
- Creating requirements
- Editing requirements
- Proposing revisions
- Submitting revisions
- Approving revisions
- Rejecting revisions
- Deferring requirements
- Archiving requirements
- Restoring historical content (with explicit restoration semantics)

## Revision Identity Invariants

**Track exact requirement revisions rather than only requirement identifiers.**
- Latest working revision: The most recent revision in draft/submitted state
- Latest approved revision: The most recent revision with `lifecycle = Confirmed`
- Current review candidate: The revision currently being reviewed
- Historical revisions: All previous revisions preserved with their identity

**Alternative route protection**: All equivalent entry points performing requirement mutation must delegate to the same domain policy service. Do not rely on frontend restrictions, route names, HTTP methods, or middleware suffix matching.

## Approval Invariants

**Only authorized reviewers may approve a requirement.**
This invariant must be enforced at every entry point, including:
- Legacy approval endpoint
- Workbench approval endpoint
- Requirement command approval
- Stakeholder response approval
- Refinement application approval
- Snapshot restoration approval
- AI proposal application approval
- Register operations that indirectly modify requirements

**Approving a record without confirming the correct requirement revision creates a second source of truth.**
All requirement-revision approvals must route through the canonical lifecycle service.

**Restoring previously approved content must not become a mechanism for bypassing current approval restrictions.**
Historical approved versions may remain historically approved, but restoring their contents as the current working version must respect current authorization and lifecycle rules. An Editor must not restore arbitrary content into a newly approved current state without the required authority.

## Evidence Invariants

**Exact historical extraction resolution.**
When a historical segment or extraction identity is supplied, resolve that exact historical record. Never silently redirect a historical reference to the preferred extraction.

**Validation chain**: source → source version → extraction revision → segment → exact quotation at specified offsets.

**Reject mismatched identifiers**.
Project → Source → Source version → Extraction revision → Segment → Exact quotation.

**All relationships must be validated**:
```text
Project
  → Source
    → Source version
      → Extraction revision
        → Segment
          → Exact quotation
```

## Traceability Invariants

**Evidence identities, quotations, offsets and revision relationships are validated.**
The canonical evidence validator checks:
- Source identity
- Source version identity
- Extraction identity
- Segment identity
- Project ownership
- Offset bounds (0 <= start < end <= text length)
- Exact quotation at the specified offsets
- Unicode offset semantics

**A quotation appearing elsewhere in the same segment must not validate an incorrect span.**
The validator must verify the quotation at the specified offsets, not just anywhere in the text.

**Legacy requirement references must also be validated rather than accepted solely through `bool(row.get("refs"))`.**
A requirement with unresolved citations must not appear fully traced without an explicit qualification.

**Distinct traceability dimensions**:
- Source traceability
- Business objective traceability
- Design traceability
- Delivery traceability
- Test traceability
- Approval traceability

## Extraction Invariants

**Successful, failed and empty extraction attempts are durably recorded and correctly selected.**
- Every extraction attempt has a durable identity and recorded outcome.
- Statuses distinguish: Queued, Extracting, Completed, Completed with warnings, Empty, Failed, Cancelled.
- Only genuinely usable extraction results should become preferred automatically.
- A newer failed or empty attempt must not hide older usable content.
- Users can inspect failed attempts and explicitly choose historical extraction results where appropriate.

**Preferred usable extraction policy**:
- `current_extraction()` prefers the newest usable attempt (status IN ('ok', 'warning'))
- `usable_extraction()` returns the last extraction with status in USABLE = ("ok", "warning")
- `set_current_version()` only sets the current version for usable extractions
- Failed or empty extractions must not become the source head and hide older usable content

## Scheduling Invariants

**Typed dependencies, scheduling, resource constraints and external prerequisites behave correctly.**
- Many-to-many typed dependencies: Requires, Blocks, Refines, Implements, Tests, Affects, Conflicts with
- CPM with full precision: Earliest start, earliest finish, latest start, latest finish, total float, free float, critical tasks
- External prerequisites have meaningful availability dates where appropriate
- Working calendars distinguish project working days, individual availability, user-defined holidays
- Resource planning distinguishes effort from duration; does not assume increasing team size reduces duration proportionally

## Security Invariants

**Known authorization bypasses are eliminated and foundational security tests pass.**
- Universal capability enforcement: Every API route and mutation command uses the capability table
- CSRF protection: Suitable protection for cookie-authenticated mutations
- Authentication throttling: Improved with bounded memory usage and account-based throttling
- Security headers: Verified across all response types
- Session expiration and membership revocation work correctly

## Workspace Compliance Invariants

**No Git commands executed. No remote repository accessed. No protected data modified.**
All changes are made within the local workspace using filesystem tools only.