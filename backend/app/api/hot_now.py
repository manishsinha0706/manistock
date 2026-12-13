"""
Hot Now API

Endpoints:
  GET /api/hot-now/sectors?market=US|IN
    → Sectors with stock counts. Redis-only (sub-second). Requires scanner to
      have been run at least once to populate ymani:profile:v1:{TICKER} keys.

  GET /api/hot-now/picks?market=US|IN&sector=Technology
    → All stocks in that sector ranked by 7-day return (yfinance batch, ~5–15 s
      on cold cache; instant on cache hit).

  GET /api/hot-now/picks?market=US|IN
    → Runs all sectors in parallel (asyncio.gather). Returns list of sector
      picks results.

  DELETE /api/hot-now/cache?market=US|IN
    → Invalidate caches for one or both markets.

No hardcoded ticker lists. All tickers from provider.get_universe_tickers().
Sector data from Redis profile/info cache — never calls yfinance for sector info.
"""

import asyncio
import json
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, date, timedelta
from typing import Any

import pandas as pd
import redis as _redis
import yfinance as yf
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.api.search import get_cached_ticker_info, get_or_fetch_ticker_info
from app.config import get_settings
from app.providers.factory import get_market_data_provider

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/hot-now", tags=["hot-now"])

_SECTORS_CACHE_TTL = 3_600   # 1 hour
_PICKS_CACHE_TTL   = 1_800   # 30 minutes

_SECTORS_KEY  = "ymani:hotnow:sectors:v1:{market}"
_PICKS_KEY    = "ymani:hotnow:picks:v1:{market}:{sector_slug}"

_NO_DATA_MSG = (
    "No sector data available yet. Run the scanner first to populate "
    "sector information. Go to the Scanner tab and click Run Scan."
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _redis_client() -> _redis.Redis:  # type: ignore[type-arg]
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


def _get_tickers(market: str) -> list[str]:
    provider = get_market_data_provider()
    if market == "US":
        combined = provider.get_universe_tickers("SP500") + provider.get_universe_tickers("NDX")
        return list(dict.fromkeys(combined))
    if market == "IN":
        combined = provider.get_universe_tickers("NIFTY50") + provider.get_universe_tickers("NIFTYNEXT50")
        return list(dict.fromkeys(combined))
    return []


def _sector_slug(sector: str) -> str:
    """Normalise sector name for use in a Redis key."""
    return sector.lower().replace(" ", "_").replace("&", "and").replace("/", "_").replace("-", "_")


def _read_ticker_info_bulk(
    client: _redis.Redis,  # type: ignore[type-arg]
    tickers: list[str],
) -> dict[str, dict[str, Any]]:
    """
    Batch-read sector + company + industry info for tickers from Redis.
    Pass 1: ymani:profile:v1:{TICKER} (scanner cache — includes industry after fix).
    Pass 2: ticker_info:v1:{ticker} (search cache fallback).
    Returns {ticker: {sector, industry, company_name, currency}}.
    Only includes tickers for which at least a sector was found.
    """
    if not tickers:
        return {}

    # ── Pass 1: profile cache ─────────────────────────────────────────────
    profile_keys = [f"ymani:profile:v1:{t.upper()}" for t in tickers]
    profile_vals = client.mget(profile_keys)

    results: dict[str, dict[str, Any]] = {}
    need_fallback: list[str] = []

    for ticker, raw in zip(tickers, profile_vals):
        if raw:
            try:
                d = json.loads(raw)
                sector = d.get("sector")
                if sector:
                    results[ticker] = {
                        "sector": sector,
                        "industry": d.get("industry") or "",
                        "company_name": d.get("company_name") or ticker.split(".")[0],
                        "currency": d.get("currency", "INR" if ticker.endswith((".NS", ".BO")) else "USD"),
                    }
                    continue
            except Exception:
                pass
        need_fallback.append(ticker)

    # ── Pass 2: ticker_info fallback ──────────────────────────────────────
    if need_fallback:
        info_keys = [f"ticker_info:v1:{t}" for t in need_fallback]
        info_vals = client.mget(info_keys)
        for ticker, raw in zip(need_fallback, info_vals):
            if raw:
                try:
                    d = json.loads(raw)
                    sector = d.get("sector")
                    if sector:
                        results[ticker] = {
                            "sector": sector,
                            "industry": d.get("industry") or "",
                            "company_name": d.get("company") or ticker.split(".")[0],
                            "currency": "INR" if ticker.endswith((".NS", ".BO")) else "USD",
                        }
                except Exception:
                    pass

    return results


# ── Virtual sector definitions ────────────────────────────────────────────────
# Sectors that cross yfinance's standard categories, matched by industry
# and/or company_name keywords. No ticker symbols — purely rule-based.

_VIRTUAL_SECTORS: list[dict[str, Any]] = [
    {
        "name": "Semiconductors",
        "industry_match": {"Semiconductors", "Semiconductor Equipment & Materials"},
        "name_keywords": [],
        "require_both": False,  # industry match alone is sufficient
    },
    {
        "name": "Space & Aerospace",
        "industry_match": {"Aerospace & Defense"},
        "name_keywords": ["space", "rocket", "satellite", "orbital", "launch", "lunar"],
        "require_both": False,  # industry OR keyword
    },
    {
        "name": "Crypto & Blockchain",
        "industry_match": {"Capital Markets", "Software—Infrastructure", "Software - Infrastructure"},
        "name_keywords": ["bitcoin", "crypto", "blockchain", "mining", "digital asset", "coinbase"],
        "require_both": True,  # must have BOTH industry category AND keyword in company name
    },
]


def _matches_virtual_sector(info: dict[str, Any], vs: dict[str, Any]) -> bool:
    """Return True if a ticker's cached info qualifies for the given virtual sector."""
    industry = (info.get("industry") or "").strip()
    company = (info.get("company_name") or "").lower()

    has_industry = industry in vs["industry_match"]
    keywords: list[str] = vs["name_keywords"]
    has_keyword = any(kw in company for kw in keywords) if keywords else False

    if vs["require_both"]:
        return has_industry and has_keyword
    return has_industry or (has_keyword if keywords else False)


def _pct(new_val: float, old_val: float) -> float | None:
    if old_val > 0:
        return round((new_val - old_val) / old_val * 100, 2)
    return None


def _ret_n(closes: "pd.Series", cur: float, n: int) -> float | None:
    if len(closes) > n:
        return _pct(cur, float(closes.iloc[-(n + 1)]))
    return None


# ---------------------------------------------------------------------------
# Core computations (sync — called via asyncio.to_thread)
# ---------------------------------------------------------------------------

def _compute_sectors(market: str) -> dict[str, Any]:
    """
    Read all universe tickers' sector from Redis and group by sector.
    No yfinance calls — Redis only.
    """
    tickers = _get_tickers(market)
    if not tickers:
        return {"market": market, "sectors": [], "cached": False, "message": _NO_DATA_MSG}

    client = _redis_client()
    ticker_info = _read_ticker_info_bulk(client, tickers)

    if not ticker_info:
        return {"market": market, "sectors": [], "cached": False, "message": _NO_DATA_MSG}

    counts: dict[str, int] = {}
    for info in ticker_info.values():
        s = info.get("sector") or "Unknown"
        counts[s] = counts.get(s, 0) + 1

    # Add virtual sectors (rule-based cross-cutting groupings — US only for now)
    if market == "US":
        for vs in _VIRTUAL_SECTORS:
            n = sum(1 for info in ticker_info.values() if _matches_virtual_sector(info, vs))
            if n > 0:
                counts[vs["name"]] = n

    sectors_sorted = sorted(
        [{"sector": s, "count": c} for s, c in counts.items()],
        key=lambda x: x["count"],
        reverse=True,
    )
    return {"market": market, "sectors": sectors_sorted, "cached": False, "message": None}


def _compute_picks(market: str, sector: str) -> dict[str, Any]:
    """
    Fetch 25-day price history for all tickers in the given sector, then
    rank by 7-day return.  ONE batch yfinance call for the whole sector.
    """
    tickers = _get_tickers(market)
    if not tickers:
        return _empty_picks(market, sector)

    client = _redis_client()
    ticker_info = _read_ticker_info_bulk(client, tickers)

    # Check if this is a virtual sector first, then fall back to yfinance sector match
    virtual_sector = next((vs for vs in _VIRTUAL_SECTORS if vs["name"] == sector), None)
    if virtual_sector is not None:
        sector_tickers = [
            t for t, info in ticker_info.items()
            if _matches_virtual_sector(info, virtual_sector)
        ]
    else:
        sector_lower = sector.lower()
        sector_tickers = [
            t for t, info in ticker_info.items()
            if (info.get("sector") or "").lower() == sector_lower
        ]

    if not sector_tickers:
        logger.info("Hot Now picks [%s/%s]: no tickers found in sector", market, sector)
        return _empty_picks(market, sector)

    logger.info(
        "Hot Now picks [%s/%s]: downloading %d tickers",
        market, sector, len(sector_tickers),
    )

    try:
        raw: pd.DataFrame = yf.download(
            sector_tickers,
            period="25d",
            auto_adjust=True,
            group_by="ticker",
            progress=False,
            threads=True,
        )
    except Exception as exc:
        logger.exception("yf.download failed for %s/%s", market, sector)
        raise ValueError(f"Failed to fetch price data for {market}/{sector}: {exc}") from exc

    if raw is None or raw.empty:
        return _empty_picks(market, sector)

    is_multi = isinstance(raw.columns, pd.MultiIndex)
    stocks: list[dict[str, Any]] = []

    for ticker in sector_tickers:
        try:
            if is_multi:
                if ticker not in raw.columns.get_level_values(0):
                    continue
                closes = raw[ticker]["Close"].dropna()
                volumes = raw[ticker]["Volume"].dropna()
            else:
                if len(sector_tickers) > 1:
                    continue  # single-ticker fallback only
                closes = raw["Close"].dropna()
                volumes = raw["Volume"].dropna()

            if len(closes) < 3:
                continue

            cur = float(closes.iloc[-1])
            ret_7d  = _ret_n(closes, cur, 7)
            ret_1d  = _ret_n(closes, cur, 1)
            ret_30d = _ret_n(closes, cur, min(21, len(closes) - 2))

            cur_vol = int(volumes.iloc[-1]) if len(volumes) > 0 else 0
            avg_vol = float(volumes.iloc[-20:].mean()) if len(volumes) >= 3 else None
            rel_vol = round(cur_vol / avg_vol, 2) if avg_vol and avg_vol > 0 else None

            info = ticker_info.get(ticker, {})
            stocks.append({
                "ticker": ticker,
                "company_name": info.get("company_name", ticker.split(".")[0]),
                "price": round(cur, 2),
                "currency": info.get("currency", "INR" if ticker.endswith((".NS", ".BO")) else "USD"),
                "return_7d": ret_7d,
                "return_1d": ret_1d,
                "return_30d": ret_30d,
                "relative_volume": rel_vol,
                "sector": sector,
            })
        except Exception:
            logger.debug("Hot Now: skipped %s in %s/%s", ticker, market, sector)

    # Keep only stocks with meaningful 7-day return, take top 5 by momentum
    stocks = [s for s in stocks if s["return_7d"] is not None and s["return_7d"] != 0]
    stocks.sort(key=lambda x: -(x["return_7d"] or 0))
    stocks = stocks[:5]

    return {
        "market": market,
        "sector": sector,
        "generated_at": datetime.utcnow().isoformat(),
        "cached": False,
        "stocks": stocks,
    }


def _empty_picks(market: str, sector: str) -> dict[str, Any]:
    return {
        "market": market,
        "sector": sector,
        "generated_at": datetime.utcnow().isoformat(),
        "cached": False,
        "stocks": [],
    }


# ---------------------------------------------------------------------------
# Cache wrappers
# ---------------------------------------------------------------------------

def _get_sectors(market: str) -> dict[str, Any]:
    key = _SECTORS_KEY.format(market=market)
    try:
        raw = _redis_client().get(key)
        if raw:
            d = json.loads(raw)
            d["cached"] = True
            return d
    except Exception:
        pass
    data = _compute_sectors(market)
    if data.get("sectors"):  # only cache if we have real data
        try:
            _redis_client().setex(key, _SECTORS_CACHE_TTL, json.dumps(data))
        except Exception:
            pass
    return data


def _get_picks(market: str, sector: str) -> dict[str, Any]:
    key = _PICKS_KEY.format(market=market, sector_slug=_sector_slug(sector))
    try:
        raw = _redis_client().get(key)
        if raw:
            d = json.loads(raw)
            d["cached"] = True
            return d
    except Exception:
        pass
    data = _compute_picks(market, sector)
    try:
        _redis_client().setex(key, _PICKS_CACHE_TTL, json.dumps(data))
    except Exception:
        pass
    return data


# ---------------------------------------------------------------------------
# Pydantic schemas
# ---------------------------------------------------------------------------

class SectorInfo(BaseModel):
    sector: str
    count: int


class SectorsResponse(BaseModel):
    market: str
    sectors: list[SectorInfo]
    cached: bool
    message: str | None = None


class HotPickStock(BaseModel):
    ticker: str
    company_name: str
    price: float
    currency: str = "USD"
    return_7d: float | None = None
    return_1d: float | None = None
    return_30d: float | None = None
    relative_volume: float | None = None
    sector: str


class SectorPicksResponse(BaseModel):
    market: str
    sector: str
    generated_at: str
    cached: bool
    stocks: list[HotPickStock]


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/sectors", response_model=SectorsResponse)
async def get_sectors(
    market: str = Query(default="US", description="US or IN"),
) -> SectorsResponse:
    """
    Return sectors available in the universe for the given market.

    Reads only from Redis — no yfinance calls. Returns instantly if the
    scanner has been run (populated ymani:profile:v1:{TICKER} keys).

    If the scanner has never been run, returns an empty list with a
    `message` field instructing the user to run the scanner.
    """
    market = market.upper()
    if market not in ("US", "IN"):
        raise HTTPException(status_code=400, detail="market must be US or IN")
    try:
        data = await asyncio.to_thread(_get_sectors, market)
    except Exception as exc:
        logger.exception("get_sectors failed for market=%s", market)
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return SectorsResponse(**data)


@router.get("/picks", response_model=SectorPicksResponse | list[SectorPicksResponse])
async def get_picks(
    market: str = Query(default="US", description="US or IN"),
    sector: str | None = Query(default=None, description="Sector name, or omit for all sectors"),
) -> SectorPicksResponse | list[SectorPicksResponse]:
    """
    Return stocks in the given sector ranked by 7-day return.

    One batch yfinance download per sector (~5–15 s cold, instant from cache).

    If sector is omitted: runs all sectors in parallel and returns a list.
    """
    market = market.upper()
    if market not in ("US", "IN"):
        raise HTTPException(status_code=400, detail="market must be US or IN")

    try:
        if sector:
            data = await asyncio.to_thread(_get_picks, market, sector)
            return SectorPicksResponse(**data)

        # All sectors: get sector list first, then run picks in parallel
        sectors_data = await asyncio.to_thread(_get_sectors, market)
        sector_names = [s["sector"] for s in sectors_data.get("sectors", [])]

        if not sector_names:
            return []

        results = await asyncio.gather(
            *[asyncio.to_thread(_get_picks, market, s) for s in sector_names],
            return_exceptions=True,
        )

        output: list[SectorPicksResponse] = []
        for item in results:
            if isinstance(item, Exception):
                logger.warning("Hot Now picks: sector failed: %s", item)
                continue
            output.append(SectorPicksResponse(**item))
        return output

    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("get_picks failed for market=%s sector=%s", market, sector)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.delete("/cache")
async def clear_cache(
    market: str | None = Query(default=None, description="US, IN, or omit for both"),
) -> dict[str, Any]:
    """Invalidate all cached hot-now data for the given market(s)."""
    try:
        client = _redis_client()
        markets = [market.upper()] if market and market.upper() in ("US", "IN") else ["US", "IN"]
        deleted: list[str] = []

        for m in markets:
            # Sectors key
            skey = _SECTORS_KEY.format(market=m)
            if client.delete(skey):
                deleted.append(skey)

            # Picks keys: scan for all matching sector slugs
            pattern = _PICKS_KEY.format(market=m, sector_slug="*")
            for k in client.scan_iter(pattern):
                client.delete(k)
                deleted.append(k)

        return {"status": "ok", "deleted": deleted}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
