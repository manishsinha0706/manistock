"""Portfolio analysis endpoint."""
from __future__ import annotations

import asyncio
from datetime import date, timedelta

from fastapi import APIRouter
from pydantic import BaseModel

from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.factory import get_market_data_provider
from app.providers.fmp_provider import bulk_get_scores

router = APIRouter(prefix="/portfolio", tags=["portfolio"])

_HISTORY_DAYS = 500


class HoldingInput(BaseModel):
    ticker: str
    shares: float
    cost_basis: float  # per share
    purchase_date: str | None = None
    notes: str | None = None


class PortfolioRequest(BaseModel):
    holdings: list[HoldingInput]


def _thesis_status(score: float, ma_50: float | None, ma_200: float | None, current_price: float) -> tuple[str, str]:
    """Return (thesis_status, thesis_color) based on score and moving averages."""
    if ma_50 is None or ma_200 is None:
        return "Under Review", "yellow"

    near_ma50 = abs(current_price - ma_50) / ma_50 <= 0.03

    if current_price > ma_50 and score > 60:
        return "Intact", "green"
    elif near_ma50 or (current_price <= ma_50 and 45 <= score <= 60):
        return "Under Review", "yellow"
    elif current_price < ma_50 and 30 <= score < 45:
        return "Weakening", "orange"
    elif current_price < ma_200 and score < 30:
        return "Broken", "red"
    else:
        return "Under Review", "yellow"


def _analyse_holding(holding: HoldingInput, bulk_scores: dict) -> dict | None:
    ticker = holding.ticker.upper()
    provider = get_market_data_provider()

    profile = provider.get_stock_profile(ticker)
    company_name = profile.company_name if profile else ticker
    sector = profile.sector if profile else "Unknown"

    today = date.today()
    start = today - timedelta(days=_HISTORY_DAYS)
    bars = provider.get_historical_prices(ticker, start, today)
    if not bars:
        return None

    ind = compute_indicators(bars)
    ret = compute_returns(bars)

    fundamental_score = None
    if ticker in bulk_scores:
        fundamental_score = bulk_scores[ticker][0] if isinstance(bulk_scores[ticker], tuple) else None

    score_result = compute_score(ret, ind, fundamental_score=fundamental_score)

    current_price = bars[-1].close if bars else None
    if current_price is None:
        return None

    ma_50 = ind.get("ma_50")
    ma_200 = ind.get("ma_200")

    thesis_status, thesis_color = _thesis_status(score_result.final_score, ma_50, ma_200, current_price)

    current_value = holding.shares * current_price
    total_cost = holding.shares * holding.cost_basis
    gain_loss = current_value - total_cost
    gain_loss_pct = (gain_loss / total_cost * 100) if total_cost else 0.0

    return {
        "ticker": ticker,
        "company_name": company_name,
        "sector": sector,
        "shares": holding.shares,
        "cost_basis_per_share": holding.cost_basis,
        "purchase_date": holding.purchase_date,
        "notes": holding.notes,
        "current_price": current_price,
        "current_value": current_value,
        "total_cost": total_cost,
        "gain_loss": gain_loss,
        "gain_loss_pct": gain_loss_pct,
        "weight": 0.0,  # filled in after totals
        "score": score_result.final_score,
        "momentum_classification": score_result.momentum_classification,
        "thesis_status": thesis_status,
        "thesis_color": thesis_color,
        "ma_50": ma_50,
        "ma_200": ma_200,
    }


@router.post("/analyse")
async def analyse_portfolio(request: PortfolioRequest) -> dict:
    tickers = [h.ticker.upper() for h in request.holdings]
    bulk_scores: dict = await asyncio.to_thread(bulk_get_scores, tickers)

    async def _process_holding(holding: HoldingInput) -> dict | None:
        try:
            return await asyncio.to_thread(_analyse_holding, holding, bulk_scores)
        except Exception:
            return None

    results = await asyncio.gather(*[_process_holding(h) for h in request.holdings])

    holdings: list[dict] = []
    errors: list[str] = []

    for holding, result in zip(request.holdings, results):
        if result is None:
            errors.append(f"Failed to fetch data for {holding.ticker.upper()}")
        else:
            holdings.append(result)

    if not holdings:
        return {
            "holdings": [],
            "errors": errors,
            "summary": {},
            "sector_allocation": {},
            "concentration_warnings": [],
            "highlights": {},
        }

    total_value = sum(h["current_value"] for h in holdings)
    total_cost = sum(h["total_cost"] for h in holdings)
    total_gain_loss = total_value - total_cost
    total_gain_loss_pct = (total_gain_loss / total_cost * 100) if total_cost else 0.0

    for h in holdings:
        h["weight"] = (h["current_value"] / total_value * 100) if total_value else 0.0

    portfolio_momentum_score = sum(h["weight"] * h["score"] / 100 for h in holdings)

    # Sector allocation
    sector_allocation: dict[str, float] = {}
    for h in holdings:
        sector = h["sector"] or "Unknown"
        sector_allocation[sector] = sector_allocation.get(sector, 0.0) + h["weight"]

    # Concentration warnings
    concentration_warnings: list[str] = []
    for h in holdings:
        if h["weight"] > 20:
            concentration_warnings.append(
                f"{h['ticker']} represents {h['weight']:.1f}% of the portfolio (exceeds 20% single-position limit)"
            )
        if h["score"] < 40:
            concentration_warnings.append(
                f"{h['ticker']} has weakening momentum (score: {h['score']:.1f})"
            )
        if h["ma_200"] is not None and h["current_price"] < h["ma_200"]:
            concentration_warnings.append(
                f"{h['ticker']} is trading below its 200-day moving average"
            )

    for sector, pct in sector_allocation.items():
        if pct > 40:
            concentration_warnings.append(
                f"{sector} sector represents {pct:.1f}% of portfolio (exceeds 40% sector limit)"
            )

    # Highlights
    best = max(holdings, key=lambda h: h["gain_loss_pct"])
    worst = min(holdings, key=lambda h: h["gain_loss_pct"])
    strongest = max(holdings, key=lambda h: h["score"])
    weakest = min(holdings, key=lambda h: h["score"])

    highlights = {
        "best_performer": best["ticker"],
        "best_return": best["gain_loss_pct"],
        "worst_performer": worst["ticker"],
        "worst_return": worst["gain_loss_pct"],
        "strongest_momentum": strongest["ticker"],
        "strongest_score": strongest["score"],
        "weakest_momentum": weakest["ticker"],
        "weakest_score": weakest["score"],
    }

    return {
        "holdings": holdings,
        "errors": errors,
        "summary": {
            "total_value": total_value,
            "total_cost": total_cost,
            "total_gain_loss": total_gain_loss,
            "total_gain_loss_pct": total_gain_loss_pct,
            "portfolio_momentum_score": portfolio_momentum_score,
            "holding_count": len(holdings),
        },
        "sector_allocation": sector_allocation,
        "concentration_warnings": concentration_warnings,
        "highlights": highlights,
    }
