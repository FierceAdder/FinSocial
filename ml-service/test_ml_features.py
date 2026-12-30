"""Cleaning and feature rows."""
import numpy as np
import pandas as pd

from ml_features import FEATURE_COLUMNS, prepare_ohlcv_history, stock_features


def _synthetic_ohlcv(n: int = 120) -> pd.DataFrame:
    dates = pd.date_range("2024-01-01", periods=n, freq="B")
    close = 1000 + np.cumsum(np.random.default_rng(0).normal(0, 5, n))
    return pd.DataFrame(
        {
            "date": dates,
            "open": close - 2,
            "high": close + 5,
            "low": close - 5,
            "close": close,
            "volume": np.full(n, 1_000_000.0),
        }
    )


def test_sixty_bars_give_a_complete_row():
    row = stock_features(_synthetic_ohlcv(60)).iloc[-1]
    assert row[FEATURE_COLUMNS + ["v5", "k5", "v20", "k20", "v60", "k60"]].notna().all()


def test_prepare_ohlcv_drops_invalid_last_bar():
    df = _synthetic_ohlcv()
    # Corrupt last bar: low > close (bad import)
    df.loc[df.index[-1], ["close", "high", "low"]] = [1335.9, 1338.0, 1339.0]
    assert len(prepare_ohlcv_history(df)) == len(df) - 1


def test_prepare_ohlcv_dedupes_dates():
    df = _synthetic_ohlcv(80)
    dup = df.iloc[-1:].copy()
    dup["date"] = df["date"].iloc[-1]
    dup["close"] = np.nan
    combined = pd.concat([df, dup], ignore_index=True)
    cleaned = prepare_ohlcv_history(combined)
    assert len(cleaned) == len(df)
