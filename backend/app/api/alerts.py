"""Alerts management endpoints."""
from __future__ import annotations

import asyncio
import uuid
from datetime import date, datetime, timedelta

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.engine.indicators import compute_indicators
from app.engine.returns import compute_returns
from app.engine.scoring import compute_score
from app.providers.factory import get_market_data_provider

router = APIRouter(prefix="/alerts", tags=["alerts"])

_HISTORY_DAYS = 500

# In-memory store: alert_id (UUID str) -> alert dict
_ALERTS: dict[str, dict] = {}

VALID_ALERT_TYPES = {"price_above", "price_below", "score_above", "score_below", "thesis_change"}


class AlertAddRequest(BaseModel):
    ticker: str
    alert_type: str
    threshold: float
    note: str = ""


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


def _check_alert(alert: dict) -> dict:
    """Check a single alert against live data and return updated alert."""
    ticker = alert["ticker"]
    alert_type = alert["alert_type"]
    updated = dict(alert)

    try:
        provider = get_market_data_provider()
        today = date.today()
        start = today - timedelta(days=_HISTORY_DAYS)
        bars = provider.get_historical_prices(ticker, start, today)
        if not bars:
            return updated

        current_price = bars[-1].close

        if alert_type in ("score_above", "score_below", "thesis_change"):
            ind = compute_indicators(bars)
            ret = compute_returns(bars)
            score_result = compute_score(ret, ind)
            score = score_result.final_score
        else:
            score = None

        triggered = False
        current_value: float | None = None

        if alert_type == "price_above":
            current_value = current_price
            triggered = current_price > alert["threshold"]
        elif alert_type == "price_below":
            current_value = current_price
            triggered = current_price < alert["threshold"]
        elif alert_type == "score_above":
            current_value = score
            triggered = score is not None and score > alert["threshold"]
        elif alert_type == "score_below":
            current_value = score
            triggered = score is not None and score < alert["threshold"]
        elif alert_type == "thesis_change":
            ind = compute_indicators(bars) if score is None else ind  # already computed above
            ma_50 = ind.get("ma_50")
            ma_200 = ind.get("ma_200")
            thesis_status, _ = _thesis_status(score or 0.0, ma_50, ma_200, current_price)
            current_value = current_price
            triggered = thesis_status in ("Broken", "Weakening")

        updated["current_value"] = current_value
        if triggered:
            updated["triggered"] = True
            updated["triggered_at"] = datetime.utcnow().isoformat()

    except Exception:
        pass

    return updated


@router.post("/add")
async def add_alert(request: AlertAddRequest) -> dict:
    if request.alert_type not in VALID_ALERT_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid alert_type '{request.alert_type}'. Must be one of: {', '.join(sorted(VALID_ALERT_TYPES))}",
        )

    alert_id = str(uuid.uuid4())
    alert = {
        "alert_id": alert_id,
        "ticker": request.ticker.upper(),
        "alert_type": request.alert_type,
        "threshold": request.threshold,
        "note": request.note,
        "created_at": datetime.utcnow().isoformat(),
        "triggered": False,
        "current_value": None,
        "triggered_at": None,
    }
    _ALERTS[alert_id] = alert
    return alert


@router.get("")
async def list_alerts() -> list[dict]:
    return list(_ALERTS.values())


@router.get("/check")
async def check_alerts() -> list[dict]:
    alerts = list(_ALERTS.values())
    if not alerts:
        return []

    updated_alerts = await asyncio.gather(*[asyncio.to_thread(_check_alert, alert) for alert in alerts])

    triggered: list[dict] = []
    for updated in updated_alerts:
        alert_id = updated["alert_id"]
        _ALERTS[alert_id] = updated
        if updated["triggered"]:
            triggered.append(updated)

    return triggered


@router.delete("/{alert_id}")
async def delete_alert(alert_id: str) -> dict:
    if alert_id not in _ALERTS:
        raise HTTPException(status_code=404, detail=f"Alert '{alert_id}' not found.")
    removed = _ALERTS.pop(alert_id)
    return {"removed": removed["alert_id"]}
