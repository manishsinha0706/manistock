"""
Market regime engine.

Classifies the current market environment into one of six states by combining:
  1. SPY position relative to its 50d and 200d moving averages
  2. Market breadth — % of SP500 universe stocks above their 200d MA

Results are cached in Redis for 1 hour so repeated scanner calls are instant.
"""

import json
import logging
from datetime import date, datetime, timedelta, timezone

import redis

from app.config import get_settings
from app.engine.indicators import compute_indicators
from app.providers.factory import get_market_data_provider

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

_CACHE_KEY = "ymani:regime:v1"
_CACHE_TTL = 3600          # 1 hour
_HISTORY_DAYS = 500        # calendar days pulled per ticker for MA200 coverage
_INDEX_TICKERS = ["SPY", "QQQ", "IWM"]

REGIME_MIN_SCORES: dict[str, int] = {
    "Strong Risk-On": 65,
    "Risk-On": 65,
    "Constructive": 70,
    "Mixed": 75,
    "Risk-Off": 80,
    "Severe Correction": 80,
}

REGIME_COLOR: dict[str, str] = {
    "Strong Risk-On": "green",
    "Risk-On": "green",
    "Constructive": "blue",
    "Mixed": "yellow",
    "Risk-Off": "red",
    "Severe Correction": "red",
}

REGIME_DESCRIPTION: dict[str, str] = {
    "Strong Risk-On": (
        "Broad uptrend with strong participation — ideal conditions for "
        "momentum strategies."
    ),
    "Risk-On": (
        "Market in an uptrend with healthy breadth. Favour long momentum "
        "positions."
    ),
    "Constructive": (
        "Uptrend intact but breadth is narrowing. Be selective; raise the "
        "quality bar."
    ),
    "Mixed": (
        "Trend is unclear — MA signals mixed and breadth weak. Tighten "
        "entry criteria."
    ),
    "Risk-Off": (
        "Market is below its 200-day MA. High caution; only the highest- "
        "quality setups."
    ),
    "Severe Correction": (
        "Broad market breakdown. Minimal exposure recommended."
    ),
}


# ---------------------------------------------------------------------------
# Public interface
# ---------------------------------------------------------------------------

def compute_regime_cached() -> dict:
    """Return the cached regime, computing fresh if the cache is cold."""
    client = _redis()
    raw = client.get(_CACHE_KEY)
    if raw:
        data = json.loads(raw)
        data["cached"] = True
        return data

    result = _compute_fresh()
    client.setex(_CACHE_KEY, _CACHE_TTL, json.dumps(result))
    result["cached"] = False
    return result


# ---------------------------------------------------------------------------
# Core computation (runs in a thread via asyncio.to_thread)
# ---------------------------------------------------------------------------

def _compute_fresh() -> dict:
    provider = get_market_data_provider()
    today = date.today()
    start = today - timedelta(days=_HISTORY_DAYS)

    # ── Index trends ─────────────────────────────────────────────────────────
    indices = []
    spy_above_ma50: bool | None = None
    spy_above_ma200: bool | None = None

    for symbol in _INDEX_TICKERS:
        bars = provider.get_historical_prices(symbol, start, today)
        if not bars:
            indices.append(_null_index(symbol))
            continue

        ind = compute_indicators(bars)
        close = bars[-1].adjusted_close
        ma50 = ind.get("ma_50")
        ma200 = ind.get("ma_200")

        above50 = (close > ma50) if ma50 else None
        above200 = (close > ma200) if ma200 else None
        pct_from_50 = ((close - ma50) / ma50 * 100) if ma50 else None
        pct_from_200 = ((close - ma200) / ma200 * 100) if ma200 else None

        if symbol == "SPY":
            spy_above_ma50 = above50
            spy_above_ma200 = above200

        indices.append({
            "ticker": symbol,
            "close": round(close, 2),
            "ma_50": round(ma50, 2) if ma50 else None,
            "ma_200": round(ma200, 2) if ma200 else None,
            "above_ma_50": above50,
            "above_ma_200": above200,
            "pct_from_ma_50": round(pct_from_50, 2) if pct_from_50 is not None else None,
            "pct_from_ma_200": round(pct_from_200, 2) if pct_from_200 is not None else None,
        })

    # ── Market breadth — % of universe stocks above their 200d MA ───────────
    breadth_pct = _compute_breadth(provider, start, today)

    # ── Classify ─────────────────────────────────────────────────────────────
    regime = _classify(spy_above_ma50, spy_above_ma200, breadth_pct)

    return {
        "regime": regime,
        "color": REGIME_COLOR[regime],
        "description": REGIME_DESCRIPTION[regime],
        "effective_min_score": REGIME_MIN_SCORES[regime],
        "pct_stocks_above_200d_ma": round(breadth_pct, 1) if breadth_pct is not None else None,
        "indices": indices,
        "computed_at": datetime.now(timezone.utc).isoformat(),
    }


def _compute_breadth(provider, start: date, today: date) -> float | None:
    """Return the % of SP500 universe stocks whose close is above their 200d MA."""
    tickers = provider.get_universe_tickers("SP500")
    if not tickers:
        return None

    above = 0
    total = 0
    for ticker in tickers:
        bars = provider.get_historical_prices(ticker, start, today)
        if not bars:
            continue
        ind = compute_indicators(bars)
        ma200 = ind.get("ma_200")
        if ma200 is None:
            continue
        total += 1
        if bars[-1].adjusted_close > ma200:
            above += 1

    return (above / total * 100) if total > 0 else None


def _classify(
    spy_above_ma50: bool | None,
    spy_above_ma200: bool | None,
    breadth_pct: float | None,
) -> str:
    bp = breadth_pct if breadth_pct is not None else 50.0  # neutral assumption

    # SPY data not available — classify from breadth alone
    if spy_above_ma200 is None:
        if bp >= 70:
            return "Strong Risk-On"
        if bp >= 50:
            return "Risk-On"
        if bp >= 35:
            return "Constructive"
        if bp >= 20:
            return "Mixed"
        return "Risk-Off"

    # Full classification
    if spy_above_ma200 and spy_above_ma50 and bp >= 70:
        return "Strong Risk-On"
    if spy_above_ma200 and spy_above_ma50 and bp >= 50:
        return "Risk-On"
    if spy_above_ma200 and bp >= 35:
        return "Constructive"
    if spy_above_ma200 and bp >= 20:
        return "Mixed"
    if not spy_above_ma200 and bp >= 20:
        return "Risk-Off"
    return "Severe Correction"


def _null_index(symbol: str) -> dict:
    return {
        "ticker": symbol,
        "close": 0.0,
        "ma_50": None,
        "ma_200": None,
        "above_ma_50": None,
        "above_ma_200": None,
        "pct_from_ma_50": None,
        "pct_from_ma_200": None,
    }


def _redis() -> redis.Redis:
    return redis.Redis.from_url(get_settings().redis_url, decode_responses=True)
