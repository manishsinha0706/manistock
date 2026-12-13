"""
Ticker search API — GET /api/search/tickers?q={query}&country={US|IN}

Returns up to 8 matching tickers from the curated SP500/NDX (US) or
NIFTY50 (IN) universe.  Ticker-symbol matches are returned instantly;
company-name matches are served from the Redis info cache (24 h TTL).
"""

import json
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

import redis as _redis
import yfinance as yf
from fastapi import APIRouter

from app.config import get_settings
from app.providers.yfinance_provider import (
    NDX_TICKERS,
    NIFTY50_TICKERS,
    SP500_TICKERS,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/search", tags=["search"])

_INFO_TTL = 86_400  # 24 hours

_EXCHANGE_MAP: dict[str, str] = {
    "NMS": "NASDAQ", "NGM": "NASDAQ", "NCM": "NASDAQ",
    "NYQ": "NYSE",   "PCX": "NYSE",
    "ASE": "AMEX",   "BTS": "BATS",
}


def _normalise_exchange(raw: str | None) -> str:
    if not raw:
        return "UNKNOWN"
    return _EXCHANGE_MAP.get(raw.upper(), raw.upper())


def _redis_client() -> _redis.Redis:  # type: ignore[type-arg]
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


def _info_cache_key(ticker: str) -> str:
    return f"ticker_info:v1:{ticker}"


# ---------------------------------------------------------------------------
# Public cache helpers — also imported by hot_now.py
# ---------------------------------------------------------------------------

def get_cached_ticker_info(ticker: str) -> dict[str, Any] | None:
    """Read ticker info from Redis. Returns None if not cached."""
    try:
        raw = _redis_client().get(_info_cache_key(ticker))
        if raw:
            return json.loads(raw)
    except Exception:
        pass
    return None


def fetch_and_cache_ticker_info(ticker: str) -> dict[str, Any] | None:
    """Fetch info from yfinance and write to Redis. Returns None on failure."""
    try:
        info = yf.Ticker(ticker).info
        if not info or info.get("quoteType") is None:
            return None
        result: dict[str, Any] = {
            "company": info.get("longName") or info.get("shortName") or ticker,
            "exchange": _normalise_exchange(info.get("exchange")),
            "sector": info.get("sector"),
            "industry": info.get("industry"),
            "market_cap": info.get("marketCap"),
        }
        try:
            _redis_client().setex(_info_cache_key(ticker), _INFO_TTL, json.dumps(result))
        except Exception:
            pass
        return result
    except Exception:
        logger.debug("Could not fetch info for %s", ticker)
        return None


def get_or_fetch_ticker_info(ticker: str) -> dict[str, Any] | None:
    """Return cached info if available, otherwise fetch from yfinance and cache."""
    cached = get_cached_ticker_info(ticker)
    if cached is not None:
        return cached
    return fetch_and_cache_ticker_info(ticker)


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------

@router.get("/tickers")
async def search_tickers(q: str = "", country: str = "US") -> list[dict[str, Any]]:
    """
    Search tickers by symbol or company name.

    Phase 1 — ticker-symbol substring match:
      Instant; for matched tickers, info is fetched in parallel (max 5
      concurrent yfinance calls) and cached in Redis for 24 h.

    Phase 2 — company-name substring match:
      Uses Redis cache only.  Results improve as the cache warms up from
      prior lookups and scans.
    """
    q = q.strip()
    if len(q) < 2:
        return []

    q_lower = q.lower()
    country_upper = country.upper()

    if country_upper == "IN":
        universe = NIFTY50_TICKERS
        default_exchange = "NSE"
    else:
        universe = list(dict.fromkeys(SP500_TICKERS + NDX_TICKERS))
        default_exchange = "NASDAQ"

    # ── Phase 1: ticker symbol matches ──────────────────────────────────────
    ticker_matches = [
        t for t in universe
        if q_lower in t.split(".")[0].lower()
    ]

    # Fetch info for matched tickers in parallel (caches them for future calls)
    info_map: dict[str, dict[str, Any] | None] = {}
    if ticker_matches:
        with ThreadPoolExecutor(max_workers=5) as pool:
            futures = {
                pool.submit(get_or_fetch_ticker_info, t): t
                for t in ticker_matches[:20]
            }
            for future in as_completed(futures):
                t = futures[future]
                try:
                    info_map[t] = future.result()
                except Exception:
                    info_map[t] = None

    seen: set[str] = set()
    results: list[dict[str, Any]] = []

    for ticker in ticker_matches:
        info = info_map.get(ticker)
        display = ticker.split(".")[0]
        results.append({
            "ticker": ticker,
            "company": info.get("company", display) if info else display,
            "exchange": info.get("exchange", default_exchange) if info else default_exchange,
        })
        seen.add(ticker)
        if len(results) >= 8:
            break

    # ── Phase 2: company-name matches from cache only ───────────────────────
    if len(results) < 8:
        for ticker in universe:
            if ticker in seen:
                continue
            info = get_cached_ticker_info(ticker)
            if info and q_lower in (info.get("company") or "").lower():
                results.append({
                    "ticker": ticker,
                    "company": info["company"],
                    "exchange": info.get("exchange", default_exchange),
                })
                seen.add(ticker)
                if len(results) >= 8:
                    break

    return results[:8]
