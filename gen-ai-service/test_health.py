"""
Smoke tests for gen-ai-service.
Run: pytest test_health.py -v
"""
import pytest
import os

os.environ.setdefault("DATABASE_URL", "")
os.environ.setdefault("GEMINI_API_KEY", "")

from app import app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("INTERNAL_SERVICE_KEY", raising=False)
    from fastapi.testclient import TestClient
    return TestClient(app)


def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "gen-ai-service"
    assert "gemini_model" in data
    assert isinstance(data.get("gemini_key_configured"), bool)


def test_chat_fallback(client):
    """Chat should return fallback response when LLM is not configured."""
    response = client.post("/chat", json={"message": "What is RSI?"})
    assert response.status_code == 200
    data = response.json()
    assert "reply" in data
    assert len(data["reply"]) > 10


def test_suggest_answer_fallback(client):
    response = client.post(
        "/suggest-answer",
        json={
            "questionTitle": "What is RSI?",
            "questionBody": "I see RSI on the charts, what does it mean?",
            "tags": ["Technical Analysis"],
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert "suggestion" in data


@pytest.mark.parametrize("sent,status", [(None, 401), ("wrong", 401), ("s3cret", 200)])
def test_post_requires_internal_key(client, monkeypatch, sent, status):
    monkeypatch.setenv("INTERNAL_SERVICE_KEY", "s3cret")
    headers = {} if sent is None else {"X-Internal-Key": sent}
    response = client.post("/chat", json={"message": "What is RSI?"}, headers=headers)
    assert response.status_code == status
    if status == 401:
        assert response.json() == {"error": "Unauthorized"}
    assert client.get("/health").status_code == 200


def test_post_open_when_key_unset(client):
    assert client.post("/chat", json={"message": "What is RSI?"}).status_code == 200
