"""
Train the two models and write models/model.json and models/metrics.json.

  python train_model.py                 from StockHistory (DATABASE_URL)
  python train_model.py --csv bars.csv  from a file
  python train_model.py --synthetic     random data, for tests only; writes to a temp folder

Direction (up, flat, down over 5 trading days): multinomial logistic regression.
Expected swing: ridge regression on the log of the next 5 days' realised volatility.
metrics.json is the walk-forward evaluation; model.json is then fitted on all the data.
Neither file depends on a library version: app.py predicts from the numbers with numpy.
"""
import argparse
import json
import tempfile
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

import numpy as np
import pandas as pd

from walk_forward import evaluate, fit, load_bars, model_version, out_of_fold, usable_rows

MODEL_DIR = Path(__file__).parent / "models"


def make_synthetic_data(days: int = 800, tickers: int = 5) -> pd.DataFrame:
    """Random walks. Says nothing about any market."""
    rng = np.random.default_rng(42)
    parts = []
    for i in range(tickers):
        close = 1000 * np.exp(np.cumsum(rng.normal(0, 0.015, days)))
        parts.append(pd.DataFrame({
            "date": pd.date_range("2020-01-01", periods=days, freq="B"),
            "ticker": f"SYNTH{i}.NS",
            "open": close,
            "high": close * (1 + np.abs(rng.normal(0, 0.01, days))),
            "low": close * (1 - np.abs(rng.normal(0, 0.01, days))),
            "close": close,
            "volume": rng.integers(100_000, 5_000_000, days).astype(float),
        }))
    return pd.concat(parts, ignore_index=True)


def train(bars: pd.DataFrame, out_dir: Path) -> dict:
    rows = usable_rows(bars)
    oof = out_of_fold(rows)
    metrics = evaluate(rows, oof)

    model = {"model_version": model_version(rows), **fit(rows)}
    # calm and wild: the bottom and top fifth of expected / usual seen out of sample
    ratio = np.exp(oof["pred"] - oof["stock_mean"])
    model["swing"]["calm_below"], model["swing"]["wild_above"] = np.quantile(ratio, [0.2, 0.8]).tolist()

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "model.json").write_text(json.dumps(model, indent=1) + "\n")
    (out_dir / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n")
    return metrics


def main():
    parser = argparse.ArgumentParser(description="Train the FinSocial models")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--csv", help="bars file: ticker,date,open,high,low,close,volume")
    source.add_argument("--synthetic", action="store_true", help="random data, for tests only")
    args = parser.parse_args()

    if args.synthetic:
        print("WARNING: synthetic data, the result means nothing.")
        bars, out_dir = make_synthetic_data(), Path(tempfile.mkdtemp(prefix="finsocial-synthetic-"))
    else:
        bars, out_dir = load_bars(args.csv), MODEL_DIR

    metrics = train(bars, out_dir)
    print(json.dumps(metrics["overall"], indent=2))
    print(f"Saved {metrics['model_version']} to {out_dir}")


if __name__ == "__main__":
    main()
