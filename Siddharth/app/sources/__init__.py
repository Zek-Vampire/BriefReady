"""Deterministic document extraction for Phase 2A.

No AI, no network, no OCR. Everything here is a pure function of the uploaded bytes, which is what
makes an extraction reproducible and its provenance checkable.
"""

from Siddharth.app.sources.base import Extraction, ExtractionError, Segment, cell_ref, column_letter
from Siddharth.app.sources.provenance import build, excerpt, locate
from Siddharth.app.sources.registry import BY_EXTENSION, SUPPORTED, describe, extract, extractor_for

__all__ = [
    "BY_EXTENSION",
    "SUPPORTED",
    "Extraction",
    "ExtractionError",
    "Segment",
    "build",
    "cell_ref",
    "column_letter",
    "describe",
    "excerpt",
    "extract",
    "extractor_for",
    "locate",
]
