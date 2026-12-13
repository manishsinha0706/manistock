from dataclasses import dataclass, field


@dataclass
class ScoreBreakdown:
    price_momentum_score: float
    relative_strength_score: float
    trend_quality_score: float
    volume_confirmation_score: float
    base_score: float
    penalties: list[dict]
    final_score: float
    momentum_classification: str
    risk_classification: str
    fundamental_score: float = 50.0


def compute_score(
    returns: dict[str, float | None],
    indicators: dict[str, float | None],
    fundamental_score: float | None = None,
) -> ScoreBreakdown:
    """
    Produce a 0-100 composite momentum score.

    Technical (75%): four 25-point components minus penalties → 0-100.
    Fundamental (25%): passed in from the FMP cache; defaults to 50 (neutral)
    when not available.

    Final = 0.75 × technical_score + 0.25 × fundamental_score
    """
    pm = _price_momentum(returns)
    rs = _relative_strength(indicators.get("rsi_14"))
    tq = _trend_quality(indicators)
    vc = _volume_confirmation(indicators.get("relative_volume"))

    base = pm + rs + tq + vc
    penalties = _penalties(returns, indicators)
    penalty_total = sum(p["value"] for p in penalties)
    technical_final = max(0.0, min(100.0, base + penalty_total))

    fs = fundamental_score if fundamental_score is not None else 50.0
    final = max(0.0, min(100.0, 0.75 * technical_final + 0.25 * fs))

    return ScoreBreakdown(
        price_momentum_score=round(pm, 2),
        relative_strength_score=round(rs, 2),
        trend_quality_score=round(tq, 2),
        volume_confirmation_score=round(vc, 2),
        base_score=round(base, 2),
        penalties=penalties,
        final_score=round(final, 2),
        momentum_classification=_classify_momentum(final),
        risk_classification=_classify_risk(indicators.get("volatility_annualized")),
        fundamental_score=round(fs, 2),
    )


# ---------------------------------------------------------------------------
# Component scorers (0-25 each)
# ---------------------------------------------------------------------------

def _price_momentum(returns: dict[str, float | None]) -> float:
    r1m = returns.get("return_1m") or 0.0
    r3m = returns.get("return_3m") or 0.0
    r6m = returns.get("return_6m") or 0.0
    r12m = returns.get("return_12m_ex_last_month") or 0.0

    # More weight on recent periods for a momentum-skewed signal
    weighted = 0.30 * r1m + 0.25 * r3m + 0.25 * r6m + 0.20 * r12m

    # +50% blended annual return → full 25 pts; negative → 0
    return min(25.0, max(0.0, (weighted / 0.50) * 25.0))


def _relative_strength(rsi: float | None) -> float:
    if rsi is None:
        return 12.5  # neutral if no data
    if rsi < 30:
        return 5.0   # deeply oversold — momentum absent
    if rsi < 50:
        return 10.0  # below neutral
    if rsi <= 70:
        # Linear 12.5 → 25 in the healthy momentum zone
        return 12.5 + (rsi - 50) / 20.0 * 12.5
    return 22.0  # overbought: strong but risk of reversal (penalised separately)


def _trend_quality(indicators: dict[str, float | None]) -> float:
    ma20 = indicators.get("ma_20")
    ma50 = indicators.get("ma_50")
    ma200 = indicators.get("ma_200")
    pct_below = indicators.get("pct_below_52w_high")

    score = 0.0

    # Golden cross structure: MA50 > MA200 (+8 pts)
    if ma50 is not None and ma200 is not None and ma50 > ma200:
        score += 8.0

    # Short-term above medium-term: MA20 > MA50 (+7 pts)
    if ma20 is not None and ma50 is not None and ma20 > ma50:
        score += 7.0

    # Within 10 % of 52-week high (+5 pts) — near-highs breakout territory
    if pct_below is not None and pct_below <= 10.0:
        score += 5.0

    # Within 25 % of 52-week high (+5 pts) — general strength
    if pct_below is not None and pct_below <= 25.0:
        score += 5.0

    return min(25.0, score)


def _volume_confirmation(relative_volume: float | None) -> float:
    if relative_volume is None:
        return 12.5  # neutral
    if relative_volume >= 2.0:
        return 25.0
    if relative_volume >= 1.5:
        return 20.0
    if relative_volume >= 1.0:
        return 15.0
    if relative_volume >= 0.7:
        return 10.0
    return 5.0


# ---------------------------------------------------------------------------
# Penalty logic
# ---------------------------------------------------------------------------

def _penalties(
    returns: dict[str, float | None],
    indicators: dict[str, float | None],
) -> list[dict]:
    out: list[dict] = []

    ma50 = indicators.get("ma_50")
    ma200 = indicators.get("ma_200")
    rsi = indicators.get("rsi_14")
    pct_below = indicators.get("pct_below_52w_high")
    vol = indicators.get("volatility_annualized")
    r1m = returns.get("return_1m")

    if ma50 is not None and ma200 is not None and ma50 < ma200:
        out.append({"name": "below_200d_ma", "value": -8})

    if rsi is not None and rsi > 80:
        out.append({"name": "overbought_rsi", "value": -5})

    if pct_below is not None and pct_below > 30:
        out.append({"name": "far_from_52w_high", "value": -6})

    if r1m is not None and r1m < -0.10:
        out.append({"name": "recent_drawdown", "value": -7})

    if vol is not None and vol > 60:
        out.append({"name": "high_volatility", "value": -4})

    return out


# ---------------------------------------------------------------------------
# Classifications
# ---------------------------------------------------------------------------

def _classify_momentum(score: float) -> str:
    if score >= 75:
        return "Strong Momentum"
    if score >= 55:
        return "Moderate Momentum"
    if score >= 35:
        return "Weak Momentum"
    return "No Momentum"


def _classify_risk(volatility: float | None) -> str:
    if volatility is None:
        return "Unknown"
    if volatility < 20:
        return "Low"
    if volatility < 40:
        return "Moderate"
    if volatility < 60:
        return "High"
    return "Very High"
