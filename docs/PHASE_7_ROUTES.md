# Phase 7 Worker route review

The semantic suite compares literal route registrations with this inventory and runs the access checks described in the [acceptance matrix](PHASE_7_ACCEPTANCE_MATRIX.md). Review dynamic registrations separately if introduced.

The last column identifies the record for a successful operation that persists changes. Reads, previews, session housekeeping and progress updates do not imply a separate workspace audit event. Semantic steps retain terminal status in the run. Account security events are separate from workspace audit history. The access matrix tests denials. Successful audit writes and rollback have separate fixture coverage for selected operations.

| Method | Path | Record or behavior |
|---|---|---|
| DELETE | `/api/v1/account/sessions/:id` | Account security events |
| DELETE | `/api/v1/organizations/:organization/members/:uid` | Organization or membership audit |
| DELETE | `/api/v1/projects/:token/studio/team/members/:uid` | Project membership or invitation audit |
| GET | `/api/health` | Read |
| GET | `/api/projects/:token` | Read |
| GET | `/api/projects/:token/work/history` | Read |
| GET | `/api/projects/:token/work/version/:version` | Read |
| GET | `/api/v1/account/csrf` | Read |
| GET | `/api/v1/account/projects` | Read |
| GET | `/api/v1/account/session` | Read |
| GET | `/api/v1/account/sessions` | Read |
| GET | `/api/v1/meta` | Read |
| GET | `/api/v1/organizations` | Read |
| GET | `/api/v1/organizations/:organization/audit` | Read |
| GET | `/api/v1/organizations/:organization/backups/:id` | Read |
| GET | `/api/v1/organizations/:organization/backups/:id/entries` | Backup cursor and page receipts |
| GET | `/api/v1/organizations/:organization/members` | Read |
| GET | `/api/v1/organizations/:organization/projects` | Read |
| GET | `/api/v1/projects/:token/analysis/latest` | Read |
| GET | `/api/v1/projects/:token/clarification/next` | Read |
| GET | `/api/v1/projects/:token/findings` | Read |
| GET | `/api/v1/projects/:token/findings/:finding_id` | Read |
| GET | `/api/v1/projects/:token/legacy-recovery/requirements` | Read |
| GET | `/api/v1/projects/:token/quality` | Read |
| GET | `/api/v1/projects/:token/scope/diff` | Read |
| GET | `/api/v1/projects/:token/sources` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions/:version_id` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id/segments` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/extractions/:extraction_id/text` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/segments` | Read |
| GET | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/text` | Read |
| GET | `/api/v1/projects/:token/studio` | Read |
| GET | `/api/v1/projects/:token/studio/completeness` | Read |
| GET | `/api/v1/projects/:token/studio/drift/:source` | Read |
| GET | `/api/v1/projects/:token/studio/impact/:requirement` | Read |
| GET | `/api/v1/projects/:token/studio/interpretations` | Read |
| GET | `/api/v1/projects/:token/studio/items/:key/diff/:before/:after` | Read |
| GET | `/api/v1/projects/:token/studio/items/:key/export/:fmt` | Artifact export audit |
| GET | `/api/v1/projects/:token/studio/items/:key/versions` | Read |
| GET | `/api/v1/projects/:token/studio/precedence` | Read |
| GET | `/api/v1/projects/:token/studio/readiness` | Read |
| GET | `/api/v1/projects/:token/studio/traceability` | Read |
| PATCH | `/api/v1/organizations/:organization/members/:uid` | Organization or membership audit |
| POST | `/api/projects` | Project save audit |
| POST | `/api/projects/:token/:key/chat` | Response only |
| POST | `/api/projects/:token/assistant` | Project save audit |
| POST | `/api/projects/:token/work/:action` | Project save audit |
| POST | `/api/v1/account/join` | Invitation acceptance audit |
| POST | `/api/v1/account/join-organization` | Invitation acceptance audit |
| POST | `/api/v1/account/password` | Account security events |
| POST | `/api/v1/account/recovery/codes` | Account security events |
| POST | `/api/v1/account/recovery/reset` | Account security events |
| POST | `/api/v1/account/sessions/revoke-others` | Account security events |
| POST | `/api/v1/account/signin` | Session state and best-effort denied credential event |
| POST | `/api/v1/account/signout` | Account or session state |
| POST | `/api/v1/account/signup` | Account or session state |
| POST | `/api/v1/organizations` | Organization or membership audit |
| POST | `/api/v1/organizations/:organization/backups` | Backup lifecycle audit |
| POST | `/api/v1/organizations/:organization/backups/:id/cancel` | Backup lifecycle audit |
| POST | `/api/v1/organizations/:organization/backups/:id/finalize` | Backup lifecycle audit |
| POST | `/api/v1/organizations/:organization/invitations` | Organization or membership audit |
| POST | `/api/v1/projects/:token/analysis` | Analysis, semantic or finding audit |
| POST | `/api/v1/projects/:token/analysis/:run_id/cancel` | Analysis, semantic or finding audit |
| POST | `/api/v1/projects/:token/analysis/:run_id/comparisons/:pair_id/review` | Analysis, semantic or finding audit |
| POST | `/api/v1/projects/:token/analysis/:run_id/step` | Analysis run state and progress |
| POST | `/api/v1/projects/:token/findings/:finding_id` | Analysis, semantic or finding audit |
| POST | `/api/v1/projects/:token/legacy-recovery/requirements` | Project save audit |
| POST | `/api/v1/projects/:token/sources` | Source lifecycle audit |
| POST | `/api/v1/projects/:token/sources/:source_id/evidence` | Response only |
| POST | `/api/v1/projects/:token/sources/:source_id/remove` | Source lifecycle audit |
| POST | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/extraction` | Source lifecycle audit |
| POST | `/api/v1/projects/:token/sources/:source_id/versions/:version_id/retry` | Source lifecycle audit |
| POST | `/api/v1/projects/:token/studio/artifacts` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/change-requests` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/citations` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/comments` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/compare` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/estimates` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/items/:key/regenerate` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/items/:key/review` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/notes` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/notifications/:key/read` | Notification receipt |
| POST | `/api/v1/projects/:token/studio/precedence` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/refinements` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/requirements/:key/refinements/apply` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/scenarios` | Work or artifact audit, project audit on project save |
| POST | `/api/v1/projects/:token/studio/scenarios/compare` | Response only |
| POST | `/api/v1/projects/:token/studio/team/invite` | Project membership or invitation audit |
| PUT | `/api/projects/:token/:key` | Project save audit |
| PUT | `/api/v1/projects/:token/studio/items/:key` | Work or artifact audit, project audit on project save |
| PUT | `/api/v1/projects/:token/studio/team/members/:uid` | Project membership or invitation audit |
| GET | `/api/integrations/callback/github` | Same-origin code relay |
| GET | `/api/integrations/callback/jira` | Same-origin code relay |
| POST | `/api/integrations/webhooks/github` | Provider signature or disabled |
| POST | `/api/integrations/webhooks/jira` | Provider signature or disabled |
| GET | `/api/v1/projects/:token/integrations` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/start` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/finish` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/destinations` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/select` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/disconnect` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/preview` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/publish` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/sync` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/retry` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/reconcile` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/review` | Project access, scoped delivery state and integration audit on changes |
| POST | `/api/v1/projects/:token/integrations/hook` | Reauthenticated manager, registration lifecycle and audit |
| POST | `/api/v1/projects/:token/integrations/automation` | Manager password confirmation, read delegation and audit |
| POST | `/api/v1/projects/:token/integrations/attach` | Verified historical issue attachment by reauthenticated manager |
