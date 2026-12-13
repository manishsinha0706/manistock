import asyncio
import json
import logging
import math
import time
from datetime import date, timedelta

import pandas as pd
import redis as _redis
import yfinance as yf
from fastapi import APIRouter, HTTPException

from app.config import get_settings
from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.base import MarketDataProvider, PriceBar
from app.providers.factory import get_market_data_provider
from app.providers.fmp_provider import bulk_get_scores
from app.schemas import PenaltyItem, ScannerRequest, ScannerResponse, ScanResult

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/scanner", tags=["scanner"])


def _sf(value: object) -> float | None:
    """Return a JSON-safe float, or None for NaN/Infinity/non-numeric values."""
    if value is None:
        return None
    try:
        f = float(value)  # type: ignore[arg-type]
        return None if (math.isnan(f) or math.isinf(f)) else f
    except (TypeError, ValueError):
        return None

_BATCH_SIZE = 50


def _bars_from_df(ticker: str, df: pd.DataFrame) -> list[PriceBar]:
    """Convert an auto_adjust=True yfinance DataFrame into PriceBar objects."""
    bars: list[PriceBar] = []
    for ts, row in df.iterrows():
        try:
            close = float(row["Close"])
            if math.isnan(close) or math.isinf(close) or close <= 0:
                continue
            vol = row.get("Volume", 0)
            volume = int(vol) if vol is not None and not (isinstance(vol, float) and math.isnan(vol)) else 0
            trade_date = ts.date() if hasattr(ts, "date") else date.fromisoformat(str(ts)[:10])
            bars.append(PriceBar(
                ticker=ticker,
                trade_date=trade_date,
                open=round(float(row["Open"]), 4),
                high=round(float(row["High"]), 4),
                low=round(float(row["Low"]), 4),
                close=round(close, 4),
                adjusted_close=round(close, 4),  # auto_adjust=True makes Close == Adj Close
                volume=volume,
                data_source="yfinance_batch",
            ))
        except (TypeError, ValueError):
            continue
    return bars


def _batch_download_prices(
    tickers: list[str],
    start_date: date,
    end_date: date,
) -> dict[str, list[PriceBar]]:
    """Download price history for all tickers in batches of 50."""
    all_bars: dict[str, list[PriceBar]] = {}

    for i in range(0, len(tickers), _BATCH_SIZE):
        batch = tickers[i : i + _BATCH_SIZE]
        try:
            data: pd.DataFrame = yf.download(
                batch,
                start=start_date.isoformat(),
                end=end_date.isoformat(),
                auto_adjust=True,
                group_by="ticker",
                threads=True,
                progress=False,
            )
            if data is None or data.empty:
                continue

            is_multi = isinstance(data.columns, pd.MultiIndex)

            for ticker in batch:
                try:
                    if len(batch) == 1:
                        df = data
                    elif is_multi:
                        if ticker not in data.columns.get_level_values(0):
                            continue
                        df = data[ticker]
                    else:
                        continue

                    df = df.dropna(subset=["Close"])
                    bars = _bars_from_df(ticker, df)
                    if bars:
                        all_bars[ticker] = bars
                except Exception:
                    logger.debug("Batch price parse failed for %s", ticker)
        except Exception:
            logger.exception("yf.download batch failed (offset %d)", i)

        if i + _BATCH_SIZE < len(tickers):
            time.sleep(0.5)

    return all_bars


# Limit to 3 concurrent scanner runs to avoid flooding Yahoo Finance
_SCAN_SEM = asyncio.Semaphore(3)

_PROFILE_CACHE_TTL = 3_600  # 1 hour


def _redis_client() -> _redis.Redis:  # type: ignore[type-arg]
    return _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)


def _cache_scan_profile(ticker: str, result: ScanResult, currency: str) -> None:
    """Write a lightweight profile to Redis so lookup/stock can skip yfinance."""
    data = {
        "ticker": ticker,
        "display_ticker": ticker.split(".")[0],
        "company_name": result.company_name,
        "currency": currency,
        "exchange": result.exchange,
        "current_price": result.close,
        "score": result.final_score,
        "momentum_classification": result.momentum_classification,
        "risk_classification": result.risk_classification,
        "sector": result.sector,
        "industry": result.industry,
    }
    try:
        _redis_client().setex(
            f"ymani:profile:v1:{ticker.upper()}",
            _PROFILE_CACHE_TTL,
            json.dumps(data),
        )
    except Exception:
        pass

_HISTORY_DAYS = 500

# Indian market universe identifiers
_INDIAN_UNIVERSES = {"NIFTY50", "NIFTYNEXT50", "SENSEX30"}
# Approximate INR per USD for market-cap filter conversion
_USD_TO_INR = 83.0


def _is_indian_universe(universe: str) -> bool:
    return universe.upper() in _INDIAN_UNIVERSES


@router.post("/run", response_model=ScannerResponse)
async def run_scanner(req: ScannerRequest) -> ScannerResponse:
    """
    Run the momentum scanner for a given universe and filter set.

    The user's min_score is always respected exactly as sent — it is never
    overridden. The current market regime is fetched from Redis (if cached)
    and returned in the response so the frontend can show the suggested
    threshold as informational text.
    """
    as_of = req.as_of_date or date.today()

    async with _SCAN_SEM:
        try:
            result = await asyncio.to_thread(_scan_sync, req, as_of)
        except Exception as exc:
            logger.exception("Scanner failed")
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    return result


def _scan_sync(req: ScannerRequest, as_of: date) -> ScannerResponse:
    regime_name, suggested_min_score = _read_regime()

    provider = get_market_data_provider()
    tickers = provider.get_universe_tickers(req.universe)

    if not tickers:
        raise ValueError(
            f"Unknown universe '{req.universe}'. Supported: SP500, NDX, NIFTY50, NIFTYNEXT50, SENSEX30."
        )

    is_indian = _is_indian_universe(req.universe)

    start_date = as_of - timedelta(days=_HISTORY_DAYS)
    total_scanned = len(tickers)

    # Bulk-read fundamental scores from Redis in one round-trip
    fs_map = bulk_get_scores(tickers)

    # Batch-download all price history up front (50 tickers per API call)
    logger.info("Scanner: batch downloading prices for %d tickers", len(tickers))
    prefetched: dict[str, list[PriceBar]] = _batch_download_prices(tickers, start_date, as_of)
    logger.info("Scanner: got price data for %d/%d tickers", len(prefetched), len(tickers))

    results: list[ScanResult] = []

    for ticker in tickers:
        fs, fs_estimated = fs_map.get(ticker, (50.0, True))
        row = _score_ticker(
            ticker, provider, start_date, as_of, req, fs, fs_estimated, is_indian,
            prefetched_bars=prefetched.get(ticker),
        )
        if row is not None:
            results.append(row)
            _cache_scan_profile(ticker, row, "INR" if is_indian else "USD")

    results.sort(key=lambda r: r.final_score, reverse=True)
    results = results[: req.limit]

    return ScannerResponse(
        as_of_date=as_of,
        universe=req.universe,
        total_scanned=total_scanned,
        total_passed=len(results),
        results=results,
        regime=regime_name,
        effective_min_score=suggested_min_score,
    )


def _read_regime() -> tuple[str | None, float | None]:
    """
    Read the current market regime from Redis cache and return
    (regime_name, suggested_min_score).

    The suggested score is informational only — it is never applied to
    filtering. Returns (None, None) when the cache is empty.
    """
    try:
        import json
        import redis as _redis
        from app.config import get_settings
        from app.engine.regime import REGIME_MIN_SCORES

        client = _redis.Redis.from_url(get_settings().redis_url, decode_responses=True)
        raw = client.get("ymani:regime:v1")
        if not raw:
            return None, None

        data = json.loads(raw)
        regime = data.get("regime")
        suggested = REGIME_MIN_SCORES.get(regime)
        return regime, float(suggested) if suggested is not None else None
    except Exception:
        logger.debug("Could not read regime from Redis", exc_info=True)
        return None, None


def _score_ticker(
    ticker: str,
    provider: MarketDataProvider,
    start_date: date,
    end_date: date,
    req: ScannerRequest,
    fundamental_score: float,
    is_fundamental_estimated: bool,
    is_indian: bool = False,
    prefetched_bars: list[PriceBar] | None = None,
) -> ScanResult | None:
    profile = provider.get_stock_profile(ticker)
    if profile is None:
        return None

    if profile.market_cap is not None:
        # yfinance returns INR for Indian stocks; frontend already sends raw rupees — no conversion needed
        if profile.market_cap < req.min_market_cap:
            return None

    bars = prefetched_bars if prefetched_bars is not None else provider.get_historical_prices(ticker, start_date, end_date)
    if not bars or len(bars) < 20:
        logger.debug("Skipping %s: insufficient data (%d bars)", ticker, len(bars) if bars else 0)
        return None

    latest_bar = bars[-1]
    close = latest_bar.adjusted_close
    if close is None or _sf(close) is None or close <= 0:
        logger.debug("Skipping %s: invalid close price %s", ticker, close)
        return None

    if close < req.min_price:
        return None

    if req.max_price is not None and close > req.max_price:
        return None

    indicators = compute_indicators(bars)
    returns = compute_returns(bars)

    avg_vol = indicators.get("avg_volume_20d")
    if avg_vol is not None:
        avg_dollar_vol = close * avg_vol
        if avg_dollar_vol < req.min_avg_daily_dollar_volume:
            return None

    score = compute_score(returns, indicators, fundamental_score=fundamental_score)

    if score.final_score < req.min_score:
        return None

    if fundamental_score < req.min_fundamental_score:
        return None

    currency = "INR" if is_indian else "USD"

    return ScanResult(
        ticker=ticker,
        company_name=profile.company_name,
        sector=profile.sector,
        industry=profile.industry,
        exchange=profile.exchange,
        market_cap=_sf(profile.market_cap),
        close=_sf(close),
        currency=currency,
        return_1m=_sf(returns.get("return_1m")),
        return_3m=_sf(returns.get("return_3m")),
        return_6m=_sf(returns.get("return_6m")),
        return_12m_ex_last_month=_sf(returns.get("return_12m_ex_last_month")),
        rsi_14=_sf(indicators.get("rsi_14")),
        ma_20=_sf(indicators.get("ma_20")),
        ma_50=_sf(indicators.get("ma_50")),
        ma_200=_sf(indicators.get("ma_200")),
        avg_volume_20d=_sf(indicators.get("avg_volume_20d")),
        relative_volume=_sf(indicators.get("relative_volume")),
        volatility_annualized=_sf(indicators.get("volatility_annualized")),
        pct_below_52w_high=_sf(indicators.get("pct_below_52w_high")),
        price_momentum_score=_sf(score.price_momentum_score),
        relative_strength_score=_sf(score.relative_strength_score),
        trend_quality_score=_sf(score.trend_quality_score),
        volume_confirmation_score=_sf(score.volume_confirmation_score),
        base_score=_sf(score.base_score),
        penalties=[PenaltyItem(**p) for p in score.penalties],
        final_score=_sf(score.final_score) or 0.0,
        momentum_classification=score.momentum_classification,
        risk_classification=score.risk_classification,
        fundamental_score=round(fundamental_score, 2),
        is_fundamental_estimated=is_fundamental_estimated,
    )
