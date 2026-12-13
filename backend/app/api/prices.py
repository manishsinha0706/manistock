import asyncio
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from app.providers.factory import get_market_data_provider
from app.schemas import PriceBarResponse, PricesResponse

router = APIRouter(prefix="/prices", tags=["prices"])


@router.get("/{ticker}", response_model=PricesResponse)
async def get_prices(
    ticker: str,
    days: int = Query(default=252, ge=1, le=1500, description="Number of calendar days of history"),
    end_date: date | None = Query(default=None),
) -> PricesResponse:
    """
    Return daily OHLCV bars for the requested ticker.
    Defaults to the last 252 calendar days up to today.
    """
    end = end_date or date.today()
    start = end - timedelta(days=days)

    def _fetch() -> PricesResponse:
        provider = get_market_data_provider()
        if provider.get_stock_profile(ticker.upper()) is None:
            raise HTTPException(status_code=404, detail=f"Ticker '{ticker}' not found.")

        bars = provider.get_historical_prices(ticker.upper(), start, end)
        if not bars:
            raise HTTPException(
                status_code=404,
                detail=f"No price data for '{ticker}' between {start} and {end}.",
            )

        return PricesResponse(
            ticker=ticker.upper(),
            start_date=bars[0].trade_date,
            end_date=bars[-1].trade_date,
            bars=[
                PriceBarResponse(
                    trade_date=b.trade_date,
                    open=b.open,
                    high=b.high,
                    low=b.low,
                    close=b.close,
                    adjusted_close=b.adjusted_close,
                    volume=b.volume,
                )
                for b in bars
            ],
        )

    return await asyncio.to_thread(_fetch)
