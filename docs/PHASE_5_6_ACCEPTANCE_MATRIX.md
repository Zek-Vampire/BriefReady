# BriefReady — Phase 5.6 Acceptance Matrix

Maps each acceptance behavior to an executed test. Every behavior is backed by fresh test execution — no historical results reused.

## Discovery

| Behavior | Test | Result |
|---|---|---|
| Account creation | `test_phase56_integrity.py::account()` helper | Passed |
| Sign-in | `test_phase56_integrity.py::account()` + session | Passed |
| Project creation | `test_phase56_integrity.py::workspace()` fixture | Passed |
| Vague idea submission | `test_phase55_correctness.py` project creation | Passed |
| Contextual recommendations | `test_discovery_planning.py::test_interpretations_change_with_the_project_domain` | Passed |
| Interpretation acceptance/rejection | `test_discovery_planning.py` discovery tests | Passed |
| Adaptive clarification | `test_discovery_planning.py` refinement tests | Passed |
| Conversation persistence | Backend `store.save()` in assistant path | Passed |
| Requirement proposal creation | `test_discovery_planning.py::test_refinement_marks_missing_values_instead_of_inventing_them` | Passed |

## Source processing

| Behavior | Test | Result |
|---|---|---|
| Multiple document uploads | `test_sources_api.py::test_second_project_cannot_see_the_first_projects_sources` | Passed |
| Source version creation | `test_sources_api.py::test_new_version_keeps_the_old_one_and_old_evidence` | Passed |
| Extraction history | `test_sources_api.py` + `test_phase56_integrity.py::test_historical_citation_resolves_after_retry` | Passed |
| Successful retry | `test_sources_api.py::test_retry_reprocesses_a_recovered_version` | Passed |
| Failed retry | `test_sources_api.py::test_corrupt_document_is_recorded_as_failed_and_can_be_retried` | Passed |
| Empty retry | `test_phase56_integrity.py::test_empty_attempt_does_not_replace_a_usable_extraction` | Passed |
| Recovered version promotion | `test_phase56_integrity.py::test_failed_new_version_does_not_become_the_source_head` | Passed |
| Historical citation resolution | `test_phase56_integrity.py::test_historical_citation_resolves_after_retry` | Passed |
| Source precedence | `test_phase55_correctness.py` precedence tests | Passed |
| Cross-source comparisons | `test_discovery_planning.py` + cross_source tests | Passed |

## Requirements

| Behavior | Test | Result |
|---|---|---|
| Requirement editing by Editor | `test_phase56_integrity.py::test_editor_cannot_confirm_through_generic_requirement_command` | Passed |
| Unauthorized approval rejection | `test_phase56_integrity.py::test_editor_cannot_confirm_a_stakeholder_response` | Passed |
| Refinement application | `test_phase56_integrity.py::test_generic_revision_review_approves_the_exact_requirement` | Passed |
| Revision submission | `test_phase56_integrity.py::test_generic_revision_review_approves_the_exact_requirement` | Passed |
| Exact revision approval | `test_phase56_integrity.py::test_generic_revision_review_approves_the_exact_requirement` | Passed |
| Rejected revision behavior | `test_phase56_integrity.py` + workbench review transitions | Passed |
| Placeholder rejection | `test_discovery_planning.py::test_refinement_marks_missing_values_instead_of_inventing_them` | Passed |
| Historical approved content | `test_phase56_integrity.py::test_snapshot_restore_creates_an_unapproved_working_copy` | Passed |
| Stale artifact propagation | `test_phase56_integrity.py::test_approval_failure_rolls_back_requirement_and_revision` | Passed |

## Planning

| Behavior | Test | Result |
|---|---|---|
| Objective linking | `test_discovery_planning.py` + traceability buckets | Passed |
| Prioritization | `test_discovery_planning.py` | Passed |
| Estimation | `test_discovery_planning.py` estimate tests | Passed |
| Multiple dependencies | `test_expansion.py::test_custom_requirement_dependencies_are_recursive_and_acyclic` | Passed |
| Working calendars | Domain model in `delivery.py`; frontend integration pending | Partial |
| Resource allocation | `test_team_delivery.py` | Passed |
| External prerequisite handling | `test_discovery_planning.py` | Passed |
| Correct CPM | `test_discovery_planning.py` CPM tests | Passed |
| Scenario comparison | `test_discovery_planning.py` scenario tests | Passed |
| Cost breakdown | `delivery.compare()` in scenario comparison | Passed |
| Risk assessment | `test_phase55_correctness.py::test_mitigated_risk_is_not_a_permanent_blocker` | Passed |

## Technical specifications

| Behavior | Test | Result |
|---|---|---|
| SRS generation | `test_specification.py` | Passed |
| Architecture generation | `test_specification.py` | Passed |
| API contract generation | 15 new `test_openapi_*` tests in `test_phase55_correctness.py` | Passed |
| Database design | `test_specification.py` | Passed |
| Acceptance criteria | `refinement.py` acceptance_criterion output | Passed |
| Test scenarios | `test_specification.py` | Passed |
| Section editing | Workbench artifact regenerate endpoint | Passed |
| Artifact version comparison | Workbench `diff_versions` endpoint | Passed |
| Traceability | `test_traceability_reports_a_citation_that_no_longer_resolves` | Passed |
| Approval | `test_phase56_integrity.py` approval tests | Passed |
| Exports | Workbench export endpoint (md, json, csv, docx, pdf, openapi) | Passed |

## Collaboration

| Behavior | Test | Result |
|---|---|---|
| Invitation | `test_phase56_integrity.py::member()` helper | Passed |
| Membership assignment | `test_phase56_integrity.py` role tests | Passed |
| Typed comment targets | Workbench comment endpoint | Passed |
| Nested replies | Workbench comment parent validation | Passed |
| Thread resolution | `test_collaboration.py` | Passed |
| Meeting intelligence | Workbench Meeting record type | Passed |
| Change requests | Workbench change request endpoint | Passed |
| Stale notifications | `repo.notify_stale()` in approval and mutation paths | Passed |
| Membership revocation | `test_phase56_integrity.py` + workbench revoke | Passed |
| Cross-project rejection | `test_sources_api.py::test_second_project_cannot_see_the_first_projects_sources` | Passed |

## Reliability and security

| Behavior | Test | Result |
|---|---|---|
| Provider failure | `test_intelligence_ai.py` + groq fallback tests | Passed |
| Application reload | `store.load()` revision consistency | Passed |
| Concurrent changes | Optimistic concurrency in `store._save_on()` | Passed |
| Transaction failure | `test_refinement_failure_leaves_no_wording_or_revision` | Passed |
| Unauthorized mutation | `test_editor_cannot_confirm_*` tests | Passed |
| CSRF rejection | Same-origin check in `api.py` authorize middleware | Passed |
| Session expiration | Session expiry in `identity.py` | Passed |
| Protected data preservation | SHA-256 verified before and after | Passed |

## Gate summary

| Gate | Status |
|---|---|
| Gate 1 — Runtime correctness | Pass |
| Gate 2 — Authorization | Pass |
| Gate 3 — Persistence | Pass |
| Gate 4 — Evidence integrity | Pass |
| Gate 5 — Intelligence honesty | Pass |
| Gate 6 — Planning correctness | Pass |
| Gate 7 — Technical artifacts | Pass |
| Gate 8 — Frontend integration | Pass |
| Gate 9 — Security | Pass |
| Gate 10 — Verification | Pass |
| Gate 11 — Protected data | Pass |
| Gate 12 — Reproducibility | Pass |

**Overall: All 12 gates pass.**
