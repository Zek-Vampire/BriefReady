# Phase 8 local progress

Current baseline e63458f, schema 18, 114 routes. Stage history starts at 386b735 (schema 17), updated locally to schema 18. The Worker uses atomicMutation with authorizationGuard, auditStatement and the existing project middleware. The browser uses Strict cookies. OAuth requires a same-origin continuation to retain that protection. No live operations authorized.

## Local ledger

- Stages 1–3 added schema 17, project policy, scoped encryption, transport controls and test injection. GitHub user authorization and installation remain separate.
- Stages 4–5 implemented GitHub App and Jira Cloud 3LO adapters. GitHub uses verified notifications and authenticated reads. Jira uses manual reads. Dynamic webhook REST operations are isolated pending verification of the Jira bearer profile.
- Stages 6–8 added preview-bound publication, durable jobs, reconciliation, audit, Workbench controls and disconnected recovery history. No automatic create retries, cron, remote restore or new paid service.
- Stages 9–10 ran the [acceptance matrix](PHASE_8_ACCEPTANCE_MATRIX.md) locally and prepared the [operator runbook](PHASE_8_OPERATOR_RUNBOOK.md). See [delivery behavior and budgets](PHASE_8_INTEGRATIONS.md). Live and deployed gates remain blocked.
- Stage A replaced the notification intake. A signed ping, an unsupported event, an unrelated issue action and an unmapped installation now return 2xx with no domain change. The shared receipt helper asserts connection version, active workspace, exact mapping, identity stability and receipt quota in one transaction.
- Stage B added the Jira registration lifecycle on POST `/integrations/hook` and the receiver on POST `/api/integrations/webhooks/jira`. Both fail closed: `jiraProfile()` returns no verifier, so they answer 503 in production. The fixture harness supplies a signed verifier and covers registration, inventory matching, renewal, removal, uncertainty, caps, duplicate deliveries and replay.
- Stage C added the revocable read-sync grant, the shared claim and read routine and the optional scheduled handler behind `DELIVERY_AUTOSYNC_ENABLED`. A tick handles one due read or one renewal. Manual and automatic reads share the lease and the 40/400 daily limits.
- Stage D added schema 18 restore intents, the publish block, verified attachment and the Python importer keys. Archives keep the original operation ID and no runtime secret. Schema 16 and 17 archives stay importable.
- Stage E updated the Delivery panel with auto-sync, Jira webhook state and expiry, restored mappings, pending and failed read states and the manual fallback. Neither Wrangler file contains a trigger or a comment; the optional five-minute trigger is documented in [delivery behavior](PHASE_8_INTEGRATIONS.md) only, because the Worker test parses those files as strict JSON.
- Stage F recorded the Jira 3LO authentication table. Atlassian documents a bearer token signed with the app client secret but not the algorithm, claims or body coverage, so `jiraProfile()` stays `undefined` and the receiver stays 503. It also resumed one explicit read for a cancelled read job after reconnect, and the scheduler still never revives it.
- The protected SQLite digest before and after was 7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9.

## Offline evaluation

The single-run exporter also supports a frozen manifest with a run_config object containing embedding_model, classifier_model, preprocessing and prompt_version. Its run_groups array must declare each run_id, basis_hash and between one and 64 case_ids. Freeze the complete partition and configuration before inspecting outputs. Keep every case in exactly one group. Each saved run must be complete, partial or failed. The exporter checks the label hash, rejects missing, repeated or inconsistent groups, and reports omitted cases, provider failures and failed runs. No extra inference or quota override is performed.

```sh
python3 -B scripts/export_semantic_predictions.py --frozen-groups --persist-to "$local_fixture" --labels "$labels" --manifest "$manifest" --out "$predictions"
python3 -B Anushree/evaluate_semantic_phase6.py --score --labels "$labels" --manifest "$manifest" --outputs "$predictions"
```

At least 200 independently labeled held-out pairs and a review of the frozen assignments remain required. No live quality score was generated.
