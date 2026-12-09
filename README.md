# BriefReady

BriefReady turns an unclear project request into a reviewable set of requirements, evidence,
decisions and delivery artefacts. It is a structured workspace, not a chat wrapper: every
requirement points at the quotation that produced it, every consequential change needs a human
decision, and every technical document names the requirement versions it was built from.

Team Ghouls · FastAPI + SQLite · React + TypeScript (Vite)

---

## What is implemented

| Area | Capability |
|---|---|
| Intake | Single-source project intake, nine project types, exact Unicode evidence spans |
| Intelligence | Deterministic contradictions, ambiguity, quality rubric, risk signals, scope drift |
| Sources | PDF, DOCX, XLSX, CSV, TXT, MD upload with immutable versions and provenance resolution |
| Cross-source | Candidate retrieval, contradiction/equivalence/overlap classification, drift diff, declared source precedence |
| Discovery | Interpretations, explainable completeness gaps, requirement refinement proposals, readiness factors |
| Delivery | PERT effort, RICE, MoSCoW, dependency- and capacity-aware scenarios, critical chain, cost lines, comparison, risks, actual outcomes |
| Specification | Requirements, architecture, ADR, API (OpenAPI), data model, security and test artefacts; MD/JSON/CSV/PDF/DOCX export |
| Traceability | Requirement → evidence → decision → estimate → artefact → criterion matrix with reported gaps |
| Collaboration | Accounts, project membership (Owner/Editor/Reviewer/Viewer), invitations, threaded comments, approvals, supersession, change requests, notifications, activity |
| Security | scrypt password hashing, HttpOnly sessions, server-enforced roles, same-origin writes, protected database |

Phases 6–8 (external integrations, enterprise SSO, predictive forecasting) are **not** implemented.

---

## Requirements

- Python 3.12 or later
- Node.js 20 or later
- Chrome (only for the Playwright journeys)

## Setup

```bash
python3 -m venv Siddharth/.venv
Siddharth/.venv/bin/python -m pip install -r Siddharth/requirements.txt -r Anushree/requirements.txt
npm --prefix Godson ci
npm --prefix Anushree ci
```

`Siddharth/requirements.txt` holds the supported ranges;
`Siddharth/requirements.lock` records the exact versions the suite was last verified against.

## Run

The checked-in `Siddharth/briefready.sqlite3` is **protected**: the connection factory refuses to
open it, so starting the app cannot migrate real project data by accident. Point `BRIEFREADY_DB` at
a working copy, or at a new file (created and migrated automatically to schema version 4).

```bash
npm --prefix Godson run build

cp Siddharth/briefready.sqlite3 ../BriefReady-work.sqlite3   # only to keep existing projects

BRIEFREADY_MODE=personal BRIEFREADY_DB=../BriefReady-work.sqlite3 \
  Siddharth/.venv/bin/python -m uvicorn Siddharth.api:app --host 127.0.0.1 --port 8000 --no-access-log
```

Open <http://127.0.0.1:8000>.

### Modes

| `BRIEFREADY_MODE` | Behaviour |
|---|---|
| `team` (default) | Every request needs a signed-in account and a project role. Required for invitations, reviews and approvals. |
| `personal` | One trusted user, no sign-in. Any project that has at least one member stays protected. |

### Environment variables

See `.env.example`. The app reads the environment directly; export the values or load the file in
your shell. `GROQ_API_KEY` is optional — local analysis needs no key.

| Variable | Purpose |
|---|---|
| `BRIEFREADY_DB` | SQLite file for this run (required unless you accept the protected-database refusal) |
| `BRIEFREADY_MODE` | `team` or `personal` |
| `BRIEFREADY_FILES` | Directory for uploaded source files (default `Siddharth/files`) |
| `BRIEFREADY_HTTPS=1` | Marks the session cookie `Secure` behind TLS |
| `GROQ_API_KEY` | Enables the optional semantic pass and assistant |
| `GROQ_MODEL` | Overrides the default model |

## Verify

```bash
Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree
npm --prefix Godson run build
```

Browser journeys need a running server and installed Chrome:

```bash
BRIEFREADY_URL=http://127.0.0.1:8000 node Anushree/team-browser.mjs
BRIEFREADY_URL=http://127.0.0.1:8000 node Anushree/collaboration-browser.mjs
```

Database integrity (read-only):

```bash
Siddharth/.venv/bin/python scripts/verify_db.py Siddharth/briefready.sqlite3
```

Cross-source relation measurement:

```bash
Siddharth/.venv/bin/python Anushree/evaluate_cross_source.py
```

## Layout

```text
Siddharth/   FastAPI service, SQLite repositories, migrations, extraction, services
Rojin/       Local extraction rules, prompts and structured AI schemas
Godson/      React workspace (Vite), one component per destination
Anushree/    Backend suites, evaluation corpora, Playwright journeys
docs/        Architecture, phase reports, debt, security posture, status
scripts/     Backup, database verification, fixture export
```

The local Python/FastAPI application remains available for development and as a behavioral
reference. The Cloudflare deployment uses the TypeScript Worker in `src/` with the React client
in `Godson/`; see `docs/CLOUDFLARE_DEPLOYMENT.md` and `docs/WORKER_API_PARITY.md`.

## Database and migrations

Migrations are ordered and atomic (`Siddharth/app/migrations`). The runner refuses to skip a
version and applies each step in one transaction with its `user_version` bump. Nothing is ever
dropped or renamed. Live data is only migrated when you explicitly point `BRIEFREADY_DB` at a copy.

## Documentation

- `docs/BRIEFREADY_MASTER_STATUS.md` — phase-by-phase status and verification
- `docs/IMPLEMENTATION_PROGRESS.md` — the running engineering ledger
- `docs/BRIEFREADY_FEATURE_MATRIX.md` — capability-by-capability assessment
- `docs/BRIEFREADY_TECHNICAL_DEBT.md` — debt register
- `docs/BRIEFREADY_SECURITY_READINESS.md` — what is and is not secure
- `docs/BRIEFREADY_PHASE_5_COMPLETION_REPORT.md` — collaboration phase report
- `docs/BRIEFREADY_CROSS_SOURCE_EVALUATION.md` — measured relation quality

## Known limits

The Cloudflare Worker is deployed at [briefready.siddev.workers.dev](https://briefready.siddev.workers.dev)
and its health endpoint reports D1 connected. Worker smoke coverage exists, but full Python fixture
parity and production CPU measurements remain outstanding. There is no password reset or email
verification; failed-login throttling is per Worker isolate. Notifications are in-app only. See the
Cloudflare deployment and parity documents for remaining limits.
