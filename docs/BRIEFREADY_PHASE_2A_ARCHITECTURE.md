# BriefReady — Phase 2A Architecture: Multi-Source Foundation

Status: **approved for implementation** (Stage 0 output). Additive; no destructive change, no live
migration, no unresolved owner decision.

---

## 1. What exists, verified before designing

| Fact | Evidence |
|---|---|
| Backend | FastAPI, `Siddharth/api.py` (legacy `/api`, frozen) + `Siddharth/app/routers/api_v1.py` (`/api/v1`, additive) |
| Database | SQLite via `Siddharth/app/db.py`, `user_version` **1** on the live file, migration `0002` registered and verified only on copies |
| Migration runner | `Siddharth/app/migrations/__init__.py` — ordered, refuses gaps, one transaction per migration, `MIGRATIONS = ((2, "0002_intelligence.sql"),)` |
| Project storage | `projects(token, name, type, source, ai, draft, revision, updated)` + `entities(project, kind, id, body)` JSON blobs |
| Existing evidence | `Siddharth/app/domain/evidence.py`: `Evidence{source, quote, start, end}`, code-point offsets, `text[start:end] == quote` or rejected; sources are `original` (the project's single `source` string) and each `Client response` record |
| Revision protocol | every mutation takes `revision`, returns 409 when stale |
| Error envelope | `Siddharth/app/errors.py::ApiError(code, message, field)` → `{code, message, field, detail}` |
| Parsers available | **none installed**; `pypdf 7.3.1`, `python-docx 1.2.0`, `openpyxl 3.1.5` install cleanly into the test environment on Python 3.15 |
| Version control | **no project repository.** `git rev-parse --show-toplevel` resolves to `C:/Users/GODSON` (the home directory) with the entire project untracked as `?? ./`. No baseline exists, nothing was staged, committed or pushed |
| Frontend | React + hash router (`#<token>/<destination>`), 11 destinations, `apiV1()` JSON helper, primitives in `Godson/Controls.tsx` |

### Consequences accepted from Phase 1.5

* Duplicate similarity is **not** used for source identity. File identity is SHA-256 only.
* Contradiction rules are **not** extended, and nothing in 2A claims cross-source conflict
  detection.
* Ingestion works with **no AI key**; the semantic pass stays opt-in and is untouched.

---

## 2. Scope boundary (decided, not negotiable)

Phase 2A makes a project able to *hold* several documents and prove where every extracted
statement came from. It does **not** turn those documents into requirements.

| In | Out (Phase 2B or later) |
|---|---|
| Source records, versions, files, extractions, segments | Extracting requirements from uploaded documents |
| Deterministic text extraction for 5 format families | Cross-source contradiction/duplicate analysis |
| Provenance: page / paragraph / sheet+cell / line | Embeddings, vector stores, semantic dedup |
| A resolver that validates a quotation against a version | Auto-merging sources or requirements |
| Upload, list, inspect, retry, remove, version history | OCR, transcription, web ingestion |
| A Source Library view | Auth, tenancy, public deployment, PostgreSQL |

`projects.source` is **not** modified. Existing requirements keep citing `original`, so legacy
evidence cannot break. Binding a source segment to a requirement is a Phase 2B act and has no code
path in this phase.

---

## 3. Layers

```
api/v1 sources router      thin: parse intent, call one service, map errors
        │
services/sources.py        ingest, retry, remove, read models, quotas, lifecycle
        │
extractors (registry)      pdf | docx | text | excel  → Extraction(segments, warnings, meta)
        │
storage/local.py           Storage protocol: put/get/delete/exists/size/sha256
        │
repositories/sources.py    the only SQL for the five new tables
        │
SQLite (migration 0003)    additive, foreign-keyed, cascade from projects(token)
```

Rules kept from Phase 1: routers contain no SQL, services contain no HTTP, one repository owns the
tables, and every mutation is transactional.

---

## 4. Data model (migration `0003_sources.sql`)

```sql
sources(id, project→projects(token), label, created, updated, removed, current_version_id)
source_versions(id, source→sources, project→projects(token), version, filename, ext, mime,
                size, sha256, stored_key, status, extraction_version, error_code, error_message,
                uploaded, UNIQUE(source, version))
source_extractions(id, version→source_versions, extractor, extractor_version, status,
                   text, char_count, meta, warnings, created)
source_segments(id, extraction→source_extractions, ordinal, kind, text, start, end, locator,
                UNIQUE(extraction, ordinal))
source_events(id INTEGER PK, project, source, version, label, detail, at)
```

* `current_version_id` is a plain TEXT with **no** foreign key: a real FK here would create a
  cascade cycle with `source_versions`. The service keeps it correct and a test asserts it.
* Every child cascades from its parent, so deleting a project removes its sources, versions,
  extractions, segments; deleting a version removes its extraction and segments.
* `sources`, `source_versions` and `source_segments` are **append-only in practice**: nothing in the
  API deletes a version. `remove` marks `sources.removed=1` and keeps everything (see §7).
* `UNIQUE(source, sha256)` means the same bytes uploaded twice into the same source resolve to the
  existing version rather than duplicating storage.

### Versioning rules (explicit)

| Situation | Rule |
|---|---|
| Same file uploaded twice into the same source | `UNIQUE(source, sha256)` hit → return the existing version, `reused: true`. No new version, no new file |
| Same file uploaded into a *different* source | separate `sources` row; the bytes are stored once per `stored_key` (content-addressed), so no duplicate file on disk |
| Same filename, different bytes | new version under the same source (`version = max + 1`); old version and its extraction are kept |
| Different filenames, identical bytes, same source | existing version reused (content is what matters, not the name) |
| New upload with `version_of` pointing at an existing source | new version of that source |
| New upload without `version_of` | new `sources` row, version 1 |

Old evidence never points at a new version: a `SourceEvidence` carries `version` explicitly and the
resolver refuses a quote that is not in *that* version's extraction.

---

## 5. Storage

`Storage` protocol (`put`, `get`, `delete`, `exists`, `size`) with `LocalStorage` as the only
provider. Key = `sha256[:2]/sha256[2:4]/<sha256>.<ext>`, i.e. content-addressed and derived from
data only — never from a client-supplied filename. Writes go to `<key>.tmp` then `os.replace`
(atomic on one volume). The root directory comes from `BRIEFREADY_FILES` (default
`Siddharth/files`), never from a request. No route serves the directory; the only read path is a
service call that returns extracted text, not bytes.

Refusing to store client filenames also removes path traversal, reserved Windows device names
(`CON`, `NUL`, `AUX`, …), trailing dots/spaces and 8.3 aliasing from the attack surface in one move.

---

## 6. Provenance model

An extraction produces one canonical `text` plus ordered `source_segments`. Each segment records:

* `kind`: `page | heading | paragraph | table | sheet | row | line | section`
* `start`, `end`: **Unicode code-point** offsets into `extraction.text`
* `locator`: structured position — `{"page": 3}`, `{"paragraph": 7, "style": "Heading 2"}`,
  `{"sheet": "Q1", "row": 12, "column": 3, "cell": "C12"}`, `{"line": 44}`

`SourceEvidence` may cite at two levels, and both are checked:

1. **Span level** — `quote`, `start`, `end` within `extraction.text`; must satisfy
   `text[start:end] == quote`. This is what makes a quotation unforgeable.
2. **Segment level** — `segment` id; must belong to that extraction, and the span must lie inside
   that segment.

Spreadsheet cells are cited by coordinates, not by pretending a cell is a paragraph: every cell
becomes a `row` segment whose locator names the sheet, row, column and A1 cell.

### Resolver contract

```
resolve(project, source_id, version_id, quote, *, start=None, end=None, segment_id=None)
```
Verifies, in order: project owns source → source owns version → version has a successful
extraction → segment (if given) belongs to that extraction → span is in range → `text[start:end]`
equals the quote → segment contains the span. Any failure is a structured rejection, never a
"best match". A paraphrase is not evidence.

Legacy `Evidence` is untouched: `sources_for()` still returns `original` + client responses, so
every Phase 1 finding resolves exactly as before.

---

## 7. Lifecycle and deletion

`uploaded → validated → extracting → extracted` with `failed` / `rejected` branches. Because there
is **no worker**, the transitions happen inside one request and are written to `source_events` as
an audit trail; the API never returns "queued". This is stated in the UI ("processes immediately")
rather than implied.

`remove` is a soft delete: `sources.removed=1` plus a `source_removed` event. Files and rows stay,
because historical evidence and snapshots may still cite them and because a hard delete is not
reversible. Removing a source is refused (409) if a later version exists? No — it removes the
whole logical source, which is what the owner means by "remove this document". The UI requires an
explicit confirmation naming the source and its version count.

---

## 8. Limits (enforced, reported, documented)

| Limit | Value | Enforced in |
|---|---|---|
| Upload bytes | 10 MiB | router reads the body with a hard cap, then `Content-Length` cross-check |
| Extracted characters | 2,000,000 | extractor aborts, version marked `failed`, partial text discarded |
| PDF pages | 300 | extractor |
| DOCX paragraphs | 20,000 | extractor |
| Sheet rows / columns per sheet | 20,000 × 200 | extractor |
| Sheets per workbook | 50 | extractor |
| CSV rows | 20,000 | extractor |
| Processing wall clock | 30 s | service checks between pages/sheets and aborts with `failed` |

Exceeding a limit is a `failed` version with a specific `error_code`, never a silent truncation.

---

## 9. API (additive, `/api/v1`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/projects/{token}/sources` | upload (`?filename=&version_of=&label=`), raw octet-stream body |
| GET | `/projects/{token}/sources` | list with current version + extraction status, paginated |
| GET | `/projects/{token}/sources/{id}` | detail: source, versions, current extraction summary |
| GET | `/projects/{token}/sources/{id}/versions` | version history |
| GET | `/projects/{token}/sources/{id}/versions/{version_id}` | one version + extraction meta |
| GET | `/projects/{token}/sources/{id}/versions/{version_id}/segments` | paginated segments (`?kind=&page=`) |
| GET | `/projects/{token}/sources/{id}/versions/{version_id}/text` | extraction text + warnings |
| POST | `/projects/{token}/sources/{id}/versions/{version_id}/retry` | re-run extraction for a failed version |
| POST | `/projects/{token}/sources/{id}/remove` | soft remove (requires `revision`) |
| POST | `/projects/{token}/sources/{id}/evidence` | resolve a quotation → validated `SourceEvidence` |

Upload is a **raw binary body** with metadata in the query string. This avoids adding
`python-multipart`, keeps the size cap enforceable before parsing, and is trivial for the browser
(`fetch(url, {method: "POST", body: file})`). Errors use the existing envelope.

Mutating calls take `revision` where they change project-level state (`remove`, upload) so a stale
tab cannot attach a document to a project the user is no longer looking at — upload accepts
`revision` **optionally** and rejects it when supplied and stale, because attaching a source is not
a project-document edit and must not invalidate an editor's in-flight revision. (Upload therefore
does **not** bump `projects.revision`; it writes a `source_uploaded` event instead. This mirrors the
Phase 1 decision that reviewing a finding does not bump the revision.)

Status codes: 200 read, 201 created, 400 malformed, 404 unknown project/source/version, 409 stale
revision or duplicate-version conflict, 413 too large, 415 unsupported type, 422 invalid field,
500 extraction crash (recorded as `failed`, never leaked as a traceback).

---

## 10. Extraction contract

`Extractor` protocol: `ext: tuple[str, ...]`, `mimes: tuple[str, ...]`, `version: str`,
`extract(data: bytes, filename: str) -> Extraction`.

`Extraction` = `segments: list[Segment]`, `warnings: list[str]`, `meta: dict`, `status`
(`ok | empty | warning`). The service computes the canonical `text` by joining segment texts with
`"\n"`, so every offset is derived from data the tests can re-check.

| Format | Segments | Locator | Honest failure modes |
|---|---|---|---|
| PDF | one per page with text | `{page: n}` | encrypted → `rejected/encrypted`; no text layer → `empty` with warning "no text layer; OCR is not available in this phase"; corrupt → `failed/corrupt` |
| DOCX | heading, paragraph, table | `{paragraph: n, style}` / `{table: n, row: r, column: c}` | malformed zip → `failed/malformed`; empty → `empty` |
| TXT / MD | line blocks (runs of non-empty lines) | `{line: n}` | undecodable bytes → `failed/encoding` (UTF-8, then cp1252, else refuse); BOM stripped and recorded |
| XLSX | sheet, then row | `{sheet, row, column, cell}` | malformed → `failed/malformed`; formula with no cached value → warning, no fabricated value |
| CSV | row | `{sheet: <name>, row, column, cell}` | bad quoting → `failed/malformed` at a named row |

"Empty" is a status, not an error: a scanned PDF is *correctly* reported as having no text, and
the UI says so instead of showing nothing.

---

## 11. Frontend

One new destination, `sources`, placed after *Evidence explorer*. `Godson/Sources.tsx` +
`Godson/sources.css` (all rules scoped under `.src`), using the existing primitives (`Field`,
`Badge`, `Empty`, `Copy`) and the existing panel/table classes so it matches the product without
touching it.

* Upload: drag-and-drop zone **and** a file input, format badges, size limit shown, progress (XHR
  `upload.onprogress`), clear 413/415 messages.
* List: filename, format, size, version, status, uploaded, extraction status; keyboard reachable;
  empty state that explains the five supported formats.
* Detail: metadata, checksum (short), version history, extraction summary, warnings.
* Preview: PDF page-by-page navigation, DOCX paragraph/heading/table structure, spreadsheet sheet
  tabs + cell coordinates, text line numbers; each segment shows its locator and can be copied.
* A read-only "Original request" card shows the legacy `projects.source` text, explicitly labelled
  as not a file and not versioned, so existing projects are not silently absent from the library.
* Remove: `confirm` dialog naming the source and version count.
* Every control calls a real endpoint. No placeholders.

---

## 12. Security posture for this phase

Additive defences (all tested): extension allowlist; magic-byte check per format; 10 MiB cap;
content-addressed storage keys; no client-controlled paths; atomic writes; no shell, no macro
execution, no external fetch, no archive expansion beyond the OOXML zip that a DOCX/XLSX *is*
(bounded by parser limits); bounded extraction; no file contents in logs; no route that serves raw
bytes; structured errors.

Still true and unchanged: no authentication, no tenancy, a capability token is the only credential.
**This remains unsuitable for public deployment** (`docs/BRIEFREADY_SECURITY_READINESS.md`).

---

## 13. Compatibility

| Guarantee | How it is kept |
|---|---|
| Legacy `/api` contract | untouched; no handler edited |
| Existing requirements, evidence, snapshots, events | untouched; no row rewritten by 0003 |
| `projects.revision` behaviour | upload/retry/remove do not bump it; they write `source_events` |
| Legacy evidence | `evidence.py` unchanged; `sources_for()` still returns `original` + responses |
| Old projects | simply have zero sources; the Source Library shows the original request card |
| Intelligence | unchanged; findings still resolve against `original` |
| Migration safety | additive; verified on copies; live file untouched |

---

## 14. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Binary parsing is a new attack surface | allowlist + magic bytes + size cap + parser-level row/page caps + no execution + files never served |
| Extraction produces garbage on odd documents | `empty`/`warning` statuses and explicit warnings; UI shows them |
| Offsets drift between extraction and evidence | canonical text is built *from* the segments; a test re-slices every segment and asserts equality |
| Duplicate-version UX confusion | `reused: true` in the response, surfaced as "This exact file is already version N" |
| Synchronous processing blocks a request | 30 s budget, 10 MiB cap, per-format row/page caps; documented; the service is structured so a worker can replace the inline call |
| A new dependency breaks the build | three pinned, pure-Python packages added to `Siddharth/requirements.txt` with version bounds |
