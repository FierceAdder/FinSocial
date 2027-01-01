import os
import hmac
import json
import logging
from datetime import timedelta

from dotenv import load_dotenv

load_dotenv()

import numpy as np
import pandas as pd
from flask import Flask, request, jsonify
from sqlalchemy import create_engine, text

from ml_features import (
    CLASS_NAMES,
    FEATURE_COLUMNS,
    MIN_BARS,
    SWING_COLUMNS,
    direction_probabilities,
    load_history,
    market_date,
    market_volatility,
    normalize_database_url,
    predicted_log_volatility,
    prepare_ohlcv_history,
    stock_features,
    swing_level,
    swing_pct,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = Flask(__name__)

if not os.environ.get("INTERNAL_SERVICE_KEY", "").strip():
    logger.warning("INTERNAL_SERVICE_KEY is not set: POST requests are not authenticated")


@app.before_request
def require_internal_key():
    key = os.environ.get("INTERNAL_SERVICE_KEY", "").strip()
    if request.method == "POST" and key:
        sent = request.headers.get("X-Internal-Key", "")
        if not hmac.compare_digest(sent.encode(), key.encode()):
            return jsonify({"error": "Unauthorized"}), 401

# ── Model loading ──────────────────────────────────────────────────────────────
MODEL_PATH = os.path.join(os.path.dirname(__file__), "models", "model.json")
model = None
try:
    with open(MODEL_PATH) as f:
        model = json.load(f)
    logger.info("Model %s loaded", model["model_version"])
except Exception as e:
    logger.warning("No model (%s): /predict and /optimize will return errors", e)

# ── FinBERT loading (lazy) ─────────────────────────────────────────────────────
finbert_pipeline = None
_finbert_load_attempted = False

def get_finbert():
    global finbert_pipeline, _finbert_load_attempted
    if os.environ.get("DISABLE_FINBERT", "").lower() in ("1", "true", "yes"):
        return None
    if finbert_pipeline is not None:
        return finbert_pipeline
    if _finbert_load_attempted:
        return None
    _finbert_load_attempted = True
    try:
        from transformers import pipeline as hf_pipeline
        finbert_pipeline = hf_pipeline(
            "text-classification",
            model="ProsusAI/finbert",
            top_k=1,
        )
        logger.info("FinBERT loaded successfully")
    except Exception as e:
        logger.warning("FinBERT not available: %s — using mock sentiment", e)
    return finbert_pipeline

# ── Database ───────────────────────────────────────────────────────────────────
DATABASE_URL = normalize_database_url(os.environ.get("DATABASE_URL", ""))
db_engine = None
if DATABASE_URL:
    try:
        db_engine = create_engine(DATABASE_URL, pool_pre_ping=True)
        with db_engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        logger.info("Database connected (using StockHistory for /predict)")
    except Exception as e:
        logger.warning("DB connection failed: %s", e)
        db_engine = None
else:
    logger.warning(
        "DATABASE_URL not set: put it in ml-service/.env or export it; /predict needs stored history"
    )


def load_close_panel(tickers: list, lookback_days: int = 730) -> pd.DataFrame:
    """Wide DataFrame of closing prices (columns = tickers), from Postgres only."""
    if not db_engine or not tickers:
        return pd.DataFrame()
    safe = [str(t) for t in tickers if t and isinstance(t, str)]
    if len(safe) < 1:
        return pd.DataFrame()
    until = market_date() + timedelta(days=1)
    since = until - timedelta(days=lookback_days)
    placeholders = ", ".join(":" + f"t{i}" for i in range(len(safe)))
    params = {f"t{i}": safe[i] for i in range(len(safe))}
    params["since"] = since
    params["until"] = until
    query = text(f"""
        SELECT s.ticker AS ticker, sh.date AS d, sh.close AS close
        FROM "StockHistory" sh
        JOIN "Stock" s ON s.id = sh."stockId"
        WHERE s.ticker IN ({placeholders}) AND sh.date >= :since AND sh.date < :until
        ORDER BY sh.date ASC
    """)
    try:
        with db_engine.connect() as conn:
            rows = conn.execute(query, params).fetchall()
    except Exception as e:
        logger.warning("load_close_panel query failed: %s", e)
        return pd.DataFrame()
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows, columns=["ticker", "d", "close"])
    # one row per calendar day: imports store different times of day for the same date
    df["d"] = pd.to_datetime(df["d"]).dt.normalize()
    return df.pivot_table(index="d", columns="ticker", values="close", aggfunc="last").sort_index()


# ── Endpoints ──────────────────────────────────────────────────────────────────

@app.route("/health", methods=["GET"])
def health():
    return jsonify({
        "status": "ok",
        "service": "ml-service",
        "model_loaded": model is not None,
        "model_version": model["model_version"] if model else None,
        "feature_columns": FEATURE_COLUMNS,
        "model_file_exists": os.path.exists(MODEL_PATH),
        "database_connected": db_engine is not None,
        "finbert_disabled": os.environ.get("DISABLE_FINBERT", "").lower() in ("1", "true", "yes"),
        "finbert_loaded": finbert_pipeline is not None,
        "hint": (
            "POST /predict needs the model and stored StockHistory. "
            "If model_loaded is false, run train_model.py and redeploy ml-service."
        ),
    })


# /predict refuses history that would give a confident answer about the wrong period.
# Over 2016-2026 on 24 stocks, 60 bars never spanned more than 95 days and bars were never
# more than 5 days apart, so both limits leave room for long holidays.
MAX_SPAN_DAYS = 120  # calendar days covered by the last 60 bars
MAX_STALE_DAYS = 10  # calendar days from the last bar to the market date
MIN_PRICE_CHANGES = 10  # days the close changed among the last 20 bars (lowest seen: 16)


def history_problem(bars: pd.DataFrame) -> str | None:
    """Why these cleaned bars (at least 60, indexed by date) cannot be used, or None."""
    last = bars.index[-1].date()
    if (market_date() - last).days > MAX_STALE_DAYS:
        return f"prices stop on {last}, more than {MAX_STALE_DAYS} days behind the market date"
    if (last - bars.index[-MIN_BARS].date()).days > MAX_SPAN_DAYS:
        return f"the last {MIN_BARS} trading days have large gaps (over {MAX_SPAN_DAYS} calendar days)"
    if (bars["close"].tail(20).diff().iloc[1:] != 0).sum() < MIN_PRICE_CHANGES:
        return "the price has barely moved in the last 20 trading days"
    return None


class Unavailable(RuntimeError):
    """The model or the database is missing."""


def compute_signal(ticker: str) -> dict:
    """Prediction from stored history. Never guesses."""
    if model is None:
        raise Unavailable("No model is loaded")
    if db_engine is None:
        raise Unavailable("No database: stored price history is not available")

    history = load_history(db_engine, ticker=ticker)
    bars = prepare_ohlcv_history(history)
    if len(bars) < MIN_BARS:
        raise ValueError(f"Not enough price history for {ticker}: {len(bars)} usable days, need {MIN_BARS}")
    problem = history_problem(bars)
    if problem:
        raise ValueError(f"No prediction for {ticker}: {problem}")

    days = stock_features(history)
    latest = days.iloc[-1].copy()
    as_of = latest["date"].date()
    recent = load_history(db_engine, since=as_of - timedelta(days=90), until=as_of)
    latest["mv"] = market_volatility(recent).get(latest["date"], np.nan)
    if latest[FEATURE_COLUMNS + SWING_COLUMNS].isna().any():
        raise ValueError(f"Price history for {ticker} is incomplete on {as_of}")

    probs = direction_probabilities(model, [latest[FEATURE_COLUMNS]])[0]
    down, flat, up = (round(float(p), 4) for p in probs)
    pick = int(np.argmax(probs))
    call = CLASS_NAMES[pick]

    expected = float(swing_pct(predicted_log_volatility(model, [latest[SWING_COLUMNS]])[0]))
    usual = float(swing_pct(days["fv"].mean()))  # same measure over this stock's own past
    level = swing_level(model, expected, usual)

    return {
        "ticker": ticker,
        "as_of": as_of.isoformat(),
        "direction": {"call": call, "up": up, "flat": flat, "down": down},
        "swing": {"expected_pct": round(expected, 2), "usual_pct": round(usual, 2), "level": level},
        "model_version": model["model_version"],
        "reasoning": (
            # "6 times in 10" is share_of_moves_within_expected_pct in models/metrics.json (tested).
            f"About 6 times in 10, the move over 5 trading days is under {expected:.1f}% (up or down); "
            f"{usual:.1f}% is usual for this stock ({level}). "
            f"Direction estimate: up {up:.0%}, flat {flat:.0%}, down {down:.0%}. "
            "Between up and down it is no better than a coin toss. "
            f"Based on prices up to {as_of.isoformat()}."
        ),
        "technicals": {
            "rsi": round(float(latest["rsi"]), 2),
            "macd": round(float(latest["macd"]), 4),
            "close": round(float(latest["close"]), 2),
        },
    }


# A holding may miss this many trading days in a row and keep its last price. Longer holes, and
# the time before it was listed, drop those dates for every holding. Prices are never back-filled.
MAX_FILL_DAYS = 5


def plain_ticker(ticker: str) -> str:
    return ticker.replace(".NS", "").replace(".BO", "")


class Refused(ValueError):
    """A reason the optimiser cannot run, written for the person asking."""


OPTIMIZE_FAILED = "We could not work out a mix right now."


def aligned_price_matrix(tickers: list, lookback_days: int = 730) -> pd.DataFrame:
    """Daily closes on the dates when every holding has a price."""
    wide = load_close_panel(tickers, lookback_days)
    if len(tickers) < 2:
        raise Refused("To compare a mix you need shares in at least 2 companies")
    for t in tickers:
        real = int(wide[t].count()) if t in wide.columns else 0
        if real < MIN_BARS:
            raise Refused(f"We need {MIN_BARS} days of past prices for {plain_ticker(t)}, and have {real}.")
        last = wide[t].last_valid_index().date()
        if (market_date() - last).days > MAX_STALE_DAYS:
            raise Refused(f"Our prices for {plain_ticker(t)} stop on {last}, too long ago to compare.")
    prices = wide[tickers].ffill(limit=MAX_FILL_DAYS).dropna()
    if len(prices) < MIN_BARS:
        raise Refused(
            f"Your shares have prices on only {len(prices)} of the same days, and we need {MIN_BARS}.")
    return prices


@app.route("/predict", methods=["POST"])
def predict():
    data = request.get_json(silent=True)
    ticker = data.get("ticker") if isinstance(data, dict) else None
    if not isinstance(ticker, str) or not ticker.strip():
        return jsonify({"error": "ticker must be a non-empty string"}), 400

    try:
        return jsonify(compute_signal(ticker))
    except ValueError as e:
        return jsonify({"error": str(e), "ticker": ticker}), 422
    except Unavailable as e:
        return jsonify({"error": str(e), "ticker": ticker}), 503
    except Exception as e:
        logger.error("Predict failed for %s: %s", ticker, e, exc_info=True)
        return jsonify({"error": "Prediction failed", "ticker": ticker}), 500


@app.route("/optimize", methods=["POST"])
def optimize():
    """
    Portfolio optimization from price history only (no prediction model):
    - Historical returns & Ledoit-Wolf covariance from Postgres OHLCV (~2y)
    - PyPortfolioOpt max-Sharpe (min-volatility fallback if numerically unstable)
    """
    data = request.json or {}
    holdings = data.get("holdings", [])

    if not holdings:
        return jsonify({"optimizedPortfolio": [], "mode": "no_holdings"})

    if not db_engine:
        logger.error("Optimize failed: ml-service has no DATABASE_URL, cannot load price history")
        return jsonify({"error": OPTIMIZE_FAILED, "optimizedPortfolio": []}), 503

    current_alloc = {}  # one entry per ticker: a repeated holding adds to its share
    for h in holdings:
        if h.get("ticker"):
            t = str(h["ticker"])
            current_alloc[t] = current_alloc.get(t, 0.0) + float(h.get("currentAlloc", 0))
    tickers = list(current_alloc)

    try:
        from pypfopt import EfficientFrontier, expected_returns
        from pypfopt.risk_models import CovarianceShrinkage

        prices = aligned_price_matrix(tickers, lookback_days=730)

        mu = expected_returns.mean_historical_return(prices, frequency=252)
        S = CovarianceShrinkage(prices, frequency=252).ledoit_wolf()

        risk_free = float(os.environ.get("RISK_FREE_RATE", "0.06"))
        ef = EfficientFrontier(mu, S, weight_bounds=(0.0, 1.0))
        try:
            ef.max_sharpe(risk_free_rate=risk_free)
            opt_method = "max_sharpe"
        except Exception as sharpe_err:
            logger.warning("max_sharpe failed (%s), using min_volatility", sharpe_err)
            ef = EfficientFrontier(mu, S, weight_bounds=(0.0, 1.0))
            ef.min_volatility()
            opt_method = "min_volatility"

        weights = dict(ef.clean_weights())
        perf = ef.portfolio_performance(verbose=False, risk_free_rate=risk_free)
        port_return, port_vol, sharpe = perf[0], perf[1], perf[2]

        optimized = []
        for t in tickers:
            wt = float(weights.get(t, 0.0))
            target = wt * 100.0
            cur = current_alloc.get(t, 0.0)
            diff = target - cur
            action = "BUY" if diff > 2 else ("SELL" if diff < -2 else "HOLD")
            short = plain_ticker(t)
            ann_ret = float(mu[t]) if t in mu.index else 0.0
            ann_vol = float(np.sqrt(S.loc[t, t])) if t in S.index else 0.0

            optimized.append({
                "ticker": t,
                "action": action,
                "currentAlloc": round(cur, 1),
                "targetAlloc": round(target, 1),
                "reason": (
                    f"{short}: {opt_method.replace('_', ' ')} target {target:.1f}% (now {cur:.1f}%). "
                    f"Hist ann. return {ann_ret * 100:.1f}%, vol {ann_vol * 100:.1f}% from {len(prices)} trading days."
                ),
            })

        return jsonify({
            "optimizedPortfolio": optimized,
            "mode": "max_sharpe",
            "optimization": {
                "method": opt_method,
                "historyDays": len(prices),
                "portfolioExpectedReturn": round(float(port_return), 4),
                "portfolioVolatility": round(float(port_vol), 4),
                "sharpeRatio": round(float(sharpe), 3),
                "riskFreeRate": risk_free,
            },
        })

    except Refused as e:
        logger.warning("Optimize refused: %s", e)
        return jsonify({"error": str(e), "optimizedPortfolio": []}), 422
    except Exception as e:
        logger.error("Optimize failed: %s", e, exc_info=True)
        return jsonify({"error": OPTIMIZE_FAILED, "optimizedPortfolio": []}), 500


@app.route("/sentiment-batch", methods=["POST"])
def sentiment_batch():
    data = request.json or {}
    texts = data.get("texts", [])

    if not texts:
        return jsonify({"results": []})

    results = []
    fb = get_finbert()
    if fb:
        try:
            predictions = fb(texts[:32], truncation=True, max_length=512)
            for pred in predictions:
                label = pred[0]["label"].lower()  # positive | negative | neutral
                score = pred[0]["score"]
                mapped = "bullish" if label == "positive" else ("bearish" if label == "negative" else "neutral")
                results.append({"label": mapped, "score": round(score, 4)})
            return jsonify({"results": results})
        except Exception as e:
            logger.warning("FinBERT inference failed: %s", e)

    # Mock fallback
    for text in texts:
        text_lower = text.lower()
        if any(w in text_lower for w in ["gain", "surge", "bull", "up", "profit", "rally"]):
            results.append({"label": "bullish", "score": 0.75})
        elif any(w in text_lower for w in ["fall", "drop", "bear", "down", "loss", "crash"]):
            results.append({"label": "bearish", "score": 0.72})
        else:
            results.append({"label": "neutral", "score": 0.60})

    return jsonify({"results": results})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5001, debug=False)
