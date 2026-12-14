# BriefReady development and demo guide

BriefReady turns a client's words into a reviewable agreement. The original request stays intact. Client responses, proposals, agreed decisions and manual brief edits each have their own place in the workspace.

## Run locally

From the BriefReady directory, build the frontend and start the API. The existing checkout has its dependencies installed.

The checked-in `Siddharth/briefready.sqlite3` is protected: the connection factory refuses to open it, so nothing can migrate it by accident. Point `BRIEFREADY_DB` at a working copy, or at a new file (created and migrated automatically).

```bash
npm --prefix Godson run build
cp Siddharth/briefready.sqlite3 ../BriefReady-work.sqlite3   # only to keep existing projects
BRIEFREADY_MODE=personal BRIEFREADY_DB=../BriefReady-work.sqlite3 \
  Siddharth/.venv/bin/python -m uvicorn Siddharth.api:app --host 127.0.0.1 --port 8000 --no-access-log
```

`BRIEFREADY_MODE=personal` keeps the original single-user flow. `BRIEFREADY_MODE=team` (the default) requires an account and a project role, which is what invitations and two-browser approvals need.

Open [BriefReady](http://127.0.0.1:8000). FastAPI serves both the compiled UI and its API from this address. Bookmark a project URL to reopen that project directly. If every request answers `503 database_not_configured`, `BRIEFREADY_DB` was not set.

For a fresh checkout, install Python 3.12 or later, Node.js LTS and the dependencies first.

```bash
python3 -m venv Siddharth/.venv
Siddharth/.venv/bin/python -m pip install -r Siddharth/requirements.txt -r Anushree/requirements.txt
npm --prefix Godson ci
npm --prefix Anushree ci
```

For Groq, set `GROQ_API_KEY` in the backend environment before starting the server. In Bash, `read -rsp 'Groq key: ' GROQ_API_KEY` followed by `export GROQ_API_KEY` keeps the value out of shell history. The default model is `openai/gpt-oss-20b`. The optional `GROQ_MODEL` override must support the structured replies the app requests.

The intake explains when Groq receives project text. Clear **Use Groq for this project** for local processing. If initial AI extraction fails, the browser's intake requests local fallback and displays the outcome. Later AI failures leave existing decisions and the manual workflow available.

## Demo a project

1. Open **New project**, select **Storefront** and analyse. With Groq enabled, the assistant proposes choices and explains their trade-offs. Ask what to cut from a one-week release.
2. In **Evidence explorer**, select a requirement to highlight its exact quotation. Review the source, category, severity and approval state. Multiple references can be examined individually or split.
3. In **Clarification**, include customer accounts and inspect the sign-in, recovery and data questions. Exclude accounts and inspect the shorter queue. Open the questionnaire to copy questions for the client.
4. Paste a reply such as “Use Stripe. We need five pages.” Inspect each proposed change and its match. Approve or reject each statement independently.
5. Open **Deliverables** or **Acceptance**, select an approved requirement and generate proposals. Edit a proposed item, assign responsibility and explicitly confirm it. Use **Scope decisions** for assumptions, constraints, exclusions and conflicting statements.
6. Edit and copy the **Compiled brief**. Save a named snapshot in **Project history**, make another edit and compare the two versions. Restore captures a recovery snapshot. **Project library** reopens saved work.

## Architecture and ownership

| Owner | Implementation |
|---|---|
| Godson | React workspace, responsive navigation, intake, project assistant, evidence explorer, clarification, registers, deliverable hierarchy and history views. |
| Rojin | Local extraction, project-type checks, exact source spans, ambiguity and conflict rules, model prompts and validated structured AI responses. |
| Siddharth | FastAPI, provider transport, SQLite, review commands, record validation, optimistic concurrency, timestamps, audit events and snapshots. |
| Anushree | Brief compilation, completion checks, editable handoff, autosave, text export, clipboard integration and regression suites. |

The original application kept the project and brief in memory. The expanded app stores project metadata, individually keyed requirements and register entries, conversation turns, audit events, accounts, memberships and full named snapshots in SQLite. Set `BRIEFREADY_DB` to a working copy or a new file; the checked-in one is protected from automatic migration. The schema migrates additively to version 4 on first connection (intelligence, sources, workspace). Each write validates requirement evidence and commits the revision and audit event together. A stale editor receives HTTP 409. Snapshot creation and restoration use the same revision check.

A project token identifies a workspace. In team mode every request needs a signed-in account and a project role: a non-member receives 404, a Viewer cannot write, and a Reviewer can only comment, review or raise a change request. In personal mode a single trusted user works without signing in, but any project that has members stays protected. The browser library remembers project links for the current origin. Public hosting would still require the items listed in `docs/BRIEFREADY_SECURITY_READINESS.md` §7.

The four original workflow stages are now supported by ten navigable views. Hash routes work on direct reload. Planning, history and the brief editor load on demand. Approval and dependency logic stays on the server. The compiler and definition-of-done checks consume the current project projection. A hand-edited draft can be regenerated deliberately. Unsaved text is also retained in the browser during the autosave window.

The UI adapts the supplied React Motion Sourcebook Edition 02 guidance on signal beams, short entrances, selection feedback and reduced motion. The signal graphic and transitions are original SVG and CSS. The mobile menu, skip link, labelled forms, status announcements and reduced-motion styles are exercised in Chrome.

## Feature implementation checklist

“Implemented” identifies an available workflow. “Partial” identifies a working feature with a material coverage limit. The intelligence rules were exercised with synthetic requests, including the clothing-store acceptance scenario.

| # | Feature | Status and verification scope |
|---|---|---|
| 01 | Categorisation | Implemented. Eight categories, searchable and grouped evidence, category labels in planning and compilation. |
| 02 | Contradictions | Partial. Access-rule conflicts and opposite intent on recognised topics retain both quotes for resolution. Arbitrary semantic contradictions still require human review. |
| 03 | Negation and conditions | Partial. Local rules distinguish requested, excluded, conditional, optional and future wording. Mixed or nested clauses can require correction. |
| 04 | Duplicate detection | Partial. Multiple spans for recognised topics and order-tracking paraphrases can be grouped or separated. General paraphrase matching is limited. |
| 05 | Ambiguity severity | Implemented as an explainable heuristic. Category, architecture and dependencies determine the four impact levels. Scores have not been calibrated against client outcomes. |
| 06 | Contextual ambiguity | Partial. Design references, dates and performance targets receive contextual prompts. Unfamiliar expressions can fall back to a general question. |
| 07 | Traceability | Implemented. Source IDs and Unicode offsets support exact highlights and original-response provenance. Invalid spans are rejected on save. |
| 08 | Explicit and inferred information | Implemented. Evidence, inference, proposed AI wording, approval and rejection remain distinguishable in the workspace and history. |
| 09 | Project-type checks | Implemented. Nine selectable or inferred project types have contextual questions. Applicability remains reviewable. |
| 10 | Dependencies | Implemented. Account and payment follow-ups are preconfigured. Reviewers can link other decisions, including nested dependencies. Cycles are rejected. |
| 11 | Prioritised questions | Implemented. Applicable questions are ranked by impact and evidence with an explanation. |
| 12 | Adaptive follow-ups | Partial. Root decisions recalculate the queue and selected vague client responses create follow-ups. General free-text branching remains limited. |
| 13 | Trade-offs | Partial. The assistant explains proposals and common local choices have operational implications. Local explanations vary by topic. |
| 14 | Questionnaire | Implemented. Applicable questions are grouped, copyable individually or together, and have a print layout. |
| 15 | Client responses | Implemented with rule-based matching. Reviewers can rematch statements, add new requirements and approve or reject changes individually. |
| 16 | Decision lifecycle | Implemented. Seven states, independent of source classification and release phase. |
| 17 | Assumptions | Implemented. Reason, evidence, linked requirement, owner, review state and timestamps. |
| 18 | Exclusions | Implemented. Candidate exclusions require review. The compiler distinguishes approved exclusions and future work. |
| 19 | Constraints | Implemented. Detected and manually entered constraints support evidence, category, ownership and review. |
| 20 | Deliverable decomposition | Implemented. Approved requirements produce editable suggestions using Groq or a local breakdown. Components have parents, order and review state. |
| 21 | Responsibilities | Implemented. Each assignment links to the requirement or deliverable and records implementation, asset supply, review and approval separately. |
| 22 | Milestones | Partial. Milestone wording is preserved, ISO dates can be extracted, and dates and deliverables can be assigned. Relative deadlines need a human-supplied date. |
| 23 | Acceptance criteria | Implemented. Generate proposals from agreed wording, edit them and approve them for the checklist. Local suggestions can need more specificity. |
| 24 | Definition of done | Implemented. Eight checks expose missing information separately from the approval percentage. Reviewers still judge the quality of the evidence. |
| 25 | Non-functional requirements | Partial. Named quality topics have clarification questions. Measurable local alternatives are most developed for performance. |
| 26 | Content and assets | Implemented. Asset readiness, format, responsible party, notes and deliverable association. |
| 27 | Integrations | Implemented. Known provider names seed proposals. Other services can be entered manually with access readiness and credential responsibility. |
| 28 | Release phases | Implemented. Initial, future, deferred and unscheduled work remain distinguishable. Future-phase decisions are excluded from current agreed scope. |
| 29 | Change impact | Partial. Matched client updates show prior wording, linked work and downstream questions. Changing an agreement reopens linked approved items. Unrecorded dependencies require human review. |
| 30 | Persistence and versions | Implemented. SQLite, autosave, browser recovery, audit history, named snapshots, brief comparison and restoration with a recovery snapshot. |

## Verification

```bash
Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree
npm --prefix Godson run build
```

Browser journeys need a running server and installed Chrome. Point them at an isolated database:

```bash
BRIEFREADY_URL=http://127.0.0.1:8000 node Anushree/team-browser.mjs
BRIEFREADY_URL=http://127.0.0.1:8000 node Anushree/collaboration-browser.mjs
node Anushree/expanded-browser.mjs
```

The browser tests use installed Chrome and a running server at port 8000. Set `BRIEFREADY_URL` for another address. Set `BRIEFREADY_LIVE_AI=1` for the synthetic live Groq recommendation, follow-up and approval journey. Browser tests create fixture projects in the selected database. Backend tests use isolated temporary databases.

The regression suite covers evidence integrity, all nine project types, negation, conflicts, grouping, decision changes, stale writes, proposal acceptance and rejection, record relationships, draft persistence and restoration. Browser journeys cover the original flow at 1366 and 390 pixels and the expanded flow at 1280 and 390 pixels, including keyboard entry and reduced motion. No formal accessibility conformance audit, multi-user load test or user pilot has been conducted.

## Intelligence (Phase 1)

A new destination, **Intelligence**, sits after the evidence explorer and reads an additive
`/api/v1` surface. The legacy `/api` contract and every existing view are unchanged.

```bash
curl -s http://127.0.0.1:8000/api/v1/meta
curl -s -X POST http://127.0.0.1:8000/api/v1/projects/<token>/analysis \
     -H 'Content-Type: application/json' -d '{"revision":1,"mode":"deterministic"}'
```

Deterministic analysis always works and needs no key. **Include AI review** is only enabled when
the project was created with Groq *and* `GROQ_API_KEY` is set on the server; the semantic pass is
opt-in per run, and its output is discarded unless every quotation appears verbatim in the stored
source.

Findings are stored in `analysis_runs` and `findings` (schema `user_version` 2). The schema is
migrated automatically and additively on first connection; no existing table is altered. Re-running
the analysis is idempotent and never overwrites a reviewer's decision.

Useful checks:

```bash
py -3 scripts/verify_db.py Siddharth/briefready.sqlite3        # read-only integrity gate
py -3 scripts/backup_project.py --dest ../BriefReady-backups   # verified backup, never overwrites
py -3 -m pytest -q -p no:cacheprovider Anushree                # includes the AI eval corpus
```

Full detail — rule ids, thresholds, rubric, ranking formula and known limitations — is in
`docs/BRIEFREADY_PHASE_1_IMPLEMENTATION.md`.

## Preview the Worker build locally

Use the Worker for verification of the hosted frontend. The FastAPI instructions above are for the Python reference app. Build from the repository root and use a temporary local D1 store with a generated CSRF secret and no provider bindings.

```bash
npm --prefix Godson run build
briefready_checkout="$(pwd -P)"
briefready_preview="$(mktemp -d /tmp/briefready-preview.XXXXXX)"
node --input-type=module - "$briefready_preview" <<'NODE'
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
writeFileSync(process.argv[2] + "/wrangler.json", JSON.stringify({
  name: "briefready-local-preview",
  main: resolve("src/index.ts"),
  compatibility_date: "2026-12-12",
  compatibility_flags: ["nodejs_compat"],
  vars: { BRIEFREADY_CSRF_SECRET: randomBytes(32).toString("hex") },
  d1_databases: [{
    binding: "DB", database_name: "briefready-preview",
    database_id: randomUUID(), migrations_dir: resolve("migrations"),
  }],
  assets: { directory: resolve("Godson/dist"), not_found_handling: "single-page-application" },
}), { mode: 0o600 });
NODE
(
  cd "$briefready_preview" || exit
  export WRANGLER_SEND_METRICS=false XDG_CONFIG_HOME="$briefready_preview"
  node "$briefready_checkout/node_modules/wrangler/bin/wrangler.js" d1 migrations apply briefready-preview \
    --local --config "$briefready_preview/wrangler.json" --persist-to "$briefready_preview/d1"
  node "$briefready_checkout/node_modules/wrangler/bin/wrangler.js" dev \
    --local --config "$briefready_preview/wrangler.json" --persist-to "$briefready_preview/d1" --port 8787
)
```

Open [the Worker preview](http://127.0.0.1:8787) to check the production assets, sign-in and direct project links. For hot reload, keep that Worker running and use `npm --prefix Godson run dev`. Set `BRIEFREADY_WORKER_URL` when the local Worker uses another port. Browser API calls remain same-origin.

**Try the demo** opens the public read-only sample. For an editable sample on the disposable preview, provision a distinct account with `node scripts/seed-judge.mjs --handle sample-reviewer`. The command prints the location of its restricted credential file. Running it again with the same origin and handle resumes the same sample.

## Redline demo access

The sign-in page links to the read-only sample walkthrough by default. To enable
**Fill demo credentials** on a dedicated, isolated demo build, supply both
`VITE_PUBLIC_DEMO_HANDLE` and `VITE_PUBLIC_DEMO_PASSWORD` to the frontend build.
These values are included in the public JavaScript. Use them only for an account
deliberately approved for public sharing, with synthetic data and no access to
customer projects or provider connections. Leave both variables unset for
privately distributed editable accounts or ordinary deployments.

The button fills the sign-in fields. Authentication uses the same account endpoint
as manual sign-in. For a local sample account on a disposable Worker, use the
existing `scripts/seed-judge.mjs` command.
