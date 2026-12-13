import math
import pytest

from app.engine.indicators import compute_indicators, _sma, _rsi


def test_empty_bars_all_none():
    result = compute_indicators([])
    for value in result.values():
        assert value is None


def test_too_few_bars_moving_averages_none(bars_10):
    result = compute_indicators(bars_10)
    assert result["ma_20"] is None
    assert result["ma_50"] is None
    assert result["ma_200"] is None


def test_ma20_computed_with_enough_bars(bars_300):
    result = compute_indicators(bars_300)
    assert result["ma_20"] is not None

    closes = [b.adjusted_close for b in bars_300]
    expected = sum(closes[-20:]) / 20
    assert abs(result["ma_20"] - expected) < 1e-4


def test_ma50_computed_with_enough_bars(bars_300):
    result = compute_indicators(bars_300)
    assert result["ma_50"] is not None

    closes = [b.adjusted_close for b in bars_300]
    expected = sum(closes[-50:]) / 50
    assert abs(result["ma_50"] - expected) < 1e-4


def test_rsi_is_within_bounds(bars_300):
    result = compute_indicators(bars_300)
    assert result["rsi_14"] is not None
    assert 0 <= result["rsi_14"] <= 100


def test_uptrend_rsi_above_50(bars_300):
    # Constant uptrend → gains dominate → RSI > 50
    result = compute_indicators(bars_300)
    assert result["rsi_14"] > 50


def test_pct_below_52w_high_nonnegative(bars_300):
    result = compute_indicators(bars_300)
    assert result["pct_below_52w_high"] is not None
    assert result["pct_below_52w_high"] >= 0


def test_uptrend_near_52w_high(bars_300):
    # Rising price should be near its 52-week high
    result = compute_indicators(bars_300)
    assert result["pct_below_52w_high"] < 5.0


def test_avg_volume_20d(bars_300):
    result = compute_indicators(bars_300)
    assert result["avg_volume_20d"] == 1_000_000.0


def test_relative_volume_is_one_for_constant_volume(bars_300):
    # Every bar has volume 1_000_000 so relative volume = 1
    result = compute_indicators(bars_300)
    assert abs(result["relative_volume"] - 1.0) < 1e-6


def test_volatility_positive(bars_300):
    result = compute_indicators(bars_300)
    assert result["volatility_annualized"] is not None
    assert result["volatility_annualized"] >= 0


def test_sma_basic():
    series = [1.0, 2.0, 3.0, 4.0, 5.0]
    assert _sma(series, 3) == pytest.approx(4.0)
    assert _sma(series, 5) == pytest.approx(3.0)
    assert _sma(series, 6) is None


def test_rsi_all_gains_returns_100():
    series = [float(i) for i in range(1, 30)]  # strictly increasing
    assert _rsi(series) == 100.0


def test_rsi_needs_period_plus_one_bars():
    assert _rsi([1.0] * 14) is None  # only 14 bars, need 15
    assert _rsi([1.0] * 15) is not None
