import asyncio
import logging

from fastapi import APIRouter, HTTPException

from app.engine.regime import compute_regime_cached
from app.schemas import IndexTrend, RegimeResponse

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/regime", tags=["regime"])


@router.get("", response_model=RegimeResponse)
async def get_regime() -> RegimeResponse:
    """
    Return the current market regime classification.

    On a cold cache (first call or after TTL expiry) this will take
    30-90 seconds as it fetches price history for all SP500 tickers to
    compute market breadth. Subsequent calls within the 1-hour TTL are instant.
    """
    try:
        data = await asyncio.to_thread(compute_regime_cached)
    except Exception as exc:
        logger.exception("Regime computation failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return RegimeResponse(
        regime=data["regime"],
        color=data["color"],
        description=data["description"],
        effective_min_score=data["effective_min_score"],
        pct_stocks_above_200d_ma=data.get("pct_stocks_above_200d_ma"),
        indices=[IndexTrend(**i) for i in data["indices"]],
        computed_at=data["computed_at"],
        cached=data["cached"],
    )
