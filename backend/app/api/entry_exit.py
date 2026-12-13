"""Entry & Exit analysis endpoint."""
from __future__ import annotations

import asyncio
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from app.engine.entry_exit import compute_entry_exit
from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.factory import get_market_data_provider

router = APIRouter(tags=["entry_exit"])

_HISTORY_DAYS = 500


@router.get("/entry/{ticker}")
async def get_entry_exit(
    ticker: str,
    portfolio_value: float = Query(default=100_000.0, ge=1_000.0, le=100_000_000.0),
    risk_pct: float = Query(default=0.01, ge=0.001, le=0.05),
) -> dict:
    ticker = ticker.upper()

    def _compute() -> dict:
        provider = get_market_data_provider()
        if provider.get_stock_profile(ticker) is None:
            raise HTTPException(status_code=404, detail=f"Ticker '{ticker}' not found.")

        today = date.today()
        start = today - timedelta(days=_HISTORY_DAYS)
        bars = provider.get_historical_prices(ticker, start, today)
        if not bars:
            raise HTTPException(status_code=404, detail=f"No price data for '{ticker}'.")

        ind = compute_indicators(bars)
        ret = compute_returns(bars)
        score_result = compute_score(ret, ind)

        return {
            "ticker": ticker,
            **compute_entry_exit(
                bars,
                score=score_result.final_score,
                portfolio_value=portfolio_value,
                risk_pct=risk_pct,
            ),
        }

    return await asyncio.to_thread(_compute)
