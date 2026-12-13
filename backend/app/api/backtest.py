"""
Backtesting API — POST /api/backtest/run, GET /api/backtest/history
"""

import asyncio
import logging
from collections import deque
from datetime import date, datetime
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from app.engine.backtest import run_backtest as _run

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/backtest", tags=["backtest"])

# In-memory store of the last 20 runs (keyed by run_id)
_HISTORY: deque[dict] = deque(maxlen=20)


# ---------------------------------------------------------------------------
# Request / response schemas
# ---------------------------------------------------------------------------

class BacktestRequest(BaseModel):
    universe: str = Field("NDX", pattern="^(SP500|NDX)$")
    start_date: date
    end_date: date
    initial_capital: float = Field(100_000.0, gt=0)
    top_n_holdings: int = Field(10, ge=1, le=50)
    rebalance_frequency_days: int = Field(28, ge=7, le=365)
    min_score: float = Field(70.0, ge=0, le=100)
    max_stock_weight: float = Field(0.20, gt=0, le=1.0)
    transaction_cost_pct: float = Field(0.001, ge=0, le=0.05)
    slippage_pct: float = Field(0.0005, ge=0, le=0.05)
    benchmark_ticker: str = Field("SPY", min_length=1, max_length=10)

    @field_validator("end_date")
    @classmethod
    def end_not_future(cls, v: date) -> date:
        if v > date.today():
            raise ValueError("end_date cannot be in the future")
        return v

    @field_validator("end_date")
    @classmethod
    def end_after_start(cls, v: date, info: Any) -> date:
        start = info.data.get("start_date")
        if start and v <= start:
            raise ValueError("end_date must be after start_date")
        return v


class EquityPoint(BaseModel):
    date: str
    portfolio_value: float
    benchmark_value: float
    drawdown: float


class TradeRecord(BaseModel):
    date: str
    ticker: str
    action: str
    shares: float
    price: float
    value: float
    cost: float


class HoldingRecord(BaseModel):
    ticker: str
    weight: float
    score: float
    shares: float
    value: float


class MonthlyReturn(BaseModel):
    year: int
    month: int
    portfolio_return: float
    benchmark_return: float


class AnnualReturn(BaseModel):
    year: int
    portfolio_return: float
    benchmark_return: float


class BacktestMetrics(BaseModel):
    total_return: float
    annualized_return: float
    benchmark_total_return: float
    benchmark_annualized_return: float
    excess_return: float
    max_drawdown: float
    sharpe_ratio: float
    sortino_ratio: float
    calmar_ratio: float
    volatility_annualized: float
    win_rate: float
    avg_gain: float
    avg_loss: float
    profit_factor: float
    num_trades: int
    portfolio_turnover: float
    best_month: float
    worst_month: float
    trading_days: int


class BacktestResponse(BaseModel):
    run_id: str
    universe: str
    start_date: str
    end_date: str
    metrics: BacktestMetrics
    equity_curve: list[EquityPoint]
    trades: list[TradeRecord]
    last_holdings: list[HoldingRecord]
    monthly_returns: list[MonthlyReturn]
    annual_returns: list[AnnualReturn]
    computed_at: str
    duration_seconds: float


class BacktestHistoryItem(BaseModel):
    run_id: str
    universe: str
    start_date: str
    end_date: str
    total_return: float
    annualized_return: float
    sharpe_ratio: float
    max_drawdown: float
    num_trades: int
    computed_at: str
    duration_seconds: float


class BacktestHistoryResponse(BaseModel):
    runs: list[BacktestHistoryItem]


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.post("/run", response_model=BacktestResponse)
async def run_backtest_endpoint(req: BacktestRequest) -> BacktestResponse:
    """
    Run a point-in-time backtest. May take 1–3 minutes depending on universe
    size and date range. Results are NOT live trading performance.
    """
    try:
        result = await asyncio.to_thread(
            _run,
            universe=req.universe,
            start_date=req.start_date,
            end_date=req.end_date,
            initial_capital=req.initial_capital,
            top_n_holdings=req.top_n_holdings,
            rebalance_frequency_days=req.rebalance_frequency_days,
            min_score=req.min_score,
            max_stock_weight=req.max_stock_weight,
            transaction_cost_pct=req.transaction_cost_pct,
            slippage_pct=req.slippage_pct,
            benchmark_ticker=req.benchmark_ticker,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Backtest failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    # Store summary in history
    _HISTORY.append({
        "run_id": result["run_id"],
        "universe": result["universe"],
        "start_date": result["start_date"],
        "end_date": result["end_date"],
        "total_return": result["metrics"]["total_return"],
        "annualized_return": result["metrics"]["annualized_return"],
        "sharpe_ratio": result["metrics"]["sharpe_ratio"],
        "max_drawdown": result["metrics"]["max_drawdown"],
        "num_trades": result["metrics"]["num_trades"],
        "computed_at": result["computed_at"],
        "duration_seconds": result["duration_seconds"],
    })

    return BacktestResponse(**result)


@router.get("/history", response_model=BacktestHistoryResponse)
async def get_backtest_history() -> BacktestHistoryResponse:
    """Return summaries of the last 20 backtest runs in this session."""
    return BacktestHistoryResponse(runs=list(reversed(_HISTORY)))
