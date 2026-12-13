import math
from datetime import date, timedelta

import pytest

from app.providers.base import PriceBar


def _make_bars(
    n: int,
    start_price: float = 100.0,
    daily_return: float = 0.001,
) -> list[PriceBar]:
    """
    Generate n synthetic daily PriceBars with a constant daily return.
    Prices grow geometrically: close[i] = start_price * (1 + daily_return) ** i.
    """
    bars: list[PriceBar] = []
    start = date(2023, 1, 2)
    price = start_price
    for i in range(n):
        d = start + timedelta(days=i)
        price = price * (1 + daily_return)
        bars.append(
            PriceBar(
                ticker="TEST",
                trade_date=d,
                open=round(price * 0.99, 4),
                high=round(price * 1.01, 4),
                low=round(price * 0.98, 4),
                close=round(price, 4),
                adjusted_close=round(price, 4),
                volume=1_000_000,
                data_source="test",
            )
        )
    return bars


@pytest.fixture
def bars_300() -> list[PriceBar]:
    """300 bars with +0.1 % daily return — enough for all lookbacks."""
    return _make_bars(300, start_price=100.0, daily_return=0.001)


@pytest.fixture
def bars_10() -> list[PriceBar]:
    """10 bars — too short for most indicators."""
    return _make_bars(10, start_price=50.0, daily_return=0.002)


@pytest.fixture
def bars_flat() -> list[PriceBar]:
    """300 bars with zero return — tests edge cases."""
    return _make_bars(300, start_price=100.0, daily_return=0.0)
