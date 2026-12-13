# Pre-Phase 6 Stabilization Baseline

**Date:** 2026-12-13
**Audited commit:** `e94a94885ac69ad401441879365cbd6b166ca152`
**Working tree at start:** clean; 231 tracked files
**Production changes:** none; no deploys or remote D1 migrations performed.

## Architecture reviewed

- Production: TypeScript/Hono Worker in `src/`, Cloudflare D1 binding `DB`, React assets from `Godson/dist`.
- Reference/local backend: FastAPI under `Siddharth/`, with domain and intelligence implementations in `Siddharth/app/` and `Rojin/`.
- Frontend API consumers: `Godson/`; original regression suite and fixtures: `Anushree/`.
- Phase 5.6 invariants: [PHASE_5_6_DOMAIN_INVARIANTS.md](PHASE_5_6_DOMAIN_INVARIANTS.md).
- Existing Cloudflare migration files 0001–0004 were applied only to `/tmp/briefready-audit-baseline-d1` for the local Worker run.

## Protected database

`Siddharth/briefready.sqlite3` existed before testing. SHA-256 before testing:

```text
7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9
```

The baseline Python runner was configured to use temporary database and file paths. Recheck the hash after all test execution before closing this repair task.

## Baseline commands and results

| Command / action | Result |
|---|---|
| `npx tsc --noEmit` | PASS, exit 0 |
| `npm --prefix Godson run build` | PASS, Vite production build completed |
| `npx wrangler d1 migrations apply briefready-db --local --persist-to /tmp/briefready-audit-baseline-d1` | PASS, migrations 0001–0004 applied to local D1 only |
| `npx wrangler dev --local --persist-to /tmp/briefready-audit-baseline-d1 --port 8788` | PASS, local Worker started with `DB` in local mode |
| `BRIEFREADY_TEST_URL=http://127.0.0.1:8788 npm run test:worker` | PASS, 6 tests, 0 failures |
| `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/` | BLOCKED: no test completed within 120 seconds; verbose output remained on the first collaboration test |
| Isolated Python `TestClient` signup reproduction | BLOCKED: request did not return within 20 seconds under Python 3.15.2 / Starlette 0.52.1; investigate ASGI test harness before interpreting suite results |

The successful Worker smoke suite is the existing narrow suite. It does not establish cross-project object isolation, full capability coverage, D1 rollback behavior, or Python/Worker behavioral parity.

## Initial source evidence

Source inspection confirmed that several audit targets exist in the current commit and require correction: `loadProject()` reconstructs missing requirements and can restore confirmation from event-title matching; the Worker authorization boundary uses route-path patterns; `scryptHash()`/`verifyScrypt()` implement PBKDF2; storage tables are created at request time; the project save uses a `changes()`-gated sequence; and the Worker parity document itself lists unverified behavioral differences. See [PRE_PHASE_6_DEFECT_REGISTER.md](PRE_PHASE_6_DEFECT_REGISTER.md) for investigation status.

## Environment and limitations

- Wrangler installed version: 4.172.1; CLI reports 4.173.1 as available.
- The current Cloudflare Free plan documents a 10 ms CPU allowance per HTTP invocation. Local execution is not a production CPU measurement.
- No paid provider calls were made.
- No production endpoint was used for mutation tests.
- No production database migration or deployment was performed.

## Post-repair verification (2026-12-13)

These results describe the repaired working tree, not the baseline commit or deployed Worker.

| Command / action | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npm --prefix Godson run build` | PASS |
| `Siddharth/.venv/bin/python -m py_compile Siddharth/app/identity.py Anushree/conftest.py Anushree/test_worker_auth_compat.py` | PASS |
| `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/` | PASS, 332 tests; run outside the restricted sandbox because AnyIO's thread portal cannot wake across its sandbox boundary |
| `npm run test:worker` against Wrangler local at `127.0.0.1:8788`, D1 persistence `/tmp/briefready-audit-local-d1-v5` | PASS, 9 tests |
| `npx wrangler deploy --dry-run` | PASS, 9 static asset files, 370.84 KiB upload bundle; no deployment |
| `git diff --check` | PASS |
| Protected database SHA-256 after testing | `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9` (matches pre-test hash) |

The Python suite initially exposed two test harness assumptions: same-origin `Origin` headers are browser supplied, and the per-isolate rate limits need isolation between synthetic TestClient IPs. The harness now models those conditions without weakening application checks. Browser journeys, broad cross-backend metrics, and production CPU measurements remain unexecuted.
