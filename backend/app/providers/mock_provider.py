import random
import math
from datetime import date, timedelta
from typing import Optional
from app.providers.base import MarketDataProvider, PriceBar, StockProfile


# 15 well-known US stocks with realistic starting prices and profiles
MOCK_STOCKS = {
    "AAPL": StockProfile(ticker="AAPL", company_name="Apple Inc.", exchange="NASDAQ", sector="Technology", industry="Consumer Electronics", market_cap=2_800_000_000_000),
    "MSFT": StockProfile(ticker="MSFT", company_name="Microsoft Corporation", exchange="NASDAQ", sector="Technology", industry="Software", market_cap=3_100_000_000_000),
    "NVDA": StockProfile(ticker="NVDA", company_name="NVIDIA Corporation", exchange="NASDAQ", sector="Technology", industry="Semiconductors", market_cap=2_200_000_000_000),
    "GOOGL": StockProfile(ticker="GOOGL", company_name="Alphabet Inc.", exchange="NASDAQ", sector="Technology", industry="Internet Services", market_cap=2_000_000_000_000),
    "AMZN": StockProfile(ticker="AMZN", company_name="Amazon.com Inc.", exchange="NASDAQ", sector="Consumer Discretionary", industry="E-Commerce", market_cap=1_900_000_000_000),
    "META": StockProfile(ticker="META", company_name="Meta Platforms Inc.", exchange="NASDAQ", sector="Technology", industry="Social Media", market_cap=1_300_000_000_000),
    "TSLA": StockProfile(ticker="TSLA", company_name="Tesla Inc.", exchange="NASDAQ", sector="Consumer Discretionary", industry="Electric Vehicles", market_cap=800_000_000_000),
    "JPM": StockProfile(ticker="JPM", company_name="JPMorgan Chase & Co.", exchange="NYSE", sector="Financials", industry="Banking", market_cap=550_000_000_000),
    "JNJ": StockProfile(ticker="JNJ", company_name="Johnson & Johnson", exchange="NYSE", sector="Healthcare", industry="Pharmaceuticals", market_cap=380_000_000_000),
    "V": StockProfile(ticker="V", company_name="Visa Inc.", exchange="NYSE", sector="Financials", industry="Payment Processing", market_cap=530_000_000_000),
    "UNH": StockProfile(ticker="UNH", company_name="UnitedHealth Group", exchange="NYSE", sector="Healthcare", industry="Health Insurance", market_cap=460_000_000_000),
    "XOM": StockProfile(ticker="XOM", company_name="Exxon Mobil Corporation", exchange="NYSE", sector="Energy", industry="Oil & Gas", market_cap=480_000_000_000),
    "MA": StockProfile(ticker="MA", company_name="Mastercard Incorporated", exchange="NYSE", sector="Financials", industry="Payment Processing", market_cap=420_000_000_000),
    "HD": StockProfile(ticker="HD", company_name="The Home Depot Inc.", exchange="NYSE", sector="Consumer Discretionary", industry="Home Improvement", market_cap=350_000_000_000),
    "AVGO": StockProfile(ticker="AVGO", company_name="Broadcom Inc.", exchange="NASDAQ", sector="Technology", industry="Semiconductors", market_cap=780_000_000_000),
}

# Starting prices for each stock
STARTING_PRICES = {
    "AAPL": 175.0, "MSFT": 380.0, "NVDA": 480.0, "GOOGL": 140.0,
    "AMZN": 178.0, "META": 490.0, "TSLA": 200.0, "JPM": 195.0,
    "JNJ": 158.0, "V": 270.0, "UNH": 520.0, "XOM": 105.0,
    "MA": 450.0, "HD": 350.0, "AVGO": 1200.0,
}

# Annual drift (trend) and volatility for each stock
# drift = expected annual return, vol = annual volatility
STOCK_PARAMS = {
    "AAPL": {"drift": 0.18, "vol": 0.25},
    "MSFT": {"drift": 0.20, "vol": 0.24},
    "NVDA": {"drift": 0.55, "vol": 0.55},
    "GOOGL": {"drift": 0.16, "vol": 0.26},
    "AMZN": {"drift": 0.22, "vol": 0.30},
    "META": {"drift": 0.35, "vol": 0.38},
    "TSLA": {"drift": 0.10, "vol": 0.65},
    "JPM":  {"drift": 0.14, "vol": 0.22},
    "JNJ":  {"drift": 0.06, "vol": 0.15},
    "V":    {"drift": 0.15, "vol": 0.20},
    "UNH":  {"drift": 0.12, "vol": 0.20},
    "XOM":  {"drift": 0.10, "vol": 0.28},
    "MA":   {"drift": 0.16, "vol": 0.21},
    "HD":   {"drift": 0.10, "vol": 0.22},
    "AVGO": {"drift": 0.40, "vol": 0.42},
}

# Universe definitions
UNIVERSES = {
    "SP500": list(MOCK_STOCKS.keys()),
    "NDX": ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA", "AVGO"],
}


def _is_trading_day(d: date) -> bool:
    """Return True if the date is a weekday (Mon-Fri). Excludes weekends only."""
    return d.weekday() < 5


def _generate_price_series(
    ticker: str,
    start_date: date,
    end_date: date,
) -> list[PriceBar]:
    """
    Generate a realistic daily price series using geometric Brownian motion.
    This is the standard model used in quantitative finance to simulate stock prices.

    Formula:
        daily_return = drift/252 + vol/sqrt(252) * random_normal()
        new_price = old_price * exp(daily_return)
    """
    params = STOCK_PARAMS.get(ticker, {"drift": 0.10, "vol": 0.25})
    daily_drift = params["drift"] / 252
    daily_vol = params["vol"] / math.sqrt(252)

    # Use a fixed seed per ticker so results are reproducible
    rng = random.Random(hash(ticker) % 99999)

    bars: list[PriceBar] = []
    price = STARTING_PRICES.get(ticker, 100.0)
    current = start_date

    while current <= end_date:
        if _is_trading_day(current):
            # Geometric Brownian Motion step
            daily_return = daily_drift + daily_vol * _gauss(rng)
            price = price * math.exp(daily_return)
            price = max(price, 1.0)  # price cannot go below $1

            # Generate realistic intraday range
            daily_range = price * params["vol"] / math.sqrt(252) * abs(_gauss(rng))
            high = price + daily_range * rng.uniform(0.3, 1.0)
            low = price - daily_range * rng.uniform(0.3, 1.0)
            low = max(low, price * 0.90)
            open_price = low + (high - low) * rng.uniform(0.2, 0.8)

            # Generate realistic volume
            base_volume = _base_volume(ticker)
            volume = int(base_volume * rng.uniform(0.5, 2.0))

            bars.append(PriceBar(
                ticker=ticker,
                trade_date=current,
                open=round(open_price, 4),
                high=round(high, 4),
                low=round(low, 4),
                close=round(price, 4),
                adjusted_close=round(price, 4),
                volume=volume,
                data_source="mock",
            ))

        current += timedelta(days=1)

    return bars


def _gauss(rng: random.Random) -> float:
    """Box-Muller transform for a standard normal random variable."""
    u1 = rng.random()
    u2 = rng.random()
    return math.sqrt(-2 * math.log(max(u1, 1e-10))) * math.cos(2 * math.pi * u2)


def _base_volume(ticker: str) -> int:
    """Approximate average daily volume per ticker."""
    volumes = {
        "AAPL": 55_000_000, "MSFT": 22_000_000, "NVDA": 40_000_000,
        "GOOGL": 25_000_000, "AMZN": 35_000_000, "META": 18_000_000,
        "TSLA": 90_000_000, "JPM": 10_000_000, "JNJ": 7_000_000,
        "V": 6_000_000, "UNH": 3_000_000, "XOM": 15_000_000,
        "MA": 3_500_000, "HD": 4_000_000, "AVGO": 4_500_000,
    }
    return volumes.get(ticker, 5_000_000)


class MockMarketDataProvider(MarketDataProvider):
    """
    Mock implementation of MarketDataProvider.
    Generates 2 years of realistic price data for 15 US stocks.
    No internet connection or API key required.
    """

    def get_historical_prices(
        self,
        ticker: str,
        start_date: date,
        end_date: date,
    ) -> list[PriceBar]:
        if ticker not in MOCK_STOCKS:
            return []
        return _generate_price_series(ticker, start_date, end_date)

    def get_stock_profile(self, ticker: str) -> Optional[StockProfile]:
        return MOCK_STOCKS.get(ticker)

    def get_universe_tickers(self, universe: str) -> list[str]:
        return UNIVERSES.get(universe, [])

    def health_check(self) -> bool:
        return True
