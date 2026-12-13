"""
Entry & Exit Engine — derives trade setup analysis from OHLCV price history.

Computes: support/resistance levels, ATR, entry patterns (Breakout/Pullback/
Base Building), position sizing, exit levels, and thesis status.
"""
from __future__ import annotations

from app.providers.base import PriceBar


# ---------------------------------------------------------------------------
# Private helpers
# ---------------------------------------------------------------------------

def _sma(series: list[float], period: int) -> float | None:
    if len(series) < period:
        return None
    return sum(series[-period:]) / period


def _rsi(bars: list[PriceBar], period: int = 14) -> float | None:
    closes = [b.adjusted_close for b in bars]
    if len(closes) < period + 1:
        return None
    deltas = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    gains = [max(d, 0.0) for d in deltas]
    losses = [abs(min(d, 0.0)) for d in deltas]
    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period
    for g, lo in zip(gains[period:], losses[period:]):
        avg_gain = (avg_gain * (period - 1) + g) / period
        avg_loss = (avg_loss * (period - 1) + lo) / period
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return 100.0 - (100.0 / (1.0 + rs))


def _atr(bars: list[PriceBar], period: int = 14) -> float | None:
    """Wilder's Average True Range."""
    if len(bars) < period + 1:
        return None
    trs: list[float] = []
    for i in range(1, len(bars)):
        high = bars[i].high
        low = bars[i].low
        prev_close = bars[i - 1].adjusted_close
        trs.append(max(high - low, abs(high - prev_close), abs(low - prev_close)))
    # Simple average for seed, then Wilder's smoothing
    atr = sum(trs[:period]) / period
    for tr in trs[period:]:
        atr = (atr * (period - 1) + tr) / period
    return atr


def _swing_levels(
    bars: list[PriceBar],
    lookback: int = 60,
    confirm: int = 2,
) -> tuple[list[float], list[float]]:
    """
    Return (resistance_levels, support_levels) from swing highs/lows.
    A swing high at index i: bars[i].high is the max in [i-confirm … i+confirm].
    A swing low at index i: bars[i].low is the min in [i-confirm … i+confirm].
    """
    n = len(bars)
    if n < confirm * 2 + 1:
        return [], []

    highs = [b.high for b in bars]
    lows = [b.low for b in bars]

    resistance: list[float] = []
    support: list[float] = []

    start = max(confirm, n - lookback - confirm)
    end = n - confirm

    for i in range(start, end):
        window_h = highs[i - confirm : i + confirm + 1]
        if highs[i] >= max(window_h):
            resistance.append(highs[i])
        window_l = lows[i - confirm : i + confirm + 1]
        if lows[i] <= min(window_l):
            support.append(lows[i])

    return resistance, support


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------

def compute_entry_exit(
    bars: list[PriceBar],
    score: float,
    portfolio_value: float = 100_000.0,
    risk_pct: float = 0.01,
) -> dict:
    """
    Return a complete entry/exit analysis dict from the given price bars.
    Falls back to a minimal result when there are fewer than 30 bars.
    """
    if len(bars) < 30:
        return _empty_result()

    closes = [b.adjusted_close for b in bars]
    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    n = len(bars)

    current_price = closes[-1]

    ma_20 = _sma(closes, 20)
    ma_50 = _sma(closes, 50)
    ma_200 = _sma(closes, 200)
    rsi_14 = _rsi(bars, 14)
    atr = _atr(bars, 14)
    atr_pct = (atr / current_price * 100) if (atr and current_price > 0) else None

    high_52w = max(highs[-252:]) if n >= 252 else max(highs)
    low_52w = min(lows[-252:]) if n >= 252 else min(lows)

    resistance_lvls, support_lvls = _swing_levels(bars, lookback=80, confirm=2)

    # Closest resistance above and support below current price
    above = [r for r in resistance_lvls if r > current_price * 1.001]
    below = [s for s in support_lvls if s < current_price * 0.999]
    key_resistance = min(above) if above else high_52w
    key_support = max(below) if below else low_52w

    above_ma50 = ma_50 is not None and current_price > ma_50
    above_ma200 = ma_200 is not None and current_price > ma_200

    # ── Entry patterns ────────────────────────────────────────────────────────
    entries: list[dict] = []

    # Breakout: price within 3% below resistance, RSI 50–75, above MA50
    if key_resistance is not None:
        pct_from_res = (key_resistance - current_price) / key_resistance * 100
        if (
            -1.0 <= pct_from_res <= 3.0
            and rsi_14 is not None and 50 <= rsi_14 <= 75
            and above_ma50
        ):
            invalidation = key_support if key_support else current_price * 0.92
            risk_per_share = current_price - invalidation
            entries.append({
                "type": "Breakout",
                "description": "Price approaching resistance with bullish momentum",
                "entry_low": round(current_price, 2),
                "entry_high": round(key_resistance * 1.005, 2),
                "invalidation": round(invalidation, 2),
                "risk_pct": round(risk_per_share / current_price * 100, 1) if risk_per_share > 0 else None,
                "conditions": [
                    f"Price within {pct_from_res:.1f}% of resistance (${key_resistance:.2f})",
                    f"RSI {rsi_14:.1f} in bullish zone (50–75)",
                    "Price above 50-day moving average",
                ],
            })

    # Pullback: above MA200, within 8% of MA50, 5–20% below recent swing high
    if above_ma200 and ma_50 is not None:
        swing_high_20 = max(highs[-20:]) if n >= 20 else max(highs)
        pct_below_swing = (swing_high_20 - current_price) / swing_high_20 * 100
        pct_from_ma50 = abs(current_price - ma_50) / ma_50 * 100

        if 5.0 <= pct_below_swing <= 20.0 and pct_from_ma50 <= 8.0:
            invalidation = ma_200 if ma_200 else current_price * 0.88
            entries.append({
                "type": "Pullback",
                "description": "Healthy retracement to moving average support in an uptrend",
                "entry_low": round(ma_50 * 0.99, 2),
                "entry_high": round(ma_50 * 1.02, 2),
                "invalidation": round(invalidation, 2),
                "risk_pct": round((current_price - invalidation) / current_price * 100, 1),
                "conditions": [
                    f"Price above 200-day moving average (${ma_200:.2f})" if ma_200 else "Price above 200-day MA",
                    f"{pct_below_swing:.1f}% below recent swing high (${swing_high_20:.2f})",
                    f"Near 50-day moving average support (${ma_50:.2f})",
                ],
            })

    # Base Building: 20-bar range < 10%, above MA200
    if n >= 20 and above_ma200:
        recent_high = max(highs[-20:])
        recent_low = min(lows[-20:])
        range_pct = (recent_high - recent_low) / recent_low * 100 if recent_low > 0 else 100
        if range_pct < 10.0:
            invalidation = recent_low * 0.98
            entries.append({
                "type": "Base Building",
                "description": "Tight consolidation above support — potential breakout forming",
                "entry_low": round(current_price * 0.99, 2),
                "entry_high": round(recent_high * 1.02, 2),
                "invalidation": round(invalidation, 2),
                "risk_pct": round((current_price - invalidation) / current_price * 100, 1),
                "conditions": [
                    f"20-day price range is tight ({range_pct:.1f}%, below 10%)",
                    "Price above 200-day moving average",
                    f"Base low support at ${recent_low:.2f}",
                ],
            })

    # ── Position sizing ───────────────────────────────────────────────────────
    if entries:
        entry_price = entries[0]["entry_low"]
        invalidation_price = entries[0]["invalidation"]
    else:
        entry_price = current_price
        invalidation_price = current_price - (atr * 2) if atr else current_price * 0.92

    dollar_risk = portfolio_value * risk_pct
    price_risk = max(entry_price - invalidation_price, 0.01)
    raw_size = dollar_risk / price_risk
    max_shares = (portfolio_value * 0.20) / entry_price if entry_price > 0 else 0
    suggested_shares = max(0, int(min(raw_size, max_shares)))
    dollar_position = suggested_shares * entry_price
    allocation_pct = (dollar_position / portfolio_value * 100) if portfolio_value > 0 else 0

    position_sizing = {
        "portfolio_value": portfolio_value,
        "risk_pct": risk_pct,
        "dollar_risk": round(dollar_risk, 2),
        "entry_price": round(entry_price, 2),
        "invalidation_price": round(invalidation_price, 2),
        "price_risk_per_share": round(price_risk, 2),
        "suggested_shares": suggested_shares,
        "dollar_position": round(dollar_position, 2),
        "allocation_pct": round(allocation_pct, 1),
        "max_shares_20pct_rule": int(max_shares),
    }

    # ── Exit levels ───────────────────────────────────────────────────────────
    exit_levels: dict = {}
    if atr:
        atr_stop_price = current_price - atr * 2
        high_22 = max(highs[-22:]) if n >= 22 else current_price
        chandelier_price = high_22 - atr * 3
        trailing_price = current_price * 0.92

        def _pct(price: float) -> float:
            return round((price - current_price) / current_price * 100, 1)

        exit_levels = {
            "atr_stop": {
                "price": round(atr_stop_price, 2),
                "description": "Current price minus 2× ATR — initial hard stop loss",
                "pct_from_current": _pct(atr_stop_price),
            },
            "chandelier_exit": {
                "price": round(chandelier_price, 2),
                "description": "22-day high minus 3× ATR — trailing stop for trend followers",
                "pct_from_current": _pct(chandelier_price),
            },
            "trailing_stop_8pct": {
                "price": round(trailing_price, 2),
                "description": "8% trailing stop from current price",
                "pct_from_current": _pct(trailing_price),
            },
            "ma50_violation": {
                "price": round(ma_50, 2) if ma_50 else None,
                "description": "Exit if price closes below the 50-day moving average",
                "pct_from_current": _pct(ma_50) if ma_50 else None,
            },
        }

    # ── Thesis status ─────────────────────────────────────────────────────────
    if ma_50 is not None and ma_200 is not None:
        near_ma50 = abs(current_price - ma_50) / ma_50 < 0.03

        if above_ma50 and score > 60:
            thesis = ("Intact", "green",
                      "Price above 50-day moving average with strong momentum score. Trend is healthy.")
        elif (near_ma50 or not above_ma50) and 45 <= score <= 60:
            thesis = ("Under Review", "yellow",
                      "Price near or testing the 50-day moving average. Monitor closely for resolution.")
        elif not above_ma50 and 30 <= score < 45:
            thesis = ("Weakening", "orange",
                      "Price below 50-day moving average with deteriorating momentum. Consider reducing exposure.")
        elif not above_ma200 and score < 30:
            thesis = ("Broken", "red",
                      "Price below 200-day moving average with weak momentum. Risk/reward is unfavorable.")
        else:
            thesis = ("Under Review", "yellow",
                      "Mixed technical signals. Evaluate position size and risk carefully.")
    else:
        thesis = ("Under Review", "yellow",
                  "Insufficient price history to determine trend status.")

    thesis_status, thesis_color, thesis_description = thesis

    return {
        "current_price": round(current_price, 2),
        "atr_14": round(atr, 2) if atr else None,
        "atr_pct": round(atr_pct, 2) if atr_pct else None,
        "ma_20": round(ma_20, 2) if ma_20 else None,
        "ma_50": round(ma_50, 2) if ma_50 else None,
        "ma_200": round(ma_200, 2) if ma_200 else None,
        "high_52w": round(high_52w, 2),
        "low_52w": round(low_52w, 2),
        "key_resistance": round(key_resistance, 2) if key_resistance else None,
        "key_support": round(key_support, 2) if key_support else None,
        "thesis_status": thesis_status,
        "thesis_color": thesis_color,
        "thesis_description": thesis_description,
        "entries": entries,
        "position_sizing": position_sizing,
        "exit_levels": exit_levels,
    }


def _empty_result() -> dict:
    return {
        "current_price": None,
        "atr_14": None,
        "atr_pct": None,
        "ma_20": None,
        "ma_50": None,
        "ma_200": None,
        "high_52w": None,
        "low_52w": None,
        "key_resistance": None,
        "key_support": None,
        "thesis_status": "Under Review",
        "thesis_color": "yellow",
        "thesis_description": "Insufficient price history for analysis.",
        "entries": [],
        "position_sizing": None,
        "exit_levels": {},
    }
