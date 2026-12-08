"""Server-side renderers for reviewed project artifacts."""

import re
from io import BytesIO
from xml.sax.saxutils import escape

STOP_WORDS = {
    "a", "an", "the", "and", "or", "for", "to", "of", "in", "on", "with", "must",
    "can", "may", "should", "will", "is", "are", "be", "all", "each", "their",
}
ACTION_METHODS = {
    "create": "post", "add": "post", "register": "post", "place": "post",
    "submit": "post", "cancel": "post", "send": "post", "upload": "post",
    "delete": "delete", "remove": "delete", "archive": "delete",
    "update": "patch", "edit": "patch", "change": "patch", "confirm": "patch",
    "view": "get", "see": "get", "list": "get", "read": "get", "retrieve": "get",
    "search": "get", "report": "get", "track": "get",
}


def _words(text):
    return [word for word in re.findall(r"[a-z0-9]+", (text or "").lower()) if word not in STOP_WORDS]


def _plural(word):
    if word.endswith("y") and len(word) > 1 and word[-2] not in "aeiou":
        return word[:-1] + "ies"
    if word.endswith(("s", "x", "z", "ch", "sh")):
        return word + "es"
    return word + "s"


def _resource(row):
    words = _words(row.get("title")) or ["resource"]
    words[-1] = _plural(words[-1])
    return "-".join(words[:3])


def _action(row):
    for word in _words((row.get("answer") or "") + " " + (row.get("title") or "")):
        if word in ACTION_METHODS:
            return ACTION_METHODS[word]
    return "get"


def _schema(name, proposed=False):
    return {
        "type": "object",
        "description": f"Proposed {name} representation. Fields require design review.",
        "properties": {},
        "additionalProperties": True,
        **({"x-proposed-fields": True} if proposed else {}),
    }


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

    paths: dict = {}
    schemas: dict = {}
    for row in rows:
        if row["lifecycle"] != "Confirmed":
            continue
        resource = _resource(row)
        method = _action(row)
        collection = "/" + resource
        item = "/" + resource + "/{id}"
        schema_name = "".join(part.title() for part in resource.split("-"))
        schemas.setdefault(schema_name, _schema(schema_name, proposed=True))
        reference = {"$ref": "#/components/schemas/" + schema_name}

        operation = {
            "operationId": method + schema_name + "From" + row["id"].replace("-", "").title(),
            "summary": (row.get("title") or resource)[:120],
            "description": (row.get("answer") or "")[:1000],
            "x-requirement-id": row["id"],
            "security": [{"sessionCookie": []}],
            "responses": {
                "400": {"description": "Invalid input"},
                "403": {"description": "Access denied"},
                "422": {"description": "Domain rule rejected the request"},
            },
        }
        if method == "get":
            operation["responses"]["200"] = {
                "description": "Current representation",
                "content": {"application/json": {"schema": reference}},
            }
        elif method == "delete":
            operation["responses"]["204"] = {"description": "Removed or archived"}
            paths.setdefault(item, {})[method] = operation
            continue
        else:
            operation["requestBody"] = {
                "required": True,
                "content": {"application/json": {"schema": reference}},
            }
            operation["responses"]["201"] = {
                "description": "Created",
                "content": {"application/json": {"schema": reference}},
            }
        paths.setdefault(collection, {})[method] = operation

        # Every mutable resource also exposes one read-by-id contract.
        read = {
            "operationId": "read" + schema_name + "ById",
            "summary": "Read one " + resource,
            "x-requirement-id": row["id"],
            "security": [{"sessionCookie": []}],
            "parameters": [
                {"name": "id", "in": "path", "required": True, "schema": {"type": "string"}}
            ],
            "responses": {
                "200": {
                    "description": "Current representation",
                    "content": {"application/json": {"schema": reference}},
                },
                "403": {"description": "Access denied"},
                "404": {"description": "Not found or not visible to this member"},
            },
        }
        existing = paths.setdefault(item, {})
        if "get" not in existing:
            existing["get"] = read
        elif existing["get"].get("x-requirement-id") != row["id"]:
            existing["get"].setdefault("x-requirement-ids", []).append(row["id"])

    contract = {
        "openapi": "3.1.0",
        "info": {
            "title": title,
            "version": "0.1.0",
            "description": (
                "Proposed resource contracts derived from confirmed requirement verbs and "
                "objects. Paths, identity fields and schemas require design review; no "
                "business field is asserted without a requirement."
            ),
        },
        "paths": paths,
        "components": {
            "schemas": schemas,
            "securitySchemes": {
                "sessionCookie": {
                    "type": "apiKey",
                    "in": "cookie",
                    "name": "br_session",
                }
            },
        },
    }
    validate(contract)
    return contract
