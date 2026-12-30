"""
Shared by training (walk_forward.py, train_model.py) and /predict (app.py), so the two
cannot drift: price loading, features, and prediction from the saved JSON model.

Every feature on a given day uses only bars up to and including that day.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
from sqlalchemy import text

# Direction label: the 5-trading-day forward return is above +1.5% (up), below -1.5% (down) or flat.
LABEL_HORIZON_DAYS = 5
LABEL_THRESHOLD = 0.015
LABEL_SELL_THRESHOLD = -0.015
MIN_BARS = 60
MARKET_LAG_DAYS = 31  # price data is only used once it is this old (SEBI 30-day rule)
CLASS_NAMES = ["DOWN", "FLAT", "UP"]  # class 0, 1, 2

FEATURE_COLUMNS = [
    # --- Returns / momentum ---
    "ret_1d",
    "ret_5d",
    "ret_10d",         # medium-term momentum (fills gap between 5d and 20d)
    "ret_20d",
    "ret_1d_lag1",     # yesterday's return — momentum memory
    "ret_1d_lag2",     # day-before-yesterday
    "roc_10",          # 10-day rate-of-change (normalised % move)
    # --- Volume ---
    "vol_ratio",       # current vol / 20d avg
    "vol_5d_ratio",    # 5d avg vol / 20d avg — short-term volume surge
    # --- Oscillators ---
    "rsi",
    "stoch_k",         # 14-period Stochastic %K — momentum with range context
    # --- MACD ---
    "macd",
    "macd_signal",
    "macd_hist_slope", # rate-of-change of MACD momentum
    # --- Trend ---
    "adx",             # Average Directional Index — trend vs. chop (key for HOLD detection)
    "dist_sma20",
    "dist_sma50",
    # --- Volatility / Bollinger ---
    "bb_position",
    "bb_width_ratio",  # BB width / SMA20 — volatility regime
    "atr_ratio",       # 14-day ATR as % of price
]

# Inputs of the swing model: log realised (v) and Parkinson (k) daily volatility over 5, 20
# and 60 days, and the 20-day volatility of the equal-weighted market (mv).
SWING_COLUMNS = ["v5", "k5", "v20", "k20", "v60", "k60", "mv"]


def market_date():
    """Newest price date anything here may read: 31 days before today in India."""
    return (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30) - timedelta(days=MARKET_LAG_DAYS)).date()


def normalize_database_url(url: str) -> str:
    """Strip quotes from .env and require SSL for Render Postgres from local/dev."""
    url = (url or "").strip().strip('"').strip("'")
    if "render.com" in url and "sslmode=" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=require"
    return url


def load_history(engine, ticker: str | None = None, since=None, until=None) -> pd.DataFrame:
    """StockHistory rows (date, OHLCV, ticker), never newer than the market date."""
    until = min(until or market_date(), market_date())
    where, params = ["sh.date < :until"], {"until": until + timedelta(days=1)}
    if ticker is not None:
        where.append("s.ticker = :ticker")
        params["ticker"] = ticker
    if since:
        where.append("sh.date >= :since")
        params["since"] = since
    query = text(
        'SELECT sh.date, sh.open, sh.high, sh.low, sh.close, sh.volume, s.ticker '
        'FROM "StockHistory" sh JOIN "Stock" s ON s.id = sh."stockId" '
        f'WHERE {" AND ".join(where)} ORDER BY s.ticker, sh.date'
    )
    with engine.connect() as conn:
        rows = conn.execute(query, params).fetchall()
    return pd.DataFrame(rows, columns=["date", "open", "high", "low", "close", "volume", "ticker"])


def normalize_ohlcv(df: pd.DataFrame) -> pd.DataFrame:
    """Standardize column names to lowercase open/high/low/close/volume (+ optional date)."""
    out = df.copy()
    mapping = {
        "Open": "open",
        "High": "high",
        "Low": "low",
        "Close": "close",
        "Volume": "volume",
        "Date": "date",
    }
    out = out.rename(columns={k: v for k, v in mapping.items() if k in out.columns})
    if "date" not in out.columns and isinstance(out.index, pd.DatetimeIndex):
        out = out.reset_index()
        if out.columns[0] != "date":
            out = out.rename(columns={out.columns[0]: "date"})
    return out


def prepare_ohlcv_history(df: pd.DataFrame) -> pd.DataFrame:
    """Sort, dedupe by calendar day, drop invalid OHLC rows (common after partial imports)."""
    out = normalize_ohlcv(df)
    if out.empty:
        return out

    if "date" not in out.columns:
        out = out.reset_index()
        if out.columns[0] != "date":
            out = out.rename(columns={out.columns[0]: "date"})

    out["date"] = pd.to_datetime(out["date"], utc=True).dt.tz_convert(None).dt.normalize()
    out = out.sort_values("date")

    for col in ("open", "high", "low", "close", "volume"):
        if col in out.columns:
            out[col] = pd.to_numeric(out[col], errors="coerce")

    out = out.dropna(subset=["close"])
    out = out[out["close"] > 0]
    if {"high", "low"}.issubset(out.columns):
        out = out[out["high"] >= out["low"]]

    out = out.drop_duplicates(subset=["date"], keep="last")
    return out.set_index("date").sort_index()


def calculate_technical_indicators(df: pd.DataFrame) -> pd.DataFrame:
    df = normalize_ohlcv(df)
    df = df.copy()
    close = df["close"].astype(float)

    df["sma_20"] = close.rolling(20).mean()
    df["sma_50"] = close.rolling(50).mean()

    delta = close.diff()
    # Wilder's EMA smoothing (alpha=1/14) — standard RSI, matches TradingView
    gain = delta.where(delta > 0, 0.0).ewm(alpha=1/14, adjust=False).mean()
    loss = (-delta.where(delta < 0, 0.0)).ewm(alpha=1/14, adjust=False).mean()
    rs = gain / loss.replace(0, np.nan)
    df["rsi"] = 100 - (100 / (1 + rs))

    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    df["macd"] = ema12 - ema26
    df["macd_signal"] = df["macd"].ewm(span=9, adjust=False).mean()

    bb_mid = close.rolling(20).mean()
    bb_std = close.rolling(20).std()
    df["bb_upper"] = bb_mid + 2 * bb_std
    df["bb_lower"] = bb_mid - 2 * bb_std

    # Stochastic %K (14-period): momentum oscillator with high/low range context
    lowest_low = df["low"].rolling(14).min()
    highest_high = df["high"].rolling(14).max()
    stoch_range = (highest_high - lowest_low).replace(0, np.nan)
    df["stoch_k"] = (100 * (close - lowest_low) / stoch_range).fillna(50.0)

    return df


def add_ml_features(df: pd.DataFrame) -> pd.DataFrame:
    """Indicator and return features."""
    df = calculate_technical_indicators(df)
    close = df["close"].astype(float)
    vol = df["volume"].astype(float).clip(lower=0)
    vol_ma = vol.rolling(20).mean()

    df["ret_1d"]    = close.pct_change(1)
    df["ret_5d"]    = close.pct_change(5)
    df["ret_10d"]   = close.pct_change(10)
    df["ret_20d"]   = close.pct_change(20)
    df["ret_1d_lag1"] = df["ret_1d"].shift(1)
    df["ret_1d_lag2"] = df["ret_1d"].shift(2)
    df["roc_10"]    = (close - close.shift(10)) / close.shift(10).replace(0, np.nan)  # raw ROC
    df["vol_ratio"] = np.where(vol_ma > 0, vol / vol_ma, 1.0)

    # Short-term volume surge: 5d avg vs 20d avg
    vol_5d_ma = vol.rolling(5).mean()
    df["vol_5d_ratio"] = np.where(vol_ma > 0, vol_5d_ma / vol_ma, 1.0)

    # MACD histogram slope (momentum acceleration)
    df["macd_hist"]       = df["macd"] - df["macd_signal"]
    df["macd_hist_slope"] = df["macd_hist"].diff(1)

    df["dist_sma20"] = (close - df["sma_20"]) / df["sma_20"].replace(0, np.nan)
    df["dist_sma50"] = (close - df["sma_50"]) / df["sma_50"].replace(0, np.nan)

    bb_width = (df["bb_upper"] - df["bb_lower"]).replace(0, np.nan)
    df["bb_position"]    = ((close - df["bb_lower"]) / bb_width).fillna(0.5)
    df["bb_width_ratio"] = (bb_width / df["sma_20"].replace(0, np.nan)).fillna(0.0)

    # ATR ratio: 14-day exponential true range as fraction of price
    tr = pd.concat([
        df["high"] - df["low"],
        (df["high"] - df["close"].shift(1)).abs(),
        (df["low"]  - df["close"].shift(1)).abs(),
    ], axis=1).max(axis=1)
    atr14 = tr.ewm(span=14, adjust=False).mean()
    df["atr_ratio"] = atr14 / close.replace(0, np.nan)

    # ADX: Average Directional Index — trend STRENGTH (not direction)
    # High ADX (>25) = trending market (clearer BUY/SELL), Low ADX (<20) = choppy (HOLD)
    high_p  = df["high"].astype(float)
    low_p   = df["low"].astype(float)
    up_move   = high_p.diff()
    down_move = -low_p.diff()
    plus_dm  = pd.Series(np.where((up_move > down_move) & (up_move > 0),   up_move,   0.0), index=df.index)
    minus_dm = pd.Series(np.where((down_move > up_move) & (down_move > 0), down_move, 0.0), index=df.index)
    safe_atr = atr14.replace(0, np.nan)
    plus_di  = 100 * plus_dm.ewm(span=14, adjust=False).mean()  / safe_atr
    minus_di = 100 * minus_dm.ewm(span=14, adjust=False).mean() / safe_atr
    dx = 100 * (plus_di - minus_di).abs() / (plus_di + minus_di).replace(0, np.nan)
    df["adx"] = dx.ewm(span=14, adjust=False).mean().fillna(20.0)

    return df


def add_target(df: pd.DataFrame, horizon: int = LABEL_HORIZON_DAYS, threshold: float = LABEL_THRESHOLD, sell_threshold: float = LABEL_SELL_THRESHOLD) -> pd.DataFrame:
    df = df.copy()
    fwd = df["close"].shift(-horizon) / df["close"] - 1.0
    # 3-class: 0=SELL, 1=HOLD, 2=BUY
    df["target"] = np.select(
        [fwd > threshold, fwd < sell_threshold],
        [2, 0],
        default=1
    ).astype(int)
    return df


def market_volatility(bars: pd.DataFrame) -> pd.Series:
    """By date: log of the 20-day volatility of the equal-weighted market's daily return."""
    returns = [prepare_ohlcv_history(g)["close"].pct_change() for _, g in bars.groupby("ticker")]
    market = pd.concat(returns, axis=1).sort_index().mean(axis=1)
    return np.log(market.rolling(20).std() + 1e-6)


def stock_features(bars: pd.DataFrame) -> pd.DataFrame:
    """One stock's bars to one row per day: features, plus outcomes (fwd, fv, target).

    fwd is the 5-day forward return and fv the log of the root-mean-square daily log return
    over the next 5 days. Both are NaN on the last 5 rows. The caller adds "mv".
    """
    df = add_ml_features(prepare_ohlcv_history(bars))
    squared = np.log(df["close"]).diff() ** 2
    parkinson = np.log(df["high"] / df["low"]) ** 2 / (4 * np.log(2))
    for n in (5, 20, 60):
        # 60 bars give only 59 returns, so the longest window accepts 59
        need = min(n, MIN_BARS - 1)
        df[f"v{n}"] = np.log(np.sqrt(squared.rolling(n, min_periods=need).mean()) + 1e-6)
        df[f"k{n}"] = np.log(np.sqrt(parkinson.rolling(n, min_periods=need).mean()) + 1e-6)

    h = LABEL_HORIZON_DAYS
    df = add_target(df)
    df["fwd"] = df["close"].shift(-h) / df["close"] - 1.0
    df["fv"] = np.log(np.sqrt(squared.shift(-h).rolling(h).mean()) + 1e-6)
    return df.replace([np.inf, -np.inf], np.nan)


def feature_table(bars: pd.DataFrame) -> pd.DataFrame:
    """All stocks' rows, with the market column. bars needs date, OHLCV and ticker."""
    market = market_volatility(bars)
    parts = []
    for ticker, group in bars.groupby("ticker"):
        df = stock_features(group)
        df["ticker"] = ticker
        df["mv"] = df["date"].map(market)
        parts.append(df)
    return pd.concat(parts, ignore_index=True)


def _linear(part: dict, X) -> np.ndarray:
    z = (np.asarray(X, dtype=float) - part["mean"]) / part["scale"]
    return z @ np.asarray(part["coef"]).T + part["intercept"]


def direction_probabilities(model: dict, X) -> np.ndarray:
    """Multinomial logistic regression: columns are down, flat, up."""
    scores = _linear(model["direction"], X)
    scores = np.exp(scores - scores.max(axis=1, keepdims=True))
    return scores / scores.sum(axis=1, keepdims=True)


def predicted_log_volatility(model: dict, X) -> np.ndarray:
    return _linear(model["swing"], X)


def swing_pct(log_volatility):
    """Typical size of a 5-day move, in percent: 100 * sqrt(5) * exp(log_volatility).

    That is one standard deviation of the 5-day log return, taking the root-mean-square
    daily log return and treating days as independent. It is a size, not a direction. In the
    walk-forward evaluation about 62% of 5-day moves were within it (see metrics.json).
    """
    return 100 * np.sqrt(LABEL_HORIZON_DAYS) * np.exp(log_volatility)


def swing_level(model: dict, expected: float, usual: float) -> str:
    """calm or wild when expected / usual is in the bottom or top fifth seen in evaluation."""
    ratio = expected / usual
    if ratio < model["swing"]["calm_below"]:
        return "calm"
    return "wild" if ratio > model["swing"]["wild_above"] else "usual"
