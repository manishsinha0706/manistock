"""
Penny stocks endpoint — finds small-cap stocks with unusual volume.

US:  Uses yfinance screener (small_cap_gainers + aggressive_small_caps)
     so no hardcoded ticker list is needed. Results are live from Yahoo Finance.
IN:  Uses NIFTY50 + NIFTYNEXT50 universe with INR price filter.

GET /api/penny-stocks?market=US&max_price=10&min_rel_volume=1.5
GET /api/penny-stocks?market=IN&max_price=100&min_rel_volume=1.5

Results cached 15 minutes.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

import redis as _redis
import yfinance as yf
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.config import get_settings
from app.providers.factory import get_market_data_provider

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/penny-stocks", tags=["penny-stocks"])

_CACHE_TTL = 900   # 15 minutes
_KEY = "ymani:penny_stocks:v2:{market}:{max_price}:{min_rel_vol}"


# ── Pydantic models ────────────────────────────────────────────────────────────

class PennyStock(BaseModel):
    ticker: str
    company_name: str
    price: float
    currency: str = "USD"
    return_1d: float | None = None
    relative_volume: float | None = None
    avg_volume_20d: float | None = None
    market_cap: float | None = None
    sector: str | None = None


class PennyStocksResponse(BaseModel):
    market: str
    stocks: list[PennyStock]
    source: str
    cached: bool = False


# ── Redis ──────────────────────────────────────────────────────────────────────

def _redis_client() -> _redis.Redis:  # type: ignore[type-arg]
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


# ── US scan — uses yfinance screener (no hardcoded tickers) ───────────────────

def _fetch_us(max_price: float, min_rel_vol: float) -> list[dict[str, Any]]:
    """
    Queries yfinance screeners appropriate for the requested price range.
    Low price → small-cap / micro-cap screeners.
    Higher price → broader day-gainers and growth screeners.
    """
    if max_price <= 5:
        queries = ["small_cap_gainers", "aggressive_small_caps", "most_actives"]
    elif max_price <= 10:
        queries = ["small_cap_gainers", "aggressive_small_caps", "most_actives", "day_gainers"]
    elif max_price <= 50:
        queries = ["day_gainers", "most_actives", "growth_technology_stocks"]
    else:
        queries = ["day_gainers", "most_actives", "growth_technology_stocks", "undervalued_growth_stocks"]

    all_quotes: list[dict[str, Any]] = []
    for query in queries:
        try:
            result = yf.screen(query, count=100)
            all_quotes.extend(result.get("quotes", []))
        except Exception as exc:
            logger.warning("Screener '%s' failed: %s", query, exc)

    seen: set[str] = set()
    stocks: list[dict[str, Any]] = []

    for q in all_quotes:
        sym = (q.get("symbol") or "").upper()
        if not sym or sym in seen:
            continue
        seen.add(sym)

        price = float(q.get("regularMarketPrice") or 0)
        if price <= 0 or price > max_price:
            continue

        vol_today  = int(q.get("regularMarketVolume") or 0)
        avg_vol    = int(q.get("averageDailyVolume3Month") or q.get("averageDailyVolume10Day") or 0)
        rel_vol    = round(vol_today / avg_vol, 2) if avg_vol > 0 else 0.0

        if rel_vol < min_rel_vol:
            continue

        change_pct = float(q.get("regularMarketChangePercent") or 0)
        market_cap = q.get("marketCap")

        stocks.append({
            "ticker":         sym,
            "company_name":   q.get("longName") or q.get("shortName") or sym,
            "price":          round(price, 4),
            "currency":       "USD",
            "return_1d":      round(change_pct / 100, 5),
            "relative_volume": rel_vol,
            "avg_volume_20d": avg_vol,
            "market_cap":     float(market_cap) if market_cap else None,
            "sector":         None,
        })

    stocks.sort(key=lambda x: -(x.get("relative_volume") or 0))
    return stocks[:30]


# ── India scan ────────────────────────────────────────────────────────────────

def _fetch_in(max_price: float, min_rel_vol: float) -> list[dict[str, Any]]:
    """
    Finds Indian stocks with elevated relative volume.

    Step 1 — yfinance screener queries filtered to .NS tickers only.
             (Yahoo Finance screeners rarely return NSE stocks, so this
             usually yields 0 results but is tried first for completeness.)
    Step 2 — fallback: batch download NIFTY50 + NIFTYNEXT50, filter by
             price <= max_price and relative_volume >= min_rel_vol.
    """
    # ── Step 1: screener (returns .NS tickers when Yahoo includes them) ────────
    seen: set[str] = set()
    stocks: list[dict[str, Any]] = []

    for query in ("small_cap_gainers", "aggressive_small_caps", "most_actives"):
        try:
            result = yf.screen(query, count=100)
            for q in result.get("quotes", []):
                sym = (q.get("symbol") or "").upper()
                if not sym.endswith(".NS") or sym in seen:
                    continue
                seen.add(sym)

                price = float(q.get("regularMarketPrice") or 0)
                if price <= 0 or price > max_price:
                    continue

                vol_today = int(q.get("regularMarketVolume") or 0)
                avg_vol   = int(q.get("averageDailyVolume3Month") or q.get("averageDailyVolume10Day") or 0)
                rel_vol   = round(vol_today / avg_vol, 2) if avg_vol > 0 else 0.0

                if rel_vol < min_rel_vol:
                    continue

                change_pct = float(q.get("regularMarketChangePercent") or 0)
                stocks.append({
                    "ticker":          sym,
                    "company_name":    q.get("longName") or q.get("shortName") or sym,
                    "price":           round(price, 2),
                    "currency":        "INR",
                    "return_1d":       round(change_pct / 100, 5),
                    "relative_volume": rel_vol,
                    "avg_volume_20d":  avg_vol,
                    "market_cap":      float(q["marketCap"]) if q.get("marketCap") else None,
                    "sector":          None,
                })
        except Exception as exc:
            logger.warning("India screener '%s' failed: %s", query, exc)

    if stocks:
        stocks.sort(key=lambda x: -(x.get("relative_volume") or 0))
        return stocks[:30]

    # ── Step 2: fallback — batch download NIFTY50 + NIFTYNEXT50 ───────────────
    logger.info("India screener returned 0 .NS stocks, falling back to NIFTY batch download")
    provider = get_market_data_provider()
    tickers: list[str] = []
    for universe in ("NIFTY50", "NIFTYNEXT50"):
        try:
            tickers.extend(provider.get_universe_tickers(universe))
        except Exception as exc:
            logger.warning("Could not get universe %s: %s", universe, exc)

    if not tickers:
        return []

    try:
        raw = yf.download(tickers, period="25d", auto_adjust=True, progress=False)
    except Exception as exc:
        logger.error("yf.download failed for India penny fallback: %s", exc)
        return []

    if raw.empty:
        return []

    col0 = raw.columns.get_level_values(0)
    close_df = raw["Close"]  if "Close"  in col0 else None
    vol_df   = raw["Volume"] if "Volume" in col0 else None
    if close_df is None or vol_df is None:
        return []

    fallback: list[dict[str, Any]] = []
    for ticker in tickers:
        try:
            closes = close_df[ticker].dropna()
            vols   = vol_df[ticker].dropna()
            if len(closes) < 2 or len(vols) < 2:
                continue

            price = float(closes.iloc[-1])
            if price <= 0 or price > max_price:
                continue

            today_vol = float(vols.iloc[-1])
            avg_vol   = float(vols.iloc[:-1].mean())
            rel_vol   = round(today_vol / avg_vol, 2) if avg_vol > 0 else 0.0

            if rel_vol < min_rel_vol:
                continue

            prev_close = float(closes.iloc[-2])
            return_1d  = round((price - prev_close) / prev_close, 5) if prev_close > 0 else None

            fallback.append({
                "ticker":          ticker,
                "company_name":    ticker,
                "price":           round(price, 2),
                "currency":        "INR",
                "return_1d":       return_1d,
                "relative_volume": rel_vol,
                "avg_volume_20d":  round(avg_vol, 0),
                "market_cap":      None,
                "sector":          None,
            })
        except Exception as exc:
            logger.debug("India penny fallback skipping %s: %s", ticker, exc)

    fallback.sort(key=lambda x: -(x.get("relative_volume") or 0))
    return fallback[:30]


# ── Sync wrapper called from asyncio.to_thread ────────────────────────────────

def _compute_sync(market: str, max_price: float, min_rel_vol: float) -> dict[str, Any]:
    if market == "US":
        stocks = _fetch_us(max_price, min_rel_vol)
        source = "yfinance screener (small_cap_gainers + aggressive_small_caps)"
    else:
        stocks = _fetch_in(max_price, min_rel_vol)
        source = "NIFTY50 + NIFTYNEXT50 with INR price filter"

    return {
        "market":  market,
        "stocks":  stocks,
        "source":  source,
        "cached":  False,
    }


# ── Route ──────────────────────────────────────────────────────────────────────

@router.get("", response_model=PennyStocksResponse)
async def get_penny_stocks(
    market:         str   = Query(default="US",  description="US or IN"),
    max_price:      float = Query(default=10.0,  description="Maximum stock price"),
    min_rel_volume: float = Query(default=1.5,   description="Minimum relative volume"),
) -> PennyStocksResponse:
    """
    Return small-cap stocks under max_price with elevated relative volume.
    US: live from yfinance screener (Russell 2000 / small-cap universe).
    IN: NIFTY50 + NIFTYNEXT50 filtered by INR price.
    Cached for 15 minutes.
    """
    market = market.upper()
    if market not in ("US", "IN"):
        raise HTTPException(status_code=400, detail="market must be US or IN")

    rc = _redis_client()
    cache_key = _KEY.format(
        market=market,
        max_price=int(max_price),
        min_rel_vol=str(min_rel_volume).replace(".", "_"),
    )

    try:
        raw = rc.get(cache_key)
        if raw:
            d = json.loads(raw)
            d["cached"] = True
            return PennyStocksResponse(**d)
    except Exception as exc:
        logger.debug("Redis read failed: %s", exc)

    result = await asyncio.to_thread(_compute_sync, market, max_price, min_rel_volume)

    try:
        rc.setex(cache_key, _CACHE_TTL, json.dumps(result))
    except Exception as exc:
        logger.debug("Redis write failed: %s", exc)

    return PennyStocksResponse(**result)
