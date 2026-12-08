"""Server-side transport. Credentials come from the FastAPI process environment."""
import json
import os

import httpx


class ProviderError(Exception):
    pass


async def complete(instructions, context, limit, schema):
    key = os.getenv("GROQ_API_KEY", "").strip()
    if not key:
        raise ProviderError("Set GROQ_API_KEY on the server or use local analysis.")
    payload = {
        "model": os.getenv("GROQ_MODEL") or "openai/gpt-oss-20b",
        "messages": [{"role": "system", "content": instructions},
                     {"role": "user", "content": json.dumps(context, ensure_ascii=False)}],
        "response_format": {"type": "json_object"},
        "temperature": 0.2, "max_completion_tokens": limit,
    }
    if payload["model"].startswith("openai/gpt-oss-"):
        payload.update(reasoning_effort="low", include_reasoning=False)
        payload["response_format"] = {"type":"json_schema", "json_schema":{
            "name":"result", "strict":True, "schema":schema.model_json_schema()}}
        payload["max_completion_tokens"] += 900
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            endpoint = "https://api.groq.com/openai/v1/chat/completions"
            headers = {"Authorization": f"Bearer {key}"}
            response = await client.post(endpoint, headers=headers, json=payload)
            if response.status_code == 400 and response.json().get("error", {}).get("code") == "json_validate_failed":
                # Retry a failed constrained generation once. Callers validate both formats.
                payload["response_format"] = {"type": "json_object"}
                payload["messages"][0]["content"] += "\nFollow this JSON schema: " + json.dumps(schema.model_json_schema())
                response = await client.post(endpoint, headers=headers, json=payload)
            response.raise_for_status()
        return json.loads(response.json()["choices"][0]["message"]["content"])
    except httpx.HTTPStatusError as exc:
        try:
            code = exc.response.json()["error"].get("code")
        except (ValueError, KeyError, TypeError):
            code = None
        if code in ("json_validate_failed", "failed_generation"):
            raise ProviderError("Groq could not format the recommendations. Try again.") from None
        reason = {401: "Check the server’s Groq key.", 429: "Groq reached its usage limit. Try again later."}
        raise ProviderError(reason.get(exc.response.status_code, "Groq declined the request. Check the model and account settings.")) from None
    except (httpx.RequestError, ValueError, KeyError, IndexError, TypeError):
        raise ProviderError("Groq is unavailable or returned an unreadable reply. Please retry.") from None
