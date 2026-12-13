import asyncio
import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.my_stocks import UserHolding, UserWatchlistItem

router = APIRouter(prefix="/my-stocks", tags=["my-stocks-db"])
logger = logging.getLogger(__name__)

_MAX_HISTORY_YEARS = 5


# ── Pydantic request schemas ──────────────────────────────────────────────────

class HoldingCreate(BaseModel):
    country: str
    ticker: str
    company_name: str
    shares: float
    cost_basis: Optional[float] = None
    purchase_date: Optional[date] = None
    notes: Optional[str] = None


class WatchlistItemCreate(BaseModel):
    country: str
    ticker: str
    company_name: str
    target_entry: Optional[float] = None
    invalidation: Optional[float] = None
    notes: Optional[str] = None


# ── Serialisation helpers ─────────────────────────────────────────────────────

def _display(ticker: str) -> str:
    return ticker.replace(".NS", "").replace(".BO", "").replace("-USD", "")


def _holding_out(h: UserHolding) -> dict:
    return {
        "id": h.id,
        "country": h.country,
        "ticker": h.ticker,
        "display_ticker": _display(h.ticker),
        "company_name": h.company_name,
        "shares": float(h.shares),
        "cost_basis": float(h.cost_basis) if h.cost_basis is not None else 0.0,
        "purchase_date": h.purchase_date.isoformat() if h.purchase_date else "",
        "notes": h.notes or "",
        "created_at": h.created_at,
        "cost_basis_auto_fetched": h.cost_basis_auto_fetched,
    }


def _watch_out(w: UserWatchlistItem) -> dict:
    return {
        "id": w.id,
        "country": w.country,
        "ticker": w.ticker,
        "display_ticker": _display(w.ticker),
        "company_name": w.company_name,
        "target_entry": float(w.target_entry) if w.target_entry is not None else 0.0,
        "invalidation": float(w.invalidation) if w.invalidation is not None else 0.0,
        "notes": w.notes or "",
        "created_at": w.created_at,
    }


# ── Cost basis auto-fetch ─────────────────────────────────────────────────────

def _adjust_date_for_weekends(d: date) -> date:
    """Roll back to Friday if d falls on a weekend."""
    while d.weekday() >= 5:  # 5=Sat, 6=Sun
        d -= timedelta(days=1)
    return d


async def _auto_fetch_cost_basis(
    ticker: str, purchase_date: date
) -> tuple[float | None, date | None, str | None]:
    """
    Returns (cost, actual_trade_date, note_for_frontend).
    Returns (None, None, error_note) when data is unavailable.
    """
    today = date.today()

    # >5 years back — yfinance adjusted data is unreliable
    if purchase_date < today - timedelta(days=_MAX_HISTORY_YEARS * 365):
        return None, None, "Historical price unavailable for dates more than 5 years ago — please enter cost basis manually"

    # Today or future → use yesterday
    target = purchase_date
    note: str | None = None
    if purchase_date >= today:
        target = today - timedelta(days=1)
        note = "Market may be open — using previous close as estimate"

    # Roll weekends back to Friday
    adjusted = _adjust_date_for_weekends(target)
    if adjusted != target:
        note = note or "Weekend date — using Friday closing price"

    # Fetch a 7-day window to cover holidays
    try:
        from app.providers.factory import get_market_data_provider
        provider = get_market_data_provider()
        bars = await asyncio.to_thread(
            provider.get_historical_prices,
            ticker,
            adjusted,
            adjusted + timedelta(days=7),
        )
        if not bars:
            return None, None, "No price data found for this date — please enter cost basis manually"

        closest = min(bars, key=lambda p: abs((p.trade_date - adjusted).days))
        logger.info(
            "Auto-fetched cost basis for %s: %.4f on %s (requested %s)",
            ticker, closest.close, closest.trade_date, purchase_date,
        )
        return closest.close, closest.trade_date, note
    except Exception as exc:
        logger.warning("Cost basis auto-fetch failed for %s: %s", ticker, exc)
        return None, None, "Price lookup failed — please enter cost basis manually"


# ── Holdings endpoints ────────────────────────────────────────────────────────

@router.get("/holdings")
async def list_holdings(db: AsyncSession = Depends(get_db)) -> list[dict]:
    result = await db.execute(select(UserHolding).order_by(UserHolding.created_at))
    return [_holding_out(h) for h in result.scalars().all()]


@router.post("/holdings", status_code=201)
async def create_holding(
    body: HoldingCreate, db: AsyncSession = Depends(get_db)
) -> dict:
    ticker = body.ticker.strip().upper()

    # ── Duplicate check — merge if ticker already exists ──────────────────────
    existing_result = await db.execute(
        select(UserHolding).where(UserHolding.ticker == ticker)
    )
    existing = existing_result.scalar_one_or_none()

    if existing is not None:
        new_shares = Decimal(str(body.shares))
        total_shares = existing.shares + new_shares

        # Resolve new cost basis (auto-fetch if blank + date given)
        new_cost: Decimal | None = Decimal(str(body.cost_basis)) if body.cost_basis else None
        if new_cost is None and body.purchase_date:
            fetched_price, _, _ = await _auto_fetch_cost_basis(ticker, body.purchase_date)
            if fetched_price is not None:
                new_cost = Decimal(str(round(fetched_price, 4)))

        # Weighted average cost basis
        if existing.cost_basis is not None and new_cost is not None:
            avg_cost: Decimal | None = (
                (existing.shares * existing.cost_basis + new_shares * new_cost) / total_shares
            )
        elif existing.cost_basis is not None:
            avg_cost = existing.cost_basis
        else:
            avg_cost = new_cost

        existing.shares = total_shares
        existing.cost_basis = avg_cost
        if not existing.purchase_date and body.purchase_date:
            existing.purchase_date = body.purchase_date
        if not existing.notes and body.notes:
            existing.notes = body.notes

        await db.commit()
        await db.refresh(existing)

        sym = "₹" if ticker.endswith(".NS") or ticker.endswith(".BO") else "$"
        result = _holding_out(existing)
        result["updated"] = True
        result["message"] = (
            f"Added {float(new_shares):g} shares to existing {_display(ticker)} holding. "
            f"New total: {float(total_shares):g} shares"
            + (f" at avg cost {sym}{float(avg_cost):.2f}" if avg_cost is not None else "")
        )
        return result

    # ── Create path — new ticker ──────────────────────────────────────────────
    cost_basis_value: Decimal | None = (
        Decimal(str(body.cost_basis)) if body.cost_basis else None
    )
    auto_fetched = False
    cost_basis_date: date | None = None
    auto_note: str | None = None

    if (not body.cost_basis) and body.purchase_date:
        fetched_price, fetched_date, auto_note = await _auto_fetch_cost_basis(
            ticker, body.purchase_date
        )
        if fetched_price is not None:
            cost_basis_value = Decimal(str(round(fetched_price, 4)))
            cost_basis_date = fetched_date
            auto_fetched = True

    h = UserHolding(
        country=body.country,
        ticker=ticker,
        company_name=body.company_name,
        shares=Decimal(str(body.shares)),
        cost_basis=cost_basis_value,
        purchase_date=body.purchase_date,
        notes=body.notes,
        cost_basis_auto_fetched=auto_fetched,
    )
    db.add(h)
    await db.commit()
    await db.refresh(h)

    result = _holding_out(h)
    result["updated"] = False
    result["cost_basis_date"] = (
        cost_basis_date.isoformat() if cost_basis_date
        else (h.purchase_date.isoformat() if h.purchase_date else "")
    )
    if auto_note:
        result["cost_basis_note"] = auto_note
    return result


# ── Deep analysis helpers ─────────────────────────────────────────────────────

_SECTOR_OUTLOOK: dict[str, dict] = {
    "Energy": {
        "five_year_verdict": "Cautious",
        "thesis": (
            "Traditional oil & gas faces structural headwinds: energy transition mandates, "
            "rising renewables competitiveness, and long-term demand uncertainty. "
            "Integrated majors with low breakeven costs and credible energy transition plans are more resilient. "
            "If your position is in a pure-play E&P name, the 5-year thesis is under pressure unless oil stays above $80."
        ),
        "tailwinds": ["Energy security demand post-Ukraine", "LNG export growth", "Emerging market energy demand"],
        "headwinds": ["Decarbonisation policy pressure", "ESG capital reallocation", "Renewables cost decline"],
    },
    "Technology": {
        "five_year_verdict": "Bullish",
        "thesis": (
            "Technology has durable secular tailwinds: AI adoption, cloud migration, and digital transformation. "
            "The AI wave is early-innings and spending is accelerating. High-quality compounders with moats "
            "(recurring revenue, switching costs, network effects) are strong 5-year holds. "
            "Valuation discipline matters — overpaying for growth can erase years of returns."
        ),
        "tailwinds": ["AI and automation adoption", "Cloud migration runway", "Software recurring revenue"],
        "headwinds": ["High valuations vulnerable to rate rises", "Regulatory antitrust risk", "Geopolitical chip restrictions"],
    },
    "Healthcare": {
        "five_year_verdict": "Bullish",
        "thesis": (
            "Healthcare benefits from ageing demographics, biopharmaceutical innovation, and GLP-1/obesity drug tailwinds. "
            "It is defensive with growth characteristics — a solid 5-year hold category. "
            "Patent cliffs and drug pricing regulation are risks to watch for pharma names specifically."
        ),
        "tailwinds": ["Ageing demographics", "GLP-1 and obesity drug revolution", "Oncology pipeline"],
        "headwinds": ["Drug pricing regulation risk", "Patent cliffs for large pharma", "Clinical trial failures"],
    },
    "Financial Services": {
        "five_year_verdict": "Neutral",
        "thesis": (
            "Financials are rate-sensitive and macro-dependent. Banks benefit from higher-for-longer rates but face "
            "credit cycle risk if the economy slows. Asset managers and payment networks are higher-quality compounders. "
            "5-year outlook depends heavily on the rate environment and credit cycle timing."
        ),
        "tailwinds": ["Higher rate environment benefits net interest margins", "Wealth management demand", "Digital payment growth"],
        "headwinds": ["Credit cycle risk", "Regulatory capital requirements", "Fintech disruption"],
    },
    "Consumer Cyclical": {
        "five_year_verdict": "Neutral",
        "thesis": (
            "Consumer discretionary is highly sensitive to consumer confidence and disposable income. "
            "Premium brands with pricing power can compound well over 5 years; commodity retailers face margin pressure. "
            "Watch for signs of consumer trade-down — this sector suffers most in a slowdown."
        ),
        "tailwinds": ["Premiumisation trend", "E-commerce secular growth", "Emerging market consumer spending"],
        "headwinds": ["Consumer debt levels", "Inflation squeeze on discretionary spending", "Interest rates hitting big-ticket purchases"],
    },
    "Consumer Defensive": {
        "five_year_verdict": "Bullish",
        "thesis": (
            "Consumer staples offer recession-resilient cash flows and reliable dividends — a solid 5-year hold. "
            "Pricing power is the key differentiator; companies that passed through inflation and held volume are compounders. "
            "Slower growers, but predictable and sleep-well-at-night quality."
        ),
        "tailwinds": ["Pricing power and brand loyalty", "Defensive characteristics in downturns", "Emerging market penetration"],
        "headwinds": ["Private label competition", "Volume pressure if consumer downtraded", "Mature category growth"],
    },
    "Industrials": {
        "five_year_verdict": "Bullish",
        "thesis": (
            "Industrials benefit from infrastructure spending (IRA, CHIPS Act), reshoring trends, and defence budgets. "
            "The electrification and energy transition is a decade-long capex cycle for this sector. "
            "High-quality capital allocators in aerospace, defence, and electrical infrastructure are strong 5-year holds."
        ),
        "tailwinds": ["Infrastructure supercycle", "Defence spending increases", "Reshoring and nearshoring"],
        "headwinds": ["Cyclicality in capex-heavy end markets", "Labour cost inflation", "Supply chain complexity"],
    },
    "Basic Materials": {
        "five_year_verdict": "Neutral",
        "thesis": (
            "Materials are highly cyclical and commodity-price-dependent. Copper and lithium miners have structural demand "
            "from energy transition and EV adoption — a genuine 5-year tailwind. "
            "Steel, chemicals, and legacy materials are more cyclical and macro-sensitive. Sector highly dependent on China."
        ),
        "tailwinds": ["Copper and critical minerals demand from EV/energy transition", "Infrastructure spending"],
        "headwinds": ["China slowdown risk", "Commodity price cyclicality", "Energy cost inflation for producers"],
    },
    "Real Estate": {
        "five_year_verdict": "Neutral",
        "thesis": (
            "REITs are rate-sensitive — higher rates compress valuations. Industrial REITs (data centres, logistics) "
            "have secular tailwinds; office REITs face structural headwinds from hybrid work. "
            "Diversified REITs with long-duration leases and pricing power are reasonable 5-year holds at the right price."
        ),
        "tailwinds": ["Data centre demand from AI", "Industrial logistics demand", "Population growth in sunbelt markets"],
        "headwinds": ["High rate sensitivity", "Office market structural decline", "Cap rate expansion risk"],
    },
    "Communication Services": {
        "five_year_verdict": "Neutral",
        "thesis": (
            "Media and telecom face disruption from streaming and cord-cutting. Digital advertising platforms (Meta, Alphabet) "
            "are dominant but face regulatory risk and AI disruption of search. "
            "Telcos offer yield but limited growth. Quality of holding matters enormously here."
        ),
        "tailwinds": ["Digital ad recovery", "AI-enhanced advertising efficiency", "Streaming subscriber growth"],
        "headwinds": ["Regulatory antitrust exposure", "Telco commoditisation", "Content cost inflation"],
    },
    "Utilities": {
        "five_year_verdict": "Bullish",
        "thesis": (
            "Utilities are entering a rare growth era driven by AI data centre power demand and electrification. "
            "This is not your grandfather's slow-growth utility — load growth forecasts are being revised sharply higher. "
            "Rate sensitivity remains a risk, but the AI power theme gives utilities unusual earnings growth visibility."
        ),
        "tailwinds": ["AI and data centre power demand", "EV charging infrastructure", "Grid modernisation capex"],
        "headwinds": ["Rate sensitivity on valuations", "Regulatory lag on rate increases", "Wildfire and weather risk"],
    },
}

_SECTOR_OUTLOOK["Unknown"] = {
    "five_year_verdict": "Neutral",
    "thesis": "Sector data unavailable — assess based on the company's specific business model and competitive position.",
    "tailwinds": [],
    "headwinds": [],
}


def _deep_analysis(h: dict) -> dict:
    """Generate risk factors, what's working, and 5-year thesis for a holding."""
    score = h.get("score", 50)
    gain_loss_pct = h.get("gain_loss_pct", 0)
    weight = h.get("weight", 0)
    ma_50 = h.get("ma_50")
    ma_200 = h.get("ma_200")
    current_price = h.get("current_price", 0)
    sector = h.get("sector", "Unknown")
    momentum_cls = h.get("momentum_classification", "")

    # ── Risks ──────────────────────────────────────────────────────────────
    risks: list[str] = []
    if weight > 25:
        risks.append(f"Overweight at {weight:.1f}% — single-position concentration risk")
    if score < 40:
        risks.append("Momentum has broken down — trend is against you")
    elif score < 55:
        risks.append("Momentum is weakening — watch closely for further deterioration")
    if ma_200 is not None and current_price > 0 and current_price < ma_200:
        risks.append("Trading below 200-day moving average — long-term trend is down")
    elif ma_50 is not None and current_price > 0 and current_price < ma_50:
        risks.append("Trading below 50-day moving average — short-term trend is weak")
    if gain_loss_pct < -20:
        risks.append(f"Position is down {abs(gain_loss_pct):.1f}% — reassess if original thesis is broken")
    elif gain_loss_pct < -10:
        risks.append(f"Sitting on a {abs(gain_loss_pct):.1f}% loss — monitor thesis integrity")
    outlook = _SECTOR_OUTLOOK.get(sector, _SECTOR_OUTLOOK["Unknown"])
    if outlook.get("headwinds"):
        risks.append(f"Sector risk — {outlook['headwinds'][0]}")

    if not risks:
        risks.append("No major red flags at this time")

    # ── What's working ────────────────────────────────────────────────────
    working: list[str] = []
    if score >= 70:
        working.append(f"Strong momentum score of {score:.1f} — trend is intact and accelerating")
    elif score >= 60:
        working.append(f"Decent momentum score {score:.1f} — trend broadly intact")
    if ma_200 is not None and current_price > 0 and current_price > ma_200:
        working.append("Above 200-day MA — long-term trend is supportive")
    if ma_50 is not None and current_price > 0 and current_price > ma_50:
        working.append("Above 50-day MA — short-term momentum is positive")
    if gain_loss_pct > 20:
        working.append(f"Generating a {gain_loss_pct:.1f}% unrealised gain — position is well-positioned")
    elif gain_loss_pct > 5:
        working.append(f"Up {gain_loss_pct:.1f}% from cost basis — in positive territory")
    if momentum_cls and momentum_cls.lower() not in ("no momentum", "unknown", ""):
        working.append(f"Classified as '{momentum_cls}' by momentum engine")
    if outlook.get("tailwinds"):
        working.append(f"Sector tailwind — {outlook['tailwinds'][0]}")

    if not working:
        working.append("No strong positives at current readings — wait for momentum confirmation")

    # ── 5-year thesis ────────────────────────────────────────────────────
    five_year_verdict = outlook.get("five_year_verdict", "Neutral")
    # Override if momentum is completely broken
    if score < 30 and five_year_verdict == "Bullish":
        five_year_verdict = "Cautious"
    base_thesis = outlook.get("thesis", "")

    # Add position-specific colour
    if score < 40:
        position_note = " Near-term, the technical picture is broken — the stock needs time to rebuild momentum before you add more."
    elif score >= 70 and gain_loss_pct > 15:
        position_note = " Your entry is well-timed and the position is working — a core hold for the long term unless valuation becomes extreme."
    elif gain_loss_pct < -15:
        position_note = " Your current position is underwater — before committing to a 5-year hold, confirm the fundamental thesis is still intact."
    else:
        position_note = ""

    return {
        "risks": risks,
        "whats_working": working,
        "five_year_verdict": five_year_verdict,
        "five_year_thesis": base_thesis + position_note,
        "sector_tailwinds": outlook.get("tailwinds", []),
        "sector_headwinds": outlook.get("headwinds", []),
    }


class HoldingUpdate(BaseModel):
    shares: Optional[float] = None
    cost_basis: Optional[float] = None
    purchase_date: Optional[date] = None
    notes: Optional[str] = None


@router.patch("/holdings/{holding_id}")
async def update_holding(
    holding_id: int, body: HoldingUpdate, db: AsyncSession = Depends(get_db)
) -> dict:
    result = await db.execute(
        select(UserHolding).where(UserHolding.id == holding_id)
    )
    h = result.scalar_one_or_none()
    if not h:
        raise HTTPException(status_code=404, detail="Holding not found")

    if body.shares is not None:
        h.shares = body.shares
    if body.cost_basis is not None:
        h.cost_basis = body.cost_basis
        h.cost_basis_auto_fetched = False
    if body.purchase_date is not None:
        h.purchase_date = body.purchase_date
    if body.notes is not None:
        h.notes = body.notes

    await db.commit()
    await db.refresh(h)
    return _holding_out(h)


def _verdict(score: float, gain_loss_pct: float, weight: float, five_year_verdict: str = "Neutral") -> dict:
    """Generate buy/hold/trim/exit verdict blending short-term momentum with long-term thesis.

    five_year_verdict (Bullish/Neutral/Cautious/Bearish) softens momentum-only exit signals:
    a Bullish long-term outlook upgrades Exit→Watch; Bearish downgrades Watch→Trim.
    This prevents the adviser from saying "Exit" on a great long-term name just because
    momentum is temporarily weak.
    """
    bullish_lt  = five_year_verdict == "Bullish"
    bearish_lt  = five_year_verdict == "Bearish"
    cautious_lt = five_year_verdict == "Cautious"

    if score >= 70 and gain_loss_pct > 0 and weight > 25:
        return {
            "action": "Trim",
            "color": "yellow",
            "reason": f"Strong momentum (score {score:.0f}) but position is overweight at {weight:.1f}% of portfolio — consider banking some gains.",
        }
    if score >= 65 and gain_loss_pct < -12:
        return {
            "action": "Add",
            "color": "green",
            "reason": f"Momentum intact (score {score:.0f}) despite a {gain_loss_pct:.1f}% dip. If thesis is unchanged, this is a potential averaging opportunity.",
        }
    if score >= 65:
        return {
            "action": "Hold",
            "color": "green",
            "reason": f"Momentum is intact (score {score:.0f}). No action needed — let the position run unless thesis changes.",
        }
    if 50 <= score < 65 and gain_loss_pct > 15:
        return {
            "action": "Trim",
            "color": "yellow",
            "reason": f"Momentum softening (score {score:.0f}) while you hold a {gain_loss_pct:.1f}% gain. Sensible to reduce size and lock in some profit.",
        }
    if 45 <= score < 65:
        if bearish_lt:
            return {
                "action": "Trim",
                "color": "orange",
                "reason": f"Momentum is weakening (score {score:.0f}) and the sector has a cautious long-term outlook. Consider reducing exposure rather than holding.",
            }
        return {
            "action": "Watch",
            "color": "yellow",
            "reason": f"Momentum weakening (score {score:.0f}). No immediate action but watch closely — a further drop below 40 would warrant reassessing.",
        }
    # score < 45 zone — this is where we differentiate by long-term outlook
    if score < 45 and gain_loss_pct > 10:
        return {
            "action": "Trim",
            "color": "orange",
            "reason": f"Score {score:.0f} signals deteriorating momentum while you still have a {gain_loss_pct:.1f}% gain. Good time to reduce size.",
        }
    if score < 40:
        if bullish_lt:
            # Don't tell someone to Exit a Bullish long-term name just because momentum is weak
            return {
                "action": "Watch",
                "color": "yellow",
                "reason": (
                    f"Short-term momentum is broken (score {score:.0f}) — but the sector has a strong long-term thesis. "
                    "This is a tactical weakness, not necessarily a thesis breach. Watch for a recovery above 50 before adding; "
                    "only exit if you believe the fundamental story has changed."
                ),
            }
        if cautious_lt:
            return {
                "action": "Trim",
                "color": "orange",
                "reason": (
                    f"Momentum has broken down (score {score:.0f}) and the sector outlook is cautious long-term. "
                    "Consider trimming to reduce risk — only hold if you have a specific catalyst thesis."
                ),
            }
        # Bearish or Unknown sector with broken momentum → Exit
        return {
            "action": "Exit",
            "color": "red",
            "reason": (
                f"Score {score:.0f} indicates broken momentum with no strong long-term sector tailwind to justify holding. "
                "Consider exiting to protect capital and redeploy into stronger setups."
            ),
        }
    return {
        "action": "Watch",
        "color": "yellow",
        "reason": f"Score {score:.0f} — neutral momentum. Hold but reassess if score drops below 40.",
    }


@router.get("/holdings/adviser")
async def adviser_analysis(db: AsyncSession = Depends(get_db)) -> dict:
    """Auto-analyse all saved holdings and return verdicts + portfolio commentary."""
    from app.api.portfolio import HoldingInput, _analyse_holding
    from app.providers.fmp_provider import bulk_get_scores

    result = await db.execute(select(UserHolding).order_by(UserHolding.created_at))
    db_holdings = result.scalars().all()

    if not db_holdings:
        return {"holdings": [], "errors": [], "summary": {}, "sector_allocation": {}, "warnings": [], "verdict_summary": ""}

    tickers = [h.ticker.upper() for h in db_holdings]
    bulk_scores: dict = await asyncio.to_thread(bulk_get_scores, tickers)

    async def _process(h: UserHolding):
        inp = HoldingInput(
            ticker=h.ticker,
            shares=float(h.shares),
            cost_basis=float(h.cost_basis) if h.cost_basis else 0.0,
            purchase_date=h.purchase_date.isoformat() if h.purchase_date else None,
            notes=h.notes,
        )
        try:
            return await asyncio.to_thread(_analyse_holding, inp, bulk_scores)
        except Exception as exc:
            logger.warning("Adviser analysis failed for %s: %s", h.ticker, exc)
            return None

    raw_results = await asyncio.gather(*[_process(h) for h in db_holdings])

    holdings: list[dict] = []
    errors: list[str] = []
    for h, r in zip(db_holdings, raw_results):
        if r is None:
            errors.append(h.ticker)
        else:
            holdings.append(r)

    if not holdings:
        return {"holdings": [], "errors": errors, "summary": {}, "sector_allocation": {}, "warnings": [], "verdict_summary": ""}

    total_value = sum(h["current_value"] for h in holdings)
    total_cost = sum(h["total_cost"] for h in holdings)

    for h in holdings:
        h["weight"] = (h["current_value"] / total_value * 100) if total_value else 0.0
        deep = _deep_analysis(h)
        h["deep"] = deep
        h["verdict"] = _verdict(h["score"], h["gain_loss_pct"], h["weight"], deep.get("five_year_verdict", "Neutral"))

    portfolio_score = sum(h["weight"] * h["score"] / 100 for h in holdings)

    sector_allocation: dict[str, float] = {}
    for h in holdings:
        s = h["sector"] or "Unknown"
        sector_allocation[s] = sector_allocation.get(s, 0.0) + h["weight"]

    warnings: list[str] = []
    for h in holdings:
        if h["weight"] > 25:
            warnings.append(f"{h['ticker']} is {h['weight']:.1f}% of your portfolio — above the 25% single-position guideline.")
        if h["score"] < 40:
            warnings.append(f"{h['ticker']} momentum score is {h['score']:.1f} — trend has broken down.")
        if h["ma_200"] is not None and h["current_price"] < h["ma_200"]:
            warnings.append(f"{h['ticker']} is trading below its 200-day moving average.")
    for sector, pct in sector_allocation.items():
        if pct > 40:
            warnings.append(f"{sector} sector is {pct:.1f}% of your portfolio — high concentration.")

    exit_count = sum(1 for h in holdings if h["verdict"]["action"] == "Exit")
    add_count = sum(1 for h in holdings if h["verdict"]["action"] == "Add")
    trim_count = sum(1 for h in holdings if h["verdict"]["action"] == "Trim")

    if portfolio_score >= 65:
        sentiment = "Portfolio momentum is strong overall."
    elif portfolio_score >= 50:
        sentiment = "Portfolio momentum is mixed — some positions need attention."
    else:
        sentiment = "Portfolio momentum is weak — review positions carefully."

    verdict_parts = []
    if exit_count:
        verdict_parts.append(f"{exit_count} position{'s' if exit_count > 1 else ''} flagged for exit")
    if trim_count:
        verdict_parts.append(f"{trim_count} to trim")
    if add_count:
        verdict_parts.append(f"{add_count} dip opportunity")
    verdict_summary = sentiment + (" " + ", ".join(verdict_parts) + "." if verdict_parts else "")

    return {
        "holdings": holdings,
        "errors": errors,
        "summary": {
            "total_value": total_value,
            "total_cost": total_cost,
            "total_gain_loss": total_value - total_cost,
            "total_gain_loss_pct": ((total_value - total_cost) / total_cost * 100) if total_cost else 0.0,
            "portfolio_score": portfolio_score,
            "holding_count": len(holdings),
        },
        "sector_allocation": sector_allocation,
        "warnings": warnings,
        "verdict_summary": verdict_summary,
    }


@router.get("/holdings/bets")
async def get_bets(db: AsyncSession = Depends(get_db)) -> dict:
    """Return Kalshi-style thematic macro bets calibrated to current market conditions."""
    result = await db.execute(select(UserHolding))
    owned = {h.ticker.upper() for h in result.scalars().all()}

    def _build_bets():
        from app.engine.sectors import compute_sectors_cached
        import yfinance as yf

        # ── Gather signals ────────────────────────────────────────────────
        try:
            vix_level = float(yf.Ticker("^VIX").fast_info.last_price or 20)
        except Exception:
            vix_level = 20.0

        data = compute_sectors_cached("SP500")
        all_sectors = data.get("all_sectors", [])
        sector_scores: dict[str, float] = {
            s["sector"]: float(s.get("avg_score", 0)) for s in all_sectors
        }
        tech_score = sector_scores.get("Technology", 50)
        energy_score = sector_scores.get("Energy", 50)
        util_score = sector_scores.get("Utilities", 50)
        health_score = sector_scores.get("Healthcare", 50)
        indus_score = sector_scores.get("Industrials", 50)

        high_fear = vix_level > 22

        # ── Thematic bet library ──────────────────────────────────────────
        all_bets = [
            {
                "id": "ai_infra",
                "theme": "AI Infrastructure Buildout",
                "question": "Will AI capex spending continue to accelerate through 2025?",
                "thesis": (
                    "Hyperscalers (Microsoft, Google, Meta, Amazon) have all reaffirmed $50B+ AI capex plans. "
                    "Every data centre build needs GPUs, networking, cooling, and power. "
                    "This is a multi-year investment cycle — the picks-and-shovels play is more durable than the AI app layer."
                ),
                "directional": "Long",
                "plays": [t for t in ["NVDA", "AVGO", "ANET", "VST", "CEG"] if t not in owned],
                "conviction": "High" if tech_score >= 55 else "Medium",
                "horizon": "12–24 months",
                "risk": "AI monetisation disappoints; valuation compression if rate expectations shift",
                "category": "Secular",
            },
            {
                "id": "semi_cycle",
                "theme": "Semiconductor Upcycle",
                "question": "Is the semiconductor inventory correction over and are we entering a new upcycle?",
                "thesis": (
                    "Memory prices are recovering. HBM demand from AI training is structurally new demand. "
                    "PC and smartphone replacement cycles are due. "
                    "The CHIPS Act is funding new domestic fabs — secular tailwind for equipment makers."
                ),
                "directional": "Long",
                "plays": [t for t in ["MU", "LRCX", "KLAC", "MRVL", "ON"] if t not in owned],
                "conviction": "High" if tech_score >= 55 else "Medium",
                "horizon": "6–18 months",
                "risk": "China demand remains weak; end market recovery slower than expected",
                "category": "Cyclical",
            },
            {
                "id": "power_demand",
                "theme": "Power Grid & Electrification",
                "question": "Will US power demand growth from AI data centres and EVs re-rate utility/grid stocks?",
                "thesis": (
                    "US power demand was flat for 20 years. AI data centres are reversing that. "
                    "Grid infrastructure hasn't been updated in decades. "
                    "Utilities with nuclear or gas-peaker exposure are being bid up as baseload providers to data centres — "
                    "CEG and VST already signed direct deals with tech majors."
                ),
                "directional": "Long",
                "plays": [t for t in ["CEG", "VST", "ETN", "POWL", "AMETEK"] if t not in owned],
                "conviction": "High" if util_score >= 50 else "Medium",
                "horizon": "12–36 months",
                "risk": "Regulatory rate approval delays; nuclear construction cost overruns",
                "category": "Secular",
            },
            {
                "id": "defence_ramp",
                "theme": "Defence & Geopolitical Risk Premium",
                "question": "Will NATO rearmament and global geopolitical tension drive defence budgets sustainably higher?",
                "thesis": (
                    "NATO members are committing to 2%+ GDP defence spending after Ukraine. "
                    "Taiwan Strait tension is accelerating US DoD modernisation. "
                    "Defence primes have multi-year backlogs and limited competition — this is not a one-year budget cycle."
                ),
                "directional": "Long",
                "plays": [t for t in ["LMT", "RTX", "NOC", "LDOS", "CACI"] if t not in owned],
                "conviction": "High" if indus_score >= 50 else "Medium",
                "horizon": "12–36 months",
                "risk": "Peace deal reduces urgency; cost overruns on fixed-price contracts",
                "category": "Geopolitical",
            },
            {
                "id": "obesity_drugs",
                "theme": "GLP-1 Obesity Drug Supercycle",
                "question": "Is the GLP-1 / obesity drug market a decade-long $100B+ opportunity?",
                "thesis": (
                    "Novo Nordisk and Eli Lilly have drugs that actually work for obesity — a 40% prevalence condition. "
                    "Market analysts are projecting $100B+ by 2030. "
                    "Adjacent plays include device makers who lose volume (bearish) and those gaining (cardiac, ortho). "
                    "Supply is the current constraint — manufacturers can't keep up."
                ),
                "directional": "Long",
                "plays": [t for t in ["LLY", "NVO", "ZLAB", "VKTX", "AMGN"] if t not in owned],
                "conviction": "High" if health_score >= 50 else "Medium",
                "horizon": "18–48 months",
                "risk": "Side effect headlines; insurance coverage reversals; competing drugs",
                "category": "Secular",
            },
            {
                "id": "fear_spike",
                "theme": "Volatility Spike Fades — Buy the Fear",
                "question": "Is this market fear spike a buying opportunity or the start of a bigger drawdown?",
                "thesis": (
                    f"VIX is at {vix_level:.1f} — elevated fear. Historically, buying quality when VIX spikes above 20 "
                    "and holding 3–6 months has been profitable ~75% of the time. "
                    "Quality names with strong balance sheets and durable earnings recover faster. "
                    "This is a tactical bet, not a macro call."
                ),
                "directional": "Long — Tactical",
                "plays": [t for t in ["MSFT", "GOOGL", "COST", "BRK-B", "JPM"] if t not in owned],
                "conviction": "Medium" if high_fear else "Low",
                "horizon": "1–6 months",
                "risk": "Fear is justified — recession or credit event materialises",
                "category": "Tactical",
            },
        ]

        # For each bet, also note which plays the user ALREADY owns (exposure)
        for b in all_bets:
            all_tickers = {
                "ai_infra":     ["NVDA", "AVGO", "ANET", "VST", "CEG"],
                "semi_cycle":   ["MU", "LRCX", "KLAC", "MRVL", "ON"],
                "power_demand": ["CEG", "VST", "ETN", "POWL", "AMETEK"],
                "defence_ramp": ["LMT", "RTX", "NOC", "LDOS", "CACI"],
                "obesity_drugs":["LLY", "NVO", "ZLAB", "VKTX", "AMGN"],
                "fear_spike":   ["MSFT", "GOOGL", "COST", "BRK-B", "JPM"],
            }.get(b["id"], [])
            b["owned_in_theme"] = [t for t in all_tickers if t in owned]

        # Include bets even if all plays are owned (user has full exposure) — just show it
        order = {"High": 0, "Medium": 1, "Low": 2}
        all_bets.sort(key=lambda b: order.get(b["conviction"], 3))
        return all_bets[:5]

    try:
        bets = await asyncio.to_thread(_build_bets)
        return {"bets": bets}
    except Exception as exc:
        logger.warning("Bets fetch failed: %s", exc)
        return {"bets": []}


@router.delete("/holdings/{holding_id}", status_code=204)
async def delete_holding(
    holding_id: int, db: AsyncSession = Depends(get_db)
) -> None:
    result = await db.execute(
        select(UserHolding).where(UserHolding.id == holding_id)
    )
    h = result.scalar_one_or_none()
    if not h:
        raise HTTPException(status_code=404, detail="Holding not found")
    await db.delete(h)
    await db.commit()


# ── Watchlist endpoints ───────────────────────────────────────────────────────

@router.get("/watchlist")
async def list_watchlist(db: AsyncSession = Depends(get_db)) -> list[dict]:
    result = await db.execute(
        select(UserWatchlistItem).order_by(UserWatchlistItem.created_at)
    )
    return [_watch_out(w) for w in result.scalars().all()]


@router.post("/watchlist", status_code=201)
async def create_watchlist_item(
    body: WatchlistItemCreate, db: AsyncSession = Depends(get_db)
) -> dict:
    w = UserWatchlistItem(
        country=body.country,
        ticker=body.ticker.strip().upper(),
        company_name=body.company_name,
        target_entry=Decimal(str(body.target_entry)) if body.target_entry is not None else None,
        invalidation=Decimal(str(body.invalidation)) if body.invalidation is not None else None,
        notes=body.notes,
    )
    db.add(w)
    await db.commit()
    await db.refresh(w)
    return _watch_out(w)


@router.delete("/watchlist/{item_id}", status_code=204)
async def delete_watchlist_item(
    item_id: int, db: AsyncSession = Depends(get_db)
) -> None:
    result = await db.execute(
        select(UserWatchlistItem).where(UserWatchlistItem.id == item_id)
    )
    w = result.scalar_one_or_none()
    if not w:
        raise HTTPException(status_code=404, detail="Watchlist item not found")
    await db.delete(w)
    await db.commit()
