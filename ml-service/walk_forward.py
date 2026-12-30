"""
Walk-forward evaluation: each test fold is one calendar year, trained only on earlier dates
with a 5-trading-day gap (the label horizon), so no training label sees the test year.

  python walk_forward.py [--csv bars.csv]           print the metrics
  python walk_forward.py [--csv bars.csv] --write   store out-of-fold predictions in OosPrediction

Without --csv it reads StockHistory from DATABASE_URL. train_model.py writes metrics.json.
"""
import argparse
import json
import os
import sys
import uuid

from dotenv import load_dotenv

load_dotenv()

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import accuracy_score, log_loss, roc_auc_score
from sklearn.preprocessing import StandardScaler
from sqlalchemy import create_engine, inspect, text

from ml_features import (
    FEATURE_COLUMNS,
    LABEL_HORIZON_DAYS,
    LABEL_THRESHOLD,
    SWING_COLUMNS,
    direction_probabilities,
    feature_table,
    load_history,
    market_date,
    normalize_database_url,
    predicted_log_volatility,
    swing_pct,
)

N_FOLDS = 7
LOGISTIC_C = 0.01
RIDGE_ALPHA = 1.0


def date_folds(dates, n_folds, embargo=5):
    """[(train_dates, test_dates)]: the test sets are the last n_folds calendar years."""
    days = pd.DatetimeIndex(dates).unique().sort_values()
    folds = []
    for year in sorted(set(days.year))[-n_folds:]:
        test = days[days.year == year]
        train = days[: max(days.get_loc(test[0]) - embargo, 0)]
        if len(train):
            folds.append((train, test))
    return folds


def usable_rows(bars: pd.DataFrame) -> pd.DataFrame:
    """Rows with every feature and a known outcome."""
    table = feature_table(bars)
    return table.dropna(subset=FEATURE_COLUMNS + SWING_COLUMNS + ["fwd", "fv"]).reset_index(drop=True)


def _part(scaler, estimator) -> dict:
    return {
        "mean": scaler.mean_.tolist(),
        "scale": scaler.scale_.tolist(),
        "coef": estimator.coef_.tolist(),
        "intercept": np.asarray(estimator.intercept_).tolist(),
    }


def fit(train: pd.DataFrame) -> dict:
    """Both models on these rows only, as plain numbers (the format of models/model.json)."""
    x = StandardScaler().fit(train[FEATURE_COLUMNS].values)
    direction = LogisticRegression(C=LOGISTIC_C, max_iter=400).fit(
        x.transform(train[FEATURE_COLUMNS].values), train["target"]
    )
    v = StandardScaler().fit(train[SWING_COLUMNS].values)
    swing = Ridge(alpha=RIDGE_ALPHA).fit(v.transform(train[SWING_COLUMNS].values), train["fv"])
    return {"direction": _part(x, direction), "swing": _part(v, swing)}


def model_version(rows: pd.DataFrame) -> str:
    return f"logit-ridge-{rows['date'].max():%Y%m%d}"


def out_of_fold(rows: pd.DataFrame) -> pd.DataFrame:
    """Every test row predicted by a model that never saw its year."""
    years = rows["date"].dt.year.nunique()
    parts = []
    for train_days, test_days in date_folds(rows["date"], min(N_FOLDS, years - 1), LABEL_HORIZON_DAYS):
        train = rows[rows["date"].isin(train_days)]
        test = rows[rows["date"].isin(test_days)].copy()
        model = fit(train)
        probs = direction_probabilities(model, test[FEATURE_COLUMNS].values)
        test["down"], test["flat"], test["up"] = probs.T
        priors = train["target"].value_counts(normalize=True).reindex([0, 1, 2], fill_value=0).values
        test["prior_down"], test["prior_flat"], test["prior_up"] = priors
        test["pred"] = predicted_log_volatility(model, test[SWING_COLUMNS].values)
        test["stock_mean"] = test["ticker"].map(train.groupby("ticker")["fv"].mean())
        test["stock_mean"] = test["stock_mean"].fillna(train["fv"].mean())
        test["fold"] = test_days[0].year
        test["train_from"], test["train_to"] = train_days[0], train_days[-1]
        parts.append(test)
    if not parts:
        raise ValueError("Need price history covering at least two calendar years")
    return pd.concat(parts, ignore_index=True)


def _direction_scores(y, probs) -> dict:
    probs = probs / probs.sum(axis=1, keepdims=True)
    moved = y != 1
    up_share = probs[moved, 2] / (probs[moved, 2] + probs[moved, 0])
    return {
        "accuracy": accuracy_score(y, probs.argmax(axis=1)),
        "auc_macro": roc_auc_score(y, probs, multi_class="ovr", average="macro", labels=[0, 1, 2]),
        "log_loss": log_loss(y, probs, labels=[0, 1, 2]),
        "auc_up_vs_down": roc_auc_score(y[moved] == 2, up_share),
    }


def _scores(o: pd.DataFrame) -> dict:
    y = o["target"].to_numpy()
    error = lambda column: ((o["fv"] - o[column]) ** 2).sum()
    moved = o["fwd"].abs() > LABEL_THRESHOLD
    fifth = pd.qcut(o["pred"].rank(method="first"), 5, labels=False)
    return {
        "test_rows": len(o),
        "direction": {
            "logistic": _direction_scores(y, o[["down", "flat", "up"]].to_numpy()),
            "majority": _direction_scores(y, o[["prior_down", "prior_flat", "prior_up"]].to_numpy()),
        },
        "swing": {
            "r2_vs_stock_mean": 1 - error("pred") / error("stock_mean"),
            "r2_vs_last_20_days": 1 - error("pred") / error("v20"),
            "share_moved_over_1_5_pct_by_predicted_fifth": moved.groupby(fifth).mean().tolist(),
            "share_of_moves_within_expected_pct": (o["fwd"].abs() * 100 <= swing_pct(o["pred"])).mean(),
        },
    }


def _rounded(value):
    if isinstance(value, dict):
        return {k: _rounded(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_rounded(v) for v in value]
    return round(float(value), 4) if isinstance(value, float) else value


def evaluate(rows: pd.DataFrame, oof: pd.DataFrame | None = None) -> dict:
    """The contents of metrics.json."""
    oof = out_of_fold(rows) if oof is None else oof
    day = lambda d: d.date().isoformat()
    folds = [
        {
            "year": int(year),
            "train_from": day(o["train_from"].iloc[0]),
            "train_to": day(o["train_to"].iloc[0]),
            "test_from": day(o["date"].min()),
            "test_to": day(o["date"].max()),
            **_scores(o),
        }
        for year, o in oof.groupby("fold")
    ]
    return _rounded({
        "model_version": model_version(rows),
        "data": {
            "from": day(rows["date"].min()),
            "to": day(rows["date"].max()),
            "rows": len(rows),
            "tickers": sorted(rows["ticker"].unique().tolist()),
        },
        "features": {"direction": FEATURE_COLUMNS, "swing": SWING_COLUMNS},
        "embargo_trading_days": LABEL_HORIZON_DAYS,
        "folds": folds,
        "overall": _scores(oof),
    })


def database():
    url = normalize_database_url(os.environ.get("DATABASE_URL", ""))
    return create_engine(url) if url else None


def load_bars(csv: str | None) -> pd.DataFrame:
    """Bars from --csv, otherwise from StockHistory. Exits when there are none."""
    if csv:
        bars = pd.read_csv(csv, parse_dates=["date"])
        bars = bars[bars["date"].dt.date <= market_date()]
    elif database() is not None:
        bars = load_history(database())
    else:
        sys.exit("ERROR: no data. Set DATABASE_URL or pass --csv PATH.")
    if bars.empty:
        sys.exit("ERROR: no price rows. Run: cd server && npm run seed && npm run import-history")
    return bars


def write_predictions(engine, oof: pd.DataFrame, version: str) -> int:
    """Upsert out-of-fold probabilities, keyed on the StockHistory row's own date."""
    if engine is None:
        sys.exit("ERROR: --write needs DATABASE_URL.")
    if not inspect(engine).has_table("OosPrediction"):
        sys.exit('ERROR: table "OosPrediction" does not exist. Apply the server database migrations first.')
    with engine.begin() as conn:
        stored = conn.execute(text(
            'SELECT s.ticker, sh."stockId", sh.date FROM "StockHistory" sh '
            'JOIN "Stock" s ON s.id = sh."stockId"'
        ))
        keys = {(t, d.date()): (stock_id, d) for t, stock_id, d in stored}
        values = []
        for r in oof.itertuples():
            key = keys.get((r.ticker, r.date.date()))
            if key:
                values.append({
                    "id": str(uuid.uuid4()), "stock": key[0], "date": key[1], "version": version,
                    "sell": float(r.down), "hold": float(r.flat), "buy": float(r.up),
                })
        if values:
            conn.execute(text(
                'INSERT INTO "OosPrediction" (id, "stockId", date, "sellProb", "holdProb", "buyProb", "modelVersion") '
                "VALUES (:id, :stock, :date, :sell, :hold, :buy, :version) "
                'ON CONFLICT ("stockId", date, "modelVersion") DO UPDATE SET '
                '"sellProb" = EXCLUDED."sellProb", "holdProb" = EXCLUDED."holdProb", "buyProb" = EXCLUDED."buyProb"'
            ), values)
    return len(values)


def main():
    parser = argparse.ArgumentParser(description="Walk-forward evaluation")
    parser.add_argument("--csv", help="bars file: ticker,date,open,high,low,close,volume")
    parser.add_argument("--write", action="store_true", help="store out-of-fold predictions")
    args = parser.parse_args()

    rows = usable_rows(load_bars(args.csv))
    oof = out_of_fold(rows)
    print(json.dumps(evaluate(rows, oof)["overall"], indent=2))
    if args.write:
        count = write_predictions(database(), oof, model_version(rows))
        print(f"Stored {count} out-of-fold predictions for {model_version(rows)}")


if __name__ == "__main__":
    main()
