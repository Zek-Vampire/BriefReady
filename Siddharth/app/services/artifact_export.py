"""Server-side renderers for reviewed project artifacts."""

from io import BytesIO
from xml.sax.saxutils import escape


def pdf(text):
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    output = BytesIO()
    styles = getSampleStyleSheet()
    paragraphs = []
    for line in text.splitlines():
        if not line.strip():
            paragraphs.append(Spacer(1, 6))
            continue
        style = (
            "Title"
            if line.startswith("# ")
            else "Heading2"
            if line.startswith("## ")
            else "BodyText"
        )
        paragraphs.append(
            Paragraph(
                escape(line.removeprefix("## ").removeprefix("# ")), styles[style]
            )
        )
    SimpleDocTemplate(output).build(paragraphs)
    return output.getvalue()


def api_contract(title, rows):
    from openapi_spec_validator import validate

    paths = {}
    for index, row in enumerate(rows, 1):
        # Propose one query per approved capability. The reviewer owns endpoint semantics.
        if row["lifecycle"] != "Confirmed":
            continue
        paths[f"/capabilities/{index}"] = {
            "get": {
                "operationId": f"readCapability{index}",
                "summary": row["title"][:120],
                "description": row["answer"],
                "x-requirement-id": row["id"],
                "responses": {
                    "200": {
                        "description": "Current representation",
                        "content": {
                            "application/json": {
                                "schema": {
                                    "type": "object",
                                    "additionalProperties": True,
                                }
                            }
                        },
                    },
                    "403": {"description": "Access denied"},
                },
            }
        }
    contract = {
        "openapi": "3.1.0",
        "info": {
            "title": title,
            "version": "0.1.0",
            "description": "Proposed read contracts for confirmed inputs. Paths and response fields require design review.",
        },
        "paths": paths,
    }
    validate(contract)
    return contract
