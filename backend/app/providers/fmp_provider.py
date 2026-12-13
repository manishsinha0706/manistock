"""
yfinance-based fundamental data provider with Redis caching.

Replaces the legacy FMP provider. Uses yf.Ticker(ticker).info which is
already available (yfinance is installed for price data). No API key needed.

Results are cached in Redis for 24 hours per ticker.
"""
from __future__ import annotations

import json
import logging

import redis as _redis

from app.config import get_settings

logger = logging.getLogger(__name__)

_CACHE_TTL = 86_400  # 24 hours
_CACHE_KEY = "ymani:fundamentals:v1:{ticker}"


# ---------------------------------------------------------------------------
# Redis helpers
# ---------------------------------------------------------------------------

def _redis_client() -> _redis.Redis:
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


def _cache_get(ticker: str) -> dict | None:
    try:
        raw = _redis_client().get(_CACHE_KEY.format(ticker=ticker))
        return json.loads(raw) if raw else None
    except Exception:
        return None


def _cache_set(ticker: str, data: dict) -> None:
    try:
        _redis_client().setex(
            _CACHE_KEY.format(ticker=ticker), _CACHE_TTL, json.dumps(data)
        )
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Mock fallback (used when yfinance itself errors)
# ---------------------------------------------------------------------------

def _mock_entry(ticker: str) -> dict:
    null_metrics = {k: None for k in [
        "pe_ratio", "ps_ratio", "pb_ratio", "ev_ebitda",
        "roe", "roic", "gross_profit_margin", "operating_profit_margin",
        "net_profit_margin", "current_ratio", "debt_to_equity", "interest_coverage",
    ]}
    return {
        "ticker": ticker,
        "source": "mock",
        "is_estimated": True,
        "overall_score": 50.0,
        "growth_score": 12.5,
        "profitability_score": 12.5,
        "balance_sheet_score": 12.5,
        "valuation_score": 12.5,
        "profile": {
            "company_name": ticker,
            "description": None,
            "sector": None,
            "industry": None,
            "market_cap": None,
        },
        "key_metrics": null_metrics,
        "income_statement": {
            "revenue": None, "revenue_prev": None, "gross_profit": None,
            "operating_income": None, "net_income": None,
            "eps": None, "eps_prev": None, "period": None,
        },
        "balance_sheet": {
            "total_debt": None, "total_equity": None, "cash": None,
            "current_assets": None, "current_liabilities": None, "period": None,
        },
        "cash_flow": {
            "free_cash_flow": None, "operating_cash_flow": None, "period": None,
        },
    }


# ---------------------------------------------------------------------------
# yfinance fetch
# ---------------------------------------------------------------------------

def _nf(v: float | None) -> float | None:
    """Return v if it is a finite number, else None."""
    if v is None:
        return None
    try:
        f = float(v)
        return f if f == f else None  # reject NaN
    except (TypeError, ValueError):
        return None


def _fetch_yfinance(ticker: str) -> dict | None:
    """
    Pull fundamentals from yf.Ticker(ticker).info.
    Returns a structured entry dict, or None on hard failure.
    """
    try:
        import yfinance as yf
        info: dict = yf.Ticker(ticker).info or {}
    except Exception as exc:
        logger.warning("yfinance.Ticker(%s).info failed: %s", ticker, exc)
        return None

    # Sanity check — yfinance returns a minimal stub for unknown tickers
    if not info or info.get("quoteType") is None:
        logger.warning("yfinance returned no data for %s", ticker)
        return None

    # ── Key metrics ───────────────────────────────────────────────────────
    # debtToEquity from yfinance is a percentage (e.g. 185 = 1.85×).
    # Our scoring engine uses decimal ratios, so divide by 100.
    raw_de = _nf(info.get("debtToEquity"))
    debt_to_equity = raw_de / 100.0 if raw_de is not None else None

    key_metrics = {
        "pe_ratio":                _nf(info.get("trailingPE")),
        "ps_ratio":                _nf(info.get("priceToSalesTrailing12Months")),
        "pb_ratio":                _nf(info.get("priceToBook")),
        "ev_ebitda":               _nf(info.get("enterpriseToEbitda")),
        "roe":                     _nf(info.get("returnOnEquity")),
        "roic":                    _nf(info.get("returnOnAssets")),   # closest proxy
        "gross_profit_margin":     _nf(info.get("grossMargins")),
        "operating_profit_margin": _nf(info.get("operatingMargins")),
        "net_profit_margin":       _nf(info.get("profitMargins")),
        "current_ratio":           _nf(info.get("currentRatio")),
        "debt_to_equity":          debt_to_equity,
        "interest_coverage":       None,  # not available in .info
    }

    # ── Income statement (TTM) ────────────────────────────────────────────
    revenue       = _nf(info.get("totalRevenue"))
    revenue_growth = _nf(info.get("revenueGrowth"))
    eps           = _nf(info.get("trailingEps"))
    eps_growth    = _nf(info.get("earningsGrowth"))

    # Back-compute prior-period values from growth rates
    revenue_prev: float | None = None
    if revenue is not None and revenue_growth is not None and revenue_growth != -1:
        revenue_prev = revenue / (1.0 + revenue_growth)

    eps_prev: float | None = None
    if eps is not None and eps_growth is not None and eps_growth != -1:
        eps_prev = eps / (1.0 + eps_growth)

    income_statement = {
        "revenue":          revenue,
        "revenue_prev":     revenue_prev,
        "gross_profit":     _nf(info.get("grossProfits")),
        "operating_income": _nf(info.get("operatingIncome")),
        "net_income":       _nf(info.get("netIncomeToCommon")),
        "eps":              eps,
        "eps_prev":         eps_prev,
        "period":           "TTM",
    }

    # ── Balance sheet ─────────────────────────────────────────────────────
    balance_sheet = {
        "total_debt":          _nf(info.get("totalDebt")),
        "total_equity":        None,   # not in .info
        "cash":                _nf(info.get("totalCash")),
        "current_assets":      None,
        "current_liabilities": None,
        "period":              "TTM",
    }

    # ── Cash flow ─────────────────────────────────────────────────────────
    cash_flow = {
        "free_cash_flow":      _nf(info.get("freeCashflow")),
        "operating_cash_flow": _nf(info.get("operatingCashflow")),
        "period":              "TTM",
    }

    # ── Profile ───────────────────────────────────────────────────────────
    profile = {
        "company_name": info.get("longName") or info.get("shortName") or ticker,
        "description":  info.get("longBusinessSummary"),
        "sector":       info.get("sector"),
        "industry":     info.get("industry"),
        "market_cap":   _nf(info.get("marketCap")),
    }

    entry: dict = {
        "ticker":  ticker,
        "source":  "yfinance",
        "profile": profile,
        "key_metrics":       key_metrics,
        "income_statement":  income_statement,
        "balance_sheet":     balance_sheet,
        "cash_flow":         cash_flow,
    }

    # Score via the fundamentals engine (sets is_estimated, overall_score, etc.)
    from app.engine.fundamentals import compute_fundamental_score
    entry.update(compute_fundamental_score(entry))

    return entry


# ---------------------------------------------------------------------------
# Public interface
# ---------------------------------------------------------------------------

def get_fundamentals(ticker: str) -> dict:
    """
    Return fundamental data + scores for *ticker*.

    Resolution order:
      1. Redis cache (24 h TTL)
      2. Live yfinance fetch
      3. Mock/estimated fallback on hard error

    The returned dict always contains a ``cached`` key (bool) added at
    call time — it is NOT stored in the cache.
    """
    ticker = ticker.upper()

    hit = _cache_get(ticker)
    if hit is not None:
        return {**hit, "cached": True}

    entry = _fetch_yfinance(ticker)
    if entry is None:
        return {**_mock_entry(ticker), "cached": False}

    _cache_set(ticker, entry)
    return {**entry, "cached": False}


def bulk_get_scores(tickers: list[str]) -> dict[str, tuple[float, bool]]:
    """
    Read fundamental scores for multiple tickers from Redis in one round-trip.
    Returns {ticker: (overall_score, is_estimated)}.
    Missing tickers default to (50.0, True).
    """
    result: dict[str, tuple[float, bool]] = {}
    if not tickers:
        return result
    try:
        client = _redis_client()
        keys = [_CACHE_KEY.format(ticker=t) for t in tickers]
        values = client.mget(keys)
        for ticker, raw in zip(tickers, values):
            if raw:
                data = json.loads(raw)
                result[ticker] = (
                    float(data.get("overall_score", 50.0)),
                    bool(data.get("is_estimated", True)),
                )
    except Exception:
        logger.debug("bulk_get_scores failed — returning defaults")
    return result
