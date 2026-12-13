import logging
from datetime import date, timedelta
from typing import Optional

import pandas_datareader.data as web

from app.providers.base import MarketDataProvider, PriceBar, StockProfile

logger = logging.getLogger(__name__)


class StooqMarketDataProvider(MarketDataProvider):
    """
    Stooq fallback provider — free, no rate limits.
    Used automatically when yfinance is rate limited.

    Ticker format:
      US stocks:     AAPL   → AAPL.US
      Indian stocks: RELIANCE.NS → RELIANCE.IN
    """

    def _to_stooq_ticker(self, ticker: str) -> str:
        if ticker.endswith(".NS") or ticker.endswith(".BO"):
            base = ticker.split(".")[0]
            return f"{base}.IN"
        return f"{ticker}.US"

    def get_historical_prices(
        self,
        ticker: str,
        start_date: date,
        end_date: date,
    ) -> list[PriceBar]:
        stooq_ticker = self._to_stooq_ticker(ticker)
        try:
            df = web.DataReader(stooq_ticker, "stooq", start_date, end_date)
            if df is None or df.empty:
                return []
            bars = []
            for date_idx, row in df.iterrows():
                bars.append(
                    PriceBar(
                        ticker=ticker,
                        trade_date=date_idx.date(),
                        open=float(row.get("Open", 0)),
                        high=float(row.get("High", 0)),
                        low=float(row.get("Low", 0)),
                        close=float(row.get("Close", 0)),
                        adjusted_close=float(row.get("Close", 0)),
                        volume=int(row.get("Volume", 0)),
                        data_source="stooq",
                    )
                )
            return sorted(bars, key=lambda x: x.trade_date)
        except Exception as exc:
            logger.warning("Stooq failed for %s: %s", stooq_ticker, exc)
            return []

    def get_stock_profile(self, ticker: str) -> Optional[StockProfile]:
        return None

    def get_universe_tickers(self, universe: str) -> list[str]:
        return []

    def health_check(self) -> bool:
        try:
            df = web.DataReader(
                "AAPL.US",
                "stooq",
                date.today() - timedelta(days=7),
                date.today(),
            )
            return df is not None and not df.empty
        except Exception:
            return False
