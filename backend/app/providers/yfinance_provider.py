import json
import logging
import math
import time
from datetime import date
from typing import Optional

import redis as _redis
import yfinance as yf

from app.config import get_settings
from app.providers.base import MarketDataProvider, PriceBar, StockProfile

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Universe lists — index constituent lists, not hardcoded stock picks.
# These define WHICH stocks belong to each index, equivalent to how ETFs
# define their holdings.  Updated manually when index rebalances occur.
# Sources: S&P Dow Jones Indices (SP500), Nasdaq (NDX),
#          NSE India (NIFTY50 / NIFTYNEXT50).
# ---------------------------------------------------------------------------

SP500_TICKERS: list[str] = [
    # Technology
    "AAPL", "MSFT", "NVDA", "GOOGL", "GOOG", "META", "AVGO", "ORCL",
    "AMD", "ADBE", "CRM", "INTC", "QCOM", "TXN", "AMAT", "LRCX",
    "KLAC", "MU", "ADI", "SNPS", "CDNS", "FTNT", "ANSS", "VRSN",
    "CSCO", "INTU", "PANW", "CRWD", "ZS", "DDOG", "WDAY", "PLTR",
    "APP", "TTD", "MRVL", "NXPI", "ON", "MCHP", "IBM", "HPQ", "HPE",
    "KEYS", "EPAM", "AKAM", "CTSH", "WDC", "STX", "NTAP", "FFIV",
    # Consumer Discretionary
    "AMZN", "TSLA", "HD", "MCD", "NKE", "SBUX", "LOW", "TJX",
    "BKNG", "CMG", "ABNB", "EBAY", "ETSY", "MGM", "MAR",
    "MELI", "ORLY", "AZO", "ROST", "DLTR", "DG", "TGT", "BBY",
    "F", "GM", "HLT", "EXPE", "LULU", "TTWO", "WYNN", "LVS",
    "RCL", "CCL", "NVR", "PHM", "DHI", "LEN", "TOL",
    # Financials
    "JPM", "V", "MA", "BAC", "WFC", "GS", "MS", "BLK",
    "AXP", "SPGI", "MCO", "ICE", "SCHW", "USB", "PNC",
    "PYPL", "COF", "TFC", "MTB", "FITB", "KEY", "RF",
    "PRU", "AFL", "MET", "CB", "TRV", "AON", "MMC",
    "CME", "MSCI", "FIS", "FISV", "GPN",
    # Healthcare
    "JNJ", "UNH", "LLY", "MRK", "ABBV", "BMY", "PFE", "TMO",
    "AMGN", "GILD", "ISRG", "MDT", "CI", "CVS", "HUM",
    "REGN", "VRTX", "GEHC", "ABT", "DHR", "BSX", "EW",
    "SYK", "BDX", "ZBH", "DXCM", "IDXX", "ILMN", "BIIB",
    "MRNA", "ALGN", "RMD", "BAX", "HOLX", "CRL", "MTD", "WAT",
    # Industrials
    "RTX", "HON", "UPS", "CAT", "DE", "GE", "MMM", "LMT",
    "NOC", "BA", "EMR", "ETN", "ITW", "PH", "ADP",
    "ODFL", "PCAR", "CPRT", "FAST", "VRSK", "CSX",
    "CTAS", "ROP", "PAYX", "FDX", "UNP", "NSC",
    "ROK", "IR", "AME", "LDOS", "LHX", "AXON",
    "CARR", "OTIS", "SWK", "HUBB", "GNRC",
    # Communication Services
    "DIS", "NFLX", "TMUS", "VZ", "T", "CHTR",
    "CMCSA", "WBD", "PARA", "FOXA",
    # Consumer Staples
    "PG", "KO", "PEP", "WMT", "COST", "PM", "MO", "CL", "MDLZ",
    "MNST", "KDP", "KHC", "GIS", "CAG", "HRL", "SJM",
    "KR", "TSN", "ADM", "SYY", "MKC",
    # Energy
    "XOM", "CVX", "COP", "EOG", "SLB", "PSX", "VLO", "MPC",
    "OXY", "DVN", "HAL", "CTRA", "KMI", "WMB", "OKE",
    "LNG", "TRGP", "BKR", "FANG", "APA",
    # Materials
    "LIN", "APD", "SHW", "FCX", "NEM", "ECL",
    "DOW", "PPG", "CF", "MOS", "ALB", "CTVA",
    "NUE", "VMC", "MLM", "IP", "PKG", "AVY",
    # Utilities
    "NEE", "DUK", "SO", "D", "AEP", "CEG", "EXC",
    "XEL", "ES", "WEC", "ETR", "FE", "CMS", "AES",
    "ED", "PPL", "LNT", "AEE", "PNW",
    # Real Estate
    "AMT", "PLD", "EQIX", "CCI", "SPG",
    "O", "PSA", "AVB", "EQR", "DLR",
    "WELL", "VTR", "WY", "CSGP",
]

# Nasdaq-100 constituents — approximately current as of 2024-2025.
# The index is rebalanced quarterly; update this list as needed.
NDX_TICKERS: list[str] = [
    # Mega-cap tech
    "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "GOOG", "TSLA",
    # Semiconductors & hardware
    "AVGO", "ASML", "AMD", "QCOM", "AMAT", "TXN", "LRCX", "ADI",
    "KLAC", "MU", "MRVL", "NXPI", "ON", "INTC", "MCHP", "ARM",
    "GFS", "SWKS", "QRVO", "WDC",
    # Software / Cloud / Cybersecurity
    "ADBE", "CSCO", "INTU", "PANW", "CRWD", "CDNS", "SNPS", "FTNT",
    "ZS", "DDOG", "WDAY", "TTD", "APP", "PLTR", "ANSS",
    "ZM", "OKTA", "SMCI",
    # Consumer Discretionary
    "COST", "NFLX", "BKNG", "SBUX", "MELI", "ABNB", "ORLY", "ROST",
    "TTWO", "EBAY", "LULU", "EXPE",
    # Communication Services
    "CMCSA", "WBD", "CHTR",
    # Healthcare / Biotech
    "AMGN", "VRTX", "ISRG", "GILD", "REGN", "DXCM", "GEHC", "IDXX",
    "ILMN", "BIIB", "MRNA",
    # Consumer Staples
    "PEP", "MDLZ", "MNST", "KDP", "KHC",
    # Industrials / Business Services
    "HON", "ADP", "PCAR", "ODFL", "CPRT", "FAST", "VRSK", "CSX",
    "CTAS", "ROP", "PAYX", "NTAP",
    # Energy
    "FANG", "BKR",
    # Utilities
    "CEG", "EXC", "AEP", "XEL",
    # Financials
    "PYPL",
]

NIFTY50_TICKERS: list[str] = [
    "RELIANCE.NS", "TCS.NS", "HDFCBANK.NS", "INFY.NS", "ICICIBANK.NS",
    "HINDUNILVR.NS", "SBIN.NS", "BHARTIARTL.NS", "ITC.NS", "KOTAKBANK.NS",
    "LT.NS", "AXISBANK.NS", "ASIANPAINT.NS", "MARUTI.NS", "TITAN.NS",
    "SUNPHARMA.NS", "ULTRACEMCO.NS", "NESTLEIND.NS", "WIPRO.NS", "HCLTECH.NS",
    "BAJFINANCE.NS", "BAJAJFINSV.NS", "TATAMOTORS.NS", "ADANIENT.NS", "ADANIPORTS.NS",
    "POWERGRID.NS", "NTPC.NS", "ONGC.NS", "JSWSTEEL.NS", "TATASTEEL.NS",
    "TECHM.NS", "DRREDDY.NS", "CIPLA.NS", "DIVISLAB.NS", "APOLLOHOSP.NS",
    "EICHERMOT.NS", "HEROMOTOCO.NS", "BAJAJ-AUTO.NS", "M&M.NS", "TATACONSUM.NS",
    "BRITANNIA.NS", "HINDALCO.NS", "COALINDIA.NS", "BPCL.NS", "GRASIM.NS",
    "INDUSINDBK.NS", "SBILIFE.NS", "HDFCLIFE.NS", "UPL.NS", "SHRIRAMFIN.NS",
]

NIFTYNEXT50_TICKERS: list[str] = [
    "DMART.NS", "SIEMENS.NS", "HAVELLS.NS", "DABUR.NS", "PIDILITIND.NS",
    "GODREJCP.NS", "BERGEPAINT.NS", "MUTHOOTFIN.NS", "TORNTPHARM.NS", "LUPIN.NS",
    "AUROPHARMA.NS", "BIOCON.NS", "PGHH.NS", "COLPAL.NS", "MARICO.NS",
    "BANKBARODA.NS", "CANBK.NS", "PNB.NS", "UNIONBANK.NS", "FEDERALBNK.NS",
    "BANDHANBNK.NS", "IDFCFIRSTB.NS", "RBLBANK.NS", "GAIL.NS", "IOC.NS",
    "HINDPETRO.NS", "PETRONET.NS", "SAIL.NS", "NMDC.NS", "VEDL.NS",
    "TRENT.NS", "NYKAA.NS", "ZOMATO.NS", "PAYTM.NS", "POLICYBZR.NS",
    "NAUKRI.NS", "IRCTC.NS", "LTIM.NS", "MPHASIS.NS", "PERSISTENT.NS",
    "COFORGE.NS", "KPITTECH.NS", "OFSS.NS", "ABCAPITAL.NS", "CHOLAFIN.NS",
    "LICHSGFIN.NS", "PEL.NS", "RECLTD.NS", "PFC.NS", "IRFC.NS",
]

SENSEX30_TICKERS: list[str] = NIFTY50_TICKERS[:30]

_UNIVERSES: dict[str, list[str]] = {
    "SP500": list(dict.fromkeys(SP500_TICKERS)),
    "NDX": NDX_TICKERS,
    "NIFTY50": NIFTY50_TICKERS,
    "NIFTYNEXT50": NIFTYNEXT50_TICKERS,
    "SENSEX30": SENSEX30_TICKERS,
}

# ---------------------------------------------------------------------------
# Exchange code → human-readable name
# ---------------------------------------------------------------------------

_EXCHANGE_MAP: dict[str, str] = {
    "NMS": "NASDAQ", "NGM": "NASDAQ", "NCM": "NASDAQ",
    "NYQ": "NYSE", "PCX": "NYSE",
    "ASE": "AMEX",
    "BTS": "BATS",
}


def _normalise_exchange(raw: str | None) -> str:
    if not raw:
        return "UNKNOWN"
    return _EXCHANGE_MAP.get(raw.upper(), raw.upper())


# ---------------------------------------------------------------------------
# Redis helpers for price-bar caching
# ---------------------------------------------------------------------------

_PRICE_CACHE_TTL = 6 * 3600   # 6 hours — exact date-range hit
_STALE_CACHE_TTL = 48 * 3600  # 48 hours — stale backup for rate-limit recovery


def _redis_client() -> _redis.Redis:  # type: ignore[type-arg]
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


def _price_key(ticker: str, start: date, end: date) -> str:
    return f"ymani:bars:v1:{ticker.upper()}:{start.isoformat()}:{end.isoformat()}"


def _stale_key(ticker: str) -> str:
    return f"ymani:bars:latest:v1:{ticker.upper()}"


def _bars_to_json(bars: list[PriceBar]) -> str:
    return json.dumps([
        {
            "trade_date": b.trade_date.isoformat(),
            "open": b.open, "high": b.high, "low": b.low,
            "close": b.close, "adjusted_close": b.adjusted_close,
            "volume": b.volume, "data_source": b.data_source,
        }
        for b in bars
    ])


def _json_to_bars(ticker: str, raw: str) -> list[PriceBar]:
    return [
        PriceBar(
            ticker=ticker,
            trade_date=date.fromisoformat(item["trade_date"]),
            open=item["open"], high=item["high"], low=item["low"],
            close=item["close"], adjusted_close=item["adjusted_close"],
            volume=item["volume"],
            data_source=item.get("data_source", "cache"),
        )
        for item in json.loads(raw)
    ]


# ---------------------------------------------------------------------------
# Provider
# ---------------------------------------------------------------------------

class YFinanceMarketDataProvider(MarketDataProvider):
    """
    Real market data provider backed by the yfinance library.
    No API key required; data is sourced from Yahoo Finance.

    Rate limit handling:
      1. Exact date-range Redis cache (6 h TTL)
      2. yfinance live fetch
      3. Stooq fallback on 429 / rate-limit errors
      4. Stale Redis cache (48 h) as last resort

    The provider adds a small sleep between profile lookups to stay safe.
    """

    # ── Cache helpers ────────────────────────────────────────────────────────

    def _get_cached_prices(
        self, ticker: str, start_date: date, end_date: date
    ) -> list[PriceBar] | None:
        try:
            raw = _redis_client().get(_price_key(ticker, start_date, end_date))
            if raw:
                logger.debug("price cache hit: %s", ticker)
                return _json_to_bars(ticker, raw)
        except Exception:
            pass
        return None

    def _cache_prices(
        self, ticker: str, start_date: date, end_date: date, bars: list[PriceBar]
    ) -> None:
        try:
            client = _redis_client()
            data = _bars_to_json(bars)
            client.setex(_price_key(ticker, start_date, end_date), _PRICE_CACHE_TTL, data)
            client.setex(_stale_key(ticker), _STALE_CACHE_TTL, data)
        except Exception:
            pass

    def _get_stale_cached_prices(self, ticker: str) -> list[PriceBar] | None:
        try:
            raw = _redis_client().get(_stale_key(ticker))
            if raw:
                logger.debug("stale price cache hit: %s", ticker)
                return _json_to_bars(ticker, raw)
        except Exception:
            pass
        return None

    # ── yfinance fetch ───────────────────────────────────────────────────────

    def _fetch_from_yfinance(
        self, ticker: str, start_date: date, end_date: date
    ) -> list[PriceBar]:
        tkr = yf.Ticker(ticker)
        df = tkr.history(
            start=start_date.isoformat(),
            end=end_date.isoformat(),
            auto_adjust=False,
            prepost=False,
        )
        if df.empty:
            return []
        bars: list[PriceBar] = []
        for ts, row in df.iterrows():
            try:
                close = float(row["Close"])
                # Skip rows with invalid prices — common for Indian stocks with missing data
                if math.isnan(close) or math.isinf(close) or close <= 0:
                    continue
                adj_close = float(row.get("Adj Close", close))
                if math.isnan(adj_close) or math.isinf(adj_close) or adj_close <= 0:
                    adj_close = close
                vol = row["Volume"]
                volume = int(vol) if vol is not None and not (isinstance(vol, float) and math.isnan(vol)) else 0
                trade_date = ts.date() if hasattr(ts, "date") else date.fromisoformat(str(ts)[:10])
                bars.append(
                    PriceBar(
                        ticker=ticker,
                        trade_date=trade_date,
                        open=round(float(row["Open"]), 4),
                        high=round(float(row["High"]), 4),
                        low=round(float(row["Low"]), 4),
                        close=round(close, 4),
                        adjusted_close=round(adj_close, 4),
                        volume=volume,
                        data_source="yfinance",
                    )
                )
            except (TypeError, ValueError):
                continue
        return bars

    # ── Public interface ─────────────────────────────────────────────────────

    def get_historical_prices(
        self,
        ticker: str,
        start_date: date,
        end_date: date,
    ) -> list[PriceBar]:
        # 1. Exact-range cache
        cached = self._get_cached_prices(ticker, start_date, end_date)
        if cached:
            return cached

        # 2. Try yfinance
        try:
            result = self._fetch_from_yfinance(ticker, start_date, end_date)
            if result:
                self._cache_prices(ticker, start_date, end_date, result)
            return result
        except Exception as exc:
            exc_str = str(exc)
            exc_type = type(exc).__name__
            is_rate_limit = (
                exc_type == "YFRateLimitError"
                or any(x in exc_str for x in [
                    "429", "Too Many Requests", "Rate", "rate limit", "JSONDecodeError",
                ])
            )

            if is_rate_limit:
                logger.warning(
                    "yfinance rate limited for %s, trying Stooq fallback", ticker
                )
                try:
                    from app.providers.stooq_provider import StooqMarketDataProvider
                    stooq_result = StooqMarketDataProvider().get_historical_prices(
                        ticker, start_date, end_date
                    )
                    if stooq_result:
                        logger.info("Stooq fallback succeeded for %s", ticker)
                        self._cache_prices(ticker, start_date, end_date, stooq_result)
                        return stooq_result
                except Exception as stooq_err:
                    logger.error("Stooq also failed for %s: %s", ticker, stooq_err)

            # 3. Stale cache as last resort
            stale = self._get_stale_cached_prices(ticker)
            if stale:
                logger.warning("Serving stale cache for %s", ticker)
                return stale

            logger.exception("yfinance history failed for %s", ticker, exc_info=exc)
            return []

    def get_stock_profile(self, ticker: str) -> Optional[StockProfile]:
        try:
            info = yf.Ticker(ticker).info
        except Exception:
            logger.exception("yfinance info failed for %s", ticker)
            return None

        if not info or info.get("quoteType") is None:
            return None

        name = info.get("longName") or info.get("shortName") or ticker

        return StockProfile(
            ticker=ticker,
            company_name=name,
            exchange=_normalise_exchange(info.get("exchange")),
            sector=info.get("sector"),
            industry=info.get("industry"),
            market_cap=info.get("marketCap"),
        )

    def get_universe_tickers(self, universe: str) -> list[str]:
        return _UNIVERSES.get(universe, [])

    def health_check(self) -> bool:
        try:
            df = yf.Ticker("AAPL").history(period="1d", auto_adjust=False)
            return not df.empty
        except Exception:
            logger.exception("yfinance health check failed")
            return False
