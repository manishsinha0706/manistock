"""
Sector rankings engine.

Scores every ticker in the requested universe, groups by sector,
and returns a ranked list from strongest to weakest average momentum score.
Results are cached in Redis for 1 hour.

Sector lookup priority:
  1. Redis profile cache (ymani:profile:v1:{ticker}) — populated by the scanner
  2. yfinance Ticker.info fallback — used when the scanner hasn't run yet
"""

import json
import logging
from datetime import date, timedelta

import redis
import yfinance as yf

from app.config import get_settings
from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.factory import get_market_data_provider

logger = logging.getLogger(__name__)

_CACHE_TTL = 3600
_HISTORY_DAYS = 500


# ---------------------------------------------------------------------------
# Dynamic sector lookup
# ---------------------------------------------------------------------------

def get_ticker_sector(ticker: str) -> str | None:
    """
    Return the GICS sector for a ticker.

    Checks Redis profile cache first (populated by the scanner on every scan
    run).  Falls back to a live yfinance lookup when the cache is cold.
    Returns None when the sector cannot be determined.
    """
    rc = _redis()
    raw = rc.get(f"ymani:profile:v1:{ticker.upper()}")
    if raw:
        try:
            profile = json.loads(raw)
            sector = profile.get("sector")
            if sector:
                return sector
        except Exception:
            pass

    # Fallback: single yfinance call (only reached when cache is cold)
    try:
        info = yf.Ticker(ticker).info
        return info.get("sector") or None
    except Exception:
        logger.debug("yfinance sector lookup failed for %s", ticker)
        return None


def _bulk_sectors_from_redis(tickers: list[str]) -> dict[str, str | None]:
    """
    Read Redis profiles for all tickers in one pipeline pass.
    Returns {ticker: sector_or_None}.
    """
    rc = _redis()
    pipe = rc.pipeline(transaction=False)
    for t in tickers:
        pipe.get(f"ymani:profile:v1:{t.upper()}")
    raws = pipe.execute()

    result: dict[str, str | None] = {}
    for ticker, raw in zip(tickers, raws):
        if raw:
            try:
                profile = json.loads(raw)
                result[ticker] = profile.get("sector") or None
                continue
            except Exception:
                pass
        result[ticker] = None
    return result


def get_sector_map(universe_tickers: list[str]) -> dict[str, list[str]]:
    """
    Dynamically group tickers by sector using cached profile data.
    No hardcoded mappings. Returns {sector_name: [ticker, ...]}.
    """
    sectors = _bulk_sectors_from_redis(universe_tickers)
    sector_map: dict[str, list[str]] = {}
    for ticker, sector in sectors.items():
        if sector:
            sector_map.setdefault(sector, []).append(ticker)
    return sector_map


# ---------------------------------------------------------------------------
# Cache-aware entry point
# ---------------------------------------------------------------------------

def compute_sectors_cached(universe: str) -> dict:
    """Return cached sector rankings, computing fresh if the cache is cold."""
    cache_key = f"ymani:sectors:v2:{universe}"
    client = _redis()
    raw = client.get(cache_key)
    if raw:
        data = json.loads(raw)
        data["cached"] = True
        return data

    result = _compute_fresh(universe)
    client.setex(cache_key, _CACHE_TTL, json.dumps(result))
    result["cached"] = False
    return result


def _compute_fresh(universe: str) -> dict:
    provider = get_market_data_provider()
    tickers = provider.get_universe_tickers(universe)
    today = date.today()
    start = today - timedelta(days=_HISTORY_DAYS)

    # Bulk-read all sectors from Redis in one pipeline pass — O(1) round-trips
    ticker_sectors = _bulk_sectors_from_redis(tickers)

    # For tickers with no cached sector, try a single yfinance call (sparse)
    # Cap at 20 to avoid blowing the timeout when Redis is cold
    _yf_attempts = 0
    for ticker, sector in list(ticker_sectors.items()):
        if sector is None and _yf_attempts < 20:
            ticker_sectors[ticker] = get_ticker_sector(ticker)
            _yf_attempts += 1

    # sector → list of (ticker, score, price, return_1d)
    sector_scores: dict[str, list[tuple[str, float, float, float | None]]] = {}

    for ticker in tickers:
        sector = ticker_sectors.get(ticker)
        if sector is None:
            continue

        bars = provider.get_historical_prices(ticker, start, today)
        if not bars:
            continue

        ind = compute_indicators(bars)
        ret = compute_returns(bars)
        score = compute_score(ret, ind)

        price = bars[-1].close if bars else 0.0
        return_1d: float | None = None
        if len(bars) >= 2 and bars[-2].close > 0:
            return_1d = round((bars[-1].close - bars[-2].close) / bars[-2].close, 5)

        sector_scores.setdefault(sector, []).append(
            (ticker, score.final_score, price, return_1d)
        )

    rankings = []
    for sector, entries in sector_scores.items():
        avg = sum(s for _, s, _, _ in entries) / len(entries)
        best = max(entries, key=lambda x: x[1])
        stocks_sorted = sorted(entries, key=lambda x: x[1], reverse=True)
        rankings.append({
            "sector": sector,
            "avg_score": round(avg, 2),
            "stock_count": len(entries),
            "top_ticker": best[0],
            "top_score": round(best[1], 2),
            "stocks": [
                {"ticker": t, "score": round(s, 2), "price": round(p, 2), "return_1d": r}
                for t, s, p, r in stocks_sorted
            ],
        })

    rankings.sort(key=lambda r: r["avg_score"], reverse=True)

    return {
        "as_of_date": today.isoformat(),
        "universe": universe,
        "top_3": rankings[:3],
        "bottom_3": rankings[-3:] if len(rankings) >= 3 else rankings,
        "all_sectors": rankings,
    }


def _redis() -> redis.Redis:  # type: ignore[type-arg]
    return redis.Redis.from_url(get_settings().redis_url, decode_responses=True)
