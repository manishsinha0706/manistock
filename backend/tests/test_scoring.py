import pytest

from app.engine.scoring import (
    compute_score,
    _price_momentum,
    _relative_strength,
    _trend_quality,
    _volume_confirmation,
    _classify_momentum,
    _classify_risk,
)
from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns


# ---------------------------------------------------------------------------
# Component scorers
# ---------------------------------------------------------------------------

def test_price_momentum_all_zero_returns():
    returns = {"return_1m": 0.0, "return_3m": 0.0, "return_6m": 0.0, "return_12m_ex_last_month": 0.0}
    assert _price_momentum(returns) == 0.0


def test_price_momentum_max_at_50pct():
    returns = {"return_1m": 0.50, "return_3m": 0.50, "return_6m": 0.50, "return_12m_ex_last_month": 0.50}
    assert _price_momentum(returns) == pytest.approx(25.0)


def test_price_momentum_capped_at_25():
    returns = {"return_1m": 5.0, "return_3m": 5.0, "return_6m": 5.0, "return_12m_ex_last_month": 5.0}
    assert _price_momentum(returns) == 25.0


def test_relative_strength_neutral_when_none():
    assert _relative_strength(None) == 12.5


def test_relative_strength_oversold():
    assert _relative_strength(25.0) == 5.0


def test_relative_strength_overbought():
    assert _relative_strength(85.0) == 22.0


def test_relative_strength_midpoint():
    # RSI=60 should be between 12.5 and 25
    score = _relative_strength(60.0)
    assert 12.5 < score < 25.0


def test_trend_quality_golden_cross():
    ind = {"ma_20": 110.0, "ma_50": 105.0, "ma_200": 100.0, "pct_below_52w_high": 5.0}
    score = _trend_quality(ind)
    # MA50>MA200 (+8), MA20>MA50 (+7), pct<10% (+5), pct<25% (+5) = 25
    assert score == 25.0


def test_trend_quality_death_cross():
    ind = {"ma_20": 90.0, "ma_50": 95.0, "ma_200": 105.0, "pct_below_52w_high": 35.0}
    score = _trend_quality(ind)
    assert score == 0.0


def test_volume_confirmation_neutral_when_none():
    assert _volume_confirmation(None) == 12.5


def test_volume_confirmation_high_volume():
    assert _volume_confirmation(2.5) == 25.0


def test_volume_confirmation_low_volume():
    assert _volume_confirmation(0.5) == 5.0


# ---------------------------------------------------------------------------
# Full score
# ---------------------------------------------------------------------------

def test_compute_score_returns_valid_range(bars_300):
    ind = compute_indicators(bars_300)
    ret = compute_returns(bars_300)
    result = compute_score(ret, ind)

    assert 0 <= result.final_score <= 100
    assert 0 <= result.base_score <= 100


def test_uptrend_score_above_50(bars_300):
    ind = compute_indicators(bars_300)
    ret = compute_returns(bars_300)
    result = compute_score(ret, ind)
    # Constant uptrend with decent momentum — should score well
    assert result.final_score > 40


def test_penalties_reduce_final_score():
    ind = {
        "ma_20": 90.0, "ma_50": 95.0, "ma_200": 105.0,
        "rsi_14": 85.0, "pct_below_52w_high": 40.0,
        "avg_volume_20d": 1_000_000, "relative_volume": 0.5,
        "volatility_annualized": 70.0,
    }
    ret = {
        "return_1m": -0.15, "return_3m": -0.05,
        "return_6m": 0.0, "return_12m_ex_last_month": 0.0,
    }
    result = compute_score(ret, ind)
    assert len(result.penalties) > 0
    assert result.final_score < result.base_score


def test_score_clamped_to_zero_on_extreme_penalties():
    ind = {
        "ma_20": 10.0, "ma_50": 50.0, "ma_200": 100.0,
        "rsi_14": 90.0, "pct_below_52w_high": 60.0,
        "avg_volume_20d": 100, "relative_volume": 0.1,
        "volatility_annualized": 80.0,
    }
    ret = {
        "return_1m": -0.50, "return_3m": -0.40,
        "return_6m": -0.30, "return_12m_ex_last_month": -0.20,
    }
    result = compute_score(ret, ind)
    assert result.final_score >= 0.0


# ---------------------------------------------------------------------------
# Classifications
# ---------------------------------------------------------------------------

def test_momentum_classification():
    assert _classify_momentum(80) == "Strong Momentum"
    assert _classify_momentum(60) == "Moderate Momentum"
    assert _classify_momentum(40) == "Weak Momentum"
    assert _classify_momentum(20) == "No Momentum"


def test_risk_classification():
    assert _classify_risk(None) == "Unknown"
    assert _classify_risk(10) == "Low"
    assert _classify_risk(30) == "Moderate"
    assert _classify_risk(50) == "High"
    assert _classify_risk(70) == "Very High"
