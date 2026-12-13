import asyncio

from fastapi import APIRouter, HTTPException

from app.providers.factory import get_market_data_provider
from app.schemas import StockProfileResponse

router = APIRouter(prefix="/stocks", tags=["stocks"])


@router.get("", response_model=list[StockProfileResponse])
async def list_stocks(universe: str = "SP500") -> list[StockProfileResponse]:
    """Return all stock profiles for the requested universe."""

    def _fetch() -> list[StockProfileResponse]:
        provider = get_market_data_provider()
        tickers = provider.get_universe_tickers(universe)
        if not tickers:
            raise HTTPException(
                status_code=404,
                detail=f"Unknown universe '{universe}'. Supported: SP500, NDX.",
            )
        out = []
        for ticker in tickers:
            profile = provider.get_stock_profile(ticker)
            if profile is not None:
                out.append(
                    StockProfileResponse(
                        ticker=profile.ticker,
                        company_name=profile.company_name,
                        exchange=profile.exchange,
                        sector=profile.sector,
                        industry=profile.industry,
                        market_cap=profile.market_cap,
                    )
                )
        return out

    return await asyncio.to_thread(_fetch)


@router.get("/{ticker}", response_model=StockProfileResponse)
async def get_stock(ticker: str) -> StockProfileResponse:
    """Return the profile for a single stock."""

    def _fetch() -> StockProfileResponse:
        provider = get_market_data_provider()
        profile = provider.get_stock_profile(ticker.upper())
        if profile is None:
            raise HTTPException(status_code=404, detail=f"Ticker '{ticker}' not found.")
        return StockProfileResponse(
            ticker=profile.ticker,
            company_name=profile.company_name,
            exchange=profile.exchange,
            sector=profile.sector,
            industry=profile.industry,
            market_cap=profile.market_cap,
        )

    return await asyncio.to_thread(_fetch)
