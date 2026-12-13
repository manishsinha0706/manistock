import logging
from datetime import date, timedelta

from celery import Celery

from app.config import get_settings

logger = logging.getLogger(__name__)

settings = get_settings()

celery_app = Celery(
    "ymani_agent1",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    # Run daily at 06:00 UTC (before US market open)
    beat_schedule={
        "refresh-prices-daily": {
            "task": "app.tasks.celery_app.refresh_prices",
            "schedule": 21600,  # every 6 hours
        },
    },
)


@celery_app.task(name="app.tasks.celery_app.refresh_prices", bind=True, max_retries=3)
def refresh_prices(self, universe: str = "SP500") -> dict:
    """
    Fetch the latest price bars from the provider for all tickers in the universe
    and store them in the database.

    Phase 1 note: the mock provider regenerates prices on every call,
    so this task is a no-op in development but is wired up for Phase 2
    when the real yfinance / polygon provider is connected.
    """
    from app.providers.factory import get_market_data_provider

    provider = get_market_data_provider()
    tickers = provider.get_universe_tickers(universe)
    today = date.today()
    start = today - timedelta(days=5)

    fetched = 0
    for ticker in tickers:
        bars = provider.get_historical_prices(ticker, start, today)
        fetched += len(bars)

    logger.info("refresh_prices: fetched %d bars for %d tickers", fetched, len(tickers))
    return {"universe": universe, "tickers": len(tickers), "bars_fetched": fetched}


@celery_app.task(name="app.tasks.celery_app.compute_scores", bind=True, max_retries=3)
def compute_scores(self, universe: str = "SP500") -> dict:
    """
    Recompute momentum scores for all tickers and persist them to the DB.

    Phase 1: computes on-the-fly and logs results.
    Phase 2: will persist DailyStockScore rows via async DB session.
    """
    from datetime import date, timedelta
    from app.providers.factory import get_market_data_provider
    from app.engine.indicators import compute_indicators
    from app.engine.returns import compute_returns
    from app.engine.scoring import compute_score

    provider = get_market_data_provider()
    tickers = provider.get_universe_tickers(universe)
    today = date.today()
    start = today - timedelta(days=500)

    scored = 0
    for ticker in tickers:
        bars = provider.get_historical_prices(ticker, start, today)
        if not bars:
            continue
        ind = compute_indicators(bars)
        ret = compute_returns(bars)
        score = compute_score(ret, ind)
        logger.debug("%s score=%.1f (%s)", ticker, score.final_score, score.momentum_classification)
        scored += 1

    logger.info("compute_scores: scored %d tickers for %s", scored, universe)
    return {"universe": universe, "scored": scored}
