import math
import pytest

from app.engine.returns import compute_returns
from app.providers.base import PriceBar


def test_empty_bars_returns_all_none():
    result = compute_returns([])
    assert result["return_1m"] is None
    assert result["return_3m"] is None
    assert result["return_6m"] is None
    assert result["return_12m_ex_last_month"] is None


def test_too_few_bars_returns_none(bars_10):
    result = compute_returns(bars_10)
    assert result["return_1m"] is None
    assert result["return_3m"] is None


def test_positive_returns_with_uptrend(bars_300):
    result = compute_returns(bars_300)
    assert result["return_1m"] is not None
    assert result["return_3m"] is not None
    assert result["return_6m"] is not None
    assert result["return_12m_ex_last_month"] is not None

    # With +0.1% daily return, all period returns should be positive
    assert result["return_1m"] > 0
    assert result["return_3m"] > 0
    assert result["return_6m"] > 0
    assert result["return_12m_ex_last_month"] > 0


def test_longer_period_return_larger_than_shorter(bars_300):
    result = compute_returns(bars_300)
    # 6m return > 3m return > 1m return for monotonically rising price
    assert result["return_6m"] > result["return_3m"]
    assert result["return_3m"] > result["return_1m"]


def test_flat_price_returns_zero(bars_flat):
    result = compute_returns(bars_flat)
    for key in ("return_1m", "return_3m", "return_6m"):
        if result[key] is not None:
            assert abs(result[key]) < 1e-9


def test_return_1m_uses_21_bar_lookback(bars_300):
    result = compute_returns(bars_300)
    closes = [b.adjusted_close for b in bars_300]
    expected = (closes[-1] - closes[-22]) / closes[-22]
    assert abs(result["return_1m"] - expected) < 1e-9


def test_return_12m_ex_1m_skips_last_month(bars_300):
    result = compute_returns(bars_300)
    closes = [b.adjusted_close for b in bars_300]
    n = len(closes)
    expected = (closes[-(21 + 1)] - closes[-(252 + 1)]) / closes[-(252 + 1)]
    assert abs(result["return_12m_ex_last_month"] - expected) < 1e-9
