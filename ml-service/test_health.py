"""
Smoke tests for ml-service.
Run: pytest test_health.py -v

/predict reads stored history only; here the loader is replaced by synthetic bars.
"""
import json
import os
from datetime import timedelta

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import create_engine, text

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


def test_wording_matches_the_evaluation():
    """The app says "6 times in 10" and "no better than a coin toss": retraining must not leave them false."""
    with open(os.path.join(os.path.dirname(service.__file__), "models", "metrics.json")) as f:
        overall = json.load(f)["overall"]
    assert round(overall["swing"]["share_of_moves_within_expected_pct"] * 10) == 6
    assert abs(overall["direction"]["logistic"]["auc_up_vs_down"] - 0.5) < 0.05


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
    assert abs(direction["up"] + direction["flat"] + direction["down"] - 1) < 0.001
    assert data["swing"]["expected_pct"] > 0 and data["swing"]["usual_pct"] > 0
    assert data["swing"]["level"] in ("calm", "usual", "wild")
    assert data["model_version"] == service.model["model_version"]
    assert {"rsi", "macd"} <= data["technicals"].keys() and data["reasoning"]
    assert not {"verdict", "confidence", "buy_prob", "hold_prob", "sell_prob", "model_used"} & data.keys()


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


def _optimize(client, monkeypatch, prices):
    pytest.importorskip("pypfopt")  # not in requirements-ci.txt
    monkeypatch.setattr(service, "db_engine", object())
    monkeypatch.setattr(service, "model", None)
    monkeypatch.setattr(service, "load_close_panel", lambda tickers, lookback_days=730: prices)
    holdings = [{"ticker": t, "currentAlloc": 33} for t in prices.columns]
    response = client.post("/optimize", json={"holdings": holdings})
    return response.status_code, response.get_json()


def _prices():
    bars = make_synthetic_data(days=300, tickers=3)
    bars["date"] += pd.Timestamp(market_date()) - bars["date"].max()
    return bars.pivot(index="date", columns="ticker", values="close")


def test_optimize_refuses_a_holding_whose_prices_stopped(client, monkeypatch):
    prices = _prices()
    stopped = prices.index <= prices.index.max() - pd.Timedelta(days=service.MAX_STALE_DAYS + 1)
    prices.loc[~stopped, "SYNTH2.NS"] = np.nan
    status, data = _optimize(client, monkeypatch, prices)
    assert status == 422 and data["error"].startswith("Our prices for SYNTH2 stop on "), data


def test_optimize_merges_a_repeated_holding(client, monkeypatch):
    pytest.importorskip("pypfopt")
    monkeypatch.setattr(service, "db_engine", object())
    prices = _prices()
    monkeypatch.setattr(service, "load_close_panel", lambda tickers, lookback_days=730: prices[tickers])
    holdings = [{"ticker": t, "currentAlloc": 25} for t in [*prices.columns, "SYNTH0.NS"]]
    response = client.post("/optimize", json={"holdings": holdings})
    assert response.status_code == 200, response.get_json()
    rows = response.get_json()["optimizedPortfolio"]
    assert [(r["ticker"], r["currentAlloc"]) for r in rows] == [
        ("SYNTH0.NS", 50), ("SYNTH1.NS", 25), ("SYNTH2.NS", 25)]


def test_optimize_uses_no_model(client, monkeypatch):
    status, data = _optimize(client, monkeypatch, _prices())
    assert status == 200
    assert data["mode"] == "max_sharpe" and "modelLoaded" not in data
    assert set(data["optimizedPortfolio"][0]) == {"ticker", "action", "currentAlloc", "targetAlloc", "reason"}
    assert data["optimization"]["historyDays"] == 300


def test_optimize_refuses_a_short_holding(client, monkeypatch):
    prices = _prices()
    prices.iloc[:-5, 2] = np.nan
    status, data = _optimize(client, monkeypatch, prices)
    assert status == 422 and data["optimizedPortfolio"] == []
    assert data["error"] == "We need 60 days of past prices for SYNTH2, and have 5."


@pytest.mark.parametrize("missing,used", [
    (slice(0, 200), 100),  # listed later: only the shared period
    (slice(150, 151), 300),  # a one-day gap is filled
    (slice(150, 160), 295),  # only MAX_FILL_DAYS of a longer gap are
])
def test_optimize_uses_only_shared_days(client, monkeypatch, missing, used):
    prices = _prices()
    prices.iloc[missing, 2] = np.nan
    status, data = _optimize(client, monkeypatch, prices)
    assert status == 200, data
    assert data["optimization"]["historyDays"] == used
    assert f"from {used} trading days" in data["optimizedPortfolio"][0]["reason"]


@pytest.mark.parametrize("raised", [RuntimeError, ValueError, ModuleNotFoundError])
def test_optimize_keeps_exception_text_out_of_the_reply(client, monkeypatch, caplog, raised):
    def boom(tickers, lookback_days=730):
        raise raised("secret detail")

    monkeypatch.setattr(service, "db_engine", object())
    monkeypatch.setattr(service, "load_close_panel", boom)
    response = client.post("/optimize", json={"holdings": [{"ticker": "A.NS"}, {"ticker": "B.NS"}]})
    assert response.status_code == 500
    assert response.get_json()["error"] == service.OPTIMIZE_FAILED
    assert "secret detail" in caplog.text


def test_optimize_refuses_too_little_overlap(client, monkeypatch):
    prices = _prices()
    prices.iloc[:150, 0] = np.nan
    prices.iloc[120:-10, 1] = np.nan
    status, data = _optimize(client, monkeypatch, prices)
    assert status == 422 and "only 10 of the same days" in data["error"]


@pytest.mark.filterwarnings("ignore:The default date adapter:DeprecationWarning")  # sqlite only
def test_close_panel_has_one_row_per_day_and_keeps_gaps(monkeypatch):
    engine = create_engine("sqlite://")
    day = market_date() - timedelta(days=3)
    with engine.begin() as conn:
        conn.execute(text('CREATE TABLE "Stock" (id TEXT, ticker TEXT)'))
        conn.execute(text('CREATE TABLE "StockHistory" ("stockId" TEXT, date TEXT, close REAL)'))
        conn.execute(text("""INSERT INTO "Stock" VALUES ('a', 'A'), ('b', 'B')"""))
        for stock, when in [("a", f"{day} 00:00:00"), ("b", f"{day} 12:00:00"),
                            ("a", f"{day + timedelta(days=1)} 12:00:00")]:
            conn.execute(text('INSERT INTO "StockHistory" VALUES (:s, :d, 1.0)'), {"s": stock, "d": when})
    monkeypatch.setattr(service, "db_engine", engine)
    wide = service.load_close_panel(["A", "B"])
    assert len(wide) == 2 and int(wide["B"].isna().sum()) == 1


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
