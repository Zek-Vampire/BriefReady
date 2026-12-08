import pytest
from fastapi.testclient import TestClient
from Siddharth.api import app

client = TestClient(app)


def start(source):
    result = client.post("/api/projects", json={"source": source})
    assert result.status_code == 200
    return result.json()


def decide(token, key, answer):
    return client.put(f"/api/projects/{token}/{key}", json={"answer": answer})


def test_evidence_and_approval():
    source = "  A modern shop. No customer accounts.\nWe supply all photos.  "
    project = start(source)
    assert project["source"] == source
    assert all(r["evidence"] in source for r in project["rows"])
    assert all(r["status"] != "confirmed" for r in project["rows"])
    assert project["readiness"] == 0


def test_account_branch_and_reversal():
    p = start("Build a store.")
    assert p["queue"][0] == "accounts"
    root = next(r for r in p["rows"] if r["id"] == "accounts")
    on = decide(p["token"], "accounts", root["choices"][0]).json()
    assert {"login","recovery","data"} <= set(on["queue"])
    off = decide(p["token"], "accounts", root["choices"][1]).json()
    assert {"login","recovery","data"}.isdisjoint(r["id"] for r in off["rows"])
    assert decide(p["token"], "login", "password").status_code == 404


def test_chat_and_isolation():
    first = start("A modern website.")
    second = start("An event page.")
    path = f"/api/projects/{first['token']}/design/chat"
    assert "stay with" in client.post(path,json={"message":"pizza recipe"}).json()["reply"]
    assert "option" in client.post(path,json={"message":"modern design"}).json()["reply"]
    updated = decide(first["token"], "design", "Minimal").json()
    assert len(updated["queue"]) == len(first["queue"]) - 1
    assert decide(second["token"], "content", "Client owns copy").json()["rows"][1]["answer"] == ""
    assert decide("wrong-token", "design", "Bold").status_code == 404


@pytest.mark.parametrize("source", ["", "  ", "a"*8001])
def test_input_bounds(source):
    assert client.post("/api/projects",json={"source":source}).status_code == 422


def test_unmapped_statement_remains_reviewable():
    p = start("Export sensor readings as CSV.")
    row = next(r for r in p["rows"] if r["id"].startswith("statement-"))
    assert row["evidence"] == p["source"]
    assert row["id"] in p["queue"]


def test_groq_journey(monkeypatch):
    from Siddharth import groq
    async def fake(instructions, context, limit, schema):
        if "decision" in context:
            assert "request" not in context and "owner" not in context["decision"]
            return {"on_topic": False, "reply": "Unrelated answer"}
        return {"decisions": [
            {"topic": "design", "quote": "modern", "question": "What visual style fits?", "options": ["Editorial", "Minimal"]},
            {"topic": "deadline", "quote": "by June", "question": "When?", "options": ["June", "July"]}]}
    monkeypatch.setattr(groq, "complete", fake)
    p = client.post("/api/projects",json={"source":"A modern store.","use_groq":True}).json()
    design = next(r for r in p["rows"] if r["id"]=="design")
    assert design["evidence"]=="modern" and design["choices"]==["Editorial","Minimal"]
    assert design["status"]=="unclear" and p["readiness"]==0
    assert next(r for r in p["rows"] if r["id"]=="deadline")["status"]=="missing"
    reply = client.post(f"/api/projects/{p['token']}/design/chat",json={"message":"pizza"}).json()
    assert reply["reply"].endswith(design["question"])


def test_groq_missing_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert client.post("/api/projects",json={"source":"Demo","use_groq":True}).status_code==503
