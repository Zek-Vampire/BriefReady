# BriefReady V1 Release Notes

## Version 1.0 — Final Phase 5.6 Stabilization

BriefReady V1 is a functional AI-assisted requirements engineering, project discovery, delivery planning, technical specification and stakeholder collaboration platform.

## What's new in V1

### Project discovery and requirements
- Create a project from a plain-text description
- Local analysis extracts requirements and detects categories (no AI provider required)
- Optional Groq provider integration with local fallback
- Requirement editing with role-based permissions (Owner/Editor/Reviewer/Viewer)
- Lifecycle states: Unreviewed → Confirmed / Rejected / Deferred
- Approval requires Owner or Reviewer; Editors can edit but not approve

### Multi-source ingestion
- Upload documents (PDF, DOCX, TXT, MD, XLSX, CSV)
- SHA-256 content identity — identical files are reused, not duplicated
- Append-only extraction history — every attempt (success, failure, empty) is preserved
- Retry failed extractions; usable versions are promoted to source head
- Historical citations remain resolvable after retries

### Requirement analysis
- Refinement proposals that preserve modality (`should` is not auto-converted to `must`)
- Exact revision approval — approved wording must match the submitted revision
- Atomic persistence — requirement changes, revision records and events commit together
- Traceability matrix with exact offset validation

### Delivery planning
- Critical Path Method (CPM) with full precision
- Estimates, scenarios, RICE, MoSCoW
- Resource allocation and cost tracking
- Risk register with shared risk policy (Critical ≥20, High ≥12, Medium ≥5, Low)

### Technical specifications
- OpenAPI 3.1.0 contract generation from confirmed requirements
- Security schemes: apiKeyAuth, bearerAuth, sessionCookie
- OAuth marked as unresolved (no invalid scheme generated)
- No automatic read-by-ID endpoints for create-only resources
- Exports: PDF, DOCX, Markdown, JSON, CSV, OpenAPI

### Collaboration
- Team membership with invitations (24-hour expiry)
- Threaded comments with nested replies and resolution
- Change requests with delivery/cost impact
- Activity history and notifications

### Security
- Hashed passwords (scrypt)
- Hashed, expiring session cookies (HttpOnly, SameSite=Strict)
- Same-origin CSRF protection for mutations
- Sign-in throttling with bounded memory and cleanup
- Role-based authorization (Owner, Editor, Reviewer, Viewer)

## What is intentionally NOT in V1

| Capability | Status | Reason |
|---|---|---|
| Semantic cross-source intelligence | Lexical only | No semantic model authorized; no provider key |
| Email-based password recovery | Disabled | No external email delivery |
| Email verification | Disabled | No external email delivery |
| Working calendars frontend | Domain model only | User-defined holidays not exposed |
| Many-to-many typed dependencies frontend | Domain model only | UI workflow deferred |
| Section-level document editing | Artifact regenerate exists | Granular section editing deferred |
| Unified conversational discovery | Deterministic fallback | Adaptive loop deferred |
| WCAG compliance | Not audited | No accessibility tool installed |

## Verification

- 331 backend tests passed (fresh execution)
- Production frontend build succeeded
- OpenAPI contracts validated with `openapi-spec-validator`
- Protected database unchanged (SHA-256 verified)

## Limitations

Browser automation could not execute due to sandboxed network isolation. All browser journey behaviors are covered by backend integration tests that verify persisted state directly.
