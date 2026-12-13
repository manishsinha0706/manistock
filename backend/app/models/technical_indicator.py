from sqlalchemy import ForeignKey, Numeric, Date, DateTime, func, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from datetime import date, datetime
from app.models.base import Base


class TechnicalIndicator(Base):
    """
    Calculated technical indicators for one stock on one date.
    Derived from historical_prices — not raw data, but computed values.
    """
    __tablename__ = "technical_indicators"
    __table_args__ = (
        UniqueConstraint("security_id", "calculation_date", name="uq_indicator_security_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)

    security_id: Mapped[int] = mapped_column(ForeignKey("securities.id"), nullable=False, index=True)
    calculation_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)

    # Returns
    return_1m: Mapped[float] = mapped_column(Numeric(10, 4), nullable=True)
    return_3m: Mapped[float] = mapped_column(Numeric(10, 4), nullable=True)
    return_6m: Mapped[float] = mapped_column(Numeric(10, 4), nullable=True)
    return_12m_ex_last_month: Mapped[float] = mapped_column(Numeric(10, 4), nullable=True)

    # Moving averages
    ma_20: Mapped[float] = mapped_column(Numeric(12, 4), nullable=True)
    ma_50: Mapped[float] = mapped_column(Numeric(12, 4), nullable=True)
    ma_200: Mapped[float] = mapped_column(Numeric(12, 4), nullable=True)

    # Momentum oscillators
    rsi_14: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)

    # Price structure
    pct_below_52w_high: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)

    # Volume
    avg_volume_20d: Mapped[float] = mapped_column(Numeric(16, 2), nullable=True)
    relative_volume: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)

    # Risk
    volatility_annualized: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)

    calculated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self) -> str:
        return f"<TechnicalIndicator security_id={self.security_id} date={self.calculation_date}>"
