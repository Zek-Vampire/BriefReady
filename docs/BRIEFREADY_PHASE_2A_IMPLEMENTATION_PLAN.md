# BriefReady — Phase 2A Implementation Plan

Execution order, deliverables and the check that closes each stage. A stage is not done because
the files exist; it is done when its verification command passes and its results are recorded.

---

## Stage 0 — Audit and design

| Item | Status |
|---|---|
| Repository audit (structure, schema, migrations, evidence, API, frontend, deps, tests) | complete |
| Working-tree checkpoint | **no project git repository.** `git rev-parse --show-toplevel` → `C:/Users/GODSON`; whole project untracked. Nothing staged, committed or pushed. Reported to owner (§ "Git") |
| Architecture document | `docs/BRIEFREADY_PHASE_2A_ARCHITECTURE.md` |
| This plan | ✓ |
| Destructive change required? | **No.** Migration 0003 is additive |
| Live migration required? | **No.** Tests and verification use copies |
| Unresolved owner decision blocking work? | **No** |

**Proposed baseline procedure for the owner** (not executed — requires explicit approval):

```bash
cd "C:/Users/GODSON/Downloads/BriefReady"
git init                      # project-local repository, not the home directory
git add -A
git commit -m "Baseline: BriefReady after Phase 1.5"
```
Do not run this until the owner asks; it is listed here only so the decision is explicit.

---

## Stage 1 — Database and storage foundation

Build: `migrations/0003_sources.sql`, `repositories/sources.py`, `storage/local.py`,
`domain/source.py` (statuses, formats, ids), `requirements.txt` additions.

Verify:
```bash
py -3 -m pytest -q Anushree/test_sources_db.py Anushree/test_storage.py
```
Closes when: fresh DB, v1 DB and v2 DB all reach v3; running the runner twice is a no-op; foreign
keys hold; cascade deletes leave no orphans; the same bytes twice reuse one version and one file;
path traversal and device names are refused; a failed write leaves nothing behind.

## Stage 2 — Extraction

Build: `sources/{base,registry,pdf,docx_ext,text_ext,excel_ext}.py`.

Verify:
```bash
py -3 -m pytest -q Anushree/test_extraction.py
```
Closes when: each of the five families extracts a valid document with exact locators; empty,
corrupt, oversized and unsupported inputs produce the documented status *and* error code; Unicode
offsets round-trip; a scanned PDF is reported `empty` rather than pretending success.

## Stage 3 — Provenance and evidence

Build: `sources/provenance.py` (canonical text + segment slicing), `SourceEvidence` model and
resolver.

Verify:
```bash
py -3 -m pytest -q Anushree/test_provenance.py
```
Closes when: a correct quotation resolves with the right segment and locator; a paraphrase, a
wrong offset, a wrong version, a wrong extraction and a foreign segment are each rejected with a
distinct code; evidence against version 1 still resolves after version 2 exists.

## Stage 4 — APIs

Build: `routers/sources_v1.py`, mounted from `api.py` next to the existing v1 router.

Verify:
```bash
py -3 -m pytest -q Anushree/test_sources_api.py
```
Closes when: upload/list/detail/versions/segments/text/retry/remove/evidence all return the
documented shapes; unsupported type is 415; oversize is 413; unknown project is 404; stale
revision is 409; no response contains a storage path.

## Stage 5 — Frontend Source Library

Build: `Godson/Sources.tsx`, `Godson/sources.css`, destination entry in `studio.tsx`,
`apiUpload` helper in `compiler.ts`.

Verify:
```bash
cd Godson && node ./node_modules/typescript/bin/tsc --noEmit
cd Godson && node ./node_modules/vite/bin/vite.js build
```
then drive it in a real browser: upload, list, detail, preview navigation, retry, remove,
and the legacy "Original request" card.

Closes when every visible control performs a real action and the browser evidence is recorded.

## Stage 6 — Integration and regression

```bash
py -3 -m pytest -q -p no:cacheprovider Anushree     # full suite, legacy + new
py -3 scripts/verify_db.py <copy> --expect-version 3 --expect-fingerprint <baseline>
py -3 scripts/verify_db.py Siddharth/briefready.sqlite3    # live file still v1, unchanged
```

Closes when the full suite passes, the migrated copy is fingerprint-identical to the baseline, and
the live file is untouched.

## Stage 7 — Documentation

`docs/BRIEFREADY_PHASE_2A_COMPLETION_REPORT.md` plus schema, API, extraction, provenance and
storage documentation, security limitations, test report and a technical-debt update.

---

## Risk register for the build

| Risk | Trigger | Response |
|---|---|---|
| A parser rejects Python 3.15 | import error at test time | pin an older pure-Python version or fall back to stdlib zip+XML for DOCX/XLSX |
| Extraction is slow on a large file | stage 2 tests time out | enforce row/page caps *before* materialising rows; abort on wall clock |
| A new table breaks the legacy projection | `workspace()` regression | no legacy table is touched; full suite is the guard |
| Frontend drag-and-drop unreliable in the packaged browser | stage 5 | file input is the primary path; drop zone is additive |
| Scope creep into 2B | any urge to bind sources to requirements | refused by §2 of the architecture document |

---

## Definition of done (per §18 of the brief)

Gates A–T are assessed individually in the completion report, each marked
**Implemented / Tested / Verified / Partially verified / Blocked / Deferred**. A gate is never
marked PASS because code exists; it needs an observed result.
