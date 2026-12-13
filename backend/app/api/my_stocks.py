import asyncio
import json
import logging
import time
from datetime import date, timedelta

import redis as _redis
import yfinance as yf
from yfinance.exceptions import YFRateLimitError
from fastapi import APIRouter, HTTPException, Query

from app.config import get_settings
from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.yfinance_provider import YFinanceMarketDataProvider

router = APIRouter(prefix="/lookup", tags=["my-stocks"])
logger = logging.getLogger(__name__)

_HISTORY_DAYS = 500
_LOOKUP_CACHE_TTL = 86_400   # 24 hours — full lookup result (score + price)
_PROFILE_CACHE_TTL = 3_600   # 1 hour  — lightweight result written by scanner


# ---------------------------------------------------------------------------
# Redis helpers
# ---------------------------------------------------------------------------

def _redis_client() -> _redis.Redis:  # type: ignore[type-arg]
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


def _lookup_key(ticker: str) -> str:
    return f"ymani:lookup:v1:{ticker.upper()}"


def _profile_key(ticker: str) -> str:
    return f"ymani:profile:v1:{ticker.upper()}"


def _get_cached(key: str) -> dict | None:
    try:
        raw = _redis_client().get(key)
        if raw:
            return json.loads(raw)
    except Exception:
        pass
    return None


def _set_cached(key: str, data: dict, ttl: int) -> None:
    try:
        _redis_client().setex(key, ttl, json.dumps(data))
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------

@router.get("/stock")
async def lookup_stock(
    ticker: str = Query(..., description="Ticker symbol (e.g. AAPL or RELIANCE)"),
    country: str = Query("US", description="Country code: US or IN"),
) -> dict:
    """
    Fetch current price, company info, and momentum score for a single ticker.

    Cache hierarchy (fastest → slowest):
      1. ymani:lookup:v1:{ticker}  — full lookup result, 24 h TTL
      2. ymani:profile:v1:{ticker} — written by scanner runs, 1 h TTL
      3. yfinance (live)           — with automatic retry on rate-limit (429)
    """
    def _fetch() -> dict:
        t = ticker.strip().upper()
        t_full = (
            t + ".NS"
            if country.upper() == "IN" and not t.endswith(".NS") and not t.endswith(".BO")
            else t
        )

        # ── FIX 1: check full lookup cache ──────────────────────────────────
        cached = _get_cached(_lookup_key(t_full))
        if cached:
            logger.debug("lookup cache hit: %s", t_full)
            return cached

        # ── FIX 5: check lightweight profile cache (written by scanner) ─────
        profile_cached = _get_cached(_profile_key(t_full))
        if profile_cached:
            logger.debug("profile cache hit: %s", t_full)
            # Write it into the longer-lived lookup cache so subsequent
            # requests are served from there directly.
            _set_cached(_lookup_key(t_full), profile_cached, _LOOKUP_CACHE_TTL)
            return profile_cached

        # ── Live yfinance fetch with 429 retry ──────────────────────────────
        info = None
        rate_limited = False
        for attempt in range(2):
            try:
                info = yf.Ticker(t_full).info
                break
            except YFRateLimitError:
                if attempt == 0:
                    logger.warning("Rate limited fetching %s — retrying in 2 s", t_full)
                    time.sleep(2)
                else:
                    rate_limited = True
                    break
            except Exception:
                raise

        # ── Rate-limited: try Stooq price + Redis profile cache ──────────────
        if rate_limited:
            base = profile_cached or {}
            stooq_price = None
            try:
                from app.providers.stooq_provider import StooqMarketDataProvider
                today = date.today()
                stooq_bars = StooqMarketDataProvider().get_historical_prices(
                    t_full, today - timedelta(days=5), today
                )
                if stooq_bars:
                    stooq_price = stooq_bars[-1].close
            except Exception:
                pass

            if base or stooq_price is not None:
                result = {
                    "ticker": t_full,
                    "display_ticker": t,
                    "company_name": base.get("company_name", t_full),
                    "currency": base.get("currency", "USD"),
                    "exchange": base.get("exchange", ""),
                    "current_price": stooq_price if stooq_price is not None else base.get("current_price"),
                    "score": base.get("score"),
                    "momentum_classification": base.get("momentum_classification"),
                    "risk_classification": base.get("risk_classification"),
                    "data_source": "stooq_fallback" if stooq_price else "cache_fallback",
                    "note": "Yahoo Finance temporarily rate limited — using Stooq for price data",
                }
                _set_cached(_lookup_key(t_full), result, _LOOKUP_CACHE_TTL)
                return result

            raise YFRateLimitError("rate limited")

        if not info or info.get("quoteType") is None:
            raise HTTPException(status_code=404, detail=f"Ticker {t_full} not found")

        name = info.get("longName") or info.get("shortName") or t_full
        currency = info.get("currency", "USD")
        exchange = info.get("exchange") or ""
        current_price = info.get("regularMarketPrice") or info.get("currentPrice")

        provider = YFinanceMarketDataProvider()
        today = date.today()
        start = today - timedelta(days=_HISTORY_DAYS)
        bars = provider.get_historical_prices(t_full, start, today)

        score: float | None = None
        momentum_classification: str | None = None
        risk_classification: str | None = None

        if bars:
            if current_price is None:
                current_price = bars[-1].close
            ind = compute_indicators(bars)
            ret = compute_returns(bars)
            score_result = compute_score(ret, ind)
            score = score_result.final_score
            momentum_classification = score_result.momentum_classification
            risk_classification = score_result.risk_classification

        result = {
            "ticker": t_full,
            "display_ticker": t,
            "company_name": name,
            "currency": currency,
            "exchange": exchange,
            "current_price": current_price,
            "score": score,
            "momentum_classification": momentum_classification,
            "risk_classification": risk_classification,
        }

        _set_cached(_lookup_key(t_full), result, _LOOKUP_CACHE_TTL)
        return result

    try:
        return await asyncio.to_thread(_fetch)
    except YFRateLimitError:
        raise HTTPException(
            status_code=429,
            detail=(
                "Yahoo Finance is temporarily rate limited. "
                "Please try again in 30 seconds."
            ),
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
