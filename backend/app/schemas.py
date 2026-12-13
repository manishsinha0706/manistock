from pydantic import BaseModel, Field
from datetime import date
from typing import Optional, List


# ---------------------------------------------------------------------------
# Scanner
# ---------------------------------------------------------------------------

class ScannerRequest(BaseModel):
    universe: str = "SP500"
    as_of_date: Optional[date] = None
    min_price: float = Field(default=3.0, ge=0)
    max_price: Optional[float] = Field(default=None, ge=0)
    min_market_cap: float = Field(default=500_000_000, ge=0)
    min_avg_daily_dollar_volume: float = Field(default=5_000_000, ge=0)
    min_score: float = Field(default=0.0, ge=0, le=100)
    min_fundamental_score: float = Field(default=0.0, ge=0, le=100)
    limit: int = Field(default=100, ge=1, le=500)


class PenaltyItem(BaseModel):
    name: str
    value: float


class ScanResult(BaseModel):
    ticker: str
    company_name: str
    sector: Optional[str]
    industry: Optional[str] = None
    exchange: str
    market_cap: Optional[float]

    # Price snapshot
    close: float

    # Returns
    return_1m: Optional[float]
    return_3m: Optional[float]
    return_6m: Optional[float]
    return_12m_ex_last_month: Optional[float]

    # Technical indicators
    rsi_14: Optional[float]
    ma_20: Optional[float]
    ma_50: Optional[float]
    ma_200: Optional[float]
    avg_volume_20d: Optional[float]
    relative_volume: Optional[float]
    volatility_annualized: Optional[float]
    pct_below_52w_high: Optional[float]

    # Score breakdown
    price_momentum_score: float
    relative_strength_score: float
    trend_quality_score: float
    volume_confirmation_score: float
    base_score: float
    penalties: list[PenaltyItem]
    final_score: float
    momentum_classification: str
    risk_classification: str

    # Fundamentals
    fundamental_score: float = 50.0
    is_fundamental_estimated: bool = True

    # Currency (USD for US stocks, INR for Indian stocks)
    currency: str = "USD"


class ScannerResponse(BaseModel):
    as_of_date: date
    universe: str
    total_scanned: int
    total_passed: int
    results: list[ScanResult]
    regime: Optional[str] = None
    effective_min_score: Optional[float] = None


# ---------------------------------------------------------------------------
# Stocks
# ---------------------------------------------------------------------------

class StockProfileResponse(BaseModel):
    ticker: str
    company_name: str
    exchange: str
    sector: Optional[str]
    industry: Optional[str]
    market_cap: Optional[float]


# ---------------------------------------------------------------------------
# Prices
# ---------------------------------------------------------------------------

class PriceBarResponse(BaseModel):
    trade_date: date
    open: float
    high: float
    low: float
    close: float
    adjusted_close: float
    volume: int


class PricesResponse(BaseModel):
    ticker: str
    start_date: date
    end_date: date
    bars: list[PriceBarResponse]


# ---------------------------------------------------------------------------
# Indicators + returns + score (combined for detail page)
# ---------------------------------------------------------------------------

class IndicatorsResponse(BaseModel):
    ticker: str
    as_of_date: date

    # Returns
    return_1m: Optional[float]
    return_3m: Optional[float]
    return_6m: Optional[float]
    return_12m_ex_last_month: Optional[float]

    # Moving averages
    ma_20: Optional[float]
    ma_50: Optional[float]
    ma_200: Optional[float]

    # Oscillators
    rsi_14: Optional[float]

    # Price structure
    pct_below_52w_high: Optional[float]

    # Volume
    avg_volume_20d: Optional[float]
    relative_volume: Optional[float]

    # Risk
    volatility_annualized: Optional[float]

    # Score
    price_momentum_score: float
    relative_strength_score: float
    trend_quality_score: float
    volume_confirmation_score: float
    base_score: float
    penalties: list[PenaltyItem]
    final_score: float
    momentum_classification: str
    risk_classification: str

    # Fundamentals
    fundamental_score: float = 50.0
    is_fundamental_estimated: bool = True


# ---------------------------------------------------------------------------
# Market regime
# ---------------------------------------------------------------------------

class IndexTrend(BaseModel):
    ticker: str
    close: float
    ma_50: Optional[float]
    ma_200: Optional[float]
    above_ma_50: Optional[bool]
    above_ma_200: Optional[bool]
    pct_from_ma_50: Optional[float]
    pct_from_ma_200: Optional[float]


class RegimeResponse(BaseModel):
    regime: str
    color: str           # "green" | "blue" | "yellow" | "red"
    description: str
    effective_min_score: int
    pct_stocks_above_200d_ma: Optional[float]
    indices: list[IndexTrend]
    computed_at: str     # ISO-8601 datetime string
    cached: bool


# ---------------------------------------------------------------------------
# Sector rankings
# ---------------------------------------------------------------------------

class SectorStock(BaseModel):
    ticker: str
    score: float
    price: float
    return_1d: Optional[float] = None


class SectorRanking(BaseModel):
    sector: str
    avg_score: float
    stock_count: int
    top_ticker: str
    top_score: float
    stocks: list[SectorStock] = []


class SectorsResponse(BaseModel):
    as_of_date: str
    universe: str
    top_3: list[SectorRanking]
    bottom_3: list[SectorRanking]
    all_sectors: list[SectorRanking]
    cached: bool


# ---------------------------------------------------------------------------
# Health check
# ---------------------------------------------------------------------------

class HealthResponse(BaseModel):
    status: str
    version: str
    providers: dict[str, bool]
    active_provider: str
    provider: str = ""          # backward-compat
    provider_healthy: bool = True  # backward-compat
