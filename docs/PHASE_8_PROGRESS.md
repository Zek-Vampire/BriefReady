# Phase 8 local progress

Baseline 07f1290, schema 16. The Worker uses atomicMutation with authorizationGuard, auditStatement and the existing project middleware. The browser uses Strict cookies. OAuth requires a same-origin continuation to retain that protection. No live operations authorized.

## Local ledger

- Stages 1–3 added schema 17, project policy, scoped encryption, transport controls and test injection. GitHub user authorization and installation remain separate.
- Stages 4–5 implemented GitHub App and Jira Cloud 3LO adapters. GitHub uses verified notifications and authenticated reads. Jira uses manual reads. Dynamic webhook REST operations are isolated pending verification of the Jira bearer profile.
- Stages 6–8 added preview-bound publication, durable jobs, reconciliation, audit, Workbench controls and disconnected recovery history. No automatic create retries, cron, remote restore or new paid service.
- Stages 9–10 ran the [acceptance matrix](PHASE_8_ACCEPTANCE_MATRIX.md) locally and prepared the [operator runbook](PHASE_8_OPERATOR_RUNBOOK.md). See [delivery behavior and budgets](PHASE_8_INTEGRATIONS.md). Live and deployed gates remain blocked.
- The protected SQLite digest before and after was 7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9.

## Offline evaluation

The single-run exporter also supports a frozen manifest with a run_config object containing embedding_model, classifier_model, preprocessing and prompt_version. Its run_groups array must declare each run_id, basis_hash and between one and 64 case_ids. Freeze the complete partition and configuration before inspecting outputs. Keep every case in exactly one group. Each saved run must be complete, partial or failed. The exporter checks the label hash, rejects missing, repeated or inconsistent groups, and reports omitted cases, provider failures and failed runs. No extra inference or quota override is performed.

```sh
python3 -B scripts/export_semantic_predictions.py --frozen-groups --persist-to "$local_fixture" --labels "$labels" --manifest "$manifest" --out "$predictions"
python3 -B Anushree/evaluate_semantic_phase6.py --score --labels "$labels" --manifest "$manifest" --outputs "$predictions"
```

At least 200 independently labeled held-out pairs and a review of the frozen assignments remain required. No live quality score was generated.
