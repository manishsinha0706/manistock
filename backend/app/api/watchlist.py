"""Watchlist management endpoints."""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.factory import get_market_data_provider

router = APIRouter(prefix="/watchlist", tags=["watchlist"])

_HISTORY_DAYS = 500

# In-memory store: ticker (uppercase) -> item dict
_WATCHLIST: dict[str, dict] = {}


class WatchlistAddRequest(BaseModel):
    ticker: str
    target_entry: float
    invalidation: float
    notes: str = ""


class WatchlistUpdateRequest(BaseModel):
    target_entry: float | None = None
    invalidation: float | None = None
    notes: str | None = None


def _thesis_status(score: float, ma_50: float | None, ma_200: float | None, current_price: float) -> tuple[str, str]:
    """Return (thesis_status, thesis_color) based on score and moving averages."""
    if ma_50 is None or ma_200 is None:
        return "Under Review", "yellow"

    near_ma50 = abs(current_price - ma_50) / ma_50 <= 0.03

    if current_price > ma_50 and score > 60:
        return "Intact", "green"
    elif near_ma50 or (current_price <= ma_50 and 45 <= score <= 60):
        return "Under Review", "yellow"
    elif current_price < ma_50 and 30 <= score < 45:
        return "Weakening", "orange"
    elif current_price < ma_200 and score < 30:
        return "Broken", "red"
    else:
        return "Under Review", "yellow"


def _enrich_item(item: dict) -> dict:
    """Fetch live data and enrich a watchlist item. Returns enriched copy."""
    ticker = item["ticker"]
    enriched = dict(item)

    try:
        provider = get_market_data_provider()
        today = date.today()
        start = today - timedelta(days=_HISTORY_DAYS)
        bars = provider.get_historical_prices(ticker, start, today)
        if not bars:
            raise ValueError("No price data")

        ind = compute_indicators(bars)
        ret = compute_returns(bars)
        score_result = compute_score(ret, ind)

        current_price = bars[-1].close
        ma_50 = ind.get("ma_50")
        ma_200 = ind.get("ma_200")
        target_entry = item["target_entry"]

        distance_to_target_pct = (current_price - target_entry) / target_entry * 100
        at_or_below_target = current_price <= target_entry * 1.001
        within_5pct_of_target = 0.0 < distance_to_target_pct <= 5.0

        thesis_status, thesis_color = _thesis_status(score_result.final_score, ma_50, ma_200, current_price)

        enriched.update({
            "current_price": current_price,
            "score": score_result.final_score,
            "momentum_classification": score_result.momentum_classification,
            "distance_to_target_pct": distance_to_target_pct,
            "at_or_below_target": at_or_below_target,
            "within_5pct_of_target": within_5pct_of_target,
            "thesis_status": thesis_status,
            "thesis_color": thesis_color,
            "error": False,
        })
    except Exception:
        enriched.update({
            "current_price": None,
            "score": None,
            "momentum_classification": None,
            "distance_to_target_pct": None,
            "at_or_below_target": None,
            "within_5pct_of_target": None,
            "thesis_status": None,
            "thesis_color": None,
            "error": True,
        })

    return enriched


@router.post("/add")
async def add_to_watchlist(request: WatchlistAddRequest) -> dict:
    ticker = request.ticker.upper()
    item = {
        "ticker": ticker,
        "target_entry": request.target_entry,
        "invalidation": request.invalidation,
        "notes": request.notes,
        "added_at": datetime.utcnow().isoformat(),
    }
    _WATCHLIST[ticker] = item
    return item


@router.get("")
async def get_watchlist() -> list[dict]:
    items = list(_WATCHLIST.values())
    if not items:
        return []

    enriched = await asyncio.gather(*[asyncio.to_thread(_enrich_item, item) for item in items])
    return list(enriched)


@router.delete("/{ticker}")
async def remove_from_watchlist(ticker: str) -> dict:
    ticker = ticker.upper()
    if ticker not in _WATCHLIST:
        raise HTTPException(status_code=404, detail=f"Ticker '{ticker}' not in watchlist.")
    removed = _WATCHLIST.pop(ticker)
    return {"removed": removed["ticker"]}


@router.put("/{ticker}")
async def update_watchlist_item(ticker: str, request: WatchlistUpdateRequest) -> dict:
    ticker = ticker.upper()
    if ticker not in _WATCHLIST:
        raise HTTPException(status_code=404, detail=f"Ticker '{ticker}' not in watchlist.")

    item = _WATCHLIST[ticker]
    if request.target_entry is not None:
        item["target_entry"] = request.target_entry
    if request.invalidation is not None:
        item["invalidation"] = request.invalidation
    if request.notes is not None:
        item["notes"] = request.notes

    _WATCHLIST[ticker] = item
    return item
