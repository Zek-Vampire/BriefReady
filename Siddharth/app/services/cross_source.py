"""Bounded cross-document candidate retrieval with exact versioned evidence."""

import collections
import hashlib
import json
import re

from Siddharth.app.intelligence import contradiction, duplicates
from Siddharth.app.intelligence.sources import Statement, split_sentences

ALIASES = {
    "reset": "recovery",
    "forgotten": "recovery",
    "recover": "recovery",
    "passwords": "password",
    "register": "account",
    "registration": "account",
    "checkout": "purchase",
    "latency": "response",
    "milliseconds": "ms",
    "seconds": "second",
}
STOP = set(
    "a an the is are be must shall should can will of to with by for and in on our users user customers system support have".split()
)


def terms(text):
    return {
        ALIASES.get(w, w)
        for w in re.findall(r"[a-z0-9]+", text.lower())
        if w not in STOP
    }


def excerpts(c, project):
    # One extraction-selection policy for the whole application: the newest genuinely usable
    # attempt, never merely the newest row (which may be empty or failed).
    query = """SELECT s.id AS source,v.id AS version,g.id AS segment,g.text,g.start,g.locator
    FROM sources s JOIN source_versions v ON v.id=s.current_version_id
    JOIN source_extractions x ON x.id=(SELECT id FROM source_extractions
        WHERE version=v.id AND status IN ('ok','warning') ORDER BY created DESC,rowid DESC LIMIT 1)
    JOIN source_segments g ON g.extraction=x.id
    WHERE s.project=? AND s.removed=0 ORDER BY s.id,g.ordinal LIMIT 501"""
    refs = []
    for row in c.execute(query, (project,)):
        for start, end, quote in split_sentences(row["text"][:4000]):
            refs.append(
                dict(
                    source=row["source"],
                    version=row["version"],
                    segment=row["segment"],
                    locator=json.loads(row["locator"]),
                    quote=quote,
                    start=row["start"] + start,
                    end=row["start"] + end,
                )
            )
            if len(refs) >= 500:
                return refs, True
    return refs, False


def _relation(match, opposing: bool, identical: bool) -> str:
    if opposing:
        return "contradictory"
    if identical:
        return "equivalent"
    if match and match[0] in ("exact", "paraphrase"):
        return "equivalent"
    if match and match[0] == "related_distinct":
        return "related_distinct"
    return "overlapping"


def relationship(left: str, right: str):
    """Classify one pair: contradictory | equivalent | overlapping | related_distinct | None.

    A pure function so the evaluation harness measures exactly what the comparison endpoint
    reports. Semantic equivalence remains lexical; the measured limits are documented.
    """
    statements = [
        Statement("left", left, 0, len(left)),
        Statement("right", right, 0, len(right)),
    ]
    opposing = bool(contradiction.detect(statements))
    identical = left.casefold() == right.casefold()
    match = duplicates.classify(left, right, same_topic=True)
    if not opposing and not match:
        common = terms(left) & terms(right)
        union = terms(left) | terms(right)
        if not (len(common) >= 2 and len(common) / max(1, len(union)) >= 0.35):
            return None
    return _relation(match, opposing, identical)


def precedence(c, project):
    """The order the project itself declared. Never inferred from a newer file or from AI."""
    row = c.execute(
        "SELECT body FROM work_items WHERE project=? AND kind='Source precedence' ORDER BY at LIMIT 1",
        (project,),
    ).fetchone()
    if not row:
        return []
    return json.loads(row["body"]).get("order") or []


def precedence_hint(order, left, right):
    """Advisory only: say which of two sources the project ranks higher, resolve nothing."""
    rank = {source: index for index, source in enumerate(order)}
    if left not in rank or right not in rank or rank[left] == rank[right]:
        return None
    higher, lower = (left, right) if rank[left] < rank[right] else (right, left)
    return {
        "higher": higher,
        "lower": lower,
        "advisory": True,
        "basis": "Project source precedence. A reviewer decides whether it applies to this statement.",
    }


def compare(c, project):
    refs, capped = excerpts(c, project)
    order = precedence(c, project)
    index = collections.defaultdict(list)
    findings = []
    for i, right in enumerate(refs):
        tokens = terms(right["quote"])
        votes = collections.Counter(
            j
            for word in tokens
            for j in index[word][-30:]
            if refs[j]["source"] != right["source"]
        )
        for j, _ in votes.most_common(10):
            left = refs[j]
            statements = [
                Statement(r["version"], r["quote"], r["start"], r["end"])
                for r in (left, right)
            ]
            opposing = contradiction.detect(statements)
            if opposing:
                title = "Potential contradiction"
                relation = "contradictory"
                why = opposing[0]["data"]["explanation"]
            else:
                match = duplicates.classify(
                    left["quote"], right["quote"], same_topic=True
                )
                common = tokens & terms(left["quote"])
                if not match and not (
                    len(common) >= 2
                    and len(common) / max(1, len(tokens | terms(left["quote"]))) >= 0.35
                ):
                    continue
                if left["quote"].casefold() == right["quote"].casefold():
                    title, relation = "Identical wording", "equivalent"
                elif match and match[0] in ("exact", "paraphrase"):
                    title, relation = "Possible duplicate", "equivalent"
                elif match and match[0] == "related_distinct":
                    title, relation = "Related but distinct", "related_distinct"
                else:
                    title, relation = "Possible overlap", "overlapping"
                why = "Compare the two statements in context before deciding whether they describe the same obligation."
            key = hashlib.sha256(
                json.dumps([title, left, right], sort_keys=True).encode()
            ).hexdigest()
            findings.append(
                dict(
                    fingerprint=key,
                    title=title,
                    reason=why,
                    relation=relation,
                    precedence=precedence_hint(order, left["source"], right["source"]),
                    evidence=[left, right],
                )
            )
            if len(findings) >= 100:
                return findings, True
        for word in tokens:
            index[word].append(i)
    return findings, capped


def drift(c, project, source):
    versions = c.execute(
        """SELECT v.id,v.version,(SELECT text FROM source_extractions
            WHERE version=v.id AND status IN ('ok','warning') ORDER BY created DESC,rowid DESC LIMIT 1) AS text
        FROM source_versions v WHERE v.project=? AND v.source=? ORDER BY v.version DESC LIMIT 2""",
        (project, source),
    ).fetchall()
    if len(versions) < 2:
        return {}
    old, new = versions[1], versions[0]
    import difflib

    changes = [
        line
        for line in difflib.unified_diff(
            (old["text"] or "").splitlines(),
            (new["text"] or "").splitlines(),
            fromfile=str(old["version"]),
            tofile=str(new["version"]),
            lineterm="",
        )
    ]
    return {
        "before": old["id"],
        "after": new["id"],
        "changes": changes[:300],
        "truncated": len(changes) > 300,
    }
