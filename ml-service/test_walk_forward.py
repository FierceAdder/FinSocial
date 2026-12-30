"""Folds, leakage, the saved model format, and the training command."""
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.preprocessing import StandardScaler
from sqlalchemy import create_engine

from ml_features import (
    FEATURE_COLUMNS,
    SWING_COLUMNS,
    direction_probabilities,
    feature_table,
    predicted_log_volatility,
)
from train_model import MODEL_DIR, make_synthetic_data, train
from walk_forward import date_folds, fit, usable_rows, write_predictions

HERE = Path(__file__).parent


@pytest.fixture(scope="module")
def bars():
    return make_synthetic_data()


def test_folds_keep_train_before_test_with_a_gap():
    days = pd.date_range("2018-01-01", "2023-12-31", freq="B")
    folds = date_folds(days, 3, embargo=5)
    assert [test[0].year for _, test in folds] == [2021, 2022, 2023]
    for train_days, test_days in folds:
        assert not set(train_days) & set(test_days)
        assert train_days.max() < test_days.min()
        assert ((days > train_days.max()) & (days < test_days.min())).sum() >= 5


def test_future_bars_do_not_change_a_feature_row(bars):
    cut = bars["date"].sort_values().unique()[400]
    changed = bars.copy()
    later = changed["date"] > cut
    for column in ("open", "high", "low", "close", "volume"):
        changed.loc[later, column] *= np.random.default_rng(1).uniform(1.5, 3, later.sum())
    columns = FEATURE_COLUMNS + SWING_COLUMNS
    before, after = (
        t[t["date"] == cut].set_index("ticker")[columns] for t in (feature_table(bars), feature_table(changed))
    )
    assert len(before) == 5 and before.notna().all().all()
    pd.testing.assert_frame_equal(before, after)


def test_saved_numbers_predict_like_scikit_learn(bars):
    rows = usable_rows(bars)
    model = fit(rows)
    X, V = rows[FEATURE_COLUMNS].values, rows[SWING_COLUMNS].values
    x = StandardScaler().fit(X)
    lr = LogisticRegression(C=0.01, max_iter=400).fit(x.transform(X), rows["target"])
    np.testing.assert_allclose(direction_probabilities(model, X), lr.predict_proba(x.transform(X)))
    v = StandardScaler().fit(V)
    ridge = Ridge(1.0).fit(v.transform(V), rows["fv"])
    np.testing.assert_allclose(predicted_log_volatility(model, V), ridge.predict(v.transform(V)))


def test_train_writes_model_and_metrics(bars, tmp_path):
    metrics = train(bars, tmp_path)
    assert (tmp_path / "model.json").exists() and (tmp_path / "metrics.json").exists()
    assert len(metrics["data"]["tickers"]) == 5
    assert len(metrics["overall"]["swing"]["share_moved_over_1_5_pct_by_predicted_fifth"]) == 5
    assert metrics["overall"]["test_rows"] == sum(f["test_rows"] for f in metrics["folds"])


def _run(*args):
    env = {"PATH": "", "DATABASE_URL": "", "PYTHONDONTWRITEBYTECODE": "1"}
    return subprocess.run([sys.executable, *args], cwd=HERE, env=env, capture_output=True, text=True)


@pytest.mark.parametrize("script", ["train_model.py", "walk_forward.py"])
def test_no_data_source_is_an_error(script):
    result = _run(script)
    assert result.returncode == 1 and "DATABASE_URL or pass --csv" in result.stderr


def test_synthetic_never_touches_the_real_model():
    before = {p: p.read_bytes() for p in MODEL_DIR.glob("*.json")}
    result = _run("train_model.py", "--synthetic")
    assert result.returncode == 0, result.stderr
    assert str(MODEL_DIR) not in result.stdout
    assert {p: p.read_bytes() for p in MODEL_DIR.glob("*.json")} == before


def test_write_needs_the_table():
    with pytest.raises(SystemExit, match='"OosPrediction" does not exist'):
        write_predictions(create_engine("sqlite://"), pd.DataFrame(), "v")
