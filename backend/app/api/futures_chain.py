"""
Futures chain endpoint.

For Indian stocks (.NS / .BO):
  Fetches the NSE futures chain (3 expiries) using the unofficial NSE
  derivative-quote API.  Requires a live browser-like session to pass
  cookie validation.

For US stocks:
  Single-stock futures are not available in the US (delisted 2020).
  Returns the three most relevant index futures (ES=F / NQ=F / RTY=F)
  as market context, plus an options-implied forward price when options
  data is available.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from fastapi import APIRouter, HTTPException

router = APIRouter(prefix="/stocks", tags=["futures"])
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Index futures context for US stocks (by sector)
# ---------------------------------------------------------------------------

_SECTOR_INDEX_FUTURES: dict[str, list[str]] = {
    "Technology":           ["NQ=F", "ES=F"],
    "Communication Services":["NQ=F", "ES=F"],
    "Consumer Discretionary":["NQ=F", "ES=F"],
    "Healthcare":           ["ES=F", "RTY=F"],
    "Financials":           ["ES=F", "YM=F"],
    "Industrials":          ["ES=F", "RTY=F", "YM=F"],
    "Energy":               ["ES=F", "CL=F"],
    "Materials":            ["ES=F", "GC=F"],
    "Real Estate":          ["ES=F"],
    "Consumer Staples":     ["ES=F", "YM=F"],
    "Utilities":            ["ES=F"],
}

_FUTURES_LABELS: dict[str, str] = {
    "ES=F":  "S&P 500 E-mini",
    "NQ=F":  "Nasdaq 100 E-mini",
    "RTY=F": "Russell 2000 E-mini",
    "YM=F":  "Dow Jones E-mini",
    "CL=F":  "Crude Oil (WTI)",
    "GC=F":  "Gold",
}

_NSE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Referer": "https://www.nseindia.com/",
    "X-Requested-With": "XMLHttpRequest",
}


# ---------------------------------------------------------------------------
# NSE fetch (Indian stocks)
# ---------------------------------------------------------------------------

def _fetch_nse_futures(symbol: str) -> list[dict[str, Any]]:
    """
    Fetch NSE futures chain for the given symbol (no .NS suffix).
    Returns list of contract dicts, one per expiry (near/mid/far).
    """
    import httpx

    sym = symbol.upper().replace(".NS", "").replace(".BO", "")

    with httpx.Client(
        headers=_NSE_HEADERS,
        follow_redirects=True,
        timeout=15,
    ) as client:
        # Warm up — get cookies
        try:
            client.get("https://www.nseindia.com/", timeout=10)
            time.sleep(0.5)
        except Exception:
            pass

        url = f"https://www.nseindia.com/api/quote-derivative?symbol={sym}"
        resp = client.get(url, timeout=12)
        resp.raise_for_status()
        data = resp.json()

    stocks = data.get("stocks", [])
    underlying_value: float | None = None
    contracts: list[dict[str, Any]] = []

    for item in stocks:
        meta = item.get("metadata", {})
        if meta.get("instrumentType") != "Stock Futures":
            continue

        if underlying_value is None:
            underlying_value = meta.get("underlyingValue")

        futures_price = meta.get("lastPrice") or meta.get("openPrice") or 0.0
        spot = underlying_value or 0.0
        basis = round(futures_price - spot, 2) if spot else None
        basis_pct = round(basis / spot * 100, 3) if (basis is not None and spot) else None

        market_data = item.get("marketDeptOrderBook", {})
        trade_info = market_data.get("tradeInfo", {})

        contracts.append({
            "expiry":              meta.get("expiryDate", ""),
            "futures_price":       round(futures_price, 2),
            "spot_price":          round(spot, 2) if spot else None,
            "basis":               basis,
            "basis_pct":           basis_pct,
            "change":              round(meta.get("change", 0), 2),
            "change_pct":          round(meta.get("pChange", 0), 2),
            "open":                round(meta.get("openPrice", 0), 2),
            "high":                round(meta.get("highPrice", 0), 2),
            "low":                 round(meta.get("lowPrice", 0), 2),
            "prev_close":          round(meta.get("prevClose", 0), 2),
            "volume":              int(meta.get("volume") or trade_info.get("tradedVolume", 0) or 0),
            "open_interest":       int(meta.get("openInterest") or trade_info.get("openInterest", 0) or 0),
            "oi_change":           int(meta.get("changeinOpenInterest") or 0),
            "oi_change_pct":       round(meta.get("pchangeinOpenInterest", 0), 2),
            "lot_size":            int(meta.get("numberOfContractsTraded") or trade_info.get("marketLot", 0) or 0),
            "total_buy_qty":       int(meta.get("totalBuyQuantity") or market_data.get("totalBuyQuantity", 0) or 0),
            "total_sell_qty":      int(meta.get("totalSellQuantity") or market_data.get("totalSellQuantity", 0) or 0),
            "last_trade_time":     meta.get("lastUpdateTime", ""),
        })

    # Keep at most 3 expiries (near / mid / far)
    return contracts[:3]


# ---------------------------------------------------------------------------
# US index futures context
# ---------------------------------------------------------------------------

def _fetch_index_futures(sector: str) -> list[dict[str, Any]]:
    import yfinance as yf

    symbols = _SECTOR_INDEX_FUTURES.get(sector, ["ES=F", "NQ=F"])[:3]
    results = []
    for sym in symbols:
        try:
            t = yf.Ticker(sym)
            info = t.fast_info
            price = float(info.last_price or 0)
            prev  = float(info.previous_close or price)
            chg   = round(price - prev, 2)
            chg_pct = round(chg / prev * 100, 2) if prev else None
            results.append({
                "symbol":    sym,
                "label":     _FUTURES_LABELS.get(sym, sym),
                "price":     round(price, 2),
                "change":    chg,
                "change_pct":chg_pct,
            })
        except Exception as exc:
            logger.debug("Index futures fetch failed for %s: %s", sym, exc)
    return results


def _fetch_us_stock_futures(ticker: str) -> dict[str, Any]:
    """
    For US stocks — return index futures context + options-implied forward.
    """
    import yfinance as yf

    t = yf.Ticker(ticker)
    try:
        sector = (t.info or {}).get("sector", "Technology")
    except Exception:
        sector = "Technology"

    index_futures = _fetch_index_futures(sector)

    # Options-implied forward (near ATM, nearest expiry)
    implied_forward: dict | None = None
    try:
        exps = t.options
        if exps:
            expiry = exps[0]
            chain = t.option_chain(expiry)
            spot = float(t.fast_info.last_price or 0)
            if spot and not chain.calls.empty and not chain.puts.empty:
                # Find ATM strike
                strikes = sorted(chain.calls["strike"].tolist())
                atm = min(strikes, key=lambda s: abs(s - spot))
                call_row = chain.calls[chain.calls["strike"] == atm]
                put_row  = chain.puts[chain.puts["strike"] == atm]
                if not call_row.empty and not put_row.empty:
                    call_price = float(call_row["lastPrice"].iloc[0])
                    put_price  = float(put_row["lastPrice"].iloc[0])
                    # Put-call parity: F = K + (C - P) × e^(rT)
                    forward = round(atm + call_price - put_price, 2)
                    implied_forward = {
                        "expiry":   expiry,
                        "strike":   atm,
                        "spot":     round(spot, 2),
                        "forward":  forward,
                        "premium":  round(forward - spot, 2),
                        "premium_pct": round((forward - spot) / spot * 100, 2) if spot else None,
                    }
    except Exception as exc:
        logger.debug("Implied forward calc failed for %s: %s", ticker, exc)

    return {
        "type": "us_context",
        "sector": sector,
        "index_futures": index_futures,
        "implied_forward": implied_forward,
        "note": (
            "Single-stock futures are not traded in the US (OneChicago delisted 2020). "
            "Index futures below reflect the broader market context for this sector. "
            "The implied forward price is derived from near-term ATM options via put-call parity."
        ),
    }


# ---------------------------------------------------------------------------
# Route
# ---------------------------------------------------------------------------

@router.get("/{ticker}/futures")
async def get_futures(ticker: str) -> dict[str, Any]:
    """
    Return futures data for a ticker.

    Indian stocks (.NS / .BO): NSE single-stock futures chain (3 expiries).
    US stocks: index futures context + options-implied forward price.
    """
    ticker_upper = ticker.upper()
    is_indian = ticker_upper.endswith(".NS") or ticker_upper.endswith(".BO")

    if is_indian:
        try:
            contracts = await asyncio.to_thread(_fetch_nse_futures, ticker_upper)
            if not contracts:
                raise HTTPException(
                    status_code=404,
                    detail=f"No futures contracts found for {ticker_upper}. "
                           "Only F&O-eligible stocks have NSE futures.",
                )
            return {
                "ticker":    ticker_upper,
                "market":    "NSE",
                "type":      "single_stock_futures",
                "contracts": contracts,
            }
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("NSE futures fetch failed for %s: %s", ticker_upper, exc)
            raise HTTPException(
                status_code=503,
                detail=f"NSE futures data temporarily unavailable: {exc}",
            )
    else:
        try:
            data = await asyncio.to_thread(_fetch_us_stock_futures, ticker_upper)
            return {"ticker": ticker_upper, "market": "US", **data}
        except Exception as exc:
            logger.warning("US futures context fetch failed for %s: %s", ticker_upper, exc)
            raise HTTPException(status_code=503, detail=str(exc))
