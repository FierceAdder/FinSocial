"""
Smoke tests for ml-service.
Run: pytest test_health.py -v

/predict reads stored history only; here the loader is replaced by synthetic bars.
"""
import os

import pytest

# Prevent actual model loading in tests
os.environ.setdefault("DATABASE_URL", "")

import app as service  # noqa: E402 (after env)
from app import app  # noqa: E402
from train_model import make_synthetic_data  # noqa: E402


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("INTERNAL_SERVICE_KEY", raising=False)
    app.config["TESTING"] = True
    with app.test_client() as c:
        yield c


def test_health_endpoint(client):
    response = client.get("/health")
    assert response.status_code == 200
    data = response.get_json()
    assert data["status"] == "ok"
    assert data["service"] == "ml-service"


def _stored(monkeypatch, days):
    bars = make_synthetic_data(days=days)
    monkeypatch.setattr(service, "db_engine", object())
    monkeypatch.setattr(
        service,
        "load_history",
        lambda engine, ticker=None, since=None, until=None: bars[bars["ticker"] == ticker] if ticker else bars,
    )


def test_predict_returns_the_contract(client, monkeypatch):
    _stored(monkeypatch, days=300)
    data = client.post("/predict", json={"ticker": "SYNTH0.NS"}).get_json()
    assert data["as_of"] == "2021-02-23"
    direction = data["direction"]
    assert direction["call"] in ("UP", "FLAT", "DOWN")
    assert abs(direction["up"] + direction["flat"] + direction["down"] - 1) < 0.001
    assert (data["buy_prob"], data["hold_prob"], data["sell_prob"]) == (
        direction["up"], direction["flat"], direction["down"])
    assert data["swing"]["expected_pct"] > 0 and data["swing"]["usual_pct"] > 0
    assert data["swing"]["level"] in ("calm", "usual", "wild")
    assert data["model_version"] == service.model["model_version"]
    assert data["verdict"] in ("BUY", "HOLD", "SELL") and data["model_used"] is True
    assert data["confidence"] == round(100 * max(direction["up"], direction["flat"], direction["down"]))
    assert {"rsi", "macd"} <= data["technicals"].keys() and data["reasoning"]


@pytest.mark.parametrize("days,status", [(59, 422), (60, 200)])
def test_predict_needs_sixty_bars(client, monkeypatch, days, status):
    _stored(monkeypatch, days=days)
    response = client.post("/predict", json={"ticker": "SYNTH0.NS"})
    assert response.status_code == status, response.get_json()


@pytest.mark.parametrize("missing", ["model", "db_engine"])
def test_predict_errors_instead_of_guessing(client, monkeypatch, missing):
    _stored(monkeypatch, days=300)
    monkeypatch.setattr(service, missing, None)
    response = client.post("/predict", json={"ticker": "SYNTH0.NS"})
    assert response.status_code == 503
    assert set(response.get_json()) == {"error", "ticker"}


def test_sentiment_batch_endpoint(client):
    response = client.post(
        "/sentiment-batch",
        json={"texts": ["Markets surged today on strong earnings."]},
        content_type="application/json",
    )
    assert response.status_code == 200
    data = response.get_json()
    assert "results" in data
    assert len(data["results"]) == 1
    assert data["results"][0]["label"] in ["bullish", "bearish", "neutral"]


@pytest.mark.parametrize("sent,status", [(None, 401), ("wrong", 401), ("s3cret", 200)])
def test_post_requires_internal_key(client, monkeypatch, sent, status):
    monkeypatch.setenv("INTERNAL_SERVICE_KEY", "s3cret")
    headers = {} if sent is None else {"X-Internal-Key": sent}
    response = client.post("/sentiment-batch", json={"texts": []}, headers=headers)
    assert response.status_code == status
    if status == 401:
        assert response.get_json() == {"error": "Unauthorized"}
    assert client.get("/health").status_code == 200


def test_post_open_when_key_unset(client):
    assert client.post("/sentiment-batch", json={"texts": []}).status_code == 200
