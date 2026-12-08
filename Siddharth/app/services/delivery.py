"""User-supplied estimates, reproducible scenarios and source-grounded document drafts."""

import re
from datetime import date, timedelta
from typing import Literal
from pydantic import BaseModel, Field, model_validator, ConfigDict


class Estimate(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    title: str = Field(min_length=1, max_length=160)
    requirement: str = Field(min_length=1, max_length=128)
    low: float = Field(ge=0, le=100000)
    likely: float = Field(ge=0, le=100000)
    high: float = Field(ge=0, le=100000)
    rate: float = Field(ge=0, le=1000000)
    currency: str = Field(pattern="^[A-Z]{3}$")
    reach: float = Field(default=1, ge=0, le=1e7)
    impact: float = Field(default=1, ge=0, le=3)
    confidence: float = Field(default=0.5, ge=0, le=1)
    priority: Literal["Must", "Should", "Could", "Later"] = "Should"
    assumption: str = Field(min_length=1, max_length=2000)
    assignee: str = Field(default="", max_length=80)

    @model_validator(mode="after")
    def ordered(self):
        if not self.low <= self.likely <= self.high or self.high <= 0:
            raise ValueError(
                "Order the three estimates and provide a positive upper bound."
            )
        return self

    def calculate(self):
        h = (self.low + 4 * self.likely + self.high) / 6
        return dict(
            **self.model_dump(),
            hours=round(h, 2),
            labor_cost=round(h * self.rate, 2),
            rice=round(self.reach * self.impact * self.confidence / h, 3),
        )


class CostLine(BaseModel):
    """One user-supplied cost. Amounts are never prefilled from outside knowledge."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    label: str = Field(min_length=1, max_length=120)
    category: Literal["Infrastructure", "Licensing", "Services", "Other"] = "Other"
    amount: float = Field(ge=0, le=1e9)


class Scenario(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    title: str = Field(min_length=1, max_length=160)
    estimates: list[str] = Field(min_length=1, max_length=250)
    hours_per_day: float = Field(gt=0, le=24)
    start: date
    extra_cost: float = Field(ge=0, le=1e9)
    contingency_pct: float = Field(ge=0, le=100)
    assumption: str = Field(min_length=1, max_length=2000)
    costs: list[CostLine] = Field(default_factory=list, max_length=20)
    # Prerequisites outside the selected estimates are never assumed satisfied. The caller
    # declares one of these states for each; an undeclared prerequisite is unresolved.
    external: dict[
        str,
        Literal["completed", "assumed", "awaiting", "external", "unresolved", "blocking"],
    ] = Field(default_factory=dict)


def scenario(model, estimates, rows):
    selected = [estimates[k] for k in dict.fromkeys(model.estimates)]
    currency = {e["currency"] for e in selected}
    if len(currency) != 1:
        raise ValueError("Select estimates in one currency.")
    indexed = {e["requirement"]: e for e in selected}
    if len(indexed) != len(selected):
        raise ValueError("Select one estimate per requirement.")
    known = set(rows)
    for key in indexed:
        parent = rows[key]["parent"]
        if parent and parent not in known:
            raise ValueError(
                f"Unknown prerequisite '{parent}' for requirement '{key}'."
            )

    result = {}
    pending = set(indexed)
    resources: dict[str, tuple[float, str]] = {}
    ends: dict[str, float] = {}
    warnings = []
    external: list[dict] = []
    blockers: list[str] = []
    while pending:
        ready = sorted(k for k in pending if rows[k]["parent"] not in pending)
        if not ready:
            raise ValueError("Dependency cycle in scenario.")
        for key in ready:
            e = indexed[key]
            parent = rows[key]["parent"]
            resource = e["assignee"] or "Shared capacity"
            driver = ""
            if parent and parent not in indexed:
                state = model.external.get(parent, "unresolved")
                external.append(
                    {"requirement": parent, "title": rows[parent]["title"], "status": state}
                )
                if state in ("unresolved", "blocking", "awaiting"):
                    blockers.append(
                        rows[parent]["title"]
                        + " is "
                        + state
                        + " and is not part of this scenario."
                    )
                warnings.append(
                    "External prerequisite: " + rows[parent]["title"] + " (" + state + ")"
                )
                dependency_end = 0
            else:
                dependency_end = result[parent]["end_day"] if parent else 0
            resource_end, resource_key = resources.get(resource, (0, ""))
            # Record which constraint actually set the start. The resource chain is later
            # followed backwards through this edge, so it reports what scheduled the work
            # rather than a dependency graph that ignores capacity.
            if parent and parent in indexed and dependency_end >= resource_end:
                start, driver = dependency_end, parent
            elif resource_key:
                start, driver = resource_end, resource_key
            else:
                start, driver = 0, ""
            end = start + e["hours"] / model.hours_per_day
            result[key] = {
                "title": e["title"],
                "resource": resource,
                "start_day": round(start, 2),
                "end_day": round(end, 2),
                "driver": driver,
            }
            resources[resource] = (end, key)
            ends[key] = end
            pending.remove(key)
    labor = sum(e["labor_cost"] for e in selected)
    other = sum(line.amount for line in model.costs)
    base = labor + model.extra_cost + other
    import math

    duration = math.ceil(max(ends.values()))
    if duration > 36500:
        raise ValueError("The scenario exceeds the supported 100-year horizon.")
    finish = max(ends.values())
    terminal = max(ends, key=lambda key: (ends[key], key))
    chain: list[str] = []
    cursor = terminal
    while cursor and cursor in result:
        chain.append(cursor)
        cursor = result[cursor]["driver"]
    chain.reverse()
    resource_critical = set(chain)

    # A forward and backward pass over dependency edges gives true total float. Project finish
    # minus task finish is not float: a predecessor can end early and still have none if a
    # successor waits on it. Resource sequencing is reported separately because it is a
    # capacity heuristic, not a CPM result.
    durations = {key: indexed[key]["hours"] / model.hours_per_day for key in result}
    dependency_finish: dict[str, float] = {}
    for key in result:
        parent = rows[key]["parent"]
        dependency_finish[key] = durations[key] + (
            dependency_finish[parent] if parent in dependency_finish else 0
        )
    horizon = max(dependency_finish.values(), default=0)
    successors: dict[str, list[str]] = {}
    for key in result:
        parent = rows[key]["parent"]
        if parent in result:
            successors.setdefault(parent, []).append(key)
    latest: dict[str, float] = {}
    for key in reversed(list(result)):
        following = successors.get(key) or []
        latest[key] = (
            min(latest[child] - durations[child] for child in following)
            if following
            else horizon
        )
    for key, row in result.items():
        total_float = max(0.0, latest[key] - dependency_finish[key])
        row["slack_days"] = round(total_float, 2)
        row["total_float_days"] = round(total_float, 2)
        row["critical"] = total_float <= 0.001
        row["resource_critical"] = key in resource_critical
        row["dependency_finish_day"] = round(dependency_finish[key], 2)

    dependency_chain: list[str] = []
    cursor = (
        max(dependency_finish, key=lambda key: (dependency_finish[key], key))
        if result
        else ""
    )
    while cursor:
        dependency_chain.append(cursor)
        parent = rows[cursor]["parent"]
        cursor = parent if parent in result else ""
    dependency_chain.reverse()

    return dict(
        **model.model_dump(mode="json"),
        schedule=result,
        critical_path=chain,
        dependency_critical_path=dependency_chain,
        resource_critical_path=list(chain),
        external_prerequisites=external,
        provisional=bool(blockers),
        blocked=any(item["status"] == "blocking" for item in external),
        blockers=blockers,
        effort_hours=round(sum(e["hours"] for e in selected), 2),
        labor=round(labor, 2),
        other_costs=round(other, 2),
        currency=currency.pop(),
        total=round(base * (1 + model.contingency_pct / 100), 2),
        duration_days=duration,
        dependency_finish_day=round(horizon, 2),
        finish=(model.start + timedelta(days=max(0, duration - 1))).isoformat(),
        warnings=warnings,
        calendar="Calendar days; one capacity pool per assignee.",
        method=(
            "Dependency float comes from a forward and backward pass over selected tasks. "
            "The schedule itself also serialises tasks that share an assignee, so the "
            "resource-critical sequence is reported separately from dependency float. This "
            "is not Goldratt critical-chain scheduling: there are no buffers or calendars."
        ),
    )


def compare(left: dict, right: dict) -> dict:
    """Compare two saved scenarios. Deltas are right minus left."""
    if left["currency"] != right["currency"]:
        raise ValueError("Compare scenarios in one currency.")
    a, b = set(left["schedule"]), set(right["schedule"])
    return {
        "left": {
            "id": left.get("id", ""),
            "title": left["title"],
            "duration_days": left["duration_days"],
            "effort_hours": left["effort_hours"],
            "total": left["total"],
            "finish": left["finish"],
        },
        "right": {
            "id": right.get("id", ""),
            "title": right["title"],
            "duration_days": right["duration_days"],
            "effort_hours": right["effort_hours"],
            "total": right["total"],
            "finish": right["finish"],
        },
        "delta": {
            "duration_days": right["duration_days"] - left["duration_days"],
            "effort_hours": round(right["effort_hours"] - left["effort_hours"], 2),
            "total": round(right["total"] - left["total"], 2),
        },
        "added": sorted(b - a),
        "removed": sorted(a - b),
        "common": sorted(a & b),
        "currency": left["currency"],
        "warnings": sorted(set(left.get("warnings") or []) | set(right.get("warnings") or [])),
        "note": "Deltas are right minus left. Only user-supplied scenario inputs are compared.",
    }


ARTIFACTS = (
    "Requirements specification",
    "Architecture proposal",
    "Architecture decision",
    "API design",
    "Data model",
    "Security and privacy",
    "Test specification",
    "Traceability matrix",
)


PERMISSION = re.compile(
    r"\bonly\s+(.+?)\s+(?:may|can|is allowed to)\s+(.+?)(?:\.|$)", re.I
)
MEASURABLE = re.compile(
    r"\d+(?:\.\d+)?\s*(?:ms|s|seconds?|minutes?|hours?|days?|weeks?|%|users?|records?)",
    re.I,
)


def _scenario(row):
    """A project-specific scenario, not a generic placeholder.

    A permission requirement gets its positive and negative cases. A measurable requirement
    gets a boundary case that names the value already stated; no threshold is invented.
    """
    title = (row.get("title") or "requirement").strip().rstrip(".")
    answer = (row.get("answer") or title).strip().rstrip(".")
    if not answer:
        return []
    permission = PERMISSION.search(answer)
    if permission:
        actor, action = permission.group(1).strip(), permission.group(2).strip()
        return [
            "Scenario: " + actor + " completes " + title.lower(),
            "Given an authenticated " + actor,
            "When " + actor + " chooses to " + action,
            "Then the change is accepted and the audit record names that actor",
            "",
            "Scenario: an unauthorised user attempts " + title.lower(),
            "Given an authenticated user without that permission",
            "When the user attempts to " + action,
            "Then the request is rejected and no state changes",
            "",
        ]
    lines = [
        "Scenario: " + title + " succeeds",
        "Given an authenticated user and the preconditions stated in the requirement",
        "When " + answer[0].lower() + answer[1:],
        "Then the observed result matches the requirement and is recorded as evidence",
        "",
    ]
    boundary = MEASURABLE.search(answer)
    if boundary:
        lines += [
            "Scenario: " + title + " at the stated boundary",
            "Given the value " + boundary.group(0) + " named in the requirement",
            "When the boundary is exercised",
            "Then the stated limit is accepted and a value beyond it is rejected",
            "",
        ]
    return lines


def artifact(kind, title, item, ids, notes):
    if kind not in ARTIFACTS:
        raise ValueError("Unknown document type.")
    rows = [r for r in item["rows"] if r["id"] in ids]
    if len(rows) != len(set(ids)) or not rows:
        raise ValueError("Select existing requirements.")
    sections = {
        "Purpose": [notes or "Purpose awaiting stakeholder input."],
        "Agreed requirements": [
            r["answer"] for r in rows if r["lifecycle"] == "Confirmed"
        ],
        "Open decisions": [
            r["question"] for r in rows if r["lifecycle"] != "Confirmed"
        ],
    }
    if kind == "Test specification":
        sections["Proposed verification"] = [
            line for r in rows if r["lifecycle"] == "Confirmed" for line in _scenario(r)
        ]
        sections["How to use these scenarios"] = [
            "Each block is a template. Replace the generic outcome with the observable result "
            "the reviewer will check; a scenario that cannot be observed is not a test."
        ]
        sections["Acceptance evidence"] = [
            e["title"]
            for e in item["records"]
            if e["kind"] == "Criterion"
            and e.get("related") in ids
            and e["state"] == "Confirmed"
        ]
    elif kind == "Requirements specification":
        for k in (
            "Constraint",
            "Assumption",
            "Integration",
            "Deliverable",
            "Milestone",
        ):
            sections[k] = [
                f"[{e['state']}] {e['title']}"
                for e in item["records"]
                if e["kind"] == k and (not e.get("related") or e["related"] in ids)
            ]
    elif kind in (
        "Architecture proposal",
        "Architecture decision",
        "Data model",
        "API design",
        "Security and privacy",
    ):
        capabilities = [
            r["title"] + " (" + r["id"] + ")"
            for r in rows
            if r["lifecycle"] == "Confirmed"
        ]
        sections["Confirmed design inputs"] = capabilities
        sections.update(
            {
                "Architecture proposal": {
                    "System context": [item["name"] + " · " + item["project_type"]],
                    "Proposed components": [
                        "Client interface for the selected workflows",
                        "Application service to enforce decisions and authorize operations",
                        "Transactional storage with recoverable backups",
                    ],
                    "Data flow": [
                        "Validate request → check project access → apply business rules → commit result."
                    ],
                    "Design review": [
                        "Confirm load, availability target, integration ownership and recovery objective."
                    ],
                },
                "Architecture decision": {
                    "Decision context": capabilities,
                    "Candidate A": [
                        "Single application with internal modules. Simpler operations and shared transactions."
                    ],
                    "Candidate B": [
                        "Separate independently deployable services. Adds distributed consistency and monitoring responsibilities."
                    ],
                    "Decision owner and rationale": [
                        "Pending stakeholder review and workload evidence."
                    ],
                },
                "Data model": {
                    "Proposed entity boundaries": capabilities,
                    "Relationships": [
                        "Identify the authoritative owner and cardinality for each capability before defining foreign keys."
                    ],
                    "Integrity and retention": [
                        "Confirm natural identifiers, uniqueness constraints, deletion behavior and retention with data owners."
                    ],
                },
                "API design": {
                    "Contract scope": capabilities,
                    "Proposed interface": [
                        "One read contract per confirmed input. Review the OpenAPI draft before implementing paths."
                    ],
                    "Authorization and errors": [
                        "Resolve project access before rendering a representation. Document denied and invalid requests."
                    ],
                },
                "Security and privacy": {
                    "Trust boundaries": [
                        "Authenticate the caller and authorize each operation at the service boundary."
                    ],
                    "Data inventory": capabilities,
                    "Review questions": [
                        "Which fields identify a person? Who can export or delete those fields? What evidence will demonstrate recovery?"
                    ],
                },
            }[kind]
        )
    sections["Traceability"] = [
        r["id"]
        + " · "
        + r["title"]
        + " · "
        + r["lifecycle"]
        + " · "
        + (r["evidence"] or "Source evidence pending")
        for r in rows
    ]
    text = (
        "# "
        + title
        + "\n\n"
        + "\n\n".join(
            "## " + k + "\n" + "\n".join("- " + v for v in values or ["TBC"])
            for k, values in sections.items()
        )
    )
    extra = {}
    if kind == "API design":
        from Siddharth.app.services.artifact_export import api_contract

        extra["openapi"] = api_contract(title, rows)
    return dict(
        **extra,
        notes=notes,
        title=title,
        type=kind,
        text=text,
        requirements=list(ids),
        method="Structured compilation",
        source_revision=item["revision"],
    )
