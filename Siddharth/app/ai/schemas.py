"""Schemas for model output. Anything the model returns is validated against these."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from Siddharth.app.domain.finding import CONTRADICTION_CATEGORIES, SEVERITIES


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SemanticConflict(_Strict):
    a_quote: str = Field(min_length=1, max_length=2000)
    b_quote: str = Field(min_length=1, max_length=2000)
    category: Literal[CONTRADICTION_CATEGORIES]  # type: ignore[valid-type]
    explanation: str = Field(min_length=1, max_length=1000)
    severity: Literal[SEVERITIES]  # type: ignore[valid-type]
    suggested_question: str = Field(min_length=1, max_length=500)


class SemanticConflictBatch(_Strict):
    conflicts: list[SemanticConflict] = Field(default_factory=list, max_length=20)
