import asyncio
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.factory import get_market_data_provider
from app.providers.fmp_provider import bulk_get_scores
from app.schemas import IndicatorsResponse, PenaltyItem

router = APIRouter(prefix="/indicators", tags=["indicators"])

_HISTORY_DAYS = 500


@router.get("/{ticker}", response_model=IndicatorsResponse)
async def get_indicators(
    ticker: str,
    as_of_date: date | None = Query(default=None),
) -> IndicatorsResponse:
    """
    Compute and return all technical indicators, period returns, and composite
    momentum score (75% technical + 25% fundamental) for the requested ticker.
    """
    as_of = as_of_date or date.today()
    start = as_of - timedelta(days=_HISTORY_DAYS)

    def _compute() -> IndicatorsResponse:
        provider = get_market_data_provider()
        if provider.get_stock_profile(ticker.upper()) is None:
            raise HTTPException(status_code=404, detail=f"Ticker '{ticker}' not found.")

        bars = provider.get_historical_prices(ticker.upper(), start, as_of)
        if not bars:
            raise HTTPException(
                status_code=404,
                detail=f"No price data for '{ticker}'.",
            )

        ind = compute_indicators(bars)
        ret = compute_returns(bars)

        # Read fundamental score from Redis cache (populated by /api/fundamentals/{ticker})
        fs_map = bulk_get_scores([ticker.upper()])
        fs, fs_estimated = fs_map.get(ticker.upper(), (50.0, True))

        score = compute_score(ret, ind, fundamental_score=fs)

        return IndicatorsResponse(
            ticker=ticker.upper(),
            as_of_date=as_of,
            return_1m=ret.get("return_1m"),
            return_3m=ret.get("return_3m"),
            return_6m=ret.get("return_6m"),
            return_12m_ex_last_month=ret.get("return_12m_ex_last_month"),
            ma_20=ind.get("ma_20"),
            ma_50=ind.get("ma_50"),
            ma_200=ind.get("ma_200"),
            rsi_14=ind.get("rsi_14"),
            pct_below_52w_high=ind.get("pct_below_52w_high"),
            avg_volume_20d=ind.get("avg_volume_20d"),
            relative_volume=ind.get("relative_volume"),
            volatility_annualized=ind.get("volatility_annualized"),
            price_momentum_score=score.price_momentum_score,
            relative_strength_score=score.relative_strength_score,
            trend_quality_score=score.trend_quality_score,
            volume_confirmation_score=score.volume_confirmation_score,
            base_score=score.base_score,
            penalties=[PenaltyItem(**p) for p in score.penalties],
            final_score=score.final_score,
            momentum_classification=score.momentum_classification,
            risk_classification=score.risk_classification,
            fundamental_score=round(fs, 2),
            is_fundamental_estimated=fs_estimated,
        )

    return await asyncio.to_thread(_compute)
