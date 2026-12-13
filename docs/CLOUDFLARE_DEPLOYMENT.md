# BriefReady — Cloudflare Deployment

> **Current status — 2026-12-13:** The deployment recorded below is the existing production release. The current stabilization changes in this checkout have **not** been deployed, and migrations 0005–0006 have **not** been applied remotely. The only deployment command run during this repair was `npx wrangler deploy --dry-run`; it passed and exited without uploading/deploying. Local Worker tests used disposable D1. Do not treat the historical test counts below as current.

The Worker configuration uses compatibility date `2026-12-12`. Cloudflare enables Node compatibility by default on dates from `2026-08-04`; its current docs list `node:crypto` as supported. This makes the Worker scrypt implementation runtime-compatible in principle, but does not prove its CPU use fits Workers Free. Measure it on the production Worker before rollout. References: [compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/), [Node.js crypto](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

**Date:** 2026-12-12
**Target:** Cloudflare Workers Free tier
**Database:** D1 (`briefready-db`, `812518f0-7ab5-44d6-9dd2-a8339d93e28a`, binding `DB`)
**Frontend:** Already deployed to Cloudflare Workers (served via Workers Static Assets from `Godson/dist`)
**Backend:** TypeScript Worker (`src/index.ts`) — Python application preserved locally at `Siddharth/`

## Architecture

```
Cloudflare Workers (Free)
├── Worker script: src/index.ts  (TypeScript, Hono framework)
├── D1 binding: DB               (briefready-db, free tier, 500 MB)
├── Static assets: Godson/dist   (React frontend, SPA fallback)
└── Environment bindings:
    ├── GROQ_API_KEY             (server-side only, optional)
    ├── GROQ_MODEL               (optional, default openai/gpt-oss-20b)
    ├── BRIEFREADY_MODE          (team | personal, default team)
    └── BRIEFREADY_HTTPS         (legacy API HSTS toggle; cookie security follows request scheme)
```

## Files Created/Modified

| File | Purpose |
|------|---------|
| `wrangler.jsonc` | Root Wrangler configuration (D1 + assets + Worker) |
| `src/index.ts` | TypeScript Worker entry point — all API routes, auth, D1 repositories |
| `src/storage.ts` | D1-based document storage (chunked blobs, size/quota limits) |
| `package.json` | Node.js dependencies (hono, typescript, wrangler types) |
| `tsconfig.json` | TypeScript configuration for Workers |
| `migrations/0001_initial.sql` | D1 migration 1: base schema (projects, entities, events, snapshots) |
| `migrations/0002_intelligence.sql` | D1 migration 2: analysis_runs, findings |
| `migrations/0003_sources.sql` | D1 migration 3: sources, versions, extractions, segments, events |
| `migrations/0004_workspace.sql` | D1 migration 4: users, sessions, members, invitations, work_items, activity, notices |
| `docs/CLOUDFLARE_DEPLOYMENT.md` | This document |

## What Was Preserved

- **Existing Python application** (`Siddharth/`) — completely untouched, runs locally with SQLite
- **Existing D1 database** — reused; no duplicate database was created. Migrations 0001–0004 were applied to add the Worker schema.
- **Frontend assets** (`Godson/dist`) — included with the Worker deployment because root Wrangler config serves this directory
- **Existing Python Worker** (`cloudflare-smoke/`) — untouched, diagnostic only
- **Protected SQLite database** (`Siddharth/briefready.sqlite3`) — never modified
- **No Git commands** — no `git init`, `git add`, `git commit`, etc.
- **No GitHub access** — no remote repository interaction
- **No paid services** — R2 not activated, Workers Free only

## API route coverage and compatibility

The Worker has route registrations matching all statically declared FastAPI routes, plus a browser-extraction ingestion route. Route presence does not establish complete behavioral parity. The full method/path inventory, original handler signatures, authorization expectations, and per-route test status are in [WORKER_API_PARITY.md](WORKER_API_PARITY.md). The matrix marks route presence separately from behavioral parity.

Known blockers include:

- **Document processing:** TXT, Markdown, and CSV are server-extracted; PDF, DOCX, and XLSX are extracted in a browser Web Worker. Client extraction is stored with unverified provenance after structure and offset checks. OCR and independent server verification of browser extraction remain unsupported.
- **Behavioral parity:** several intelligence, comparison, planning, specification, traceability, review, and export handlers need Python fixture comparisons and endpoint tests. Do not infer completion from a matching route.
- **Tests and type safety:** The six-test count below is the historic 2026-12-12 snapshot. The current checkout passes TypeScript checking, the frontend production build, 332 Python tests, 9 local Worker tests, and a Wrangler dry run. Full route parity and browser acceptance remain unverified.
- **CPU budget:** New account records use versioned scrypt; legacy Python scrypt and prior Worker PBKDF2 records are verified and upgraded at login. No production CPU measurement has been made. Never lower the work factor to fit a budget; measure on the actual Workers plan before rollout.
- **In-memory failed-sign-in tracking:** rate buckets are bounded and expire, but remain per-isolate and are not a globally consistent anti-abuse control.

The original deployment snapshot records membership checks, Owner/Editor/Reviewer/Viewer write rules, same-origin writes, and invitation binding. The current checkout retains and expands these controls; targeted role and auth cases pass, but every route and permission transition is not covered.

### Remote schema status

Wrangler initially reported migrations `0001_initial.sql` through `0004_workspace.sql` pending on the configured remote D1. All four additive migrations were applied remotely on 2026-12-09 before Worker deployment; `PRAGMA user_version` lines were removed because D1 rejects those SQLite PRAGMAs. The deployed Worker health endpoint reports a connected D1.

### Groq Integration Constraints
- Credentials remain server-side (in `GROQ_API_KEY` binding) ✅
- Uses `fetch()` to call `https://api.groq.com/openai/v1/chat/completions` ✅
- **10 ms HTTP invocation CPU budget** on Workers Free may be exceeded by large Groq responses or complex JSON schema validation
- No retry logic beyond the existing single constrained-generation retry

### 5. Free-Tier Execution Limits

| Limit | Value | Impact |
|-------|-------|--------|
| Worker requests/day | 100,000 | Sufficient for low-to-moderate usage |
| HTTP invocation CPU | 10 ms | **Binding constraint** — PBKDF2, large JSON parsing, and Groq response processing may exceed this |
| Memory | 128 MB | Sufficient for typical requests |
| D1 database size | 500 MB | Document storage quota capped at 100 MB/project |
| D1 row size | ~2 MB | Documents chunked at 1 MiB per row |
| D1 daily reads | 50,000/day (estimated) | Monitor for high-read projects |
| D1 daily writes | 50,000/day (estimated) | Monitor for write-heavy workflows |

**Note:** Local development success does **not** establish remote free-tier compatibility. The 10 ms CPU budget is the most significant constraint — scrypt verification, JSON serialization of large project objects, Groq API round-trips, and document processing may exceed the free-tier invocation budget.

### 6. Python Workers Not Used for Deployment
The Cloudflare Python Workers SDK (used by `cloudflare-smoke/`) was evaluated but **cannot reliably support the full BriefReady backend** under free-tier constraints:

- Pyodide cold start alone exceeds the 10 ms CPU budget
- FastAPI + all dependencies cannot initialize within 10 ms
- `httpx`, `pydantic`, `reportlab` and other dependencies are not available in the Python Workers runtime

The Python application is preserved locally at `Siddharth/` for local development and testing. The TypeScript Worker is the deployment target.

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GROQ_API_KEY` | No | unset | Groq API key for semantic analysis (server-side only) |
| `GROQ_MODEL` | No | `openai/gpt-oss-20b` | Groq model override |
| `BRIEFREADY_MODE` | No | `team` | `team` or `personal` |
| `BRIEFREADY_HTTPS` | No | unset | Legacy toggle for API HSTS; session cookies receive `Secure` on HTTPS requests automatically |

## Local Development

### Prerequisites
- Node.js 20+
- Wrangler 4.172.1
- uv (Python Workers SDK, for local Python app only)

### Python Application (Local, Unchanged)
```bash
# From project root
cd Siddharth
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

BRIEFREADY_MODE=personal BRIEFREADY_DB=../briefready-work.sqlite3 \
  .venv/bin/python -m uvicorn Siddharth.api:app --host 127.0.0.1 --port 8000
```

### TypeScript Worker (Local)
```bash
# From project root
npm install

# Typecheck
npx tsc --noEmit

# Start local dev server (D1 local instance, no remote deployment)
npx wrangler dev

# Validate configuration without deploying
npx wrangler deploy --dry-run
```

### Frontend Build
```bash
cd Godson
npm ci
npm run build
```

### Backend Tests (Python, Local)
```bash
# From repository root; use an isolated BRIEFREADY_DB / BRIEFREADY_FILES as the tests do.
uv pip install --python Siddharth/.venv/bin/python -r Siddharth/requirements.txt -r Anushree/requirements.txt
Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/
```

## D1 Migrations

Migrations are in `migrations/` and applied via Wrangler:

```bash
# Create local D1 database for development
npx wrangler d1 create briefready-dev --local

# Apply migrations locally
npx wrangler d1 migrations apply briefready-dev --local --persist-to /tmp/briefready-dev-d1
```

The configured remote D1 was recorded as having migrations 0001–0004 applied in the earlier deployment. That remote state was not rechecked during this repair. Migrations 0005–0006 were applied only to disposable local D1. Apply future migrations remotely only after reviewing the SQL and confirming compatibility with the currently deployed Worker.

## Exact Deployment Commands

The existing backend deployment completed on 2026-12-09. The 2026-12-13 stabilization checkout is not deployed. After reviewing code and confirming the remote migration state, a future Worker release can use:

```bash
# From project root

# 1. Typecheck and build frontend
npx tsc --noEmit
npm --prefix Godson run build

# 2. Validate Worker bundle without deploying
npx wrangler deploy --dry-run

# 3. Review/apply only pending additive D1 migrations, if approved
npx wrangler d1 migrations list briefready-db --remote
npx wrangler d1 migrations apply briefready-db --remote

# 4. Deploy the existing Worker
npx wrangler deploy
```

For a code rollback, inspect and select a known-good Worker version:

```bash
npx wrangler versions list --name briefready
npx wrangler rollback <known-good-version-id> --name briefready
```

Cloudflare rollback creates a new deployment from the selected Worker version; it does not undo D1 changes. The additive migrations 0005–0006 must remain in place. Confirm the selected old Worker tolerates the added tables before rollback. See [Cloudflare rollback behavior](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/).

## Remaining unsupported capabilities

See the parity matrix for the full list. Python fixture comparisons for every route family and production CPU measurement under the actual Workers plan remain outstanding. Local smoke success does not establish complete behavioral parity or production CPU compatibility.

## Backward Compatibility

- The local Python application at `Siddharth/` remains available as the reference backend; this repair updated its authentication compatibility and the test harness.
- The protected SQLite database `Siddharth/briefready.sqlite3` is **byte-identical** and never modified.
- The existing production deployment continues to serve the assets uploaded with its historical release. This task rebuilt `Godson/dist` locally; those assets have not been deployed.
- The existing `cloudflare-smoke/` Python Worker diagnostic is **untouched**.
