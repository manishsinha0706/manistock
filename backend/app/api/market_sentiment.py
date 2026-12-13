"""Market sentiment endpoint — VIX, sector breadth, SPY momentum."""
from __future__ import annotations

import asyncio
import logging
from datetime import date, timedelta

from fastapi import APIRouter

router = APIRouter(prefix="/market", tags=["sentiment"])
logger = logging.getLogger(__name__)


@router.get("/sentiment")
async def market_sentiment():
    def _fetch():
        import yfinance as yf

        # ── VIX ──────────────────────────────────────────────────────────────
        try:
            vix_ticker = yf.Ticker("^VIX")
            vix_level = float(vix_ticker.fast_info.last_price or 20)
        except Exception:
            vix_level = 20.0

        # ── SPY 1-month return ────────────────────────────────────────────────
        try:
            spy_ticker = yf.Ticker("SPY")
            today = date.today()
            hist = spy_ticker.history(start=today - timedelta(days=35), end=today)
            if len(hist) >= 2:
                spy_1m_return = float((hist["Close"].iloc[-1] / hist["Close"].iloc[0] - 1) * 100)
                spy_price = float(hist["Close"].iloc[-1])
            else:
                spy_1m_return = 0.0
                spy_price = float(spy_ticker.fast_info.last_price or 0)
        except Exception:
            spy_1m_return = 0.0
            spy_price = 0.0

        # ── Map to sentiment ──────────────────────────────────────────────────
        if vix_level < 13:
            vix_label, vix_signal = "Very Low", "bullish"
        elif vix_level < 18:
            vix_label, vix_signal = "Low", "bullish"
        elif vix_level < 22:
            vix_label, vix_signal = "Moderate", "neutral"
        elif vix_level < 28:
            vix_label, vix_signal = "Elevated", "bearish"
        else:
            vix_label, vix_signal = "High Fear", "bearish"

        # Score: VIX score (inverted) + SPY momentum
        # VIX < 13 → 90, 13–18 → 70, 18–22 → 55, 22–28 → 35, >28 → 15
        vix_score_map = [(13, 88), (18, 70), (22, 54), (28, 33), (999, 14)]
        vix_score = next(s for thresh, s in vix_score_map if vix_level <= thresh)

        spy_bonus = min(10, max(-10, spy_1m_return * 0.8))
        raw = vix_score + spy_bonus
        overall_score = max(5, min(95, int(raw)))

        if overall_score >= 75:
            overall_label, overall_color = "Greed", "green"
        elif overall_score >= 55:
            overall_label, overall_color = "Neutral", "blue"
        elif overall_score >= 35:
            overall_label, overall_color = "Fear", "orange"
        else:
            overall_label, overall_color = "Extreme Fear", "red"

        return {
            "overall_score": overall_score,
            "overall_label": overall_label,
            "overall_color": overall_color,
            "vix": round(vix_level, 2),
            "vix_label": vix_label,
            "vix_signal": vix_signal,
            "spy_price": round(spy_price, 2),
            "spy_1m_return": round(spy_1m_return, 2),
            "indicators": [
                {
                    "name": "VIX (Volatility Index)",
                    "value": f"{vix_level:.1f}",
                    "signal": vix_signal,
                    "note": f"{vix_label} volatility — {'markets are calm' if vix_signal == 'bullish' else 'some uncertainty in the market'}",
                },
                {
                    "name": "S&P 500 (SPY) 1-Month",
                    "value": f"{spy_1m_return:+.1f}%",
                    "signal": "bullish" if spy_1m_return > 1 else "bearish" if spy_1m_return < -1 else "neutral",
                    "note": f"SPY at ${spy_price:.0f}",
                },
            ],
        }

    try:
        return await asyncio.to_thread(_fetch)
    except Exception as exc:
        logger.warning("Market sentiment fetch failed: %s", exc)
        return {
            "overall_score": 50,
            "overall_label": "Unavailable",
            "overall_color": "slate",
            "vix": None,
            "vix_label": "—",
            "vix_signal": "neutral",
            "spy_price": None,
            "spy_1m_return": None,
            "indicators": [],
        }
