"""/api/v1 error envelopes.

The legacy surface returns ``{"detail": "..."}`` and must keep doing so. v1 returns a
machine-readable ``{code, message, field?}`` envelope and also carries ``detail`` for one
release, so existing clients that only read ``detail`` keep working.
"""

from __future__ import annotations

from fastapi.responses import JSONResponse


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, field: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.field = field

    def payload(self) -> dict:
        body = {"code": self.code, "message": self.message, "detail": self.message}
        if self.field:
            body["field"] = self.field
        return body


async def handler(request, exc: ApiError) -> JSONResponse:
    return JSONResponse(exc.payload(), status_code=exc.status)
