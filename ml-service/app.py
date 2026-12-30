import os
import hmac
import logging
from datetime import datetime, timedelta

from dotenv import load_dotenv

load_dotenv()

import joblib
import numpy as np
import pandas as pd
from flask import Flask, request, jsonify
from sqlalchemy import create_engine, text

from ml_features import (
    FEATURE_COLUMNS,
    add_ml_features,
    display_technicals,
    latest_feature_row,
    missing_feature_columns,
    normalize_ohlcv,
    prepare_ohlcv_history,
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
MODEL_PATH = os.path.join(os.path.dirname(__file__), "models", "xgboost_stock_model.pkl")
model = None
model_bundle = None
if os.path.exists(MODEL_PATH):
    try:
        loaded = joblib.load(MODEL_PATH)
        if isinstance(loaded, dict) and "model" in loaded:
            model_bundle = loaded
            model = loaded["model"]
            logger.info(
                "XGBoost bundle v%s loaded (%d features)",
                loaded.get("version", "?"),
                len(loaded.get("feature_columns", FEATURE_COLUMNS)),
            )
        else:
            model = loaded
            logger.warning("Legacy model pickle — retrain with train_model.py for v2 features")
    except Exception as e:
        logger.warning("Could not load XGBoost model: %s", e)
else:
    logger.warning("Model file not found at %s — using heuristic predictions", MODEL_PATH)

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
def _normalize_database_url(url: str) -> str:
    """Strip quotes from .env and require SSL for Render Postgres from local/dev."""
    url = (url or "").strip().strip('"').strip("'")
    if not url:
        return ""
    if "render.com" in url and "sslmode=" not in url:
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}sslmode=require"
    return url


DATABASE_URL = _normalize_database_url(os.environ.get("DATABASE_URL", ""))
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
        "DATABASE_URL not set — put it in ml-service/.env or export it; /predict uses yfinance only"
    )


def load_close_panel(tickers: list, lookback_days: int = 730) -> pd.DataFrame:
    """Wide DataFrame of closing prices (columns = tickers), from Postgres only."""
    if not db_engine or not tickers:
        return pd.DataFrame()
    safe = [str(t) for t in tickers if t and isinstance(t, str)]
    if len(safe) < 1:
        return pd.DataFrame()
    since = datetime.utcnow() - timedelta(days=lookback_days)
    placeholders = ", ".join(":" + f"t{i}" for i in range(len(safe)))
    params = {f"t{i}": safe[i] for i in range(len(safe))}
    params["since"] = since
    query = text(f"""
        SELECT s.ticker AS ticker, sh.date AS d, sh.close AS close
        FROM "StockHistory" sh
        JOIN "Stock" s ON s.id = sh."stockId"
        WHERE s.ticker IN ({placeholders}) AND sh.date >= :since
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
    df["d"] = pd.to_datetime(df["d"])
    wide = df.pivot(index="d", columns="ticker", values="close")
    return wide.sort_index().ffill()


def get_stock_history(ticker: str, days: int = 90) -> pd.DataFrame:
    """Fetch OHLCV from Postgres StockHistory, fallback to yfinance."""
    if db_engine:
        try:
            since = datetime.utcnow() - timedelta(days=days)
            query = text("""
                SELECT sh.date, sh.open, sh.high, sh.low, sh.close, sh.volume
                FROM "StockHistory" sh
                JOIN "Stock" s ON s.id = sh."stockId"
                WHERE s.ticker = :ticker AND sh.date >= :since
                ORDER BY sh.date ASC
                LIMIT 800
            """)
            with db_engine.connect() as conn:
                rows = conn.execute(query, {"ticker": ticker, "since": since}).fetchall()
            if rows:
                df = pd.DataFrame(rows, columns=["Date", "Open", "High", "Low", "Close", "Volume"])
                df["Date"] = pd.to_datetime(df["Date"])
                df.set_index("Date", inplace=True)
                return prepare_ohlcv_history(df)
        except Exception as e:
            logger.warning("DB history fetch failed for %s: %s", ticker, e)

    # Fallback: yfinance
    try:
        import yfinance as yf
        stock = yf.Ticker(ticker)
        df = stock.history(period="3mo")
        if not df.empty:
            return df
    except Exception as e:
        logger.warning("yfinance fallback failed for %s: %s", ticker, e)

    return pd.DataFrame()


# ── Endpoints ──────────────────────────────────────────────────────────────────

@app.route("/health", methods=["GET"])
def health():
    return jsonify({
        "status": "ok",
        "service": "ml-service",
        "model_loaded": model is not None,
        "model_version": model_bundle.get("version") if model_bundle else (1 if model else None),
        "feature_columns": model_bundle.get("feature_columns", FEATURE_COLUMNS) if model_bundle else FEATURE_COLUMNS,
        "model_path": MODEL_PATH,
        "model_file_exists": os.path.exists(MODEL_PATH),
        "database_connected": db_engine is not None,
        "finbert_disabled": os.environ.get("DISABLE_FINBERT", "").lower() in ("1", "true", "yes"),
        "finbert_loaded": finbert_pipeline is not None,
        "hint": (
            "POST /predict and check model_used:true for live XGBoost signals. "
            "If model_loaded is false, run train_model.py (needs StockHistory in DB) and redeploy ml-service."
        ),
    })


def compute_signal(ticker: str, *, require_model: bool = False) -> dict:
    """XGBoost + technicals on DB OHLCV. Used by /predict and /optimize (no random mocks)."""
    if require_model and model is None:
        raise RuntimeError("XGBoost model not loaded — cannot run ML portfolio optimization")

    df = get_stock_history(ticker, days=380)
    if df.empty or len(df) < 60:
        raise ValueError(f"Insufficient history for {ticker}")

    feat_row = latest_feature_row(df)
    tech = display_technicals(df)
    enriched = add_ml_features(prepare_ohlcv_history(df))
    latest = enriched.iloc[-1]
    rsi = float(latest["rsi"])
    macd = float(latest["macd"])
    macd_signal = float(latest["macd_signal"])

    buy_prob = None
    model_used = False

    if model is not None and feat_row is not None:
        cols = model_bundle.get("feature_columns", FEATURE_COLUMNS) if model_bundle else FEATURE_COLUMNS
        features = pd.DataFrame([feat_row[cols].astype(float)])
        probs = model.predict_proba(features)[0]
        num_class = model_bundle.get("num_class", 2) if model_bundle else 2

        if num_class == 3:
            # 3-class: index 0=SELL, 1=HOLD, 2=BUY
            sell_prob = float(probs[0])
            hold_prob = float(probs[1])
            buy_prob  = float(probs[2])
            # Small BUY bias for platform UX — nudges borderline decisions toward BUY.
            # Tunable via ML_BUY_BIAS env var. buy_prob in response stays unbiased.
            buy_bias  = float(os.environ.get("ML_BUY_BIAS", "0.04"))
            biased    = np.array([sell_prob, hold_prob, buy_prob + buy_bias])
            pred_idx  = int(np.argmax(biased))
            verdict   = ["SELL", "HOLD", "BUY"][pred_idx]
            pred_prob = float(probs[pred_idx])  # unbiased prob for confidence
            # Confidence: 50 at random (1/3) → 95 at certain (1.0)
            confidence = int(50 + min(45, (pred_prob - 1/3) / (2/3) * 45))
            # If bias pushed a BUY verdict but model confidence is sub-random, show HOLD
            if verdict == "BUY" and confidence < 50:
                verdict = "HOLD"
        else:
            # Legacy binary model fallback
            buy_prob = float(probs[1])
            verdict = "BUY" if buy_prob > 0.52 else ("SELL" if buy_prob < 0.42 else "HOLD")
            if verdict == "BUY":
                confidence = int(50 + min(45, (buy_prob - 0.52) / 0.48 * 45))
            elif verdict == "SELL":
                confidence = int(50 + min(45, (0.42 - buy_prob) / 0.42 * 45))
            else:
                confidence = int(round(buy_prob * 100))
        model_used = True
    else:
        if model is not None and feat_row is None:
            missing = missing_feature_columns(df)
            logger.warning(
                "Model loaded but features incomplete for %s — using heuristics (missing on latest bar: %s)",
                ticker,
                ", ".join(missing) if missing else "unknown",
            )
        close = float(latest["close"])
        sma50 = float(latest["sma_50"])
        score = 0
        if rsi < 30:  # standard oversold threshold (was 40 — too aggressive)
            score += 1
        elif rsi > 70:
            score -= 1
        if macd > macd_signal:
            score += 1
        else:
            score -= 1
        if close > sma50:
            score += 1
        confidence = min(90, max(50, 65 + score * 8))
        verdict = "BUY" if score >= 1 else ("SELL" if score <= -1 else "HOLD")
        buy_prob = 0.55 if verdict == "BUY" else (0.45 if verdict == "SELL" else 0.5)

    # Extract extra indicator values from the enriched row for reasoning
    adx_val       = float(latest.get("adx",       20.0))
    stoch_k_val   = float(latest.get("stoch_k",   50.0))
    vol_ratio_val = float(latest.get("vol_ratio",  1.0))
    dist_sma20_val= float(latest.get("dist_sma20", 0.0))
    close_val     = float(latest.get("close",      0.0))
    sma50_val     = float(latest.get("sma_50",     close_val))

    # ---- Rich, data-driven reasoning ----------------------------------------
    reasoning_parts = []

    # 1. Model signal summary
    if model_used:
        horizon = model_bundle.get("label_horizon_days", 5) if model_bundle else 5
        is_3class = (model_bundle or {}).get("num_class", 2) == 3
        if is_3class:
            reasoning_parts.append(
                f"XGBoost {horizon}d model: BUY {buy_prob*100:.0f}% · "
                f"HOLD {hold_prob*100:.0f}% · SELL {sell_prob*100:.0f}%"
            )
        else:
            reasoning_parts.append(
                f"XGBoost {horizon}d buy probability {buy_prob*100:.0f}%"
            )

    # 2. Trend regime via ADX
    if adx_val >= 30:
        reasoning_parts.append(f"strong trend (ADX {adx_val:.0f})")
    elif adx_val >= 20:
        reasoning_parts.append(f"developing trend (ADX {adx_val:.0f})")
    else:
        reasoning_parts.append(f"range-bound / choppy (ADX {adx_val:.0f})")

    # 3. RSI zone
    if rsi < 30:
        reasoning_parts.append(f"RSI {rsi:.0f} — oversold")
    elif rsi > 70:
        reasoning_parts.append(f"RSI {rsi:.0f} — overbought")
    elif rsi < 45:
        reasoning_parts.append(f"RSI {rsi:.0f} — mildly weak")
    elif rsi > 55:
        reasoning_parts.append(f"RSI {rsi:.0f} — mildly strong")
    else:
        reasoning_parts.append(f"RSI {rsi:.0f} — neutral")

    # 4. Stochastic %K (only noteworthy levels)
    if stoch_k_val <= 20:
        reasoning_parts.append(f"Stoch %K {stoch_k_val:.0f} — near lows (potential reversal zone)")
    elif stoch_k_val >= 80:
        reasoning_parts.append(f"Stoch %K {stoch_k_val:.0f} — near highs (momentum caution)")

    # 5. MACD momentum
    macd_hist = macd - macd_signal
    if macd_hist > 0:
        reasoning_parts.append("MACD histogram positive — bullish momentum")
    else:
        reasoning_parts.append("MACD histogram negative — bearish momentum")

    # 6. Volume context
    if vol_ratio_val >= 1.5:
        reasoning_parts.append(f"volume {vol_ratio_val:.1f}× above 20-day avg — elevated interest")
    elif vol_ratio_val <= 0.6:
        reasoning_parts.append(f"volume thin ({vol_ratio_val:.1f}× avg) — low conviction")

    # 7. Price vs SMA-50
    dist50_pct = ((close_val - sma50_val) / sma50_val * 100) if sma50_val else 0
    if dist50_pct > 4:
        reasoning_parts.append(f"{dist50_pct:.1f}% above SMA-50")
    elif dist50_pct < -4:
        reasoning_parts.append(f"{abs(dist50_pct):.1f}% below SMA-50")
    # -------------------------------------------------------------------------

    is_3class = model_used and (model_bundle or {}).get("num_class", 2) == 3

    return {
        "ticker":     ticker,
        "verdict":    verdict,
        "confidence": confidence,
        "buy_prob":   round(buy_prob, 4),
        "sell_prob":  round(sell_prob, 4)  if is_3class else None,
        "hold_prob":  round(hold_prob, 4)  if is_3class else None,
        "model_used": model_used,
        "reasoning":  ". ".join(reasoning_parts) + ".",
        "technicals": {
            **tech,
            "adx":       round(adx_val, 1),
            "stoch_k":   round(stoch_k_val, 1),
            "vol_ratio": round(vol_ratio_val, 2),
            "dist_sma50_pct": round(dist50_pct, 2),
        },
    }


def aligned_price_matrix(tickers: list, lookback_days: int = 730):
    """Daily closes from Postgres, forward-filled for portfolio math."""
    wide = load_close_panel(tickers, lookback_days)
    available = [t for t in tickers if t in wide.columns]
    if len(available) < 2:
        raise ValueError(
            "Need OHLC history for at least 2 holdings in the database. "
            "Run: docker compose exec core-api npm run import-history"
        )
    prices = wide[available].ffill().bfill()
    prices = prices.loc[prices.notna().any(axis=1)]
    if len(prices) < 60:
        raise ValueError(f"Only {len(prices)} trading days overlap — import more history")
    return prices, available


def ml_tilt_expected_returns(mu: pd.Series, signals: dict) -> pd.Series:
    """Tilt historical expected returns using XGBoost buy probabilities."""
    strength = float(os.environ.get("OPTIMIZE_ML_TILT", "0.35"))
    tilted = mu.copy()
    for t in tilted.index:
        sig = signals.get(t)
        if not sig:
            continue
        bp = float(sig.get("buy_prob", 0.5))
        factor = 1.0 + strength * (2.0 * (bp - 0.5))
        tilted[t] = float(tilted[t]) * factor
    return tilted


@app.route("/predict", methods=["POST"])
def predict():
    data = request.json or {}
    ticker = data.get("ticker", "RELIANCE.NS")

    try:
        return jsonify(compute_signal(ticker, require_model=False))
    except Exception as e:
        logger.warning("Predict error for %s: %s", ticker, e)
        return jsonify({"error": str(e), "ticker": ticker}), 422


@app.route("/optimize", methods=["POST"])
def optimize():
    """
    ML + quant portfolio optimization:
    - Historical returns & Ledoit-Wolf covariance from Postgres OHLCV (~2y)
    - Expected returns tilted by XGBoost buy probability per holding
    - PyPortfolioOpt max-Sharpe (min-volatility fallback if numerically unstable)
    """
    data = request.json or {}
    holdings = data.get("holdings", [])

    if not holdings:
        return jsonify({"optimizedPortfolio": [], "mode": "no_holdings"})

    if model is None:
        return jsonify({
            "error": "XGBoost model not loaded in ml-service. Rebuild the ml-service image.",
            "optimizedPortfolio": [],
        }), 503

    if not db_engine:
        return jsonify({
            "error": "ml-service has no DATABASE_URL — cannot load price history.",
            "optimizedPortfolio": [],
        }), 503

    tickers = [str(h["ticker"]) for h in holdings if h.get("ticker")]
    current_alloc = {str(h["ticker"]): float(h.get("currentAlloc", 0)) for h in holdings}

    try:
        from pypfopt import EfficientFrontier, expected_returns
        from pypfopt.risk_models import CovarianceShrinkage

        prices, available = aligned_price_matrix(tickers, lookback_days=730)

        signals = {}
        for t in available:
            signals[t] = compute_signal(t, require_model=True)

        mu_hist = expected_returns.mean_historical_return(prices, frequency=252)
        mu = ml_tilt_expected_returns(mu_hist, signals)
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
            short = t.replace(".NS", "").replace(".BO", "")
            sig = signals.get(t, {})
            bp = sig.get("buy_prob", 0.5)
            ann_ret = float(mu_hist[t]) if t in mu_hist.index else 0.0
            ann_vol = float(np.sqrt(S.loc[t, t])) if t in S.index else 0.0

            optimized.append({
                "ticker": t,
                "action": action,
                "currentAlloc": round(cur, 1),
                "targetAlloc": round(target, 1),
                "reason": (
                    f"{short}: {opt_method.replace('_', ' ')} target {target:.1f}% (now {cur:.1f}%). "
                    f"XGBoost {sig.get('verdict', '—')} ({bp * 100:.0f}% buy prob, conf {sig.get('confidence', 0)}%). "
                    f"Hist ann. return {ann_ret * 100:.1f}%, vol {ann_vol * 100:.1f}% from {len(prices)} DB days."
                ),
                "mlVerdict": sig.get("verdict"),
                "mlBuyProb": bp,
                "mlConfidence": sig.get("confidence"),
            })

        return jsonify({
            "optimizedPortfolio": optimized,
            "mode": "ml_max_sharpe",
            "modelLoaded": True,
            "optimization": {
                "method": opt_method,
                "historyDays": len(prices),
                "portfolioExpectedReturn": round(float(port_return), 4),
                "portfolioVolatility": round(float(port_vol), 4),
                "sharpeRatio": round(float(sharpe), 3),
                "riskFreeRate": risk_free,
            },
        })

    except ValueError as e:
        logger.warning("Optimize validation failed: %s", e)
        return jsonify({"error": str(e), "optimizedPortfolio": []}), 422
    except Exception as e:
        logger.error("Optimize failed: %s", e, exc_info=True)
        return jsonify({"error": str(e), "optimizedPortfolio": []}), 500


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
