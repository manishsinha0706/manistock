from sqlalchemy import ForeignKey, Numeric, Date, DateTime, String, JSON, func, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from datetime import date, datetime
from app.models.base import Base


class DailyStockScore(Base):
    """
    Final momentum score for one stock on one date.
    Stores the breakdown (base score + penalties) so we can show
    exactly why a stock scored the way it did.
    """
    __tablename__ = "daily_stock_scores"
    __table_args__ = (
        UniqueConstraint("security_id", "calculation_date", name="uq_score_security_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)

    security_id: Mapped[int] = mapped_column(ForeignKey("securities.id"), nullable=False, index=True)
    calculation_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)

    price_momentum_score: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)
    relative_strength_score: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)
    trend_quality_score: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)
    volume_confirmation_score: Mapped[float] = mapped_column(Numeric(6, 2), nullable=True)

    base_score: Mapped[float] = mapped_column(Numeric(6, 2), nullable=False)

    # Stores the list of penalties applied, e.g.
    # [{"name": "below_200d_ma", "value": -8}, {"name": "overextended", "value": -6}]
    penalties: Mapped[list] = mapped_column(JSON, nullable=True)

    final_score: Mapped[float] = mapped_column(Numeric(6, 2), nullable=False, index=True)

    momentum_classification: Mapped[str] = mapped_column(String(50), nullable=True)
    risk_classification: Mapped[str] = mapped_column(String(50), nullable=True)

    calculated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self) -> str:
        return f"<DailyStockScore security_id={self.security_id} date={self.calculation_date} score={self.final_score}>"
