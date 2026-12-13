"""
Fundamentals API — GET /api/fundamentals/{ticker}
"""
from __future__ import annotations

import asyncio
import logging
from datetime import date
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.providers.fmp_provider import get_fundamentals

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/fundamentals", tags=["fundamentals"])


class FundamentalsResponse(BaseModel):
    ticker: str
    as_of: str
    source: str
    cached: bool
    is_estimated: bool
    overall_score: float
    growth_score: float
    profitability_score: float
    balance_sheet_score: float
    valuation_score: float
    profile: dict[str, Any]
    key_metrics: dict[str, Any]
    income_statement: dict[str, Any]
    balance_sheet: dict[str, Any]
    cash_flow: dict[str, Any]


@router.get("/{ticker}", response_model=FundamentalsResponse)
async def get_fundamentals_endpoint(ticker: str) -> FundamentalsResponse:
    """
    Return fundamental data and composite scores for *ticker*.

    Results are cached in Redis for 24 hours so FMP free-tier usage
    (250 calls/day) is not exceeded.

    When FMP_API_KEY is not configured in .env, mock scores are returned
    (overall_score=50, is_estimated=true).
    """
    try:
        data = await asyncio.to_thread(get_fundamentals, ticker.upper())
    except Exception as exc:
        logger.exception("Fundamentals fetch failed for %s", ticker)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return FundamentalsResponse(
        ticker=data["ticker"],
        as_of=str(date.today()),
        source=data.get("source", "mock"),
        cached=data.get("cached", False),
        is_estimated=data.get("is_estimated", True),
        overall_score=data.get("overall_score", 50.0),
        growth_score=data.get("growth_score", 12.5),
        profitability_score=data.get("profitability_score", 12.5),
        balance_sheet_score=data.get("balance_sheet_score", 12.5),
        valuation_score=data.get("valuation_score", 12.5),
        profile=data.get("profile", {}),
        key_metrics=data.get("key_metrics", {}),
        income_statement=data.get("income_statement", {}),
        balance_sheet=data.get("balance_sheet", {}),
        cash_flow=data.get("cash_flow", {}),
    )
