"""BriefReady application package.

New capability (Phase 1 onward) lives here. Legacy modules keep their paths and are reached
through these adapters, so the working application is never rewritten in one step:

    app/db.py          connection factory + ordered migration runner
    app/migrations/    versioned, idempotent DDL
    app/domain/        validated finding and evidence models
    app/intelligence/  deterministic analysis engines
    app/services/      orchestration, scope diff, ranking, projection
    app/repositories/  all SQL for the intelligence tables
    app/ai/            provider-independent model access
    app/routers/       /api/v1 surface
"""

ENGINE_VERSION = "1.0.0"
