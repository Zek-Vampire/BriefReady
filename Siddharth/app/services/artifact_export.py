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
    nouns = [word for word in words if word not in ACTION_METHODS] or words
    noun = nouns[-1]
    noun = _plural(noun)
    prefix = [word for word in words[:-1] if word not in ACTION_METHODS][:2]
    parts = prefix + [noun]
    return "-".join(dict.fromkeys(parts))


def _security(row):
    text = ((row.get("answer") or "") + " " + (row.get("title") or "")).lower()
    if re.search(r"\bpublic\b|without (login|authentication)|no authentication", text):
        return [], None, "The requirement states a public endpoint."
    if re.search(r"api key|api-key", text):
        return [{"apiKeyAuth": []}], "apiKeyAuth", "A named API key is stated."
    if re.search(r"\boauth\b|openid", text):
        return None, "oauth", "OAuth is stated, but flow details are not configured."
    if re.search(r"token|bearer", text):
        return [{"bearerAuth": []}], "bearerAuth", "Token authentication is stated."
    if re.search(r"session|cookie|sign in|login", text):
        return [{"sessionCookie": []}], "sessionCookie", "Cookie session authentication is stated."
    return None, None, "The requirement does not state an authentication mechanism."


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


def _place(paths, path, method, operation, row):
    """Place one operation without silently overwriting an existing one.

    Requirements that map to the same HTTP method and path produce separate
    proposal entries flagged for review instead of a silent collision.
    """
    operations = paths.setdefault(path, {})
    requirement_id = row["id"]

    operation["x-requirement-ids"] = [requirement_id]

    if method not in operations:
        operations[method] = operation
        return

    existing = operations[method]

    requirement_ids = existing.setdefault(
        "x-requirement-ids",
        [existing["x-requirement-id"]]
        if existing.get("x-requirement-id")
        else [],
    )

    if requirement_id not in requirement_ids:
        requirement_ids.append(requirement_id)

    candidates = existing.setdefault(
        "x-additional-requirement-proposals",
        [],
    )

    if not any(
        candidate.get("requirement_id") == requirement_id
        for candidate in candidates
    ):
        candidates.append({
            "requirement_id": requirement_id,
            "summary": operation.get("summary", ""),
            "description": operation.get("description", ""),
            "security": operation.get("security"),
            "requestBody": operation.get("requestBody"),
            "responses": operation.get("responses"),
        })

    existing["x-review-required"] = True

    if existing.get("security") != operation.get("security"):
        existing["x-security-conflict"] = True


def security_scheme_definitions(used_schemes):
    """Build OpenAPI security schemes only for schemes that were actually used.

    OAuth is intentionally absent: it cannot be constructed into a valid
    OpenAPI security scheme without flow and endpoint configuration. An
    operation that needs OAuth is marked unresolved instead.
    """
    available = {
        "apiKeyAuth": {
            "type": "apiKey",
            "in": "header",
            "name": "X-API-Key",
            "description": (
                "Proposed header name; confirm during API design."
            ),
        },
        "bearerAuth": {
            "type": "http",
            "scheme": "bearer",
        },
        "sessionCookie": {
            "type": "apiKey",
            "in": "cookie",
            "name": "session",
            "description": (
                "Proposed cookie name; confirm during API design."
            ),
        },
    }

    return {
        name: available[name]
        for name in sorted(used_schemes)
        if name in available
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

    paths = {}
    schemas = {}
    used_schemes = set()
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

        security, scheme, security_note = _security(row)
        if scheme == "oauth":
            operation = {
                "operationId": method + schema_name + "From" + row["id"].replace("-", "").title(),
                "summary": (row.get("title") or resource)[:120],
                "description": (row.get("answer") or "")[:1000],
                "x-requirement-id": row["id"],
                "x-security-basis": security_note,
                "x-security-unresolved": True,
                "responses": {
                    "400": {"description": "Invalid input"},
                    "403": {"description": "Access denied"},
                    "422": {"description": "Domain rule rejected the request"},
                },
            }
        else:
            operation = {
                "operationId": method + schema_name + "From" + row["id"].replace("-", "").title(),
                "summary": (row.get("title") or resource)[:120],
                "description": (row.get("answer") or "")[:1000],
                "x-requirement-id": row["id"],
                "x-security-basis": security_note,
                "responses": {
                    "400": {"description": "Invalid input"},
                    "403": {"description": "Access denied"},
                    "422": {"description": "Domain rule rejected the request"},
                },
            }
        if security is not None:
            operation["security"] = security
        if scheme:
            used_schemes.add(scheme)
        path_parameter = {
            "name": "id",
            "in": "path",
            "required": True,
            "schema": {"type": "string"},
        }
        if method == "get":
            operation["responses"]["200"] = {
                "description": "Current representation",
                "content": {"application/json": {"schema": reference}},
            }
            _place(paths, collection, method, operation, row)
        elif method == "delete":
            operation["parameters"] = [path_parameter]
            operation["responses"]["204"] = {"description": "Removed or archived"}
            _place(paths, item, method, operation, row)
            continue
        elif method == "patch":
            operation["parameters"] = [path_parameter]
            operation["requestBody"] = {
                "required": True,
                "content": {"application/json": {"schema": reference}},
            }
            operation["responses"]["200"] = {
                "description": "Updated representation",
                "content": {"application/json": {"schema": reference}},
            }
            _place(paths, item, method, operation, row)
        else:
            operation["requestBody"] = {
                "required": True,
                "content": {"application/json": {"schema": reference}},
            }
            operation["responses"]["201"] = {
                "description": "Created",
                "content": {"application/json": {"schema": reference}},
            }
            _place(paths, collection, method, operation, row)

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
            "securitySchemes": security_scheme_definitions(used_schemes),
        },
    }
    validate(contract)
    return contract
