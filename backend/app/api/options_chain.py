"""Options chain endpoint — US stocks only (yfinance data)."""
from __future__ import annotations

import asyncio
import logging
from typing import Optional

import pandas as pd
from fastapi import APIRouter, HTTPException

router = APIRouter(prefix="/stocks", tags=["options"])
logger = logging.getLogger(__name__)


@router.get("/{ticker}/options/expiries")
async def get_options_expiries(ticker: str):
    """Return list of available option expiry dates for a US ticker."""
    ticker_upper = ticker.upper()

    def _fetch():
        import yfinance as yf
        t = yf.Ticker(ticker_upper)
        exps = t.options
        return {"ticker": ticker_upper, "expiries": list(exps) if exps else []}

    try:
        return await asyncio.to_thread(_fetch)
    except Exception as exc:
        logger.warning("Options expiries fetch failed for %s: %s", ticker_upper, exc)
        raise HTTPException(status_code=503, detail=f"Options data unavailable for {ticker_upper}")


@router.get("/{ticker}/options/chain")
async def get_options_chain(ticker: str, expiry: str):
    """Return calls + puts ATM ± 6 strikes for a given expiry."""
    ticker_upper = ticker.upper()

    # Block Indian tickers — no options data available
    if ticker_upper.endswith(".NS") or ticker_upper.endswith(".BO"):
        raise HTTPException(status_code=400, detail="Options data not available for Indian stocks")

    def _fetch():
        import yfinance as yf
        t = yf.Ticker(ticker_upper)

        exps = t.options
        if not exps or expiry not in exps:
            available = list(exps[:5]) if exps else []
            raise ValueError(f"Expiry {expiry!r} not found. Available: {available}")

        chain = t.option_chain(expiry)

        try:
            current_price = float(t.fast_info.last_price or 0)
        except Exception:
            current_price = 0.0

        def filter_atm(df: pd.DataFrame, n: int = 6) -> pd.DataFrame:
            if df.empty:
                return df
            df = df.sort_values("strike").reset_index(drop=True)
            if current_price > 0:
                diffs = (df["strike"] - current_price).abs()
                atm_idx = int(diffs.idxmin())
                start = max(0, atm_idx - n)
                end = min(len(df), atm_idx + n + 1)
                return df.iloc[start:end]
            return df.head(n * 2 + 1)

        def to_rows(df: pd.DataFrame) -> list[dict]:
            rows = []
            for _, row in df.iterrows():
                iv_raw = row.get("impliedVolatility")
                rows.append({
                    "contract": str(row.get("contractSymbol", "")),
                    "strike": float(row.get("strike", 0)),
                    "last": float(row.get("lastPrice", 0) or 0),
                    "bid": float(row.get("bid", 0) or 0),
                    "ask": float(row.get("ask", 0) or 0),
                    "volume": int(row.get("volume", 0) or 0) if pd.notna(row.get("volume")) else 0,
                    "open_interest": int(row.get("openInterest", 0) or 0) if pd.notna(row.get("openInterest")) else 0,
                    "iv": round(float(iv_raw) * 100, 1) if pd.notna(iv_raw) and iv_raw is not None else None,
                    "itm": bool(row.get("inTheMoney", False)),
                })
            return rows

        calls_filtered = filter_atm(chain.calls)
        puts_filtered  = filter_atm(chain.puts)

        # ── Directional summary across FULL chain (not just ATM window) ──────
        def _safe_sum(df: pd.DataFrame, col: str) -> int:
            if df.empty or col not in df.columns:
                return 0
            return int(df[col].fillna(0).sum())

        total_call_vol = _safe_sum(chain.calls, "volume")
        total_put_vol  = _safe_sum(chain.puts,  "volume")
        total_call_oi  = _safe_sum(chain.calls, "openInterest")
        total_put_oi   = _safe_sum(chain.puts,  "openInterest")

        # Put/call ratio (volume)
        pc_ratio_vol = round(total_put_vol / total_call_vol, 2) if total_call_vol else None
        pc_ratio_oi  = round(total_put_oi  / total_call_oi,  2) if total_call_oi  else None

        if pc_ratio_vol is None:
            bias, bias_color = "Unknown", "slate"
        elif pc_ratio_vol < 0.6:
            bias, bias_color = "Bullish", "green"
        elif pc_ratio_vol < 0.9:
            bias, bias_color = "Mildly Bullish", "emerald"
        elif pc_ratio_vol < 1.1:
            bias, bias_color = "Neutral", "blue"
        elif pc_ratio_vol < 1.4:
            bias, bias_color = "Mildly Bearish", "orange"
        else:
            bias, bias_color = "Bearish", "red"

        # Highest OI strikes (gamma walls)
        def _top_oi_strike(df: pd.DataFrame) -> float | None:
            if df.empty or "openInterest" not in df.columns:
                return None
            idx = df["openInterest"].fillna(0).idxmax()
            return float(df.loc[idx, "strike"])

        top_call_oi_strike = _top_oi_strike(chain.calls)
        top_put_oi_strike  = _top_oi_strike(chain.puts)

        return {
            "ticker": ticker_upper,
            "expiry": expiry,
            "current_price": current_price,
            "calls": to_rows(calls_filtered),
            "puts": to_rows(puts_filtered),
            "summary": {
                "total_call_vol": total_call_vol,
                "total_put_vol":  total_put_vol,
                "total_call_oi":  total_call_oi,
                "total_put_oi":   total_put_oi,
                "pc_ratio_vol":   pc_ratio_vol,
                "pc_ratio_oi":    pc_ratio_oi,
                "bias":           bias,
                "bias_color":     bias_color,
                "top_call_oi_strike": top_call_oi_strike,
                "top_put_oi_strike":  top_put_oi_strike,
            },
        }

    try:
        return await asyncio.to_thread(_fetch)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.warning("Options chain fetch failed for %s/%s: %s", ticker_upper, expiry, exc)
        raise HTTPException(status_code=503, detail=f"Options chain unavailable: {exc}")
