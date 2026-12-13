from sqlalchemy import ForeignKey, Numeric, BigInteger, Date, DateTime, func, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from datetime import date, datetime
from app.models.base import Base


class HistoricalPrice(Base):
    """
    Daily OHLCV (open/high/low/close/volume) for one stock on one date.
    This is the raw data every technical indicator is calculated from.
    """
    __tablename__ = "historical_prices"
    __table_args__ = (
        UniqueConstraint("security_id", "trade_date", name="uq_security_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)

    # Links this row to one stock in the securities table
    security_id: Mapped[int] = mapped_column(ForeignKey("securities.id"), nullable=False, index=True)

    trade_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)

    open: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    high: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    low: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    close: Mapped[float] = mapped_column(Numeric(12, 4), nullable=False)
    adjusted_close: Mapped[float] = mapped_column(Numeric(12, 4), nullable=True)
    volume: Mapped[int] = mapped_column(BigInteger, nullable=False)

    # Where this data came from and when we fetched it
    data_source: Mapped[str] = mapped_column(default="mock", nullable=False)
    retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self) -> str:
        return f"<HistoricalPrice security_id={self.security_id} date={self.trade_date} close={self.close}>"
