import json
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import ai_portfolio, alerts, backtest, entry_exit, export, fundamentals, futures_chain, hot_now, indicators, market_sentiment, my_stocks, my_stocks_db, options_chain, penny_stocks, portfolio, prices, regime, scanner, search, sectors, stocks, trending, watchlist
from app.config import get_settings
from app.db.init_db import init_db
from app.providers.factory import get_market_data_provider
from app.schemas import HealthResponse

logger = logging.getLogger(__name__)

settings = get_settings()


def create_app() -> FastAPI:
    application = FastAPI(
        title="MarketPulse AI — ymani_agent1",
        description="Momentum stock scanner backed by configurable market-data providers.",
        version=settings.app_version,
        docs_url="/docs",
        redoc_url="/redoc",
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(scanner.router, prefix="/api")
    application.include_router(stocks.router, prefix="/api")
    application.include_router(prices.router, prefix="/api")
    application.include_router(indicators.router, prefix="/api")
    application.include_router(export.router, prefix="/api")
    application.include_router(regime.router, prefix="/api")
    application.include_router(sectors.router, prefix="/api")
    application.include_router(fundamentals.router, prefix="/api")
    application.include_router(entry_exit.router, prefix="/api")
    application.include_router(my_stocks.router, prefix="/api")
    application.include_router(my_stocks_db.router, prefix="/api")
    application.include_router(portfolio.router, prefix="/api")
    application.include_router(watchlist.router, prefix="/api")
    application.include_router(alerts.router, prefix="/api")
    application.include_router(backtest.router, prefix="/api")
    application.include_router(hot_now.router, prefix="/api")
    application.include_router(search.router, prefix="/api")
    application.include_router(ai_portfolio.router, prefix="/api")
    application.include_router(trending.router, prefix="/api")
    application.include_router(options_chain.router, prefix="/api")
    application.include_router(futures_chain.router, prefix="/api")
    application.include_router(market_sentiment.router, prefix="/api")
    application.include_router(penny_stocks.router, prefix="/api")

    @application.on_event("startup")
    async def _startup() -> None:
        logging.basicConfig(level=settings.log_level)
        logger.info("Starting %s v%s", settings.app_name, settings.app_version)
        await init_db()
        provider = get_market_data_provider()
        ok = provider.health_check()
        logger.info("Provider '%s' health check: %s", settings.market_data_provider, ok)

    @application.get("/health", response_model=HealthResponse, tags=["health"])
    async def health() -> HealthResponse:
        import redis as _redis

        _HEALTH_KEY = "ymani:health:v1"
        _HEALTH_TTL = 300  # 5 minutes

        # Serve from cache when available to avoid triggering rate limits
        try:
            client = _redis.Redis.from_url(settings.redis_url, decode_responses=True)
            cached_raw = client.get(_HEALTH_KEY)
            if cached_raw:
                data = json.loads(cached_raw)
                return HealthResponse(**data)
        except Exception:
            pass

        # Live checks
        yf_healthy = False
        try:
            from app.providers.yfinance_provider import YFinanceMarketDataProvider
            yf_healthy = await __import__("asyncio").to_thread(
                YFinanceMarketDataProvider().health_check
            )
        except Exception:
            pass

        stooq_healthy = False
        try:
            from app.providers.stooq_provider import StooqMarketDataProvider
            stooq_healthy = await __import__("asyncio").to_thread(
                StooqMarketDataProvider().health_check
            )
        except Exception:
            pass

        active = (
            "yfinance" if yf_healthy
            else "stooq_fallback" if stooq_healthy
            else "degraded"
        )

        result = HealthResponse(
            status="ok",
            version=settings.app_version,
            providers={"yfinance": yf_healthy, "stooq": stooq_healthy},
            active_provider=active,
            provider=settings.market_data_provider,
            provider_healthy=yf_healthy or stooq_healthy,
        )

        try:
            client.setex(_HEALTH_KEY, _HEALTH_TTL, json.dumps(result.model_dump()))
        except Exception:
            pass

        return result

    return application


app = create_app()
