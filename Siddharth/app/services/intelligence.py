"""Intelligence orchestration: gather state, detect, persist.

The order is deliberate and load-bearing:

1. contradictions, so quality can penalise an inconsistent requirement;
2. duplicates, for the same reason;
3. quality, which needs both of the above;
4. ambiguity, which needs the statements;
5. scope changes, which need a baseline snapshot;
6. risk, which summarises the findings above.

Nothing here mutates a requirement, and nothing approves anything.
"""

from __future__ import annotations

import logging

from Siddharth.app import ENGINE_VERSION
from Siddharth.app.ai import prompts
from Siddharth.app.ai.provider import LLMProvider, LLMRequest, LLMResult, ProviderRejected
from Siddharth.app.ai.schemas import SemanticConflictBatch
from Siddharth.app.domain.finding import build
from Siddharth.app.intelligence import ambiguity, contradiction, duplicates, quality, risk, sources
from Siddharth.app.repositories import analysis
from Siddharth.app.services import ranking, scope

log = logging.getLogger("briefready.intelligence")

MAX_SEMANTIC_STATEMENTS = 80


def _contradiction_counts(findings: list[dict]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for finding in findings:
        for requirement in finding["data"]["affected_requirements"]:
            counts[requirement] = counts.get(requirement, 0) + 1
    return counts


def _semantic_context(item: dict) -> tuple[list[dict], dict]:
    """Send only the statements, never the whole project, and only as much as is useful."""
    statements = sources.statements(item)
    chosen = statements[:MAX_SEMANTIC_STATEMENTS]
    return chosen, {
        "statements": [
            {"id": f"s{index}", "text": statement.quote}
            for index, statement in enumerate(chosen)
        ]
    }


async def detect_all(
    item: dict,
    *,
    mode: str = "deterministic",
    provider: LLMProvider | None = None,
    snapshot: dict | None = None,
) -> tuple[list[dict], dict, str | None]:
    """Run every applicable detector. Returns ``(findings, stats, prompt_version)``.

    Never raises for provider problems: a semantic failure is recorded in ``stats`` and the
    deterministic results are returned unchanged, because they are the product's floor.
    """
    statements = sources.statements(item)
    rows = item["rows"]

    found = contradiction.detect(statements)
    stats: dict = {
        "statements": len(statements),
        "contradictions": len(found),
        "semantic_considered": 0,
        "rejected": 0,
        "provider_error": None,
    }
    prompt_version: str | None = None

    if mode == "semantic" and provider is not None:
        prompt = prompts.get("semantic_conflicts")
        prompt_version = prompt.id
        _chosen, context = _semantic_context(item)
        stats["semantic_considered"] = len(context["statements"])
        # Both the finding fingerprints and the statement pairs already covered, so the model
        # cannot restate a deterministic finding under a different rule id.
        known = {finding["fingerprint"] for finding in found}
        known |= contradiction.pair_keys(found)
        try:
            result: LLMResult = await provider.complete(
                LLMRequest(
                    name=prompt.name,
                    version=prompt.version,
                    instructions=prompt.instructions,
                    context=context,
                    limit=prompt.limit,
                    schema=SemanticConflictBatch,
                )
            )
            extra, rejected = contradiction.from_semantic(result.data, item, known)
            found += extra
            stats["rejected"] = rejected
            stats["prompt_version"] = result.prompt_version
        except ProviderRejected as exc:
            stats["provider_error"] = str(exc)
        except Exception as exc:  # provider outage must not lose the deterministic work
            log.warning("semantic pass skipped: %s", type(exc).__name__)
            stats["provider_error"] = str(exc)

    dupes = duplicates.detect(rows)
    duplicate_map = duplicates.involved(dupes)
    scores = quality.detect(
        rows,
        contradiction_counts=_contradiction_counts(found),
        duplicate_map=duplicate_map,
        records=item.get("records") or [],
    )
    amb = ambiguity.detect(rows, statements)
    changes = scope.diff(item, snapshot) if snapshot else []
    risks = risk.detect(item, rows, found, scores)

    findings = found + dupes + scores + amb + changes + risks
    stats.update(
        {
            "contradictions": len(found),
            "duplicates": len(dupes),
            "quality": len(scores),
            "ambiguity": len(amb),
            "scope_changes": len(changes),
            "risks": len(risks),
            "total": len(findings),
        }
    )
    return findings, stats, prompt_version


def latest_snapshot(conn, project: str) -> dict | None:
    """The most recent saved snapshot, used as the scope baseline."""
    import json

    row = conn.execute(
        "SELECT body FROM snapshots WHERE project=? ORDER BY id DESC LIMIT 1", (project,)
    ).fetchone()
    return json.loads(row["body"]) if row else None


async def run(
    item: dict,
    conn,
    *,
    mode: str = "deterministic",
    provider: LLMProvider | None = None,
) -> dict:
    """Execute one analysis run and persist it. Returns ``{run, findings, counts}``."""
    project = item["token"]
    prompt_version = (
        prompts.get("semantic_conflicts").id if mode == "semantic" and provider else None
    )
    run_id = analysis.start_run(
        conn, project, item["revision"], ENGINE_VERSION, mode, prompt_version
    )
    try:
        findings, stats, resolved_prompt = await detect_all(
            item, mode=mode, provider=provider, snapshot=latest_snapshot(conn, project)
        )
        inserted, updated = analysis.upsert_findings(conn, project, run_id, findings)
        pruned = analysis.prune(conn, project, run_id)
        stats.update({"inserted": inserted, "updated": updated, "pruned": pruned})
    except Exception as exc:
        analysis.finish_run(conn, run_id, "failed", {}, str(exc))
        raise
    analysis.finish_run(conn, run_id, "succeeded", stats)
    return {
        "run": analysis.get_run(conn, project, run_id),
        "findings": analysis.run_findings(conn, run_id),
        "counts": analysis.counts(conn, project, run_id),
        "prompt_version": resolved_prompt or prompt_version,
    }


def quality_items(findings: list[dict]) -> list[dict]:
    return [
        {
            "requirement": finding["requirement"],
            "total": finding["score"],
            "dimensions": finding["data"]["dimensions"],
            "deductions": finding["data"]["deductions"],
            "suggestions": finding["data"].get("suggestions", []),
            "status": finding["status"],
        }
        for finding in findings
        if finding["kind"] == "quality"
    ]


def next_questions(item: dict, findings: list[dict], limit: int = 5) -> list[dict]:
    """Rank the open questions, using the latest quality scores as the uncertainty factor."""
    dimensions = {
        finding["requirement"]: finding["data"]["dimensions"]
        for finding in findings
        if finding["kind"] == "quality" and finding["requirement"]
    }
    from Siddharth.api import workspace

    queue = workspace(item)["queue"]
    return ranking.rank(item, queue, dimensions, limit=limit)


__all__ = ["detect_all", "run", "quality_items", "next_questions", "build"]
