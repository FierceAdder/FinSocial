"""
Smoke tests for ml-service.
Run: pytest test_health.py -v

/predict reads stored history only; here the loader is replaced by synthetic bars.
"""
import os

import pandas as pd
import pytest

# Prevent actual model loading in tests
os.environ.setdefault("DATABASE_URL", "")

import app as service  # noqa: E402 (after env)
from app import app  # noqa: E402
from ml_features import (  # noqa: E402
    FEATURE_COLUMNS,
    SWING_COLUMNS,
    direction_probabilities,
    feature_table,
    market_date,
    predicted_log_volatility,
    swing_pct,
)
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


def _bars(days):
    """Synthetic bars whose last day is the market date."""
    bars = make_synthetic_data(days=days)
    bars["date"] += pd.Timestamp(market_date()) - bars["date"].max()
    return bars


def _stored(monkeypatch, days=300, bars=None):
    bars = _bars(days) if bars is None else bars
    monkeypatch.setattr(service, "db_engine", object())
    monkeypatch.setattr(
        service,
        "load_history",
        lambda engine, ticker=None, since=None, until=None: (
            bars if ticker is None else bars[bars["ticker"] == ticker]),
    )
    return bars


def test_predict_returns_the_contract(client, monkeypatch):
    _stored(monkeypatch, days=300)
    data = client.post("/predict", json={"ticker": "SYNTH0.NS"}).get_json()
    assert data["as_of"] == market_date().isoformat()
    direction = data["direction"]
    best = max(("up", "flat", "down"), key=direction.get)
    assert direction["call"] == best.upper()
    assert data["verdict"] == {"UP": "BUY", "FLAT": "HOLD", "DOWN": "SELL"}[direction["call"]]
    assert abs(direction["up"] + direction["flat"] + direction["down"] - 1) < 0.001
    assert (data["buy_prob"], data["hold_prob"], data["sell_prob"]) == (
        direction["up"], direction["flat"], direction["down"])
    assert data["swing"]["expected_pct"] > 0 and data["swing"]["usual_pct"] > 0
    assert data["swing"]["level"] in ("calm", "usual", "wild")
    assert data["model_version"] == service.model["model_version"]
    assert data["model_used"] is True
    assert data["confidence"] == round(100 * max(direction["up"], direction["flat"], direction["down"]))
    assert {"rsi", "macd"} <= data["technicals"].keys() and data["reasoning"]


@pytest.mark.parametrize("days,status", [(59, 422), (60, 200)])
def test_predict_needs_sixty_bars(client, monkeypatch, days, status):
    _stored(monkeypatch, days=days)
    response = client.post("/predict", json={"ticker": "SYNTH0.NS"})
    assert response.status_code == status, response.get_json()


def test_predict_matches_the_training_features(client, monkeypatch):
    bars = _stored(monkeypatch)
    data = client.post("/predict", json={"ticker": "SYNTH0.NS"}).get_json()
    table = feature_table(bars)
    row = table[table["ticker"] == "SYNTH0.NS"].iloc[-1]
    down, flat, up = direction_probabilities(service.model, [row[FEATURE_COLUMNS]])[0]
    assert data["direction"] == {
        "call": data["direction"]["call"], "up": round(up, 4), "flat": round(flat, 4), "down": round(down, 4)}
    expected = swing_pct(predicted_log_volatility(service.model, [row[SWING_COLUMNS]])[0])
    assert data["swing"]["expected_pct"] == round(float(expected), 2)


@pytest.mark.parametrize("body", [{"ticker": None}, {"ticker": ""}, {"ticker": "  "}, {"ticker": 5}, {}, []])
def test_predict_refuses_a_bad_ticker(client, monkeypatch, body):
    _stored(monkeypatch)
    response = client.post("/predict", json=body)
    assert response.status_code == 400
    assert response.get_json() == {"error": "ticker must be a non-empty string"}


def test_predict_unknown_ticker(client, monkeypatch):
    _stored(monkeypatch)
    response = client.post("/predict", json={"ticker": "NOPE.NS"})
    assert response.status_code == 422 and "0 usable days" in response.get_json()["error"]


def _refused(client, monkeypatch, bars, reason):
    _stored(monkeypatch, bars=bars)
    response = client.post("/predict", json={"ticker": "SYNTH0.NS"})
    assert response.status_code == 422 and reason in response.get_json()["error"], response.get_json()


def test_predict_refuses_gappy_history(client, monkeypatch):
    bars = _bars(300)
    last = bars["date"] == bars["date"].max()
    bars.loc[~last, "date"] -= pd.Timedelta(days=400)
    _refused(client, monkeypatch, bars, "large gaps")


def test_predict_refuses_stale_history(client, monkeypatch):
    bars = _bars(300)
    bars["date"] -= pd.Timedelta(days=service.MAX_STALE_DAYS + 1)
    _refused(client, monkeypatch, bars, "behind the market date")


def test_predict_refuses_a_price_that_does_not_move(client, monkeypatch):
    bars = _bars(300)
    recent = bars["date"] > bars["date"].max() - pd.Timedelta(days=40)
    bars.loc[recent, ["open", "high", "low", "close"]] = 100.0
    _refused(client, monkeypatch, bars, "barely moved")


def test_optimize_uses_no_model(client, monkeypatch):
    pytest.importorskip("pypfopt")  # not in requirements-ci.txt
    prices = make_synthetic_data(days=300).pivot(index="date", columns="ticker", values="close")
    monkeypatch.setattr(service, "db_engine", object())
    monkeypatch.setattr(service, "model", None)
    monkeypatch.setattr(service, "load_close_panel", lambda tickers, lookback_days=730: prices)
    holdings = [{"ticker": t, "currentAlloc": 50} for t in ("SYNTH0.NS", "SYNTH1.NS")]
    data = client.post("/optimize", json={"holdings": holdings}).get_json()
    assert data["mode"] == "max_sharpe" and "modelLoaded" not in data
    assert set(data["optimizedPortfolio"][0]) == {"ticker", "action", "currentAlloc", "targetAlloc", "reason"}
    assert data["optimization"]["historyDays"] == 300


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
