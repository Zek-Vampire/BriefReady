# BriefReady — Phase 5.6 Implementation Plan

**Date:** 2026-12-08
**Scope:** Critical domain integrity, provenance integrity, readiness and discovery, semantic intelligence, delivery intelligence, specification intelligence, collaboration and security, architectural and frontend maturation, comprehensive verification
**Overall status:** In progress — critical correctness gates passed; intelligence and validation gates remaining

## Stage 0 — Establish baseline
- Read local source files.
- Read existing reports.
- Establish protected database fingerprint: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`.
- Run baseline tests (305 backend tests passed in Phase 5.5).
- Create implementation ledger.
- Identify already corrected defects.

## Stage 1 — Critical domain integrity
- Universal approval policy: Every approval-capable route and command uses the canonical authorization and lifecycle policy.
- Canonical lifecycle service: Centralized service for creating, editing, proposing, submitting, approving, rejecting, deferring, and archiving requirements.
- Atomic requirement revisions: Refactor to use transaction-aware repository operations.
- Alternative route protection: All equivalent entry points delegate to the same domain policy service.

## Stage 2 — Provenance integrity
- Exact historical extraction resolution: When segment_id is supplied, resolve its extraction identity; when extraction_id supplied, use _exact_extraction() never silently redirect.
- Complete attempt history: All extraction attempts (successful, failed, empty) durably recorded via append-only semantics.
- Preferred usable extraction policy: current_extraction() prefers newest usable attempt; usable_extraction() filters to status IN ('ok', 'warning').
- Failed-version handling: Failed or empty extractions must not become the source head and hide older usable content.
- Canonical evidence validation: Shared validator verifying source→version→extraction→segment→offset→quotation chain.
- Historical evidence frontend: Frontend supports browsing extraction revisions and resolving historical citations.

## Stage 3 — Readiness and discovery
- Complete readiness correction: Risk consistency, requirement completeness, safe refinement, adaptive recommendations.
- Persistent discovery state: Structured state containing project understanding, candidate interpretations, accepted/rejected directions.
- Conversational integration: Integrate project assistant, recommendation engine, completeness analysis, clarification engine.

## Stage 4 — Semantic intelligence
- Candidate retrieval: Hybrid retrieval using lexical, entity matching, constraint matching.
- Relationship classification: Differentiate exact equivalent, semantic equivalent, partial overlap, contradictory, etc.
- Evidence-grounded synthesis: Structured validation without external semantic models.

## Stage 5 — Delivery intelligence
- Typed dependencies: Requires, Blocks, Refines, Implements, Tests, Affects, Conflicts with.
- Correct scheduling: CPM with full precision, earliest/latest start/finish, total/free float, critical tasks.
- External prerequisite frontend: Connect external prerequisite configuration to actual user interface.

## Stage 6 — Specification intelligence
- OpenAPI correctness: Path parameters, request/response schemas, pagination, error contracts.
- Meaningful schemas: Generate reviewable fields grounded in requirements; unknown fields as unresolved design questions.
- Architecture proposals: Project-specific decisions accounting for application type, scale, deployment environment, etc.
- Database proposals: Structured entities, attributes, data types, constraints, relationships.

## Stage 7 — Collaboration and security
- Typed comment targets: Discuss requirements, revisions, findings, sources, decisions, estimates, risks, architecture decisions.
- Domain-event consistency: Centralize domain change events; trigger staleness evaluation after mutations.
- Security hardening: Universal capability enforcement, CSRF protection, authentication throttling, security headers.

## Stage 8 — Architectural and frontend maturation
- Modularize where justified: Separate backend modules (requirements, discovery, sources, intelligence, planning, specs, traceability, collaboration, approvals, notifications, security policies).
- Frontend completeness: Every backend capability must have accessible UI workflow.
- User experience improvements: Typed API contracts, reduced duplicated request handling, coherent project workspace.

## Stage 9 — Comprehensive verification
- Backend tests: Run and verify.
- Frontend tests: Verify user workflows.
- Production build: Verify build passes.
- Browser journeys: Verify critical steps.
- Failure-injection tests: Verify atomicity and rollback.
- Security tests: Verify authorization enforcement.
- Performance benchmarks: Report measurements.
- Accessibility checks: Document available checks.
- Final documentation: Produce all required reports.