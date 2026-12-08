"""Validate domain records and evidence invariants before committing a revision."""

from typing import Literal
from pydantic import BaseModel, Field, ConfigDict, TypeAdapter


class Span(BaseModel):
    source: str
    quote: str
    start: int = Field(ge=0)
    end: int = Field(gt=0)


class Requirement(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    title: str
    evidence: str
    refs: list[Span]
    category: Literal[
        "Functional",
        "Non-functional",
        "Design",
        "Technical",
        "Business",
        "Content",
        "Operational",
        "Delivery",
    ]
    lifecycle: Literal[
        "Unreviewed",
        "Awaiting client",
        "Proposed",
        "Confirmed",
        "Deferred",
        "Not applicable",
        "Rejected",
    ]
    phase: Literal["Initial release", "Future phase", "Deferred", "Unscheduled"]
    severity: Literal["Low", "Medium", "High", "Critical"]
    question: str
    intent: Literal[
        "Requested", "Excluded", "Optional", "Future", "Conditional", "Unspecified"
    ]
    owner: str
    answer: str
    origin: str
    parent: str


class RegisterEntry(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    kind: Literal[
        "Assumption",
        "Exclusion",
        "Constraint",
        "Deliverable",
        "Responsibility",
        "Milestone",
        "Criterion",
        "Asset",
        "Integration",
        "Conflict",
        "Response",
        "Client response",
        "Follow-up",
        "Scope change",
        "AI suggestion",
    ]
    title: str
    state: Literal["Proposed", "Confirmed", "Deferred", "Rejected"]


requirements = TypeAdapter(list[Requirement])
registers = TypeAdapter(list[RegisterEntry])


def validate(item):
    rows = requirements.validate_python(item["rows"])
    registers.validate_python(item["records"])
    sources = {
        "original": item["source"],
        **{
            r["id"]: r["title"]
            for r in item["records"]
            if r["kind"] == "Client response"
        },
    }
    for row in rows:
        for ref in row.refs:
            if (
                ref.source not in sources
                or sources[ref.source][ref.start : ref.end] != ref.quote
            ):
                raise ValueError("An evidence reference does not match its source.")
