import asyncio
import logging

from fastapi import APIRouter, HTTPException, Query

from app.engine.sectors import compute_sectors_cached
from app.schemas import SectorRanking, SectorsResponse

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/sectors", tags=["sectors"])


@router.get("", response_model=SectorsResponse)
async def get_sectors(universe: str = Query(default="SP500")) -> SectorsResponse:
    """
    Return sector momentum rankings for the requested universe.

    Cold-cache calls compute scores for every ticker and may take 30-90 seconds
    with the yfinance provider. Results are cached for 1 hour.
    """
    try:
        data = await asyncio.to_thread(compute_sectors_cached, universe)
    except Exception as exc:
        logger.exception("Sector computation failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return SectorsResponse(
        as_of_date=data["as_of_date"],
        universe=data["universe"],
        top_3=[SectorRanking(**s) for s in data["top_3"]],
        bottom_3=[SectorRanking(**s) for s in data["bottom_3"]],
        all_sectors=[SectorRanking(**s) for s in data["all_sectors"]],
        cached=data["cached"],
    )
