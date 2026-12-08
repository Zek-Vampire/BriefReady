"""Spreadsheet extraction that preserves structure instead of flattening it.

Every non-empty cell is a citable segment whose locator names the sheet, row, column and A1
reference. Nothing is concatenated into a pseudo-paragraph: "Q1!C12" is a fact, "the text around
row 12" is not.

Formulas are reported as written (``=SUM(B2:B9)``), with a warning, because a cached value that the
file happens to carry is not the value this server computed — presenting it as a value would be a
quiet lie about trust.
"""

from __future__ import annotations

import csv
import io
import zipfile

from Siddharth.app.domain.source import (
    MAX_CSV_ROWS,
    MAX_SHEET_COLUMNS,
    MAX_SHEET_ROWS,
    MAX_SHEETS,
)
from Siddharth.app.sources.base import Extraction, ExtractionError, Segment, cell_ref
from Siddharth.app.sources.text_ext import decode


class ExcelExtractor:
    name = "excel"
    version = "1"
    extensions = ("xlsx",)

    def extract(self, data: bytes, filename: str) -> Extraction:
        try:
            import openpyxl
        except ImportError:  # pragma: no cover
            raise ExtractionError(
                "unavailable", "Excel support is not installed on this server."
            ) from None

        self._check_package(data)

        try:
            workbook = openpyxl.load_workbook(
                io.BytesIO(data), data_only=False, read_only=False
            )
        except Exception as exc:
            raise ExtractionError(
                "malformed", f"This workbook could not be opened: {exc}"
            ) from None

        segments: list[Segment] = []
        warnings: list[str] = []
        sheets: list[dict] = []
        formulas = 0

        try:
            names = list(workbook.sheetnames)
        except Exception as exc:
            raise ExtractionError("malformed", f"Sheet names could not be read: {exc}") from None

        if not names:
            raise ExtractionError("corrupt", "This workbook has no sheets.")
        if len(names) > MAX_SHEETS:
            raise ExtractionError(
                "too_large", f"This workbook has {len(names)} sheets, beyond the {MAX_SHEETS} limit."
            )

        for name in names:
            sheet = workbook[name]
            try:
                state = sheet.sheet_state
            except Exception:
                state = "visible"
            rows = sheet.max_row or 0
            columns = sheet.max_column or 0

            if rows > MAX_SHEET_ROWS:
                raise ExtractionError(
                    "too_large",
                    f"Sheet '{name}' has {rows:,} rows, beyond the {MAX_SHEET_ROWS:,} row limit.",
                )
            if columns > MAX_SHEET_COLUMNS:
                raise ExtractionError(
                    "too_large",
                    f"Sheet '{name}' has {columns:,} columns, beyond the "
                    f"{MAX_SHEET_COLUMNS:,} column limit.",
                )
            if state != "visible":
                warnings.append(
                    f"Hidden sheet '{name}' was included; its cells are marked hidden."
                )

            filled = 0
            for row_index, row in enumerate(
                sheet.iter_rows(min_row=1, max_row=rows or 1, max_col=columns or 1), start=1
            ):
                for column_index, cell in enumerate(row, start=1):
                    value = cell.value
                    if value is None:
                        continue
                    if isinstance(value, str):
                        text = value.strip()
                        if not text:
                            continue
                        if text.startswith("="):
                            formulas += 1
                    else:
                        text = str(value)
                        if not text.strip():
                            continue
                    filled += 1
                    locator = {
                        "sheet": name,
                        "row": row_index,
                        "column": column_index,
                        "cell": cell_ref(row_index, column_index),
                    }
                    if state != "visible":
                        locator["hidden"] = True
                    segments.append(Segment(kind="row", text=text, locator=locator))
            sheets.append(
                {
                    "name": name,
                    "state": state,
                    "rows": rows,
                    "columns": columns,
                    "filled_cells": filled,
                }
            )
            if not filled:
                warnings.append(f"Sheet '{name}' is empty.")

        if formulas:
            warnings.append(
                f"{formulas} formula cell(s) are shown as written (for example =SUM(B2:B9)). "
                "Cached results are not evaluated in this phase."
            )
        if not segments:
            warnings.append("This workbook contains no cell values.")

        meta = {
            "sheets": sheets,
            "sheet_count": len(sheets),
            "formula_cells": formulas,
        }
        return Extraction(segments=segments, warnings=warnings, meta=meta)

    def _check_package(self, data: bytes) -> None:
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as package:
                names = set(package.namelist())
        except zipfile.BadZipFile:
            raise ExtractionError(
                "malformed", "This file is named .xlsx but is not a valid Excel package."
            ) from None
        if "[Content_Types].xml" not in names:
            raise ExtractionError(
                "malformed", "This XLSX is missing its content types."
            )
        if "xl/workbook.xml" not in names:
            raise ExtractionError(
                "unsupported", "This package is not an Excel workbook (no xl/workbook.xml)."
            )
        if len(names) > 5000:
            raise ExtractionError(
                "too_large", "This workbook contains an implausible number of package parts."
            )


class CsvExtractor:
    name = "csv"
    version = "1"
    extensions = ("csv",)

    def extract(self, data: bytes, filename: str) -> Extraction:
        text, warnings = decode(data)
        dialect = self._sniff(text)
        sheet = (filename.rsplit("/", 1)[-1].rsplit("\\", 1)[-1] or "csv").rsplit(".", 1)[0]

        segments: list[Segment] = []
        rows = 0
        empty_rows = 0
        widest = 0
        try:
            reader = csv.reader(io.StringIO(text), dialect)
            for row_index, row in enumerate(reader, start=1):
                if row_index > MAX_CSV_ROWS:
                    raise ExtractionError(
                        "too_large",
                        f"This CSV has more than {MAX_CSV_ROWS:,} rows.",
                    )
                rows = row_index
                if not any((cell or "").strip() for cell in row):
                    empty_rows += 1
                    continue
                widest = max(widest, len(row))
                if len(row) > MAX_SHEET_COLUMNS:
                    raise ExtractionError(
                        "too_large",
                        f"Row {row_index} has {len(row)} columns, beyond the "
                        f"{MAX_SHEET_COLUMNS} column limit.",
                    )
                for column_index, value in enumerate(row, start=1):
                    cell = (value or "").strip()
                    if not cell:
                        continue
                    segments.append(
                        Segment(
                            kind="row",
                            text=cell,
                            locator={
                                "sheet": sheet,
                                "row": row_index,
                                "column": column_index,
                                "cell": cell_ref(row_index, column_index),
                            },
                        )
                    )
        except csv.Error as exc:
            raise ExtractionError("malformed", f"This CSV is malformed: {exc}") from None

        if empty_rows:
            warnings.append(f"{empty_rows} empty row(s) were skipped.")
        if not segments:
            warnings.append("This CSV contains no values.")

        meta = {
            "sheets": [
                {"name": sheet, "state": "visible", "rows": rows, "columns": widest,
                 "filled_cells": len(segments)}
            ],
            "sheet_count": 1,
            "delimiter": getattr(dialect, "delimiter", ","),
            "formula_cells": 0,
        }
        return Extraction(segments=segments, warnings=warnings, meta=meta)

    def _sniff(self, text: str):
        sample = text[:8192]
        try:
            return csv.Sniffer().sniff(sample, delimiters=",;\t|")
        except csv.Error:
            return csv.excel
