from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import date
from typing import Optional


@dataclass
class PriceBar:
    """One day of OHLCV data for one stock."""
    ticker: str
    trade_date: date
    open: float
    high: float
    low: float
    close: float
    adjusted_close: float
    volume: int
    data_source: str


@dataclass
class StockProfile:
    """Basic company information for one stock."""
    ticker: str
    company_name: str
    exchange: str
    sector: str
    industry: str
    market_cap: Optional[float]


class MarketDataProvider(ABC):
    """
    Abstract base class for all market data providers.
    Every provider (mock, yfinance, polygon) must implement
    all methods defined here.
    """

    @abstractmethod
    def get_historical_prices(
        self,
        ticker: str,
        start_date: date,
        end_date: date,
    ) -> list[PriceBar]:
        """
        Return daily OHLCV bars for a ticker between start and end date.
        Must return an empty list if no data is available.
        """
        ...

    @abstractmethod
    def get_stock_profile(self, ticker: str) -> Optional[StockProfile]:
        """
        Return basic company information for a ticker.
        Must return None if the ticker is not found.
        """
        ...

    @abstractmethod
    def get_universe_tickers(self, universe: str) -> list[str]:
        """
        Return the list of tickers for a given universe.
        Supported values: SP500, NDX, user
        """
        ...

    @abstractmethod
    def health_check(self) -> bool:
        """
        Return True if the provider is reachable and working.
        """
        ...
