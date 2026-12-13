from functools import lru_cache

from app.config import get_settings
from app.providers.base import MarketDataProvider


@lru_cache(maxsize=1)
def get_market_data_provider() -> MarketDataProvider:
    """
    Return a singleton instance of the configured market data provider.
    Set MARKET_DATA_PROVIDER=mock (default) or yfinance in .env.
    """
    provider_name = get_settings().market_data_provider.lower()

    if provider_name == "mock":
        from app.providers.mock_provider import MockMarketDataProvider
        return MockMarketDataProvider()

    if provider_name == "yfinance":
        from app.providers.yfinance_provider import YFinanceMarketDataProvider
        return YFinanceMarketDataProvider()

    raise ValueError(
        f"Unknown provider '{provider_name}'. "
        f"Set MARKET_DATA_PROVIDER=mock or yfinance in .env."
    )
